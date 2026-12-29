import { Instruments } from "./Instruments";
import { useEffect, useState } from "react";
import {
  AudioLines,
  ChartColumn,
  Headphones,
  ListMusic,
  Music2,
  Piano,
  Settings2,
  Play,
  RefreshCw,
  Search,
  SlidersHorizontal,
  Star,
} from "lucide-react";
import { CardTitle, Disclosure, Reel, SetupCards, type Setup } from "./WorkspaceCards";
import {
  call,
  explain,
  pending,
  read,
  reference,
  request,
  result,
  type Action,
  type Args,
  type Revision,
} from "./api";
import { ErrorLine } from "./Elements";

export type Props = { revision?: Revision; review: (id: string) => void; record: (a: Action) => void };
type Cap = {
  provider: string;
  mode: string;
  configured: boolean;
  destination: string;
  minSeconds: number;
  maxSeconds: number;
  lyrics: boolean;
  reference: boolean;
  maxCents: number;
  requestCents: number;
  handoff?: string;
  connector?: string;
  sunoTool?: string;
  reviewedTerms?: boolean;
  verified?: boolean;
  hardware?: { availableMemoryMiB: number; availableStorageMiB: number; acceleration: string };
  check?: {
    scope: string;
    runtime?: string;
    version?: string;
    license?: string;
    tools?: string[];
    hardware?: { availableMemoryMiB: number; availableStorageMiB: number; acceleration: string };
    checkedAt: number;
  };
};
type Job = {
  provider: string;
  state: string;
  created: number;
  id: string;
  seconds?: number;
  message?: string;
  costLimitCents: number;
  referenceId?: string;
  configuration?: string;
  reconciliation?: { outcome: string };
  estimatedCents?: number;
  favorite?: boolean;
  position?: number;
  percent?: number;
  stage?: string;
  usage?: { tokens?: number; billedCents?: number; characters?: number };
  durationVerified?: boolean;
  formatVerified?: boolean;
};
type Clip = { peaks: number[]; seconds: number; sha256: string };
const names: Record<string, string> = {
  "ace-step": "ACE-Step 1.5",
  "lyria-4": "Lyria 4",
  yue2: "YuE2",
  heartmula: "HeartMuLa",
  diffrhythm2: "DiffRhythm 2",
  musicgen: "MusicGen",
  elevenlabs: "ElevenLabs Music",
  "stable-audio": "Stable Audio",
  suno: "Suno",
  udio: "Udio",
};
export function useWork(props: Props) {
  const [error, fail] = useState(""),
    [busy, set] = useState(false);
  async function perform(fn: () => Promise<unknown>) {
    if (busy) return;
    set(true);
    fail("");
    try {
      await fn();
    } catch (e) {
      fail(explain(e));
    } finally {
      set(false);
    }
  }
  async function propose(name: string, args: Args = {}) {
    const a = await call(name, args);
    props.record(a);
    if (pending(a)) props.review(a.id);
    else if (a.state !== "running") result(a);
  }
  return { error, busy, perform, propose, fail };
}
function GenerationSettings({ cap, reload }: { cap: Cap; reload: () => Promise<void> }) {
  const [error, fail] = useState(""),
    [busy, set] = useState(false);
  const remote = cap.mode === "cloud" || cap.mode === "connector";
  async function save(form: HTMLFormElement, remove = false) {
    const data = new FormData(form);
    set(true);
    fail("");
    try {
      const key = String(data.get("apiKey") || "");
      await request("music/settings", {
        provider: cap.provider,
        ...(remove
          ? { remove: true }
          : {
              ...(key ? { apiKey: key } : {}),
              reviewedTerms: data.get("terms") === "on",
              ...(data.get("sunoTool") ? { sunoTool: String(data.get("sunoTool")) } : {}),
              ...(!remote ? { endpoint: String(data.get("endpoint")) } : {}),
              maxCents: Number(data.get("max")),
              requestCents: Number(data.get("estimate")),
            }),
      });
      form.reset();
      await reload();
    } catch (e) {
      fail(explain(e));
    } finally {
      set(false);
    }
  }
  return (
    <details className="gear">
      <Disclosure>
        <Settings2 aria-hidden /> {cap.configured ? "Provider settings" : "Connect " + names[cap.provider]}
      </Disclosure>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          void save(e.currentTarget);
        }}
      >
        {remote ? (
          <p>
            {cap.destination} · Each submission requires review. Set a conservative upper estimate in cents. Apply
            a hard spending limit at the provider.
          </p>
        ) : (
          <label>
            Local worker or private GPU origin
            <input name="endpoint" required placeholder="https://gpu.example.org" defaultValue={cap.destination} />
          </label>
        )}
        <label>
          Keychain credential{!remote ? " · optional on loopback" : ""}
          <input name="apiKey" type="password" autoComplete="off" required={remote} />
        </label>
        {cap.connector && (
          <label>
            Approved connector tool
            <select name="sunoTool" defaultValue={cap.sunoTool || ""}>
              <option value="">Discover compatible prompt tools first</option>
              {cap.check?.tools?.map((tool) => (
                <option key={tool} value={tool}>
                  {tool}
                </option>
              ))}
            </select>
          </label>
        )}
        <label className="inline">
          <input
            type="checkbox"
            name="terms"
            defaultChecked={cap.reviewedTerms}
            required={remote || cap.provider !== "ace-step"}
          />
          I checked the provider terms, account, hardware and output rights for this use.
        </label>
        {!remote && (
          <small>
            For a metered GPU, set a nonzero estimate and ceiling. Use zero only for an unmetered worker.
          </small>
        )}
        <div className="fields">
          <label>
            Upper estimate per request (¢)
            <input
              name="estimate"
              type="number"
              min={remote ? 1 : 0}
              max="100000"
              required
              defaultValue={cap.requestCents || (remote ? undefined : 0)}
            />
          </label>
          <label>
            Approval ceiling (¢)
            <input
              name="max"
              type="number"
              min={remote ? 1 : 0}
              max="100000"
              required
              defaultValue={cap.maxCents || (remote ? undefined : 0)}
            />
          </label>
        </div>
        <div className="fields">
          <button disabled={busy}>Save settings</button>
          {cap.configured && (
            <button type="button" disabled={busy} onClick={(e) => void save(e.currentTarget.form!, true)}>
              Disconnect
            </button>
          )}
        </div>
        <ErrorLine message={error} />
      </form>
    </details>
  );
}

