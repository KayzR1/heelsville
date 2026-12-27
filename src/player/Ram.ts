import * as THREE from 'three';
import { surface, type SurfaceKind } from '../render/surface';
import { BRANDING, CAROLINA_BLUE } from '../game/config';

/**
 * A low-poly flying ram: a cloud of faceted wool puffs, a cream face, little
 * hooves and big curled horns (Carolina blue when BRANDING is on, natural horn
 * otherwise). Built from primitives, no assets. Feet at y=0, facing local -z.
 * `tilt` carries pitch and roll so the root can stay upright for the camera.
 */
const SCALE = 1.4;

export class Ram {
  readonly root = new THREE.Group();
  /** pitch (x) and bank (z) are applied here */
  readonly tilt = new THREE.Group();
  private readonly legs: { g: THREE.Group; front: boolean }[] = [];
  private readonly puffs: { m: THREE.Mesh; y: number; ph: number }[] = [];
  private readonly head = new THREE.Group();
  private readonly ears: THREE.Mesh[] = [];
  private t = 0;

  constructor(shadows: boolean) {
    const flat = (c: string, kind: SurfaceKind) => surface(kind, { color: c, flatShading: true });
    const wool = [flat('#e9e3d6', 'wool'), flat('#ded6c6', 'wool'), flat('#efeae0', 'wool')];
    const face = flat('#e3d5bd', 'skin'), muzzle = flat('#d6bfa3', 'skin'), dark = flat('#2a2522', 'horn'), hoof = flat('#3b3330', 'horn');
    const horn = flat(BRANDING ? CAROLINA_BLUE : '#cdb68e', 'horn');
    horn.side = THREE.DoubleSide; // the spiral's winding flips with the side
    const mesh = (g: THREE.BufferGeometry, m: THREE.Material, x = 0, y = 0, z = 0) => {
      const o = new THREE.Mesh(g, m);
      o.position.set(x, y, z);
      o.castShadow = shadows;
      return o;
    };

    // --- body: overlapping wool puffs around an ellipsoid ---
    // everything hangs off `inner`, offset so pitch and bank pivot about the middle of the body
    const inner = new THREE.Group();
    // a touch larger than life so it reads from the chase camera
    this.tilt.position.y = 0.8 * SCALE;
    inner.position.y = -0.8 * SCALE;
    inner.scale.setScalar(SCALE);
    this.tilt.add(inner);
    const body = new THREE.Group();
    body.position.y = 0.78;
    inner.add(body);
    const puff = new THREE.IcosahedronGeometry(1, 0);
    const spots: [number, number, number, number][] = [
      [0, 0.05, 0, 0.5], [0, 0.12, -0.38, 0.42], [0, 0.1, 0.4, 0.44], [-0.24, -0.02, -0.15, 0.36], [0.24, -0.02, -0.15, 0.36],
      [-0.24, 0, 0.22, 0.37], [0.24, 0, 0.22, 0.37], [0, 0.32, -0.12, 0.34], [0, 0.3, 0.24, 0.33], [0, -0.18, 0.05, 0.38],
      [-0.16, 0.22, 0.48, 0.26], [0.16, 0.22, 0.48, 0.26], [0, -0.02, 0.66, 0.2], // tail tuft
    ];
    spots.forEach(([x, y, z, r], i) => {
      const m = mesh(puff, wool[i % 3], x, y, z);
      m.scale.setScalar(r);
      m.rotation.set(i * 1.3, i * 0.7, i * 2.1);
      body.add(m);
      this.puffs.push({ m, y, ph: i * 0.9 });
    });

    // --- legs: pivots at the hips/shoulders so they can gallop or tuck ---
    for (const [x, z, front] of [[-0.17, -0.34, true], [0.17, -0.34, true], [-0.17, 0.36, false], [0.17, 0.36, false]] as const) {
      const g = new THREE.Group();
      g.position.set(x, 0.62, z);
      g.add(mesh(new THREE.CylinderGeometry(0.06, 0.05, 0.5, 5), face, 0, -0.27, 0));
      g.add(mesh(new THREE.CylinderGeometry(0.065, 0.075, 0.1, 5), hoof, 0, -0.56, 0));
      inner.add(g);
      this.legs.push({ g, front });
    }

    // --- head ---
    this.head.position.set(0, 1.12, -0.62);
    inner.add(this.head);
    const skull = mesh(new THREE.BoxGeometry(0.34, 0.32, 0.36), face, 0, 0, 0);
    this.head.add(skull);
    const snout = mesh(new THREE.CylinderGeometry(0.11, 0.15, 0.3, 6), muzzle, 0, -0.08, -0.26);
    snout.rotation.x = Math.PI / 2;
    this.head.add(snout);
    this.head.add(mesh(new THREE.BoxGeometry(0.12, 0.05, 0.03), dark, 0, -0.03, -0.42)); // nose
    for (const s of [-1, 1]) {
      this.head.add(mesh(new THREE.BoxGeometry(0.05, 0.06, 0.05), dark, s * 0.15, 0.05, -0.15)); // eyes
      const ear = mesh(new THREE.BoxGeometry(0.2, 0.05, 0.1), muzzle, s * 0.26, 0.02, 0.02);
      ear.rotation.z = s * -0.4;
      this.head.add(ear);
      this.ears.push(ear);
    }
    this.head.add(mesh(new THREE.IcosahedronGeometry(0.17, 0), wool[2], 0, 0.17, 0.05)); // forelock
    // curled horns: a tapering tube spiralling back, down and forward beside each cheek
    for (const s of [-1, 1]) this.head.add(mesh(hornGeometry(s), horn));

    this.root.add(this.tilt);
    this.root.name = 'ram';
    this.root.visible = false;
  }

