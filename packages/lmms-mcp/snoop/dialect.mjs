// LMMS 1.2 and 1.3 project files.
//
// LMMS upgrades old files step by step when it loads them (DataFile::upgrade). The root
// `version` attribute says how many steps a file has been through. LMMS 1.3 saves the new
// layout (renamed clip and mixer elements, MIDI note numbers, automation out-values and so on).
//
// The Sarutobi engine reads and writes the 1.2 layout. So:
//   load:  a 1.3 file is converted to the 1.2 layout in memory, and its original header is kept
//          in a marker attribute;
//   write: every save and every render converts it back to the layout the file came in.
// A 1.3 file is never written in the 1.2 layout: LMMS would run the 1.2 to 1.3 upgrade steps a
// second time on data that already had them. tests compare the 1.2 to 1.3 conversion here with
// `lmms upgrade` itself.
//
// Step numbers and element names follow ZipseLu/lmms-mcp's dialect.py (MIT) and LMMS's DataFile.cpp.

const UPGRADE_VERSIONS = [
  '0.2.1-20070501', '0.2.1-20070508', '0.3.0-rc2', '0.3.0', '0.4.0-20080104',
  '0.4.0-20080118', '0.4.0-20080129', '0.4.0-20080409', '0.4.0-20080607',
  '0.4.0-20080622', '0.4.0-beta1', '0.4.0-rc2', '1.0.99-0', '1.1.0-0',
  '1.1.91-0', '1.2.0-rc3', '1.3.0',
];
export const STEP = {
  V1_3_0: 16, AUTOMATION_NODES: 18, EXTENDED_NOTE_RANGE: 19, TRIPLE_OSC_HQ: 20,
  MIXER_RENAME: 21, CLIP_RENAME: 22, NOTE_TYPES: 26,
};
export const LEGACY_VERSION = 16;
export const CURRENT_VERSION = 31;

// Instruments whose notes LMMS did not move when the key range was extended.
export const MIDI_BASED = new Set(['zynaddsubfx', 'vestige', 'lv2instrument', 'carlapatchbay', 'carlarack']);

const ELEMENT_RENAMES = [ // [1.2 name, 1.3 name, step that renames it]
  ['fxmixer', 'mixer', STEP.MIXER_RENAME],
  ['fxchannel', 'mixerchannel', STEP.MIXER_RENAME],
  ['pattern', 'midiclip', STEP.CLIP_RENAME],
  ['bbtco', 'patternclip', STEP.CLIP_RENAME],
  ['sampletco', 'sampleclip', STEP.CLIP_RENAME],
  ['automationpattern', 'automationclip', STEP.CLIP_RENAME],
  ['bbtrack', 'patterntrack', STEP.CLIP_RENAME],
];
const INSTRUMENT_RENAMES = [['papu', 'freeboy'], ['OPL2', 'opulenz']];
const MARKER = 'snoop-origin';
const HEADER = ['version', 'creatorversion', 'creatorplatform', 'creatorplatformtype'];

function versionKey(version) {
  const [main, ...rest] = String(version).replace('svn', '').split('-');
  const label = rest.join('-');
  const nums = (main.match(/\d+/g) ?? []).slice(0, 3).map(Number);
  while (nums.length < 3) nums.push(0);
  return [...nums, label ? 0 : 1, label];
}
function compare(a, b) {
  for (let i = 0; i < 4; i++) if (a[i] !== b[i]) return a[i] - b[i];
  return a[4] < b[4] ? -1 : a[4] > b[4] ? 1 : 0;
}
export function legacyFileVersion(creatorVersion) {
  const key = versionKey(creatorVersion || '0.0.0');
  return UPGRADE_VERSIONS.filter(v => compare(versionKey(v), key) <= 0).length;
}

// The number of upgrade steps a document has been through.
export function fileVersion(root) {
  const version = root.getAttribute('version');
  if (!version || version === '1.0') return legacyFileVersion(root.getAttribute('creatorversion'));
  const n = Number(version);
  return Number.isInteger(n) ? n : legacyFileVersion(root.getAttribute('creatorversion'));
}

