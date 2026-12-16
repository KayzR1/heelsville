import * as THREE from 'three';
import type { Campus, CampusBuilding } from './campusTypes';
import type { Terrain } from './terrain';
import { PALETTE } from '../game/config';
import { mulberry32 } from './random';
import { GeoBuilder } from './geoBuilder';

/** Facade style, read by the building shader (wallUv.w). */
export const enum WallStyle {
  Plain = 0,
  Campus = 1,
  House = 2,
  Parking = 3,
  Storefront = 4,
}

export type BuildingKind = 'campus' | 'house' | 'commercial' | 'hospital' | 'parking' | 'grandstand' | 'shed' | 'open';

export interface PlacedBuilding {
  b: CampusBuilding;
  kind: BuildingKind;
  base: number; // world y of the wall bottom
  top: number; // world y of the eave / flat roof
  area: number;
}

const HOUSE_TYPES = /^(house|residential|detached|semidetached_house|terrace|bungalow|garage)$/;

export function safeColor(css: string | undefined, fallback: string): THREE.Color {
  if (css) {
    const s = css.trim().toLowerCase();
    if (/^#?[0-9a-f]{6}$/.test(s) || /^#?[0-9a-f]{3}$/.test(s)) return new THREE.Color(s.startsWith('#') ? s : '#' + s);
    if (s in THREE.Color.NAMES) return new THREE.Color(s as keyof typeof THREE.Color.NAMES);
  }
  return new THREE.Color(fallback);
}

export function ringArea(p: number[]): number {
  let a = 0;
  for (let i = 0, n = p.length / 2, j = n - 1; i < n; j = i++) a += p[j * 2] * p[i * 2 + 1] - p[i * 2] * p[j * 2 + 1];
  return Math.abs(a / 2);
}

export function pointInRing(x: number, z: number, p: number[]): boolean {
  let inside = false;
  for (let i = 0, n = p.length / 2, j = n - 1; i < n; j = i++) {
    const xi = p[i * 2], zi = p[i * 2 + 1], xj = p[j * 2], zj = p[j * 2 + 1];
    if (zi > z !== zj > z && x < ((xj - xi) * (z - zi)) / (zj - zi) + xi) inside = !inside;
  }
  return inside;
}

function classify(b: CampusBuilding, area: number, hasShop: boolean): BuildingKind {
  if (b.open) return 'open';
  if (b.t === 'grandstand') return 'grandstand';
  if (b.t === 'parking') return 'parking';
  if (b.t === 'hospital') return 'hospital';
  if (b.t && HOUSE_TYPES.test(b.t)) return 'house';
  if (b.t === 'shed' || b.t === 'kiosk' || b.t === 'hut' || area < 40) return 'shed';
  if (hasShop || b.t === 'commercial' || b.t === 'retail') return 'commercial';
  // small unnamed, default-height buildings are almost always houses in Chapel Hill
  if (!b.n && b.hs !== 'c' && area < 260 && b.h < 9) return 'house';
  return 'campus';
}

/** Pre-compute where each building sits on the hills and what kind it is. */
export function placeBuildings(list: CampusBuilding[], terrain: Terrain, campus: Campus): PlacedBuilding[] {
  return list.map((b) => {
    const [lo, hi] = terrain.rangeUnder(b.p);
    const area = ringArea(b.p);
    let hasShop = false;
    for (const poi of campus.pois) if (poi.k.startsWith('shop') || /restaurant|cafe|bar|pub|fast_food|ice_cream|bank|pharmacy/.test(poi.k)) {
      if (pointInRing(poi.x, poi.z, b.p)) { hasShop = true; break; }
    }
    const kind = classify(b, area, hasShop);
    // walls start slightly below the lowest corner so hillside buildings never float;
    // height is measured from the average grade.
    const base = lo - 0.6;
    const top = Math.max((lo + hi) / 2 + b.h, hi + 2.5);
    return { b, kind, base, top, area };
  });
}

/**
 * Extrude footprints and merge them into a grid of chunk meshes (one draw
 * call each, frustum-culled individually). Vertex colors carry brick/trim/roof.
 */
export function buildBuildingChunks(placed: PlacedBuilding[], material: THREE.Material, chunkSize = 600): THREE.Group {
  const group = new THREE.Group();
  group.name = 'buildings';
  const buckets = new Map<string, PlacedBuilding[]>();
  for (const pb of placed) {
    const p = pb.b.p;
    const key = `${Math.floor(p[0] / chunkSize)},${Math.floor(p[1] / chunkSize)}`;
    (buckets.get(key) ?? buckets.set(key, []).get(key)!).push(pb);
  }
  for (const [key, list] of buckets) {
    const mesh = new THREE.Mesh(buildGeometry(list), material);
    mesh.name = `buildings:${key}`;
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    group.add(mesh);
  }
  return group;
}

const V = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z);

