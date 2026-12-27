import * as THREE from 'three';
import { weather } from '../render/surface';
import { shared } from '../render/globals';
import type { Campus, Flat } from './campusTypes';
import type { Terrain } from './terrain';
import { PALETTE } from '../game/config';
import { mulberry32 } from './random';
import type { UncData } from './uncData';

/**
 * Trees: UNC's campus tree inventory (every managed tree, with species,
 * height and crown spread), then OSM-mapped trees and procedural fill that follows the real
 * land cover (dense in woods, along walkways, scattered on lawns and yards).
 * A raster mask keeps generated trees off roads, paths, buildings and fields.
 * Rendered as instanced meshes split into spatial chunks for culling.
 */
export interface TreeOptions {
  maxTrees: number;
  /** single-blob canopies (fewer triangles) for phones */
  lowPoly?: boolean;
  edgeBand: number; // meters of forest outside the map edge
  /** grid spacing of that forest (bigger = sparser) */
  edgeSpacing?: number;
  /** no trees (mapped or generated) inside these circles, e.g. around landmarks */
  clear?: { x: number; z: number; r: number }[];
  /** UNC tree inventory; where UNC has surveyed, only inventory trees (and mapped woods) are used */
  unc?: UncData | null;
}

/** 0 round broadleaf (oaks, maples), 1 tall broadleaf (tulip poplar, sweetgum), 2 loblolly pine,
 *  3 conical evergreen (holly, cedar), 4 magnolia, 5 small ornamental (crape myrtle, dogwood, cherry) */
export type TreeKind = 0 | 1 | 2 | 3 | 4 | 5;

export interface TreeInstance {
  x: number;
  z: number;
  /** trunk collision scale (radius = 0.28 s + 0.05) */
  s: number;
  kind: TreeKind;
  /** height and crown diameter, meters */
  h: number;
  w: number;
  real: boolean; // surveyed or mapped
}

/** nominal size of each archetype's geometry: [height, crown width, trunk radius] */
const NOMINAL: [number, number, number][] = [[12, 10, 0.32], [18, 8, 0.34], [20, 7, 0.3], [7, 3.6, 0.15], [9, 6.5, 0.22], [5, 5, 0.12]];

function makeTree(x: number, z: number, kind: TreeKind, h: number, w: number, real: boolean): TreeInstance {
  const [, W0, tr] = NOMINAL[kind];
  return { x, z, kind, h, w, real, s: Math.max(0.2, (tr * Math.min(1.6, w / W0)) / 0.28) };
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

  const unc = opt.unc ?? null;
  const surveyed = (x: number, z: number) => !!unc && unc.covered(x, z);
  if (unc) {
    for (const [x, z, kind, h, canopy, historic] of unc.json.trees) {
      // crown spread reads as radius in feet; low-poly crowns look right a little fuller
      let w = canopy * 1.3 * (historic ? 1.15 : 1);
      if (kind !== 2) w = Math.min(w, h * 1.1);
      real.push(makeTree(x, z, kind as TreeKind, Math.max(2.5, h), Math.max(1.6, w), true));
    }
  }
  for (let i = 0; i < campus.trees.length; i += 2) {
    const x = campus.trees[i], z = campus.trees[i + 1];
    if (surveyed(x, z)) continue; // the inventory already has it, with its real species and size
    const sc = 0.95 + rnd() * 0.45;
    real.push(makeTree(x, z, 0, 12 * sc, 10 * sc, true));
  }
  // keep generated trees from crowding mapped ones (spatial hash, 5 m)
  const occ = new Set<string>();
  const key = (x: number, z: number) => `${Math.floor(x / 5)},${Math.floor(z / 5)}`;
  for (const t of real) occ.add(key(t.x, t.z));
  const tryAdd = (x: number, z: number, pineChance: number, s: number) => {
    if (mask.blocked(x, z)) return;
    // inside UNC's survey every managed tree is in the inventory: only fill mapped woods there
    if (surveyed(x, z) && !mask.wood(x, z)) return;
    const k = key(x, z);
    if (occ.has(k)) return;
    occ.add(k);
    gen.push(rnd() < pineChance ? makeTree(x, z, 2, 18 * s, 6.5 * s, false) : makeTree(x, z, 0, 12 * s, 10 * s, false));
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
    const sp = opt.edgeSpacing ?? 13;
    const W = terrain.width, D = terrain.depth;
    for (let z = z0 - opt.edgeBand; z < z0 + D + opt.edgeBand; z += sp) {
      for (let x = x0 - opt.edgeBand; x < x0 + W + opt.edgeBand; x += sp) {
        const inside = x > x0 && x < x0 + W && z > z0 && z < z0 + D;
        if (inside || rnd() < 0.15) continue;
        const s = 0.9 + rnd() * 0.5;
        band.push(rnd() < 0.4 ? makeTree(x + rnd() * sp, z + rnd() * sp, 2, 18 * s, 6.5 * s, false) : makeTree(x + rnd() * sp, z + rnd() * sp, 0, 12 * s, 10 * s, false));
      }
    }
  }
  const all = [...real, ...out, ...band];
  const clear = opt.clear ?? [];
  return clear.length ? all.filter((t) => !clear.some((c) => (t.x - c.x) ** 2 + (t.z - c.z) ** 2 < c.r * c.r)) : all;
}

