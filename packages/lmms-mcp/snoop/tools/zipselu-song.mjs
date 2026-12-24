// Ported from ZipseLu/lmms-mcp src/lmms_mcp/server.py at 7ebc3f48eae57199a31e3a80a42904889879216f (MIT).
// See THIRD_PARTY_NOTICES.md.
//
// Song settings, undo, validation, the machine's LMMS environment, opening a project in LMMS, and the
// plug-in and music theory lookups. ZipseLu kept one open project with an undo stack; Snoop edits files,
// so undo restores the file an edit started from (snoop/lineage.mjs) as a new file.
import { spawn } from 'node:child_process';
import { constants, existsSync } from 'node:fs';
import { copyFile, mkdtemp, readFile, readdir, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import * as catalog from '../zipselu/catalog.mjs';
import * as theory from '../zipselu/theory.mjs';
import { ProjectError } from '../zipselu/model.mjs';
import { pluginAvailability } from '../zipselu/env.mjs';
import { helpers } from '../zipselu/tooling.mjs';
import { MAX_UNDO_STEPS } from '../lineage.mjs';
import { toolsetInfo, toolsetPolicy } from '../registry.mjs';

export function register(context) {
  const h = helpers(context);
  const { z } = context;
  const { projectName } = context.schemas;

  h.edit('set_song', 'Change song settings: tempo, time signature, master volume and pitch, loop markers and project notes. Only the values given change.', {
    tempo: z.number().min(10).max(999).optional(),
    timeSignature: z.string().regex(/^\s*\d+\s*\/\s*\d+\s*$/).optional().describe('Such as "3/4". Clips keep their positions in ticks.'),
    masterVolume: z.number().min(0).max(200).optional(), masterPitch: z.number().int().min(-12).max(12).optional().describe('Transposes every instrument, in semitones.'),
    loopStartBar: h.optionalBar, loopEndBar: h.optionalBar, loopEnabled: z.boolean().optional(),
    notes: z.string().max(20000).optional().describe('Text for the project notes window.'),
  }, (song, { tempo, timeSignature, masterVolume, masterPitch, loopStartBar, loopEndBar, loopEnabled, notes }) => {
    if (tempo !== undefined) song.setTempo(tempo);
    if (timeSignature !== undefined) {
      const [numerator, denominator] = timeSignature.split('/').map(part => Number(part.trim()));
      song.setTimeSignature(numerator, denominator);
    }
    if (masterVolume !== undefined) song.setMasterVolume(masterVolume);
    if (masterPitch !== undefined) song.setMasterPitch(masterPitch);
    if ([loopStartBar, loopEndBar, loopEnabled].some(value => value !== undefined)) song.setLoop(loopStartBar, loopEndBar, loopEnabled);
    if (notes !== undefined) song.setNotesText(notes);
    const { tempo: bpm, timeSignature: meter, masterVolume: volume, masterPitch: pitch } = song.summary();
    return { tempo: bpm, timeSignature: meter, masterVolume: volume, masterPitch: pitch,
      ...(meter !== '4/4' ? { note: 'Tools that take whole bars of 192 ticks (create_project, add_pattern, copy_bars and others from the same engine) assume 4/4; the ZipseLu tools follow the time signature.' } : {}) };
  });

  context.tool('undo', `Go back up to ${MAX_UNDO_STEPS} edits: writes the project that a Snoop edit started from to output, a new file. Works for files written by Snoop edits that have not changed since.`, {
    project: projectName, output: projectName, steps: z.number().int().min(1).max(MAX_UNDO_STEPS).default(1),
  }, async ({ project, output, steps }) => {
    context.distinctOutput(project, output);
    return context.lineage.undo({ project, output, steps });
  });

  // Factory sample names can only be checked when the LMMS data folder is there; workspace files always are.
  const factoryReadable = () => existsSync(context.samplesDirectory);
  const sampleExists = src => path.isAbsolute(src) ? existsSync(src) : !factoryReadable() || existsSync(path.join(context.samplesDirectory, src));
  context.tool('validate_project', 'Check a project for problems: silent tracks, missing samples, unplaced patterns, missing mixer channels. With checkWithLmms, the installed LMMS also loads the file and saves a converted copy to a temporary folder, which proves it can read it.', {
    project: projectName, checkWithLmms: z.boolean().default(true),
  }, async ({ project, checkWithLmms }) => {
    const { Song } = await import('../zipselu/model.mjs');
    const issues = new Song(await context.project.load(project)).validate(sampleExists);
    const result = { ok: !issues.length, issues,
      ...(factoryReadable() ? {} : { factorySamplesChecked: false, note: 'The LMMS factory samples were not found, so factory sample names were not checked.' }) };
    if (!checkWithLmms) return result;
    if (path.isAbsolute(context.lmms) && !existsSync(context.lmms)) return { ...result, lmms: { checked: false, reason: `LMMS was not found at ${context.lmms}` } };
    const folder = await mkdtemp(path.join(tmpdir(), 'snoop-validate-'));
    try {
      const output = path.join(folder, 'loaded.mmp');
      await context.lmmsCli.upgrade({ lmms: context.lmms, input: path.join(context.root, project), output });
      const text = await readFile(output, 'utf8');
      const reads = /<lmms-project[\s>]/.test(text) && /<song[\s>]/.test(text);
      if (!reads) result.ok = false;
      return { ...result, lmms: { checked: true, reads, version: (await context.lmmsCli.version({ lmms: context.lmms }).catch(() => null)) } };
    } catch (error) {
      return { ...result, ok: false, lmms: { checked: true, reads: false, error: error.message } };
    } finally {
      await rm(folder, { recursive: true, force: true });
    }
  });

  context.tool('environment', 'Where things are on this machine: the LMMS executable and version, factory data, plug-ins found, the workspace and its newest projects, the live bridge, and which toolsets are on.', {}, async () => {
    const installed = h.installed();
    const states = names => Object.fromEntries(names.map(name => [name, pluginAvailability(name, installed)[0]]));
    const instruments = states(Object.keys(catalog.INSTRUMENTS));
    const effects = states(Object.keys(catalog.EFFECTS));
    const found = path.isAbsolute(context.lmms) ? existsSync(context.lmms) : null;
    const files = [];
    for (const entry of await readdir(context.root, { withFileTypes: true }).catch(() => [])) {
      if (entry.isFile() && /\.mmpz?$/i.test(entry.name)) files.push({ name: entry.name, modified: (await stat(path.join(context.root, entry.name))).mtimeMs });
    }
    files.sort((a, b) => b.modified - a.modified);
    const allowed = toolsetPolicy();
    const toolsets = Object.fromEntries(Object.keys(toolsetInfo.toolsets).map(name => [name, allowed(name)]));
    const hints = [];
    if (found === false) hints.push('LMMS not found: install LMMS 1.3 or set LMMS_EXECUTABLE.');
    if (!installed.size) hints.push('No plug-ins found: set LMMS_PLUGINS to the folder that holds the LMMS plug-in libraries.');
    if (!existsSync(context.samplesDirectory)) hints.push('Factory samples not found: set LMMS_SAMPLES.');
    return {
      lmmsExecutable: context.lmms, lmmsFound: found,
      lmmsVersion: found === false ? null : await context.lmmsCli.version({ lmms: context.lmms }).catch(() => null),
      dataDirectory: context.dataDirectory, presets: context.presets, samples: context.samplesDirectory, plugins: context.pluginDirectory,
      workspace: context.root, projectFiles: files.slice(0, 60).map(file => file.name),
      pluginCount: installed.size,
      instrumentsAvailable: Object.keys(instruments).filter(name => instruments[name] === true),
      instrumentsUnverified: Object.keys(instruments).filter(name => instruments[name] === null),
      instrumentsMissing: Object.keys(instruments).filter(name => instruments[name] === false),
      effectsAvailable: Object.keys(effects).filter(name => effects[name] === true),
      effectsMissing: Object.keys(effects).filter(name => effects[name] === false),
      allInstalledPlugins: [...installed].sort(),
      verificationScope: 'Plug-in files present, not loaded or heard.',
      liveBridge: context.bridgeStatus(), toolsets,
      ...(hints.length ? { hints } : {}),
    };
  });

  context.tool('open_in_lmms', 'Open a project in the LMMS window so the owner can listen and edit. LMMS opens a copy named <name>-lmms-<time>, so saving in LMMS never replaces a file Snoop made; read the copy back with the other tools after saving.', {
    project: projectName,
  }, async ({ project }) => {
    const source = path.join(context.root, project);
    if (!existsSync(source)) throw new ProjectError(`No project named ${project} in the workspace`);
    if (path.isAbsolute(context.lmms) && !existsSync(context.lmms)) throw new ProjectError(`LMMS was not found at ${context.lmms}. Set LMMS_EXECUTABLE.`);
    const stamp = new Date().toISOString().replace(/\D/g, '').slice(0, 14);
    const extension = path.extname(project);
    const copy = `${path.basename(project, extension).slice(0, 60)}-lmms-${stamp}${extension}`;
    await copyFile(source, path.join(context.root, copy), constants.COPYFILE_EXCL);
    const child = spawn(context.lmms, [path.join(context.root, copy)], { detached: true, stdio: 'ignore', cwd: context.root });
    await new Promise((resolve, reject) => {
      child.once('spawn', resolve);
      child.once('error', error => reject(new ProjectError(`LMMS did not start: ${error.message}`)));
    });
    child.unref();
    return { opened: copy, source: project };
  });

  context.tool('describe_plugin', 'Parameters of an instrument or effect, with defaults and ranges. Also takes the topics "filters", "chords" (arpeggiator and stacking chords), "drumkits" and "scales".', {
    name: z.string().min(1).max(40),
  }, async ({ name }) => {
    const key = catalog.canonicalInstrument(name);
    const instrument = catalog.INSTRUMENTS[key];
    if (instrument) {
      return { instrument: key, description: instrument.description, parameters: catalog.describeParams(instrument.params ?? {}),
        note: 'Set with add_instrument_track or set_instrument (params). The per-note envelope and filter: set_envelope and set_filter.' };
    }
    const lower = name.trim().toLowerCase();
    const effect = catalog.EFFECTS[lower];
    if (effect) return { effect: lower, description: effect.description, parameters: catalog.describeParams(effect.params ?? {}), ...(effect.minVersion ? { requires: `LMMS ${effect.minVersion}` } : {}) };
    if (['filters', 'filter'].includes(lower)) return { filterTypes: catalog.FILTER_TYPES };
    if (['chords', 'chord', 'arpeggiator'].includes(lower)) return { chords: catalog.CHORD_TABLE.slice(0, 67), scalesUsableAsArp: catalog.CHORD_TABLE.slice(67), arpDirections: catalog.ARP_DIRECTIONS };
    if (['drumkits', 'drumkit', 'kits'].includes(lower)) return { drumKits: catalog.DRUM_KITS };
    if (lower === 'scales') return { scales: Object.keys(theory.SCALES).sort() };
    throw new ProjectError(`Unknown plug-in '${name}'. Instruments: ${Object.keys(catalog.INSTRUMENTS).join(', ')}. Effects: ${Object.keys(catalog.EFFECTS).join(', ')}.`);
  });

  context.tool('music_theory', 'Look up the notes of a scale (with its diatonic chords) or of a chord.', {
    scale: z.string().max(40).optional().describe('Root and scale name, such as "A minor", "F# dorian", "C major_pentatonic".'),
    chord: z.string().max(20).optional().describe('Chord symbol, such as "Am7", "F#maj7", "G7/B".'),
    octave: z.number().int().min(0).max(8).default(4),
  }, async ({ scale, chord, octave }) => {
    const result = {};
    if (scale) {
      const [root, ...rest] = scale.trim().split(/\s+/);
      const kind = rest.join('_') || 'major';
      const notes = theory.scaleNotes(root, kind, octave);
      result.scale = { notes: notes.map(theory.pitchName), midi: notes };
      const intervals = theory.scaleIntervals(kind);
      if (intervals.length === 7) {
        const classes = intervals.map(interval => (theory.pitchClass(root) + interval) % 12);
        result.scale.diatonicChords = classes.map((pc, degree) => {
          const third = (classes[(degree + 2) % 7] - pc + 12) % 12;
          const fifth = (classes[(degree + 4) % 7] - pc + 12) % 12;
          return theory.NOTE_NAMES[pc] + ({ '4,7': '', '3,7': 'm', '3,6': 'dim', '4,8': 'aug' }[`${third},${fifth}`] ?? '?');
        });
      }
    }
    if (chord) {
      const notes = theory.parseChord(chord, octave);
      result.chord = { notes: notes.map(theory.pitchName), midi: notes };
    }
    return Object.keys(result).length ? result : { scales: Object.keys(theory.SCALES).sort(), chordQualities: Object.keys(theory.CHORDS).sort().map(q => q || '(major)') };
  });
}
