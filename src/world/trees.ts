import * as THREE from 'three';
import type { Campus, Flat } from './campusTypes';
import type { Terrain } from './terrain';
import { PALETTE } from '../game/config';
import { mulberry32 } from './groundTexture';

/**
 * Trees: every OSM-mapped tree, plus procedural fill that follows the real
 * land cover (dense in woods, along walkways, scattered on lawns and yards).
 * A raster mask keeps generated trees off roads, paths, buildings and fields.
 * Rendered as instanced meshes split into spatial chunks for culling.
 */
export interface TreeOptions {
  maxTrees: number;
  /** single-blob canopies (fewer triangles) for phones */
  lowPoly?: boolean;
  edgeBand: number; // meters of forest outside the map edge
  /** no trees (mapped or generated) inside these circles, e.g. around landmarks */
  clear?: { x: number; z: number; r: number }[];
}

export interface TreeInstance {
  x: number;
  z: number;
  s: number; // scale
  pine: boolean;
  real: boolean; // mapped in OSM
}

const MASK_RES = 1.5; // meters per mask pixel

class LandMask {
  readonly w: number;
  readonly h: number;
  private data: Uint8ClampedArray;
  constructor(campus: Campus, private terrain: Terrain) {
    this.w = Math.ceil(terrain.width / MASK_RES);
    this.h = Math.ceil(terrain.depth / MASK_RES);
    const cv = document.createElement('canvas');
    cv.width = this.w;
    cv.height = this.h;
    const ctx = cv.getContext('2d', { willReadFrequently: true })!;
    ctx.fillStyle = '#000';
    ctx.fillRect(0, 0, this.w, this.h);
    ctx.globalCompositeOperation = 'lighter';
    const tx = (x: number) => (x - terrain.x0) / MASK_RES, tz = (z: number) => (z - terrain.z0) / MASK_RES;
    const path = (p: Flat, close: boolean) => {
      ctx.beginPath();
      ctx.moveTo(tx(p[0]), tz(p[1]));
      for (let i = 2; i < p.length; i += 2) ctx.lineTo(tx(p[i]), tz(p[i + 1]));
      if (close) ctx.closePath();
    };
    // G = woods, B = lawns/parks
    for (const a of campus.areas) {
      if (a.k !== 'wood' && a.k !== 'park' && a.k !== 'grass') continue;
      path(a.p, true);
      ctx.fillStyle = a.k === 'wood' ? 'rgb(0,255,0)' : 'rgb(0,0,255)';
      ctx.fill();
    }
    // R = blocked
    ctx.globalCompositeOperation = 'source-over';
    ctx.lineCap = 'round';
    for (const a of campus.areas) {
      if (a.k === 'wood' || a.k === 'park' || a.k === 'grass') continue;
      path(a.p, true);
      ctx.fillStyle = 'rgb(255,0,0)';
      ctx.fill();
    }
    for (const r of campus.roads) {
      path(r.p, false);
      ctx.strokeStyle = 'rgb(255,0,0)';
      ctx.lineWidth = (r.w + (r.c === 'foot' || r.c === 'steps' ? 1.5 : 4)) / MASK_RES;
      ctx.stroke();
    }
    for (const f of Object.values(campus.named)) {
      if (!f.fp || !/Stadium|Pit/i.test(f.name)) continue;
      path(f.fp, true);
      ctx.fillStyle = 'rgb(255,0,0)';
      ctx.fill();
    }
    for (const b of campus.buildings) {
      path(b.p, true);
      ctx.fillStyle = 'rgb(255,0,0)';
      ctx.fill();
      ctx.strokeStyle = 'rgb(255,0,0)';
      ctx.lineWidth = 5 / MASK_RES;
      ctx.stroke();
    }
    this.data = ctx.getImageData(0, 0, this.w, this.h).data;
  }
  private px(x: number, z: number): number {
    const i = Math.floor((x - this.terrain.x0) / MASK_RES), j = Math.floor((z - this.terrain.z0) / MASK_RES);
    if (i < 0 || j < 0 || i >= this.w || j >= this.h) return -1;
    return (j * this.w + i) * 4;
  }
  blocked(x: number, z: number) { const k = this.px(x, z); return k < 0 || this.data[k] > 127; }
  wood(x: number, z: number) { const k = this.px(x, z); return k >= 0 && this.data[k + 1] > 127; }
  lawn(x: number, z: number) { const k = this.px(x, z); return k >= 0 && this.data[k + 2] > 127; }
}

