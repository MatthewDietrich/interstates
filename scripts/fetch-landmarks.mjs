// Fetches well-known US landmarks from Wikidata into wikidata/landmarks.json for
// build-data.mjs: national parks and monuments, famous bridges, dams, museums,
// mountains, National Historic Landmarks and the like.
//
// "Well-known" is measured by sitelinks, the number of Wikipedia editions (and
// sister projects) with an article on the place. The best known LIMIT are kept.
//
// Each keeps its English Wikipedia article and its photo, if it has them, with
// the photo's author and license from Wikimedia Commons for its credit line.
//
// Run with `npm run fetch-landmarks`; the result changes only when Wikidata does.
import { mkdirSync, writeFileSync } from 'node:fs';

const OUT = new URL('../wikidata/landmarks.json', import.meta.url);
const SPARQL = 'https://query.wikidata.org/sparql';
const COMMONS = 'https://commons.wikimedia.org/w/api.php';
const USER_AGENT = 'interstate-map build script';
// Photos are shown at this width (px), one of the sizes Commons keeps ready.
const PHOTO_WIDTH = 500;
const LIMIT = 1000;
// Places with fewer sitelinks than this are too obscure to consider at all.
const MIN_SITELINKS = 12;

// Wikidata classes to look in, grouped into the kinds shown in the app. A place
// in several classes takes the first kind listed here.
const KINDS = {
  park: {
    'National Park of the United States': 'Q34918903',
    'national park': 'Q46169',
    'National Monument of the United States': 'Q893775',
    'National Memorial of the United States': 'Q1967454',
    'National Historical Park': 'Q15836337',
  },
  nature: {
    mountain: 'Q8502',
    canyon: 'Q150784',
    waterfall: 'Q34038',
    cave: 'Q35509',
    'natural arch': 'Q954501',
  },
  bridge: {
    bridge: 'Q12280',
    'suspension bridge': 'Q12570',
    'arch bridge': 'Q158438',
    'cable-stayed bridge': 'Q158555',
  },
  dam: { dam: 'Q12323' },
  monument: {
    monument: 'Q4989906',
    memorial: 'Q5003624',
    statue: 'Q179700',
    battlefield: 'Q4895508',
    'archaeological site': 'Q839954',
  },
  building: {
    skyscraper: 'Q11303',
    tower: 'Q12518',
    lighthouse: 'Q39715',
    'architectural landmark': 'Q2319498',
  },
  attraction: {
    museum: 'Q33506',
    'art museum': 'Q207694',
    stadium: 'Q483110',
    'amusement park': 'Q194195',
    'theme park': 'Q2416723',
    zoo: 'Q43501',
    'tourist attraction': 'Q570116',
  },
  // A designation rather than a class: matched on "heritage designation" (P1435).
  historic: { 'National Historic Landmark': 'Q624232' },
};

// Famous places that none of the classes above reach, always kept whatever
// their sitelinks: [Wikidata id, kind, type shown in the app].
const EXTRA = [
  ['Q390306', 'monument', 'historic bell'], // Liberty Bell, classed as a bell
];

// Classes match their subclasses up to two levels down too, so "dam" finds
// Hoover Dam, an arch-gravity dam.
const query = (id, property) => `
SELECT ?item ?label ?coord ?sitelinks WHERE {
  ?item ${property === 'P31' ? 'wdt:P31/wdt:P279?/wdt:P279?' : `wdt:${property}`} wd:${id}; wdt:P17 wd:Q30; wdt:P625 ?coord; wikibase:sitelinks ?sitelinks.
  FILTER(?sitelinks >= ${MIN_SITELINKS})
  ${LABEL}
}`;

// Some items, Hoover Dam among them, keep their name only as a language-neutral
// ("mul") label, so fall back to that when there is no English one.
const LABEL = `OPTIONAL { ?item rdfs:label ?en. FILTER(LANG(?en) = "en") }
  OPTIONAL { ?item rdfs:label ?mul. FILTER(LANG(?mul) = "mul") }
  BIND(COALESCE(?en, ?mul) AS ?label) FILTER(BOUND(?label))`;

const extraQuery = (ids) => `
SELECT ?item ?label ?coord ?sitelinks WHERE {
  VALUES ?item { ${ids.map((id) => `wd:${id}`).join(' ')} }
  ?item wdt:P625 ?coord; wikibase:sitelinks ?sitelinks.
  ${LABEL}
}`;

// Wikidata's query service and Commons are shared and throttle busy clients, so
// go one request at a time and retry when asked to slow down, waiting as long
// as they say if they do.
async function request(name, url, options, attempts = 5) {
  for (let attempt = 1; ; attempt++) {
    const response = await fetch(url, { ...options, headers: { ...options.headers, 'User-Agent': USER_AGENT } });
    if (response.ok) return response.json();
    if (![429, 500, 502, 503, 504].includes(response.status) || attempt === attempts) {
      throw new Error(`${name}: HTTP ${response.status}`);
    }
    const wait = Math.max(Number(response.headers.get('Retry-After')) || 0, attempt * 15);
    console.warn(`${name} busy (HTTP ${response.status}), retrying in ${wait} s…`);
    await new Promise((resolve) => setTimeout(resolve, wait * 1000));
  }
}

const run = async (sparql) =>
  (
    await request('Wikidata', SPARQL, {
      method: 'POST',
      headers: { Accept: 'application/sparql-results+json', 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ query: sparql }),
    })
  ).results.bindings;

