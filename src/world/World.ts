import * as THREE from 'three';
import { shared } from '../render/globals';
import type { Campus } from './campusTypes';
import type { LoadedCampus } from './loadCampus';
import { Terrain } from './terrain';
import { GroundPainter } from './groundPainter';
import { GroundDetail } from './groundDetail';
import type { UncData } from './uncData';
import { buildStreetscape, type Streetscape } from './streetscape';
import { buildBuildingChunks, placeBuildings, type PlacedBuilding } from './buildings';
import { createBuildingMaterial, createSky } from './materials';
import { buildTreeMeshes, generateTrees, type TreeInstance } from './trees';
import { PALETTE } from '../game/config';
import { surface } from '../render/surface';
import { LANDMARKS, type LandmarkDef, type LandmarkPlan, type LandmarkBuilt, type Collider } from './landmarks';
import { pointInRing, orientedRect, ringArea } from './buildings';
import { buildBridges, type BridgeDeck } from './bridges';

export interface LandmarkInstance {
  def: LandmarkDef;
  plan: LandmarkPlan;
  built: LandmarkBuilt;
}

export interface WorldQuality {
  groundTexSize: number;
  groundAtlasSize: number;
  terrainStep: number;
  shadows: boolean;
  anisotropy: number;
  maxTrees: number;
  lowPolyTrees: boolean;
  fogFar: number;
  shadowMapSize: number;
  shadowExtent: number;
}

const SKIRT = 2600; // meters of apron beyond the map edge (fades into fog)
const EDGE_FOREST = 220;

/** Everything static about the campus. Gameplay systems query this. */
export class World {
  readonly campus: Campus;
  readonly terrain: Terrain;
  readonly placed: PlacedBuilding[];
  readonly trees: TreeInstance[];
  readonly root = new THREE.Group();
  readonly sun: THREE.DirectionalLight;
  readonly sky: THREE.Mesh;
  readonly fog: THREE.FogExp2;
  readonly hemi: THREE.HemisphereLight;
  /** hand-modeled landmarks that were found in the data, by id */
  readonly landmarks = new Map<string, LandmarkInstance>();
  readonly landmarkColliders: Collider[] = [];
  readonly bridges: BridgeDeck[];
  readonly unc: UncData | null;
  readonly ground: GroundDetail;
  /** UNC street furniture (walls, fences, lights, benches); null without survey data */
  readonly street: Streetscape | null = null;
  private readonly sunOffset = new THREE.Vector3(...PALETTE.sunDir).normalize().multiplyScalar(500);

