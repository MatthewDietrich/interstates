import maplibregl from 'maplibre-gl';
import { onThemeChange, theme } from './theme.js';

// A basemap for each color theme.
const BASEMAPS = {
  light: 'https://tiles.openfreemap.org/styles/positron',
  dark: 'https://tiles.openfreemap.org/styles/dark',
};
const CONTIGUOUS_US = [[-125, 24.4], [-66.5, 49.5]];
const OSM_ATTRIBUTION =
  'Highways © <a href="https://www.openstreetmap.org/copyright">OpenStreetMap contributors</a>, via OpenInterstate';

const cssColor = (name) => getComputedStyle(document.documentElement).getPropertyValue(name).trim();

// Used if the basemap can't be fetched, so the routes still show.
const blankStyle = () => ({
  version: 8,
  sources: {},
  layers: [{ id: 'background', type: 'background', paint: { 'background-color': cssColor('--map-background') } }],
});

// Where the basemap's labels start: after its last area or line, since some
// basemaps put a few labels (water names, one-way arrows) among their roads.
// Layers added before it sit above every road and beneath the place names.
function labelsIndex(layers) {
  return layers.findLastIndex((layer) => layer.type !== 'symbol') + 1;
}
const labelsStart = (layers) => layers[labelsIndex(layers)]?.id;

// The colors of this app's own layers, from the stylesheet, which has a set
// for each color theme.
function themePaint() {
  const accent = cssColor('--map-accent');
  const route = ['match', ['get', 'kind'], 'primary', cssColor('--primary'), cssColor('--auxiliary')];
  const selected = cssColor('--selected');
  return {
    'state-borders': { 'line-color': cssColor('--state-border') },
    'metro-fill': { 'fill-color': accent },
    'metro-outline': { 'line-color': accent },
    'interstate-casing': { 'line-color': cssColor('--route-casing') },
    interstates: { 'line-color': route },
    'interstate-connectors': { 'line-color': route },
    'interstate-hover': { 'line-color': route },
    'interstate-hover-connectors': { 'line-color': route },
    'interstate-selected': { 'line-color': selected },
    'interstate-selected-connectors': { 'line-color': selected },
    landmarks: { 'circle-color': accent },
    'landmark-selected': { 'circle-stroke-color': accent },
  };
}

// Several highways share a number, so routes are matched by id, not name.
const isRoute = (route) => ['==', ['get', 'route'], route ?? ''];
const isConnector = ['get', 'connector'];
const SOLID = ['!', isConnector];
const DASHED = isConnector;
const both = (filter, route) => ['all', filter, isRoute(route)];

// Line layers drawn twice: solid for interstate, dashed for connectors.
const HIGHLIGHTS = ['interstate-hover', 'interstate-selected'];

// Line width in pixels at each zoom level, plus `extra`.
const width = (extra = 0) => ['interpolate', ['linear'], ['zoom'], 3, 1.2 + extra, 8, 2.5 + extra, 14, 5 + extra];

async function loadStyle(onError) {
  try {
    const response = await fetch(BASEMAPS[theme()]);
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    return await response.json();
  } catch (error) {
    console.error('Basemap unavailable:', error);
    onError('Background map unavailable; showing routes only.');
    return blankStyle();
  }
}

// Puts this app's layers, as they stand, over another basemap, recolored for
// the current theme, above the roads and beneath the labels as before.
function restyle(map, basemap) {
  const own = new Set(['states', 'metros', 'interstates', 'landmarks']);
  map.setStyle(basemap, {
    transformStyle: (previous, next) => {
      const paint = themePaint();
      const layers = previous.layers
        .filter((layer) => own.has(layer.source))
        .map((layer) => ({ ...layer, paint: { ...layer.paint, ...paint[layer.id] } }));
      const at = labelsIndex(next.layers);
      return {
        ...next,
        sources: { ...next.sources, ...Object.fromEntries(Object.entries(previous.sources).filter(([id]) => own.has(id))) },
        layers: [...next.layers.slice(0, at), ...layers, ...next.layers.slice(at)],
      };
    },
  });
}