/** archetype geometries at their NOMINAL size; canopy parts are white (tinted per instance) */
function archetypes(lowPoly: boolean): THREE.BufferGeometry[] {
  const T = PALETTE.trunk;
  const seg = lowPoly ? 4 : 5;
  const ico = (r: number, sy: number, x: number, y: number, z: number, d = 0) => new THREE.IcosahedronGeometry(r, d).scale(1, sy, 1).translate(x, y, z);
  const trunk = (h: number, r: number) => new THREE.CylinderGeometry(r * 0.65, r, h, seg, 1, true).translate(0, h / 2, 0);
  const W = '#ffffff', W2 = '#e6efd6';
  if (lowPoly) {
    return [
      mergeColored([[trunk(6, 0.32), T], [ico(5, 0.8, 0, 7.6, 0), W]]),
      mergeColored([[trunk(8, 0.34), T], [ico(4, 1.5, 0, 12, 0), W]]),
      mergeColored([[trunk(15, 0.3), T], [ico(3.5, 0.75, 0, 16.5, 0), W]]),
      mergeColored([[trunk(1.2, 0.15), T], [new THREE.ConeGeometry(1.8, 6.4, 5).translate(0, 3.9, 0), W]]),
      mergeColored([[trunk(1.5, 0.22), T], [ico(3.25, 1.2, 0, 4.9, 0), W]]),
      mergeColored([[trunk(2.4, 0.12), T], [ico(2.5, 0.6, 0, 3.4, 0), W]]),
    ];
  }
  return [
    // round broadleaf: short trunk, a wide crown of a few lobes
    mergeColored([[trunk(6, 0.32), T], [ico(4.2, 0.78, 0, 7.4, 0), W], [ico(2.8, 0.8, 2.2, 8.4, 1.1), W2], [ico(2.6, 0.8, -2.0, 8.2, -1.2), W], [ico(2.3, 0.85, 0.2, 9.8, -0.4), W2]]),
    // tall broadleaf: long clear trunk, upright oval crown
    mergeColored([[trunk(9, 0.34), T], [ico(3.6, 1.45, 0, 12.0, 0), W], [ico(2.3, 1.1, 1.3, 14.6, 0.6), W2], [ico(2.2, 1.0, -1.2, 9.6, -0.5), W]]),
    // loblolly pine: tall bare trunk, small irregular crown at the top
    mergeColored([[trunk(16, 0.3), T], [ico(3.3, 0.6, 0, 16.0, 0), W], [ico(2.4, 0.65, 1.1, 17.6, -0.6), W2], [ico(2.0, 0.6, -1.3, 18.6, 0.7), W]]),
    // holly / cedar: dense cone to the ground
    mergeColored([[trunk(1.0, 0.15), T], [new THREE.ConeGeometry(1.8, 4.6, 7).translate(0, 3.0, 0), W], [new THREE.ConeGeometry(1.3, 3.4, 7).translate(0, 5.3, 0), W2]]),
    // magnolia: broad, dense, low-branched
    mergeColored([[trunk(1.4, 0.22), T], [ico(3.2, 1.05, 0, 4.4, 0, 1), W], [ico(2.0, 1.0, 0.4, 7.2, 0.2), W2]]),
    // ornamental: twin stems, flat spreading crown
    mergeColored([
      [new THREE.CylinderGeometry(0.07, 0.12, 2.6, 4, 1, true).translate(0, 1.3, 0).rotateZ(0.1).translate(-0.05, 0, 0), T],
      [new THREE.CylinderGeometry(0.07, 0.12, 2.6, 4, 1, true).translate(0, 1.3, 0).rotateZ(-0.12).translate(0.05, 0, 0), T],
      [ico(2.5, 0.55, 0, 3.4, 0), W], [ico(1.5, 0.6, 1.0, 3.9, 0.6), W2], [ico(1.5, 0.6, -1.1, 3.6, -0.5), W],
    ]),
  ];
}

const SUN = new THREE.Vector3(...PALETTE.sunDir).normalize().toArray();

const KIND_PALETTE: string[][] = [
  PALETTE.treeLeaf,
  ['#6c9a3c', '#77a343', '#5f8d36', '#82a848'],
  PALETTE.treePine,
  ['#2f4f2a', '#36582e', '#3b5a33', '#314d2f'],
  ['#2d4b29', '#34532d', '#2a4527'],
  ['#7ca84a', '#88ad50', '#6f9e44', '#c98aa3'], // the odd crape myrtle in bloom
];

