import * as THREE from 'three';
import type { TerrainMeta } from './campusTypes';

/**
 * Real-elevation heightfield. Heights are meters above the lowest point in the
 * map (so the game's y=0 is the bottom of the lowest ravine).
 */
export class Terrain {
  readonly nx: number;
  readonly nz: number;
  readonly x0: number;
  readonly z0: number;
  readonly res: number;
  readonly width: number;
  readonly depth: number;
  private readonly h: Float32Array;

  constructor(meta: TerrainMeta | undefined, data: Uint16Array | null, fallbackSize: { w: number; h: number }) {
    if (meta && data) {
      this.nx = meta.nx; this.nz = meta.nz; this.x0 = meta.x0; this.z0 = meta.z0; this.res = meta.res;
      this.h = new Float32Array(data.length);
      for (let i = 0; i < data.length; i++) this.h[i] = data[i] / 10;
    } else {
      // flat fallback
      this.res = 20;
      this.nx = Math.ceil(fallbackSize.w / this.res) + 1;
      this.nz = Math.ceil(fallbackSize.h / this.res) + 1;
      this.x0 = -fallbackSize.w / 2; this.z0 = -fallbackSize.h / 2;
      this.h = new Float32Array(this.nx * this.nz);
    }
    this.width = (this.nx - 1) * this.res;
    this.depth = (this.nz - 1) * this.res;
  }

  /** the height grid as a half-float texture (heights minus `min`, to keep half precision) */
  heightTexture(): { tex: THREE.DataTexture; min: number } {
    let min = Infinity;
    for (const v of this.h) min = Math.min(min, v);
    const data = new Uint16Array(this.h.length);
    for (let i = 0; i < data.length; i++) data[i] = THREE.DataUtils.toHalfFloat(this.h[i] - min);
    const tex = new THREE.DataTexture(data, this.nx, this.nz, THREE.RedFormat, THREE.HalfFloatType);
    tex.minFilter = tex.magFilter = THREE.LinearFilter;
    tex.wrapS = tex.wrapT = THREE.ClampToEdgeWrapping;
    tex.needsUpdate = true;
    return { tex, min };
  }

  /** Bilinear ground height at world x/z (clamped to the map edge). */
  heightAt(x: number, z: number): number {
    let fx = (x - this.x0) / this.res, fz = (z - this.z0) / this.res;
    fx = Math.max(0, Math.min(this.nx - 1.0001, fx));
    fz = Math.max(0, Math.min(this.nz - 1.0001, fz));
    const i = Math.floor(fx), j = Math.floor(fz), ax = fx - i, az = fz - j;
    const k = j * this.nx + i, h = this.h;
    return (h[k] * (1 - ax) + h[k + 1] * ax) * (1 - az) + (h[k + this.nx] * (1 - ax) + h[k + this.nx + 1] * ax) * az;
  }

