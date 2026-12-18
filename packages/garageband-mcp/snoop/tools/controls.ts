// Adapted from extao15/garageband-llm-bridge garageband_bridge/core.py at
// f3d12e8b24886964a488ab3db705b475d2e25bf1 (MIT). Use native AX identities instead of interpolated scripts.
import { AxError, findMenuItems, findNodes, flattenMenus, normalizeLabel, targetOf, type AxNode } from "@snoop/ax";
import * as z from "zod/v4";
import { GARAGEBAND_BUNDLE as app } from "../config.js";
import type { Context } from "../context.js";
import { requireTrusted } from "../gb/state.js";
import { defineTool, type ToolDefinition } from "../registry.js";

const label = z.string().trim().min(1).max(512);
const path = z.array(z.int().min(0)).min(1).max(32);
const expect = z.strictObject({
  role: label, subrole: label.optional(), title: z.string().min(1).optional(),
  description: z.string().min(1).optional(), identifier: z.string().min(1).optional(),
});
const fields = {
  path: path.optional().describe("Child indexes from gb_ui_snapshot. For changes also send expect from gb_ui_find."),
  expect: expect.optional(),
  text: label.optional(), role: label.optional(), exact: z.boolean().default(true),
  maxDepth: z.int().min(1).max(30).default(12),
};
const selector = z.object(fields);
type Selector = z.infer<typeof selector>;

function selectorIssue(query: Selector, write: boolean) {
  if (query.path) {
    if (query.text || query.role) return "Give a path or a search, not both.";
    if (write && !query.expect) return "A path change needs expect from gb_ui_find.";
    if (write && !query.expect?.identifier && !query.expect?.description && !query.expect?.title) {
      return "A role alone cannot identify a control safely. Supply a title, description or identifier.";
    }
  } else {
    if (query.expect || !(query.text || query.role)) return "Give a path with expect, or search by text or role.";
    if (write && !query.text) return "Search by name before changing a control.";
  }
}

const validateSelector = (write: boolean) => (query: Selector, ctx: z.RefinementCtx) => {
  const message = selectorIssue(query, write);
  if (message) ctx.addIssue({ code: "custom", message });
};

async function matches(ctx: Context, query: Selector) {
  if (query.path) {
    const node = await ctx.ax.inspect(app, { path: query.path, expect: query.expect });
    return { nodes: [node], truncated: false };
  }
  const tree = await ctx.ax.snapshot(app, { maxDepth: query.maxDepth, maxNodes: 5000, includeActions: true });
  return { nodes: findNodes(tree.nodes, query), truncated: tree.truncated };
}

async function current(ctx: Context, query: Selector) {
  await requireTrusted(ctx);
  const { nodes, truncated } = await matches(ctx, query);
  if (truncated || nodes.length !== 1) {
    throw new Error("Need one unambiguous control. Found " + nodes.length + (truncated ? " in a truncated tree." : ".") + " Use gb_ui_find and an explicit path with expect.");
  }
  const n = nodes[0]!;
  if (n.enabled === false) throw new Error("That control is disabled.");
  if (!n.title && !n.description && !n.identifier) throw new Error("This control lacks a stable name. Inspect the window first.");
  const target = targetOf(n);
  // Also verify the original attributes when the UI changes between inspection and mutation.
  return { path: target.path, expect: { ...target.expect, ...query.expect } };
}

const menuFields = {
  topMenu: label.optional(), maxDepth: z.int().min(1).max(10).default(5),
  enabledOnly: z.boolean().default(false),
};
const names = (node: AxNode) => ({ ...node, expect: targetOf(node).expect });

