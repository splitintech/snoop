import assert from 'node:assert/strict';
import { chmod, mkdtemp, rm, symlink, writeFile } from 'node:fs/promises';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { BRIDGE_ENV, bridgeCall, bridgeStatus, BridgeRequired } from '../live.mjs';
import { Client, StdioClientTransport } from '../test-client.mjs';
import { serverPath } from './helpers.mjs';

async function listen(t, reply) {
  const dir = await mkdtemp(path.join(tmpdir(), 'snp-'));
  const file = path.join(dir, 'b');
  const calls = [];
  const server = createServer((socket) => {
    socket.on('error', () => {});
    let line = '';
    socket.setEncoding('utf8');
    socket.on('data', (chunk) => {
      line += chunk;
      if (!line.includes('\n')) return;
      calls.push(JSON.parse(line));
      reply(socket, calls.at(-1));
    });
  });
  await new Promise((resolve, reject) => server.once('error', reject).listen(file, resolve));
  await chmod(file, 0o600);
  t.after(async () => {
    await new Promise((resolve) => server.close(resolve));
    await rm(dir, { recursive: true, force: true });
  });
  return { env: { [BRIDGE_ENV]: file }, file, dir, calls };
}

test('refuse unsafe endpoints and overlong paths before sending any command', async (t) => {
  const { env, file, dir, calls } = await listen(t, (s) => s.end());
  await symlink(file, file + '-link');
  await writeFile(file + '-file', '');
  for (const socket of ['relative.sock', file + '-link', file + '-file', '/' + 'é'.repeat(52)]) {
    assert.equal(bridgeStatus({ [BRIDGE_ENV]: socket }).configured, false);
  }
  await chmod(file, 0o666);
  await assert.rejects(bridgeCall('transport', {}, { env }), BridgeRequired);
  await chmod(file, 0o600);
  await assert.rejects(bridgeCall('update_track', { name: 'é'.repeat(33000) }, { env }), /limit/);
  await chmod(dir, 0o755);
  await assert.rejects(bridgeCall('get_project_info', {}, { env }), BridgeRequired);
  assert.deepEqual(calls, []);
});

test('lost, malformed and timed-out write replies are uncertain and never replayed', async (t) => {
  const { env, calls } = await listen(t, (socket, { args }) => {
    if (args.mode === 'wait') return;
    if (args.mode === 'drop') return socket.end();
    socket.end(args.mode + '\n');
  });
  const cases = ['drop', 'malformed', '{}', '{"ok":true}\n{}', 'wait'];
  for (const mode of cases) {
    await assert.rejects(bridgeCall('update_track', { mode }, { env, timeoutMs: 400 }), /uncertain/i);
  }
  await assert.rejects(bridgeCall('get_notes', { mode: 'drop' }, { env }), (e) => !/uncertain/.test(e.message));
  assert.equal(calls.length, cases.length + 1);
});

test('fragmented utf8 and concurrent replies stay associated with their own sockets', async (t) => {
  const { env } = await listen(t, (s, { args }) => {
    const buffer = Buffer.from(JSON.stringify({ ok: true, text: '🎹' + args.i }) + '\n');
    const offset = buffer.indexOf('🎹') + 1;
    s.write(buffer.subarray(0, offset));
    setTimeout(() => s.end(buffer.subarray(offset)), args.i ? 5 : 20);
  });
  const replies = await Promise.all([0, 1].map((i) => bridgeCall('get_notes', { i }, { env })));
  assert.deepEqual(
    replies.map((r) => r.text),
    ['🎹0', '🎹1'],
  );
});

test('MCP routes every live tool, fences workspace files and rejects invalid batches before sending', async (t) => {
  const { env, calls, dir } = await listen(t, (s) => s.end('{"ok":true}\n'));
  const client = new Client();
  await client.connect(
    new StdioClientTransport({
      command: process.execPath,
      args: [serverPath],
      env: { ...process.env, ...env, LMMS_WORKSPACE: dir, SNOOP_LMMS_TOOLSETS: 'lmms.live' },
    }),
  );
  try {
    const token = { project_token: 'p' };
    const track = { ...token, track_index: 0 };
    const clip = { ...track, clip_index: 1 };
    const points = [{ pos: 0, value: 1 }];
    const call = (name, args) => client.callTool({ name: 'live_' + name, arguments: args });
    const wav = path.join(dir, 'tone.wav');
    await writeFile(wav, 'fixture');
    await symlink(wav, path.join(dir, 'alias.wav'));
    for (const [name, args] of [
      ['transport', { action: 'seek' }],
      ['inspect', { view: 'notes' }],
      ['parameters', { ...token, target_type: 'effect', target_index: 1 }],
      ['set_parameters', { ...token, values: [1, 2].map((value) => ({ model_id: 4, value })) }],
      ['load_instrument_file', { ...track, file: 'alias.wav' }],
    ])
      assert.equal((await call(name, args)).isError, true);
    assert.equal(calls.length, 0);
    const examples = [
      ['inspect', { view: 'project' }, 'get_project_info', {}],
      ['inspect', { view: 'arrangement' }, 'get_arrangement', {}],
      [
        'inspect',
        { view: 'notes', track_index: 1, pattern_index: 2 },
        'get_notes',
        { track_index: 1, pattern_index: 2 },
      ],
      ['transport', { action: 'play' }],
      ['update_track', { ...track, muted: true }],
      ['update_clip', { ...clip, name: 'new' }],
      ['replace_notes', { ...track, pattern_index: 0, notes: [] }],
      ['update_effect', { ...token, target_type: 'mixer', target_index: 1, effect_index: 2, enabled: false }],
      ['parameters', { ...token, target_type: 'song' }, 'get_parameters'],
      ['set_parameters', { ...token, values: [{ model_id: 1, value: true }] }],
      ['create_track', { ...token, type: 'sample' }],
      [
        'load_instrument_file',
        { ...track, file: 'tone.wav' },
        'load_instrument_file',
        { ...track, path: wav, preserve_name: true },
      ],
      [
        'add_automation',
        { ...track, points, pos_ticks: 0, length_ticks: 96, target_track_index: 1, target_parameter: 'volume' },
      ],
      ['read_automation', clip, 'get_automation'],
      ['edit_automation', { ...clip, points }, 'set_automation_points'],
    ];
    for (const [name, args, command = name, expected = args] of examples) {
      const response = await call(name, args);
      assert.ok(!response.isError, response.content[0].text);
      assert.deepEqual(calls.at(-1), { cmd: command, args: expected });
    }
    assert.equal(calls.length, examples.length);
  } finally {
    await client.close();
  }
});
