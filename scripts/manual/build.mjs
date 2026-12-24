import { readFile, writeFile, rename, rm } from "node:fs/promises";
import { createHash } from "node:crypto";
import { fileURLToPath } from "node:url";
import assert from "node:assert/strict";
import { chromium } from "@playwright/test";
import { inventory } from "./registry.mjs";
import { addNotation } from "./notation.mjs";
import { addCommands } from "./commands.mjs";
import { lessons } from "./walkthroughs.mjs";
import { glossary } from "./vocabulary.mjs";
import { actions } from "./actions.mjs";
import { prompts } from "./prompts.mjs";
import { describe } from "./descriptions.mjs";

const root = new URL("../../", import.meta.url);
const out = fileURLToPath(new URL("apps/studio/public/Snoop-Manual.pdf", root));
const manifest = new URL("manual.json", import.meta.url);
const { tools, standard, help } = await inventory();
const names = new Set(tools.map((t) => t.name));
const pages = [{ id: "cover" }, { id: "contents" }];
let section = "";
const pad = (n) => String(n).padStart(2, "0");
const esc = (s) => String(s).replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");
const data = (str) =>
  str
    .trim()
    .split("\n")
    .map((l) => l.split("|"));
const add = (id, title, lead, body) => pages.push({ id, title, lead, body, section });
const tip = (title, t) => '<div class="tip"><b>' + esc(title) + "</b>" + esc(t) + "</div>";
const rows = (cls, items) =>
  items
    .map(
      ([a, b]) =>
        '<div class="' +
        cls +
        '">' +
        (cls === "cmd" ? "<code>" + esc(a) + "</code>" : "<strong>" + esc(a) + "</strong>") +
        "<div>" +
        esc(b) +
        "</div></div>",
    )
    .join("");
const table = (header, items, cls = "") =>
  '<table class="' +
  cls +
  '"><thead><tr>' +
  header.map((x) => "<th>" + esc(x) + "</th>").join("") +
  "</tr></thead><tbody>" +
  items
    .map(
      (tr) =>
        "<tr" +
        (cls === "notes" && (tr[0] % 12 === 0 || tr[0] === 69) ? ' class="marker"' : "") +
        ">" +
        tr.map((x) => "<td>" + esc(x) + "</td>").join("") +
        "</tr>",
    )
    .join("") +
  "</tbody></table>";
const logo =
  '<svg viewBox="0 0 42 42" aria-hidden="true"><path d="M5 19v7m8-15v20m8-27v34m8-23v14m8-11v7" transform="rotate(17 21 21)" stroke="currentColor" stroke-width="4.6" stroke-linecap="round"/></svg>';
const jump = (id, text, sub = "") =>
  '<a class="jumprow" href="#' +
  id +
  '"><span>' +
  esc(text) +
  (sub ? "<small>" + esc(sub) + "</small>" : "") +
  "</span><b>p. @" +
  id +
  "@</b></a>";
