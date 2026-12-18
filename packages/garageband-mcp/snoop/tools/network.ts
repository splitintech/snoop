// gb.network (owner opt-in: SNOOP_ENABLE_GB_NETWORK): Freesound search and downloads from the web.
// Built on visualfart/garageband-mcp src/tools/import.ts at 832e59fbf7738a69da63c415b8bd77ba874f359f (MIT).
// Snoop sends the Freesound key in the Authorization header (upstream put it in the URL), never sends it
// to any other host, and downloads only over https into the output folder.
import { validateAddress } from "../gb/download.js";
import { extname } from "node:path";
import * as z from "zod/v4";
import { insideRoot } from "../config.js";
import type { Context } from "../context.js";
import { saveNew } from "../gb/files.js";
import { defineTool, type ToolDefinition } from "../registry.js";

export const FREESOUND = "https://freesound.org/apiv2";
const AUDIO_MAX_BYTES = 30 * 1024 * 1024;
const MIDI_MAX_BYTES = 5 * 1024 * 1024;
const DOWNLOADABLE = new Set([".mid", ".midi", ".wav", ".aif", ".aiff", ".mp3", ".m4a", ".caf", ".flac", ".png", ".jpg", ".jpeg"]);

export function networkTools(ctx: Context): ToolDefinition[] {
  const key = () => {
    const token = ctx.env.FREESOUND_API_KEY;
    if (!token) throw new Error("FREESOUND_API_KEY is not set. Get a free key at https://freesound.org/apiv2/apply and add it to this server's environment.");
    return token;
  };
  const get = async (url: string, headers: Record<string, string> = {}) => {
    if (!url.startsWith("https://")) throw new Error("Only https:// addresses are downloaded.");
    validateAddress(url);
    const res = await ctx.fetch(url, { headers, redirect: "error", signal: AbortSignal.timeout(30_000) });
    if (res.url && !res.url.startsWith("https://")) throw new Error(`${url} redirected away from https.`);
    if (!res.ok) throw new Error(`The download failed: HTTP ${res.status} from ${new URL(url).host}.`);
    return res;
  };
  const bytes = async (res: Response, max: number) => {
    const length = Number(res.headers.get("content-length") ?? 0);
    if (length > max) throw new Error(`The file is ${(length / 1e6).toFixed(1)} MB, over the ${max / 1e6} MB limit.`);
    const data = new Uint8Array(await res.arrayBuffer());
    if (data.length > max) throw new Error(`The file is ${(data.length / 1e6).toFixed(1)} MB, over the ${max / 1e6} MB limit.`);
    return data;
  };

  return [
    defineTool({
      name: "gb_search_freesound",
      description:
        "Search Freesound.org, the open library of Creative Commons sounds (drum hits, loops, effects, field recordings). Needs a free API key " +
        "in FREESOUND_API_KEY. License cc0 (the default) needs no credit; attribution sounds must credit their author.",
      input: z.object({
        query: z.string().min(2),
        license: z.enum(["cc0", "attribution", "any"]).default("cc0"),
        maxResults: z.number().int().min(1).max(30).default(10),
      }),
      risk: "read",
      handler: async ({ query, license, maxResults }) => {
        const params = new URLSearchParams({ query, fields: "id,name,duration,license,username", page_size: String(maxResults) });
        if (license === "cc0") params.set("filter", 'license:"Creative Commons 0"');
        if (license === "attribution") params.set("filter", 'license:"Attribution"');
        const res = await get(`${FREESOUND}/search/text/?${params}`, { Authorization: `Token ${key()}` });
        const data = (await res.json()) as { count: number; results: { id: number; name: string; duration: number; license: string; username: string }[] };
        return { total: data.count, results: data.results, next: "Download one with gb_download_sample {id}." };
      },
    }),

    defineTool({
      name: "gb_download_sample",
      description:
        "Download into the output folder: a Freesound sound by id (its high-quality MP3 preview, into samples/, with its license and the credit " +
        "it needs), or a MIDI, audio or tab image file from an https address (into downloads/). Never overwrites. Drag audio into GarageBand's tracks " +
        "area to use it; open MIDI with gb_open_midi_as_new_project or read it with gb_midi_info.",
      input: z.object({
        id: z.number().int().min(1).optional().describe("A Freesound sound id from gb_search_freesound"),
        url: z.string().optional().describe("Instead of id: an https address of a .mid, audio or tab image file from an open-licensed source"),
      }),
      risk: "draft",
      handler: async ({ id, url }) => {
        if (!id === !url) throw new Error("Give a Freesound id or a url.");
        if (id) {
          const info = (await (await get(`${FREESOUND}/sounds/${id}/?fields=id,name,previews,license,username`, { Authorization: `Token ${key()}` })).json()) as {
            name: string;
            previews: Record<string, string>;
            license: string;
            username: string;
          };
          const preview = info.previews["preview-hq-mp3"] ?? Object.values(info.previews)[0];
          if (!preview) throw new Error(`Freesound sound ${id} has no preview to download.`);
          const data = await bytes(await get(preview), AUDIO_MAX_BYTES);
          const saved = await saveNew(insideRoot(ctx.root, "samples"), `${id}-${info.name.replace(/\.[a-z0-9]+$/i, "")}`, ".mp3", data);
          const credit = /attribution/i.test(info.license) ? `"${info.name}" by ${info.username} (freesound.org)` : null;
          return { saved, bytes: data.length, license: info.license, author: info.username, credit };
        }
        let address: URL;
        try {
          address = new URL(url!);
        } catch {
          throw new Error(`Not an address: ${url}`);
        }
        const ext = extname(address.pathname).toLowerCase();
        if (!DOWNLOADABLE.has(ext)) throw new Error(`Only MIDI and audio files or tab images are downloaded (${[...DOWNLOADABLE].join(" ")}).`);
        const data = await bytes(await get(address.href), ext === ".mid" || ext === ".midi" ? MIDI_MAX_BYTES : AUDIO_MAX_BYTES);
        const name = decodeURIComponent(address.pathname.split("/").pop() ?? "").slice(0, -ext.length) || "download";
        return { saved: await saveNew(insideRoot(ctx.root, "downloads"), name, ext, data), bytes: data.length, from: address.host };
      },
    }),
  ];
}
