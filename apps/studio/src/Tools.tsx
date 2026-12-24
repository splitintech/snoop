import { useEffect, useMemo, useRef, useState } from "react";
import {
  Activity,
  ArrowRight,
  ArrowUpRight,
  AudioLines,
  BadgeCheck,
  BookOpen,
  Cable,
  ChevronDown,
  ChevronRight,
  CirclePlay,
  Disc3,
  Drum,
  FileAudio,
  Folder,
  FolderOpen,
  Guitar,
  Info,
  KeyboardMusic,
  ListMusic,
  LoaderCircle,
  Mic,
  Monitor,
  Music2,
  Piano,
  Plus,
  Radio,
  Repeat,
  Save,
  Search,
  Settings2,
  ShieldCheck,
  SlidersHorizontal,
  Sparkles,
  Star,
  Timer,
  Trash2,
  TriangleAlert,
  X,
  type LucideIcon,
} from "lucide-react";
import { call, command, commandDefaults, explain, type Action, type Args, type Revision, type Tool } from "./api";
import { Data, ErrorLine, Modal } from "./Elements";
import { ToolArt } from "./ToolArt";
import { incomplete, ToolFields } from "./ToolFields";
import { apps, entry, featured, normalize, type App } from "./toolLibrary";
import "./tools.css";

type Entry = ReturnType<typeof entry>;
const appIcons: Record<App, LucideIcon> = {
  GarageBand: Guitar,
  LMMS: AudioLines,
  Akai: KeyboardMusic,
  MPC: Drum,
  Snoop: Activity,
  Other: Music2,
};
const taskIcons: Record<string, LucideIcon> = {
  Projects: Folder,
  Sounds: Piano,
  "Record & play": Mic,
  "Mix & export": SlidersHorizontal,
  "Setup & devices": Cable,
  "Music generation": Sparkles,
  Composition: Music2,
  Tracks: ListMusic,
  "Drums & beats": Drum,
  "App controls": Monitor,
  "Shared sessions": Radio,
  "Listening & feedback": Disc3,
};
const icons: Record<string, LucideIcon> = {
  gb_status: Activity,
  gb_check_permissions: ShieldCheck,
  gb_launch: ArrowUpRight,
  gb_new_project: Plus,
  gb_list_projects: Folder,
  gb_open_project: FolderOpen,
  gb_open_midi_as_new_project: FileAudio,
  gb_save_project: Save,
  gb_close_project: X,
  gb_delete_track: Trash2,
  gb_transport: CirclePlay,
  gb_set_cycle: Repeat,
  gb_set_metronome: Timer,
  gb_get_project_settings: Settings2,
  gb_set_project_settings: Settings2,
  gb_list_tracks: ListMusic,
  lmms_get_started: BookOpen,
  lmms_environment: BadgeCheck,
  snoop_status: Activity,
};
function ToolIcon({ item }: { item: Entry }) {
  const Icon = icons[item.tool.name] ?? taskIcons[item.group] ?? appIcons[item.app];
  return (
    <span aria-hidden="true" className="taskIcon" data-group={item.group}>
      <Icon />
    </span>
  );
}

