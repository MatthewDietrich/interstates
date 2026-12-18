// Splits corridors that share an interstate number into separate routes, and
// names each route after the states it runs through. Several numbers are used
// by unrelated highways: I-405 is in Portland, Seattle and Los Angeles.
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { feature, mesh } from 'topojson-client';

// Corridors of one number belong to the same route when they come within one
// or two grid cells of each other. 1/5° is about 22 km north-south: far closer
// than any two highways that share a number, far looser than the gap between a
// highway's two directions.
const CELLS_PER_DEGREE = 5;

// A state is named in a route's label if at least this many km of it are there.
const MIN_STATE_KM = 2;

const ABBREVIATIONS = {
  Alabama: 'AL', Alaska: 'AK', Arizona: 'AZ', Arkansas: 'AR', California: 'CA',
  Colorado: 'CO', Connecticut: 'CT', Delaware: 'DE', 'District of Columbia': 'DC',
  Florida: 'FL', Georgia: 'GA', Hawaii: 'HI', Idaho: 'ID', Illinois: 'IL',
  Indiana: 'IN', Iowa: 'IA', Kansas: 'KS', Kentucky: 'KY', Louisiana: 'LA',
  Maine: 'ME', Maryland: 'MD', Massachusetts: 'MA', Michigan: 'MI', Minnesota: 'MN',
  Mississippi: 'MS', Missouri: 'MO', Montana: 'MT', Nebraska: 'NE', Nevada: 'NV',
  'New Hampshire': 'NH', 'New Jersey': 'NJ', 'New Mexico': 'NM', 'New York': 'NY',
  'North Carolina': 'NC', 'North Dakota': 'ND', Ohio: 'OH', Oklahoma: 'OK',
  Oregon: 'OR', Pennsylvania: 'PA', 'Puerto Rico': 'PR', 'Rhode Island': 'RI',
  'South Carolina': 'SC', 'South Dakota': 'SD', Tennessee: 'TN', Texas: 'TX',
  Utah: 'UT', Vermont: 'VT', Virginia: 'VA', Washington: 'WA', 'West Virginia': 'WV',
  Wisconsin: 'WI', Wyoming: 'WY',
};

// State names by postal code.
export const STATE_NAMES = Object.fromEntries(Object.entries(ABBREVIATIONS).map(([name, code]) => [code, name]));

export const kmBetween = ([x1, y1], [x2, y2]) =>
  Math.hypot((x2 - x1) * Math.cos((y1 * Math.PI) / 180), y2 - y1) * 111.2;

function readStatesTopology() {
  const require = createRequire(import.meta.url);
  return JSON.parse(readFileSync(require.resolve('us-atlas/states-10m.json'), 'utf8'));
}

// The borders between neighbouring states, as GeoJSON. Only the lower 48 share
// borders, so coasts, Alaska and Hawaii are left out, and so are the borders
// with Canada and Mexico, which the basemap draws.
export function stateBorders() {
  const topology = readStatesTopology();
  const round = (n) => Math.round(n * 1e4) / 1e4;
  const borders = mesh(topology, topology.objects.states, (a, b) => a !== b);
  return {
    type: 'Feature',
    properties: {},
    geometry: { ...borders, coordinates: borders.coordinates.map((line) => line.map((point) => point.map(round))) },
  };
}

function loadStates() {
  const topology = readStatesTopology();
  return feature(topology, topology.objects.states).features.flatMap(({ properties, geometry }) => {
    const polygons = geometry.type === 'Polygon' ? [geometry.coordinates] : geometry.coordinates;
    const code = ABBREVIATIONS[properties.name];
    return code ? polygons.map((rings) => ({ code, rings, bbox: bboxOf(rings[0]) })) : [];
  });
}

export function bboxOf(points) {
  const b = [Infinity, Infinity, -Infinity, -Infinity];
  for (const [x, y] of points) {
    b[0] = Math.min(b[0], x);
    b[1] = Math.min(b[1], y);
    b[2] = Math.max(b[2], x);
    b[3] = Math.max(b[3], y);
  }
  return b;
}

export function inRing([x, y], ring) {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, yi] = ring[i];
    const [xj, yj] = ring[j];
    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

function stateAt(point, states) {
  const [x, y] = point;
  const hit = states.find(
    ({ bbox: b, rings }) =>
      x >= b[0] && x <= b[2] && y >= b[1] && y <= b[3] &&
      inRing(point, rings[0]) && !rings.slice(1).some((hole) => inRing(point, hole)),
  );
  return hit?.code;
}

