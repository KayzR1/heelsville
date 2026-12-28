import * as THREE from 'three';

/**
 * A soft dark pool on the ground under the player (or the ram), so they read
 * as standing on the ground even where the sun's shadow falls elsewhere.
 * Fades and spreads with height above the ground.
 */
export class ContactShadow {
  readonly mesh: THREE.Mesh;
  private readonly uOpacity = { value: 0.5 };

  constructor() {
    const mat = new THREE.ShaderMaterial({
      uniforms: { uOpacity: this.uOpacity },
      vertexShader: /* glsl */ `
        varying vec2 vUv;
        void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
      fragmentShader: /* glsl */ `
        uniform float uOpacity;
        varying vec2 vUv;
        void main() {
          float r2 = dot(vUv - 0.5, vUv - 0.5) * 4.0;
          gl_FragColor = vec4(0.0, 0.0, 0.0, max(0.0, 1.0 - r2) * uOpacity);
        }`,
      transparent: true, depthWrite: false,
      polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2,
    });
    this.mesh = new THREE.Mesh(new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2), mat);
    this.mesh.name = 'contactShadow';
    this.mesh.renderOrder = 1;
  }

  /** x/z of the body, ground height under it, height of the body above that ground, body size (m) */
  update(x: number, z: number, ground: number, above: number, size: number) {
    const a = Math.max(0, above);
    const fade = 1 - Math.min(1, a / (size * 6));
    this.mesh.visible = fade > 0.02;
    if (!this.mesh.visible) return;
    const s = size * (1 + a * 0.15);
    this.mesh.position.set(x, ground + 0.04, z);
    this.mesh.scale.set(s, 1, s);
    this.uOpacity.value = 0.6 * fade;
  }
}
