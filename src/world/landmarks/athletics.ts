import * as THREE from 'three';
import { Frame, GeoBuilder, WallStyle, block, box, toMesh, type Collider, type LandmarkDef } from './parts';
import { footballFieldTexture } from '../textures';
import { CAROLINA_BLUE, PALETTE } from '../../game/config';
import type { Flat } from '../campusTypes';

const YD = 0.9144;

/** Point on a rounded-rectangle superellipse (n = 4). */
function superellipse(a: number, b: number, t: number): [number, number] {
  const c = Math.cos(t), s = Math.sin(t), e = 2 / 4;
  return [a * Math.sign(c) * Math.abs(c) ** e, b * Math.sign(s) * Math.abs(s) ** e];
}

const tmpN = new THREE.Vector3(), e1 = new THREE.Vector3(), e2 = new THREE.Vector3();
/** Quad whose winding is chosen so its normal points along `want`. */
function quadToward(gb: GeoBuilder, a: THREE.Vector3, b: THREE.Vector3, c: THREE.Vector3, d: THREE.Vector3, color: THREE.Color, want: THREE.Vector3) {
  tmpN.crossVectors(e1.subVectors(b, a), e2.subVectors(c, a));
  if (tmpN.dot(want) >= 0) gb.quad(a, b, c, d, color);
  else gb.quad(a, d, c, b, color);
}

/**
 * Kenan Stadium: a stepped seating bowl set into its real ravine, a painted
 * field (end zones, yard lines, midfield logo), press box and video board.
 * Fitted to the OSM leisure=stadium outline; replaces every OSM building inside it.
 */
