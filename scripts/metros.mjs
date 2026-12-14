// The metropolitan areas each route passes through, from the Census Bureau's
// metropolitan statistical area (CBSA) boundaries and population estimates.
import { existsSync } from 'node:fs';
import { createReadStream } from 'node:fs';
import { parse } from 'csv-parse';
import { open } from 'shapefile';
import { areasAlong, bboxOf, inRing } from './routes.mjs';

// A metro area is listed if at least this many km of the route are inside it, so
// a highway that clips a corner of one does not count.
const MIN_METRO_KM = 2;

// Metro areas are indexed by 1° grid cell to keep the lookups quick.
const cellKey = (x, y) => `${Math.floor(x)},${Math.floor(y)}`;

async function readPopulations(file) {
  const populations = new Map();
  for await (const row of createReadStream(file).pipe(parse({ columns: true, bom: true }))) {
    if (row.LSAD === 'Metropolitan Statistical Area') populations.set(row.CBSA, Number(row.POPESTIMATE2024));
  }
  return populations;
}

// Returns null if the Census files are missing, otherwise
//   along(lines)    the metro areas lines pass through, in travel order:
//                   [{ id, name, population, bounds }]
//   outlines(ids)   a GeoJSON FeatureCollection of those metro areas' boundaries
export async function loadMetros({ shp, dbf, populations: populationsCsv }) {
  if (![shp, dbf, populationsCsv].every(existsSync)) return null;
  const populations = await readPopulations(populationsCsv);

  const metros = [];
  const grid = new Map();
  const source = await open(shp, dbf);
  for (let result = await source.read(); !result.done; result = await source.read()) {
    const { properties, geometry } = result.value;
    const population = populations.get(properties.CBSAFP);
    if (properties.LSAD !== 'M1' || population === undefined) continue;
    const polygons = geometry.type === 'Polygon' ? [geometry.coordinates] : geometry.coordinates;
    const bounds = bboxOf(polygons.flatMap((rings) => rings[0]));
    const metro = {
      id: properties.CBSAFP,
      name: properties.NAME,
      population,
      bounds: bounds.map((n) => Math.round(n * 1e4) / 1e4),
      polygons: polygons.map((rings) => ({ rings, bbox: bboxOf(rings[0]) })),
    };
    const index = metros.push(metro) - 1;
    const [west, south, east, north] = bounds;
    for (let x = Math.floor(west); x <= Math.floor(east); x++) {
      for (let y = Math.floor(south); y <= Math.floor(north); y++) {
        grid.set(cellKey(x, y), [...(grid.get(cellKey(x, y)) ?? []), index]);
      }
    }
  }

  const metroAt = (point) => {
    const [x, y] = point;
    return (grid.get(cellKey(x, y)) ?? []).find((index) =>
      metros[index].polygons.some(
        ({ rings, bbox: b }) =>
          x >= b[0] && x <= b[2] && y >= b[1] && y <= b[3] &&
          inRing(point, rings[0]) && !rings.slice(1).some((hole) => inRing(point, hole)),
      ),
    );
  };

  const round = (n) => Math.round(n * 1e4) / 1e4;
  return {
    along: (lines) =>
      areasAlong(lines, metroAt, MIN_METRO_KM).map((index) => {
        const { id, name, population, bounds } = metros[index];
        return { id, name, population, bounds };
      }),
    outlines: (ids) => ({
      type: 'FeatureCollection',
      features: metros
        .filter((metro) => ids.has(metro.id))
        .map(({ id, name, polygons }) => ({
          type: 'Feature',
          properties: { id, name },
          geometry: {
            type: 'MultiPolygon',
            coordinates: polygons.map(({ rings }) => rings.map((ring) => ring.map((point) => point.map(round)))),
          },
        })),
    }),
  };
}
