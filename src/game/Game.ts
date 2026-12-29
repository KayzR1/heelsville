import * as THREE from 'three';
import { ContactShadow } from '../fx/ContactShadow';
import type { LoadedCampus } from '../world/loadCampus';
import { World } from '../world/World';
import { CollisionWorld } from '../player/collision';
import { CameraRig } from '../player/CameraRig';
import { WalkMode } from '../modes/WalkMode';
import { RamMode } from '../modes/RamMode';
import { Poof } from '../fx/Poof';
import { Dust } from '../fx/Dust';
import { Bursts, BURST } from '../fx/Bursts';
import type { Mode } from '../modes/Mode';
import { Input } from './input';
import { EventBus } from './events';
import { Save } from './save';
import { AudioEngine } from '../audio/AudioEngine';
import { whoosh, windLoop } from '../audio/sfx';
import { Hud } from '../ui/Hud';
import { shared } from '../render/globals';
import { installHeightFog } from '../render/fog';
import { dbg } from '../render/debugFlags';
import { Pipeline } from '../render/Pipeline';
import { createSky } from '../world/materials';

export interface GameOptions {
  isTouch: boolean;
  debug: boolean;
  /** phone-grade rendering (defaults to isTouch; the graphics setting can override) */
  lowGfx?: boolean;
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
  readonly bursts = new Bursts();
  private readonly dust: Dust;
  mode: Mode;
  /** quests can ground the ram (no flying to the finish line) */
  ramAllowed = true;
  readonly bus = new EventBus();
  readonly save = new Save();
  readonly audio = new AudioEngine();
  readonly hud: Hud;
  readonly pipeline: Pipeline;
  private readonly contact = new ContactShadow();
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
  /** while true nothing simulates, renders or sounds (pause menu) */
  paused = false;
  /** pausing is only allowed once play has started (not on the title) */
  canPause = false;
  /** Esc / P with nothing else to close: toggle the pause menu */
  pauseHandler: (() => void) | null = null;
  // adaptive resolution
  private readonly prLevels: number[];
  private prIdx: number;
  /** highest level allowed: lowered when stepping up made things slow again */
  private prCeil: number;
  private govT = 0;
  private govFrames = 0;
  private govGood = 0;
  private govCool = 2;
  private acc = 0;
  private readonly clock = new THREE.Clock();
  private readonly debugHud?: HTMLDivElement;
  private frames = 0;
  private lastFps = performance.now();