type ToolProps = {
  rev?: Revision;
  insert: (s: string) => void;
  submitted: (action: Action) => void;
};
function ToolSetup({ item, rev, insert, submitted, close }: ToolProps & { item: Entry; close: () => void }) {
  const { tool, app, name, summary, group } = item;
  const [args, edit] = useState<Args>(() => commandDefaults(tool, rev));
  const [error, fail] = useState("");
  const [busy, wait] = useState(false);
  const locked = useRef(false);
  const fields = Object.keys(tool.inputSchema.properties ?? {});
  const transport = tool.name === "gb_transport" && fields.includes("bar") && fields.includes("action");
  const goToBar = args.action === "playhead";
  const schema =
    transport && !goToBar
      ? { ...tool.inputSchema, properties: { action: (tool.inputSchema.properties as Args).action } }
      : transport
        ? { ...tool.inputSchema, required: ["bar"] }
        : tool.inputSchema;
  const risk = tool.escalate && args[tool.escalate.when] ? tool.escalate.risk : tool.risk;
  const destructive = risk === "destructive";
  const changes = destructive || risk === "write";
  async function submit() {
    if (locked.current) return;
    const issue = incomplete(schema, args);
    if (issue) return fail(issue);
    locked.current = true;
    wait(true);
    try {
      const result = await call(tool.name, args);
      submitted(result);
    } catch (e) {
      fail(explain(e) + " Check Activity before trying again.");
      locked.current = false;
      wait(false);
    }
  }
  return (
    <Modal
      name={name}
      close={() => {
        if (!locked.current) close();
      }}
    >
      <div className="toolIdentity">
        <ToolIcon item={item} />
        <div>
          <strong>{app}</strong>
          <small>{group}</small>
        </div>
      </div>
      <p className="toolIntro">{summary}</p>
      <form
        className="toolForm"
        onSubmit={(e) => {
          e.preventDefault();
          void submit();
        }}
      >
        <fieldset disabled={busy}>
          {!!fields.length && (
            <ToolFields
              main
              schema={schema}
              args={args}
              change={(next) => {
                if (transport && next.action !== "playhead") delete next.bar;
                edit(next);
                fail("");
              }}
            />
          )}
          <div className={"toolNotice" + (destructive ? " risky" : "")}>
            {destructive ? <TriangleAlert /> : changes ? <ShieldCheck /> : <Info />}
            <span>
              {destructive
                ? "This may change or remove existing work. Check the details before approving."
                : changes
                  ? "Snoop will ask for approval before making changes unless you’ve already granted access."
                  : risk === "draft"
                    ? "This can create a draft or save new files."
                    : "Checks information without editing your project."}
            </span>
          </div>
          <details className="toolTechnical">
            <summary>
              Technical details <ChevronDown />
            </summary>
            <code>
              {tool.name} · {tool.toolset} · {tool.risk}
            </code>
            <p>{tool.description}</p>
            <Data summary="Input schema" value={tool.inputSchema} />
            <button type="button" onClick={() => insert(command(tool, rev, args))}>
              Insert command <ArrowUpRight />
            </button>
            <small>Replaces your Studio draft. Edit it before sending.</small>
          </details>
        </fieldset>
        <ErrorLine message={error} />
        <div className="toolFooter">
          <button type="button" disabled={busy} onClick={close}>
            Cancel
          </button>
          <button className={destructive ? "danger" : "primary"} disabled={busy} type="submit">
            {busy ? (
              <>
                <LoaderCircle className="spin" />
                Working…
              </>
            ) : (
              <>
                {changes ? "Continue" : "Run tool"}
                <ArrowRight />
              </>
            )}
          </button>
        </div>
      </form>
    </Modal>
  );
}

const storageKey = "snoop.tools.saved.v1";
function getSaved(): string[] {
  try {
    const ids = JSON.parse(localStorage.getItem(storageKey) ?? "[]");
    if (Array.isArray(ids)) return ids.filter((v) => typeof v === "string");
  } catch {
    /* Storage can be disabled in a private session. */
  }
  return [];
}

