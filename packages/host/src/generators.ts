import { setTimeout as wait } from "node:timers/promises";
import { z } from "zod";
import { availableParallelism, totalmem, freemem, tmpdir } from "node:os";
import { statfsSync } from "node:fs";
import { createHash } from "node:crypto";
import { probeEngine, invokeSuno, type EngineCheck } from "./music-readiness.js";

export const providers = [
  "ace-step",
  "lyria-4",
  "yue2",
  "heartmula",
  "diffrhythm2",
  "musicgen",
  "elevenlabs",
  "stable-audio",
  "suno",
  "udio",
] as const;
export const provider = z.enum(providers);
export type Provider = z.infer<typeof provider>;
export const cloud = new Set<Provider>(["lyria-4", "elevenlabs", "stable-audio", "suno"]);
export const settings = z.strictObject({
  provider,
  endpoint: z.string().max(300).optional(),
  apiKey: z
    .string()
    .regex(/^[\x21-\x7e]{1,4096}$/)
    .optional(),
  reviewedTerms: z.boolean().optional(),
  sunoTool: z
    .string()
    .regex(/^[a-z0-9_-]{1,100}$/i)
    .optional(),
  maxCents: z.int().min(0).max(100000).default(0),
  // Owner's conservative upper bound for a single provider request, checked before dispatch.
  requestCents: z.int().min(0).max(100000).default(0),
});
export type Settings = z.infer<typeof settings>;
export const selection = z.strictObject({
  id: z.uuid(),
  start: z.number().min(0).max(600).default(0),
  end: z.number().positive().max(600).optional(),
});
export const generation = z.strictObject({
  provider,
  requestId: z.uuid(),
  repeatOf: z.uuid().optional(),
  genre: z.string().trim().min(1).max(100).optional(),
  mood: z.string().trim().min(1).max(100).optional(),
  prompt: z.string().trim().min(1).max(2000),
  lyrics: z.string().trim().max(2000).optional(),
  seconds: z.int().min(10).max(300),
  bpm: z.int().min(30).max(300).optional(),
  key: z.string().max(24).optional(),
  instrumentalReference: z.boolean().optional(),
  reference: selection.extend({ sha256: z.string().regex(/^[0-9a-f]{64}$/) }).optional(),
  destination: z.string().max(300),
  costLimitCents: z.int().min(0).max(100000),
});
export type Generation = z.infer<typeof generation>;
const endpoints: Partial<Record<Provider, string>> = {
  "lyria-4": "https://generativelanguage.googleapis.com",
  elevenlabs: "https://api.elevenlabs.io",
  "stable-audio": "https://api.stability.ai",
  suno: "https://api.suno.com",
  udio: "https://www.udio.com",
};
export function origin(p: Provider, url?: string) {
  const fixed = endpoints[p];
  if (fixed) {
    if (url && url !== fixed) throw Error("Provider endpoint is fixed");
    return fixed;
  }
  if (!url && p !== "ace-step") return "";
  const u = new URL(url || "http://127.0.0.1:8001");
  if (
    u.href !== u.origin + "/" ||
    u.username ||
    u.password ||
    !(u.protocol === "https:" || (u.protocol === "http:" && ["127.0.0.1", "[::1]", "localhost"].includes(u.hostname)))
  )
    throw Error("Use the approved GPU HTTPS origin or an HTTP loopback port");
  return u.origin;
}
export function localResources() {
  const disk = statfsSync(tmpdir());
  const acceleration = process.platform === "darwin" && process.arch === "arm64" ? "Apple silicon" : "unknown";
  return {
    arch: process.arch,
    memoryGiB: Math.floor(totalmem() / 2 ** 30),
    cpu: availableParallelism(),
    availableMemoryMiB: Math.floor(freemem() / 2 ** 20),
    availableStorageMiB: Math.floor((disk.bavail * disk.bsize) / 2 ** 20),
    acceleration,
  };
}
export function capabilities(p: Provider, c?: Settings) {
  const endpoint = origin(p, c?.endpoint),
    mode =
      p === "udio"
        ? "guided"
        : p === "suno"
          ? "connector"
          : cloud.has(p)
            ? "cloud"
            : endpoint.startsWith("http:")
              ? "local"
              : "private GPU";
  const configured =
    !!c &&
    !!endpoint &&
    (mode === "local" || !!c.apiKey) &&
    c.provider === p &&
    c.requestCents <= c.maxCents &&
    (!cloud.has(p) || !!c.requestCents);
  return {
    provider: p,
    mode,
    destination: endpoint,
    configured: configured && p !== "udio",
    reviewedTerms: c?.reviewedTerms === true,
    ...(p === "suno" ? { sunoTool: c?.sunoTool } : {}),
    verified: false,
    requestCents: c?.requestCents ?? 0,
    maxCents: c?.maxCents ?? 0,
    reference: ["lyria-4", "ace-step"].includes(p),
    lyrics: !["musicgen", "stable-audio", "udio"].includes(p),
    minSeconds: p === "lyria-4" ? 45 : 10,
    maxSeconds: p === "musicgen" ? 30 : 300,
    ...(p === "suno" ? { connector: endpoint + "/mcp" } : {}),
    ...(p === "udio" ? { handoff: "Open Udio in your browser. No public API or automatic audio retrieval." } : {}),
    ...(mode === "local" ? { hardware: localResources() } : {}),
  };
}
export function authorize(q: Generation, c: Settings) {
  const cap = capabilities(c.provider, c);
  if (c.provider !== q.provider || !cap.configured || cap.destination !== q.destination)
    throw Error("Configure and review this exact destination first");
  if (
    q.seconds < cap.minSeconds ||
    q.seconds > cap.maxSeconds ||
    (q.lyrics && !cap.lyrics) ||
    (q.reference && !cap.reference)
  )
    throw Error("Unsupported lyrics, duration or audio reference");
  if (q.costLimitCents < c.requestCents || q.costLimitCents > c.maxCents)
    throw Error("Outside the owner-approved cost limit");
}
async function read(r: Response, limit = 90 * 1024 * 1024) {
  if (!r.ok || !r.body) throw Error("Provider response " + r.status);
  const chunks = [];
  let bytes = 0;
  for await (const b of r.body) {
    bytes += b.length;
    if (bytes > limit) throw Error("Oversized music response");
    chunks.push(b);
  }
  return Buffer.concat(chunks);
}
export interface Progress {
  stage: "submitting" | "processing" | "downloading" | "validating" | "submitted";
  percent?: number;
  usage?: { tokens?: number; billedCents?: number; characters?: number };
  referenceId?: string;
  cancelConfirmed?: boolean;
}
// Query an existing task at its configured origin. This path never submits a generation or follows a redirect.
export async function existingResult(c: Settings, id: string, signal: AbortSignal, request = fetch) {
  z.string().regex(/^[\w-]{1,128}$/).parse(id);
  const url = origin(c.provider, c.endpoint);
  const headers: Record<string, string> = c.apiKey ? { authorization: "Bearer " + c.apiKey } : {};
  const send = (path: string, init: RequestInit = {}) =>
    request(url + path, { ...init, headers: { ...headers, ...init.headers }, signal, redirect: "error" });
  if (c.provider === "stable-audio") {
    const result = await send("/v2beta/audio/results/" + id, { headers: { Accept: "audio/*" } });
    if (result.status === 202) { await result.body?.cancel(); return { state: "processing" as const }; }
    const reason = result.headers.get("finish-reason");
    if (reason && reason !== "SUCCESS") throw Error("No approved audio in the provider response");
    return { state: "complete" as const, data: await read(result) };
  }
  if (c.provider !== "ace-step") throw Error("Inspect this request in the provider account.");
  const response = await send("/query_result", { method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({ task_id_list: [id] }) });
  const rows = JSON.parse((await read(response, 1024 * 1024)).toString()).data;
  const task = z.array(z.object({ task_id: z.string(), status: z.number(), progress: z.number().optional(),
    result: z.string().nullish() })).parse(rows).find((row) => row.task_id === id);
  if (!task) throw Error("Provider has no matching task. Review its account history.");
  if (task.status === 2) return { state: "failed" as const };
  if (task.status !== 1) return { state: "processing" as const, percent: task.progress };
  const file = JSON.parse(task.result ?? "null")?.[0]?.file;
  if (typeof file !== "string" || !file.startsWith("/v1/audio?path=")) throw Error("Unexpected worker download location");
  return { state: "complete" as const, data: await read(await send(file)) };
}
export async function verifyEngine(c: Settings, signal: AbortSignal, request = fetch) {
  const cap = capabilities(c.provider, c);
  if (!cap.configured) throw Error("Configure this engine first");
  return probeEngine(c, cap.destination, signal, request);
}
export async function generate(
  q: Generation,
  c: Settings,
  signal: AbortSignal,
  reference?: Buffer,
  request = fetch,
  update: (event: Progress) => void | Promise<void> = () => {},
  check?: EngineCheck,
  pause = wait,
) {
  authorize(q, c);
  if (
    !!reference !== !!q.reference ||
    (reference && q.reference?.sha256 !== createHash("sha256").update(reference).digest("hex"))
  )
    throw Error("Reference bytes differ from the reviewed selection");
  signal.throwIfAborted();
  update({ stage: "submitting" });
  const url = origin(q.provider, c.endpoint),
    key = c.apiKey;
  const headers: Record<string, string> = key ? { authorization: "Bearer " + key } : {};
  const send = (path: string, options: RequestInit) => request(url + path, { ...options, redirect: "error", signal });
  const post = (path: string, body: unknown, h = headers) =>
    send(path, { method: "POST", headers: { ...h, "content-type": "application/json" }, body: JSON.stringify(body) });
  const json = async (response: Response, max = 1024 * 1024) => JSON.parse((await read(response, max)).toString());
  const prompt = [q.prompt, q.genre, q.mood, q.bpm && q.bpm + " BPM", q.key].filter(Boolean).join(". ");
  const description =
    prompt + "\n" + q.seconds + " seconds.\n" + (q.lyrics ? "Lyrics:\n" + q.lyrics : "Instrumental only.");
  if (q.provider === "lyria-4") {
    const parts: unknown[] = [{ text: description }];
    if (reference) parts.push({ inlineData: { mimeType: "audio/wav", data: reference.toString("base64") } });
    const result = await json(
      await post(
        "/v1beta/models/lyria-4:generateContent",
        { contents: [{ role: "user", parts }] },
        { "x-goog-api-key": key! },
      ),
      96 * 1024 * 1024,
    );
    const outputs = z
      .array(z.object({ inlineData: z.object({ mimeType: z.string(), data: z.string() }).optional() }))
      .parse(result.candidates?.[0]?.content?.parts);
    const audio = outputs.find((p) => p.inlineData?.mimeType.startsWith("audio/"))?.inlineData;
    if (!audio) throw Error("Lyria returned no audio");
    const tokens = z.int().nonnegative().safeParse(result.usageMetadata?.totalTokenCount);
    update({ stage: "downloading", ...(tokens.success && { usage: { tokens: tokens.data } }) });
    return Buffer.from(audio.data, "base64");
  }
  if (q.provider === "elevenlabs") {
    const response = await post(
      "/v1/music",
      { prompt: description, music_length_ms: q.seconds * 1000, force_instrumental: !q.lyrics },
      { "xi-api-key": key! },
    );
    const used = response.headers.get("character-cost");
    update({ stage: "downloading", ...(used && /^\d{1,10}$/.test(used) && { usage: { characters: Number(used) } }) });
    return read(response);
  }
  if (q.provider === "stable-audio") {
    const form = new FormData();
    form.set("prompt", prompt);
    form.set("duration", String(q.seconds));
    form.set("output_format", "wav");
    const h = { ...headers, Accept: "audio/*" };
    const id = z
      .string()
      .max(128)
      .regex(/^[\w-]+$/)
      .parse(
        (await json(await send("/v2beta/audio/stable-audio/text-to-audio", { method: "POST", headers: h, body: form })))
          .id,
      );
    await update({ stage: "processing", referenceId: id });
    for (;;) {
      await pause(10000, undefined, { signal });
      const result = await existingResult(c, id, signal, request);
      if (result.state === "complete") { await update({ stage: "downloading" }); return result.data; }
    }
  }
  if (q.provider === "ace-step") {
    const body = {
      prompt,
      lyrics: q.lyrics || "[Instrumental]",
      instrumental: !q.lyrics,
      audio_duration: q.seconds,
      audio_format: "wav",
      ...(check?.runtime && { model: check.runtime }),
      batch_size: 1,
      ...(q.bpm && { bpm: q.bpm }),
      ...(q.key && { key_scale: q.key }),
    };
    let response: Response;
    if (reference) {
      const form = new FormData();
      for (const [k, v] of Object.entries(body)) form.set(k, String(v));
      form.set("reference_audio", new Blob([new Uint8Array(reference)], { type: "audio/wav" }), "excerpt.wav");
      response = await send("/release_task", { method: "POST", headers, body: form });
    } else response = await post("/release_task", body);
    const task = z
      .string()
      .min(1)
      .max(128)
      .parse((await json(response)).data?.task_id);
    await update({ stage: "processing", referenceId: z.string().regex(/^[\w-]{1,128}$/).parse(task) });
    for (;;) {
      await pause(1500, undefined, { signal });
      const result = await existingResult(c, task, signal, request);
      if (result.state === "failed") throw Error("ACE-Step task failed");
      if (result.state === "complete") return result.data;
      if (typeof result.percent === "number" && result.percent >= 0 && result.percent <= 100)
        await update({ stage: "processing", percent: result.percent });
    }
  }
  if (q.provider === "udio") throw Error("Use the guided handoff");
  if (q.provider === "suno") {
    const response = await invokeSuno(c, signal, request, description, check);
    if (response.audio) return response.audio;
    await update({ stage: "submitted", referenceId: response.id });
    return Buffer.alloc(0);
  }
  // Pinned worker protocol for owner-hosted model environments. No caller-selected executable or download URL.
  if (!check?.runtime || check.provider !== q.provider || check.destination !== url)
    throw Error("Verify the selected worker before dispatch");
  try {
    const input = {
      model: q.provider,
      runtime: check.runtime,
      version: check.version,
      prompt,
      seconds: q.seconds,
      requestId: q.requestId,
      costLimitCents: q.costLimitCents,
      ...(q.provider === "musicgen" ? { instrumental: true } : { lyrics: q.lyrics || "", instrumental: !q.lyrics }),
    };
    const response = await post("/v1/music", input);
    if (response.headers.get("x-snoop-request-id") !== q.requestId) throw Error("Worker did not identify this request");
    const cents = response.headers.get("x-snoop-billed-cents");
    update({
      stage: "downloading",
      ...(cents && /^\d{1,6}$/.test(cents) && { usage: { billedCents: Number(cents) } }),
    });
    return await read(response);
  } catch (error) {
    if (signal.aborted && check.cancellable) {
      await request(url + "/v1/music/" + q.requestId, {
        method: "DELETE",
        headers,
        redirect: "error",
        signal: AbortSignal.timeout(5000),
      })
        .then(async (res) => {
          await res.body?.cancel();
          if (res.ok && res.status !== 202 && res.headers.get("x-snoop-cancelled") === q.requestId)
            update({ stage: "processing", cancelConfirmed: true });
        })
        .catch(() => {});
    }
    throw error;
  }
}
