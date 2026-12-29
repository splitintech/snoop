import { readdir, lstat, mkdir, open, realpath, readFile } from "node:fs/promises";
import { join } from "node:path";
import { digest, type Store, type Vault } from "@splitin/spiderman-core";
import { latestRevision, listRevisions, Slug, type RevisionFile, type Song, type readRevision } from "@snoop/song";
import { verifyReturns } from "./returns.js";
import { renderKey } from "../sessions.js";
import { checkedBytes } from "../transfers.js";
import { decodeBinding, link2, path2, type Links } from "./model.js";
export type Base = Awaited<ReturnType<typeof readRevision>>;
export type Access = {
  inspect: (id: string, n: number) => Promise<Base>;
  commit: (
    song: Song,
    base: Base | null,
    note: string,
    files: RevisionFile[],
    inherit?: Base,
  ) => Promise<{ revision: number }>;
  create: (song: Song) => Promise<unknown>;
};
const takeAsset = /^takes\/(?:[0-9a-f]{64}\/)?(?:raw\.json|original\.mid|quantized\.mid|groove\.mid)$/;
export async function inheritSources(base: Base, files: RevisionFile[]) {
  const replacing = files.some((f) => f.path === "takes/raw.json");
  const previous = base.manifest.files.find((f) => f.path === "takes/raw.json");
  for (const f of base.manifest.files) {
    if (!takeAsset.test(f.path) && !/^returns\/(?:mix\.wav|report\.json)$/.test(f.path)) continue;
    const path =
      replacing && previous && /^takes\/[^/]+$/.test(f.path)
        ? f.path.replace("takes/", "takes/" + previous.sha256 + "/")
        : f.path;
    if (!files.some((x) => x.path === path)) files.push({ path, data: await checkedBytes(base.dir, f.path, f.sha256) });
  }
}
export class Journal {
  constructor(
    private store: Store,
    private vault: Vault,
  ) {}
  async read<T>(id: string): Promise<T | undefined> {
    const entry = await this.store.transaction((tx) => tx.get<{ ref: string }>("runtime", "studio-" + id));
    return entry ? ((await this.vault.get("local", entry.ref)) as T) : undefined;
  }
  async save(id: string, data: unknown) {
    const ref = await this.vault.put("local", "studio-" + id, data);
    await this.store.transaction((tx) => tx.put("runtime", "studio-" + id, "local", { ref }));
  }
}
export async function readStudio(base: Base) {
  const files = base.manifest.files;
  if (files.some((f) => f.path === "session/disconnected.json")) return null;
  const file = files.find((f) => f.path === path2);
  if (!file) return null;
  return decodeBinding(JSON.parse((await checkedBytes(base.dir, file.path, file.sha256)).toString("utf8")));
}
export function bindingFile(links: Links) {
  return { path: path2, data: JSON.stringify(link2.parse(links)) };
}
export function invalidate(base: Base, song: Song, l: Links) {
  const ids = new Set(l.invalidated);
  const timing = (s: Song) => digest([s.tempos, s.meters, s.keys, s.ppq]);
  for (const link of l.links) {
    const old = base.song.parts.find((p) => p.id === link.part),
      next = song.parts.find((p) => p.id === link.part);
    if (!next || !old || digest(old) !== digest(next) || timing(song) !== timing(base.song)) ids.add(link.part);
  }
  return { ...l, links: l.links.filter((x) => song.parts.some((p) => p.id === x.part)), invalidated: [...ids] };
}
export function playback(song: Song, l: Links, ids?: string[]) {
  const selected = new Set(ids ?? song.parts.map((p) => p.id));
  if (ids && ids.length !== selected.size) throw Error("Choose a single playback source per part.");
  if (l.returns) {
    if (!ids || l.returns.rows.some((r) => selected.has(r.print))) {
      const r = verifyReturns(song, l);
      if (!ids) return r.rows.map((x) => x.print);
      for (const x of r.rows)
        if (selected.has(x.print) && selected.has(x.part)) throw Error("Select MIDI or print only once.");
    }
  }
  for (const p of l.media?.prints ?? [])
    if (selected.has(p.id) && p.hash !== renderKey(song, p.id)) throw Error("Stale native print. Recollect " + p.id);
  for (const r of l.media?.links ?? []) {
    if (!r.renderId || !selected.has(r.renderId)) continue;
    const player = l.links.find((x) => x.part === r.partId)?.player;
    if (selected.has(r.partId)) {
      if (ids) throw Error("Select the instrument print or the source, not both.");
      if (player === (r.renderOwner ?? "garageband")) selected.delete(r.partId);
      else {
        selected.delete(r.renderId);
        continue;
      }
    }
    const print = song.parts.find((x) => x.id === r.renderId);
    if (
      l.invalidated.includes(r.partId) ||
      !r.renderVerified ||
      r.renderHash !== renderKey(song, r.partId) ||
      print?.kind !== "audio" ||
      (r.printHash && r.printHash !== print.sha256)
    )
      throw Error("Recollect the stale instrument print for " + r.partId);
  }
  return [...selected];
}
export class Library {
  constructor(
    readonly root: string,
    readonly access: Access,
  ) {}
  async latest(id: string) {
    Slug.parse(id);
    const n = await latestRevision(this.root, id);
    return n ? this.access.inspect(id, n) : null;
  }
  async list() {
    const out = [];
    const entries = await readdir(this.root, { withFileTypes: true }).catch((err: NodeJS.ErrnoException) => {
      if (err.code === "ENOENT") return [];
      throw err;
    });
    for (const d of entries) {
      if (!d.isDirectory() || !Slug.safeParse(d.name).success) continue;
      const n = await latestRevision(this.root, d.name);
      if (!n) continue;
      try {
        const base = await this.access.inspect(d.name, n),
          b = await readStudio(base);
        out.push({
          id: d.name,
          revision: n,
          revisions: await listRevisions(this.root, d.name),
          title: base.song.title,
          version: b?.version,
          peers: b ? Object.keys(b.peers) : [],
          available: true,
        });
      } catch {
        out.push({ id: d.name, revision: n, title: d.name, revisions: [] as number[], peers: [], available: false });
      }
    }
    return out;
  }
  async reserve(id: string, request: string, plan: unknown) {
    Slug.parse(id);
    const dir = join(this.root, ".studio-reservations");
    await mkdir(dir, { recursive: true, mode: 0o700 });
    if ((await realpath(dir)) !== dir) throw Error("Use a direct song library for reservations.");
    const path = join(dir, id + ".json");
    const body = JSON.stringify({ request, id, plan });
    const f = await open(path, "wx", 0o600).catch((e: NodeJS.ErrnoException) => {
      if (e.code !== "EEXIST") throw e;
      return null;
    });
    if (f)
      try {
        await f.writeFile(body);
        await f.sync();
      } finally {
        await f.close();
      }
    if (!(await lstat(path)).isFile() || (await readFile(path, "utf8")) !== body)
      throw Error("Another creation request reserved these project names.");
  }
  async create(song: Song, attempted: boolean) {
    const b = await this.latest(song.id);
    if (b) {
      if (!attempted || b.revision !== 1 || digest(b.song) !== digest(song))
        throw Error("A different song already uses this identity.");
      return b;
    }
    if (
      await lstat(join(this.root, song.id)).catch((e: NodeJS.ErrnoException) => {
        if (e.code !== "ENOENT") throw e;
      })
    )
      throw Error("Song directory already exists. Inspect before retry.");
    await this.access.create(song);
    return (await this.latest(song.id))!;
  }
  async save(
    base: Base,
    links: Links | null,
    note: string,
    song = base.song,
    extra: RevisionFile[] = [],
    inherit = base,
  ) {
    const files: RevisionFile[] = [
      links ? bindingFile(links) : { path: "session/disconnected.json", data: JSON.stringify({ from: base.revision }) },
      ...extra,
    ];
    const v = await this.access.commit(song, base, note, files, inherit);
    return this.access.inspect(song.id, v.revision);
  }
  async restore(base: Base, n: number) {
    const old = await this.access.inspect(base.song.id, n);
    const audio: RevisionFile[] = [];
    for (const p of old.song.parts)
      if (p.kind === "audio") audio.push({ path: p.file, data: await checkedBytes(old.dir, p.file, p.sha256) });
    return this.save(base, null, "Restored as an unlinked copy of revision " + n, old.song, audio, old);
  }
}
