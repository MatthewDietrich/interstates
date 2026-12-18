// The highway list: searched by number or by a place the route passes,
// filtered by type and state, and sorted by number, length or the number of
// states.
const SORTS = {
  number: { note: () => '', compare: () => 0 },
  length: { note: (h) => `${h.miles.toLocaleString()} mi`, compare: (a, b) => b.miles - a.miles },
  states: { note: (h) => `${h.states.length} ${h.states.length === 1 ? 'state' : 'states'}`, compare: (a, b) => b.states.length - a.states.length },
};

// Three-digit interstates are spurs and loops of a main route (H-201 too).
const kindOf = (highway) => (/^[A-Z]+-\d{3}/.test(highway.name) ? 'auxiliary' : 'primary');

// Text for matching place names: "Coeur d'Alene, ID" becomes " coeur d alene id",
// so a search matches from the start of any word.
const words = (text) =>
  ` ${text.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim()}`;

// The places a route passes that a search can find, best first: its metro
// areas, the towns where it meets other routes, its ends, its landmarks and its
// states. A city's name finds the city before a landmark named after it.
// Each has the kind and id main.js selects it by, if any, and a description.
function placesOf(highway) {
  const towns = new Map();
  for (const junction of highway.junctions) {
    if (junction.place && !towns.has(junction.place)) towns.set(junction.place, junction);
  }
  return [
    ...highway.metros.map(({ id, name }) => ({ kind: 'metro', id, name, about: `Passes through the ${name} metro area` })),
    ...[...towns].map(([name, junction]) => ({
      kind: 'junction',
      id: junction.id,
      name,
      about: `Meets ${junction.route} ${junction.near ? 'near' : 'in'} ${name}`,
    })),
    ...(highway.ends ?? []).map(({ name, near }) => ({ name, about: `Ends ${near ? 'near' : 'in'} ${name}` })),
    ...highway.landmarks.map(({ id, name, type }) => ({ kind: 'landmark', id, name, about: `Passes ${name} (${type})` })),
    ...highway.states.map(({ name }) => ({ name, about: `Runs through ${name}` })),
  ].map((place) => ({ ...place, words: words(place.name) }));
}

export function createSidebar(highways, { onSelect, onReset }) {
  const list = document.querySelector('#highways');
  const search = document.querySelector('#search');
  const kind = document.querySelector('#kind');
  const state = document.querySelector('#state');
  const sort = document.querySelector('#sort');
  const count = document.querySelector('#list-count');

  // Every state any route runs through, by name.
  const states = new Map(highways.flatMap((h) => h.states.map(({ code, name }) => [code, name])));
  for (const [code, name] of [...states].sort((a, b) => a[1].localeCompare(b[1]))) {
    state.append(new Option(name, code));
  }

  // In the data's order, which is by number.
  const rows = highways.map((highway, order) => {
    const item = document.createElement('li');
    const button = document.createElement('button');
    button.type = 'button';
    button.setAttribute('aria-pressed', 'false');
    const name = document.createElement('span');
    name.textContent = highway.label;
    const note = document.createElement('span');
    note.className = 'note';
    button.append(name, note);
    item.append(button);
    const row = {
      highway, item, button, note, order,
      kind: kindOf(highway),
      codes: new Set(highway.states.map((s) => s.code)),
      places: placesOf(highway),
      // The place the search found the route by, if not by its number.
      match: null,
    };
    button.addEventListener('click', () => onSelect(highway.id, row.match));
    return row;
  });
  const byId = new Map(rows.map((row) => [row.highway.id, row]));

  // "I-405 (OR)" becomes "405or", so "405", "i 405" and "405 or" all match it.
  const normalize = (text) =>
    text.toLowerCase().replace(/^interstate|[\s\-–()]/g, '').replace(/^i(?=\d|$)/, '');

  function update() {
    const query = normalize(search.value);
    // A place is searched for by three letters or more: "den", not "i-9" or "405 or".
    const placeQuery = /[a-z]{3}/i.test(search.value) ? words(search.value) : null;
    const { note, compare } = SORTS[sort.value];
    let shown = 0;
    for (const row of rows) {
      const byNumber = normalize(row.highway.label).startsWith(query);
      row.match = byNumber || !placeQuery ? null : (row.places.find((place) => place.words.includes(placeQuery)) ?? null);
      row.item.hidden = !(
        (byNumber || row.match) &&
        (!kind.value || row.kind === kind.value) &&
        (!state.value || row.codes.has(state.value))
      );
      if (!row.item.hidden) shown++;
      row.note.textContent = row.match ? row.match.name : note(row.highway);
      row.note.classList.toggle('place', Boolean(row.match));
      row.button.title = row.match?.about ?? '';
    }
    // Ties stay in number order.
    list.replaceChildren(...[...rows].sort((a, b) => compare(a.highway, b.highway) || a.order - b.order).map((row) => row.item));

    const narrowed = query || kind.value || state.value;
    count.textContent = !narrowed ? '' : shown ? `${shown} of ${rows.length} highways` : 'No highways match';
    scrollToSelected();
  }

  function scrollToSelected() {
    const row = rows.find((r) => r.button.getAttribute('aria-pressed') === 'true');
    if (row && !row.item.hidden) row.button.scrollIntoView({ block: 'nearest' });
    else list.scrollTop = 0;
  }

  for (const control of [search, kind, state, sort]) control.addEventListener('input', update);
  document.querySelector('#reset').addEventListener('click', () => {
    search.value = kind.value = state.value = '';
    sort.value = 'number';
    update();
    onReset();
  });
  update();

  return {
    setSelected(route) {
      for (const row of rows) row.button.setAttribute('aria-pressed', String(row.highway.id === route));
      byId.get(route)?.button.scrollIntoView({ block: 'nearest' });
    },
  };
}