  /**
   * Level the ground inside a polygon to `height`, blending back to the real
   * terrain over `feather` meters outside it. Used under landmarks (Kenan's
   * field, the Pit, plinths). Must run before meshes are built.
   */
  flatten(poly: number[], height: number, feather: number) {
    let x0 = Infinity, x1 = -Infinity, z0 = Infinity, z1 = -Infinity;
    for (let i = 0; i < poly.length; i += 2) {
      x0 = Math.min(x0, poly[i]); x1 = Math.max(x1, poly[i]);
      z0 = Math.min(z0, poly[i + 1]); z1 = Math.max(z1, poly[i + 1]);
    }
    const i0 = Math.max(0, Math.floor((x0 - feather - this.x0) / this.res)), i1 = Math.min(this.nx - 1, Math.ceil((x1 + feather - this.x0) / this.res));
    const j0 = Math.max(0, Math.floor((z0 - feather - this.z0) / this.res)), j1 = Math.min(this.nz - 1, Math.ceil((z1 + feather - this.z0) / this.res));
    const n = poly.length / 2;
    for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) {
      const x = this.x0 + i * this.res, z = this.z0 + j * this.res;
      let inside = false, d2 = Infinity;
      for (let a = 0, b = n - 1; a < n; b = a++) {
        const ax = poly[a * 2], az = poly[a * 2 + 1], bx = poly[b * 2], bz = poly[b * 2 + 1];
        if (az > z !== bz > z && x < ((bx - ax) * (z - az)) / (bz - az) + ax) inside = !inside;
        const dx = bx - ax, dz = bz - az, l2 = dx * dx + dz * dz || 1;
        const t = Math.max(0, Math.min(1, ((x - ax) * dx + (z - az) * dz) / l2));
        const ex = ax + t * dx - x, ez = az + t * dz - z;
        d2 = Math.min(d2, ex * ex + ez * ez);
      }
      const d = inside ? 0 : Math.sqrt(d2);
      if (d >= feather && !inside) continue;
      const w = inside ? 1 : 1 - THREE.MathUtils.smoothstep(d, 0, feather);
      const k = j * this.nx + i;
      this.h[k] = this.h[k] + (height - this.h[k]) * w;
    }
  }

  /** Rewrite every height sample inside a world rectangle: fn(x, z, h) returns the new height. */
  reshape(x0: number, z0: number, x1: number, z1: number, fn: (x: number, z: number, h: number) => number) {
    const i0 = Math.max(0, Math.floor((x0 - this.x0) / this.res)), i1 = Math.min(this.nx - 1, Math.ceil((x1 - this.x0) / this.res));
    const j0 = Math.max(0, Math.floor((z0 - this.z0) / this.res)), j1 = Math.min(this.nz - 1, Math.ceil((z1 - this.z0) / this.res));
    for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) {
      const k = j * this.nx + i;
      this.h[k] = fn(this.x0 + i * this.res, this.z0 + j * this.res, this.h[k]);
    }
  }

  /** Average ground height inside / under a flat point list (samples vertices + centroid). */
  meanUnder(flat: number[]): number {
    let s = 0, cx = 0, cz = 0;
    const n = flat.length / 2;
    for (let i = 0; i < flat.length; i += 2) { s += this.heightAt(flat[i], flat[i + 1]); cx += flat[i]; cz += flat[i + 1]; }
    return (s + this.heightAt(cx / n, cz / n) * 2) / (n + 2);
  }

  /** Min/max ground height under a flat point list. */
  rangeUnder(flat: number[]): [number, number] {
    let lo = Infinity, hi = -Infinity;
    for (let i = 0; i < flat.length; i += 2) {
      const v = this.heightAt(flat[i], flat[i + 1]);
      if (v < lo) lo = v;
      if (v > hi) hi = v;
    }
    return [lo, hi];
  }

  /**
   * Grid mesh; `step` > 1 skips samples for low-end devices. UVs span the map
   * 0..1 (v=0 at north). `holes` are convex polygons cut exactly out of the
   * mesh (e.g. the sunken Pit, whose own model fills the opening).
   */
  buildGeometry(step = 1, holes: number[][] = []): THREE.BufferGeometry {
    const cols = Math.floor((this.nx - 1) / step) + 1, rows = Math.floor((this.nz - 1) / step) + 1;
    const pos: number[] = new Array(cols * rows * 3);
    const uv: number[] = new Array(cols * rows * 2);
    for (let j = 0; j < rows; j++) for (let i = 0; i < cols; i++) {
      const gi = i * step, gj = j * step, k = j * cols + i;
      pos[k * 3] = this.x0 + gi * this.res;
      pos[k * 3 + 1] = this.h[gj * this.nx + gi];
      pos[k * 3 + 2] = this.z0 + gj * this.res;
      uv[k * 2] = (gi * this.res) / this.width;
      uv[k * 2 + 1] = 1 - (gj * this.res) / this.depth;
    }
    const cut = holes.map((p) => new ConvexCut(p));
    const idx: number[] = [];
    const tri = (a: number, b: number, c: number) => {
      if (cut.length) {
        const ax = pos[a * 3], az = pos[a * 3 + 2], bx = pos[b * 3], bz = pos[b * 3 + 2], cx = pos[c * 3], cz = pos[c * 3 + 2];
        const h = cut.find((q) => q.touches(Math.min(ax, bx, cx), Math.min(az, bz, cz), Math.max(ax, bx, cx), Math.max(az, bz, cz)));
        if (h) {
          const pts = [[ax, pos[a * 3 + 1], az], [bx, pos[b * 3 + 1], bz], [cx, pos[c * 3 + 1], cz]];
          for (const piece of h.subtract(pts)) {
            const base = pos.length / 3;
            for (const [x, y, z] of piece) {
              pos.push(x, y, z);
              uv.push((x - this.x0) / this.width, 1 - (z - this.z0) / this.depth);
            }
            for (let t = 1; t < piece.length - 1; t++) idx.push(base, base + t, base + t + 1);
          }
          return;
        }
      }
      idx.push(a, b, c);
    };
    for (let j = 0; j < rows - 1; j++) for (let i = 0; i < cols - 1; i++) {
      const a = j * cols + i, b = a + 1, c = a + cols, d = c + 1;
      // CCW seen from above (+y)
      tri(a, c, b);
      tri(b, c, d);
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
    g.setIndex(idx);
    g.computeVertexNormals();
    g.computeBoundingSphere();
    return g;
  }
}

