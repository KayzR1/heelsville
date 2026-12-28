import * as THREE from 'three';
import { surface, glow } from '../../render/surface';
import { Frame, GeoBuilder, box, cyl, lathe, mat, toMesh, type LandmarkDef } from './parts';
import { signAtlas, streetSignTexture, plaqueTexture } from '../textures';
import { CAROLINA_BLUE, PALETTE } from '../../game/config';
import { pointInRing } from '../buildings';
import type { CampusBuilding, CampusRoad, Flat } from '../campusTypes';

const BRICK_PAVER = '#b05e45';

/**
 * The Pit: a sunken brick plaza with steps down on every side. The terrain
 * mesh gets an exact hole cut along the outline and this model fills it.
 */
export const pit: LandmarkDef = {
  id: 'pit',
  title: 'The Pit',
  fact: 'The sunken brick plaza between the libraries and the Student Union: campus’s busiest crossroads for speakers, music and protests.',
  plan({ terrain }, named) {
    if (!named?.fp) return null;
    const f = Frame.fromFootprint(named.fp);
    const ground = terrain.meanUnder(named.fp);
    const depth = 1.35, sunk = ground - depth;
    const edge = f.rect(-f.hl, -f.hw, f.hl, f.hw);
    return {
      anchor: { x: f.cx, z: f.cz },
      radius: 28,
      flatten: [{ poly: f.rect(-f.hl - 3, -f.hw - 3, f.hl + 3, f.hw + 3), height: ground, feather: 12 }],
      holes: [edge],
      physicsGround: [{ poly: f.rect(-f.hl + 1.5, -f.hw + 1.5, f.hl - 1.5, f.hw - 1.5), height: sunk }],
      clearTrees: [{ x: f.cx, z: f.cz, r: Math.hypot(f.hl, f.hw) }],
      build(ctx) {
        const gb = new GeoBuilder();
        // a hair larger than the terrain cut, and a hair proud of the ground, so no seam shows
        const hl = f.hl + 0.15, hw = f.hw + 0.15;
        const deep = 2.5; // walls reach below the cut so no gaps show
        box(gb, 0, -deep, 0, hl * 2, deep, hw * 2, BRICK_PAVER); // floor; top at y=0 (the Pit floor)
        // three steps up on every side; the outer band is flush with the plaza around it
        const run = 0.8, rise = depth / 3;
        for (let k = 0; k < 3; k++) {
          const w = run * (3 - k), top = (k + 1) * rise + (k === 2 ? 0.03 : 0);
          const c = k % 2 ? '#a9583f' : '#bb6a4f';
          box(gb, 0, -deep, -hw + w / 2, hl * 2, deep + top, w, c);
          box(gb, 0, -deep, hw - w / 2, hl * 2, deep + top, w, c);
          box(gb, -hl + w / 2, -deep, 0, w, deep + top, hw * 2, c);
          box(gb, hl - w / 2, -deep, 0, w, deep + top, hw * 2, c);
        }
        // a slightly lighter herringbone-ish inner field
        box(gb, 0, -0.02, 0, (hl - 3 * run) * 2 - 0.6, 0.04, (hw - 3 * run) * 2 - 0.6, '#b9654b');
        const obj = f.place(new THREE.Group().add(toMesh(gb, ctx, 'landmark:pit')), sunk);
        return { object: obj, colliders: [] };
      },
    };
  },
};