  constructor(loaded: LoadedCampus, scene: THREE.Scene, q: WorldQuality) {
    this.campus = loaded.campus;
    this.unc = loaded.unc;
    if (this.unc) applyUncBuildingInfo(this.campus, this.unc);
    this.terrain = new Terrain(loaded.campus.meta.terrain, loaded.terrain, loaded.campus.meta.size);
    this.root.name = 'world';

    // --- landmarks, phase 1: plan against the raw data (what they replace, ground leveling) ---
    const buildingsById = new Map(this.campus.buildings.map((b) => [b.id, b]));
    const planned: { def: LandmarkDef; plan: LandmarkPlan }[] = [];
    for (const def of LANDMARKS) {
      const plan = def.plan({ campus: this.campus, terrain: this.terrain, buildingsById, unc: this.unc }, this.campus.named[def.id]);
      if (plan) planned.push({ def, plan });
      else console.warn(`[heelsville] landmark "${def.id}" not found in the map data; skipped`);
    }
    const skip = new Set<string>();
    for (const { plan } of planned) {
      for (const id of plan.replaces ?? []) skip.add(id);
      if (plan.replaceInside) {
        for (const b of this.campus.buildings) {
          let cx = 0, cz = 0;
          const n = b.p.length / 2;
          for (let i = 0; i < b.p.length; i += 2) { cx += b.p[i] / n; cz += b.p[i + 1] / n; }
          if (pointInRing(cx, cz, plan.replaceInside)) skip.add(b.id);
        }
      }
      for (const f of plan.flatten ?? []) this.terrain.flatten(f.poly, f.height, f.feather);
    }
    // drop replaced buildings from the campus itself (ground shadows, map, collisions all follow), add rebuilt pieces
    this.campus.buildings = this.campus.buildings.filter((b) => !skip.has(b.id)).concat(planned.flatMap(({ plan }) => plan.addBuildings ?? []));
    for (const { plan } of planned) plan.shapeGround?.(this.terrain);
    const holes = planned.flatMap(({ plan }) => plan.holes ?? []);
    const clearTrees = planned.flatMap(({ plan }) => plan.clearTrees ?? []);

    // ground height field for contact shading on every material (render/surface.ts)
    {
      const t = this.terrain, { tex, min } = t.heightTexture();
      shared.uGroundH.value = tex;
      shared.uGroundBox.value.set(t.x0, t.z0, 1 / t.width, 1 / t.depth);
      shared.uGroundInfo.value.set(t.nx, t.nz, min, 0);
    }
    // trees first: the ground painter shades the ground under them
    this.trees = generateTrees(this.campus, this.terrain, { maxTrees: q.maxTrees, edgeBand: q.lowPolyTrees ? EDGE_FOREST * 0.6 : EDGE_FOREST, edgeSpacing: q.lowPolyTrees ? 19 : 13, clear: clearTrees, unc: this.unc });

    // --- atmosphere: golden hour ---
    // height fog (see render/fog.ts): density is the haze at valley level; the far edge fades out entirely
    this.fog = new THREE.FogExp2(PALETTE.fog, 0.00055);
    scene.fog = this.fog;
    this.sky = createSky(4000);
    scene.add(this.sky);
    // cool sky bounce from above, warm earth bounce from below; the environment map adds the rest
    this.hemi = new THREE.HemisphereLight('#9fbbdc', '#6e5c3e', 0.35);
    scene.add(this.hemi);
    // warm key light: the low golden-hour sun
    this.sun = new THREE.DirectionalLight(PALETTE.sun, 3.8);
    this.sun.position.copy(this.sunOffset);
    scene.add(this.sun, this.sun.target);
    if (q.shadows) {
      this.sun.castShadow = true;
      const s = this.sun.shadow;
      s.mapSize.set(q.shadowMapSize, q.shadowMapSize);
      const e = q.shadowExtent;
      s.camera.left = -e; s.camera.right = e; s.camera.top = e; s.camera.bottom = -e;
      s.camera.near = 50; s.camera.far = 1200;
      s.bias = -0.0005;
      s.normalBias = 0.35 * (e / 140) * (2048 / q.shadowMapSize);
      s.radius = 3; // softer penumbra (PCF soft)
      s.blurSamples = 12;
    }

    // --- terrain with painted ground + skirt beyond the edge ---
    this.ground = new GroundDetail(new GroundPainter(this.campus, this.unc, this.trees), this.terrain, {
      globalSize: q.groundTexSize, atlasSize: q.groundAtlasSize, anisotropy: q.anisotropy,
    });
    const ground = new THREE.Mesh(this.terrain.buildGeometry(q.terrainStep, holes), this.ground.material);
    ground.name = 'ground';
    ground.receiveShadow = q.shadows;
    this.root.add(ground);
    this.root.add(this.buildSkirt());

    // --- buildings ---
    const material = createBuildingMaterial();
    this.placed = placeBuildings(this.campus.buildings, this.terrain, this.campus);
    this.root.add(buildBuildingChunks(this.placed, material));
    const bridges = buildBridges(this.campus, this.terrain, material, q.shadows);
    this.bridges = bridges.decks;
    this.root.add(bridges.mesh);

    // --- streetscape from the survey ---
    if (this.unc) {
      const exclude = [...holes, ...planned.flatMap(({ plan }) => (plan.replaceInside ? [plan.replaceInside] : []))];
      this.street = buildStreetscape(this.unc, this.campus, this.terrain, {
        shadows: q.shadows, lowPoly: q.lowPolyTrees, exclude, buildings: this.placed.filter((pb) => pb.kind !== 'open').map((pb) => pb.b.p),
      });
      this.root.add(this.street.object);
    }

    // --- trees ---
    // phones: trees skip the shadow pass (by far its biggest cost); buildings, props and people still cast.
    // desktop: 400 m chunks, so the shadow pass and the view cull more of them (-25-30% triangles
    // against 700 m, for ~80 more instanced draws at most)
    this.root.add(buildTreeMeshes(this.trees, this.terrain, q.shadows && !q.lowPolyTrees, q.lowPolyTrees, q.lowPolyTrees ? 1300 : 400));

    // --- landmarks, phase 2: build the models ---
    const lmRoot = new THREE.Group();
    lmRoot.name = 'landmarks';
    for (const { def, plan } of planned) {
      try {
        const built = plan.build({ campus: this.campus, terrain: this.terrain, buildingsById, material, shadows: q.shadows, surveyLights: !!this.street });
        built.object.name ||= `landmark:${def.id}`;
        lmRoot.add(built.object);
        this.landmarks.set(def.id, { def, plan, built });
        this.landmarkColliders.push(...built.colliders);
      } catch (e) {
        console.error(`[heelsville] landmark "${def.id}" failed to build`, e);
      }
    }
    this.root.add(lmRoot);
    // gameplay-only ground changes (the Pit floor) once every mesh is built
    for (const { plan } of planned) for (const g of plan.physicsGround ?? []) this.terrain.flatten(g.poly, g.height, 0);

    scene.add(this.root);
  }

