import * as THREE from 'three';
import { surface } from '../render/surface';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import type { Terrain } from '../world/terrain';
import { CAROLINA_BLUE } from '../game/config';

/** A polyline with arc length, for things that run along a route. */
export class Route {
  readonly xs: number[] = [];
  readonly zs: number[] = [];
  readonly s: number[] = [0];
  constructor(pts: [number, number][]) {
    for (const [x, z] of pts) { this.xs.push(x); this.zs.push(z); }
    for (let i = 1; i < pts.length; i++) this.s.push(this.s[i - 1] + Math.hypot(this.xs[i] - this.xs[i - 1], this.zs[i] - this.zs[i - 1]));
  }
  get length() { return this.s[this.s.length - 1]; }
  /** point and unit direction at distance d */
  at(d: number, out: { x: number; z: number; dx: number; dz: number }) {
    const s = this.s, n = s.length;
    d = Math.max(0, Math.min(this.length, d));
    let lo = 0, hi = n - 1;
    while (hi - lo > 1) { const m = (lo + hi) >> 1; if (s[m] <= d) lo = m; else hi = m; }
    const l = s[hi] - s[lo] || 1, t = (d - s[lo]) / l;
    const dx = this.xs[hi] - this.xs[lo], dz = this.zs[hi] - this.zs[lo], dl = Math.hypot(dx, dz) || 1;
    out.x = this.xs[lo] + dx * t; out.z = this.zs[lo] + dz * t; out.dx = dx / dl; out.dz = dz / dl;
    return out;
  }
}

/**
 * Students rushing Franklin Street: low-poly runners (2 draw calls, instanced)
 * spread across the route, running at their own pace, then milling around the
 * bonfire at the finish.
 */
export class Crowd {
  readonly group = new THREE.Group();
  private readonly bodies: THREE.InstancedMesh;
  private readonly heads: THREE.InstancedMesh;
  private readonly people: { s: number; off: number; v: number; ph: number; ang: number; rad: number }[] = [];
  private readonly m = new THREE.Matrix4();
  private readonly q = new THREE.Quaternion();
  private readonly e = new THREE.Euler();
  private readonly p = new THREE.Vector3();
  private readonly one = new THREE.Vector3(1, 1, 1);
  private readonly pt = { x: 0, z: 0, dx: 0, dz: 1 };

  constructor(private readonly route: Route, private readonly terrain: Terrain, count: number, shadows: boolean) {
    // body = legs + torso + arms, vertex-colored (pants navy, shirt white so the instance color tints it)
    const part = (w: number, h: number, d: number, x: number, y: number, c: string) => {
      const g = new THREE.BoxGeometry(w, h, d).translate(x, y, 0).toNonIndexed();
      const col = new THREE.Color(c), arr = new Float32Array(g.attributes.position.count * 3);
      for (let i = 0; i < arr.length; i += 3) { arr[i] = col.r; arr[i + 1] = col.g; arr[i + 2] = col.b; }
      g.setAttribute('color', new THREE.BufferAttribute(arr, 3));
      g.deleteAttribute('uv');
      return g;
    };
    const body = mergeGeometries([
      part(0.16, 0.82, 0.18, -0.1, 0.41, '#3a4660'), part(0.16, 0.82, 0.18, 0.1, 0.41, '#3a4660'),
      part(0.42, 0.56, 0.24, 0, 1.1, '#ffffff'), part(0.11, 0.55, 0.12, -0.27, 1.12, '#ffffff'), part(0.11, 0.55, 0.12, 0.27, 1.12, '#ffffff'),
    ])!;
    this.bodies = new THREE.InstancedMesh(body, surface('fabric', { vertexColors: true, flatShading: true }), count);
    this.heads = new THREE.InstancedMesh(new THREE.BoxGeometry(0.24, 0.26, 0.24).translate(0, 1.55, 0), surface('skin', { flatShading: true }), count);
    const shirts = [CAROLINA_BLUE, CAROLINA_BLUE, CAROLINA_BLUE, '#f4f1ea', '#13294b', '#a9cbe5', '#5b8fbf'].map((c) => new THREE.Color(c));
    const skins = ['#f1c9a5', '#d9a27c', '#b47e57', '#8d5a3b', '#5e3b26', '#e8b48f'].map((c) => new THREE.Color(c));
    for (let i = 0; i < count; i++) {
      const r = (k: number) => { const x = Math.sin(i * 12.9898 + k * 78.233) * 43758.5453; return x - Math.floor(x); };
      this.people.push({ s: r(1) * 150 - 25, off: (r(2) - 0.5) * 12, v: 4.3 + r(3) * 3.2, ph: r(4) * 7, ang: r(5) * Math.PI * 2, rad: 7 + r(6) * 14 });
      this.bodies.setColorAt(i, shirts[i % shirts.length]);
      this.heads.setColorAt(i, skins[(i * 7) % skins.length]);
    }
    for (const im of [this.bodies, this.heads]) { im.castShadow = shadows; im.frustumCulled = false; }
    this.group.add(this.bodies, this.heads);
    this.group.name = 'crowd';
  }

  update(dt: number, time: number) {
    const L = this.route.length, end = this.route.at(L, { x: 0, z: 0, dx: 0, dz: 0 });
    for (let i = 0; i < this.people.length; i++) {
      const pp = this.people[i];
      let x: number, z: number, yaw: number, run = 1;
      if (pp.s < L) {
        pp.s += pp.v * dt;
        const a = this.route.at(pp.s, this.pt);
        // ease off the side near the finish so they fan out into a crowd
        const off = pp.off * (1 + Math.max(0, (pp.s - (L - 40)) / 40) * 1.5);
        x = a.x - a.dz * off; z = a.z + a.dx * off;
        yaw = Math.atan2(-a.dx, -a.dz);
      } else {
        // mill around the bonfire, facing it, bouncing
        pp.ang += dt * 0.08 * (i % 2 ? 1 : -1);
        x = end.x + Math.cos(pp.ang) * pp.rad; z = end.z + Math.sin(pp.ang) * pp.rad;
        yaw = Math.atan2(x - end.x, z - end.z);
        run = 0.35;
      }
      const ph = time * (run > 0.5 ? 11 : 6) + pp.ph;
      const y = this.terrain.heightAt(x, z) + Math.abs(Math.sin(ph)) * 0.12 * (run > 0.5 ? 1 : 2);
      this.e.set(run > 0.5 ? -0.18 : 0, yaw, Math.sin(ph) * 0.06);
      this.q.setFromEuler(this.e);
      this.m.compose(this.p.set(x, y, z), this.q, this.one);
      this.bodies.setMatrixAt(i, this.m);
      this.heads.setMatrixAt(i, this.m);
    }
    this.bodies.instanceMatrix.needsUpdate = true;
    this.heads.instanceMatrix.needsUpdate = true;
  }

  dispose() {
    for (const im of [this.bodies, this.heads]) { im.geometry.dispose(); (im.material as THREE.Material).dispose(); im.dispose(); }
    this.group.removeFromParent();
  }
}
