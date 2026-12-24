import assert from "node:assert/strict";
export function addCommands({ add, rows, tip, tools, help, esc }) {
  const aliases = {
    capabilities: "Read the host’s feature summary and approval rules.",
    songs: "List local song IDs, history and latest revisions.",
    ports: "List MIDI endpoints before choosing an input or output.",
    inspect: "Read a specific song and revision. Supply songId and revision.",
    plan: "Preview a complete song object. For edits supply the latest baseRevision.",
    apply: "Create a new revision from the reviewed plan ID.",
    status: "Read the actual state inside the result for the supplied receipt ID.",
    capture: "Capture on a named port for durationSeconds into the specified song revision.",
    collect: "Collect the expected open GarageBand mix and isolated tracks.",
    garageband: "Open MIDI in a fresh GarageBand project. This route omits audio.",
    lmms: "Make a new LMMS project with MIDI and committed audio.",
    mpc: "Prepare a bundle for MPC Beats. Opening it is a separate step.",
    export: "Export a song revision using midi, mix or stems as the format.",
  };
  assert.deepEqual(Object.keys(aliases).sort(), Object.keys(help.aliases).sort());
  add(
    "slash",
    "Commands you can type",
    "Type these in Studio. Slash commands work without an AI model. Choose Tools for the current list. A command can still create files, use a network service or require review.",
    rows("cmd", [
      ["/help", "List command forms and aliases."],
      ["/tools", "List enabled tools. Add a word such as synth to search."],
      [
        "/schema TOOL",
        "Read the exact fields, allowed values and required inputs. Use the full name or an alias without its slash.",
      ],
      [
        "/call TOOL JSON",
        "Call an enabled tool by its full name. You may omit the JSON object when no inputs are needed.",
      ],
      [
        "/send APP JSON",
        "Send a revision to garageband, lmms or mpc. This uses the same tools as the destination aliases.",
      ],
    ]) +
      "<h3>Try these read-only examples</h3>" +
      rows("cmd", [
        ["/tools preset", "Find operations with preset in their name, description or group."],
        ["/schema gb_set_sound", "Inspect the patch-change fields without changing a track."],
        ['/call gb_sound_palette {"limit":5}', "Read up to five local patch candidates."],
        ["/call lmms_list_instruments", "Inspect the available LMMS instruments."],
        [
          '/call gb_check_permissions {"passive":true}',
          "Check GarageBand access while skipping the Automation prompt.",
        ],
        ["/schema inspect", "Read the schema behind the /inspect alias."],
      ]) +
      tip(
        "Copying a command",
        "Paste only the command into Studio. Keep the first slash, straight double quotes and exact field names. Use a single JSON object. A line break in the PDF does not belong in a tool name.",
      ),
  );
  const zero = new Set(["capabilities", "songs", "ports"]);
  add(
    "aliases",
    "All thirteen shortcuts",
    "These aliases run the same operations as /call. Where JSON appears, replace it with an object that matches the tool’s schema. Use /songs to find a real song ID.",
    Object.entries(aliases)
      .map(([name, usage]) => {
        const tail = zero.has(name) ? "" : name === "apply" ? " PLAN_ID" : name === "status" ? " RECEIPT_ID" : " JSON";
        const tool = help.aliases[name];
        return (
          '<div class="cmd"><div><code>/' +
          name +
          tail +
          '</code><small><a href="#' +
          tool +
          '">' +
          tool +
          "</a></small></div><div>" +
          esc(usage) +
          "</div></div>"
        );
      })
      .join("") +
      tip(
        "Use real identifiers",
        'For example, /inspect {"songId":"demo","revision":1} only works if demo exists at revision 1. After /plan, read its planId before deciding to run /apply. A plan ID and a receipt ID are different.',
      ),
  );
  const values = tools
    .filter((t) => t.inputSchema.properties?.action?.enum)
    .map((t) => [t.name, t.inputSchema.properties.action.enum.join(", ")]);
  add(
    "literals",
    "Exact action values",
    "In conversation you can say “start again” or “keep going.” In a structured command the action field must match one of the tool’s accepted values. These lists come from the current schemas.",
    rows("cmd", values) +
      "<h3>Choose the right transport</h3>" +
      rows("lesson", [
        [
          "GarageBand",
          "play starts from the beginning. continue uses the current playhead. playhead moves to a named bar. record can start recording on the selected track.",
        ],
        [
          "Live LMMS",
          "Inspect the open project with the live bridge first. A saved project file has no running transport. Check the target and units before seeking.",
        ],
        [
          "Shared session",
          "Use the linked session when both apps should respond. Check whether the same part is audible twice. Sample drift after playback starts.",
        ],
        [
          "MIDI hardware",
          "Transport messages go to a selected port. What the receiver does depends on its mapping. MIDI clock and an audio clock serve different purposes.",
        ],
      ]) +
      tip(
        "Check all fields",
        "These are action values, not complete calls. Use /schema with the tool name to check any other fields. A status option can still belong to a write-class tool.",
      ),
  );
  const panels = [
    ["editvalues", "Edit operations and modes", ["operation", "mode"]],
    ["sendvalues", "Direction, target and format", ["direction", "target", "format", "field"]],
  ];
  for (const [id, title, keys] of panels) {
    const choices = tools.flatMap((tool) =>
      Object.entries(tool.inputSchema.properties ?? {})
        .filter(([key, v]) => keys.includes(key) && Array.isArray(v.enum))
        .map(([key, v]) => [tool.name, key + " → " + v.enum.join(", ")]),
    );
    add(
      id,
      title,
      "These fields accept a fixed list of values in this build. Match the spelling and case shown. Enter only one choice per field unless its schema says otherwise.",
      rows("cmd", choices) +
        tip(
          "Before applying an edit",
          "Some choices replace existing notes, clips or settings. Check /schema for the complete input and read the current project state before choosing a direction.",
        ),
    );
  }
  add(
    "mcp",
    "External assistants and MCP",
    "Model Context Protocol lets another compatible application request Snoop tools. These four client controls sit outside the Studio host directory. They are not additional Studio slash commands.",
    rows("cmd", [
      ["snoop_list_toolsets", "Inspect groups available to this connection, their counts and which are enabled."],
      [
        "snoop_search_tools",
        "Search available tools by query. The MCP control can return schemas. Studio models can also use search to discover additional tools for the current turn.",
      ],
      [
        "snoop_enable_toolset",
        "Expose a group by its toolset name for this client session. This cannot change disabled owner settings.",
      ],
      [
        "snoop_call_tool",
        "Call an available tool with its name and arguments when a client cannot refresh its list. Existing checks and approvals still apply.",
      ],
    ]) +
      "<h3>Use the smallest scope</h3>" +
      rows("lesson", [
        [
          "Studio chat",
          "The model can start with core tools and search for others. The amount of information it receives depends on the profile and sharing settings.",
        ],
        [
          "External client",
          "Use the scoped MCP connection. Keep owner credentials private. A separate client may begin with a smaller list than the desktop app.",
        ],
        [
          "Owner review",
          "Use the owner interface to inspect the proposed action. A pending approval in a standalone client can require a separately connected owner interface.",
        ],
      ]) +
      tip(
        "When a tool is missing",
        "Look up its exact name in Tools. Check the configured toolset, application, dependencies and permissions. Session discovery cannot install software or grant access.",
      ),
  );
}
