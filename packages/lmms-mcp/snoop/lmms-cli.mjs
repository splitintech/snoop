// Every LMMS command-line call goes through here.
//
// Without -o, LMMS 1.3 `render` picks its own output path. `lmms --help` says it overwrites the input file;
// 1.3.0-alpha.2 on macOS writes <project>.<format> beside the project and silently replaces any file
// already there (checked by npm run qualify:lmms). So every render and upgrade writes to an explicit output path that must differ from the
// input and must not exist yet. Nothing in Snoop calls LMMS any other way.
import { execFile } from 'node:child_process';
import { existsSync } from 'node:fs';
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

export async function render({ lmms, project, output, sampleRate, format, loop, cwd, timeoutMs }) {
  const args = renderArgs({ project, output, sampleRate, format, loop });
  try {
    await run(lmms, args, { cwd, timeout: timeoutMs, windowsHide: true, maxBuffer: 64 * 1024 * 1024 });
  } catch (error) {
    const wrapped = explain(error, lmms, 'rendering', Math.round((timeoutMs ?? 0) / 1000));
    wrapped.killed = Boolean(error.killed);
    throw wrapped;
  }
  if (!existsSync(output)) throw new LmmsCliError('no-file', 'LMMS reported success but wrote no audio file.');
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
