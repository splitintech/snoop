// Ported in part from ZipseLu/lmms-mcp src/lmms_mcp/lmms_env.py at 7ebc3f48eae57199a31e3a80a42904889879216f (MIT).
// See THIRD_PARTY_NOTICES.md.
//
// What the ZipseLu tools need to know about this machine: presets, samples, audio file lengths and
// which plug-ins the installed LMMS has. Unlike ZipseLu, files are read only from the LMMS factory
// data and the Snoop workspace; arbitrary absolute paths are refused.
import { existsSync, readdirSync, statSync } from 'node:fs';
import { open, readFile } from 'node:fs/promises';
import path from 'node:path';
import { ProjectError } from './model.mjs';

// Plug-in files whose names differ from the instrument names in project files.
const PLUGIN_ALIASES = {
  nes: ['nes', 'papu', 'nescaline'], papu: ['nes', 'papu', 'nescaline'], opulenz: ['opulenz', 'opl2'], opl2: ['opulenz', 'opl2'],
  sf2player: ['sf2player', 'fluidsynth'], vibedstrings: ['vibedstrings', 'vibed'], malletsstk: ['malletsstk', 'stk'],
};
const STATIC_PLUGINS = new Set(['freeboy']);

// Names of the plug-in libraries in the LMMS plug-in folder (lib prefix and extension removed).
export function pluginInventory(directory) {
  try {
    return new Set(readdirSync(directory, { withFileTypes: true })
      .filter(entry => entry.isFile() && /\.(so|dylib|dll)$/i.test(entry.name))
      .map(entry => entry.name.replace(/\.(so|dylib|dll)$/i, '').toLowerCase().replace(/^lib/, '')));
  } catch {
    return new Set();
  }
}
// true: a matching file exists (not proof that it loads); false: missing from a non-empty inventory; null: cannot tell.
export function pluginAvailability(name, installed) {
  const key = String(name).trim().toLowerCase();
  if (installed.has(key)) return [true, 'installed'];
  if ((PLUGIN_ALIASES[key] ?? []).some(alias => installed.has(alias))) return [true, 'installed (alias)'];
  if (STATIC_PLUGINS.has(key)) return [null, `'${key}' may be built into LMMS: cannot verify`];
  if (!installed.size) return [null, 'Plug-in folder not found or empty: cannot verify'];
  return [false, `'${name}' is not in the installed LMMS (${installed.size} plug-ins found).`];
}

const plain = name => name.toLowerCase().replace(/[^a-z0-9/]/g, '');
// A preset by 'Folder/Name', 'ZynAddSubFX/Bank/Name' or a unique part of its name.
// Returns { preset: relative path for loadPreset, instrument }.
export async function findPreset(reference, instrument, { listPresets, listZynPresets, presetFolders }) {
  const all = [...await listPresets().catch(() => []), ...await listZynPresets().catch(() => [])];
  if (!all.length) throw new ProjectError('No presets found: the LMMS data folder is unknown. Set LMMS_PRESETS.');
  const instrumentOf = file => {
    const folder = file.split('/')[0].toLowerCase();
    return presetFolders[folder] ?? folder;
  };
  const pool = instrument ? all.filter(file => instrumentOf(file) === instrument) : all;
  const candidates = pool.length ? pool : all;
  const wanted = String(reference).trim().replaceAll('\\', '/').replace(/\.(xpf|xiz)$/i, '').toLowerCase();
  const bare = file => file.replace(/\.(xpf|xiz)$/i, '').toLowerCase();
  let found = candidates.filter(file => bare(file) === wanted);
  if (!found.length) found = candidates.filter(file => bare(file).endsWith('/' + wanted));
  if (!found.length) found = candidates.filter(file => plain(bare(file)) === plain(wanted));
  if (!found.length) {
    const partial = candidates.filter(file => plain(wanted) && plain(bare(file)).includes(plain(wanted)));
    if (partial.length > 1) throw new ProjectError(`Preset '${reference}' is ambiguous. Candidates: ${partial.slice(0, 10).join(', ')}`);
    found = partial;
  }
  if (!found.length) throw new ProjectError(`Preset '${reference}' was not found. Use list_presets to browse.`);
  return { preset: found[0], instrument: instrumentOf(found[0]) };
}

