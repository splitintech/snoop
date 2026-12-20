import assert from "node:assert/strict";
import { test } from "node:test";
import type { AxNode } from "@snoop/ax";
import { connect, PROJECT } from "./harness.js";

const selection = { project: "song.band", projectPath: PROJECT.documents[0]!.path, track: 1, trackName: "Drums" };
const node = (role: string, path: number[], title: string): AxNode => ({ role, path, title, childCount: 0 });
const move = {
  ...selection,
  editorPath: [0],
  notePath: [0, 1],
  expectedNote: "C4",
  from: { x: 60, y: 70 },
  to: { x: 90, y: 60 },
};

test("one existing piano-roll note moves with revalidation, bounded geometry and readback", async (t) => {
  const editor = {
    ...node("AXGroup", [0], "Piano Roll"),
    position: { x: 20, y: 20 },
    size: { width: 300, height: 100 },
  };
  const note = { ...node("AXButton", [0, 1], "C4"), position: { x: 50, y: 65 }, size: { width: 20, height: 10 } };
  let drags = 0;
  const { client, fake } = await connect({
    state: { ...PROJECT, nodes: [editor, note] },
    ax: {
      drag: async (from, to) => {
        drags++;
        assert.deepEqual(from, move.from);
        assert.deepEqual(to, move.to);
        note.position = { x: 80, y: 55 };
        note.title = "C#4";
      },
    },
  });
  t.after(() => client.close());
  assert.match(await client.fail("gb_move_piano_note", { ...move, track: 2 }), /track changed/);
  assert.match(await client.fail("gb_move_piano_note", { ...move, to: { x: 1, y: 1 } }), /visible Piano Roll/);
  fake.state.nodes.push(node("AXSheet", [2], "Save"));
  assert.match(await client.fail("gb_move_piano_note", move), /dialog/);
  fake.state.nodes.pop();
  const moved = await client.call<{ positionVerified: boolean }>("gb_move_piano_note", move);
  assert.equal(moved.positionVerified, true);
  await client.fail("gb_move_piano_note", move);
  assert.equal(drags, 1);
});

test("a drag without a matching destination returns uncertain and is never replayed", async (t) => {
  const editor = {
    ...node("AXGroup", [0], "Piano Roll"),
    position: { x: 20, y: 20 },
    size: { width: 300, height: 100 },
  };
  const note = { ...node("AXButton", [0, 1], "C4"), position: { x: 50, y: 65 }, size: { width: 20, height: 10 } };
  const { client, fake } = await connect({ state: { ...PROJECT, nodes: [editor, note] } });
  t.after(() => client.close());
  assert.match(await client.fail("gb_move_piano_note", move), /Uncertain/);
  assert.equal(fake.axCalls.filter((c) => c.name === "drag").length, 1);
});

test("Audio Unit replacement follows the registered menu, verifies the slot and meters only the requested audition", async (t) => {
  const slot = { ...node("AXPopUpButton", [0], "Instrument"), value: "Piano" };
  const nodes: AxNode[] = [slot],
    menu = ["AU Instruments", "Example", "Soft Keys"];
  const unit = { ...selection, slotPath: [0], manufacturer: "Example", instrument: "Soft Keys" };
  const { client, fake } = await connect({
    state: { ...PROJECT, nodes },
    ax: {
      audioUnits: async () => [
        { manufacturer: "Example", name: "Soft Keys", kind: "instrument", type: "aumu", subtype: "test", code: "unit" },
      ],
      press: async (_app, { path }) => {
        const item = menu.shift();
        if (item) nodes.push(node("AXMenu", [nodes.length], ""), node("AXMenuItem", [nodes.length, 1], item));
        else {
          slot.value = unit.instrument;
          nodes.splice(1);
        }
        return { path };
      },
      measurePlayback: async (app, start) => {
        await start();
        return { app, pid: 1, samples: 20000, peak: 0.15, baselinePeak: 0, aboveThreshold: 2100 };
      },
    },
  });
  t.after(() => client.close());
  assert.match(await client.fail("gb_insert_audio_unit", { ...unit, expectedSlot: "Bass" }), /slot changed/);
  assert.match(
    await client.fail("gb_insert_audio_unit", { ...unit, expectedSlot: "Piano", instrument: "Unknown" }),
    /registered/,
  );
  await client.fail("gb_audition_audio_unit", unit);
  assert.equal(fake.sent.length, 0);
  await client.call("gb_insert_audio_unit", { ...unit, expectedSlot: "Piano" });
  assert.equal(slot.value, "Soft Keys");
  await client.call("gb_audition_audio_unit", unit);
  assert.ok(fake.sent.some((e) => e.bytes[0] === 144 && e.bytes[1] === 60 && e.bytes[2] === 40));
  assert.ok(fake.sent.some((e) => e.bytes[0] === 128 && e.bytes[1] === 60));
  assert.equal(menu.length, 0);
});

test("pitch and timing verification rejects stale inputs and a geometrically correct move to the wrong beat", async (t) => {
  const editor = {
    ...node("AXGroup", [0], "Piano Roll"),
    position: { x: 20, y: 20 },
    size: { width: 300, height: 100 },
  };
  const note = {
    ...node("AXButton", [0, 1], "C4"),
    description: "Position 1:1:000",
    position: { x: 50, y: 65 },
    size: { width: 20, height: 10 },
  };
  let drags = 0;
  const { client } = await connect({
    state: { ...PROJECT, nodes: [editor, note] },
    ax: {
      drag: async () => {
        drags++;
        note.position = { x: 80, y: 55 };
        note.title = "C#4";
        note.description = "Position 1:2:000";
      },
    },
  });
  t.after(() => client.close());
  const musical = { before: { pitch: "C4", position: "1:1:000" }, after: { pitch: "C#4", position: "1:2:000" } };
  const args = { ...move, musical };
  assert.match(
    await client.fail("gb_move_piano_note", {
      ...move,
      musical: { ...musical, before: { ...musical.before, pitch: "D4" } },
    }),
    /initial pitch/,
  );
  assert.equal(drags, 0);
  assert.match(
    await client.fail("gb_move_piano_note", {
      ...move,
      musical: { ...musical, after: { ...musical.after, position: "1:3:000" } },
    }),
    /Uncertain/,
  );
  assert.equal(drags, 1);
  note.position = { x: 50, y: 65 };
  note.title = "C4";
  note.description = "Position 1:1:000";
  const result = await client.call<{ musicalVerified: boolean }>("gb_move_piano_note", args);
  assert.equal(result.musicalVerified, true);
});

test("a matching slot cannot disambiguate duplicate Audio Unit names", async (t) => {
  const { client, fake } = await connect({
    state: PROJECT,
    ax: {
      audioUnits: async () =>
        ["One", "Two"].map((manufacturer) => ({
          name: "Keys",
          manufacturer,
          kind: "instrument" as const,
          type: "aumu",
          subtype: "test",
          code: "unit",
        })),
    },
  });
  t.after(() => client.close());
  assert.match(
    await client.fail("gb_audition_audio_unit", {
      ...selection,
      slotPath: [0],
      manufacturer: "One",
      instrument: "Keys",
    }),
    /registered/,
  );
  assert.equal(fake.sent.length, 0);
});
