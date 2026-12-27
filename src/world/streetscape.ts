import * as THREE from 'three';
import { surface, weather, glow } from '../render/surface';
import type { Terrain } from './terrain';
import type { Campus } from './campusTypes';
import { BoxIndex, UK, bbox, type UncData, type UncPoly } from './uncData';
import { GeoBuilder } from './geoBuilder';
import { pointInRing } from './buildings';
import { mulberry32 } from './random';

/**
 * Street furniture from UNC's survey: the low stone walls (and retaining
 * walls) that line the quads, fences and guardrails, every light pole in its
 * real style and mounting height, benches, sheds and entrance canopies.
 */

/** A collider whose height follows the terrain: top = ground + rel at the query point. */
export interface RelSolid { poly: number[]; rel: number }
export interface Post { x: number; z: number; r: number }

export interface Streetscape {
  object: THREE.Group;
  solids: RelSolid[];
  posts: Post[];
  lights: number;
}

export interface StreetscapeOptions {
  shadows: boolean;
  /** phones: fewer segments on poles and globes */
  lowPoly?: boolean;
  /** regions to leave empty (hand-modeled landmarks) */
  exclude: number[][];
  /** building footprints (wall-mounted lights inside them are skipped) */
  buildings: number[][];
}

const WALL_H: Record<number, number> = { [UK.ORNAM_WALL]: 0.72, [UK.RETAINING_WALL]: 0.85, [UK.HEADWALL]: 0.8 };
const POLE_COLORS = ['#1f2225', '#22382c', '#3a2e25', '#d6d5cf'];
const GLASS = '#ffe4ad';

