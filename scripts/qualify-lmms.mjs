#!/usr/bin/env node
// Qualify snoop-lmms-mcp against the real LMMS on this Mac.
//
// It drives the server over MCP the way a client does, on a temporary workspace, and checks:
//   1. an original 8-bar, 124 BPM song (drums, bass, chords) is written and LMMS reads it;
//   2. the mix renders to a new file at the song's length;
//   3. the stems add back up to the mix;
//   4. no project or audio file that existed before a step is changed by it;
//   5. a Snoop edit of an LMMS 1.3 file stays 1.3 and sounds the same as the 1.2 original;
//   6. every LMMS render goes to a new path given with -o, and an existing file is never written.
//
// Usage: npm run qualify:lmms [-- --record docs/evidence/lmms-qualification.json]
// --record writes the results as JSON. Paths in it are relative to the temporary workspace, so it holds
// no user names. Exits 1 when a check fails and 2 when LMMS is not installed.
import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { copyFile, mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { arch, platform, tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { decodeWav } from '../packages/lmms-mcp/audio.mjs';
import { lmmsExecutable } from '../packages/lmms-mcp/snoop/config.mjs';
import * as lmmsCli from '../packages/lmms-mcp/snoop/lmms-cli.mjs';
import { Client, StdioClientTransport } from '../packages/lmms-mcp/snoop/test-client.mjs';

const run = promisify(execFile);
const repo = fileURLToPath(new URL('..', import.meta.url));
const serverPath = path.join(repo, 'packages/lmms-mcp/server.mjs');
const recordAt = (() => {
  const index = process.argv.indexOf('--record');
  return index === -1 ? null : path.resolve(process.argv[index + 1] ?? 'docs/evidence/lmms-qualification.json');
})();

const BPM = 124;
const BARS = 8;
const SONG_SECONDS = BARS * 4 * 60 / BPM;
// The stems are rendered separately, so their sum differs from the mix only by the rounding of each
// 16-bit file.
const STEM_RESIDUAL_LIMIT_DB = -60;
// A 1.2 project and its Snoop-edited 1.3 copy must render the same audio, within float rounding,
// unless two renders of the same file already differ (then the copy may differ by no more than that).
const DIALECT_RESIDUAL_LIMIT_DB = -60;

const sha256 = buffer => createHash('sha256').update(buffer).digest('hex');
const results = [];
const check = (id, title, pass, detail) => {
  results.push({ id, title, pass: Boolean(pass), detail });
  console.log(`${pass ? 'PASS' : 'FAIL'}  ${title}${detail?.summary ? ` (${detail.summary})` : ''}`);
};

// Every project, audio and MIDI file in the workspace with its hash, so a step can prove it changed
// none of them. The server's own append-only logs (catalog/catalog.jsonl, .snoop/history.jsonl) are
// meant to grow and are not counted.
const userFile = /\.(?:mmpz?|xpf|xiz|wav|ogg|flac|mp3|mid|midi|sf2|sf3)$/i;
async function snapshot(dir, base = dir, into = new Map()) {
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) await snapshot(full, base, into);
    else if (userFile.test(entry.name)) into.set(path.relative(base, full), sha256(await readFile(full)));
  }
  return into;
}
function changedSince(before, after) {
  return [...before].filter(([file, hash]) => after.get(file) !== hash).map(([file]) => file);
}

// Residual of b against a, in dB relative to a's RMS, over both channels and the shorter length.
function residualDb(a, b) {
  const frames = Math.min(a.frames, b.frames);
  let signal = 0, error = 0;
  for (let ch = 0; ch < a.channels.length; ch++) {
    const x = a.channels[ch], y = b.channels[Math.min(ch, b.channels.length - 1)];
    for (let i = 0; i < frames; i++) { signal += x[i] * x[i]; error += (x[i] - y[i]) ** 2; }
  }
  if (!signal) return null;
  if (!error) return -Infinity;
  return 10 * Math.log10(error / signal);
}
const dbText = value => value === null ? 'silent' : value === -Infinity ? 'identical' : `${value.toFixed(1)} dB`;
function sum(stems) {
  const frames = Math.max(...stems.map(s => s.frames));
  const count = Math.max(...stems.map(s => s.channels.length));
  const channels = Array.from({ length: count }, () => new Float32Array(frames));
  for (const stem of stems) {
    for (let ch = 0; ch < count; ch++) {
      const source = stem.channels[Math.min(ch, stem.channels.length - 1)];
      for (let i = 0; i < stem.frames; i++) channels[ch][i] += source[i];
    }
  }
  return { sampleRate: stems[0].sampleRate, channels, frames };
}

