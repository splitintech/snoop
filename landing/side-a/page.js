const sleeve = document.querySelector('.art');
const spin = document.querySelector('.motion span');
for (const button of document.querySelectorAll('[data-side]')) {
  button.addEventListener('click', () => {
    const flipped = button.dataset.side === 'b';
    const name = flipped ? 'B' : 'A';
    document.querySelector('[aria-pressed=true]').setAttribute('aria-pressed','false');
    button.setAttribute('aria-pressed','true');
    sleeve.classList.toggle('flipped', flipped);
    sleeve.setAttribute('aria-label', (flipped ? 'Blue' : 'Orange') + ' Snoop record sleeve with a black vinyl pressing');
    sleeve.querySelector('.label b').textContent = name;
    sleeve.querySelector('.catalog b').textContent = 'SIDE ' + name;
    sleeve.querySelector('.seal span').innerText = flipped ? 'ALT.\nTAKE' : 'FIRST\nPRESS';
  });
}
function reflect() {
  spin.textContent = document.body.classList.contains('paused') ? 'Spin' : 'Pause';
}
window.addEventListener('motionchange', reflect);
reflect();
