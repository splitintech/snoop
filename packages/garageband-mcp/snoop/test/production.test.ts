import assert from "node:assert/strict";
import { test } from "node:test";
import { existsSync } from "node:fs";
import { cp, readFile, writeFile, symlink, mkdir } from "node:fs/promises";
import { join } from "node:path";
import { spawnSync } from "node:child_process";
import { wave, RATE, decodeAudio } from "@snoop/song";
import { importSteps } from "../gb/band-project.js";
import { connect, PROJECT } from "./harness.js";

const song = {
  title: "Study",
  tempo: 120,
  sections: [{ name: "intro", bars: 2 }],
  tracks: [
    { name: "Keys", role: "pad", parts: { intro: { chords: "Fm | Db", style: "sustain" } } },
    { name: "Drums", role: "drums", parts: { intro: { grid: { kick: "x...x...x...x..." } } } },
  ],
};
function tone() {
  const data = Buffer.alloc(4 * RATE * 3);
  for (let i = 0; i < data.length; i += 4) {
    const v = Math.round(12000 * Math.sin((i * Math.PI * 110) / RATE));
    data.writeInt16LE(v, i);
    data.writeInt16LE(v, i + 2);
  }
  return wave(data);
}
test("Song JSON templates, validation, section grids, band placements and General MIDI files", async (t) => {
  const { client } = await connect();
  t.after(() => client.close());
  const template = await client.call<{ song: { title: string } }>("gb_score_spec_schema", {
    template: { genre: "pop", key: "C major" },
  });
  assert.ok(template.song.title);
  assert.ok((await client.call<{ summary: unknown }>("gb_validate_score_spec", { spec: song })).summary);
  assert.ok((await client.call<{ grid: string }>("gb_score_preview", { song, section: "intro" })).grid);
  const arranged = {
    ...song,
    tracks: [
      ...song.tracks,
      { name: "Vox", role: "lead", parts: {}, donorTrack: 1, audio: [{ wav: "vox.wav", section: "intro", beat: 2 }] },
    ],
  };
  assert.deepEqual((await client.call<{ audio: unknown }>("gb_band_plan", { song: arranged })).audio, [
    { wav: "vox.wav", track: 1, bar: 1, beat: 2 },
  ]);
  const midi = await client.call<{ path: string }>("gb_score_spec_to_midi", { spec: song, filename: "take.mid" });
  assert.equal((await readFile(midi.path)).toString("ascii", 0, 4), "MThd");
  assert.match(await client.fail("gb_render_draft", { song, filename: "../x.wav" }), /PATH_INVALID/);
  const filename = "draft.wav";
  const rendered = await client.call<{ path: string; peak: number }>("gb_render_draft", { song, filename });
  assert.ok(rendered.peak > 0);
  assert.ok((await decodeAudio(rendered.path)).frames > 0);
  assert.match(await client.fail("gb_render_draft", { song, filename }), /FILE_EXISTS/);
});
test("offline stem measurement and non-overwriting resampling", async (t) => {
  const { client, fake } = await connect();
  t.after(() => client.close());
  await writeFile(join(fake.root, "take.wav"), tone());
  const q = { path: "take.wav", filename: "dry.wav", from_bpm: 120, to_bpm: 90, rate: 48000 };
  assert.equal((await client.call<{ seconds: number }>("gb_inspect_stem", { path: q.path })).seconds, 3);
  assert.ok((await client.call<{ dry_run: boolean }>("gb_prepare_stem", { ...q, dry_run: true })).dry_run);
  assert.match(await client.fail("gb_prepare_stem", { ...q, mode: "tonal" }), /Specialized stem modes/);
  if (spawnSync("ffmpeg", ["-version"]).status === 0) {
    const byDefault = await client.call<{ rate: number }>("gb_prepare_stem", {
      ...q,
      rate: undefined,
      filename: "default.wav",
    });
    assert.equal(byDefault.rate, 44100);
    const result = await client.call<{ seconds: number }>("gb_prepare_stem", q);
    assert.ok(Math.abs(result.seconds - 4) < 0.06);
    assert.match(await client.fail("gb_prepare_stem", q), /FILE_EXISTS/);
  }
  await symlink("/etc/hosts", join(fake.root, "outside.wav"));
  assert.match(await client.fail("gb_inspect_stem", { path: "outside.wav" }), /OUTSIDE_WORKSPACE/);
});
test("model tools enforce configuration and support previews without downloading weights", async (t) => {
  const { client, fake } = await connect({ env: { SNOOP_ENABLE_GB_MODELS: "1" } });
  t.after(() => client.close());
  const path = "voice.wav";
  await writeFile(join(fake.root, path), tone());
  for (const name of ["gb_transcribe_audio", "gb_separate_stems", "gb_new_project_from_audio"]) {
    const args = { path, ...(name === "gb_new_project_from_audio" ? { filename: "test.band" } : {}) };
    assert.equal((await client.call<{ dry_run: boolean }>(name, { ...args, dry_run: true })).dry_run, true);
    assert.match(await client.fail(name, args), /DEPENDENCY_MISSING|SNOOP_GB_MODELS_DIR/);
  }
  assert.match(await client.fail("gb_check_lyrics", { path, lyrics: "test text" }), /DEPENDENCY_MISSING/);
  assert.match(await client.fail("gb_infill", { song, section: "intro", tracks: ["Keys"] }), /DEPENDENCY_MISSING/);
  assert.match(await client.fail("gb_generate_audio_examples", { query: "synth" }), /DEPENDENCY_MISSING/);
  const start = { engine: "ace_step", task: "text", caption: "warm piano", duration: 10, filename: "try.wav" };
  assert.ok((await client.call<{ dry_run: boolean }>("gb_generate_audio", { ...start, dry_run: true })).dry_run);
  assert.match(await client.fail("gb_generate_audio", start), /DEPENDENCY_MISSING/);
  assert.deepEqual(await client.call("gb_generate_audio_status"), { jobs: [] });
  assert.match(await client.fail("gb_generate_audio_status", { job: "g-absent" }), /JOB_NOT_FOUND/);
  assert.equal(fake.helperCalls.length, 0);
});
test("live MIDI checks both the project and selected track before sending", async (t) => {
  let n = 0;
  const { client, fake } = await connect({
    helper: { "snoop.tracks": () => [{ name: "Keys", track: ++n, selected: true }] },
  });
  t.after(() => client.close());
  assert.match(await client.fail("gb_send_cc", { controller: 64, value: 127 }), /No project/);
  fake.state.documents = PROJECT.documents;
  assert.match(await client.fail("gb_play_notes", { notes: ["F3"] }), /changed/);
  assert.match(await client.fail("gb_pitch_bend", { value: 0.4 }), /changed/);
  assert.equal(fake.sent.length, 0);
  const mix = await client.call<{ tracks: { db: number }[] }>("gb_set_track", { tracks: [{ track: 1, db: -6 }] });
  assert.equal(mix.tracks[0]?.db, -6);
});
test("project copies reject unsafe packages and occupied destinations", async (t) => {
  const { client, fake } = await connect();
  t.after(() => client.close());
  const path = join(fake.root, "test.band");
  await mkdir(join(path, "Alternatives", "000"), { recursive: true });
  await writeFile(join(path, "Alternatives", "000", "ProjectData"), "invalid");
  fake.state.documents = [{ name: "test.band", path, modified: false }];
  await symlink("/etc/hosts", join(path, "link"));
  assert.match(await client.fail("gb_save_copy", { filename: "take.band" }), /link/);
  assert.equal(existsSync(join(fake.root, "donors", "take.band")), false);
  assert.match(await client.fail("gb_inspect_band_file", { path: "test.band" }), /INPUT_INVALID/);
  assert.match(
    await client.fail("gb_build_band_file", {
      donor: "test.band",
      filename: "x.band",
      audio: [{ wav: "missing.wav", track: 1, bar: 1, beat: 1 }],
    }),
    /DONOR_INVALID/,
  );
});
const donor = process.env.SNOOP_TEST_BAND;
test("disposable pinned donor survives Save Copy, build and independent readback", { skip: !donor }, async (t) => {
  const { client, fake } = await connect();
  t.after(() => client.close());
  const path = join(fake.root, "source.band");
  await cp(donor!, path, { recursive: true });
  fake.state.documents = [{ name: "source.band", path, modified: false }];
  const saved = await client.call<{ tracks: { number: number; kind: string }[] }>("gb_save_copy", {
    filename: "safe.band",
  });
  const track = saved.tracks.find((t) => t.kind === "audio")!.number;
  await writeFile(join(fake.root, "take.wav"), tone());
  const args = {
    donor: "donors/safe.band",
    filename: "copy.band",
    audio: [{ wav: "take.wav", track, bar: 1, beat: 1 }],
  };
  await client.call("gb_build_band_file", args);
  const result = await client.call<{ audio: { track: number }[] }>("gb_inspect_band_file", { path: "bands/copy.band" });
  assert.equal(result.audio[0]?.track, track);
  assert.match(await client.fail("gb_save_copy", { filename: "safe.band" }), /already exists/);
});