export const kenanStadium: LandmarkDef = {
  id: 'kenanStadium',
  title: 'Kenan Stadium',
  fact: 'Opened in 1927 and tucked into a wooded ravine, Kenan seats about 50,500 for Carolina football.',
  plan({ terrain, campus }, named) {
    if (!named?.fp) return null;
    const f = Frame.fromFootprint(named.fp);
    const a0 = 54.9 + 9, b0 = 24.4 + 9; // field + sideline
    const a1 = Math.max(f.hl - 2, a0 + 24), b1 = Math.max(f.hw - 2, b0 + 24);
    // the field sits at the bottom of the ravine
    let fieldY = Infinity;
    for (let i = -4; i <= 4; i++) for (let j = -2; j <= 2; j++) {
      const [x, z] = f.toWorld((i / 4) * a0, (j / 2) * b0);
      fieldY = Math.min(fieldY, terrain.heightAt(x, z));
    }
    const H = Math.min(26, (Math.min(a1 - a0, b1 - b0)) * 0.62);
    const wall0 = 1.8; // front wall height
    /** which seating ring a local point is on: 0 = field edge, 1 = rim (can be < 0 or > 1) */
    const ringParam = (u: number, v: number) => {
      const on = (t: number) => (u / (a0 + (a1 - a0) * t)) ** 4 + (v / (b0 + (b1 - b0) * t)) ** 4;
      if (on(0) <= 1) return -1;
      let lo = 0, hi = 4;
      if (on(hi) > 1) return 9;
      for (let k = 0; k < 24; k++) { const m = (lo + hi) / 2; if (on(m) > 1) lo = m; else hi = m; }
      return hi;
    };
    const outline: Flat = [];
    for (let i = 0; i < 48; i++) outline.push(...f.toWorld(...superellipse(a1 + 1, b1 + 1, (i / 48) * Math.PI * 2)));
    return {
      anchor: { x: f.cx, z: f.cz },
      radius: Math.max(a1, b1) + 25,
      // anything mapped as a building that reaches into the bowl (stand sections, concourse pieces)
      replaces: campus.buildings.filter((b) => {
        for (let i = 0; i < b.p.length; i += 2) {
          const [u, v] = f.toLocal(b.p[i], b.p[i + 1]);
          if (ringParam(u, v) < 0.97) return true;
        }
        return false;
      }).map((b) => b.id),
      replaceInside: outline,
      flatten: [{ poly: f.rect(-a0 - 6, -b0 - 6, a0 + 6, b0 + 6), height: fieldY, feather: 30 }],
      clearTrees: [{ x: f.cx, z: f.cz, r: Math.max(a1, b1) + 6 }],
      // Kenan sits in a ravine: keep the ground just under the seats, and shape an embankment
      // outside the rim so the bowl looks dug into the hillside
      shapeGround(t) {
        const R = Math.hypot(a1, b1) * 1.3;
        t.reshape(f.cx - R, f.cz - R, f.cx + R, f.cz + R, (x, z, h) => {
          const [u, v] = f.toLocal(x, z);
          const s = ringParam(u, v);
          if (s > 2.3) return h;
          if (s <= 1) return Math.min(h, s <= 0 ? fieldY : fieldY + wall0 + (H - wall0) * s - 1.4);
          // outside the rim: a flat concourse at parapet height, then an embankment easing into the hillside
          const w = THREE.MathUtils.smoothstep(s, 1.3, 2.3);
          return THREE.MathUtils.lerp(fieldY + H + 1.15, h, w); // flush with the parapet: the rim is a walkway
        });
      },
      build(ctx) {
        const gb = new GeoBuilder();
        const N = 26, SEG = 112;
        const seatBlue = new THREE.Color(CAROLINA_BLUE), seatWhite = new THREE.Color('#eef2f6');
        const concrete = new THREE.Color(PALETTE.concrete), concreteDark = new THREE.Color('#a49e94');
        const up = new THREE.Vector3(0, 1, 0);
        const ring = (k: number, i: number) => {
          const t = k / N;
          return superellipse(a0 + (a1 - a0) * t, b0 + (b1 - b0) * t, (i / SEG) * Math.PI * 2);
        };
        const yOf = (k: number) => wall0 + (H - wall0) * (k / N);
        const inward = new THREE.Vector3();
        for (let i = 0; i < SEG; i++) {
          const aisle = i % 8 === 0;
          for (let k = 0; k < N; k++) {
            const [x0, z0] = ring(k, i), [x1, z1] = ring(k, i + 1);
            const [x2, z2] = ring(k + 1, i + 1), [x3, z3] = ring(k + 1, i);
            const y = yOf(k), yn = yOf(k + 1);
            const seat = aisle ? concrete : (Math.floor(k / 9) % 2 === 1 ? seatWhite : seatBlue);
            quadToward(gb, new THREE.Vector3(x0, y, z0), new THREE.Vector3(x1, y, z1), new THREE.Vector3(x2, y, z2), new THREE.Vector3(x3, y, z3), seat, up);
            inward.set(-(x3 + x2) / 2, 0, -(z3 + z2) / 2);
            quadToward(gb, new THREE.Vector3(x3, y, z3), new THREE.Vector3(x2, y, z2), new THREE.Vector3(x2, yn, z2), new THREE.Vector3(x3, yn, z3), concreteDark, inward);
          }
          // front wall (field side) and outer wall down into the hillside
          const [f0x, f0z] = ring(0, i), [f1x, f1z] = ring(0, i + 1);
          inward.set(-(f0x + f1x) / 2, 0, -(f0z + f1z) / 2);
          quadToward(gb, new THREE.Vector3(f0x, -0.2, f0z), new THREE.Vector3(f1x, -0.2, f1z), new THREE.Vector3(f1x, wall0, f1z), new THREE.Vector3(f0x, wall0, f0z), new THREE.Color('#1f3f5e'), inward);
          const [o0x, o0z] = ring(N, i), [o1x, o1z] = ring(N, i + 1);
          const out = new THREE.Vector3((o0x + o1x) / 2, 0, (o0z + o1z) / 2);
          quadToward(gb, new THREE.Vector3(o0x, -12, o0z), new THREE.Vector3(o1x, -12, o1z), new THREE.Vector3(o1x, H + 1.2, o1z), new THREE.Vector3(o0x, H + 1.2, o0z), new THREE.Color('#9b5a45'), out);
          // parapet cap
          const [p0x, p0z] = superellipse(a1 - 0.8, b1 - 0.8, (i / SEG) * Math.PI * 2), [p1x, p1z] = superellipse(a1 - 0.8, b1 - 0.8, ((i + 1) / SEG) * Math.PI * 2);
          quadToward(gb, new THREE.Vector3(p0x, H + 1.2, p0z), new THREE.Vector3(p1x, H + 1.2, p1z), new THREE.Vector3(o1x, H + 1.2, o1z), new THREE.Vector3(o0x, H + 1.2, o0z), concrete, up);
          quadToward(gb, new THREE.Vector3(p0x, H, p0z), new THREE.Vector3(p1x, H, p1z), new THREE.Vector3(p1x, H + 1.2, p1z), new THREE.Vector3(p0x, H + 1.2, p0z), concrete, inward.set(-p0x, 0, -p0z));
        }
        // press box on the +z side, video board at the -x end
        block(gb, { cz: b1 - 4, hl: 38, hw: 6, y0: H - 2, h: 12, wall: '#e9e3d6', trim: '#ffffff', style: WallStyle.Storefront });
        box(gb, -a1 + 2, H - 4, 0, 2, 22, 34, '#2d2f33');
        box(gb, -a1 + 0.9, H + 4, 0, 0.3, 10, 30, '#101820');
        box(gb, -a1 + 0.7, H + 13.6, 0, 0.2, 0.6, 30, CAROLINA_BLUE);
        // apron (turf beyond the field lines)
        box(gb, 0, -0.3, 0, a0 * 2, 0.36, b0 * 2, '#2f6a2e');
        const bowl = toMesh(gb, ctx, 'landmark:kenanStadium');

        const field = new THREE.Mesh(
          new THREE.PlaneGeometry(130 * YD, 63.3 * YD).rotateX(-Math.PI / 2),
          new THREE.MeshLambertMaterial({ map: footballFieldTexture(8) }),
        );
        field.position.y = 0.1;
        field.receiveShadow = ctx.shadows;
        field.name = 'kenan-field';
        const obj = f.place(new THREE.Group().add(bowl, field), fieldY);

        // the bowl is walkable: the field, a 1.8 m front wall, then seats rising to the rim
        const colliders: Collider[] = [];
        const groundAt = (x: number, z: number) => {
          const [u, v] = f.toLocal(x, z);
          const s = ringParam(u, v);
          if (s > 1.3) return null;
          if (s < 0) return fieldY;
          if (s > 0.985) return fieldY + H + 1.2; // parapet top + concourse (covers the terrain grid's dip)
          return fieldY + wall0 + (H - wall0) * s;
        };
        return { object: obj, colliders, groundAt };
      },
    };
  },
};

