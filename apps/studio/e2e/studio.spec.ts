import { test as base, expect, type Page } from "@playwright/test";
import { AxeBuilder } from "@axe-core/playwright";
import { mkdtemp, readFile, rm, realpath } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createHost, serveLocal, type Tool } from "@snoop/host";

const fixtureUrl = new URL("../../../tests/fixtures/model-api.mjs", import.meta.url);
type Fixture = {
  stalePreview?: boolean;
  takes?: unknown[];
  chatMessages: string[];
  selections: number;
  patchPages: number[];
  failPalette?: boolean;
  midiUnavailable?: boolean;
  manualMissing?: boolean;
  writes: unknown[];
  baseUrl: string;
  calls: string[];
  prompts: boolean[];
  errors: string[];
  simulateLookup: () => void;
};
const test = base.extend<{ studio: Fixture }>({
  studio: async ({ page }, use) => {
    const dir = await realpath(await mkdtemp(join(tmpdir(), "studio-")));
    const provider = await (await import(fixtureUrl.href)).fakeProvider();
    const s: Fixture = {
      baseUrl: provider.baseUrl,
      chatMessages: [],
      selections: 1,
      patchPages: [],
      writes: [],
      calls: [],
      prompts: [],
      errors: [],
      simulateLookup: () => {
        provider.config.answer = ({
          call,
          lastResult,
        }: {
          call: (name: string, args: object, id: string) => unknown;
          lastResult?: string;
        }) =>
          lastResult ? call("gb_launch", {}, "launch") : call("snoop_search_tools", { query: "gb_launch" }, "search");
      },
    };
    const groups = [
      "Bass",
      "Drum Kit",
      "Electronic Drum Kit",
      "Guitar",
      "Keyboards",
      "Mallet",
      "Orchestral",
      "Percussion",
      "Piano",
      "Synthesizer",
      "Vintage B3 Organ",
      "Vintage Clav",
      "Vintage Electric Piano",
      "Vintage Mellotron",
      "World",
      "z01 Arpeggiator",
    ];
    const patches = Array.from({ length: 201 }, (_, i) => ({
      category: i === 200 ? "Instrument/Synthesizer/Lead" : "Instrument/" + groups[i % groups.length],
      name: i === 200 ? "Glass Lead" : "Sound " + (i + 1),
      source: "factory",
    }));
    const unit = { name: "Studio Instrument Collection", manufacturer: "Akai", code: "unit" };
    const devices: Record<string, unknown> = {
      gb_sound_palette: {},
      gb_list_tracks: {},
      gb_set_sound: {},
      gb_list_plugins: { total: 1, items: [unit] },
      akai_studio_instruments: { matches: [unit], candidates: [unit] },
      sic_search_presets: { window: "Keys", current: "Original", totalVisible: 1, presets: [{ name: "Stage Piano", reasons: ["Piano"], score: 1 }] },
      sic_load_preset: {},
      lmms_list_instruments: {
        nativePlugins: [{ id: "kicker", family: "Kick drum synthesis" }],
        builtInVoices: ["bass", "preset"],
        factoryPresets: ["Kicker/Short.xpf"],
        zynPresets: 1,
      },
      lmms_list_presets: ["ZynAddSubFX/Brass/0001-Soft Brass.xiz"],
      lmms_list_soundfonts: { soundfonts: [{ path: "Folder/Kit.sf2", location: "workspace" }] },
      lmms_list_drum_kits: { kits: { stock: { kick: "kick.ogg" } } },
      lmms_atelier_list_instruments: {
        instruments: [
          { id: "bass", role: "generator" },
          { id: "effect", role: "processor" },
        ],
      },
      gb_check_permissions: {
        garageBand: { installed: true, running: true },
        helpers: { ax: true, garageBand: true },
        accessibility: false,
        automation: "unchecked",
        fix: [],
      },
      lmms_environment: { lmmsFound: true, lmmsVersion: "fixture" },
      akai_detect_mpk: { found: false, musicReady: false, service: "available" },
      akai_midi_ports: { inputs: ["Fixture MIDI"], musicalInputs:["Fixture MIDI"] },
      mpcbeats_status: { installed: false, running: false },
      inmusic_verify_setup: {observed:{center:{installed:false,downloaded:true},mpc:{mpc3:false},instruments:[],ports:{music:true,daw:false}},steps:["Install Software Center."],pending:["Confirm activation."]},
      akai_daw_profile:{setup:"Use the red DAW preset.",test:["knobs","pads"]},
      gb_status:{documents:[{name:"Unit.band",path:"/tmp/Unit.band"}]},
      gb_get_project_settings:{tempo:96,timeSignature:"4/4"},
      gb_get_mix:{tracks:[{track:1,name:"Drum kit",muted:false,soloed:false,volume:173,pan:64}]},
      gb_transport:{recording:false,cycle:false,playing:false,bar:1,beat:1},
      lmms_live_inspect:{name:"Unit.mmp",project_token:"fixture",playing:false,paused:false,position:0,tempo:96,numerator:4,denominator:4,ticks_per_bar:192,tracks:[{index:0,name:"Rhythm",type:"instrument",track_id:4,muted:true,solo:false,clips:[]}]},
      gb_launch: { launched: true },
      gb_set_metronome: {},
      gb_set_track: {},
      gb_new_project: {},
      gb_list_sounds: {},
      gb_export_song: {},
      gb_delete_track: { removed: true },
      gb_uncertain: {},
    };
    const fields: Record<string, Tool["inputSchema"]> = {
      gb_set_metronome: { type: "object", required: ["on"], properties: { on: { type: "boolean" } } },
      gb_delete_track: {
        type: "object",
        required: ["track", "name"],
        properties: { track: { type: "integer", minimum: 1 }, name: { type: "string", minLength: 1 } },
      },
      gb_set_track: {
        type: "object",
        required: ["tracks"],
        properties: {
          tracks: {
            type: "array",
            minItems: 1,
            items: {
              type: "object",
              required: ["track"],
              properties: {
                track: { type: "integer", minimum: 1 },
                volume: { type: "integer", minimum: 0, maximum: 233 },
                mute: { type: "boolean" },
              },
            },
          },
        },
      },
    };
    const tools: Tool[] = Object.entries(devices).map(([name, value]) => ({
      name,
      provider: name.startsWith("gb_") ? "garageband" : name.startsWith("lmms_") ? "lmms" : "akai",
      toolset:
        name === "gb_list_sounds" ? "gb.sounds" : name === "gb_set_track" ? "gb.mixing" : name.split("_")[0] + ".core",
      description: name,
      risk: [
        "gb_launch",
        "gb_set_track",
        "gb_set_metronome",
        "gb_uncertain",
        "gb_set_sound",
        "sic_load_preset",
      ].includes(name)
        ? "write"
        : name === "gb_delete_track"
          ? "destructive"
          : "read",
      inputSchema: fields[name] ?? { type: "object", properties: {} },
      validate: async (args) => args,
      run: async (args) => {
        s.calls.push(name);
        if (name === "akai_detect_mpk" && s.midiUnavailable)
          return { found: false, musicReady: false, service: "unavailable" };
        if (name === "gb_sound_palette") {
          if (s.failPalette) throw Error("Library temporarily offline");
          const offset = Number(args.offset);
          s.patchPages.push(offset);
          return { total: patches.length, items: patches.slice(offset, offset + Number(args.limit)) };
        }
        if (name === "gb_list_tracks")
          return { tracks: Array.from({ length: s.selections }, (_, i) => ({ track: i + 3, selected: true })) };
        if (
          name === "gb_set_sound" ||
          name === "sic_load_preset" ||
          name === "gb_set_metronome" ||
          name === "gb_set_track"
        )
          s.writes.push(args);
        if (name === "gb_uncertain") throw Error("Unknown outcome: readback failed");
        if (name === "gb_check_permissions") s.prompts.push(!args.passive);
        return value;
      },
    }));
    const host = await createHost({
      ephemeral: true,
      env: { SNOOP_SONGS_DIR: dir, SNOOP_STATE_DIR: dir },
      ports: [{ tools, async close() {} }],
    });
    const server = await serveLocal(host.dispatcher);
    try {
      page.on("pageerror", (e) => s.errors.push(e.message));
      await page.exposeFunction(
        "hostFixture",
        async (cmd: string, args: { method: string; path: string; body?: unknown; request: boolean; pane: string }) => {
          if (cmd === "open_manual") {
            s.calls.push(cmd);
            if (s.manualMissing) throw Error("The manual is missing.");
            return;
          }
          if (cmd === "permissions") {
            s.prompts.push(args.request);
            return { accessibility: false, screenCapture: false, garageBand: "not requested", systemEvents: "not requested" };
          }
          if (cmd === "settings") {
            s.calls.push(args.pane);
            return;
          }
          if (cmd === "studio_ready") return;
          if (cmd !== "host_request" || !args.path.startsWith("/v1/")) throw new Error("Unexpected IPC");
          if (args.path==="/v1/chat") s.chatMessages.push((args.body as {message:string}).message);
          if (s.takes && args.path === "/v1/call") {
            const name = (args.body as { name: string }).name;
            if (name === "snoop_music_history") return { state: "succeeded", result: s.takes };
            if (name === "snoop_music_select_clip")
              return { state: "succeeded", result: { seconds: 20, sha256: "0".repeat(64), peaks: [0.1, 0.9] } };
          }
          const res = await fetch(server.url + args.path, {
            method: args.method,
            headers: { authorization: "Bearer " + server.ownerToken, "content-type": "application/json" },
            body: JSON.stringify(args.body),
            redirect: "error",
          });
          const data = (await res.json()) as { error?: string };
          if (!res.ok) throw Error(data.error);
          if (s.stalePreview && args.path.endsWith("/preview")) return { ...data, inputDigest: "0".repeat(64) };
          return data;
        },
      );
      await page.addInitScript(() =>
        Object.defineProperty(window, "__TAURI_INTERNALS__", { value: { invoke: Reflect.get(window, "hostFixture") } }),
      );
      await page.goto("/");
      await expect(page.getByRole("button", { name: "LMMS · Ready" })).toBeVisible();
      await use(s);
      expect(s.errors).toEqual([]);
    } finally {
      await server.close();
      await host.close();
      await provider.close();
      await rm(dir, { recursive: true, force: true });
    }
  },
});
function click(p: Page, name: string) {
  return p.getByRole("button", { name, exact: true }).click({ timeout: 4500 });
}
const input = (p: Page) => p.getByLabel("Message Snoop");
async function send(p: Page, text: string) {
  await input(p).fill(text);
  await input(p).press("Enter");
}
async function screen(page: Page, name: string) {
  // Audit the visible state. Sampling halfway through a dialog's fade can
  // report transient low contrast, especially without screenshot capture.
  await page.evaluate(async () => {
    await document.fonts.ready;
    await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
    await Promise.allSettled(
      document
        .getAnimations()
        .filter((animation) => Number.isFinite(animation.effect?.getComputedTiming().endTime))
        .map((animation) => animation.finished),
    );
  });
  if (process.env.SNOOP_SCREENSHOTS)
    await page.screenshot({ path: join(process.env.SNOOP_SCREENSHOTS, name + ".png") });
  const ax = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21aa"]).analyze();
  expect.soft(ax.violations.map((v) => [v.id, v.nodes.map((n) => n.target)])).toEqual([]);
  expect
    .soft(
      await page.evaluate(() =>
        [...document.querySelectorAll(".bar,.shell,.studio,.composerActions,dialog[open]")]
          .filter((el) => el.scrollWidth > el.clientWidth + 1)
          .map((el) => el.className),
      ),
    )
    .toEqual([]);
}
test("passive startup, connections, shortcuts and minimum window", async ({ page, studio }) => {
  await screen(page, "studio");
  expect(studio.prompts.every((x) => !x)).toBe(true);
  await page.setViewportSize({ width: 830, height: 610 });
  await screen(page, "compact");
  await click(page, "Toggle sidebar");
  await click(page, "Check devices");
  await screen(page, "connections");
  await expect(page.getByText("Connect one MPK mini IV music input over USB and refresh.")).toBeVisible();
  studio.midiUnavailable = true;
  await click(page, "Refresh devices");
  await expect(page.getByText("MIDI unavailable", { exact: true })).toBeVisible();
  await expect(page.getByText(/Snoop could not open CoreMIDI/)).toBeVisible();
  await expect(page.getByText("Bundled helpers")).toBeVisible();
  expect(studio.prompts.every((x) => !x)).toBe(true);
  await click(page, "Open Accessibility");
  expect(studio.calls).toContain("accessibility");
  await expect(page.getByText(/Screen capture · not granted/)).toBeVisible();
  await click(page, "Open Recording Settings");
  expect(studio.calls).toContain("screenCapture");
  expect(studio.prompts.every((x) => !x)).toBe(true);
  await click(page, "Request Automation");
  await expect.poll(() => studio.prompts.filter(Boolean).length).toBe(2);
  await page.keyboard.press("Escape");
  await page.keyboard.press("Control+k");
  await page.getByText("/songs", { exact: true }).click();
  await input(page).press("Enter");
  await page
    .getByRole("log")
    .getByRole("button", { name: /^Browse saved songs / })
    .click();
  await expect(page.getByRole("dialog").getByText("Browse saved songs", { exact: true })).toBeVisible();
  await page.getByRole("dialog").getByText("Technical details", { exact: true }).click();
  await expect(page.getByRole("dialog").locator("pre").last()).toContainText("snoop_list_songs");
  await click(page, "Close");
});
test("save a beat, edit a copy, revisit history and prepare capture", async ({ page, studio }) => {
  await click(page, "Create a beat");
  await page.getByLabel("Song title").fill("Summer night");
  await click(page, "Create song");
  await expect(page.getByText("Summer night · Revision 1")).toBeVisible();
  await click(page, "Songs");
  await screen(page, "songs");
  await click(page, "Edit as copy");
  await page.getByLabel("Starting tempo").fill("113");
  await click(page, "Save new revision");
  await expect(page.getByText("Summer night · Revision 2")).toBeVisible();
  await click(page, "Songs");
  await expect(page.getByText(/113 BPM/)).toBeVisible();
  await page.getByLabel("Revision", { exact: true }).selectOption("1");
  await expect(page.getByText(/96 BPM/)).toBeVisible();
  await expect(page.getByText("Edit as copy")).toHaveCount(0);
  await page.getByLabel("Revision", { exact: true }).selectOption("2");
  await click(page, "Export MIDI");
  await expect(input(page)).toHaveValue(/\/export .*summer-night.*2.*midi/);
  await input(page).press("Enter");
  await page
    .getByRole("log")
    .getByRole("button", { name: /^Export a song / })
    .click();
  await expect(page.getByRole("dialog").getByText("Export a song", { exact: true })).toBeVisible();
  await page.getByRole("dialog").getByText("Technical details", { exact: true }).click();
  await expect(page.getByRole("dialog").locator("pre").last()).toContainText("snoop_export");
  await click(page, "Close");
  await click(page, "New chat");
  await expect(page.getByText("Summer night · Revision 2")).toBeVisible();
  await click(page, "Remove song context");
  await click(page, "Record MIDI");
  await page
    .getByRole("main")
    .getByRole("button", { name: /summer-night/ })
    .click();
  await click(page, "Use in Studio");
  await click(page, "Record MIDI");
  await page.getByLabel("Input port").selectOption("Fixture MIDI");
  await click(page, "Prepare capture");
  await expect(input(page)).toHaveValue(/\/capture .*summer-night.*Fixture MIDI/);
  expect(studio.calls).not.toContain("akai_record");
});
test("tool browser, exact approval, rejection and activity", async ({ page, studio }) => {
  await click(page, "Tools");
  await click(page, "GarageBand");
  await page.getByLabel("Search tools").fill("launch");
  await page.getByRole("button", { name: /^Open GarageBand / }).click();
  await expect(page.getByText("Input schema")).toBeHidden();
  await page.getByText("Technical details", { exact: true }).click();
  await click(page, "Insert command");
  await expect(input(page)).toHaveValue("/call gb_launch {}");
  await input(page).press("Enter");
  await expect(page.getByRole("dialog")).toContainText("Input SHA-256");
  await screen(page, "approval");
  expect(studio.calls).not.toContain("gb_launch");
  await click(page, "Approve once");
  await expect(page.getByRole("log")).toContainText("succeeded");
  expect(studio.calls.filter((n) => n === "gb_launch")).toHaveLength(1);
  await send(page, '/call gb_delete_track {"track":2}');
  await expect(page.getByRole("dialog")).toContainText('"track": 2');
  await click(page, "Reject");
  await click(page, "Activity");
  await expect(page.getByRole("main")).toContainText(/cancel/);
  expect(studio.calls).not.toContain("gb_delete_track");
});
test("discover, probe, select, chat with a local fixture, and remove a model", async ({ page, studio }) => {
  await send(page, "What can Snoop do?");
  await page.getByLabel("API base URL").fill(studio.baseUrl);
  await click(page, "Discover");
  await expect(page.getByLabel("Model ID")).toHaveValue("music-model");
  await page.getByLabel("Profile name").fill("studio-one");
  await screen(page, "models");
  await click(page, "Test and save");
  await expect(page.getByText("studio-one", { exact: true }).first()).toBeVisible();
  if (await page.getByText("Use model").count()) await click(page, "Use model");
  await expect(page.getByText("Active", { exact: true })).toBeVisible();
  await click(page, "Close");
  await input(page).press("Enter");
  await expect(page.getByRole("log")).toContainText("Checked.");
  await click(page, "Instruments");
  await click(page, "Use Current GarageBand track in chat");
  await send(page, "What sound should I use?");
  await expect(page.getByRole("log")).toContainText("Hello.");
  expect(studio.chatMessages.at(-1)).toContain("Keep its existing sound.");
  await click(page, "Remove instrument");
  await click(page, "Instruments");
  await page.getByLabel("Search instruments").fill("glass lead");
  await expect(page.getByText("Glass Lead")).toBeVisible();
  await page.getByLabel("Search instruments").press("Enter");
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await send(page, "Identify my preference");
  await expect.poll(() => studio.chatMessages.at(-1)).toContain('"name":"Glass Lead"');
  expect(studio.chatMessages.at(-1)).not.toContain("Instrument/Synthesizer");
  await expect(page.getByRole("log").getByText("Hello.", { exact: true })).toHaveCount(2);
  await click(page, "Remove instrument");
  await screen(page, "chat");
  studio.simulateLookup();
  await send(page, "Launch GarageBand");
  await click(page, "Reject");
  expect(studio.calls).not.toContain("gb_launch");
  expect(studio.chatMessages.at(-1)).toBe("Launch GarageBand");
  await click(page, "Model settings");
  await click(page, "Remove studio-one");
  await click(page, "Delete profile and key");
  await expect(page.getByText("studio-one", { exact: true })).toHaveCount(0);
});
test("browser alone cannot access the local engine", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByRole("alert")).toContainText("Open Snoop.app");
  await expect(page.getByRole("button", { name: "Send message" })).toBeDisabled();
});

