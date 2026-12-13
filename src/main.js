import 'maplibre-gl/dist/maplibre-gl.css';
import './style.css';
import { createMap } from './map.js';
import { createSidebar } from './sidebar.js';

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
      onSelect: (name) => select(name),
      onError: (message) => (status.textContent = message),
    }),
  ]);

  const sidebar = createSidebar(highways, {
    onSelect: (name) => select(name === selected ? null : name, { zoom: true }),
    onReset: () => {
      select(null);
      map.showAll();
    },
  });

  function select(name, { zoom = false } = {}) {
    selected = name;
    sidebar.setSelected(name);
    map.setSelected(name);
    if (name && zoom) map.zoomTo(highways.find((h) => h.name === name).bounds);
  }

  if (status.textContent === 'Loading…') status.textContent = '';
}

start().catch((error) => {
  console.error(error);
  status.textContent = 'Could not load the map data. Run "npm run data" and reload.';
});
