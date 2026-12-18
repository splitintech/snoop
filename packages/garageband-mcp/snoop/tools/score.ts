// extao15/garageband-llm-bridge at f3d12e8b2488 (MIT). No implicit app launches or URL access.
import { unwrap } from "./production.js";
import { createGbSong, GbSongInput } from "../svedki/mcp/gb-song.js";
import * as z from "zod/v4";
import { songToMidi } from "@snoop/midi";
import type { Context } from "../context.js";
import { inputFile } from "../config.js";
import { saveNew } from "../gb/files.js";
import { compileScore, specHelp, type Arrangement } from "../gb/score.js";
import { musicXML, readBounded, readScore } from "../gb/musicxml.js";
import { tabOptions, tabScore, recoverTab } from "../gb/tab.js";
import { defineTool, toolsetPolicy } from "../registry.js";
import { requireNoProject, requireTrusted, poll } from "../gb/state.js";

const spec = z.record(z.string(), z.unknown());
const path = z.string().min(1).max(4096);
const tab = z.string().min(1).max(500000);
const xml = z.string().min(1).max(8000000);
const { title, bpm } = tabOptions.shape;
function summary({ song }: Arrangement) {
  return {
    title: song.title,
    ppq: song.ppq,
    tempos: song.tempos,
    meters: song.meters,
    keys: song.keys,
    lengthTicks: song.lengthTicks,
    parts: song.parts.map((p) => ({ name: p.name, notes: p.kind === "midi" ? p.notes.length : 0 })),
  };
}
export function scoreTools(ctx: Context, env: NodeJS.ProcessEnv) {
  const resolve = (s: string) => inputFile(ctx.root, s);
  async function save(arr: Arrangement) {
    const midi = await saveNew(ctx.root, arr.song.title, ".mid", songToMidi(arr.song, undefined, arr.extras));
    return { midi, ...summary(arr) };
  }
  const image = async (file: string) => recoverTab(await ctx.ocr(resolve(file)));
  const readTab = async (file: string) => (await readBounded(resolve(file), 500000)).toString();
  const song = createGbSong({ workspaceDir: ctx.root });
  const allowed = toolsetPolicy(env);
  return [
    defineTool({
      name: "gb_score_spec_schema",
      description: "Get the score format and playable example, or create a Song JSON template by genre and key.",
      input: z.object({template:GbSongInput.options[5].omit({command:true}).optional()}),
      risk: "read",
      handler: async ({template}) => template ? unwrap(await song({...template,command:"template"})) : specHelp,
    }),
    defineTool({
      name: "gb_validate_score_spec",
      description: "Validate a JSON score and inspect timing and part counts. Writes nothing.",
      input: z.object({ spec, voice_leading:z.boolean().optional() }),
      risk: "read",
      handler: async ({ spec,voice_leading }) => "sections" in spec && "tracks" in spec ? unwrap(await song({command:"validate",song:spec,voice_leading})) : ({ valid: true, ...summary(compileScore(spec)) }),
    }),
    defineTool({
      name: "gb_score_spec_to_midi",
      description: "Write a multi-part score as a new MIDI file. See gb_score_spec_schema.",
      input: z.object({ spec, filename:z.string().optional() }),
      risk: "draft",
      handler: async ({ spec,filename }) => "sections" in spec && "tracks" in spec ? unwrap(await song({command:"render_midi",song:spec,filename:filename??"score.mid"})) : save(compileScore(spec)),
    }),
    defineTool({
      name: "gb_score_to_midi",
      description: "Import a partwise MusicXML string or local MusicXML/MXL file into a new MIDI file.",
      input: z
        .object({ xml: xml.optional(), path: path.optional(), title, bpm })
        .refine((q) => !!q.xml !== !!q.path, "Give xml or path."),
      risk: "draft",
      handler: async (q) => save(musicXML(q.xml ?? (await readScore(resolve(q.path!))), q.title, q.bpm)),
    }),
    defineTool({
      name: "gb_tab_to_midi",
      description: "Convert a six-string ASCII guitar tab to MIDI. Set arrange for bass and drums.",
      input: tabOptions
        .extend({ tab: tab.optional(), path: path.optional() })
        .refine((q) => !!q.tab !== !!q.path, "Give tab or path."),
      risk: "draft",
      handler: async (q) => save(tabScore(q.tab ?? (await readTab(q.path!)), q)),
    }),
    defineTool({
      name: "gb_image_to_tab",
      description: "Recognize a local tab image with offline Vision. Review the text and spacing.",
      input: z.object({ path }),
      risk: "read",
      handler: async (q) => image(q.path),
    }),
    defineTool({
      name: "gb_image_to_midi",
      description:
        "Read a local six-line tab image and save MIDI, optionally with bass and drums. Verify OCR before playing.",
      input: tabOptions.extend({ path }),
      risk: "draft",
      handler: async (q) => {
        const ocr = await image(q.path);
        return { ...(await save(tabScore(ocr.text, q))), ocr };
      },
    }),
    defineTool({
      name: "gb_make_music",
      description:
        "Compose from exactly one score spec, local JSON, MusicXML, tab or image. Optionally open as a new GarageBand project and export. Review image OCR first.",
      input: tabOptions.extend({
        spec: spec.optional(),
        jsonPath: path.optional(),
        scorePath: path.optional(),
        xml: xml.optional(),
        tab: tab.optional(),
        tabPath: path.optional(),
        imagePath: path.optional(),
        open: z.boolean().default(false),
        exportFormat: z.enum(["wav", "aiff", "mp3", "m4a"]).optional(),
      }),
      risk: "draft",
      ui: true,
      escalate: { when: "open", risk: "write" },
      handler: async (q) => {
        if ([q.spec, q.jsonPath, q.scorePath, q.xml, q.tab, q.tabPath, q.imagePath].filter(Boolean).length !== 1)
          throw new Error("Give exactly one music source.");
        if (q.exportFormat && !q.open) throw new Error("Export requires open.");
        if (q.open && (!allowed("gb.core") || q.imagePath))
          throw new Error("Opening requires gb.core and reviewed score or tab text.");
        const json =
          q.spec ?? (q.jsonPath ? spec.parse(JSON.parse((await readBounded(resolve(q.jsonPath))).toString())) : null);
        const ocr = q.imagePath ? await image(q.imagePath) : undefined;
        const arrangement = json
          ? compileScore({ ...json, title: q.title ?? json.title, bpm: q.bpm ?? json.bpm })
          : q.xml || q.scorePath
            ? musicXML(q.xml ?? (await readScore(resolve(q.scorePath!))), q.title, q.bpm)
            : tabScore(ocr?.text ?? q.tab ?? (await readTab(q.tabPath!)), q);
        const result = await save(arrangement);
        if (!q.open) return { ...result, ocr };
        await requireTrusted(ctx);
        await requireNoProject(ctx);
        await ctx.gb.openMidi(result.midi);
        const project = await poll(ctx, async () => (await ctx.gb.getStatus()).documents[0]);
        if (!project) throw new Error("MIDI saved to " + result.midi + ". Open outcome uncertain. Inspect GarageBand.");
        if (!q.exportFormat) return { ...result, project };
        const current = (await ctx.gb.getStatus()).documents[0];
        if (current?.path !== project.path || current?.name !== project.name)
          throw new Error("Project changed before export.");
        return { ...result, project, exported: await ctx.gb.exportSong(ctx.root, result.title, q.exportFormat) };
      },
    }),
  ];
}
