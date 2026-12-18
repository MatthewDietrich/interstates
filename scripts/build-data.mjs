// Builds the files the map loads from the OpenInterstate CSVs:
//   public/data/corridors.geojson  one feature per corridor (a highway in one direction)
//   public/data/highways.json      one entry per route: label, bounds, junctions, metro areas, landmarks
//   public/data/metros.geojson     outlines of the metro areas any route passes through
//   public/data/landmarks.json     the Wikipedia article and photo of each landmark listed
//   public/data/states.geojson     borders between the contiguous states
//
// Geometry comes from corridor_edges.csv, the road segments actually tagged as the
// interstate. The geometry_geojson column of corridors.csv misses some signed
// stretches (the west side of I-820, I-410 in San Antonio), and bridges gaps in a
// route along other roads (I-85 along US-29 near Danville, unfinished I-69C).
// Those bridges are kept as separate "connector" features, drawn dashed.
//
// Hawaii's and Alaska's interstates are not in the release. If osm/hawaii-alaska.json
// exists (from `npm run fetch-osm`), they are added from it.
import { createReadStream, existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { parse } from 'csv-parse';
import { groupRoutes, kmBetween, STATE_NAMES, stateBorders } from './routes.mjs';
import { loadMetros } from './metros.mjs';
import { loadLandmarks } from './landmarks.mjs';
import { loadPlaces } from './places.mjs';
import { findJunctions } from './junctions.mjs';

const path = (p) => fileURLToPath(new URL(`../${p}`, import.meta.url));
const CORRIDORS_CSV = path('openinterstate/csv/corridors.csv');
const EDGES_CSV = path('openinterstate/csv/corridor_edges.csv');
const HAWAII_ALASKA = path('osm/hawaii-alaska.json');
const LANDMARKS = path('wikidata/landmarks.json');
const PLACE_FILES = {
  shp: path('census/cb_2023_us_place_500k.shp'),
  dbf: path('census/cb_2023_us_place_500k.dbf'),
};
const METRO_FILES = {
  shp: path('census/cb_2023_us_cbsa_5m.shp'),
  dbf: path('census/cb_2023_us_cbsa_5m.dbf'),
  populations: path('census/cbsa-est2024-alldata.csv'),
};
const OUT_DIR = path('public/data');
const CORRIDORS = path('public/data/corridors.geojson');
const HIGHWAYS = path('public/data/highways.json');
const METROS = path('public/data/metros.geojson');
const STATES = path('public/data/states.geojson');
const LANDMARK_INFO = path('public/data/landmarks.json');

// Maximum distance (in degrees of latitude) a simplified line may stray from
// the original. 0.00005° is about 5.5 m, far less than the gap between carriageways
// on most highways.
const TOLERANCE = 0.00005;

// Stretches of corridor outline shorter than this (km) that stray from the edges
// are treated as noise, not as a connector.
const MIN_CONNECTOR_KM = 2;

// Size of the grid cells used to compare the outline with the edges: 1/500° is
// about 220 m north-south. A point counts as on an edge if an edge passes through
// its cell or a neighbouring one, so within roughly 400 m.
const CELLS_PER_DEGREE = 500;

const DIRECTIONS = { N: 'north', S: 'south', E: 'east', W: 'west' };

for (const file of [CORRIDORS_CSV, EDGES_CSV]) {
  if (!existsSync(file)) {
    console.error(`Missing source data: ${file}`);
    process.exit(1);
  }
}

const modified = (file) => (existsSync(file) ? statSync(file).mtimeMs : 0);
const newestInput = Math.max(
  modified(CORRIDORS_CSV),
  modified(EDGES_CSV),
  modified(HAWAII_ALASKA),
  modified(LANDMARKS),
  modified(path('scripts/landmarks.mjs')),
  modified(path('scripts/places.mjs')),
  modified(path('scripts/junctions.mjs')),
  modified(fileURLToPath(import.meta.url)),
  modified(path('scripts/routes.mjs')),
  modified(path('scripts/metros.mjs')),
  ...Object.values(METRO_FILES).map(modified),
  ...Object.values(PLACE_FILES).map(modified),
);
if (Math.min(...[CORRIDORS, HIGHWAYS, METROS, STATES, LANDMARK_INFO].map(modified)) > newestInput && !process.argv.includes('--force')) {
  console.log('Map data is up to date.');
  process.exit(0);
}

const readCsv = (file) =>
  createReadStream(file).pipe(parse({ columns: true, bom: true, max_record_size: 64 * 1024 * 1024 }));

const toLines = (geometry) =>
  geometry.type === 'LineString' ? [geometry.coordinates] : geometry.coordinates;

// Some source rows store [lat, lon] instead of GeoJSON's [lon, lat]. In the US
// longitude is always negative and latitude positive, so a swap is unambiguous.
const fixSwapped = (line) =>
  line.length && line.every(([x, y]) => x > 0 && y < 0) ? line.map(([lat, lon]) => [lon, lat]) : line;

// Joins edges that share an endpoint into longer lines, so they simplify and
// draw as one stroke instead of many short pieces.
function chain(lines) {
  const key = ([x, y]) => `${x},${y}`;
  const byEnd = new Map();
  const attach = (point, index) => {
    const k = key(point);
    byEnd.set(k, [...(byEnd.get(k) ?? []), index]);
  };
  lines.forEach((line, i) => {
    attach(line[0], i);
    attach(line.at(-1), i);
  });

  const used = new Uint8Array(lines.length);
  const takeNext = (point) => {
    const index = byEnd.get(key(point))?.find((i) => !used[i]);
    if (index === undefined) return null;
    used[index] = 1;
    const line = lines[index];
    return key(line[0]) === key(point) ? line : [...line].reverse();
  };

  const chains = [];
  for (let i = 0; i < lines.length; i++) {
    if (used[i]) continue;
    used[i] = 1;
    let result = [...lines[i]];
    for (let next; (next = takeNext(result.at(-1))); ) result.push(...next.slice(1));
    for (let prev; (prev = takeNext(result[0])); ) result = [...prev.reverse(), ...result.slice(1)];
    chains.push(result);
  }
  return chains;
}

// Douglas-Peucker, iterative so long lines can't overflow the stack.
function simplify(points) {
  if (points.length < 3) return points;
  const keep = new Uint8Array(points.length);
  keep[0] = keep[points.length - 1] = 1;
  const scaleX = Math.cos((points[0][1] * Math.PI) / 180);
  const stack = [[0, points.length - 1]];
  while (stack.length) {
    const [first, last] = stack.pop();
    let worst = TOLERANCE * TOLERANCE;
    let index = -1;
    for (let i = first + 1; i < last; i++) {
      const d = segmentDistanceSq(points[i], points[first], points[last], scaleX);
      if (d > worst) {
        worst = d;
        index = i;
      }
    }
    if (index > 0) {
      keep[index] = 1;
      stack.push([first, index], [index, last]);
    }
  }
  return points.filter((_, i) => keep[i]);
}

function segmentDistanceSq(p, a, b, scaleX) {
  const dx = (b[0] - a[0]) * scaleX;
  const dy = b[1] - a[1];
  const px = (p[0] - a[0]) * scaleX;
  const py = p[1] - a[1];
  const lengthSq = dx * dx + dy * dy;
  const t = lengthSq ? Math.max(0, Math.min(1, (px * dx + py * dy) / lengthSq)) : 0;
  return (px - t * dx) ** 2 + (py - t * dy) ** 2;
}

// Points every ~100 m along a segment, so long straight segments are sampled too.
function* samples(a, b) {
  const steps = Math.max(1, Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1]) / 0.001));
  for (let i = 0; i <= steps; i++) {
    const t = i / steps;
    yield [a[0] + t * (b[0] - a[0]), a[1] + t * (b[1] - a[1])];
  }
}

