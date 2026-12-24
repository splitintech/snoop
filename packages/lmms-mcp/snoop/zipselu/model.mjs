// Ported from ZipseLu/lmms-mcp src/lmms_mcp/project.py at 7ebc3f48eae57199a31e3a80a42904889879216f (MIT).
// See THIRD_PARTY_NOTICES.md.
//
// High-level editing of one LMMS song, on the xmldom document Sarutobi's engine loads. ZipseLu kept an
// open project in memory; here every operation runs on a document that a Snoop edit loads from one file
// and writes to a new one.
//
// The engine always edits the LMMS 1.2 layout (snoop/dialect.mjs converts 1.3 files on load and back on
// save), so this module writes that layout only: <pattern>, <bbtco>, <sampletco>, <automationpattern>,
// <fxmixer>/<fxchannel>, fxch, base note 57, and note keys one octave below MIDI except for
// MIDI-based instruments.
//
// Units in Snoop's API differ from ZipseLu's in one place: bars count from 0, like the rest of the
// Snoop LMMS server (bar 0 is the song start; 2.5 is the middle of the third bar in 4/4).
// Note starts and lengths are in beats (quarter notes); pitches are MIDI numbers (C4 = 60).
import { randomInt } from 'node:crypto';
import * as catalog from './catalog.mjs';
import { pitchName, noteEvent } from './theory.mjs';
import { MIDI_BASED, originVersion, LEGACY_VERSION } from '../dialect.mjs';

export const TICKS_PER_BEAT = 48;
export const TICKS_PER_STEP = 12;
const TRACK_TYPES = { 0: 'instrument', 1: 'pattern', 2: 'sample', 5: 'automation', 6: 'automation' };
const BASE_NOTE = 57; // the stored base note that means "no transposition" (A4) in the 1.2 layout
// LMMS 1.3 renamed two instruments; the 1.2 layout keeps the old names.
const STORED_NAME = { freeboy: 'papu', opulenz: 'OPL2' };
const CANONICAL_NAME = { papu: 'freeboy', OPL2: 'opulenz', opl2: 'opulenz' };
// Sarutobi pins the song length with this empty sample track. It is not a user track.
const ANCHOR = 'Song length';

const ENV_DEFAULTS = {
  pdel: 0, att: 0, hold: 0.5, dec: 0.5, sustain: 0.5, rel: 0.1, amt: 0,
  lpdel: 0, latt: 0, lspd: 0.1, lamt: 0, lshp: 0, x100: 0, ctlenvamt: 0,
  userwavefile: '', lspd_numerator: 4, lspd_denominator: 4, lspd_syncmode: 0,
};
const ARP_DEFAULTS = {
  'arp-enabled': 0, arp: 0, arprange: 1, arpdir: 0, arpmode: 0, arptime: 200,
  arpgate: 100, arpcycle: 0, arpskip: 0, arpmiss: 0,
  arptime_numerator: 4, arptime_denominator: 4, arptime_syncmode: 0,
};
const MIDIPORT_DEFAULTS = {
  inputcontroller: 0, fixedoutputvelocity: -1, inputchannel: 0, outputcontroller: 0,
  writable: 0, outputchannel: 1, fixedinputvelocity: -1, fixedoutputnote: -1,
  outputprogram: 1, basevelocity: 63, readable: 0,
};
const WINDOW = { visible: 0, maximized: 0, minimized: 0 };

export class ProjectError extends Error {}

// ---------- small XML helpers ----------

// Format a value the way LMMS (Qt) writes attributes.
export function fmt(value) {
  if (typeof value === 'boolean') return value ? '1' : '0';
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) throw new ProjectError('Numeric values must be finite');
    if (Number.isInteger(value) && Math.abs(value) < 1e15) return String(value);
    return String(Number(value.toPrecision(6)));
  }
  return String(value);
}
export function num(text, fallback = 0) {
  if (text === null || text === undefined || text === '') return fallback;
  const value = Number(text);
  return Number.isFinite(value) ? value : fallback;
}
export const kids = (node, tag) => Array.from(node?.childNodes ?? []).filter(child => child.nodeType === 1 && (tag === undefined || child.nodeName === tag));
const attr = (node, name) => (node.hasAttribute(name) ? node.getAttribute(name) : null);
function setAll(node, values) {
  for (const [key, value] of Object.entries(values)) node.setAttribute(key, fmt(value));
}
function sub(parent, tag, values) {
  const node = parent.ownerDocument.createElement(tag);
  if (values) setAll(node, values);
  parent.appendChild(node);
  return node;
}
function insertAt(parent, index, node) {
  const before = kids(parent)[index];
  if (before) parent.insertBefore(node, before);
  else parent.appendChild(node);
  return node;
}
const remove = node => node.parentNode?.removeChild(node);
// A child element holding an automated or log-scaled model value, if there is one.
export function modelNode(node, name) {
  for (const child of kids(node)) {
    if (child.nodeName === name && child.hasAttribute('value')) return child;
    if (child.nodeName === 'automatablemodel' && child.getAttribute('nodename') === name) return child;
  }
  return null;
}
export function modelGet(node, name, fallback = null) {
  const holder = modelNode(node, name);
  if (holder) return holder.hasAttribute('value') ? holder.getAttribute('value') : fallback;
  return node.hasAttribute(name) ? node.getAttribute(name) : fallback;
}
export function modelSet(node, name, value) {
  const holder = modelNode(node, name);
  if (holder) holder.setAttribute('value', fmt(value));
  else node.setAttribute(name, fmt(value));
}
const round = (value, digits = 4) => Number(value.toFixed(digits));
const pos = node => Math.trunc(num(node.getAttribute('pos')));

// "vol0/1/2, finel0..2" -> vol0 vol1 vol2 finel0 finel1 finel2
export function expandParamKeys(key) {
  const names = [];
  for (const part of key.split(',').map(text => text.trim()).filter(Boolean)) {
    let match = /^(\w+?)(\d)\.\.(\d)$/.exec(part);
    if (match) {
      for (let i = Number(match[2]); i <= Number(match[3]); i++) names.push(match[1] + i);
      continue;
    }
    match = /^([A-Za-z_]+)(\d(?:\/\d)+)$/.exec(part);
    if (match) {
      for (const digit of match[2].split('/')) names.push(match[1] + digit);
      continue;
    }
    names.push(part);
  }
  return names;
}
// name -> [default, min, max, description] for every documented parameter of a plugin.
export function paramSpecs(params = {}) {
  const specs = {};
  for (const [key, spec] of Object.entries(params)) for (const name of expandParamKeys(key)) specs[name] = spec;
  return specs;
}

export const canonicalInstrumentName = name => CANONICAL_NAME[name] ?? name;
export const keyOffset = instrument => (MIDI_BASED.has(String(instrument ?? '').toLowerCase()) ? 0 : -12);

// ---------- the song ----------

export class Song {
  constructor(doc) {
    this.doc = doc;
    this.root = doc.documentElement;
    // A project LMMS 1.3 saved is written back in 1.3, where every MIDI note fits; 1.2 stores keys 0-107.
    this.modernOrigin = originVersion(doc) > LEGACY_VERSION;
    if (!this.container) throw new ProjectError('The project has no song track container');
  }

  // ----- structure -----
  get head() {
    let head = kids(this.root, 'head')[0];
    if (!head) head = insertAt(this.root, 0, this.doc.createElement('head'));
    return head;
  }
  get song() {
    return kids(this.root, 'song')[0] ?? sub(this.root, 'song');
  }
  get container() {
    return kids(this.song, 'trackcontainer').find(node => (attr(node, 'type') ?? 'song') === 'song') ?? null;
  }
  get mixer() {
    const mixer = kids(this.song, 'fxmixer')[0] ?? sub(this.song, 'fxmixer', WINDOW);
    if (!kids(mixer, 'fxchannel').some(channel => num(channel.getAttribute('num')) === 0)) {
      const master = this.doc.createElement('fxchannel');
      setAll(master, { num: 0, name: 'Master', volume: 1, muted: 0, soloed: 0 });
      sub(master, 'fxchain', { numofeffects: 0, enabled: 0 });
      insertAt(mixer, 0, master);
    }
    return mixer;
  }
  get numerator() { return Math.trunc(num(modelGet(this.head, 'timesig_numerator', 4), 4)) || 4; }
  get denominator() { return Math.trunc(num(modelGet(this.head, 'timesig_denominator', 4), 4)) || 4; }
  get tpb() { return Math.max(1, Math.floor(192 * this.numerator / this.denominator)); }
  get beatsPerBar() { return this.tpb / TICKS_PER_BEAT; }
  get tempo() { return num(modelGet(this.head, 'bpm', 140), 140); }

  barToTick(bar) {
    if (!(bar >= 0)) throw new ProjectError(`Bars count from 0 (got ${bar})`);
    return Math.round(bar * this.tpb);
  }
  tickToBar(tick) { return round(tick / this.tpb); }
  static beatsToTicks(beats) { return Math.round(beats * TICKS_PER_BEAT); }
  ceilBar(ticks) { return Math.max(1, Math.ceil(ticks / this.tpb)) * this.tpb; }

  // Keep derived attributes consistent before writing: effect counts and note order.
  finalize() {
    for (const chain of Array.from(this.root.getElementsByTagName('fxchain'))) {
      chain.setAttribute('numofeffects', String(kids(chain, 'effect').length));
    }
    for (const track of [...this.tracks(), ...this.beatTracks()]) {
      if (!kids(track, 'instrumenttrack').length) continue;
      for (const clip of kids(track, 'pattern')) {
        const notes = kids(clip, 'note').sort((a, b) => pos(a) - pos(b) || num(a.getAttribute('key')) - num(b.getAttribute('key')));
        for (const note of notes) clip.appendChild(note);
      }
    }
  }