export async function createMap({ onSelect, onError }) {
  const map = new maplibregl.Map({
    container: 'map',
    style: await loadStyle(onError),
    bounds: CONTIGUOUS_US,
    fitBoundsOptions: { padding: 24 },
    attributionControl: { customAttribution: OSM_ATTRIBUTION },
  });
  map.addControl(new maplibregl.NavigationControl(), 'top-right');
  map.addControl(new maplibregl.ScaleControl({ unit: 'imperial' }));

  // Wait for the style only: one slow basemap tile shouldn't hold up the routes.
  await new Promise((resolve) => map.once('style.load', resolve));

  map.on('error', (event) => {
    console.error(event.error);
    if (event.sourceId === 'interstates') onError('Could not load the highway routes.');
  });

  addStateBorders(map);
  addMetros(map);
  addRoutes(map);
  addLandmarks(map);
  addInteraction(map, onSelect);
  for (const [layer, paint] of Object.entries(themePaint())) {
    for (const [property, value] of Object.entries(paint)) map.setPaintProperty(layer, property, value);
  }
  let metrosLoaded = false;
  // Pixels at the bottom covered by the sidebar on narrow screens; the map
  // centers what it shows in the rest.
  let inset = 0;
  const applyInset = () => map.setPadding({ top: 0, right: 0, left: 0, bottom: inset });

  // Switch basemaps when the theme changes. If it changes again while one is
  // loading, that one is dropped.
  onThemeChange(async (shown, choice, changed) => {
    if (!changed) return;
    const basemap = await loadStyle(onError);
    if (theme() === shown) restyle(map, basemap);
  });

  return {
    setSelected(route) {
      setRoute(map, 'interstate-selected', route);
      for (const id of ['interstates', 'interstate-connectors']) {
        map.setPaintProperty(id, 'line-opacity', route ? 0.35 : 1);
      }
    },
    // Outlines one metro area by its Census code, or none.
    setMetro(id) {
      if (id && !metrosLoaded) {
        // Fetched on first use: most visits never outline a metro area.
        map.getSource('metros').setData('/data/metros.geojson');
        metrosLoaded = true;
      }
      for (const layer of ['metro-fill', 'metro-outline']) map.setFilter(layer, ['==', ['get', 'id'], id ?? '']);
    },
    // Marks the selected route's landmarks on the map.
    setLandmarks(landmarks) {
      map.getSource('landmarks').setData({
        type: 'FeatureCollection',
        features: landmarks.map(({ id, name, type, point }) => ({
          type: 'Feature',
          properties: { id, name, type },
          geometry: { type: 'Point', coordinates: point },
        })),
      });
      this.setLandmark(null);
    },
    // Picks out one of them, by Wikidata id, or none.
    setLandmark(id) {
      map.setFilter('landmark-selected', ['==', ['get', 'id'], id ?? '']);
    },
    // Sets how much of the map's bottom is covered, gliding to keep the view
    // centered above it, or at once.
    setBottomInset(px, { animate = true } = {}) {
      if (px === inset) return;
      inset = px;
      if (animate) map.easeTo({ padding: { top: 0, right: 0, left: 0, bottom: px }, duration: 250 });
      else applyInset();
    },
    // Each move first settles the inset, in case one is still gliding to it.
    flyTo(point) {
      applyInset();
      map.flyTo({ center: point, zoom: Math.max(map.getZoom(), 14) });
    },
    zoomTo([west, south, east, north]) {
      applyInset();
      map.fitBounds([[west, south], [east, north]], { padding: 60, maxZoom: 12 });
    },
    showAll({ animate = true } = {}) {
      applyInset();
      map.fitBounds(CONTIGUOUS_US, { padding: 24, animate });
    },
  };
}

// Thin borders between the lower 48 states. They fade out by zoom 9, where the
// basemap's own, more detailed state and county lines take over.
function addStateBorders(map) {
  map.addSource('states', { type: 'geojson', data: '/data/states.geojson' });
  const firstLabel = labelsStart(map.getStyle().layers);
  map.addLayer(
    {
      id: 'state-borders',
      type: 'line',
      source: 'states',
      layout: { 'line-join': 'round' },
      paint: {
        'line-width': ['interpolate', ['linear'], ['zoom'], 3, 0.9, 8, 1.4],
        'line-opacity': ['interpolate', ['linear'], ['zoom'], 7, 1, 9, 0],
      },
    },
    firstLabel,
  );
}

function addMetros(map) {
  map.addSource('metros', { type: 'geojson', data: { type: 'FeatureCollection', features: [] } });
  const firstLabel = labelsStart(map.getStyle().layers);
  const none = ['==', ['get', 'id'], ''];
  map.addLayer(
    { id: 'metro-fill', type: 'fill', source: 'metros', filter: none, paint: { 'fill-opacity': 0.08 } },
    firstLabel,
  );
  map.addLayer(
    {
      id: 'metro-outline',
      type: 'line',
      source: 'metros',
      filter: none,
      layout: { 'line-join': 'round' },
      paint: { 'line-width': 2.5, 'line-dasharray': [3, 1.5] },
    },
    firstLabel,
  );
}