const POINT = /^Point\(([-\d.e]+) ([-\d.e]+)\)$/;
const landmarks = new Map();
// Adds the rows not already held and returns how many were new.
function add(rows, kindOf, typeOf) {
  let added = 0;
  for (const row of rows) {
    const qid = row.item.value.split('/').pop();
    const point = POINT.exec(row.coord.value);
    // Some items carry several coordinates; the first is enough.
    if (!point || landmarks.has(qid)) continue;
    landmarks.set(qid, {
      id: qid,
      name: row.label.value,
      kind: kindOf(qid),
      type: typeOf(qid),
      sitelinks: Number(row.sitelinks.value),
      point: [Number(point[1]), Number(point[2])],
    });
    added++;
  }
  return added;
}

const extras = new Map(EXTRA.map(([id, kind, type]) => [id, { kind, type }]));
const extraRows = await run(extraQuery([...extras.keys()]));
add(extraRows, (id) => extras.get(id).kind, (id) => extras.get(id).type);
console.log(`extras: ${extras.size} listed, ${landmarks.size} found`);

for (const [kind, classes] of Object.entries(KINDS)) {
  for (const [className, id] of Object.entries(classes)) {
    await new Promise((resolve) => setTimeout(resolve, 1000));
    const rows = await run(query(id, kind === 'historic' ? 'P1435' : 'P31'));
    const added = add(rows, () => kind, () => className);
    console.log(`${className}: ${rows.length} found, ${added} new`);
  }
}

// The extras are kept whatever their sitelinks; the rest compete for the LIMIT.
const ranked = [...landmarks.values()].sort((a, b) => b.sitelinks - a.sitelinks);
const best = [
  ...ranked.filter((l) => extras.has(l.id)),
  ...ranked.filter((l) => !extras.has(l.id)).slice(0, LIMIT - extras.size),
].sort((a, b) => b.sitelinks - a.sitelinks);

// The English Wikipedia article and photo of each, from Wikidata.
const articleQuery = (ids) => `
SELECT ?item ?article ?image WHERE {
  VALUES ?item { ${ids.map((id) => `wd:${id}`).join(' ')} }
  OPTIONAL { ?article schema:about ?item; schema:isPartOf <https://en.wikipedia.org/>. }
  OPTIONAL { ?item wdt:P18 ?image. }
}`;
const files = new Map(); // Commons file name: the landmarks with that photo
for (let i = 0; i < best.length; i += 200) {
  await new Promise((resolve) => setTimeout(resolve, 1000));
  const batch = best.slice(i, i + 200);
  const byId = new Map(batch.map((l) => [l.id, l]));
  for (const row of await run(articleQuery(batch.map((l) => l.id)))) {
    const landmark = byId.get(row.item.value.split('/').pop());
    if (row.article && !landmark.article) {
      landmark.article = decodeURIComponent(row.article.value.split('/wiki/').pop()).replaceAll('_', ' ');
    }
    // An item can have several photos; the first will do.
    if (row.image && !landmark.photoFile) {
      landmark.photoFile = decodeURIComponent(row.image.value.split('/Special:FilePath/').pop());
      files.set(landmark.photoFile, [...(files.get(landmark.photoFile) ?? []), landmark]);
    }
  }
}

// "<a href=…>Jane Doe</a> (talk)" becomes "Jane Doe (talk)".
const plain = (html) =>
  html
    .replace(/<[^>]*>/g, '')
    .replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&#0?39;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&nbsp;/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

// Each photo's thumbnail, page, author and license, from Commons, 50 at a time.
const names = [...files.keys()];
for (let i = 0; i < names.length; i += 50) {
  const batch = names.slice(i, i + 50);
  const params = new URLSearchParams({
    action: 'query',
    format: 'json',
    formatversion: '2',
    prop: 'imageinfo',
    iiprop: 'url|extmetadata',
    iiextmetadatafilter: 'Artist|LicenseShortName|LicenseUrl',
    iiurlwidth: String(PHOTO_WIDTH),
    titles: batch.map((name) => `File:${name}`).join('|'),
  });
  const { query } = await request('Commons', `${COMMONS}?${params}`, {});
  // Commons tidies some names ("a_b.jpg" to "A b.jpg"): match them back.
  const asked = new Map(batch.map((name) => [`File:${name}`, name]));
  for (const { from, to } of query.normalized ?? []) asked.set(to, asked.get(from));
  for (const page of query.pages) {
    const info = page.imageinfo?.[0];
    const name = asked.get(page.title);
    if (!info?.thumburl || !name) continue;
    const meta = info.extmetadata ?? {};
    const photo = {
      // Without the tracking parameters Commons adds.
      src: info.thumburl.split('?')[0],
      page: info.descriptionurl,
      credit: plain(meta.Artist?.value ?? '').slice(0, 120),
      license: plain(meta.LicenseShortName?.value ?? ''),
      ...(meta.LicenseUrl?.value && { licenseUrl: meta.LicenseUrl.value }),
    };
    for (const landmark of files.get(name)) landmark.photo = photo;
  }
  await new Promise((resolve) => setTimeout(resolve, 2000));
}
for (const landmark of best) delete landmark.photoFile;
console.log(
  `${best.filter((l) => l.article).length} with a Wikipedia article, ${best.filter((l) => l.photo).length} with a photo.`,
);

mkdirSync(new URL('./', OUT), { recursive: true });
writeFileSync(OUT, JSON.stringify({ fetched: new Date().toISOString(), source: 'Wikidata', landmarks: best }));
console.log(`Kept the ${best.length} best known of ${landmarks.size}; fewest sitelinks kept: ${best.at(-1)?.sitelinks}.`);