async function machine(lmms) {
  const lmmsVersion = (await run(lmms, ['--version']).catch(error => ({ stdout: error.stdout ?? '' }))).stdout.split('\n')[0].trim();
  const macos = platform() === 'darwin' ? (await run('sw_vers', ['-productVersion'])).stdout.trim() : null;
  return { lmms: lmmsVersion, lmmsExecutable: lmms.startsWith('/Applications/') ? lmms : path.basename(lmms), macos, arch: arch(), node: process.version };
}

async function main() {
  const lmms = lmmsExecutable();
  if (!path.isAbsolute(lmms) || !existsSync(lmms)) {
    console.error(`LMMS was not found at ${lmms}. Install LMMS or set LMMS_EXECUTABLE.`);
    process.exit(2);
  }
  const started = Date.now();
  const workspace = await mkdtemp(path.join(tmpdir(), 'snoop-qualify-lmms-'));
  const file = name => path.join(workspace, name);
  const client = new Client({ name: 'snoop-qualify-lmms', version: '0' });
  await client.connect(new StdioClientTransport({ command: process.execPath, args: [serverPath], env: { ...process.env, LMMS_WORKSPACE: workspace, LMMS_EXECUTABLE: lmms } }));
  const call = async (name, args, timeout = 600000) => {
    const result = await client.callTool({ name, arguments: args }, undefined, { timeout });
    if (result.isError) throw new Error(`${name}: ${result.content[0].text}`);
    return JSON.parse(result.content[0].text);
  };
  const refused = async (name, args) => {
    const result = await client.callTool({ name, arguments: args }, undefined, { timeout: 600000 });
    return result.isError ? result.content[0].text : null;
  };
  // Runs one step and records whether any file that existed before it was changed or removed.
  const untouched = [];
  const step = async (label, work) => {
    const before = await snapshot(workspace);
    const value = await work();
    const changed = changedSince(before, await snapshot(workspace));
    untouched.push({ step: label, filesBefore: before.size, changed });
    return value;
  };

  try {
    // 1. An original song, written by Snoop and read by LMMS.
    const created = await step('create_project', () => call('create_project', {
      output: 'qualify.mmp', bpm: BPM, lengthBars: BARS,
      tracks: [
        { name: 'Kick', voice: 'kick', role: 'drums', volume: 90, patterns: [{ name: 'Kick', bar: 0, bars: BARS, steps: { grid: 'x---x---x---x---' } }] },
        { name: 'Clap', voice: 'clap', role: 'drums', volume: 70, patterns: [{ name: 'Clap', bar: 0, bars: BARS, steps: { grid: '----x-------x---' } }] },
        { name: 'Hat', voice: 'hat', role: 'drums', volume: 45, patterns: [{ name: 'Hat', bar: 0, bars: BARS, steps: { grid: '--x---x---x---x-' } }] },
        { name: 'Bass', voice: 'bass', role: 'bass', volume: 70, patterns: [{ name: 'Bass', bar: 0, bars: BARS, chords: { progression: 'Am F C G', style: 'bass', figure: 'eighths', octave: 2 } }] },
        { name: 'Chords', voice: 'pad', role: 'harmony', volume: 50, patterns: [{ name: 'Chords', bar: 0, bars: BARS, chords: { progression: 'Am F C G', style: 'block', octave: 4 } }] },
      ],
    }));
    const valid = await call('validate_project', { project: 'qualify.mmp', checkWithLmms: true });
    check('song', `Original ${BARS}-bar ${BPM} BPM song is written and LMMS reads it`,
      created.lengthBars === BARS && valid.ok && valid.lmms?.reads === true,
      { summary: `${created.lengthBars} bars, ${created.lengthSeconds} s, lmms upgrade read it: ${valid.lmms?.reads}`, created: { lengthBars: created.lengthBars, lengthSeconds: created.lengthSeconds }, issues: valid.issues, lmms: valid.lmms });

    // 2. The mix.
    const projectHash = sha256(await readFile(file('qualify.mmp')));
    const mix = await step('render_mix', () => call('render_mix', { project: 'qualify.mmp', output: 'mix.wav' }));
    const mixAudio = decodeWav(await readFile(file('mix.wav')));
    const mixSeconds = mixAudio.frames / mixAudio.sampleRate;
    check('mix', 'Mix renders to a new WAV at the song length',
      Math.abs(mixSeconds - SONG_SECONDS) < 0.05 && mix.peakDbfs > -40 && !mix.warnings,
      { summary: `${mixSeconds.toFixed(3)} s for ${SONG_SECONDS.toFixed(3)} s, peak ${mix.peakDbfs} dBFS, ${mix.integratedLufs} LUFS`, durationSeconds: mixSeconds, expectedSeconds: SONG_SECONDS, peakDbfs: mix.peakDbfs, integratedLufs: mix.integratedLufs, sampleRate: mixAudio.sampleRate, warnings: mix.warnings ?? [] });

    // 3. Stems add up to the mix.
    const stems = await step('render_stems', () => call('render_stems', { project: 'qualify.mmp', outputDirectory: 'stems' }));
    const stemAudio = await Promise.all(stems.stems.map(async s => decodeWav(await readFile(file(path.join('stems', s.file))))));
    const sameLength = stemAudio.every(s => s.frames === mixAudio.frames);
    const stemResidual = residualDb(mixAudio, sum(stemAudio));
    check('stems', 'Stems are aligned and add back up to the mix',
      stems.stems.length === 5 && sameLength && stemResidual !== null && stemResidual <= STEM_RESIDUAL_LIMIT_DB,
      { summary: `${stems.stems.length} stems${sameLength ? '' : ' of different lengths'}, residual ${dbText(stemResidual)} (limit ${STEM_RESIDUAL_LIMIT_DB} dB)`, stems: stems.stems.map(s => ({ file: s.file, track: s.track, peakDbfs: s.peakDbfs, frames: stemAudio[stems.stems.indexOf(s)].frames })), mixFrames: mixAudio.frames, sameLength, residualDb: stemResidual, limitDb: STEM_RESIDUAL_LIMIT_DB });

    // 5. 1.3 dialect: LMMS upgrades the 1.2 file, Snoop edits the 1.3 copy, both must sound the same.
    await lmmsCli.upgrade({ lmms, input: file('qualify.mmp'), output: file('qualify-v13.mmp'), cwd: workspace, timeoutMs: 120000 });
    await step('edit 1.3 copy', () => call('set_song', { project: 'qualify-v13.mmp', output: 'qualify-v13-edited.mmp', notes: 'Edited by Snoop qualification.' }));
    const edited = await readFile(file('qualify-v13-edited.mmp'), 'utf8');
    const upgraded = await readFile(file('qualify-v13.mmp'), 'utf8');
    const rootOf = text => {
      const tag = text.match(/<lmms-project\b[^>]*>/)?.[0] ?? '';
      return { version: tag.match(/\bversion="([^"]*)"/)?.[1], creatorversion: tag.match(/\bcreatorversion="([^"]*)"/)?.[1] };
    };
    const editedValid = await call('validate_project', { project: 'qualify-v13-edited.mmp', checkWithLmms: true });
    const a = await step('render 1.2', () => call('render_mix', { project: 'qualify.mmp', output: 'dialect-v12.wav' }));
    const again = await step('render 1.2 again', () => call('render_mix', { project: 'qualify.mmp', output: 'dialect-v12-again.wav' }));
    const b = await step('render edited 1.3', () => call('render_mix', { project: 'qualify-v13-edited.mmp', output: 'dialect-v13-edited.wav' }));
    const legacyAudio = decodeWav(await readFile(file(a.audio)));
    const baseline = residualDb(legacyAudio, decodeWav(await readFile(file(again.audio))));
    const dialect = residualDb(legacyAudio, decodeWav(await readFile(file(b.audio))));
    const limit = Math.max(DIALECT_RESIDUAL_LIMIT_DB, baseline === -Infinity || baseline === null ? -Infinity : baseline + 3);
    const editedRoot = rootOf(edited), upgradedRoot = rootOf(upgraded);
    check('dialect', 'A Snoop edit of an LMMS 1.3 file stays 1.3 and sounds like the 1.2 original',
      editedRoot.version === upgradedRoot.version && editedRoot.creatorversion === upgradedRoot.creatorversion &&
        editedValid.lmms?.reads === true && edited.includes('Edited by Snoop qualification.') && dialect !== null && dialect <= limit,
      { summary: `1.3 root kept (${editedRoot.version}, ${editedRoot.creatorversion}); residual ${dbText(dialect)}; same file rendered twice ${dbText(baseline)}`, upgradedRoot, editedRoot, residualDb: dialect, repeatRenderResidualDb: baseline, limitDb: limit, lmmsReadsEdited: editedValid.lmms?.reads });

    // 6. -o: the CLI wrapper refuses a missing, identical or existing output, the server refuses to
    // overwrite, and an attempted render over an existing file leaves it as it was.
    const refusals = {};
    for (const [label, args] of [['no output', { project: file('qualify.mmp') }], ['same path', { project: file('qualify.mmp'), output: file('qualify.mmp') }], ['existing output', { project: file('qualify.mmp'), output: file('mix.wav') }]]) {
      try { lmmsCli.renderArgs(args); refusals[label] = null; } catch (error) { refusals[label] = error.code; }
    }
    const mixHash = sha256(await readFile(file('mix.wav')));
    let realRefusal = null;
    try { await lmmsCli.render({ lmms, project: file('qualify.mmp'), output: file('mix.wav'), cwd: workspace, timeoutMs: 120000 }); } catch (error) { realRefusal = error.code; }
    const serverRefusal = await refused('render_mix', { project: 'qualify.mmp', output: 'mix.wav' });
    const args = lmmsCli.renderArgs({ project: file('qualify.mmp'), output: file('fresh.wav') });
    const oIndex = args.indexOf('-o');
    // Why the rule exists: without -o LMMS chooses the output path itself. Its help says it overwrites the
    // input file; this records what the installed LMMS does to the project and to a file already at
    // <project>.wav, on a scratch copy outside the workspace.
    const scratch = await mkdtemp(path.join(tmpdir(), 'snoop-qualify-scratch-'));
    let upstream;
    try {
      const copy = path.join(scratch, 'copy.mmp'), neighbour = path.join(scratch, 'copy.wav');
      await copyFile(file('qualify.mmp'), copy);
      await writeFile(neighbour, 'a file that was here first\n');
      const projectBefore = sha256(await readFile(copy)), neighbourBefore = sha256(await readFile(neighbour));
      await run(lmms, ['render', copy, '-f', 'wav'], { cwd: scratch, timeout: 120000 }).catch(() => {});
      const projectNow = await readFile(copy).catch(() => null), neighbourNow = await readFile(neighbour).catch(() => null);
      upstream = {
        projectOverwritten: !projectNow || sha256(projectNow) !== projectBefore,
        existingWavReplaced: !neighbourNow || sha256(neighbourNow) !== neighbourBefore,
        replacedWith: neighbourNow?.toString('ascii', 0, 4) === 'RIFF' ? 'WAV audio' : null,
      };
    } finally {
      await rm(scratch, { recursive: true, force: true });
    }
    check('output-flag', 'Every LMMS render is given a new -o path; existing files are never written',
      refusals['no output'] === 'no-output' && refusals['same path'] === 'same-path' && refusals['existing output'] === 'exists' &&
        realRefusal === 'exists' && sha256(await readFile(file('mix.wav'))) === mixHash && /already exists/i.test(serverRefusal ?? '') &&
        oIndex !== -1 && args[oIndex + 1] === file('fresh.wav'),
      { summary: `wrapper refusals ${JSON.stringify(refusals)}; server: "${serverRefusal}"; without -o LMMS overwrote the project: ${upstream.projectOverwritten}, replaced an existing copy.wav: ${upstream.existingWavReplaced}`, wrapperRefusals: refusals, realRenderRefusal: realRefusal, serverRefusal, upstreamWithoutOutputFlag: upstream });
    // 4. Nothing that existed before a step was changed by it (checked last, so it covers every step).
    const projectAfter = sha256(await readFile(file('qualify.mmp')));
    const changes = untouched.filter(entry => entry.changed.length);
    check('inputs', 'Renders and edits leave every existing file unchanged',
      projectAfter === projectHash && !changes.length,
      { summary: changes.length ? `changed: ${changes.map(c => `${c.step}: ${c.changed.join(', ')}`).join('; ')}` : `${untouched.length} steps checked`, steps: untouched });
  } catch (error) {
    check('run', 'Qualification ran to the end', false, { summary: error.message });
  } finally {
    await client.close().catch(() => {});
    await rm(workspace, { recursive: true, force: true });
  }

  const passed = results.every(r => r.pass);
  const evidence = {
    qualification: 'snoop-lmms-mcp against the real LMMS',
    date: new Date().toISOString(),
    seconds: Math.round((Date.now() - started) / 1000),
    machine: await machine(lmms),
    passed,
    checks: results,
  };
  console.log(`\n${results.filter(r => r.pass).length}/${results.length} checks passed in ${evidence.seconds} s on ${evidence.machine.lmms}.`);
  if (recordAt) {
    await mkdir(path.dirname(recordAt), { recursive: true });
    await writeFile(recordAt, JSON.stringify(evidence, (key, value) => value === -Infinity ? 'identical' : value, 2) + '\n');
    console.log(`Recorded in ${path.relative(repo, recordAt)}`);
  }
  process.exit(passed ? 0 : 1);
}

await main();
