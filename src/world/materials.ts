import * as THREE from 'three';
import { PALETTE } from '../game/config';

/**
 * Building material: vertex-colored Lambert with procedural window rows
 * computed from the `wallUv` attribute (u along wall, v above base, w = wall
 * height or -1 for trim/roof). No textures needed.
 */
export function createBuildingMaterial(): THREE.MeshLambertMaterial {
  const m = new THREE.MeshLambertMaterial({ vertexColors: true });
  m.onBeforeCompile = (shader) => {
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nattribute vec3 wallUv;\nvarying vec3 vWallUv;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvWallUv = wallUv;');
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vWallUv;')
      .replace(
        '#include <color_fragment>',
        /* glsl */ `#include <color_fragment>
        if (vWallUv.z > 0.0) {
          float floorH = 3.5;
          float fy = vWallUv.y / floorH;
          float row = fract(fy);
          float col = fract(vWallUv.x / 3.0);
          // windows only between ground-floor band and the top band
          float inside = step(0.9, vWallUv.y) * step(vWallUv.y, vWallUv.z - 1.2);
          float win = step(0.32, row) * step(row, 0.8) * step(0.28, col) * step(col, 0.72) * inside;
          // white sash frame around each window
          float frame = step(0.27, row) * step(row, 0.85) * step(0.22, col) * step(col, 0.78) * inside - win;
          vec3 glass = mix(vec3(0.16, 0.2, 0.26), vec3(0.95, 0.78, 0.5), 0.12 + 0.18 * fract(sin(floor(fy) * 12.9898 + floor(vWallUv.x / 3.0) * 78.233) * 43758.5453));
          diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.93, 0.9, 0.84), frame);
          diffuseColor.rgb = mix(diffuseColor.rgb, glass, win);
          // subtle brick coursing
          diffuseColor.rgb *= 0.96 + 0.04 * step(0.5, fract(vWallUv.y * 4.0));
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
      horizon: { value: new THREE.Color(PALETTE.skyHorizon) },
      sun: { value: new THREE.Color(PALETTE.sun) },
      sunDir: { value: new THREE.Vector3(-0.6, 0.18, 0.4).normalize() },
    },
    vertexShader: /* glsl */ `
      varying vec3 vDir;
      void main() {
        vDir = normalize(position);
        vec4 p = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        gl_Position = p.xyww;
      }`,
    fragmentShader: /* glsl */ `
      uniform vec3 top; uniform vec3 horizon; uniform vec3 sun; uniform vec3 sunDir;
      varying vec3 vDir;
      void main() {
        float h = clamp(vDir.y, -0.1, 1.0);
        vec3 c = mix(horizon, top, pow(max(h, 0.0), 0.55));
        float s = max(dot(normalize(vDir), sunDir), 0.0);
        c += sun * (pow(s, 600.0) * 1.5 + pow(s, 12.0) * 0.35);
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