function pick<T>(arr: readonly T[], r: number): T {
  return arr[Math.floor(r * arr.length) % arr.length];
}

function buildGeometry(list: PlacedBuilding[]): THREE.BufferGeometry {
  const gb = new GeoBuilder();
  const trim = new THREE.Color(PALETTE.trim);
  for (const pb of list) {
    const { b, kind } = pb;
    const rnd = mulberry32(hash(b.id));
    let wallHex: string = pick(PALETTE.brickVariants, rnd());
    let roofHex: string = PALETTE.roof;
    let style = WallStyle.Campus;
    switch (kind) {
      case 'house':
        wallHex = rnd() < 0.25 ? pick(PALETTE.brickVariants, rnd()) : pick(PALETTE.siding, rnd());
        roofHex = pick(PALETTE.shingles, rnd());
        style = WallStyle.House;
        break;
      case 'commercial':
        wallHex = rnd() < 0.6 ? pick(PALETTE.brickVariants, rnd()) : pick(PALETTE.stucco, rnd());
        style = WallStyle.Storefront;
        break;
      case 'hospital':
        wallHex = pick(PALETTE.stucco, rnd());
        break;
      case 'parking':
        wallHex = PALETTE.concrete;
        style = WallStyle.Parking;
        break;
      case 'grandstand':
        wallHex = PALETTE.concrete;
        roofHex = PALETTE.concrete;
        style = WallStyle.Plain;
        break;
      case 'shed':
        style = WallStyle.Plain;
        break;
      case 'open':
        wallHex = PALETTE.white;
        roofHex = PALETTE.roofDark;
        break;
    }
    const wallC = safeColor(b.col, wallHex);
    if (!b.col) wallC.offsetHSL((rnd() - 0.5) * 0.02, (rnd() - 0.5) * 0.05, (rnd() - 0.5) * 0.05);
    const roofC = safeColor(b.rcol, roofHex);
    roofC.offsetHSL(0, 0, (rnd() - 0.5) * 0.06);

    if (kind === 'open') { openStructure(gb, pb, wallC, roofC); continue; }

    const pitched = kind === 'house' || b.roof === 'gabled' || b.roof === 'hipped';
    const bottom = b.mh !== undefined ? pb.base + 0.6 + b.mh : pb.base;
    // for pitched roofs the OSM height includes the roof: walls stop at the eave
    let roofRise = pitched ? Math.min(3.2, Math.max(1.6, (pb.top - bottom) * 0.3)) : 0;
    let eave = pb.top - roofRise;
    if (pitched && b.roofAbove) {
      // the height is to the eave; a ~30 degree slate roof sits on top
      roofRise = Math.min(7, Math.max(2, orientedRect(b.p).hw * 0.6));
      eave = pb.top;
    }
    const wallH = eave - bottom;
    const trimH = pitched || kind === 'grandstand' ? 0 : Math.min(0.7, wallH * 0.08);

    for (const ring of [b.p, ...(b.holes ?? [])]) {
      const n = ring.length / 2;
      let u = 0;
      for (let i = 0; i < n; i++) {
        const ax = ring[i * 2], az = ring[i * 2 + 1];
        const bx = ring[((i + 1) % n) * 2], bz = ring[((i + 1) % n) * 2 + 1];
        const len = Math.hypot(bx - ax, bz - az);
        if (len < 0.01) continue;
        gb.wallQuad(ax, az, bx, bz, bottom, eave - trimH, u, len, bottom, wallH, style, wallC);
        if (trimH > 0) gb.wallQuad(ax, az, bx, bz, eave - trimH, eave, u, len, bottom, -1, 0, trim);
        u += len;
      }
    }

    if (b.roof === 'hipdeck' && !b.holes && hipDeckRoof(gb, b.p, eave, roofC, wallC)) continue;
    if (pitched && !b.holes) pitchedRoof(gb, b.p, eave, roofRise, b.roof === 'hipped' || (b.roof !== 'gabled' && rnd() < 0.4), roofC, wallC);
    else flatRoof(gb, b, eave, roofC);
  }
  return gb.geometry();
}

