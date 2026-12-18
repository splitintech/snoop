// This explicit test is the only qualification mode that writes to Keychain.
// The host uses a new database and account IDs, and a loopback-only fixture.
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { mkdtemp, readFile, realpath, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Entry } from "@napi-rs/keyring";
import { digest } from "@splitin/spiderman-core";
import { createHost } from "@snoop/host";
import { credentials } from "@snoop/models";
import { fakeProvider } from "../tests/fixtures/model-api.mjs";

export async function roundTrip(open, provider, key) {
  const first = await open();
  try {
    const profile = await first.models.handle("POST", "/v1/models", {
      id: "temporary",
      provider: "custom",
      protocol: "openai",
      baseUrl: provider.baseUrl,
      model: "fixture",
      apiKey: key,
    });
    assert.ok(profile.mode === "tools" && profile.hasKey);
    assert.ok(!JSON.stringify(profile).includes(key));
  } finally {
    await first.close();
  }
  provider.log.length = 0;
  const second = await open();
  try {
    const restored = await second.models.handle("GET", "/v1/models");
    assert.ok(restored.profiles.length === 1 && restored.profiles[0].hasKey && restored.active === "temporary");
    assert.ok(!JSON.stringify(restored).includes(key));
    const checked = await second.models.handle("POST", "/v1/models/temporary/probe", {});
    assert.ok(checked.mode === "tools" && provider.log.length > 0);
    assert.ok(
      provider.log.every((r) => r.headers.authorization === "Bearer " + key),
      "Credential did not survive restart",
    );
    await second.models.handle("DELETE", "/v1/models/temporary", {});
  } finally {
    await second.close();
  }
  const third = await open();
  try {
    const empty = await third.models.handle("GET", "/v1/models");
    assert.equal(empty.active, null);
    assert.deepEqual(empty.profiles, []);
  } finally {
    await third.close();
  }
}

async function qualify() {
  assert.equal(process.platform, "darwin");
  const root = await realpath(await mkdtemp(join(tmpdir(), "snoop-keychain-")));
  const env = { SNOOP_STATE_DIR: root, SNOOP_SONGS_DIR: join(root, "songs") };
  const master = new Entry("net.splitin.spiderman", "snoop-" + digest(root).slice(0, 16));
  const keys = credentials(false);
  const key = randomBytes(32).toString("hex");
  let modelId,
    provider,
    started = false;
  const clearModel = () => {
    if (!modelId) return;
    const stored = keys.get(modelId);
    if (stored !== null) {
      assert.ok(stored === key, "Refusing to delete an unexpected credential");
      keys.delete(modelId);
    }
    assert.ok(keys.get(modelId) === null);
  };
  const open = () =>
    createHost({
      ports: [],
      env,
      ephemeral: false,
      modelKeys: {
        set(id, value) {
          assert.ok(!modelId && keys.get(id) === null && value === key, "Expected one new disposable model credential");
          modelId = id;
          keys.set(id, value);
        },
        get(id) {
          assert.equal(id, modelId);
          return keys.get(id);
        },
        delete(id) {
          assert.equal(id, modelId);
          clearModel();
        },
      },
    });
  try {
    assert.ok(master.getPassword() === null, "Temporary account already present");
    provider = await fakeProvider();
    started = true;
    await roundTrip(open, provider, key);
    assert.ok(modelId && keys.get(modelId) === null);
    const vaultKey = master.getPassword();
    assert.ok(vaultKey && /^[0-9a-f]{64}$/.test(vaultKey));
    const db = await readFile(join(root, "host.sqlite"));
    assert.ok(!db.includes(key) && !db.includes(vaultKey), "A credential appeared in the database");
  } finally {
    try {
      await provider?.close();
    } finally {
      try {
        clearModel();
      } finally {
        if (started && master.getPassword() !== null) {
          master.deleteCredential();
          assert.ok(master.getPassword() === null);
        }
        await rm(root, { recursive: true, force: true });
      }
    }
  }
  console.log(
    JSON.stringify({ kind: "disposable-keychain", hostRestarts: 2, authenticatedLoopback: true, removed: true }),
  );
}
if (import.meta.main) await qualify();