  // ----- song settings -----
  setTempo(bpm) {
    if (!(bpm >= 10 && bpm <= 999)) throw new ProjectError('Tempo must be between 10 and 999 BPM');
    modelSet(this.head, 'bpm', Math.round(bpm));
  }
  setTimeSignature(numerator, denominator) {
    if (!(numerator >= 1 && numerator <= 32) || ![1, 2, 4, 8, 16, 32].includes(denominator)) {
      throw new ProjectError('Time signature must be 1-32 over 1, 2, 4, 8, 16 or 32');
    }
    const before = this.tpb;
    modelSet(this.head, 'timesig_numerator', numerator);
    modelSet(this.head, 'timesig_denominator', denominator);
    // Beat editor patterns sit one bar apart, so their clips move when a bar changes length.
    if (this.tpb !== before) {
      for (const track of this.beatTracks()) this.clips(track).forEach((clip, index) => clip.setAttribute('pos', String(index * this.tpb)));
    }
  }
  setMasterVolume(volume) {
    if (!(volume >= 0 && volume <= 200)) throw new ProjectError('Master volume must be 0-200');
    modelSet(this.head, 'mastervol', Math.round(volume));
  }
  setMasterPitch(semitones) {
    if (!(semitones >= -12 && semitones <= 12)) throw new ProjectError('Master pitch must be -12..12 semitones');
    modelSet(this.head, 'masterpitch', Math.trunc(semitones));
  }
  setLoop(startBar, endBar, enabled) {
    const timeline = kids(this.song, 'timeline')[0] ?? sub(this.song, 'timeline', { lp0pos: 0, lp1pos: this.tpb, lpstate: 0 });
    if (startBar !== undefined) timeline.setAttribute('lp0pos', String(this.barToTick(startBar)));
    if (endBar !== undefined) timeline.setAttribute('lp1pos', String(this.barToTick(endBar)));
    if (enabled !== undefined) timeline.setAttribute('lpstate', fmt(Boolean(enabled)));
    if (num(timeline.getAttribute('lp1pos')) <= num(timeline.getAttribute('lp0pos'))) throw new ProjectError('The loop must end after it starts');
  }
  setNotesText(text) {
    const node = kids(this.song, 'projectnotes')[0] ?? sub(this.song, 'projectnotes', WINDOW);
    while (node.firstChild) node.removeChild(node.firstChild);
    node.appendChild(this.doc.createCDATASection(String(text).replaceAll(']]>', ']] >')));
  }

  // ----- tracks -----
  tracks() { return kids(this.container, 'track').filter(track => !isAnchor(track)); }
  static trackType(track) { return TRACK_TYPES[Math.trunc(num(track.getAttribute('type'), -1))] ?? 'other'; }
  patternTracks() { return this.tracks().filter(track => Song.trackType(track) === 'pattern'); }

  // The shared container holding the instruments of the beat editor. LMMS reads it from the first pattern track only.
  store(create = false) {
    const patterns = this.patternTracks();
    for (const track of patterns) {
      const holder = kids(track, 'bbtrack')[0];
      const found = holder && kids(holder, 'trackcontainer')[0];
      if (!found) continue;
      let first = kids(patterns[0], 'bbtrack')[0];
      if (!first) first = insertAt(patterns[0], 0, this.doc.createElement('bbtrack'));
      if (holder !== first) first.appendChild(found);
      return found;
    }
    if (!create || !patterns.length) return null;
    let first = kids(patterns[0], 'bbtrack')[0];
    if (!first) first = insertAt(patterns[0], 0, this.doc.createElement('bbtrack'));
    return sub(first, 'trackcontainer', { type: 'bbtrackcontainer', visible: 0, width: 700, height: 400, x: 610, y: 5, maximized: 0, minimized: 0 });
  }
  beatTracks() {
    const found = this.store();
    return found ? kids(found, 'track') : [];
  }
  list(scope) { return scope === 'beat' ? this.beatTracks() : this.tracks(); }
  static names(tracks) { return tracks.map((track, index) => `${index}:${track.getAttribute('name') ?? ''}`).join(', ') || '(none)'; }

  // A track by index, exact name, or a unique part of its name (case ignored).
  findTrack(ref, scope = 'song') {
    const tracks = this.list(scope);
    const what = scope === 'beat' ? 'beat instrument' : 'track';
    if (ref === null || ref === undefined || typeof ref === 'boolean') throw new ProjectError(`Invalid ${what} reference ${JSON.stringify(ref)}`);
    if (typeof ref === 'number' || /^\s*\d+\s*$/.test(String(ref))) {
      const index = Number(ref);
      if (!Number.isInteger(index) || index < 0 || index >= tracks.length) {
        throw new ProjectError(`No ${what} with index ${ref} (there are ${tracks.length}: ${Song.names(tracks)})`);
      }
      return tracks[index];
    }
    const wanted = String(ref).trim().toLowerCase();
    const exact = tracks.filter(track => (track.getAttribute('name') ?? '').toLowerCase() === wanted);
    if (exact.length) return exact[0];
    const partial = tracks.filter(track => (track.getAttribute('name') ?? '').toLowerCase().includes(wanted));
    if (partial.length === 1) return partial[0];
    if (!partial.length) throw new ProjectError(`No ${what} named '${ref}'. Available: ${Song.names(tracks)}`);
    throw new ProjectError(`'${ref}' matches several ${what}s: ${partial.map(t => t.getAttribute('name')).join(', ')}. Use the index.`);
  }
  trackIndex(track, scope = 'song') { return this.list(scope).indexOf(track); }
  uniqueName(name, scope = 'song') {
    const existing = new Set(this.list(scope).map(track => (track.getAttribute('name') ?? '').toLowerCase()));
    if (name.toLowerCase() === ANCHOR.toLowerCase()) existing.add(name.toLowerCase());
    if (!existing.has(name.toLowerCase())) return name;
    let i = 2;
    while (existing.has(`${name} ${i}`.toLowerCase())) i++;
    return `${name} ${i}`;
  }
  // The <instrumenttrack> or <sampletrack> element of a track.
  static settings(track) {
    return kids(track, 'instrumenttrack')[0] ?? kids(track, 'sampletrack')[0] ?? null;
  }
  instrumentName(track) {
    const instrument = kids(kids(track, 'instrumenttrack')[0], 'instrument')[0];
    return instrument ? canonicalInstrumentName(instrument.getAttribute('name') ?? '') : null;
  }
  pluginNode(track) {
    const instrument = kids(kids(track, 'instrumenttrack')[0], 'instrument')[0];
    if (!instrument) throw new ProjectError(`Track '${track.getAttribute('name')}' is not an instrument track`);
    return kids(instrument).find(node => node.nodeName !== 'key') ?? sub(instrument, instrument.getAttribute('name') || 'instrument');
  }
  instrumentTrack(track) {
    const settings = kids(track, 'instrumenttrack')[0];
    if (!settings) throw new ProjectError(`Track '${track.getAttribute('name')}' is not an instrument track`);
    return settings;
  }

  newInstrumentTrack(parent, name, volume, pan, mixerChannel) {
    const track = sub(parent, 'track', { type: 0, name, muted: 0, solo: 0 });
    const settings = sub(track, 'instrumenttrack', { vol: volume, pan, pitch: 0, pitchrange: 1, fxch: mixerChannel, basenote: BASE_NOTE, usemasterpitch: 1 });
    sub(settings, 'instrument', { name: 'tripleoscillator' });
    const eldata = sub(settings, 'eldata', { fcut: 14000, fres: 0.5, ftype: 0, fwet: 0 });
    for (const tag of ['elvol', 'elcut', 'elres']) sub(eldata, tag, ENV_DEFAULTS);
    sub(settings, 'chordcreator', { chord: 0, chordrange: 1, 'chord-enabled': 0 });
    sub(settings, 'arpeggiator', ARP_DEFAULTS);
    sub(settings, 'midiport', MIDIPORT_DEFAULTS);
    sub(settings, 'fxchain', { numofeffects: 0, enabled: 0 });
    return track;
  }
  addInstrumentTrack(name, { volume = 100, pan = 0, mixerChannel = 0, scope = 'song' } = {}) {
    checkVolPan(volume, pan);
    this.checkChannel(mixerChannel);
    let parent = this.container;
    if (scope !== 'song') {
      if (!this.patternTracks().length) this.addPattern('Beat 1');
      parent = this.store(true);
    }
    const track = this.newInstrumentTrack(parent, this.uniqueName(name, scope), volume, pan, mixerChannel);
    if (scope !== 'song') this.patternTracks().forEach((_, index) => this.newBeatClip(track, index));
    return track;
  }
  addSampleTrack(name, { volume = 100, pan = 0, mixerChannel = 0 } = {}) {
    checkVolPan(volume, pan);
    this.checkChannel(mixerChannel);
    const track = sub(this.container, 'track', { type: 2, name: this.uniqueName(name), muted: 0, solo: 0 });
    const settings = sub(track, 'sampletrack', { vol: volume, pan, fxch: mixerChannel });
    sub(settings, 'fxchain', { numofeffects: 0, enabled: 0 });
    return track;
  }
  automationTrack(name) {
    const existing = this.tracks().find(track => Song.trackType(track) === 'automation' && track.getAttribute('name') === name);
    if (existing) return existing;
    const track = sub(this.container, 'track', { type: 5, name, muted: 0, solo: 0 });
    sub(track, 'automationtrack');
    return track;
  }

