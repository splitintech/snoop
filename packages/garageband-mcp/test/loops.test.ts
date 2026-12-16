import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { test } from "node:test";
import { exportLoops, searchLoops } from "../src/loops.js";

test("searches installed loops and keeps sound effects off the musical grid", async () => {
  const dir = await mkdtemp(join(tmpdir(), "gbmcp-"));
  try {
    const path = join(dir, "loops.db");
    const db = new DatabaseSync(path);
    db.exec(`
      create table Loops (id integer primary key, fileName text, fileURL text, tempo integer, key integer,
        keyType integer, numberOfBeats integer, lengthInSeconds float, isWebLoop integer);
      create table LoopsKeywords (loopId integer, instrumentType text, instrumentSubType text, genre text, descriptors text);
      insert into Loops values (447908901393134645, 'Rock Riff.caf', '', 120, 52, 1, 8, 4.0, 0),
        (2, 'Big Impact.caf', '', 120, 60, 2, 0, 2.5, 0), (3, 'Not Downloaded.caf', '', 120, 52, 1, 8, 4.0, 1);
      insert into LoopsKeywords values (447908901393134645, 'Guitars', 'Electric Guitar', 'Rock/Blues', 'Intense,Distorted'),
        (2, 'Sound Effect', 'Impacts & Crashes', 'Sound_Effects', 'Single'),
        (3, 'Guitars', 'Electric Guitar', 'Rock/Blues', 'Intense');
    `);
    db.close();

    const rock = searchLoops({ genre: "rock/blues", key: "E", mode: "minor", descriptors: ["intense"] }, path);
    assert.equal(rock.total, 1);
    assert.equal(rock.loops[0].name, "Rock Riff");
    assert.equal(rock.loops[0].id, "447908901393134645");
    const [effect] = searchLoops({ instrument: "Sound Effect" }, path).loops;
    assert.deepEqual([effect.tempo, effect.key], [null, null]);
    assert.throws(() => searchLoops({ key: "H" }, path), /Unknown key/);
    await assert.rejects(exportLoops(["3"], join(dir, "out"), path), /No installed loop/);
    await assert.rejects(exportLoops(["447908901393134645"], "relative", path), /absolute/);
  } finally {
    await rm(dir, { recursive: true });
  }
});
