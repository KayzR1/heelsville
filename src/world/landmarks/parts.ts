import * as THREE from 'three';
import type { UncData } from '../uncData';
import type { Campus, CampusBuilding, Flat, NamedFeature } from '../campusTypes';
import type { Terrain } from '../terrain';
import { GeoBuilder } from '../geoBuilder';
import { flatRoof, orientedRect, pitchedRoof } from '../buildings';
import { WallStyle } from '../buildings';

// ---------------------------------------------------------------- types

export interface LandmarkContext {
  campus: Campus;
  terrain: Terrain;
  buildingsById: Map<string, CampusBuilding>;
  /** shared facade material (vertex colors + window shader) */
  material: THREE.Material;
  shadows: boolean;
  /** UNC Facilities GIS survey, when baked (exact stadium footprints etc.) */
  unc?: UncData | null;
  /** UNC's real light poles are already placed (skip invented street lamps) */
  surveyLights?: boolean;
}

export interface Collider {
  /** world-space footprint polygon (flat x,z pairs) */
  poly: Flat;
  bottom: number;
  top: number;
}

export interface LandmarkBuilt {
  object: THREE.Object3D;
  colliders: Collider[];
  /** where the player stands to interact (quests use this) */
  interact?: THREE.Vector3;
  /** per-frame animation hook */
  update?(dt: number, time: number): void;
  /** walkable surface height at a world x/z (e.g. Kenan's stands), or null where it has none */
  groundAt?(x: number, z: number): number | null;
  /** named sub-objects quests can animate (e.g. the bell) */
  parts?: Record<string, THREE.Object3D>;
}

export interface LandmarkPlan {
  /** world x/z used for discovery, minimap dot, fast travel */
  anchor: { x: number; z: number };
  /** discovery radius in meters */
  radius: number;
  /** OSM building ids this landmark replaces */
  replaces?: string[];
  /** also drop every OSM building whose centroid is inside this polygon */
  replaceInside?: Flat;
  /** buildings to add in place of dropped ones (e.g. the real part of an OSM outline drawn over the landmark) */
  addBuildings?: CampusBuilding[];
  /** terrain leveling (applied before anything is meshed) */
  flatten?: { poly: Flat; height: number; feather: number }[];
  /** keep trees out of these circles */
  clearTrees?: { x: number; z: number; r: number }[];
  /** custom ground shaping, run after every landmark's flatten */
  shapeGround?(terrain: Terrain): void;
  /** convex polygons cut out of the terrain mesh (the landmark model fills them) */
  holes?: Flat[];
  /** ground-height changes for gameplay only, applied after meshes are built (e.g. the Pit floor) */
  physicsGround?: { poly: Flat; height: number }[];
  build(ctx: LandmarkContext): LandmarkBuilt;
}

export interface LandmarkDef {
  id: string;
  title: string;
  fact: string;
  /** Called once with the raw data; return null if the landmark isn't in the data. */
  plan(ctx: Omit<LandmarkContext, 'material' | 'shadows'>, named: NamedFeature | undefined): LandmarkPlan | null;
}

// ---------------------------------------------------------------- local frames

/**
 * A local coordinate frame fitted to a footprint: origin at the oriented
 * bounding-box center, +x along the long axis, +z across it. `rotY` is what
 * to set on the Object3D so local geometry lands in world space.
 */
export class Frame {
  readonly cx: number;
  readonly cz: number;
  readonly ux: number;
  readonly uz: number;
  readonly hl: number; // half length (local x)
  readonly hw: number; // half width (local z)
  readonly rotY: number;

  constructor(cx: number, cz: number, ux: number, uz: number, hl: number, hw: number) {
    this.cx = cx; this.cz = cz; this.ux = ux; this.uz = uz; this.hl = hl; this.hw = hw;
    this.rotY = Math.atan2(-uz, ux);
  }
  static fromFootprint(fp: Flat): Frame {
    const r = orientedRect(fp);
    return new Frame(r.cx, r.cz, r.ux, r.uz, r.hl, r.hw);
  }
  static at(x: number, z: number, angle = 0, hl = 0, hw = 0): Frame {
    return new Frame(x, z, Math.cos(angle), -Math.sin(angle), hl, hw);
  }
  /** local (u along +x, v along +z) -> world x/z */
  toWorld(u: number, v: number): [number, number] {
    return [this.cx + this.ux * u - this.uz * v, this.cz + this.uz * u + this.ux * v];
  }
  toLocal(x: number, z: number): [number, number] {
    const dx = x - this.cx, dz = z - this.cz;
    return [dx * this.ux + dz * this.uz, -dx * this.uz + dz * this.ux];
  }
  /** rotate the frame by 90° steps so local -z faces (roughly) toward a world point. Returns a new frame. */
  facing(x: number, z: number): Frame {
    const [lu, lv] = this.toLocal(x, z);
    // candidate "front" directions in local space: -z, +x, +z, -x
    const cands: [number, number, number][] = [[0, -1, 0], [1, 0, 1], [0, 1, 2], [-1, 0, 3]];
    let best = cands[0], bd = -Infinity;
    for (const c of cands) { const d = c[0] * lu + c[1] * lv; if (d > bd) { bd = d; best = c; } }
    let f: Frame = this;
    for (let k = 0; k < best[2]; k++) f = new Frame(f.cx, f.cz, -f.uz, f.ux, f.hw, f.hl); // rotate +90° (local x -> local z)
    return f;
  }
  /** world-space rectangle polygon for a local box */
  rect(u0: number, v0: number, u1: number, v1: number): Flat {
    return [[u0, v0], [u1, v0], [u1, v1], [u0, v1]].flatMap(([u, v]) => this.toWorld(u, v));
  }
  place(obj: THREE.Object3D, y: number) {
    obj.position.set(this.cx, y, this.cz);
    obj.rotation.y = this.rotY;
    return obj;
  }
}

