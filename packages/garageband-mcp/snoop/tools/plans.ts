// Adapted from extao15/garageband-llm-bridge garageband_bridge/core.py at
// f3d12e8b24886964a488ab3db705b475d2e25bf1 (MIT). Plans use enabled Snoop names and the same input schemas.
import { AxError, ScriptError } from "@snoop/ax";
import * as z from "zod/v4";
import { GARAGEBAND_APP, GARAGEBAND_BUNDLE as app } from "../config.js";
import type { Context } from "../context.js";
import { isRunning, requireTrusted } from "../gb/state.js";
import { defineTool, toolsetPolicy, TOOLSETS, type ToolDefinition } from "../registry.js";

const recipes = [
  { name: "Inspect the project", steps: [{ tool: "gb_get_project_settings" }, { tool: "gb_list_tracks" }, { tool: "gb_list_regions" }] },
  { name: "Find the export menu", steps: [{ tool: "gb_menu_map", args: { query: "export song" } }] },
  { name: "Inspect the mixer", steps: [{ tool: "gb_get_mix" }, { tool: "gb_list_smart_controls" }] },
];

export function workflowTools(ctx: Context, tools: ToolDefinition[], env: NodeJS.ProcessEnv): ToolDefinition[] {
  const allowed = toolsetPolicy(env);
  const enabled = tools.filter(t => allowed(TOOLSETS.tools[t.name]!));
  // No recursion, arbitrary code, network, downloadable models, or embedded image responses.
  const available = new Map(enabled.filter(t => t.ui && !["gb_screenshot", "gb_annotated_screenshot"].includes(t.name)).map(t => [t.name, t]));
  const workflow: ToolDefinition[] = [
    defineTool({
      name: "gb_capabilities", description: "List enabled GarageBand tools, risk and which actions can run inside a plan. Does not start the app.",
      input: z.object({}), risk: "read",
      handler: async () => ({
        version: await ctx.ax.appVersion(GARAGEBAND_APP),
        tools: [...enabled, ...workflow.filter(t => allowed(TOOLSETS.tools[t.name]!))].map(t => ({
          name: t.name, toolset: TOOLSETS.tools[t.name], risk: t.escalate?.risk ?? t.risk, inPlan: available.has(t.name),
        })),
      }),
    }),
    defineTool({
      name: "gb_self_test", description: "Check the application, helper, Accessibility access and live menus and windows. Never starts GarageBand or edits a song.",
      input: z.object({}), risk: "read", ui: true,
      handler: async () => {
        const version = await ctx.ax.appVersion(GARAGEBAND_APP);
        const running = await isRunning(ctx);
        const accessibility = await ctx.ax.isTrusted();
        const base = { version, running, accessibility };
        if (!version || !running || !accessibility) return { ...base, ready: false };
        const menus = await ctx.ax.menus(app, { maxDepth: 1 });
        const windows = await ctx.ax.windows(app);
        return { ...base, menus: menus.length, windows: windows.length, ready: menus.length > 0 && windows.length > 0 };
      },
    }),
    defineTool({
      name: "gb_language_check", description: "Check the actual running GarageBand menu labels for English. Other languages may not support UI actions.",
      input: z.object({}), risk: "read", ui: true,
      handler: async () => {
        await requireTrusted(ctx);
        if (!await isRunning(ctx)) return { running: false, english: null };
        const titles = (await ctx.ax.menus(app, { maxDepth: 1 })).map(m => m.title);
        if (!titles.length) throw new Error("GarageBand did not expose its menus.");
        return { running: true, english: ["File", "Edit", "Track"].every(t => titles.includes(t)), titles };
      },
    }),
    defineTool({
      name: "gb_recipes", description: "Show example plans using only the currently available tools.",
      input: z.object({}), risk: "read",
      handler: async () => ({ recipes: recipes.filter(r => r.steps.every(s => available.has(s.tool))) }),
    }),
    defineTool({
      name: "gb_run_plan", description: "Run up to 12 enabled GarageBand UI operations in order under one lock. Use gb_capabilities to check eligibility. Stops at the first failure. Earlier changes remain in effect.",
      input: z.object({
        steps: z.array(z.strictObject({
          tool: z.string().regex(/^gb_[a-z0-9_]+$/),
          args: z.record(z.string(), z.unknown()).default({}),
        })).min(1).max(12),
      }),
      risk: "destructive", ui: true,
      handler: async ({ steps }) => {
        // Parse all steps before any write. The registry has already acquired the cross-process lock.
        const checked = steps.map(({ tool, args }, index) => {
          const def = available.get(tool);
          if (!def) throw new Error("Step " + (index + 1) + " is unavailable in plans: " + tool);
          const result = def.input.strict().safeParse(args);
          if (!result.success) throw new Error("Invalid step " + (index + 1) + " (" + tool + "): " + result.error.message);
          return { def, args: result.data };
        });
        const results = [];
        for (const { def, args } of checked) {
          try {
            const result = await def.handler(args as never);
            if (result && typeof result === "object" && (
              ("matched" in result && result.matched === false) ||
              ("exact" in result && result.exact === false)
            )) throw new Error("The expected state was not observed.");
            results.push({ tool: def.name, result });
          } catch (error) {
            const message = "Stopped at step " + (results.length + 1) + " (" + def.name + "). " + results.length +
              " earlier steps completed. No rollback. " + (error instanceof Error ? error.message : String(error));
            if (error instanceof AxError) throw new AxError(error.code, message, error.uncertain);
            if (error instanceof ScriptError) throw new ScriptError(error.code, message);
            throw new Error(message, { cause: error });
          }
        }
        return { results };
      },
    }),
  ];
  return workflow;
}
