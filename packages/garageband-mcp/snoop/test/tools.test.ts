// yuta-ron's tools through the real server, with a fake GarageBand. Composing MIDI and the Apple Loops
// database are real: they never drive the app.
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { mkdir, readFile, readdir, symlink, writeFile } from "node:fs/promises";
import { basename, dirname, join } from "node:path";
import { test } from "node:test";
import { midiToSong } from "@snoop/midi";
import { findLoopDb } from "../../src/loops.js";
import { createGarageBandRegistry } from "../index.js";
import { TestClient } from "./client.js";
import { fakeGarageBand } from "./fake.js";
import { connect, PROJECT } from "./harness.js";

test("tools that drive GarageBand run under the lock; offline tools do not", async () => {
  const { client, locked } = await connect({ state: PROJECT });
  await client.call("gb_transport", { action: "play" });
  await client.call("gb_get_mix");
  assert.equal(locked.length, 2);
  await client.call("gb_status");
  await client.call("gb_create_midi", { title: "x", tempo: 100, tracks: [{ name: "Piano", notes: [{ pitch: "C4", start: 0, duration: 1 }] }] });
  assert.equal(locked.length, 2, "gb_status and gb_create_midi never take the lock");
  await client.close();
});

test("the GarageBand call happens inside the lock", async () => {
  let insideLock = false;
  let held = false;
  const fake = await fakeGarageBand({ state: PROJECT });
  const registry = createGarageBandRegistry({
    env: {},
    context: { ...fake.ctx, gb: { ...fake.ctx.gb, setSong: async (s) => ((insideLock = held), { tempo: s.tempo ?? 120, masterVolume: 100 }) } },
    lock: async (task) => {
      held = true;
      try {
        return await task();
      } finally {
        held = false;
      }
    },
  });
  const client = await TestClient.connect(registry.createServer());
  await client.call("gb_set_project_settings", { tempo: 96 });
  assert.equal(insideLock, true);
  await client.close();
});

test("gb_status reports what GarageBand reports and never takes the lock", async () => {
  const { client, locked, fake } = await connect();
  assert.deepEqual(await client.call("gb_status"), { running: true, documents: [] });
  assert.deepEqual(fake.names(), ["getStatus"]);
  assert.equal(locked.length, 0);
  await client.close();
});

test("gb_status does not ask GarageBand for documents while the project chooser is open", async () => {
  const { client, fake } = await connect({ state: { chooser: true } });
  assert.deepEqual(await client.call("gb_status"), { running: true, chooser: true, documents: [] });
  assert.deepEqual(fake.names(), [], "asking would hang until osascript times out");
  await client.close();
});

test("gb_open_midi_as_new_project opens a MIDI file from the output folder and waits for the project", async () => {
  const { client, fake } = await connect();
  await writeFile(join(fake.root, "song.mid"), Buffer.from("MThd"));
  const result = await client.call<{ opened: string; project: { name: string } }>("gb_open_midi_as_new_project", { path: "song.mid" });
  assert.equal(result.opened, join(fake.root, "song.mid"));
  assert.equal(result.project.name, "song");
  assert.deepEqual(fake.names(), ["getStatus", "openMidi", "getStatus"]);
  await client.close();
});

test("gb_open_midi_as_new_project refuses other files, paths out of the folder and missing files", async () => {
  const { client, fake } = await connect();
  await writeFile(join(fake.root, "notes.txt"), "x");
  assert.match(await client.fail("gb_open_midi_as_new_project", { path: "notes.txt" }), /Not a MIDI file/);
  assert.match(await client.fail("gb_open_midi_as_new_project", { path: "../elsewhere/song.mid" }), /inside/);
  assert.match(await client.fail("gb_open_midi_as_new_project", { path: "missing.mid" }), /ENOENT/);
  assert.deepEqual(fake.names(), [], "GarageBand is never asked to open them");
  await client.close();
});

test("gb_open_midi_as_new_project gives up after 30 seconds and names the likely dialog", async () => {
  let polls = 0;
  const { client, fake } = await connect({ gb: { getStatus: async () => (polls++, { running: true, documents: [] }), openMidi: async () => {} } });
  await writeFile(join(fake.root, "song.mid"), Buffer.from("MThd"));
  assert.match(await client.fail("gb_open_midi_as_new_project", { path: "song.mid" }), /within 30 seconds.*dialog/);
  assert.equal(polls, 61, "One preflight check and sixty polls");
  await client.close();
});

