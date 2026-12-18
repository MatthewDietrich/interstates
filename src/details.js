// The panel under the highway list that describes the selected route: where
// it runs and how far, the other interstates it meets, the metro areas it
// passes through and the landmarks it passes.
const formatPopulation = (n) =>
  n >= 1e6 ? `${(n / 1e6).toFixed(1)}M` : `${Math.round(n / 1e3).toLocaleString()}K`;

const plural = (n, word) => `${n.toLocaleString()} ${word}${n === 1 ? '' : 's'}`;

// "Seattle, WA → Boston, MA", "In Los Angeles, CA", or '' for a loop.
function describeEnds(ends) {
  if (!ends) return '';
  const name = ({ name, near }) => (near ? `near ${name}` : name);
  return ends.length === 1 ? `In ${name(ends[0])}` : ends.map(name).join(' → ');
}

// "Denver, CO", "near Echo, UT", or for a stretch two routes share, "281 mi together".
function describeJunction({ place, near, miles }) {
  if (miles) return `${miles.toLocaleString()} mi together`;
  return place ? (near ? `near ${place}` : place) : '';
}

export function createDetails({ onSelectJunction, onFollowJunction, onSelectMetro, onSelectLandmark }) {
  const panel = document.querySelector('#details');
  const heading = panel.querySelector('h2');
  const endsText = panel.querySelector('.ends');
  const lengthText = panel.querySelector('.length');
  const stateList = panel.querySelector('.states');
  const gapsText = panel.querySelector('.gaps');
  const junctionSummary = panel.querySelector('.junctions-summary');
  const junctionList = panel.querySelector('.junctions');
  const metroSummary = panel.querySelector('.metros-summary');
  const metroList = panel.querySelector('.metros');
  const landmarkSummary = panel.querySelector('.landmarks-summary');
  const landmarkList = panel.querySelector('.landmarks');

  // A row that zooms to a place when clicked; with `follow`, a second button
  // beside it that moves on to another route.
  function row({ key, name, title = `Zoom to ${name}`, note, noteTitle, onClick, follow }) {
    const item = document.createElement('li');
    const button = document.createElement('button');
    button.type = 'button';
    button.title = title;
    button.dataset.place = key;
    button.setAttribute('aria-pressed', 'false');
    button.addEventListener('click', onClick);
    const place = document.createElement('span');
    place.textContent = name;
    const detail = document.createElement('span');
    detail.className = 'note';
    detail.textContent = note;
    if (noteTitle) detail.title = noteTitle;
    button.append(place, detail);
    item.append(button);
    if (follow) {
      const go = document.createElement('button');
      go.type = 'button';
      go.className = 'follow';
      go.textContent = '→';
      go.title = follow.title;
      go.setAttribute('aria-label', follow.title);
      go.addEventListener('click', follow.onClick);
      item.append(go);
    }
    return item;
  }

  return {
    show(highway) {
      panel.hidden = !highway;
      if (!highway) return;
      const { label, miles, gapMiles, states, ends, junctions, metros, landmarks } = highway;
      heading.textContent = label;

      // The lengths are measured from map data, so they are close, not exact.
      endsText.textContent = describeEnds(ends);
      lengthText.textContent =
        states.length > 1
          ? `About ${plural(miles, 'mile')} through ${states.length} states`
          : `About ${plural(miles, 'mile')}${states.length ? ` in ${states[0].name}` : ''}`;
      stateList.hidden = states.length < 2;
      stateList.replaceChildren(
        ...states.map(({ code, name, miles: stateMiles }) => {
          const item = document.createElement('li');
          item.textContent = `${code} ${stateMiles.toLocaleString()}`;
          item.title = `${name}: about ${plural(stateMiles, 'mile')}`;
          return item;
        }),
      );
      gapsText.textContent = gapMiles
        ? `Plus ${plural(gapMiles, 'mile')} of gaps, where it continues on other roads`
        : '';

      // Listed once per meeting: I-95 meets the Capital Beltway twice.
      const others = new Set(junctions.map((junction) => junction.route)).size;
      junctionSummary.textContent = junctions.length
        ? `Meets ${plural(others, 'other interstate')}:`
        : 'Meets no other interstates.';
      junctionList.replaceChildren(
        ...junctions.map((junction) =>
          row({
            key: `junction/${junction.id}`,
            name: junction.route,
            title: junction.miles
              ? `Zoom to where ${label} runs together with ${junction.route}`
              : `Zoom to the junction with ${junction.route}`,
            note: describeJunction(junction),
            onClick: () => onSelectJunction(junction),
            follow: { title: `Switch to ${junction.route} here`, onClick: () => onFollowJunction(junction) },
          }),
        ),
      );

      metroSummary.textContent = metros.length
        ? `Passes through ${plural(metros.length, 'metropolitan area')}:`
        : 'Passes through no metropolitan areas.';
      metroList.replaceChildren(
        ...metros.map((metro) =>
          row({
            key: `metro/${metro.id}`,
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
          row({
            key: `landmark/${landmark.id}`,
            name: landmark.name,
            note: landmark.type,
            onClick: () => onSelectLandmark(landmark),
          }),
        ),
      );
      panel.scrollTop = 0;
    },

    // Marks one place, a junction, metro area or landmark, as selected, or none:
    // setPlace('metro', '16980').
    setPlace(kind, id) {
      const place = kind && id ? `${kind}/${id}` : null;
      for (const button of panel.querySelectorAll('.places button[data-place]')) {
        const pressed = button.dataset.place === place;
        button.setAttribute('aria-pressed', String(pressed));
        if (pressed) button.scrollIntoView({ block: 'nearest' });
      }
    },
  };
}
