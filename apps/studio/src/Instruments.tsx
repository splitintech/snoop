import { Columns2 } from "lucide-react";
import { CardTitle, Disclosure } from "./WorkspaceCards";
import { useState } from "react";
import { read } from "./api";
import { InstrumentIcon } from "./InstrumentIcon";
import { artwork } from "./instrumentCatalog";
import { ErrorLine } from "./Elements";
import { useWork, type Props } from "./Workspaces";

type Setting = { name: string; value: number };
type Choice = { name: string; reasons: string[]; score: number };
type Panel = { current: string | null; window: string; adjustable: Setting[] };
type Page = Panel & { presets: Choice[]; alternatives: Choice[]; totalVisible: number };
type Snapshot = { preset: string; settings: Setting[] };
type Index = { presets: string[]; instruments: string[] };
type Slot = "A" | "B";
function stored<T>(key: string, fallback: T): T {
  try {
    return JSON.parse(localStorage.getItem(key) || "null") ?? fallback;
  } catch {
    return fallback;
  }
}
const indexName = "snoop.instrument-index.v1";

export function Instruments(props: Props) {
  const revision = props.revision;
  return (
    <Comparison key={revision ? JSON.stringify([revision.song.id, revision.revision]) : "global"} {...props} />
  );
}

function Comparison(props: Props) {
  const { revision } = props,
    { busy, error, perform, propose } = useWork(props);
  const [part, setPart] = useState(revision?.song.parts[0]?.id ?? "");
  const [genre, setGenre] = useState(""),
    [section, setSection] = useState(""),
    [query, setQuery] = useState("");
  const [catalog, index] = useState<Index>(() => stored(indexName, { instruments: [], presets: [] }));
  const [view, results] = useState<Page>(),
    [isolated, isolate] = useState(false);
  const [meter, setMeter] = useState("");
  const [, refresh] = useState(0);
  const track = revision?.song.parts.find((p) => p.id === part);
  const key = "snoop.compare.v1." + JSON.stringify([revision?.song.id, revision?.revision, part]);
  const choices = stored<Partial<Record<Slot, Snapshot>>>(key, {});
  const context = {
    genre: genre.trim() || undefined,
    role: track?.name,
    arrangement: section.trim() || undefined,
    tempo: revision?.song.tempos[0]?.bpm,
  };
  async function search() {
    results(undefined);
    setMeter("");
    const units = await read<{ candidates: { name: string }[]; matches: { name: string }[] }>(
      "akai_studio_instruments",
    );
    const instruments = [...new Set([...units.matches, ...units.candidates].map((c) => c.name))].sort();
    const first = await read<Page>("sic_search_presets", { context });
    const all = [...first.presets];
    for (let offset = all.length; offset < first.totalVisible; ) {
      const next = await read<Page>("sic_search_presets", { context, offset });
      if (
        !next.presets.length ||
        next.totalVisible !== first.totalVisible ||
        next.window !== first.window ||
        next.current !== first.current
      )
        throw Error("Preset list changed. Refresh it.");
      all.push(...next.presets);
      offset = all.length;
    }
    const presets = [...new Set([...all.map((p) => p.name), ...catalog.presets])].slice(0, 9000);
    localStorage.setItem(indexName, JSON.stringify({ presets, instruments }));
    index({ presets, instruments });
    results({ ...first, presets: all });
  }
  async function inspect() {
    if (!view) throw Error("Refresh the index first.");
    const p = await read<Panel>("sic_parameters");
    if (p.window !== view.window || !p.current)
      throw Error("Check the instrument window and select a visible preset.");
    results({ ...view, current: p.current });
    return p;
  }
  async function remember(slot: Slot) {
    const p = await inspect();
    localStorage.setItem(
      key,
      JSON.stringify({ ...choices, [slot]: { preset: p.current, settings: p.adjustable } }),
    );
    refresh((v) => v + 1);
  }
  async function load(choice: Snapshot) {
    const p = await inspect();
    setMeter("");
    await propose("sic_load_preset", {
      window: p.window,
      preset: choice.preset,
      expected: p.current,
      ...(choice.settings.length ? { settings: choice.settings } : {}),
    });
  }
  async function listen(choice: Snapshot) {
    const p = await inspect();
    if (
      !isolated ||
      p.current !== choice.preset ||
      choice.settings.some((s) => !p.adjustable.some((v) => v.name === s.name && v.value === s.value))
    )
      throw Error("Load the saved slot and verify its controls before auditioning.");
    await propose("sic_audition", { window: p.window, preset: p.current, isolated: true });
  }
  async function verify() {
    const p = await inspect();
    const data = await read<{ selected: boolean; measured: boolean; levels?: { peak: number } }>(
      "sic_verify_sound",
      {
        window: p.window,
        preset: p.current,
      },
    );
    setMeter(
      data.selected && data.measured && data.levels
        ? p.current + " · measured peak " + data.levels.peak.toFixed(4)
        : "No matching audition from the last 30 seconds.",
    );
  }
  const matches = (name: string) => name.toLowerCase().includes(query.trim().toLowerCase());
  const visible = view?.presets.filter((p) => matches(p.name)) ?? [];
  const unseen = catalog.presets.filter((name) => matches(name) && !view?.presets.some((p) => p.name === name));
  return (
    <section className="module compareCard">
      <CardTitle icon={Columns2} title="Compare sounds" />
      <p>
        Rank visible presets for this arrangement. Slots stay on this Mac with the selected track and revision.
      </p>
      <ErrorLine message={error} />
      <div className="comparisonGrid">
        <div className="ranking">
          {revision && (
            <label>
              Track in revision {revision.revision}
              <select
                value={part}
                onChange={(e) => {
                  setPart(e.target.value);
                  results(undefined);
                }}
              >
                {revision.song.parts.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
              </select>
            </label>
          )}
          <div className="fields">
            <label>
              Genre for ranking
              <input
                maxLength={120}
                value={genre}
                onChange={(e) => {
                  setGenre(e.target.value);
                  results(undefined);
                }}
              />
            </label>
            <label>
              Arrangement section
              <input
                maxLength={120}
                value={section}
                placeholder="Ambient intro"
                onChange={(e) => {
                  setSection(e.target.value);
                  results(undefined);
                }}
              />
            </label>
          </div>
          <button disabled={busy} onClick={() => void perform(search)}>
            Refresh preset index
          </button>
          <label>
            Filter indexed sounds
            <input value={query} onChange={(e) => setQuery(e.target.value)} />
          </label>
          <p>
            {catalog.instruments.length} registered instrument candidates · {catalog.presets.length} previously
            indexed sounds
          </p>
          {unseen.length > 0 && (
            <details>
              <Disclosure>Indexed sounds awaiting a visible match</Disclosure>
              {unseen.slice(0, 50).join(", ")}
            </details>
          )}
          {view && (
            <>
              {!visible.length && (
                <p>
                  No exact match. Try these visible alternatives or check installed instruments.{" "}
                  {catalog.instruments.slice(0, 6).join(", ")}
                </p>
              )}
              {(visible.length ? visible : view.presets).slice(0, 6).map((v) => (
                <button
                  key={v.name}
                  disabled={busy || !view.current}
                  onClick={() => void perform(() => load({ preset: v.name, settings: [] }))}
                >
                  <InstrumentIcon art={artwork(v.name, "keys")} width={19} height={19} />
                  {v.name} {v.reasons.join(" · ")}
                </button>
              ))}
              <p>Last readback · {view.current ?? "Select manually"}</p>
            </>
          )}
        </div>
        <div className="slotControls">
          <label className="inline">
            <input type="checkbox" checked={isolated} onChange={(e) => isolate(e.target.checked)} />
            Only this track receives preview MIDI
          </label>
          <div className="slotPair">
            {(["A", "B"] as const).map((slot) => {
              const choice = choices[slot];
              return (
                <div className="compareSlot" key={slot}>
                  <strong>
                    {choice && <InstrumentIcon art={artwork(choice.preset, "keys")} width={18} height={18} />}
                    {slot} · {choice?.preset ?? "Empty"}
                  </strong>
                  <button disabled={busy || !view} onClick={() => void perform(() => remember(slot))}>
                    Save current to {slot}
                  </button>
                  {choice && (
                    <>
                      <p>{choice.settings.map((p) => p.name + " " + p.value).join(" · ") || "Preset only"}</p>
                      {view &&
                      choice.preset !== view.current &&
                      !view.presets.some((p) => p.name === choice.preset) ? (
                        <p>Unavailable in this list. Select another visible sound above.</p>
                      ) : (
                        <button disabled={busy || !view} onClick={() => void perform(() => load(choice))}>
                          Review recall {slot}
                        </button>
                      )}
                      <button
                        disabled={busy || !view || !isolated}
                        onClick={() => void perform(() => listen(choice))}
                      >
                        Audition {slot}
                      </button>
                    </>
                  )}
                </div>
              );
            })}
          </div>
          <button disabled={busy || !view} onClick={() => void perform(verify)}>
            Verify recent audition
          </button>
          {meter && <p role="status">{meter}</p>}
        </div>
      </div>
    </section>
  );
}
