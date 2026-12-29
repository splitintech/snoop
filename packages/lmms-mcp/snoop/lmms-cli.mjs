// Every LMMS command-line call goes through here.
//
// Without -o, LMMS 1.3 `render` picks its own output path. `lmms --help` says it overwrites the input file;
// 1.3.0-alpha.2 on macOS writes <project>.<format> beside the project and silently replaces any file
// already there (checked by npm run qualify:lmms). So every render and upgrade writes to an explicit output path that must differ from the
// input and must not exist yet. Nothing in Snoop calls LMMS any other way.
import { execFile } from 'node:child_process';
import { tmpdir } from 'node:os';
import { mkdir, lstat, open } from 'node:fs/promises';
import { setTimeout as sleep } from 'node:timers/promises';
import { constants, existsSync } from 'node:fs';
import path from 'node:path';
import { promisify } from 'node:util';

const run = promisify(execFile);

export class LmmsCliError extends Error {
  constructor(code, message) {
    super(message);
    this.code = code;
  }
}

function checkPaths(input, output) {
  if (!output) throw new LmmsCliError('no-output', 'LMMS must be given an output path (-o); without one it chooses its own path and replaces whatever is there.');
  const a = path.resolve(input), b = path.resolve(output);
  if (a === b) throw new LmmsCliError('same-path', 'The LMMS output path must differ from the project path.');
  if (existsSync(b)) throw new LmmsCliError('exists', `The LMMS output ${path.basename(b)} already exists; Snoop never overwrites files.`);
}

function explain(error, lmms, what, seconds) {
  if (error instanceof LmmsCliError) return error;
  if (error.code === 'ENOENT') return new LmmsCliError('not-found', `LMMS was not found at ${lmms}. Set LMMS_EXECUTABLE.`);
  if (error.killed) {
    return new LmmsCliError('timeout', `LMMS did not finish ${what} within ${seconds} seconds. Set LMMS_RENDER_TIMEOUT_SECONDS to allow longer.`);
  }
  const detail = String(error.stderr || error.message || '').trim().split('\n').filter(Boolean).at(-1) ?? 'no detail';
  return new LmmsCliError('failed', `LMMS ${what} failed: ${detail}`);
}

// Arguments for `lmms render`. Exported so a test can prove -o is always present.
export function renderArgs({ project, output, sampleRate = 48000, format = 'wav', loop = false }) {
  checkPaths(project, output);
  if (!['wav', 'flac', 'ogg', 'mp3'].includes(format)) throw new LmmsCliError('format', `Unknown render format ${format}`);
  return ['render', project, '-s', String(sampleRate), '-f', format, ...(loop ? ['-l'] : []), '-o', output];
}