function addRoutes(map) {
  map.addSource('interstates', { type: 'geojson', data: '/data/corridors.geojson' });

  const layout = { 'line-join': 'round', 'line-cap': 'round' };

  // Keep place names readable by drawing routes beneath the basemap's labels.
  const firstLabel = labelsStart(map.getStyle().layers);
  const addLine = (id, paint, filter) =>
    map.addLayer(
      { id, type: 'line', source: 'interstates', layout, paint, ...(filter && { filter }) },
      firstLabel,
    );

  // Connectors are where the source bridges a gap in an interstate along other
  // roads, for example a stretch not yet built or signed.
  const dashes = { 'line-dasharray': [1.5, 1.5] };
  const add = (id, paint) => {
    addLine(id, paint, SOLID);
    addLine(`${id}-connectors`, { ...paint, ...dashes }, DASHED);
  };

  // Colored by themePaint().
  addLine('interstate-casing', { 'line-width': width(1.5) }, SOLID);
  addLine('interstates', { 'line-width': width() }, SOLID);
  addLine('interstate-connectors', { 'line-width': width(), ...dashes }, DASHED);
  add('interstate-hover', { 'line-width': width(2) });
  add('interstate-selected', { 'line-width': width(2) });
  for (const id of HIGHLIGHTS) setRoute(map, id, null);
  // Invisible and wide, to make thin lines easy to point at.
  addLine('interstate-hit', { 'line-opacity': 0, 'line-width': 14 });
}

function addLandmarks(map) {
  map.addSource('landmarks', { type: 'geojson', data: { type: 'FeatureCollection', features: [] } });
  const firstLabel = labelsStart(map.getStyle().layers);
  const radius = (extra) => ['interpolate', ['linear'], ['zoom'], 4, 3.5 + extra, 12, 6 + extra];
  map.addLayer(
    {
      id: 'landmarks',
      type: 'circle',
      source: 'landmarks',
      paint: { 'circle-radius': radius(0), 'circle-stroke-color': '#fff', 'circle-stroke-width': 1.5 },
    },
    firstLabel,
  );
  map.addLayer(
    {
      id: 'landmark-selected',
      type: 'circle',
      source: 'landmarks',
      filter: ['==', ['get', 'id'], ''],
      paint: { 'circle-color': '#fff', 'circle-radius': radius(3), 'circle-stroke-width': 3 },
    },
    firstLabel,
  );

  const popup = new maplibregl.Popup({ closeButton: false, closeOnClick: false, offset: 8 });
  map.on('mouseenter', 'landmarks', (event) => {
    const { name, type } = event.features[0].properties;
    map.getCanvas().style.cursor = 'default';
    popup.setLngLat(event.features[0].geometry.coordinates).setText(`${name} (${type})`).addTo(map);
  });
  map.on('mouseleave', 'landmarks', () => {
    map.getCanvas().style.cursor = '';
    popup.remove();
  });
}

function setRoute(map, id, route) {
  map.setFilter(id, both(SOLID, route));
  map.setFilter(`${id}-connectors`, both(DASHED, route));
}

function addInteraction(map, onSelect) {
  const popup = new maplibregl.Popup({ closeButton: false, closeOnClick: false, offset: 10 });
  let hovered = null;

  function hover(route) {
    if (route === hovered) return;
    hovered = route;
    setRoute(map, 'interstate-hover', route);
  }

  map.on('mousemove', 'interstate-hit', (event) => {
    // A landmark on the route has its own popup.
    if (map.queryRenderedFeatures(event.point, { layers: ['landmarks'] }).length) {
      hover(null);
      popup.remove();
      return;
    }
    // Prefer the interstate itself to a connector when both are under the pointer.
    const features = [...event.features].sort((a, b) => a.properties.connector - b.properties.connector);
    const { route, label: routeLabel, connector } = features[0].properties;
    // Both carriageways often sit under the pointer; list every distinct one.
    const directions = new Set(
      features
        .filter((f) => f.properties.route === route && f.properties.connector === connector)
        .map((f) => f.properties.direction)
        .filter(Boolean),
    );
    const label = `${routeLabel} ${[...directions].sort().join(' / ')}`.trim();
    hover(route);
    map.getCanvas().style.cursor = 'pointer';
    popup
      .setLngLat(event.lngLat)
      .setText(connector ? `${label}: gap, route continues on other roads` : label)
      .addTo(map);
  });

  map.on('mouseleave', 'interstate-hit', () => {
    hover(null);
    map.getCanvas().style.cursor = '';
    popup.remove();
  });

  map.on('click', (event) => {
    const [feature] = map.queryRenderedFeatures(event.point, { layers: ['interstate-hit'] });
    onSelect(feature?.properties.route ?? null);
  });
}