/** Davie Poplar: an oversized tulip poplar and its plaque. */
export const daviePoplar: LandmarkDef = {
  id: 'daviePoplar',
  title: 'Davie Poplar',
  fact: 'Legend says the University will stand as long as the Davie Poplar does. Grafted offspring, Davie Poplar Jr. and III, grow nearby just in case.',
  plan({ terrain }, named) {
    if (!named) return null;
    const { x, z } = named;
    return {
      anchor: { x, z },
      radius: 16,
      clearTrees: [{ x, z, r: 8 }],
      build(ctx) {
        const g = terrain.heightAt(x, z);
        const gb = new GeoBuilder();
        // trunk with root flare, slight lean
        lathe(gb, 0, -0.5, 0, [[1.5, 0], [1.0, 0.8], [0.82, 3], [0.66, 12], [0.48, 20], [0.3, 26], [0.05, 29]], 10, '#5a4634');
        // main limbs
        const limbs = [[0.6, 13, 0.2], [2.4, 15, 0.9], [4.1, 17, 0.7], [5.5, 19, 0.85], [1.6, 21, 0.6]];
        for (const [ang, y, tilt] of limbs) {
          const geo = new THREE.CylinderGeometry(0.18, 0.32, 7, 6).translate(0, 3.5, 0);
          const m = new THREE.Matrix4().makeRotationY(ang).multiply(new THREE.Matrix4().makeRotationZ(tilt));
          m.setPosition(0, y, 0);
          gb.add(geo, m, '#5a4634');
          geo.dispose();
        }
        // canopy: clustered blobs, tall and oval like a tulip poplar
        const blobs = [[0, 30, 0, 5.5], [3.5, 26, 1.5, 5], [-3, 25, -2, 5.2], [1.5, 22, -4, 4.6], [-2, 21, 3.8, 4.8], [4.5, 20.5, -1.5, 4.2], [-4.5, 19.5, 0.5, 4.2], [0, 18, 0, 4.5], [1, 27, 3, 4.4]];
        const leaf = ['#4d7d33', '#5a8a3a', '#467330', '#62923f'];
        blobs.forEach(([bx, by, bz, r], i) => {
          const geo = new THREE.IcosahedronGeometry(r, 1);
          gb.add(geo, mat(bx, by, bz, i, 1, 0.9, 1), leaf[i % leaf.length]);
          geo.dispose();
        });
        // plaque on a short post
        box(gb, 6, -0.3, 0, 0.18, 1.35, 0.18, '#3b3b38');
        const tree = toMesh(gb, ctx, 'landmark:daviePoplar');
        const plaque = new THREE.Mesh(new THREE.PlaneGeometry(0.8, 0.5), surface('metal', { map: plaqueTexture('Davie Poplar', 'Named for William R. Davie'), metalness: 0.55, roughness: 0.5 }));
        plaque.position.set(6, 1.1, -0.1);
        plaque.rotation.set(-0.5, Math.PI, 0, 'YXZ');
        const obj = new THREE.Group().add(tree, plaque);
        obj.position.set(x, g, z);
        obj.rotation.y = 0.3;
        return { object: obj, colliders: [{ poly: circlePolyLocal(x, z, 1.0), bottom: g, top: g + 30 }] };
      },
    };
  },
};

function circlePolyLocal(x: number, z: number, r: number): Flat {
  const out: Flat = [];
  for (let i = 0; i < 10; i++) { const a = (i / 10) * Math.PI * 2; out.push(x + Math.cos(a) * r, z - Math.sin(a) * r); }
  return out;
}

// ------------------------------------------------------------------ Franklin St

function segDist(px: number, pz: number, ax: number, az: number, bx: number, bz: number) {
  const dx = bx - ax, dz = bz - az, l2 = dx * dx + dz * dz || 1;
  const t = Math.max(0, Math.min(1, ((px - ax) * dx + (pz - az) * dz) / l2));
  const ex = ax + t * dx, ez = az + t * dz;
  return { d: Math.hypot(px - ex, pz - ez), x: ex, z: ez };
}
function nearestOn(roads: CampusRoad[], x: number, z: number) {
  let best = { d: Infinity, x: 0, z: 0 };
  for (const r of roads) for (let i = 2; i < r.p.length; i += 2) {
    const s = segDist(x, z, r.p[i - 2], r.p[i - 1], r.p[i], r.p[i + 1]);
    if (s.d < best.d) best = s;
  }
  return best;
}

const AWNINGS = ['#1f5f3f', '#7a2a22', '#2a3f6b', '#c47a2c', '#3c3c3c', '#5e8a9a', CAROLINA_BLUE, '#8a3b52'];

