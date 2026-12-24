// gb.network: Freesound and https downloads, against a fake fetch. The key travels in a header and
// only to Freesound; files land in the output folder and never overwrite one.
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { connect } from "./harness.js";

const ON = { SNOOP_ENABLE_GB_NETWORK: "1", FREESOUND_API_KEY: "test-key" };
const json = (body: unknown) => new Response(JSON.stringify(body), { headers: { "content-type": "application/json" } });

function freesound(url: string): Response {
  if (url.includes("/search/text/")) return json({ count: 1, results: [{ id: 7, name: "kick.wav", duration: 0.4, license: "Creative Commons 0", username: "someone" }] });
  if (url.includes("/sounds/7/")) return json({ name: "kick.wav", previews: { "preview-hq-mp3": "https://cdn.freesound.org/previews/7-hq.mp3" }, license: "Attribution 4.0", username: "someone" });
  if (url.endsWith("7-hq.mp3")) return new Response(new Uint8Array([1, 2, 3]));
  return new Response("not found", { status: 404 });
}

test("the Freesound key goes in the Authorization header, never in the address", async () => {
  const { client, fake } = await connect({ env: ON, fetch: freesound });
  const result = await client.call<{ total: number; results: { id: number }[] }>("gb_search_freesound", { query: "kick drum" });
  assert.deepEqual([result.total, result.results[0]?.id], [1, 7]);
  const [call] = fake.fetches;
  assert.equal(call?.headers.authorization, "Token test-key");
  assert.ok(!call?.url.includes("test-key"));
  assert.match(call!.url, /license%3A%22Creative\+Commons\+0%22/);
  await client.close();
});

test("a Freesound download saves the preview into samples/ with the credit it needs, sending the key only to Freesound", async () => {
  const { client, fake } = await connect({ env: ON, fetch: freesound });
  const result = await client.call<{ saved: string; credit: string; bytes: number }>("gb_download_sample", { id: 7 });
  assert.equal(dirname(result.saved), join(fake.root, "samples"));
  assert.deepEqual([...(await readFile(result.saved))], [1, 2, 3]);
  assert.equal(result.credit, '"kick.wav" by someone (freesound.org)');
  const preview = fake.fetches.find((f) => f.url.includes("cdn.freesound.org"));
  assert.equal(preview?.headers.authorization, undefined, "the key stays with Freesound's API");
  const again = await client.call<{ saved: string }>("gb_download_sample", { id: 7 });
  assert.notEqual(again.saved, result.saved, "never overwrites");
  await client.close();
});

test("without a key the Freesound tools say how to get one", async () => {
  const { client } = await connect({ env: { SNOOP_ENABLE_GB_NETWORK: "1" }, fetch: freesound });
  assert.match(await client.fail("gb_search_freesound", { query: "kick" }), /FREESOUND_API_KEY is not set/);
  await client.close();
});

test("downloads by address take only https MIDI and audio files, within the size limits", async () => {
  const big = new Uint8Array(6 * 1024 * 1024);
  const { client, fake } = await connect({
    env: ON,
    fetch: (url) => (url.endsWith("big.mid") ? new Response(big) : new Response(new Uint8Array([0x4d, 0x54, 0x68, 0x64]))),
  });
  const saved = await client.call<{ saved: string; from: string }>("gb_download_sample", { url: "https://www.mutopiaproject.org/ftp/Bach/prelude.mid" });
  assert.equal(saved.saved, join(fake.root, "downloads", "prelude.mid"));
  assert.equal(saved.from, "www.mutopiaproject.org");
  assert.match(await client.fail("gb_download_sample", { url: "http://example.org/a.mid" }), /Only https/);
  assert.match(await client.fail("gb_download_sample", { url: "https://example.org/a.exe" }), /Only MIDI and audio/);
  assert.match(await client.fail("gb_download_sample", { url: "https://example.org/big.mid" }), /over the 5.24288 MB limit/);
  assert.match(await client.fail("gb_download_sample", {}), /Freesound id or a url/);
  await client.close();
});

test("the network opt-in allows a public tab image and refuses private addresses, credentials and ports before fetching",async t=>{
  const {client,fake}=await connect({env:ON,fetch:()=>new Response(new Uint8Array([137,80,78,71]))});
  t.after(()=>client.close());
  const result=await client.call<{saved:string}>("gb_download_sample",{url:"https://example.org/guitar.png"});
  assert.equal(result.saved,join(fake.root,"downloads","guitar.png"));
  for(const target of ["127.0.0.1","2130706433","169.254.169.254","10.1.1.1","192.168.1.3","[::1]","host.local","name@example.org","example.org:444"]){
    assert.match(await client.fail("gb_download_sample",{url:"https://"+target+"/guitar.png"}),/public/);
  }
  assert.equal(fake.fetches.length,1);
});
