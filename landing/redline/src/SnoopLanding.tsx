import React from 'react';
import { peaks } from './signal';
import { downloadPath } from './download';

const repo = 'https://github.com/splitintech/snoop';
const manual = repo + '/blob/main/apps/studio/public/Snoop-Manual.pdf';
const releases = repo + '/releases';

function MarkIcon() {
  return (
    <svg
      className="i mark"
      viewBox="0 0 42 42"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path
        d="M5 19v7m8-15v20m8-27v34m8-27v20m8-15v7"
        transform="rotate(17 21 21)"
        strokeWidth="4.6"
      />
    </svg>
  );
}
function UpIcon() {
  return (
    <svg
      className="i up"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="M5 19 19 5M6 5h13v13" />
    </svg>
  );
}
function GithubIcon() {
  return (
    <svg
      className="i github"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path
        stroke="none"
        fill="currentColor"
        d="M12 .7a11.6 11.6 0 0 0-3.67 22.6c.58.11.8-.25.8-.56v-2.16c-3.27.7-3.97-1.38-3.97-1.38-.53-1.34-1.3-1.7-1.3-1.7-1.06-.73.08-.72.08-.72 1.18.08 1.8 1.21 1.8 1.21 1.04 1.79 2.74 1.27 3.4.97.11-.75.42-1.27.76-1.56-2.62-.3-5.37-1.31-5.37-5.84 0-1.29.46-2.35 1.21-3.17-.12-.3-.51-1.5.11-3.13 0 0 1-.32 3.25 1.21a11.3 11.3 0 0 1 5.91 0c2.25-1.53 3.25-1.21 3.25-1.21.62 1.63.23 2.83.11 3.13a4.58 4.58 0 0 1 1.21 3.17c0 4.54-2.76 5.54-5.39 5.83.43.37.8 1.08.8 2.19v3.16c0 .32.21.67.81.56A11.6 11.6 0 0 0 12 .7"
      />
    </svg>
  );
}
function GridIcon() {
  return (
    <svg
      className="i grid"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="M3 7h18M3 17h18" />
    </svg>
  );
}
function CloseIcon() {
  return (
    <svg
      className="i close"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="m6 6 12 12M6 18 18 6" />
    </svg>
  );
}
function AppleIcon() {
  return (
    <svg
      className="i apple"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path
        stroke="none"
        fill="currentColor"
        d="M16.7 1c.1 1.43-.57 2.9-1.38 3.81-.91 1.02-2.45 1.76-3.61 1.68-.16-1.36.52-2.83 1.34-3.73C14 1.7 15.52 1.04 16.7 1Zm3.92 7.85a4.89 4.89 0 0 0-2.36 4.13c.04 3.32 2.87 4.38 2.91 4.4-.04.09-.45 1.56-1.48 3.07-1 1.4-2.01 2.83-3.63 2.86-1.58.03-2.09-.93-3.91-.93-1.84 0-2.4.91-3.92.96-1.55.06-2.74-1.54-3.74-2.95C2.46 17.5.85 12.2 2.94 8.71c1.04-1.77 2.91-2.95 4.95-2.99 1.54-.03 3.01 1.06 3.93 1.06.94 0 2.67-1.3 4.49-1.12a5.65 5.65 0 0 1 4.31 3.19Z"
      />
    </svg>
  );
}
function DownIcon() {
  return (
    <svg
      className="i down"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="M12 4v16M5 13l7 7 7-7" />
    </svg>
  );
}
function PauseIcon() {
  return (
    <svg
      className="i pause"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path strokeWidth="3" d="M8 5v14m8-14v14" />
    </svg>
  );
}
function PlayIcon() {
  return (
    <svg
      className="i play"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path fill="currentColor" d="m6 4 13 8-13 8z" />
    </svg>
  );
}
function ArrowIcon() {
  return (
    <svg
      className="i arrow"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="M4 12h16m-7-7 7 7-7 7" />
    </svg>
  );
}
function MoreIcon() {
  return (
    <svg
      className="i more"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="M4 12h16m-8-8v16" />
    </svg>
  );
}