export function buildStreetscape(unc: UncData, campus: Campus, terrain: Terrain, opt: StreetscapeOptions): Streetscape {
  const group = new THREE.Group();
  group.name = 'streetscape';
  const solids: RelSolid[] = [];
  const posts: Post[] = [];
  const h = (x: number, z: number) => terrain.heightAt(x, z);

  const exclude = opt.exclude.map((p) => ({ p, box: bbox(p) }));
  const exIndex = new BoxIndex(exclude, 64);
  const excluded = (x: number, z: number) => exIndex.query(x, z, x, z).some((e) => pointInRing(x, z, e.p));
  const bIndex = new BoxIndex(opt.buildings.map((p) => ({ p, box: bbox(p) })), 32);
  const inBuilding = (x: number, z: number) => bIndex.query(x, z, x, z).some((e) => pointInRing(x, z, e.p));

  const solidMat = surface('concrete', { vertexColors: true });
  const addMesh = (gb: GeoBuilder, name: string, material: THREE.Material = solidMat) => {
    if (!gb.vertexCount) return;
    const g = gb.geometry();
    g.deleteAttribute('wallUv');
    const m = new THREE.Mesh(g, material);
    m.name = name;
    m.castShadow = opt.shadows;
    m.receiveShadow = opt.shadows;
    group.add(m);
  };
  const rnd = mulberry32(1795); // Old East's cornerstone

  // ---------------- walls ----------------
  const walls = new GeoBuilder();
  const stone = new THREE.Color();
  for (const p of unc.polys) {
    const H = WALL_H[p.kind];
    if (!H) continue;
    const ring = p.rings[0];
    const [cx, cz] = centroid(ring);
    if (excluded(cx, cz)) continue;
    const area = Math.abs(ringArea(ring)), perim = perimeter(ring);
    if (area / perim > 1.6) continue; // a slab, not a wall
    stone.set(p.kind === UK.ORNAM_WALL ? '#a09280' : '#958a7b').offsetHSL(0, (rnd() - 0.5) * 0.04, (rnd() - 0.5) * 0.06);
    extrude(walls, ring, (x, z) => h(x, z) - 0.35, (x, z) => h(x, z) + H, stone, stone.clone().multiplyScalar(1.1));
    solids.push({ poly: Array.from(ring), rel: H });
  }
  addMesh(walls, 'walls', stoneMaterial());

  // ---------------- sheds, canopies, shelters ----------------
  const sheds = new GeoBuilder();
  const shedCol = new THREE.Color('#8d8478'), roofCol = new THREE.Color('#5d5852');
  const canopyCol = new THREE.Color('#d8d2c4'), postCol = new THREE.Color('#3c3c3e');
  for (const p of unc.polys) {
    if (p.kind !== UK.SHED && p.kind !== UK.CANOPY && p.kind !== UK.SHELTER) continue;
    const ring = p.rings[0];
    const [cx, cz] = centroid(ring);
    if (excluded(cx, cz)) continue;
    if (p.kind === UK.SHED) {
      if (inBuilding(cx, cz)) continue;
      let lo = Infinity;
      for (let i = 0; i < ring.length; i += 2) lo = Math.min(lo, h(ring[i], ring[i + 1]));
      extrude(sheds, ring, () => lo - 0.3, () => lo + 2.6, shedCol, roofCol);
      solids.push({ poly: Array.from(ring), rel: 2.6 });
    } else {
      // overhead slab on thin posts; you walk underneath
      const y = (p.kind === UK.SHELTER ? 2.6 : 3.3) + h(cx, cz);
      extrude(sheds, ring, () => y, () => y + 0.22, canopyCol, canopyCol);
      if (Math.abs(ringArea(ring)) < 600) {
        for (let i = 0; i < ring.length; i += 2) {
          const x = ring[i], z = ring[i + 1];
          if (inBuilding(x, z)) continue;
          box(sheds, x, h(x, z), z, 0.14, y - h(x, z), 0.14, postCol);
          posts.push({ x, z, r: 0.12 });
        }
      }
    }
  }
  addMesh(sheds, 'sheds');

  // ---------------- fences and guardrails ----------------
  const fenceTex = picketTexture();
  const fence = new RibbonBuilder(), rail = new RibbonBuilder();
  for (const l of unc.lines) {
    if (l.kind !== UK.FENCE && l.kind !== UK.GUARDRAIL) continue;
    const pts = resample(l.pts, 3);
    const [cx, cz] = [pts[0], pts[1]];
    if (excluded(cx, cz)) continue;
    const isFence = l.kind === UK.FENCE;
    (isFence ? fence : rail).add(pts, (x, z) => h(x, z) + (isFence ? -0.05 : 0.42), isFence ? 1.15 : 0.34, h);
    // thin collider per segment (fences are jumpable)
    for (let i = 2; i < pts.length; i += 2) {
      const ax = pts[i - 2], az = pts[i - 1], bx = pts[i], bz = pts[i + 1];
      const len = Math.hypot(bx - ax, bz - az);
      if (len < 0.05) continue;
      const nx = (-(bz - az) / len) * 0.05, nz = ((bx - ax) / len) * 0.05;
      solids.push({ poly: [ax + nx, az + nz, bx + nx, bz + nz, bx - nx, bz - nz, ax - nx, az - nz], rel: isFence ? 1.05 : 0.75 });
    }
  }
  const fenceMesh = fence.mesh(surface('iron', { map: fenceTex, alphaTest: 0.5, side: THREE.DoubleSide, color: '#2a2c2e' }), 'fences');
  const railMesh = rail.mesh(surface('metal', { color: '#a7a9a8', side: THREE.DoubleSide, roughness: 0.5, metalness: 0.7 }), 'guardrails');
  for (const m of [fenceMesh, railMesh]) if (m) { m.castShadow = opt.shadows; group.add(m); }

  // ---------------- light poles ----------------
  const roads = campus.roads.filter((r) => r.c === 'major' || r.c === 'minor' || r.c === 'service');
  const roadIndex = new BoxIndex(roads.map((r) => ({ r, box: bbox(r.p) })), 64);
  const towardRoad = (x: number, z: number): number => {
    let best = Infinity, ang = rnd() * Math.PI * 2;
    for (const { r } of roadIndex.query(x - 40, z - 40, x + 40, z + 40)) {
      for (let i = 2; i < r.p.length; i += 2) {
        const [ex, ez] = nearestOnSeg(x, z, r.p[i - 2], r.p[i - 1], r.p[i], r.p[i + 1]);
        const d = Math.hypot(ex - x, ez - z);
        if (d < best && d > 0.01) { best = d; ang = Math.atan2(ez - z, ex - x); }
      }
    }
    return ang;
  };
  const parts = new InstancedParts();
  const lp = !!opt.lowPoly;
  const cylG = new THREE.CylinderGeometry(1, 1, 1, lp ? 4 : 6, 1, true).translate(0, 0.5, 0);
  const taperG = new THREE.CylinderGeometry(0.6, 1, 1, lp ? 5 : 8, 1, true).translate(0, 0.5, 0);
  const lanternG = new THREE.CylinderGeometry(0.27, 0.15, 0.55, lp ? 4 : 6).translate(0, 0.275, 0);
  const lanternCapG = new THREE.ConeGeometry(0.32, 0.26, lp ? 4 : 6).translate(0, 0.13, 0);
  const globeG = new THREE.IcosahedronGeometry(0.27, lp ? 0 : 1);
  const boxG = new THREE.BoxGeometry(1, 1, 1).translate(0, 0.5, 0);
  const lit = glow(GLASS, 4.5);
  const painted = surface('paint', { color: '#ffffff' });
  const metal = new THREE.Color('#8e9092');
  const m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), e = new THREE.Euler(), v = new THREE.Vector3(), s = new THREE.Vector3();
  const put = (geo: THREE.BufferGeometry, mat: THREE.Material, x: number, y: number, z: number, sx: number, sy: number, sz: number, ry: number, color?: THREE.Color | string) => {
    e.set(0, ry, 0);
    m4.compose(v.set(x, y, z), q.setFromEuler(e), s.set(sx, sy, sz));
    parts.add(geo, mat, m4, color);
  };
  let lights = 0;
  for (const [x, z, style, mh, color, lum] of unc.json.lights) {
    if (excluded(x, z) || inBuilding(x, z)) continue;
    const y = h(x, z);
    const pc = new THREE.Color(POLE_COLORS[color] ?? POLE_COLORS[0]);
    lights++;
    if (style === 1 || style === 2) {
      // campus post-top: fluted base, slim pole, lantern or globe
      put(taperG, painted, x, y, z, 0.17, 0.6, 0.17, 0, pc);
      put(cylG, painted, x, y, z, 0.06, mh - 0.55, 0.06, 0, pc);
      if (style === 1) {
        put(lanternG, lit, x, y + mh - 0.6, z, 1, 1, 1, 0);
        put(lanternCapG, painted, x, y + mh - 0.06, z, 1, 1, 1, 0, pc);
      } else {
        put(globeG, lit, x, y + mh - 0.3, z, 1, 1.15, 1, 0);
        put(cylG, painted, x, y + mh - 0.6, z, 0.1, 0.06, 0.1, 0, pc);
      }
      posts.push({ x, z, r: 0.17 });
    } else if (style === 3 || style === 4) {
      // cobra head / shoebox on an arm, aimed at the nearest street
      put(cylG, painted, x, y, z, 0.1, mh, 0.1, 0, style === 3 ? metal : pc);
      const a0 = towardRoad(x, z);
      const arm = style === 3 ? 1.8 : 0.5;
      for (let k = 0; k < lum; k++) {
        const a = a0 + (k * Math.PI * 2) / Math.max(1, lum === 3 ? 3 : lum);
        const ca = Math.cos(a), sa = Math.sin(a);
        put(boxG, painted, x + ca * arm / 2, y + mh - 0.05, z + sa * arm / 2, arm, 0.07, 0.07, -a, style === 3 ? metal : pc);
        const hx = x + ca * (arm + 0.3), hz = z + sa * (arm + 0.3);
        put(boxG, painted, hx, y + mh - 0.12, hz, 0.7, 0.16, 0.36, -a, style === 3 ? metal : pc);
        put(boxG, lit, hx, y + mh - 0.15, hz, 0.55, 0.04, 0.28, -a);
      }
      posts.push({ x, z, r: 0.13 });
    } else if (style === 6) {
      // field lights
      put(taperG, painted, x, y, z, 0.32, mh, 0.32, 0, metal);
      const a = towardRoad(x, z) + Math.PI;
      put(boxG, painted, x, y + mh - 0.4, z, 0.5, 1.8, 3.2, -a, metal);
      posts.push({ x, z, r: 0.32 });
    } else {
      put(cylG, painted, x, y, z, 0.07, mh, 0.07, 0, pc);
      put(cylG, lit, x, y + mh, z, 0.18, 0.3, 0.18, 0);
      posts.push({ x, z, r: 0.1 });
    }
  }

  // ---------------- benches ----------------
  const benchGeo = benchGeometry();
  const benchMat = surface('wood', { vertexColors: true });
  const walkPolys = unc.polys.filter((p) => p.kind === UK.SIDEWALK || p.kind === UK.PATIO || p.kind === UK.PAD);
  const walkIndex = new BoxIndex(walkPolys, 32);
  for (const [x, z] of unc.json.benches) {
    if (excluded(x, z) || inBuilding(x, z)) continue;
    const ry = benchFacing(x, z, walkIndex.query(x - 8, z - 8, x + 8, z + 8));
    put(benchGeo, benchMat, x, h(x, z), z, 1, 1, 1, ry);
    // seat footprint (step-on height)
    const c = Math.cos(ry), sn = Math.sin(ry);
    const corner = (u: number, w: number) => [x + u * c + w * sn, z - u * sn + w * c];
    solids.push({ poly: [...corner(-0.8, -0.3), ...corner(0.8, -0.3), ...corner(0.8, 0.3), ...corner(-0.8, 0.3)], rel: 0.46 });
  }

  for (const m of parts.build()) {
    m.castShadow = opt.shadows;
    group.add(m);
  }
  return { object: group, solids, posts, lights };
}