export function Tools({ tools, ...props }: ToolProps & { tools: Tool[] }) {
  const [search, find] = useState("");
  const [app, chooseApp] = useState<App | "">("");
  const [group, chooseGroup] = useState("");
  const [onlySaved, filterSaved] = useState(false);
  const [saved, save] = useState(getSaved);
  const [selected, choose] = useState<Entry>();
  const input = useRef<HTMLInputElement>(null);
  const scroller = useRef<HTMLDivElement>(null);
  const all = useMemo(() => tools.map(entry), [tools]);
  const groups = useMemo(() => [...new Set(all.map((t) => t.group))].sort(), [all]);
  const filters = [...apps, "Other" as const].filter((a) => all.some((t) => t.app === a));
  const query = normalize(search);
  const terms = query.split(" ").filter(Boolean);
  const exact = all.find((t) => t.tool.name === search.trim().toLowerCase());
  const subset = all.filter(
    (t) =>
      (!onlySaved || saved.includes(t.tool.name)) &&
      (!app || t.app === app) &&
      (exact ? exact === t : terms.every((q) => t.keywords.includes(q))),
  );
  const results = subset.filter((t) => !group || t.group === group);
  if (query) {
    // Put matches in the visible action name ahead of incidental mentions in help text.
    const score = (t: Entry) => (normalize(t.name).includes(query) ? 0 : normalize(t.summary).includes(query) ? 1 : 2);
    results.sort((a, b) => score(a) - score(b));
  }
  const countSaved = all.filter((t) => saved.includes(t.tool.name)).length;
  function toggle(id: string) {
    const next = saved.includes(id) ? saved.filter((v) => v !== id) : [...saved, id];
    save(next);
    try {
      localStorage.setItem(storageKey, JSON.stringify(next));
    } catch {
      /* Keep session favorites. */
    }
  }
  function clear() {
    chooseApp("");
    chooseGroup("");
    filterSaved(false);
    find("");
    input.current?.focus();
  }
  useEffect(() => {
    if (scroller.current) scroller.current.scrollTop = 0;
  }, [app, group, search, onlySaved]);
  useEffect(() => {
    function shortcut(e: KeyboardEvent) {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "f" && !document.querySelector("dialog[open]")) {
        e.preventDefault();
        input.current?.focus();
        input.current?.select();
      }
    }
    window.addEventListener("keydown", shortcut);
    return () => window.removeEventListener("keydown", shortcut);
  }, []);
  return (
    <section className="toolLibrary" aria-labelledby="toolLibraryTitle">
      <div className="toolTop">
        <h1 id="toolLibraryTitle">Tool library</h1>
        <label className="toolSearch">
          <Search aria-hidden="true" />
          <input
            ref={input}
            type="search"
            aria-label="Search tools"
            placeholder="Search tools, apps or actions"
            value={search}
            onChange={(e) => find(e.target.value)}
          />
          {!search && <kbd>⌘ F</kbd>}
        </label>
        <button
          className="savedTools"
          aria-pressed={onlySaved}
          aria-label="Saved tools"
          onClick={() => filterSaved(!onlySaved)}
        >
          <Star /> Saved{countSaved > 0 && <span>{countSaved}</span>}
        </button>
      </div>
      <div className="toolScroll" ref={scroller}>
        {all.length > 0 && !terms.length && !onlySaved && (
          <div className="taskShortcuts" role="group" aria-label="Browse by task">
            {featured.map((g) => {
              const count = subset.filter((t) => t.group === g).length;
              return (
                <button
                  key={g}
                  data-group={g}
                  disabled={!count}
                  aria-pressed={group === g}
                  onClick={() => {
                    chooseGroup(group === g ? "" : g);
                  }}
                >
                  <span>{g}</span>
                  <small>
                    {count} {count === 1 ? "tool" : "tools"}
                  </small>
                  <ToolArt group={g} />
                </button>
              );
            })}
          </div>
        )}
        <div className="toolFilters">
          <div className="toolApps" role="group" aria-label="Filter by app">
            <button aria-pressed={!app} onClick={() => chooseApp("")}>
              All apps
            </button>
            {filters.map((a) => {
              const Icon = appIcons[a];
              return (
                <button
                  key={a}
                  aria-pressed={app === a}
                  onClick={() => {
                    chooseApp(a);
                    if (group && !all.some((t) => t.app === a && t.group === group)) chooseGroup("");
                  }}
                >
                  <Icon aria-hidden="true" />
                  {a}
                </button>
              );
            })}
          </div>
          <label className="taskFilter" title={group || "All categories"}>
            <SlidersHorizontal aria-hidden="true" />
            <select value={group} aria-label="Category" onChange={(e) => chooseGroup(e.target.value)}>
              <option value="">All categories</option>
              {groups.map((g) => (
                <option key={g}>{g}</option>
              ))}
            </select>
            <ChevronDown aria-hidden="true" />
          </label>
        </div>
        <div className="resultMeta">
          <span role="status">
            {results.length} {results.length === 1 ? "tool" : "tools"}
            {onlySaved ? " saved" : ""}
            {group ? " · " + group : ""}
          </span>
          {(app || group || onlySaved || search) && (
            <button onClick={clear}>
              Clear filters <X />
            </button>
          )}
        </div>
        <ul className="toolResults" aria-label="Tools">
          {results.map((t) => {
            const id = t.tool.name,
              pinned = saved.includes(id);
            return (
              <li key={id}>
                <button className="toolPick" onClick={() => choose(t)} aria-haspopup="dialog">
                  <ToolIcon item={t} />
                  <span className="toolCopy">
                    <strong>
                      <span>{t.name}</span>
                      {!t.name.includes(t.app) && <span className="smallSource"> · {t.app}</span>}
                    </strong>
                    <small>{t.summary}</small>
                  </span>
                  {t.tool.risk === "destructive" && (
                    <span className="toolCaution" title="May change or remove existing work">
                      <TriangleAlert aria-label="Use caution" />
                    </span>
                  )}
                  <span className="toolSource">{t.app}</span>
                  <ChevronRight className="toolNext" aria-hidden="true" />
                </button>
                <button
                  className="icon toolStar"
                  aria-label={(pinned ? "Unsave " : "Save ") + t.name + " · " + t.app}
                  aria-pressed={pinned}
                  title={pinned ? "Remove from saved tools" : "Save tool"}
                  onClick={() => toggle(id)}
                >
                  <Star />
                </button>
              </li>
            );
          })}
        </ul>
        {!results.length && (
          <div className="noTools">
            {onlySaved && !countSaved ? <Star /> : <Search />}
            <h2>
              {!all.length
                ? "Waiting for Studio"
                : onlySaved && !countSaved
                  ? "No saved tools yet"
                  : "No matching tools"}
            </h2>
            <p>
              {!all.length
                ? "Connect to Snoop to browse the available tools."
                : onlySaved && !countSaved
                  ? "Select the star beside a tool to keep it here."
                  : "Try a different app, category or search term."}
            </p>
            {all.length > 0 && <button onClick={clear}>Show all tools</button>}
          </div>
        )}
      </div>
      {selected && (
        <ToolSetup
          {...props}
          item={selected}
          close={() => choose(undefined)}
          submitted={(action) => {
            choose(undefined);
            props.submitted(action);
          }}
        />
      )}
    </section>
  );
}
