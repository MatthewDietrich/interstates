import 'maplibre-gl/dist/maplibre-gl.css';
import './style.css';
import { createMap } from './map.js';
import { createSidebar } from './sidebar.js';
import { createDetails } from './details.js';

const status = document.querySelector('#status');
let selected = null;

async function loadHighways() {
  const response = await fetch('/data/highways.json');
  if (!response.ok) throw new Error(`highways.json: HTTP ${response.status}`);
  return response.json();
}

async function start() {
  // The list stays empty until the map is ready, so nothing can be selected early.
  const [highways, map] = await Promise.all([
    loadHighways(),
    createMap({
      onSelect: (route) => select(route),
      onError: (message) => (status.textContent = message),
    }),
  ]);

  const sidebar = createSidebar(highways, {
    onSelect: (route) => select(route === selected ? null : route, { zoom: true }),
    onReset: () => {
      select(null);
      map.showAll();
    },
  });

  const details = createDetails({
    onSelectMetro: ({ id, bounds }) => {
      map.setLandmark(null);
      map.setMetro(id);
      map.zoomTo(bounds);
    },
    onSelectLandmark: ({ id, point }) => {
      map.setMetro(null);
      map.setLandmark(id);
      map.flyTo(point);
    },
  });

  function select(route, { zoom = false } = {}) {
    selected = route;
    const highway = highways.find((h) => h.id === route) ?? null;
    sidebar.setSelected(route);
    map.setSelected(route);
    map.setMetro(null);
    map.setLandmarks(highway?.landmarks ?? []);
    details.show(highway);
    if (highway && zoom) map.zoomTo(highway.bounds);
  }

  if (status.textContent === 'Loading…') status.textContent = '';
}

start().catch((error) => {
  console.error(error);
  status.textContent = 'Could not load the map data. Run "npm run data" and reload.';
});
