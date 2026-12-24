// Finding things in GarageBand's window from @snoop/ax snapshots, by the names in names.ts.
import type { AxNode } from "@snoop/ax";
import { GARAGEBAND_BUNDLE } from "../config.js";
import type { Context } from "../context.js";
import { UI } from "./names.js";

export const labelOf = (node: AxNode) => node.description || node.title || (typeof node.value === "string" ? node.value : "") || "";
export const isNamed = (node: AxNode, names: readonly string[]) => names.includes(node.description ?? "") || names.includes(node.title ?? "");
export const centre = (node: AxNode) => {
  if (!node.position || !node.size) throw new Error(`GarageBand did not report where "${labelOf(node)}" is.`);
  return { x: node.position.x + node.size.width / 2, y: node.position.y + node.size.height / 2 };
};
export const under = (parent: AxNode) => (node: AxNode) =>
  node.path.length > parent.path.length && parent.path.every((index, i) => node.path[i] === index);

/** The project window and its direct children (control bar, tracks area, Library, loop browser…). */
export async function projectWindow(ctx: Context): Promise<{ window: AxNode; children: AxNode[] }> {
  const { nodes } = await ctx.ax.snapshot(GARAGEBAND_BUNDLE, { maxDepth: 2, maxNodes: 300 });
  const pattern = new RegExp(UI.tracksWindow);
  const window = nodes.find((n) => n.role === "AXWindow" && pattern.test(n.title ?? ""));
  if (!window) throw new Error("No project window is open in GarageBand (it is recognised in English and Japanese only).");
  return { window, children: nodes.filter((n) => n.path.length === window.path.length + 1 && under(window)(n)) };
}

/** Everything below a node, a few levels deep. */
export async function below(ctx: Context, node: AxNode, maxDepth = 6, maxNodes = 3000): Promise<AxNode[]> {
  const { nodes } = await ctx.ax.snapshot(GARAGEBAND_BUNDLE, { path: node.path, maxDepth, maxNodes });
  return nodes.filter(under(node));
}