  updateTrack(track, { name, volume, pan, muted, solo, mixerChannel, pitch, pitchRange, baseNote, useMasterPitch } = {}) {
    const settings = Song.settings(track);
    if (name !== undefined) track.setAttribute('name', String(name));
    if (muted !== undefined) modelSet(track, 'muted', Boolean(muted));
    if (solo !== undefined) modelSet(track, 'solo', Boolean(solo));
    const needsSettings = [volume, pan, mixerChannel, pitch, pitchRange, baseNote, useMasterPitch];
    if (needsSettings.some(value => value !== undefined) && !settings) {
      throw new ProjectError(`Track '${track.getAttribute('name')}' (${Song.trackType(track)}) has no volume, pan or mixer settings`);
    }
    if (volume !== undefined || pan !== undefined) checkVolPan(volume ?? 100, pan ?? 0);
    if (volume !== undefined) modelSet(settings, 'vol', volume);
    if (pan !== undefined) modelSet(settings, 'pan', pan);
    if (mixerChannel !== undefined) {
      this.checkChannel(mixerChannel);
      modelSet(settings, 'fxch', Math.trunc(mixerChannel));
    }
    if ([pitch, pitchRange, baseNote, useMasterPitch].some(value => value !== undefined) && settings.nodeName !== 'instrumenttrack') {
      throw new ProjectError('Pitch and base note settings only exist on instrument tracks');
    }
    if (pitch !== undefined) {
      if (!(pitch >= -6000 && pitch <= 6000)) throw new ProjectError('pitch is in cents (-6000..6000; 100 = one semitone)');
      modelSet(settings, 'pitch', pitch);
      const needed = Math.ceil(Math.abs(pitch) / 100);
      if (needed > num(modelGet(settings, 'pitchrange', 1), 1)) modelSet(settings, 'pitchrange', Math.min(60, needed));
    }
    if (pitchRange !== undefined) modelSet(settings, 'pitchrange', Math.trunc(pitchRange));
    // The stored value says which key plays the instrument's own A4.
    if (baseNote !== undefined) modelSet(settings, 'basenote', Math.trunc(baseNote) + BASE_NOTE - 69);
    if (useMasterPitch !== undefined) modelSet(settings, 'usemasterpitch', Boolean(useMasterPitch));
  }
  removeTrack(track, scope = 'song') {
    if (scope !== 'song') remove(track);
    else if (Song.trackType(track) === 'pattern') this.removePattern(track);
    else remove(track);
  }
  moveTrack(track, newIndex, scope = 'song') {
    if (scope === 'song' && Song.trackType(track) === 'pattern') {
      throw new ProjectError('Pattern tracks cannot be reordered: their order is the pattern number');
    }
    const parent = scope === 'song' ? this.container : this.store();
    const all = kids(parent, 'track');
    const visible = this.list(scope);
    if (!(newIndex >= 0 && newIndex < visible.length)) throw new ProjectError(`newIndex must be 0..${visible.length - 1}`);
    const others = visible.filter(t => t !== track);
    others.splice(newIndex, 0, track);
    // Keep a pattern track's position among pattern tracks: moving others around them changes nothing LMMS reads.
    const anchor = all.find(isAnchor);
    for (const t of others) parent.appendChild(t);
    if (anchor) parent.appendChild(anchor);
  }
  duplicateTrack(track, name) {
    if (Song.trackType(track) === 'pattern') throw new ProjectError('Use duplicate_pattern for beat patterns');
    const clone = track.cloneNode(true);
    clone.setAttribute('name', this.uniqueName(name || `${track.getAttribute('name') ?? 'Track'} copy`));
    stripIds(clone);
    if (track.nextSibling) track.parentNode.insertBefore(clone, track.nextSibling);
    else track.parentNode.appendChild(clone);
    return clone;
  }

  // ----- instruments -----
  // Replace a track's instrument plugin with a default instance.
  setInstrument(track, instrument) {
    const settings = this.instrumentTrack(track);
    const key = canonicalInstrumentName(String(instrument).trim()).toLowerCase();
    const spec = catalog.INSTRUMENTS[key];
    const stored = STORED_NAME[key] ?? key;
    const oldOffset = keyOffset(this.instrumentName(track));
    for (const old of kids(settings, 'instrument')) remove(old);
    const holder = insertAt(settings, 0, this.doc.createElement('instrument'));
    holder.setAttribute('name', stored);
    const node = sub(holder, stored);
    if (spec) {
      setAll(node, spec.defaults ?? {});
      if (key === 'bitinvader') node.setAttribute('sampleShape', catalog.waveTable('sine', 128));
    }
    this.shiftKeys(track, keyOffset(key) - oldOffset);
    return node;
  }
  // MIDI-based plugins store notes an octave higher in the 1.2 layout; moving between the two keeps the pitch.
  shiftKeys(track, delta) {
    if (!delta) return;
    for (const clip of this.clips(track)) for (const note of kids(clip, 'note')) note.setAttribute('key', String(num(note.getAttribute('key')) + delta));
  }
  setInstrumentParams(track, params) {
    const node = this.pluginNode(track);
    const name = this.instrumentName(track) ?? '';
    const specs = paramSpecs(catalog.INSTRUMENTS[name]?.params);
    const warnings = [];
    for (const [key, value] of Object.entries(params)) {
      if (!/^[A-Za-z_][\w.-]*$/.test(key)) throw new ProjectError(`'${key}' is not a parameter name`);
      if (name === 'bitinvader' && key === 'wave') {
        const length = Math.trunc(num(node.getAttribute('sampleLength'), 128)) || 128;
        node.setAttribute('sampleShape', catalog.waveTable(String(value), length));
        continue;
      }
      if (value === null || typeof value === 'object') throw new ProjectError(`Parameter '${key}' must be a number or string`);
      const spec = specs[key];
      if (spec && typeof value === 'number' && spec[1] !== null && !(value >= spec[1] && value <= spec[2])) {
        throw new ProjectError(`${name}.${key} must be ${spec[1]}..${spec[2]}`);
      }
      if (!spec && Object.keys(specs).length && !node.hasAttribute(key) && !modelNode(node, key)) {
        warnings.push(`'${key}' is not a documented ${name} parameter (written anyway)`);
      }
      modelSet(node, key, value);
    }
    return warnings;
  }