export function generateTrees(campus: Campus, terrain: Terrain, opt: TreeOptions): TreeInstance[] {
  const mask = new LandMask(campus, terrain);
  const rnd = mulberry32(1789); // the year UNC was chartered
  const real: TreeInstance[] = [];
  const gen: TreeInstance[] = [];

  for (let i = 0; i < campus.trees.length; i += 2) {
    real.push({ x: campus.trees[i], z: campus.trees[i + 1], s: 0.95 + rnd() * 0.45, pine: rnd() < 0.03, real: true });
  }
  // keep generated trees from crowding mapped ones (spatial hash, 5 m)
  const occ = new Set<string>();
  const key = (x: number, z: number) => `${Math.floor(x / 5)},${Math.floor(z / 5)}`;
  for (const t of real) occ.add(key(t.x, t.z));
  const tryAdd = (x: number, z: number, pineChance: number, s: number) => {
    if (mask.blocked(x, z)) return;
    const k = key(x, z);
    if (occ.has(k)) return;
    occ.add(k);
    gen.push({ x, z, s, pine: rnd() < pineChance, real: false });
  };

  // 1) a jittered grid over the whole map; density depends on land cover
  const x0 = terrain.x0, z0 = terrain.z0;
  const step = 7;
  for (let z = z0; z < z0 + terrain.depth; z += step) {
    for (let x = x0; x < x0 + terrain.width; x += step) {
      const jx = x + rnd() * step, jz = z + rnd() * step;
      const r = rnd();
      if (mask.wood(jx, jz)) { if (r < 0.78) tryAdd(jx, jz, 0.35, 0.85 + rnd() * 0.5); }
      else if (mask.lawn(jx, jz)) { if (r < 0.07) tryAdd(jx, jz, 0.06, 0.9 + rnd() * 0.5); }
      else if (r < 0.2) tryAdd(jx, jz, 0.25, 0.8 + rnd() * 0.45); // yards & roadside: Chapel Hill is leafy
    }
  }
  // 2) shade trees lining campus walkways
  for (const r of campus.roads) {
    if (r.c !== 'foot') continue;
    const p = r.p;
    for (let i = 2; i < p.length; i += 2) {
      const ax = p[i - 2], az = p[i - 1], bx = p[i], bz = p[i + 1];
      const len = Math.hypot(bx - ax, bz - az);
      const nx = -(bz - az) / len, nz = (bx - ax) / len;
      for (let d = 6; d < len; d += 16) {
        if (rnd() > 0.45) continue;
        const side = rnd() < 0.5 ? -1 : 1;
        const off = r.w / 2 + 3 + rnd() * 2;
        tryAdd(ax + ((bx - ax) * d) / len + nx * off * side, az + ((bz - az) * d) / len + nz * off * side, 0.03, 1.0 + rnd() * 0.4);
      }
    }
  }
  // budget: always keep real trees; thin generated ones uniformly
  const budget = Math.max(0, opt.maxTrees - real.length);
  let out = gen;
  if (gen.length > budget) {
    const keep = budget / gen.length;
    out = gen.filter(() => rnd() < keep);
  }

  // 3) forest band outside the map edge so the world doesn't end in a cliff
  const band: TreeInstance[] = [];
  if (opt.edgeBand > 0) {
    const sp = 13;
    const W = terrain.width, D = terrain.depth;
    for (let z = z0 - opt.edgeBand; z < z0 + D + opt.edgeBand; z += sp) {
      for (let x = x0 - opt.edgeBand; x < x0 + W + opt.edgeBand; x += sp) {
        const inside = x > x0 && x < x0 + W && z > z0 && z < z0 + D;
        if (inside || rnd() < 0.15) continue;
        band.push({ x: x + rnd() * sp, z: z + rnd() * sp, s: 0.9 + rnd() * 0.5, pine: rnd() < 0.4, real: false });
      }
    }
  }
  const all = [...real, ...out, ...band];
  const clear = opt.clear ?? [];
  return clear.length ? all.filter((t) => !clear.some((c) => (t.x - c.x) ** 2 + (t.z - c.z) ** 2 < c.r * c.r)) : all;
}

function deciduousGeometry(lowPoly: boolean): THREE.BufferGeometry {
  const trunk = new THREE.CylinderGeometry(0.22, 0.34, 4.2, lowPoly ? 4 : 5, 1, true).translate(0, 2.1, 0);
  if (lowPoly) return mergeColored([[trunk, PALETTE.trunk], [new THREE.IcosahedronGeometry(3.9, 0).scale(1, 0.95, 1).translate(0, 7.6, 0), '#ffffff']]);
  const canopyA = new THREE.IcosahedronGeometry(3.6, 0).scale(1, 0.85, 1).translate(0, 7.2, 0);
  const canopyB = new THREE.IcosahedronGeometry(2.4, 0).translate(1.3, 9.0, 0.6);
  return mergeColored([[trunk, PALETTE.trunk], [canopyA, '#ffffff'], [canopyB, '#e8f0d8']]);
}

