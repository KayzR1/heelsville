import * as THREE from 'three';
import { surface } from '../../render/surface';
import { Frame, GeoBuilder, WallStyle, block, box, toMesh, type Collider, type LandmarkDef } from './parts';
import { footballFieldTexture } from '../textures';
import { CAROLINA_BLUE, PALETTE } from '../../game/config';
import type { CampusBuilding, Flat } from '../campusTypes';
import { pointInRing } from '../buildings';

const YD = 0.9144;

const tmpN = new THREE.Vector3(), e1 = new THREE.Vector3(), e2 = new THREE.Vector3();
/** Quad whose winding is chosen so its normal points along `want`. */
function quadToward(gb: GeoBuilder, a: THREE.Vector3, b: THREE.Vector3, c: THREE.Vector3, d: THREE.Vector3, color: THREE.Color, want: THREE.Vector3) {
  tmpN.crossVectors(e1.subVectors(b, a), e2.subVectors(c, a));
  if (tmpN.dot(want) >= 0) gb.quad(a, b, c, d, color);
  else gb.quad(a, d, c, b, color);
}

/** Sutherland-Hodgman clip of a flat ring to the half-plane a*x + b*z <= c. */
function clipHalf(p: Flat, a: number, b: number, c: number): Flat {
  const out: Flat = [];
  const n = p.length / 2;
  for (let i = 0; i < n; i++) {
    const j = (i + 1) % n;
    const x0 = p[i * 2], z0 = p[i * 2 + 1], x1 = p[j * 2], z1 = p[j * 2 + 1];
    const d0 = a * x0 + b * z0 - c, d1 = a * x1 + b * z1 - c;
    if (d0 <= 0) out.push(x0, z0);
    if ((d0 < 0) !== (d1 < 0) && d0 !== d1) {
      const t = d0 / (d0 - d1);
      out.push(x0 + (x1 - x0) * t, z0 + (z1 - z0) * t);
    }
  }
  return out;
}
function flatArea(p: Flat) {
  let a = 0;
  for (let i = 0, n = p.length / 2, j = n - 1; i < n; j = i++) a += p[j * 2] * p[i * 2 + 1] - p[i * 2] * p[j * 2 + 1];
  return a / 2;
}

/**
 * Kenan Stadium, laid out from UNC's own footprints: the field is the mapped
 * pitch at the bottom of the ravine; seats rise at a constant rake on the
 * north and south sides out to the outer edge of UNC's two crescent
 * grandstands. The corners and ends stay open on the real terrain (the corner
 * walkways down into the bowl, the Kenan Football Center to the west and the
 * Loudermilk Center to the east), and the ground around the stands is left at
 * its real grade, so the surrounding sidewalks sit where they really are.
 */
const NB = 192; // angular bins around the field
const RAKE = 0.42; // seat rise per meter outward (~23 degrees)
const WALL0 = 1.8; // field-side wall

