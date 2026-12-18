// Transport for the lmms_live_* tools: they edit the project open in the LMMS window.
//
// LMMS has no control API of its own. The live tools talk to snoop-lmms-bridge, an LMMS plugin
// (GPL-2.0-or-later, bridges/lmms-bridge, Phase 7) ported from Jx9x/lmms-mcp-bridge, over a Unix
// socket with Jx9x's protocol: one JSON request line {"cmd", "args"}, one JSON reply line.
// Until the bridge is installed and SNOOP_LMMS_BRIDGE_SOCKET points at its socket, every live
// tool answers with an explanation instead of failing silently.
import { lstatSync } from 'node:fs';
import { createConnection } from 'node:net';

export const BRIDGE_ENV = 'SNOOP_LMMS_BRIDGE_SOCKET';
const REQUEST_LIMIT = 65536;
const RESPONSE_LIMIT = 16 * 1024 * 1024;

export class BridgeRequired extends Error {
  constructor(detail) {
    super(`This tool edits the project open in the LMMS window, which needs the snoop-lmms-bridge plugin (planned for Phase 7). ${detail} ` +
      'Until then, edit saved projects with the other lmms_ tools and open the result with lmms_open_in_lmms.');
    this.code = 'bridge-required';
  }
}

export function bridgeStatus(env = process.env) {
  const socket = env[BRIDGE_ENV];
  if (!socket) return { configured: false, socket: null, reason: `${BRIDGE_ENV} is not set.` };
  try {
    if (!lstatSync(socket).isSocket()) return { configured: false, socket, reason: `${socket} is not a socket.` };
  } catch {
    return { configured: false, socket, reason: `No socket at ${socket}: is LMMS running with the bridge loaded?` };
  }
  return { configured: true, socket, reason: null };
}

export function bridgeCall(command, args = {}, { env = process.env, timeoutMs = 5000 } = {}) {
  const status = bridgeStatus(env);
  if (!status.configured) return Promise.reject(new BridgeRequired(status.reason));
  const request = JSON.stringify({ cmd: command, args }) + '\n';
  if (Buffer.byteLength(request) > REQUEST_LIMIT) return Promise.reject(new Error('Live command exceeds the bridge request limit'));
  return new Promise((resolve, reject) => {
    const socket = createConnection(status.socket);
    let response = '';
    let settled = false;
    const finish = (error, value) => {
      if (settled) return;
      settled = true;
      socket.destroy();
      error ? reject(error) : resolve(value);
    };
    socket.setEncoding('utf8');
    socket.setTimeout(timeoutMs, () => finish(new Error('The LMMS bridge did not answer in time; the change may or may not have been applied.')));
    socket.on('error', error => finish(error));
    socket.on('end', () => finish(new Error('The LMMS bridge disconnected before it replied')));
    socket.on('connect', () => socket.write(request));
    socket.on('data', chunk => {
      response += chunk;
      if (response.length > RESPONSE_LIMIT) return finish(new Error('LMMS live response is too large'));
      const end = response.indexOf('\n');
      if (end < 0) return;
      try {
        const result = JSON.parse(response.slice(0, end));
        if (result.ok !== true) return finish(new Error(result.error ?? result.message ?? 'LMMS rejected the command'));
        finish(null, result);
      } catch (error) {
        finish(error);
      }
    });
  });
}
