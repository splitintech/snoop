// snoop-garageband-mcp as a library: the tool definitions and a server factory. bin: server.ts.
import { type Context, defaultContext } from "./context.js";
import { createRegistry, type Registry, type ToolDefinition } from "./registry.js";
import { performanceTools } from "./tools/performance.js";
import { productionTools } from "./tools/production.js";
import { analysisTools } from "./tools/analysis.js";
import { inventoryTools } from "./gb/inventory.js";
import { stemTools } from "./tools/stems.js";
import { scoreTools } from "./tools/score.js";
import { composeTools } from "./tools/compose.js";
import { controlTools } from "./tools/controls.js";
import { coreTools } from "./tools/core.js";
import { loopTools } from "./tools/loops.js";
import { mixingTools } from "./tools/mixing.js";
import { networkTools } from "./tools/network.js";
import { workflowTools } from "./tools/plans.js";
import { projectTools } from "./tools/project.js";
import { playTools } from "./tools/play.js";
import { soundTools } from "./tools/sounds.js";
import { trackTools } from "./tools/tracks.js";
import { uiTools } from "./tools/ui.js";

export const VERSION = "0.0.0";

export const INSTRUCTIONS =
  "snoop-garageband-mcp drives GarageBand on this Mac. Call gb_status first, and gb_check_permissions if a tool reports missing access. " +
  "To change a song that is open in GarageBand, edit it in place (gb_set_project_settings, gb_set_track, gb_set_sound, gb_add_track, " +
  "gb_record_notes_to_new_track, gb_delete_track); do not make a new MIDI file and reopen it for that. To start a new song, write MIDI " +
  "with gb_create_midi or gb_create_bgm and open it with gb_open_midi_as_new_project, or use gb_new_project. Track numbers come from " +
  "gb_list_tracks; read them again before acting, because the user or a MIDI controller can change the selection. Tools that drive " +
  "GarageBand's window need the Accessibility permission for the app running this server, and run one at a time. Files are written to " +
  "the output folder and never overwrite an existing file.";

export function toolDefinitions(ctx: Context, env = ctx.env): ToolDefinition[] {
  const tools = [
    ...coreTools(ctx),
    ...performanceTools(ctx),
    ...productionTools(ctx,env),
    ...projectTools(ctx),
    ...trackTools(ctx),
    ...mixingTools(ctx),
    ...soundTools(ctx),
    ...loopTools(ctx),
    ...composeTools(ctx),
    ...scoreTools(ctx, env),
    ...analysisTools(ctx), ...inventoryTools(), ...stemTools(ctx),
    ...playTools(ctx),
    ...uiTools(ctx),
    ...controlTools(ctx),
    ...networkTools(ctx),
  ];
  return [...tools, ...workflowTools(ctx, tools, env)];
}

export function createGarageBandRegistry(options: { env?: NodeJS.ProcessEnv; context?: Context; lock?: <T>(task: () => Promise<T>) => Promise<T> } = {}): Registry {
  const env = options.env ?? process.env;
  const context = options.context ?? defaultContext(env);
  return createRegistry({
    definitions: toolDefinitions(context, env),
    instructions: INSTRUCTIONS,
    version: VERSION,
    env,
    ...(options.lock ? { lock: options.lock } : {}),
  });
}

export { midiRegions } from "./svedki/band/midi.js";
export { parseProjectData } from "./svedki/band/projectdata.js";
export type { Context } from "./context.js";
export { defaultContext } from "./context.js";
export type { Registry, ToolDefinition } from "./registry.js";
