import type { ReactNode } from "react";
import {
  AudioLines,
  Cable,
  Check,
  ChevronDown,
  Circle,
  CircleAlert,
  Download,
  ExternalLink,
  KeyboardMusic,
  Layers,
  Monitor,
  Piano,
  SlidersHorizontal,
  type LucideIcon,
} from "lucide-react";

export function CardTitle({
  icon: Icon,
  title,
  children,
}: {
  icon: LucideIcon;
  title: string;
  children?: ReactNode;
}) {
  return (
    <div className="cardTitle">
      <h2>
        <Icon aria-hidden />
        {title}
      </h2>
      {children}
    </div>
  );
}

export function Disclosure({ children }: { children: ReactNode }) {
  return (
    <summary>
      {children}
      <ChevronDown aria-hidden className="disclosureArrow" />
    </summary>
  );
}

// An empty reel, separate from the measured waveform of a selected take.
export function Reel() {
  return (
    <svg aria-hidden="true" className="emptyReel" viewBox="0 0 280 96" fill="none" stroke="currentColor">
      <g strokeLinecap="round" strokeWidth="2.6">
        {[2, 6, 4, 11, 16, 5, 12, 21, 10, 7, 30, 43, 19, 10, 31, 14, 19, 9, 6].map((h, i) => (
          <path
            key={i}
            opacity={0.12 + i * 0.037}
            d={`M${6 + i * 5} ${48 - h / 2}v${h} M${274 - i * 5} ${48 - h / 2}v${h}`}
          />
        ))}
      </g>
      <circle cx="140" cy="48" r="42" strokeDasharray="1 4" opacity=".55" />
      <circle cx="140" cy="48" r="35" fill="currentColor" fillOpacity=".06" strokeWidth="1.6" />
      {[11, 15, 19, 23, 27, 31].map((r) => (
        <circle key={r} cx="140" cy="48" r={r} opacity=".29" />
      ))}
      <path
        d="M110 43a31 31 0 0 1 21-25l5 15a16 16 0 0 0-11 13zm60 10a31 31 0 0 1-21 25l-5-15a16 16 0 0 0 11-13z"
        fill="currentColor"
        opacity=".32"
      />
      <circle cx="140" cy="48" r="8" strokeWidth="4" />
      <circle cx="140" cy="48" r="2" fill="currentColor" />
    </svg>
  );
}

function ControllerArt() {
  return (
    <svg
      className="controllerArt"
      aria-hidden="true"
      viewBox="0 0 220 112"
      fill="var(--panel)"
      stroke="currentColor"
      strokeWidth="1.45"
      strokeLinejoin="round"
    >
      <rect x="2" y="4" width="216" height="104" rx="8" />
      <rect x="2" y="2" width="216" height="102" rx="8" />
      <g fill="currentColor" fillOpacity=".16">
        {Array.from({ length: 8 }, (_, i) => (
          <rect key={i} x={11 + 17 * (i % 4)} y={10 + 17 * Math.floor(i / 4)} width="13" height="13" rx="2" />
        ))}
        <rect x="85" y="11" width="39" height="20" rx="2" />
        <path d="M91 17h16m-16 5h26M10 49h66m10-10h15m5 0h17" />
      </g>
      {Array.from({ length: 8 }, (_, i) => (
        <g
          key={i}
          transform={`translate(${140 + 21 * (i % 4)} ${17 + 20 * Math.floor(i / 4)}) rotate(${-55 + i * 26})`}
        >
          <circle r="6.5" />
          <path d="M0-6v4" />
        </g>
      ))}
      {[12, 24].map((x) => (
        <g key={x}>
          <rect x={x} y="60" width="7" height="28" rx="3" />
          <path d={`M${x} 74h7`} strokeWidth="3" />
        </g>
      ))}
      {Array.from({ length: 15 }, (_, i) => (
        <rect
          key={i}
          x={38 + i * 11.5}
          y="54"
          width="10"
          height="42"
          fill="currentColor"
          fillOpacity=".24"
          rx="1.4"
        />
      ))}
      {[1, 2, 4, 5, 6, 8, 9, 11, 12, 13].map((i) => (
        <rect key={i} x={34 + i * 11.5} y="54" width="6" height="24" rx="1.3" />
      ))}
    </svg>
  );
}