const inside = (folder, file) => {
  const relative = path.relative(folder, file);
  return relative && !relative.startsWith('..') && !path.isAbsolute(relative);
};
// A sample reference: a factory sample ("drums/kick01.ogg", or just "kick01") or a file in the workspace.
// Returns { stored: the src LMMS reads, absolute }.
export function resolveSample(reference, { samplesDirectory, root, factorySamples }) {
  const ref = String(reference).trim().replace(/^(factorysample|usersample):/, '').replaceAll('\\', '/');
  if (!ref) throw new ProjectError('Empty sample path');
  if (path.isAbsolute(ref) || ref.split('/').includes('..')) {
    throw new ProjectError('Samples are factory samples (see list_samples) or files in the Snoop workspace, given relative to it');
  }
  const factory = factorySamples();
  if (factory.includes(ref)) return { stored: ref, absolute: path.join(samplesDirectory, ref) };
  const workspace = path.join(root, ref);
  if (inside(root, workspace) && existsSync(workspace) && statSync(workspace).isFile()) {
    if (!/\.(wav|ogg|flac)$/i.test(ref)) throw new ProjectError('Workspace samples must be WAV, OGG or FLAC files');
    return { stored: workspace, absolute: workspace };
  }
  // As in ZipseLu: when the LMMS data folder cannot be found the factory library cannot be read, so a
  // full factory name is kept and reported as unchecked instead of refused.
  if (!factory.length) {
    if (!/\.(wav|ogg|flac)$/i.test(ref)) {
      throw new ProjectError(`Sample '${reference}' cannot be checked because the LMMS factory samples were not found. Give its full name, such as drums/kick01.ogg, or install LMMS (or set LMMS_SAMPLES).`);
    }
    return { stored: ref, absolute: null, warning: `Sample '${ref}' was not checked: the LMMS factory samples were not found. Install LMMS or set LMMS_SAMPLES.` };
  }
  // Forgiving lookup: "kick01", "drums/kick01", and LMMS 1.3's "<name> - <tempo> BPM.ogg" loops.
  const stem = ref.toLowerCase().replace(/\.[a-z0-9]+$/, '');
  const base = file => file.toLowerCase().replace(/\.[a-z0-9]+$/, '');
  let matches = factory.filter(file => base(file) === stem);
  if (!matches.length) matches = factory.filter(file => base(file).split('/').at(-1) === stem.split('/').at(-1));
  if (!matches.length) matches = factory.filter(file => base(file).startsWith(stem + ' - '));
  if (matches.length === 1) return { stored: matches[0], absolute: path.join(samplesDirectory, matches[0]) };
  if (matches.length > 1) throw new ProjectError(`Sample '${reference}' is ambiguous: ${matches.slice(0, 8).join(', ')}`);
  const close = factory.filter(file => file.toLowerCase().includes(stem.split('/').at(-1).slice(0, 4))).slice(0, 8);
  throw new ProjectError(`Sample '${reference}' was not found in the LMMS factory samples or the workspace.${close.length ? ` Similar: ${close.join(', ')}.` : ''} Use list_samples.`);
}
// Every factory sample path, relative to the samples folder.
export function listFactorySamples(samplesDirectory) {
  const found = [];
  const walk = (relative, depth) => {
    let entries;
    try {
      entries = readdirSync(path.join(samplesDirectory, relative), { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      const name = relative ? `${relative}/${entry.name}` : entry.name;
      if (entry.isDirectory() && depth < 3) walk(name, depth + 1);
      else if (entry.isFile() && /\.(ogg|wav|flac|ds)$/i.test(entry.name)) found.push(name);
    }
  };
  walk('', 0);
  return found.sort();
}
// A SoundFont in the workspace.
export function resolveSoundfont(reference, { root }) {
  const ref = String(reference).trim().replaceAll('\\', '/');
  const file = path.join(root, ref);
  if (path.isAbsolute(ref) || !inside(root, file) || !/\.sf[23]$/i.test(ref)) throw new ProjectError('soundfont must be an .sf2 or .sf3 file in the Snoop workspace, given relative to it');
  if (!existsSync(file)) throw new ProjectError(`SoundFont not found: ${ref}`);
  return file;
}

// Length of a WAV, FLAC or Ogg Vorbis file in seconds, or null when it cannot be read.
export async function audioDuration(file) {
  try {
    const suffix = path.extname(file).toLowerCase();
    if (suffix === '.wav') {
      const handle = await open(file);
      try {
        const header = Buffer.alloc(4096);
        const { bytesRead } = await handle.read(header, 0, header.length, 0);
        const size = (await handle.stat()).size;
        let offset = 12, rate = 0, blockAlign = 0;
        while (offset + 8 <= bytesRead) {
          const id = header.toString('ascii', offset, offset + 4);
          const length = header.readUInt32LE(offset + 4);
          if (id === 'fmt ') {
            rate = header.readUInt32LE(offset + 12);
            blockAlign = header.readUInt16LE(offset + 20);
          } else if (id === 'data') {
            const bytes = Math.min(length, size - offset - 8);
            return rate && blockAlign ? bytes / blockAlign / rate : null;
          }
          offset += 8 + length + (length % 2);
        }
        return null;
      } finally {
        await handle.close();
      }
    }
    const data = await readFile(file);
    if (suffix === '.flac' && data.toString('ascii', 0, 4) === 'fLaC') {
      const info = data.subarray(8, 42);
      const rate = (info[10] << 12) | (info[11] << 4) | (info[12] >> 4);
      const total = (info[13] & 0x0f) * 2 ** 32 + info.readUInt32BE(14);
      return rate ? total / rate : null;
    }
    if (data.toString('ascii', 0, 4) === 'OggS') {
      const marker = data.indexOf(Buffer.from('\x01vorbis', 'latin1'));
      if (marker < 0) return null;
      const rate = data.readUInt32LE(marker + 12);
      const last = data.lastIndexOf(Buffer.from('OggS'));
      const granule = Number(data.readBigInt64LE(last + 6));
      return rate && granule > 0 ? granule / rate : null;
    }
  } catch {
    return null;
  }
  return null;
}
