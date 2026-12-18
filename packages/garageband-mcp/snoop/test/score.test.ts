import assert from "node:assert/strict";
import { test } from "node:test";
import { execFileSync } from "node:child_process";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { midiToSong } from "@snoop/midi";
import { connect, PROJECT } from "./harness.js";

const tab = "Tempo: 105\nCapo: 2\ne|0---3---|\nB|1-------|\nG|--------|\nD|--------|\nA|--------|\nE|0-------|";
const read = async (path: string) => midiToSong(await readFile(path), { id: "test" });
type Output = { midi: string; parts: object[]; exported?: string };
test("score schema, map, repeat, mixed percussion, chords and validation work over MCP", async (t) => {
  const { client, fake } = await connect();
  t.after(() => client.close());
  const { example } = await client.call<{ example: object }>("gb_score_spec_schema");
  await client.call("gb_validate_score_spec", { spec: example });
  const spec = {
    bpm: 99,
    key: "Bb major",
    tempo_changes: [{ beat: 4, bpm: 123 }],
    time_signature_changes: [{ beat: 4, meter: "3/4" }],
    parts: [
      {
        name: "Strings",
        mix: { pan: "left", volume: "70%" },
        sections: [{ name: "Intro", repeat: 2, notes: ["[C4,E4]:half", "rest:1", "G4:1"] }],
      },
      { name: "Kit", is_percussion: true, notes: ["kick", "snare@4:eighth"] },
    ],
  };
  const result = await client.call<Output>("gb_score_spec_to_midi", { spec });
  const song = await read(result.midi);
  assert.equal(song.keys[0]?.tonic, "Bb");
  assert.equal(song.tempos[1]?.tick, 1920);
  assert.equal(song.meters[1]?.numerator, 3);
  assert.equal(song.parts[1]?.kind === "midi" && song.parts[1].channel, 9);
  assert.equal(song.parts[0]?.kind === "midi" && song.parts[0].notes.length, 6);
  assert.ok((await readFile(result.midi)).includes(Buffer.from([0xb0, 10, 0])));
  await client.fail("gb_validate_score_spec", { spec: { parts: [{ notes: ["C74:1"] }] } });
  assert.deepEqual(fake.names(), []);
});
test("MusicXML conductor, tie, chord, rest and repeat become MIDI and external entities are rejected", async (t) => {
  const { client, fake } = await connect();
  t.after(() => client.close());
  const pitch = "<pitch><step>C</step><octave>4</octave></pitch><duration>2</duration>";
  const xml =
    '<score-partwise><part-list><score-part id="P"><part-name>Piano</part-name></score-part></part-list><part id="P"><measure><attributes><divisions>2</divisions><key><fifths>1</fifths></key><time><beats>3</beats><beat-type>4</beat-type></time></attributes><direction><sound tempo="90"/></direction><note>' +
    pitch +
    '<tie type="start"/></note><note><chord/><pitch><step>E</step><octave>4</octave></pitch><duration>2</duration></note><note>' +
    pitch +
    '<tie type="stop"/></note><note><rest/><duration>2</duration></note><barline><repeat direction="backward"/></barline></measure></part></score-partwise>';
  await writeFile(join(fake.root, "test.musicxml"), xml);
  const result = await client.call<Output>("gb_score_to_midi", { path: "test.musicxml" });
  const song = await read(result.midi);
  assert.equal(song.tempos[0]?.bpm, 90);
  assert.equal(song.keys[0]?.tonic, "G");
  const part = song.parts[0];
  assert.ok(part?.kind === "midi");
  assert.equal(part.notes.length, 4);
  assert.ok(part.notes.some((n) => n.pitch === 60 && n.duration === 960 && n.tick === 1440));
  assert.match(await client.fail("gb_score_to_midi", { xml: '<!DOCTYPE score [<!ENTITY bad "a">]>' + xml }), /entity/);
});
test("tab tuning, capo, repeats, arrangement and recognized image use the same compiler", async (t) => {
  const { client, fake } = await connect();
  t.after(() => client.close());
  const guitar = await read((await client.call<Output>("gb_tab_to_midi", { tab, tuning: "drop d", repeat: 2 })).midi);
  assert.equal(guitar.tempos[0]?.bpm, 105);
  const part = guitar.parts[0];
  assert.ok(part?.kind === "midi" && part.notes.length === 8 && part.notes.some((n) => n.pitch === 40));
  fake.ctx.ocr = async () =>
    tab
      .split("\n")
      .map((text, y) => ({ text, y, x: 0, height: 1, confidence: 0.92 }))
      .reverse();
  assert.equal((await client.call<{ lines: number }>("gb_image_to_tab", { path: "test.png" })).lines, 6);
  const arranged = await client.call<Output>("gb_image_to_midi", { path: "test.png", arrange: true });
  assert.equal((await read(arranged.midi)).parts.length, 3);
  assert.notEqual(guitar.title, undefined);
  assert.match(await client.fail("gb_tab_to_midi", { tab: "e|5--" }), /six/);
  assert.deepEqual(fake.names(), []);
});
test("make music makes unique drafts and only opens or exports on request", async (t) => {
  const { client, fake } = await connect();
  t.after(() => client.close());
  const a = await client.call<Output>("gb_make_music", { tab });
  assert.deepEqual(fake.names(), []);
  const b = await client.call<Output>("gb_make_music", { tab, open: true, exportFormat: "wav" });
  assert.notEqual(a.midi, b.midi);
  assert.ok(b.exported?.endsWith(".wav"));
  fake.state.documents = PROJECT.documents;
  await client.fail("gb_make_music", { tab, open: true });
  assert.equal(fake.names().filter((n) => n === "openMidi").length, 1);
  await client.fail("gb_make_music", { tab, spec: {} });
});
test("adjacent repeated measures each play twice in a compressed MusicXML file", async (t) => {
  const { client, fake } = await connect();
  t.after(() => client.close());
  const measure = (pitch: string) =>
    '<measure><barline><repeat direction="forward"/></barline><note><pitch><step>' +
    pitch +
    '</step><octave>4</octave></pitch><duration>1</duration></note><barline><repeat direction="backward"/></barline></measure>';
  const xml = '<score-partwise><part id="P">' + measure("C") + measure("D") + "</part></score-partwise>";
  await mkdir(join(fake.root, "META-INF"));
  await writeFile(
    join(fake.root, "META-INF", "container.xml"),
    '<container><rootfiles><rootfile full-path="song.xml"/></rootfiles></container>',
  );
  await writeFile(join(fake.root, "song.xml"), xml);
  execFileSync("/usr/bin/zip", ["-q", "song.mxl", "META-INF/container.xml", "song.xml"], { cwd: fake.root });
  const result = await client.call<Output>("gb_score_to_midi", { path: "song.mxl" });
  const part = (await read(result.midi)).parts[0];
  assert.ok(part?.kind === "midi");
  assert.deepEqual(
    part.notes.map((n) => n.pitch),
    [60, 60, 62, 62],
  );
});