export function circlePoly(x: number, z: number, r: number, n = 16): Flat {
  const out: Flat = [];
  for (let i = 0; i < n; i++) { const a = (i / n) * Math.PI * 2; out.push(x + Math.cos(a) * r, z - Math.sin(a) * r); }
  return out;
}

export function centroidOf(f: Flat): [number, number] {
  let x = 0, z = 0;
  for (let i = 0; i < f.length; i += 2) { x += f[i]; z += f[i + 1]; }
  return [x / (f.length / 2), z / (f.length / 2)];
}

// ---------------------------------------------------------------- primitives (local coords)

const M = new THREE.Matrix4();
const Q = new THREE.Quaternion();
const UP = new THREE.Vector3(0, 1, 0);
export function mat(x: number, y: number, z: number, ry = 0, sx = 1, sy = 1, sz = 1): THREE.Matrix4 {
  return M.compose(new THREE.Vector3(x, y, z), Q.setFromAxisAngle(UP, ry), new THREE.Vector3(sx, sy, sz));
}

const boxGeo = new THREE.BoxGeometry(1, 1, 1).translate(0, 0.5, 0);
/** Axis-aligned (or ry-rotated) box with its bottom at y0. */
export function box(gb: GeoBuilder, x: number, y0: number, z: number, sx: number, sy: number, sz: number, color: string | THREE.Color, ry = 0) {
  gb.add(boxGeo, mat(x, y0, z, ry, sx, sy, sz), color);
}

export function cyl(gb: GeoBuilder, x: number, y0: number, z: number, rTop: number, rBot: number, h: number, seg: number, color: string | THREE.Color, open = false) {
  const g = new THREE.CylinderGeometry(rTop, rBot, h, seg, 1, open).translate(0, h / 2, 0);
  gb.add(g, mat(x, y0, z), color, seg <= 12);
  g.dispose();
}

/** Simple classical column: plinth, slightly tapered shaft, capital. */
export function column(gb: GeoBuilder, x: number, y0: number, z: number, h: number, r: number, color: string) {
  box(gb, x, y0, z, r * 2.6, h * 0.05, r * 2.6, color);
  cyl(gb, x, y0 + h * 0.05, z, r * 0.86, r, h * 0.88, 10, color);
  box(gb, x, y0 + h * 0.93, z, r * 2.5, h * 0.07, r * 2.5, color);
}

export function columnRing(gb: GeoBuilder, cx: number, y0: number, cz: number, R: number, count: number, h: number, r: number, color: string, start = 0) {
  for (let i = 0; i < count; i++) {
    const a = start + (i / count) * Math.PI * 2;
    column(gb, cx + Math.cos(a) * R, y0, cz + Math.sin(a) * R, h, r, color);
  }
}

/** Columns in a straight row from (x0,z0) to (x1,z1), inclusive. */
export function colonnade(gb: GeoBuilder, x0: number, z0: number, x1: number, z1: number, y0: number, count: number, h: number, r: number, color: string) {
  for (let i = 0; i < count; i++) {
    const t = count === 1 ? 0.5 : i / (count - 1);
    column(gb, x0 + (x1 - x0) * t, y0, z0 + (z1 - z0) * t, h, r, color);
  }
}

/** Revolved profile: points are [radius, height] from bottom to top. */
export function lathe(gb: GeoBuilder, x: number, y0: number, z: number, profile: [number, number][], seg: number, color: string | THREE.Color, smooth = false) {
  const g = new THREE.LatheGeometry(profile.map(([r, y]) => new THREE.Vector2(Math.max(0.001, r), y)), seg);
  gb.add(g, mat(x, y0, z), color, !smooth);
  g.dispose();
}

export function dome(gb: GeoBuilder, x: number, y0: number, z: number, r: number, heightScale: number, color: string, seg = 20) {
  const prof: [number, number][] = [];
  const n = 8;
  for (let i = 0; i <= n; i++) {
    const a = (i / n) * (Math.PI / 2);
    prof.push([Math.cos(a) * r, Math.sin(a) * r * heightScale]);
  }
  lathe(gb, x, y0, z, prof, seg, color, true);
}