const studioViews = [
  {
    name: 'Studio',
    title: 'Start a session',
    description: 'Use a slash command, or connect a model and ask for a change in your own words.',
    alt: 'Snoop Studio home screen',
  },
  {
    name: 'Instruments',
    title: 'Choose a sound',
    description: 'Search by family, or use the instrument already selected in GarageBand.',
    alt: 'Snoop instrument browser with sound families and presets',
  },
  {
    name: 'Tools',
    title: 'Explore tools',
    description: 'Browse actions by app. Check what each one does before you run it.',
    alt: 'Snoop tool library with GarageBand actions',
  },
];

function StudioTour() {
  return (
    <section className="studio shell" id="studio" aria-labelledby="studio-heading">
      <div className="eyebrow">01 / Inside Studio</div>
      <h2 id="studio-heading">Your session, up close.</h2>
      <div className="showcase">
        <button className="tour-toggle" aria-controls="studio-preview" hidden>
          <PauseIcon />
          <PlayIcon />
          <span>Pause tour</span>
        </button>
        <div className="views" role="group" aria-label="Studio views">
          {studioViews.map(({ name, title, description }, index) => (
            <button
              key={name}
              data-view={name}
              aria-pressed={index === 0}
              aria-controls="studio-preview"
            >
              <strong>
                {title} <ArrowIcon />
              </strong>
              <span>{description}</span>
            </button>
          ))}
        </div>
        <a href="/engineering-assets/snoop/Studio.webp" className="screen" id="studio-preview">
          {studioViews.map(({ name, alt }, index) => (
            <img
              key={name}
              loading="lazy"
              width="1800"
              height="1180"
              src={'/engineering-assets/snoop/' + name + '.webp'}
              alt={alt}
              aria-hidden={index !== 0}
            />
          ))}
          <span>
            Full size <UpIcon />
          </span>
        </a>
      </div>
    </section>
  );
}

const waveform = peaks.map((height, i) => `M${2 + i * 4} ${33 - height}v${height * 2}`).join(' ');

