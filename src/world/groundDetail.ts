import { dbg } from '../render/debugFlags';
import * as THREE from 'three';
import { weather } from '../render/surface';
import type { Terrain } from './terrain';
import type { GroundPainter } from './groundPainter';

/**
 * Two-level ground texture:
 *  - a global texture of the whole map (~0.6 m/px) for the distance, and
 *  - a ring of high-res tiles around the player (8–16 px/m) streamed into a
 *    toroidal atlas, so every curb, step tread and parking stripe is sharp
 *    underfoot.
 * Both store the surface material in alpha; the ground shader adds world-space
 * close-up detail per material (brick coursing, flagstone joints, asphalt grit...).
 */

const TILE_M = 32; // world meters per tile
const SLOTS = 8; // atlas is SLOTS x SLOTS tiles
const KEEP = 3; // keep tiles within +-KEEP of the player's tile (7x7 <= 8x8)
const GUTTER = 2; // px of overlap on each side of a tile (no seams with linear filtering)

export interface GroundDetailOptions {
  globalSize: number;
  atlasSize: number;
  anisotropy: number;
}

export class GroundDetail {
  readonly material: THREE.MeshStandardMaterial;
  private readonly global: THREE.DataTexture;
  private readonly atlas: THREE.DataTexture;
  private readonly tilePx: number;
  private readonly ppm: number;
  private readonly slotTile: THREE.Vector2[] = [];
  private readonly canvas: HTMLCanvasElement;
  private readonly ctx: CanvasRenderingContext2D;
  private readonly tileTex: THREE.DataTexture;
  private readonly dst = new THREE.Vector2();
  private atlasReady = false;

  constructor(private readonly painter: GroundPainter, terrain: Terrain, opt: GroundDetailOptions) {
    // --- global map texture ---
    const G = opt.globalSize;
    const span = Math.max(terrain.width, terrain.depth);
    const gData = this.render(terrain.x0, terrain.z0, G / span, G, G);
    this.global = new THREE.DataTexture(gData, G, G, THREE.RGBAFormat, THREE.UnsignedByteType);
    this.global.colorSpace = THREE.SRGBColorSpace;
    this.global.generateMipmaps = true;
    this.global.minFilter = THREE.LinearMipmapLinearFilter;
    this.global.magFilter = THREE.LinearFilter;
    this.global.anisotropy = opt.anisotropy;
    this.global.wrapS = this.global.wrapT = THREE.ClampToEdgeWrapping;
    this.global.needsUpdate = true;

    // --- streaming atlas ---
    const A = opt.atlasSize;
    this.tilePx = A / SLOTS;
    this.ppm = (this.tilePx - 2 * GUTTER) / TILE_M;
    this.atlas = new THREE.DataTexture(new Uint8Array(A * A * 4), A, A, THREE.RGBAFormat, THREE.UnsignedByteType);
    this.atlas.colorSpace = THREE.SRGBColorSpace;
    this.atlas.generateMipmaps = false;
    this.atlas.minFilter = THREE.LinearFilter;
    this.atlas.magFilter = THREE.LinearFilter;
    this.atlas.anisotropy = Math.min(4, opt.anisotropy);
    this.atlas.needsUpdate = true;
    for (let i = 0; i < SLOTS * SLOTS; i++) this.slotTile.push(new THREE.Vector2(-99999, -99999));
    this.tileTex = new THREE.DataTexture(new Uint8Array(this.tilePx * this.tilePx * 4), this.tilePx, this.tilePx);
    this.tileTex.colorSpace = THREE.SRGBColorSpace;

    this.canvas = document.createElement('canvas');
    this.canvas.width = this.canvas.height = this.tilePx;
    this.ctx = this.canvas.getContext('2d', { willReadFrequently: true })!;

    this.material = createGroundMaterial(this.global, this.atlas, this.slotTile, terrain, span);
  }

  /** paint a world rect: color + material id in alpha */
  private render(x0: number, z0: number, ppm: number, w: number, h: number, ctx?: CanvasRenderingContext2D): Uint8Array<ArrayBuffer> {
    if (!ctx) {
      const cv = document.createElement('canvas');
      cv.width = w; cv.height = h;
      ctx = cv.getContext('2d', { willReadFrequently: true })!;
    }
    this.painter.paint(ctx, x0, z0, ppm, w, h, 'mat');
    const mat = ctx.getImageData(0, 0, w, h).data;
    this.painter.paint(ctx, x0, z0, ppm, w, h, 'color');
    const col = ctx.getImageData(0, 0, w, h).data;
    for (let i = 3; i < col.length; i += 4) col[i] = mat[i - 3];
    return new Uint8Array(col.buffer as ArrayBuffer, col.byteOffset, col.byteLength);
  }

