import './style.css';
import { peaks } from './signal';

// Server markup stays usable without a client framework or a chat connection.
const header = document.querySelector('header')!;
const toggle = header.querySelector<HTMLButtonElement>('.menu')!;
function setMenu(open: boolean) {
  header.classList.toggle('open', open);
  toggle.setAttribute('aria-expanded', String(open));
}
toggle.addEventListener('click', () => {
  const open = !header.classList.contains('open');
  setMenu(open);
  if (open) header.querySelector<HTMLAnchorElement>('nav a')!.focus({ preventScroll: true });
});
document.addEventListener('keydown', (event) => {
  if (event.key === 'Escape' && header.classList.contains('open')) {
    setMenu(false);
    toggle.focus();
  }
});
document.addEventListener('focusin', (event) => {
  if (event.target instanceof Node && !header.contains(event.target)) setMenu(false);
});
document.addEventListener('click', (event) => {
  const target = event.target;
  if (!(target instanceof Element)) return;
  if (!toggle.contains(target)) setMenu(false);
});

const motion = document.querySelectorAll<HTMLButtonElement>('.motion');
const reduced = matchMedia('(prefers-reduced-motion: reduce)');
const showcase = document.querySelector<HTMLElement>('.showcase')!;
const tour = showcase.querySelector<HTMLButtonElement>('.tour-toggle')!;
const screen = showcase.querySelector<HTMLAnchorElement>('.screen')!;
const screenshots = screen.querySelectorAll('img');
const views = showcase.querySelectorAll<HTMLButtonElement>('[data-view]');
let current = 0;
let manuallyPaused = false;
let tourPaused = false;
let inView = false;

// Two bars at the 120 BPM shown on the deck. All animations use document
// time, so a seek, a pause or a trip between sections keeps the same beat.
const deck = document.querySelector<HTMLElement>('.gear')!;
const comparison = document.querySelector<HTMLElement>('.tracks')!;
const pads = Array.from(deck.querySelectorAll<HTMLButtonElement>('.pads button'));
const transport = deck.querySelector<HTMLElement>('.transport')!;
const [pause, stop, play] = transport.querySelectorAll('button');
if (!pause || !stop || !play) throw new Error('Missing loop transport');
const duration = 4000;
const deckLoops: Animation[] = [];
const clipLoops: Animation[] = [];
const visible = new Set<Element>();
let cursor = 0;

function loop(target: Element, frames: Keyframe[], delay = 0) {
  const track = target.animate(frames, { duration, iterations: Infinity, delay, fill: 'both' });
  track.pause();
  (deck.contains(target) ? deckLoops : clipLoops).push(track);
}

for (const sweep of document.querySelectorAll('.sweep')) {
  const width = sweep.querySelector('rect')!.getAttribute('width');
  loop(sweep, [{ transform: 'translateX(0)' }, { transform: `translateX(${width}px)` }]);
}

// Turn the waveform into stepped stereo levels with a fast attack and a
// slower release. Both channels follow the same peaks with a small lag.
deck.querySelectorAll('.meter').forEach((meter, channel) => {
  const frames = peaks.map((height, i) => {
    const last = peaks[(i + peaks.length - 1) % peaks.length]!;
    const level = Math.max(height, last * 0.76);
    const steps = 12 - Math.round(level * (channel ? 0.36 : 0.41));
    return { transform: `translateY(${steps * 11.3}px)`, easing: 'step-end' };
  });
  loop(meter, [...frames, frames[0]!], channel * -50);
});

// The level ring shows the average over each pad, smoothing the faster LED peaks.
const ring = pads.map((_, i) => {
  const samples = peaks.length / pads.length;
  const segment = peaks.slice(i * samples, (i + 1) * samples);
  const mean = segment.reduce((sum, height) => sum + height, 0) / samples;
  return { strokeDashoffset: String(1 - Math.min(1, mean / 20)) };
});
loop(deck.querySelector('.level-ring')!, [...ring, ring[0]!]);

function seek(index: number) {
  cursor = (index / pads.length) * duration;
  for (const track of [...deckLoops, ...clipLoops]) track.currentTime = cursor;
}

