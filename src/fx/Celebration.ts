import * as THREE from 'three';
import { surface } from '../render/surface';
import { CAROLINA_BLUE } from '../game/config';

let dotTex: THREE.Texture | null = null;
/** a soft round sprite for spark-like points (shared) */
function dot(): THREE.Texture {
  if (dotTex) return dotTex;
  const c = document.createElement('canvas');
  c.width = c.height = 32;
  const g = c.getContext('2d')!, grd = g.createRadialGradient(16, 16, 0, 16, 16, 16);
  grd.addColorStop(0, 'rgba(255,255,255,1)'); grd.addColorStop(0.35, 'rgba(255,255,255,0.85)'); grd.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = grd; g.fillRect(0, 0, 32, 32);
  return (dotTex = new THREE.CanvasTexture(c));
}

/**
 * The Franklin Street finish: a bonfire (flickering additive flames and
 * embers, no real light so no shader recompiles) and fireworks overhead.
 */
export class Bonfire {
  readonly group = new THREE.Group();
  private readonly flames: THREE.Mesh[] = [];
  private readonly embers: THREE.Points;
  private readonly emberV: Float32Array;
  private readonly glow: THREE.Mesh;

  constructor() {
    const wood = surface('wood', { color: '#4a3020', flatShading: true });
    for (let i = 0; i < 7; i++) {
      const log = new THREE.Mesh(new THREE.CylinderGeometry(0.14, 0.17, 2.2, 6), wood);
      const a = (i / 7) * Math.PI * 2;
      log.position.set(Math.cos(a) * 0.45, 0.75, Math.sin(a) * 0.45);
      log.rotation.set(Math.sin(a) * 0.5, 0, -Math.cos(a) * 0.5);
      this.group.add(log);
    }
    const cols = ['#ff7a18', '#ffb43a', '#ffd76a', '#ff5a1f'];
    for (let i = 0; i < 9; i++) {
      const f = new THREE.Mesh(new THREE.ConeGeometry(0.5 + (i % 3) * 0.2, 2.2 + (i % 4) * 0.5, 5),
        new THREE.MeshBasicMaterial({ color: new THREE.Color(cols[i % 4]).multiplyScalar(3.2), transparent: true, opacity: 0.85, blending: THREE.AdditiveBlending, depthWrite: false }));
      const a = i * 2.4;
      f.position.set(Math.cos(a) * 0.35 * (i % 3), 1.3, Math.sin(a) * 0.35 * (i % 3));
      this.flames.push(f);
      this.group.add(f);
    }
    // warm glow on the street
    this.glow = new THREE.Mesh(new THREE.CircleGeometry(7, 24).rotateX(-Math.PI / 2),
      new THREE.MeshBasicMaterial({ color: '#ff9a3a', transparent: true, opacity: 0.3, blending: THREE.AdditiveBlending, depthWrite: false }));
    this.glow.position.y = 0.08;
    this.group.add(this.glow);
    const n = 70, pos = new Float32Array(n * 3);
    this.emberV = new Float32Array(n);
    for (let i = 0; i < n; i++) { pos[i * 3 + 1] = Math.random() * 8; this.emberV[i] = 1 + Math.random() * 2; }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    this.embers = new THREE.Points(g, new THREE.PointsMaterial({ color: new THREE.Color('#ff9a2e').multiplyScalar(3), size: 0.22, map: dot(), transparent: true, blending: THREE.AdditiveBlending, depthWrite: false }));
    this.group.add(this.embers);
    this.group.name = 'bonfire';
  }

  update(dt: number, time: number) {
    this.flames.forEach((f, i) => {
      const k = 1 + 0.25 * Math.sin(time * (7 + i) + i) + 0.15 * Math.sin(time * 13.1 + i * 2);
      f.scale.set(1 / Math.sqrt(k), k, 1 / Math.sqrt(k));
      f.position.y = 1.1 * k + 0.3;
      f.rotation.y += dt * (i % 2 ? 1.5 : -1.2);
    });
    // irregular firelight on the street (several incommensurate flickers)
    (this.glow.material as THREE.MeshBasicMaterial).opacity = 0.24 + 0.05 * Math.sin(time * 9) + 0.04 * Math.sin(time * 23.7 + 1.3) + 0.03 * Math.sin(time * 4.1);
    const p = this.embers.geometry.attributes.position as THREE.BufferAttribute;
    for (let i = 0; i < p.count; i++) {
      let y = p.getY(i) + this.emberV[i] * dt;
      if (y > 9) y = 1;
      p.setXYZ(i, Math.sin(i * 3.1 + time * 0.7) * (0.3 + y * 0.12), y, Math.cos(i * 1.7 + time * 0.6) * (0.3 + y * 0.12));
    }
    p.needsUpdate = true;
  }
}

