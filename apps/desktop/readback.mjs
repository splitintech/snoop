// Review a manual edit without deriving pitches from screen pixels or saving AX labels.
import { createHash } from "node:crypto";
const digest = (value) => createHash("sha256").update(JSON.stringify(value)).digest("hex");
function labels(n) {
  return [n.title, n.description, n.value].filter((v) => typeof v === "string");
}
function musical(n) {
  if (!/^AX(Button|Cell|Group|Image|Unknown|ValueIndicator|LayoutItem|RadioButton)$/.test(n.role)) return;
  const unique = (pattern) => new Set(labels(n).flatMap((f) => Array.from(f.matchAll(pattern), (m) => m[1])));
  const pitches = unique(/(?:^|[\s,:;])([A-G][♭♯#b]?-?\d{1,2})(?=$|[\s,;])/gu);
  const positions = unique(/(?:^|[\s,:;])(\d+(?:[.:| ]\d+){2,3})(?=$|[\s,;])/gu);
  if (pitches.size > 1 || positions.size > 1) throw Error("Ambiguous piano-roll values");
  if (pitches.size && positions.size) {
    const pitch = [...pitches][0].replace("♭", "b").replace("♯", "#");
    const pos = [...positions][0].split(/[.:| ]/).map(Number);
    const key = "C D EF G A B".indexOf(pitch[0]) + (pitch[1] === "b" ? -1 : pitch[1] === "#" ? 1 : 0);
    return digest([key + 12 * Number(pitch.replace(/^[A-G][#b]?/, "")), pos]);
  }
}
export function pianoSnapshot(project, selected, tree) {
  if (
    !tree.nodes?.length ||
    tree.nodes.some(
      (n) =>
        !Array.isArray(n.path) ||
        n.path.some((i) => !Number.isSafeInteger(i) || i < 0) ||
        n.role === "AXSheet" ||
        ["AXDialog", "AXSystemDialog"].includes(n.subrole),
    )
  )
    throw Error("Blocked or incomplete GarageBand tree");
  const editors = tree.nodes?.filter((n) => labels(n).some((v) => /^Piano Roll(?: editor)?$/i.test(v.trim())));
  if (!tree.running || tree.truncated || tree.dialogs?.length || editors?.length !== 1)
    throw Error("Expose one complete Piano Roll without sheets or dialogs");
  const editor = editors[0].path;
  if (!editor.length) throw Error("Missing editor identity");
  const notes = tree.nodes
    .filter((n) => n.path.length > editor.length && editor.every((p, i) => n.path[i] === p))
    .map(musical)
    .filter(Boolean)
    .sort();
  if (!notes.length) throw Error("No readable MIDI note pitch and position");
  return { identity: digest([project, selected, editor]), notes };
}
export function pianoChange(a, b) {
  if (!a || a.identity !== b.identity || a.notes.length !== b.notes.length)
    throw Error("Piano Roll selection or size changed");
  const counts = new Map();
  for (const n of a.notes) counts.set(n, (counts.get(n) ?? 0) + 1);
  for (const n of b.notes) counts.set(n, (counts.get(n) ?? 0) - 1);
  const changes = [...counts].filter(([, n]) => n);
  if (changes.length !== 2 || changes.some(([, n]) => Math.abs(n) !== 1)) throw Error("Move exactly one note");
  return { before: digest(a), after: digest(b), changedNotes: 1 };
}
export async function capturePiano(read, project) {
  const permission = await read("gb_check_permissions", { passive: false });
  if (permission.accessibility !== true || permission.automation !== "granted")
    throw Error("Grant Snoop Accessibility and GarageBand Automation");
  const selection = async () => {
    const { documents } = await read("gb_status");
    if (documents?.length !== 1 || documents[0].name !== project.name || (documents[0].path ?? null) !== project.path)
      throw Error("GarageBand project changed");
    const tracks = (await read("gb_list_tracks")).tracks.filter((t) => t.selected);
    if (tracks.length !== 1) throw Error("Select the same single track");
    return [tracks[0].track, tracks[0].name];
  };
  const selected = await selection();
  const tree = await read("gb_ui_snapshot", { maxDepth: 30, maxNodes: 5000 });
  if (digest(selected) !== digest(await selection())) throw Error("GarageBand track changed");
  return pianoSnapshot(project, selected, tree);
}