const grid = (links) => '<div class="jumpgrid">' + links.join("") + "</div>";
const ctx = { add, esc, table, rows, tip, tools, help };
const count = (collection) => collection.reduce((sum, row) => sum + data(row.at(-1)).length, 0);
section = "01   /   Getting started";
lessons.forEach(([title, lead, block, heading, note], i) =>
  add("lesson" + i, title, lead, rows("lesson", data(block)) + tip(heading, note)),
);
section = "02   /   Prompt library";
add(
  "finder",
  "Choose a task",
  "Pick a topic to find eight ways to ask. Each example links to a related tool. A model may ask questions, propose several tools or simply explain the steps. You can always ask for a plan first.",
  grid(prompts.map(([title], i) => jump("prompts" + i, title))) +
    "<h3>Look up a term</h3>" +
    grid(glossary.map(([title], i) => jump("terms" + i, title))) +
    "<h3>Practice with a safe first request</h3>" +
    tip(
      "Start by reading",
      "Try “List the instruments available in LMMS. Don’t play anything.” If you have no model connected, enter /call lmms_list_instruments instead. Then inspect the result in Activity.",
    ),
);
let examples = 0;
prompts.forEach(([title, lead, block], i) =>
  add(
    "prompts" + i,
    title,
    lead,
    data(block)
      .map(([intent, text, tool]) => {
        assert(names.has(tool), "Unknown tool " + tool);
        return (
          '<div class="prompt"><strong>' +
          pad(++examples) +
          " / " +
          esc(intent) +
          "</strong><div>“" +
          esc(text) +
          '”<a href="#' +
          tool +
          '">' +
          tool +
          " · p. @" +
          tool +
          "@</a></div></div>"
        );
      })
      .join(""),
  ),
);
section = "03   /   Action words";
actions.forEach(([title, block], i) =>
  add(
    "actions" + i,
    title,
    "Use these words in everyday language. They describe what you want. Exact tool names and accepted command values appear in the next section and directory.",
    data(block)
      .map(
        ([kind, words, example]) =>
          '<div class="words"><strong>' +
          esc(kind) +
          "</strong><div>" +
          esc(words) +
          "<p>“" +
          esc(example) +
          "”</p></div></div>",
      )
      .join(""),
  ),
);
section = "04   /   Commands and shortcuts";
addCommands(ctx);
section = "05   /   Notes and timing";
addNotation(ctx);
section = "06   /   Glossary";
glossary.forEach(([title, block], i) =>
  add(
    "terms" + i,
    title,
    "Terms you may see in prompts, controls, tool inputs and results.",
    rows("term", data(block)),
  ),
);
section = "07   /   Tool directory";
const providers = { song: "Snoop", garageband: "GarageBand", lmms: "LMMS", akai: "Akai and MPC" };
const groups = Object.entries(providers).map(([id, name]) => [id, name, tools.filter((x) => x.provider === id)]);
assert.equal(groups.flatMap((x) => x[2]).length, tools.length);
add(
  "directory",
  "Find a tool by name",
  standard +
    " default operations and " +
    (tools.length - standard) +
    " optional operations are listed below. Search the PDF by exact name or choose a section. Each app’s tools are in alphabetical order.",
  groups
    .map(([id, name, items]) =>
      jump(
        id + "0",
        name + "   /   " + items.length + " tools",
        id === "song"
          ? "Songs, sessions, mastering and music jobs"
          : id === "garageband"
            ? "Library, editing, recording, plug-ins, mixing and export"
            : id === "lmms"
              ? "Saved projects, live editing, sound design and rendering"
              : "Controllers, Droplets, inMusic, MPC and Studio Instrument Collection",
      ),
    )
    .join("") +
    "<h3>Read an entry</h3>" +
    rows("lesson", [
      [
        "Tool name",
        "Use this exact spelling in Tools or after /schema. The group label identifies the toolset. Job means you may need to check status again later.",
      ],
      [
        "Risk",
        "Read, draft, write and destructive describe the default operation. An extra condition can raise the level. Always read the preview before approving.",
      ],
      [
        "Inputs",
        "The line lists required top-level fields. Some calls also require a combination of optional fields or a valid open project. Check /schema for the complete rules.",
      ],
      [
        "Optional",
        "The owner must enable this group in a supported configuration. Some features also require local software, accounts or access to a service.",
      ],
    ]) +
    tip(
      "About the counts",
      "The four external MCP discovery and calling controls are separate. Individual app tools and shared host operations are counted once each. Your installed configuration can expose fewer tools.",
    ),
);
const targets = {};
for (const [id, app, items] of groups) {
  const per = 8;
  const chunks = Math.ceil(items.length / per);
  for (let i = 0; i < chunks; i++) {
    // Balance page lengths so the last group never strands a single entry.
    const part = items.slice(Math.round((i * items.length) / chunks), Math.round(((i + 1) * items.length) / chunks));
    const key = id + i;
    const body = part
      .map((tool) => {
        const { name, toolset, risk, optional, inputSchema, escalate, job } = tool;
        assert(!targets[name]);
        targets[name] = pages.length + 1;
        const req = inputSchema.required ?? [];
        const more = escalate ? " · " + esc(escalate.when) + " may raise this to " + esc(escalate.risk) : "";
        assert(describe(tool).length < 170, name);
        return (
          '<div id="' +
          name +
          '" class="item"><div class="rowtop"><code>' +
          name +
          "</code><div>" +
          (optional ? '<span class="pill opt">Optional</span>' : "") +
          '<span class="pill ' +
          risk +
          '">' +
          esc(risk) +
          "</span></div></div>" +
          "<p>" +
          esc(describe(tool)) +
          "</p><small><b>" +
          toolset +
          "</b>" +
          (job ? " · Job" : "") +
          " · " +
          (req.length ? "Needs " + esc(req.join(", ")) : "Check schema for options") +
          more +
          "</small></div>"
        );
      })
      .join("");
    add(
      key,
      app + "   /   " + pad(i + 1) + " of " + pad(chunks),
      "Use /schema with a tool name to check input types, optional fields and limits.",
      body,
    );
  }
}
const numbers = Object.fromEntries(pages.map(({ id }, i) => [id, i + 1]));
assert.equal(Object.keys(numbers).length, pages.length);
const index = { ...numbers, ...targets };
const jumpGroup = (id, title, extra) => jump(id, title, extra);
pages[1] = {
  id: "contents",
  title: "What would you like to do?",
  section: "Contents",
  lead: "Select a chapter below. In Preview, open the table of contents or use Command + F to search for a word, tool name or pitch.",
  body:
    [
      jumpGroup(
        "lesson0",
        "01   /   Get started",
        "Studio, instruments, your MPK, shared projects, approvals and delivery",
      ),
      jumpGroup("finder", "02   /   Find a prompt", examples + " examples with links to their tools"),
      jumpGroup("actions0", "03   /   Choose action words", "Everyday alternatives for describing a task"),
      jumpGroup(
        "slash",
        "04   /   Type a command",
        "Slash commands, aliases, transport values and external assistants",
      ),
      jumpGroup("pitch", "05   /   Look up a note", "Keyboard, timing, drum names and the complete MIDI pitch range"),
      jumpGroup("terms0", "06   /   Decode jargon", count(glossary) + " definitions, grouped by topic"),
      jumpGroup(
        "directory",
        "07   /   Look up a tool",
        tools.length + " operations grouped by app, with required fields and risk",
      ),
    ].join("") +
    "<h3>Quick paths</h3>" +
    grid([
      jump("lesson3", "Keep my GarageBand synth"),
      jump("lesson5", "Capture a keyboard take"),
      jump("lesson6", "Link two music apps"),
      jump("lesson7", "Create a final master"),
      jump("lesson9", "Recover after an error"),
      jump("aliases", "List every command alias"),
      jump("midi32", "Find middle C"),
      jump("mcp", "Connect an external client"),
    ]),
};
const lines = Array.from({ length: 38 }, (_, i) => {
  const points = Array.from({ length: 211 }, (_, j) => {
    const t = j / 210,
      x = t * 698,
      s = Math.sin(t * Math.PI),
      y = 111 + s * (23 * Math.sin(t * 15 + i * 0.055) + 62 * Math.sin(t * 8 - i * 0.065) + 0.7 * (i - 19));
    return (j ? "L" : "M") + x.toFixed(1) + " " + y.toFixed(1);
  }).join("");
  return '<path d="' + points + '" stroke="' + (i < 20 ? "#ff666b" : "#cc2332") + '" opacity=".8" fill="none"/>';
}).join("");
const cover =
  '<section class="cover" id="cover"><div class="chapter"><div class="logo">' +
  logo +
  'Snoop</div><span class="label">Studio  /  macOS</span></div>' +
  "<h1>User <span>manual</span></h1><p>From your first keyboard take to a finished mix. A practical guide to prompts, instruments and shared sessions.</p>" +
  '<svg aria-hidden="true" class="waves" viewBox="0 0 698 222">' +
  lines +
  "</svg>" +
  '<div class="stats">' +
  [
    [examples, "Prompts"],
    [tools.length, "Tools"],
    [count(glossary), "Glossary entries"],
    [128, "MIDI pitches"],
  ]
    .map(([v, k]) => "<div><b>" + v + "</b><small>" + k + "</small></div>")
    .join("") +
  "</div>" +
  '<div class="jump"><span>December 2026  /  Desktop preview</span><a href="#contents">Open contents   →</a></div></section>';
