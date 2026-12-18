# US Interstate Map

An interactive map of the US interstate highways, built with [Vite](https://vite.dev) and [MapLibre GL JS](https://maplibre.org).

Primary routes and three-digit spurs and loops are drawn in different colors. Interstate shields along each route give its number: the primary routes' from one step in from the national view, and spurs and loops' once zoomed in to a city. Hawaii's read "H-1" as on its signs, and Alaska's unsigned routes have none. The selected route's shields stay in front of place names, and clicking a shield selects its route. Dashed lines mark gaps where a route continues on other roads, such as stretches not yet built or signed as interstate. Hover a route to see its name and direction; click it, or pick it in the sidebar, to highlight it and see where it runs, how long it is and its miles in each state, the other interstates it meets, the metropolitan areas it passes through and the landmarks it passes.

Clicking a landmark zooms to it and shows its photo, credited to its author with its license, and a link to its Wikipedia article.

The interstates a route meets are listed in order along it, each with the town where they meet, or the miles they run together where they share the road, as I-80 and I-90 do across Indiana and Ohio. Click one to zoom to it with the other route highlighted, or click its arrow to switch to the other route at the same spot. Two routes that meet more than once, as I-95 meets Baltimore's I-895 three times, are listed each time.

Lengths are measured from the map data, so they are close to the official figures but not exact: within 2% for most routes, more where the data includes other roads under a route's number. Where a divided highway's two carriageways are drawn separately, they count once. Gaps, where a route continues on other roads, are counted separately.

The search box finds a highway by its number, such as `95`, `I-405` or `405 OR`, or by a place it passes: type three letters or more of a metro area, a town where it meets another interstate or ends, a landmark or a state, such as `Denver`, `Hoover Dam` or `Ohio`. Each route found by a place shows the place beside it, a city before a landmark named after it, and clicking it zooms to that metro area, junction or landmark.

Under the search box, the list can be narrowed to primary routes or spurs and loops, and to the routes through one state, and sorted by number, length or the number of states. Reset clears them.

The selection is kept in the URL, so it can be bookmarked or shared, and the browser's back and forward buttons step through it: `#I-90` for a route, `#I-76-OH-PA-NJ` for one of several routes that share a number, and `#I-90/junction/I-94`, `#I-90/metro/42660` or `#I-11/landmark/Q172822` for a junction with another route (with `.2` and so on for later meetings, as in `#I-95/junction/I-895.2`), a metro area (by Census code) or a landmark (by Wikidata id) on that route.

On phones and other narrow screens the map fills the screen and the sidebar is a sheet over its bottom. Drag its handle between three heights, or tap the handle to raise and lower it: peek shows the search box and the selected route's name; half shows the highway list, or the selected route's details; full shows both. Picking a route lowers the sheet to half, and searching raises it to full. The map keeps the selection in view above the sheet.

The theme button beside Reset switches between light and dark, or Auto, which follows the system setting and switches when it changes. The choice is saved in the browser. The light theme uses OpenFreeMap's Positron basemap and the dark theme its Dark basemap. The colors for each are set in `src/style.css`, the map's included.

## Data

The map is built from an OpenInterstate release (`release-2026-07-13-gha-33`), which is not checked in. Put the release in `openinterstate/` so that these files exist:

- `openinterstate/csv/corridors.csv`
- `openinterstate/csv/corridor_edges.csv`

The release has no interstates in Hawaii or Alaska. `npm run fetch-osm` downloads them from OpenStreetMap (via the Overpass API) into `osm/hawaii-alaska.json`, also not checked in: Hawaii's H-1, H-2, H-3 and H-201, and Alaska's unsigned A-1 to A-4. Without it the map builds without them. Puerto Rico's unsigned interstates (PRI-1 to PRI-3) aren't tagged as interstates in OpenStreetMap, so they're not included.

Landmarks come from Wikidata. `npm run fetch-landmarks` downloads about 1,000 of the best-known US landmarks (national parks and monuments, famous bridges, dams, towers, museums, stadiums, mountains, National Historic Landmarks and more, ranked by how many Wikipedia editions cover them) into `wikidata/landmarks.json`, also not checked in. For each it also saves its English Wikipedia article and the photo Wikidata gives it, with the photo's author and license from Wikimedia Commons. The app shows the photos straight from Commons. A route lists those within 3 miles (5 km) of it, keeping the three best known in each area about 15 miles across. Without the file the map builds without landmarks.

Junctions are worked out from the routes' own lines. The data has each highway's main line but not its ramps, so two routes meet where their lines pass within a few hundred meters of each other, or where one route ends within about 1.2 km (0.75 miles) of another. Meetings closer together than 1.5 km count as one junction. Where two routes stay together for more than 5 km (3 miles), they are listed as running together for that distance. Each junction is named after the town it is in or near, using the same Census places as the route ends, or else its state.

Metro areas come from two US Census Bureau files, also not checked in. Put them in `census/`, unzipping the boundaries:

- [`cb_2023_us_cbsa_5m.zip`](https://www2.census.gov/geo/tiger/GENZ2023/shp/cb_2023_us_cbsa_5m.zip) (metropolitan area boundaries; the build reads its `.shp` and `.dbf`)
- [`cbsa-est2024-alldata.csv`](https://www2.census.gov/programs-surveys/popest/datasets/2020-2024/metro/totals/cbsa-est2024-alldata.csv) (2024 population estimates)

Without them the map still builds, with no metro areas.

The towns and cities at each route's ends come from a third Census file, also in `census/`, unzipped: [`cb_2023_us_place_500k.zip`](https://www2.census.gov/geo/tiger/GENZ2023/shp/cb_2023_us_place_500k.zip) (boundaries of cities, towns and census-designated places; the build reads its `.shp` and `.dbf`). An end outside every place is described as near the closest one within 25 km (16 miles), or else by its state. Loops have no ends. Without the file the map builds without ends.

`npm run data` converts them into `public/data/`. It runs automatically before `dev` and `build`, and skips the work when the output is up to date (`node scripts/build-data.mjs --force` rebuilds anyway).

Highway data © OpenStreetMap contributors. Metro areas and places: US Census Bureau. Landmarks: Wikidata, with photos from Wikimedia Commons, each credited in the app. Basemap by [OpenFreeMap](https://openfreemap.org).

## Running

Requires Node 20 or later (`.node-version` pins 22 for fnm).

```sh
npm install
npm run dev
```

`npm run build` writes a static site to `dist/`.

## Deploying

`.github/workflows/deploy.yml` builds the site and uploads it to S3 on every
push to `main`, and can be run by hand from the Actions tab. The source data
isn't in git, so the workflow downloads it from S3 before building.
`scripts/deploy.sh` does the upload and can also be run locally after
`npm run build`.

One-time setup in AWS:

1. **Site bucket**, served through CloudFront (or S3 static website hosting).
2. **Source data**, copied to S3 with the same folder layout as here. Only the
   files the build reads are needed:

   ```sh
   aws s3 sync . s3://SOURCE-BUCKET/interstate-source --exclude "*" \
     --include "openinterstate/csv/corridors.csv" \
     --include "openinterstate/csv/corridor_edges.csv" \
     --include "census/cb_2023_us_cbsa_5m.*" \
     --include "census/cbsa-est2024-alldata.csv" \
     --include "census/cb_2023_us_place_500k.*" \
     --include "osm/*" --include "wikidata/*"
   ```

   Run it again after `npm run fetch-osm` or `npm run fetch-landmarks`, or a
   new OpenInterstate release, to deploy the new data.
3. **GitHub sign-in**: add `token.actions.githubusercontent.com` as an IAM
   OIDC identity provider (audience `sts.amazonaws.com`), then a role that
   trusts it for this repository's `main` branch only:

   ```json
   "Condition": {
     "StringEquals": {
       "token.actions.githubusercontent.com:aud": "sts.amazonaws.com",
       "token.actions.githubusercontent.com:sub": "repo:MatthewDietrich/interstates:ref:refs/heads/main"
     }
   }
   ```

   Running the workflow by hand from another branch will be refused.
   The role needs:
   - `s3:ListBucket` and `s3:GetObject` on the source data;
   - `s3:ListBucket`, `s3:PutObject` and `s3:DeleteObject` on the site bucket;
   - `cloudfront:CreateInvalidation` on the distribution, if there is one.

Then set these repository variables (Settings → Secrets and variables →
Actions → Variables; none of them is secret):

| Variable | Example |
| --- | --- |
| `AWS_ROLE_ARN` | `arn:aws:iam::123456789012:role/interstate-deploy` |
| `AWS_REGION` | `us-east-1` |
| `SITE_BUCKET` | `interstate-site` |
| `SOURCE_DATA_URI` | `s3://SOURCE-BUCKET/interstate-source` |
| `CLOUDFRONT_DISTRIBUTION_ID` | `E1ABCDEF2GHIJ` (optional) |

Without `CLOUDFRONT_DISTRIBUTION_ID` the deploy skips the CloudFront
invalidation. The data files and `index.html` are sent with `no-cache`, so
CloudFront revalidates them anyway; the invalidation just makes the new
version show up at once.