export function flatRoof(gb: GeoBuilder, b: { p: number[]; holes?: number[][] }, y: number, color: THREE.Color) {
  const contour = toVec2(b.p);
  const holes = (b.holes ?? []).map(toVec2);
  const tris = THREE.ShapeUtils.triangulateShape(contour, holes);
  const all = contour.concat(...holes);
  for (const [i0, i1, i2] of tris) {
    const p0 = all[i0], p1 = all[i1], p2 = all[i2];
    const a = V(p0.x, y, p0.y), b1 = V(p1.x, y, p1.y), c = V(p2.x, y, p2.y);
    // face up
    const cy = (p2.x - p0.x) * (p1.y - p0.y) - (p1.x - p0.x) * (p2.y - p0.y);
    if (cy > 0) gb.tri(a, b1, c, color); else gb.tri(a, c, b1, color);
  }
}

/** Minimum-area oriented rectangle of a footprint (tests every edge direction). */
export function orientedRect(p: number[]) {
  let best = { area: Infinity, cx: 0, cz: 0, ux: 1, uz: 0, hl: 0, hw: 0 };
  const n = p.length / 2;
  for (let i = 0; i < n; i++) {
    const dx = p[((i + 1) % n) * 2] - p[i * 2], dz = p[((i + 1) % n) * 2 + 1] - p[i * 2 + 1];
    const len = Math.hypot(dx, dz);
    if (len < 0.5) continue;
    const ux = dx / len, uz = dz / len;
    let minU = Infinity, maxU = -Infinity, minV = Infinity, maxV = -Infinity;
    for (let k = 0; k < n; k++) {
      const x = p[k * 2], z = p[k * 2 + 1];
      const u = x * ux + z * uz, v = -x * uz + z * ux;
      minU = Math.min(minU, u); maxU = Math.max(maxU, u); minV = Math.min(minV, v); maxV = Math.max(maxV, v);
    }
    const area = (maxU - minU) * (maxV - minV);
    if (area < best.area) {
      const cu = (minU + maxU) / 2, cv = (minV + maxV) / 2;
      best = { area, cx: cu * ux - cv * uz, cz: cu * uz + cv * ux, ux, uz, hl: (maxU - minU) / 2, hw: (maxV - minV) / 2 };
    }
  }
  // make u the long axis
  if (best.hw > best.hl) best = { ...best, ux: -best.uz, uz: best.ux, hl: best.hw, hw: best.hl };
  return best;
}

