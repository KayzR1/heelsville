import * as THREE from 'three';
import type { LoadedCampus } from '../world/loadCampus';
import { World } from '../world/World';
import { CollisionWorld } from '../player/collision';
import { CameraRig } from '../player/CameraRig';
import { WalkMode } from '../modes/WalkMode';
import type { Mode } from '../modes/Mode';
import { Input } from './input';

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
  mode: Mode;
  private acc = 0;
  private time = 0;
  private readonly clock = new THREE.Clock();
  private readonly hud?: HTMLDivElement;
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
    this.rig = new CameraRig(this.camera, this.collision);
    this.walk = new WalkMode(this.collision, this.rig, !touch);
    this.scene.add(this.walk.character.root);

    // start on McCorkle Place, just north of the Old Well, looking toward it
    const well = this.world.landmarks.get('oldWell')?.plan.anchor ?? { x: 0, z: 0 };
    const start = new THREE.Vector3(well.x, 0, well.z - 16);
    start.y = this.collision.groundAt(start.x, start.z, Infinity);
    this.mode = this.walk;
    this.walk.enter({ position: start, yaw: Math.PI });
    this.rig.snapTo(this.walk.focus, Math.PI);
    this.rig.pitch = 0.22;

    if (opts.debug) {
      this.hud = document.createElement('div');
      this.hud.className = 'debug-hud';
      document.getElementById('ui')!.appendChild(this.hud);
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

  private frame() {
    const dt = Math.min(this.clock.getDelta(), 0.1);
    this.input.beginFrame();
    this.acc += dt;
    let steps = 0;
    while (this.acc >= STEP && steps < 6) {
      this.mode.update(STEP, this.input);
      this.acc -= STEP;
      this.time += STEP;
      steps++;
      if (steps === 1) this.input.endFramePresses();
    }
    if (steps === 6) this.acc = 0;
    this.rig.update(dt, this.input, this.mode.focus);
    const camDist = this.camera.position.distanceTo(this.mode.focus);
    this.walk.character.setOpacity(Math.min(1, Math.max(0.15, (camDist - 0.9) / 1.4)));
    this.world.update(dt, this.time);
    this.world.followSun(this.mode.position);
    this.world.ground.update(this.renderer, this.mode.position, 1);
    this.renderer.render(this.scene, this.camera);
    this.input.endFrame();
    if (this.hud) this.updateHud();
  }

  private updateHud() {
    this.frames++;
    const now = performance.now();
    if (now - this.lastFps < 500) return;
    const fps = (this.frames * 1000) / (now - this.lastFps);
    this.frames = 0; this.lastFps = now;
    const i = this.renderer.info.render, p = this.mode.position;
    this.hud!.textContent = `${fps.toFixed(0)} fps  ${i.calls} calls  ${(i.triangles / 1000).toFixed(0)}k tris\n${this.mode.name}  x ${p.x.toFixed(1)}  z ${p.z.toFixed(1)}  y ${p.y.toFixed(1)}`;
  }
}
