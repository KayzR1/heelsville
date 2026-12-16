/**
 * Bake UNC-Chapel Hill's own campus GIS into game data.
 *
 *   npm run fetch-unc              # uses cached downloads in .cache/unc if present
 *   npm run fetch-unc -- --refresh # re-download
 *
 * Source: UNC Facilities GIS (gismaps.unc.edu ArcGIS REST services):
 *   - Simple_Planimetrics: surveyed sidewalks, steps, ramps, curbs, gutters,
 *     roads, parking lots and driveways (with surface material); walls,
 *     patios, decks; fences; crosswalk and parking stripes
 *   - PublicLights: every campus light pole
 *   - Features/Benches: memorial benches
 *   - UNCOpenData: tree inventory (species, height, canopy) and building
 *     footprints with floor counts
 *
 * Outputs:
 *   public/data/unc.bin   polygons + lines (int16 decimeters, local frame)
 *   public/data/unc.json  points (lights, benches, trees), building floors
 *                         keyed by OSM id, coverage grid
 *
 * Run after `npm run fetch-osm` (building floors are matched to campus.json).
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { BBOX, localBounds, project } from './osm-to-campus.ts';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const CACHE = join(ROOT, '.cache', 'unc');
const OUT_BIN = join(ROOT, 'public', 'data', 'unc.bin');
const OUT_JSON = join(ROOT, 'public', 'data', 'unc.json');
const CAMPUS = join(ROOT, 'public', 'data', 'campus.json');
const SERVER = 'https://gismaps.unc.edu/arcgis/rest/services';
const refresh = process.argv.includes('--refresh');

type Geo = { type: string; coordinates: any } | null;
interface Feature { geometry: Geo; properties: Record<string, any> }

// ------------------------------------------------------------------ download

async function layer(path: string, name: string, fields: string): Promise<Feature[]> {
  const file = join(CACHE, `${name}.geojson`);
  if (!refresh && existsSync(file)) return JSON.parse(readFileSync(file, 'utf8')).features;
  const out: Feature[] = [];
  for (let off = 0; ; off += 1000) {
    const q = new URLSearchParams({
      where: '1=1', outFields: fields, outSR: '4326', f: 'geojson',
      resultOffset: String(off), resultRecordCount: '1000', orderByFields: 'OBJECTID',
      geometry: `${BBOX.w},${BBOX.s},${BBOX.e},${BBOX.n}`, geometryType: 'esriGeometryEnvelope',
      inSR: '4326', spatialRel: 'esriSpatialRelIntersects',
    });
    let page: { features?: Feature[]; error?: unknown } | null = null;
    for (let a = 0; a < 5 && !page; a++) {
      try {
        const res = await fetch(`${SERVER}/${path}/query?${q}`, { signal: AbortSignal.timeout(180_000) });
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        page = await res.json();
      } catch (e) {
        console.warn(`  retry ${name} @${off}: ${(e as Error).message}`);
        await new Promise((r) => setTimeout(r, 4000));
      }
    }
    if (!page || page.error) throw new Error(`failed to download ${name}: ${JSON.stringify(page?.error)}`);
    out.push(...(page.features ?? []));
    process.stdout.write(`\r  ${name}: ${out.length}`);
    if ((page.features ?? []).length < 1000) break;
  }
  process.stdout.write('\n');
  mkdirSync(CACHE, { recursive: true });
  writeFileSync(file, JSON.stringify({ type: 'FeatureCollection', features: out }));
  return out;
}

// ------------------------------------------------------------------ geometry

type Pt = [number, number];
const P = (c: number[]): Pt => project(c[1], c[0]);

function dp(pts: Pt[], tol: number): Pt[] {
  if (pts.length < 3) return pts;
  const keep = new Uint8Array(pts.length);
  keep[0] = keep[pts.length - 1] = 1;
  const stack: [number, number][] = [[0, pts.length - 1]];
  while (stack.length) {
    const [a, b] = stack.pop()!;
    const [ax, az] = pts[a], [bx, bz] = pts[b];
    const dx = bx - ax, dz = bz - az, l = Math.hypot(dx, dz) || 1e-9;
    let worst = -1, wd = tol;
    for (let i = a + 1; i < b; i++) {
      const d = Math.abs((pts[i][0] - ax) * dz - (pts[i][1] - az) * dx) / l;
      if (d > wd) { wd = d; worst = i; }
    }
    if (worst > 0) { keep[worst] = 1; stack.push([a, worst], [worst, b]); }
  }
  return pts.filter((_, i) => keep[i]);
}

function ringArea(r: Pt[]) {
  let s = 0;
  for (let i = 0, j = r.length - 1; i < r.length; j = i++) s += r[j][0] * r[i][1] - r[i][0] * r[j][1];
  return s / 2;
}

/** GeoJSON (Multi)Polygon -> list of polygons, each a list of simplified rings (outer first) */
function polygons(g: Geo, tol: number): Pt[][][] {
  if (!g) return [];
  const polys: number[][][][] = g.type === 'Polygon' ? [g.coordinates] : g.type === 'MultiPolygon' ? g.coordinates : [];
  const out: Pt[][][] = [];
  for (const poly of polys) {
    const rings: Pt[][] = [];
    for (const [k, ring] of poly.entries()) {
      let r = ring.map(P);
      if (r.length > 1 && r[0][0] === r[r.length - 1][0] && r[0][1] === r[r.length - 1][1]) r.pop();
      // simplify as two open chains split at the vertex farthest from the first
      if (r.length > 4) {
        let far = 1, fd = 0;
        for (let i = 1; i < r.length; i++) {
          const d = Math.hypot(r[i][0] - r[0][0], r[i][1] - r[0][1]);
          if (d > fd) { fd = d; far = i; }
        }
        const a = dp(r.slice(0, far + 1), tol), b = dp([...r.slice(far), r[0]], tol);
        r = [...a, ...b.slice(1, -1)];
      }
      if (r.length < 3 || Math.abs(ringArea(r)) < 0.04) { if (k === 0) break; continue; }
      rings.push(r);
    }
    if (rings.length) out.push(rings);
  }
  return out;
}

