import assert from "node:assert/strict";
import { setTimeout as wait } from "node:timers/promises";
import { createInterface } from "node:readline/promises";
import { readFile, realpath, lstat } from "node:fs/promises";
import { capturePiano, pianoChange } from "../apps/desktop/readback.mjs";
import { decodeAudio } from "@snoop/song";
import { join, basename, dirname, relative, isAbsolute } from "node:path";
import { createHash } from "node:crypto";

// Always review each change with the operator. Nothing in this helper grants
// permissions, submits a release record or retries an uncertain action.
export async function review(term, action, input, app) {
  console.log(action, JSON.stringify(input, null, 2));
  if (
    (await term.question("Type RUN to execute this one operation, then focus " + app + " within five seconds. ")) !==
    "RUN"
  )
    throw Error("Operator declined " + action);
  await wait(5000);
}
export async function garagePerformance(call, project, verify, report) {
  assert.ok(process.stdin.isTTY, "Requires --live --native in a terminal.");
  const term = createInterface({ input: process.stdin, output: process.stdout });
  const selection = async () => {
    await verify();
    const selected = (await call("gb_list_tracks")).tracks.filter((t) => t.selected);
    assert.equal(selected.length, 1);
    return { project: project.name, projectPath: project.path, track: selected[0].track, trackName: selected[0].name };
  };
  const execute = async (name, args) => {
    await review(term, name, args, "GarageBand");
    await verify();
    const result = await call(name, args);
    await verify();
    return result;
  };
  const snapshot = async (instruction) => {
    await term.question(instruction + " Press Return to inspect controls. ");
    const snapshot = await call("gb_ui_snapshot", { maxDepth: 30, maxNodes: 5000 });
    assert.ok(snapshot.running && !snapshot.truncated, "A complete AX tree is required.");
    console.log(
      JSON.stringify(
        snapshot.nodes.filter((n) =>
          /piano roll|instrument|plug.in|note|\b[A-G][#b]?-?\d/i.test([n.title, n.description, n.value].join(" ")),
        ),
        null,
        2,
      ),
    );
  };
  try {
    await snapshot("Select the first region in the disposable song and expose Piano Roll.");
    const move = JSON.parse(
      await term.question("Enter editorPath, notePath, expectedNote, from, to and musical as one JSON object. "),
    );
    assert.ok(move.musical?.before && move.musical.after);
    assert.notEqual(move.musical.before.pitch, move.musical.after.pitch, "Change the pitch.");
    assert.notEqual(move.musical.before.position, move.musical.after.position, "Change the note timing.");
    const target = await selection();
    const before = await capturePiano(call, project);
    const moved = await execute("gb_move_piano_note", { ...move, ...target });
    assert.equal(moved.musicalVerified, true);
    assert.ok(moved.positionVerified);
    assert.deepEqual(moved.musical, move.musical);
    const delta = pianoChange(before, await capturePiano(call, project));
    report("Piano Roll", { position: moved.positionVerified, musical: moved.musicalVerified, delta });
    await snapshot("Show the same track's software instrument slot in Smart Controls.");
    assert.deepEqual(await selection(), target);
    console.log(JSON.stringify(await call("gb_list_plugins"), null, 2));
    const unit = JSON.parse(
      await term.question(
        "Enter slotPath, expectedSlot, manufacturer, instrument and optional group or format as JSON. ",
      ),
    );
    const inserted = await execute("gb_insert_audio_unit", { ...unit, ...target });
    assert.equal(inserted.verified, true, "Choose a different registered instrument to exercise insertion.");
    const { slotPath, manufacturer, instrument } = unit;
    const { levels } = await execute("gb_audition_audio_unit", { ...target, slotPath, manufacturer, instrument });
    assert.ok(levels.aboveThreshold > 0);
    report("Audio Unit", { inserted: true, samples: levels.samples, peak: levels.peak });
    assert.equal(await term.question("Confirm you heard the audition by typing HEARD. "), "HEARD");
  } finally {
    term.close();
  }
}
export async function mpcPerformance(term, call, root, bundle, parts, probe, report, automatic = false) {
  const windowTitle = probe.mainTitle;
  assert.ok(windowTitle && !probe.truncated, "Require an empty visible MPC project.");
  const execute = async (name, fields) => {
    const args = { ...fields, windowTitle };
    await review(term, name, args, "MPC Beats");
    return call(name, args);
  };
  if (!automatic) {
    console.log(JSON.stringify(probe.controls, null, 2));
    const mapping = await term.question("MPK mini IV preset name in the exposed MIDI Learn menu? ");
    const expected = await term.question("Current MIDI Learn selector value? ");
    const active = await execute("mpcbeats_activate_mapping", { mapping, expected });
    assert.ok(active.verified || active.alreadySelected);
    report("MIDI Learn", { verified: true, alreadySelected: !!active.alreadySelected });
  }
  assert.equal(
    await term.question("Expose Arrangement in the empty disposable project. Type EMPTY to confirm. "),
    "EMPTY",
  );
  const result = await execute("mpcbeats_import_bundle", {
    folder: bundle.folder,
    manifestSha256: bundle.manifestSha256,
    confirmFreshProject: true,
    midiTracks: Object.keys(parts),
    verifyPlacement: true,
  });
  assert.ok(result.originalsVerified && result.placementVerified);
  assert.equal(result.placement.length, Object.keys(parts).length + bundle.audio.length);
  report("Native import", { verifiedStarts: result.placement.length, originalsVerified: true });
  const playback = await execute("mpcbeats_verify_playback", { ms: 6000 });
  assert.ok(playback.stopped && playback.levels.aboveThreshold > 0);
  report("Playback", { stopped: true, peak: playback.levels.peak });
  // Save a new, disposable XPJ in this run's private workspace. Opening
  // existing personal projects is deliberately outside this check.
  console.log("Save this project as Qualification.xpj in", root);
  const emptyTitle = await term.question(
    "Close the saved project and create a fresh session. Enter the new empty window title. ",
  );
  const openedTitle = await term.question("Enter the saved project's exact window title. ");
  const file = join(root, "Qualification.xpj");
  assert.equal(await realpath(file), join(await realpath(root), basename(file)));
  const stat = await lstat(file);
  assert.ok(stat.isFile() && stat.size > 0 && stat.size <= 32 * 1024 * 1024);
  const sha256 = createHash("sha256")
    .update(await readFile(file))
    .digest("hex");
  const beforeMedia = await projectMedia(call, file, bundle);
  const args = { windowTitle: emptyTitle, openedTitle, file, sha256 };
  await review(term, "mpcbeats_open_project", args, "MPC Beats");
  const opened = await call("mpcbeats_open_project", args);
  assert.equal(opened.originalVerified, true);
  const again = await call("mpcbeats_ax_probe", { expectedTracks: result.visibleItems });
  assert.equal(again.mainTitle, openedTitle);
  assert.deepEqual(again.placement, result.placement);
  const replayArgs = { windowTitle: openedTitle, ms: 6000 };
  await review(term, "mpcbeats_verify_playback", replayArgs, "MPC Beats");
  const replay = await call("mpcbeats_verify_playback", replayArgs);
  assert.ok(replay.stopped && replay.levels.aboveThreshold > 0);
  assert.equal(
    await term.question("Did the reopened XPJ play all tracks and both aligned audio files? Type HEARD. "),
    "HEARD",
  );
  assert.deepEqual(await projectMedia(call, file, bundle), beforeMedia, "Saved project media changed");
  assert.equal(
    createHash("sha256")
      .update(await readFile(file))
      .digest("hex"),
    sha256,
  );
  report("XPJ reopen", {
    originalVerified: true,
    placementVerified: true,
    mediaVerified: beforeMedia.length,
    replayVerified: true,
    peak: replay.levels.peak,
    heard: true,
  });
}
export async function projectMedia(call, file, bundle) {
  const result = await call("akai_check_mpc_project", { path: file, osVersion: "3.0" });
  assert.ok(!result.checks.some((c) => c.status === "fail"), "XPJ has missing project data or dependencies.");
  const folder = join(dirname(file), basename(file, ".xpj") + "_[ProjectData]");
  const root = await realpath(folder);
  assert.equal(root, join(await realpath(dirname(file)), basename(folder)));
  const pcm = async (path) =>
    createHash("sha256")
      .update((await decodeAudio(path)).pcm)
      .digest("hex");
  const expected = await Promise.all(bundle.audio.map((a) => pcm(join(bundle.folder, a.file))));
  const references = result.referencedAudio;
  assert.ok(references.length >= expected.length && references.length <= 64, "XPJ does not expose both references.");
  const matched = [];
  for (const name of references) {
    const path = join(folder, name);
    const diff = relative(root, await realpath(path));
    assert.ok(diff === name && !isAbsolute(diff) && !diff.startsWith(".."), "External or linked project audio.");
    const stat = await lstat(path);
    assert.ok(stat.isFile() && stat.size <= 256 * 1024 * 1024);
    const digest = await pcm(path);
    const i = expected.indexOf(digest);
    if (i >= 0) {
      expected.splice(i, 1);
      matched.push({ name, digest });
    }
  }
  assert.equal(expected.length, 0, "The referenced media differs from the aligned bundle.");
  return matched;
}

export async function garageRecording(call, verify, report) {
  const term = createInterface({ input: process.stdin, output: process.stdout });
  const status = () => call("gb_transport", { action: "status" });
  const tracks = async () => (await call("gb_list_tracks")).tracks;
  try {
    const before = await tracks();
    await review(term, "gb_add_track", { kind: "software" }, "GarageBand");
    await verify();
    assert.equal((await status()).recording, false);
    await call("gb_add_track", { kind: "software" });
    await verify();
    const list = await tracks();
    const added = list.filter((t) => t.selected);
    assert.ok(list.length === before.length + 1 && added.length === 1);
    const track = added[0].track;
    assert.deepEqual(
      list.filter((t) => !t.selected).map((t) => t.name),
      before.map((t) => t.name),
    );
    const same = async () => {
      await verify();
      const current = await tracks();
      assert.deepEqual(
        current.map((t) => [t.name, t.track, t.selected]),
        list.map((t) => [t.name, t.track, t.selected]),
      );
      return current.find((t) => t.track === track);
    };
    await review(term, "Test mute and solo, then restore the new track", { track }, "GarageBand");
    const initial = await same();
    assert.ok(initial.muted === false && initial.soloed === false);
    try {
      for (const [mute, solo] of [
        [true, false],
        [false, true],
      ]) {
        await same();
        await call("gb_set_track", { tracks: [{ track, mute, solo }] });
        const actual = await same();
        assert.deepEqual([actual.muted, actual.soloed], [mute, solo]);
      }
    } finally {
      await same();
      await call("gb_set_track", { tracks: [{ track, mute: false, solo: false }] });
      assert.deepEqual(await tracks(), list);
    }
    await review(
      term,
      "Record a four-second physical test on the new software track, then stop",
      { track },
      "GarageBand",
    );
    await same();
    const state = await status();
    assert.ok(!state.playing && state.recording === false);
    try {
      await call("gb_transport", { action: "record" });
      console.log("Play the controller for four seconds.");
      await wait(1000);
      assert.equal((await status()).recording, true);
      await wait(3000);
    } finally {
      await verify();
      const state = await status();
      if (state.recording || state.playing) await call("gb_transport", { action: "stop" });
    }
    assert.equal((await status()).recording, false);
    await same();
    await review(term, "Verify recording by exporting the disposable track", { track }, "GarageBand");
    await same();
    const exported = await call("gb_export_stems", { title: "Recording readback" });
    const stem = exported.stems.find((s) => s.track === track && s.name === initial.name);
    assert.ok(exported.restored && stem);
    const { pcm } = await decodeAudio(stem.file);
    assert.ok(
      pcm.some((b) => b !== 0),
      "Empty recording",
    );
    report("New track and recording", { muted: true, soloed: true, restored: true, signal: true });
  } finally {
    term.close();
  }
}
