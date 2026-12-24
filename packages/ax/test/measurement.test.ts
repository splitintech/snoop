import { test } from "node:test";
import assert from "node:assert/strict";
import { verifyLevels, choosePopup, type AxNode } from "../src/index.js";
test("the output meter rejects a wrong process identity, idle noise, silence and transient clicks", () => {
  const good = { app: "gb", pid: 20, baselinePeak: 0, peak: 0.2, samples: 96000, aboveThreshold: 3500 };
  assert.equal(verifyLevels("gb", good), good);
  for (const invalid of [
    { app: "other" },
    { peak: 0 },
    { peak: NaN },
    { aboveThreshold: 55 },
    { baselinePeak: 0.3 },
    { samples: 1 },
  ])
    assert.throws(() => verifyLevels("gb", { ...good, ...invalid }));
});
test("popup selection follows newly opened menu items and rejects duplicates", async () => {
  const node = (role: string, path: number[], title: string): AxNode => ({ role, path, title, childCount: 0 });
  const button = node("AXPopUpButton", [0], "Instrument");
  for (const duplicate of [false, true]) {
    const nodes = [node("AXMenu", [1], ""), node("AXMenuItem", [1, 0], "Piano")],
      calls: string[] = [];
    const d = {
      read: async () => nodes,
      wait: async () => {},
      press: async (t: ReturnType<typeof import("../src/index.js").targetOf>) => {
        calls.push(t.expect!.title!);
        const n = calls.length + 1;
        nodes.push(node("AXMenu", [n], ""), node("AXMenuItem", [n, 0], n === 2 ? "Vendor" : "Piano"));
        if (duplicate && n === 3) nodes.push(node("AXMenuItem", [n, 1], "Piano"));
      },
    };
    const action = choosePopup(d, button, ["Vendor", "Piano"]);
    if (duplicate) await assert.rejects(action, /Expected one/);
    else await action;
    assert.deepEqual(calls, duplicate ? ["Instrument", "Vendor"] : ["Instrument", "Vendor", "Piano"]);
  }
});
