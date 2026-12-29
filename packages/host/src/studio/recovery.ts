import { randomUUID } from "node:crypto";
import { statfs, readdir, lstat } from "node:fs/promises";
import { join } from "node:path";
import { digest } from "@splitin/spiderman-core";
import { listRevisions, Slug } from "@snoop/song";
import type { Journal, Library, Base } from "./repository.js";
export const checkpoints = ["prepared", "dispatched", "effect observed", "revision committed", "complete"] as const;
type Point = (typeof checkpoints)[number];
type Entry = {
  id: string;
  action: string;
  epoch: string;
  seq: number;
  at: number;
  point: Point;
  song?: string;
  revision?: number;
  manifest?: string;
  input: string;
};
type Log = { seq: number; recent: Entry[]; unresolved: Entry[] };
const footprint = (base?: Base) =>
  base ? { song: base.song.id, revision: base.revision, manifest: digest(base.manifest) } : {};
export function classify(point: Point) {
  switch (point) {
    case "prepared":
      return "Cancelled before dispatch. Prepare a new request.";
    case "dispatched":
      return "Unknown outcome. A native change or model request may have occurred. Inspect before retry.";
    case "effect observed":
      return "Effect observed. Verify the output and keep both copies.";
    case "revision committed":
      return "Revision committed. Verify the manifest and finish bookkeeping only.";
    case "complete":
      return "Complete";
  }
}
export class Recovery {
  private log: Log = { seq: 0, recent: [], unresolved: [] };
  constructor(
    private journal: Journal,
    private lib: Library,
    private epoch: string,
    private statePath?: string,
  ) {}
  async init() {
    const saved = await this.journal.read<Log>("checkpoints");
    if (!saved) return;
    this.log = saved;
    const last = saved.recent.at(-1);
    if (last && last.point !== "complete" && !saved.unresolved.some((x) => x.id === last.id))
      saved.unresolved.push(last);
    const pendingCount = saved.unresolved.length;
    const unresolved: Entry[] = [];
    for (const entry of saved.unresolved) {
      // Only an acknowledged revision commit can be finished without touching its native targets.
      if (entry.point === "revision committed" && entry.song && entry.revision && entry.manifest) {
        const found = await this.lib.access.inspect(entry.song, entry.revision).catch(() => null);
        if (found && digest(found.manifest) === entry.manifest) {
          this.log.recent.push({ ...entry, seq: ++this.log.seq, epoch: this.epoch, at: Date.now(), point: "complete" });
          continue;
        }
      }
      unresolved.push(entry);
    }
    this.log.recent = this.log.recent.slice(-250);
    this.log.unresolved = unresolved;
    if (pendingCount || (last && last.point !== "complete")) await this.persist();
  }
  private persist() {
    return this.journal.save("checkpoints", this.log);
  }
  async track<T>(
    action: string,
    args: unknown,
    current: () => Base | undefined,
    work: () => Promise<T>,
    check: () => void,
  ) {
    if(this.log.unresolved.length>=500 && !["finishTake","release","stopTransport","abandon","cancel","revoke","disconnect"].includes(action))
      throw Error("Review the outstanding operations before starting more changes.");
    const id = randomUUID(),
      input = digest(JSON.parse(JSON.stringify(args))),
      before = current();
    let last: Entry | undefined;
    const mark = async (point: Point) => {
      last = {
        id,
        input,
        point,
        seq: ++this.log.seq,
        epoch: this.epoch,
        action,
        at: Date.now(),
        ...footprint(current()),
      };
      this.log.recent = [...this.log.recent.slice(-249), last];
      await this.persist();
    };
    try {
      await mark("prepared");
      check();
      await mark("dispatched");
      check();
      const out = await work();
      await mark("effect observed");
      const b = current();
      if (b && before !== b) {
        const found = await this.lib.access.inspect(b.song.id, b.revision);
        if (digest(found.manifest) !== digest(b.manifest)) throw Error("Published revision failed readback");
        await mark("revision committed");
      }
      await mark("complete");
      return out;
    } catch (e) {
      if (last) {
        this.log.unresolved.push(last);
        await this.persist();
      }
      throw e;
    }
  }
  async keep(id: string) {
    const x = this.log.unresolved.find((x) => x.id === id);
    if (!x) throw Error("Inspect the unresolved operation first.");
    if (x.song && x.revision && x.manifest) {
      const b = await this.lib.access.inspect(x.song, x.revision);
      if (digest(b.manifest) !== x.manifest) throw Error("Manifest changed. Keep the volume read-only.");
    }
    await this.journal.save("keep-" + id, { ...x, reviewed: Date.now() });
    this.log.unresolved = this.log.unresolved.filter((y) => y !== x);
    // Resolve the tail in the same checkpoint transaction so a restart cannot reopen it.
    if(this.log.recent.at(-1)?.id===id)
      this.log.recent=[...this.log.recent.slice(-249),{...x,point:"complete",seq:++this.log.seq,epoch:this.epoch,at:Date.now()}];
    await this.persist();
  }
  view() {
    const describe = (x: Entry) => ({ ...x, next: classify(x.point) });
    return { last: this.log.recent.slice(-6).map(describe), unresolved: this.log.unresolved.map(describe) };
  }
  async inventory(id: string) {
    Slug.parse(id);
    const revisions = [];
    let bytes = 0;
    for (const revision of await listRevisions(this.lib.root, id)) {
      try {
        const base = await this.lib.access.inspect(id, revision);
        const size = base.manifest.files.reduce((n, f) => n + f.bytes, 0);
        revisions.push({ revision, manifest: digest(base.manifest), bytes: size, protected: true });
        bytes += size;
      } catch {
        revisions.push({ revision, protected: true, error: "Verify volume and revision before use" });
      }
    }
    const root = join(this.lib.root, id);
    const incomplete = (await readdir(root)).filter((n) => /^\.(quarantine|incoming)-/.test(n));
    const otherOutputs = [...incomplete, "masters", "transfers"];
    let outputBytes = 0;
    for (const name of otherOutputs) outputBytes += await allocatedBytes(join(root, name));
    const storage = await this.storage();
    const capacity = await space(root);
    const diagnostics=Buffer.byteLength(JSON.stringify(this.log));
    const revisionBytes = bytes;
    bytes += outputBytes + storage.stateBytes;
    return {
      revisions,
      incomplete,
      bytes,
      ...capacity,
      revisionBytes, outputBytes, diagnostics, ...storage,
      warning: diagnostics>=8*1024**2 || bytes >= 20 * 1024 ** 3 || capacity.low || storage.stateLow,
      cleanup: this.log.recent
        .filter((x) => x.point === "complete" && x.song === id)
        .slice(0, -1)
        .map((x) => x.id),
    };
  }
  async storage() {
    if (!this.statePath) return { stateBytes: 0, stateLow: false };
    let stateBytes = 0;
    for (const file of ["host.sqlite", "host.sqlite-wal", "host.sqlite-shm"])
      stateBytes += await allocatedBytes(join(this.statePath, file));
    return { stateBytes, stateLow: (await space(this.statePath)).low };
  }
  async clean(ids: string[], song: string) {
    const { cleanup } = await this.inventory(song);
    if (ids.some((x) => !cleanup.includes(x)))
      throw Error("Only reviewed completed diagnostic entries can be removed.");
    this.log.recent = this.log.recent.filter((x) => !ids.includes(x.id));
    await this.persist();
  }
}
async function allocatedBytes(path: string): Promise<number> {
  const stat = await lstat(path).catch((error: NodeJS.ErrnoException) => {
    if (error.code !== "ENOENT") throw error;
  });
  if (!stat || stat.isSymbolicLink()) return 0;
  if (stat.isFile()) return stat.size;
  if (!stat.isDirectory()) return 0;
  let total = 0;
  for (const name of await readdir(path)) total += await allocatedBytes(join(path, name));
  return total;
}
export async function space(path: string) {
  const stats = await statfs(path);
  const free = stats.bavail * stats.bsize;
  return { free, low: free < 512 * 1024 ** 2 };
}
