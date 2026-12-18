import * as THREE from 'three';
import type { LoadedCampus } from '../world/loadCampus';
import { World } from '../world/World';
import { CollisionWorld } from '../player/collision';
import { CameraRig } from '../player/CameraRig';
import { WalkMode } from '../modes/WalkMode';
import { RamMode } from '../modes/RamMode';
import { Poof } from '../fx/Poof';
import type { Mode } from '../modes/Mode';
import { Input } from './input';
import { EventBus } from './events';
import { Save } from './save';
import { AudioEngine } from '../audio/AudioEngine';
import { whoosh, windLoop } from '../audio/sfx';
import { Hud } from '../ui/Hud';

export interface GameOptions {
  isTouch: boolean;
  debug: boolean;
}

const STEP = 1 / 60;

/** Owns the renderer, world, player and the frame loop. */
export class Game {
  readonly renderer: THREE.WebGLRenderer;
  readonly scene = new THREE.Scene();
  readonly camera: THREE.PerspectiveCamera;
  readonly world: World;
  readonly collision: CollisionWorld;
  readonly input: Input;
  readonly rig: CameraRig;
  readonly walk: WalkMode;
  readonly ram: RamMode;
  readonly poof = new Poof();
  mode: Mode;
  /** quests can ground the ram (no flying to the finish line) */
  ramAllowed = true;
  readonly bus = new EventBus();
  readonly save = new Save();
  readonly audio = new AudioEngine();
  readonly hud: Hud;
  /** per-frame systems (quests, minimap, effects) */
  readonly systems: { update(dt: number, time: number): void }[] = [];
  /** while true the player can't move (cutscenes); modes see a neutral input */
  locked = false;
  /** while set, this drives the camera instead of the orbit rig */
  camOverride: ((dt: number, camera: THREE.PerspectiveCamera) => void) | null = null;
  /** extra key handlers (map, quest panel): return true to swallow the key */
  readonly keyHandlers: ((code: string) => boolean)[] = [];
  private readonly neutral: Input;
  private wind: ((level: number) => void) | null = null;
  time = 0;
  /** hint line under the view; Game keeps it in step with the mode */
  hint: HTMLElement | null = null;
  private acc = 0;
  private readonly clock = new THREE.Clock();
  private readonly debugHud?: HTMLDivElement;
  private frames = 0;
  private lastFps = performance.now();