const replaceNumbers = (html) =>
  html.replace(/@([a-zA-Z_0-9]+)@/g, (_, id) => {
    assert(index[id], id);
    return pad(index[id]);
  });
const doc =
  cover +
  pages
    .slice(1)
    .map(
      ({ id, title, lead, section: label, body }, i) =>
        '<section id="' +
        id +
        '"><main><header><b>' +
        logo +
        "Snoop</b><span>" +
        esc(label) +
        "</span></header><h2>" +
        esc(title) +
        "</h2>" +
        '<p class="lead">' +
        esc(lead) +
        "</p>" +
        replaceNumbers(body) +
        "</main>" +
        '<footer><a href="#contents">← Contents</a><a href="#finder">Prompt finder</a><a href="#directory">Tool directory</a><b>' +
        pad(i + 2) +
        " / " +
        pages.length +
        "</b></footer></section>",
    )
    .join("");
const css = await readFile(new URL("./manual.css", import.meta.url), "utf8");
const font = await readFile(
  new URL("node_modules/@fontsource-variable/dm-sans/files/dm-sans-latin-wght-normal.woff2", root),
);
const html =
  '<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Snoop Studio • User manual</title><style>@font-face{font-family:DM;font-weight:100 1000;src:url(data:font/woff2;base64,' +
  font.toString("base64") +
  ")}" +
  css +
  "</style></head><body>" +
  doc +
  "</body></html>";