  /**
   * Stream tiles around `pos`, nearest first. `budget` = tiles to paint this call
   * (Infinity to fill everything, e.g. right after loading or a fast travel).
   */
  update(renderer: THREE.WebGLRenderer, pos: THREE.Vector3, budget = 1) {
    if (!this.atlasReady) { renderer.initTexture(this.atlas); this.atlasReady = true; }
    const ci = Math.floor(pos.x / TILE_M), cj = Math.floor(pos.z / TILE_M);
    const fx = pos.x / TILE_M - ci - 0.5, fz = pos.z / TILE_M - cj - 0.5;
    let best: [number, number, number][] = [];
    for (let dj = -KEEP; dj <= KEEP; dj++) for (let di = -KEEP; di <= KEEP; di++) {
      const i = ci + di, j = cj + dj;
      const slot = this.slotTile[mod(j, SLOTS) * SLOTS + mod(i, SLOTS)];
      if (slot.x === i && slot.y === j) continue;
      best.push([i, j, Math.hypot(di - fx, dj - fz)]);
    }
    if (!best.length) return;
    best.sort((a, b) => a[2] - b[2]);
    // the tile under the player and its neighbours always go out this frame
    const urgent = best.filter((b) => b[2] < 1.2).length;
    best = best.slice(0, Math.max(budget, urgent));
    for (const [i, j] of best) this.loadTile(renderer, i, j);
  }

  private loadTile(renderer: THREE.WebGLRenderer, i: number, j: number) {
    const T = this.tilePx;
    const x0 = i * TILE_M - GUTTER / this.ppm, z0 = j * TILE_M - GUTTER / this.ppm;
    const data = this.render(x0, z0, this.ppm, T, T, this.ctx);
    (this.tileTex.image as { data: Uint8Array }).data = data;
    const si = mod(i, SLOTS), sj = mod(j, SLOTS);
    this.dst.set(si * T, sj * T);
    renderer.copyTextureToTexture(this.tileTex, this.atlas, null, this.dst);
    this.slotTile[sj * SLOTS + si].set(i, j);
  }

  /** forget every tile (e.g. after the ground was edited) */
  invalidate() {
    for (const s of this.slotTile) s.set(-99999, -99999);
  }
}

const mod = (a: number, n: number) => ((a % n) + n) % n;

