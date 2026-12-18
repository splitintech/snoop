// Shared test helpers: a server on a temporary workspace, and LMMS detection.
import { existsSync } from 'node:fs';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Client, StdioClientTransport } from '../test-client.mjs';
import { lmmsExecutable } from '../config.mjs';

export const serverPath = fileURLToPath(new URL('../../server.mjs', import.meta.url));
export const lmms = lmmsExecutable();
export const lmmsInstalled = path.isAbsolute(lmms) ? existsSync(lmms) : false;
export const skipWithoutLmms = lmmsInstalled ? false : `LMMS was not found at ${lmms} (set LMMS_EXECUTABLE)`;

export async function startServer(env = {}) {
  const workspace = await mkdtemp(path.join(tmpdir(), 'snoop-lmms-test-'));
  const client = new Client({ name: 'snoop-lmms-test', version: '0' });
  await client.connect(new StdioClientTransport({ command: process.execPath, args: [serverPath], env: { ...process.env, LMMS_WORKSPACE: workspace, ...env } }));
  const raw = (name, args = {}, timeout = 120000) => client.callTool({ name, arguments: args }, undefined, { timeout });
  const call = async (name, args = {}, timeout) => {
    const result = await raw(name, args, timeout);
    if (result.isError) throw new Error(`${name}: ${result.content[0].text}`);
    return JSON.parse(result.content[0].text);
  };
  const fail = async (name, args = {}) => {
    const result = await raw(name, args);
    if (!result.isError) throw new Error(`${name} was expected to fail but returned ${result.content[0].text}`);
    return result.content[0].text;
  };
  return {
    client, workspace, call, fail, raw,
    file: name => path.join(workspace, name),
    async close() {
      await client.close();
      await rm(workspace, { recursive: true, force: true });
    },
  };
}

// A mono 16-bit WAV of `seconds` of a quiet sine.
export async function writeWav(file, seconds, rate = 44100) {
  const frames = Math.round(seconds * rate);
  const data = Buffer.alloc(frames * 2);
  for (let i = 0; i < frames; i++) data.writeInt16LE(Math.round(Math.sin(i / rate * 2 * Math.PI * 220) * 8000), i * 2);
  const header = Buffer.alloc(44);
  header.write('RIFF', 0); header.writeUInt32LE(36 + data.length, 4); header.write('WAVE', 8);
  header.write('fmt ', 12); header.writeUInt32LE(16, 16); header.writeUInt16LE(1, 20); header.writeUInt16LE(1, 22);
  header.writeUInt32LE(rate, 24); header.writeUInt32LE(rate * 2, 28); header.writeUInt16LE(2, 32); header.writeUInt16LE(16, 34);
  header.write('data', 36); header.writeUInt32LE(data.length, 40);
  await writeFile(file, Buffer.concat([header, data]));
}