function lines(g: Geo, tol: number): Pt[][] {
  if (!g) return [];
  const ls: number[][][] = g.type === 'LineString' ? [g.coordinates] : g.type === 'MultiLineString' ? g.coordinates : [];
  return ls.map((l) => dp(l.map(P), tol)).filter((l) => l.length >= 2);
}

// ------------------------------------------------------------------ codes (shared with src/world/uncTypes.ts)

const TRANSPORT: Record<string, number> = {
  ROAD: 1, PARKING_LOT: 2, DRIVEWAY: 3, GUTTER: 4, CURB: 5, SIDEWALK: 6, WHEELCHAIR_RAMP: 7, STEPS: 8, BRIDGE: 9,
};
const STRUCTURE: Record<string, number> = {
  RETAINING_WALL: 20, ORNAM_WALL: 21, PATIO: 22, DECK: 23, PADS: 24, SLAB: 24, PLATFORM: 24, HEADWALL: 25,
  FOUNTAIN: 26, RIPRAP: 27, SHED: 28, CANOPY: 29, ARBOR: 30, BUS_SHELTER: 31, PAVILION: 31,
};
const SURFACE: Record<string, number> = { CONCRETE: 1, BRICK: 2, ASPHALT: 3, STONE: 4, GRAVEL: 5, CH_GRAVEL: 5, PERV_PVMNT: 6 };
const LINE: Record<string, number> = { FENCE: 40, GUARDRAIL: 41, CROSSWALK: 50, PARKING_LINES: 51, TRAIL: 52 };

/** light styles the renderer models: 1 acorn (walkway post top), 2 old standard (globe), 3 cobra head, 4 shoebox, 5 other/modern post, 6 athletics */
const LIGHT_STYLE: Record<string, number> = {
  ACORN: 1, 'TOWN & COUNTRY': 1, 'OLD STANDARD': 2, ORBIT: 2, STYLEKING: 2, 'COBRA HEAD': 3, 'OPEN FACE': 3, TURNPIKE: 3,
  SHOEBOX: 4, PERSPECT: 4, 'DUAL TOP POLE': 4, OTHER: 5, ATHLETICS: 6,
};

