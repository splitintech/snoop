import assert from "node:assert/strict";
import { setTimeout as wait } from "node:timers/promises";
import { createInterface } from "node:readline/promises";
import { readFile, realpath, lstat } from "node:fs/promises";
import { join, basename } from "node:path";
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
    const target = await selection();
    const moved = await execute("gb_move_piano_note", { ...move, ...target });
    assert.equal(moved.musicalVerified, true);
    report("Piano Roll", { position: moved.positionVerified, musical: moved.musicalVerified });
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
  const args = { windowTitle: emptyTitle, openedTitle, file, sha256 };
  await review(term, "mpcbeats_open_project", args, "MPC Beats");
  const opened = await call("mpcbeats_open_project", args);
  assert.equal(opened.originalVerified, true);
  const again = await call("mpcbeats_ax_probe", { expectedTracks: result.visibleItems });
  assert.equal(again.mainTitle, openedTitle);
  assert.deepEqual(again.placement, result.placement);
  report("XPJ reopen", { originalVerified: true, placementVerified: true });
}
