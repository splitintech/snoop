import { test as base, expect, type Page } from "@playwright/test";
import { AxeBuilder } from "@axe-core/playwright";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createHost, serveLocal, type Tool } from "@snoop/host";

const fixtureUrl = new URL("../../../tests/fixtures/model-api.mjs", import.meta.url);
type Fixture = {
  stalePreview?: boolean;
  baseUrl: string;
  calls: string[];
  prompts: boolean[];
  errors: string[];
  simulateLookup: () => void;
};
const test = base.extend<{ studio: Fixture }>({
  studio: async ({ page }, use) => {
    const dir = await mkdtemp(join(tmpdir(), "studio-"));
    const provider = await (await import(fixtureUrl.href)).fakeProvider();
    const s: Fixture = {
      baseUrl: provider.baseUrl,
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
    const devices: Record<string, unknown> = {
      gb_check_permissions: {
        garageBand: { installed: true, running: true },
        helpers: { ax: true, garageBand: true },
        accessibility: false,
        automation: "unchecked",
        fix: [],
      },
      lmms_environment: { lmmsFound: true, lmmsVersion: "fixture" },
      akai_detect_mpk: { found: false },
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
      gb_delete_track: { removed: true },
      gb_uncertain: {},
    };
    const tools: Tool[] = Object.entries(devices).map(([name, value]) => ({
      name,
      provider: name.startsWith("gb_") ? "garageband" : name.startsWith("lmms_") ? "lmms" : "akai",
      toolset: name.split("_")[0] + ".core",
      description: name,
      risk: ["gb_launch", "gb_uncertain"].includes(name)
        ? "write"
        : name === "gb_delete_track"
          ? "destructive"
          : "read",
      inputSchema: { type: "object", properties: {} },
      validate: async (args) => args,
      run: async (args) => {
        s.calls.push(name);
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
  await click(page, "Refresh devices");
  await expect(page.getByText("Bundled helpers")).toBeVisible();
  expect(studio.prompts.every((x) => !x)).toBe(true);
  await click(page, "Open Accessibility");
  expect(studio.calls).toContain("accessibility");
  await expect(page.getByText(/Screen capture · not granted/)).toBeVisible();
  await click(page, "Open Recording Settings");
  expect(studio.calls).toContain("screenCapture");
  expect(studio.prompts.every(x=>!x)).toBe(true);
  await click(page, "Request Automation");
  await expect.poll(() => studio.prompts.filter(Boolean).length).toBe(2);
  await page.keyboard.press("Escape");
  await page.keyboard.press("Control+k");
  await page.getByText("/songs", { exact: true }).click();
  await input(page).press("Enter");
  await expect(page.getByRole("log")).toContainText("snoop_list_songs");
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
  await expect(page.getByRole("log")).toContainText("snoop_export");
  await click(page, "New session");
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
  await page.getByLabel("Toolset").selectOption("gb.core");
  await page.getByLabel("Search tools").fill("launch");
  await page.getByText("gb_launch", { exact: true }).click();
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
  await screen(page, "chat");
  studio.simulateLookup();
  await send(page, "Launch GarageBand");
  await click(page, "Reject");
  expect(studio.calls).not.toContain("gb_launch");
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
