import { createHash, randomUUID } from "node:crypto";
import { chmod, mkdir, readdir, readFile, rename, stat, open, lstat } from "node:fs/promises";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { z } from "zod";
import { isSafeRelativePath, normalizeSong, parseSong, RelativePath, Sha256, Slug, type Song, type SongInput } from "./schema.js";

export const MANIFEST_SCHEMA = "snoop.manifest/1";
const RESERVED = new Set(["song.json", "manifest.json"]);
const REVISION_DIR = /^rev-(\d{3,})$/;

export const PartStateSchema = z.enum(["editable-midi", "committed-audio", "missing"]);
export type PartState = z.infer<typeof PartStateSchema>;

export const ManifestSchema = z.object({
  schema: z.literal(MANIFEST_SCHEMA),
  song: Slug,
  revision: z.number().int().min(1),
  parent: z.number().int().min(1).nullable(),
  createdAt: z.iso.datetime(),
  note: z.string().max(2000).optional(),
  files: z.array(z.object({ path: RelativePath, sha256: Sha256, bytes: z.number().int().min(0) })),
  parts: z.array(
    z.object({ id: Slug, state: PartStateSchema, file: RelativePath.optional(), detail: z.string().max(500).optional() }),
  ),
});
export type Manifest = z.infer<typeof ManifestSchema>;

export type RevisionFile = { path: string; data: Uint8Array | string };

export interface NewRevision {
  /** The songs folder, usually from resolveSongsDir(). */
  songsDir: string;
  song: SongInput | Song;
  /** Extra files such as parts/bass.mid or audio/bass.wav. song.json and manifest.json are written for you. */
  files?: RevisionFile[];
  /** Defaults to the latest existing revision, or none for the first. */
  parent?: number | null;
  /** Compare and append. Pass null to require a new song. */
  expectedLatest?: number | null;
  note?: string;
  /** Mark parts missing, for example a GarageBand track whose export failed. */
  missing?: Record<string, string>;
  now?: Date;
}

export interface Revision {
  songId: string;
  revision: number;
  dir: string;
  manifest: Manifest;
}

export class RevisionError extends Error {
  constructor(
    readonly code: "bad-path" | "not-found" | "invalid" | "song-mismatch",
    message: string,
  ) {
    super(message);
    this.name = "RevisionError";
  }
}

export const revisionName = (n: number) => `rev-${String(n).padStart(3, "0")}`;

const sha256 = (data: Uint8Array | string) => createHash("sha256").update(data).digest("hex");

/** The songs folder: an explicit value, then SNOOP_SONGS_DIR, then ~/Music/Snoop. A leading ~ is expanded. */
export function resolveSongsDir(value?: string, env: NodeJS.ProcessEnv = process.env): string {
  const raw = value ?? env.SNOOP_SONGS_DIR ?? "~/Music/Snoop";
  return raw === "~" ? homedir() : raw.startsWith("~/") ? join(homedir(), raw.slice(2)) : raw;
}

function songDir(songsDir: string, songId: string): string {
  if (!Slug.safeParse(songId).success) throw new RevisionError("bad-path", `"${songId}" is not a valid song id`);
  return join(songsDir, songId);
}

/** Revision numbers that exist for a song, oldest first. */
export async function listRevisions(songsDir: string, songId: string): Promise<number[]> {
  let names: string[];
  try {
    names = await readdir(songDir(songsDir, songId));
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return [];
    throw error;
  }
  return names
    .map((name) => REVISION_DIR.exec(name)?.[1])
    .filter((n): n is string => n !== undefined)
    .map(Number)
    .sort((a, b) => a - b);
}

export async function latestRevision(songsDir: string, songId: string): Promise<number | null> {
  const all = await listRevisions(songsDir, songId);
  return all.at(-1) ?? null;
}

function partStates(song: Song, files: Map<string, string>, missing: Record<string, string>): Manifest["parts"] {
  return song.parts.map((part) => {
    if (missing[part.id] !== undefined) return { id: part.id, state: "missing", detail: missing[part.id] };
    if (part.kind === "midi") {
      const file = `parts/${part.id}.mid`;
      return files.has(file) ? { id: part.id, state: "editable-midi", file } : { id: part.id, state: "editable-midi" };
    }
    const actual = files.get(part.file);
    if (actual === undefined) return { id: part.id, state: "missing", file: part.file, detail: "audio file is not in this revision" };
    if (actual !== part.sha256) return { id: part.id, state: "missing", file: part.file, detail: "audio file does not match the song's sha256" };
    return { id: part.id, state: "committed-audio", file: part.file };
  });
}

async function durable(path:string,data:string|Uint8Array,replace=false){
  const handle=await open(path,replace?"w":"wx",0o600)
  try{await handle.writeFile(data);await handle.sync()}finally{await handle.close()}
  const bytes=await readFile(path)
  if(bytes.length!==Buffer.byteLength(data)||sha256(bytes)!==sha256(data))throw Error("Staging verification failed")
}
async function flushDirectory(path:string){
  if(process.platform==="win32")return
  const handle=await open(path,"r")
  try{await handle.sync()}finally{await handle.close()}
}
/**
 * Writes a new revision. Existing revisions are never changed: the files are written to a
 * hidden folder, then renamed to the next free rev-NNN in one step. Files are made read-only.
 */
