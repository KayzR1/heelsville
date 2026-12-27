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
  /** 0..1 shake energy; the visible shake goes with its square, so small knocks stay subtle */
  private trauma = 0;
  private shakeT = 0;
  private bobPhase = 0;
  private bobAmt = 0;
  private breath = 0;
  /** set each frame by the game: how the player is moving (drives head bob) */
  motion = { speed: 0, grounded: true, flying: false };

  constructor(readonly camera: THREE.PerspectiveCamera, private readonly collision: CollisionWorld) {}

  /** the horizontal direction the camera looks along (for camera-relative movement) */
  forward(out = new THREE.Vector3()) {
    return out.set(-Math.sin(this.yaw), 0, -Math.cos(this.yaw));
  }

  /** knock the camera: 0.1 = footfall after a jump, 0.4 = a heavy landing */
  shake(amount: number) {
    this.trauma = Math.min(1, this.trauma + amount);
  }

  /**
   * Handheld feel, applied after whatever placed the camera this frame (orbit or cutscene):
   * a slow breathing drift, a walking bob in step with the stride, and shake.
   */
  applyFeel(dt: number, withBob: boolean) {
    const cam = this.camera;
    this.shakeT += dt;
    this.breath += dt;
    const m = this.motion;
    const target = withBob && m.grounded && !m.flying ? Math.min(1, m.speed / 6) : 0;
    this.bobAmt += (target - this.bobAmt) * (1 - Math.exp(-dt * 6));
    // stride: ~1.9 steps/s walking, faster when running
    this.bobPhase += dt * (5.5 + m.speed * 0.9);
    const bobY = Math.abs(Math.sin(this.bobPhase)) * 0.045 * this.bobAmt;
    const bobX = Math.sin(this.bobPhase) * 0.025 * this.bobAmt;
    const roll = Math.sin(this.bobPhase) * 0.004 * this.bobAmt + Math.sin(this.breath * 0.6) * 0.0025;
    const t = this.trauma * this.trauma;
    const n = (f: number, o: number) => Math.sin(this.shakeT * f + o) * 0.6 + Math.sin(this.shakeT * f * 2.17 + o * 1.3) * 0.4;
    cam.translateX(bobX + t * 0.12 * n(31, 1.2));
    cam.translateY(bobY + Math.sin(this.breath * 0.9) * 0.012 + t * 0.12 * n(29, 4.1));
    cam.rotateZ(roll + t * 0.03 * n(23, 7.7));
    cam.rotateX(t * 0.02 * n(27, 2.9));
    this.trauma = Math.max(0, this.trauma - dt * 1.4);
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