const elementChildren = node => Array.from(node?.childNodes ?? []).filter(child => child.nodeType === 1);
function* walk(node) {
  for (const child of elementChildren(node)) {
    yield child;
    yield* walk(child);
  }
}

function rename(element, name) {
  if (element.nodeName === name) return element;
  const replacement = element.ownerDocument.createElement(name);
  for (const attribute of Array.from(element.attributes)) replacement.setAttribute(attribute.name, attribute.value);
  while (element.firstChild) replacement.appendChild(element.firstChild);
  element.parentNode.replaceChild(replacement, element);
  return replacement;
}

function renameElements(root, version, toModern) {
  const names = new Map();
  for (const [legacy, modern, step] of ELEMENT_RENAMES) {
    if (version > step) toModern ? names.set(legacy, modern) : names.set(modern, legacy);
  }
  // <pattern> is also an older name used outside tracks (the BB pattern list), so clips are
  // only renamed when they sit directly under a <track>.
  const clipNames = new Set(['pattern', 'midiclip']);
  for (const element of Array.from(walk(root))) {
    const target = names.get(element.nodeName);
    if (!target) continue;
    if (clipNames.has(element.nodeName) && element.parentNode?.nodeName !== 'track') continue;
    rename(element, target);
  }
  // The beat editor's <trackcontainer type="bbtrackcontainer"> keeps its type: LMMS 1.3's upgrade
  // leaves it (checked against `lmms upgrade` in snoop/test/dialect.test.mjs) and reads it as is.
  for (const element of walk(root)) {
    if ((element.nodeName === 'instrumenttrack' || element.nodeName === 'sampletrack') && version > STEP.MIXER_RENAME) {
      const [from, to] = toModern ? ['fxch', 'mixch'] : ['mixch', 'fxch'];
      if (element.hasAttribute(from)) {
        const value = element.getAttribute(from);
        element.removeAttribute(from);
        element.setAttribute(to, value);
      }
    }
  }
}

function instrumentName(track) {
  const instrumentTrack = elementChildren(track).find(child => child.nodeName === 'instrumenttrack');
  const instrument = elementChildren(instrumentTrack).find(child => child.nodeName === 'instrument');
  return instrument ? { instrumentTrack, name: instrument.getAttribute('name') ?? '' } : null;
}

// Moves note keys and base notes by `shift` semitones, the way upgrade_extendedNoteRange does.
function shiftKeys(root, shift) {
  for (const track of walk(root)) {
    if (track.nodeName !== 'track') continue;
    const instrument = instrumentName(track);
    if (!instrument) continue;
    const base = Number(instrument.instrumentTrack.getAttribute('basenote') || (shift > 0 ? 57 : 69));
    instrument.instrumentTrack.setAttribute('basenote', String(base + shift));
    if (MIDI_BASED.has(instrument.name.toLowerCase())) continue;
    for (const clip of elementChildren(track)) {
      for (const note of elementChildren(clip)) {
        if (note.nodeName !== 'note') continue;
        note.setAttribute('key', String(Number(note.getAttribute('key')) + shift));
      }
    }
  }
}

// 1.2 marks a step note (a beat in the Beat/Bassline editor) with a negative length; 1.3 uses type="1".
function noteTypes(root, toModern) {
  for (const note of walk(root)) {
    if (note.nodeName !== 'note') continue;
    if (toModern && Number(note.getAttribute('len')) < 0) {
      note.setAttribute('len', '12');
      note.setAttribute('type', '1');
    } else if (!toModern && note.getAttribute('type') === '1') {
      note.setAttribute('len', '-192');
      note.removeAttribute('type');
    } else if (!toModern && note.getAttribute('type') === '0') {
      note.removeAttribute('type');
    }
  }
}

