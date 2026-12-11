import * as THREE from 'three';
import { PALETTE } from '../game/config';

/**
 * Building material: vertex-colored Lambert with procedural facades from the
 * `wallUv` attribute: x = meters along the wall, y = meters above the wall
 * bottom, z = wall height (or -1 for trim/roofs), w = WallStyle.
 * Patterns fade out with distance (fwidth) so far walls don't shimmer.
 */
export function createBuildingMaterial(): THREE.MeshLambertMaterial {
  const m = new THREE.MeshLambertMaterial({ vertexColors: true });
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
          diffuseColor.rgb = mix(diffuseColor.rgb, glass, clamp(win, 0.0, 1.0));
          diffuseColor.rgb *= 1.0 - 0.75 * clamp(dark, 0.0, 1.0);
          // brick coursing / siding lines
          float course = style == 2 ? step(0.5, fract(uv.y * 5.0)) : step(0.5, fract(uv.y * 6.0));
          diffuseColor.rgb *= 1.0 - 0.035 * course * detail;
          // gentle darkening toward the ground (bounce-light AO)
          diffuseColor.rgb *= 0.82 + 0.18 * smoothstep(0.0, 2.5, uv.y);
        }`,
      );
  };
  return m;
}

/**
 * Ground material: the painted map texture plus procedural close-up detail
 * (brick pattern on walkways, grass mottling, asphalt speckle) in world space,
 * so the ground stays crisp at walking height without a giant texture.
 */
export function createGroundMaterial(map: THREE.Texture): THREE.MeshLambertMaterial {
  const m = new THREE.MeshLambertMaterial({ map });
  m.onBeforeCompile = (shader) => {
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vWPos;')
      .replace('#include <worldpos_vertex>', '#include <worldpos_vertex>\nvWPos = (modelMatrix * vec4(transformed, 1.0)).xyz;');
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', /* glsl */ `#include <common>
        varying vec3 vWPos;
        float h21(vec2 p) { p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
        float vnoise(vec2 p) {
          vec2 i = floor(p), f = fract(p);
          f = f * f * (3.0 - 2.0 * f);
          return mix(mix(h21(i), h21(i + vec2(1, 0)), f.x), mix(h21(i + vec2(0, 1)), h21(i + vec2(1, 1)), f.x), f.y);
        }`)
      .replace(
        '#include <map_fragment>',
        /* glsl */ `#include <map_fragment>
        {
          vec3 c = diffuseColor.rgb; // linear
          vec2 p = vWPos.xz;
          float fw = max(fwidth(p.x), fwidth(p.y));
          float near = 1.0 - smoothstep(0.08, 0.5, fw);     // ~ within 40 m
          float mid = 1.0 - smoothstep(0.5, 3.0, fw);
          float brick = smoothstep(0.18, 0.3, c.r - c.g) * step(c.b, 0.2);
          float grass = smoothstep(0.05, 0.15, c.g - c.r);
          float gray = 1.0 - smoothstep(0.02, 0.06, abs(c.r - c.b) + abs(c.g - c.b));
          // grass: two octaves of mottling + blade speckle
          float gm = vnoise(p * 0.35) * 0.6 + vnoise(p * 1.7) * 0.4;
          c *= mix(1.0, 0.86 + 0.28 * gm, grass * mid);
          c *= mix(1.0, 0.9 + 0.2 * h21(floor(p * 8.0)), grass * near);
          // brick: running bond 0.2 x 0.1 m with mortar lines, per-brick tint
          vec2 bp = p / vec2(0.21, 0.105);
          bp.x += step(1.0, mod(floor(bp.y), 2.0)) * 0.5;
          vec2 bf = fract(bp);
          float mortar = 1.0 - step(0.07, bf.x) * step(bf.x, 0.95) * step(0.12, bf.y) * step(bf.y, 0.9);
          float tint = 0.88 + 0.2 * h21(floor(bp));
          c = mix(c, c * tint * (1.0 - 0.35 * mortar), brick * near);
          c *= mix(1.0, 0.92 + 0.12 * vnoise(p * 0.8), brick * mid);
          // asphalt speckle
          c *= mix(1.0, 0.9 + 0.2 * h21(floor(p * 12.0)), gray * near);
          diffuseColor.rgb = c;
        }`,
      );
  };
  return m;
}

export function createSky(radius: number): THREE.Mesh {
  const geo = new THREE.SphereGeometry(radius, 32, 16);
  const mat = new THREE.ShaderMaterial({
    side: THREE.BackSide,
    depthWrite: false,
    fog: false,
    uniforms: {
      top: { value: new THREE.Color(PALETTE.skyTop) },
      mid: { value: new THREE.Color(PALETTE.skyMid) },
      horizon: { value: new THREE.Color(PALETTE.skyHorizon) },
      ground: { value: new THREE.Color(PALETTE.fog) },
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
      uniform vec3 top; uniform vec3 mid; uniform vec3 horizon; uniform vec3 ground; uniform vec3 sun; uniform vec3 sunDir;
      varying vec3 vDir;
      void main() {
        vec3 d = normalize(vDir);
        float h = d.y;
        float s = max(dot(d, sunDir), 0.0);
        // horizon glow is stronger toward the sun
        vec3 hz = mix(horizon, vec3(1.0, 0.72, 0.45), pow(s, 3.0) * 0.6);
        vec3 c = h > 0.0
          ? mix(mix(hz, mid, smoothstep(0.0, 0.18, h)), top, smoothstep(0.15, 0.75, h))
          : mix(hz, ground, smoothstep(0.0, -0.08, h));
        // sun disc + halo
        c += sun * (smoothstep(0.9995, 0.9998, s) * 2.0 + pow(s, 90.0) * 0.35 + pow(s, 8.0) * 0.15);
        gl_FragColor = vec4(c, 1.0);
        #include <colorspace_fragment>
      }`,
  });
  const m = new THREE.Mesh(geo, mat);
  m.frustumCulled = false;
  m.renderOrder = -1;
  m.name = 'sky';
  return m;
}