// ---------------------------------------------------------------- helpers

function centroid(r: ArrayLike<number>): [number, number] {
  let x = 0, z = 0;
  const n = r.length / 2;
  for (let i = 0; i < r.length; i += 2) { x += r[i] / n; z += r[i + 1] / n; }
  return [x, z];
}
function ringArea(r: ArrayLike<number>) {
  let s = 0;
  const n = r.length / 2;
  for (let i = 0, j = n - 1; i < n; j = i++) s += r[j * 2] * r[i * 2 + 1] - r[i * 2] * r[j * 2 + 1];
  return s / 2;
}
function perimeter(r: ArrayLike<number>) {
  let s = 0;
  const n = r.length / 2;
  for (let i = 0, j = n - 1; i < n; j = i++) s += Math.hypot(r[i * 2] - r[j * 2], r[i * 2 + 1] - r[j * 2 + 1]);
  return s || 1;
}
function nearestOnSeg(x: number, z: number, ax: number, az: number, bx: number, bz: number): [number, number] {
  const dx = bx - ax, dz = bz - az, l2 = dx * dx + dz * dz || 1;
  const t = Math.max(0, Math.min(1, ((x - ax) * dx + (z - az) * dz) / l2));
  return [ax + dx * t, az + dz * t];
}

/** prism over a ring with per-vertex bottom/top (follows the terrain) */
function extrude(gb: GeoBuilder, ring: ArrayLike<number>, bottom: (x: number, z: number) => number, top: (x: number, z: number) => number, side: THREE.Color, cap: THREE.Color) {
  const n = ring.length / 2;
  const ccw = ringArea(ring) > 0; // +z is south: positive shoelace = clockwise on the map
  const A = new THREE.Vector3(), B = new THREE.Vector3(), C = new THREE.Vector3(), D = new THREE.Vector3();
  for (let i = 0; i < n; i++) {
    const j = (i + 1) % n;
    let ax = ring[i * 2], az = ring[i * 2 + 1], bx = ring[j * 2], bz = ring[j * 2 + 1];
    if (!ccw) { [ax, bx] = [bx, ax]; [az, bz] = [bz, az]; }
    A.set(ax, bottom(ax, az), az); B.set(bx, bottom(bx, bz), bz);
    C.set(bx, top(bx, bz), bz); D.set(ax, top(ax, az), az);
    gb.tri(A, C, B, side);
    gb.tri(A, D, C, side);
  }
  const contour: THREE.Vector2[] = [];
  for (let i = 0; i < n; i++) contour.push(new THREE.Vector2(ring[i * 2], ring[i * 2 + 1]));
  const tris = THREE.ShapeUtils.triangulateShape(contour, []);
  const P = contour.map((p) => new THREE.Vector3(p.x, top(p.x, p.y), p.y));
  for (const [a, b, c] of tris) {
    // face up (+y): with +z south, counter-clockwise when viewed from above means negative shoelace
    const cross = (P[b].x - P[a].x) * (P[c].z - P[a].z) - (P[b].z - P[a].z) * (P[c].x - P[a].x);
    if (cross < 0) gb.tri(P[a], P[b], P[c], cap); else gb.tri(P[a], P[c], P[b], cap);
  }
}