export type Setup = {
  observed: {
    center: { installed: boolean; downloaded: boolean; version?: string; conflict: boolean };
    mpc: { mpc3: boolean; version?: string };
    instruments: unknown[];
    ports: Record<string, boolean>;
  };
  steps: string[];
  pending: string[];
};

function Status({
  ready,
  missing,
  label,
  icon: Icon,
  version,
}: {
  ready: boolean;
  missing: string;
  label: string;
  icon: LucideIcon;
  version?: string;
}) {
  return (
    <div className="softwareItem">
      <Icon aria-hidden />
      <span>
        {label}
        {version && <small> {version}</small>}
      </span>
      <span className={ready ? "good" : "needsSetup"}>
        {ready ? <Check aria-hidden /> : <CircleAlert aria-hidden />}
        {ready ? "Installed" : missing}
      </span>
    </div>
  );
}

export function SetupCards({ data, busy, open }: { data: Setup; busy: boolean; open: () => void }) {
  const { ports, center, mpc, instruments } = data.observed;
  const downloaded = !center.installed && center.downloaded;
  const installed = center.installed && !center.conflict;
  const portsReady = ports.music && ports.daw;
  return (
    <>
      <section className="module controllerCard">
        <CardTitle icon={KeyboardMusic} title="MPK mini IV">
          <span className={"cardTag " + (portsReady ? "good" : "")}>
            {portsReady ? "Ports detected" : ports.music || ports.daw ? "Partial connection" : "Not detected"}
          </span>
        </CardTitle>
        <div className="hardwareBody">
          <ControllerArt />
          <div className="portList">
            {(
              [
                ["music", "Keys & pads", AudioLines],
                ["daw", "DAW transport", Monitor],
                ["controls", "Controls", SlidersHorizontal],
                ["plugin", "Plug-in", Piano],
                ["din", "5-pin DIN", Cable],
              ] as const
            ).map(([id, label, Icon]) => (
              <div key={id}>
                <Icon aria-hidden />
                {label}
                <span className={ports[id] ? "good" : ""}>
                  {ports[id] ? <Check aria-hidden /> : <Circle aria-hidden />}
                  {ports[id] ? "Detected" : id === "din" ? "Optional" : "Unavailable"}
                </span>
              </div>
            ))}
          </div>
        </div>
        <p className="cardHint">
          {portsReady
            ? "Test the keys and transport buttons separately."
            : "Connect the MPK by USB, then check again."}{" "}
          USB does not require DIN.
        </p>
      </section>
      <section className="module softwareCard">
        <CardTitle icon={Layers} title="Software" />
        <div className="softwareList">
          <Status
            icon={Download}
            label="Software Center"
            ready={installed}
            version={center.version}
            missing={center.conflict ? "Conflict" : downloaded ? "Downloaded" : "Not installed"}
          />
          <Status icon={AudioLines} label="MPC 3" ready={mpc.mpc3} version={mpc.version} missing="Not detected" />
          <Status
            icon={Piano}
            label="Studio Instrument Collection AU"
            ready={!!instruments.length}
            missing="Not detected"
          />
        </div>
        {downloaded && (
          <p className="cardHint">Install Software Center from Downloads, then activate your software.</p>
        )}
        <button disabled={!installed || busy} onClick={open}>
          <ExternalLink aria-hidden />
          Open Software Center
        </button>
        <div className="setupGuides">
          {!!data.steps.length && (
            <details open={data.steps.length === 1}>
              <Disclosure>Setup steps ({data.steps.length})</Disclosure>
              <ol>
                {data.steps.map((s) => (
                  <li key={s}>{s}</li>
                ))}
              </ol>
            </details>
          )}
          {!!data.pending.length && (
            <details>
              <Disclosure>Owner checks</Disclosure>
              <ul>
                {data.pending.map((s) => (
                  <li key={s}>{s}</li>
                ))}
              </ul>
            </details>
          )}
        </div>
      </section>
    </>
  );
}
