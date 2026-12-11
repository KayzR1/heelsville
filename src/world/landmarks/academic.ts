import * as THREE from 'three';
import {
  Frame, GeoBuilder, WallStyle, block, box, colonnade, cyl, dome, frameFor, lathe, pediment, simplePlan, toMesh, type LandmarkDef,
} from './parts';
import { PALETTE } from '../../game/config';

const WHITE = '#f3efe6';
const STONE = '#e4d9c3';
const DOME_STONE = '#d9d4ca';

/** Wilson Library: pale stone, colonnaded portico facing Polk Place, big central dome. */
export const wilsonLibrary: LandmarkDef = {
  id: 'wilsonLibrary',
  title: 'Wilson Library',
  fact: 'Opened in 1929 as the main library. Now home to special collections, including the Southern Historical Collection.',
  plan({ campus }, named) {
    if (!named?.fp) return null;
    const f = frameFor(named, campus.named.southBuilding);
    return simplePlan(named, f, 32, (ctx) => {
      const g = ctx.terrain.meanUnder(named.fp!);
      const gb = new GeoBuilder();
      const H = 14; // the dome tops out about 85 ft (26 m) above the quad
      block(gb, { hl: f.hl, hw: f.hw, y0: -1.5, h: H + 1.5, wall: STONE, trim: WHITE, roofColor: '#7d776f' });
      // front portico: columns + entablature + attic, wide steps
      const pw = Math.min(f.hl * 1.3, 28), z = -f.hw - 2.6;
      for (let i = 0; i < 4; i++) box(gb, 0, -1.5 + i * 0.4, z - 2.2 + i * 0.7, pw + 6 - i, 0.4 + 1.5, 4.6 - i * 0.7, '#d8cfbd');
      colonnade(gb, -pw / 2, z, pw / 2, z, 0.6, 8, H - 2.4, 0.62, WHITE);
      box(gb, 0, H - 1.8, z + 0.9, pw + 2, 1.6, 3.8, WHITE);
      box(gb, 0, H - 0.2, z + 1.5, pw + 1, 1.4, 2.6, STONE);
      // central dome on a drum
      const r = Math.min(f.hw * 0.55, 10);
      cyl(gb, 0, H, 0, r * 1.06, r * 1.06, 1.0, 32, WHITE);
      cyl(gb, 0, H + 1, 0, r, r, 26 - H - 1 - r * 0.8, 32, STONE);
      dome(gb, 0, 26 - r * 0.8, 0, r * 1.03, 0.78, DOME_STONE, 32);
      lathe(gb, 0, 26 - 0.2, 0, [[1.1, 0], [1.1, 1.2], [1.3, 1.35], [0.7, 1.9], [0.1, 2.4]], 12, WHITE);
      const obj = f.place(new THREE.Group().add(toMesh(gb, ctx, 'landmark:wilsonLibrary')), g);
      return { object: obj, colliders: [{ poly: f.rect(-f.hl, -f.hw - 4.5, f.hl, f.hw), bottom: g - 1, top: g + 26 }] };
    });
  },
};

/**
 * Morehead-Patterson Bell Tower: square brick shaft, white stone belfry with
 * columns, small dome and spire, a bronze bell visible inside. OSM height 52.4 m.
 */