function box(gb: GeoBuilder, x: number, y: number, z: number, sx: number, sy: number, sz: number, c: THREE.Color) {
  gb.add(new THREE.BoxGeometry(sx, sy, sz), new THREE.Matrix4().makeTranslation(x, y + sy / 2, z), c);
}

function resample(p: ArrayLike<number>, step: number): number[] {
  const out = [p[0], p[1]];
  for (let i = 2; i < p.length; i += 2) {
    const ax = p[i - 2], az = p[i - 1], bx = p[i], bz = p[i + 1];
    const n = Math.max(1, Math.ceil(Math.hypot(bx - ax, bz - az) / step));
    for (let k = 1; k <= n; k++) out.push(ax + ((bx - ax) * k) / n, az + ((bz - az) * k) / n);
  }
  return out;
}

/** vertical ribbons along polylines (u = meters along, v = 0..1 up) */
class RibbonBuilder {
  private pos: number[] = [];
  private uv: number[] = [];
  private nor: number[] = [];
  private idx: number[] = [];
  add(pts: number[], base: (x: number, z: number) => number, height: number, _h: (x: number, z: number) => number) {
    let u = 0;
    const start = this.pos.length / 3;
    const n = pts.length / 2;
    for (let i = 0; i < n; i++) {
      const x = pts[i * 2], z = pts[i * 2 + 1];
      if (i > 0) u += Math.hypot(x - pts[i * 2 - 2], z - pts[i * 2 - 1]);
      const a = Math.max(0, i - 1), b = Math.min(n - 1, i + 1);
      const dx = pts[b * 2] - pts[a * 2], dz = pts[b * 2 + 1] - pts[a * 2 + 1], l = Math.hypot(dx, dz) || 1;
      const y = base(x, z);
      this.pos.push(x, y, z, x, y + height, z);
      this.uv.push(u, 0, u, 1);
      this.nor.push(-dz / l, 0, dx / l, -dz / l, 0, dx / l);
      if (i > 0) {
        const k = start + (i - 1) * 2;
        this.idx.push(k, k + 2, k + 1, k + 1, k + 2, k + 3);
      }
    }
  }
  mesh(material: THREE.Material, name: string): THREE.Mesh | null {
    if (!this.idx.length) return null;
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.pos, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(this.nor, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(this.uv, 2));
    g.setIndex(this.idx);
    const m = new THREE.Mesh(g, material);
    m.name = name;
    return m;
  }
}