// The screen, pads and meters share the Blender camera's projection. The outer
// viewBox scales with the original image, including on narrow touch screens.
function Deck() {
  return (
    <div className="art">
      <img
        src="/engineering-assets/snoop/console.webp"
        width="1600"
        height="1392"
        alt="3D illustration of Snoop as a black control deck with illuminated red pads"
      />
      <svg className="panel" viewBox="0 0 1600 1392" aria-hidden="true" fill="none">
        <defs>
          <linearGradient id="trace">
            <stop stopColor="#ff4b2d" stopOpacity="0" />
            <stop offset="1" stopColor="#ff8057" stopOpacity=".72" />
          </linearGradient>
          <clipPath id="display">
            <rect width="508" height="104" rx="5" />
          </clipPath>
          <clipPath id="levels">
            {Array.from({ length: 13 }, (_, i) => (
              <rect key={i} x="-10" y={i * 11.3 - 4.3} width="20" height="8.6" rx="2.5" />
            ))}
          </clipPath>
          <linearGradient id="led" x2="0" y2="1">
            <stop stopColor="#ffe5c7" />
            <stop offset=".4" stopColor="#ff8465" />
            <stop offset="1" stopColor="#ff3d25" />
          </linearGradient>
        </defs>
        <path transform="matrix(1 -.381 .656 1 176.44 620)" d="M140 1V-10H370V1Z" fill="#0e0304" />
        <g transform="matrix(1 -.381 .656 1 176.44 620)" clipPath="url(#display)">
          <rect width="508" height="86" fill="#0e0304" />
          <path
            d={waveform}
            transform="translate(1 7) scale(1.58 1)"
            stroke="#ff725d"
            strokeWidth="2.5"
          />
          <g className="sweep">
            <rect width="508" height="80" fill="#170305" opacity=".44" />
            <rect x="-68" width="68" height="80" fill="url(#trace)" />
            <path d="M0 0V103" stroke="#fff3d7" strokeWidth="5" />
            <path d="M-9 0H9L0 10Z" fill="#fff3d7" />
          </g>
        </g>
        <path
          className="level-ring"
          d="M1057 507C1060 545 1098 569 1142 569S1225 543 1228 507"
          pathLength="1"
          stroke="#ffad83"
          strokeWidth="6"
          strokeDasharray="1 1"
          strokeLinecap="round"
        />
        <g transform="matrix(1 -.381 .656 1 874.5 517)">
          <rect x="-12" y="-6" width="50" height="149" rx="5" fill="#1d191b" />
          {[0, 25.5].map((x) => (
            <g key={x} transform={`translate(${x} 0)`} clipPath="url(#levels)">
              <rect x="-10" y="-5" width="20" height="146" fill="#090709" />
              <g className="meter">
                <rect x="-10" y="-5" width="20" height="146" fill="url(#led)" />
                <rect x="-10" y="-5" width="20" height="9" fill="#fff3d4" />
              </g>
            </g>
          ))}
        </g>
      </svg>
      <div
        className="pads"
        role="group"
        aria-label="Silent loop. Use arrow keys to choose a step and Enter to jump."
        hidden
      >
        {Array.from({ length: 16 }, (_, i) => (
          <button
            key={i}
            type="button"
            aria-label={`Jump to step ${i + 1} of 16`}
            tabIndex={i === 0 ? 0 : -1}
          >
            <span />
          </button>
        ))}
      </div>
      <div className="transport" hidden>
        <button type="button" aria-label="Pause loop" />
        <button type="button" aria-label="Stop and rewind loop" />
        <button type="button" aria-label="Play loop" />
      </div>
    </div>
  );
}

function MotionButton({ clip = false }: { clip?: boolean }) {
  return (
    <button
      type="button"
      className={clip ? 'motion clip-motion' : 'motion'}
      title="Pause motion"
      aria-label="Pause motion"
      data-motion={clip ? undefined : ''}
      hidden
    >
      <PauseIcon />
      <PlayIcon />
    </button>
  );
}

function TrackIllustration({ audio }: { audio: boolean }) {
  return (
    <svg className="track-art" aria-hidden="true" viewBox="0 0 320 66" preserveAspectRatio="none">
      <path
        d="M40 0v66M80 0v66M120 0v66M160 0v66M200 0v66M240 0v66M280 0v66"
        stroke="currentColor"
        opacity=".14"
      />
      {audio ? (
        <g stroke="currentColor">
          <path d="M0 33H320" />
          <path d={waveform} strokeWidth="2.5" />
        </g>
      ) : (
        <g stroke="currentColor" strokeWidth="6">
          <path d="M6 49h25 M34 36h36 M34 23h20 M74 36h12 M90 16h35 M90 49h57 M128 29h19 M152 36h23 M178 43h27 M222 16h13 M239 29h36 M239 49h53 M280 36h33" />
          <path className="editable" d="M178 23h40" stroke="#ff725d" />
        </g>
      )}
      <g className="sweep">
        <rect width="320" height="66" fill="#171313" opacity=".55" />
        <rect x="-36" width="36" height="66" fill="url(#trace)" opacity=".46" />
        <path d="M0 0V66" stroke="white" strokeWidth="2.5" />
      </g>
    </svg>
  );
}