export const kenanStadium: LandmarkDef = {
  id: 'kenanStadium',
  title: 'Kenan Stadium',
  fact: 'Opened in 1927 and tucked into a wooded ravine, Kenan seats about 50,500 for Carolina football.',
  plan({ terrain, campus, unc }, named) {
    if (!named?.fp) return null;
    // the field: the mapped pitch inside the stadium (falls back to the stadium outline)
    let f = Frame.fromFootprint(named.fp);
    for (const ar of campus.areas) {
      if (ar.k !== 'pitch') continue;
      let cx = 0, cz = 0;
      for (let i = 0; i < ar.p.length; i += 2) { cx += ar.p[i] / (ar.p.length / 2); cz += ar.p[i + 1] / (ar.p.length / 2); }
      if (pointInRing(cx, cz, named.fp)) { f = Frame.fromFootprint(ar.p); break; }
    }
    const a0 = Math.max(f.hl, 55) + 6, b0 = Math.max(f.hw, 25) + 8; // field + sideline apron
    let fieldY = Infinity;
    for (let i = -4; i <= 4; i++) for (let j = -2; j <= 2; j++) {
      const [x, z] = f.toWorld((i / 4) * (a0 - 6), (j / 2) * (b0 - 8));
      fieldY = Math.min(fieldY, terrain.heightAt(x, z));
    }
    const rIn = (phi: number) => (Math.abs(Math.cos(phi) / a0) ** 4 + Math.abs(Math.sin(phi) / b0) ** 4) ** -0.25;

    // outer edge of the stands per direction: farthest crossing of UNC's grandstand footprints
    const stands = (unc?.json.stadiums?.['Kenan Stadium'] ?? []).map((r) => {
      const out: number[] = [];
      for (let i = 0; i < r.length; i += 2) out.push(...f.toLocal(r[i], r[i + 1]));
      return out;
    });
    const rOut = new Float32Array(NB + 1), hRim = new Float32Array(NB + 1), par = new Float32Array(NB + 1);
    for (let i = 0; i < NB; i++) {
      const phi = (i / NB) * Math.PI * 2, dx = Math.cos(phi), dz = Math.sin(phi);
      let t = 0;
      if (stands.length) {
        for (const r of stands) {
          const n = r.length / 2;
          for (let k = 0, j = n - 1; k < n; j = k++) {
            const hit = rayHit(dx, dz, r[j * 2], r[j * 2 + 1], r[k * 2], r[k * 2 + 1]);
            if (hit > t) t = hit;
          }
        }
      } else {
        // no survey: a plain bowl on the long sides
        t = Math.abs(dz) > 0.55 ? rIn(phi) + 45 : 0;
      }
      const ri = rIn(phi);
      rOut[i] = t > ri + 8 ? t : 0;
      if (rOut[i]) {
        // the bowl is earthen: the rim meets the surveyed hillside (the bare-earth model holds the
        // seating slope), so take the top of the slope near the outer edge; plain rake without terrain
        let top = -Infinity;
        for (const back of [1, 3, 5, 8]) {
          const [x, z] = f.toWorld(dx * (rOut[i] - back), dz * (rOut[i] - back));
          top = Math.max(top, terrain.heightAt(x, z) - fieldY);
        }
        const rake = RAKE * (rOut[i] - ri);
        hRim[i] = Math.min(30, Math.max(WALL0 + 2, isFinite(top) && top > 0 ? Math.min(top, rake) : rake));
        // where the rim meets the hillside the top is an open concourse at grade; elsewhere a parapet
        let og = Infinity;
        for (const fwd of [3, 5, 7]) {
          const [x, z] = f.toWorld(dx * (rOut[i] + fwd), dz * (rOut[i] + fwd));
          og = Math.min(og, terrain.heightAt(x, z) - fieldY);
        }
        if (Math.abs(og - hRim[i]) < 5 && og > WALL0 + 2) { hRim[i] = og; par[i] = 0; } else par[i] = 1.2;
      } else hRim[i] = 0;
    }
    rOut[NB] = rOut[0]; hRim[NB] = hRim[0]; par[NB] = par[0];

    /** seats at a local point: null where there are none */
    const seatsAt = (u: number, v: number) => {
      let phi = Math.atan2(v, u);
      if (phi < 0) phi += Math.PI * 2;
      const fb = (phi / (Math.PI * 2)) * NB, i = Math.min(NB - 1, Math.floor(fb)), t = fb - i;
      const ri = rIn(phi), r = Math.hypot(u, v);
      if (!rOut[i] || !rOut[i + 1]) return { r, ri, ro: 0, s: r < ri ? -1 : 9, H: 0, P: 0 };
      const ro = rOut[i] + (rOut[i + 1] - rOut[i]) * t, H = hRim[i] + (hRim[i + 1] - hRim[i]) * t;
      return { r, ri, ro, s: (r - ri) / (ro - ri), H, P: Math.max(par[i], par[i + 1]) };
    };

    const outline: Flat = [];
    for (let i = 0; i < NB; i += 2) {
      const phi = (i / NB) * Math.PI * 2;
      const rr = (rOut[i] || rIn(phi)) + 1;
      outline.push(...f.toWorld(Math.cos(phi) * rr, Math.sin(phi) * rr));
    }
    // clear generated/inventory trees only where the stands and field are
    const clearTrees: { x: number; z: number; r: number }[] = [];
    for (let u = -a0 - 60; u <= a0 + 60; u += 10) for (let v = -b0 - 90; v <= b0 + 90; v += 10) {
      const st = seatsAt(u, v);
      if (st.s < 1.05) { const [x, z] = f.toWorld(u, v); clearTrees.push({ x, z, r: 8 }); }
    }
    const R = Math.max(...rOut) + 10;

    // OSM draws the Kenan Football Center as one outline around the whole bowl; keep only the part
    // beyond the end zones (the real building) and re-add it. Buildings at the ends lose the
    // grandstand tag so they read as the brick buildings they are.
    const addBuildings: CampusBuilding[] = [];
    /** angles of the open end around `phi0` (between the last seat bins on either side) */
    const gap = (phi0: number) => {
      const i0 = Math.round((phi0 / (Math.PI * 2)) * NB) % NB, has = (i: number) => rOut[((i % NB) + NB) % NB] > 0;
      if (has(i0)) return null;
      let a = i0, b = i0;
      while (!has(a - 1) && i0 - a < NB / 2) a--;
      while (!has(b + 1) && b - i0 < NB / 2) b++;
      return [((a - 1) / NB) * Math.PI * 2, ((b + 1) / NB) * Math.PI * 2];
    };
    const replaces: string[] = [];
    for (const b of campus.buildings) {
      let cx = 0, cz = 0;
      const n = b.p.length / 2;
      for (let i = 0; i < b.p.length; i += 2) { cx += b.p[i] / n; cz += b.p[i + 1] / n; }
      const inside = pointInRing(cx, cz, outline);
      const [cu] = f.toLocal(cx, cz);
      if (!inside && !(b.t === 'grandstand' && Math.abs(cu) > a0 && Math.abs(cu) < a0 + 80)) continue;
      replaces.push(b.id);
      const local: Flat = [];
      for (let i = 0; i < b.p.length; i += 2) local.push(...f.toLocal(b.p[i], b.p[i + 1]));
      for (const side of [-1, 1]) {
        let q = clipHalf(local, -side, 0, -(a0 + 3)); // beyond the end zone
        const g = gap(side < 0 ? Math.PI : 0);
        if (g) {
          // stay inside the open wedge between the stands' end caps
          q = clipHalf(q, Math.sin(g[0]), -Math.cos(g[0]), 0);
          q = clipHalf(q, -Math.sin(g[1]), Math.cos(g[1]), 0);
        }
        if (q.length < 6 || Math.abs(flatArea(q)) < 300) continue;
        const p: Flat = [];
        for (let i = 0; i < q.length; i += 2) p.push(...f.toWorld(q[i], q[i + 1]).map((v) => Math.round(v * 10) / 10));
        if (flatArea(p) < 0) for (let i = 0, j = p.length - 2; i < j; i += 2, j -= 2) { [p[i], p[j]] = [p[j], p[i]]; [p[i + 1], p[j + 1]] = [p[j + 1], p[i + 1]]; }
        addBuildings.push({ ...b, id: `${b.id}:${side < 0 ? 'w' : 'e'}`, p, t: undefined, holes: undefined });
      }
    }

    return {
      anchor: { x: f.cx, z: f.cz },
      radius: Math.max(a0, b0) + 40,
      replaceInside: outline,
      replaces,
      addBuildings,
      flatten: [{ poly: f.rect(-a0, -b0, a0, b0), height: fieldY, feather: 10 }],
      clearTrees,
      // keep the ground under the seats; everything outside the stands stays at its real grade
      shapeGround(t) {
        t.reshape(f.cx - R, f.cz - R, f.cx + R, f.cz + R, (x, z, h) => {
          const [u, v] = f.toLocal(x, z);
          const st = seatsAt(u, v);
          if (st.s < 0) return st.ro ? Math.min(h, fieldY) : h;
          if (st.s > 1.02) return h;
          return Math.min(h, fieldY + WALL0 + (st.H - WALL0) * st.s - 1.4);
        });
      },
      build(ctx) {
        const gb = new GeoBuilder();
        const N = 26;
        const seatBlue = new THREE.Color(CAROLINA_BLUE), seatWhite = new THREE.Color('#eef2f6');
        const concrete = new THREE.Color(PALETTE.concrete), concreteDark = new THREE.Color('#a49e94');
        const brick = new THREE.Color('#9b5a45'), wallBlue = new THREE.Color('#1f3f5e');
        const up = new THREE.Vector3(0, 1, 0);
        const V3 = (phi: number, r: number, y: number) => new THREE.Vector3(Math.cos(phi) * r, y, Math.sin(phi) * r);
        const radius = (i: number, k: number) => { const phi = (i / NB) * Math.PI * 2, ri = rIn(phi); return ri + (rOut[i] - ri) * (k / N); };
        const yOf = (i: number, k: number) => WALL0 + (hRim[i] - WALL0) * (k / N);
        const out = new THREE.Vector3(), tan = new THREE.Vector3();
        for (let i = 0; i < NB; i++) {
          if (!rOut[i] || !rOut[i + 1]) continue;
          const p0 = (i / NB) * Math.PI * 2, p1 = ((i + 1) / NB) * Math.PI * 2;
          const aisle = i % 8 === 0;
          for (let k = 0; k < N; k++) {
            const seat = aisle ? concrete : (Math.floor(k / 9) % 2 === 1 ? seatWhite : seatBlue);
            const a = V3(p0, radius(i, k), yOf(i, k)), b = V3(p1, radius(i + 1, k), yOf(i + 1, k));
            const c = V3(p1, radius(i + 1, k + 1), yOf(i + 1, k)), d = V3(p0, radius(i, k + 1), yOf(i, k));
            quadToward(gb, a, b, c, d, seat, up);
            out.set(-(c.x + d.x) / 2, 0, -(c.z + d.z) / 2);
            quadToward(gb, d, c, V3(p1, radius(i + 1, k + 1), yOf(i + 1, k + 1)), V3(p0, radius(i, k + 1), yOf(i, k + 1)), concreteDark, out);
          }
          // field wall, outer facade down into the hillside, parapet
          const f0 = V3(p0, radius(i, 0), -0.2), f1 = V3(p1, radius(i + 1, 0), -0.2);
          out.set(-(f0.x + f1.x), 0, -(f0.z + f1.z));
          quadToward(gb, f0, f1, V3(p1, radius(i + 1, 0), WALL0), V3(p0, radius(i, 0), WALL0), wallBlue, out);
          const o0 = V3(p0, rOut[i], -14), o1 = V3(p1, rOut[i + 1], -14);
          out.set(o0.x + o1.x, 0, o0.z + o1.z);
          quadToward(gb, o0, o1, V3(p1, rOut[i + 1], hRim[i + 1] + par[i + 1]), V3(p0, rOut[i], hRim[i] + par[i]), brick, out);
          const q0 = V3(p0, rOut[i] - 0.8, hRim[i] + par[i]), q1 = V3(p1, rOut[i + 1] - 0.8, hRim[i + 1] + par[i + 1]);
          quadToward(gb, q0, q1, V3(p1, rOut[i + 1], hRim[i + 1] + par[i + 1]), V3(p0, rOut[i], hRim[i] + par[i]), concrete, up);
          quadToward(gb, V3(p0, rOut[i] - 0.8, hRim[i]), V3(p1, rOut[i + 1] - 0.8, hRim[i + 1]), q1, q0, concrete, out.clone().negate());
          // end caps where a grandstand stops (toward the open corners)
          for (const [edge, idx, sign] of [[!rOut[i - 1 < 0 ? NB - 1 : i - 1], i, -1], [!rOut[i + 2 > NB ? 1 : i + 2], i + 1, 1]] as const) {
            if (!edge) continue;
            const phi = (idx / NB) * Math.PI * 2;
            tan.set(-Math.sin(phi) * sign, 0, Math.cos(phi) * sign);
            for (let k = 0; k < N; k++) {
              const r0 = radius(idx, k), r1 = radius(idx, k + 1), y = yOf(idx, k + 1);
              quadToward(gb, V3(phi, r0, -14), V3(phi, r1, -14), V3(phi, r1, y), V3(phi, r0, y), brick, tan);
            }
            quadToward(gb, V3(phi, rOut[idx] - 0.01, -14), V3(phi, rOut[idx], -14), V3(phi, rOut[idx], hRim[idx] + par[idx]), V3(phi, rOut[idx] - 0.01, hRim[idx] + par[idx]), brick, tan);
          }
        }
        // press box on the south rim, video board above the west end
        const pi2 = Math.round(NB / 4);
        if (rOut[pi2]) block(gb, { cz: rOut[pi2] - 6, hl: 32, hw: 5.5, y0: hRim[pi2] - 1, h: 10, wall: '#e9e3d6', trim: '#ffffff', style: WallStyle.Storefront });
        const bu = -a0 - 9;
        box(gb, bu, 0, -9, 0.8, 16, 0.8, '#2d2f33');
        box(gb, bu, 0, 9, 0.8, 16, 0.8, '#2d2f33');
        box(gb, bu, 9, 0, 1.2, 10, 30, '#101820');
        box(gb, bu + 0.2, 19, 0, 0.6, 0.8, 30, CAROLINA_BLUE);
        // apron (turf beyond the field lines)
        box(gb, 0, -0.3, 0, a0 * 2, 0.36, b0 * 2, '#2f6a2e');
        const bowl = toMesh(gb, ctx, 'landmark:kenanStadium');
        const field = new THREE.Mesh(
          new THREE.PlaneGeometry(130 * YD, 63.3 * YD).rotateX(-Math.PI / 2),
          surface('ground', { map: footballFieldTexture(8), roughness: 0.95 }),
        );
        field.position.y = 0.1;
        field.receiveShadow = ctx.shadows;
        field.name = 'kenan-field';
        const obj = f.place(new THREE.Group().add(bowl, field), fieldY);

        // walkable: the field, then the seats rising to the rim; the outside is the real ground
        const colliders: Collider[] = [];
        const groundAt = (x: number, z: number) => {
          const [u, v] = f.toLocal(x, z);
          const st = seatsAt(u, v);
          if (st.s < 0) return st.r < st.ri - 0.5 ? fieldY : null;
          if (st.r > st.ro + 0.3) return null;
          if (st.s > 0.985) return fieldY + st.H + st.P;
          return fieldY + WALL0 + (st.H - WALL0) * st.s;
        };
        return { object: obj, colliders, groundAt };
      },
    };
  },
};