  /**
   * A ring of ground around the map at the edge's elevation, sloping gently
   * down into the fog, so the campus never ends in a cliff.
   */
  private buildSkirt(): THREE.Mesh {
    const t = this.terrain;
    const x0 = t.x0, z0 = t.z0, x1 = t.x0 + t.width, z1 = t.z0 + t.depth;
    // walk the border clockwise in ~24 m steps
    const border: [number, number][] = [];
    const seg = (ax: number, az: number, bx: number, bz: number) => {
      const n = Math.ceil(Math.hypot(bx - ax, bz - az) / 24);
      for (let i = 0; i < n; i++) border.push([ax + ((bx - ax) * i) / n, az + ((bz - az) * i) / n]);
    };
    seg(x0, z0, x1, z0); seg(x1, z0, x1, z1); seg(x1, z1, x0, z1); seg(x0, z1, x0, z0);
    const cx = (x0 + x1) / 2, cz = (z0 + z1) / 2;
    const pos: number[] = [], col: number[] = [];
    const inner = new THREE.Color(PALETTE.skirt), outer = new THREE.Color(PALETTE.fog);
    // inner ring tucks 8 m under the terrain edge (closes any crack with the 12 m terrain mesh);
    // outer rings blend to one common height so border bumps don't become 2 km ridges
    const rings = [-8, 0, 60, 250, 900, SKIRT];
    let sum = 0;
    for (const [bx, bz] of border) sum += t.heightAt(bx, bz);
    const flatH = sum / border.length - 12;
    for (const [bx, bz] of border) {
      const h = t.heightAt(bx, bz);
      // push outward along the direction from the map center, snapped to the edge normal
      let dx = 0, dz = 0;
      if (Math.abs(bx - x0) < 1) dx = -1; else if (Math.abs(bx - x1) < 1) dx = 1;
      if (Math.abs(bz - z0) < 1) dz = -1; else if (Math.abs(bz - z1) < 1) dz = 1;
      if (!dx && !dz) { dx = bx - cx; dz = bz - cz; }
      const l = Math.hypot(dx, dz);
      for (const r of rings) {
        const k = THREE.MathUtils.smoothstep(r, 0, 400);
        const y = r < 0 ? h - 1.5 : THREE.MathUtils.lerp(h - 0.15, flatH, k);
        pos.push(bx + (dx / l) * r, y, bz + (dz / l) * r);
        const c = inner.clone().lerp(outer, Math.max(0, Math.min(1, r / SKIRT)) * 0.6);
        col.push(c.r, c.g, c.b);
      }
    }
    const R = rings.length, N = border.length;
    const idx: number[] = [];
    for (let i = 0; i < N; i++) {
      const a = i * R, b = ((i + 1) % N) * R;
      for (let k = 0; k < R - 1; k++) {
        // border walked clockwise on screen (north-up): wind triangles to face up
        idx.push(a + k, b + k, a + k + 1, b + k, b + k + 1, a + k + 1);
      }
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
    // wind every triangle to face up, and use straight-up normals: long radial
    // triangles with varied normals would show light "rays" across the apron
    for (let i = 0; i < idx.length; i += 3) {
      const a = idx[i] * 3, b = idx[i + 1] * 3, c = idx[i + 2] * 3;
      const cy = (pos[c] - pos[a]) * (pos[b + 2] - pos[a + 2]) - (pos[b] - pos[a]) * (pos[c + 2] - pos[a + 2]);
      if (cy < 0) { const t = idx[i + 1]; idx[i + 1] = idx[i + 2]; idx[i + 2] = t; }
    }
    g.setIndex(idx);
    g.setAttribute('normal', new THREE.Float32BufferAttribute(new Float32Array(pos.length).map((_, i) => (i % 3 === 1 ? 1 : 0)), 3));
    const m = new THREE.Mesh(g, surface('ground', { vertexColors: true }));
    m.name = 'skirt';
    m.receiveShadow = false; // outside the shadow frustum: would streak
    return m;
  }

  /** advance landmark animations (Old Well water, etc.) */
  update(dt: number, time: number) {
    for (const l of this.landmarks.values()) l.built.update?.(dt, time);
  }

  /** Keep the shadow camera centered on what the player sees. */
  followSun(target: THREE.Vector3) {
    // snap to whole shadow-map texels in light space so shadow edges don't crawl as you move
    const s = this.sun.shadow;
    const texel = (s.camera.right - s.camera.left) / s.mapSize.x;
    const d = this.sunOffset.clone().normalize();
    const r = new THREE.Vector3(0, 1, 0).cross(d).normalize();
    const u = d.clone().cross(r);
    const a = Math.round(target.dot(r) / texel) * texel, b = Math.round(target.dot(u) / texel) * texel, c = target.dot(d);
    const t = this.snapped.copy(r).multiplyScalar(a).addScaledVector(u, b).addScaledVector(d, c);
    this.sun.target.position.copy(t);
    this.sun.position.copy(t).add(this.sunOffset);
  }
  private readonly snapped = new THREE.Vector3();
}

/** UNC's facility records: official floor counts and building names. */
function applyUncBuildingInfo(campus: Campus, unc: UncData) {
  const { floors, names } = unc.json;
  let changed = 0, pitched = 0;
  for (const b of campus.buildings) {
    const f = floors[b.id];
    // keep explicit OSM heights and hand-researched ones; replace levels/estimates/defaults
    if (f && (b.hs === 'd' || b.hs === 'o' || b.hs === 'l')) {
      const h = f * 3.9 + 0.9; // campus floor-to-floor ~3.9 m (high ceilings), plus parapet
      if (Math.abs(h - b.h) > 1) changed++;
      b.h = h;
    }
    // campus buildings before the mid-60s (colonial to Georgian revival) have pitched slate roofs;
    // only roof simple near-rectangular footprints (an L or U would overhang)
    const year = unc.json.years?.[b.id];
    if (year && (year < 1950 || (year < 1966 && (floors[b.id] ?? 9) <= 6)) && !b.roof && !b.open) {
      const r = orientedRect(b.p);
      if (ringArea(b.p) / (4 * r.hl * r.hw) > 0.86 && r.hw < 16) {
        b.roof = r.hl / r.hw > 2.4 ? 'gabled' : 'hipped';
      } else {
        b.roof = 'hipdeck'; // L/U-shaped halls: hipped slopes up to a flat deck
      }
      b.roofAbove = 1;
      b.rcol ??= '#575b61';
      pitched++;
    }
    if (!b.n && names[b.id]) b.n = /[a-z]/.test(names[b.id]) ? names[b.id] : titleCase(names[b.id]);
  }
  console.info(`[heelsville] UNC facility records: ${changed} heights adjusted, ${pitched} historic roofs`);
}

function titleCase(s: string) {
  return s.toLowerCase().replace(/\b([a-z])/g, (m) => m.toUpperCase()).replace(/\bUnc\b/g, 'UNC');
}