function HowItWorks() {
  return (
    <section className="shell explain" id="how-it-works" aria-labelledby="how-heading">
      <div>
        <div className="eyebrow">02 / How it works</div>
        <h2 id="how-heading">
          One take, <br />
          two ways to use it.
        </h2>
        <p>
          Snoop keeps your GarageBand audio and your keyboard performance in one song on your Mac.
        </p>
        <p>
          Want to try a different bass line? Choose audio or MIDI, approve the transfer and open
          the copy in LMMS. Your original take stays in Snoop so you can compare the two.
        </p>
        <a className="tour" href="#workflow">
          <span>
            <DownIcon />
          </span>
          See the steps
        </a>
      </div>
      <div className="tracks">
        <div className="track">
          <div>
            <h3>Keep the sound</h3>
            <p>
              Send an audio recording to keep the exact tone and effects you chose in GarageBand.
            </p>
          </div>
          <div className="clip">
            <div className="clip-label">
              Audio
              <MotionButton clip />
            </div>
            <TrackIllustration audio />
          </div>
        </div>
        <div className="track">
          <div>
            <h3>Edit the notes</h3>
            <p>
              Use MIDI to move individual notes, change their timing or try a different instrument
              in LMMS.
            </p>
          </div>
          <div className="clip">
            <div className="clip-label">
              MIDI
              <button type="button" className="edit-note" hidden>
                Move note
              </button>
            </div>
            <TrackIllustration audio={false} />
          </div>
        </div>
      </div>
    </section>
  );
}

