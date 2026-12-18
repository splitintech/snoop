// One Jx9x JSON request and reply per local connection. A lost reply must never replay a write.
import { lstatSync } from 'node:fs';
import { createConnection } from 'node:net';
import { dirname, isAbsolute, normalize } from 'node:path';

export const BRIDGE_ENV = 'SNOOP_LMMS_BRIDGE_SOCKET';
const REQUEST_LIMIT = 65536;
const RESPONSE_LIMIT = 16 * 1024 * 1024;
const reads = new Set(['get_project_info', 'get_arrangement', 'get_notes', 'get_parameters', 'get_automation']);

export class BridgeRequired extends Error {
  constructor(detail) {
    super(
      'Live LMMS tools need the snoop-lmms-bridge plugin. ' +
        detail +
        ' You can edit saved projects with the other lmms_ tools and open a copy with lmms_open_in_lmms.',
    );
    this.code = 'bridge-required';
  }
}

export function bridgeStatus(env = process.env) {
  const socket = env[BRIDGE_ENV] || null;
  const missing = (reason) => ({ configured: false, socket, reason });
  if (!socket) return missing(BRIDGE_ENV + ' is not set.');
  if (
    !isAbsolute(socket) ||
    normalize(socket) !== socket ||
    Buffer.byteLength(socket) >= 104 ||
    socket.includes('\0')
  ) {
    return missing('Use a normalized absolute socket path shorter than 104 bytes.');
  }
  try {
    const dir = lstatSync(dirname(socket));
    if (!dir.isDirectory() || dir.uid !== process.getuid?.() || dir.mode & 0o077) {
      return missing('The socket needs a private directory owned by this user (mode 0700).');
    }
    const endpoint = lstatSync(socket);
    if (!endpoint.isSocket() || endpoint.uid !== dir.uid || endpoint.mode & 0o077) {
      return missing('Expected a private Unix socket owned by this user (mode 0600).');
    }
  } catch {
    return missing('No socket at the configured path. Check the LMMS bridge status in the Tools menu.');
  }
  return { configured: true, socket, reason: null };
}

export async function bridgeCall(command, args = {}, { env = process.env, timeoutMs = 5000 } = {}) {
  const status = bridgeStatus(env);
  if (!status.configured) throw new BridgeRequired(status.reason);
  const request = JSON.stringify({ cmd: command, args }) + '\n';
  if (Buffer.byteLength(request) > REQUEST_LIMIT) throw new Error('Live command exceeds the bridge request limit');
  return new Promise((resolve, reject) => {
    const socket = createConnection(status.socket);
    const chunks = [];
    let bytes = 0,
      sent = false,
      settled = false;
    // A fixed deadline also covers connect and peers trickling an incomplete line.
    const deadline = setTimeout(() => fail('The LMMS bridge did not answer in time.'), timeoutMs);
    function finish(error, value) {
      if (settled) return;
      settled = true;
      clearTimeout(deadline);
      socket.destroy();
      error ? reject(error) : resolve(value);
    }
    function fail(reason) {
      if (!sent) return finish(new BridgeRequired(reason));
      if (!reads.has(command)) reason += ' Outcome uncertain. Inspect the open project before retrying.';
      finish(new Error(reason));
    }
    socket.once('error', (error) => fail('LMMS bridge connection failed (' + error.code + ').'));
    socket.once('close', () => fail('The LMMS bridge disconnected before replying.'));
    socket.once('connect', () => {
      sent = true;
      socket.write(request);
    });
    socket.on('data', (chunk) => {
      bytes += chunk.length;
      if (bytes > RESPONSE_LIMIT) return fail('LMMS live response is too large.');
      chunks.push(chunk);
      const end = chunk.indexOf(10);
      if (end < 0) return;
      if (end !== chunk.length - 1) return fail('Unexpected data following the LMMS bridge reply.');
      try {
        const result = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(Buffer.concat(chunks, bytes)));
        if (result?.ok === true) return finish(null, result);
        if (result?.ok === false && typeof result.error === 'string' && result.error)
          return finish(new Error(result.error));
      } catch {
        /* Treat malformed replies as a lost acknowledgement. */
      }
      fail('Invalid LMMS bridge reply.');
    });
  });
}
