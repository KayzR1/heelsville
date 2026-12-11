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

  /** Bilinear ground height at world x/z (clamped to the map edge). */
  heightAt(x: number, z: number): number {
    let fx = (x - this.x0) / this.res, fz = (z - this.z0) / this.res;
    fx = Math.max(0, Math.min(this.nx - 1.0001, fx));
    fz = Math.max(0, Math.min(this.nz - 1.0001, fz));
    const i = Math.floor(fx), j = Math.floor(fz), ax = fx - i, az = fz - j;
    const k = j * this.nx + i, h = this.h;
    return (h[k] * (1 - ax) + h[k + 1] * ax) * (1 - az) + (h[k + this.nx] * (1 - ax) + h[k + this.nx + 1] * ax) * az;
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

  /** Grid mesh; `step` > 1 skips samples for low-end devices. UVs span the map 0..1 (v=0 at north). */
  buildGeometry(step = 1): THREE.BufferGeometry {
    const cols = Math.floor((this.nx - 1) / step) + 1, rows = Math.floor((this.nz - 1) / step) + 1;
    const pos = new Float32Array(cols * rows * 3);
    const uv = new Float32Array(cols * rows * 2);
    for (let j = 0; j < rows; j++) for (let i = 0; i < cols; i++) {
      const gi = i * step, gj = j * step, k = j * cols + i;
      pos[k * 3] = this.x0 + gi * this.res;
      pos[k * 3 + 1] = this.h[gj * this.nx + gi];
      pos[k * 3 + 2] = this.z0 + gj * this.res;
      uv[k * 2] = (gi * this.res) / this.width;
      uv[k * 2 + 1] = 1 - (gj * this.res) / this.depth;
    }
    const idx = new Uint32Array((cols - 1) * (rows - 1) * 6);
    let o = 0;
    for (let j = 0; j < rows - 1; j++) for (let i = 0; i < cols - 1; i++) {
      const a = j * cols + i, b = a + 1, c = a + cols, d = c + 1;
      // CCW seen from above (+y)
      idx[o++] = a; idx[o++] = c; idx[o++] = b;
      idx[o++] = b; idx[o++] = c; idx[o++] = d;
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    g.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
    g.setIndex(new THREE.BufferAttribute(idx, 1));
    g.computeVertexNormals();
    g.computeBoundingSphere();
    return g;
  }
}
