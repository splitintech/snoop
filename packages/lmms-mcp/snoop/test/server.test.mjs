// The running server against the contract: it lists exactly the LMMS tools of
// contracts/parity-map.json (owner-opt-in ones only when enabled), each with its toolset, and
// tool names in its text are the lmms_ ones.
import assert from 'node:assert/strict';
import { readFile, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { Client, StdioClientTransport } from '../test-client.mjs';
import { serverPath } from './helpers.mjs';

const parityMap = JSON.parse(await readFile(new URL('../../../../contracts/parity-map.json', import.meta.url), 'utf8'));
const toolsets = parityMap.toolsets;
const lmmsTools = new Map(parityMap.tools.filter(entry => entry.canonical?.startsWith('lmms_')).map(entry => [entry.canonical, entry.toolset]));

async function withServer(env, run) {
  const workspace = await mkdtemp(path.join(tmpdir(), 'snoop-server-'));
  const client = new Client({ name: 'snoop-contract', version: '0' }, { toolPrefix: '' });
  try {
    await client.connect(new StdioClientTransport({ command: process.execPath, args: [serverPath], env: { ...process.env, LMMS_WORKSPACE: workspace, SNOOP_ENABLE_LMMS_VST3: '', SNOOP_ENABLE_LMMS_NETWORK: '', SNOOP_LMMS_TOOLSETS: '', ...env } }));
    return await run(client);
  } finally {
    await client.close();
    await rm(workspace, { recursive: true, force: true });
  }
}
const optIn = name => (toolsets[name]?.availability ?? 'default') === 'owner-opt-in';

test('the server lists every LMMS tool of the parity map, each with its toolset, owner-opt-in ones hidden', async () => {
  await withServer({}, async client => {
    const { tools } = await client.listTools();
    const listed = new Map(tools.map(tool => [tool.name, tool._meta?.['snoop/toolset']]));
    const expected = [...lmmsTools].filter(([, toolset]) => !optIn(toolset));
    assert.deepEqual([...listed.keys()].sort(), expected.map(([name]) => name).sort());
    for (const [name, toolset] of expected) assert.equal(listed.get(name), toolset, name);
    for (const tool of tools) assert.ok(tool._meta?.['snoop/upstream'], `${tool.name} names its upstream tool`);
    // Descriptions mention other tools by their lmms_ names.
    const bare = new Set([...lmmsTools.keys()].map(name => name.slice(5)).filter(name => name.includes('_')));
    for (const tool of tools) {
      for (const word of tool.description.match(/(?<![\w/.-])[a-z0-9]+(?:_[a-z0-9]+)+(?![\w-])/g) ?? []) {
        assert.ok(!bare.has(word), `${tool.name} mentions ${word} without the lmms_ prefix`);
      }
    }
    assert.match(await client.getInstructions(), /lmms_get_started/);
  });
});

test('an owner opt-in shows the network tools, and SNOOP_LMMS_TOOLSETS narrows the list', async () => {
  await withServer({ SNOOP_ENABLE_LMMS_NETWORK: '1' }, async client => {
    assert.ok(!(await client.listTools()).tools.some(t => t.name === 'lmms_render_vst3_stems'));
  });
  await withServer({ SNOOP_ENABLE_LMMS_VST3: '1', SNOOP_ENABLE_LMMS_NETWORK: '1' }, async client => {
    const { tools } = await client.listTools();
    assert.equal(tools.length, lmmsTools.size);
  });
  await withServer({ SNOOP_LMMS_TOOLSETS: 'core,notes' }, async client => {
    const { tools } = await client.listTools();
    assert.ok(tools.length > 5);
    assert.ok(tools.every(tool => ['lmms.core', 'lmms.notes'].includes(tool._meta['snoop/toolset'])));
  });
});

test('live tools answer that the snoop-lmms-bridge plug-in is required', async () => {
  await withServer({ SNOOP_LMMS_BRIDGE_SOCKET: '' }, async client => {
    const result = await client.callTool({ name: 'lmms_live_transport', arguments: { action: 'play' } });
    assert.equal(result.isError, true);
    assert.match(result.content[0].text, /snoop-lmms-bridge/);
    assert.match(result.content[0].text, /lmms_open_in_lmms/);
  });
});
