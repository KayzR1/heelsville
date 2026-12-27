import * as THREE from 'three';
import type { Input } from '../game/input';
import type { CollisionWorld } from '../player/collision';
import type { CameraRig } from '../player/CameraRig';
import { Character } from '../player/Character';
import type { Mode } from './Mode';

const RADIUS = 0.32;
const HEIGHT = 1.78;
const STEP_UP = 0.5; // curbs, stairs, the Pit's steps
const SNAP_DOWN = 0.6; // stay glued to the ground walking downhill / down steps
const WALK = 4.6;
const SPRINT = 8.2;
const GRAVITY = 24;
const JUMP_V = 7.6;

/**
 * Third-person walking: camera-relative movement, sliding collision against
 * buildings, landmarks and tree trunks, stepping up curbs and stairs, gravity
 * and jumping, standing on bridges, roofs and Kenan's stands.
 */
export class WalkMode implements Mode {
  readonly name = 'walk';
  readonly position = new THREE.Vector3();
  readonly focus = new THREE.Vector3();
  readonly character: Character;
  yaw = 0;
  private readonly vel = new THREE.Vector3();
  private grounded = false;
  /** called on touchdown with the downward speed (m/s) */
  onLand: ((impact: number) => void) | null = null;
  private coyote = 0; // brief grace to jump just after walking off an edge
  private jumpBuffer = 0;
  private readonly tmp = new THREE.Vector3();

  constructor(private readonly collision: CollisionWorld, private readonly rig: CameraRig, shadows: boolean) {
    this.character = new Character(shadows);
  }

  enter(from: { position: THREE.Vector3; yaw: number }) {
    const p = from.position;
    const g = this.collision.groundAt(p.x, p.z, p.y + STEP_UP);
    this.position.set(p.x, Math.max(p.y, g), p.z);
    this.yaw = from.yaw;
    this.vel.set(0, 0, 0);
    this.grounded = this.position.y <= g + 0.01;
    this.character.root.visible = true;
    this.sync();
  }
  exit() { this.character.root.visible = false; }

  /** horizontal speed right now (m/s) */
  get speed() { return Math.hypot(this.vel.x, this.vel.z); }
  get onGround() { return this.grounded; }

  update(dt: number, input: Input) {
    const c = this.collision, p = this.position;

    // --- desired velocity, relative to the camera ---
    const fwd = this.rig.forward(this.tmp);
    const rx = -fwd.z, rz = fwd.x; // right = forward rotated -90°
    let wx = fwd.x * input.moveY + rx * input.moveX;
    let wz = fwd.z * input.moveY + rz * input.moveX;
    const amount = Math.min(1, Math.hypot(wx, wz));
    if (amount > 0.001) { const l = Math.hypot(wx, wz); wx /= l; wz /= l; }
    const top = (input.sprint ? SPRINT : WALK) * amount;
    const accel = this.grounded ? 16 : 4;
    const k = 1 - Math.exp(-accel * dt);
    this.vel.x += (wx * top - this.vel.x) * k;
    this.vel.z += (wz * top - this.vel.z) * k;

    // --- horizontal move with collision; never step up more than STEP_UP ---
    const tryMove = (nx: number, nz: number) => {
      [nx, nz] = c.pushOut(nx, nz, p.y, RADIUS, HEIGHT, STEP_UP);
      const g = c.groundAt(nx, nz, p.y + STEP_UP);
      if (g > p.y + STEP_UP) return false; // a ledge too tall (the stands' front wall, a steep bank)
      p.x = nx; p.z = nz;
      return true;
    };
    const dx = this.vel.x * dt, dz = this.vel.z * dt;
    if (dx || dz) {
      if (!tryMove(p.x + dx, p.z + dz)) {
        // slide along whichever axis still works
        if (!tryMove(p.x + dx, p.z)) { this.vel.x = 0; if (!tryMove(p.x, p.z + dz)) this.vel.z = 0; }
        else this.vel.z = 0;
      }
    } else {
      [p.x, p.z] = c.pushOut(p.x, p.z, p.y, RADIUS, HEIGHT, STEP_UP); // something moved into us
    }

    // --- vertical ---
    if (input.hit('Space')) this.jumpBuffer = 0.15;
    this.jumpBuffer -= dt;
    this.coyote -= dt;
    if (this.jumpBuffer > 0 && (this.grounded || this.coyote > 0)) {
      this.vel.y = JUMP_V;
      this.grounded = false;
      this.coyote = 0;
      this.jumpBuffer = 0;
    }
    const g = c.groundAt(p.x, p.z, p.y + STEP_UP);
    if (this.grounded && this.vel.y <= 0 && p.y - g <= SNAP_DOWN) {
      p.y = g; // walk smoothly up steps and down slopes
      this.vel.y = 0;
    } else {
      this.vel.y -= GRAVITY * dt;
      p.y += this.vel.y * dt;
      const g2 = c.groundAt(p.x, p.z, Math.max(p.y, p.y - this.vel.y * dt) + STEP_UP * 0.5);
      if (p.y <= g2) {
        p.y = g2;
        if (this.vel.y < -3) this.onLand?.(-this.vel.y);
        this.vel.y = 0;
        this.grounded = true;
      } else {
        if (this.grounded) this.coyote = 0.12;
        this.grounded = false;
      }
      // bump your head on a ceiling (walking under a bridge and jumping)
    }

    // --- face the way we move ---
    const sp = this.speed;
    if (sp > 0.3) {
      const target = Math.atan2(-this.vel.x, -this.vel.z);
      let d = target - this.yaw;
      d = Math.atan2(Math.sin(d), Math.cos(d));
      this.yaw += d * (1 - Math.exp(-dt * 12));
    }
    this.character.animate(dt, sp, this.grounded, this.vel.y);
    this.sync();
  }

  private sync() {
    this.character.root.position.copy(this.position);
    this.character.root.rotation.y = this.yaw;
    this.focus.set(this.position.x, this.position.y + 1.55, this.position.z);
  }
}
