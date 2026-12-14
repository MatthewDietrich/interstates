// Fetches well-known US landmarks from Wikidata into wikidata/landmarks.json for
// build-data.mjs: national parks and monuments, famous bridges, dams, museums,
// mountains, National Historic Landmarks and the like.
//
// "Well-known" is measured by sitelinks, the number of Wikipedia editions (and
// sister projects) with an article on the place. The best known LIMIT are kept.
//
// Run with `npm run fetch-landmarks`; the result changes only when Wikidata does.
import { mkdirSync, writeFileSync } from 'node:fs';

const OUT = new URL('../wikidata/landmarks.json', import.meta.url);
const SPARQL = 'https://query.wikidata.org/sparql';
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

// The query service is shared and throttles busy clients, so go one query at a
// time and retry when it asks us to slow down.
async function run(sparql, attempts = 4) {
  for (let attempt = 1; ; attempt++) {
    const response = await fetch(SPARQL, {
      method: 'POST',
      headers: {
        Accept: 'application/sparql-results+json',
        'Content-Type': 'application/x-www-form-urlencoded',
        'User-Agent': 'interstate-map build script',
      },
      body: new URLSearchParams({ query: sparql }),
    });
    if (response.ok) return (await response.json()).results.bindings;
    if (![429, 500, 502, 503, 504].includes(response.status) || attempt === attempts) {
      throw new Error(`Wikidata: HTTP ${response.status}`);
    }
    console.warn(`Wikidata busy (HTTP ${response.status}), retrying…`);
    await new Promise((resolve) => setTimeout(resolve, attempt * 15_000));
  }
}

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
mkdirSync(new URL('./', OUT), { recursive: true });
writeFileSync(OUT, JSON.stringify({ fetched: new Date().toISOString(), source: 'Wikidata', landmarks: best }));
console.log(`Kept the ${best.length} best known of ${landmarks.size}; fewest sitelinks kept: ${best.at(-1)?.sitelinks}.`);
