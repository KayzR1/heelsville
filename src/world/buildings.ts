import * as THREE from 'three';
import type { CampusBuilding } from './campusTypes';
import type { Terrain } from './terrain';
import { PALETTE } from '../game/config';
import { mulberry32 } from './groundTexture';

export interface PlacedBuilding {
  b: CampusBuilding;
  base: number; // world y of the wall bottom
  top: number; // world y of the roof
}

function safeColor(css: string | undefined, fallback: string): THREE.Color {
  if (css) {
    const s = css.trim().toLowerCase();
    if (/^#?[0-9a-f]{6}$/.test(s) || /^#?[0-9a-f]{3}$/.test(s)) return new THREE.Color(s.startsWith('#') ? s : '#' + s);
    if (s in THREE.Color.NAMES) return new THREE.Color(s as keyof typeof THREE.Color.NAMES);
  }
  return new THREE.Color(fallback);
}

/** Pre-compute where each building sits on the hills. */
export function placeBuildings(list: CampusBuilding[], terrain: Terrain): PlacedBuilding[] {
  return list.map((b) => {
    const [lo, hi] = terrain.rangeUnder(b.p);
    // walls start slightly below the lowest corner so hillside buildings never float;
    // height is measured from the average grade.
    const base = lo - 0.6;
    const top = (lo + hi) / 2 + b.h;
    return { b, base, top: Math.max(top, hi + 2.5) };
  });
}

/**
 * Extrude footprints and merge them into a grid of chunk meshes (one draw
 * call each, frustum-culled individually). Vertex colors carry brick/trim/roof.
 */
export function buildBuildingChunks(
  placed: PlacedBuilding[],
  material: THREE.Material,
  chunkSize = 600,
): THREE.Group {
  const group = new THREE.Group();
  group.name = 'buildings';
  const buckets = new Map<string, PlacedBuilding[]>();
  for (const pb of placed) {
    const p = pb.b.p;
    let cx = 0, cz = 0;
    for (let i = 0; i < p.length; i += 2) { cx += p[i]; cz += p[i + 1]; }
    cx /= p.length / 2; cz /= p.length / 2;
    const key = `${Math.floor(cx / chunkSize)},${Math.floor(cz / chunkSize)}`;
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

function buildGeometry(list: PlacedBuilding[]): THREE.BufferGeometry {
  const pos: number[] = [];
  const nor: number[] = [];
  const col: number[] = [];
  /** wall-space coordinates for the window shader: (u along wall in m, height above base in m) + building height */
  const wall: number[] = [];

  const trim = new THREE.Color(PALETTE.trim);
  for (const { b, base, top } of list) {
    const rnd = mulberry32(hash(b.id));
    const wallC = safeColor(b.col, PALETTE.brickVariants[Math.floor(rnd() * PALETTE.brickVariants.length)]);
    if (!b.col) wallC.offsetHSL((rnd() - 0.5) * 0.02, (rnd() - 0.5) * 0.06, (rnd() - 0.5) * 0.05);
    const roofC = safeColor(b.rcol, PALETTE.roof);
    roofC.offsetHSL(0, 0, (rnd() - 0.5) * 0.06);
    const bottom = b.mh !== undefined ? base + 0.6 + b.mh : base;
    const height = top - bottom;
    const trimH = Math.min(0.7, height * 0.08);

    const rings = [b.p, ...(b.holes ?? [])];
    for (const ring of rings) {
      const n = ring.length / 2;
      let u = 0;
      for (let i = 0; i < n; i++) {
        const ax = ring[i * 2], az = ring[i * 2 + 1];
        const bx = ring[((i + 1) % n) * 2], bz = ring[((i + 1) % n) * 2 + 1];
        const dx = bx - ax, dz = bz - az;
        const len = Math.hypot(dx, dz);
        if (len < 0.01) continue;
        // outward normal for our ring orientation (see osm-to-campus orient())
        const nx = dz / len, nz = -dx / len;
        // main wall + trim band at the top
        const bands: [number, number, THREE.Color][] = [[bottom, top - trimH, wallC], [top - trimH, top, trim]];
        for (const [y0, y1, c] of bands) {
          // A0, A1, B1, A0, B1, B0  (CCW seen from outside)
          const quad = [[ax, y0, az, u], [ax, y1, az, u], [bx, y1, bz, u + len], [ax, y0, az, u], [bx, y1, bz, u + len], [bx, y0, bz, u + len]];
          for (const [x, y, z, uu] of quad) {
            pos.push(x, y, z);
            nor.push(nx, 0, nz);
            col.push(c.r, c.g, c.b);
            wall.push(uu, y - bottom, c === trim ? -1 : height);
          }
        }
        u += len;
      }
    }

    // roof
    const contour = toVec2(b.p);
    const holes = (b.holes ?? []).map(toVec2);
    const tris = THREE.ShapeUtils.triangulateShape(contour, holes);
    const all = contour.concat(...holes);
    for (const [i0, i1, i2] of tris) {
      const p0 = all[i0], p1 = all[i1], p2 = all[i2];
      // make it face up: cross((p1-p0),(p2-p0)).y must be > 0  =>  in x/z terms
      const cy = (p2.x - p0.x) * (p1.y - p0.y) - (p1.x - p0.x) * (p2.y - p0.y);
      const order = cy > 0 ? [p0, p1, p2] : [p0, p2, p1];
      for (const p of order) {
        pos.push(p.x, top, p.y);
        nor.push(0, 1, 0);
        col.push(roofC.r, roofC.g, roofC.b);
        wall.push(0, 0, -1);
      }
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
  g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  g.setAttribute('wallUv', new THREE.Float32BufferAttribute(wall, 3));
  g.computeBoundingSphere();
  g.computeBoundingBox();
  return g;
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

