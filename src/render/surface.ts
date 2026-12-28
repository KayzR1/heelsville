import { dbg } from './debugFlags';
import * as THREE from 'three';
import { shared } from './globals';

/**
 * Physically based surfaces. Every opaque thing in the world is a
 * MeshStandardMaterial from here, so roughness and metalness stay consistent,
 * and each one gets procedural weathering in world space:
 *  - albedo blotching (grime, sun-bleaching, patina) at two scales
 *  - roughness variation (polished where hands and feet wear it, chalky elsewhere)
 *  - fine bump detail (pitting, grain), faded out with distance so it never shimmers
 *
 * Custom shaders can join in through two globals the patch declares:
 *  surfH     height for the bump (add your own pattern: mortar joints, planks)
 *  surfRough per-pixel roughness override (>= 0 replaces the material's roughness)
 */
export type SurfaceKind =
  | 'brick' | 'stone' | 'concrete' | 'asphalt' | 'plaster' | 'paint' | 'wood' | 'metal' | 'iron'
  | 'foliage' | 'bark' | 'fabric' | 'skin' | 'hair' | 'wool' | 'horn' | 'water' | 'ground';

interface Preset {
  roughness: number;
  metalness: number;
  /** albedo variation (0..1) */
  grit: number;
  /** roughness variation */
  rvar: number;
  /** bump strength */
  bump: number;
  /** noise frequency (1/m) */
  scale: number;
}

const PRESETS: Record<SurfaceKind, Preset> = {
  brick:    { roughness: 0.86, metalness: 0,    grit: 0.14, rvar: 0.12, bump: 0.6,  scale: 2.2 },
  stone:    { roughness: 0.78, metalness: 0,    grit: 0.16, rvar: 0.15, bump: 0.7,  scale: 1.6 },
  concrete: { roughness: 0.9,  metalness: 0,    grit: 0.12, rvar: 0.1,  bump: 0.45, scale: 1.4 },
  asphalt:  { roughness: 0.72, metalness: 0,    grit: 0.16, rvar: 0.22, bump: 0.5,  scale: 2.5 },
  plaster:  { roughness: 0.82, metalness: 0,    grit: 0.08, rvar: 0.08, bump: 0.25, scale: 0.9 },
  paint:    { roughness: 0.55, metalness: 0,    grit: 0.06, rvar: 0.18, bump: 0.15, scale: 1.8 },
  wood:     { roughness: 0.74, metalness: 0,    grit: 0.18, rvar: 0.14, bump: 0.45, scale: 3.5 },
  metal:    { roughness: 0.42, metalness: 0.85, grit: 0.1,  rvar: 0.24, bump: 0.2,  scale: 3.0 },
  iron:     { roughness: 0.55, metalness: 0.6,  grit: 0.14, rvar: 0.2,  bump: 0.3,  scale: 4.0 },
  foliage:  { roughness: 0.8,  metalness: 0,    grit: 0.16, rvar: 0.1,  bump: 0.7,  scale: 1.7 },
  bark:     { roughness: 0.95, metalness: 0,    grit: 0.18, rvar: 0.05, bump: 0.8,  scale: 5.0 },
  fabric:   { roughness: 0.92, metalness: 0,    grit: 0.06, rvar: 0.04, bump: 0.2,  scale: 9.0 },
  skin:     { roughness: 0.6,  metalness: 0,    grit: 0.03, rvar: 0.08, bump: 0.0,  scale: 6.0 },
  hair:     { roughness: 0.7,  metalness: 0,    grit: 0.05, rvar: 0.1,  bump: 0.0,  scale: 9.0 },
  wool:     { roughness: 0.98, metalness: 0,    grit: 0.08, rvar: 0.02, bump: 0.9,  scale: 4.5 },
  horn:     { roughness: 0.45, metalness: 0,    grit: 0.1,  rvar: 0.15, bump: 0.3,  scale: 6.0 },
  water:    { roughness: 0.06, metalness: 0,    grit: 0.0,  rvar: 0.04, bump: 0.25, scale: 1.2 },
  ground:   { roughness: 0.92, metalness: 0,    grit: 0.0,  rvar: 0.08, bump: 0.5,  scale: 1.0 },
};