/** black aluminum picket fence: rails + pickets every ~12 cm, posts every 2.4 m (via texture repeat) */
function picketTexture(): THREE.CanvasTexture {
  const cv = document.createElement('canvas');
  cv.width = 128; cv.height = 64;
  const c = cv.getContext('2d')!;
  c.fillStyle = '#fff';
  c.fillRect(0, 4, 128, 4); // top rail (canvas y down = texture v up after flip)
  c.fillRect(0, 54, 128, 4); // bottom rail
  for (let x = 2; x < 128; x += 16) c.fillRect(x, 0, 3, 60); // pickets
  c.fillRect(0, 0, 6, 64); // post
  const t = new THREE.CanvasTexture(cv);
  t.wrapS = THREE.RepeatWrapping;
  t.repeat.set(1 / 2.4, 1);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

/** collects per-(geometry, material) instance transforms, then makes one InstancedMesh each */
class InstancedParts {
  private groups = new Map<string, { geo: THREE.BufferGeometry; mat: THREE.Material; m: number[]; c: number[]; colored: boolean }>();
  add(geo: THREE.BufferGeometry, mat: THREE.Material, m: THREE.Matrix4, color?: THREE.Color | string) {
    const k = geo.uuid + mat.uuid;
    let g = this.groups.get(k);
    if (!g) this.groups.set(k, (g = { geo, mat, m: [], c: [], colored: false }));
    g.m.push(...m.elements);
    const c = color ? new THREE.Color(color) : new THREE.Color(1, 1, 1);
    if (color) g.colored = true;
    g.c.push(c.r, c.g, c.b);
  }
  build(): THREE.InstancedMesh[] {
    const out: THREE.InstancedMesh[] = [];
    for (const g of this.groups.values()) {
      const n = g.m.length / 16;
      const im = new THREE.InstancedMesh(g.geo, g.mat, n);
      im.instanceMatrix.array.set(g.m);
      if (g.colored) im.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(g.c), 3);
      im.computeBoundingSphere();
      out.push(im);
    }
    return out;
  }
}