function pineGeometry(lowPoly: boolean): THREE.BufferGeometry {
  const trunk = new THREE.CylinderGeometry(0.18, 0.28, 6, lowPoly ? 4 : 5, 1, true).translate(0, 3, 0);
  const c1 = new THREE.ConeGeometry(2.6, 5.5, lowPoly ? 5 : 6).translate(0, 7.5, 0);
  if (lowPoly) return mergeColored([[trunk, PALETTE.trunk], [new THREE.ConeGeometry(2.6, 8.5, 5).translate(0, 9, 0), '#ffffff']]);
  const c2 = new THREE.ConeGeometry(1.9, 4.5, 6).translate(0, 10.6, 0);
  return mergeColored([[trunk, PALETTE.trunk], [c1, '#ffffff'], [c2, '#eef4e4']]);
}

/** Merge non-indexed geometries, baking a per-part vertex color (trunk brown, canopy white = tinted per instance). */
function mergeColored(parts: [THREE.BufferGeometry, string][]): THREE.BufferGeometry {
  const pos: number[] = [], nor: number[] = [], col: number[] = [];
  const c = new THREE.Color();
  for (const [g0, hex] of parts) {
    const g = g0.index ? g0.toNonIndexed() : g0;
    g.computeVertexNormals();
    c.set(hex);
    const p = g.getAttribute('position'), n = g.getAttribute('normal');
    for (let i = 0; i < p.count; i++) {
      pos.push(p.getX(i), p.getY(i), p.getZ(i));
      nor.push(n.getX(i), n.getY(i), n.getZ(i));
      col.push(c.r, c.g, c.b);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
  g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  return g;
}

/** Canopies are white in the geometry and tinted per instance; trunks keep their brown. */
export function buildTreeMeshes(trees: TreeInstance[], terrain: Terrain, shadows: boolean, lowPoly = false, chunk = 700): THREE.Group {
  const group = new THREE.Group();
  group.name = 'trees';
  const mat = new THREE.MeshLambertMaterial({ vertexColors: true, flatShading: true });
  mat.onBeforeCompile = (sh) => {
    sh.vertexShader = sh.vertexShader.replace('#include <color_vertex>', /* glsl */ `
      vColor = vec3(1.0);
      vColor *= color;
      #ifdef USE_INSTANCING_COLOR
        vColor *= mix(vec3(1.0), instanceColor, step(0.5, color.g)); // tint canopy only
      #endif`);
  };
  const geos = { d: deciduousGeometry(lowPoly), p: pineGeometry(lowPoly) };
  const buckets = new Map<string, TreeInstance[]>();
  for (const t of trees) {
    const k = `${t.pine ? 'p' : 'd'}:${Math.floor(t.x / chunk)},${Math.floor(t.z / chunk)}`;
    (buckets.get(k) ?? buckets.set(k, []).get(k)!).push(t);
  }
  const m = new THREE.Matrix4(), q = new THREE.Quaternion(), s = new THREE.Vector3(), p = new THREE.Vector3(), up = new THREE.Vector3(0, 1, 0);
  const color = new THREE.Color();
  const rnd = mulberry32(42);
  for (const [k, list] of buckets) {
    const pine = k[0] === 'p';
    const mesh = new THREE.InstancedMesh(pine ? geos.p : geos.d, mat, list.length);
    mesh.name = `trees:${k}`;
    const palette = pine ? PALETTE.treePine : PALETTE.treeLeaf;
    list.forEach((t, i) => {
      p.set(t.x, terrain.heightAt(t.x, t.z) - 0.3, t.z);
      q.setFromAxisAngle(up, rnd() * Math.PI * 2);
      const sc = t.s * (pine ? 1.1 : 1);
      s.set(sc * (0.9 + rnd() * 0.2), sc, sc * (0.9 + rnd() * 0.2));
      m.compose(p, q, s);
      mesh.setMatrixAt(i, m);
      color.set(palette[Math.floor(rnd() * palette.length)]).offsetHSL((rnd() - 0.5) * 0.03, 0, (rnd() - 0.5) * 0.06);
      mesh.setColorAt(i, color);
    });
    mesh.instanceMatrix.needsUpdate = true;
    mesh.computeBoundingSphere();
    mesh.castShadow = shadows;
    mesh.receiveShadow = false;
    group.add(mesh);
  }
  return group;
}