  constructor(canvas: HTMLCanvasElement, loaded: LoadedCampus, readonly opts: GameOptions) {
    const touch = opts.isTouch;
    const low = opts.lowGfx ?? touch;
    shared.tier = low ? 'low' : 'high';
    // haze that pools in the valleys; must be patched in before any material compiles
    if (!dbg.nofog) installHeightFog({ baseHeight: 45, falloff: 1 / 70, farFade: low ? 1700 : 2400 });
    // the high tier antialiases in its HDR target instead of the canvas
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: low, powerPreference: 'high-performance' });
    // resolution steps the governor moves between (see govern); start at the top
    const maxPr = Math.min(devicePixelRatio, low ? 1.5 : 2);
    this.prLevels = (low ? [0.75, 1, 1.25, 1.5] : [1, 1.25, 1.5, 1.75, 2]).filter((v) => v < maxPr - 0.01).concat(maxPr);
    this.prIdx = this.prCeil = this.prLevels.length - 1;
    this.renderer.setPixelRatio(maxPr);
    this.renderer.setSize(innerWidth, innerHeight);
    this.renderer.shadowMap.enabled = !dbg.noshadow;
    this.renderer.shadowMap.type = low ? THREE.PCFShadowMap : THREE.PCFSoftShadowMap;
    // filmic response: rich golden-hour highlights, no clipped whites
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.12;
    this.renderer.info.autoReset = false; // several passes per frame: count them all
    this.camera = new THREE.PerspectiveCamera(60, innerWidth / innerHeight, 0.3, 6000);
    // image-based ambient light: the sky itself, prefiltered for every roughness
    const pmrem = new THREE.PMREMGenerator(this.renderer);
    const envScene = new THREE.Scene();
    envScene.add(createSky(100, true));
    this.scene.environment = pmrem.fromScene(envScene, 0, 0.1, 400).texture;
    this.scene.environmentIntensity = 0.55;
    pmrem.dispose();

    this.world = new World(loaded, this.scene, {
      groundTexSize: low ? 2048 : 4096,
      groundAtlasSize: low ? 2048 : 4096,
      terrainStep: 2,
      shadows: !dbg.noshadow,
      shadowMapSize: low ? 1024 : 2048,
      shadowExtent: low ? 70 : 140,
      anisotropy: this.renderer.capabilities.getMaxAnisotropy(),
      maxTrees: low ? 2500 : 14000,
      lowPolyTrees: low,
      fogFar: low ? 1500 : 2200,
    });
    this.collision = new CollisionWorld(this.world);
    this.input = new Input(canvas);
    this.hud = new Hud(document.getElementById('ui')!, touch);
    this.neutral = Object.assign(Object.create(Object.getPrototypeOf(this.input)), { moveX: 0, moveY: 0, jump: false, sprint: false, descend: false, lookDX: 0, lookDY: 0, zoom: 0, stick: null, pressed: new Set(), keys: new Set() }) as Input;
    this.rig = new CameraRig(this.camera, this.collision);
    this.walk = new WalkMode(this.collision, this.rig, !touch);
    this.scene.add(this.walk.character.root);
    this.ram = new RamMode(this.collision, this.rig, !touch);
    this.scene.add(this.ram.ram.root, this.poof.mesh, this.bursts.object);
    this.scene.add(this.contact.mesh);
    this.dust = new Dust(low ? 220 : 700);
    this.scene.add(this.dust.points);
    // feet hitting the ground: a puff of path dust and a knock of the camera
    this.walk.onLand = (v) => {
      const p = this.walk.position;
      this.bursts.emit(new THREE.Vector3(p.x, p.y + 0.05, p.z), Math.round(6 + v * 1.5), BURST.dust);
      this.rig.shake(Math.min(0.5, (v - 3) * 0.05));
    };

    // start on McCorkle Place, just north of the Old Well, looking toward it
    const well = this.world.landmarks.get('oldWell')?.plan.anchor ?? { x: 0, z: 0 };
    const start = new THREE.Vector3(well.x, 0, well.z - 16);
    start.y = this.collision.groundAt(start.x, start.z, Infinity);
    this.mode = this.walk;
    this.walk.enter({ position: start, yaw: Math.PI });
    this.rig.snapTo(this.walk.focus, Math.PI);
    this.rig.pitch = 0.22;

    this.pipeline = new Pipeline(this.renderer, this.scene, this.camera, { post: !low && !dbg.nopost, samples: 0 });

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
    this.pipeline.setSize(innerWidth, innerHeight);
    if (this.paused) this.pipeline.render(this.time); // keep the frozen frame behind the menu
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

  setPaused(p: boolean) {
    if (p === this.paused) return;
    this.paused = p;
    const ctx = this.audio.ctx;
    if (ctx) void (p ? ctx.suspend() : ctx.resume());
    this.input.releaseAll();
    this.clock.getDelta(); // no time passes while paused
    this.govT = 0; this.govFrames = 0; this.govCool = 2;
  }

  /**
   * Adaptive resolution: every 2 s compare the frame rate with the target and
   * step the pixel ratio. Stepping up again only after a run of good windows,
   * and never back to a level that already proved too slow.
   */
  private govern() {
    if (document.hidden) return;
    const now = performance.now();
    if (!this.govT) { this.govT = now; this.govFrames = 0; return; }
    this.govFrames++;
    if (now - this.govT < 2000) return;
    const fps = (this.govFrames * 1000) / (now - this.govT); // wall clock: dt is clamped
    this.govT = now; this.govFrames = 0;
    if (this.govCool > 0) { this.govCool--; return; }
    if (fps < 45 && this.prIdx > 0) {
      if (this.govGood < 0) this.prCeil = this.prIdx - 1; // just stepped up and it didn't hold
      this.setPrLevel(this.prIdx - 1);
      this.govGood = 0;
    } else if (fps > 57) {
      if (++this.govGood >= 4 && this.prIdx < this.prCeil) { this.setPrLevel(this.prIdx + 1); this.govGood = -1; }
    } else this.govGood = Math.min(this.govGood, 0);
  }

  private setPrLevel(i: number) {
    this.prIdx = i;
    this.renderer.setPixelRatio(this.prLevels[i]);
    this.resize();
    this.govCool = 1;
  }

  get pixelRatio() { return this.prLevels[this.prIdx]; }

  private frame() {
    const dt = Math.min(this.clock.getDelta(), 0.1);
    this.input.beginFrame();
    if (this.paused) {
      if (this.input.hit('Escape') || this.input.hit('KeyP')) this.pauseHandler?.();
      this.input.endFramePresses();
      this.input.endFrame();
      return;
    }
    for (const code of ['KeyF', 'KeyE', 'KeyM', 'KeyQ', 'Escape', 'KeyP', 'Enter']) {
      if (!this.input.hit(code)) continue;
      if (this.keyHandlers.some((h) => h(code))) continue;
      if (code === 'KeyF' && !this.locked) this.toggleRam();
      if ((code === 'Escape' || code === 'KeyP') && this.canPause && !this.camOverride) { this.pauseHandler?.(); return; }
    }
    if (this.canPause) this.govern();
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
    if (this.mode === this.ram && this.ram.landed) {
      const p = this.ram.position;
      this.bursts.emit(new THREE.Vector3(p.x, p.y + 0.1, p.z), 28, BURST.dust);
      this.rig.shake(0.35);
      this.switchTo(this.walk);
    }
    // field of view: widen with speed in flight
    const fov = this.mode === this.ram ? this.ram.fov : 60;
    if (Math.abs(this.camera.fov - fov) > 0.05) {
      this.camera.fov += (fov - this.camera.fov) * (1 - Math.exp(-dt * 4));
      this.camera.updateProjectionMatrix();
    }
    this.poof.update(dt);
    this.bursts.update(dt);
    if (this.camOverride) this.camOverride(dt, this.camera);
    else this.rig.update(dt, this.locked ? this.neutral : this.input, this.mode.focus);
    // handheld feel: stride bob on foot, buffeting at full boost, shake from impacts
    const m = this.rig.motion;
    m.flying = this.mode === this.ram;
    m.speed = this.mode === this.walk ? this.walk.speed : this.ram.speed;
    m.grounded = this.mode === this.walk ? this.walk.onGround : false;
    if (m.flying && this.ram.speed > 32) this.rig.shake(dt * (this.ram.speed - 32) * 0.012);
    this.rig.applyFeel(dt, !this.camOverride && !this.locked);
    this.dust.update(this.camera);
    {
      const p = this.mode.position, flying = this.mode === this.ram;
      const g = this.collision.groundAt(p.x, p.z, p.y + 0.5);
      this.contact.update(p.x, p.z, g, p.y - g - (flying ? 0.9 : 0), flying ? 3.2 : 1.7);
    }
    for (const sys of this.systems) sys.update(dt, this.time);
    this.wind?.(this.mode === this.ram ? Math.min(1, this.ram.speed / 40) : 0);
    const camDist = this.camera.position.distanceTo(this.mode.focus);
    if (this.mode === this.walk) this.walk.character.setOpacity(Math.min(1, Math.max(0.15, (camDist - 0.9) / 1.4)));
    this.world.update(dt, this.time);
    this.world.followSun(this.mode.position);
    this.world.ground.update(this.renderer, this.mode.position, 1);
    shared.uTime.value = this.time;
    this.renderer.info.reset();
    this.pipeline.render(this.time);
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
    this.debugHud!.textContent = `${fps.toFixed(0)} fps  ${this.pixelRatio}x  ${i.calls} calls  ${(i.triangles / 1000).toFixed(0)}k tris\n${this.mode.name}  x ${p.x.toFixed(1)}  z ${p.z.toFixed(1)}  y ${p.y.toFixed(1)}`;
  }
}
