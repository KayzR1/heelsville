import * as THREE from 'three';
import { surface, type SurfaceKind } from '../render/surface';
import { CAROLINA_BLUE } from '../game/config';

/**
 * A low-poly student: Carolina-blue tee, navy shorts, backpack. Built from a
 * handful of boxes with pivots at the hips and shoulders so a procedural walk
 * cycle can swing the limbs. Feet are at y=0, facing local -z.
 */
export class Character {
  readonly root = new THREE.Group();
  private readonly body = new THREE.Group();
  private readonly legL: THREE.Group;
  private readonly legR: THREE.Group;
  private readonly armL: THREE.Group;
  private readonly armR: THREE.Group;
  private phase = 0;
  private readonly materials: THREE.MeshStandardMaterial[] = [];
  private faded = 1;
  private bob = 0;
  /** 0..1: lean over the Old Well's fountain to drink (set by the quest) */
  drink = 0;
  /** 0..1: arms up, cheering */
  cheer = 0;

  constructor(shadows: boolean) {
    const mat = (c: string, kind: SurfaceKind = 'fabric') => {
      const m = surface(kind, { color: c, flatShading: true });
      this.materials.push(m);
      return m;
    };
    const skin = mat('#c99474', 'skin'), shirt = mat(CAROLINA_BLUE), shorts = mat('#1d2f52'), shoe = mat('#e4e2dc', 'paint'),
      hair = mat('#2f2219', 'hair'), pack = mat('#1a2a44');
    const boxM = (w: number, h: number, d: number, m: THREE.Material, x = 0, y = 0, z = 0) => {
      const mesh = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), m);
      mesh.position.set(x, y, z);
      mesh.castShadow = shadows;
      return mesh;
    };
    const limb = (x: number, y: number) => { const g = new THREE.Group(); g.position.set(x, y, 0); this.body.add(g); return g; };

    // legs pivot at the hips (y = 0.86)
    this.legL = limb(-0.11, 0.86);
    this.legR = limb(0.11, 0.86);
    for (const leg of [this.legL, this.legR]) {
      leg.add(boxM(0.17, 0.32, 0.19, shorts, 0, -0.14, 0));
      leg.add(boxM(0.13, 0.44, 0.14, skin, 0, -0.5, 0));
      leg.add(boxM(0.15, 0.1, 0.27, shoe, 0, -0.8, -0.04));
    }
    // torso + head
    this.body.add(boxM(0.42, 0.52, 0.24, shirt, 0, 1.12, 0));
    this.body.add(boxM(0.09, 0.08, 0.09, skin, 0, 1.42, 0));
    const head = boxM(0.25, 0.27, 0.25, skin, 0, 1.6, 0);
    this.body.add(head);
    this.body.add(boxM(0.27, 0.1, 0.27, hair, 0, 1.74, 0.01));
    this.body.add(boxM(0.27, 0.16, 0.06, hair, 0, 1.66, 0.11));
    // backpack (on the back = +z)
    this.body.add(boxM(0.32, 0.4, 0.15, pack, 0, 1.14, 0.19));
    // arms pivot at the shoulders
    this.armL = limb(-0.27, 1.34);
    this.armR = limb(0.27, 1.34);
    for (const arm of [this.armL, this.armR]) {
      arm.add(boxM(0.12, 0.26, 0.13, shirt, 0, -0.1, 0));
      arm.add(boxM(0.1, 0.32, 0.1, skin, 0, -0.38, 0));
    }
    this.root.add(this.body);
    this.root.name = 'player';
  }

  /** fade out when the camera is pushed right up against the player (1 = solid) */
  setOpacity(a: number) {
    if (Math.abs(a - this.faded) < 0.02) return;
    this.faded = a;
    for (const m of this.materials) {
      m.transparent = a < 0.99;
      m.opacity = a;
      m.depthWrite = a >= 0.99;
    }
  }

  /**
   * speed: horizontal m/s; grounded: on the floor; vy: vertical velocity.
   */
  animate(dt: number, speed: number, grounded: boolean, vy: number) {
    const k = Math.min(1, speed / 4.5);
    if (grounded) {
      this.phase += dt * (3 + speed * 1.55);
      const s = Math.sin(this.phase);
      const swing = 0.75 * k;
      this.legL.rotation.x = s * swing;
      this.legR.rotation.x = -s * swing;
      this.armL.rotation.x = -s * swing * 0.8;
      this.armR.rotation.x = s * swing * 0.8;
      this.bob = Math.abs(Math.cos(this.phase)) * 0.05 * k;
      this.body.rotation.x = -0.08 * Math.min(1, speed / 7.5);
    } else {
      // tuck in the air
      const up = THREE.MathUtils.clamp(vy / 6, -1, 1);
      this.legL.rotation.x = THREE.MathUtils.lerp(this.legL.rotation.x, -0.6, dt * 8);
      this.legR.rotation.x = THREE.MathUtils.lerp(this.legR.rotation.x, 0.25, dt * 8);
      this.armL.rotation.x = THREE.MathUtils.lerp(this.armL.rotation.x, -2.4 * Math.max(0, up) - 0.4, dt * 8);
      this.armR.rotation.x = THREE.MathUtils.lerp(this.armR.rotation.x, -2.4 * Math.max(0, up) - 0.4, dt * 8);
      this.bob = 0;
    }
    if (grounded && speed < 0.2) {
      // idle: settle limbs and breathe
      for (const l of [this.legL, this.legR, this.armL, this.armR]) l.rotation.x *= 1 - Math.min(1, dt * 10);
      this.bob = Math.sin(performance.now() / 600) * 0.008;
    }
    if (this.drink > 0.001) {
      const d = this.drink;
      // bend at the hips: torso leans, legs stay planted
      const a = 0.6 * d, hip = 0.86;
      this.body.rotation.x = -a;
      this.body.position.z = hip * Math.sin(a);
      this.bob = hip * (1 - Math.cos(a));
      this.legL.rotation.x = this.legR.rotation.x = a;
      this.armL.rotation.x = THREE.MathUtils.lerp(this.armL.rotation.x, -1.1, d);
      this.armR.rotation.x = THREE.MathUtils.lerp(this.armR.rotation.x, -0.9, d);
    }
    if (this.cheer > 0.001) {
      const w = Math.sin(performance.now() / 120) * 0.25;
      this.armL.rotation.z = -2.6 * this.cheer + w; this.armR.rotation.z = 2.6 * this.cheer - w;
    } else { this.armL.rotation.z = 0; this.armR.rotation.z = 0; }
    if (this.drink <= 0.001) this.body.position.z = 0;
    this.body.position.y = this.bob;
  }
}
