import { useEffect, useState, useRef } from "react";
import { createRoot } from "react-dom/client";
import {
  Activity,
  Cable,
  ArrowUp,
  AudioLines,
  BookOpen,
  ChevronDown,
  ChevronRight,
  CircleHelp,
  CirclePlus,
  Disc3,
  Headphones,
  KeyboardMusic,
  LayoutGrid,
  Library,
  LoaderCircle,
  PanelLeft,
  Plus,
  Radio,
  Settings2,
  SlidersHorizontal,
  SquareTerminal,
  X,
} from "lucide-react";
import {
  checkDevices,
  explain,
  inFlight,
  openManual,
  pending,
  permissions,
  read,
  ready,
  request,
  type Action,
  type Chat,
  type Device,
  type Models,
  type Permissions,
  type Revision,
  type SongRow,
  type Tool,
} from "./api";
import { Data, ErrorLine, Mark, Modal, Receipt, Signal } from "./Elements";
import { Capture, Devices, Review, SongEditor, Songs } from "./Panels";
import { Tools } from "./Tools";
import { SessionPage } from "./Sessions";
import { MusicPage, SetupPage } from "./Workspaces";
import { ModelPanel } from "./Models";
import "./style.css";
import "./workspaces.css";
import { InstrumentBrowser } from "./InstrumentBrowser";
import { InstrumentIcon } from "./InstrumentIcon";
import { requestSoundChange, soundContext, type Sound } from "./instrumentCatalog";

const pages = {
  Studio: AudioLines,
  Sessions: Cable,
  Music: Headphones,
  Akai: KeyboardMusic,
  Songs: Library,
  Tools: LayoutGrid,
  Activity,
};
type Page = keyof typeof pages;
type Sheet =
  | "Instruments"
  | "Model settings"
  | "Connections"
  | "New song"
  | "Edit revision"
  | "Review action"
  | "Commands"
  | "Record MIDI"
  | "Shortcuts";
type Message = { role: "you" | "studio"; text?: string; data?: unknown; receipts?: Action[]; error?: string };
const shortcuts = [
  ["/songs", "Show songs and revisions"],
  ["/tools ", "Find a studio tool"],
  ["/ports", "Check MIDI inputs"],
  ["/capabilities", "Check available providers"],
  ["/help", "Show all commands"],
];
import { UnifiedStudio } from "./UnifiedStudio"
const initial: Models = { active: null, profiles: [], presets: {} };

