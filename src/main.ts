import * as THREE from 'three';
import { MapControls } from 'three/examples/jsm/controls/MapControls.js';
import './ui/ui.css';
import { loadCampus } from './world/loadCampus';
import { World } from './world/World';

/**
 * Checkpoint 2 viewer: the campus with its hand-modeled landmarks, a debug
 * map camera and landmark labels. (Gameplay arrives in Checkpoint 3.)
 */
const canvas = document.getElementById('game') as HTMLCanvasElement;
const ui = document.getElementById('ui')!;
const isTouch = matchMedia('(pointer: coarse)').matches;

const loading = document.createElement('div');
loading.className = 'loading';
loading.innerHTML = '<div><div>Loading Heelsville…</div><div class="bar"><i></i></div></div>';
document.body.appendChild(loading);
const bar = loading.querySelector('i')!;

const renderer = new THREE.WebGLRenderer({ canvas, antialias: !isTouch, powerPreference: 'high-performance' });
renderer.setPixelRatio(Math.min(devicePixelRatio, isTouch ? 1.5 : 2));
renderer.setSize(innerWidth, innerHeight);
renderer.shadowMap.enabled = !isTouch;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;

const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(55, innerWidth / innerHeight, 1, 6000);

const loaded = await loadCampus(import.meta.env.BASE_URL, (f) => (bar.style.width = `${f * 100}%`));
const world = new World(loaded, scene, {
  groundTexSize: isTouch ? 2048 : 4096,
  terrainStep: 2, // 12 m mesh; source elevation is ~10 m anyway
  shadows: !isTouch,
  anisotropy: renderer.capabilities.getMaxAnisotropy(),
  maxTrees: isTouch ? 6000 : 14000,
  lowPolyTrees: isTouch,
  fogFar: isTouch ? 1800 : 2400,
});
loading.remove();

// camera: start looking at the Old Well from the south-east
const well = world.campus.named.oldWell ?? { x: 0, z: 0 };
const wy = world.terrain.heightAt(well.x, well.z);
camera.position.set(well.x + 380, wy + 320, well.z + 420);
const controls = new MapControls(camera, canvas);
controls.target.set(well.x, wy, well.z);
controls.enableDamping = true;
controls.maxPolarAngle = Math.PI * 0.48;
controls.minDistance = 20;
controls.maxDistance = 2500;
controls.update();

// landmark anchor labels (to verify OSM placement)
const labels: { el: HTMLDivElement; p: THREE.Vector3 }[] = [];
const addLabel = (text: string, x: number, z: number) => {
  const el = document.createElement('div');
  el.className = 'debug-label';
  el.textContent = text;
  ui.appendChild(el);
  labels.push({ el, p: new THREE.Vector3(x, world.terrain.heightAt(x, z) + 25, z) });
};
for (const { def, plan } of world.landmarks.values()) addLabel(def.title, plan.anchor.x, plan.anchor.z);
const fc = world.campus.places.franklinColumbia;
if (fc) addLabel('Franklin St & Columbia St', fc.x, fc.z);

const hud = document.createElement('div');
hud.className = 'debug-hud';
ui.appendChild(hud);

addEventListener('resize', () => {
  renderer.setSize(innerWidth, innerHeight);
  camera.aspect = innerWidth / innerHeight;
  camera.updateProjectionMatrix();
});

const v = new THREE.Vector3();
let frames = 0, last = performance.now(), fps = 0;
const clock = new THREE.Clock();
renderer.setAnimationLoop(() => {
  const dt = Math.min(clock.getDelta(), 0.1);
  world.update(dt, clock.elapsedTime);
  controls.update();
  world.followSun(controls.target);
  // debug viewer: push fog back when zoomed far out so the overview stays readable
  const alt = camera.position.y - controls.target.y;
  world.fog.far = Math.max(2400, alt * 2.2);
  world.fog.near = world.fog.far * 0.15;
  renderer.render(scene, camera);
  for (const l of labels) {
    v.copy(l.p).project(camera);
    const vis = v.z < 1 && Math.abs(v.x) < 1.1 && Math.abs(v.y) < 1.1;
    l.el.style.display = vis ? '' : 'none';
    if (vis) l.el.style.transform = `translate(${((v.x + 1) / 2) * innerWidth}px, ${((1 - v.y) / 2) * innerHeight}px) translate(-50%, -100%)`;
  }
  frames++;
  const now = performance.now();
  if (now - last > 500) {
    fps = (frames * 1000) / (now - last); frames = 0; last = now;
    const i = renderer.info.render;
    hud.textContent = `${fps.toFixed(0)} fps  ${i.calls} calls  ${(i.triangles / 1000).toFixed(0)}k tris\n${world.campus.buildings.length} buildings · ${world.campus.meta.source.includes('mail.ru') ? 'Overpass' : 'OSM'} data`;
  }
});
(window as unknown as { __hv: unknown }).__hv = { world, camera, controls, renderer, scene, THREE };
