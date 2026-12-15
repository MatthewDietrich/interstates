import 'maplibre-gl/dist/maplibre-gl.css';
import './style.css';
import { createMap } from './map.js';
import { createSidebar } from './sidebar.js';
import { createDetails } from './details.js';
import { createUrlState } from './url.js';
import { createSheet } from './sheet.js';
import { CHOICES, onThemeChange, setThemeChoice, themeChoice } from './theme.js';

const TITLE = document.title;
const status = document.querySelector('#status');
let selected = { route: null, metro: null, landmark: null };

// The theme button steps through automatic, light and dark.
const themeButton = document.querySelector('#theme');
const THEME_NAMES = { auto: 'Auto', light: 'Light', dark: 'Dark' };
function showThemeChoice(choice) {
  const next = CHOICES[(CHOICES.indexOf(choice) + 1) % CHOICES.length];
  themeButton.textContent = THEME_NAMES[choice];
  themeButton.setAttribute('aria-label', `Color theme: ${THEME_NAMES[choice]}`);
  themeButton.title = `${choice === 'auto' ? 'Following the system setting' : `${THEME_NAMES[choice]} theme`}. Click for ${THEME_NAMES[next].toLowerCase()}.`;
}
themeButton.addEventListener('click', () => {
  setThemeChoice(CHOICES[(CHOICES.indexOf(themeChoice()) + 1) % CHOICES.length]);
});
onThemeChange((theme, choice) => showThemeChoice(choice));
showThemeChoice(themeChoice());

// On narrow screens the sidebar is a sheet over the map; the map is told how
// much it covers once it exists.
let map = null;
let sheetInset = 0;
const sheet = createSheet({
  onResize: (px) => {
    sheetInset = px;
    map?.setBottomInset(px);
  },
});

async function loadHighways() {
  const response = await fetch('/data/highways.json');
  if (!response.ok) throw new Error(`highways.json: HTTP ${response.status}`);
  return response.json();
}

async function start() {
  // The list stays empty until the map is ready, so nothing can be selected early.
  let highways;
  [highways, map] = await Promise.all([
    loadHighways(),
    createMap({
      onSelect: (route) => {
        // A route picked on the map shows its details; a click beside them all keeps the sheet as it is.
        if (route) sheet.snap('half');
        navigate({ route });
      },
      onError: (message) => (status.textContent = message),
    }),
  ]);
  map.setBottomInset(sheetInset, { animate: false });
  if (sheetInset) map.showAll({ animate: false });

  const url = createUrlState(highways);

  const sidebar = createSidebar(highways, {
    onSelect: (route) => {
      sheet.snap('half');
      navigate({ route: route === selected.route ? null : route }, { zoom: true });
    },
    onReset: () => {
      sheet.snap('half');
      navigate({});
      map.showAll();
    },
  });

  const details = createDetails({
    onSelectMetro: ({ id }) => navigate({ route: selected.route, metro: id }, { zoom: true }),
    onSelectLandmark: ({ id }) => navigate({ route: selected.route, landmark: id }, { zoom: true }),
  });

  // Shows a selection, a route and at most one of its metro areas or landmarks,
  // ignoring any part the data doesn't have.
  function show({ route = null, metro = null, landmark = null }, { zoom = false } = {}) {
    const highway = highways.find((h) => h.id === route) ?? null;
    const metroArea = highway?.metros.find((m) => m.id === metro) ?? null;
    const place = metroArea ? null : (highway?.landmarks.find((l) => l.id === landmark) ?? null);

    // Redrawn only for a new route, so picking a place keeps the list's scroll.
    if (!highway || highway.id !== selected.route) {
      map.setSelected(highway?.id ?? null);
      map.setLandmarks(highway?.landmarks ?? []);
      // The details panel first: it shrinks the list, which then scrolls to the route.
      details.show(highway);
      sheet.setSelected(Boolean(highway));
      sidebar.setSelected(highway?.id ?? null);
    }
    map.setMetro(metroArea?.id ?? null);
    map.setLandmark(place?.id ?? null);
    details.setPlace(metroArea ? 'metro' : place ? 'landmark' : null, metroArea?.id ?? place?.id);

    selected = { route: highway?.id ?? null, metro: metroArea?.id ?? null, landmark: place?.id ?? null };
    document.title = highway ? `${[metroArea?.name ?? place?.name, highway.label].filter(Boolean).join(' on ')} – ${TITLE}` : TITLE;

    if (zoom) {
      if (place) map.flyTo(place.point);
      else if (metroArea) map.zoomTo(metroArea.bounds);
      else if (highway) map.zoomTo(highway.bounds);
    }
  }

  // Shows a selection made in the app, and adds it to the browser's history.
  function navigate(state, options) {
    show(state, options);
    const hash = url.format(selected);
    if (hash !== location.hash) history.pushState(null, '', hash || location.pathname + location.search);
  }

  // Shows the selection the URL names, on load and when it changes: back,
  // forward, or a hash typed in. A URL naming something unknown is tidied up.
  function follow() {
    show(url.read(), { zoom: true });
    const hash = url.format(selected);
    if (hash !== location.hash) history.replaceState(null, '', hash || location.pathname + location.search);
  }

  window.addEventListener('hashchange', follow);
  follow();

  if (status.textContent === 'Loading…') status.textContent = '';
}

start().catch((error) => {
  console.error(error);
  status.textContent = 'Could not load the map data. Run "npm run data" and reload.';
});
