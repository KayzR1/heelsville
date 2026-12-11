/**
 * Pure transform: raw OSM elements (nodes/ways/relations, as returned by
 * Overpass `out body; >; out skel` or the OSM API map call) -> campus.json.
 */
import type {
  AreaKind, Campus, CampusArea, CampusBuilding, CampusPoi, CampusRoad, Flat, NamedFeature, RoadClass,
} from '../src/world/campusTypes.ts';
import { LANDMARK_LOOKUPS } from '../src/world/landmarkNames.ts';

/** Main campus + Franklin St (north) + south campus / Smith Center. */
export const BBOX = { s: 35.895, w: -79.063, n: 35.918, e: -79.037 };

export interface RawElement {
  type: 'node' | 'way' | 'relation';
  id: number;
  lat?: number;
  lon?: number;
  nodes?: number[];
  members?: { type: string; ref: number; role: string }[];
  tags?: Record<string, string>;
}
export interface RawOsm {
  source: string;
  elements: RawElement[];
}

type Pt = [number, number];

// ---------- projection ----------
export const ORIGIN = { lat: (BBOX.s + BBOX.n) / 2, lon: (BBOX.w + BBOX.e) / 2 };
const M_PER_DEG_LAT = 110_540;
const M_PER_DEG_LON = 111_320 * Math.cos((ORIGIN.lat * Math.PI) / 180);
export function project(lat: number, lon: number): Pt {
  return [(lon - ORIGIN.lon) * M_PER_DEG_LON, -(lat - ORIGIN.lat) * M_PER_DEG_LAT];
}
export function unproject(x: number, z: number): [number, number] {
  return [ORIGIN.lat - z / M_PER_DEG_LAT, ORIGIN.lon + x / M_PER_DEG_LON];
}
export function localBounds() {
  const [xmin, zmin] = project(BBOX.n, BBOX.w), [xmax, zmax] = project(BBOX.s, BBOX.e);
  return { xmin, zmin, xmax, zmax };
}

// ---------- geometry helpers ----------
const r1 = (v: number) => Math.round(v * 10) / 10;
const flat = (pts: Pt[]): Flat => pts.flatMap(([x, z]) => [r1(x), r1(z)]);

function signedArea(pts: Pt[]): number {
  let a = 0;
  for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) a += pts[j][0] * pts[i][1] - pts[i][0] * pts[j][1];
  return a / 2;
}
/** Ensure a consistent winding. In x-east / z-south space, "CCW seen from above" (+y) is positive signed area here. */
function orient(pts: Pt[], positive: boolean): Pt[] {
  return signedArea(pts) > 0 === positive ? pts : [...pts].reverse();
}
function centroid(pts: Pt[]): Pt {
  const a = signedArea(pts);
  if (Math.abs(a) < 1e-6) {
    const sx = pts.reduce((s, p) => s + p[0], 0), sz = pts.reduce((s, p) => s + p[1], 0);
    return [sx / pts.length, sz / pts.length];
  }
  let cx = 0, cz = 0;
  for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
    const f = pts[j][0] * pts[i][1] - pts[i][0] * pts[j][1];
    cx += (pts[j][0] + pts[i][0]) * f;
    cz += (pts[j][1] + pts[i][1]) * f;
  }
  return [cx / (6 * a), cz / (6 * a)];
}
function perpDist(p: Pt, a: Pt, b: Pt): number {
  const dx = b[0] - a[0], dz = b[1] - a[1];
  const len2 = dx * dx + dz * dz;
  if (len2 === 0) return Math.hypot(p[0] - a[0], p[1] - a[1]);
  const t = Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dz) / len2));
  return Math.hypot(p[0] - (a[0] + t * dx), p[1] - (a[1] + t * dz));
}
function simplify(pts: Pt[], eps: number): Pt[] {
  if (pts.length <= 2) return pts;
  let idx = 0, max = 0;
  for (let i = 1; i < pts.length - 1; i++) {
    const d = perpDist(pts[i], pts[0], pts[pts.length - 1]);
    if (d > max) { max = d; idx = i; }
  }
  if (max <= eps) return [pts[0], pts[pts.length - 1]];
  return [...simplify(pts.slice(0, idx + 1), eps).slice(0, -1), ...simplify(pts.slice(idx), eps)];
}
/** Simplify a closed ring (input without the repeated closing point). */
function simplifyRing(ring: Pt[], eps: number): Pt[] {
  if (ring.length < 4) return ring;
  // split at the point farthest from ring[0] so DP has two anchors
  let far = 0, fd = 0;
  for (let i = 1; i < ring.length; i++) {
    const d = Math.hypot(ring[i][0] - ring[0][0], ring[i][1] - ring[0][1]);
    if (d > fd) { fd = d; far = i; }
  }
  const a = simplify(ring.slice(0, far + 1), eps);
  const b = simplify([...ring.slice(far), ring[0]], eps);
  return [...a.slice(0, -1), ...b.slice(0, -1)];
}
function dedupe(pts: Pt[]): Pt[] {
  const out: Pt[] = [];
  for (const p of pts) {
    const q = out[out.length - 1];
    if (!q || Math.hypot(p[0] - q[0], p[1] - q[1]) > 0.05) out.push(p);
  }
  if (out.length > 1) {
    const a = out[0], b = out[out.length - 1];
    if (Math.hypot(a[0] - b[0], a[1] - b[1]) <= 0.05) out.pop();
  }
  return out;
}
function cleanRing(ring: Pt[], eps = 0.3): Pt[] | null {
  const r = simplifyRing(dedupe(ring), eps);
  if (r.length < 3 || Math.abs(signedArea(r)) < 6) return null;
  return r;
}

