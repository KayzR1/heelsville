import * as THREE from 'three';
import { PALETTE } from '../game/config';
import { weather } from '../render/surface';

/**
 * Building material: vertex-colored PBR (weathered brick) with procedural facades from the
 * `wallUv` attribute: x = meters along the wall, y = meters above the wall
 * bottom, z = wall height (or -1 for trim/roofs), w = WallStyle.
 * Patterns fade out with distance (fwidth) so far walls don't shimmer.
 */
export function createBuildingMaterial(): THREE.MeshStandardMaterial {
  const m = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.86, metalness: 0 });
  m.onBeforeCompile = (shader) => {
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nattribute vec4 wallUv;\nvarying vec4 vWallUv;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvWallUv = wallUv;');
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', /* glsl */ `#include <common>
        varying vec4 vWallUv;
        float hash12(vec2 p) { return fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453); }
        // returns (windowMask, frameMask) for a grid of windows
        vec2 windowGrid(vec2 uv, float floorH, float colW, vec2 winX, vec2 winY) {
          float row = fract(uv.y / floorH), col = fract(uv.x / colW);
          float win = step(winY.x, row) * step(row, winY.y) * step(winX.x, col) * step(col, winX.y);
          float frame = step(winY.x - 0.05, row) * step(row, winY.y + 0.05) * step(winX.x - 0.05, col) * step(col, winX.y + 0.05) - win;
          return vec2(win, frame);
        }`)
      .replace(
        '#include <color_fragment>',
        /* glsl */ `#include <color_fragment>
        float wallH = vWallUv.z;
        int style = int(vWallUv.w + 0.5);
        if (wallH > 0.0 && style > 0) {
          vec2 uv = vWallUv.xy;
          // fade detail with screen-space footprint to avoid moire
          float fw = max(fwidth(uv.x), fwidth(uv.y));
          float detail = 1.0 - smoothstep(0.25, 0.9, fw);
          float win = 0.0, frame = 0.0, dark = 0.0;
          float seed = hash12(floor(uv / vec2(3.2, 3.8)));
          vec3 glass = mix(vec3(0.13, 0.17, 0.23), vec3(0.98, 0.78, 0.48), step(0.86, seed) * 0.7 + 0.08);
          if (style == 1) { // campus: tall multi-pane windows with white sashes
            float inside = step(0.9, uv.y) * step(uv.y, wallH - 1.0);
            vec2 w = windowGrid(uv, 3.8, 3.2, vec2(0.3, 0.7), vec2(0.28, 0.78)) * inside;
            win = w.x; frame = w.y;
            // muntin bars
            frame += win * (step(0.48, fract(uv.x / 3.2)) * step(fract(uv.x / 3.2), 0.52) + step(0.51, fract(uv.y / 3.8)) * step(fract(uv.y / 3.8), 0.55));
          } else if (style == 2) { // house: sparse windows, two floors
            float inside = step(0.7, uv.y) * step(uv.y, wallH - 0.5);
            vec2 w = windowGrid(uv, 3.0, 4.2, vec2(0.38, 0.66), vec2(0.3, 0.75)) * inside;
            win = w.x; frame = w.y;
          } else if (style == 3) { // parking deck: open floors between slabs, columns every 8 m
            float row = fract(uv.y / 3.2);
            float col = fract(uv.x / 8.0);
            dark = step(0.35, row) * step(row, 0.85) * step(0.06, col) * step(col, 0.94) * step(uv.y, wallH - 0.5);
          } else if (style == 4) { // storefront: glass ground floor, windows above
            float gf = step(0.4, uv.y) * step(uv.y, 3.3);
            float mull = step(0.04, fract(uv.x / 4.0)) * step(fract(uv.x / 4.0), 0.96);
            win = gf * mull;
            frame = gf * (1.0 - mull);
            // awning band
            dark = step(3.4, uv.y) * step(uv.y, 3.7) * 0.6;
            float upper = step(4.2, uv.y) * step(uv.y, wallH - 0.8);
            vec2 w = windowGrid(uv - vec2(0.0, 4.2), 3.4, 3.0, vec2(0.3, 0.7), vec2(0.2, 0.75)) * upper;
            win += w.x; frame += w.y;
            glass = mix(glass, vec3(0.95, 0.8, 0.55), gf * 0.35);
          }
          win *= detail; frame *= detail; dark *= detail;
          diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.92, 0.9, 0.85), clamp(frame, 0.0, 1.0));
          // glass is dark and smooth (it reflects the sky through the environment map); a few rooms have the lights on
          float lit = step(0.86, seed) * clamp(win, 0.0, 1.0);
          diffuseColor.rgb = mix(diffuseColor.rgb, glass * mix(0.55, 0.25, lit), clamp(win, 0.0, 1.0));
          totalEmissiveRadiance += vec3(1.0, 0.68, 0.36) * lit * 0.9;
          surfRough = mix(-1.0, 0.07, clamp(win, 0.0, 1.0));
          surfRough = frame > 0.5 ? 0.5 : surfRough; // painted sashes
          diffuseColor.rgb *= 1.0 - 0.75 * clamp(dark, 0.0, 1.0);
          // brick coursing / siding lines
          float course = style == 2 ? step(0.5, fract(uv.y * 5.0)) : step(0.5, fract(uv.y * 6.0));
          diffuseColor.rgb *= 1.0 - 0.035 * course * detail;
          surfH -= course * 0.5 * detail * (1.0 - clamp(win + frame, 0.0, 1.0));
          // gentle darkening toward the ground (bounce-light AO)
          diffuseColor.rgb *= 0.82 + 0.18 * smoothstep(0.0, 2.5, uv.y);
        }`,
      );
  };
  m.customProgramCacheKey = () => 'building-v3';
  return weather(m, 'brick', { grit: 0.1 });
}

/** sky dome; `env` makes the variant baked into the environment map (darker ground, softer sun) */
export function createSky(radius: number, env = false): THREE.Mesh {
  const geo = new THREE.SphereGeometry(radius, 32, 16);
  const mat = new THREE.ShaderMaterial({
    side: THREE.BackSide,
    depthWrite: false,
    fog: false,
    uniforms: {
      top: { value: new THREE.Color(PALETTE.skyTop) },
      mid: { value: new THREE.Color(PALETTE.skyMid) },
      horizon: { value: new THREE.Color(PALETTE.skyHorizon) },
      ground: { value: new THREE.Color(env ? '#5b5a3e' : PALETTE.fog) },
      sunBoost: { value: env ? 0.6 : 14.0 },
      sun: { value: new THREE.Color(PALETTE.sun) },
      sunDir: { value: new THREE.Vector3(...PALETTE.sunDir).normalize() },
    },
    vertexShader: /* glsl */ `
      varying vec3 vDir;
      void main() {
        vDir = normalize(position);
        vec4 p = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        gl_Position = p.xyww;
      }`,
    fragmentShader: /* glsl */ `
      uniform vec3 top; uniform vec3 mid; uniform vec3 horizon; uniform vec3 ground; uniform vec3 sun; uniform vec3 sunDir; uniform float sunBoost;
      varying vec3 vDir;
      void main() {
        vec3 d = normalize(vDir);
        float h = d.y;
        float s = max(dot(d, sunDir), 0.0);
        // horizon glow is stronger toward the sun
        vec3 hz = mix(horizon, vec3(1.0, 0.72, 0.45), pow(s, 3.0) * 0.6);
        vec3 c = h > 0.0
          ? mix(mix(hz, mid, smoothstep(0.0, 0.18, h)), top, smoothstep(0.15, 0.75, h))
          : mix(hz, ground, smoothstep(0.0, ${env ? '-0.25' : '-0.08'}, h));
        // sun disc + halo
        c += sun * (smoothstep(0.9995, 0.9998, s) * sunBoost + pow(s, 90.0) * 0.5 + pow(s, 8.0) * 0.15);
        gl_FragColor = vec4(c, 1.0);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }`,
  });
  const m = new THREE.Mesh(geo, mat);
  m.frustumCulled = false;
  m.renderOrder = -1;
  m.name = 'sky';
  return m;
}
