// Ported in part from ZipseLu/lmms-mcp src/lmms_mcp/server.py at 7ebc3f48eae57199a31e3a80a42904889879216f (MIT).
// See THIRD_PARTY_NOTICES.md.
//
// Shared pieces of the ZipseLu tool modules in snoop/tools/zipselu-*.mjs: how a ZipseLu operation
// becomes a Snoop edit (load one file, change it, write a new one), track references, note input and
// "which sound does this track make".
import * as catalog from './catalog.mjs';
import * as theory from './theory.mjs';
import { ProjectError, Song, keyOffset } from './model.mjs';
import { findPreset, listFactorySamples, pluginAvailability, pluginInventory, resolveSample, resolveSoundfont } from './env.mjs';

export const zipseluSha = '7ebc3f48eae57199a31e3a80a42904889879216f';

export function helpers(context) {
  const { z } = context;
  const trackRef = z.union([z.string().min(1).max(100), z.number().int().min(0).max(999)])
    .describe('Track name (or a unique part of it) or its index in the song editor.');
  const bar = z.number().min(0).max(9999);
  const optionalBar = bar.optional();
  const lengthBars = z.number().positive().max(9999);
  const mixerChannel = z.number().int().min(0).max(255);
  const params = z.record(z.string().regex(/^[A-Za-z_][\w.-]{0,60}$/), z.union([z.number(), z.string().max(200000)]));
  const noteItem = z.union([
    z.object({
      pitch: z.union([z.string().max(8), z.number().int().min(0).max(127)]).optional(),
      pitches: z.array(z.union([z.string().max(8), z.number().int().min(0).max(127)])).min(1).max(16).optional(),
      start: z.number().min(0).default(0), length: z.union([z.number().positive(), z.string().max(12)]).default(1),
      velocity: z.number().int().min(0).max(200).optional(), pan: z.number().int().min(-100).max(100).optional(),
    }).strict(),
    z.array(z.union([z.string().max(8), z.number()])).min(2).max(4),
  ]);
  const sound = {
    instrument: z.string().max(40).optional().describe('Instrument plug-in, for example tripleoscillator, lb302, kicker, bitinvader, zynaddsubfx, organic. See list_instruments.'),
    preset: z.string().max(200).optional().describe('Preset from list_presets, as "TripleOscillator/SuperSaw" or just a unique part of its name such as "Rhodes". Loaded as saved; use apply_preset for concert tuning.'),
    sample: z.string().max(300).optional().describe('Sample to play as notes: a factory sample such as "instruments/piano01.ogg" (list_samples) or a WAV, OGG or FLAC file in the workspace. It plays unchanged at A4.'),
    soundfont: z.string().max(300).optional().describe('An .sf2 file in the workspace, played by sf2player. Choose the sound with patch and bank.'),
    patch: z.number().int().min(0).max(127).optional(), bank: z.number().int().min(0).max(16383).optional(),
    params: params.optional().describe('Instrument parameters (describe_plugin lists them), for example {"wavetype0": 2}.'),
  };

  let inventory;
  const installed = () => (inventory ??= pluginInventory(context.pluginDirectory));
  let factory;
  const factorySamples = () => (factory ??= listFactorySamples(context.samplesDirectory));
  const presetFolders = Object.fromEntries(Object.entries(catalog.INSTRUMENTS)
    .filter(([, spec]) => spec.presetDir).map(([name, spec]) => [spec.presetDir.toLowerCase(), name]));

  // A ZipseLu edit: runs on the loaded document, then keeps effect counts and note order consistent.
  function edit(name, description, schema, apply) {
    context.edit(name, description, schema, async (doc, args) => {
      const song = new Song(doc);
      const result = await apply(song, args);
      song.finalize();
      return result;
    });
  }
  // A ZipseLu read: takes a project and returns what it finds.
  function read(name, description, schema, inspect) {
    context.tool(name, description, { project: context.schemas.projectName, ...schema }, async ({ project, ...args }) => inspect(new Song(await context.project.load(project)), args));
  }
  const tracksOf = (song, refs) => (refs === undefined ? undefined : refs.map(ref => song.findTrack(ref)));
  const scopeOf = beatInstrument => (beatInstrument ? 'beat' : 'song');

  // ZipseLu's note input: a sequence string and/or a list of notes. Starts and lengths are in beats.
  function events({ notes, sequence, velocity = 100, gate = 1, startBeat = 0 }) {
    const out = [];
    if (sequence) out.push(...theory.parseSequence(sequence, startBeat, velocity, gate).events);
    for (let item of notes ?? []) {
      if (Array.isArray(item)) item = Object.fromEntries(item.map((value, i) => [['pitch', 'start', 'length', 'velocity'][i], value]));
      const pitches = item.pitches ?? (item.pitch !== undefined ? [item.pitch] : null);
      if (!pitches) throw new ProjectError(`Note ${JSON.stringify(item)} has no pitch`);
      const start = Number(item.start ?? 0) + startBeat;
      const length = theory.parseDuration(item.length ?? 1) * gate;
      if (!(start >= 0)) throw new ProjectError('Note start must not be negative');
      for (const pitch of pitches) out.push(theory.noteEvent(theory.parsePitch(pitch), start, length, Math.trunc(item.velocity ?? velocity), Math.trunc(item.pan ?? 0)));
    }
    return out;
  }

  // "Which sound does this track make": an instrument, a preset, a sample or a SoundFont, plus parameters.
  async function configureInstrument(song, track, { instrument, preset, sample, soundfont, patch, bank, params: values, fallback } = {}) {
    const info = {};
    const warnings = [];
    let name = null;
    if (instrument) {
      name = catalog.canonicalInstrument(instrument);
      if (!catalog.INSTRUMENTS[name] && name !== 'vestige') {
        throw new ProjectError(`Unknown instrument '${instrument}'. Available: ${Object.keys(catalog.INSTRUMENTS).sort().join(', ')} (see list_instruments)`);
      }
    }
    if (sample && soundfont) throw new ProjectError('Give either sample or soundfont, not both');
    if (sample) {
      name ??= 'audiofileprocessor';
      if (name !== 'audiofileprocessor') throw new ProjectError("'sample' needs the audiofileprocessor instrument");
    }
    if (soundfont) {
      name ??= 'sf2player';
      if (name !== 'sf2player') throw new ProjectError("'soundfont' needs the sf2player instrument");
    }
    let found = null;
    if (preset) {
      found = await findPreset(preset, name, { listPresets: context.listPresets, listZynPresets: context.listZynPresets, presetFolders });
      if (name && found.instrument && found.instrument !== name) throw new ProjectError(`Preset '${preset}' belongs to ${found.instrument}, not ${name}`);
      name ??= found.instrument;
    }
    if (!name && !found && fallback) name = fallback;
    if (name && !found) {
      if (catalog.INSTRUMENTS[name]?.needsPreset) {
        throw new ProjectError(`${name} is silent without a preset. Pick one with list_presets and pass preset.`);
      }
      song.setInstrument(track, name);
    }
    if (found) {
      const before = keyOffset(song.instrumentName(track));
      await context.loadPresetRaw(song.doc, song.instrumentTrack(track), found.preset);
      song.shiftKeys(track, keyOffset(song.instrumentName(track)) - before);
      info.preset = found.preset;
    }
    if (sample) {
      const { stored, warning } = resolveSample(sample, { samplesDirectory: context.samplesDirectory, root: context.root, factorySamples });
      if (warning) warnings.push(warning);
      song.setInstrumentParams(track, { src: stored });
      info.sample = stored;
    }
    if (soundfont) song.setInstrumentParams(track, { src: resolveSoundfont(soundfont, { root: context.root }) });
    for (const [key, value] of [['patch', patch], ['bank', bank]]) {
      if (value === undefined) continue;
      if (song.instrumentName(track) !== 'sf2player') throw new ProjectError('patch and bank only apply to the sf2player instrument');
      song.setInstrumentParams(track, { [key]: value });
    }
    if (values) warnings.push(...song.setInstrumentParams(track, values));
    const plugin = song.instrumentName(track);
    if (plugin) {
      const [available, reason] = pluginAvailability(plugin, installed());
      if (available !== true) warnings.push(reason);
    }
    info.instrument = plugin;
    if (warnings.length) info.warnings = warnings;
    return info;
  }
  function route(song, track, channel, newChannel) {
    if (newChannel) {
      const created = song.addChannel(track.getAttribute('name') || 'Channel');
      song.updateTrack(track, { mixerChannel: created });
      return created;
    }
    if (channel !== undefined) song.updateTrack(track, { mixerChannel: channel });
    return channel ?? 0;
  }
  function sampleSource(reference) {
    return resolveSample(reference, { samplesDirectory: context.samplesDirectory, root: context.root, factorySamples });
  }

  return {
    z, trackRef, bar, optionalBar, lengthBars, mixerChannel, params, noteItem, sound, edit, read, tracksOf, scopeOf, events,
    configureInstrument, route, sampleSource, installed, factorySamples,
  };
}