const cellOf = ([x, y]) => [Math.round(x * CELLS_PER_DEGREE), Math.round(y * CELLS_PER_DEGREE)];
const cellKey = (cx, cy) => cx * 100000 + cy;

// Calls fn with the key of the cell containing p and of each neighbouring cell.
function forNearbyCells(p, fn) {
  const [cx, cy] = cellOf(p);
  for (let dx = -1; dx <= 1; dx++) for (let dy = -1; dy <= 1; dy++) fn(cellKey(cx + dx, cy + dy));
}

// Splits a corridor's edges into connected pieces of interstate. Edges whose
// ends are within a cell or so of each other count as connected: the source's
// edges don't always share exact points. Returns, for each grid cell an edge
// passes through, the piece it belongs to, and each piece's edge endpoints.
function edgePieces(lines) {
  const parent = lines.map((_, i) => i);
  const find = (i) => (parent[i] === i ? i : (parent[i] = find(parent[i])));
  const endsOf = (line) => [line[0], line.at(-1)];

  const byCell = new Map();
  lines.forEach((line, i) => {
    for (const p of endsOf(line)) {
      const key = cellKey(...cellOf(p));
      byCell.set(key, [...(byCell.get(key) ?? []), i]);
    }
  });
  lines.forEach((line, i) => {
    for (const p of endsOf(line)) {
      forNearbyCells(p, (key) => {
        for (const j of byCell.get(key) ?? []) parent[find(i)] = find(j);
      });
    }
  });

  const cells = new Map();
  const ends = new Map();
  lines.forEach((line, i) => {
    const piece = find(i);
    ends.set(piece, [...(ends.get(piece) ?? []), ...endsOf(line)]);
    for (let j = 1; j < line.length; j++) {
      for (const p of samples(line[j - 1], line[j])) cells.set(cellKey(...cellOf(p)), piece);
    }
  });
  return { cells, ends };
}

