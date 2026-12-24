// Snoop defaults for the LMMS server: where LMMS is, where its plug-ins and data are,
// and which folder the tools may read and write.
import { mkdirSync } from 'node:fs';
import { homedir } from 'node:os';
import path from 'node:path';

export const MAC_LMMS = '/Applications/LMMS.app/Contents/MacOS/lmms';

export function lmmsExecutable(env = process.env, platform = process.platform) {
  if (env.LMMS_EXECUTABLE) return env.LMMS_EXECUTABLE;
  if (platform === 'darwin') return MAC_LMMS;
  return platform === 'win32' ? 'C:/Program Files/LMMS/lmms.exe' : 'lmms';
}

// Inside a macOS app bundle the plug-ins live in Contents/lib/lmms, not next to the executable.
export function lmmsPluginDirectory(lmms, env = process.env) {
  if (env.LMMS_PLUGINS) return path.resolve(env.LMMS_PLUGINS);
  const bundle = lmms.match(/^(.*\.app)\/Contents\/MacOS\/[^/]+$/);
  if (bundle) return path.join(bundle[1], 'Contents', 'lib', 'lmms');
  return path.join(path.dirname(lmms), 'plugins');
}

function expandHome(value) {
  return value === '~' || value.startsWith('~/') ? path.join(homedir(), value.slice(1)) : value;
}

// LMMS_WORKSPACE wins. Otherwise Snoop keeps LMMS files in <songs folder>/lmms, so an MCP client
// that starts the server from an arbitrary folder never writes there.
export function workspaceRoot(env = process.env, { create = true } = {}) {
  const songs = env.SNOOP_SONGS_DIR ? expandHome(env.SNOOP_SONGS_DIR) : path.join(homedir(), 'Music', 'Snoop');
  const root = path.resolve(env.LMMS_WORKSPACE ? expandHome(env.LMMS_WORKSPACE) : path.join(songs, 'lmms'));
  if (create) mkdirSync(root, { recursive: true });
  return root;
}

export function flag(env, name) {
  return /^(1|true|yes|on)$/i.test(String(env[name] ?? '').trim());
}