  // ----- envelope, filter, arpeggiator, stacking -----
  eldata(track) {
    const settings = this.instrumentTrack(track);
    const eldata = kids(settings, 'eldata')[0] ?? sub(settings, 'eldata', { fcut: 14000, fres: 0.5, ftype: 0, fwet: 0 });
    for (const tag of ['elvol', 'elcut', 'elres']) if (!kids(eldata, tag).length) sub(eldata, tag, ENV_DEFAULTS);
    return eldata;
  }
  // Seconds -> knob value (an LMMS envelope segment lasts 5 s * value^2).
  static envTime(seconds, limit = 2) {
    if (seconds < 0) throw new ProjectError('Envelope times must not be negative');
    return Math.min(limit, Math.sqrt(seconds / 5));
  }
  setEnvelope(track, target, { attack, hold, decay, sustain, release, predelay, amount, lfoAmount, lfoSpeedHz, lfoWave, lfoAttack, lfoPredelay } = {}) {
    const tag = { volume: 'elvol', vol: 'elvol', cutoff: 'elcut', cut: 'elcut', filter: 'elcut', resonance: 'elres', res: 'elres' }[String(target).toLowerCase()];
    if (!tag) throw new ProjectError("Envelope target must be 'volume', 'cutoff' or 'resonance'");
    const eldata = this.eldata(track);
    const env = kids(eldata, tag)[0];
    const times = { att: attack, hold, dec: decay, rel: release, pdel: predelay };
    const touched = [...Object.values(times), sustain].some(value => value !== undefined);
    for (const [key, seconds] of Object.entries(times)) if (seconds !== undefined) modelSet(env, key, round(Song.envTime(seconds)));
    if (sustain !== undefined) {
      if (!(sustain >= 0 && sustain <= 1)) throw new ProjectError('sustain is a level between 0 and 1');
      modelSet(env, 'sustain', sustain);
    }
    if (amount !== undefined) {
      if (!(amount >= -1 && amount <= 1)) throw new ProjectError('amount must be -1..1');
      modelSet(env, 'amt', amount);
    } else if (touched && num(modelGet(env, 'amt', 0)) === 0) {
      modelSet(env, 'amt', 1); // an envelope with amount 0 does nothing
    }
    if (lfoAmount !== undefined) {
      if (!(lfoAmount >= -1 && lfoAmount <= 1)) throw new ProjectError('lfoAmount must be -1..1');
      modelSet(env, 'lamt', lfoAmount);
    }
    if (lfoSpeedHz !== undefined) {
      if (!(lfoSpeedHz > 0)) throw new ProjectError('lfoSpeedHz must be positive');
      // One LFO period is 20 s * value, or a hundredth of that with the x100 switch.
      const period = 1 / lfoSpeedHz;
      const fast = period < 0.4;
      const value = period / 20 * (fast ? 100 : 1);
      modelSet(env, 'x100', fast);
      modelSet(env, 'lspd', round(Math.min(1, Math.max(0.001, value)), 5));
    }
    if (lfoWave !== undefined) {
      const waves = ['sine', 'triangle', 'saw', 'square', 'user', 'random'];
      const index = waves.indexOf(String(lfoWave).toLowerCase());
      if (index < 0) throw new ProjectError(`lfoWave must be one of ${waves.join(', ')}`);
      modelSet(env, 'lshp', index);
    }
    if (lfoAttack !== undefined) modelSet(env, 'latt', round(Song.envTime(lfoAttack, 1)));
    if (lfoPredelay !== undefined) modelSet(env, 'lpdel', round(Song.envTime(lfoPredelay, 1)));
    if (tag !== 'elvol' && num(modelGet(eldata, 'fwet', 0)) === 0) modelSet(eldata, 'fwet', 1); // filter envelopes need the filter on
    return attributes(env);
  }
  setFilter(track, { enabled, filterType, cutoff, resonance } = {}) {
    const eldata = this.eldata(track);
    if (filterType !== undefined) {
      let index;
      if (typeof filterType === 'number' || /^\d+$/.test(String(filterType))) index = Number(filterType);
      else {
        let key = String(filterType).toLowerCase().replace(/-/g, '').replace(/ /g, '_');
        key = { lp: 'lowpass', hp: 'highpass', bp: 'bandpass_csg', bandpass: 'bandpass_csg', low_pass: 'lowpass', high_pass: 'highpass' }[key] ?? key;
        index = catalog.FILTER_TYPES.indexOf(key);
        if (index < 0) throw new ProjectError(`Unknown filter type '${filterType}'. Available: ${catalog.FILTER_TYPES.join(', ')}`);
      }
      if (!(index >= 0 && index < catalog.FILTER_TYPES.length)) throw new ProjectError('Filter type index out of range');
      modelSet(eldata, 'ftype', index);
    }
    if (cutoff !== undefined) {
      if (!(cutoff >= 1 && cutoff <= 14000)) throw new ProjectError('cutoff must be 1-14000 Hz');
      modelSet(eldata, 'fcut', cutoff);
    }
    if (resonance !== undefined) {
      if (!(resonance >= 0.01 && resonance <= 10)) throw new ProjectError('resonance must be 0.01-10 (0.5 = neutral)');
      modelSet(eldata, 'fres', resonance);
    }
    if (enabled === undefined && [filterType, cutoff, resonance].some(value => value !== undefined)) enabled = true;
    if (enabled !== undefined) modelSet(eldata, 'fwet', Boolean(enabled));
    return {
      enabled: num(modelGet(eldata, 'fwet', 0)) !== 0,
      type: catalog.FILTER_TYPES[Math.trunc(num(modelGet(eldata, 'ftype', 0))) % catalog.FILTER_TYPES.length],
      cutoff: num(modelGet(eldata, 'fcut', 14000)), resonance: num(modelGet(eldata, 'fres', 0.5)),
    };
  }
  static chordIndex(chord) {
    if (typeof chord === 'number') {
      if (!(Number.isInteger(chord) && chord >= 0 && chord < catalog.CHORD_TABLE.length)) throw new ProjectError('Chord index out of range');
      return chord;
    }
    let key = String(chord).trim().toLowerCase();
    key = { maj: 'major', min: 'minor', m: 'minor', power: '5' }[key] ?? key;
    const index = catalog.CHORD_TABLE.findIndex(name => name.toLowerCase() === key);
    if (index < 0) throw new ProjectError(`Unknown chord '${chord}'. Available: ${catalog.CHORD_TABLE.slice(0, 67).join(', ')}`);
    return index;
  }
  setArpeggiator(track, { enabled = true, chord, direction, octaves, timeMs, gate, mode } = {}) {
    const settings = this.instrumentTrack(track);
    const arp = kids(settings, 'arpeggiator')[0] ?? sub(settings, 'arpeggiator', ARP_DEFAULTS);
    modelSet(arp, 'arp-enabled', Boolean(enabled));
    if (chord !== undefined) modelSet(arp, 'arp', Song.chordIndex(chord));
    if (direction !== undefined) {
      const key = String(direction).toLowerCase().replace(/ /g, '_').replace('and_', '');
      const index = catalog.ARP_DIRECTIONS.indexOf(key);
      if (index < 0) throw new ProjectError(`direction must be one of ${catalog.ARP_DIRECTIONS.join(', ')}`);
      modelSet(arp, 'arpdir', index);
    }
    if (octaves !== undefined) {
      if (!(octaves >= 1 && octaves <= 9)) throw new ProjectError('octaves must be 1-9');
      modelSet(arp, 'arprange', Math.trunc(octaves));
    }
    if (timeMs !== undefined) {
      if (!(timeMs >= 25 && timeMs <= 2000)) throw new ProjectError('timeMs must be 25-2000');
      modelSet(arp, 'arptime', timeMs);
    }
    if (gate !== undefined) {
      if (!(gate >= 1 && gate <= 200)) throw new ProjectError('gate must be 1-200 (%)');
      modelSet(arp, 'arpgate', gate);
    }
    if (mode !== undefined) {
      const index = catalog.ARP_MODES.indexOf(String(mode).toLowerCase());
      if (index < 0) throw new ProjectError(`mode must be one of ${catalog.ARP_MODES.join(', ')}`);
      modelSet(arp, 'arpmode', index);
    }
    return {
      enabled: num(modelGet(arp, 'arp-enabled', 0)) !== 0, chord: catalog.CHORD_TABLE[Math.trunc(num(modelGet(arp, 'arp', 0)))],
      direction: catalog.ARP_DIRECTIONS[Math.trunc(num(modelGet(arp, 'arpdir', 0)))], octaves: num(modelGet(arp, 'arprange', 1), 1),
      timeMs: num(modelGet(arp, 'arptime', 200), 200), gate: num(modelGet(arp, 'arpgate', 100), 100),
    };
  }
  setChordStacking(track, { enabled = true, chord, octaves } = {}) {
    const settings = this.instrumentTrack(track);
    const stack = kids(settings, 'chordcreator')[0] ?? sub(settings, 'chordcreator', { chord: 0, chordrange: 1, 'chord-enabled': 0 });
    modelSet(stack, 'chord-enabled', Boolean(enabled));
    if (chord !== undefined) modelSet(stack, 'chord', Song.chordIndex(chord));
    if (octaves !== undefined) {
      if (!(octaves >= 1 && octaves <= 9)) throw new ProjectError('octaves must be 1-9');
      modelSet(stack, 'chordrange', Math.trunc(octaves));
    }
    return {
      enabled: num(modelGet(stack, 'chord-enabled', 0)) !== 0, chord: catalog.CHORD_TABLE[Math.trunc(num(modelGet(stack, 'chord', 0)))],
      octaves: num(modelGet(stack, 'chordrange', 1), 1),
    };
  }