/** distance along the ray (dx, dz) from the origin to segment a-b, or 0 if it misses */
function rayHit(dx: number, dz: number, ax: number, az: number, bx: number, bz: number): number {
  const ex = bx - ax, ez = bz - az;
  const den = dx * ez - dz * ex;
  if (Math.abs(den) < 1e-9) return 0;
  const t = (ax * ez - az * ex) / den, s = (ax * dz - az * dx) / den;
  return t > 0 && s >= 0 && s <= 1 ? t : 0;
}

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
      flatten: [{ poly: ellipse, height: ground, feather: 4 }], // tight: the walks around it keep their real grade
      clearTrees: [{ x: f.cx, z: f.cz, r: Math.max(a, b) + 4 }],
      build(ctx) {
        const gb = new GeoBuilder();
        const drumH = 13;
        const lathe = (prof: [number, number][], color: string, y0 = 0) => {
          const g = new THREE.LatheGeometry(prof.map(([r, y]) => new THREE.Vector2(Math.max(0.001, r), y)), 64);
          gb.add(g, new THREE.Matrix4().compose(new THREE.Vector3(0, y0, 0), new THREE.Quaternion(), new THREE.Vector3(a, 1, b)), color, false);
          g.dispose();
        };
        lathe([[1, -9], [1, drumH], [1.012, drumH + 0.3], [1.012, drumH + 1.2], [0.995, drumH + 1.3]], '#ebe7de');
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
