import * as THREE from 'three';
import type { Input } from '../game/input';
import type { CollisionWorld } from '../player/collision';
import type { CameraRig } from '../player/CameraRig';
import { Ram } from '../player/Ram';
import type { Mode } from './Mode';

const CRUISE = 20; // m/s with W held
const GLIDE = 9; // no throttle
const HOVER = 1.5; // S held
const BOOST = 44;
const TURN = 1.55; // rad/s at full stick
const CLIMB = 10;
const DIVE = 14;
const CEILING = 340; // world y; climbing fades out over the last 60 m
const RADIUS = 0.7;
const BODY_H = 1.4;

/**
 * Ram flight: arcade-style. A/D turn and bank into the turn, W throttles up to
 * cruise, S slows to a hover, Space climbs, C dives, Shift boosts. Walls stop
 * you, roofs and the ground hold you up (touch down and the ram gallops).
 * `land()` starts a quick descent; `landed` turns true on touchdown so the game
 * can swap back to walking.
 */
export class RamMode implements Mode {
  readonly name = 'ram';
  readonly position = new THREE.Vector3();
  readonly focus = new THREE.Vector3();
  readonly ram: Ram;
  yaw = 0;
  speed = 0;
  private vy = 0;
  private turn = 0;
  private roll = 0;
  private pitch = 0;
  /** 0..1, eased: drives the FOV kick and the wool wobble */
  boost = 0;
  private flying = true;
  private landing = false;
  landed = false;
  private savedDistance = 6.5;
  private savedMax = 16;

  constructor(private readonly collision: CollisionWorld, private readonly rig: CameraRig, shadows: boolean) {
    this.ram = new Ram(shadows);
  }

  enter(from: { position: THREE.Vector3; yaw: number }) {
    const p = from.position;
    this.position.copy(p);
    this.yaw = from.yaw;
    this.speed = 4;
    this.vy = 7; // a hop into the air
    this.turn = this.roll = this.pitch = this.boost = 0;
    this.landing = this.landed = false;
    this.flying = true;
    this.ram.root.visible = true;
    this.savedDistance = this.rig.distance;
    this.savedMax = this.rig.maxDistance;
    this.rig.maxDistance = 40;
    this.rig.distance = Math.max(this.rig.distance, 8.5);
    this.sync();
  }

  exit() {
    this.ram.root.visible = false;
    this.rig.maxDistance = this.savedMax;
    this.rig.distance = Math.min(this.savedDistance, this.savedMax);
    this.rig.chaseYaw = null;
  }

  /** begin touching down; `landed` flips once on the ground */
  land() {
    this.landing = true;
    if (!this.flying) this.landed = true;
  }
  get isLanding() { return this.landing; }
  /** height above whatever is underneath */
  get altitude() { return this.position.y - this.collision.groundAt(this.position.x, this.position.z, this.position.y + 0.5); }

  update(dt: number, input: Input) {
    const c = this.collision, p = this.position;
    const ease = (rate: number) => 1 - Math.exp(-rate * dt);

    // --- steering and throttle ---
    const steer = this.landing ? 0 : -input.moveX;
    this.turn += (steer * TURN * (1 - 0.3 * this.boost) - this.turn) * ease(6);
    this.yaw += this.turn * dt;
    const boosting = !this.landing && input.sprint && input.moveY > -0.1;
    this.boost += ((boosting ? 1 : 0) - this.boost) * ease(boosting ? 3 : 2);
    let target = input.moveY > 0.1 ? GLIDE + (CRUISE - GLIDE) * input.moveY : input.moveY < -0.1 ? HOVER : GLIDE;
    if (boosting) target = BOOST;
    if (this.landing) target = Math.min(this.speed, 6);
    if (!this.flying && !boosting) target *= 0.5; // galloping on the ground
    this.speed += (target - this.speed) * ease(target > this.speed ? (boosting ? 2.2 : 1.4) : 1.2);

    // --- climb / dive ---
    let vt = 0;
    if (input.jump) vt += CLIMB * (1 + 0.4 * this.boost);
    if (input.descend) vt -= DIVE;
    if (this.landing) vt = -Math.min(26, 4 + this.altitude * 1.4);
    if (vt > 0 && p.y > CEILING - 60) vt *= Math.max(0, (CEILING - p.y) / 60);
    this.vy += (vt - this.vy) * ease(this.landing ? 4 : 3);

    // --- move: walls stop us (slide along them), the ground and roofs hold us up ---
    const fx = -Math.sin(this.yaw), fz = -Math.cos(this.yaw);
    let nx = p.x + fx * this.speed * dt, nz = p.z + fz * this.speed * dt;
    [nx, nz] = c.pushOut(nx, nz, p.y + 0.15, RADIUS, BODY_H, 0.35);
    const moved = Math.hypot(nx - p.x, nz - p.z), wanted = this.speed * dt;
    if (wanted > 0.01 && moved < wanted * 0.6) this.speed *= 1 - ease(4); // scraping a wall bleeds speed
    p.x = nx; p.z = nz;
    p.y += this.vy * dt;
    const g = c.groundAt(p.x, p.z, p.y + 0.6);
    if (p.y <= g) {
      p.y = g;
      if (this.vy < 0) this.vy = 0;
    }
    this.flying = p.y > g + 0.25 || this.vy > 0.5;
    if (this.landing && !this.flying) this.landed = true;

    // --- pose: bank into turns, pitch with the climb ---
    const rollT = this.flying ? THREE.MathUtils.clamp(this.turn * 0.55 * Math.min(1, this.speed / 10), -0.8, 0.8) : 0;
    const pitchT = this.flying ? Math.atan2(this.vy, Math.max(this.speed, 5)) * 0.8 : 0;
    this.roll += (rollT - this.roll) * ease(5);
    this.pitch += (pitchT - this.pitch) * ease(5);
    this.ram.animate(dt, this.speed, this.flying, this.boost);

    // the camera swings back behind us when the player isn't looking around
    this.rig.chaseYaw = this.yaw;
    this.sync();
  }

  /** field of view the game should ease toward */
  get fov() { return 60 + 13 * this.boost + Math.min(4, this.speed / 8); }

  private sync() {
    this.ram.root.position.copy(this.position);
    this.ram.root.rotation.y = this.yaw;
    this.ram.tilt.rotation.set(this.pitch, 0, this.roll);
    this.focus.set(this.position.x, this.position.y + 1.5, this.position.z);
  }
}
