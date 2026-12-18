// The other interstates each route meets: where it crosses one, ends at one or
// has one end at it, and where two run together under both numbers.
//
// The source has the highways' main lines but not their ramps, so two routes
// meet where their lines come within a cell or so of each other: at a
// crossing the lines cross, and where a spur ends its line stops short of its
// parent by about the length of the ramps.
import { kmBetween, STATE_NAMES, stateAtPoint } from './routes.mjs';

// Grid cells for finding where lines come close: 1/500° is about 220 m
// north-south. Lines within one cell of each other meet, so within 200 to 650 m.
const CELLS_PER_DEGREE = 500;
const cellKey = (cx, cy) => cx * 100000 + cy;
const cellOf = (x, y) => [Math.round(x * CELLS_PER_DEGREE), Math.round(y * CELLS_PER_DEGREE)];

// Lines are sampled about this often (km).
const SAMPLE_KM = 0.1;

// Points where two routes meet, closer than this (km), belong to one junction.
// The interchanges of a cloverleaf are well within it; two crossings of a
// beltway are well beyond it.
const LINK_KM = 1.5;

// A route's end is matched with routes up to this far away (km): about the
// length of an interchange's ramps.
const END_KM = 1.2;

// Where two routes meet for longer than this (km of road), they run together.
const SHARED_KM = 5;

// "I-35E (MN)" becomes "I-35E-MN", as in src/url.js.
const slug = (id) => id.replace(/[\s–()]+/g, '-').replace(/-+$/, '');

// Points about SAMPLE_KM apart along each line, each with the km of line it stands for.
function* samplesOf(lines) {
  for (const line of lines) {
    for (let i = 1; i < line.length; i++) {
      const [a, b] = [line[i - 1], line[i]];
      const km = kmBetween(a, b);
      if (!km) continue;
      const n = Math.ceil(km / SAMPLE_KM);
      for (let k = 0; k < n; k++) {
        const t = (k + 0.5) / n;
        yield { x: a[0] + t * (b[0] - a[0]), y: a[1] + t * (b[1] - a[1]), km: km / n };
      }
    }
  }
}

// The ends of a route: the line ends that its lines don't carry on past. A
// line also ends wherever the source's pieces don't join up, but there the
// route continues, on another line, beyond the end. samples are the lines'.
function endsOf(lines, samples) {
  const size = 0.01;
  const grid = new Map();
  const key = (x, y) => `${Math.floor(x / size)},${Math.floor(y / size)}`;
  for (const s of samples) grid.set(key(s.x, s.y), [...(grid.get(key(s.x, s.y)) ?? []), s]);

  const ends = [];
  for (const line of lines) {
    for (const points of [line, [...line].reverse()]) {
      const end = points[0];
      // A point about 300 m in from the end, for the line's direction there.
      let inward = points.at(-1);
      for (let i = 1, km = 0; i < points.length; i++) {
        km += kmBetween(points[i - 1], points[i]);
        if (km >= 0.3) {
          inward = points[i];
          break;
        }
      }
      const k = Math.cos((end[1] * Math.PI) / 180) * 111.2;
      const [ix, iy] = [(inward[0] - end[0]) * k, (inward[1] - end[1]) * 111.2];
      const length = Math.hypot(ix, iy);
      if (!length) continue;
      // Any of the route's lines 200 m or more beyond the end means it goes on.
      let beyond = false;
      for (let gx = -1; gx <= 1 && !beyond; gx++) {
        for (let gy = -1; gy <= 1 && !beyond; gy++) {
          for (const s of grid.get(key(end[0] + gx * size, end[1] + gy * size)) ?? []) {
            const [sx, sy] = [(s.x - end[0]) * k, (s.y - end[1]) * 111.2];
            if (Math.hypot(sx, sy) <= 0.8 && (sx * ix + sy * iy) / length < -0.2) {
              beyond = true;
              break;
            }
          }
        }
      }
      if (!beyond) ends.push(end);
    }
  }
  return ends;
}

// Groups points that are within LINK_KM of one another, through others if need be.
function clusters(points) {
  const parent = points.map((_, i) => i);
  const find = (i) => (parent[i] === i ? i : (parent[i] = find(parent[i])));
  const size = LINK_KM / 111.2; // degrees of latitude, and more than that of longitude
  const grid = new Map();
  const key = (cx, cy) => `${cx},${cy}`;
  points.forEach((p, i) => {
    const [cx, cy] = [Math.floor(p.x / size), Math.floor(p.y / size)];
    for (let dx = -1; dx <= 1; dx++) {
      for (let dy = -1; dy <= 1; dy++) {
        for (const j of grid.get(key(cx + dx, cy + dy)) ?? []) {
          if (find(i) !== find(j) && kmBetween([p.x, p.y], [points[j].x, points[j].y]) <= LINK_KM) parent[find(i)] = find(j);
        }
      }
    }
    grid.set(key(cx, cy), [...(grid.get(key(cx, cy)) ?? []), i]);
  });
  const groups = new Map();
  points.forEach((p, i) => groups.set(find(i), [...(groups.get(find(i)) ?? []), p]));
  return [...groups.values()];
}

