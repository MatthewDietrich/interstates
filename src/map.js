import maplibregl from 'maplibre-gl';

const BASEMAP_STYLE = 'https://tiles.openfreemap.org/styles/positron';
const CONTIGUOUS_US = [[-125, 24.4], [-66.5, 49.5]];
const OSM_ATTRIBUTION =
  'Highways © <a href="https://www.openstreetmap.org/copyright">OpenStreetMap contributors</a>, via OpenInterstate';

// Used if the basemap can't be fetched, so the routes still show.
const BLANK_STYLE = {
  version: 8,
  sources: {},
  layers: [{ id: 'background', type: 'background', paint: { 'background-color': '#f2f3f0' } }],
};

const cssColor = (name) => getComputedStyle(document.documentElement).getPropertyValue(name).trim();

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
    const response = await fetch(BASEMAP_STYLE);
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    return await response.json();
  } catch (error) {
    console.error('Basemap unavailable:', error);
    onError('Background map unavailable; showing routes only.');
    return BLANK_STYLE;
  }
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
  addInteraction(map, onSelect);
  let metrosLoaded = false;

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
    zoomTo([west, south, east, north]) {
      map.fitBounds([[west, south], [east, north]], { padding: 60, maxZoom: 12 });
    },
    showAll() {
      map.fitBounds(CONTIGUOUS_US, { padding: 24 });
    },
  };
}

// Thin borders between the lower 48 states. They fade out by zoom 9, where the
// basemap's own, more detailed state and county lines take over.
function addStateBorders(map) {
  map.addSource('states', { type: 'geojson', data: '/data/states.geojson' });
  const firstLabel = map.getStyle().layers.find((layer) => layer.type === 'symbol')?.id;
  map.addLayer(
    {
      id: 'state-borders',
      type: 'line',
      source: 'states',
      layout: { 'line-join': 'round' },
      paint: {
        'line-color': '#a7acb2',
        'line-width': ['interpolate', ['linear'], ['zoom'], 3, 0.9, 8, 1.4],
        'line-opacity': ['interpolate', ['linear'], ['zoom'], 7, 1, 9, 0],
      },
    },
    firstLabel,
  );
}

function addMetros(map) {
  map.addSource('metros', { type: 'geojson', data: { type: 'FeatureCollection', features: [] } });
  const firstLabel = map.getStyle().layers.find((layer) => layer.type === 'symbol')?.id;
  const sign = cssColor('--sign');
  const none = ['==', ['get', 'id'], ''];
  map.addLayer(
    { id: 'metro-fill', type: 'fill', source: 'metros', filter: none, paint: { 'fill-color': sign, 'fill-opacity': 0.08 } },
    firstLabel,
  );
  map.addLayer(
    {
      id: 'metro-outline',
      type: 'line',
      source: 'metros',
      filter: none,
      layout: { 'line-join': 'round' },
      paint: { 'line-color': sign, 'line-width': 2.5, 'line-dasharray': [3, 1.5] },
    },
    firstLabel,
  );
}

function addRoutes(map) {
  map.addSource('interstates', { type: 'geojson', data: '/data/corridors.geojson' });

  const color = ['match', ['get', 'kind'], 'primary', cssColor('--primary'), cssColor('--auxiliary')];
  const layout = { 'line-join': 'round', 'line-cap': 'round' };

  // Keep place names readable by drawing routes beneath the basemap's labels.
  const firstLabel = map.getStyle().layers.find((layer) => layer.type === 'symbol')?.id;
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

  addLine('interstate-casing', { 'line-color': '#fff', 'line-width': width(1.5) }, SOLID);
  addLine('interstates', { 'line-color': color, 'line-width': width() }, SOLID);
  addLine('interstate-connectors', { 'line-color': color, 'line-width': width(), ...dashes }, DASHED);
  add('interstate-hover', { 'line-color': color, 'line-width': width(2) });
  add('interstate-selected', { 'line-color': cssColor('--selected'), 'line-width': width(2) });
  for (const id of HIGHLIGHTS) setRoute(map, id, null);
  // Invisible and wide, to make thin lines easy to point at.
  addLine('interstate-hit', { 'line-opacity': 0, 'line-width': 14 });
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