test("a stale preview cannot authorize a different input", async ({ page, studio }) => {
  studio.stalePreview = true;
  await send(page, "/call gb_launch {}");
  await click(page, "Approve once");
  await expect(page.getByRole("dialog").getByRole("alert")).toContainText("check Activity");
  await expect(page.getByRole("button", { name: "Approve once" })).toBeDisabled();
  expect(studio.calls).not.toContain("gb_launch");
});
test("a lost write response warns the owner and is never replayed", async ({ page, studio }) => {
  await send(page, "/call gb_uncertain {}");
  await click(page, "Approve once");
  await expect(page.getByRole("log")).toContainText("Check the destination before retrying");
  await click(page, "Activity");
  await click(page, "Refresh");
  await expect(page.getByRole("main")).toContainText("unknown outcome");
  expect(studio.calls.filter((x) => x === "gb_uncertain")).toHaveLength(1);
});
async function checkCards(page: Page, stacked: boolean) {
  await page.evaluate(() => document.fonts.ready);
  const grid = page.locator(".workspace");
  const result = await grid.evaluate((root) => {
    const modules = [...root.querySelectorAll(".module")];
    const overflow = [root, ...modules]
      .filter((el) => el.scrollWidth > el.clientWidth + 1)
      .map((el) => el.className);
    const cards = modules.map((el) => el.getBoundingClientRect());
    const [first, second] = cards;
    if (!first || !second) throw new Error("Expected two workspace cards");
    const overlaps = cards.some((rect, i) =>
      cards
        .slice(i + 1)
        .some(
          (other) =>
            rect.left < other.right &&
            rect.right > other.left &&
            rect.top < other.bottom &&
            rect.bottom > other.top,
        ),
    );
    return {
      overflow,
      overlaps,
      stacked: second.top >= first.bottom,
      aligned: first.top === second.top,
      sameLeft: first.left === second.left,
    };
  });
  expect(result).toEqual({ overflow: [], overlaps: false, stacked, aligned: !stacked, sameLeft: stacked });
}