// The areas a set of lines runs through, as named by areaAt(point), with at least
// minKm of line in each: [{ key, km }]. Ordered west to east for lines that are
// wider than they are tall, otherwise north to south.
export function kmAlong(lines, areaAt, minKm) {
  const found = new Map();
  for (const line of lines) {
    for (let i = 1; i < line.length; i++) {
      const km = kmBetween(line[i - 1], line[i]);
      const mid = [(line[i - 1][0] + line[i][0]) / 2, (line[i - 1][1] + line[i][1]) / 2];
      const key = areaAt(mid);
      if (key === undefined) continue;
      const a = found.get(key) ?? { key, km: 0, x: 0, y: 0 };
      a.km += km;
      a.x += mid[0] * km;
      a.y += mid[1] * km;
      found.set(key, a);
    }
  }
  const [west, south, east, north] = bboxOf(lines.flat());
  const wide = kmBetween([west, south], [east, south]) > kmBetween([west, south], [west, north]);
  return [...found.values()]
    .filter((a) => a.km >= minKm)
    .sort((a, b) => (wide ? a.x / a.km - b.x / b.km : b.y / b.km - a.y / a.km))
    .map(({ key, km }) => ({ key, km }));
}

// The same, as keys only.
export const areasAlong = (lines, areaAt, minKm) => kmAlong(lines, areaAt, minKm).map((a) => a.key);

// The state a point is in, by postal code, or undefined.
let statesCache;
export function stateAtPoint(point) {
  statesCache ??= loadStates();
  return stateAt(point, statesCache);
}

const stateKmAlong = (lines, states) => kmAlong(lines, (point) => stateAt(point, states), MIN_STATE_KM);

// corridors: [{ name, lines }]. Returns one route per group, each
// { id, name, label, bounds, lines, members, states } where members indexes into
// corridors and states lists the states it runs through, in order, with the km
// of line in each: [{ code, km }]. Both directions of a divided highway count.
export function groupRoutes(corridors) {
  const cellsOf = (lines) => {
    const cells = new Set();
    for (const line of lines) {
      for (const [x, y] of line) cells.add(`${Math.round(x * CELLS_PER_DEGREE)},${Math.round(y * CELLS_PER_DEGREE)}`);
    }
    return cells;
  };
  const touches = (a, b) => {
    for (const cell of a) {
      const [cx, cy] = cell.split(',').map(Number);
      for (let dx = -1; dx <= 1; dx++) for (let dy = -1; dy <= 1; dy++) if (b.has(`${cx + dx},${cy + dy}`)) return true;
    }
    return false;
  };

  const byName = new Map();
  corridors.forEach((corridor, i) => byName.set(corridor.name, [...(byName.get(corridor.name) ?? []), i]));

  const states = loadStates();
  const routes = [];
  for (const [name, members] of byName) {
    const cells = members.map((i) => cellsOf(corridors[i].lines));
    const parent = members.map((_, i) => i);
    const find = (i) => (parent[i] === i ? i : (parent[i] = find(parent[i])));
    for (let a = 0; a < members.length; a++) {
      for (let b = a + 1; b < members.length; b++) {
        if (find(a) !== find(b) && touches(cells[a], cells[b])) parent[find(a)] = find(b);
      }
    }

    const groups = new Map();
    members.forEach((corridor, i) => groups.set(find(i), [...(groups.get(find(i)) ?? []), corridor]));
    for (const group of groups.values()) {
      const lines = group.flatMap((i) => corridors[i].lines);
      const along = stateKmAlong(lines, states).map(({ key, km }) => ({ code: key, km }));
      const codes = groups.size > 1 ? along.map((state) => state.code) : [];
      // Long routes are labelled by their ends: I-84 (PA–MA), not (PA–NY–CT–MA).
      const shown = codes.length > 3 ? [codes[0], codes.at(-1)] : codes;
      const label = shown.length ? `${name} (${shown.join('–')})` : name;
      routes.push({ name, label, bounds: bboxOf(lines.flat()), lines, members: group, states: along });
    }
  }

  // Labels must be unique, since they also serve as ids.
  const seen = new Map();
  for (const route of routes) seen.set(route.label, (seen.get(route.label) ?? 0) + 1);
  const counters = new Map();
  for (const route of routes) {
    if (seen.get(route.label) > 1) {
      const n = (counters.get(route.label) ?? 0) + 1;
      counters.set(route.label, n);
      route.label = `${route.label} ${n}`;
    }
    route.id = route.label;
  }

  return routes.sort(
    (a, b) =>
      a.name.localeCompare(b.name, 'en', { numeric: true }) ||
      a.label.localeCompare(b.label, 'en', { numeric: true }),
  );
}