export async function createRevision(input: NewRevision): Promise<Revision> {
  const song = normalizeSong(parseSong(input.song));
  const base = songDir(input.songsDir, song.id);
  const extra = input.files ?? [];
  const seen = new Set<string>();
  for (const file of extra) {
    if (!isSafeRelativePath(file.path)) throw new RevisionError("bad-path", `"${file.path}" is not a safe relative path`);
    if (RESERVED.has(file.path)) throw new RevisionError("bad-path", `"${file.path}" is written by Snoop itself`);
    if (seen.has(file.path)) throw new RevisionError("bad-path", `"${file.path}" is listed twice`);
    seen.add(file.path);
  }
  for (const id of Object.keys(input.missing ?? {})) {
    if (!song.parts.some((part) => part.id === id)) throw new RevisionError("invalid", `missing names unknown part "${id}"`);
  }

  await mkdir(base, { recursive: true });
  const incoming = join(base, `.incoming-${process.pid}-${randomUUID()}`);
  await mkdir(incoming,{mode:0o700});
  try {
    const written: Manifest["files"] = [];
    const write = async (path: string, data: Uint8Array | string) => {
      await mkdir(dirname(join(incoming, path)), { recursive: true });
      await durable(join(incoming, path), data);
      await flushDirectory(dirname(join(incoming,path)))
      written.push({ path, sha256: sha256(data), bytes: typeof data === "string" ? Buffer.byteLength(data) : data.byteLength });
    };
    await write("song.json", JSON.stringify(song, null, 2) + "\n");
    for (const file of extra) await write(file.path, file.data);
    written.sort((a, b) => a.path.localeCompare(b.path));

    const hashes = new Map(written.map((file) => [file.path, file.sha256]));
    const parts = partStates(song, hashes, input.missing ?? {});
    const parent = input.parent !== undefined ? input.parent : await latestRevision(input.songsDir, song.id);

    for (let attempt = 0; attempt < 20; attempt++) {
      const latest = await latestRevision(input.songsDir, song.id);
      if (input.expectedLatest !== undefined && latest !== input.expectedLatest) {
        throw new RevisionError("invalid", "Stale revision. Inspect the latest song and plan again.");
      }
      const number = (latest ?? 0) + 1;
      const manifest: Manifest = {
        schema: MANIFEST_SCHEMA,
        song: song.id,
        revision: number,
        parent,
        createdAt: (input.now ?? new Date()).toISOString(),
        ...(input.note ? { note: input.note } : {}),
        files: written,
        parts,
      };
      await durable(join(incoming, "manifest.json"), JSON.stringify(ManifestSchema.parse(manifest), null, 2) + "\n",attempt>0);
      await flushDirectory(incoming)
      const dir = join(base, revisionName(number));
      try {
        if (await lstat(dir).catch((err: NodeJS.ErrnoException) => {
          if (err.code !== "ENOENT") throw err;
        })) continue;
        await rename(incoming, dir);
        await flushDirectory(base)
      } catch (error) {
        const code = (error as NodeJS.ErrnoException).code;
        if (code === "ENOTEMPTY" || code === "EEXIST") continue; // another writer took this number
        throw error;
      }
      for (const file of [...written.map((f) => f.path), "manifest.json"]) await chmod(join(dir, file), 0o444);
      return { songId: song.id, revision: number, dir, manifest };
    }
    throw new Error("Could not claim a revision number after 20 attempts");
  } catch (error) {
    await rename(incoming,join(base,".quarantine-"+randomUUID())).catch(()=>{})
    throw error;
  }
}

export async function readRevision(songsDir: string, songId: string, revision: number): Promise<Revision & { song: Song }> {
  const dir = join(songDir(songsDir, songId), revisionName(revision));
  let manifestText: string;
  try {
    manifestText = await readFile(join(dir, "manifest.json"), "utf8");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") throw new RevisionError("not-found", `${songId} has no ${revisionName(revision)}`);
    throw error;
  }
  const manifest = ManifestSchema.parse(JSON.parse(manifestText));
  const song = parseSong(JSON.parse(await readFile(join(dir, "song.json"), "utf8")));
  if (manifest.song !== songId || song.id !== songId || manifest.revision !== revision) {
    throw new RevisionError("song-mismatch", `${dir} does not belong to ${songId} ${revisionName(revision)}`);
  }
  return { songId, revision, dir, manifest, song };
}

async function walk(dir: string, prefix = ""): Promise<string[]> {
  const out: string[] = [];
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    const rel = prefix ? `${prefix}/${entry.name}` : entry.name;
    if (entry.isDirectory()) out.push(...(await walk(join(dir, entry.name), rel)));
    else out.push(rel);
  }
  return out;
}

/** Re-hashes every file in a revision. Reports changed, missing and unexpected files. */
export async function verifyRevision(songsDir: string, songId: string, revision: number): Promise<{ ok: boolean; problems: string[] }> {
  const problems: string[] = [];
  let info: Revision;
  try {
    info = await readRevision(songsDir, songId, revision);
  } catch (error) {
    return { ok: false, problems: [(error as Error).message] };
  }
  const listed = new Set(info.manifest.files.map((file) => file.path));
  for (const file of info.manifest.files) {
    const path = join(info.dir, file.path);
    try {
      const data = await readFile(path);
      if (sha256(data) !== file.sha256) problems.push(`${file.path} has changed since it was written`);
      else if ((await stat(path)).size !== file.bytes) problems.push(`${file.path} has the wrong size`);
    } catch {
      problems.push(`${file.path} is missing`);
    }
  }
  for (const path of await walk(info.dir)) {
    if (path !== "manifest.json" && !listed.has(path)) problems.push(`${path} is not listed in the manifest`);
  }
  return { ok: problems.length === 0, problems };
}
