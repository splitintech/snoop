// Replay the retained synthetic failures, independent of the original Mac paths.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { mkdtemp, readFile, writeFile, rm } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { checkStems } from "../packages/host/dist/transfers.js";
const inputs = {
  "synthetic-render-failure.zip": "47299ef769e63e89d91bd3568f9045643793f8ba302d82123a1f4e7d67325b58",
  "native-lmms-comparison.zip": "1653e4ea5e2f40633ffbb9b1db302e9140acc6884a532875ea3dceb46407c074",
};
if (process.argv.length !== 3) {
  console.error("Provide the directory containing the two original synthetic ZIP archives.");
  process.exitCode = 2;
} else {
  const root = await mkdtemp(join(tmpdir(), "snoop-replay-"));
  const path = (name) => join(root, name);
  try {
    for (const [name, digest] of Object.entries(inputs)) {
      const bytes = await readFile(join(process.argv[2], name));
      assert.equal(createHash("sha256").update(bytes).digest("hex"), digest, "Changed archive " + name);
      await writeFile(path(name), bytes, { flag: "wx" });
      execFileSync("/usr/bin/unzip", ["-qn", path(name), "*.wav", "-d", root]);
    }
    const attempts = [];
    for (const suffix of ["", "-attempt-2"]) {
      const check = await checkStems(
        path("mix" + suffix + ".wav"),
        [1, 2, 3, 4].map((i) => path("stem-" + i + suffix + ".wav")),
        [0, 1].map((i) => path("input-" + i + ".wav")),
      );
      assert.equal(check.verified, false);
      assert.equal(check.issue, "source-dropout");
      assert.ok(check.diagnostic.gaps.length && check.diagnostic.localized);
      attempts.push(check);
    }
    const independent = await checkStems(path("run-08.wav"), [path("run-02.wav")]);
    assert.equal(independent.verified, false);
    assert.equal(independent.diagnostic.firstFrame, 41984);
    assert.equal(independent.diagnostic.lastFrame, 42000);
    console.log(JSON.stringify({ inputs, attempts, independent }, null, 2));
  } finally {
    await rm(root, { recursive: true, force: true });
  }
}
