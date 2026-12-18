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
    'interstate-partner': { 'line-color': route },
    'interstate-partner-connectors': { 'line-color': route },
    'interstate-selected': { 'line-color': selected },
    'interstate-selected-connectors': { 'line-color': selected },
    landmarks: { 'circle-color': accent },
    junction: { 'circle-stroke-color': selected },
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
// The partner is the route the selected one meets at the selected junction.
const HIGHLIGHTS = ['interstate-partner', 'interstate-hover', 'interstate-selected'];

// Shield layers: primary routes', and the spurs and loops shown from city zoom
// on, each with the filter it has when no route is selected.
const SHIELDS = { 'interstate-shields': 'primary', 'interstate-shields-auxiliary': 'auxiliary' };
// The selected route's shields, drawn above the basemap's labels so that place
// names give way to them rather than the other way round.
const SELECTED_SHIELDS = 'interstate-shields-selected';
// Alaska's interstates are unsigned, so they have no shields.
const SIGNED = ['all', ['!', ['get', 'connector']], ['!=', ['slice', ['get', 'name'], 0, 2], 'A-']];
const shieldFilter = (kind) => ['all', SIGNED, ['==', ['get', 'kind'], kind]];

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
  const own = new Set(['states', 'metros', 'interstates', 'landmarks', 'junction']);
  map.setStyle(basemap, {
    transformStyle: (previous, next) => {
      const paint = themePaint();
      const layers = previous.layers
        .filter((layer) => own.has(layer.source))
        .map((layer) => ({ ...layer, paint: { ...layer.paint, ...paint[layer.id] } }));
      const at = labelsIndex(next.layers);
      const onTop = (layer) => layer.id === SELECTED_SHIELDS;
      return {
        ...next,
        sources: { ...next.sources, ...Object.fromEntries(Object.entries(previous.sources).filter(([id]) => own.has(id))) },
        layers: [
          ...next.layers.slice(0, at),
          ...layers.filter((layer) => !onTop(layer)),
          ...next.layers.slice(at),
          ...layers.filter(onTop),
        ],
      };
    },
  });
}