/** classic campus bench: wooden slats on black cast-iron ends; local +z = the side you sit facing */
function benchGeometry(): THREE.BufferGeometry {
  const gb = new GeoBuilder();
  const wood = new THREE.Color('#8a5f3c'), iron = new THREE.Color('#1f2224');
  const b = (x: number, y: number, z: number, sx: number, sy: number, sz: number, c: THREE.Color, rx = 0) => {
    const m = new THREE.Matrix4().compose(new THREE.Vector3(x, y, z), new THREE.Quaternion().setFromEuler(new THREE.Euler(rx, 0, 0)), new THREE.Vector3(1, 1, 1));
    gb.add(new THREE.BoxGeometry(sx, sy, sz), m, c);
  };
  for (const zz of [-0.18, -0.06, 0.06, 0.18]) b(0, 0.45, zz, 1.6, 0.04, 0.1, wood);
  for (const yy of [0.62, 0.76]) b(0, yy, -0.27 - (yy - 0.6) * 0.25, 1.6, 0.1, 0.035, wood, -0.25);
  for (const xx of [-0.74, 0.74]) {
    b(xx, 0.22, 0.12, 0.06, 0.44, 0.06, iron);
    b(xx, 0.22, -0.2, 0.06, 0.44, 0.06, iron);
    b(xx, 0.62, -0.26, 0.06, 0.4, 0.05, iron, -0.25);
    b(xx, 0.6, 0.0, 0.06, 0.05, 0.5, iron);
  }
  const g = gb.geometry();
  g.deleteAttribute('wallUv');
  return g;
}

/** a bench beside a path faces it; one on a plaza/sidewalk turns its back to the nearest edge */
function benchFacing(x: number, z: number, near: UncPoly[]): number {
  let best = Infinity, tx = x, tz = z + 1, inside = false;
  for (const p of near) {
    const r = p.rings[0];
    if (pointInRing(x, z, r as unknown as number[])) inside = true;
    const n = r.length / 2;
    for (let i = 0, j = n - 1; i < n; j = i++) {
      const [ex, ez] = nearestOnSeg(x, z, r[j * 2], r[j * 2 + 1], r[i * 2], r[i * 2 + 1]);
      const d = Math.hypot(ex - x, ez - z);
      if (d < best) { best = d; tx = ex; tz = ez; }
    }
  }
  let dx = tx - x, dz = tz - z;
  if (inside) { dx = -dx; dz = -dz; }
  // rotation about y so local +z points along (dx, dz)
  return Math.atan2(dx, dz);
}

/** low fieldstone walls: world-space stone courses on the sides, smoother capstones on top */
function stoneMaterial(): THREE.MeshStandardMaterial {
  const m = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.8, metalness: 0 });
  m.onBeforeCompile = (shader) => {
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vWPos;\nvarying vec3 vWNor;')
      .replace('#include <worldpos_vertex>', '#include <worldpos_vertex>\nvWPos = (modelMatrix * vec4(transformed, 1.0)).xyz;\nvWNor = normalize(mat3(modelMatrix) * objectNormal);');
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', /* glsl */ `#include <common>
        varying vec3 vWPos;
        varying vec3 vWNor;
        float sh21(vec2 p) { p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
        vec2 stones(vec2 p) {
          vec2 i = floor(p), f = fract(p);
          float d1 = 9.0, d2 = 9.0, id = 0.0;
          for (int y = -1; y <= 1; y++) for (int x = -1; x <= 1; x++) {
            vec2 g = vec2(x, y);
            vec2 o = vec2(sh21(i + g), sh21(i + g + 7.7)) * 0.8 + 0.1;
            float d = length(g + o - f);
            if (d < d1) { d2 = d1; d1 = d; id = sh21(i + g + 2.3); } else if (d < d2) d2 = d;
          }
          return vec2(d2 - d1, id);
        }`)
      .replace('#include <color_fragment>', /* glsl */ `#include <color_fragment>
        {
          vec3 wp = mod(vWPos, 400.0);
          float fw = fwidth(wp.y) + fwidth(wp.x);
          float k = 1.0 - smoothstep(0.05, 0.25, fw);
          bool top = abs(vWNor.y) > 0.6;
          vec2 sp = top ? wp.xz / vec2(0.6, 0.35) : vec2((wp.x + wp.z) / 0.42, wp.y / 0.2);
          vec2 st = stones(sp);
          float joint = 1.0 - smoothstep(0.04, top ? 0.06 : 0.14, st.x);
          vec3 tint = mix(vec3(0.82, 0.8, 0.76), vec3(1.14, 1.06, 0.96), st.y);
          diffuseColor.rgb = mix(diffuseColor.rgb, diffuseColor.rgb * tint * (1.0 - 0.5 * joint), k);
          surfH -= joint * 2.0 * k;
          surfRough = top ? 0.7 : 0.85;
        }`);
  };
  m.customProgramCacheKey = () => 'stone-v2';
  return weather(m, 'stone');
}