export function SnoopLanding() {
  return (
    <>
      <a className="skip" href="#main">
        Skip to content
      </a>

      <header className="shell">
        <a href="#top" className="logo">
          <MarkIcon />
          Snoop
        </a>
        <nav id="links" aria-label="Main">
          <a href="#studio">Inside Studio</a>
          <a href="#how-it-works">How it works</a>
          <a href="#workflow">Workflow</a>
          <a href="#questions">FAQ</a>
          <a href={manual}>
            Manual <UpIcon />
          </a>
        </nav>
        <div className="head-actions">
          <a className="gh" href={repo} aria-label="Snoop on GitHub">
            <GithubIcon />
          </a>
          <a className="get small" data-get="" href={downloadPath}>
            Get Snoop
            <DownIcon />
          </a>
          <button
            className="menu"
            aria-label="Navigation"
            aria-controls="links"
            aria-expanded="false"
          >
            <GridIcon />
            <CloseIcon />
          </button>
        </div>
      </header>
      <main id="main">
        <section className="hero shell">
          <div className="intro">
            <div className="eyebrow">
              <span></span> Music production for Mac
            </div>
            <h1>
              Two DAWs.
              <br />
              <em>One song.</em>
            </h1>
            <p>
              Keep your GarageBand sound and edit a copy in LMMS. Snoop brings both projects into
              one workspace on your Mac.
            </p>
            <div className="actions">
              <a className="get" data-get="" href={downloadPath}>
                <AppleIcon />
                Get Snoop for Mac
              </a>
              <a href="#studio" className="tour">
                <span>
                  <DownIcon />
                </span>
                See inside
              </a>
            </div>
            <p className="download-note" id="mac-release" tabIndex={-1}>
              The Mac installer isn’t available yet.{' '}
              <a href={releases}>Check GitHub Releases <UpIcon /></a>
            </p>
            <p className="download-note" id="mac-retry" tabIndex={-1}>
              We couldn’t check the latest release.{' '}
              <a href={downloadPath}>Try again</a> or <a href={releases}>check GitHub Releases</a>.
            </p>
          </div>
          <div className="gear">
            <Deck />
            <div className="deck-controls" hidden>
              <span>Tap a pad to jump</span>
              <MotionButton />
            </div>
          </div>
        </section>
        <section className="lineup shell" aria-label="Supported apps and hardware">
          <div className="eyebrow">Works with</div>
          <span className="garage">
            <svg viewBox="0 0 38 38" fill="currentColor" aria-hidden="true">
              <path
                fillRule="evenodd"
                d="m28 3 5-2 4 4-2 5-4-1-11 12c3 6-3 12-9 14C2 38-3 26 3 20c3-3 6-2 8-7 2-4 7-3 6 0 0 2 1 2 2 1l10-9Zm-16 15a4 4 0 1 0 5 6 4 4 0 0 0-5-6Zm-6 6-1 2 6 6 2-2Z"
              />
            </svg>{' '}
            GarageBand
          </span>
          <span className="lmms">
            <svg viewBox="0 0 36 34" fill="currentColor" aria-hidden="true">
              <path d="M0 0h9v23H0zM13 0h9v11h-9zM26 0h9v23h-9zM9 23h17v10H9z" />
            </svg>{' '}
            LMMS
          </span>
          <span className="akai">
            <b>AKAI</b>
            <small>PROFESSIONAL</small>
          </span>
          <span className="mpc">
            <b>MPC</b> <i>BEATS</i>
          </span>
        </section>
        <StudioTour />
        <HowItWorks />
        <section className="shell workflow" id="workflow">
          <div className="eyebrow">03 / Workflow</div>
          <h2>Keep the original take.</h2>
          <ol>
            <li>
              <span>01</span>
              <h3>Capture</h3>
              <p>
                Check your MPK mini IV in Akai. Use the music port for notes and the DAW port for
                transport controls.
              </p>
            </li>
            <li>
              <span>02</span>
              <h3>Experiment</h3>
              <p>
                Choose a revision in Songs and request an edit in a copy. Compare it with your
                original before moving on.
              </p>
            </li>
            <li>
              <span>03</span>
              <h3>Transfer</h3>
              <p>
                Pair tracks in Sessions, check the direction and approve the handoff. Choose MIDI
                for editable notes or audio to keep the sound.
              </p>
            </li>
          </ol>
          <a href="https://github.com/splitintech/snoop/blob/main/docs/shared-session-plan.md">
            Read the session guide <UpIcon />
          </a>
        </section>
        <section className="shell faq" id="questions">
          <div>
            <div className="eyebrow">04 / FAQ</div>
            <h2>Before you start.</h2>
          </div>
          <div>
            <details>
              <summary>
                What do I need to run Snoop?
                <MoreIcon />
              </summary>
              <p>
                You need a Mac with Apple silicon and macOS 27 or later. Install the music apps
                you want to use. You can also{' '}
                <a href={repo + '#install-on-macos'}>build Snoop from source</a>.{' '}
                <a href="https://github.com/splitintech/snoop/blob/main/docs/qualification.md">
                  Check compatibility <UpIcon />
                </a>
              </p>
            </details>
            <details>
              <summary>
                Do both projects stay in sync?
                <MoreIcon />
              </summary>
              <p>
                Each transfer happens when you request it. You can keep working in either project
                and choose which version to move next.
              </p>
            </details>
            <details>
              <summary>
                Do I need a controller?
                <MoreIcon />
              </summary>
              <p>
                No. You can explore instruments, manage sessions and inspect tools without an MPK.
                The control deck above is an illustration of the app.
              </p>
            </details>
            <details>
              <summary>
                Do I need an AI subscription?
                <MoreIcon />
              </summary>
              <p>
                No. Studio includes tools and slash commands. To chat, connect a local model or an
                API provider. Provider charges may apply.
              </p>
            </details>
          </div>
        </section>
        <section className="end shell">
          <h2>Meet Snoop.</h2>
          <a className="get" data-get="" href={downloadPath}>
            <AppleIcon /> Get Snoop for Mac
          </a>
        </section>
      </main>
      <footer className="shell">
        <a className="logo" href="#top">
          <MarkIcon />
          Snoop
        </a>
        <a href={manual}>
          Manual <UpIcon />
        </a>
        <a href={repo}>
          GitHub <UpIcon />
        </a>
        <a href="https://www.splitin.net/engineering">SplitIn Engineering</a>
      </footer>
    </>
  );
}