  // ----- clips and notes -----
  clips(track) {
    return kids(track).filter(node => ['pattern', 'sampletco', 'bbtco', 'automationpattern'].includes(node.nodeName)).sort((a, b) => pos(a) - pos(b));
  }
  midiClips(track) { return this.clips(track).filter(clip => clip.nodeName === 'pattern'); }
  clipLength(clip) {
    const length = Math.trunc(num(clip.getAttribute('len')));
    if (length > 0) return length;
    let end = 0;
    for (const note of kids(clip, 'note')) {
      const noteLength = Math.trunc(num(note.getAttribute('len')));
      end = Math.max(end, pos(note) + (noteLength > 0 ? noteLength : TICKS_PER_STEP));
    }
    for (const point of kids(clip, 'time')) end = Math.max(end, pos(point));
    return this.ceilBar(end);
  }
  newMidiClip(track, position, length, name = '') {
    return sub(track, 'pattern', { type: 1, name, muted: 0, pos: position, steps: 16, len: length });
  }
  newBeatClip(track, index) {
    return sub(track, 'pattern', { type: 0, name: '', muted: 0, pos: index * this.tpb, steps: Math.floor(this.tpb / TICKS_PER_STEP), len: this.tpb });
  }
  checkPitch(pitch, offset) {
    const key = pitch + offset;
    const ok = this.modernOrigin ? pitch >= 0 && pitch <= 127 : key >= 0 && key <= 107;
    if (!ok) throw new ProjectError(`Pitch ${pitchName(pitch)} is outside the range LMMS can store for this instrument`);
    return key;
  }
  noteElement(event, offsetTicks, offset, step = false) {
    const key = this.checkPitch(event.pitch, offset);
    if (!(event.velocity >= 0 && event.velocity <= 200)) throw new ProjectError('velocity must be 0-200 (100 = normal)');
    if (!(event.pan >= -100 && event.pan <= 100)) throw new ProjectError('pan must be -100..100');
    const position = offsetTicks + Song.beatsToTicks(event.start);
    if (position < 0) throw new ProjectError('Notes cannot start before the clip start');
    const node = this.doc.createElement('note');
    // In the 1.2 layout a step note (drum hit) is marked by a negative length.
    setAll(node, { key, vol: event.velocity, pan: event.pan, len: step ? -192 : Math.max(1, Song.beatsToTicks(event.length)), pos: position });
    return node;
  }
  findClipAt(track, tick) {
    const clips = this.midiClips(track);
    return clips.find(clip => pos(clip) === tick) ?? clips.find(clip => pos(clip) < tick && tick < pos(clip) + this.clipLength(clip)) ?? null;
  }
  // Add notes to a song instrument track; each event's start counts in beats from `bar`.
  addNotes(track, events, { bar = 0, replace = false, clipName, lengthBars } = {}) {
    this.instrumentTrack(track);
    if (!events.length && lengthBars === undefined) throw new ProjectError('No notes given');
    const tick = this.barToTick(bar);
    let clip = this.findClipAt(track, tick);
    const created = !clip;
    if (!clip) clip = this.newMidiClip(track, tick, this.tpb, clipName ?? '');
    else if (clipName !== undefined) clip.setAttribute('name', clipName);
    const clipPos = pos(clip);
    const offset = tick - clipPos;
    const shift = keyOffset(this.instrumentName(track));
    const notes = events.map(event => this.noteElement(event, offset, shift));
    let end = Math.max(offset, ...notes.map(note => pos(note) + num(note.getAttribute('len'))));
    if (lengthBars !== undefined) end = Math.max(end, offset + Math.round(lengthBars * this.tpb));
    if (replace) {
      const start = Math.min(offset, ...notes.map(pos));
      const lo = offset + Math.floor((start - offset) / this.tpb) * this.tpb;
      const hi = this.ceilBar(end);
      for (const note of kids(clip, 'note')) if (pos(note) >= lo && pos(note) < hi) remove(note);
    }
    for (const note of notes) clip.appendChild(note);
    clip.setAttribute('type', '1');
    const length = Math.max(created ? 0 : this.clipLength(clip), this.ceilBar(end));
    clip.setAttribute('len', String(length));
    const result = { clipBar: this.tickToBar(clipPos), clipLengthBars: length / this.tpb, notesAdded: notes.length, notesInClip: kids(clip, 'note').length, createdClip: created };
    const overlap = this.clips(track).find(other => other !== clip && pos(other) > clipPos && pos(other) < clipPos + length);
    if (overlap) result.warning = `The clip now overlaps the clip starting at bar ${this.tickToBar(pos(overlap))}`;
    return result;
  }
  readNotes(track, { fromBar, lengthBars, scope = 'song', pattern } = {}) {
    const shift = keyOffset(this.instrumentName(track));
    const lo = fromBar !== undefined ? this.barToTick(fromBar) : 0;
    const hi = lengthBars !== undefined ? lo + Math.round(lengthBars * this.tpb) : Infinity;
    let clips = this.midiClips(track);
    if (scope !== 'song') clips = pattern !== undefined && pattern < clips.length ? [clips[pattern]] : [];
    const result = [];
    for (const clip of clips) {
      const clipPos = scope !== 'song' ? 0 : pos(clip);
      const notes = [];
      for (const note of kids(clip, 'note')) {
        const start = clipPos + pos(note);
        if (start < lo || start >= hi) continue;
        const length = Math.trunc(num(note.getAttribute('len')));
        notes.push({
          pitch: pitchName(Math.max(0, Math.min(127, num(note.getAttribute('key')) - shift))),
          start: round(pos(note) / TICKS_PER_BEAT), length: length < 0 ? 0.25 : round(length / TICKS_PER_BEAT),
          velocity: Math.trunc(num(note.getAttribute('vol'), 100)),
        });
      }
      if (notes.length || fromBar === undefined) {
        const entry = { ...(scope === 'song' ? { bar: this.tickToBar(clipPos) } : {}), lengthBars: round(this.clipLength(clip) / this.tpb, 3), notes };
        if (clip.getAttribute('name')) entry.name = clip.getAttribute('name');
        result.push(entry);
      }
    }
    return result;
  }
  range(fromBar, lengthBars) {
    const lo = fromBar !== undefined ? this.barToTick(fromBar) : 0;
    return [lo, lengthBars !== undefined ? lo + Math.round(lengthBars * this.tpb) : Infinity];
  }
  transpose(track, semitones, fromBar, lengthBars) {
    const [lo, hi] = this.range(fromBar, lengthBars);
    const shift = keyOffset(this.instrumentName(track));
    const changed = [];
    for (const clip of this.midiClips(track)) {
      for (const note of kids(clip, 'note')) {
        if (pos(clip) + pos(note) < lo || pos(clip) + pos(note) >= hi) continue;
        const key = num(note.getAttribute('key')) + semitones;
        try {
          this.checkPitch(key - shift, shift);
        } catch {
          throw new ProjectError('Transposing would move notes outside the playable range');
        }
        changed.push([note, key]);
      }
    }
    for (const [note, key] of changed) note.setAttribute('key', String(key));
    return changed.length;
  }
  // Delete notes in a bar range; clips starting in the range that end up empty are removed too.
  removeNotes(track, fromBar, lengthBars) {
    const [lo, hi] = this.range(fromBar, lengthBars);
    let removed = 0;
    for (const clip of this.midiClips(track)) {
      for (const note of kids(clip, 'note')) {
        if (pos(clip) + pos(note) >= lo && pos(clip) + pos(note) < hi) {
          remove(note);
          removed++;
        }
      }
      if (!kids(clip, 'note').length && pos(clip) >= lo && pos(clip) < hi) remove(clip);
    }
    return removed;
  }
  removeClips(track, fromBar, lengthBars) {
    const [lo, hi] = this.range(fromBar, lengthBars);
    let removed = 0;
    for (const clip of this.clips(track)) {
      if (pos(clip) >= lo && pos(clip) < hi) {
        remove(clip);
        removed++;
      }
    }
    return removed;
  }
  // Copy every clip that starts inside a section to another position, `times` times back to back.
  copySection(fromBar, lengthBars, toBar, times = 1, tracks = null) {
    if (!(times >= 1 && times <= 200)) throw new ProjectError('times must be 1-200');
    if (!(lengthBars > 0)) throw new ProjectError('lengthBars must be positive');
    const lo = this.barToTick(fromBar);
    const span = Math.round(lengthBars * this.tpb);
    const dest = this.barToTick(toBar);
    let copied = 0;
    for (const track of tracks ?? this.tracks()) {
      const source = this.clips(track).filter(clip => pos(clip) >= lo && pos(clip) < lo + span);
      for (let repeat = 0; repeat < times; repeat++) {
        const shift = dest - lo + repeat * span;
        if (shift === 0) continue;
        for (const clip of source) {
          const clone = clip.cloneNode(true);
          clone.setAttribute('pos', String(pos(clip) + shift));
          track.appendChild(clone);
          copied++;
        }
      }
    }
    return copied;
  }
  songLengthTicks() {
    let end = 0;
    for (const track of kids(this.container, 'track')) {
      for (const clip of this.clips(track)) end = Math.max(end, pos(clip) + this.clipLength(clip));
    }
    return end;
  }

  // ----- beat editor -----
  findPattern(ref) {
    const patterns = this.patternTracks();
    const listing = patterns.map((track, index) => `${index}:${track.getAttribute('name') ?? ''}`).join(', ') || '(none)';
    if (ref === null || ref === undefined || typeof ref === 'boolean') throw new ProjectError(`Invalid pattern reference ${JSON.stringify(ref)}`);
    if (typeof ref === 'number' || /^\s*\d+\s*$/.test(String(ref))) {
      const index = Number(ref);
      if (!(Number.isInteger(index) && index >= 0 && index < patterns.length)) throw new ProjectError(`No pattern with index ${ref}. Patterns: ${listing}`);
      return index;
    }
    const wanted = String(ref).trim().toLowerCase();
    const index = patterns.findIndex(track => (track.getAttribute('name') ?? '').toLowerCase() === wanted);
    if (index < 0) throw new ProjectError(`No pattern named '${ref}'. Patterns: ${listing}`);
    return index;
  }
  // A pattern is a row of the beat editor plus a pattern track in the song.
  addPattern(name) {
    if (this.patternTracks().some(track => (track.getAttribute('name') ?? '').toLowerCase() === name.toLowerCase())) {
      throw new ProjectError(`A pattern named '${name}' already exists`);
    }
    const track = sub(this.container, 'track', { type: 1, name, muted: 0, solo: 0 });
    sub(track, 'bbtrack');
    const index = this.patternTracks().length - 1;
    for (const inner of this.beatTracks()) if (this.clips(inner).length <= index) this.newBeatClip(inner, index);
    return index;
  }
  duplicatePattern(index, name) {
    const created = this.addPattern(name);
    for (const inner of this.beatTracks()) {
      const clips = this.clips(inner);
      const [source, target] = [clips[index], clips[created]];
      for (const key of ['steps', 'len', 'type']) if (source.hasAttribute(key)) target.setAttribute(key, source.getAttribute(key));
      while (target.firstChild) target.removeChild(target.firstChild);
      for (const child of kids(source)) target.appendChild(child.cloneNode(true));
    }
    return created;
  }
  removePattern(track) {
    const patterns = this.patternTracks();
    const index = patterns.indexOf(track);
    const found = this.store();
    if (found && patterns.length > 1) {
      const holder = kids(track, 'bbtrack')[0];
      if (holder && found.parentNode === holder) {
        const other = patterns[index === 0 ? 1 : 0];
        let target = kids(other, 'bbtrack')[0];
        if (!target) target = insertAt(other, 0, this.doc.createElement('bbtrack'));
        target.appendChild(found);
      }
      for (const inner of kids(found, 'track')) {
        const clips = this.clips(inner);
        if (index < clips.length) remove(clips[index]);
        this.clips(inner).forEach((clip, i) => clip.setAttribute('pos', String(i * this.tpb)));
      }
    }
    remove(track);
  }
  beatClip(inner, pattern) {
    let clips = this.clips(inner);
    while (clips.length <= pattern) {
      this.newBeatClip(inner, clips.length);
      clips = this.clips(inner);
    }
    return clips[pattern];
  }
  // Replace one beat instrument's notes in a pattern with step notes.
  setSteps(pattern, inner, velocities, pitch) {
    const clip = this.beatClip(inner, pattern);
    for (const note of kids(clip, 'note')) remove(note);
    const shift = keyOffset(this.instrumentName(inner));
    velocities.forEach((velocity, i) => {
      if (velocity > 0) clip.appendChild(this.noteElement(noteEvent(pitch ?? 69, i * 0.25, 0.25, velocity), 0, shift, true));
    });
    const stepsPerBar = Math.max(1, Math.floor(this.tpb / TICKS_PER_STEP));
    const steps = Math.ceil(velocities.length / stepsPerBar) * stepsPerBar;
    setAll(clip, { steps, type: 0, len: steps / stepsPerBar * this.tpb });
  }
  // Melodic notes (a bassline, say) on a beat instrument, looping with the drums.
  addBeatNotes(pattern, inner, events, replace = false) {
    const clip = this.beatClip(inner, pattern);
    if (replace) for (const note of kids(clip, 'note')) remove(note);
    const shift = keyOffset(this.instrumentName(inner));
    const notes = events.map(event => this.noteElement(event, 0, shift));
    for (const note of notes) clip.appendChild(note);
    const end = Math.max(this.tpb, ...kids(clip, 'note').map(note => pos(note) + Math.max(num(note.getAttribute('len')), TICKS_PER_STEP)));
    const length = this.ceilBar(end);
    setAll(clip, { len: length, steps: length / TICKS_PER_STEP, type: 1 });
    return { notesAdded: notes.length, patternLengthBars: length / this.tpb };
  }
  patternLengthBars(pattern) {
    let longest = this.tpb;
    for (const inner of this.beatTracks()) {
      const clip = this.clips(inner)[pattern];
      if (clip && kids(clip, 'note').length) longest = Math.max(longest, this.clipLength(clip));
    }
    return longest / this.tpb;
  }
  placePattern(pattern, bar, lengthBars) {
    if (!(lengthBars > 0)) throw new ProjectError('lengthBars must be positive');
    sub(this.patternTracks()[pattern], 'bbtco', { pos: this.barToTick(bar), len: Math.round(lengthBars * this.tpb), name: '', muted: 0 });
  }

