import * as THREE from 'three';

export interface BurstStyle {
  colors: THREE.ColorRepresentation[];
  /** initial speed (m/s), randomized +-40% */
  speed: number;
  /** extra upward velocity */
  up: number;
  /** 0 = sphere, 1 = flat ring along the ground */
  flat: number;
  gravity: number;
  /** air drag per second */
  drag: number;
  life: number;
  /** world size (m) */
  size: number;
  /** additive (sparks) or normal (dust, water) */
  additive?: boolean;
}

export const BURST = {
  /** feet hitting the ground: a low ring of path dust */
  dust: { colors: ['#b8a58c', '#a8927a', '#c8b9a2'], speed: 2.2, up: 0.6, flat: 0.85, gravity: 1.2, drag: 2.6, life: 0.9, size: 0.22 } as BurstStyle,
  /** something happened: warm sparks */
  spark: { colors: ['#ffe2a6', '#fff4dc', '#ffc46b'], speed: 3.2, up: 2.4, flat: 0.1, gravity: 5.5, drag: 1.4, life: 0.85, size: 0.07, additive: true } as BurstStyle,
  /** fountain water */
  splash: { colors: ['#e8f3f8', '#bcd9e6', '#ffffff'], speed: 1.6, up: 2.2, flat: 0.3, gravity: 9.8, drag: 0.5, life: 0.7, size: 0.06 } as BurstStyle,
};

const MAX = 600;

/** Pooled particle bursts (one draw call for normal-blended, one for additive). */
export class Bursts {
  readonly object = new THREE.Group();
  private readonly layers: Layer[];
  constructor() {
    this.layers = [new Layer(false), new Layer(true)];
    for (const l of this.layers) this.object.add(l.points);
    this.object.name = 'bursts';
  }

  emit(at: THREE.Vector3, count: number, s: BurstStyle) {
    this.layers[s.additive ? 1 : 0].emit(at, count, s);
  }

  update(dt: number) {
    for (const l of this.layers) l.update(dt);
  }
}

class Layer {
  readonly points: THREE.Points;
  private readonly pos = new Float32Array(MAX * 3);
  private readonly vel = new Float32Array(MAX * 3);
  private readonly col = new Float32Array(MAX * 3);
  private readonly life = new Float32Array(MAX);
  private readonly age = new Float32Array(MAX);
  private readonly size = new Float32Array(MAX);
  private readonly alpha = new Float32Array(MAX);
  private readonly phys = new Float32Array(MAX * 2); // gravity, drag
  private next = 0;
  private live = 0;
  private readonly geo = new THREE.BufferGeometry();

  constructor(additive: boolean) {
    const g = this.geo;
    g.setAttribute('position', new THREE.BufferAttribute(this.pos, 3).setUsage(THREE.DynamicDrawUsage));
    g.setAttribute('color', new THREE.BufferAttribute(this.col, 3));
    g.setAttribute('size', new THREE.BufferAttribute(this.size, 1));
    g.setAttribute('alpha', new THREE.BufferAttribute(this.alpha, 1).setUsage(THREE.DynamicDrawUsage));
    const m = new THREE.ShaderMaterial({
      transparent: true, depthWrite: false, blending: additive ? THREE.AdditiveBlending : THREE.NormalBlending,
      uniforms: { uPx: { value: innerHeight * Math.min(devicePixelRatio, 2) }, uBoost: { value: additive ? 4.0 : 1.0 } },
      vertexShader: /* glsl */ `
        attribute float size; attribute float alpha; attribute vec3 color;
        uniform float uPx;
        varying float vA; varying vec3 vC;
        void main() {
          vA = alpha; vC = color;
          vec4 mv = modelViewMatrix * vec4(position, 1.0);
          gl_Position = projectionMatrix * mv;
          gl_PointSize = alpha > 0.0 ? max(1.5, size * uPx * projectionMatrix[1][1] * 0.5 / -mv.z) : 0.0;
        }`,
      fragmentShader: /* glsl */ `
        uniform float uBoost;
        varying float vA; varying vec3 vC;
        void main() {
          float r = length(gl_PointCoord - 0.5);
          float a = smoothstep(0.5, 0.15, r) * vA;
          if (a < 0.01) discard;
          gl_FragColor = vec4(vC * uBoost, a);
          #include <colorspace_fragment>
        }`,
    });
    addEventListener('resize', () => { m.uniforms.uPx.value = innerHeight * Math.min(devicePixelRatio, 2); });
    this.points = new THREE.Points(g, m);
    this.points.frustumCulled = false;
    this.points.renderOrder = 3;
  }

  emit(at: THREE.Vector3, count: number, s: BurstStyle) {
    const c = new THREE.Color();
    for (let n = 0; n < count; n++) {
      const i = this.next;
      this.next = (this.next + 1) % MAX;
      const a = Math.random() * Math.PI * 2;
      const y = (Math.random() * 2 - 1) * (1 - s.flat);
      const r = Math.sqrt(Math.max(0, 1 - y * y));
      const sp = s.speed * (0.6 + Math.random() * 0.8);
      this.pos.set([at.x, at.y, at.z], i * 3);
      this.vel.set([Math.cos(a) * r * sp, y * sp + s.up * (0.5 + Math.random() * 0.8), Math.sin(a) * r * sp], i * 3);
      c.set(s.colors[n % s.colors.length]);
      this.col.set([c.r, c.g, c.b], i * 3);
      this.life[i] = s.life * (0.7 + Math.random() * 0.6);
      this.age[i] = 0;
      this.size[i] = s.size * (0.6 + Math.random() * 0.8);
      this.phys[i * 2] = s.gravity;
      this.phys[i * 2 + 1] = s.drag;
    }
    this.live = MAX;
    this.geo.getAttribute('color').needsUpdate = true;
    this.geo.getAttribute('size').needsUpdate = true;
  }

  update(dt: number) {
    if (!this.live) return;
    let any = 0;
    for (let i = 0; i < MAX; i++) {
      if (this.age[i] >= this.life[i]) { this.alpha[i] = 0; continue; }
      any++;
      this.age[i] += dt;
      const k = Math.exp(-this.phys[i * 2 + 1] * dt);
      this.vel[i * 3] *= k; this.vel[i * 3 + 2] *= k;
      this.vel[i * 3 + 1] = this.vel[i * 3 + 1] * k - this.phys[i * 2] * dt;
      this.pos[i * 3] += this.vel[i * 3] * dt;
      this.pos[i * 3 + 1] += this.vel[i * 3 + 1] * dt;
      this.pos[i * 3 + 2] += this.vel[i * 3 + 2] * dt;
      const t = this.age[i] / this.life[i];
      this.alpha[i] = Math.min(1, t * 8) * (1 - t) * (1 - t);
    }
    if (!any) this.live = 0;
    this.geo.getAttribute('position').needsUpdate = true;
    this.geo.getAttribute('alpha').needsUpdate = true;
  }
}
