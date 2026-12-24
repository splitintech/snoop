(() => {
  const build = document.querySelector('#start');
  const header = document.querySelector('header');
  const toggle = header.querySelector('.menu');
  function menu(open) {
    header.classList.toggle('open', open);
    toggle.setAttribute('aria-expanded', String(open));
  }
  toggle.addEventListener('click', () => {
    const open = !header.classList.contains('open');
    menu(open);
    if (open) header.querySelector('nav a').focus({preventScroll:true});
  });
  document.addEventListener('click', e => {
    if (!toggle.contains(e.target)) menu(false);
    if (e.target.closest('[data-get]')) build.showModal();
    if (e.target === build) {
      const rect = build.getBoundingClientRect();
      if (e.clientX < rect.left || e.clientX > rect.right || e.clientY < rect.top || e.clientY > rect.bottom) build.close();
    }
  });
  header.addEventListener('focusout', e => {
    if (e.relatedTarget && !header.contains(e.relatedTarget)) menu(false);
  });
  document.addEventListener('keydown', e => {
    if (e.key === 'Escape' && header.classList.contains('open')) {
      menu(false);
      toggle.focus();
    }
  });
  build.querySelector('button').addEventListener('click', () => build.close());

  const motion = document.querySelector('[data-motion]');
  const reduced = matchMedia('(prefers-reduced-motion: reduce)');
  let manual = false;
  function setMotion() {
    const stopped = manual || reduced.matches || document.hidden;
    document.body.classList.toggle('paused', stopped);
    motion.setAttribute('aria-label', stopped ? 'Resume motion' : 'Pause motion');
    window.dispatchEvent(new Event('motionchange'));
  }
  motion.addEventListener('click', () => {
    manual = !manual;
    setMotion();
  });
  reduced.addEventListener('change', setMotion);
  document.addEventListener('visibilitychange', setMotion);
  setMotion();
})();
