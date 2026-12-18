// The 1.2 <-> 1.3 bridge, checked against LMMS 1.3's own upgrade of a fixture that uses everything the
// upgrade renames or shifts (fixtures/make-fixtures.mjs). The committed upgraded-1.3.mmp is what
// `lmms upgrade` wrote, so these checks run without LMMS; with LMMS installed they also re-run it.
import assert from 'node:assert/strict';
import { readFile, rm, mkdtemp, writeFile, copyFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { DOMParser, XMLSerializer } from '@xmldom/xmldom';
import { fileVersion, originVersion, serializeProject, toLegacy, toModern } from '../dialect.mjs';
import * as lmmsCli from '../lmms-cli.mjs';
import { canonical } from './canonical.mjs';
import { lmms, skipWithoutLmms, startServer } from './helpers.mjs';

const fixtures = path.join(path.dirname(fileURLToPath(import.meta.url)), 'fixtures');
const parse = text => new DOMParser().parseFromString(text, 'application/xml');
const xml = new XMLSerializer();
const serialize = doc => serializeProject(doc, { serialize: d => xml.serializeToString(d), clone: d => parse(xml.serializeToString(d)) });
const legacyText = await readFile(path.join(fixtures, 'legacy-1.2.mmp'), 'utf8');
const modernText = await readFile(path.join(fixtures, 'upgraded-1.3.mmp'), 'utf8');
// Two upgrade steps lose information and have no inverse: automation clip names are cleared, and
// automation points gain an outValue. Neither changes the sound.
const lossy = text => text.replace(/(<automation(?:pattern|clip)[^>]*?) name="[^"]*"/g, '$1 name=""').replace(/ outValue="[^"]*"/g, '');

test('the fixtures are a 1.2 file and its LMMS 1.3 upgrade', () => {
  assert.equal(fileVersion(parse(legacyText).documentElement), 16);
  assert.equal(fileVersion(parse(modernText).documentElement), 31);
});

test('a 1.3 file is converted to exactly the 1.2 layout LMMS upgraded it from', () => {
  const doc = parse(modernText);
  assert.equal(toLegacy(doc), 31);
  assert.equal(originVersion(doc), 31);
  const converted = canonical(doc, 0, new Set(['snoop-origin']));
  assert.equal(lossy(converted), lossy(canonical(parse(legacyText))));
});

test('a 1.3 file is written back exactly as it came in', () => {
  const doc = parse(modernText);
  toLegacy(doc);
  assert.equal(canonical(parse(serialize(doc))), canonical(parse(modernText)));
});

test('a 1.2 file is left alone', () => {
  const doc = parse(legacyText);
  assert.equal(toLegacy(doc), 16);
  assert.equal(doc.documentElement.hasAttribute('snoop-origin'), false);
  assert.equal(canonical(parse(serialize(doc))), canonical(parse(legacyText)));
});

test('the 1.2 layout is converted forward the way LMMS does it', () => {
  const doc = toModern(parse(legacyText), 31, { version: '31', creator: 'LMMS', creatorversion: '1.3.0-alpha.2', creatorplatform: 'darwin', creatorplatformtype: 'osx' });
  assert.equal(lossy(canonical(doc)), lossy(canonical(parse(modernText))));
});

test('notes keep their pitch across the bridge, MIDI-based instruments included', () => {
  const keys = (doc, name) => Array.from(doc.getElementsByTagName('track')).find(t => t.getAttribute('name') === name)
    .getElementsByTagName('note')[0].getAttribute('key');
  const modern = parse(modernText);
  const legacy = parse(legacyText);
  assert.equal(keys(modern, 'Lead'), String(Number(keys(legacy, 'Lead')) + 12)); // native: shifted an octave
  assert.equal(keys(modern, 'Zyn'), keys(legacy, 'Zyn')); // ZynAddSubFX: not shifted
  const step = Array.from(modern.getElementsByTagName('track')).find(t => t.getAttribute('name') === 'Kick').getElementsByTagName('note')[0];
  assert.equal(step.getAttribute('type'), '1');
});

test('LMMS 1.3 still upgrades the fixture to the committed file, and finds nothing to upgrade in a file Snoop edited', { skip: skipWithoutLmms, timeout: 120000 }, async () => {
  const folder = await mkdtemp(path.join(tmpdir(), 'snoop-dialect-'));
  try {
    await lmmsCli.upgrade({ lmms, input: path.join(fixtures, 'legacy-1.2.mmp'), output: path.join(folder, 'fresh.mmp') });
    assert.equal(canonical(parse(await readFile(path.join(folder, 'fresh.mmp'), 'utf8'))), canonical(parse(modernText)));

    const doc = parse(modernText);
    toLegacy(doc);
    await writeFile(path.join(folder, 'edited.mmp'), serialize(doc));
    await lmmsCli.upgrade({ lmms, input: path.join(folder, 'edited.mmp'), output: path.join(folder, 'again.mmp') });
    assert.equal(canonical(parse(await readFile(path.join(folder, 'again.mmp'), 'utf8'))), canonical(parse(modernText)));
  } finally {
    await rm(folder, { recursive: true, force: true });
  }
});

test('an edit to a 1.3 project writes a 1.3 project', async () => {
  const s = await startServer();
  try {
    await copyFile(path.join(fixtures, 'upgraded-1.3.mmp'), s.file('modern.mmp'));
    await s.call('add_notes', { project: 'modern.mmp', output: 'modern2.mmp', track: 'Lead', sequence: 'A5:1', bar: 1 });
    const out = parse(await readFile(s.file('modern2.mmp'), 'utf8'));
    assert.equal(out.documentElement.getAttribute('version'), '31');
    assert.equal(out.documentElement.getAttribute('creatorversion'), '1.3.0-alpha.2');
    assert.equal(out.documentElement.hasAttribute('snoop-origin'), false);
    assert.equal(out.getElementsByTagName('midiclip').length > 0, true);
    assert.equal(out.getElementsByTagName('pattern').length, 0);
    const lead = Array.from(out.getElementsByTagName('track')).find(t => t.getAttribute('name') === 'Lead');
    // The note lands in the existing two-bar clip, one bar in; A5 is MIDI 81, stored as MIDI in 1.3.
    const added = Array.from(lead.getElementsByTagName('note')).filter(note => note.getAttribute('pos') === '192');
    assert.deepEqual(added.map(note => note.getAttribute('key')).sort(), ['60', '81']);
    const read = await s.call('get_notes', { project: 'modern2.mmp', track: 'Lead' });
    assert.ok(read.clips[0].notes.some(note => note.pitch === 'A5' && note.start === 4));
  } finally {
    await s.close();
  }
});