test("configured models use the JSON-lines protocol and verify new outputs without loading weights", async (t) => {
  const { mkdtemp, rm } = await import("node:fs/promises");
  const { tmpdir } = await import("node:os");
  const dir = await mkdtemp(join(tmpdir(), "snoop-fake-model-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  for (const prefix of ["", "ace-step"]) {
    const bin = join(dir, prefix, ".venv/bin");
    await mkdir(bin, { recursive: true });
    const python = spawnSync("python3", ["-c", "import sys;print(sys.executable)"], { encoding: "utf8" });
    assert.equal(python.status, 0);
    await symlink(python.stdout.trim(), join(bin, "python"));
  }
  const examples = join(dir, "ace-step/examples/text2music");
  await mkdir(examples, { recursive: true });
  await writeFile(join(examples, "piano.json"), JSON.stringify({ caption: "warm piano", lyrics: "[Instrumental]" }));
  await mkdir(join(dir, "gbmodels"));
  await writeFile(
    join(dir, "gbmodels/server.py"),
    `import sys,json,os,shutil
from pathlib import Path
print(json.dumps({"ready":True}),flush=True)
for line in sys.stdin:
    r=json.loads(line)
    q=r["inputs"]
    name=r["model"]
    assert os.getenv("HF_HUB_OFFLINE")=="1"
    assert "FREESOUND_API_KEY" not in os.environ
    if name=="stems" and q["op"]=="separate":
        files={part:str(Path(q["out_dir"])/(Path(q["wav"]).stem+"-"+part+".wav")) for part in ["bass","other","drums","vocals"]}
        for f in files.values(): shutil.copyfile(q["wav"],f)
        result={"stems":files,"model":"fixture","rate":48000}
    elif name=="stems": result={"bpm":120}
    elif name=="map":
        doc={"key":"D Major","place":{"guide_bpm":120,"bar":1,"beat":1,"offset_s":0},"tempo_map":None,"bar_lines_s":[0,2,4],"sections":[{"name":"verse","gb_bar":1,"bars":2}],"gb":[{"bar":1,"chords":["D","D"]},{"bar":2,"chords":["G","A"]}]}
        Path(q["out"]).write_text(json.dumps(doc))
        result={"map":q["out"],"stems":q["stems"]}
    elif name=="transcribe":
        result={"bass":[],"bass_source":None,"lead":[],"lead_source":None,"drums":{"kick":[{"bar":1,"step":0,"strength":1}],"snare":[],"hat":[]}}
    elif name=="infill":
        assert Path(q["midi"]).read_bytes()[:4]==b"MThd"
        result={"notes":[{"instrument":q["instruments"][0],"pitch":62,"start_s":0,"dur_s":1}]}
    elif name=="lyrics": result={"words":len(q["lyrics"].split())}
    elif name=="ace_step":
        assert os.getenv("GBMODELS_ENV")=="ace-step"
        shutil.copyfile("fixture.wav",q["out"])
        result={"fixture":True}
    else: raise ValueError(name)
    print(json.dumps({"id":r["id"],"ok":True,"result":result}),flush=True)
`,
  );
  const { client, fake } = await connect({
    env: { SNOOP_ENABLE_GB_MODELS: "1", SNOOP_GB_MODELS_DIR: dir, SNOOP_GB_ENGINE_DIR: dir },
  });
  t.after(() => client.close());
  await writeFile(join(dir, "fixture.wav"), tone());
  await writeFile(join(fake.root, "take.wav"), tone());
  const args = { path: "take.wav" };
  const parts = await client.call<{ stems: Record<string, string> }>("gb_separate_stems", args);
  assert.equal(Object.keys(parts.stems).length, 4);
  assert.equal((await client.call<{ words: number }>("gb_check_lyrics", { ...args, lyrics: "one two" })).words, 2);
  const transcription = await client.call<{ song: unknown }>("gb_transcribe_audio", {
    ...args,
    filename: "draft.json",
  });
  assert.ok(transcription.song);
  assert.ok(existsSync(join(fake.root, "songs", "draft.json")));
  const fill = await client.call<{ changed: { notes: number }[] }>("gb_infill", {
    song,
    section: "intro",
    tracks: ["Keys"],
  });
  assert.equal(fill.changed[0]?.notes, 1);
  assert.equal(
    (await client.call<{ examples: unknown[] }>("gb_generate_audio_examples", { query: "piano" })).examples.length,
    1,
  );
  const { job } = await client.call<{ job: string }>("gb_generate_audio", {
    engine: "ace_step",
    task: "text",
    caption: "piano",
    duration: 10,
    filename: "beat.wav",
  });
  let state = "running";
  for (let i = 0; i < 200 && state === "running"; i++) {
    await new Promise((resolve) => setTimeout(resolve, 50));
    state = (await client.call<{ state: string }>("gb_generate_audio_status", { job })).state;
  }
  assert.equal(state, "done");
  assert.deepEqual(await readFile(join(fake.root, "gen", "beat.wav")), tone());
});
test("audio import checks the guide before adding tracks, muting or changing transport", async (t) => {
  const { fake, client } = await connect();
  t.after(() => client.close());
  const steps = importSteps(fake.ctx);
  await writeFile(join(fake.root, "guide.mid"), "fixture");
  assert.equal((await steps.project({ command: "open_midi", path: "guide.mid" })).status, "verified");
  const add = () => steps.tracks({ command: "add_audio", count: 1 });
  const { tracks, documents, transport } = fake.state;
  assert.equal((await add()).status, "failed");
  assert.equal(tracks.length, 2);
  tracks[0]!.name = "Guide";
  assert.equal((await add()).status, "verified");
  assert.equal(tracks.length, 3);
  assert.equal((await steps.tracks({ command: "mute" })).status, "verified");
  assert.equal(tracks[0]!.muted, true);
  transport.metronome = true;
  documents[0]!.name = "Another project";
  assert.equal((await steps.transport({ command: "set_metronome" })).status, "failed");
  assert.equal(transport.metronome, true);
  assert.equal((await add()).status, "failed");
  assert.equal(tracks.length, 3);
});