function createGroundMaterial(global: THREE.Texture, atlas: THREE.Texture, slotTile: THREE.Vector2[], terrain: Terrain, span: number) {
  const m = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.92, metalness: 0 });
  const uniforms = {
    uGlobal: { value: global },
    uAtlas: { value: atlas },
    uSlotTile: { value: slotTile },
    uGOrigin: { value: new THREE.Vector2(terrain.x0, terrain.z0) },
    uGSpan: { value: span },
    uAtlasPx: { value: atlas.image.width as number },
  };
  m.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, uniforms);
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vWPos;')
      .replace('#include <worldpos_vertex>', '#include <worldpos_vertex>\nvWPos = (modelMatrix * vec4(transformed, 1.0)).xyz;');
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', /* glsl */ `#include <common>
        varying vec3 vWPos;
        uniform sampler2D uGlobal;
        uniform sampler2D uAtlas;
        uniform vec2 uSlotTile[${SLOTS * SLOTS}];
        uniform vec2 uGOrigin;
        uniform float uGSpan;
        uniform float uAtlasPx;
        float h21(vec2 p) { p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
        float vnoise(vec2 p) {
          vec2 i = floor(p), f = fract(p);
          f = f * f * (3.0 - 2.0 * f);
          return mix(mix(h21(i), h21(i + vec2(1, 0)), f.x), mix(h21(i + vec2(0, 1)), h21(i + vec2(1, 1)), f.x), f.y);
        }
        // irregular flagstones: returns (distance to joint, cell id hash)
        vec2 flag(vec2 p) {
          vec2 i = floor(p), f = fract(p);
          float d1 = 9.0, d2 = 9.0; float id = 0.0;
          for (int y = -1; y <= 1; y++) for (int x = -1; x <= 1; x++) {
            vec2 g = vec2(x, y);
            vec2 o = vec2(h21(i + g), h21(i + g + 17.3)) * 0.8 + 0.1;
            float d = length(g + o - f);
            if (d < d1) { d2 = d1; d1 = d; id = h21(i + g + 3.1); } else if (d < d2) d2 = d;
          }
          return vec2(d2 - d1, id);
        }`)
      .replace(
        '#include <map_fragment>',
        /* glsl */ `
        {
          vec2 wp = vWPos.xz;
          float fw = max(fwidth(wp.x), fwidth(wp.y));
          vec4 g = texture2D(uGlobal, (wp - uGOrigin) / uGSpan);
          // high-res tile, if streamed in
          const float TM = ${TILE_M.toFixed(1)};
          const float S = ${SLOTS.toFixed(1)};
          vec2 tc = wp / TM;
          vec2 ti = floor(tc);
          vec2 slot = mod(ti, S);
          int si = int(slot.y) * ${SLOTS} + int(slot.x);
          float ok = (uSlotTile[si] == ti) ? 1.0 : 0.0;
          float T = uAtlasPx / S;
          vec2 auv = (slot * T + ${GUTTER.toFixed(1)} + (tc - ti) * (T - ${(2 * GUTTER).toFixed(1)})) / uAtlasPx;
          vec4 h = texture2D(uAtlas, auv);
          float texel = TM / (T - ${(2 * GUTTER).toFixed(1)});
          float hiW = ok * (1.0 - smoothstep(texel * 2.5, texel * 6.0, fw));
          vec4 s = mix(g, h, hiW);
          float a = hiW > 0.5 ? h.a : g.a;
          int mid = int(floor(a * 255.0 / 32.0));
          vec3 c = s.rgb;
          // patterns use wrapped coordinates: hashes of big numbers lose float precision (streaks)
          vec2 p = mod(wp, 400.0);

          float near = ${dbg.nodetail ? '0.0 * ' : ''}(1.0 - smoothstep(0.015, 0.07, fw));   // brick-size detail
          float close = ${dbg.nodetail ? '0.0 * ' : ''}(1.0 - smoothstep(0.05, 0.3, fw));    // ~decimeter detail
          float midd = ${dbg.nodetail ? '0.0 * ' : ''}(1.0 - smoothstep(0.3, 2.5, fw));      // meter-scale variation
          if (mid == 0) { // grass
            float gm = vnoise(p * 0.35) * 0.6 + vnoise(p * 1.7) * 0.4;
            c *= mix(1.0, 0.84 + 0.3 * gm, midd);
            c *= mix(vec3(1.0), vec3(1.07, 1.02, 0.82), smoothstep(0.55, 0.9, vnoise(p * 0.06)) * 0.6);
            float blades = vnoise(p * 7.0) * 0.55 + vnoise(p * 19.0) * 0.45;
            c *= mix(1.0, 0.84 + 0.3 * blades, close);
            surfRough = 0.96; surfH += blades * 1.5 * close;
          } else if (mid == 1) { // concrete
            c *= mix(1.0, 0.95 + 0.08 * vnoise(p * 1.3), midd);
            c *= 1.0 - 0.07 * smoothstep(0.62, 0.92, vnoise(p * 0.45)) * midd;
            c *= mix(1.0, 0.95 + 0.08 * h21(floor(p * 40.0)), near);
            surfRough = 0.88;
          } else if (mid == 2) { // brick: running bond, sand joints
            vec2 bp = p / vec2(0.2, 0.1);
            bp.x += step(1.0, mod(floor(bp.y), 2.0)) * 0.5;
            vec2 bf = fract(bp);
            float mortar = 1.0 - smoothstep(0.03, 0.08, bf.x) * smoothstep(0.97, 0.92, bf.x) * smoothstep(0.06, 0.16, bf.y) * smoothstep(0.94, 0.84, bf.y);
            float bh = h21(floor(bp));
            vec3 bt = mix(vec3(0.86, 0.9, 0.95), vec3(1.12, 1.02, 0.94), bh);
            c = mix(c, c * bt * (1.0 - 0.42 * mortar), near);
            c *= mix(1.0, 0.9 + 0.16 * vnoise(p * 0.7), midd);
            surfRough = 0.84 - 0.12 * vnoise(p * 0.5); // worn smooth along the walking lines
            surfH -= mortar * 1.6 * near;
          } else if (mid == 3) { // asphalt
            float wet = vnoise(p * 0.18);
            c *= mix(1.0, 0.88 + 0.2 * wet, midd);
            c *= mix(1.0, 0.86 + 0.3 * h21(floor(p * 28.0)), near);
            // damp patches read darker and slicker
            float damp = smoothstep(0.62, 0.85, vnoise(p * 0.07 + 3.7));
            c *= 1.0 - 0.15 * damp;
            surfRough = mix(0.86, 0.58, damp);
            surfH += vnoise(p * 5.0) * 0.5 * close;
          } else if (mid == 4) { // flagstone / pavers
            vec2 f = flag(p / 0.55);
            float joint = 1.0 - smoothstep(0.03, 0.09, f.x);
            c = mix(c, c * (0.86 + 0.26 * f.y) * (1.0 - 0.45 * joint), close);
            surfRough = 0.72 + 0.16 * f.y;
            surfH -= joint * 1.6 * close;
          } else if (mid == 5) { // gravel / dirt
            c *= mix(1.0, 0.78 + 0.4 * h21(floor(p * 30.0)), near);
            c *= mix(1.0, 0.9 + 0.18 * vnoise(p * 0.9), midd);
            surfRough = 1.0;
            surfH += h21(floor(p * 30.0)) * 1.2 * near;
          } else if (mid == 6) { // wood decking
            float pl = p.x / 0.14;
            float gap = 1.0 - smoothstep(0.02, 0.08, fract(pl)) * smoothstep(0.98, 0.92, fract(pl));
            c = mix(c, c * (0.85 + 0.25 * h21(vec2(floor(pl), 0.0))) * (1.0 - 0.5 * gap), close);
            surfRough = 0.78;
            surfH -= gap * 1.4 * close;
          } else { // water
            c *= 0.9 + 0.2 * vnoise(p * vec2(0.8, 2.4));
            surfRough = 0.05;
          }
          diffuseColor.rgb *= c;
        }`,
      );
  };
  m.customProgramCacheKey = () => 'ground-detail-v3';
  return weather(m, 'ground');
}