export function pitchedRoof(gb: GeoBuilder, p: number[], eave: number, rise: number, hipped: boolean, roofC: THREE.Color, wallC: THREE.Color) {
  const r = orientedRect(p);
  const over = 0.35; // eave overhang
  const hl = r.hl + over, hw = r.hw + over;
  const ux = r.ux, uz = r.uz, vx = -uz, vz = ux;
  const P = (u: number, v: number, y: number) => V(r.cx + ux * u + vx * v, y, r.cz + uz * u + vz * v);
  const y0 = eave - 0.15, y1 = eave + rise;
  const ridge = hipped ? Math.max(0, r.hl - r.hw * 0.9) : hl;
  // corners: (u,v) = (+,+) (+,-) (-,-) (-,+)
  const c1 = P(hl, hw, y0), c2 = P(hl, -hw, y0), c3 = P(-hl, -hw, y0), c4 = P(-hl, hw, y0);
  const r1 = P(ridge, 0, y1), r2 = P(-ridge, 0, y1);
  const darker = roofC.clone().multiplyScalar(0.85);
  // long slopes (+v side and -v side)
  gb.quad(c4, c1, r1, r2, roofC);
  gb.quad(c2, c3, r2, r1, darker);
  if (hipped) {
    gb.tri(c1, c2, r1, roofC);
    gb.tri(c3, c4, r2, darker);
  } else {
    // gable ends in wall color, inset to the wall line
    const g1a = P(r.hl, r.hw, eave), g1b = P(r.hl, -r.hw, eave), g1r = P(r.hl, 0, y1 - 0.1);
    const g2a = P(-r.hl, -r.hw, eave), g2b = P(-r.hl, r.hw, eave), g2r = P(-r.hl, 0, y1 - 0.1);
    gb.tri(g1a, g1b, g1r, wallC);
    gb.tri(g2a, g2b, g2r, wallC);
  }
  // underside so the overhang isn't see-through from below
  gb.quad(c1, c4, c3, c2, darker);
}

/**
 * Hip-and-deck roof for any footprint: slopes rise from the eave to an inset
 * outline, which is capped flat (how big old L/U-shaped campus halls read from
 * above). Returns false if the footprint is too narrow to inset cleanly.
 */
export function hipDeckRoof(gb: GeoBuilder, p: number[], eave: number, roofC: THREE.Color, wallC: THREE.Color): boolean {
  void wallC;
  for (const d of [5, 3.6, 2.6]) {
    const inner = insetRing(p, d);
    if (!inner) continue;
    const rise = d * 0.62, y1 = eave + rise, n = p.length / 2;
    const darker = roofC.clone().multiplyScalar(0.86);
    // orient so slopes face outward: footprints have positive signed area (see wallQuad)
    for (let i = 0; i < n; i++) {
      const j = (i + 1) % n;
      const a = V(p[i * 2], eave, p[i * 2 + 1]), b = V(p[j * 2], eave, p[j * 2 + 1]);
      const c = V(inner[j * 2], y1, inner[j * 2 + 1]), e = V(inner[i * 2], y1, inner[i * 2 + 1]);
      // shade by facing so the hips read: slopes facing the sun (west/south) lighter
      const nx = p[j * 2 + 1] - p[i * 2 + 1], nz = -(p[j * 2] - p[i * 2]);
      const col = nx * -0.78 + nz * 0.42 > 0 ? roofC : darker;
      gb.tri(a, c, b, col);
      gb.tri(a, e, c, col);
    }
    flatRoof(gb, { p: inner }, y1, roofC);
    return true;
  }
  return false;
}

