// The panel under the highway list that describes the selected route: the
// metro areas it passes through and the landmarks it passes.
const formatPopulation = (n) =>
  n >= 1e6 ? `${(n / 1e6).toFixed(1)}M` : `${Math.round(n / 1e3).toLocaleString()}K`;

const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;

export function createDetails({ onSelectMetro, onSelectLandmark }) {
  const panel = document.querySelector('#details');
  const heading = panel.querySelector('h2');
  const metroSummary = panel.querySelector('.metros-summary');
  const metroList = panel.querySelector('.metros');
  const landmarkSummary = panel.querySelector('.landmarks-summary');
  const landmarkList = panel.querySelector('.landmarks');

  // One place, metro area or landmark, is selected at a time.
  function press(button) {
    for (const other of panel.querySelectorAll('.places button')) {
      other.setAttribute('aria-pressed', String(other === button));
    }
  }

  function row({ name, note, noteTitle, onClick }) {
    const item = document.createElement('li');
    const button = document.createElement('button');
    button.type = 'button';
    button.title = `Zoom to ${name}`;
    button.setAttribute('aria-pressed', 'false');
    button.addEventListener('click', () => {
      press(button);
      onClick();
    });
    const place = document.createElement('span');
    place.textContent = name;
    const detail = document.createElement('span');
    detail.className = 'note';
    detail.textContent = note;
    if (noteTitle) detail.title = noteTitle;
    button.append(place, detail);
    item.append(button);
    return item;
  }

  return {
    show(highway) {
      panel.hidden = !highway;
      if (!highway) return;
      const { label, metros, landmarks } = highway;
      heading.textContent = label;

      metroSummary.textContent = metros.length
        ? `Passes through ${plural(metros.length, 'metropolitan area')}:`
        : 'Passes through no metropolitan areas.';
      metroList.replaceChildren(
        ...metros.map((metro) =>
          row({
            name: metro.name,
            note: formatPopulation(metro.population),
            noteTitle: `${metro.population.toLocaleString()} people (2024 estimate)`,
            onClick: () => onSelectMetro(metro),
          }),
        ),
      );

      landmarkSummary.textContent = landmarks.length
        ? `Passes ${plural(landmarks.length, 'landmark')} within 3 miles:`
        : 'Passes no major landmarks within 3 miles.';
      landmarkList.replaceChildren(
        ...landmarks.map((landmark) =>
          row({ name: landmark.name, note: landmark.type, onClick: () => onSelectLandmark(landmark) }),
        ),
      );
      panel.scrollTop = 0;
    },
  };
}