  constructor(canvas: HTMLCanvasElement, loaded: LoadedCampus, readonly opts: GameOptions) {
    const touch = opts.isTouch;
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: !touch, powerPreference: 'high-performance' });
    this.renderer.setPixelRatio(Math.min(devicePixelRatio, touch ? 1.5 : 2));
    this.renderer.setSize(innerWidth, innerHeight);
    this.renderer.shadowMap.enabled = !touch;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    // filmic response: richer golden-hour highlights, no clipped whites
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.25;
    this.camera = new THREE.PerspectiveCamera(60, innerWidth / innerHeight, 0.3, 6000);

    this.world = new World(loaded, this.scene, {
      groundTexSize: touch ? 2048 : 4096,
      groundAtlasSize: touch ? 2048 : 4096,
      terrainStep: 2,
      shadows: !touch,
      anisotropy: this.renderer.capabilities.getMaxAnisotropy(),
      maxTrees: touch ? 2500 : 14000,
      lowPolyTrees: touch,
      fogFar: touch ? 1500 : 2200,
    });
    this.collision = new CollisionWorld(this.world);
    this.input = new Input(canvas);
    this.hud = new Hud(document.getElementById('ui')!, touch);
    this.neutral = Object.assign(Object.create(Object.getPrototypeOf(this.input)), { moveX: 0, moveY: 0, jump: false, sprint: false, descend: false, lookDX: 0, lookDY: 0, zoom: 0, stick: null, pressed: new Set(), keys: new Set() }) as Input;
    this.rig = new CameraRig(this.camera, this.collision);
    this.walk = new WalkMode(this.collision, this.rig, !touch);
    this.scene.add(this.walk.character.root);
    this.ram = new RamMode(this.collision, this.rig, !touch);
    this.scene.add(this.ram.ram.root, this.poof.mesh);

    // start on McCorkle Place, just north of the Old Well, looking toward it
    const well = this.world.landmarks.get('oldWell')?.plan.anchor ?? { x: 0, z: 0 };
    const start = new THREE.Vector3(well.x, 0, well.z - 16);
    start.y = this.collision.groundAt(start.x, start.z, Infinity);
    this.mode = this.walk;
    this.walk.enter({ position: start, yaw: Math.PI });
    this.rig.snapTo(this.walk.focus, Math.PI);
    this.rig.pitch = 0.22;

    if (opts.debug) {
      this.debugHud = document.createElement('div');
      this.debugHud.className = 'debug-hud';
      document.getElementById('ui')!.appendChild(this.debugHud);
    }
    addEventListener('resize', () => this.resize());
  }

  private resize() {
    this.renderer.setSize(innerWidth, innerHeight);
    this.camera.aspect = innerWidth / innerHeight;
    this.camera.updateProjectionMatrix();
  }

  start() {
    this.renderer.setAnimationLoop(() => this.frame());
  }

  /** F: turn into the ram (from walking) or touch down (from flying) */
  toggleRam() {
    if (this.mode === this.walk) {
      if (!this.ramAllowed) { this.flash('The ram is grounded right now'); return; }
      this.switchTo(this.ram);
    } else if (this.mode === this.ram) {
      this.ram.land();
    }
  }

  private switchTo(next: WalkMode | RamMode) {
    const from = this.mode;
    this.poof.play(new THREE.Vector3(from.position.x, from.position.y + 0.9, from.position.z));
    from.exit();
    next.enter({ position: from.position.clone(), yaw: from.yaw });
    this.mode = next;
    whoosh(this.audio);
    this.bus.emit('mode:changed', { mode: next.name });
    this.updateHint();
  }

  /** start sound (call from the Start tap) */
  unlockAudio() {
    this.audio.unlock();
    if (!this.wind) this.wind = windLoop(this.audio);
  }

  /** put the walker at x/z facing yaw (fast travel, quest staging) */
  teleport(x: number, z: number, yaw: number) {
    if (this.mode === this.ram) this.switchTo(this.walk);
    const p = new THREE.Vector3(x, this.collision.groundAt(x, z, Infinity), z);
    this.walk.enter({ position: p, yaw });
    this.rig.snapTo(this.walk.focus, yaw);
    this.world.ground.update(this.renderer, this.walk.position, 4);
  }

  updateHint() {
    if (!this.hint) return;
    this.hint.textContent = document.body.classList.contains('is-touch')
      ? '' // the buttons say it all; the line only carries brief messages
      : this.mode === this.ram
        ? 'A/D turn · W throttle · S hover · Space climb · C dive · Shift boost · F land'
        : 'WASD move · drag to look · wheel zoom · Space jump · Shift sprint · F ram';
  }

  private flashTimer = 0;
  /** brief message in the hint line */
  flash(msg: string) {
    if (!this.hint) return;
    this.hint.textContent = msg;
    clearTimeout(this.flashTimer);
    this.flashTimer = window.setTimeout(() => this.updateHint(), 2200);
  }

  private frame() {
    const dt = Math.min(this.clock.getDelta(), 0.1);
    this.input.beginFrame();
    for (const code of ['KeyF', 'KeyE', 'KeyM', 'KeyQ', 'Escape', 'Enter']) {
      if (!this.input.hit(code)) continue;
      if (this.keyHandlers.some((h) => h(code))) continue;
      if (code === 'KeyF' && !this.locked) this.toggleRam();
    }
    this.acc += dt;
    let steps = 0;
    while (this.acc >= STEP && steps < 6) {
      this.mode.update(STEP, this.locked ? this.neutral : this.input);
      this.acc -= STEP;
      this.time += STEP;
      steps++;
      if (steps === 1) this.input.endFramePresses();
    }
    if (steps === 6) this.acc = 0;
    if (this.mode === this.ram && this.ram.landed) this.switchTo(this.walk);
    // field of view: widen with speed in flight
    const fov = this.mode === this.ram ? this.ram.fov : 60;
    if (Math.abs(this.camera.fov - fov) > 0.05) {
      this.camera.fov += (fov - this.camera.fov) * (1 - Math.exp(-dt * 4));
      this.camera.updateProjectionMatrix();
    }
    this.poof.update(dt);
    if (this.camOverride) this.camOverride(dt, this.camera);
    else this.rig.update(dt, this.locked ? this.neutral : this.input, this.mode.focus);
    for (const sys of this.systems) sys.update(dt, this.time);
    this.wind?.(this.mode === this.ram ? Math.min(1, this.ram.speed / 40) : 0);
    const camDist = this.camera.position.distanceTo(this.mode.focus);
    if (this.mode === this.walk) this.walk.character.setOpacity(Math.min(1, Math.max(0.15, (camDist - 0.9) / 1.4)));
    this.world.update(dt, this.time);
    this.world.followSun(this.mode.position);
    this.world.ground.update(this.renderer, this.mode.position, 1);
    this.renderer.render(this.scene, this.camera);
    this.input.endFrame();
    if (this.debugHud) this.updateHud();
  }

  private updateHud() {
    this.frames++;
    const now = performance.now();
    if (now - this.lastFps < 500) return;
    const fps = (this.frames * 1000) / (now - this.lastFps);
    this.frames = 0; this.lastFps = now;
    const i = this.renderer.info.render, p = this.mode.position;
    this.debugHud!.textContent = `${fps.toFixed(0)} fps  ${i.calls} calls  ${(i.triangles / 1000).toFixed(0)}k tris\n${this.mode.name}  x ${p.x.toFixed(1)}  z ${p.z.toFixed(1)}  y ${p.y.toFixed(1)}`;
  }
}