  // ----- sample clips -----
  addSampleClip(track, src, bar, lengthTicks) {
    if (!kids(track, 'sampletrack').length) throw new ProjectError(`Track '${track.getAttribute('name')}' is not a sample track`);
    sub(track, 'sampletco', { pos: this.barToTick(bar), len: Math.max(1, lengthTicks), muted: 0, src });
  }

  // ----- mixer -----
  channels() { return kids(this.mixer, 'fxchannel').sort((a, b) => num(a.getAttribute('num')) - num(b.getAttribute('num'))); }
  channel(number) {
    const found = this.channels().find(channel => num(channel.getAttribute('num')) === Number(number));
    if (!found) {
      throw new ProjectError(`No mixer channel ${number}. Channels: ${this.channels().map(c => `${num(c.getAttribute('num'))}:${c.getAttribute('name') ?? ''}`).join(', ')}`);
    }
    return found;
  }
  checkChannel(number) {
    if (!Number.isInteger(number)) throw new ProjectError('mixerChannel must be a channel number (0 = master)');
    this.channel(number);
  }
  addChannel(name, volume = 100) {
    if (!(volume >= 0 && volume <= 200)) throw new ProjectError('Mixer volume must be 0-200 (100 = 0 dB)');
    const number = Math.max(...this.channels().map(channel => num(channel.getAttribute('num')))) + 1;
    if (number > 63 && !this.modernOrigin) throw new ProjectError('A project in the LMMS 1.2 layout holds at most 64 mixer channels');
    const channel = sub(this.mixer, 'fxchannel', { num: number, name, volume: volume / 100, muted: 0, soloed: 0 });
    sub(channel, 'fxchain', { numofeffects: 0, enabled: 0 });
    sub(channel, 'send', { channel: 0, amount: 1 });
    return number;
  }
  updateChannel(number, { name, volume, muted, solo } = {}) {
    const channel = this.channel(number);
    if (name !== undefined) channel.setAttribute('name', String(name));
    if (volume !== undefined) {
      if (!(volume >= 0 && volume <= 200)) throw new ProjectError('Mixer volume must be 0-200 (100 = 0 dB)');
      modelSet(channel, 'volume', volume / 100);
    }
    if (muted !== undefined) modelSet(channel, 'muted', Boolean(muted));
    if (solo !== undefined) modelSet(channel, 'soloed', Boolean(solo));
  }
  // Create or update (amount in %) or remove (amount 0) a send between channels.
  setSend(source, target, amount) {
    if (source === 0) throw new ProjectError('The master channel cannot send anywhere');
    if (source === target) throw new ProjectError('A channel cannot send to itself');
    const channel = this.channel(source);
    this.channel(target);
    if (this.reaches(target, source)) throw new ProjectError('That send would create a feedback loop');
    const existing = kids(channel, 'send').find(send => num(send.getAttribute('channel')) === target);
    if (!amount) {
      if (existing) remove(existing);
      return;
    }
    if (!(amount > 0 && amount <= 100)) throw new ProjectError('Send amount must be 0-100 (%)');
    modelSet(existing ?? sub(channel, 'send', { channel: target }), 'amount', amount / 100);
  }
  // True when audio from channel `from` can arrive at channel `to` through existing sends.
  reaches(from, to, seen = new Set()) {
    if (from === to) return true;
    if (seen.has(from)) return false;
    seen.add(from);
    const channel = this.channels().find(c => num(c.getAttribute('num')) === from);
    return Boolean(channel) && kids(channel, 'send').some(send => this.reaches(num(send.getAttribute('channel')), to, seen));
  }
  removeChannel(number) {
    if (number === 0) throw new ProjectError('The master channel cannot be removed');
    remove(this.channel(number));
    for (const channel of this.channels()) {
      const n = num(channel.getAttribute('num'));
      if (n > number) channel.setAttribute('num', String(n - 1));
      for (const send of kids(channel, 'send')) {
        const target = num(send.getAttribute('channel'));
        if (target === number) remove(send);
        else if (target > number) send.setAttribute('channel', String(target - 1));
      }
      if (num(channel.getAttribute('num')) !== 0 && !kids(channel, 'send').length) sub(channel, 'send', { channel: 0, amount: 1 });
    }
    for (const track of [...this.tracks(), ...this.beatTracks()]) {
      const settings = Song.settings(track);
      if (!settings) continue;
      const current = Math.trunc(num(modelGet(settings, 'fxch', 0)));
      if (current === number) modelSet(settings, 'fxch', 0);
      else if (current > number) modelSet(settings, 'fxch', current - 1);
    }
  }

  // ----- effects -----
  chain({ track, channel } = {}) {
    let owner;
    if (track) {
      owner = Song.settings(track);
      if (!owner) throw new ProjectError(`Track '${track.getAttribute('name')}' cannot hold effects (only instrument and sample tracks can)`);
    } else owner = this.channel(channel ?? 0);
    return kids(owner, 'fxchain')[0] ?? sub(owner, 'fxchain', { numofeffects: 0, enabled: 0 });
  }
  addEffect(chain, effect, { params, wet = 1, position } = {}) {
    const name = String(effect).trim().toLowerCase();
    const spec = catalog.EFFECTS[name];
    if (!spec) throw new ProjectError(`Unknown effect '${effect}'. Available: ${Object.keys(catalog.EFFECTS).sort().join(', ')}`);
    if (!(wet >= -1 && wet <= 1)) throw new ProjectError('wet must be between -1 and 1 (1 = fully wet)');
    const node = this.doc.createElement('effect');
    setAll(node, { name, on: 1, wet, autoquit: 1, gate: 0 });
    sub(node, spec.node);
    sub(node, 'key');
    const effects = kids(chain, 'effect');
    const index = position === undefined ? effects.length : Math.max(0, Math.min(position, effects.length));
    if (index === effects.length) chain.appendChild(node);
    else chain.insertBefore(node, effects[index]);
    modelSet(chain, 'enabled', true);
    chain.setAttribute('numofeffects', String(effects.length + 1));
    const warnings = params ? this.updateEffect(chain, index, { params }) : [];
    return { index, warnings };
  }
  effect(chain, index) {
    const effects = kids(chain, 'effect');
    if (!(index >= 0 && index < effects.length)) throw new ProjectError(`No effect at position ${index} (the chain has ${effects.length} effects)`);
    return effects[index];
  }
  static controls(effect) {
    const found = kids(effect).find(node => !['key', 'connection'].includes(node.nodeName) && !node.hasAttribute('value'));
    if (found) return found;
    const spec = catalog.EFFECTS[effect.getAttribute('name') ?? ''];
    const node = effect.ownerDocument.createElement(spec ? spec.node : 'controls');
    return insertAt(effect, 0, node);
  }
  updateEffect(chain, index, { params, wet, enabled } = {}) {
    const effect = this.effect(chain, index);
    const warnings = [];
    if (wet !== undefined) {
      if (!(wet >= -1 && wet <= 1)) throw new ProjectError('wet must be between -1 and 1');
      modelSet(effect, 'wet', wet);
    }
    if (enabled !== undefined) modelSet(effect, 'on', Boolean(enabled));
    if (params) {
      const controls = Song.controls(effect);
      const name = effect.getAttribute('name');
      const specs = paramSpecs(catalog.EFFECTS[name]?.params);
      for (const [key, value] of Object.entries(params)) {
        if (!/^[A-Za-z_][\w.-]*$/.test(key)) throw new ProjectError(`'${key}' is not a parameter name`);
        if (value === null || typeof value === 'object') throw new ProjectError(`Effect parameter '${key}' must be a number`);
        const spec = specs[key];
        if (!spec && Object.keys(specs).length && !controls.hasAttribute(key)) warnings.push(`'${key}' is not a documented ${name} parameter (written anyway)`);
        if (spec && typeof value === 'number' && spec[1] !== null && !(value >= spec[1] && value <= spec[2])) throw new ProjectError(`${name}.${key} must be ${spec[1]}..${spec[2]}`);
        modelSet(controls, key, value);
      }
    }
    return warnings;
  }
  removeEffect(chain, index) {
    const effect = this.effect(chain, index);
    remove(effect);
    const remaining = kids(chain, 'effect').length;
    chain.setAttribute('numofeffects', String(remaining));
    if (!remaining) modelSet(chain, 'enabled', false);
    return effect.getAttribute('name');
  }
  describeChain(chain) {
    if (!chain) return [];
    return kids(chain, 'effect').map((effect, index) => {
      const entry = { index, effect: effect.getAttribute('name'), wet: num(modelGet(effect, 'wet', 1), 1), enabled: num(modelGet(effect, 'on', 1), 1) !== 0 };
      const controls = kids(effect).find(node => !['key', 'connection'].includes(node.nodeName) && !node.hasAttribute('value'));
      if (controls && effect.getAttribute('name') !== 'ladspaeffect') {
        const params = Object.fromEntries(Object.entries(attributes(controls)).filter(([, value]) => value.length < 40));
        if (Object.keys(params).length) entry.params = params;
      }
      return entry;
    });
  }