const digest = (data) => createHash("sha256").update(data).digest("hex");
const metrics = {
  pages: pages.length,
  standard,
  optional: tools.length - standard,
  tools: tools.length,
  prompts: examples,
  terms: count(glossary),
  pitches: 128,
  source: digest(html),
};
async function verify(pdf, record) {
  assert.deepEqual(record, { ...metrics, pdf: digest(pdf) }, "Manual is out of date. Run npm run manual:build");
  assert.equal(pdf.subarray(0, 5).toString(), "%PDF-");
  assert.equal((pdf.toString("latin1").match(/\/Type\s*\/Page\b/g) ?? []).length, pages.length);
  console.log(JSON.stringify(record));
}
if (process.argv.includes("--check")) {
  await verify(await readFile(out), JSON.parse(await readFile(manifest, "utf8")));
} else {
  const browser = await chromium.launch({ headless: true });
  try {
    const page = await browser.newPage({ offline: true, viewport: { width: 816, height: 1056 } });
    await page.emulateMedia({ media: "print" });
    await page.setContent(html);
    const audit = await page.evaluate(async () => {
      await document.fonts.ready;
      const issues = [];
      if (!document.fonts.check("16px DM")) issues.push("Font missing");
      for (const link of document.links)
        if (!document.getElementById(link.getAttribute("href").slice(1))) issues.push("Missing target " + link.hash);
      for (const sheet of document.querySelectorAll("section")) {
        const body = sheet.querySelector("main");
        if (!body) continue;
        const end = () => Math.ceil(body.getBoundingClientRect().bottom - sheet.getBoundingClientRect().top);
        if (end() > 978) sheet.classList.add("compact");
        if (end() > 978) issues.push(sheet.id + " ends at " + end() + "px");
        for (const el of sheet.querySelectorAll("main, main *")) {
          if (el.clientWidth > 0 && el.scrollWidth > el.clientWidth + 2)
            issues.push(sheet.id + " wide " + el.textContent.slice(0, 40));
        }
      }
      return { issues, compact: document.querySelectorAll(".compact").length, links: document.links.length };
    });
    console.log(audit);
    assert.deepEqual(audit.issues, [], "Fix the PDF layout before publishing");
    const pdf = await page.pdf({ preferCSSPageSize: true, printBackground: true, outline: true, tagged: true });
    const record = { ...metrics, pdf: digest(pdf) };
    await verify(pdf, record);
    const tmp = out + "." + process.pid;
    try {
      await writeFile(tmp, pdf, { flag: "wx" });
      await rename(tmp, out);
    } finally {
      await rm(tmp, { force: true });
    }
    await writeFile(manifest, JSON.stringify(record, null, 2) + "\n");
  } finally {
    await browser.close();
  }
}