export function MusicPage(props: Props) {
  const { revision } = props,
    { error, busy, perform, propose, fail } = useWork(props);
  const [caps, setCaps] = useState<Cap[]>([]),
    [provider, pick] = useState("ace-step"),
    [jobs, history] = useState<Job[]>([]);
  const [id, select] = useState(""),
    [start, from] = useState("0"),
    [end, to] = useState(""),
    [clip, inspect] = useState<Clip>(),
    [bar, place] = useState("1"),
    [attach, share] = useState(false),
    [grantId, setGrant] = useState(""),
    [approved, setApproved] = useState(false),
    [instrumental, confirmInstrumental] = useState(false),
    [showSaved, savedOnly] = useState(false),
    [compareId, compare] = useState(""),
    [billing, setBilling] = useState<{
      provider: string;
      requests: number;
      estimatedCents: number;
      reportedCents: number | null;
      reportedRequests: number;
      retainedSeconds: number;
      tokens: number;
      characterCredits: number;
      uncertain: number;
    }>();
  const queue = jobs.filter((job) => ["running", "queued"].includes(job.state));
  const visibleJobs = showSaved ? jobs.filter((j) => j.favorite || queue.includes(j)) : jobs;
  const usage = jobs.filter((job) => job.provider === provider);
  const uncertain = usage.filter(
    (j) => j.state === "unknown_outcome" || j.state === "submitted" || j.state === "cancelled" || j.reconciliation?.outcome === "failed",
  );
  const other = jobs.find((job) => job.id === compareId && job.id !== id && job.state === "complete");
  const cap = caps.find((c) => c.provider === provider),
    active = visibleJobs.find((j) => j.id === id);
  const reload = async () => setCaps(await read<Cap[]>("snoop_music_providers"));
  useEffect(() => {
    void reload().catch((e) => fail(explain(e)));
    let live = true;
    async function refresh() {
      try {
        const rows = await read<Job[]>("snoop_music_history");
        if (live) history(rows);
      } catch (e) {
        if (live) fail(explain(e));
      }
    }
    void refresh();
    const timer = setInterval(() => void refresh(), 3500);
    return () => {
      live = false;
      clearInterval(timer);
    };
  }, []);
  const selection = { id, start: Number(start), ...(end ? { end: Number(end) } : {}) };
  useEffect(() => {
    inspect(undefined);
    share(false);
    if (active?.state !== "complete") return;
    let live = true;
    const timer = setTimeout(() => {
      void read<Clip>("snoop_music_select_clip", selection)
        .then((r) => {
          if (live) {
            inspect(r);
            fail("");
          }
        })
        .catch((e) => {
          if (live) fail(explain(e));
        });
    }, 240);
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [start, end, id, active?.state]);
  const shared = !!(attach && clip && cap?.reference && cap.mode !== "local");
  const approval = (requestId: string) => ({
    requestId,
    provider,
    destination: cap?.destination,
    reference: { ...selection, sha256: clip?.sha256 },
    instrumentalReference: instrumental,
  });
  useEffect(() => {
    setApproved(false);
    if (!grantId || !shared || !clip) return;
    let live = true;
    const verify = async () => {
      try {
        const status = await read<{ approved: boolean }>("snoop_music_reference_status", approval(grantId));
        if (live) setApproved(status.approved);
      } catch {
        if (live) setApproved(false);
      }
    };
    void verify();
    const timer = setInterval(() => void verify(), 5000);
    return () => {
      live = false;
      clearInterval(timer);
    };
  }, [grantId, shared, clip, provider, instrumental, cap?.destination]);
  useEffect(() => {
    setGrant("");
    setApproved(false);
    confirmInstrumental(false);
  }, [id, provider, start, end, attach]);
  function submit(form: HTMLFormElement) {
    if (!cap || (shared && (!approved || !grantId))) return;
    const data = new FormData(form);
    void perform(() =>
      propose("snoop_music_generate", {
        requestId: shared ? grantId : crypto.randomUUID(),
        ...(shared && { instrumentalReference: instrumental }),
        ...(data.get("repeatOf") ? { repeatOf: data.get("repeatOf") } : {}),
        ...(data.get("genre") ? { genre: data.get("genre") } : {}),
        ...(data.get("mood") ? { mood: data.get("mood") } : {}),
        provider,
        prompt: String(data.get("prompt")),
        seconds: Number(data.get("seconds")),
        destination: cap.destination,
        costLimitCents: cap.requestCents,
        ...(data.get("bpm") ? { bpm: Number(data.get("bpm")) } : {}),
        ...(data.get("key") ? { key: data.get("key") } : {}),
        ...(data.get("lyrics") ? { lyrics: data.get("lyrics") } : {}),
        ...(attach && clip && cap.reference ? { reference: { ...selection, sha256: clip.sha256 } } : {}),
      }).then(() => {
        if (shared) share(false);
      }),
    );
  }
  return (
    <section className="page lab workspace musicWorkspace">
      <div className="heading workspaceTop">
        <h1>Music Studio</h1>
        <span className="songSelection">
          <Music2 aria-hidden />
          {revision ? revision.song.title + " · v" + revision.revision : "No song selected"}
        </span>
      </div>
      <ErrorLine message={error} />
      <div className="musicGrid">
        <section className="module generateCard">
          <CardTitle icon={AudioLines} title="Generate">
            {cap && <span className="cardTag engineMode">{cap.handoff ? "Manual" : cap.mode}</span>}
          </CardTitle>
          <label>
            Music engine
            <select
              value={provider}
              onChange={(e) => {
                pick(e.target.value);
                share(false);
              }}
            >
              {Object.entries(names).map(([v, n]) => (
                <option value={v} key={v}>
                  {n}
                </option>
              ))}
            </select>
          </label>
          {cap &&
            (cap.handoff ? (
              <div className="manualHandoff">
                <p>{cap.handoff}</p>
                <p>
                  Visit <code>{cap.destination}</code> yourself. Confirm your account and rights, then review the
                  vendor’s current terms before submitting.
                </p>
                <label>
                  Draft for manual handoff
                  <textarea rows={4} maxLength={2000} onFocus={(e) => e.currentTarget.select()} />
                </label>
                <small>
                  Copy the text yourself. This draft stays here until you leave this page. Snoop sends nothing and
                  cannot retrieve a take.
                </small>
              </div>
            ) : (
              <>
                {cap.connector && (
                  <p>
                    Use an authorized Suno access token for <code>{cap.connector}</code>. Check the connection,
                    then select the approved tool in provider settings. A submission may use credits.
                  </p>
                )}
                <GenerationSettings key={provider} cap={cap} reload={reload} />
                {cap.configured && (
                  <>
                    <div className="fields">
                      <button
                        disabled={busy}
                        onClick={() =>
                          void perform(() =>
                            propose("snoop_music_check", { provider, destination: cap.destination }),
                          )
                        }
                      >
                        Check connection
                      </button>
                      <button disabled={busy} onClick={() => void perform(reload)}>
                        Refresh status
                      </button>
                    </div>
                    <small>
                      {cap.check
                        ? "Verified " +
                          cap.check.scope +
                          " · " +
                          new Date(cap.check.checkedAt).toLocaleTimeString()
                        : "Connection unverified. Refresh status after approval."}
                    </small>
                    {cap.check?.runtime && (
                      <small>
                        {cap.check.runtime} {cap.check.version} · {cap.check.license ?? "Review vendor license"}
                      </small>
                    )}
                    {(cap.check?.hardware ?? cap.hardware) && (
                      <small>
                        {(cap.check?.hardware ?? cap.hardware)!.acceleration} ·{" "}
                        {(cap.check?.hardware ?? cap.hardware)!.availableMemoryMiB} MiB memory available ·{" "}
                        {(cap.check?.hardware ?? cap.hardware)!.availableStorageMiB} MiB free storage
                      </small>
                    )}
                  </>
                )}
                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    submit(e.currentTarget);
                  }}
                >
                  <label>
                    Describe the music
                    <textarea
                      name="prompt"
                      required
                      maxLength={2000}
                      rows={3}
                      placeholder="Warm electric piano, broken drum groove and a quiet bridge"
                    />
                  </label>
                  <div className="fields">
                    <label>
                      Genre
                      <input name="genre" placeholder="e.g. Jazz" maxLength={100} />
                    </label>
                    <label>
                      Mood
                      <input name="mood" placeholder="e.g. Relaxed" maxLength={100} />
                    </label>
                  </div>
                  {cap.lyrics && (
                    <label>
                      Lyrics · optional
                      <textarea
                        name="lyrics"
                        maxLength={2000}
                        rows={2}
                        placeholder="Leave blank for an instrumental"
                      />
                    </label>
                  )}
                  <div className="fields">
                    <label>
                      Seconds
                      <input
                        key={provider}
                        name="seconds"
                        type="number"
                        min={cap.minSeconds}
                        max={cap.maxSeconds}
                        required
                        defaultValue={Math.min(cap.maxSeconds, 60)}
                      />
                    </label>
                    <label>
                      BPM
                      <input
                        name="bpm"
                        placeholder="Auto"
                        type="number"
                        min={30}
                        max={300}
                        defaultValue={revision?.song.tempos[0]?.bpm}
                      />
                    </label>
                    <label>
                      Key
                      <input name="key" maxLength={24} placeholder="C minor" />
                    </label>
                  </div>
                  {cap.reference && clip && clip.seconds <= 30 && (
                    <label className="inline">
                      <input type="checkbox" checked={attach} onChange={(e) => share(e.target.checked)} /> Include
                      selected {clip.seconds.toFixed(1)}s excerpt
                    </label>
                  )}
                  {shared && (
                    <>
                      {provider === "lyria-4" && (
                        <label className="inline">
                          <input
                            type="checkbox"
                            checked={instrumental}
                            onChange={(event) => confirmInstrumental(event.target.checked)}
                          />
                          This reference is instrumental and contains no voices.
                        </label>
                      )}
                      <small>
                        {clip?.sha256.slice(0, 12)} · Send only to {cap.destination}
                      </small>
                      <button
                        type="button"
                        disabled={busy || approved || (provider === "lyria-4" && !instrumental)}
                        onClick={() =>
                          void perform(async () => {
                            const requestId = crypto.randomUUID();
                            setGrant(requestId);
                            await propose("snoop_music_authorize_reference", approval(requestId));
                          })
                        }
                      >
                        {approved ? "Excerpt approved for one request" : "Review excerpt sharing"}
                      </button>
                    </>
                  )}
                  {cap.requestCents > 0 && uncertain.length > 0 && (
                    <label>
                      Repeat after checking provider charges
                      <select name="repeatOf" defaultValue="">
                        <option value="">New request only</option>
                        {uncertain.filter((j) => ["owner checked", "failed"].includes(j.reconciliation?.outcome ?? "")).map((j) => (
                          <option key={j.id} value={j.id}>
                            {j.id} · {j.state}
                          </option>
                        ))}
                      </select>
                    </label>
                  )}
                  <small>
                    {cap.configured ? cap.destination : "Configure the engine to generate."}{" "}
                    {cap.requestCents > 0 ? "· up to " + cap.requestCents + "¢" : ""}
                  </small>
                  <button
                    disabled={
                      busy ||
                      !cap.configured ||
                      queue.length >= 10 ||
                      (shared && !approved) ||
                      ((cap.mode !== "local" || cap.provider !== "ace-step") &&
                        (!cap.verified || !cap.reviewedTerms)) ||
                      (!!cap.connector && (!cap.sunoTool || !cap.check?.tools?.includes(cap.sunoTool)))
                    }
                    className="primary generateAction"
                  >
                    <AudioLines aria-hidden />
                    Review generation
                  </button>
                </form>
              </>
            ))}
        </section>
        <div className="musicResults">
          <section className="module takesCard">
            <CardTitle icon={Headphones} title="Takes">
              <button className="favoriteFilter" aria-pressed={showSaved} onClick={() => savedOnly(!showSaved)}>
                <Star aria-hidden /> {showSaved ? "Show all" : "Favorites"}
              </button>
            </CardTitle>
            <div className="queueSummary">
              <ListMusic aria-hidden /> Queue {queue.length}/10
              <span className="queueSlots" aria-hidden="true">
                {Array.from({ length: 10 }, (_, i) => (
                  <i key={i} className={i < queue.length ? "filled" : ""} />
                ))}
              </span>
              <span>One job at a time</span>
            </div>
            {!visibleJobs.length ? (
              <div className="emptyTakes">
                <Reel />
                <h3>{showSaved ? "No favorites yet" : "No takes yet"}</h3>
                <p>
                  {showSaved
                    ? "Save a take with the star to find it here."
                    : "Preview, trim and compare your takes here."}
                </p>
              </div>
            ) : (
              <div className="takeList" role="group" aria-label="Recent takes">
                {visibleJobs.map((j) => (
                  <div key={j.id}>
                    <button
                      className="take"
                      aria-pressed={j.id === id}
                      onClick={() => {
                        select(j.id);
                        from("0");
                        to("");
                        share(false);
                      }}
                    >
                      <span>
                        {j.favorite ? "★ " : ""}
                        {names[j.provider]}
                        <small>{new Date(j.created).toLocaleString()}</small>
                      </span>
                      <span>
                        {j.seconds ? j.seconds.toFixed(1) + "s" : j.state}
                        {j.costLimitCents > 0 && <small>≤ {j.costLimitCents}¢</small>}
                      </span>
                    </button>
                    {j.state === "running" && (
                      <div>
                        <small>{j.stage ?? "Starting"}</small>
                        <progress aria-label="Generation progress" max={100} value={j.percent} />
                      </div>
                    )}
                    {j.state === "queued" && <small>Position {j.position}</small>}
                    {(j.state === "running" || j.state === "queued") && (
                      <button
                        disabled={busy}
                        onClick={() => void perform(() => propose("snoop_music_cancel", { id: j.id }))}
                      >
                        Stop processing
                      </button>
                    )}
                  </div>
                ))}
              </div>
            )}
            {active?.message && <p>{active.message}</p>}
            {active && cap && active.provider === provider && ["unknown_outcome", "submitted", "cancelled", "failed"].includes(active.state) && (
              <form onSubmit={(e) => {
                e.preventDefault();
                const history = new FormData(e.currentTarget).get("history");
                void perform(() => propose("snoop_music_check", { provider, destination: cap.destination,
                  job: active.id, ...(history ? { history: String(history) } : {}) }));
              }}>
                {active.referenceId && <small>Provider job {active.referenceId}</small>}
                {(!active.referenceId || !active.configuration || !["ace-step", "stable-audio"].includes(provider)) && (
                  <label>Reference from your review of this request and its charges in provider history
                    <input name="history" minLength={3} maxLength={128} required />
                  </label>
                )}
                {active.reconciliation && <p>Last provider review · {active.reconciliation.outcome}</p>}
                <button disabled={busy}>Reconcile existing request</button>
              </form>
            )}
            {active?.state === "complete" && (
              <>
                <button
                  disabled={busy}
                  onClick={() =>
                    void perform(() => propose("snoop_music_favorite", { id, favorite: !active.favorite }))
                  }
                >
                  <Star />
                  {active.favorite ? "Remove favorite" : "Save favorite"}
                </button>
                {active.usage?.billedCents !== undefined && (
                  <small>Worker reported {active.usage.billedCents}¢</small>
                )}
                {active.usage?.tokens !== undefined && <small>{active.usage.tokens} tokens</small>}
                {active.usage?.characters !== undefined && (
                  <small>{active.usage.characters} character credits</small>
                )}
                <label>
                  Compare this take with
                  <select value={other?.id ?? ""} onChange={(e) => compare(e.target.value)}>
                    <option value="">Choose another take</option>
                    {jobs
                      .filter((j) => j.id !== id && j.state === "complete")
                      .map((j) => (
                        <option key={j.id} value={j.id}>
                          {names[j.provider]} · {new Date(j.created).toLocaleString()} · {j.seconds?.toFixed(1)}s
                        </option>
                      ))}
                  </select>
                </label>
                {other && (
                  <div className="fields">
                    {[active, other].map((take, i) => {
                      const first = Number(start);
                      const last = Math.min(Number(end || Infinity), first + 30, active.seconds!, other.seconds!);
                      return (
                        <button
                          key={take.id}
                          disabled={busy || !(first >= 0 && last > first)}
                          onClick={() =>
                            void perform(() =>
                              propose("snoop_music_preview", { id: take.id, start: first, end: last }),
                            )
                          }
                        >
                          <Play />
                          {i ? "B" : "A"} · {names[take.provider]} · {Math.max(0, last - first).toFixed(1)}s
                        </button>
                      );
                    })}
                  </div>
                )}
                <div className="wave" role="img" aria-label="Excerpt waveform">
                  {clip?.peaks.map((p, i) => (
                    <i key={i} style={{ height: Math.max(2, 100 * Math.sqrt(p)) + "%" }} />
                  ))}
                </div>
                <div className="fields">
                  <label>
                    Start (s)
                    <input type="number" min={0} step={0.1} value={start} onChange={(e) => from(e.target.value)} />
                  </label>
                  <label>
                    End (s)
                    <input
                      type="number"
                      min={0}
                      step={0.1}
                      value={end}
                      placeholder={String(active.seconds)}
                      onChange={(e) => to(e.target.value)}
                    />
                  </label>
                </div>
                <button
                  disabled={!clip || busy}
                  onClick={() => void perform(() => propose("snoop_music_preview", selection))}
                >
                  <Play />
                  Preview up to 30s
                </button>
                {revision ? (
                  <>
                    <label>
                      Place at bar
                      <input
                        value={bar}
                        type="number"
                        min={1}
                        max={9999}
                        onChange={(e) => place(e.target.value)}
                      />
                    </label>
                    <button
                      className="primary"
                      disabled={busy || !clip}
                      onClick={() =>
                        void perform(() =>
                          propose("snoop_music_import", {
                            ...reference(revision),
                            clip: selection,
                            sha256: clip!.sha256,
                            name: names[active.provider],
                            bar: Number(bar),
                          }),
                        )
                      }
                    >
                      Import into new revision
                    </button>
                  </>
                ) : (
                  <p>Select a song to import this take.</p>
                )}
              </>
            )}
          </section>
          <section className="module usageCard">
            <CardTitle icon={ChartColumn} title="Usage">
              <span className="providerName">{names[provider]}</span>
            </CardTitle>
            <dl className="usageFigures">
              <div>
                <dt>Recent requests</dt>
                <dd>{usage.length}</dd>
              </div>
              <div>
                <dt>Estimated cost</dt>
                <dd>{usage.reduce((n, j) => n + (j.estimatedCents ?? j.costLimitCents), 0)}¢</dd>
              </div>
              <div>
                <dt>Retained audio</dt>
                <dd>{usage.reduce((n, j) => n + (j.seconds ?? 0), 0).toFixed(1)}s</dd>
              </div>
            </dl>
            <small>Estimates include cancellations and unknown outcomes. Confirm billing with the provider.</small>
            <button
              disabled={busy}
              onClick={() => void perform(async () => setBilling(await read("snoop_music_usage", { provider })))}
            >
              <RefreshCw aria-hidden /> Check all usage
            </button>
            {billing?.provider === provider && (
              <small role="status">
                {billing.requests} requests · {billing.estimatedCents}¢ estimated ·{" "}
                {billing.retainedSeconds.toFixed(1)}s · {billing.uncertain} uncertain
                {billing.reportedCents !== null &&
                  " · " + billing.reportedCents + "¢ reported for " + billing.reportedRequests + " requests"}
                {!!billing.tokens && " · " + billing.tokens + " tokens"}
                {!!billing.characterCredits && " · " + billing.characterCredits + " character credits"}
              </small>
            )}
          </section>
        </div>
      </div>
      {revision &&
        revision.song.parts
          .filter((p) => p.kind === "audio")
          .map((p) => (
            <form
              key={p.id}
              className="module"
              onSubmit={(e) => {
                e.preventDefault();
                const d = new FormData(e.currentTarget);
                void perform(() =>
                  propose("snoop_music_to_garageband", {
                    ...reference(revision),
                    partId: p.id,
                    track: Number(d.get("track")),
                    donor: "donors/" + d.get("donor"),
                  }),
                );
              }}
            >
              <h3>{p.name} · GarageBand copy</h3>
              <p>Choose a saved empty 4/4 donor with matching tempo and a pair of mono tracks.</p>
              <div className="fields">
                <label>
                  Donor file
                  <input name="donor" required placeholder="Study.band" />
                </label>
                <label>
                  First track
                  <input name="track" required type="number" min={1} max={254} defaultValue={1} />
                </label>
              </div>
              <button disabled={busy}>Review stereo placement</button>
            </form>
          ))}
    </section>
  );
}