// The stem pool is local to one MCP server. A second desktop, MCP or test
// process can otherwise start a competing native render during sample playback.
// A shared render reservation contains no project data.
// A crash releases the lock. Never steal it using a stale PID or a timer.
export async function withRenderSlot({ samples, timeoutMs = 180000, temp = tmpdir() }, job) {
  let deadline;
  const uid = process.getuid?.();
  const dir = path.join(temp, 'snoop-lmms-render-' + (uid ?? 'local'));
  await mkdir(dir, { mode: 0o700 }).catch(e => { if (e.code !== 'EEXIST') throw e; });
  const info = await lstat(dir);
  if (!info.isDirectory() || (uid !== undefined && (info.uid !== uid || (info.mode & 0o077))))
    throw new LmmsCliError('unsafe-directory', 'Use a private temporary directory for Snoop renders.');
  const file = path.join(dir, process.platform === 'darwin' ? 'render.lock' : 'render.sqlite');
  const existing = await lstat(file).catch(e => { if (e.code !== 'ENOENT') throw e; });
  if (existing && (!existing.isFile() || existing.nlink !== 1 || (uid !== undefined && existing.uid !== uid)))
    throw new LmmsCliError('unsafe-file', 'Unexpected render coordination file.');
  const mac = process.platform === 'darwin';
  const db = mac ? null : new (await import('node:sqlite')).DatabaseSync(file, { timeout: 0 });
  let handle;
  try {
    for (;;) {
      const remaining = deadline === undefined ? timeoutMs : deadline - performance.now();
      if (remaining <= 0) throw new LmmsCliError('render-busy', 'Another LMMS render is active. Wait for it to finish and retry.');
      try {
        if (mac) {
          // Darwin sys/fcntl.h. Node 24 does not export these two flags.
          // Lock atomically on open and keep the file descriptor for the whole child lifetime.
          const O_SHLOCK = 0x10, O_EXLOCK = 0x20;
          const flags = constants.O_CREAT | constants.O_RDWR | constants.O_NOFOLLOW | constants.O_NONBLOCK;
          handle = await open(file, flags | (samples ? O_EXLOCK : O_SHLOCK), 0o600);
        } else {
          // BEGIN alone does not acquire a shared lock.
          db.exec(samples ? 'BEGIN EXCLUSIVE' : 'BEGIN; SELECT count(*) FROM sqlite_schema');
        }
        break;
      } catch (error) {
        if (db?.isTransaction) db.exec('ROLLBACK');
        if (mac ? !['EWOULDBLOCK', 'EAGAIN'].includes(error.code) : error.errcode !== 5) throw error;
        // Charge only contention to the native invocation's timeout.
        deadline ??= performance.now() + timeoutMs;
        await sleep(Math.min(remaining, 60));
      }
    }
    // Only acquisition is retried. An uncertain native effect is never replayed.
    const budget = Math.floor(deadline === undefined ? timeoutMs : deadline - performance.now());
    if (budget <= 0) throw new LmmsCliError('render-busy', 'No time left to start the LMMS render.');
    return await job(budget);
  } finally {
    if (handle) await handle.close();
    db?.close();
  }
}

export async function render({ lmms, project, output, sampleRate, format, loop, cwd, timeoutMs, samples = false }) {
  const options = { project, output, sampleRate, format, loop };
  renderArgs(options);
  return withRenderSlot({ samples, timeoutMs }, async remaining => {
    // Another request could have created the destination while this one waited.
    const args = renderArgs(options);
    try {
      await run(lmms, args, { cwd, timeout: remaining, windowsHide: true, maxBuffer: 64 * 1024 * 1024 });
    } catch (error) {
      const wrapped = explain(error, lmms, 'rendering', Math.round(remaining / 1000));
      wrapped.killed = Boolean(error.killed);
      throw wrapped;
    }
    if (!existsSync(output)) throw new LmmsCliError('no-file', 'LMMS reported success but wrote no audio file.');
  });
}

// `lmms upgrade <in> <out>` loads the file through LMMS's own reader and upgrade steps and writes it out.
// Snoop uses it to prove LMMS accepts a project, and to produce LMMS 1.3 files in tests.
export function upgradeArgs({ input, output }) {
  checkPaths(input, output);
  return ['upgrade', input, output];
}

export async function upgrade({ lmms, input, output, timeoutMs = 60000 }) {
  try {
    const { stdout, stderr } = await run(lmms, upgradeArgs({ input, output }), { timeout: timeoutMs, windowsHide: true, maxBuffer: 64 * 1024 * 1024 });
    if (!existsSync(output)) throw new LmmsCliError('no-file', 'LMMS did not write the upgraded file.');
    return { stdout, stderr };
  } catch (error) {
    throw explain(error, lmms, 'upgrade', Math.round(timeoutMs / 1000));
  }
}

export async function version({ lmms, timeoutMs = 20000 }) {
  try {
    const { stdout } = await run(lmms, ['--version'], { timeout: timeoutMs, windowsHide: true });
    return stdout.match(/LMMS\s+([0-9][^\s]*)/)?.[1] ?? null;
  } catch (error) {
    throw explain(error, lmms, 'version check', Math.round(timeoutMs / 1000));
  }
}