  /**
   * speed: m/s; flying: in the air; vy: vertical m/s.
   * Legs tuck in flight and gallop near the ground; the wool breathes.
   */
  animate(dt: number, speed: number, flying: boolean, boost: number) {
    this.t += dt;
    const gallop = flying ? 0 : Math.min(1, speed / 5);
    for (const [i, { g, front }] of this.legs.entries()) {
      const tuck = flying ? (front ? -1.15 : 1.0) : 0;
      const swing = Math.sin(this.t * 11 + (front ? 0 : Math.PI) + (i % 2) * 0.6) * 0.7 * gallop;
      g.rotation.x += (tuck + swing - g.rotation.x) * (1 - Math.exp(-dt * 10));
    }
    const wob = flying ? 0.02 + 0.03 * boost : 0.01;
    for (const p of this.puffs) p.m.position.y = p.y + Math.sin(this.t * (flying ? 9 : 2) + p.ph) * wob;
    // ears stream back with speed
    for (const [i, e] of this.ears.entries()) e.rotation.x = -Math.min(1.1, speed / 25) + Math.sin(this.t * 14 + i) * 0.05 * Math.min(1, speed / 10);
    this.head.rotation.x = flying ? -0.1 : Math.sin(this.t * 2) * 0.03;
  }
}

/** One horn: tapered tube along a widening spiral (s = -1 left, +1 right). */
function hornGeometry(s: number): THREE.BufferGeometry {
  const pts: THREE.Vector3[] = [];
  const N = 22;
  for (let i = 0; i <= N; i++) {
    const t = i / N;
    const a = t * Math.PI * 1.7; // start on top, sweep back, down and forward
    const r = 0.25 * (1 - 0.5 * t);
    pts.push(new THREE.Vector3(s * (0.15 + 0.17 * t), 0.06 + r * Math.cos(a) - 0.08 * t, 0.06 + r * Math.sin(a)));
  }
  const curve = new THREE.CatmullRomCurve3(pts);
  const frames = curve.computeFrenetFrames(N, false);
  const SIDES = 6;
  const pos: number[] = [], idx: number[] = [];
  for (let i = 0; i <= N; i++) {
    const t = i / N, c = curve.getPointAt(t), rad = 0.1 * (1 - 0.78 * t) + 0.012;
    for (let k = 0; k < SIDES; k++) {
      const a = (k / SIDES) * Math.PI * 2;
      const n = frames.normals[i].clone().multiplyScalar(Math.cos(a)).addScaledVector(frames.binormals[i], Math.sin(a));
      pos.push(c.x + n.x * rad, c.y + n.y * rad, c.z + n.z * rad);
    }
  }
  for (let i = 0; i < N; i++) for (let k = 0; k < SIDES; k++) {
    const a = i * SIDES + k, b = i * SIDES + ((k + 1) % SIDES), c = a + SIDES, d = b + SIDES;
    idx.push(a, c, b, b, c, d);
  }
  // cap the root (the tip tapers to almost nothing)
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setIndex(idx);
  g.computeVertexNormals();
  return g;
}