function unflat(f: Flat): Pt[] {
  const out: Pt[] = [];
  for (let i = 0; i < f.length; i += 2) out.push([f[i], f[i + 1]]);
  return out;
}
function pointInPoly([x, z]: Pt, poly: Pt[]): boolean {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [xi, zi] = poly[i], [xj, zj] = poly[j];
    if (zi > z !== zj > z && x < ((xj - xi) * (z - zi)) / (zj - zi) + xi) inside = !inside;
  }
  return inside;
}

// ---------- tag parsing ----------
function parseMeters(v?: string): number | undefined {
  if (!v) return undefined;
  const s = v.trim().toLowerCase();
  const ftIn = s.match(/^(\d+(?:\.\d+)?)\s*'\s*(?:(\d+(?:\.\d+)?)\s*")?$/);
  if (ftIn) return parseFloat(ftIn[1]) * 0.3048 + (ftIn[2] ? parseFloat(ftIn[2]) * 0.0254 : 0);
  const m = s.match(/^(-?\d+(?:\.\d+)?)\s*(m|ft|feet)?$/);
  if (!m) return undefined;
  const n = parseFloat(m[1]);
  return m[2] === 'ft' || m[2] === 'feet' ? n * 0.3048 : n;
}
const LEVEL_H = 3.5; // OSM levels (mixed building types)
const CAMPUS_FLOOR_H = 3.8; // institutional floors are taller

/**
 * Overture's own heights flatten out around 15 m (a 10-floor dorm reads 12 m), so we
 * read them as a floor-count estimate. Curve fitted on the 110 campus buildings
 * where Overture has both height and num_floors (median height per floor count).
 */
const OVERTURE_CURVE: [number, number][] = [[4, 1], [5.5, 1.2], [7, 2], [9.5, 3], [11.5, 4], [13.5, 5], [14.5, 6], [17, 8]];
function overtureFloors(h: number): number {
  if (h <= OVERTURE_CURVE[0][0]) return 1;
  for (let i = 1; i < OVERTURE_CURVE.length; i++) {
    const [h0, f0] = OVERTURE_CURVE[i - 1], [h1, f1] = OVERTURE_CURVE[i];
    if (h <= h1) return f0 + ((h - h0) / (h1 - h0)) * (f1 - f0);
  }
  const [hl, fl] = OVERTURE_CURVE[OVERTURE_CURVE.length - 1];
  return fl + (h - hl) / 3;
}

export type HeightSource = 't' | 'l' | 'c' | 'o' | 'd';
export interface HeightInputs {
  overture?: [number | null, number | null];
  stories?: number; // curated
  area: number; // footprint m²
}
function resolveHeight(t: Record<string, string>, inp: HeightInputs): { h: number; mh?: number; hs: HeightSource } {
  const b = t.building;
  const residential = /^(house|residential|detached|semidetached_house|terrace|bungalow)$/.test(b);
  const floorH = residential ? 3.0 : CAMPUS_FLOOR_H;
  let h = parseMeters(t.height) ?? parseMeters(t['building:height']);
  let hs: HeightSource = 't';
  const lv = parseFloat(t['building:levels']);
  const roofLv = parseFloat(t['roof:levels']);
  if (h === undefined && Number.isFinite(lv) && lv > 0) {
    h = lv * (residential ? 3.0 : LEVEL_H) + (Number.isFinite(roofLv) ? roofLv * LEVEL_H * 0.5 : 0) + 0.8;
    hs = 'l';
  }
  if (h === undefined && inp.stories) { h = inp.stories * floorH + 1; hs = 'c'; }
  const [oh, of] = inp.overture ?? [null, null];
  if (h === undefined && of) { h = of * floorH + 1; hs = 'o'; }
  if (h === undefined && oh && oh > 2) { h = Math.round(overtureFloors(oh)) * floorH + 1; hs = 'o'; }
  if (h === undefined) {
    hs = 'd';
    if (residential) h = 7;
    else if (/^(garage|garages|shed|kiosk|hut|carport|toilets|service|transformer_tower)$/.test(b)) h = 3.5;
    else if (b === 'roof') h = 4.5;
    else if (b === 'hospital') h = 6 * floorH;
    else if (/^(commercial|retail)$/.test(b)) h = inp.area > 800 ? 3 * floorH : 2 * floorH;
    else if (/^(church|chapel|cathedral)$/.test(b)) h = 13;
    else if (b === 'apartments' || b === 'dormitory') h = 4 * floorH;
    // campus 'yes'/university: footprint size is the best remaining signal
    else h = inp.area > 2500 ? 4 * floorH : inp.area > 600 ? 3 * floorH : inp.area > 120 ? 2 * floorH : 4;
  }
  let mh = parseMeters(t.min_height);
  if (mh === undefined) {
    const ml = parseFloat(t['building:min_level']);
    if (Number.isFinite(ml) && ml > 0) mh = ml * LEVEL_H;
  }
  h = Math.max(3, Math.min(120, h));
  if (mh !== undefined && mh >= h - 0.5) mh = undefined;
  return { h: r1(h), mh: mh !== undefined ? r1(mh) : undefined, hs };
}

const ROAD_CLASS: Record<string, [RoadClass, number]> = {
  footway: ['foot', 2], path: ['foot', 1.5], pedestrian: ['foot', 5], cycleway: ['foot', 2.2],
  steps: ['steps', 2.5], track: ['foot', 3], service: ['service', 5], living_street: ['minor', 6],
  residential: ['minor', 7], unclassified: ['minor', 7], tertiary: ['minor', 8],
  secondary: ['major', 10], primary: ['major', 12],
};

function areaKind(t: Record<string, string>): AreaKind | null {
  if (t.leisure === 'pitch') return 'pitch';
  if (t.leisure === 'track') return 'track';
  if (t.leisure === 'stadium') return null; // stadium handled as landmark
  if (t.natural === 'water' || t.landuse === 'basin' || t.landuse === 'reservoir') return 'water';
  if (t.natural === 'wood' || t.landuse === 'forest' || t.natural === 'scrub') return 'wood';
  if (t.amenity === 'parking' && t.parking !== 'multi-storey' && t.parking !== 'underground') return 'parking';
  const ah = t['area:highway'];
  if (ah) {
    if (/^(footway|pedestrian|steps|yes)$/.test(ah)) return 'plaza';
    if (/^(kerb_top|traffic_island|parking_space)$/.test(ah)) return null; // too fine to paint
    return 'asphalt'; // road surfaces, shoulders, bus stops, lanes
  }
  if ((t.highway === 'pedestrian' && t.area === 'yes') || t.place === 'square') return 'plaza';
  if (t.leisure === 'park' || t.leisure === 'garden' || t.landuse === 'village_green' || t.landuse === 'cemetery') return 'park';
  if (t.landuse === 'grass' || t.landuse === 'meadow' || t.landuse === 'recreation_ground' || t.natural === 'grassland') return 'grass';
  return null;
}

const POI_AMENITY = /^(restaurant|cafe|bar|pub|fast_food|ice_cream|cinema|theatre|pharmacy|bank|place_of_worship)$/;

// ---------- main ----------
export function buildCampus(
  raw: RawOsm,
  overtureHeights: Record<string, [number | null, number | null]> = {},
  stories: Record<string, number> = {},
): { campus: Campus; report: string } {
  const nodes = new Map<number, RawElement>();
  const ways = new Map<number, RawElement>();
  const rels = new Map<number, RawElement>();
  for (const el of raw.elements) {
    const m = el.type === 'node' ? nodes : el.type === 'way' ? ways : rels;
    const prev = m.get(el.id);
    // keep the version that has tags (Overpass "skel" output repeats elements without tags)
    if (!prev || (!prev.tags && el.tags)) m.set(el.id, el);
  }

  const wayPts = (w: RawElement): Pt[] | null => {
    const out: Pt[] = [];
    for (const id of w.nodes ?? []) {
      const n = nodes.get(id);
      if (!n || n.lat === undefined || n.lon === undefined) return null;
      out.push(project(n.lat, n.lon));
    }
    return out;
  };
  const isClosed = (w: RawElement) => !!w.nodes && w.nodes.length >= 4 && w.nodes[0] === w.nodes[w.nodes.length - 1];

  /** Stitch member ways into closed rings. */
  const stitch = (memberIds: number[]): Pt[][] => {
    const segs = memberIds.map((id) => ways.get(id)?.nodes).filter((n): n is number[] => !!n && n.length > 1).map((n) => [...n]);
    const rings: number[][] = [];
    while (segs.length) {
      let cur = segs.shift()!;
      let progress = true;
      while (cur[0] !== cur[cur.length - 1] && progress) {
        progress = false;
        for (let i = 0; i < segs.length; i++) {
          const s = segs[i];
          const end = cur[cur.length - 1];
          if (s[0] === end) cur = cur.concat(s.slice(1));
          else if (s[s.length - 1] === end) cur = cur.concat([...s].reverse().slice(1));
          else continue;
          segs.splice(i, 1);
          progress = true;
          break;
        }
      }
      if (cur[0] === cur[cur.length - 1] && cur.length >= 4) rings.push(cur);
    }
    return rings
      .map((r) => r.map((id) => nodes.get(id)).filter((n): n is RawElement => !!n && n.lat !== undefined))
      .map((ns) => ns.map((n) => project(n.lat!, n.lon!)));
  };

  const [bx0, bz0] = project(BBOX.n, BBOX.w), [bx1, bz1] = project(BBOX.s, BBOX.e);
  const inB = ([x, z]: Pt) => x >= bx0 && x <= bx1 && z >= bz0 && z <= bz1;
  /** any point inside (roads, areas: clipped visually by the terrain edge) */
  const inBounds = (pts: Pt[]) => pts.some(inB);
  /** every point inside (buildings: nothing may hang over the map edge) */
  const allInBounds = (pts: Pt[]) => pts.every(inB);
  const heightOf = (key: string, t: Record<string, string>, ring: Pt[]) =>
    resolveHeight(t, { overture: overtureHeights[key], stories: t.name ? stories[t.name] : undefined, area: Math.abs(signedArea(ring)) });

  const buildings: CampusBuilding[] = [];
  const roads: CampusRoad[] = [];
  const areas: CampusArea[] = [];
  const trees: Flat = [];
  const pois: CampusPoi[] = [];
  const hsCount: Record<HeightSource, number> = { t: 0, l: 0, c: 0, o: 0, d: 0 };
  /** elements that matched a name, for landmark lookup */
  const shapes = new Map<string, { pts: Pt[] | null; c: Pt; tags: Record<string, string>; isBuilding: boolean; h?: number }>();

  const addPolygon = (key: string, tags: Record<string, string>, outers: Pt[][], inners: Pt[][]) => {
    if (tags.building && tags.building !== 'no') {
      for (const o of outers) {
        const ring = cleanRing(o);
        if (!ring || !allInBounds(ring)) continue;
        const hr = heightOf(key, tags, ring);
        hsCount[hr.hs]++;
        const holes = inners.map((i) => cleanRing(i)).filter((i): i is Pt[] => !!i).map((i) => flat(orient(i, false)));
        const b: CampusBuilding = { id: key, h: hr.h, hs: hr.hs, p: flat(orient(ring, true)) };
        if (hr.mh) b.mh = hr.mh;
        if (tags.name) b.n = tags.name;
        if (holes.length) b.holes = holes;
        const col = tags['building:colour'] ?? tags['building:color'];
        if (col) b.col = col;
        if (tags['roof:colour']) b.rcol = tags['roof:colour'];
        if (tags['roof:shape'] && tags['roof:shape'] !== 'flat') b.roof = tags['roof:shape'];
        if (tags.building !== 'yes') b.t = tags.building;
        // open-sided structures (canopies, shelters, the Old Well) render as a roof on posts
        if (tags.building === 'roof' || tags.amenity === 'shelter' || tags.building === 'carport') b.open = 1;
        if (tags.amenity === 'parking' || tags.parking === 'multi-storey' || tags.building === 'parking') b.t = 'parking';
        buildings.push(b);
      }
      return;
    }
    const k = areaKind(tags);
    if (k) {
      for (const o of outers) {
        const ring = cleanRing(o, 0.5);
        if (!ring || !inBounds(ring)) continue;
        const a: CampusArea = { k, p: flat(orient(ring, true)) };
        const holes = inners.map((i) => cleanRing(i, 0.5)).filter((i): i is Pt[] => !!i);
        if (holes.length) a.holes = holes.map((h) => flat(orient(h, false)));
        areas.push(a);
      }
    }
  };

  // ways
  for (const w of ways.values()) {
    const t = w.tags;
    if (!t) continue;
    const pts = wayPts(w);
    if (!pts || pts.length < 2) continue;
    const key = `way/${w.id}`;
    const closed = isClosed(w);
    if (t.name) {
      const ring = closed ? pts.slice(0, -1) : null;
      shapes.set(key, {
        pts: ring, c: ring ? centroid(ring) : pts[Math.floor(pts.length / 2)], tags: t,
        isBuilding: !!t.building && t.building !== 'no', h: t.building && ring ? heightOf(key, t, ring).h : undefined,
      });
    }
    if (closed && (t.building || areaKind(t))) {
      addPolygon(key, t, [pts.slice(0, -1)], []);
    } else if (t.highway && ROAD_CLASS[t.highway] && !(t.area === 'yes')) {
      if (!inBounds(pts)) continue;
      // underground / indoor ways are not visible from the surface
      if ((t.tunnel && t.tunnel !== 'no' && t.tunnel !== 'building_passage') || t.indoor === 'yes' || t.indoor === 'corridor' ||
          (parseFloat(t.layer) < 0) || (t.level && t.highway === 'footway' && !t.footway)) continue;
      let [c, wdt] = ROAD_CLASS[t.highway];
      if (t.footway === 'sidewalk') wdt = 1.8;
      if (t.footway === 'crossing') wdt = 3;
      const lanes = parseFloat(t.lanes);
      const width = parseMeters(t.width) ?? (Number.isFinite(lanes) && c !== 'foot' ? lanes * 3.3 : wdt);
      const r: CampusRoad = { c, w: r1(width), p: flat(simplify(dedupe(pts), 0.4)) };
      if (t.name) r.n = t.name;
      if (t.bridge && t.bridge !== 'no') r.br = 1;
      if (t.footway === 'crossing') r.x = 1;
      roads.push(r);
    } else if (t.natural === 'tree_row') {
      // sprinkle trees every ~8 m along the row
      for (let i = 1; i < pts.length; i++) {
        const [ax, az] = pts[i - 1], [bx, bz] = pts[i];
        const n = Math.max(1, Math.round(Math.hypot(bx - ax, bz - az) / 8));
        for (let k = 0; k < n; k++) trees.push(r1(ax + ((bx - ax) * k) / n), r1(az + ((bz - az) * k) / n));
      }
    }
    if (t.name && (t.shop || POI_AMENITY.test(t.amenity ?? '')) && closed) {
      const c = centroid(pts.slice(0, -1));
      pois.push({ n: t.name, k: t.shop ? `shop:${t.shop}` : t.amenity!, x: r1(c[0]), z: r1(c[1]), ...(t['addr:street'] ? { st: t['addr:street'] } : {}) });
    }
  }

  // multipolygon relations
  for (const r of rels.values()) {
    const t = r.tags;
    if (!t || t.type !== 'multipolygon' || !r.members) continue;
    const outerIds = r.members.filter((m) => m.type === 'way' && (m.role === 'outer' || m.role === '')).map((m) => m.ref);
    const innerIds = r.members.filter((m) => m.type === 'way' && m.role === 'inner').map((m) => m.ref);
    // outer ways sometimes carry the building tags themselves; avoid duplicates
    const outers = stitch(outerIds).filter((ring) => ring.length >= 4).map((ring) => ring.slice(0, -1));
    if (!outers.length) continue;
    const key = `relation/${r.id}`;
    const ownTagged = outerIds.some((id) => ways.get(id)?.tags?.building && t.building);
    if (!ownTagged) addPolygon(key, t, outers, stitch(innerIds).map((ring) => ring.slice(0, -1)));
    if (t.name) {
      const big = outers.reduce((a, b) => (Math.abs(signedArea(a)) > Math.abs(signedArea(b)) ? a : b));
      shapes.set(key, { pts: big, c: centroid(big), tags: t, isBuilding: !!t.building, h: t.building ? heightOf(key, t, big).h : undefined });
    }
  }

  // nodes: trees, named points, POIs
  for (const n of nodes.values()) {
    const t = n.tags;
    if (!t || n.lat === undefined) continue;
    const p = project(n.lat, n.lon!);
    if (!inBounds([p])) continue;
    if (t.natural === 'tree') trees.push(r1(p[0]), r1(p[1]));
    if (t.name) shapes.set(`node/${n.id}`, { pts: null, c: p, tags: t, isBuilding: false });
    if (t.name && (t.shop || POI_AMENITY.test(t.amenity ?? ''))) {
      pois.push({ n: t.name, k: t.shop ? `shop:${t.shop}` : t.amenity!, x: r1(p[0]), z: r1(p[1]), ...(t['addr:street'] ? { st: t['addr:street'] } : {}) });
    }
  }

  // ---------- clean-up passes ----------
  // 1) near-identical duplicate footprints (e.g. a second outline on another layer) -> keep the named / taller one
  const bArea = buildings.map((b) => Math.abs(signedArea(unflat(b.p))));
  const bCen = buildings.map((b) => centroid(unflat(b.p)));
  const drop = new Set<number>();
  for (let i = 0; i < buildings.length; i++) for (let j = i + 1; j < buildings.length; j++) {
    if (drop.has(i) || drop.has(j)) continue;
    if (Math.hypot(bCen[i][0] - bCen[j][0], bCen[i][1] - bCen[j][1]) > 3) continue;
    if (Math.abs(bArea[i] - bArea[j]) / Math.max(bArea[i], bArea[j]) > 0.25) continue;
    const keepI = (buildings[i].n ? 2 : 0) + (buildings[i].h >= buildings[j].h ? 1 : 0) >= (buildings[j].n ? 2 : 0) + (buildings[j].h > buildings[i].h ? 1 : 0);
    drop.add(keepI ? j : i);
  }
  const deduped = buildings.filter((_, i) => !drop.has(i));
  // 2) stadium stands: buildings inside a leisure=stadium outline are grandstands, not offices
  const stadiums = [...ways.values()].filter((w) => w.tags?.leisure === 'stadium' && isClosed(w)).map((w) => wayPts(w)!).filter(Boolean);
  let stands = 0;
  for (const b of deduped) {
    const c = centroid(unflat(b.p));
    if (stadiums.some((poly) => pointInPoly(c, poly))) { b.t = 'grandstand'; stands++; }
  }
  buildings.length = 0;
  buildings.push(...deduped);

  // ---------- landmark lookup ----------
  const named: Record<string, NamedFeature> = {};
  const lines: string[] = [];
  for (const lk of LANDMARK_LOOKUPS) {
    let found: [string, NonNullable<ReturnType<typeof shapes.get>>][] = [];
    let pat = '';
    for (const src of lk.patterns) {
      const re = new RegExp(src, 'i');
      found = [...shapes.entries()].filter(([, s]) =>
        [s.tags.name, s.tags.alt_name, s.tags.official_name].some((v) => v && re.test(v)));
      if (found.length) { pat = src; break; }
    }
    if (!found.length) { lines.push(`  ✗ ${lk.id.padEnd(14)} not found`); continue; }
    const score = (s: (typeof found)[number][1]) =>
      (lk.prefer === 'building' && s.isBuilding ? 100 : 0) + (lk.prefer === 'node' && !s.pts ? 100 : 0) +
      (s.pts ? 10 + Math.min(9, Math.abs(signedArea(s.pts)) / 1000) : 0);
    found.sort((a, b) => score(b[1]) - score(a[1]));
    const [key, s] = found[0];
    named[lk.id] = {
      name: s.tags.name, osm: key, x: r1(s.c[0]), z: r1(s.c[1]), how: 'name',
      ...(s.pts ? { fp: flat(orient(s.pts, true)) } : {}), ...(s.h ? { h: s.h } : {}),
    };
    lines.push(`  ✓ ${lk.id.padEnd(14)} ${key.padEnd(18)} "${s.tags.name}" /${pat}/ (${found.length} match${found.length > 1 ? 'es' : ''}) @ ${r1(s.c[0])}, ${r1(s.c[1])}`);
  }

  // ---------- Franklin & Columbia intersection ----------
  const places: Campus['places'] = {};
  const nodeWays = (re: RegExp) => {
    const set = new Set<number>();
    for (const w of ways.values()) if (w.tags?.highway && w.tags.name && re.test(w.tags.name)) w.nodes?.forEach((id) => set.add(id));
    return set;
  };
  const franklin = nodeWays(/Franklin Street/i);
  const columbia = nodeWays(/Columbia Street/i);
  const shared = [...franklin].filter((id) => columbia.has(id)).map((id) => nodes.get(id)!).filter((n) => n?.lat !== undefined);
  if (shared.length) {
    const ps = shared.map((n) => project(n.lat!, n.lon!));
    const c: Pt = [ps.reduce((s, p) => s + p[0], 0) / ps.length, ps.reduce((s, p) => s + p[1], 0) / ps.length];
    places.franklinColumbia = { x: r1(c[0]), z: r1(c[1]), note: `${shared.length} shared node(s) of Franklin St & Columbia St ways` };
    lines.push(`  ✓ franklinColumbia  @ ${r1(c[0])}, ${r1(c[1])} (${shared.length} shared nodes)`);
  } else lines.push('  ✗ franklinColumbia  intersection not found');

  // ---------- bbox margin checks ----------
  const [xmin, zmin] = project(BBOX.n, BBOX.w), [xmax, zmax] = project(BBOX.s, BBOX.e);
  const margin = (x: number, z: number) => Math.min(x - xmin, xmax - x, z - zmin, zmax - z);
  const checks: [string, { x: number; z: number } | undefined][] = [
    ['smithCenter', named.smithCenter], ['kenanStadium', named.kenanStadium], ['franklinColumbia', places.franklinColumbia],
  ];
  const warnings: string[] = [];
  for (const [k, v] of checks) {
    if (!v) { warnings.push(`MISSING ${k}`); continue; }
    const m = margin(v.x, v.z);
    if (m < 150) warnings.push(`${k} only ${m.toFixed(0)} m from bbox edge`);
  }

  const campus: Campus = {
    meta: {
      origin: ORIGIN, bbox: BBOX,
      size: { w: r1(xmax - xmin), h: r1(zmax - zmin) },
      source: raw.source, generated: new Date().toISOString(),
      attribution: 'Map data © OpenStreetMap contributors, ODbL 1.0. https://www.openstreetmap.org/copyright',
    },
    buildings, roads, areas, trees, pois, named, places,
  };

  const total = buildings.length || 1;
  const report = [
    `Buildings: ${buildings.length}  height sources: ` +
      (Object.entries(hsCount) as [HeightSource, number][]).map(([k, n]) =>
        `${{ t: 'OSM height', l: 'OSM levels', c: 'curated stories', o: 'Overture', d: 'type/size default' }[k]} ${n} (${((100 * n) / total).toFixed(0)}%)`).join(', '),
    `Curated story names not found in OSM: ${Object.keys(stories).filter((n) => !n.startsWith('_') && !buildings.some((b) => b.n === n)).join(', ') || 'none'}`,
    `Removed ${drop.size} duplicate footprint(s); ${stands} grandstand pieces inside stadium outlines`,
    `Roads/paths: ${roads.length}   Areas: ${areas.length}   Trees: ${trees.length / 2}   POIs: ${pois.length}`,
    `Campus size: ${campus.meta.size.w} m × ${campus.meta.size.h} m`,
    'Landmarks:', ...lines,
    warnings.length ? 'WARNINGS:\n  ' + warnings.join('\n  ') : 'Bbox checks: OK (all anchors ≥150 m from edge)',
  ].join('\n');
  return { campus, report };
}
