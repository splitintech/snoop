import './style.css';

// Server markup stays usable without a client framework or a chat connection.
const header = document.querySelector('header')!;
const toggle = header.querySelector<HTMLButtonElement>('.menu')!;
const build = document.querySelector<HTMLDialogElement>('#start')!;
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
  if (target === build) {
    const rect = build.getBoundingClientRect();
    if (
      event.clientX < rect.left ||
      event.clientX > rect.right ||
      event.clientY < rect.top ||
      event.clientY > rect.bottom
    )
      build.close();
  }
  if (
    target.closest('[data-get]') &&
    typeof build.showModal === 'function' &&
    !(event.ctrlKey || event.metaKey || event.shiftKey || event.altKey)
  ) {
    event.preventDefault();
    build.showModal();
    reflectMotion();
  }
});
build.querySelector('button')!.addEventListener('click', () => build.close());

const motion = document.querySelector<HTMLButtonElement>('[data-motion]')!;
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

function reflectMotion() {
  const paused = manuallyPaused || reduced.matches;
  const automatic = !paused && !tourPaused;
  document.body.classList.toggle('paused', paused || document.hidden || build.open);
  motion.title = manuallyPaused ? 'Resume motion' : 'Pause motion';
  motion.setAttribute('aria-label', motion.title);
  tour.hidden = reduced.matches;
  tour.querySelector('span')!.textContent = automatic ? 'Pause tour' : 'Play tour';
  showcase.classList.toggle('automatic', automatic);
  showcase.classList.toggle('in-view', inView);
}
motion.addEventListener('click', () => {
  manuallyPaused = !manuallyPaused;
  reflectMotion();
});
reduced.addEventListener('change', reflectMotion);
document.addEventListener('visibilitychange', reflectMotion);
build.addEventListener('close', reflectMotion);
new IntersectionObserver(
  ([entry]) => {
    inView = Boolean(entry?.isIntersecting && entry.intersectionRatio >= 0.25);
    reflectMotion();
  },
  { threshold: 0.25 },
).observe(showcase);
reflectMotion();

function selectView(index: number) {
  current = index;
  views.forEach((button, i) => {
    button.setAttribute('aria-pressed', String(i === current));
    screenshots.item(i).setAttribute('aria-hidden', String(i !== current));
  });
  screen.setAttribute('href', screenshots.item(current).getAttribute('src')!);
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
