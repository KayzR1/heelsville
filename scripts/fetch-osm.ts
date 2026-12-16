/**
 * One-time OSM fetch for Heelsville.
 *
 *   npm run fetch-osm              # uses cached raw download if present
 *   npm run fetch-osm -- --refresh # re-download from OSM
 *
 * Tries Overpass first; if every mirror fails, falls back to the main OSM API
 * (`/api/0.6/map.json`) split into tiles. Both produce the same "raw" shape
 * (nodes + ways + relations), cached in .cache/osm-raw.json, which is then
 * transformed into public/data/campus.json by osm-to-campus.ts.
 *
 * Map data © OpenStreetMap contributors, ODbL.
 */
import { mkdirSync, existsSync, readFileSync, writeFileSync, statSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { BBOX, buildCampus, localBounds, unproject, type RawOsm, type RawElement } from './osm-to-campus.ts';
import { buildTerrain } from './terrain.ts';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const CACHE = join(ROOT, '.cache', 'osm-raw.json');
const OUT = join(ROOT, 'public', 'data', 'campus.json');
const TERRAIN_OUT = join(ROOT, 'public', 'data', 'terrain.bin');
const OVERTURE = join(ROOT, 'scripts', 'data', 'overture-heights.json');
const STORIES = join(ROOT, 'scripts', 'data', 'building-stories.json');
const TERRAIN_RES = 6; // meters between elevation samples (source data is ~10 m)
const UA = 'heelsville-campus-sim/1.0 (one-time data fetch)';

const OVERPASS_MIRRORS = [
  'https://overpass-api.de/api/interpreter',
  'https://overpass.kumi.systems/api/interpreter',
  'https://maps.mail.ru/osm/tools/overpass/api/interpreter',
];

export const OVERPASS_QUERY = `
[out:json][timeout:120][bbox:${BBOX.s},${BBOX.w},${BBOX.n},${BBOX.e}];
(
  way["building"];
  relation["building"]["type"="multipolygon"];
  way["highway"~"^(footway|path|pedestrian|steps|cycleway|service|living_street|residential|tertiary|secondary|primary|unclassified|track)$"];
  way["leisure"~"^(park|pitch|garden|stadium|track)$"];
  way["landuse"~"^(grass|recreation_ground|forest|meadow|village_green|cemetery)$"];
  way["natural"~"^(wood|scrub|grassland|water|tree_row)$"];
  way["amenity"~"^(parking|fountain)$"];
  relation["landuse"~"^(grass|recreation_ground|forest)$"];
  relation["leisure"~"^(park|stadium)$"];
  node["natural"="tree"];
  nwr["name"~"Old Well|South Building|Old East|Old West|Wilson|Bell Tower|Kenan|Smith Center|Pit|Davis Library|Planetarium|Davie Poplar|Columbia|Franklin",i];
  way["area:highway"];
  nwr["shop"]["name"];
  nwr["amenity"~"^(restaurant|cafe|bar|pub|fast_food|ice_cream|cinema|theatre|pharmacy|bank|place_of_worship)$"]["name"];
);
out body;
>;
out skel qt;
`;

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function tryOverpass(): Promise<RawOsm | null> {
  for (const url of OVERPASS_MIRRORS) {
    for (let attempt = 1; attempt <= 2; attempt++) {
      try {
        console.log(`[overpass] ${url} (attempt ${attempt})`);
        const res = await fetch(url, {
          method: 'POST',
          headers: { 'Content-Type': 'application/x-www-form-urlencoded', 'User-Agent': UA },
          body: 'data=' + encodeURIComponent(OVERPASS_QUERY),
          signal: AbortSignal.timeout(150_000),
        });
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const json = (await res.json()) as { elements: RawElement[] };
        if (!json.elements?.length) throw new Error('empty result');
        return { source: url, elements: json.elements };
      } catch (err) {
        console.warn(`[overpass]   failed: ${(err as Error).message}`);
        await sleep(2000 * attempt);
      }
    }
  }
  return null;
}

async function fetchTile(s: number, w: number, n: number, e: number): Promise<RawElement[]> {
  const url = `https://api.openstreetmap.org/api/0.6/map.json?bbox=${w},${s},${e},${n}`;
  for (let attempt = 1; attempt <= 4; attempt++) {
    try {
      const res = await fetch(url, { headers: { 'User-Agent': UA }, signal: AbortSignal.timeout(120_000) });
      if (res.status === 400) {
        // too many nodes: split further
        const body = await res.text();
        throw Object.assign(new Error('split:' + body.slice(0, 120)), { split: true });
      }
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const json = (await res.json()) as { elements: RawElement[] };
      return json.elements;
    } catch (err) {
      if ((err as { split?: boolean }).split) {
        const mLat = (s + n) / 2, mLon = (w + e) / 2;
        const parts = await Promise.all([
          fetchTile(s, w, mLat, mLon), fetchTile(s, mLon, mLat, e),
          fetchTile(mLat, w, n, mLon), fetchTile(mLat, mLon, n, e),
        ]);
        return parts.flat();
      }
      console.warn(`[osm-api]   tile failed (${(err as Error).message}), retrying`);
      await sleep(1500 * attempt);
    }
  }
  throw new Error(`OSM API tile failed after retries: ${url}`);
}

async function fetchOsmApi(): Promise<RawOsm> {
  const N = 4;
  const dLat = (BBOX.n - BBOX.s) / N, dLon = (BBOX.e - BBOX.w) / N;
  const byKey = new Map<string, RawElement>();
  for (let i = 0; i < N; i++) {
    for (let j = 0; j < N; j++) {
      const s = BBOX.s + i * dLat, w = BBOX.w + j * dLon;
      process.stdout.write(`[osm-api] tile ${i * N + j + 1}/${N * N}\r`);
      const els = await fetchTile(s, w, s + dLat, w + dLon);
      for (const el of els) byKey.set(`${el.type}/${el.id}`, el);
      await sleep(300); // be polite
    }
  }
  console.log(`\n[osm-api] merged ${byKey.size} unique elements`);
  return { source: 'https://api.openstreetmap.org/api/0.6/map.json (tiled)', elements: [...byKey.values()] };
}

async function main() {
  const refresh = process.argv.includes('--refresh');
  let raw: RawOsm;
  if (!refresh && existsSync(CACHE)) {
    console.log(`Using cached raw OSM: ${CACHE} (pass --refresh to re-download)`);
    raw = JSON.parse(readFileSync(CACHE, 'utf8'));
  } else {
    raw = (await tryOverpass()) ?? (console.warn('All Overpass mirrors failed → OSM API fallback'), await fetchOsmApi());
    mkdirSync(dirname(CACHE), { recursive: true });
    writeFileSync(CACHE, JSON.stringify(raw));
  }
  console.log(`Source: ${raw.source}  (${raw.elements.length} elements)`);

  const overture = existsSync(OVERTURE) ? JSON.parse(readFileSync(OVERTURE, 'utf8')) : {};
  if (!existsSync(OVERTURE)) console.warn('No scripts/data/overture-heights.json (optional: python3 scripts/fetch-overture-heights.py)');
  const stories = existsSync(STORIES) ? JSON.parse(readFileSync(STORIES, 'utf8')) : {};
  const { campus, report } = buildCampus(raw, overture, stories);
  console.log(report);

  console.log('Terrain: sampling AWS Terrarium elevation tiles…');
  campus.meta.terrain = await buildTerrain({
    cacheDir: join(ROOT, '.cache', 'terrain'), outFile: TERRAIN_OUT, bbox: BBOX, unproject,
    ...localBounds(), res: TERRAIN_RES,
  });
  const tm = campus.meta.terrain;
  console.log(`Terrain: ${tm.nx}×${tm.nz} @ ${tm.res} m, elevation ${tm.min}–${tm.max} m (relief ${(tm.max - tm.min).toFixed(1)} m)`);
  mkdirSync(dirname(OUT), { recursive: true });
  writeFileSync(OUT, JSON.stringify(campus));
  console.log(`Wrote ${OUT}  (${(statSync(OUT).size / 1024).toFixed(0)} KB)`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
