# US Interstate Map

An interactive map of the US interstate highways, built with [Vite](https://vite.dev) and [MapLibre GL JS](https://maplibre.org).

Primary routes and three-digit spurs and loops are drawn in different colors. Dashed lines mark gaps where a route continues on other roads, such as stretches not yet built or signed as interstate. Hover a route to see its name and direction; click it, or pick it in the sidebar, to highlight it and list the metropolitan areas it passes through and the landmarks it passes.

## Data

The map is built from an OpenInterstate release (`release-2026-07-13-gha-33`), which is not checked in. Put the release in `openinterstate/` so that these files exist:

- `openinterstate/csv/corridors.csv`
- `openinterstate/csv/corridor_edges.csv`

The release has no interstates in Hawaii or Alaska. `npm run fetch-osm` downloads them from OpenStreetMap (via the Overpass API) into `osm/hawaii-alaska.json`, also not checked in: Hawaii's H-1, H-2, H-3 and H-201, and Alaska's unsigned A-1 to A-4. Without it the map builds without them. Puerto Rico's unsigned interstates (PRI-1 to PRI-3) aren't tagged as interstates in OpenStreetMap, so they're not included.

Landmarks come from Wikidata. `npm run fetch-landmarks` downloads about 1,000 of the best-known US landmarks (national parks and monuments, famous bridges, dams, towers, museums, stadiums, mountains, National Historic Landmarks and more, ranked by how many Wikipedia editions cover them) into `wikidata/landmarks.json`, also not checked in. A route lists those within 3 miles (5 km) of it, keeping the three best known in each area about 15 miles across. Without the file the map builds without landmarks.

Metro areas come from two US Census Bureau files, also not checked in. Put them in `census/`, unzipping the boundaries:

- [`cb_2023_us_cbsa_5m.zip`](https://www2.census.gov/geo/tiger/GENZ2023/shp/cb_2023_us_cbsa_5m.zip) (metropolitan area boundaries; the build reads its `.shp` and `.dbf`)
- [`cbsa-est2024-alldata.csv`](https://www2.census.gov/programs-surveys/popest/datasets/2020-2024/metro/totals/cbsa-est2024-alldata.csv) (2024 population estimates)

Without them the map still builds, with no metro areas.

`npm run data` converts them into `public/data/`. It runs automatically before `dev` and `build`, and skips the work when the output is up to date (`node scripts/build-data.mjs --force` rebuilds anyway).

Highway data © OpenStreetMap contributors. Metro areas: US Census Bureau. Landmarks: Wikidata. Basemap by [OpenFreeMap](https://openfreemap.org).

## Running

Requires Node 20 or later (`.node-version` pins 22 for fnm).

```sh
npm install
npm run dev
```

`npm run build` writes a static site to `dist/`.