test("Music and Akai cards align, stack and keep setup and favorites accessible", async ({ page, studio }) => {
  await click(page, "Music");
  await expect(page.getByRole("heading", { name: "No takes yet" })).toBeVisible();
  await checkCards(page, false);
  await expect(page.getByRole("button", { name: "Review generation" })).toBeInViewport({ ratio: 1 });
  await screen(page, "music-cards");
  await click(page, "Favorites");
  await expect(page.getByRole("heading", { name: "No favorites yet" })).toBeVisible();
  await click(page, "Show all");
  await click(page, "Check all usage");
  await expect(page.locator(".usageCard [role=status]")).toContainText("0 requests");
  await page.setViewportSize({ width: 830, height: 610 });
  await page.getByText("Connect ACE-Step 1.5").press("Enter");
  await expect(page.getByLabel("Local worker or private GPU origin")).toBeVisible();
  await checkCards(page, true);
  await screen(page, "music-compact");
  await click(page, "Akai");
  await expect(page.locator(".controllerCard")).toContainText("Partial connection");
  await expect(page.locator(".controllerCard")).toContainText("Optional");
  await checkCards(page, true);
  await page.getByText("Owner checks", { exact: true }).press("Enter");
  await expect(page.getByText("Confirm activation.")).toBeVisible();
  await screen(page, "akai-compact");
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.getByText("Owner checks", { exact: true }).click();
  await checkCards(page, false);
  await screen(page, "akai-cards");
  await page.getByLabel("Sound, genre or track role").fill("Stage");
  await page.getByLabel("Sound, genre or track role").press("Enter");
  await expect(page.getByRole("button", { name: "Stage Piano" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Audition", exact: true })).toBeDisabled();
  await click(page, "Refresh preset index");
  await expect(page.getByRole("button", { name: "Save current to A" })).toBeEnabled();
  await checkCards(page, false);
  expect(studio.writes).toEqual([]);
});

test("Music keeps the queue visible when filtering and shows the selected take editor", async ({
  page,
  studio,
}) => {
  studio.takes = [
    { id: "running", state: "running", stage: "Processing", percent: 42 },
    { id: "queued", state: "queued", position: 1 },
    { id: "ready", state: "complete", seconds: 31.5 },
    { id: "saved", state: "complete", seconds: 20, favorite: true },
  ].map((j) => ({ provider: "ace-step", costLimitCents: 0, created: 1700000000000, ...j }));
  await click(page, "Music");
  await expect(page.locator(".queueSummary")).toContainText("Queue 2/10");
  await expect(page.getByRole("progressbar")).toHaveAttribute("value", "42");
  await expect(page.locator(".takeList .take")).toHaveCount(4);
  await click(page, "Favorites");
  await expect(page.locator(".takeList .take")).toHaveCount(3);
  await expect(page.getByRole("button", { name: "Stop processing" })).toHaveCount(2);
  await page.locator(".takeList .take").last().click();
  await expect(page.getByRole("button", { name: "Remove favorite" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Preview up to 30s" })).toBeEnabled();
  await checkCards(page, false);
  await page.setViewportSize({ width: 830, height: 610 });
  await checkCards(page, true);
  await screen(page, "music-queue");
  expect(studio.writes).toEqual([]);
});

test("guided Akai setup and music review stay local until approval",async({page,studio})=>{
 await click(page,"Akai");
 await expect(page.getByText("Install Software Center.")).toBeVisible();
 await expect(page.getByRole("button",{name:"Open Software Center"})).toBeDisabled();
 await page.getByLabel("Controller profile").selectOption("mpc3");
 await expect(page.getByText("Use the red DAW preset.")).toBeVisible();
 await click(page,"Music");
 await expect(page.getByRole("heading",{name:"Music Studio"})).toBeVisible();
 await page.getByLabel("Music engine").selectOption("udio");
 await expect(page.getByText(/No public API/)).toBeVisible();
 await page.getByLabel("Music engine").selectOption("ace-step");
 await page.getByText("Connect ACE-Step 1.5").click();
 await click(page,"Save settings");
 await page.getByLabel("Describe the music").fill("A quiet piano");
 await click(page,"Review generation");
 await expect(page.getByRole("dialog")).toContainText("A quiet piano");
 await expect(page.getByRole("dialog")).toContainText("127.0.0.1:8001");
 expect(studio.errors).toEqual([]);
});

test("shared session inspects only on request and binds both tracks after review", async ({page,studio})=>{
 await click(page,"Create a beat");
 await page.getByLabel("Song title").fill("North shore");
 await click(page,"Create song");
 await expect(page.getByText("North shore · Revision 1")).toBeVisible();
 await click(page,"Sessions");
 await expect(page.getByText("Offline",{exact:true})).toBeVisible();
 await click(page,"Review master tracks");
 await expect(page.getByLabel("Peak ceiling (dBTP)")).toHaveValue("-1");
 await click(page,"Request master");
 await expect(page.getByRole("dialog")).toContainText("snoop_master");
 await click(page,"Reject");
 expect(studio.calls).not.toContain("lmms_master_audio");
 await click(page,"Review move");
 await expect(page.getByRole("dialog")).toContainText("deltaTicks");
 await click(page,"Reject");
 expect(studio.calls).not.toContain("gb_transport");
 await click(page,"Inspect open projects");
 await expect(page.getByLabel("GarageBand track")).toHaveValue("1");
 await click(page,"Link tracks");
 await expect(page.getByRole("dialog")).toContainText("Unit.mmp");
 await click(page,"Approve once");
 await expect(page.getByText("1 linked")).toBeVisible();
 await click(page,"Inspect open projects");
 await expect(page.getByRole("button",{name:"Play both"})).toBeVisible();
 await screen(page,"sessions");
 await page.setViewportSize({width:830,height:610});
 await screen(page,"sessions-small");
 await click(page,"Play both");
 await expect(page.getByRole("dialog")).toContainText("play");
 await click(page,"Reject");
 expect(studio.calls).not.toContain("lmms_live_transport");
 expect(studio.errors).toEqual([]);
});

test("Instruments browses every page, keeps a draft and requires review for a patch", async ({ page, studio }) => {
  expect(studio.calls).not.toContain("gb_sound_palette");
  await input(page).fill("Keep my draft");
  await click(page, "Instruments");
  await expect(page.getByLabel("Search instruments")).toBeFocused();
  await expect(page.getByText("201 sounds")).toBeVisible();
  expect(studio.patchPages).toEqual([0, 200]);
  await expect(page.locator(".soundTiles svg")).toHaveCount(16);
  const outlines = await page.locator(".soundTiles svg").evaluateAll((icons) => icons.map((icon) => icon.innerHTML));
  expect(new Set(outlines).size).toBe(16);
  await screen(page, "instruments");
  await click(page, "Browse Synthesizer");
  await page.getByLabel("Search instruments").fill("glass");
  await click(page, "Use Glass Lead in chat");
  await expect(input(page)).toHaveValue("Keep my draft");
  await expect(input(page)).toBeFocused();
  expect(studio.calls).not.toContain("gb_list_tracks");
  await screen(page, "instrument-selected");
  studio.selections = 2;
  await click(page, "Review change");
  await expect(page.getByRole("alert")).toContainText("Select exactly one");
  studio.selections = 1;
  await click(page, "Review change");
  await expect(page.getByRole("dialog")).toContainText("Glass Lead");
  expect(studio.writes).toEqual([]);
  await click(page, "Reject");
  expect(studio.writes).toEqual([]);
  await click(page, "Review change");
  await click(page, "Approve once");
  await expect.poll(() => studio.writes).toEqual([{ track: 3, choose: "Glass Lead", search: "Glass Lead" }]);
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await send(page, "/help");
  await expect.poll(() => studio.chatMessages.at(-1)).toBe("/help");
  await click(page, "New chat");
  await expect(page.getByLabel("Remove instrument")).toHaveCount(0);
});
test("Instruments switches libraries, loads Akai presets on request and supports keyboard dismissal", async ({
  page,
  studio,
}) => {
  await page.setViewportSize({ width: 830, height: 610 });
  await click(page, "Instruments");
  await expect(page.getByText("201 sounds")).toBeVisible();
  await screen(page, "instrument-compact");
  await page.keyboard.press("Escape");
  await expect(page.getByRole("button", { name: "Instruments", exact: true })).toBeFocused();
  await click(page, "Instruments");
  await click(page, "LMMS");
  await expect(page.getByLabel("Browse SoundFonts")).toBeVisible();
  await expect(page.getByLabel("Browse Drum kits")).toBeVisible();
  expect(studio.calls).not.toContain("lmms_atelier_list_instruments");
  await click(page, "Browse optional Atelier instruments");
  await expect(page.getByRole("dialog").getByText("1 sound", { exact: true })).toBeVisible();
  await click(page, "Back to LMMS instruments");
  await click(page, "Browse ZynAddSubFX");
  await click(page, "Use Soft Brass in chat");
  await expect(page.getByText("LMMS · Soft Brass")).toBeVisible();
  await click(page, "Instruments");
  await click(page, "Audio Units");
  await expect(page.getByText("Studio Instrument Collection")).toBeVisible();
  await page.getByRole("dialog").getByRole("button", { name: "Akai", exact: true }).click();
  await expect(page.getByText("1 sound", { exact: true })).toBeVisible();
  expect(studio.calls).not.toContain("sic_search_presets");
  await click(page, "Read presets from the open instrument window");
  await click(page, "Use Stage Piano in chat");
  await click(page, "Review change");
  expect(studio.writes).toEqual([]);
  await click(page, "Approve once");
  await expect.poll(() => studio.writes).toEqual([{ window: "Keys", expected: "Original", preset: "Stage Piano" }]);
});
test("Instruments recovers from a failed scan and filters the full library", async ({ page, studio }) => {
  studio.failPalette = true;
  await click(page, "Instruments");
  await expect(page.getByRole("dialog").getByRole("alert")).toContainText("Library temporarily offline");
  studio.failPalette = false;
  await click(page, "Retry");
  await page.getByLabel("Search instruments").fill("no match");
  await expect(page.getByText(/No matches/)).toBeVisible();
  await page.getByLabel("Search instruments").fill("lead glass");
  await expect(page.getByText("Glass Lead")).toBeVisible();
  await page.mouse.click(10, 10);
  await expect(page.getByRole("dialog")).toHaveCount(0);
});

test("Manual is available offline in both sidebar layouts and preserves the draft", async ({ page, studio }) => {
  const manual = page.getByRole("button", { name: "Manual", exact: true });
  await input(page).fill("Keep this draft");
  await page.context().setOffline(true);
  await expect(manual).toBeInViewport({ ratio: 1 });
  await manual.focus();
  await page.keyboard.press("Enter");
  await expect.poll(() => studio.calls.filter(x => x === "open_manual").length).toBe(1);
  await expect(input(page)).toHaveValue("Keep this draft");
  await page.setViewportSize({ width: 830, height: 610 });
  await expect(manual).toBeInViewport({ ratio: 1 });
  await click(page, "Toggle sidebar");
  await expect(manual).toBeInViewport({ ratio: 1 });
  studio.manualMissing = true;
  await manual.click();
  await expect(page.getByRole("alert")).toContainText("The manual is missing.");
  await click(page, "Dismiss manual error");
  await expect(input(page)).toHaveValue("Keep this draft");
  expect(studio.chatMessages).toEqual([]);
});

test("Manual downloads the same PDF in a browser without a host", async ({ page }) => {
  await page.goto("/");
  const download = page.waitForEvent("download");
  await click(page, "Manual");
  const file = await download;
  expect(file.suggestedFilename()).toBe("Snoop-Manual.pdf");
  const bytes = await readFile(await file.path());
  const expected = await readFile(new URL("../public/Snoop-Manual.pdf", import.meta.url));
  expect(bytes.equals(expected)).toBe(true);
});

test("Tools shows tasks and app names, keeps favorites and restores keyboard focus", async ({ page, studio }) => {
  await input(page).fill("Keep my song idea");
  await click(page, "Tools");
  const results = page.getByRole("list", { name: "Tools" });
  await expect(results).not.toContainText(/gb_|gb\.core|\bdestructive\b|\blmms_/);
  await page.getByRole("button", { name: /^Projects \d/ }).click();
  await expect(page.getByLabel("Category", { exact: true })).toHaveValue("Projects");
  await click(page, "Clear filters");
  await page.keyboard.press("Meta+f");
  const search = page.getByLabel("Search tools");
  await expect(search).toBeFocused();
  await search.fill("gb.launch");
  await expect(results.getByRole("listitem")).toHaveCount(1);
  const launch = page.getByRole("button", { name: /^Open GarageBand / });
  await launch.press("Enter");
  await expect(page.getByRole("dialog")).toHaveAccessibleName("Open GarageBand");
  await page.keyboard.press("Escape");
  await expect(launch).toBeFocused();
  await click(page, "Save Open GarageBand · GarageBand");
  await click(page, "Studio");
  await expect(input(page)).toHaveValue("Keep my song idea");
  await click(page, "Tools");
  await click(page, "Saved tools");
  await expect(results.getByRole("listitem")).toHaveCount(1);
  await expect(launch).toBeVisible();
  await click(page, "Unsave Open GarageBand · GarageBand");
  await expect(page.getByText("No saved tools yet")).toBeVisible();
  await click(page, "Show all tools");
  await search.fill("no such action here");
  await expect(page.getByText("No matching tools")).toBeVisible();
  await click(page, "Clear filters");
  await page.setViewportSize({ width: 830, height: 610 });
  await screen(page, "tool-library-compact");
  expect(studio.calls).not.toContain("gb_launch");
  expect(studio.writes).toEqual([]);
});

test("Tools runs read-only checks, prepares changes and preserves false and zero on approval", async ({
  page,
  studio,
}) => {
  await input(page).fill("Keep my draft");
  await click(page, "Tools");
  const search = page.getByLabel("Search tools");
  const dialog = page.getByRole("dialog");
  async function pick(name: string) {
    await search.fill(name);
    await page.locator(".toolPick").first().click();
  }
  await pick("gb_status");
  await click(page, "Run tool");
  await expect(dialog.getByText("Unit.band", { exact: true })).toBeVisible();
  await click(page, "Close");
  await pick("gb_set_metronome");
  await page.getByLabel("Setting", { exact: true }).selectOption({ label: "Off" });
  await click(page, "Continue");
  await expect(dialog.getByText("No", { exact: true })).toBeVisible();
  expect(studio.writes).toEqual([]);
  await click(page, "Approve once");
  await expect(dialog).toContainText("succeeded");
  expect(studio.writes).toEqual([{ on: false }]);
  await click(page, "Close");
  await pick("gb_set_track");
  await click(page, "Continue");
  await expect(dialog.getByRole("alert")).toContainText("Tracks");
  await click(page, "Add Tracks");
  await dialog.getByLabel("Track number").fill("2");
  await dialog.getByLabel("Volume").fill("0");
  await dialog.getByLabel("Mute").selectOption({ label: "Off" });
  await click(page, "Continue");
  await expect(dialog.getByText("Approve once")).toBeVisible();
  expect(studio.writes).toHaveLength(1);
  await click(page, "Approve once");
  await expect(dialog).toContainText("succeeded");
  expect(studio.writes[1]).toEqual({ tracks: [{ track: 2, volume: 0, mute: false }] });
  await click(page, "Close");
  await pick("gb_delete_track");
  await dialog.getByLabel("Track number").fill("2");
  await dialog.getByLabel("Name", { exact: true }).fill("Chorus");
  await screen(page, "delete-track");
  await click(page, "Continue");
  await expect(dialog.getByText("Chorus", { exact: true })).toBeVisible();
  await click(page, "Reject");
  await expect(dialog).toBeHidden();
  expect(studio.calls).not.toContain("gb_delete_track");
  await click(page, "Studio");
  await expect(input(page)).toHaveValue("Keep my draft");
  expect(studio.chatMessages).toEqual([]);
});

base("All standard and opt-in tools have searchable musician-facing entries", async ({ page }) => {
  // Axe checks all 395 catalogue entries before this test exercises the search dialogs.
  base.slow();
  const { inventory } = await import(new URL("../../../scripts/manual/registry.mjs", import.meta.url).href);
  const { tools }: { tools: Tool[] } = await inventory();
  await page.addInitScript((registry) => {
    Object.defineProperty(window, "__TAURI_INTERNALS__", {
      value: {
        invoke: async (op: string, { path, body }: { path?: string; body?: { name: string } } = {}) => {
          if (op === "permissions") return {};
          if (path === "/v1/tools") return registry;
          if (path === "/v1/models") return { active: null, profiles: [] };
          if (path === "/v1/call") return { state: "succeeded", result: body?.name === "snoop_list_songs" ? [] : {} };
          return [];
        },
      },
    });
  }, tools);
  await page.goto("/");
  await click(page, "Tools");
  const rows = page.locator(".toolPick");
  await expect(rows).toHaveCount(tools.length);
  const text = await rows.allInnerTexts();
  expect(
    text.filter((t) =>
      /\b(?:akai|gb|snoop|lmms|inmusic|mpcbeats|mpc3|sic)_|\bJSON\b|\b(?:read|write|destructive)\s*$|undefined/i.test(
        t,
      ),
    ),
  ).toEqual([]);
  await screen(page, "tools-all");
  await page.getByLabel("Search tools").fill("gb_transport");
  await rows.first().click();
  const dialog = page.getByRole("dialog");
  await expect(dialog.getByLabel("Bar number")).toHaveCount(0);
  await dialog.getByLabel("Action").selectOption({ label: "Go to bar" });
  await dialog.getByLabel("Bar number").fill("8");
  await dialog.getByLabel("Action").selectOption({ label: "Play" });
  await expect(dialog.getByLabel("Bar number")).toHaveCount(0);
  await dialog.getByText("Technical details", { exact: true }).click();
  await click(page, "Insert command");
  await expect(input(page)).toHaveValue('/call gb_transport {"action":"play"}');
  await click(page, "Tools");
  await page.getByLabel("Search tools").fill("gb_open_midi_as_new_project");
  await expect(rows).toHaveCount(1);
  await expect(rows.first()).toContainText("Start a project from MIDI");
  await rows.first().click();
  await expect(page.getByRole("dialog").locator("pre,code").first()).toBeHidden();
});
test("Production chooser keeps chat separate and reconnects an empty Snoop song",async ({page,studio})=>{
  await click(page,"New")
  const dialog=page.getByRole("dialog")
  await expect(dialog).toBeVisible()
  await dialog.getByLabel("Song title").fill("Morning light")
  await click(page,"Prepare new song")
  await click(page,"Create production")
  await expect(dialog.getByRole("status")).toContainText("Ready")
  await expect(dialog).toContainText("Morning light")
  await click(page,"End session and keep projects")
  await page.keyboard.press("Escape")
  await click(page,"New chat")
  await click(page,"Resume")
  await dialog.getByRole("button",{name:"Morning light"}).click()
  await expect(dialog.getByRole("status")).toContainText("Revision 2")
  await page.keyboard.press("Escape")
  await click(page,"Stop")
  expect(studio.writes).toEqual([])
})
test("Review a two-step local production edit with keyboard and no model",async({page,studio})=>{
 await page.emulateMedia({reducedMotion:"reduce"})
 await page.setViewportSize({width:990,height:700})
 await click(page,"New")
 const dialog=page.getByRole("dialog")
 await dialog.getByLabel("Song title").fill("Studio ".repeat(8).trim())
 await dialog.getByLabel("Starting tracks").selectOption("beat")
 await click(page,"Prepare new song")
 await click(page,"Create production")
 const plan=dialog.getByText("Plan edits & review activity")
 await plan.focus()
 await page.keyboard.press("Enter")
 await dialog.getByText("Manual plan · no model").click()
 await dialog.getByLabel("Also change tempo").check()
 await click(page,"Review manual plan")
 await expect(dialog).toContainText("waiting for user")
 await click(page,"Approve remaining steps")
 await expect(dialog).toContainText("Verified revision 4")
 await expect(dialog).toContainText("complete")
 await dialog.getByText(/Recovery & storage/).click()
 await click(page,"Inspect storage & verify revisions")
 await expect(dialog).toContainText("Revision 4 · Verified · protected")
 expect(await dialog.evaluate(x=>x.scrollWidth<=x.clientWidth)).toBe(true)
 expect(studio.writes).toEqual([])
})
