import { useLayoutEffect, useRef, memo, type ReactNode } from "react";
import { X, ChevronDown, AlertCircle, Check, LoaderCircle } from "lucide-react";
import { toolTitle, appName } from "./toolLibrary";
import { label, explain, pending, inFlight, type Action } from "./api";

export function Mark() {
  return (
    <svg aria-hidden="true" width="34" height="34" viewBox="0 0 42 42">
      <path
        d="M5 19v7m8-15v20m8-27v34m8-27v20m8-15v7"
        fill="none"
        transform="rotate(17 21 21)"
        stroke="currentColor"
        strokeWidth="4.6"
        strokeLinecap="round"
      />
    </svg>
  );
}

export const Signal = memo(function Signal() {
  const rows = Array.from({ length: 49 }, (_, i) => {
    const t = i / 48;
    const points = [];
    for (let n = 0; n <= 216; n++) {
      const x = n / 216;
      const pulse = (c: number, w: number) => Math.exp(-(((x - c) / w) ** 2));
      const y =
        90 +
        (t - 0.5) * (6 + 24 * pulse(0.5, 0.27)) +
        (19 * pulse(0.2, 0.115) + 53 * pulse(0.46, 0.17) + 34 * pulse(0.7, 0.12)) *
          Math.sin(32 * x - 5.9 * t + 1.5 * Math.cos(6 * x + 2 * t)) *
          (0.78 + 0.22 * Math.cos(3 * t)) +
        24 * pulse(0.54, 0.18) * Math.cos(17.5 * x + 3.8 * t) +
        11 * pulse(0.31, 0.15) * Math.sin(44 * x - 2.1 * t);
      points.push((x * 900).toFixed(1) + "," + y.toFixed(1));
    }
    return (
      <polyline
        key={i}
        points={points.join(" ")}
        stroke="url(#hue)"
        opacity={0.27 + 0.55 * Math.pow(1 - t, 1.5)}
        strokeWidth={i % 8 === 0 ? 1.25 : 0.83}
      />
    );
  });
  return (
    <svg className="signal" viewBox="0 0 900 182" aria-hidden="true" fill="none">
      <defs>
        <linearGradient id="hue">
          <stop stopColor="#cbfa71" stopOpacity="0" />
          <stop offset=".16" stopColor="#cbfa71" />
          <stop offset=".44" stopColor="#bdf859" />
          <stop offset=".66" stopColor="#62efb8" />
          <stop offset=".87" stopColor="#50c5da" />
          <stop offset="1" stopColor="#64d3cd" stopOpacity="0" />
        </linearGradient>
        <pattern id="dots" width="12" height="12" patternUnits="userSpaceOnUse">
          <circle cx="6" cy="6" r=".7" fill="#afc6c5" opacity=".22" />
        </pattern>
        <radialGradient id="fade">
          <stop stopColor="white" />
          <stop offset="1" stopColor="white" stopOpacity="0" />
        </radialGradient>
        <mask id="veil">
          <rect width="900" height="182" fill="url(#fade)" />
        </mask>
      </defs>
      <rect width="900" height="182" fill="url(#dots)" mask="url(#veil)" />
      {[90, 210, 330, 450, 570, 690, 810].map((x) => (
        <g key={x} stroke="#9ca7a6" opacity=".32">
          <path d={`M${x} 24v132`} strokeDasharray="1 6" />
          <path d={`M${x - 3} 24h6m-3 -3v6m-3 129h6m-3 -3v6`} />
        </g>
      ))}
      <g className="strings">{rows}</g>
    </svg>
  );
});

export function Modal({ name, close, children }: { name: string; close: () => void; children: ReactNode }) {
  const ref = useRef<HTMLDialogElement>(null);
  useLayoutEffect(() => {
    // Close while still attached so the browser can restore the invoking control.
    const el = ref.current!;
    el.showModal();
    return () => el.close();
  }, []);
  return (
    <dialog
      ref={ref}
      aria-label={name}
      onCancel={(e) => {
        e.preventDefault();
        close();
      }}
      onClick={(e) => {
        if (e.target === ref.current) close();
      }}
    >
      <div className="sheet">
        <header>
          <h2>{name}</h2>
          <button className="icon" aria-label="Close" onClick={close}>
            <X />
          </button>
        </header>
        {children}
      </div>
    </dialog>
  );
}
export function Data({
  value,
  summary = "View details",
  open = false,
}: {
  value: unknown;
  summary?: string;
  open?: boolean;
}) {
  return (
    <details open={open}>
      <summary>
        {summary}
        <ChevronDown size={15} />
      </summary>
      <pre>{JSON.stringify(value, null, 2)}</pre>
    </details>
  );
}
export function Receipt({ action: a, review }: { action: Action; review: (id: string) => void }) {
  return (
    <div className="receipt">
      <button className="row" onClick={() => review(a.id)}>
        {inFlight(a) ? (
          <LoaderCircle className="spin" />
        ) : a.state === "succeeded" ? (
          <Check className="success" />
        ) : (
          <AlertCircle className="warn" />
        )}
        <span>
          <strong>{toolTitle(a.operation)}</strong>
          <small>{appName(a.operation)}</small>
        </span>
        <span className={"status " + a.state}>{pending(a) ? "Review" : label(a.state)}</span>
      </button>
      {(a.error != null || a.message) && <p className="error">{a.message || explain(a.error)}</p>}
      {a.state === "unknown_outcome" && (
        <p className="error">The change may already have happened. Check the destination before retrying.</p>
      )}
      {a.result !== undefined && <Data value={a.result} summary="View result" />}
    </div>
  );
}
export function ErrorLine({ message }: { message: string }) {
  return message ? (
    <p role="alert" className="error">
      {message}
    </p>
  ) : null;
}