test("exports and saved screenshots refuse output folders redirected by a symlink", async t => {
  const { client, fake } = await connect({ state: PROJECT });
  t.after(() => client.close());
  const destination = join(fake.root, "other");
  await mkdir(destination);
  await mkdir(join(fake.root, "mix"));
  await symlink(destination, join(fake.root, "mix", "redirect"));
  await symlink(destination, join(fake.root, "screenshots"));
  assert.match(await client.fail("gb_export_song", { title: "track", folder: "mix/redirect/sub" }), /symbolic links/);
  assert.match(await client.fail("gb_screenshot", { save: "view" }), /symbolic links/);
  assert.ok(!fake.names().includes("exportSong"));
  assert.deepEqual(await readdir(destination), []);
});

test("gb_export_song writes into the output folder, or a folder inside it, in the format asked for", async () => {
  const { client, fake } = await connect({ state: PROJECT });
  assert.deepEqual(await client.call("gb_export_song", { title: "demo", format: "m4a" }), { exported: join(fake.root, "demo.m4a") });
  assert.deepEqual(fake.calls.find((c) => c.name === "exportSong")?.args, [fake.root, "demo", "m4a"]);
  assert.deepEqual(await client.call("gb_export_song", { title: "demo", folder: "mixes/v1" }), { exported: join(fake.root, "mixes", "v1", "demo.wav") });
  assert.match(await client.fail("gb_export_song", { title: "demo", folder: "../out" }), /inside/);
  assert.match(await client.fail("gb_export_song", { title: "demo", format: "flac" }), /format/);
  await client.close();
});

test("settings, mix and sound tools pass their arguments to GarageBand and return what it reads back", async () => {
  const { client, fake } = await connect({ state: PROJECT });
  assert.deepEqual(await client.call("gb_set_project_settings", { tempo: 96 }), { tempo: 96, masterVolume: 100 });
  assert.deepEqual(await client.call("gb_get_project_settings"), { tempo: 120, masterVolume: 100 });
  assert.deepEqual(await client.call("gb_set_master_volume", { masterVolume: 90 }), { tempo: 120, masterVolume: 90 });
  const mix = await client.call<{ tracks: { track: number; volume: number; pan: number }[] }>("gb_set_track", { tracks: [{ track: 2, pan: 20 }] });
  assert.equal(mix.tracks[1]?.pan, 20);
  assert.equal(mix.tracks[0]?.pan, 64);
  assert.deepEqual(await client.call("gb_set_sound", { track: 1, path: ["Bass", "Liverpool Bass"] }), { track: 1, sound: "Liverpool Bass" });
  await client.call("gb_list_sounds", { track: 1 });
  assert.deepEqual(fake.calls.at(-1)?.args, [1, []]);
  await client.close();
});

test("a tempo GarageBand did not take is reported, not returned as success", async () => {
  const { client } = await connect({ state: PROJECT, gb: { setSong: async () => ({ tempo: 120, masterVolume: 100 }) } });
  assert.match(await client.fail("gb_set_project_settings", { tempo: 96 }), /120 BPM after setting 96/);
  await client.close();
});

test("input is checked before GarageBand is touched", async () => {
  const { client, fake } = await connect({ state: PROJECT });
  assert.ok(await client.fail("gb_set_project_settings", { tempo: 400 }));
  assert.ok(await client.fail("gb_set_track", { tracks: [] }));
  assert.ok(await client.fail("gb_set_track", { tracks: [{ track: 0, volume: 100 }] }));
  assert.ok(await client.fail("gb_delete_track", { track: 1 }));
  assert.ok(await client.fail("gb_set_sound", { track: 1, path: [] }));
  assert.deepEqual(fake.names(), []);
  assert.deepEqual(fake.helperCalls, []);
  await client.close();
});