  // ----- automation and controllers -----
  // Where an automatable value lives: [element, attribute, label, scale from the user's unit to the stored one].
  resolveParameter(parameter, { track, channel, effectIndex } = {}) {
    const key = String(parameter).trim();
    const low = key.toLowerCase();
    if (effectIndex !== undefined) {
      const chain = this.chain({ track, channel });
      const effect = this.effect(chain, effectIndex);
      const owner = track ? track.getAttribute('name') : `Mixer ${channel ?? 0}`;
      if (low === 'wet' || low === 'wet/dry') return [effect, 'wet', `${owner} > ${effect.getAttribute('name')} > wet`, 1];
      return [Song.controls(effect), key, `${owner} > ${effect.getAttribute('name')} > ${key}`, 1];
    }
    if (track) {
      const settings = Song.settings(track);
      if (!settings) throw new ProjectError(`Track '${track.getAttribute('name')}' has no automatable settings`);
      const name = track.getAttribute('name') ?? '';
      const simple = { volume: 'vol', vol: 'vol', pan: 'pan', panning: 'pan' };
      if (simple[low]) return [settings, simple[low], `${name} > ${low}`, 1];
      if (settings.nodeName !== 'instrumenttrack') throw new ProjectError("Sample tracks only have 'volume' and 'pan'");
      if (low === 'pitch') return [settings, 'pitch', `${name} > pitch`, 1];
      if (['cutoff', 'filter_cutoff', 'fcut'].includes(low)) return [this.eldata(track), 'fcut', `${name} > cutoff`, 1];
      if (['resonance', 'filter_resonance', 'fres'].includes(low)) return [this.eldata(track), 'fres', `${name} > resonance`, 1];
      const node = this.pluginNode(track);
      const instrument = this.instrumentName(track);
      const known = Object.keys(catalog.INSTRUMENTS[instrument]?.defaults ?? {});
      if (known.length && !node.hasAttribute(key) && !modelNode(node, key) && !known.includes(key)) {
        throw new ProjectError(`'${key}' is not a parameter of track '${name}'. Use volume, pan, pitch, cutoff, resonance or an instrument parameter: ${Object.keys(attributes(node)).sort().join(', ')}`);
      }
      return [node, key, `${name} > ${key}`, 1];
    }
    if (channel !== undefined) {
      if (low !== 'volume' && low !== 'vol') throw new ProjectError("Mixer channels only have 'volume' (use effectIndex for effect parameters)");
      const found = this.channel(channel);
      return [found, 'volume', `Mixer ${found.getAttribute('name') || channel} > volume`, 0.01];
    }
    const song = { tempo: ['bpm', 'Tempo'], bpm: ['bpm', 'Tempo'], master_volume: ['mastervol', 'Master volume'], master_pitch: ['masterpitch', 'Master pitch'] };
    if (!song[low]) throw new ProjectError('Without track or mixerChannel the parameter must be tempo, master_volume or master_pitch');
    return [this.head, song[low][0], song[low][1], 1];
  }
  usedIds() {
    return new Set(Array.from(this.root.getElementsByTagName('*')).filter(node => node.hasAttribute('id') && node.nodeName !== 'PART').map(node => Math.trunc(num(node.getAttribute('id')))));
  }
  // Make sure a value is stored as an identifiable model element and return its id.
  modelId(element, name) {
    if (!/^[A-Za-z_][\w.-]*$/.test(name)) throw new ProjectError(`Parameter '${name}' cannot be automated`);
    let node = modelNode(element, name);
    if (node && num(node.getAttribute('id')) > 0) return Math.trunc(num(node.getAttribute('id')));
    const used = this.usedIds();
    let id = randomInt(1, 16777216);
    while (used.has(id)) id = randomInt(1, 16777216);
    if (!node) {
      if (!element.hasAttribute(name)) throw new ProjectError(`Parameter '${name}' has no value yet: set it first`);
      const value = element.getAttribute(name);
      element.removeAttribute(name);
      node = sub(element, name, { value, scale_type: 'linear' });
    }
    node.setAttribute('id', String(id));
    return id;
  }
  // Automate a value. `points` are [bar, value] pairs on the song timeline, bars counted from 0.
  addAutomation(element, name, label, points, progression = 'linear', scale = 1) {
    const modes = { discrete: 0, step: 0, linear: 1, smooth: 2, cubic: 2 };
    const mode = modes[String(progression).toLowerCase()];
    if (mode === undefined) throw new ProjectError("progression must be 'discrete', 'linear' or 'smooth'");
    if (!points.length) throw new ProjectError('At least one automation point is required');
    const sorted = [...points].sort((a, b) => a[0] - b[0] || a[1] - b[1]);
    if (!element.hasAttribute(name) && !modelNode(element, name)) element.setAttribute(name, fmt(sorted[0][1] * scale));
    const id = this.modelId(element, name);
    const first = Math.floor(sorted[0][0] + 1e-9) * this.tpb;
    const lastTick = this.barToTick(sorted.at(-1)[0]);
    const track = this.automationTrack(label);
    const clip = sub(track, 'automationpattern', { pos: first, len: this.ceilBar(Math.max(lastTick - first, 1)), name: label, prog: mode, tens: 1, mute: 0 });
    for (const [bar, value] of sorted) sub(clip, 'time', { pos: this.barToTick(bar) - first, value: value * scale });
    sub(clip, 'object', { id });
    return { automationTrack: label, clipBar: this.tickToBar(first), lengthBars: num(clip.getAttribute('len')) / this.tpb, points: sorted.length };
  }
  controllers() { return kids(this.song, 'controllers')[0] ?? sub(this.song, 'controllers'); }
  addLfoController(name, { speed = 2, amount = 1, base = 0.5, wave = 'sine', phase = 0 } = {}) {
    const waves = ['sine', 'triangle', 'saw', 'square', 'moog_saw', 'exponential', 'noise'];
    const index = waves.indexOf(String(wave).toLowerCase());
    if (index < 0) throw new ProjectError(`wave must be one of ${waves.join(', ')}`);
    if (!(speed >= 0.01 && speed <= 20)) throw new ProjectError('The LFO period is in seconds and must be 0.01-20');
    if (!(amount >= -1 && amount <= 1) || !(base >= 0 && base <= 1)) throw new ProjectError('amount must be -1..1 and base 0..1');
    const controllers = this.controllers();
    sub(controllers, 'lfocontroller', { type: 1, name, base, speed, amount, phase, wave: index, multiplier: 0, userwavefile: '' });
    return kids(controllers).length - 1;
  }
  connectController(element, name, controller) {
    const count = kids(this.controllers()).length;
    if (!(Number.isInteger(controller) && controller >= 0 && controller < count)) throw new ProjectError(`No controller ${controller} (the project has ${count})`);
    if (!/^[A-Za-z_]\w*$/.test(name)) throw new ProjectError(`Parameter '${name}' cannot be connected to a controller`);
    if (!element.hasAttribute(name) && !modelNode(element, name)) throw new ProjectError(`Parameter '${name}' has no value yet: set it first`);
    const connection = kids(element, 'connection')[0] ?? sub(element, 'connection');
    for (const old of kids(connection, name)) remove(old);
    sub(connection, name, { id: controller });
  }