export async function createMap({ onSelect, onError, onLoading }) {
  // What the map is still fetching, by name; onLoading hears whether any is.
  const pending = new Set(['routes']);
  const loading = (name, busy) => {
    if (busy) pending.add(name);
    else pending.delete(name);
    onLoading(pending.size > 0);
  };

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
  // The shields draw their numbers in Overpass, which must have loaded first.
  // Fetched alongside the style; if it takes too long, they use Arial.
  const shieldFont = Promise.race([
    document.fonts.load(`700 12px ${SHIELD_FONT}`).catch(() => {}),
    new Promise((resolve) => setTimeout(resolve, 3000)),
  ]);
  await new Promise((resolve) => map.once('style.load', resolve));

  map.on('error', (event) => {
    console.error(event.error);
    if (event.sourceId === 'interstates') {
      onError('Could not load the highway routes.');
      loading('routes', false);
    }
    if (event.sourceId === 'metros') loading('metros', false);
  });
  // The routes and metro areas are large files, fetched after the map appears.
  map.on('sourcedata', (event) => {
    if (!event.isSourceLoaded) return;
    if (event.sourceId === 'interstates') loading('routes', false);
    if (event.sourceId === 'metros') loading('metros', false);
  });

  addStateBorders(map);
  addMetros(map);
  addRoutes(map);
  addLandmarks(map);
  addJunction(map);
  await shieldFont;
  addShields(map);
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
    loading('basemap', true);
    const basemap = await loadStyle(onError);
    if (theme() !== shown) return;
    restyle(map, basemap);
    map.once('idle', () => loading('basemap', false));
  });

  // The selected route, and the route it meets at the selected junction.
  let selectedRoute = null;
  let partnerRoute = null;
  function showShields() {
    // The selected route's shields, and its partner's, move to their own
    // layer; the rest fade.
    const shown = ['any', isRoute(selectedRoute), isRoute(partnerRoute)];
    for (const [id, kind] of Object.entries(SHIELDS)) {
      map.setFilter(id, selectedRoute ? ['all', shieldFilter(kind), ['!', shown]] : shieldFilter(kind));
      map.setPaintProperty(id, 'icon-opacity', selectedRoute ? 0.5 : 1);
    }
    map.setFilter(SELECTED_SHIELDS, ['all', SIGNED, shown]);
  }

  return {
    setSelected(route) {
      selectedRoute = route;
      setRoute(map, 'interstate-selected', route);
      for (const id of ['interstates', 'interstate-connectors']) {
        map.setPaintProperty(id, 'line-opacity', route ? 0.35 : 1);
      }
      showShields();
    },
    // Highlights the route the selected one meets at a junction, and marks
    // where, or none. A stretch the two share is highlighted, not marked.
    setJunction(junction) {
      partnerRoute = junction?.route ?? null;
      setRoute(map, 'interstate-partner', partnerRoute);
      map.getSource('junction').setData({
        type: 'FeatureCollection',
        features:
          junction && !junction.miles
            ? [{ type: 'Feature', properties: {}, geometry: { type: 'Point', coordinates: junction.point } }]
            : [],
      });
      showShields();
    },
    // Outlines one metro area by its Census code, or none.
    setMetro(id) {
      if (id && !metrosLoaded) {
        // Fetched on first use: most visits never outline a metro area.
        loading('metros', true);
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
    flyTo(point, zoom = 14) {
      applyInset();
      map.flyTo({ center: point, zoom: Math.max(map.getZoom(), zoom) });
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
  add('interstate-partner', { 'line-width': width(1) });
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

// A ring around the selected junction.
function addJunction(map) {
  map.addSource('junction', { type: 'geojson', data: { type: 'FeatureCollection', features: [] } });
  map.addLayer(
    {
      id: 'junction',
      type: 'circle',
      source: 'junction',
      paint: {
        'circle-color': 'rgba(0, 0, 0, 0)',
        'circle-radius': ['interpolate', ['linear'], ['zoom'], 4, 7, 12, 14],
        'circle-stroke-width': 3,
      },
    },
    labelsStart(map.getStyle().layers),
  );
}

// The Interstate shield's outline in a 64-unit square, as in public/favicon.svg.
const SHIELD_OUTLINE = new Path2D(
  'M11.5 4 Q21.8 7.4 32 4 Q42.2 7.4 52.5 4 C56 8 60 16 60 25.7 C60 42 46 53 32 60 C18 53 4 42 4 25.7 C4 16 8 8 11.5 4 Z',
);
const SHIELD_PIXEL_RATIO = 2;
// Overpass, after the Highway Gothic of the real signs, as in the rest of the app.
const SHIELD_FONT = "Overpass, Arial, Helvetica, sans-serif";
const SHIELD_HEIGHT = 24;

// A shield with a route's number, "90", or for Hawaii's, "H-1" as on their
// signs. Wider for longer numbers, as three-digit routes' shields are.
function shieldImage(text) {
  const fontSize = text.length > 3 ? 10 : 12.5;
  const font = `700 ${fontSize}px ${SHIELD_FONT}`;
  const g = document.createElement('canvas').getContext('2d');
  g.font = font;
  const width = Math.max(SHIELD_HEIGHT, Math.ceil(g.measureText(text).width + 11));
  const height = SHIELD_HEIGHT;
  g.canvas.width = width * SHIELD_PIXEL_RATIO;
  g.canvas.height = height * SHIELD_PIXEL_RATIO;
  g.scale(SHIELD_PIXEL_RATIO, SHIELD_PIXEL_RATIO);

  // Scaled into a path of its own, so the strokes stay even when it is widened.
  const sx = width / 64;
  const sy = height / 64;
  const outline = new Path2D();
  outline.addPath(SHIELD_OUTLINE, new DOMMatrix([sx, 0, 0, sy, 0, 0]));
  g.lineJoin = 'round';
  // A dark edge outside the white, so the shield stands out on any basemap.
  g.strokeStyle = 'rgba(20, 24, 29, 0.85)';
  g.lineWidth = 2.2;
  g.stroke(outline);
  g.fillStyle = '#003f87';
  g.fill(outline);
  g.save();
  g.clip(outline);
  g.fillStyle = '#af1e2d';
  g.fillRect(0, 0, width, 16 * sy);
  g.fillStyle = '#fff';
  g.fillRect(0, 16 * sy, width, 1.6 * sy);
  g.restore();
  g.strokeStyle = '#fff';
  g.lineWidth = 1.4;
  g.stroke(outline);

  // Centered on the blue area's center of mass, as in the favicon.
  g.font = font;
  g.fillStyle = '#fff';
  g.textAlign = 'center';
  const { actualBoundingBoxAscent: ascent } = g.measureText(text);
  g.fillText(text, width / 2, 34.5 * sy + ascent / 2);
  return g.getImageData(0, 0, g.canvas.width, g.canvas.height);
}

// Shields along the routes, drawn above them and beneath the basemap's place
// names. Each number's image is drawn the first time the map asks for it. The
// collision of symbols keeps them apart, and from the place names.
function addShields(map) {
  map.on('styleimagemissing', ({ id }) => {
    if (!id.startsWith('shield:') || map.hasImage(id)) return;
    const name = id.slice('shield:'.length);
    map.addImage(id, shieldImage(name.replace(/^I-/, '')), { pixelRatio: SHIELD_PIXEL_RATIO });
  });

  const firstLabel = labelsStart(map.getStyle().layers);
  const layout = {
    'symbol-placement': 'line',
    'symbol-spacing': 260,
    'icon-image': ['concat', 'shield:', ['get', 'name']],
    'icon-rotation-alignment': 'viewport',
    'icon-size': ['interpolate', ['linear'], ['zoom'], 4, 0.75, 8, 0.95, 13, 1.15],
    'icon-padding': 6,
  };
  // Added second, so placed first: a primary route's shield wins a crowded spot.
  map.addLayer(
    {
      id: 'interstate-shields-auxiliary',
      type: 'symbol',
      source: 'interstates',
      minzoom: 8,
      filter: shieldFilter('auxiliary'),
      layout,
    },
    firstLabel,
  );
  map.addLayer(
    {
      id: 'interstate-shields',
      type: 'symbol',
      source: 'interstates',
      minzoom: 4,
      filter: shieldFilter('primary'),
      layout,
    },
    firstLabel,
  );
  // A spur's shields show from zoom 4 too, once it is selected.
  map.addLayer({
    id: SELECTED_SHIELDS,
    type: 'symbol',
    source: 'interstates',
    minzoom: 4,
    filter: ['all', SIGNED, isRoute(null)],
    layout,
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
    // A shield picks its route too, which helps on a touch screen.
    const [feature] = map.queryRenderedFeatures(event.point, { layers: [SELECTED_SHIELDS, ...Object.keys(SHIELDS), 'interstate-hit'] });
    onSelect(feature?.properties.route ?? null);
  });
}
