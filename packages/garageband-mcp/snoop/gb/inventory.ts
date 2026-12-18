// Local inventory, adapted from svedki/gb-mcp gb-sound.ts at 72acd9ed1059 (MIT).
import { homedir } from "node:os";
import { basename, extname, join, relative } from "node:path";
import { opendir } from "node:fs/promises";
import { audioUnits } from "@snoop/ax";
import * as z from "zod/v4";
import { defineTool } from "../registry.js";

export const page = {
  query: z.string().max(128).optional(),
  limit: z.int().min(1).max(200).default(40),
  offset: z.int().min(0).default(0),
};
const options = z.object(page);
type Query = z.infer<typeof options>;
const factory = "/Library/Application Support";
const music = join(homedir(), "Music/Audio Music Apps");
const roots = {
  patches: [
    "/Applications/GarageBand.app/Contents/Resources/Patches",
    join(factory, "Logic/Patches"),
    join(music, "Patches"),
  ],
  samples: [
    join(factory, "GarageBand/Instrument Library/Sampler/Sampler Files"),
    join(factory, "Logic/EXS Factory Samples"),
    join(factory, "Logic/Alchemy Samples"),
    join(music, "Samples"),
  ],
};
function paged<T>(items: T[], q: Query) {
  const words = q.query?.toLowerCase().split(/\s+/) ?? [];
  const found = items.filter((item) => words.every((word) => JSON.stringify(item).toLowerCase().includes(word)));
  return { total: found.length, items: found.slice(q.offset, q.offset + q.limit), offset: q.offset };
}
async function files(type: keyof typeof roots, dirs = roots[type]) {
  const items: { name: string; path: string; source: string; category: string; kind: string }[] = [];
  const unavailable: string[] = [];
  let visited = 0;
  async function walk(root: string, dir = root, depth = 0) {
    try {
      const handle = await opendir(dir);
      for await (const entry of handle) {
        if (++visited > 100000) break;
        if (entry.name.startsWith(".") || entry.isSymbolicLink()) continue;
        const path = join(dir, entry.name);
        const match =
          type === "patches"
            ? /\.(patch|cst)$/i.test(path)
            : entry.isFile() && /\.(wav|aif[f]?|caf|exs|m4a|mp3|flac)$/i.test(path);
        if (match) {
          const parts = relative(root, path).split("/");
          const category = parts.slice(0, -1).join("/");
          const kind = type === "samples" ? "sample" : /drum/i.test(category) ? "drum_kit" : parts[0]!.toLowerCase();
          items.push({
            name: basename(path, extname(path)),
            path,
            source: root.startsWith(music) ? "user" : "factory",
            category,
            kind,
          });
        } else if (entry.isDirectory() && depth < 12) await walk(root, path, depth + 1);
      }
    } catch (error) {
      if (!["ENOENT", "EPERM", "EACCES"].includes((error as NodeJS.ErrnoException).code ?? "")) throw error;
      unavailable.push(dir);
    }
  }
  for (const root of dirs) await walk(root);
  items.sort((a, b) => a.path.localeCompare(b.path));
  return { items, unavailable, truncated: visited > 100000 };
}
export const patchFields = {
  ...page,
  category: z.string().max(100).optional(),
  source: z.enum(["factory", "user"]).optional(),
  kind: z.string().max(50).optional(),
};
export async function patches(q: z.infer<z.ZodObject<typeof patchFields>>) {
  const { items, ...info } = await files("patches");
  return {
    ...info,
    ...paged(
      items.filter(
        (p) =>
          (!q.category || p.category.toLowerCase().includes(q.category.toLowerCase())) &&
          (!q.source || p.source === q.source) &&
          (!q.kind || p.kind === q.kind),
      ),
      q,
    ),
  };
}
export function inventoryTools() {
  return [
    defineTool({
      name: "gb_list_plugins",
      description: "List registered Audio Units by kind, manufacturer or name using auval.",
      input: options.extend({ kind: z.string().optional(), manufacturer: z.string().optional() }),
      risk: "read",
      handler: async (q) =>
        paged(
          (await audioUnits()).filter(
            (u) =>
              (!q.kind || q.kind === u.kind) &&
              (!q.manufacturer || u.manufacturer.toLowerCase().includes(q.manufacturer.toLowerCase())),
          ),
          q,
        ),
    }),
    defineTool({
      name: "gb_list_samples",
      description: "Scan factory and user sample libraries. Does not install missing content.",
      input: options,
      risk: "read",
      handler: async (q) => {
        const { items, ...info } = await files("samples");
        return { ...info, ...paged(items, q) };
      },
    }),
    defineTool({
      name: "gb_sound_palette",
      description:
        "Rank local patch candidates by instrument role, style and search terms. Patch presence does not guarantee installed samples.",
      input: options.extend({ style: z.string().max(80).optional(), role: z.string().max(80).optional() }),
      risk: "read",
      handler: async (q) => {
        const { items, ...info } = await files("patches");
        const words = [q.role, q.style].filter(Boolean).join(" ").toLowerCase().split(/\s+/).filter(Boolean);
        const choices = items
          .filter((p) => p.kind === "instrument" || p.kind === "drum_kit")
          .map((p) => ({
            ...p,
            score: words.reduce((n, w) => n + Number((p.name + " " + p.category).toLowerCase().includes(w)), 0),
          }))
          .sort((a, b) => b.score - a.score);
        return { ...info, ...paged(choices, q) };
      },
    }),
  ];
}