  // ----- inspection -----
  describeTrack(track, index, { scope = 'song', detail = false } = {}) {
    const kind = Song.trackType(track);
    const info = { index, name: track.getAttribute('name') ?? '', type: kind };
    if (num(modelGet(track, 'muted', 0))) info.muted = true;
    if (num(modelGet(track, 'solo', 0))) info.solo = true;
    const settings = Song.settings(track);
    if (settings) {
      if (kind === 'instrument') {
        info.instrument = this.instrumentName(track);
        const node = this.pluginNode(track);
        if (node.getAttribute('src')) info.sample = node.getAttribute('src');
      }
      info.volume = num(modelGet(settings, 'vol', 100), 100);
      info.pan = num(modelGet(settings, 'pan', 0));
      info.mixerChannel = Math.trunc(num(modelGet(settings, 'fxch', 0)));
      const effects = this.describeChain(kids(settings, 'fxchain')[0]);
      if (effects.length) info.effects = detail ? effects : effects.map(effect => effect.effect);
      if (detail && kind === 'instrument') {
        info.instrumentParams = Object.fromEntries(Object.entries(attributes(this.pluginNode(track))).filter(([, value]) => value.length < 40));
        const eldata = kids(settings, 'eldata')[0];
        if (eldata && num(modelGet(eldata, 'fwet', 0))) {
          info.filter = {
            type: catalog.FILTER_TYPES[Math.trunc(num(modelGet(eldata, 'ftype', 0))) % catalog.FILTER_TYPES.length],
            cutoff: num(modelGet(eldata, 'fcut', 14000)), resonance: num(modelGet(eldata, 'fres', 0.5)),
          };
        }
      }
    }
    if (track.getAttribute('mcp-role')) info.role = track.getAttribute('mcp-role');
    if (scope !== 'song') return info;
    if (kind === 'pattern') {
      info.patternIndex = this.patternTracks().indexOf(track);
      info.lengthBars = this.patternLengthBars(info.patternIndex);
    }
    const entries = this.clips(track).map(clip => {
      const entry = { bar: this.tickToBar(pos(clip)), lengthBars: round(this.clipLength(clip) / this.tpb, 3) };
      if (clip.nodeName === 'pattern') entry.notes = kids(clip, 'note').length;
      if (clip.getAttribute('src')) entry.sample = clip.getAttribute('src');
      if (clip.getAttribute('name')) entry.name = clip.getAttribute('name');
      if (clip.nodeName === 'automationpattern') entry.points = kids(clip, 'time').length;
      return entry;
    });
    if (entries.length > 24 && !detail) {
      info.clips = entries.slice(0, 24);
      info.moreClips = entries.length - 24;
    } else if (entries.length) info.clips = entries;
    return info;
  }
  summary({ detail = false } = {}) {
    const length = this.songLengthTicks();
    const info = {
      tempo: this.tempo, timeSignature: `${this.numerator}/${this.denominator}`,
      masterVolume: num(modelGet(this.head, 'mastervol', 100), 100), masterPitch: num(modelGet(this.head, 'masterpitch', 0)),
      lengthBars: length ? Math.ceil(length / this.tpb) : 0,
      lengthSeconds: round(length / TICKS_PER_BEAT * 60 / (this.tempo || 140), 1),
      tracks: this.tracks().map((track, index) => this.describeTrack(track, index, { detail })),
    };
    const beat = this.beatTracks();
    if (beat.length) {
      const patterns = this.patternTracks();
      info.beatInstruments = beat.map((inner, index) => {
        const row = this.describeTrack(inner, index, { scope: 'beat', detail });
        const steps = {};
        this.clips(inner).slice(0, patterns.length).forEach((clip, p) => {
          const notes = kids(clip, 'note');
          if (!notes.length) return;
          const label = patterns[p].getAttribute('name') ?? String(p);
          if (notes.every(note => num(note.getAttribute('len')) < 0)) {
            const count = Math.max(Math.trunc(num(clip.getAttribute('steps'), 16)), 1);
            const grid = Array(count).fill('.');
            for (const note of notes) {
              const step = Math.floor(pos(note) / TICKS_PER_STEP);
              const volume = num(note.getAttribute('vol'), 100);
              if (step < count) grid[step] = volume > 115 ? 'X' : volume < 70 ? 'o' : 'x';
            }
            steps[label] = grid.join('');
          } else steps[label] = `${notes.length} notes`;
        });
        if (Object.keys(steps).length) row.patterns = steps;
        return row;
      });
    }
    info.mixer = this.channels().map(channel => {
      const entry = { channel: num(channel.getAttribute('num')), name: channel.getAttribute('name') ?? '', volume: round(num(modelGet(channel, 'volume', 1), 1) * 100, 1) };
      if (num(modelGet(channel, 'muted', 0))) entry.muted = true;
      const sends = Object.fromEntries(kids(channel, 'send').map(send => [num(send.getAttribute('channel')), round(num(modelGet(send, 'amount', 1), 1) * 100, 1)]));
      if (Object.keys(sends).length && JSON.stringify(sends) !== '{"0":100}') entry.sends = sends;
      const effects = this.describeChain(kids(channel, 'fxchain')[0]);
      if (effects.length) entry.effects = detail ? effects : effects.map(effect => effect.effect);
      return entry;
    });
    const controllers = kids(this.controllers()).map((controller, index) => ({ index, type: controller.nodeName, name: controller.getAttribute('name') ?? '' }));
    if (controllers.length) info.controllers = controllers;
    return info;
  }
  // Problems that would make the song sound wrong in LMMS. sampleExists(stored src) checks files.
  validate(sampleExists = null) {
    const issues = [];
    const numbers = new Set(this.channels().map(channel => num(channel.getAttribute('num'))));
    const all = [...this.tracks().map(track => [track, 'track']), ...this.beatTracks().map(track => [track, 'beat instrument'])];
    if (!this.tracks().length) issues.push('The project has no tracks.');
    let audible = false;
    for (const [track, what] of all) {
      const name = track.getAttribute('name') ?? '';
      const settings = Song.settings(track);
      if (settings) {
        const channel = Math.trunc(num(modelGet(settings, 'fxch', 0)));
        if (!numbers.has(channel)) issues.push(`${what} '${name}' is routed to missing mixer channel ${channel}.`);
      }
      if (kids(track, 'instrumenttrack').length) {
        const instrument = this.instrumentName(track);
        const node = this.pluginNode(track);
        const spec = catalog.INSTRUMENTS[instrument ?? ''];
        const src = node.getAttribute('src');
        if (['audiofileprocessor', 'sf2player'].includes(instrument) && !src) issues.push(`${what} '${name}' (${instrument}) has no sample or SoundFont file: it will be silent.`);
        else if (src && sampleExists && !sampleExists(src)) issues.push(`${what} '${name}': file '${src}' was not found.`);
        if (spec?.needsPreset && !node.attributes.length && !kids(node).length) issues.push(`${what} '${name}' (${instrument}) has no preset loaded: it will be silent.`);
        const notes = this.clips(track).reduce((sum, clip) => sum + kids(clip, 'note').length, 0);
        audible ||= notes > 0;
        if (!notes && what === 'track') issues.push(`track '${name}' has no notes.`);
        for (const clip of this.clips(track)) {
          const length = this.clipLength(clip);
          if (kids(clip, 'note').some(note => pos(note) >= length)) {
            issues.push(`${what} '${name}': a note lies beyond the end of its clip (bar ${this.tickToBar(pos(clip))}).`);
            break;
          }
        }
      }
      if (Song.trackType(track) === 'sample') {
        const clips = this.clips(track);
        audible ||= clips.length > 0;
        for (const clip of clips) {
          if (clip.getAttribute('src') && sampleExists && !sampleExists(clip.getAttribute('src'))) issues.push(`sample track '${name}': file '${clip.getAttribute('src')}' was not found.`);
        }
      }
    }
    this.patternTracks().forEach((track, index) => {
      const used = this.beatTracks().some(inner => this.clips(inner).slice(index, index + 1).some(clip => kids(clip, 'note').length));
      const placed = this.clips(track).length > 0;
      if (used && !placed) issues.push(`pattern '${track.getAttribute('name')}' has notes but is not placed in the song (use arrange_pattern).`);
      if (placed && !used) issues.push(`pattern '${track.getAttribute('name')}' is placed in the song but is empty.`);
    });
    if (!audible && this.tracks().length) issues.push('Nothing would be audible: no notes or sample clips yet.');
    for (const chain of Array.from(this.root.getElementsByTagName('fxchain'))) {
      if (kids(chain, 'effect').length && !num(modelGet(chain, 'enabled', 0))) {
        issues.push('An effect chain contains effects but is disabled.');
        break;
      }
    }
    return issues;
  }
}

function checkVolPan(volume, pan) {
  if (!(volume >= 0 && volume <= 200)) throw new ProjectError('Volume must be 0-200 (100 = unchanged)');
  if (!(pan >= -100 && pan <= 100)) throw new ProjectError('Pan must be -100 (left) .. 100 (right)');
}
const isAnchor = track => track.getAttribute('type') === '2' && track.getAttribute('name') === ANCHOR;
function attributes(node) {
  return Object.fromEntries(Array.from(node.attributes).map(item => [item.name, item.value]));
}
// A copied track must not share automation ids with the original: turn its automated values back into plain attributes.
function stripIds(element) {
  for (const parent of [element, ...Array.from(element.getElementsByTagName('*'))]) {
    for (const child of kids(parent)) {
      if (child.hasAttribute('id') && child.hasAttribute('value') && !kids(child).length && child.nodeName !== 'object') {
        const name = child.getAttribute('nodename') || child.nodeName;
        parent.removeChild(child);
        parent.setAttribute(name, child.getAttribute('value'));
      }
    }
  }
}
