# US Interstate Map

An interactive map of the US interstate highways, built with [Vite](https://vite.dev) and [MapLibre GL JS](https://maplibre.org).

Primary routes and three-digit spurs and loops are drawn in different colors. Dashed lines mark gaps where a route continues on other roads, such as stretches not yet built or signed as interstate. Hover a route to see its name and direction; click it, or pick it in the sidebar, to highlight it.

## Data

The map is built from an OpenInterstate release (`release-2026-07-13-gha-33`), which is not checked in. Put the release in `openinterstate/` so that these files exist:

- `openinterstate/csv/corridors.csv`
- `openinterstate/csv/corridor_edges.csv`

`npm run data` converts them into `public/data/`. It runs automatically before `dev` and `build`, and skips the work when the output is up to date (`node scripts/build-data.mjs --force` rebuilds anyway).

Highway data © OpenStreetMap contributors. Basemap by [OpenFreeMap](https://openfreemap.org).

## Running

Requires Node 20 or later (`.node-version` pins 22 for fnm).

```sh
npm install
npm run dev
```

`npm run build` writes a static site to `dist/`.