type P3 = number[]; // [x, y, z]

/** A convex polygon that can be subtracted from triangles (y is interpolated linearly). */
class ConvexCut {
  private readonly e: { ax: number; az: number; nx: number; nz: number }[] = [];
  private readonly box: [number, number, number, number];
  constructor(poly: number[]) {
    const n = poly.length / 2;
    let cx = 0, cz = 0;
    for (let i = 0; i < n; i++) { cx += poly[i * 2] / n; cz += poly[i * 2 + 1] / n; }
    let x0 = Infinity, z0 = Infinity, x1 = -Infinity, z1 = -Infinity;
    for (let i = 0; i < n; i++) {
      const ax = poly[i * 2], az = poly[i * 2 + 1], bx = poly[((i + 1) % n) * 2], bz = poly[((i + 1) % n) * 2 + 1];
      let nx = bz - az, nz = -(bx - ax);
      // outward normal: away from the centroid
      if ((cx - ax) * nx + (cz - az) * nz > 0) { nx = -nx; nz = -nz; }
      this.e.push({ ax, az, nx, nz });
      x0 = Math.min(x0, ax); x1 = Math.max(x1, ax); z0 = Math.min(z0, az); z1 = Math.max(z1, az);
    }
    this.box = [x0, z0, x1, z1];
  }
  touches(x0: number, z0: number, x1: number, z1: number) {
    const b = this.box;
    return x1 > b[0] && x0 < b[2] && z1 > b[1] && z0 < b[3];
  }
  /** triangle minus this polygon, as convex pieces (same winding as the input) */
  subtract(tri: P3[]): P3[][] {
    const out: P3[][] = [];
    let rest: P3[] = tri;
    for (const e of this.e) {
      const f = (p: P3) => (p[0] - e.ax) * e.nx + (p[2] - e.az) * e.nz; // > 0 outside
      const outside = clip(rest, (p) => f(p));
      if (outside.length >= 3) out.push(outside);
      rest = clip(rest, (p) => -f(p));
      if (rest.length < 3) break;
    }
    return out;
  }
}

/** Sutherland–Hodgman: keep the part where f >= 0. */
function clip(poly: P3[], f: (p: P3) => number): P3[] {
  const out: P3[] = [];
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i], b = poly[(i + 1) % poly.length];
    const fa = f(a), fb = f(b);
    if (fa >= 0) out.push(a);
    if ((fa >= 0) !== (fb >= 0)) {
      const t = fa / (fa - fb);
      out.push([a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t]);
    }
  }
  return out;
}