function addModernDefaults(root, version) {
  for (const element of walk(root)) {
    if (version > STEP.AUTOMATION_NODES && element.nodeName === 'time' && !element.hasAttribute('outValue')) {
      element.setAttribute('outValue', element.getAttribute('value') ?? '0');
    }
    if (version > STEP.TRIPLE_OSC_HQ && element.nodeName === 'tripleoscillator') {
      for (const i of [1, 2, 3]) if (!element.hasAttribute('useWaveTable' + i)) element.setAttribute('useWaveTable' + i, '0');
    }
    if (version > STEP.V1_3_0 && element.nodeName === 'instrument') {
      const name = element.getAttribute('name');
      const pair = INSTRUMENT_RENAMES.find(([legacy]) => legacy === name);
      if (pair) {
        element.setAttribute('name', pair[1]);
        const plugin = elementChildren(element).find(child => child.nodeName === pair[0]);
        if (plugin) rename(plugin, pair[1]);
      }
    }
  }
}

// Converts a freshly loaded document to the 1.2 layout in place. Returns the file version it had.
export function toLegacy(doc) {
  const root = doc.documentElement;
  if (root.hasAttribute(MARKER)) return JSON.parse(root.getAttribute(MARKER)).fileVersion;
  const version = fileVersion(root);
  if (version <= LEGACY_VERSION) return version;
  const header = Object.fromEntries(HEADER.filter(name => root.hasAttribute(name)).map(name => [name, root.getAttribute(name)]));
  renameElements(root, version, false);
  if (version > STEP.V1_3_0) {
    for (const element of walk(root)) {
      if (element.nodeName !== 'instrument') continue;
      const pair = INSTRUMENT_RENAMES.find(([, modern]) => modern === element.getAttribute('name'));
      if (!pair) continue;
      element.setAttribute('name', pair[0]);
      const plugin = elementChildren(element).find(child => child.nodeName === pair[1]);
      if (plugin) rename(plugin, pair[0]);
    }
  }
  if (version > STEP.EXTENDED_NOTE_RANGE) shiftKeys(root, -12);
  if (version > STEP.NOTE_TYPES) noteTypes(root, false);
  for (const name of HEADER) root.removeAttribute(name);
  root.setAttribute('version', '1.0');
  root.setAttribute('creatorversion', '1.2.2');
  root.setAttribute(MARKER, JSON.stringify({ fileVersion: version, header }));
  return version;
}

// The file version a document will be written with.
export function originVersion(doc) {
  const marker = doc.documentElement.getAttribute(MARKER);
  return marker ? JSON.parse(marker).fileVersion : fileVersion(doc.documentElement);
}

// Converts a 1.2 layout document to the 1.3 layout in place (the way LMMS's upgrade would),
// using `version` as the target file version and `header` for the root attributes.
export function toModern(doc, version = CURRENT_VERSION, header = null) {
  const root = doc.documentElement;
  renameElements(root, version, true);
  if (version > STEP.EXTENDED_NOTE_RANGE) shiftKeys(root, 12);
  if (version > STEP.NOTE_TYPES) noteTypes(root, true);
  addModernDefaults(root, version);
  for (const name of HEADER) root.removeAttribute(name);
  const attributes = header ?? { version: String(version), creatorversion: '1.3.0' };
  for (const [name, value] of Object.entries(attributes)) root.setAttribute(name, value);
  if (!attributes.version) root.setAttribute('version', String(version));
  return doc;
}

// Text for a file on disk: the layout the document came in. `clone` copies the document so the
// in-memory 1.2 form is left alone.
export function serializeProject(doc, { serialize, clone }) {
  const marker = doc.documentElement.getAttribute(MARKER);
  if (!marker) return serialize(doc);
  const copy = clone(doc);
  copy.documentElement.removeAttribute(MARKER);
  const { fileVersion: version, header } = JSON.parse(marker);
  return serialize(toModern(copy, version, header));
}

export function dialectLabel(version) {
  return version > STEP.EXTENDED_NOTE_RANGE ? '1.3' : '1.2';
}