/** Merge non-indexed geometries, baking a per-part vertex color (trunk brown, canopy white = tinted per instance). */
function mergeColored(parts: [THREE.BufferGeometry, string][]): THREE.BufferGeometry {
  const pos: number[] = [], nor: number[] = [], col: number[] = [];
  const c = new THREE.Color();
  for (const [g0, hex] of parts) {
    const g = g0.index ? g0.toNonIndexed() : g0;
    g.computeVertexNormals();
    c.set(hex);
    const p = g.getAttribute('position'), n = g.getAttribute('normal');
    // foliage: bend normals toward "out of the crown's center" so a lobe shades like a soft
    // mass of leaves rather than a faceted gem (trunks keep their own normals)
    const leafy = hex !== PALETTE.trunk;
    g.computeBoundingBox();
    const ctr = g.boundingBox!.getCenter(new THREE.Vector3());
    const v = new THREE.Vector3(), fn = new THREE.Vector3();
    for (let i = 0; i < p.count; i++) {
      pos.push(p.getX(i), p.getY(i), p.getZ(i));
      fn.set(n.getX(i), n.getY(i), n.getZ(i));
      if (leafy) {
        v.set(p.getX(i), p.getY(i), p.getZ(i)).sub(ctr).normalize();
        v.y += 0.25;
        fn.lerp(v.normalize(), 0.7).normalize();
      }
      nor.push(fn.x, fn.y, fn.z);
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
  const mat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.82, metalness: 0 });
  mat.onBeforeCompile = (sh) => {
    sh.uniforms.uTime = shared.uTime;
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\nuniform float uTime;\nvarying float vLeaf;')
      .replace('#include <begin_vertex>', /* glsl */ `#include <begin_vertex>
      #ifdef USE_INSTANCING
      {
        // wind: the whole crown leans and recovers in gusts, leaves flutter on top of that
        float leaf = step(0.5, color.g);
        vLeaf = leaf;
        vec2 at = instanceMatrix[3].xz;
        float ph = dot(at, vec2(0.071, 0.043));
        float gust = 0.55 + 0.45 * sin(uTime * 0.31 + ph * 0.2);
        float sway = (sin(uTime * 1.21 + ph) * 0.7 + sin(uTime * 2.73 + ph * 1.7) * 0.3) * gust;
        float k = max(position.y - 1.5, 0.0) * 0.014 * (0.35 + 0.65 * leaf);
        transformed.xz += vec2(0.8, 0.6) * sway * k;
        transformed += leaf * 0.035 * gust * sin(uTime * 5.3 + position.zxy * 2.7 + ph);
      }
      #endif`)
      .replace('#include <color_vertex>', /* glsl */ `
      vColor = vec3(1.0);
      vColor *= color;
      #ifdef USE_INSTANCING_COLOR
        vColor *= mix(vec3(1.0), instanceColor, step(0.5, color.g)); // tint canopy only
      #endif`);
    // leaves glow when the low sun is behind them (light through the canopy)
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying float vLeaf;')
      .replace('#include <emissivemap_fragment>', /* glsl */ `#include <emissivemap_fragment>
        {
          vec3 tv = normalize(vSurfW - cameraPosition);
          float back = pow(max(dot(tv, SUN_DIR), 0.0), 4.0);
          totalEmissiveRadiance += diffuseColor.rgb * vec3(1.0, 0.78, 0.45) * back * 1.1 * vLeaf;
        }`);
    sh.fragmentShader = '#define SUN_DIR vec3(' + SUN.map((x) => x.toFixed(4)).join(',') + ')\n' + sh.fragmentShader;
  };
  mat.customProgramCacheKey = () => 'trees-v3';
  weather(mat, 'foliage');
  const geos = archetypes(lowPoly);
  const buckets = new Map<string, TreeInstance[]>();
  for (const t of trees) {
    const k = `${t.kind}:${Math.floor(t.x / chunk)},${Math.floor(t.z / chunk)}`;
    (buckets.get(k) ?? buckets.set(k, []).get(k)!).push(t);
  }
  const m = new THREE.Matrix4(), q = new THREE.Quaternion(), s = new THREE.Vector3(), p = new THREE.Vector3(), up = new THREE.Vector3(0, 1, 0);
  const color = new THREE.Color();
  const rnd = mulberry32(42);
  for (const [k, list] of buckets) {
    const kind = Number(k.split(':')[0]) as TreeKind;
    const [H0, W0] = NOMINAL[kind];
    const mesh = new THREE.InstancedMesh(geos[kind], mat, list.length);
    mesh.name = `trees:${k}`;
    const palette = KIND_PALETTE[kind];
    list.forEach((t, i) => {
      p.set(t.x, terrain.heightAt(t.x, t.z) - 0.25, t.z);
      q.setFromAxisAngle(up, rnd() * Math.PI * 2);
      const sw = t.w / W0;
      s.set(sw * (0.92 + rnd() * 0.16), t.h / H0, sw * (0.92 + rnd() * 0.16));
      m.compose(p, q, s);
      mesh.setMatrixAt(i, m);
      // blossom colors are rarer than greens
      const pi = kind === 5 && rnd() < 0.85 ? Math.floor(rnd() * 3) : Math.floor(rnd() * palette.length);
      color.set(palette[pi]).offsetHSL((rnd() - 0.5) * 0.03, 0, (rnd() - 0.5) * 0.06);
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