/**
 * Triangular pediment facing local -z (or rotated by ry), centered on x/z,
 * base at y0, `w` wide, `d` deep, `rise` tall.
 */
export function pediment(gb: GeoBuilder, x: number, y0: number, z: number, w: number, d: number, rise: number, color: string, ry = 0) {
  const shape = new THREE.Shape([new THREE.Vector2(-w / 2, 0), new THREE.Vector2(w / 2, 0), new THREE.Vector2(0, rise)]);
  const g = new THREE.ExtrudeGeometry(shape, { depth: d, bevelEnabled: false }).translate(0, 0, -d / 2);
  gb.add(g, mat(x, y0, z, ry), color);
  g.dispose();
}

/** Octagonal cupola with a small dome and finial (South Building, Old Well style). */
export function cupola(gb: GeoBuilder, x: number, y0: number, z: number, r: number, h: number, body: string, roof: string) {
  box(gb, x, y0, z, r * 2.4, h * 0.25, r * 2.4, body);
  cyl(gb, x, y0 + h * 0.25, z, r, r, h * 0.45, 8, body);
  cyl(gb, x, y0 + h * 0.7, z, r * 1.15, r * 1.15, h * 0.06, 8, body);
  dome(gb, x, y0 + h * 0.76, z, r * 1.05, 0.9, roof, 12);
  cyl(gb, x, y0 + h * 0.76 + r * 0.9, z, 0.04 * h, 0.06 * h, h * 0.35, 6, roof);
  lathe(gb, x, y0 + h * 0.76 + r * 0.9 + h * 0.35, z, [[0, 0], [0.1 * h, 0.05 * h], [0, 0.2 * h]], 6, roof);
}

/**
 * Brick block with windows: 4 walls around a local rectangle, optional trim
 * band, and a flat or hipped/gabled roof. Returns the top (eave) height.
 */
export function block(gb: GeoBuilder, o: {
  cx?: number; cz?: number; hl: number; hw: number; y0: number; h: number;
  wall: string | THREE.Color; trim?: string; style?: WallStyle;
  roof?: 'flat' | 'hipped' | 'gabled'; roofColor?: string; roofRise?: number;
}): number {
  const cx = o.cx ?? 0, cz = o.cz ?? 0;
  const wall = typeof o.wall === 'string' ? new THREE.Color(o.wall) : o.wall;
  const trimH = o.trim ? 0.6 : 0;
  const top = o.y0 + o.h;
  // positive-area corner order => outward is to the right of travel
  const c = [[cx - o.hl, cz - o.hw], [cx + o.hl, cz - o.hw], [cx + o.hl, cz + o.hw], [cx - o.hl, cz + o.hw]];
  let u = 0;
  for (let i = 0; i < 4; i++) {
    const [ax, az] = c[i], [bx, bz] = c[(i + 1) % 4];
    const len = Math.hypot(bx - ax, bz - az);
    gb.wallQuad(ax, az, bx, bz, o.y0, top - trimH, u, len, o.y0, o.h, o.style ?? WallStyle.Campus, wall);
    if (trimH) gb.wallQuad(ax, az, bx, bz, top - trimH, top, u, len, o.y0, -1, 0, new THREE.Color(o.trim));
    u += len;
  }
  const roofC = new THREE.Color(o.roofColor ?? '#5d5a57');
  if (!o.roof || o.roof === 'flat') flatRoof(gb, { p: c.flat() }, top, roofC);
  else pitchedRoof(gb, c.flat(), top, o.roofRise ?? Math.min(4, o.hw * 0.6), o.roof === 'hipped', roofC, wall);
  return top;
}

/** Footprint-fitted frame, front facing a target landmark (or north). */
export function frameFor(named: NamedFeature, toward?: { x: number; z: number }) {
  const f = Frame.fromFootprint(named.fp!);
  return toward ? f.facing(toward.x, toward.z) : f.facing(f.cx, f.cz - 100);
}

export function simplePlan(named: NamedFeature, f: Frame, radius: number, build: LandmarkPlan['build']): LandmarkPlan {
  return { anchor: { x: f.cx, z: f.cz }, radius, replaces: [named.osm], clearTrees: [{ x: f.cx, z: f.cz, r: Math.max(f.hl, f.hw) * 0.8 }], build };
}


export { GeoBuilder, WallStyle };

/** Turn a GeoBuilder into a shadow-casting mesh with the shared facade material. */
export function toMesh(gb: GeoBuilder, ctx: LandmarkContext, name: string): THREE.Mesh {
  const m = new THREE.Mesh(gb.geometry(), ctx.material);
  m.name = name;
  m.castShadow = ctx.shadows;
  m.receiveShadow = ctx.shadows;
  return m;
}
