import * as THREE from 'three';
import type { Input } from '../game/input';
import type { CollisionWorld } from './collision';

/**
 * Third-person orbit camera. Drag to orbit, wheel to zoom. The camera pulls in
 * when a wall or the ground would block the view of the player.
 */
export class CameraRig {
  yaw = 0; // radians; camera sits at +z of the target when yaw = 0
  pitch = 0.32;
  distance = 6.5;
  minDistance = 2.2;
  maxDistance = 16;
  minPitch = -0.35;
  maxPitch = 1.35;
  /** look sensitivity, radians per pixel */
  sensitivity = 0.0055;
  /** when set (flying), the camera swings back behind this heading once the player stops dragging */
  chaseYaw: number | null = null;
  private lookIdle = 0;
  private readonly focus = new THREE.Vector3();
  private shownDistance = 6.5;
  private initialized = false;

  constructor(readonly camera: THREE.PerspectiveCamera, private readonly collision: CollisionWorld) {}

  /** the horizontal direction the camera looks along (for camera-relative movement) */
  forward(out = new THREE.Vector3()) {
    return out.set(-Math.sin(this.yaw), 0, -Math.cos(this.yaw));
  }

  snapTo(target: THREE.Vector3, yaw?: number) {
    this.focus.copy(target);
    if (yaw !== undefined) this.yaw = yaw;
    this.initialized = true;
  }

  update(dt: number, input: Input, target: THREE.Vector3) {
    this.yaw -= input.lookDX * this.sensitivity;
    this.pitch = THREE.MathUtils.clamp(this.pitch + input.lookDY * this.sensitivity, this.minPitch, this.maxPitch);
    this.lookIdle = input.lookDX || input.lookDY ? 0 : this.lookIdle + dt;
    if (this.chaseYaw !== null && this.lookIdle > 0.9) {
      const d = Math.atan2(Math.sin(this.chaseYaw - this.yaw), Math.cos(this.chaseYaw - this.yaw));
      this.yaw += d * (1 - Math.exp(-dt * Math.min(3, (this.lookIdle - 0.9) * 4)));
    }
    if (input.zoom) this.distance = THREE.MathUtils.clamp(this.distance * (1 + input.zoom * 0.12), this.minDistance, this.maxDistance);

    if (!this.initialized) this.snapTo(target);
    // smooth follow, a bit tighter vertically so jumps read
    const k = 1 - Math.exp(-dt * 12);
    this.focus.x += (target.x - this.focus.x) * k;
    this.focus.z += (target.z - this.focus.z) * k;
    this.focus.y += (target.y - this.focus.y) * (1 - Math.exp(-dt * 8));

    const cp = Math.cos(this.pitch), sp = Math.sin(this.pitch);
    const dir = new THREE.Vector3(Math.sin(this.yaw) * cp, sp, Math.cos(this.yaw) * cp);
    // pull in along the view ray when blocked
    let allowed = this.distance;
    const step = 0.35;
    const p = new THREE.Vector3();
    for (let d = 0.6; d <= this.distance; d += step) {
      p.copy(this.focus).addScaledVector(dir, d);
      if (this.collision.blocked(p.x, p.y, p.z)) { allowed = Math.max(0.6, d - 0.45); break; }
    }
    // pull in fast, ease back out
    this.shownDistance = allowed < this.shownDistance ? allowed : this.shownDistance + (allowed - this.shownDistance) * (1 - Math.exp(-dt * 4));
    this.camera.position.copy(this.focus).addScaledVector(dir, this.shownDistance);
    this.camera.lookAt(this.focus);
  }
}