type Browser = { current: string | null; window: string; presets: { name: string; score: number }[] };
type Favorite = { name: string; parameters: { name: string; value: unknown }[] };
export function SetupPage(props: Props) {
  const { error, busy, perform, propose } = useWork(props);
  const [data, scan] = useState<Setup>(),
    [query, write] = useState(""),
    [sounds, list] = useState<Browser>(),
    [guide, show] = useState<{ setup: string; test: string[] }>(),
    [isolated, isolate] = useState(false);
  const storage = "snoop.sound." + (props.revision?.song.id ?? "favorites");
  const [saved, save] = useState<Favorite[]>(() => JSON.parse(localStorage.getItem(storage) ?? "[]"));
  const [mapping, assign] = useState<{ selected: string | null; mpkMiniIV: boolean | null }>();
  const [permission, check] = useState<{
    accessibility: boolean;
    automation: string;
    garageBand: { running: boolean };
  }>();
  const refresh = () =>
    perform(async () => {
      check(undefined);
      scan(await read<Setup>("inmusic_verify_setup"));
      assign(undefined);
      check(await read("gb_check_permissions", { passive: true }));
    });
  useEffect(() => {
    void refresh();
  }, []);
  return (
    <section className="page lab workspace akaiWorkspace">
      <div className="heading workspaceTop">
        <h1>Get my MPK ready</h1>
        <button disabled={busy} onClick={() => void refresh()}>
          <RefreshCw aria-hidden />
          Check again
        </button>
      </div>
      <ErrorLine message={error} />
      <div className="akaiGrid">
        {data ? (
          <SetupCards data={data} busy={busy} open={() => void perform(() => propose("inmusic_open"))} />
        ) : (
          busy && (
            <p className="checkingDevices" role="status">
              Checking your controller and software…
            </p>
          )
        )}
        <section className="module mappingCard">
          <CardTitle icon={SlidersHorizontal} title="Controller mapping" />
          <label>
            Controller profile
            <select
              defaultValue=""
              disabled={busy}
              onChange={(e) => {
                show(undefined);
                const daw = e.target.value;
                void perform(async () => show(await read("akai_daw_profile", { daw })));
              }}
            >
              <option value="" disabled>
                Choose a DAW
              </option>
              {Object.entries({
                garageband: "GarageBand",
                mpc3: "MPC 3 Beats",
                live: "Ableton Live",
                logic: "Logic Pro",
                fl: "FL Studio",
                cubase: "Cubase",
              }).map(([v, n]) => (
                <option value={v} key={v}>
                  {n}
                </option>
              ))}
            </select>
          </label>
          {permission && (
            <div className="permissionsLine">
              <span>GarageBand {permission.garageBand.running ? "running" : "closed"}</span>
              <span>Accessibility {permission.accessibility ? "granted" : "needed"}</span>
              <span>Automation {permission.garageBand.running ? permission.automation : "unchecked"}</span>
            </div>
          )}
          {guide && (
            <>
              <p>{guide.setup}</p>
              <small>Test on the controller · {guide.test.join(", ")}</small>
            </>
          )}
          <small>
            {mapping?.selected
              ? (mapping.mpkMiniIV ? "MPK mini IV selected" : "Other controller selected") +
                " · " +
                mapping.selected
              : "Open GarageBand Settings → Audio/MIDI to check the selected controller."}
          </small>
          <button
            disabled={busy || !permission?.accessibility || !permission.garageBand.running}
            onClick={() =>
              void perform(async () => assign(await read("gb_midi_controller_status", { openSettings: false })))
            }
          >
            Read GarageBand mapping
          </button>
        </section>
        <section className="module soundCard">
          <CardTitle icon={Piano} title="Instrument browser" />
          <form
            onSubmit={(event) => {
              event.preventDefault();
              void perform(async () =>
                list(
                  await read("sic_search_presets", {
                    query:
                      query ||
                      props.revision?.song.parts
                        .map((p) => p.name)
                        .join(" ")
                        .slice(0, 240) ||
                      "",
                  }),
                ),
              );
            }}
          >
            <label>
              Sound, genre or track role
              <input value={query} onChange={(e) => write(e.target.value)} placeholder="Warm bass" />
            </label>
            <p>
              Open Studio Instrument Collection in GarageBand. Choose Browse in the plug-in to show its presets.
            </p>
            <button className="primary" disabled={busy}>
              <Search aria-hidden /> Find sounds
            </button>
          </form>
          {sounds && (
            <>
              {sounds.current && (
                <>
                  <h3>{sounds.current}</h3>
                  <label className="inline">
                    <input type="checkbox" checked={isolated} onChange={(e) => isolate(e.target.checked)} />
                    Only the selected track receives preview MIDI
                  </label>
                  <button
                    disabled={busy || !isolated}
                    onClick={() =>
                      void perform(() =>
                        propose("sic_audition", { window: sounds.window, preset: sounds.current, isolated: true }),
                      )
                    }
                  >
                    <Play />
                    Audition
                  </button>
                  <button
                    disabled={busy}
                    onClick={() =>
                      void perform(async () => {
                        const state = await read<{ current: string; parameters: Favorite["parameters"] }>(
                          "sic_parameters",
                        );
                        if (state.current !== sounds.current) throw Error("Refresh the instrument list first.");
                        const items = [
                          { name: state.current, parameters: state.parameters },
                          ...saved.filter((s) => s.name !== state.current),
                        ].slice(0, 50);
                        localStorage.setItem(storage, JSON.stringify(items));
                        save(items);
                      })
                    }
                  >
                    <Star />
                    Save sound
                  </button>
                </>
              )}
              {saved.map((s) => (
                <details key={s.name}>
                  <Disclosure>
                    <Star aria-hidden />
                    {s.name}
                  </Disclosure>
                  <p>{s.parameters.map((p) => p.name + " " + p.value).join(" · ") || "No readable parameters"}</p>
                  <button
                    disabled={busy || !sounds.current}
                    onClick={() =>
                      void perform(() =>
                        propose("sic_load_preset", {
                          window: sounds.window,
                          preset: s.name,
                          expected: sounds.current,
                        }),
                      )
                    }
                  >
                    Recall preset
                  </button>
                </details>
              ))}
              {!sounds.presets.length && <p>Try a different sound or select one manually in GarageBand.</p>}
              {sounds.presets.map((s, i) => (
                <button
                  key={i}
                  disabled={busy || !sounds.current}
                  onClick={() =>
                    void perform(() =>
                      propose("sic_load_preset", {
                        window: sounds.window,
                        preset: s.name,
                        expected: sounds.current,
                      }),
                    )
                  }
                >
                  {s.name}
                </button>
              ))}
            </>
          )}
        </section>
        <Instruments {...props} />
      </div>
    </section>
  );
}
