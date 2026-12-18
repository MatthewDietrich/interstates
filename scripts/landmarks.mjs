// The landmarks each route passes, from the Wikidata list fetch-landmarks.mjs
// writes: those within MAX_KM of the route's own lines (not of its gaps).
import { existsSync, readFileSync } from 'node:fs';
import { kmBetween } from './routes.mjs';

const MAX_KM = 5;

// Wikidata's names for these are long for a narrow list.
const SHORT_TYPES = {
  'National Park of the United States': 'national park',
  'National Monument of the United States': 'national monument',
  'National Memorial of the United States': 'national memorial',
  'National Historical Park': 'historical park',
  'National Historic Landmark': 'historic landmark',
};

// Downtowns pack dozens of well-known towers and venues within reach of a
// highway. To keep lists to the highlights, each THIN_CELL° square (about
// 25 km) keeps only its PER_CELL best-known landmarks.
const THIN_CELL = 0.25;
const PER_CELL = 3;

// Landmarks are indexed by grid cell; a cell is 0.1°, at least ~5.5 km across in
// the lower 48, so a segment only needs the cells around its ends and middle.
const CELL = 0.1;
const cellKey = (x, y) => `${Math.floor(x / CELL)},${Math.floor(y / CELL)}`;

// Distance in km from point p to the segment a–b, on a local flat projection.
function kmToSegment(p, a, b) {
  const k = Math.cos((p[1] * Math.PI) / 180);
  const [ax, ay, bx, by, px, py] = [a[0] * k, a[1], b[0] * k, b[1], p[0] * k, p[1]];
  const dx = bx - ax;
  const dy = by - ay;
  const t = dx || dy ? Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / (dx * dx + dy * dy))) : 0;
  return Math.hypot(px - (ax + t * dx), py - (ay + t * dy)) * 111.2;
}

// Returns null if the file is missing, otherwise
//   along(lines)  the best-known landmarks within MAX_KM of the lines, in travel
//                 order (west to east, or north to south for routes taller than
//                 they are wide), each { id, name, kind, type, point }
//   about(ids)    the Wikipedia article and photo of each of those landmarks
//                 that has either: { [id]: { article, photo } }
export function loadLandmarks(file) {
  if (!existsSync(file)) return null;
  const { landmarks } = JSON.parse(readFileSync(file, 'utf8'));
  const byId = new Map(landmarks.map((landmark) => [landmark.id, landmark]));
  const about = (ids) =>
    Object.fromEntries(
      [...ids]
        .map((id) => byId.get(id))
        .filter((landmark) => landmark?.article || landmark?.photo)
        .map(({ id, article, photo }) => [id, { ...(article && { article }), ...(photo && { photo }) }]),
    );
  const grid = new Map();
  for (const landmark of landmarks) {
    const key = cellKey(...landmark.point);
    grid.set(key, [...(grid.get(key) ?? []), landmark]);
  }

  const along = (lines) => {
    const near = new Map();
    for (const line of lines) {
      for (let i = 1; i < line.length; i++) {
        const a = line[i - 1];
        const b = line[i];
        // Long segments are rare after simplification; check cells along them.
        const steps = Math.max(1, Math.ceil(kmBetween(a, b) / 5));
        const seen = new Set();
        for (let s = 0; s <= steps; s++) {
          const x = a[0] + ((b[0] - a[0]) * s) / steps;
          const y = a[1] + ((b[1] - a[1]) * s) / steps;
          for (let dx = -1; dx <= 1; dx++) {
            for (let dy = -1; dy <= 1; dy++) {
              const key = cellKey(x + dx * CELL, y + dy * CELL);
              if (seen.has(key)) continue;
              seen.add(key);
              for (const landmark of grid.get(key) ?? []) {
                if (!near.has(landmark.id) && kmToSegment(landmark.point, a, b) <= MAX_KM) near.set(landmark.id, landmark);
              }
            }
          }
        }
      }
    }

    const points = lines.flat();
    const xs = points.map((p) => p[0]);
    const ys = points.map((p) => p[1]);
    const [west, east, south, north] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
    const wide = kmBetween([west, south], [east, south]) > kmBetween([west, south], [west, north]);
    const kept = new Map();
    for (const landmark of [...near.values()].sort((a, b) => b.sitelinks - a.sitelinks)) {
      const key = `${Math.floor(landmark.point[0] / THIN_CELL)},${Math.floor(landmark.point[1] / THIN_CELL)}`;
      kept.set(key, [...(kept.get(key) ?? []), landmark].slice(0, PER_CELL));
    }
    return [...kept.values()]
      .flat()
      .sort((a, b) => (wide ? a.point[0] - b.point[0] : b.point[1] - a.point[1]))
      .map(({ id, name, kind, type, point }) => ({ id, name, kind, type: SHORT_TYPES[type] ?? type, point }));
  };
  return { along, about };
}