// Shortest distance in km between the endpoints of two pieces.
function gapKm(a, b) {
  let best = Infinity;
  for (const p of a) for (const q of b) best = Math.min(best, kmBetween(p, q));
  return best;
}

// The parts of a corridor outline that run away from every edge, where the source
// bridged a gap in the interstate along other roads. Only stretches that join two
// separate pieces of the interstate count: one that leaves and rejoins the same
// piece is a detour, and one that trails off past an end leads nowhere useful.
// It must also be in proportion to the gap it closes: I-90's outline bridges a
// 3 km gap at Rapid City with a 330 km detour on other roads.
function connectors(outline, { cells, ends }) {
  const pieceNear = (p) => {
    let piece;
    forNearbyCells(p, (key) => (piece ??= cells.get(key)));
    return piece;
  };
  const near = (p) => pieceNear(p) !== undefined;
  const bridgesGap = ({ points, km }) => {
    const start = pieceNear(points[0]);
    const end = pieceNear(points.at(-1));
    return (
      start !== undefined &&
      end !== undefined &&
      start !== end &&
      gapKm(ends.get(start), ends.get(end)) * 2 + 5 >= km
    );
  };

  const runs = [];
  for (const line of outline) {
    let run = null;
    for (let i = 1; i < line.length; i++) {
      const offEdges = [...samples(line[i - 1], line[i])].some((p) => !near(p));
      if (offEdges) {
        // Start from the last point on an edge, so the dashes join the solid line.
        run ??= { points: [line[i - 1]], km: 0 };
        run.points.push(line[i]);
        run.km += kmBetween(line[i - 1], line[i]);
      } else if (run) {
        runs.push(run);
        run = null;
      }
    }
    if (run) runs.push(run);
  }
  return runs.filter((r) => r.km >= MIN_CONNECTOR_KM && bridgesGap(r)).map((r) => r.points);
}

const round = (n) => Math.round(n * 1e5) / 1e5;

// Edge geometry, grouped by corridor.
const edges = new Map();
let edgeCount = 0;
for await (const row of readCsv(EDGES_CSV)) {
  const lines = toLines(JSON.parse(row.geometry_geojson)).map(fixSwapped).filter((l) => l.length > 1);
  const list = edges.get(row.corridor_id) ?? [];
  list.push(...lines);
  edges.set(row.corridor_id, list);
  edgeCount++;
}

const corridors = [];
const fallbacks = [];
let pointsIn = 0;
let pointsOut = 0;
let connectorCount = 0;
let connectorKm = 0;

const prepare = (line) => {
  const simplified = simplify(line).map(([x, y]) => [round(x), round(y)]);
  pointsIn += line.length;
  pointsOut += simplified.length;
  return simplified;
};

for await (const row of readCsv(CORRIDORS_CSV)) {
  const name = row.interstate_name;
  const outline = toLines(JSON.parse(row.geometry_geojson)).map(fixSwapped);
  let lines = edges.get(row.corridor_id);
  let gaps = [];
  if (lines?.length) {
    gaps = connectors(outline, edgePieces(lines));
  } else {
    lines = outline;
    fallbacks.push(`${name} ${row.direction_code}`);
  }

  connectorCount += gaps.length;
  for (const gap of gaps) for (let i = 1; i < gap.length; i++) connectorKm += kmBetween(gap[i - 1], gap[i]);

  corridors.push({
    id: Number(row.corridor_id),
    name,
    direction: DIRECTIONS[row.direction_code] ?? row.direction_code,
    lines: chain(lines).map(prepare),
    gaps: gaps.map(prepare),
  });
}

// Interstates outside the release, from OpenStreetMap. Each relation is one
// direction of a route, or both directions for those without a direction tag.
const extras = existsSync(HAWAII_ALASKA) ? JSON.parse(readFileSync(HAWAII_ALASKA, 'utf8')).routes : [];
if (!extras.length) console.warn('No Hawaii or Alaska routes: run "npm run fetch-osm" to add them.');
extras.forEach(({ name, direction, lines }, i) => {
  corridors.push({
    id: 1_000_000 + i,
    name,
    direction: direction ?? '',
    lines: chain(lines.filter((line) => line.length > 1)).map(prepare),
    gaps: [],
  });
});

