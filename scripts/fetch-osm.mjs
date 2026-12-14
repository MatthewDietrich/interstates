// Fetches the interstates of Hawaii and Alaska from OpenStreetMap, which the
// OpenInterstate release leaves out: Hawaii's H-1, H-2, H-3 and H-201, and
// Alaska's unsigned A-1 to A-4. Writes osm/hawaii-alaska.json for build-data.mjs.
//
// Run with `npm run fetch-osm`; the result changes only when OpenStreetMap does.
import { mkdirSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const OUT = fileURLToPath(new URL('../osm/hawaii-alaska.json', import.meta.url));
const OVERPASS = 'https://overpass-api.de/api/interpreter';

// Interstate route relations in a box around each state.
const BOXES = { Hawaii: '18.5,-161,22.5,-154.5', Alaska: '51,-170,72,-129' };
const query = `[out:json][timeout:120];
(${Object.values(BOXES).map((box) => `rel["route"="road"]["network"="US:I"](${box});`).join('')});
out geom;`;

// Overpass is shared and often busy, so retry a few times before giving up.
async function fetchOverpass(attempts = 4) {
  for (let attempt = 1; ; attempt++) {
    const response = await fetch(OVERPASS, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded', 'User-Agent': 'interstate-map build script' },
      body: new URLSearchParams({ data: query }),
    });
    if (response.ok) return response.json();
    const busy = [429, 502, 503, 504].includes(response.status);
    if (!busy || attempt === attempts) throw new Error(`Overpass: HTTP ${response.status}`);
    console.warn(`Overpass busy (HTTP ${response.status}), retrying…`);
    await new Promise((resolve) => setTimeout(resolve, attempt * 10_000));
  }
}

const { elements } = await fetchOverpass();

// "H1" becomes "H-1"; Alaska's routes carry their number only as unsigned_ref.
const nameOf = ({ ref, unsigned_ref }) => (ref ?? unsigned_ref)?.replace(/^([A-Z]+)-?(\d+)$/, '$1-$2');

const routes = elements
  .filter((element) => element.type === 'relation' && nameOf(element.tags))
  .map(({ id, tags, members }) => ({
    relation: id,
    name: nameOf(tags),
    direction: tags.direction ?? null,
    lines: members
      .filter((member) => member.type === 'way' && member.geometry)
      .map((member) => member.geometry.map(({ lon, lat }) => [lon, lat])),
  }))
  .sort((a, b) => a.name.localeCompare(b.name, 'en', { numeric: true }));

mkdirSync(new URL('../osm/', import.meta.url), { recursive: true });
writeFileSync(OUT, JSON.stringify({ fetched: new Date().toISOString(), source: 'OpenStreetMap via Overpass', routes }));
console.log(routes.map((r) => `${r.name}${r.direction ? ` ${r.direction}` : ''}: ${r.lines.length} ways`).join('\n'));