export function surface(kind: SurfaceKind, params: THREE.MeshStandardMaterialParameters = {}): THREE.MeshStandardMaterial {
  const p = PRESETS[kind];
  const m = new THREE.MeshStandardMaterial({ roughness: p.roughness, metalness: p.metalness, ...params });
  return weather(m, kind);
}

/** add the weathering patch to an existing standard material (keeps its own onBeforeCompile) */
export function weather<T extends THREE.MeshStandardMaterial>(m: T, kind: SurfaceKind, over: Partial<Preset> = {}): T {
  const p = { ...PRESETS[kind], ...over };
  const prev = m.onBeforeCompile;
  const prevKey = m.customProgramCacheKey();
  const hi = shared.tier === 'high';
  const w = dbg.noweather ? 0 : 1;
  const uSurf = { value: new THREE.Vector4(p.grit * w, p.rvar * w, hi && !dbg.nobump ? p.bump * w : 0, p.scale) };
  m.onBeforeCompile = (shader, renderer) => {
    prev.call(m, shader, renderer);
    shader.uniforms.uSurf = uSurf;
    shader.uniforms.uGroundH = shared.uGroundH;
    shader.uniforms.uGroundBox = shared.uGroundBox;
    shader.uniforms.uGroundInfo = shared.uGroundInfo;
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vSurfW;')
      .replace('#include <project_vertex>', /* glsl */ `
        {
          vec4 sw = vec4(transformed, 1.0);
          #ifdef USE_INSTANCING
            sw = instanceMatrix * sw;
          #endif
          vSurfW = (modelMatrix * sw).xyz;
        }
        #include <project_vertex>`);
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', /* glsl */ `#include <common>
        varying vec3 vSurfW;
        uniform vec4 uSurf;
        uniform sampler2D uGroundH;
        uniform vec4 uGroundBox;
        uniform vec4 uGroundInfo;
        float surfH = 0.0;
        float surfRough = -1.0;
        float sf_hash(vec3 p) { p = fract(p * 0.3183099 + 0.1); p *= 17.0; return fract(p.x * p.y * p.z * (p.x + p.y + p.z)); }
        float sf_noise(vec3 x) {
          vec3 i = floor(x), f = fract(x);
          f = f * f * (3.0 - 2.0 * f);
          return mix(mix(mix(sf_hash(i), sf_hash(i + vec3(1, 0, 0)), f.x), mix(sf_hash(i + vec3(0, 1, 0)), sf_hash(i + vec3(1, 1, 0)), f.x), f.y),
                     mix(mix(sf_hash(i + vec3(0, 0, 1)), sf_hash(i + vec3(1, 0, 1)), f.x), mix(sf_hash(i + vec3(0, 1, 1)), sf_hash(i + vec3(1, 1, 1)), f.x), f.y), f.z);
        }`)
      .replace('#include <color_fragment>', /* glsl */ `#include <color_fragment>
        vec3 sfP = mod(vSurfW, 512.0);
        float sfFw = length(fwidth(sfP)) * uSurf.w;
        // broad blotches (grime, bleaching) + mid-scale mottling
        float sfBroad = sf_noise(sfP * 0.11) * 0.6 + sf_noise(sfP * 0.37) * 0.4;
        float sfFine = sf_noise(sfP * uSurf.w);
        float sfFineK = 1.0 - smoothstep(0.35, 1.2, sfFw);
        diffuseColor.rgb *= 1.0 + uSurf.x * ((sfBroad - 0.5) * 1.6 + (sfFine - 0.5) * 0.8 * sfFineK);
        surfH += sfFine;`)
      .replace('#include <roughnessmap_fragment>', /* glsl */ `#include <roughnessmap_fragment>
        if (surfRough >= 0.0) roughnessFactor = surfRough;
        roughnessFactor = clamp(roughnessFactor + uSurf.y * (sfBroad - 0.5) * 2.0, 0.03, 1.0);`)
      .replace('#include <normal_fragment_maps>', /* glsl */ `#include <normal_fragment_maps>
        if (uSurf.z > 0.0) {
          // derivative bump (Mikkelsen): no tangents or textures needed
          float sfK = uSurf.z * 0.012 * (1.0 - smoothstep(0.25, 1.0, sfFw));
          vec3 sfDx = dFdx(-vViewPosition), sfDy = dFdy(-vViewPosition);
          float hx = dFdx(surfH), hy = dFdy(surfH);
          vec3 r1 = cross(sfDy, normal), r2 = cross(normal, sfDx);
          float det = dot(sfDx, r1);
          vec3 grad = sign(det) * (hx * r1 + hy * r2);
          if (abs(det) > 1e-12) normal = normalize(abs(det) * normal - sfK * grad);
        }`)
      .replace('#include <aomap_fragment>', /* glsl */ `#include <aomap_fragment>
        ${dbg.noao ? '' : /* glsl */ `{
          // contact shading from the ground height field (stands in for screen-space AO):
          // walls, trunks, posts and legs darken over the last meter or so above the ground
          vec2 gUv = clamp((vSurfW.xz - uGroundBox.xy) * uGroundBox.zw, 0.0, 1.0);
          gUv = (gUv * (uGroundInfo.xy - 1.0) + 0.5) / uGroundInfo.xy;
          float gAbove = vSurfW.y - (texture2D(uGroundH, gUv).r + uGroundInfo.z);
          vec3 gN = inverseTransformDirection(normal, viewMatrix);
          float gSide = 1.0 - smoothstep(0.5, 0.85, gN.y); // not the ground itself, roofs or seats
          float gOcc = mix(1.0, mix(0.42, 1.0, smoothstep(0.0, 1.3, gAbove)), gSide);
          reflectedLight.indirectDiffuse *= gOcc;
          reflectedLight.indirectSpecular *= gOcc;
          reflectedLight.directDiffuse *= mix(1.0, gOcc, 0.45);
        }`}`);
  };
  m.customProgramCacheKey = () => `${prevKey}|surf${hi ? 'H' : 'L'}g`;
  return m;
}

/**
 * Light-emitting glass (lamp globes, lanterns): unlit and brighter than any
 * sunlit surface, so only these feed the bloom. Each lamp breathes a little,
 * and a few have a tired ballast that stutters now and then.
 */
export function glow(color: THREE.ColorRepresentation, intensity: number): THREE.MeshBasicMaterial {
  const m = new THREE.MeshBasicMaterial({ color: new THREE.Color(color).multiplyScalar(intensity) });
  m.onBeforeCompile = (shader) => {
    shader.uniforms.uTime = shared.uTime;
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nvarying float vFlick;')
      .replace('#include <begin_vertex>', /* glsl */ `#include <begin_vertex>
        {
          vec4 at = vec4(0.0, 0.0, 0.0, 1.0);
          #ifdef USE_INSTANCING
            at = instanceMatrix * at;
          #endif
          at = modelMatrix * at;
          // merged meshes share one origin: fall back to the vertex itself, rounded to a lamp-sized cell
          vec3 key = abs(at.x) + abs(at.z) < 0.01 ? floor((modelMatrix * vec4(position, 1.0)).xyz / 2.0) : at.xyz;
          vFlick = fract(sin(dot(key.xz, vec2(12.9898, 78.233))) * 43758.5453);
        }`);
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying float vFlick;\nuniform float uTime;')
      .replace('#include <color_fragment>', /* glsl */ `#include <color_fragment>
        {
          float f = 0.95 + 0.05 * sin(uTime * 2.3 + vFlick * 40.0);
          float faulty = step(0.93, vFlick);
          float stutter = step(0.72, fract(sin(floor(uTime * 9.0 + vFlick * 50.0)) * 437.585));
          f *= 1.0 - faulty * stutter * 0.75;
          diffuseColor.rgb *= f;
        }`);
  };
  m.customProgramCacheKey = () => 'glow-v1';
  return m;
}