test("gb_delete_track passes the name so the helper can check it is the right track", async () => {
  const { client, fake } = await connect();
  assert.deepEqual(await client.call("gb_delete_track", { track: 2, name: "Bass" }), { deleted: 2, name: "Bass" });
  assert.deepEqual(fake.calls[0]?.args, [2, "Bass"]);
  await client.close();
});

test("an error from GarageBand comes back as a tool error, not a crash", async () => {
  const { client } = await connect({
    gb: {
      setMix: async () => {
        throw new Error("Accessibility is not allowed for this app");
      },
    },
  });
  assert.equal(await client.fail("gb_get_mix"), "Accessibility is not allowed for this app");
  assert.deepEqual(await client.call("gb_status"), { running: true, documents: [] }, "the server keeps working");
  await client.close();
});

test("gb_create_midi writes a MIDI file that reads back with its tempo, meter and parts, and never overwrites", async () => {
  const { client, fake } = await connect();
  const args = {
    title: "First take",
    tempo: 124,
    timeSignature: [3, 4],
    tracks: [
      { name: "Keys", program: 4, notes: [{ pitch: "C4", start: 0, duration: 1 }, { pitch: 64, start: 1, duration: 2, velocity: 90 }] },
      { name: "Drums", drums: true, notes: [{ pitch: 36, start: 0, duration: 0.5 }] },
    ],
  };
  const { midi } = await client.call<{ midi: string }>("gb_create_midi", args);
  assert.equal(dirname(midi), fake.root);
  const song = midiToSong(new Uint8Array(await readFile(midi)), { id: "first-take" });
  assert.equal(song.tempos[0]?.bpm, 124);
  assert.equal(song.meters[0]?.numerator, 3);
  assert.deepEqual(song.parts.map((p) => p.name), ["Keys", "Drums"]);
  const keys = song.parts[0];
  assert.equal(keys?.kind, "midi");
  if (keys?.kind === "midi") assert.deepEqual(keys.notes.map((n) => n.pitch), [60, 64]);

  const again = await client.call<{ midi: string }>("gb_create_midi", args);
  assert.notEqual(again.midi, midi);
  assert.match(basename(again.midi), /-2\.mid$/);
  assert.deepEqual(fake.names(), [], "composing never touches GarageBand");
  await client.close();
});

test("gb_create_bgm writes a backing track with chords, bass and drums", async () => {
  const { client } = await connect();
  const { midi } = await client.call<{ midi: string }>("gb_create_bgm", { title: "Loop", tempo: 84, bars: 4, progression: ["Fmaj7", "Em7", "Dm7 G7", "Cmaj7"], swing: 0.4 });
  const song = midiToSong(new Uint8Array(await readFile(midi)), { id: "loop" });
  assert.equal(song.tempos[0]?.bpm, 84);
  assert.equal(song.parts.length, 3);
  assert.ok(song.parts.every((p) => p.kind === "midi" && p.notes.length > 0));
  await client.close();
});

const loopDb = (() => {
  try {
    return existsSync(findLoopDb());
  } catch {
    return false;
  }
})();

test("loop search, categories and export read GarageBand's loop database", { skip: loopDb ? false : "no Apple Loops database on this machine" }, async () => {
  const { client, fake } = await connect();
  const categories = await client.call<{ genre: Record<string, number>; instrument: Record<string, number> }>("gb_list_loop_categories");
  assert.ok(Object.keys(categories.instrument).length > 0);
  const found = await client.call<{ total: number; loops: { id: string; name: string }[] }>("gb_search_loops", { limit: 1 });
  assert.equal(found.loops.length, 1);
  const id = found.loops[0]!.id;

  const exported = await client.call<{ folder: string; assets: { file: string }[] }>("gb_export_loops", { ids: [id], folder: "loops/test" });
  assert.equal(exported.folder, join(fake.root, "loops", "test"));
  const manifest = JSON.parse(await readFile(join(exported.folder, "assets.json"), "utf8")) as { assets: unknown[] };
  assert.equal(manifest.assets.length, 1);
  assert.ok(existsSync(join(exported.folder, exported.assets[0]!.file)));
  assert.match(await client.fail("gb_export_loops", { ids: [id], folder: "../outside" }), /inside/);
  assert.match(await client.fail("gb_export_loops", { ids: [id], folder: "/tmp/outside" }), /inside/);
  await client.close();
});
