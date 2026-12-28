import * as THREE from 'three';
import { surface } from '../../render/surface';
import { GeoBuilder, box, centroidOf, circlePoly, columnRing, cyl, lathe, toMesh, type Collider, type LandmarkDef } from './parts';
import { ringArea } from '../buildings';

const WHITE = '#f3efe6';
const STONE = '#d9d3c7';
/** the dome is copper, long since weathered to a blue-green patina */
const PATINA = '#7fae9c';

/**
 * Old Well: a small open rotunda of white Doric columns on a round plinth,
 * a domed roof with a finial, and a drinking fountain at the center.
 */
export const oldWell: LandmarkDef = {
  id: 'oldWell',
  title: 'The Old Well',
  fact: 'Once the only water source for Old East and Old West. Legend says a sip on the first day of classes brings straight A’s.',
  plan({ terrain, campus }, named) {
    if (!named) return null;
    const [cx, cz] = named.fp ? centroidOf(named.fp) : [named.x, named.z];
    const R = named.fp ? THREE.MathUtils.clamp(Math.sqrt(ringArea(named.fp) / Math.PI), 3, 5) : 3.6;
    const ground = terrain.meanUnder(circlePoly(cx, cz, R + 1));
    // players approach from South Building's side (Cameron Ave)
    const sb = campus.named.southBuilding;
    const dir = sb ? Math.atan2(sb.z - cz, sb.x - cx) : Math.PI / 2;
    return {
      anchor: { x: cx, z: cz },
      radius: 18,
      replaces: [named.osm],
      // the survey maps the rotunda as a canopy on posts: keep it out of the streetscape (stray posts and a slab)
      replaceInside: circlePoly(cx, cz, R + 1.5),
      flatten: [{ poly: circlePoly(cx, cz, R + 1.6), height: ground, feather: 6 }],
      clearTrees: [{ x: cx, z: cz, r: R + 3 }],
      build(ctx) {
        const gb = new GeoBuilder();
        // plinth: two round steps
        cyl(gb, 0, -0.6, 0, R + 1.2, R + 1.25, 0.85, 24, STONE);
        cyl(gb, 0, 0.25, 0, R + 0.65, R + 0.7, 0.25, 24, STONE);
        const y0 = 0.5;
        const colR = R - 0.35, colH = 4.3;
        columnRing(gb, 0, y0, 0, colR, 8, colH, 0.2, WHITE, Math.PI / 8);
        // entablature ring
        cyl(gb, 0, y0 + colH, 0, colR + 0.45, colR + 0.45, 0.55, 24, WHITE);
        cyl(gb, 0, y0 + colH + 0.55, 0, colR + 0.55, colR + 0.5, 0.12, 24, WHITE);
        // ogee dome + finial
        const d = colR + 0.45, yD = y0 + colH + 0.67;
        lathe(gb, 0, yD, 0, [[d, 0], [d * 0.96, 0.35], [d * 0.82, 0.9], [d * 0.58, 1.55], [d * 0.32, 2.05], [d * 0.12, 2.3], [0.01, 2.36]], 24, PATINA, true);
        lathe(gb, 0, yD + 2.3, 0, [[0.22, 0], [0.32, 0.18], [0.18, 0.42], [0.26, 0.62], [0.05, 0.95], [0.01, 1.0]], 10, PATINA, true);
        // marble drinking fountain in the center
        lathe(gb, 0, y0, 0, [[0.5, 0], [0.32, 0.2], [0.26, 0.65], [0.55, 0.8], [0.62, 0.95], [0.5, 0.97]], 14, STONE, true);
        box(gb, 0, y0 + 0.95, -0.35, 0.08, 0.25, 0.08, '#9c9a94');
        const mesh = toMesh(gb, ctx, 'landmark:oldWell');

        const group = new THREE.Group();
        group.add(mesh);
        // water: separate so it can shimmer
        const waterMat = surface('water', { color: '#2f5f72', emissive: '#1d4a5c', emissiveIntensity: 0.25 });
        const water = new THREE.Mesh(new THREE.CircleGeometry(0.5, 16).rotateX(-Math.PI / 2), waterMat);
        water.position.y = y0 + 0.93;
        group.add(water);
        group.position.set(cx, ground, cz);
        group.rotation.y = -dir;

        const colliders: Collider[] = [];
        for (let i = 0; i < 8; i++) {
          const a = Math.PI / 8 + (i / 8) * Math.PI * 2;
          // rotate local column positions into world (group.rotation.y = -dir)
          const lx = Math.cos(a) * colR, lz = Math.sin(a) * colR;
          const wx = cx + lx * Math.cos(-dir) + lz * Math.sin(-dir), wz = cz - lx * Math.sin(-dir) + lz * Math.cos(-dir);
          colliders.push({ poly: circlePoly(wx, wz, 0.32, 6), bottom: ground, top: ground + y0 + colH + 3 });
        }
        colliders.push({ poly: circlePoly(cx, cz, 0.6, 8), bottom: ground, top: ground + y0 + 1 });
        return {
          object: group,
          colliders,
          interact: new THREE.Vector3(cx + Math.cos(dir) * 1.3, ground + y0, cz + Math.sin(dir) * 1.3),
          update(_dt, t) { waterMat.emissiveIntensity = 0.2 + 0.08 * Math.sin(t * 3.1) * Math.sin(t * 1.7); },
        };
      },
    };
  },
};
