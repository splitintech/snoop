const screenLink = document.querySelector('.screen');
const screenshot = screenLink.querySelector('img');
const views = document.querySelectorAll('[data-view]');
for (const button of views) {
  button.addEventListener('click', () => {
    views.forEach(el => el.setAttribute('aria-pressed', String(button === el)));
    const path = '../assets/' + button.dataset.view + '.webp';
    screenLink.setAttribute('href',path);
    screenshot.src = path;
    screenshot.alt = 'Snoop ' + button.dataset.view + ' screen';
  });
}

// The lights use pad centres projected through the Blender camera.
const pads = [[21.662, 55.071], [30.271, 51.299], [38.88, 47.527], [47.489, 43.756], [25.274, 61.401], [33.883, 57.629], [42.492, 53.858], [51.101, 50.086], [28.886, 67.732], [37.495, 63.96], [46.104, 60.188], [54.713, 56.416], [32.498, 74.062], [41.107, 70.29], [49.716, 66.518], [58.325, 62.746]];
const lights = document.querySelector('.lights');
[12,8,5,1,6,10,11,15].forEach((pad, index) => {
  const diode = document.createElement('i');
  const [x, y] = pads[pad];
  diode.style.left = x + '%';
  diode.style.top = y + '%';
  diode.style.animationDelay = (index - 8) * .7 + 's';
  lights.append(diode);
});