pads.forEach((pad, i) => {
  const step = 1 / pads.length;
  loop(
    pad.firstElementChild!,
    [
      { opacity: 1, transform: 'translateY(4%)', offset: 0 },
      { opacity: 0.95, transform: 'translateY(4%)', offset: step * 0.5 },
      { opacity: 0.23, transform: 'none', offset: step * 1.15 },
      { opacity: 0, offset: step * 2 },
      { opacity: 0, offset: 1 },
    ],
    (i * step - 1) * duration,
  );
  pad.addEventListener('click', () => seek(i));
  pad.addEventListener('focus', () => {
    for (const button of pads) button.tabIndex = button === pad ? 0 : -1;
  });
  pad.addEventListener('keydown', (event) => {
    const delta = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -4, ArrowDown: 4 }[event.key];
    if (!delta) return;
    event.preventDefault();
    pads[(i + delta + pads.length) % pads.length]?.focus();
  });
});
deck.querySelector<HTMLElement>('.pads')!.hidden = false;
deck.querySelector<HTMLElement>('.deck-controls')!.hidden = false;
const edit = comparison.querySelector<HTMLButtonElement>('.edit-note')!;
edit.hidden = false;
edit.addEventListener('click', () => {
  const moved = comparison.classList.toggle('moved');
  edit.textContent = moved ? 'Reset note' : 'Move note';
});

function updateLoops(frozen: boolean) {
  const groups = [
    [deck, deckLoops],
    [comparison, clipLoops],
  ] as const;
  // Snapshot the visible section before pausing it. Never run the hidden
  // console while the visitor is reading the Studio tour or the FAQ.
  for (const [, tracks] of groups) {
    const clock = tracks[0];
    if (clock?.playState === 'running') cursor = Number(clock.currentTime) % duration;
  }
  for (const [section, tracks] of groups) {
    const run = !frozen && visible.has(section);
    if (section === deck)
      deck.dataset.heroMotion = frozen ? 'paused' : run ? 'playing' : 'offscreen';
    for (const track of tracks) {
      if (run && track.playState !== 'running') {
        track.currentTime = cursor;
        track.play();
      } else if (!run) {
        if (track.playState === 'running') track.pause();
        track.currentTime = cursor;
      }
    }
  }
}

function reflectMotion() {
  const paused = manuallyPaused || reduced.matches;
  const automatic = !paused && !tourPaused;
  const frozen = paused || document.hidden;
  document.body.classList.toggle('paused', frozen);
  updateLoops(frozen);
  transport.hidden = reduced.matches;
  for (const button of motion) {
    button.hidden = reduced.matches;
    button.title = manuallyPaused ? 'Resume motion' : 'Pause motion';
    button.setAttribute('aria-label', button.title);
  }
  tour.hidden = reduced.matches;
  tour.querySelector('span')!.textContent = automatic ? 'Pause tour' : 'Play tour';
  showcase.classList.toggle('automatic', automatic);
  showcase.classList.toggle('in-view', inView);
}
function setPaused(value: boolean) {
  manuallyPaused = value;
  reflectMotion();
}
motion.forEach((button) => button.addEventListener('click', () => setPaused(!manuallyPaused)));
pause.addEventListener('click', () => setPaused(true));
play.addEventListener('click', () => setPaused(false));
stop.addEventListener('click', () => {
  setPaused(true);
  seek(0);
});
const observer = new IntersectionObserver((entries) => {
  for (const entry of entries) {
    if (entry.isIntersecting) visible.add(entry.target);
    else visible.delete(entry.target);
  }
  reflectMotion();
});
observer.observe(deck);
observer.observe(comparison);
reduced.addEventListener('change', reflectMotion);
document.addEventListener('visibilitychange', reflectMotion);
new IntersectionObserver(
  ([entry]) => {
    if (!entry) return;
    inView = entry.isIntersecting && entry.intersectionRatio >= 0.25;
    reflectMotion();
  },
  { threshold: 0.25 },
).observe(showcase);
reflectMotion();

function selectView(index: number) {
  current = index;
  views.forEach((button, i) => {
    button.setAttribute('aria-pressed', String(i === current));
    screenshots[i]!.setAttribute('aria-hidden', String(i !== current));
  });
  screen.setAttribute('href', screenshots[current]!.getAttribute('src')!);
}

// The progress rail is also the clock. It freezes when the tour goes off screen.
showcase.addEventListener('animationend', (event) => {
  if (event.animationName === 'studio-progress' && event.target === views[current] && !tourPaused) {
    selectView((current + 1) % views.length);
  }
});
tour.addEventListener('click', () => {
  tourPaused = showcase.classList.contains('automatic');
  if (!tourPaused) manuallyPaused = false;
  reflectMotion();
});
function holdView() {
  tourPaused = true;
  reflectMotion();
}
screen.addEventListener('focus', holdView);
views.forEach((button, index) => {
  button.addEventListener('focus', holdView);
  button.addEventListener('click', () => {
    holdView();
    selectView(index);
  });
});