const FW_MAX = 900;

export class Fireworks {
  readonly points: THREE.Points;
  private readonly pos: Float32Array;
  private readonly col: Float32Array;
  private readonly vel: Float32Array;
  private readonly life: Float32Array;
  private next = 0;
  private readonly palette = ['#3d8fd6', CAROLINA_BLUE, '#ffffff', '#ffbf1f', '#ff4f8b', '#13294b'].map((c) => new THREE.Color(c));

  constructor() {
    this.pos = new Float32Array(FW_MAX * 3);
    this.col = new Float32Array(FW_MAX * 3);
    this.vel = new Float32Array(FW_MAX * 3);
    this.life = new Float32Array(FW_MAX);
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(this.pos, 3));
    g.setAttribute('color', new THREE.BufferAttribute(this.col, 3));
    this.points = new THREE.Points(g, new THREE.PointsMaterial({ size: 2.4, map: dot(), vertexColors: true, transparent: true, depthWrite: false, fog: false })); // normal blending: colors read against a daytime sky
    this.points.frustumCulled = false;
    this.points.name = 'fireworks';
  }

  /** a burst at x,y,z */
  burst(x: number, y: number, z: number) {
    const c = this.palette[(Math.random() * this.palette.length) | 0], c2 = this.palette[(Math.random() * this.palette.length) | 0];
    const sp = 14 + Math.random() * 8;
    for (let k = 0; k < 110; k++) {
      const i = this.next; this.next = (this.next + 1) % FW_MAX;
      const u = Math.random() * 2 - 1, a = Math.random() * Math.PI * 2, r = Math.sqrt(1 - u * u), v = sp * (0.85 + Math.random() * 0.15);
      this.vel[i * 3] = Math.cos(a) * r * v; this.vel[i * 3 + 1] = u * v; this.vel[i * 3 + 2] = Math.sin(a) * r * v;
      this.pos[i * 3] = x; this.pos[i * 3 + 1] = y; this.pos[i * 3 + 2] = z;
      const cc = k % 3 ? c : c2;
      this.col[i * 3] = cc.r; this.col[i * 3 + 1] = cc.g; this.col[i * 3 + 2] = cc.b;
      this.life[i] = 1.6 + Math.random() * 0.6;
    }
  }

  update(dt: number) {
    for (let i = 0; i < FW_MAX; i++) {
      if (this.life[i] <= 0) continue;
      this.life[i] -= dt;
      const drag = Math.exp(-dt * 1.6);
      this.vel[i * 3] *= drag; this.vel[i * 3 + 1] = this.vel[i * 3 + 1] * drag - 7 * dt; this.vel[i * 3 + 2] *= drag;
      this.pos[i * 3] += this.vel[i * 3] * dt; this.pos[i * 3 + 1] += this.vel[i * 3 + 1] * dt; this.pos[i * 3 + 2] += this.vel[i * 3 + 2] * dt;
      if (this.life[i] < 0.7) { const f = 1 - dt * 2.2; this.col[i * 3] *= f; this.col[i * 3 + 1] *= f; this.col[i * 3 + 2] *= f; }
      if (this.life[i] <= 0) this.pos[i * 3 + 1] = -1e4;
    }
    this.points.geometry.attributes.position.needsUpdate = true;
    this.points.geometry.attributes.color.needsUpdate = true;
  }
}

/** a tall translucent Carolina-blue beam marking a destination */
export function makeBeam(): THREE.Group {
  const g = new THREE.Group();
  const mat = new THREE.MeshBasicMaterial({ color: CAROLINA_BLUE, transparent: true, opacity: 0.32, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide });
  const beam = new THREE.Mesh(new THREE.CylinderGeometry(2.6, 2.6, 220, 20, 1, true).translate(0, 110, 0), mat);
  const ring = new THREE.Mesh(new THREE.RingGeometry(9, 12, 40).rotateX(-Math.PI / 2), mat.clone());
  ring.position.y = 0.3;
  ring.name = 'ring';
  g.add(beam, ring);
  g.name = 'beam';
  return g;
}