/**
 * Franklin Street: real storefront names from OSM mounted as signs (with
 * awnings) on the street-facing wall of the building each shop is in, plus
 * street lamps and the Franklin & Columbia street signs.
 */
export const franklinStreet: LandmarkDef = {
  id: 'franklinStreet',
  title: 'Franklin Street',
  fact: 'Chapel Hill’s main street. After big wins over Duke, students rush Franklin and light bonfires in the street.',
  plan({ campus }) {
    const roads = campus.roads.filter((r) => r.n && /Franklin Street/.test(r.n));
    const fc = campus.places.franklinColumbia;
    if (!roads.length || !fc) return null;
    const seen = new Set<string>();
    const pois = campus.pois.filter((p) => {
      if (seen.has(p.n) || /place_of_worship/.test(p.k)) return false;
      const d = nearestOn(roads, p.x, p.z).d;
      const ok = (p.st && /Franklin/.test(p.st) && d < 90) || (!p.st && d < 45);
      if (ok) seen.add(p.n);
      return ok;
    });
    // anchor on the densest run of storefronts (the 100 block), not the average of all of them
    let ax = fc.x, az = fc.z, most = 0;
    for (const p of pois) {
      const k = pois.filter((q) => Math.hypot(q.x - p.x, q.z - p.z) < 70).length;
      if (k > most) { most = k; ax = p.x; az = p.z; }
    }
    const q0 = nearestOn(roads, ax, az);
    ax = q0.x; az = q0.z;
    return {
      anchor: { x: ax, z: az },
      radius: 70,
      build(ctx) {
        const { terrain } = ctx;
        const group = new THREE.Group();
        group.name = 'landmark:franklinStreet';

        // --- signs + awnings ---
        type Placed = { name: string; x: number; z: number; y: number; dx: number; dz: number; nx: number; nz: number; w: number };
        const placed: Placed[] = [];
        const used = new Map<string, { t0: number; t1: number }[]>();
        const near = ctx.campus.buildings.filter((b) => nearestOn(roads, b.p[0], b.p[1]).d < 120);
        for (const p of pois) {
          let bld: CampusBuilding | undefined = near.find((b) => pointInRing(p.x, p.z, b.p));
          if (!bld) {
            let bd = 15;
            for (const b of near) for (let i = 0; i < b.p.length; i += 2) {
              const j = (i + 2) % b.p.length;
              const s = segDist(p.x, p.z, b.p[i], b.p[i + 1], b.p[j], b.p[j + 1]);
              if (s.d < bd) { bd = s.d; bld = b; }
            }
          }
          if (!bld) continue;
          // street-facing edge: closest midpoint to Franklin with outward normal toward the street
          let edge = -1, ed = Infinity;
          const n = bld.p.length / 2;
          for (let i = 0; i < n; i++) {
            const ax2 = bld.p[i * 2], az2 = bld.p[i * 2 + 1], bx = bld.p[((i + 1) % n) * 2], bz = bld.p[((i + 1) % n) * 2 + 1];
            const len = Math.hypot(bx - ax2, bz - az2);
            if (len < 3) continue;
            const mx = (ax2 + bx) / 2, mz = (az2 + bz) / 2;
            const q = nearestOn(roads, mx, mz);
            const nx = (bz - az2) / len, nz = -(bx - ax2) / len;
            if ((q.x - mx) * nx + (q.z - mz) * nz <= 0) continue;
            if (q.d < ed) { ed = q.d; edge = i; }
          }
          if (edge < 0 || ed > 40) continue;
          const ax2 = bld.p[edge * 2], az2 = bld.p[edge * 2 + 1], bx = bld.p[((edge + 1) % n) * 2], bz = bld.p[((edge + 1) % n) * 2 + 1];
          const len = Math.hypot(bx - ax2, bz - az2);
          const dx = (bx - ax2) / len, dz = (bz - az2) / len;
          const w = Math.min(Math.max(3.0, 1.8 + p.n.length * 0.2), 7.5, len - 0.8);
          if (w < 1.6) continue;
          let t = ((p.x - ax2) * dx + (p.z - az2) * dz);
          t = Math.max(w / 2 + 0.3, Math.min(len - w / 2 - 0.3, t));
          const key = `${bld.id}:${edge}`;
          const spans = used.get(key) ?? [];
          // slide along the wall to avoid overlapping another sign
          let ok = false;
          for (const shift of [0, 1, -1, 2, -2, 3, -3]) {
            const tt = t + shift * (w * 0.55);
            if (tt < w / 2 + 0.2 || tt > len - w / 2 - 0.2) continue;
            if (spans.every((s) => tt + w / 2 + 0.3 < s.t0 || tt - w / 2 - 0.3 > s.t1)) { t = tt; ok = true; break; }
          }
          if (!ok) continue;
          spans.push({ t0: t - w / 2, t1: t + w / 2 });
          used.set(key, spans);
          const x = ax2 + dx * t, z = az2 + dz * t;
          placed.push({ name: p.n, x, z, y: terrain.heightAt(x, z), dx, dz, nx: dz, nz: -dx, w });
        }

        if (placed.length) {
          const atlas = signAtlas(placed.map((s) => s.name), 8);
          const pos: number[] = [], nor: number[] = [], uv: number[] = [], idx: number[] = [];
          const aw = new GeoBuilder();
          placed.forEach((s, i) => {
            const cell = atlas.cells[i];
            if (!cell) return;
            const h = s.w / cell.aspect;
            const cy = s.y + 3.9 + h / 2, off = 0.16;
            const cx = s.x + s.nx * off, cz = s.z + s.nz * off;
            // viewer faces -n, so the sign's left edge is toward +d
            const L = [cx + s.dx * s.w / 2, cz + s.dz * s.w / 2], R = [cx - s.dx * s.w / 2, cz - s.dz * s.w / 2];
            const base = pos.length / 3;
            pos.push(L[0], cy - h / 2, L[1], R[0], cy - h / 2, R[1], R[0], cy + h / 2, R[1], L[0], cy + h / 2, L[1]);
            for (let k = 0; k < 4; k++) nor.push(s.nx, 0, s.nz);
            const [u0, v0, u1, v1] = cell.uv;
            uv.push(u0, v0, u1, v0, u1, v1, u0, v1);
            idx.push(base, base + 1, base + 2, base, base + 2, base + 3);
            // awning: slopes out and down from just under the sign
            const col = new THREE.Color(AWNINGS[(i * 7 + s.name.length) % AWNINGS.length]);
            const yTop = s.y + 3.65, yLow = s.y + 3.05, out = 1.4, half = s.w / 2 + 0.3;
            const p0 = new THREE.Vector3(s.x + s.dx * half, yTop, s.z + s.dz * half), p1 = new THREE.Vector3(s.x - s.dx * half, yTop, s.z - s.dz * half);
            const p2 = new THREE.Vector3(p1.x + s.nx * out, yLow, p1.z + s.nz * out), p3 = new THREE.Vector3(p0.x + s.nx * out, yLow, p0.z + s.nz * out);
            aw.quad(p0, p3, p2, p1, col);
            aw.quad(p0, p1, p2, p3, col.clone().multiplyScalar(0.7));
            const v0b = new THREE.Vector3(p3.x, yLow - 0.3, p3.z), v1b = new THREE.Vector3(p2.x, yLow - 0.3, p2.z);
            aw.quad(p3, v0b, v1b, p2, col);
            aw.quad(p3, p2, v1b, v0b, col);
          });
          const g = new THREE.BufferGeometry();
          g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
          g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
          g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
          g.setIndex(idx);
          const signs = new THREE.Mesh(g, surface('paint', { map: atlas.texture }));
          signs.name = 'franklin-signs';
          group.add(signs, toMesh(aw, ctx, 'franklin-awnings'));
        }

        // --- street lamps along downtown Franklin (only without UNC's surveyed poles) ---
        if (!ctx.surveyLights) {
          const lampSpots: [number, number][] = [];
          for (const r of roads) {
            for (let i = 2; i < r.p.length; i += 2) {
              const ax2 = r.p[i - 2], az2 = r.p[i - 1], bx = r.p[i], bz = r.p[i + 1];
              const len = Math.hypot(bx - ax2, bz - az2);
              const nx = -(bz - az2) / len, nz = (bx - ax2) / len;
              for (let d = 0; d < len; d += 26) {
                const x = ax2 + ((bx - ax2) * d) / len, z = az2 + ((bz - az2) * d) / len;
                if (Math.hypot(x - fc.x, z - fc.z) > 650) continue;
                for (const side of [-1, 1]) lampSpots.push([x + nx * side * (r.w / 2 + 1.6), z + nz * side * (r.w / 2 + 1.6)]);
              }
            }
          }
          const lampGb = new GeoBuilder();
          cyl(lampGb, 0, 0, 0, 0.09, 0.14, 4.2, 6, '#22302a');
          cyl(lampGb, 0, 0, 0, 0.22, 0.26, 0.5, 6, '#22302a');
          lathe(lampGb, 0, 4.85, 0, [[0.28, 0], [0.36, 0.12], [0.05, 0.42]], 6, '#22302a');
          const lampGeo = lampGb.geometry();
          lampGeo.deleteAttribute('wallUv');
          const poles = new THREE.InstancedMesh(lampGeo, surface('paint', { vertexColors: true }), lampSpots.length);
          const globes = new THREE.InstancedMesh(new THREE.CylinderGeometry(0.2, 0.24, 0.65, 6).translate(0, 4.5, 0), glow('#ffe3a8', 4.5), lampSpots.length);
          const m = new THREE.Matrix4();
          lampSpots.forEach(([x, z], i) => {
            m.makeTranslation(x, terrain.heightAt(x, z) - 0.1, z);
            poles.setMatrixAt(i, m);
            globes.setMatrixAt(i, m);
          });
          poles.castShadow = ctx.shadows;
          poles.computeBoundingSphere(); globes.computeBoundingSphere();
          group.add(poles, globes);
        }

        // --- street signs at Franklin & Columbia ---
        const q = nearestOn(roads, fc.x, fc.z);
        let fdx = 1, fdz = 0;
        for (const r of roads) for (let i = 2; i < r.p.length; i += 2) {
          if (segDist(q.x, q.z, r.p[i - 2], r.p[i - 1], r.p[i], r.p[i + 1]).d < 0.5) {
            const l = Math.hypot(r.p[i] - r.p[i - 2], r.p[i + 1] - r.p[i - 1]);
            fdx = (r.p[i] - r.p[i - 2]) / l; fdz = (r.p[i + 1] - r.p[i - 1]) / l;
          }
        }
        const sx = fc.x + fdx * 9 - fdz * 9, sz = fc.z + fdz * 9 + fdx * 9;
        const sy = terrain.heightAt(sx, sz);
        const post = new GeoBuilder();
        cyl(post, 0, 0, 0, 0.06, 0.06, 3.6, 6, '#6d7175');
        const postMesh = toMesh(post, ctx, 'street-sign-post');
        postMesh.position.set(sx, sy, sz);
        group.add(postMesh);
        const blade = (text: string, angle: number, y: number) => {
          const tex = streetSignTexture(text);
          const mtl = surface('paint', { map: tex, side: THREE.DoubleSide });
          const b = new THREE.Mesh(new THREE.PlaneGeometry(1.8, 0.34), mtl);
          b.position.set(sx, sy + y, sz);
          b.rotation.y = angle;
          group.add(b);
        };
        const fAng = Math.atan2(-fdz, fdx);
        blade('FRANKLIN ST', fAng, 3.35);
        blade('COLUMBIA ST', fAng + Math.PI / 2, 3.75);

        return { object: group, colliders: [] };
      },
    };
  },
};

void PALETTE;
