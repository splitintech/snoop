import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { ArrowLeft, ArrowUpRight, Check, ChevronRight, RefreshCw, Search, X } from "lucide-react";
import { explain } from "./api";
import { InstrumentIcon } from "./InstrumentIcon";
import {
  artwork,
  catalog,
  currentTrack,
  sources,
  type Catalog,
  type Source,
  type Sound,
} from "./instrumentCatalog";
import "./instrumentBrowser.css";

const first = [
  "Synthesizer",
  "Piano",
  "Guitar",
  "Bass",
  "Drum Kit",
  "Electronic Drum Kit",
  "Percussion",
  "Mallet",
  "Keyboards",
  "Vintage B3 Organ",
  "Vintage Clav",
  "Vintage Electric Piano",
  "Orchestral",
  "World",
  "Vintage Mellotron",
  "Arpeggiator",
];
const priority = (name: string) => (first.includes(name) ? first.indexOf(name) : first.length);
const hints: Record<Source, string> = {
  GarageBand: "Some patches may need a download in GarageBand.",
  LMMS: "Includes native instruments, built-in voices and available presets.",
  "Audio Units": "Instrument plug-ins registered on this Mac.",
  Akai: "Includes Studio Instrument Collection and related plug-ins.",
};
const batch = 64;

export function InstrumentBrowser({
  selected,
  choose,
  close,
}: {
  selected?: Sound;
  choose: (sound: Sound) => void;
  close: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const search = useRef<HTMLInputElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const [source, change] = useState<Source>(selected?.source ?? "GarageBand");
  const [extra, inspect] = useState(false);
  const [version, reload] = useState(0);
  const [library, setLibrary] = useState<Catalog>();
  const [error, fail] = useState("");
  const [group, focusGroup] = useState("");
  const [query, filter] = useState("");
  const [limit, show] = useState(batch);

  useLayoutEffect(() => {
    const el = dialog.current!;
    el.showModal();
    search.current?.focus();
    return () => el.close();
  }, []);
  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    catalog(source, extra, signal).then(
      (data) => {
        if (!signal.aborted) setLibrary(data);
      },
      (e) => {
        if (!signal.aborted) fail(explain(e));
      },
    );
    return () => controller.abort();
  }, [source, extra, version]);

  function browse(family = "") {
    focusGroup(family);
    filter("");
    search.current?.focus();
  }
  function load(next: Source, presets = false) {
    setLibrary(undefined);
    fail("");
    change(next);
    inspect(presets);
    browse();
    reload((v) => v + 1);
  }
  useEffect(() => {
    show(batch);
    if (list.current) list.current.scrollTop = 0;
  }, [group, query, library]);
  const families = useMemo(() => {
    const map = new Map<string, Sound[]>();
    for (const sound of library?.sounds ?? []) {
      const family = map.get(sound.group) ?? [];
      family.push(sound);
      map.set(sound.group, family);
    }
    const sorted = [...map];
    if (source === "GarageBand") sorted.sort(([a], [b]) => priority(a) - priority(b) || a.localeCompare(b));
    return sorted;
  }, [library, source]);
  const words = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
  const results = (library?.sounds ?? []).filter(
    (s) =>
      (!group || s.group === group) &&
      words.every((w) => (s.name + " " + s.group + " " + s.detail).toLowerCase().includes(w)),
  );
  const tiles = !group && !words.length && families.length > 1 && (source === "GarageBand" || source === "LMMS");
  const presets = extra && source === "Akai";
  const workshop = extra && source === "LMMS";
  const active = (s: Sound) =>
    selected?.source === s.source &&
    selected.kind === s.kind &&
    selected.name === s.name &&
    selected.detail === s.detail;
  function row(s: Sound, i: number) {
    return (
      <button
        className={"soundRow" + (s.kind === "current" ? " keepSound" : "")}
        key={i}
        aria-label={"Use " + s.name + " in chat"}
        aria-pressed={active(s)}
        onClick={() => choose(s)}
      >
        <InstrumentIcon art={s.art} />
        <span>
          <strong>{s.name}</strong>
          <small>{s.detail}</small>
        </span>
        {active(s) ? <Check /> : <ArrowUpRight />}
      </button>
    );
  }
  return (
    <dialog
      ref={dialog}
      aria-labelledby="instruments-title"
      className="instrumentMenu"
      onCancel={(e) => {
        e.preventDefault();
        close();
      }}
      onClick={(e) => {
        if (e.target === e.currentTarget) close();
      }}
    >
      <div className="soundPanel">
        <div className="soundTitle">
          <h2 id="instruments-title">Instruments</h2>
          <button
            className="icon"
            title="Refresh library"
            aria-label="Refresh library"
            onClick={() => load(source, extra)}
          >
            <RefreshCw />
          </button>
          <button className="icon" aria-label="Close instruments" onClick={close}>
            <X />
          </button>
        </div>
        <div className="soundSources" role="group" aria-label="Instrument source">
          {sources.map((s) => (
            <button key={s} aria-pressed={source === s} onClick={() => load(s)}>
              {s}
            </button>
          ))}
        </div>
        <label className="soundSearch">
          <Search />
          <input
            type="search"
            aria-label="Search instruments"
            ref={search}
            value={query}
            placeholder={"Search " + (group || (workshop ? "Atelier" : source)) + "…"}
            onChange={(e) => filter(e.target.value)}
            onKeyDown={(e) => {
              if (e.nativeEvent.isComposing) return;
              if (e.key === "ArrowDown") {
                e.preventDefault();
                list.current?.querySelector("button")?.focus();
              }
              if (e.key === "Enter" && words.length && results.length === 1) {
                // Closing the dialog restores focus to the trigger before the key's default action.
                e.preventDefault();
                choose(results[0]!);
              }
            }}
          />
        </label>
        {source === "LMMS" && (
          <button className="inspectPresets" onClick={() => load("LMMS", !extra)}>
            {workshop ? "Back to LMMS instruments" : "Browse optional Atelier instruments"}
            <ChevronRight />
          </button>
        )}
        {source === "Akai" && (
          <button className="inspectPresets" onClick={() => load("Akai", !extra)}>
            {presets ? "Back to registered instruments" : "Read presets from the open instrument window"}
            <ChevronRight />
          </button>
        )}
        {source === "GarageBand" && !group && !words.length && row(currentTrack, -1)}
        <div className="soundCount">
          {group ? (
            <button onClick={() => browse()}>
              <ArrowLeft />
              {group}
            </button>
          ) : (
            <span>
              {tiles
                ? "Families"
                : workshop
                  ? "Atelier"
                  : presets
                    ? "Visible presets"
                    : words.length
                      ? "Results"
                      : "Instruments"}
            </span>
          )}
          <span role="status">
            {library
              ? results.length.toLocaleString() + " " + (results.length === 1 ? "sound" : "sounds")
              : error
                ? "Unavailable"
                : "Reading library…"}
          </span>
        </div>
        <div className="soundScroll" ref={list} tabIndex={0} role="region" aria-label="Available instruments">
          {error && (
            <p role="alert">
              {error} <button onClick={() => load(source, extra)}>Retry</button>
            </p>
          )}
          {library?.warning && <p>{library.warning}</p>}
          {library && !results.length && (
            <p>
              {words.length
                ? "No matches. Try another name or category."
                : presets
                  ? "No presets are visible. Open the Studio Instrument Collection preset browser, then refresh."
                  : "No instruments found for " +
                    (workshop ? "Atelier" : source) +
                    ". Check the installation, then refresh."}
            </p>
          )}
          {tiles ? (
            <div className="soundTiles">
              {families.map(([family, sounds]) => (
                <button key={family} onClick={() => browse(family)} aria-label={"Browse " + family}>
                  <InstrumentIcon art={artwork(family, sounds[0]!.art)} />
                  <span>{family}</span>
                  <small>{sounds.length}</small>
                </button>
              ))}
            </div>
          ) : (
            results.slice(0, limit).map(row)
          )}
          {!tiles && results.length > limit && (
            <button className="moreSounds" onClick={() => show((n) => n + batch)}>
              Show more sounds
            </button>
          )}
        </div>
        <div className="soundNote">
          Chat shares your selection with the model. Picking a sound leaves your project unchanged.
          <span>
            {presets
              ? "Only presets visible in the open window are listed."
              : workshop
                ? "Atelier requires a local workshop installation."
                : hints[source]}
          </span>
        </div>
      </div>
    </dialog>
  );
}