/** Dean E. Smith Center: wide elliptical drum with a Carolina-blue band and a shallow white dome. */
export const smithCenter: LandmarkDef = {
  id: 'smithCenter',
  title: 'Dean E. Smith Center',
  fact: 'The “Dean Dome” opened in 1986 and seats more than 21,000 for Carolina basketball.',
  plan({ terrain, campus }, named) {
    if (!named?.fp) return null;
    let f = Frame.fromFootprint(named.fp);
    // main entrance toward the nearest road
    let best: [number, number] | null = null, bd = Infinity;
    for (const r of campus.roads) {
      if (r.c !== 'minor' && r.c !== 'major') continue;
      for (let i = 0; i < r.p.length; i += 2) {
        const d = Math.hypot(r.p[i] - f.cx, r.p[i + 1] - f.cz);
        if (d < bd) { bd = d; best = [r.p[i], r.p[i + 1]]; }
      }
    }
    if (best) f = f.facing(best[0], best[1]);
    const a = f.hl, b = f.hw;
    const ground = terrain.meanUnder(named.fp);
    const ellipse: Flat = [];
    for (let i = 0; i < 32; i++) { const t = (i / 32) * Math.PI * 2; ellipse.push(...f.toWorld(Math.cos(t) * a, Math.sin(t) * b)); }
    return {
      anchor: { x: f.cx, z: f.cz },
      radius: Math.max(a, b) + 25,
      replaces: [named.osm],
      replaceInside: ellipse,
      flatten: [{ poly: ellipse, height: ground, feather: 14 }],
      clearTrees: [{ x: f.cx, z: f.cz, r: Math.max(a, b) + 4 }],
      build(ctx) {
        const gb = new GeoBuilder();
        const drumH = 13;
        const lathe = (prof: [number, number][], color: string, y0 = 0) => {
          const g = new THREE.LatheGeometry(prof.map(([r, y]) => new THREE.Vector2(Math.max(0.001, r), y)), 64);
          gb.add(g, new THREE.Matrix4().compose(new THREE.Vector3(0, y0, 0), new THREE.Quaternion(), new THREE.Vector3(a, 1, b)), color, false);
          g.dispose();
        };
        lathe([[1, -2], [1, drumH], [1.012, drumH + 0.3], [1.012, drumH + 1.2], [0.995, drumH + 1.3]], '#ebe7de');
        lathe([[1.006, 8.6], [1.006, 10.4]], CAROLINA_BLUE);
        lathe([[1.004, 3.4], [1.004, 6.8]], '#3a4654'); // glass band
        const rise = Math.min(17, Math.min(a, b) * 0.28);
        const dome: [number, number][] = [];
        for (let i = 0; i <= 10; i++) { const t = i / 10; dome.push([0.995 * Math.cos((t * Math.PI) / 2), drumH + 1.3 + rise * Math.sin((t * Math.PI) / 2)]); }
        lathe(dome, '#f4f3ef');
        // four entrance pavilions
        for (const [u, v, ry] of [[0, -b, 0], [0, b, 0], [-a, 0, Math.PI / 2], [a, 0, Math.PI / 2]] as const) {
          void ry;
          const isX = u !== 0;
          block(gb, { cx: u * 1.02, cz: v * 1.02, hl: isX ? 3.5 : 9, hw: isX ? 9 : 3.5, y0: -1.5, h: 7.5, wall: '#e2ddd2', trim: CAROLINA_BLUE, style: WallStyle.Storefront });
        }
        const obj = f.place(new THREE.Group().add(toMesh(gb, ctx, 'landmark:smithCenter')), ground);
        const [ix, iz] = f.toWorld(0, -b - 9);
        return {
          object: obj,
          colliders: [{ poly: ellipse, bottom: ground - 2, top: ground + drumH + rise }],
          interact: new THREE.Vector3(ix, ctx.terrain.heightAt(ix, iz), iz),
        };
      },
    };
  },
};
