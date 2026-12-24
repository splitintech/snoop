import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, mkdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createHost } from "@snoop/host";
import { demoSong, createRevision, verifyRevision, readRevision, wave } from "@snoop/song";
import { songToMidi } from "@snoop/midi";
import { toLive, direction, drift } from "../packages/host/dist/session-native.js";
import { playbackParts, renderKey } from "../packages/host/dist/sessions.js";
import { digest } from "@splitin/spiderman-core";

async function setup(t, additional = {}) {
  const dir = await mkdtemp(join(tmpdir(), "session-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const song = demoSong(),
    part = song.parts[0];
  await createRevision({ songsDir: dir, song, parent: null, expectedLatest: null });
  await mkdir(join(dir, "lmms"));
  const g = { track: 1, name: "Kit", volume: 173, pan: 64, muted: false, soloed: false };
  const l = {
    index: 0,
    name: "Beat",
    track_id: 4,
    type: "instrument",
    muted: false,
    solo: false,
    volume: 100,
    panning: 0,
    clips: [{ index: 0, clip_id: 7, start: 0, length: 1536, name: "Take", muted: false }],
  };
  const lm = {
    name: "Unit.mmp",
    project_token: "unit-project",
    playing: false,
    paused: false,
    position: 0,
    tempo: 124,
    ticks_per_bar: 192,
    numerator: 4,
    denominator: 4,
    tracks: [l],
  };
  const gb = { playing: false, recording: false, cycle: false, bar: 1, beat: 1, tempo: 124, timeSignature: "4/4" };
  const doc = { name: "Test", path: "/tmp/Test.band" };
  const state = { notes: toLive(part.notes, song.ppq, 0), calls: [], fail: false };
  const handlers = {
    gb_status: () => ({ documents: [doc] }),
    gb_get_project_settings: () => gb,
    gb_get_mix: () => ({ tracks: [g] }),
    gb_transport: ({ action, bar }) => {
      if (action === "continue") {
        if (state.fail) throw Error("busy");
        gb.playing = true;
      }
      if (action === "stop") gb.playing = false;
      if (action === "playhead") gb.bar = bar;
      return gb;
    },
    gb_save_copy: ({ filename }) => ({ filename }),
    gb_set_project_settings: (changes) => {
      Object.assign(gb, changes);
      return gb;
    },
    gb_set_track: ({ tracks: [v] }) => {
      g.muted = v.mute;
      g.pan = v.pan ?? g.pan;
      g.volume = v.volume ?? g.volume;
      return g;
    },
    gb_set_sound: ({ path }) => ({ path }),
    lmms_live_inspect: ({ view }) =>
      view === "notes" ? { project_token: lm.project_token, notes: state.notes, clip_hash: digest(state.notes) } : lm,
    lmms_live_replace_notes: ({ notes, expected_clip }) => {
      assert.equal(digest(state.notes), expected_clip);
      state.notes = notes;
      return {};
    },
    lmms_live_update_track: (v) => {
      l.muted = v.muted;
      l.volume = v.volume ?? l.volume;
      l.panning = v.panning ?? l.panning;
      return l;
    },
    lmms_live_parameters: () => ({ parameters: [{ name: "Tempo", automated: false, model_id: 8 }] }),
    lmms_live_set_parameters: ({ values }) => {
      lm.tempo = values[0].value;
      return lm;
    },
    lmms_live_transport: ({ action, position, project_token }) => {
      assert.equal(project_token, lm.project_token);
      if (action === "seek") lm.position = position;
      else lm.playing = action === "play";
      return lm;
    },
    lmms_live_load_instrument_file: () => ({ load_requested: true }),
    ...additional,
  };
  const tools = Object.entries(handlers).map(([name, fn]) => ({
    name,
    toolset: "test",
    provider: name.startsWith("gb") ? "garageband" : "lmms",
    description: name,
    risk: "read",
    inputSchema: { type: "object" },
    validate: async (q) => q,
    run: async (q) => {
      state.calls.push([name, q]);
      return structuredClone(await fn(q));
    },
  }));
  const host = await createHost({
    ephemeral: true,
    env: { SNOOP_SONGS_DIR: dir },
    ports: [{ tools, async close() {} }],
  });
  t.after(() => host.close());
  const d = host.dispatcher,
    ref = { songId: song.id, revision: 1 };
  const raw = async (name, args = {}) => {
    const a = await d.submit("snoop_session_" + name, { ...ref, ...args });
    if (["inspect", "watch", "preview"].includes(name)) return a;
    assert.equal(a.state, "awaiting_approval", JSON.stringify(a));
    return d.approve(a.id, a.inputDigest);
  };
  const run = async (name, args) => {
    const a = await raw(name, args);
    assert.equal(a.state, "succeeded", a.message ?? JSON.stringify(a.error));
    if (a.result.revision) ref.revision = a.result.revision;
    return a.result;
  };
  const inspect = () => run("inspect", { live: true });
  const route = { partId: part.id, gbTrack: 1, lmmsTrack: 0, clip: 0, player: "lmms" };
  const bind = async (options = {}) => {
    const {
      snapshot: { pair },
      inventory,
    } = await inspect();
    return run("bind", { pair, inventory, tracks: [{ ...route, ...options }] });
  };
  return { dir, d, ref, raw, run, inspect, route, bind, g, l, doc, gb, lm, state, song, partId: part.id };
}
test("session pins approved tracks and blocks ambiguous, stale, or recording projects", async (t) => {
  const { dir, ref, inspect, run, bind, raw, l, doc, gb, route, partId } = await setup(t);
  const {
    snapshot: { pair },
    inventory,
  } = await inspect();
  assert.match((await raw("bind", { pair, inventory, tracks: [route, route] })).message, /only once/);
  l.name = "New";
  assert.match((await raw("bind", { pair, inventory, tracks: [route] })).message, /inventory/);
  await bind();
  assert.equal(ref.revision, 2);
  assert.ok((await verifyRevision(dir, ref.songId, 2)).ok);
  assert.equal((await run("inspect")).session.links[0].lmmsName, "New");
  gb.recording = true;
  assert.match((await raw("mix", { partId })).message, /recording/);
  gb.recording = false;
  l.track_id++;
  assert.equal((await inspect()).changes[0].state, "blocked");
  doc.path = "/tmp/other.band";
  assert.match((await raw("mix", { partId })).message, /project changed/);
});
test("session routing, readback, partial start recovery and drift", async (t) => {
  const { bind, raw, run, g, l, lm, gb, state, partId } = await setup(t);
  await bind();
  assert.match((await raw("transport", { action: "play" })).message, /routing/);
  await run("mix", { partId, pan: 50, gbVolume: 160, lmmsVolume: 82 });
  assert.deepEqual([g.muted, g.pan, l.muted, l.panning], [true, 96, false, 50]);
  gb.tempo = 87;
  lm.tempo = 91;
  assert.match((await raw("transport", { action: "seek" })).message, /tempos/);
  await run("tempo");
  assert.equal(gb.tempo, lm.tempo);
  await run("transport", { action: "seek", bar: 2 });
  assert.equal(lm.position, 192);
  await run("transport", { action: "play", bar: 2 });
  assert.equal((await run("watch")).readings[0].drift.direction, "within-resolution");
  lm.position += 192;
  assert.equal((await run("watch")).readings[0].drift.direction, "lmms-ahead");
  assert.equal((await run("resync", { bar: 2, resume: true })).corrected, true);
  assert.equal(lm.position, 192);
  assert.equal((await run("resync", { bar: 1 })).corrected, false);
  assert.equal(lm.playing, true);
  await run("transport", { action: "stop" });
  state.fail = true;
  assert.match((await raw("transport", { action: "play", bar: 3 })).message, /uncertain/);
  assert.equal(lm.playing || gb.playing, false);
  assert.equal(drift({ ...gb, bar: undefined }, lm, 100), null);
});
test("session keeps an editable history through review, conflict and pull", async (t) => {
  const { dir, ref, inspect, run, raw, bind, state, partId } = await setup(t);
  await bind();
  assert.equal((await inspect()).changes[0].state, "matched");
  state.notes[0].volume = 58;
  const change = (await inspect()).changes[0];
  assert.equal(change.state, "pull");
  state.notes[0].volume = 55;
  assert.match((await raw("notes", { partId, review: change.review, direction: "pull" })).message, /changed since/);
  await run("notes", { partId, review: (await inspect()).changes[0].review, direction: "sync" });
  assert.equal(ref.revision, 3);
  assert.equal((await inspect()).changes[0].state, "matched");
  const updated = (await readRevision(dir, ref.songId, 3)).song;
  updated.parts[0].notes[0].velocity = 61;
  const file = "edited.mid";
  await writeFile(join(dir, "lmms", file), songToMidi(updated, [partId]));
  const preview = await run("preview", { file });
  await run("import", { file, sha256: preview.sha256, replacePart: partId });
  assert.equal((await inspect()).changes[0].state, "push");
  state.notes[0].volume = 67;
  const diff = (await inspect()).changes[0];
  assert.equal(diff.state, "conflict");
  const args = { partId, review: diff.review, direction: "push" };
  assert.match((await raw("notes", args)).message, /Conflict/);
  await run("notes", { ...args, resolveConflict: true });
  assert.equal((await inspect()).changes[0].state, "matched");
  assert.ok((await verifyRevision(dir, ref.songId, 5)).ok);
  assert.equal(direction(false, false, false), "different");
});
test("session preserves return media, rejects swapped inputs and pins preset bytes", async (t) => {
  const { dir, ref, run, raw, bind, partId } = await setup(t);
  const file = "unit.wav",
    location = join(dir, "lmms", file);
  const bytes = Buffer.alloc(4800 * 4);
  bytes.writeInt16LE(200, 0);
  await writeFile(location, wave(bytes));
  const { sha256 } = await run("preview", { file });
  bytes.writeInt16LE(400, 0);
  await writeFile(location, wave(bytes));
  assert.match((await raw("import", { file, sha256 })).message, /changed/);
  await run("import", { file, sha256: (await run("preview", { file })).sha256, startBar: 2 });
  assert.equal((await readRevision(dir, ref.songId, 2)).song.parts.at(-1).startTick, 1920);
  const path = join(dir, "lmms", "safe.xpf");
  await writeFile(path, "A");
  await bind({ lmmsPreset: "safe.xpf", garagebandPatch: ["Library", "Kit"] });
  await writeFile(path, "B");
  assert.match((await raw("preset", { partId, target: "lmms" })).message, /hash/);
  assert.equal((await run("preset", { partId, target: "garageband" })).auditionRequired, true);
  await assert.rejects(raw("preview", { file: "../unit.wav" }));
});
test("linked audio never doubles a MIDI part and stale bounces are blocked", () => {
  const song = demoSong(),
    partId = song.parts[0].id;
  song.parts.push({ id: "print", kind: "audio" });
  const r = {
    partId,
    player: "garageband",
    renderId: "print",
    renderHash: renderKey(song, partId),
    renderVerified: true,
  };
  const session = { links: [r] };
  assert.ok(!playbackParts(song, session).includes(partId));
  assert.throws(() => playbackParts(song, session, [partId, "print"]), /doubling/);
  song.tempos[0].bpm++;
  assert.throws(() => playbackParts(song, session), /stale/);
  r.player = "lmms";
  assert.ok(!playbackParts(song, session).includes("print"));
});

test("session reads a saved GarageBand region at 960 PPQ and detaches without losing history", async (t) => {
  const { dir, ref, run, bind, gb, song } = await setup(t);
  const { serializeProjectData, MAGIC } = await import(
    "../packages/garageband-mcp/dist/snoop/svedki/band/projectdata.js"
  );
  const { encodeNoteList } = await import("../packages/garageband-mcp/dist/snoop/svedki/band/notes.js");
  const root = Buffer.alloc(24);
  root.set(MAGIC);
  const record = (tag, payload) => {
    const header = Buffer.alloc(36);
    header.write([...tag].reverse().join(""));
    header.writeUInt32LE(1 << 16, 8);
    return { tag, payload, header };
  };
  const sample = song.parts[0].notes[0],
    sequence = Buffer.alloc(128);
  sequence.writeUInt16LE(4, 16);
  sequence.write("Test", 18);
  sequence.writeUInt32LE(3840, 82);
  const list = encodeNoteList({ channel: 0, program: 0 }, [
    { channel: 0, pitch: sample.pitch, velocity: sample.velocity, tick: 960, length: sample.duration * 2 },
  ]);
  const bytes = serializeProjectData({ root, records: [record("MSeq", sequence), record("EvSq", list)] });
  const file = "Session.band",
    folder = join(dir, "garageband", "donors", file, "Alternatives", "000");
  await mkdir(folder, { recursive: true });
  await writeFile(join(folder, "ProjectData"), bytes);
  await bind();
  gb.timeSignature = "3/4";
  await run("settings", { field: "meter" });
  assert.equal(gb.timeSignature, "4/4");
  const copy = await run("snapshot", { file });
  const view = await run("preview", { file });
  assert.equal(view.sha256, copy.sha256);
  assert.equal(view.timing, "region-relative");
  await run("import", { file, sha256: view.sha256, startBar: 2 });
  const before = await readRevision(dir, ref.songId, 3);
  assert.equal(before.song.parts.at(-1).notes[0].tick, 2400);
  assert.equal(before.song.parts.at(-1).notes[0].duration, sample.duration);
  await run("disconnect");
  assert.equal((await run("inspect")).session, null);
  assert.ok((await verifyRevision(dir, ref.songId, 3)).ok);
  assert.ok((await verifyRevision(dir, ref.songId, 4)).ok);
});
test("session stop remains available when one app changes projects", async (t) => {
  const { raw, bind, doc, lm, gb } = await setup(t);
  await bind();
  lm.playing = true;
  gb.playing = true;
  doc.path = "/tmp/other.band";
  assert.match((await raw("transport", { action: "stop" })).message, /uncertain/);
  assert.equal(lm.playing, false);
  assert.equal(gb.playing, true);
});

test("reviewed native prints preserve extra lanes, replace earlier prints and prevent double playback", async (t) => {
  const one = wave(Buffer.alloc(19200, 1)),
    two = wave(Buffer.alloc(19200, 2));
  const { dir, bind, ref, d, doc, partId } = await setup(t, {
    gb_export_stems: () => ({
      mix: "mix.wav",
      manifest: "result.json",
      restored: true,
      stems: [
        { track: 1, name: "Kit", file: "one.wav" },
        { track: 2, name: "Drummer", file: "two.wav" },
      ],
    }),
    lmms_inspect_arrangement: () => ({
      tempo: 124,
      meter: [4, 4],
      tracks: [{ type: 0, name: "Beat", solo: false, muted: false }],
    }),
    lmms_render_mix: async ({ output }) => {
      await writeFile(join(dir, "lmms", output), one);
      return {};
    },
    lmms_render_stems: async ({ outputDirectory }) => {
      const folder = join(dir, "lmms", outputDirectory);
      await mkdir(folder);
      await writeFile(join(folder, "1_Beat.wav"), one);
      return { stems: [{ file: "1_Beat.wav", track: "Beat" }] };
    },
  });
  const gb = join(dir, "garageband");
  await mkdir(gb, { recursive: true });
  for (const [file, data] of [
    ["mix.wav", two],
    ["one.wav", one],
    ["two.wav", one],
    ["result.json", "{}"],
  ])
    await writeFile(join(gb, file), data);
  const run = async (tool, args) => {
    const a = await d.submit(tool, { ...ref, ...args });
    assert.equal(a.state, "awaiting_approval");
    let r = await d.approve(a.id, a.inputDigest);
    for (let n = 0; r.state === "running" && n < 1000; n++) {
      await new Promise((resolve) => setTimeout(resolve, 25));
      r = await d.status(r.id);
    }
    if (r.state === "succeeded") ref.revision = r.result.revision;
    return r;
  };
  await bind({ player: "garageband" });
  const collect = "snoop_collect_from_garageband";
  assert.match((await run(collect, { expected: doc })).message, /unlinked/);
  const args = { expected: doc, unlinked: [{ name: "Drummer", track: 2, include: true }] };
  for (let i = 0; i < 2; i++) {
    const r = await run(collect, args);
    assert.equal(r.state, "succeeded", r.message);
    const plan = (await d.submit("snoop_master_review", ref)).result;
    assert.equal(plan.lanes.filter((l) => l.name === "Drummer").length, 1);
    assert.equal(
      plan.lanes.some((l) => l.id === partId),
      false,
    );
  }
  await bind({ player: "lmms" });
  const file = "return.mmp";
  await writeFile(join(dir, "lmms", file), "test");
  const { sha256 } = (await d.submit("snoop_session_preview", { ...ref, file })).result;
  const r = await run("snoop_session_collect_lmms", { file, sha256 });
  assert.equal(r.state, "succeeded", r.message);
  const final = (await d.submit("snoop_master_review", ref)).result;
  assert.equal(
    final.lanes.some((l) => l.name === "Beat" && l.kind === "audio" && l.player === "lmms"),
    true,
  );
  assert.equal(
    final.lanes.some((l) => l.id === partId || l.name === "Kit"),
    false,
  );
  assert.equal(
    final.lanes.some((l) => l.name === "Drummer"),
    true,
  );
});
