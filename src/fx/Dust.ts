import * as THREE from 'three';
import { PALETTE } from '../game/config';
import { shared } from '../render/globals';

/**
 * Motes drifting in the air around the camera. They're nearly invisible
 * until you look toward the low sun, then they catch the light, the way dust
 * and pollen do on a late afternoon. Everything happens in the vertex shader:
 * positions wrap inside a box that follows the camera, so there's nothing to update.
 */
export class Dust {
  readonly points: THREE.Points;
  private readonly cam: { value: THREE.Vector3 };

  constructor(count: number, box = 28) {
    const pos = new Float32Array(count * 3), seed = new Float32Array(count);
    for (let i = 0; i < count; i++) {
      pos[i * 3] = Math.random() * box;
      pos[i * 3 + 1] = Math.random() * box * 0.5;
      pos[i * 3 + 2] = Math.random() * box;
      seed[i] = Math.random();
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    g.setAttribute('seed', new THREE.BufferAttribute(seed, 1));
    this.cam = { value: new THREE.Vector3() };
    const sun = new THREE.Vector3(...PALETTE.sunDir).normalize();
    const m = new THREE.ShaderMaterial({
      transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
      uniforms: { uTime: shared.uTime, uCam: this.cam, uBox: { value: new THREE.Vector3(box, box * 0.5, box) }, uSun: { value: sun }, uPx: { value: innerHeight } },
      vertexShader: /* glsl */ `
        attribute float seed;
        uniform float uTime; uniform vec3 uCam; uniform vec3 uBox; uniform vec3 uSun; uniform float uPx;
        varying float vA;
        void main() {
          vec3 drift = vec3(0.35, 0.06, 0.22) * uTime + vec3(sin(uTime * 0.7 + seed * 40.0), sin(uTime * 0.5 + seed * 17.0) * 0.6, cos(uTime * 0.6 + seed * 23.0)) * 0.4;
          vec3 origin = uCam - uBox * vec3(0.5, 0.35, 0.5);
          vec3 p = mod(position + drift - origin, uBox) + origin;
          vec3 toP = p - uCam;
          float d = length(toP);
          float lit = 0.06 + 1.6 * pow(max(dot(toP / max(d, 1e-3), uSun), 0.0), 5.0);
          float fade = smoothstep(0.6, 2.0, d) * (1.0 - smoothstep(uBox.x * 0.3, uBox.x * 0.5, d));
          vA = lit * fade * (0.5 + 0.5 * sin(uTime * 1.3 + seed * 60.0));
          vec4 mv = viewMatrix * vec4(p, 1.0);
          gl_Position = projectionMatrix * mv;
          gl_PointSize = (0.022 + seed * 0.02) * uPx * projectionMatrix[1][1] * 0.5 / -mv.z;
          gl_PointSize = max(gl_PointSize, 1.0);
        }`,
      fragmentShader: /* glsl */ `
        varying float vA;
        void main() {
          float r = length(gl_PointCoord - 0.5);
          float a = smoothstep(0.5, 0.0, r) * vA;
          gl_FragColor = vec4(vec3(1.0, 0.86, 0.62) * a * 1.4, 1.0);
          #include <tonemapping_fragment>
          #include <colorspace_fragment>
        }`,
    });
    this.points = new THREE.Points(g, m);
    this.points.frustumCulled = false;
    this.points.name = 'dust';
    this.points.renderOrder = 2;
    addEventListener('resize', () => { m.uniforms.uPx.value = innerHeight * Math.min(devicePixelRatio, 2); });
    m.uniforms.uPx.value = innerHeight * Math.min(devicePixelRatio, 2);
  }

  update(camera: THREE.Camera) {
    this.cam.value.copy(camera.position);
  }
}