const routes = groupRoutes(corridors);

const KM_PER_MILE = 1.609344;

// Carriageways of a divided highway closer than this (km) count as one road.
const PAIR_KM = 0.3;
// ...and at least this far apart (km): pieces of one carriageway, and one line
// simplified a little differently, are closer than that.
const MIN_ACROSS_KM = 0.01;
// Lines are measured in samples about this long (km).
const SAMPLE_KM = 0.1;
// Grid cells for finding nearby samples: 1/100° is at least 0.3 km even in Alaska.
const PAIR_CELLS_PER_DEGREE = 100;

// The length of road a set of lines covers, in km. A divided highway's two
// carriageways are separate lines, and the source doesn't reliably tell them
// apart: some routes have a corridor per direction, some one corridor holding
// both, some four. So each stretch of line is shared with any other that runs
// beside it, level with it and between MIN_ACROSS_KM and PAIR_KM to the side:
// two carriageways split the distance, and the four of the New Jersey
// Turnpike's dual roadways split it four ways. Pieces of one carriageway meet
// end to end, in line, so they are not counted as a pair.
function roadKm(lines) {
  const samples = [];
  lines.forEach((line, lineIndex) => {
    for (let i = 1; i < line.length; i++) {
      const [a, b] = [line[i - 1], line[i]];
      const km = kmBetween(a, b);
      if (!km) continue;
      const scaleX = Math.cos((a[1] * Math.PI) / 180) * 111.2;
      // Direction of travel, as a unit vector in km.
      const hx = ((b[0] - a[0]) * scaleX) / km;
      const hy = ((b[1] - a[1]) * 111.2) / km;
      const n = Math.ceil(km / SAMPLE_KM);
      for (let k = 0; k < n; k++) {
        const t = (k + 0.5) / n;
        samples.push({ x: a[0] + t * (b[0] - a[0]), y: a[1] + t * (b[1] - a[1]), lineIndex, hx, hy, scaleX, km: km / n });
      }
    }
  });

  const grid = new Map();
  const cell = (v) => Math.floor(v * PAIR_CELLS_PER_DEGREE);
  for (const s of samples) {
    const key = `${cell(s.x)},${cell(s.y)}`;
    if (grid.has(key)) grid.get(key).push(s);
    else grid.set(key, [s]);
  }

  let total = 0;
  for (const s of samples) {
    const beside = new Set();
    for (let cx = cell(s.x) - 1; cx <= cell(s.x) + 1; cx++) {
      for (let cy = cell(s.y) - 1; cy <= cell(s.y) + 1; cy++) {
        for (const q of grid.get(`${cx},${cy}`) ?? []) {
          const dx = (q.x - s.x) * s.scaleX;
          const dy = (q.y - s.y) * 111.2;
          const along = Math.abs(dx * s.hx + dy * s.hy);
          const across = Math.abs(dx * s.hy - dy * s.hx);
          // Beside: level with this sample, to the side, and close.
          if (along <= SAMPLE_KM * 0.6 && across >= MIN_ACROSS_KM && across <= PAIR_KM) {
            // A line can be both carriageways, joined where they meet at an end.
            beside.add(q.lineIndex === s.lineIndex ? 'self' : q.lineIndex);
          }
        }
      }
    }
    total += s.km / (1 + beside.size);
  }
  return total;
}

// A route's length, its miles in each state and of gaps, and the places at its ends.
function facts(route) {
  const members = route.members.map((i) => corridors[i]);
  const km = roadKm(members.flatMap((corridor) => corridor.lines));
  const gapKm = roadKm(members.flatMap((corridor) => corridor.gaps));

  // The state distances count every carriageway: scale them to the route's length.
  const allKm = route.states.reduce((sum, state) => sum + state.km, 0);
  const states = route.states.map(({ code, km: stateKm }) => ({
    code,
    name: STATE_NAMES[code],
    miles: Math.max(1, Math.round((stateKm / allKm) * (km / KM_PER_MILE))),
  }));

  return {
    miles: Math.round(km / KM_PER_MILE),
    gapMiles: Math.round(gapKm / KM_PER_MILE),
    states,
    ends: ends(route, km),
  };
}