function App() {
  const [production, showProduction] = useState<"New"|"Resume"|"Open"|"Session">()
  const [page, go] = useState<Page>("Studio"),
    [sheet, open] = useState<Sheet>(),
    [narrow, collapse] = useState(false);
  const [messages, setMessages] = useState<Message[]>([]),
    [draft, write] = useState(""),
    [busy, setBusy] = useState(false);
  const [instrument, setInstrument] = useState<Sound>();
  const [changing, setChanging] = useState(false);
  const [changeError, showChangeError] = useState("");
  const [models, configure] = useState<Models>(initial),
    [conversation, setConversation] = useState<string>();
  const [tools, setTools] = useState<Tool[]>([]),
    [songs, setSongs] = useState<SongRow[]>([]),
    [revision, select] = useState<Revision>();
  const [access, setAccess] = useState<Permissions>(),
    [devices, setDevices] = useState<Device[]>([]);
  const [actions, setActions] = useState<Action[]>([]),
    [selected, pick] = useState("");
  const [manualError, setManualError] = useState("");
  const [error, setError] = useState(""),
    [starting, start] = useState(true);
  const input = useRef<HTMLTextAreaElement>(null),
    bottom = useRef<HTMLDivElement>(null),
    generation = useRef(0);
  const active = models.profiles.find((p) => p.id === models.active);
  const waiting = actions.filter(pending);
  const reviewed = sheet === "Review action" ? actions.find((a) => a.id === selected) : undefined;
  const latest = songs.find((s) => s.songId === revision?.song.id)?.latest === revision?.revision;
  const append = (msg: Message) => setMessages((m) => [...m, msg]);
  const fail = (e: unknown) => setError(explain(e));
  const choose = async (songId: string, n: number) => {
    const token = ++generation.current;
    try {
      const r = await read<Revision>("snoop_inspect_song", { songId, revision: n });
      if (token === generation.current) {
        select(r);
        setError("");
      }
    } catch (e) {
      if (token === generation.current) fail(e);
    }
  };
  const refreshSongs = async () => {
    setSongs(await read<SongRow[]>("snoop_list_songs"));
  };
  const refreshActivity = async () => {
    setActions(await request<Action[]>("actions"));
  };
  async function refreshDevices() {
    const p = await permissions().catch(() => undefined);
    setAccess(p);
    setDevices(await checkDevices(p));
  }
  async function boot() {
    start(true);
    setError("");
    try {
      const list = await request<Tool[]>("tools");
      setTools(list);
      configure(await request<Models>("models"));
      await Promise.all([refreshSongs(), refreshDevices()]);
      await refreshActivity();
      await ready(list.length);
    } catch (e) {
      fail(e);
    } finally {
      start(false);
    }
  }
  useEffect(() => {
    void boot();
  }, []);
  useEffect(() => {
    if (starting || !tools.length) return;
    let closed = false,
      running = false;
    const tick = async () => {
      if (closed || running) return;
      running = true;
      try {
        const list = await request<Action[]>("actions");
        if (closed) return;
        const done = list.filter((a) => !inFlight(a) && actions.some((old) => old.id === a.id && inFlight(old)));
        if (done.length) {
          for (const a of done) {
            const full = await request<Action>("actions/" + a.id);
            if (closed) return;
            updateMessages(full);
            await completed(full);
          }
        }
        if (!closed) setActions(list);
      } catch (e) {
        if (!closed) fail(e);
      } finally {
        running = false;
      }
    };
    const timer = setInterval(() => void tick(), actions.some(inFlight) ? 950 : 5500);
    return () => {
      closed = true;
      clearInterval(timer);
    };
  }, [starting, tools, actions]);
  useEffect(() => {
    bottom.current?.scrollIntoView({ block: "nearest" });
  }, [messages, busy, page]);
  function reset() {
    if (busy || changing) return;
    generation.current++;
    setInstrument(undefined);
    showChangeError("");
    go("Studio");
    write("");
    setMessages([]);
    setConversation(undefined);
    rowFocus();
  }
  function rowFocus() {
    requestAnimationFrame(() => input.current?.focus());
  }
  function insert(text: string) {
    open(undefined);
    go("Studio");
    write(text);
    rowFocus();
  }
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (sheet || document.querySelector("dialog[open]")) return;
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        open("Commands");
      }
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "n") {
        e.preventDefault();
        reset();
      }
      if ((e.metaKey || e.ctrlKey) && e.key === ",") {
        e.preventDefault();
        open("Model settings");
      }
    };
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, [sheet, busy, changing]);
  function review(id: string) {
    pick(id);
    open("Review action");
  }
  async function completed(a: Action) {
    if (a.state !== "succeeded") return;
    if (
      [
        "snoop_apply_to_copy",
        "snoop_capture_from_akai",
        "snoop_collect_from_garageband",
        "snoop_music_import",
        "snoop_session_bind",
        "snoop_session_mix",
        "snoop_session_arrange",
        "snoop_session_collect_lmms",
        "snoop_session_disconnect",
        "snoop_session_notes",
        "snoop_session_import",
        "snoop_session_preset",
      ].includes(a.operation)
    ) {
      await refreshSongs();
      const saved = a.result as { songId?: string; revision?: number };
      if (saved?.songId && saved.revision) await choose(saved.songId, saved.revision);
    }
  }
  function record(a: Action) {
    updateMessages(a);
    setActions((list) => [a, ...list.filter((x) => x.id !== a.id)]);
    void completed(a).catch(fail);
  }
  function receive(a: Action) {
    open(undefined);
    record(a);
    go("Studio");
    append({ role: "studio", receipts: [a] });
  }
  function updateMessages(a: Action) {
    setMessages((list) =>
      list.map((msg) =>
        msg.receipts?.some((old) => old.id === a.id)
          ? { ...msg, receipts: msg.receipts.map((old) => (old.id === a.id ? a : old)) }
          : msg,
      ),
    );
  }
  function decided(a: Action) {
    if (page !== "Tools" || a.state === "cancelled") open(undefined);
    record(a);
  }
  function chooseInstrument(sound?: Sound) {
    setInstrument(sound);
    showChangeError("");
    open(undefined);
    go("Studio");
    rowFocus();
  }
  async function changeSound(sound: Sound) {
    if (changing || busy) return;
    setChanging(true);
    showChangeError("");
    try {
      const action = await requestSoundChange(sound);
      record(action);
      if (pending(action)) review(action.id);
      else append({ role: "studio", receipts: [action] });
    } catch (e) {
      showChangeError(explain(e));
    } finally {
      setChanging(false);
    }
  }
  async function send() {
    const text = draft.trim();
    if (!text || busy || changing || starting) return;
    if (!text.startsWith("/") && !active) {
      open("Model settings");
      return;
    }
    const command = text.startsWith("/");
    const song = revision && !command ? `[Selected song ${revision.song.id}, revision ${revision.revision}]\n` : "";
    const sound = !command ? instrument : undefined;
    const label = sound?.kind === "current" ? sound.name : sound && `${sound.source} · ${sound.name}`;
    setBusy(true);
    write("");
    append({ role: "you", text: song + (label ? `[${label}]\n` : "") + text });
    try {
      const res = await request<Chat>("chat", {
        message: song + (sound ? soundContext(sound) : "") + text,
        profile: active?.id,
        conversationId: conversation,
      });
      if (res.conversationId) setConversation(res.conversationId);
      const receipt =
        res.mode === "command" && res.result && typeof res.result === "object" && "operation" in res.result
          ? (res.result as Action)
          : undefined;
      const receipts = receipt ? [receipt] : (res.receipts ?? []);
      const msg: Message = { role: "studio", receipts };
      if (res.mode === "command" && !receipt) msg.data = res.result;
      if (res.text) msg.text = res.text;
      else if (!receipts.length && msg.data === undefined) msg.text = res.stop || "No response.";
      append(msg);
      for (const a of receipts) record(a);
      const approval = receipts.find(pending);
      if (approval) review(approval.id);
    } catch (e) {
      append({ role: "studio", error: explain(e) });
    } finally {
      setBusy(false);
      rowFocus();
    }
  }
  const onboarding = () => open("Connections");
  const capture = () => {
    if (!revision || !latest) {
      go("Songs");
      if (!songs.length) open("New song");
      return;
    }
    open("Record MIDI");
  };
  const changes = (next: Models) => {
    if (next.active !== models.active) setConversation(undefined);
    configure(next);
  };
  const reviewRow = (a: Action) => (
    <Receipt key={a.id} action={actions.find((x) => x.id === a.id && x.state !== a.state) ?? a} review={review} />
  );
  const chat = messages.length > 0;
  return (
    <div className={"shell" + (narrow ? " collapsed" : "")}>
      <aside>
        <div className="brand">
          <Mark />
          <strong>Snoop</strong>
        </div>
        <button
          className="new"
          title="Start a new chat · ⌘ N · Keep your song open"
          aria-label="New chat"
          onClick={reset}
          disabled={busy || changing}
        >
          <Plus />
          <span>New chat</span>
          <kbd>⌘ N</kbd>
        </button>
        <nav aria-label="Workspace">
          {(Object.keys(pages) as Page[]).map((name) => {
            const Icon = pages[name];
            return (
              <button
                key={name}
                aria-label={name}
                title={name}
                className={page === name ? "selected" : ""}
                aria-current={page === name ? "page" : undefined}
                onClick={() => go(name)}
              >
                <Icon />
                <span>{name}</span>
                {name === "Activity" && waiting.length > 0 && <em>{waiting.length}</em>}
              </button>
            );
          })}
        </nav>
        <div className="recent">
          <div className="minor">
            Song library
            <button aria-label="Add song" className="icon" onClick={() => open("New song")}>
              <Plus />
            </button>
          </div>
          {songs.slice(0, 12).map((s) => (
            <button
              key={s.songId}
              title={s.songId}
              onClick={() => {
                go("Songs");
                void choose(s.songId, s.latest);
              }}
            >
              <Disc3 />
              <span>{s.songId}</span>
            </button>
          ))}
          {!songs.length && !starting && <small>Saved songs will appear here.</small>}
        </div>
        <div className="sidefoot">
          <button title="Model settings" aria-label="Model settings" onClick={() => open("Model settings")}>
            <Settings2 />
            <span>Model settings</span>
          </button>
          <button
            title="Manual · Open the offline PDF"
            aria-label="Manual"
            onClick={() => {
              setManualError("");
              void openManual().catch((e) => setManualError(explain(e)));
            }}
          >
            <BookOpen />
            <span>Manual</span>
          </button>
          <button title="Shortcuts" aria-label="Shortcuts" onClick={() => open("Shortcuts")}>
            <CircleHelp />
            <span>Help & shortcuts</span>
          </button>
        </div>
      </aside>
      <main>
        <header className="bar">
          <button aria-label="Toggle sidebar" className="icon collapse" onClick={() => collapse((x) => !x)}>
            <PanelLeft />
          </button>
          <i />
          <b>{page}</b>
          {revision && (
            <button className="activeSong" onClick={() => go("Songs")}>
              <ChevronRight />
              {revision.song.id} · r{revision.revision}
            </button>
          )}
          <div className="pills">
            {devices.map((d) => (
              <button
                key={d.label}
                className={d.ready ? "ok" : ""}
                onClick={onboarding}
                title={d.detail}
                aria-label={d.label + " · " + d.status}
              >
                <i />
                {d.label}
              </button>
            ))}
          </div>
          <UnifiedStudio profile={active?.model} mode={production} show={showProduction} selected={(id,n)=>{void choose(id,n);void refreshSongs().catch(fail)}} transfers={()=>{showProduction(undefined);go("Songs")}} />
          <button
            className="instrumentTrigger"
            aria-haspopup="dialog"
            aria-expanded={sheet === "Instruments"}
            data-selected={!!instrument}
            disabled={changing}
            onClick={(event) => {
              // WebKit doesn't focus a clicked button. Give the dialog a focus target to restore on Escape.
              event.currentTarget.focus({ preventScroll: true });
              open("Instruments");
            }}
          >
            <InstrumentIcon art="synth" /> Instruments <ChevronDown />
          </button>
          <button className="icon" aria-label="Connections" title="Connections" onClick={onboarding}>
            <Radio />
          </button>
        </header>
        {manualError && (
          <div role="alert" className="alert">
            {manualError}
            <button aria-label="Dismiss manual error" onClick={() => setManualError("")}>
              <X />
            </button>
          </div>
        )}
        {error && (
          <div role="alert" className="alert">
            {error}
            <button onClick={() => void boot()}>Reconnect</button>
            <button aria-label="Dismiss" onClick={() => setError("")}>
              <X />
            </button>
          </div>
        )}
        {waiting.length > 0 && page !== "Activity" && (
          <button className="pending" onClick={() => review(waiting[0]!.id)}>
            {waiting.length} awaiting approval · Review <ChevronRight />
          </button>
        )}
        {page === "Studio" && (
          <section className={"studio " + (chat ? "conversation" : "empty")}>
            {chat ? (
              <div className="messages" role="log">
                {messages.map((m, i) => (
                  <article key={i} className={m.role === "studio" ? "assistant" : "you"}>
                    {m.role === "studio" && <Mark />}
                    <div>
                      {m.text && <div className="bubble">{m.text}</div>}
                      {m.receipts?.map(reviewRow)}
                      {m.data !== undefined && <Data open summary="Command result" value={m.data} />}
                      <ErrorLine message={m.error || ""} />
                    </div>
                  </article>
                ))}
                {busy && (
                  <small>
                    <LoaderCircle className="spin" />
                    Working…
                  </small>
                )}
                <div ref={bottom} />
              </div>
            ) : (
              <div className="intro">
                <Signal />
                <h1>What are we making?</h1>
                <p>Describe a sound, start a song, or run a studio command.</p>
                <div className="productionActions" role="group" aria-label="Production">
                  {(["New","Resume","Open"] as const).map(action=><button key={action} onClick={()=>showProduction(action)}>{action}</button>)}
                </div>
              </div>
            )}
            <form
              className="compose"
              onSubmit={(e) => {
                e.preventDefault();
                void send();
              }}
            >
              {revision && (
                <div className="context">
                  <Disc3 />
                  {revision.song.title} · Revision {revision.revision}
                  <button
                    type="button"
                    className="icon"
                    aria-label="Remove song context"
                    onClick={() => {
                      generation.current++;
                      select(undefined);
                    }}
                  >
                    <X />
                  </button>
                </div>
              )}
              {instrument && (
                <div className="soundChoice">
                  <button
                    type="button"
                    className="changeInstrument"
                    disabled={changing}
                    onClick={() => open("Instruments")}
                    title="Change instrument for chat"
                  >
                    <InstrumentIcon art={instrument.art} />
                    <span>
                      {instrument.kind === "current" ? instrument.name : instrument.source + " · " + instrument.name}
                    </span>
                  </button>
                  {((instrument.kind === "patch" && instrument.name.trim().length >= 2) || instrument.preset) && (
                    <button type="button" disabled={busy || changing} onClick={() => void changeSound(instrument)}>
                      {changing ? "Checking…" : "Review change"}
                    </button>
                  )}
                  <button
                    type="button"
                    className="icon"
                    disabled={changing}
                    aria-label="Remove instrument"
                    onClick={() => chooseInstrument()}
                  >
                    <X />
                  </button>
                </div>
              )}
              {changeError && (
                <p className="soundError" role="alert">
                  {changeError}
                </p>
              )}
              <textarea
                aria-label="Message Snoop"
                ref={input}
                rows={2}
                value={draft}
                maxLength={65000}
                onChange={(e) => write(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
                    e.preventDefault();
                    void send();
                  }
                }}
                placeholder="Ask Snoop or type / for commands…"
              />
              <div className="composerActions">
                <button
                  type="button"
                  aria-label="Choose a song"
                  title="Attach song context"
                  className="icon"
                  onClick={() => go("Songs")}
                >
                  <CirclePlus />
                </button>
                <i />
                <button type="button" onClick={() => open("Model settings")}>
                  <span>{active?.id ?? "Choose model"}</span>
                  <ChevronDown />
                </button>
                <button type="button" aria-label="Commands" onClick={() => open("Commands")}>
                  <SquareTerminal />
                  Commands
                </button>
                <button
                  className="send"
                  aria-label="Send message"
                  type="submit"
                  disabled={starting || busy || changing || !draft.trim() || !tools.length}
                >
                  {busy ? <LoaderCircle className="spin" /> : <ArrowUp />}
                </button>
              </div>
            </form>
            {!chat && (
              <div className="quick">
                <button onClick={() => open("New song")}>
                  <Disc3 />
                  Create a beat
                </button>
                <button onClick={capture} title={revision ? "Record a performance" : "Choose a song to record into"}>
                  <KeyboardMusic />
                  Record MIDI
                </button>
                <button onClick={onboarding}>
                  <SlidersHorizontal />
                  Check devices
                </button>
              </div>
            )}
            <div className="hints">
              {starting ? (
                <>
                  <LoaderCircle className="spin" />
                  Connecting to local studio…
                </>
              ) : (
                <>
                  <span>
                    <kbd>↵</kbd> Send
                  </span>
                  <span>
                    <kbd>⇧ ↵</kbd> New line
                  </span>
                  <button onClick={() => open("Commands")}>
                    <kbd>⌘ K</kbd> Commands
                  </button>
                </>
              )}
            </div>
          </section>
        )}
        {page === "Sessions" && (
          <SessionPage
            revision={latest ? revision : undefined}
            record={record}
            review={review}
            choose={() => go("Songs")}
            last={actions.find(
              (a) =>
                (a.operation.startsWith("snoop_session_") ||
                  a.operation === "snoop_master" ||
                  a.operation === "snoop_collect_from_garageband") &&
                a.risk !== "read",
            )}
          />
        )}
        {page === "Music" && <MusicPage revision={revision} record={record} review={review} />}
        {page === "Akai" && <SetupPage revision={revision} record={record} review={review} />}
        {page === "Songs" && (
          <Songs
            songs={songs}
            revision={revision}
            useSong={() => {
              go("Studio");
              rowFocus();
            }}
            choose={(id, n) => void choose(id, n)}
            open={open}
            send={insert}
          />
        )}
        {page === "Tools" && (
          <Tools
            tools={tools}
            rev={revision}
            insert={insert}
            submitted={(action) => {
              record(action);
              review(action.id);
            }}
          />
        )}
        {page === "Activity" && (
          <section className="page">
            <div className="heading">
              <h1>Activity</h1>
              <button onClick={() => void refreshActivity().catch(fail)}>Refresh</button>
            </div>
            <p>Review requests and inspect completed actions.</p>
            {!actions.length ? (
              <p>No actions yet.</p>
            ) : (
              actions.map((a) => <Receipt action={a} key={a.id} review={review} />)
            )}
          </section>
        )}
      </main>
      {sheet === "Instruments" && (
        <InstrumentBrowser selected={instrument} choose={chooseInstrument} close={() => open(undefined)} />
      )}
      {sheet && sheet !== "Instruments" && (
        <Modal
          key={sheet}
          name={reviewed && !pending(reviewed) ? "Action details" : sheet}
          close={() => open(undefined)}
        >
          {sheet === "Connections" && <Devices devices={devices} access={access} refresh={refreshDevices} />}
          {sheet === "Model settings" &&
            (models.presets && Object.keys(models.presets).length ? (
              <ModelPanel models={models} changed={changes} />
            ) : (
              <p>Connect to the local studio first.</p>
            ))}
          {sheet === "Review action" && (
            <Review
              key={selected + (page === "Tools" ? (reviewed?.state ?? "") : "")}
              id={selected}
              decided={decided}
            />
          )}
          {(sheet === "New song" || sheet === "Edit revision") && (
            <SongEditor base={sheet === "Edit revision" ? revision : undefined} done={receive} />
          )}
          {sheet === "Record MIDI" && <Capture revision={revision} send={insert} />}
          {sheet === "Commands" && (
            <>
              <p>Commands run locally without a model. Insert one and press Return to send.</p>
              {shortcuts.map(([cmd, description]) => (
                <button key={cmd} className="row" onClick={() => insert(cmd!)}>
                  <code>{cmd}</code>
                  <span>{description}</span>
                </button>
              ))}
            </>
          )}
          {sheet === "Shortcuts" && (
            <>
              <p>
                Start a song locally or connect a model to chat. Selecting a song includes its ID and revision in your
                next model messages. Changes that require your approval are listed in Activity.
              </p>
              {[
                ["New chat · keep the current song", "⌘ N"],
                ["Commands", "⌘ K"],
                ["Model settings", "⌘ ,"],
                ["Send", "Return"],
                ["New line", "Shift + Return"],
              ].map(([text, key]) => (
                <div className="row" key={key}>
                  <span>{text}</span>
                  <kbd>{key}</kbd>
                </div>
              ))}
              <button onClick={onboarding}>
                <Headphones />
                Device setup
              </button>
            </>
          )}
        </Modal>
      )}
    </div>
  );
}
createRoot(document.getElementById("root")!).render(<App />);
