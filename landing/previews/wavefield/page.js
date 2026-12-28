(() => {
  const repo = 'https://github.com/splitintech/snoop';
  const examples = [
    ['Keep my current GarageBand synth. Show me the selected track.', 'In Instruments, choose Current GarageBand track. Add it to your draft to keep that selection without replacing the sound.', '#choose-an-instrument'],
    ['Shorten the intro in a copy and keep my original take.', 'In Songs, choose the revision to work from. Review the proposed edit, then compare the new revision with your original before using it.', '#what-you-can-do'],
    ['Prepare a copy of my GarageBand bass part for LMMS.', 'In Sessions, pair the two tracks and review the transfer direction. Choose audio to preserve the sound or MIDI for editable notes. Transfers happen when you request them.', '/blob/main/docs/shared-session-plan.md']
  ];
  const panel = document.querySelector('.example');
  const choices = document.querySelectorAll('[data-example]');
  function select(button) {
    choices.forEach(b => b.setAttribute('aria-pressed', String(b === button)));
    const [prompt, steps, url] = examples[Number(button.dataset.example)];
    panel.querySelector('blockquote').textContent = '“' + prompt + '”';
    panel.querySelector('p').textContent = steps;
    panel.querySelector('a').href = repo + url;
  }
  choices.forEach(b => b.addEventListener('click', () => select(b)));
  select(choices[0]);

  // Orthographic line sections through a deforming ribbon. Accumulate light on a
  // second, low-resolution surface to keep the fine lines crisp under the glow.
  const stage = document.querySelector('.sky');
  const canvas = stage.querySelector('canvas');
  const ctx = canvas.getContext('2d');
  const halo = document.querySelector('.halo');
  const bloom = halo.getContext('2d');
  const patterns = stage.querySelectorAll('[data-pattern]');
  const {sin, cos, PI} = Math;
  const tau = 2 * PI;
  let w, h, dpi, gradient, frame, last, t = 0, x = 0, goal = 0;
  let mode = 0, visible = true;
  const weights = [1,0,0];
  const stars = Array.from({length:340}, (_, n) => [
    (n * .618033989) % 1, (.5 + .499 * sin(n * 76.445)), .4 + .6 * cos(n * 2.34) ** 2
  ]);
  function size() {
    w = canvas.clientWidth;
    h = canvas.clientHeight;
    dpi = Math.min(2, window.devicePixelRatio, 2700 / w);
    canvas.width = Math.round(w * dpi);
    canvas.height = Math.round(h * dpi);
    halo.width = Math.round(w / 5);
    halo.height = Math.round(h / 5);
    ctx.setTransform(dpi, 0, 0, dpi, 0, 0);
    gradient = ctx.createLinearGradient(0,0,w,0);
    ['#6044ff','#3081ff','#50eaff','#398fff','#7763ff','#ae77ff','#ff93f2','#886aff','#447bff'].forEach((c,i)=>gradient.addColorStop(i/8,c));
    paint();
  }
  function paint() {
    ctx.clearRect(0,0,w,h);
    ctx.globalCompositeOperation = 'lighter';
    ctx.fillStyle = '#a3baff';
    for(const [a,b,r] of stars) {
      ctx.globalAlpha = .32 * r * (1 + .5 * sin(t + a*72));
      ctx.fillRect(w*a,h*b,r*1.45,r*1.45);
    }
    ctx.strokeStyle = gradient;
    ctx.lineWidth = w < 640 ? .85 : 1.05;
    const lines = w < 640 ? 72 : 112;
    const stops = Math.max(105, Math.ceil(w / 6));
    const [drift,pulse,fold] = weights;
    for(let j=0; j<lines; j++) {
      const v = j/(lines-1);
      const z = v*2-1;
      const angle = .6*t + v*2.6;
      ctx.globalAlpha = .19 + .29 * Math.pow(Math.abs(z),5) + .08 * sin(j*2);
      ctx.beginPath();
      for(let k=0;k<=stops;k++) {
        const u = k/stops;
        const q = u*tau + x*.22;
        const sway = .25 * sin(t * .7) + x*.24;
        const wave = .15 * sin(q*1.3 - 2.13 + sway + z*.67)
                    + .126 * sin(q*1.93 - 2.65 - sway + z*1.38)
                    + .057 * cos(q*3.1 + angle)
                    + .081 * z * cos(q*.86 + t*.32);
        const peaks = .24*sin(q*2.48 + t*.57 + z*.78) * (.76+.24*cos(q*2-t))
                    + .114*sin(q*3.6-sway-v*4) + .04*z;
        const pleat = .17*cos(q-.7+z*1.4) + .15*sin(2*q+angle) + .09*cos(q*3.4-t*.25-z);
        const y = .568 + wave*drift + peaks*pulse + pleat*fold;
        ctx.lineTo(u*w,h*y);
      }
      ctx.stroke();
    }
    bloom.clearRect(0,0,halo.width,halo.height);
    bloom.drawImage(canvas,0,0,halo.width,halo.height);
    ctx.globalAlpha = 1;
  }
  function tick(now) {
    frame = requestAnimationFrame(tick);
    if (now - last < 31) return;
    const dt = Math.min(.065, (now-last)/1000);
    t += dt;
    last = now;
    weights.forEach((a,i) => weights[i] += ((mode===i ? 1 : 0)-a) * dt*5);
    x += (goal-x)*dt*3;
    paint();
  }
  function refresh() {
    cancelAnimationFrame(frame);
    if (!visible || document.body.classList.contains('paused')) {
      weights.forEach((a,i)=>weights[i]=mode===i ? 1 : 0);
      paint();
    } else {
      last = performance.now();
      frame = requestAnimationFrame(tick);
    }
  }
  patterns.forEach(b=>b.addEventListener('click',()=>{
    mode = Number(b.dataset.pattern);
    patterns.forEach(el=>el.setAttribute('aria-pressed',String(el===b)));
    refresh();
  }));
  stage.addEventListener('pointermove', e => { goal = e.clientX/w*2-1; });
  stage.addEventListener('pointerleave', () => {goal = 0;});
  window.addEventListener('motionchange', refresh);
  new ResizeObserver(size).observe(canvas);
  new IntersectionObserver(([entry])=>{
    visible = entry.isIntersecting;
    refresh();
  }).observe(canvas);
  size();
  refresh();
})();