export const bellTower: LandmarkDef = {
  id: 'bellTower',
  title: 'Morehead-Patterson Bell Tower',
  fact: 'Completed in 1931 and 172 ft tall, it holds 14 bells. Seniors traditionally climb it in the spring before graduation.',
  plan({ campus }, named) {
    if (!named?.fp) return null;
    const total = named.h ?? 52.4;
    const f = frameFor(named, campus.named.kenanStadium ?? undefined);
    return {
      anchor: { x: f.cx, z: f.cz },
      radius: 24,
      replaces: [named.osm],
      clearTrees: [{ x: f.cx, z: f.cz, r: 7 }],
      build(ctx) {
        const g = ctx.terrain.rangeUnder(named.fp!)[0];
        const gb = new GeoBuilder();
        const s = Math.max(2.6, Math.min(f.hl, f.hw, 4.2)); // half width of the shaft
        const shaftTop = total * 0.64;
        block(gb, { hl: s, hw: s, y0: -1, h: shaftTop + 1, wall: PALETTE.brick, style: WallStyle.Plain });
        // white quoins + base course
        for (const [qx, qz] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) box(gb, qx * (s - 0.2), -1, qz * (s - 0.2), 0.7, shaftTop + 1, 0.7, WHITE);
        box(gb, 0, -1, 0, s * 2 + 0.8, 2.2, s * 2 + 0.8, STONE);
        // tall arched-window strips on each face
        for (const r of [0, 1, 2, 3]) {
          const a = (r * Math.PI) / 2;
          box(gb, Math.sin(a) * (s + 0.02), shaftTop * 0.45, Math.cos(a) * (s + 0.02), 1.1, shaftTop * 0.35, 0.1, '#2e2a28', a);
        }
        // cornice
        box(gb, 0, shaftTop, 0, s * 2 + 1.0, 0.9, s * 2 + 1.0, WHITE);
        // belfry: corner piers + two columns per face, open in between
        const bY = shaftTop + 0.9, bH = total * 0.14;
        for (const [qx, qz] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) box(gb, qx * (s - 0.45), bY, qz * (s - 0.45), 1.3, bH, 1.3, WHITE);
        for (const side of [-1, 1]) {
          colonnade(gb, -s * 0.35, side * (s - 0.35), s * 0.35, side * (s - 0.35), bY, 2, bH, 0.28, WHITE);
          colonnade(gb, side * (s - 0.35), -s * 0.35, side * (s - 0.35), s * 0.35, bY, 2, bH, 0.28, WHITE);
        }
        box(gb, 0, bY, 0, s * 2 - 0.4, 0.3, s * 2 - 0.4, STONE); // belfry floor
        box(gb, 0, bY + bH, 0, s * 2 + 0.8, 1.1, s * 2 + 0.8, WHITE);
        // lantern + dome + spire
        const lY = bY + bH + 1.1;
        cyl(gb, 0, lY, 0, s * 0.62, s * 0.7, total * 0.06, 8, WHITE);
        const dY = lY + total * 0.06;
        dome(gb, 0, dY, 0, s * 0.72, 1.05, WHITE, 16);
        const spireY = dY + s * 0.72 * 1.05 - 0.2;
        cyl(gb, 0, spireY, 0, 0.05, 0.28, Math.max(1, total - spireY), 8, '#c9c3b5');
        const mesh = toMesh(gb, ctx, 'landmark:bellTower');

        // the bell (separate so the Bell Tower quest can swing it)
        const bell = new THREE.Group();
        const bg = new GeoBuilder();
        lathe(bg, 0, -1.6, 0, [[1.05, 0], [0.98, 0.15], [0.7, 0.6], [0.62, 1.2], [0.5, 1.5], [0.2, 1.62], [0.01, 1.64]], 18, '#8c6a36', true);
        box(bg, 0, 0, 0, 0.3, 0.35, 0.3, '#3a3a3a');
        const bellMesh = toMesh(bg, ctx, 'bell');
        bell.add(bellMesh);
        bell.position.set(0, bY + bH - 0.6, 0);

        const lookout = new THREE.Object3D();
        lookout.name = 'belfry';
        lookout.position.set(0, bY + 1.5, 0);
        const obj = f.place(new THREE.Group().add(mesh, bell, lookout), g);
        const front = f.toWorld(0, -s - 2.5);
        return {
          object: obj,
          colliders: [{ poly: f.rect(-s - 0.4, -s - 0.4, s + 0.4, s + 0.4), bottom: g - 1, top: g + total }],
          interact: new THREE.Vector3(front[0], ctx.terrain.heightAt(front[0], front[1]), front[1]),
          parts: { bell, belfry: lookout },
        };
      },
    };
  },
};

/** Davis Library: big brick podium with a stepped 8-story block above. */
export const davisLibrary: LandmarkDef = {
  id: 'davisLibrary',
  title: 'Davis Library',
  fact: 'Opened in 1984 and named for Walter Royal Davis, it’s the main research library: eight floors of stacks and study space.',
  plan(_ctx, named) {
    if (!named?.fp) return null;
    const f = Frame.fromFootprint(named.fp);
    return simplePlan(named, f, 34, (ctx) => {
      const g = ctx.terrain.meanUnder(named.fp!);
      const gb = new GeoBuilder();
      const brick = PALETTE.brickVariants[4];
      block(gb, { hl: f.hl, hw: f.hw, y0: -1.5, h: 9.5, wall: brick, trim: '#c9b9a0' });
      block(gb, { hl: f.hl * 0.82, hw: f.hw * 0.72, y0: 8, h: 12, wall: brick, trim: '#c9b9a0' });
      const top = block(gb, { hl: f.hl * 0.62, hw: f.hw * 0.5, y0: 20, h: 11.5, wall: brick, trim: '#c9b9a0' });
      const obj = f.place(new THREE.Group().add(toMesh(gb, ctx, 'landmark:davisLibrary')), g);
      return { object: obj, colliders: [{ poly: f.rect(-f.hl, -f.hw, f.hl, f.hw), bottom: g - 1, top: g + top }] };
    });
  },
};