// The places at a route's two ends, in the order its metro areas are listed:
// west to east, or north to south: [{ name, near }, { name, near }], where near
// is true for an end outside any town. An end far from any town is named by
// its state: I-70 begins at Cove Fort, Utah, which is not a Census place. A
// route with both ends in one place has just that one. Null for a loop, which
// has no ends.
function ends(route, km) {
  if (!placeAt) return null;
  // The two line ends farthest apart.
  const points = route.lines.flatMap((line) => [line[0], line.at(-1)]);
  let far = { km: -1 };
  for (let i = 0; i < points.length; i++) {
    for (let j = i + 1; j < points.length; j++) {
      const d = kmBetween(points[i], points[j]);
      if (d > far.km) far = { km: d, a: points[i], b: points[j] };
    }
  }
  // A beltway is far longer than the distance across it: I-495 around
  // Washington is 64 miles long and 22 miles across.
  if (km > far.km * 2) return null;
  const [west, south, east, north] = route.bounds;
  const wide = kmBetween([west, south], [east, south]) > kmBetween([west, south], [west, north]);
  const first = wide ? (far.a[0] < far.b[0] ? far.a : far.b) : far.a[1] > far.b[1] ? far.a : far.b;
  const last = first === far.a ? far.b : far.a;
  // The states are listed in the same order, so the first and last are at the ends.
  const places = [
    placeAt(first) ?? { name: STATE_NAMES[route.states[0]?.code] },
    placeAt(last) ?? { name: STATE_NAMES[route.states.at(-1)?.code] },
  ];
  if (!places.every((place) => place.name)) return null;
  return places[0].name === places[1].name && !places[0].near && !places[1].near ? [places[0]] : places;
}

const features = [];
for (const route of routes) {
  for (const corridor of route.members.map((i) => corridors[i])) {
    const properties = {
      route: route.id,
      label: route.label,
      name: corridor.name,
      direction: corridor.direction,
      // Three-digit interstates are spurs and loops of a main route (H-201 too).
      kind: /^[A-Z]+-\d{3}/.test(corridor.name) ? 'auxiliary' : 'primary',
    };
    features.push({
      type: 'Feature',
      id: corridor.id,
      properties: { ...properties, connector: false },
      geometry: { type: 'MultiLineString', coordinates: corridor.lines },
    });
    if (corridor.gaps.length) {
      features.push({
        type: 'Feature',
        properties: { ...properties, connector: true },
        geometry: { type: 'MultiLineString', coordinates: corridor.gaps },
      });
    }
  }
}

const metros = await loadMetros(METRO_FILES);
const landmarks = loadLandmarks(LANDMARKS);
if (!landmarks) console.warn('No landmarks: run "npm run fetch-landmarks" to add them.');
if (!metros) console.warn('Census metro area files not found in census/; routes will have no metro areas. See README.md.');

const placeAt = await loadPlaces(PLACE_FILES);
if (!placeAt) console.warn('Census place boundaries not found in census/; routes will have no ends named. See README.md.');

const routeFacts = routes.map(facts);
const junctions = findJunctions(routes, {
  roadKm: routeFacts.map(({ miles }) => miles * KM_PER_MILE),
  placeAt,
});

const highways = routes.map((route, i) => ({
  id: route.id,
  name: route.name,
  label: route.label,
  bounds: route.bounds.map(round),
  ...routeFacts[i],
  junctions: junctions[i],
  metros: metros?.along(route.lines) ?? [],
  landmarks: landmarks?.along(route.lines) ?? [],
}));

mkdirSync(OUT_DIR, { recursive: true });
writeFileSync(CORRIDORS, JSON.stringify({ type: 'FeatureCollection', features }));
writeFileSync(HIGHWAYS, JSON.stringify(highways));
const usedMetros = new Set(highways.flatMap((highway) => highway.metros.map((metro) => metro.id)));
writeFileSync(METROS, JSON.stringify(metros?.outlines(usedMetros) ?? { type: 'FeatureCollection', features: [] }));
writeFileSync(STATES, JSON.stringify(stateBorders()));
const usedLandmarks = new Set(highways.flatMap((highway) => highway.landmarks.map((landmark) => landmark.id)));
writeFileSync(LANDMARK_INFO, JSON.stringify(landmarks?.about(usedLandmarks) ?? {}));

console.log(
  `${corridors.length} corridors on ${highways.length} routes ` +
    `from ${edgeCount.toLocaleString()} edges; ` +
    `${connectorCount} connectors bridging gaps, ${Math.round(connectorKm).toLocaleString()} km; ` +
    `${pointsIn.toLocaleString()} -> ${pointsOut.toLocaleString()} points; ` +
    `${(statSync(CORRIDORS).size / 1e6).toFixed(1)} MB.` +
    (fallbacks.length ? ` No edges, used corridor outline: ${fallbacks.join(', ')}.` : ''),
);