/** Miter-offset a ring inward by d; null if any edge flips or collapses (narrow wings). */
function insetRing(p: number[], d: number): number[] | null {
  const n = p.length / 2;
  const sign = ringSigned(p) > 0 ? 1 : -1;
  const out: number[] = [];
  for (let i = 0; i < n; i++) {
    const h = (i + n - 1) % n, j = (i + 1) % n;
    const ax = p[i * 2] - p[h * 2], az = p[i * 2 + 1] - p[h * 2 + 1];
    const bx = p[j * 2] - p[i * 2], bz = p[j * 2 + 1] - p[i * 2 + 1];
    const la = Math.hypot(ax, az) || 1, lb = Math.hypot(bx, bz) || 1;
    // inward normals (left of travel for positive area in this x/z frame)
    const n1x = (-az / la) * sign, n1z = (ax / la) * sign, n2x = (-bz / lb) * sign, n2z = (bx / lb) * sign;
    let mx = n1x + n2x, mz = n1z + n2z;
    const ml = Math.hypot(mx, mz);
    if (ml < 1e-3) return null;
    mx /= ml; mz /= ml;
    const cos = mx * n1x + mz * n1z;
    if (cos < 0.35) return null; // very sharp corner
    out.push(p[i * 2] + (mx * d) / cos, p[i * 2 + 1] + (mz * d) / cos);
  }
  // every inset edge must keep its direction and length, and the outline must not self-intersect
  for (let i = 0; i < n; i++) {
    const j = (i + 1) % n;
    const ox = p[j * 2] - p[i * 2], oz = p[j * 2 + 1] - p[i * 2 + 1];
    const ix = out[j * 2] - out[i * 2], iz = out[j * 2 + 1] - out[i * 2 + 1];
    if (ox * ix + oz * iz <= 0.2 * (ox * ox + oz * oz) * 0.25) return null;
  }
  for (let i = 0; i < n; i++) for (let k = i + 2; k < n; k++) {
    if (i === 0 && k === n - 1) continue;
    if (segsCross(out, i, (i + 1) % n, k, (k + 1) % n)) return null;
  }
  if (Math.abs(ringSigned(out)) < Math.abs(ringSigned(p)) * 0.08) return null;
  return out;
}
function ringSigned(p: number[]) {
  let a = 0;
  for (let i = 0, n = p.length / 2, j = n - 1; i < n; j = i++) a += p[j * 2] * p[i * 2 + 1] - p[i * 2] * p[j * 2 + 1];
  return a / 2;
}
function segsCross(r: number[], a: number, b: number, c: number, d: number) {
  const o = (p: number, q: number, s: number) => Math.sign((r[q * 2] - r[p * 2]) * (r[s * 2 + 1] - r[p * 2 + 1]) - (r[q * 2 + 1] - r[p * 2 + 1]) * (r[s * 2] - r[p * 2]));
  return o(a, b, c) !== o(a, b, d) && o(c, d, a) !== o(c, d, b);
}

/** Canopy / shelter: slim posts at the corners and a thin roof slab. */
function openStructure(gb: GeoBuilder, pb: PlacedBuilding, postC: THREE.Color, roofC: THREE.Color) {
  const { b } = pb;
  const top = pb.top;
  const ground = pb.base + 0.6;
  const n = b.p.length / 2;
  const step = Math.max(1, Math.floor(n / 12));
  for (let i = 0; i < n; i += step) {
    const x = b.p[i * 2], z = b.p[i * 2 + 1];
    const s = 0.18;
    const corners = [[x - s, z - s], [x + s, z - s], [x + s, z + s], [x - s, z + s]];
    for (let k = 0; k < 4; k++) {
      const [ax, az] = corners[k], [bx, bz] = corners[(k + 1) % 4];
      // this corner order has positive signed area, i.e. outward = right of travel (same as footprints)
      gb.wallQuad(ax, az, bx, bz, ground - 0.6, top - 0.35, 0, 2 * s, ground, -1, 0, postC);
    }
  }
  // slab edges + top + underside
  const ring = b.p;
  for (let i = 0; i < n; i++) {
    const ax = ring[i * 2], az = ring[i * 2 + 1], bx = ring[((i + 1) % n) * 2], bz = ring[((i + 1) % n) * 2 + 1];
    const len = Math.hypot(bx - ax, bz - az);
    if (len > 0.01) gb.wallQuad(ax, az, bx, bz, top - 0.35, top, 0, len, 0, -1, 0, postC);
  }
  flatRoof(gb, b, top, roofC);
  const contour = toVec2(b.p);
  for (const [i0, i1, i2] of THREE.ShapeUtils.triangulateShape(contour, [])) {
    const p0 = contour[i0], p1 = contour[i1], p2 = contour[i2];
    const a = V(p0.x, top - 0.35, p0.y), b1 = V(p1.x, top - 0.35, p1.y), c = V(p2.x, top - 0.35, p2.y);
    const cy = (p2.x - p0.x) * (p1.y - p0.y) - (p1.x - p0.x) * (p2.y - p0.y);
    if (cy > 0) gb.tri(a, c, b1, roofC); else gb.tri(a, b1, c, roofC);
  }
}

function toVec2(flat: number[]): THREE.Vector2[] {
  const out: THREE.Vector2[] = [];
  for (let i = 0; i < flat.length; i += 2) out.push(new THREE.Vector2(flat[i], flat[i + 1]));
  return out;
}

export function hash(s: string): number {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619);
  return h >>> 0;
}
