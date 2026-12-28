import * as THREE from 'three';

const COUNT = 26;

/** A burst of wool puffs: plays when you turn into the ram and back. One draw call. */
export class Poof {
  readonly mesh: THREE.InstancedMesh;
  private readonly mat: THREE.MeshStandardMaterial;
  private readonly dirs: THREE.Vector3[] = [];
  private readonly center = new THREE.Vector3();
  private age = Infinity;
  private readonly m4 = new THREE.Matrix4();
  private readonly q = new THREE.Quaternion();
  private readonly v = new THREE.Vector3();
  private readonly s = new THREE.Vector3();

  constructor() {
    this.mat = new THREE.MeshStandardMaterial({ color: '#f3efe6', flatShading: true, transparent: true, depthWrite: false, roughness: 1, metalness: 0 });
    this.mesh = new THREE.InstancedMesh(new THREE.IcosahedronGeometry(1, 0), this.mat, COUNT);
    this.mesh.frustumCulled = false;
    this.mesh.visible = false;
    this.mesh.name = 'poof';
    for (let i = 0; i < COUNT; i++) {
      const y = 1 - (i / (COUNT - 1)) * 2, r = Math.sqrt(1 - y * y), a = i * 2.39996;
      this.dirs.push(new THREE.Vector3(Math.cos(a) * r, y * 0.7 + 0.25, Math.sin(a) * r));
    }
  }

  play(at: THREE.Vector3) {
    this.center.copy(at);
    this.age = 0;
    this.mesh.visible = true;
  }

  update(dt: number) {
    if (this.age === Infinity) return;
    this.age += dt;
    const t = this.age / 0.7;
    if (t >= 1) { this.age = Infinity; this.mesh.visible = false; return; }
    const ease = 1 - (1 - t) ** 3;
    this.mat.opacity = 1 - t * t;
    for (let i = 0; i < COUNT; i++) {
      this.v.copy(this.center).addScaledVector(this.dirs[i], 0.4 + ease * 1.9);
      this.s.setScalar((0.35 + 0.25 * Math.sin(i * 7.1) ** 2) * (1 - 0.5 * t) + 0.15 * ease);
      this.q.setFromEuler(new THREE.Euler(i + t * 3, i * 2.0, t * 2));
      this.mesh.setMatrixAt(i, this.m4.compose(this.v, this.q, this.s));
    }
    this.mesh.instanceMatrix.needsUpdate = true;
  }
}
