// Names the town or city at a point, such as the end of a route, from the
// Census Bureau's boundaries of places: every city, town, village and census-
// designated place.
import { existsSync } from 'node:fs';
import { open } from 'shapefile';
import { bboxOf, inRing, kmBetween } from './routes.mjs';

// A point outside every place is described as near the closest one within
// this many km, or not at all.
const NEAR_KM = 25;

// Places are indexed by 1° grid cell to keep the lookups quick.
const cellKey = (x, y) => `${Math.floor(x)},${Math.floor(y)}`;

// Census-designated places, which are unincorporated.
const CDP = '57';

// "Nashville-Davidson metropolitan government (balance)" becomes
// "Nashville-Davidson": the parts of a consolidated city outside its other
// towns are named for the kind of government.
function placeName(name) {
  const bare = name.replace(/ \(balance\)$/, '').replace(/( [a-z][a-z-]*)+$/, '');
  return bare === 'Urban Honolulu' ? 'Honolulu' : bare;
}

// Returns null if the files are missing, otherwise placeAt(point): the place
// the point is in, { name: 'Boston, MA' }, or else the closest one nearby,
// { name: 'Beaver, UT', near: true }, or null.
export async function loadPlaces({ shp, dbf }) {
  if (![shp, dbf].every(existsSync)) return null;

  const places = [];
  const grid = new Map();
  const source = await open(shp, dbf);
  for (let result = await source.read(); !result.done; result = await source.read()) {
    const { properties, geometry } = result.value;
    const polygons = geometry.type === 'Polygon' ? [geometry.coordinates] : geometry.coordinates;
    const place = {
      name: `${placeName(properties.NAME)}, ${properties.STUSPS}`,
      incorporated: properties.LSAD !== CDP,
      polygons: polygons.map((rings) => ({ rings, bbox: bboxOf(rings[0]) })),
    };
    places.push(place);
    const [west, south, east, north] = bboxOf(polygons.flatMap((rings) => rings[0]));
    for (let x = Math.floor(west); x <= Math.floor(east); x++) {
      for (let y = Math.floor(south); y <= Math.floor(north); y++) {
        grid.set(cellKey(x, y), [...(grid.get(cellKey(x, y)) ?? []), place]);
      }
    }
  }

  const contains = (place, point) => {
    const [x, y] = point;
    return place.polygons.some(
      ({ rings, bbox: b }) =>
        x >= b[0] && x <= b[2] && y >= b[1] && y <= b[3] &&
        inRing(point, rings[0]) && !rings.slice(1).some((hole) => inRing(point, hole)),
    );
  };

  // Distance to the closest corner of a place's outline: close enough here.
  const kmTo = (place, point) => {
    let best = Infinity;
    for (const { rings } of place.polygons) for (const corner of rings[0]) best = Math.min(best, kmBetween(point, corner));
    return best;
  };

  return (point) => {
    const [x, y] = point;
    const nearby = [];
    for (let cx = Math.floor(x) - 1; cx <= Math.floor(x) + 1; cx++) {
      for (let cy = Math.floor(y) - 1; cy <= Math.floor(y) + 1; cy++) nearby.push(...(grid.get(cellKey(cx, cy)) ?? []));
    }
    // Places don't overlap, but a town's name is the one people know if one ever did.
    const inside = nearby.filter((place) => contains(place, point)).sort((a, b) => b.incorporated - a.incorporated);
    if (inside.length) return { name: inside[0].name };

    let closest = null;
    for (const place of new Set(nearby)) {
      const km = kmTo(place, point);
      if (km <= NEAR_KM && (!closest || km < closest.km)) closest = { name: place.name, km };
    }
    return closest && { name: closest.name, near: true };
  };
}
