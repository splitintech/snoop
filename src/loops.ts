import { execFile } from "node:child_process";
import { readdirSync } from "node:fs";
import { access, mkdir, readFile, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { isAbsolute, join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { safeName } from "./names.js";

const run = promisify(execFile);

const DATABASE_DIR = join(homedir(), "Music", "Audio Music Apps", "Databases");

/**
 * GarageBand's own index of the installed Apple Loops, opened read-only. Its version number
 * changes between GarageBand releases, so the newest one is used.
 */
export function findLoopDb(dir = DATABASE_DIR): string {
  if (process.env.GARAGEBAND_LOOP_DB) return process.env.GARAGEBAND_LOOP_DB;
  const version = (name: string) => Number(/^LoopsDatabaseV(\d+)\.db$/.exec(name)?.[1] ?? NaN);
  let names: string[] = [];
  try {
    names = readdirSync(dir);
  } catch {
    // reported below
  }
  const newest = names.filter((n) => !Number.isNaN(version(n))).sort((a, b) => version(b) - version(a))[0];
  if (!newest) throw new Error(`No Apple Loops database in ${dir}. Open GarageBand's Loop Browser once to create it.`);
  return join(dir, newest);
}

export const LICENSE_NOTE =
  "Apple Loops: royalty-free for use inside your own music, video or audio projects. " +
  "Do not distribute a loop on its own or repackage it as a sample, sound effect or music bed " +
  "(https://support.apple.com/en-us/102034).";

const NOTE_NAMES = ["C", "C#", "D", "D#", "E", "F", "F#", "G", "G#", "A", "A#", "B"];

export interface LoopQuery {
  text?: string;
  genre?: string;
  instrument?: string;
  subtype?: string;
  descriptors?: string[];
  tempoMin?: number;
  tempoMax?: number;
  key?: string;
  mode?: "major" | "minor";
  maxSeconds?: number;
  limit?: number;
}

export interface Loop {
  /** A 64-bit database id, too large for a JavaScript number */
  id: string;
  name: string;
  instrument: string;
  subtype: string;
  genre: string;
  descriptors: string[];
  seconds: number;
  /** null for sound effects and other loops without a musical grid */
  tempo: number | null;
  key: string | null;
  mode: string | null;
}

const SELECT = `
  select cast(l.id as text) as id, l.fileName, l.fileURL, l.tempo, l.key, l.keyType, l.numberOfBeats, l.lengthInSeconds,
         k.instrumentType, k.instrumentSubType, k.genre, k.descriptors
  from Loops l join LoopsKeywords k on k.loopId = l.id
  where l.isWebLoop = 0`;

type Row = Record<string, string | number | null>;

function toLoop(row: Row): Loop {
  const musical = row.instrumentType !== "Sound Effect" && Number(row.numberOfBeats) > 0;
  return {
    id: String(row.id),
    name: String(row.fileName).replace(/\.caf$/i, ""),
    instrument: String(row.instrumentType ?? ""),
    subtype: String(row.instrumentSubType ?? ""),
    genre: String(row.genre ?? ""),
    descriptors: String(row.descriptors ?? "").split(",").filter(Boolean),
    seconds: Math.round(Number(row.lengthInSeconds) * 100) / 100,
    tempo: musical && Number(row.tempo) > 0 ? Number(row.tempo) : null,
    key: musical && Number(row.key) > 0 ? NOTE_NAMES[Number(row.key) % 12] : null,
    mode: row.keyType === 1 ? "minor" : row.keyType === 2 ? "major" : null,
  };
}

function withDb<T>(dbPath: string, use: (db: DatabaseSync) => T): T {
  const db = new DatabaseSync(dbPath, { readOnly: true });
  try {
    return use(db);
  } finally {
    db.close();
  }
}

export function searchLoops(query: LoopQuery, dbPath = findLoopDb()): { total: number; loops: Loop[] } {
  const where: string[] = [];
  const values: (string | number)[] = [];
  const filter = (condition: string, value: string | number) => {
    where.push(condition);
    values.push(value);
  };
  for (const word of query.text?.split(/\s+/).filter(Boolean) ?? []) filter("instr(lower(l.fileName), lower(?)) > 0", word);
  if (query.genre) filter("k.genre = ? collate nocase", query.genre);
  if (query.instrument) filter("k.instrumentType = ? collate nocase", query.instrument);
  if (query.subtype) filter("k.instrumentSubType = ? collate nocase", query.subtype);
  for (const d of query.descriptors ?? []) filter("instr(',' || lower(k.descriptors) || ',', ',' || lower(?) || ',') > 0", d);
  if (query.tempoMin !== undefined) filter("l.tempo >= ?", query.tempoMin);
  if (query.tempoMax !== undefined) filter("l.tempo <= ?", query.tempoMax);
  if (query.maxSeconds !== undefined) filter("l.lengthInSeconds <= ?", query.maxSeconds);
  if (query.mode) filter("l.keyType = ?", query.mode === "minor" ? 1 : 2);
  if (query.key) {
    const pitchClass = NOTE_NAMES.indexOf(query.key);
    if (pitchClass < 0) throw new Error(`Unknown key "${query.key}". Use one of ${NOTE_NAMES.join(" ")}`);
    filter("l.key > 0 and l.key % 12 = ?", pitchClass);
  }
  const sql = SELECT + where.map((w) => ` and ${w}`).join("");

  return withDb(dbPath, (db) => ({
    total: Number((db.prepare(`select count(*) as n from (${sql})`).get(...values) as Row).n),
    loops: (db.prepare(`${sql} order by l.fileName limit ?`).all(...values, query.limit ?? 20) as Row[]).map(toLoop),
  }));
}

export function loopCategories(dbPath = findLoopDb()) {
  return withDb(dbPath, (db) => {
    const count = (column: string) =>
      Object.fromEntries(
        (db
          .prepare(
            `select k.${column} as name, count(*) as n from Loops l join LoopsKeywords k on k.loopId = l.id
             where l.isWebLoop = 0 and k.${column} <> '' group by 1 order by 2 desc`,
          )
          .all() as Row[]).map((r) => [String(r.name), Number(r.n)]),
      );
    return { genre: count("genre"), instrument: count("instrumentType"), subtype: count("instrumentSubType") };
  });
}

export interface Asset extends Loop {
  file: string;
}

/** Converts loops to 48 kHz WAV in `folder` and records them in its assets.json. */
export async function exportLoops(ids: string[], folder: string, dbPath = findLoopDb()): Promise<Asset[]> {
  if (!isAbsolute(folder)) throw new Error(`The output folder must be an absolute path: ${folder}`);
  const rows = withDb(dbPath, (db) => {
    const find = db.prepare(`${SELECT} and l.id = cast(? as integer)`);
    return ids.map((id) => {
      const row = find.get(id) as Row | undefined;
      if (!row) throw new Error(`No installed loop with id ${id}`);
      return row;
    });
  });

  await mkdir(folder, { recursive: true });
  const assets: Asset[] = [];
  for (const row of rows) {
    const loop = toLoop(row);
    const base = safeName(loop.name, `loop-${loop.id}`);
    let file = `${base}.wav`;
    for (let i = 2; await exists(join(folder, file)); i++) file = `${base}-${i}.wav`;
    await run("/usr/bin/afconvert", [fileURLToPath(String(row.fileURL)), join(folder, file), "-f", "WAVE", "-d", "LEI16@48000"]);
    assets.push({ ...loop, file });
  }

  const manifest = join(folder, "assets.json");
  const previous = await readFile(manifest, "utf8").then(
    (text) => (JSON.parse(text) as { assets: Asset[] }).assets,
    (error: NodeJS.ErrnoException) => {
      if (error.code === "ENOENT") return [];
      throw error;
    },
  );
  await writeFile(manifest, JSON.stringify({ license: LICENSE_NOTE, assets: [...previous, ...assets] }, null, 2) + "\n");
  return assets;
}

const exists = (path: string) => access(path).then(() => true, () => false);
