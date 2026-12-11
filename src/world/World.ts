import * as THREE from 'three';
import type { Campus } from './campusTypes';
import type { LoadedCampus } from './loadCampus';
import { Terrain } from './terrain';
import { paintGroundTexture } from './groundTexture';
import { buildBuildingChunks, placeBuildings, type PlacedBuilding } from './buildings';
import { createBuildingMaterial, createSky } from './materials';
import { PALETTE } from '../game/config';

export interface WorldQuality {
  groundTexSize: number;
  terrainStep: number;
  shadows: boolean;
  anisotropy: number;
}

/** Everything static about the campus. Gameplay systems query this. */
export class World {
  readonly campus: Campus;
  readonly terrain: Terrain;
  readonly placed: PlacedBuilding[];
  readonly root = new THREE.Group();
  readonly sun: THREE.DirectionalLight;
  readonly sky: THREE.Mesh;

  constructor(loaded: LoadedCampus, scene: THREE.Scene, q: WorldQuality, skipBuildingIds: Set<string> = new Set()) {
    this.campus = loaded.campus;
    this.terrain = new Terrain(loaded.campus.meta.terrain, loaded.terrain, loaded.campus.meta.size);
    this.root.name = 'world';

    // --- atmosphere: golden hour ---
    scene.fog = new THREE.Fog(PALETTE.fog, 250, 1600);
    this.sky = createSky(3000);
    scene.add(this.sky);
    const hemi = new THREE.HemisphereLight('#bcd4ec', '#7a6a4a', 1.25);
    scene.add(hemi);
    this.sun = new THREE.DirectionalLight(PALETTE.sun, 2.4);
    this.sun.position.set(-600, 260, 400);
    scene.add(this.sun, this.sun.target);
    if (q.shadows) {
      this.sun.castShadow = true;
      const s = this.sun.shadow;
      s.mapSize.set(2048, 2048);
      s.camera.left = -120; s.camera.right = 120; s.camera.top = 120; s.camera.bottom = -120;
      s.camera.near = 10; s.camera.far = 1500;
      s.bias = -0.0008;
      s.normalBias = 0.4;
    }

    // --- terrain with painted ground ---
    const groundTex = paintGroundTexture(this.campus, this.terrain, q.groundTexSize, q.anisotropy);
    const ground = new THREE.Mesh(this.terrain.buildGeometry(q.terrainStep), new THREE.MeshLambertMaterial({ map: groundTex }));
    ground.name = 'ground';
    ground.receiveShadow = q.shadows;
    this.root.add(ground);

    // --- buildings ---
    this.placed = placeBuildings(this.campus.buildings.filter((b) => !skipBuildingIds.has(b.id)), this.terrain);
    this.root.add(buildBuildingChunks(this.placed, createBuildingMaterial()));

    scene.add(this.root);
  }

  /** Keep the shadow camera centered on what the player sees. */
  followSun(target: THREE.Vector3) {
    this.sun.target.position.copy(target);
    this.sun.position.set(target.x - 600 * 0.4, target.y + 260 * 0.4, target.z + 400 * 0.4);
  }
}