const round = (n) => Math.round(n * 1e4) / 1e4;

// routes: [{ id, lines, bounds }], and for each, roadKm: its length counting a
// divided highway's two carriageways once. placeAt(point) names a place, or is
// null. Returns, for each route, the junctions along it in travel order: west
// to east, or north to south for a route taller than it is wide:
//   { id, route, point, place, near }            where it meets another route
//   { id, route, point, miles, bounds }          where they run together
// id is unique in the route's list: the other route's slug, with ".2", ".3"
// for its second and third meetings.
export function findJunctions(routes, { roadKm, placeAt }) {
  // The routes whose lines pass through each cell.
  const grid = new Map();
  routes.forEach((route, index) => {
    for (const { x, y } of samplesOf(route.lines)) {
      const key = cellKey(...cellOf(x, y));
      const here = grid.get(key);
      if (!here) grid.set(key, [index]);
      else if (here.at(-1) !== index && !here.includes(index)) here.push(index);
    }
  });

  // The points of each route's lines near each other route: near[a].get(b).
  const near = routes.map(() => new Map());
  const add = (a, b, sample) => near[a].set(b, [...(near[a].get(b) ?? []), sample]);
  const lineKm = routes.map((route, index) => {
    let km = 0;
    const samples = [...samplesOf(route.lines)];
    for (const sample of samples) {
      km += sample.km;
      const [cx, cy] = cellOf(sample.x, sample.y);
      const others = new Set();
      for (let dx = -1; dx <= 1; dx++) {
        for (let dy = -1; dy <= 1; dy++) for (const other of grid.get(cellKey(cx + dx, cy + dy)) ?? []) others.add(other);
      }
      others.delete(index);
      for (const other of others) add(index, other, sample);
    }

    // Where a route ends at another, its line can stop well short of the
    // other's, so its ends look farther: END_KM. The match is listed on both.
    for (const end of endsOf(route.lines, samples)) {
      const [cx, cy] = cellOf(...end);
      const rx = Math.ceil((END_KM / (111.2 * Math.cos((end[1] * Math.PI) / 180))) * CELLS_PER_DEGREE);
      const ry = Math.ceil((END_KM / 111.2) * CELLS_PER_DEGREE);
      const others = new Set();
      for (let dx = -rx; dx <= rx; dx++) {
        for (let dy = -ry; dy <= ry; dy++) {
          const center = [(cx + dx) / CELLS_PER_DEGREE, (cy + dy) / CELLS_PER_DEGREE];
          if (kmBetween(end, center) > END_KM) continue;
          for (const other of grid.get(cellKey(cx + dx, cy + dy)) ?? []) others.add(other);
        }
      }
      others.delete(index);
      const sample = { x: end[0], y: end[1], km: 0 };
      for (const other of others) {
        add(index, other, sample);
        add(other, index, sample);
      }
    }
    return km;
  });

  return routes.map((route, index) => {
    // Shared stretches count each carriageway, like the lines: scaled to road.
    const perLineKm = lineKm[index] ? roadKm[index] / lineKm[index] : 1;
    const [west, south, east, north] = route.bounds;
    const wide = kmBetween([west, south], [east, south]) > kmBetween([west, south], [west, north]);

    const junctions = [];
    for (const [other, points] of near[index]) {
      for (const group of clusters(points)) {
        const km = group.reduce((sum, p) => sum + p.km, 0) * perLineKm;
        // The point nearest the middle of the group, so it is on the line.
        const mid = [group.reduce((s, p) => s + p.x, 0) / group.length, group.reduce((s, p) => s + p.y, 0) / group.length];
        const at = group.reduce((best, p) => (kmBetween(mid, [p.x, p.y]) < kmBetween(mid, [best.x, best.y]) ? p : best));
        const point = [round(at.x), round(at.y)];
        const junction = { route: routes[other].id, point, order: wide ? mid[0] : -mid[1] };
        if (km >= SHARED_KM) {
          junction.miles = Math.round(km / 1.609344);
          const xs = group.map((p) => p.x);
          const ys = group.map((p) => p.y);
          junction.bounds = [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)].map(round);
        } else {
          // Named by the town it is in or near, or else by its state.
          const place = placeAt?.(point);
          if (place) {
            junction.place = place.name;
            if (place.near) junction.near = true;
          } else if (STATE_NAMES[stateAtPoint(point)]) {
            junction.place = STATE_NAMES[stateAtPoint(point)];
          }
        }
        junctions.push(junction);
      }
    }

    junctions.sort((a, b) => a.order - b.order);
    const seen = new Map();
    return junctions.map(({ order, ...junction }) => {
      const n = (seen.get(junction.route) ?? 0) + 1;
      seen.set(junction.route, n);
      const id = n > 1 ? `${slug(junction.route)}.${n}` : slug(junction.route);
      const { route, point, ...rest } = junction;
      return { id, route, point, ...rest };
    });
  });
}
