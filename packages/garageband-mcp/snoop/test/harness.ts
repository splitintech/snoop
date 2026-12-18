// Connects a test client to the server over the in-memory transport, with a fake GarageBand.
import { createGarageBandRegistry } from "../index.js";
import { TestClient } from "./client.js";
import { type FakeOptions, fakeGarageBand } from "./fake.js";

/** GarageBand with a saved project open. */
export const PROJECT = { documents: [{ name: "song.band", modified: false, path: "/Users/me/Music/GarageBand/song.band" }] };

export async function connect(options: FakeOptions & { env?: NodeJS.ProcessEnv } = {}) {
  const fake = await fakeGarageBand(options);
  const locked: string[] = [];
  let held = false;
  const lock = async <T>(task: () => Promise<T>): Promise<T> => {
    locked.push("lock");
    held = true;
    try {
      return await task();
    } finally {
      held = false;
    }
  };
  const registry = createGarageBandRegistry({ env: options.env ?? {}, context: fake.ctx, lock });
  const client = await TestClient.connect(registry.createServer());
  return { client, fake, registry, locked, isLocked: () => held };
}