/** Morehead Planetarium: brick body, white portico toward Franklin St, white dome, sundial out front. */
export const planetarium: LandmarkDef = {
  id: 'planetarium',
  title: 'Morehead Planetarium',
  fact: 'Opened in 1949. NASA astronauts from Mercury through Apollo trained here in celestial navigation.',
  plan({ campus }, named) {
    if (!named?.fp) return null;
    // face the nearest point on Franklin St
    const fr = nearestOnRoad(campus.roads, /Franklin Street/, named.x, named.z);
    const f = frameFor(named, fr ?? { x: named.x, z: named.z - 100 });
    const [sx, sz] = f.toWorld(0, -f.hw - 20);
    return {
      ...simplePlan(named, f, 34, (ctx) => {
        const g = ctx.terrain.meanUnder(named.fp!);
        const gb = new GeoBuilder();
        const H = 11;
        block(gb, { hl: f.hl, hw: f.hw, y0: -1.5, h: H + 1.5, wall: PALETTE.brick, trim: WHITE });
        const pw = Math.min(14, f.hl * 0.8), z = -f.hw - 1.8;
        box(gb, 0, -1.5, z + 0.4, pw + 3, 1.8, 4.5, '#d6cfc2');
        colonnade(gb, -pw / 2, z, pw / 2, z, 0.3, 4, H - 1.6, 0.45, WHITE);
        box(gb, 0, H - 1.3, z + 0.8, pw + 1.4, 1.2, 3.0, WHITE);
        pediment(gb, 0, H - 0.1, z + 0.8, pw + 1.6, 3.0, 3.0, WHITE);
        // dome over the theater (rear half of the building)
        const r = Math.min(f.hw * 0.7, f.hl * 0.45, 11.5);
        cyl(gb, 0, H, f.hw * 0.15, r * 1.04, r * 1.04, 2.6, 32, WHITE);
        dome(gb, 0, H + 2.6, f.hw * 0.15, r, 0.92, WHITE, 32);
        const mesh = toMesh(gb, ctx, 'landmark:planetarium');

        // sundial in the garden toward Franklin St
        const sd = new GeoBuilder();
        cyl(sd, 0, -0.4, 0, 1.7, 1.9, 0.9, 16, PALETTE.brick);
        cyl(sd, 0, 0.5, 0, 1.55, 1.55, 0.12, 24, '#c9c3b5');
        lathe(sd, 0, 0.62, 0, [[1.3, 0], [1.3, 0.04], [0.01, 0.05]], 24, '#b08d57');
        box(sd, 0, 0.66, 0, 0.06, 0.8, 1.1, '#b08d57', 0);
        const sundial = toMesh(sd, ctx, 'sundial');
        const sg = ctx.terrain.heightAt(sx, sz);
        sundial.position.set(sx, sg, sz);
        sundial.rotation.y = f.rotY;

        const obj = f.place(new THREE.Group().add(mesh), g);
        const group = new THREE.Group().add(obj, sundial);
        return { object: group, colliders: [
          { poly: f.rect(-f.hl, -f.hw - 4, f.hl, f.hw), bottom: g - 1, top: g + H + r },
          { poly: [sx - 1.8, sz - 1.8, sx + 1.8, sz - 1.8, sx + 1.8, sz + 1.8, sx - 1.8, sz + 1.8], bottom: sg, top: sg + 1 },
        ] };
      }),
      clearTrees: [{ x: f.cx, z: f.cz, r: Math.max(f.hl, f.hw) * 0.8 }, { x: sx, z: sz, r: 5 }],
    };
  },
};

/** Nearest vertex on any road whose name matches (cheap but good enough for orienting). */
export function nearestOnRoad(roads: { n?: string; p: number[] }[], re: RegExp, x: number, z: number) {
  let best: { x: number; z: number; d: number } | null = null;
  for (const r of roads) {
    if (!r.n || !re.test(r.n)) continue;
    for (let i = 0; i < r.p.length; i += 2) {
      const d = Math.hypot(r.p[i] - x, r.p[i + 1] - z);
      if (!best || d < best.d) best = { x: r.p[i], z: r.p[i + 1], d };
    }
  }
  return best;
}
