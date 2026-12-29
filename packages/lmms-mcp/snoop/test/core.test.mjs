// Snoop's own layer under the LMMS server: defaults, the LMMS command line, tool naming and gating,
// the live bridge transport and the edit history.
import assert from 'node:assert/strict';
import { chmod, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { z } from 'zod';
import { lmmsExecutable, lmmsPluginDirectory, workspaceRoot, MAC_LMMS } from '../config.mjs';
import { LmmsCliError, renderArgs, upgradeArgs, render } from '../lmms-cli.mjs';
import { canonicalName, createRegistry, optInVariable, textRewriter, toolsetPolicy } from '../registry.mjs';
import { BRIDGE_ENV, BridgeRequired, bridgeCall, bridgeStatus } from '../live.mjs';
import { createLineage } from '../lineage.mjs';

const temp = () => mkdtemp(path.join(tmpdir(), 'snoop-core-'));

test('LMMS is found in the macOS app bundle by default, with its plug-ins inside the bundle', () => {
  assert.equal(lmmsExecutable({}, 'darwin'), MAC_LMMS);
  assert.equal(lmmsExecutable({ LMMS_EXECUTABLE: '/opt/lmms' }, 'darwin'), '/opt/lmms');
  assert.equal(lmmsPluginDirectory(MAC_LMMS, {}), '/Applications/LMMS.app/Contents/lib/lmms');
  assert.equal(lmmsPluginDirectory('/usr/bin/lmms', {}), '/usr/bin/plugins');
  assert.equal(workspaceRoot({ LMMS_WORKSPACE: '/tmp/a' }, { create: false }), path.resolve('/tmp/a'));
  assert.equal(workspaceRoot({ SNOOP_SONGS_DIR: '/tmp/songs' }, { create: false }), path.resolve('/tmp/songs/lmms'));
});

test('every LMMS render writes to a new file named with -o, never over the project', async () => {
  const folder = await temp();
  try {
    const project = path.join(folder, 'song.mmp');
    const args = renderArgs({ project, output: path.join(folder, 'song.wav') });
    assert.deepEqual(args.slice(-2), ['-o', path.join(folder, 'song.wav')]);
    assert.equal(args[0], 'render');
    const code = fn => { try { fn(); } catch (error) { assert.ok(error instanceof LmmsCliError); return error.code; } return null; };
    assert.equal(code(() => renderArgs({ project })), 'no-output');
    assert.equal(code(() => renderArgs({ project, output: project })), 'same-path');
    await writeFile(path.join(folder, 'taken.wav'), '');
    assert.equal(code(() => renderArgs({ project, output: path.join(folder, 'taken.wav') })), 'exists');
    assert.equal(code(() => renderArgs({ project, output: path.join(folder, 'x.aiff'), format: 'aiff' })), 'format');
    assert.equal(code(() => upgradeArgs({ input: project, output: project })), 'same-path');
    await assert.rejects(render({ lmms: path.join(folder, 'no-lmms'), project, output: path.join(folder, 'out.wav') }), error => error.code === 'not-found');
  } finally {
    await rm(folder, { recursive: true, force: true });
  }
});

test('tools are named lmms_<name>, and owner-opt-in toolsets stay hidden until enabled', () => {
  assert.equal(canonicalName('render_mix'), 'lmms_render_mix');
  assert.equal(canonicalName('lmms_render_mix'), 'lmms_render_mix');
  assert.equal(optInVariable('lmms.network'), 'SNOOP_ENABLE_LMMS_NETWORK');
  const allowed = toolsetPolicy({});
  assert.equal(allowed('lmms.core'), true);
  assert.equal(allowed('lmms.network'), false);
  assert.equal(toolsetPolicy({ SNOOP_ENABLE_LMMS_NETWORK: 'yes' })('lmms.network'), true);
  const narrow = toolsetPolicy({ SNOOP_LMMS_TOOLSETS: 'core, notes' });
  assert.equal(narrow('lmms.core'), true);
  assert.equal(narrow('lmms.notes'), true);
  assert.equal(narrow('lmms.mixing'), false);
  assert.throws(() => toolsetPolicy({ SNOOP_LMMS_TOOLSETS: 'nonsense' }), /unknown toolset/);
});

test('tool names in text are rewritten to their lmms_ names, file names and plain words are not', () => {
  const rewrite = textRewriter(['get_started', 'render_mix', 'undo', 'loop_prep']);
  assert.equal(rewrite('Call get_started, then render_mix.'), 'Call lmms_get_started, then lmms_render_mix.');
  assert.equal(rewrite('You can undo it.'), 'You can undo it.');
  assert.equal(rewrite('See tools/loop_prep.mjs and lmms_render_mix.'), 'See tools/loop_prep.mjs and lmms_render_mix.');
});

test('the registry refuses duplicate names and tools without a toolset', () => {
  const definition = name => ({ name, description: name, inputSchema: { a: z.string() }, handler: async () => ({ content: [] }) });
  assert.throws(() => createRegistry({ definitions: [definition('render_mix'), definition('lmms_render_mix')], instructions: '', serverName: 't', version: '0' }), /Two tools/);
  assert.throws(() => createRegistry({ definitions: [definition('no_such_tool')], instructions: '', serverName: 't', version: '0' }), /has no toolset/);
  const registry = createRegistry({ definitions: [definition('render_mix'), definition('fetch_kit')], instructions: 'Use render_mix.', serverName: 't', version: '0', env: {} });
  assert.deepEqual(registry.tools.map(tool => tool.name), ['lmms_render_mix']);
  assert.deepEqual(registry.hidden, [{ name: 'lmms_fetch_kit', toolset: 'lmms.network' }]);
});

test('live tools explain that the bridge is required until its socket exists', async () => {
  assert.equal(bridgeStatus({}).configured, false);
  assert.match(bridgeStatus({ [BRIDGE_ENV]: '/nonexistent/socket' }).reason, /No socket/);
  await assert.rejects(bridgeCall('transport', {}, { env: {} }), error => error instanceof BridgeRequired && error.code === 'bridge-required' && /snoop-lmms-bridge/.test(error.message));
});

test('live tools speak one JSON line each way with the bridge', async () => {
  const folder = await temp();
  const socket = path.join(folder, 'bridge.sock');
  const server = createServer(connection => {
    connection.setEncoding('utf8');
    let buffer = '';
    connection.on('data', chunk => {
      buffer += chunk;
      if (!buffer.includes('\n')) return;
      const request = JSON.parse(buffer.slice(0, buffer.indexOf('\n')));
      connection.end(JSON.stringify(request.cmd === 'fail' ? { ok: false, error: 'refused' } : { ok: true, echo: request }) + '\n');
    });
  });
  await new Promise(resolve => server.listen(socket, resolve));
  await chmod(socket, 0o600);
  try {
    const env = { [BRIDGE_ENV]: socket };
    assert.equal(bridgeStatus(env).configured, true);
    assert.deepEqual((await bridgeCall('transport', { action: 'play' }, { env })).echo, { cmd: 'transport', args: { action: 'play' } });
    await assert.rejects(bridgeCall('fail', {}, { env }), /refused/);
  } finally {
    await new Promise(resolve => server.close(resolve));
    await rm(folder, { recursive: true, force: true });
  }
});

test('undo restores the file an edit started from, and refuses when that file changed', async () => {
  const root = await temp();
  try {
    const lineage = createLineage(root);
    await writeFile(path.join(root, 'a.mmp'), 'A');
    await writeFile(path.join(root, 'b.mmp'), 'B');
    await lineage.record({ source: path.join(root, 'a.mmp'), output: path.join(root, 'b.mmp'), tool: 'add_notes' });
    assert.deepEqual(await lineage.history('b.mmp'), [{ project: 'a.mmp', tool: 'add_notes', time: (await lineage.history('b.mmp'))[0].time }]);
    const undone = await lineage.undo({ project: 'b.mmp', output: 'c.mmp' });
    assert.equal(undone.restored, 'a.mmp');
    await assert.rejects(lineage.undo({ project: 'b.mmp', output: 'c.mmp' }), /EEXIST|exists/);
    await assert.rejects(lineage.undo({ project: 'b.mmp', output: 'd.mmp', steps: 2 }), /Only 1 step/);
    await assert.rejects(lineage.undo({ project: 'b.mmp', output: 'd.mmp', steps: 41 }), /steps must be/);
    await writeFile(path.join(root, 'a.mmp'), 'changed');
    await assert.rejects(lineage.undo({ project: 'b.mmp', output: 'e.mmp' }), /has changed/);
    await writeFile(path.join(root, 'b.mmp'), 'B2');
    await assert.rejects(lineage.undo({ project: 'b.mmp', output: 'f.mmp' }), /No edit history/);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test('native sample renders exclude other processes, release on exit and never replay a failed job', async t => {
  const { spawn } = await import('node:child_process');
  const { once } = await import('node:events');
  const { withRenderSlot } = await import('../lmms-cli.mjs');
  const dir = await temp();
  t.after(() => rm(dir, { recursive: true, force: true }));
  const gate = (samples, job, timeoutMs = 3000) => withRenderSlot({ samples, timeoutMs, temp: dir }, job);
  assert.equal(await gate(true, budget => budget, 1), 1);
  await gate(false, async () => {
    assert.equal(await gate(false, () => 'parallel'), 'parallel');
    await assert.rejects(gate(true, assert.fail, 120), { code: 'render-busy' });
  });
  const source = `
    import { withRenderSlot } from ${JSON.stringify(new URL('../lmms-cli.mjs', import.meta.url).href)};
    await withRenderSlot({samples:true, temp:process.argv[1]}, async () => {
      process.send('locked');
      process.on('message', () => process.exit(0));
      await new Promise(() => {});
    });`;
  const child = spawn(process.execPath, ['--input-type=module', '-e', source, dir],
    { stdio: ['ignore', 'ignore', 'inherit', 'ipc'] });
  const closed = once(child, 'exit');
  t.after(async () => {
    if (child.exitCode === null && !child.signalCode) child.kill();
    await closed;
  });
  const ready = await Promise.race([once(child, 'message', { signal: AbortSignal.timeout(10000) }), closed]);
  assert.equal(ready[0], 'locked');
  await assert.rejects(gate(false, assert.fail, 150), { code: 'render-busy' });
  await assert.rejects(gate(true, assert.fail, 150), { code: 'render-busy' });
  let started = 0;
  const waiting = gate(true, () => ++started);
  child.send('quit');
  await closed;
  assert.equal(await waiting, 1);
  // A busy error raised by the job itself is not lock contention.
  await assert.rejects(gate(true, () => { started++; throw Object.assign(new Error('native failure'), { errcode: 5 }); }),
    /native failure/);
  assert.equal(started, 2);
  assert.equal(await gate(false, () => 'free'), 'free');
});