/** tree archetypes the renderer models */
function treeKind(name: string, type: string): number {
  const n = name.toLowerCase();
  if (/magnolia/.test(n)) return 4;
  if (/pine/.test(n)) return 2;
  if (/cedar|cryptomeria|holly|spruce|fir\b|hemlock|cypress|arborvitae|juniper|leyland|yew/.test(n)) return 3;
  if (/myrtle|dogwood|cherry|redbud|pear|japanese maple|plum|serviceberry|crab|witch|fringe|vitex|styrax|snowbell|magnolia, saucer|okame|yoshino/.test(n)) return 5;
  if (/poplar|tulip|sweetgum|ginkgo|cypress, bald|metasequoia/.test(n)) return 1;
  if (n.trim()) return 0;
  return type === 'E' ? 3 : 0;
}

// ------------------------------------------------------------------ main

async function main() {
  console.log('Downloading UNC GIS layers (cached in .cache/unc)…');
  const transport = await layer('Simple_Planimetrics/MapServer/3', 'transport', 'TRANSPO_TYPE,SURFACE_,PAVEMENT');
  const structures = await layer('Simple_Planimetrics/MapServer/4', 'structures', 'STRCT_TYPE');
  const structLines = await layer('Simple_Planimetrics/MapServer/1', 'structlines', 'TYPE');
  const transLines = await layer('Simple_Planimetrics/MapServer/0', 'translines', 'TRANSPO_TYPE');
  const lights = await layer('PublicLights/MapServer/0', 'lights2', 'OBJECTID,SUBTYPECODE,STYLEDESC,POLECOLOR,MOUNTHEIGHT,ARMLENGTH,LUMINARIES,DATEREMOVED');
  const benches = await layer('Features/MapServer/12', 'benches', 'GIFT_TYPE');
  const trees = await layer('UNCOpenData/UNCOpenData/MapServer/1', 'trees', '*');
  const footprints = await layer('UNCOpenData/UNCOpenData/MapServer/3', 'buildings', '*');

  const { xmin, zmin, xmax, zmax } = localBounds();
  const inBounds = (r: Pt[]) => r.some(([x, z]) => x > xmin - 50 && x < xmax + 50 && z > zmin - 50 && z < zmax + 50);

  // --- polygons ---
  const polys: { kind: number; surf: number; rings: Pt[][] }[] = [];
  const kindCount: Record<number, number> = {};
  for (const f of transport) {
    const kind = TRANSPORT[f.properties.TRANSPO_TYPE];
    if (!kind) continue;
    const surf = SURFACE[f.properties.SURFACE_?.trim()] ?? 0;
    for (const rings of polygons(f.geometry, 0.08)) if (inBounds(rings[0])) { polys.push({ kind, surf, rings }); kindCount[kind] = (kindCount[kind] ?? 0) + 1; }
  }
  for (const f of structures) {
    const kind = STRUCTURE[f.properties.STRCT_TYPE];
    if (!kind) continue;
    for (const rings of polygons(f.geometry, 0.06)) if (inBounds(rings[0])) { polys.push({ kind, surf: 0, rings }); kindCount[kind] = (kindCount[kind] ?? 0) + 1; }
  }
  // --- lines ---
  const lns: { kind: number; pts: Pt[] }[] = [];
  for (const f of [...structLines, ...transLines]) {
    const kind = LINE[f.properties.TYPE ?? f.properties.TRANSPO_TYPE];
    if (!kind) continue;
    for (const l of lines(f.geometry, 0.08)) if (inBounds(l)) { lns.push({ kind, pts: l }); kindCount[kind] = (kindCount[kind] ?? 0) + 1; }
  }

  // --- binary: header, polygons, lines (coordinates in int16 decimeters) ---
  let size = 12;
  for (const p of polys) size += 3 + p.rings.length * 2 + p.rings.reduce((s, r) => s + r.length * 4, 0);
  for (const l of lns) size += 3 + l.pts.length * 4;
  const buf = Buffer.alloc(size);
  let o = 0;
  const dm = (v: number) => Math.max(-32767, Math.min(32767, Math.round(v * 10)));
  // first point absolute, then deltas (compresses far better); deltas are bounded by int16
  const writePts = (pts: Pt[], at: number) => {
    let px = 0, pz = 0;
    for (const [x, z] of pts) {
      const qx = dm(x), qz = dm(z);
      buf.writeInt16LE(qx - px, at); buf.writeInt16LE(qz - pz, at + 2); at += 4;
      px = qx; pz = qz;
    }
    return at;
  };
  buf.write('UNC2', o); o += 4;
  buf.writeUInt32LE(polys.length, o); o += 4;
  buf.writeUInt32LE(lns.length, o); o += 4;
  for (const p of polys) {
    buf.writeUInt8(p.kind, o++); buf.writeUInt8(p.surf, o++); buf.writeUInt8(p.rings.length, o++);
    for (const r of p.rings) { buf.writeUInt16LE(r.length, o); o += 2; }
    for (const r of p.rings) o = writePts(r, o);
  }
  for (const l of lns) {
    buf.writeUInt8(l.kind, o++); buf.writeUInt16LE(l.pts.length, o); o += 2;
    o = writePts(l.pts, o);
  }
  writeFileSync(OUT_BIN, buf);

  // --- points ---
  const r1 = (v: number) => Math.round(v * 10) / 10;
  const pt = (f: Feature) => (f.geometry?.type === 'Point' ? P(f.geometry.coordinates) : null);
  // [x, z, style, mount height m, pole color, luminaires]
  const styleCount: Record<string, number> = {};
  const lightPts = lights.map((f) => {
    const p = pt(f), a = f.properties;
    if (!p || a.DATEREMOVED) return null;
    const style = LIGHT_STYLE[String(a.STYLEDESC ?? '').trim()] ?? (a.SUBTYPECODE === 2 ? 1 : a.SUBTYPECODE === 3 ? 6 : 3);
    styleCount[a.STYLEDESC ?? '?'] = (styleCount[a.STYLEDESC ?? '?'] ?? 0) + 1;
    const mh = Number(a.MOUNTHEIGHT) > 0 ? Number(a.MOUNTHEIGHT) * 0.3048 : [0, 3.8, 3.8, 9, 7.5, 6, 18][style];
    const color = { Green: 1, Black: 0, Brown: 2, White: 3, Bronz: 2 }[String(a.POLECOLOR ?? '').trim() as 'Green'] ?? 0;
    return [r1(p[0]), r1(p[1]), style, r1(Math.min(30, Math.max(2.5, mh))), color, Math.max(1, Math.min(4, Number(a.LUMINARIES) || 1))];
  }).filter(Boolean);
  const benchPts = benches.map((f) => { const p = pt(f); return p && [r1(p[0]), r1(p[1])]; }).filter(Boolean);
  const treeKinds = [0, 0, 0, 0, 0, 0];
  const treePts = trees.map((f) => {
    const p = pt(f), a = f.properties;
    if (!p || a.DATEREMOVED) return null;
    const kind = treeKind(a.COMMONNAME ?? '', a.TYPE ?? '');
    treeKinds[kind]++;
    // HEIGHT is feet; CANOPY scales with height (≈ canopy radius in feet)
    const h = Math.max(3, (a.HEIGHT || 25) * 0.3048);
    const canopy = Math.max(1.5, (a.CANOPY || h / 0.3048 / 4) * 0.3048 * 2);
    return [r1(p[0]), r1(p[1]), kind, r1(h), r1(canopy), a.HISTORIC ? 1 : 0];
  }).filter(Boolean);

  // --- building floors, matched onto OSM buildings in campus.json ---
  const floors: Record<string, number> = {};
  const uncNames: Record<string, string> = {};
  const years: Record<string, number> = {};
  // exact footprints of the stadiums (Kenan's two crescent grandstands etc.), keyed by UNC name
  const stadiums: Record<string, number[][]> = {};
  for (const f of footprints) {
    const name = String(f.properties.BUILDINGNAME ?? '');
    if (!/Stadium$/.test(name.trim())) continue;
    for (const rings of polygons(f.geometry, 0.3)) (stadiums[name.trim()] ??= []).push(rings[0].flatMap(([x, z]) => [r1(x), r1(z)]));
  }
  if (existsSync(CAMPUS)) {
    const campus = JSON.parse(readFileSync(CAMPUS, 'utf8')) as { buildings: { id: string; p: number[] }[] };
    const fps = footprints.flatMap((f) => polygons(f.geometry, 0.2).map((rings) => ({ ring: rings[0], a: f.properties })));
    const pip = (x: number, z: number, r: Pt[]) => {
      let ins = false;
      for (let i = 0, j = r.length - 1; i < r.length; j = i++) {
        if (r[i][1] > z !== r[j][1] > z && x < ((r[j][0] - r[i][0]) * (z - r[i][1])) / (r[j][1] - r[i][1]) + r[i][0]) ins = !ins;
      }
      return ins;
    };
    for (const b of campus.buildings) {
      const n = b.p.length / 2;
      let cx = 0, cz = 0;
      for (let i = 0; i < b.p.length; i += 2) { cx += b.p[i] / n; cz += b.p[i + 1] / n; }
      const ring: Pt[] = [];
      for (let i = 0; i < b.p.length; i += 2) ring.push([b.p[i], b.p[i + 1]]);
      const hit = fps.find((f) => pip(cx, cz, f.ring)) ?? fps.find((f) => {
        let fx = 0, fz = 0;
        for (const [x, z] of f.ring) { fx += x / f.ring.length; fz += z / f.ring.length; }
        return pip(fx, fz, ring);
      });
      if (hit && hit.a.FLOORS > 0) {
        floors[b.id] = hit.a.FLOORS;
        if (hit.a.BUILDINGNAME) uncNames[b.id] = String(hit.a.BUILDINGNAME).trim();
        if (hit.a.YEARBUILT > 1700) years[b.id] = hit.a.YEARBUILT;
      }
    }
  } else {
    console.warn('campus.json not found: run `npm run fetch-osm` first to match building floors');
  }

  // --- coverage grid: where UNC planimetrics exist (elsewhere the game falls back to OSM) ---
  const CELL = 32;
  const nx = Math.ceil((xmax - xmin) / CELL), nz = Math.ceil((zmax - zmin) / CELL);
  let grid = new Uint8Array(nx * nz);
  const mark = (x: number, z: number) => {
    const i = Math.floor((x - xmin) / CELL), j = Math.floor((z - zmin) / CELL);
    if (i >= 0 && j >= 0 && i < nx && j < nz) grid[j * nx + i] = 1;
  };
  for (const p of polys) if (p.kind < 20) for (const [x, z] of p.rings[0]) mark(x, z);
  const morph = (src: Uint8Array, r: number, dilate: boolean) => {
    const out = new Uint8Array(src.length);
    for (let j = 0; j < nz; j++) for (let i = 0; i < nx; i++) {
      let v = dilate ? 0 : 1;
      for (let dj = -r; dj <= r; dj++) for (let di = -r; di <= r; di++) {
        const ii = i + di, jj = j + dj;
        const s = ii < 0 || jj < 0 || ii >= nx || jj >= nz ? 0 : src[jj * nx + ii];
        if (dilate && s) v = 1;
        if (!dilate && !s) v = 0;
      }
      out[j * nx + i] = v;
    }
    return out;
  };
  grid = morph(morph(grid, 3, true), 2, false); // closing: fills lawns between mapped paths

  const json = {
    source: 'UNC-Chapel Hill Facilities GIS (gismaps.unc.edu)',
    fetched: new Date().toISOString().slice(0, 10),
    lights: lightPts,
    benches: benchPts,
    trees: treePts,
    floors,
    names: uncNames,
    years,
    stadiums,
    coverage: { x0: xmin, z0: zmin, cell: CELL, nx, nz, bits: Array.from(grid).join('') },
  };
  writeFileSync(OUT_JSON, JSON.stringify(json));

  console.log(`polygons ${polys.length}, lines ${lns.length} -> unc.bin ${(buf.length / 1024).toFixed(0)} KB`);
  console.log('  by kind', kindCount);
  console.log('light styles', styleCount);
  console.log(`lights ${lightPts.length}, benches ${benchPts.length}, trees ${treePts.length} (kinds ${treeKinds.join('/')}), floors matched ${Object.keys(floors).length}`);
  console.log(`unc.json ${(JSON.stringify(json).length / 1024).toFixed(0)} KB; coverage ${grid.reduce((s, v) => s + v, 0)}/${grid.length} cells`);
}

main().catch((e) => { console.error(e); process.exit(1); });
