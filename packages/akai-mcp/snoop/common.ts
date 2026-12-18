import { mkdir, mkdtemp, readFile, stat, writeFile } from "node:fs/promises";
import { lstatSync } from "node:fs";
import { isAbsolute, join, relative, resolve, sep } from "node:path";
import * as z from "zod/v4";

export const pathField = z.string().trim().min(1).max(4096);
export const title = z
  .string()
  .trim()
  .min(1)
  .max(96)
  .regex(/^[^./\\:\x00-\x1f][^/\\:\x00-\x1f]*$/);
export function input(root: string, path: string) {
  if (isAbsolute(path)) return resolve(path);
  const full = resolve(root, path);
  const rel = relative(root, full);
  if (!rel || rel.startsWith("..") || isAbsolute(rel))
    throw new Error("Use an absolute input or a name inside the Akai workspace.");
  let part = root;
  for (const name of rel.split(sep)) {
    part = join(part, name);
    if (lstatSync(part, { throwIfNoEntry: false })?.isSymbolicLink())
      throw new Error("Linked relative input. Specify the absolute source.");
  }
  return full;
}
export async function bounded(file: string, max = 32 * 1024 * 1024) {
  const info = await stat(file);
  if (!info.isFile() || info.size > max || !info.size) throw new Error("Empty, oversized or non-regular file.");
  return readFile(file);
}
export async function newFolder(root: string, name: string) {
  await mkdir(root, { recursive: true });
  return mkdtemp(join(root, title.parse(name) + "-"));
}
export async function save(root: string, name: string, ext: string, bytes: string | Uint8Array) {
  const base = title.parse(name);
  await mkdir(root, { recursive: true });
  for (let n = 1; n < 10000; n++) {
    const path = join(root, base + (n === 1 ? "" : "-" + n) + ext);
    try {
      await writeFile(path, bytes, { flag: "wx" });
      return path;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
    }
  }
  throw new Error("No free output name.");
}
export type Risk = "read" | "draft" | "write" | "destructive";
export type Tool = {
  name: string;
  description: string;
  input: z.ZodObject;
  risk: Risk;
  run: (args: never) => Promise<unknown>;
};
export function tool<T extends z.ZodObject>(
  name: string,
  description: string,
  schema: T,
  risk: Risk,
  run: (args: z.infer<T>) => Promise<unknown>,
): Tool {
  return { name, description, input: schema, run, risk } as Tool;
}