export function controlTools(ctx: Context): ToolDefinition[] {
  return [
    defineTool({
      name: "gb_list_menus", description: "List GarageBand menus and their immediate items, including shortcuts.",
      input: z.object({ enabledOnly: menuFields.enabledOnly }), risk: "read", ui: true,
      handler: async ({ enabledOnly }) => {
        await requireTrusted(ctx);
        const menus = await ctx.ax.menus(app, { maxDepth: 1 });
        return { menus: menus.filter(m => !enabledOnly || m.enabled).map(m => ({
          ...m, items: m.items?.filter(i => !enabledOnly || i.enabled),
        })) };
      },
    }),
    defineTool({
      name: "gb_menu_map", description: "List full GarageBand menu paths or find paths containing all query words.",
      input: z.object({ ...menuFields, query: label.optional() }), risk: "read", ui: true,
      handler: async ({ topMenu, maxDepth, enabledOnly, query }) => {
        await requireTrusted(ctx);
        const menus = await ctx.ax.menus(app, { topMenu, maxDepth });
        const items = query ? findMenuItems(menus, query) : flattenMenus(menus);
        return { items: items.filter(i => !enabledOnly || i.enabled) };
      },
    }),
    defineTool({
      name: "gb_click_menu", description: "Press one enabled menu item by exact path or unique search. Menu actions can change or discard work.",
      input: z.object({ path: z.array(label).min(2).max(11).optional(), query: label.optional() })
        .refine(q => !!q.path !== !!q.query, "Give one menu path or one search query."),
      risk: "destructive", ui: true,
      handler: async ({ path, query }) => {
        await requireTrusted(ctx);
        const menus = await ctx.ax.menus(app, { maxDepth: 10 });
        const items = query ? findMenuItems(menus, query) : flattenMenus(menus).filter(m =>
          m.path.length === path!.length && m.path.every((part, i) => normalizeLabel(part) === normalizeLabel(path![i]!)));
        if (items.length !== 1) throw new Error("Expected one menu match, found " + items.length + ". Use gb_menu_map.");
        if (!items[0]!.enabled) throw new Error("The menu item is disabled.");
        return ctx.ax.clickMenu(app, items[0]!.path);
      },
    }),
    defineTool({
      name: "gb_ui_find", description: "Find controls by name, role or snapshot path. Request details for attributes, allowed actions and slider ranges. Reuse path and expect for changes.",
      input: z.object({ ...fields, details: z.boolean().default(false), limit: z.int().min(1).max(200).default(50) }).superRefine(validateSelector(false)),
      risk: "read", ui: true,
      handler: async (q) => {
        await requireTrusted(ctx);
        const { nodes, truncated } = await matches(ctx, q);
        if (q.details && !q.path && (nodes.length !== 1 || truncated)) throw new Error("Details need one exact match or a path.");
        const selected = q.details && !q.path ? [await ctx.ax.inspect(app, targetOf(nodes[0]!))] : nodes.slice(0, q.limit);
        return { count: nodes.length, truncated: truncated || nodes.length > q.limit, nodes: selected.map(names) };
      },
    }),
    defineTool({
      name: "gb_ui_wait", description: "Wait for an element to appear or disappear. Returns matched=false at the deadline.",
      input: z.object({ ...fields, absent: z.boolean().default(false), timeoutMs: z.int().min(0).max(20_000).default(3000) }).superRefine(validateSelector(false)),
      risk: "read", ui: true,
      handler: async (q) => {
        await requireTrusted(ctx);
        const deadline = Date.now() + q.timeoutMs;
        for (let attempt = 0; ; attempt++) {
          const result = await matches(ctx, q).catch(error => {
            if (q.path && error instanceof AxError && error.code === "stale") return { nodes: [], truncated: false };
            throw error;
          });
          const found = result.nodes[0];
          if (q.absent ? !found && !result.truncated : !!found) return { matched: true, node: found && names(found) };
          const left = deadline - Date.now();
          if (left <= 0 || attempt >= Math.ceil(q.timeoutMs / 200)) return { matched: false, truncated: result.truncated };
          await ctx.sleep(Math.min(200, left));
        }
      },
    }),
    defineTool({
      name: "gb_ui_click", description: "Press a single named GarageBand control, or give path and expect. Refuses stale controls.",
      input: selector.superRefine(validateSelector(true)), risk: "destructive", ui: true,
      handler: async q => ctx.ax.press(app, await current(ctx, q)),
    }),
    defineTool({
      name: "gb_ui_set_value", description: "Set a control by name or verified path and return the actual AX value.",
      input: z.object({ ...fields, value: z.union([z.boolean(), z.number(), z.string().max(4000)]) }).superRefine(validateSelector(true)), risk: "write", ui: true,
      handler: async q => {
        const result = await ctx.ax.setValue(app, await current(ctx, q), q.value);
        return { ...result, requested: q.value, exact: result.value === q.value };
      },
    }),
    defineTool({
      name: "gb_ui_action", description: "Perform an advertised Accessibility action such as AXIncrement on one verified GarageBand control.",
      input: z.object({ ...fields, action: z.string().regex(/^AX[A-Za-z][A-Za-z0-9]*$/) }).superRefine(validateSelector(true)), risk: "destructive", ui: true,
      handler: async q => ctx.ax.performAction(app, await current(ctx, q), q.action),
    }),
  ];
}
