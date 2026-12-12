import type { World } from '../world/World';
import { pointInRing } from '../world/buildings';

/**
 * Everything the player can bump into or stand on, in a uniform 2D grid.
 *
 * - Solids: footprint polygons (with optional courtyard holes) extruded from
 *   `bottom` to `top` (buildings, landmark parts). Short ones are stairs/plinths
 *   you can step onto; tall ones are walls; their tops are roofs you can land on.
 * - Posts: vertical circles (tree trunks).
 * - Floors: terrain, bridge decks, and landmark surfaces (Kenan's stands).
 */
export interface Solid {
  outer: number[];
  holes?: number[][];
  bottom: number;
  top: number;
  /** if set, the solid follows the terrain: top = ground + rel at the query point */
  rel?: number;
  x0: number; z0: number; x1: number; z1: number;
}
/** top: absolute height the post reaches (flying over a tree or lamp clears it) */
interface Post { x: number; z: number; r: number; top?: number }
interface DeckSeg { ax: number; az: number; ay: number; bx: number; bz: number; by: number; hw: number }

const CELL = 16;

export class CollisionWorld {
  private readonly solids = new Map<number, Solid[]>();
  private readonly posts = new Map<number, Post[]>();
  private readonly decks = new Map<number, DeckSeg[]>();
  private readonly surfaces: ((x: number, z: number) => number | null)[] = [];
  readonly minX: number; readonly minZ: number; readonly maxX: number; readonly maxZ: number;

  constructor(private readonly world: World) {
    const t = world.terrain;
    this.minX = t.x0 + 4; this.minZ = t.z0 + 4; this.maxX = t.x0 + t.width - 4; this.maxZ = t.z0 + t.depth - 4;

    for (const pb of world.placed) {
      if (pb.kind === 'open') continue; // shelters/canopies: walk under them
      this.addSolid(pb.b.p, pb.base, pb.top, pb.b.holes);
    }
    for (const c of world.landmarkColliders) this.addSolid(c.poly, c.bottom, c.top);
    for (const l of world.landmarks.values()) if (l.built.groundAt) this.surfaces.push(l.built.groundAt);
    if (world.street) {
      for (const r of world.street.solids) this.addSolid(r.poly, 0, 0, undefined, r.rel);
      for (const sp of world.street.posts) {
        const p: Post = { ...sp, top: t.heightAt(sp.x, sp.z) + 7 }; // lamps, bollards, shelter posts
        this.insert(this.posts, p.x - p.r, p.z - p.r, p.x + p.r, p.z + p.r, p);
      }
    }
    for (const tr of world.trees) {
      if (tr.x < this.minX || tr.x > this.maxX || tr.z < this.minZ || tr.z > this.maxZ) continue;
      const p: Post = { x: tr.x, z: tr.z, r: 0.28 * tr.s + 0.05, top: t.heightAt(tr.x, tr.z) + tr.h * 0.85 };
      this.insert(this.posts, tr.x - p.r, tr.z - p.r, tr.x + p.r, tr.z + p.r, p);
    }
    for (const d of world.bridges) {
      for (let i = 1; i < d.pts.length; i++) {
        const a = d.pts[i - 1], b = d.pts[i];
        const s: DeckSeg = { ax: a.x, az: a.z, ay: a.y, bx: b.x, bz: b.z, by: b.y, hw: d.w / 2 };
        this.insert(this.decks, Math.min(a.x, b.x) - s.hw, Math.min(a.z, b.z) - s.hw, Math.max(a.x, b.x) + s.hw, Math.max(a.z, b.z) + s.hw, s);
      }
    }
  }

  private key(i: number, j: number) { return i * 100003 + j; }
  private insert<T>(map: Map<number, T[]>, x0: number, z0: number, x1: number, z1: number, v: T) {
    const m = 1; // margin so a player-sized query only needs its own cell
    for (let i = Math.floor((x0 - m) / CELL); i <= Math.floor((x1 + m) / CELL); i++)
      for (let j = Math.floor((z0 - m) / CELL); j <= Math.floor((z1 + m) / CELL); j++) {
        const k = this.key(i, j);
        let list = map.get(k);
        if (!list) map.set(k, (list = []));
        list.push(v);
      }
  }
  private at<T>(map: Map<number, T[]>, x: number, z: number): T[] {
    return map.get(this.key(Math.floor(x / CELL), Math.floor(z / CELL))) ?? EMPTY;
  }

  addSolid(outer: number[], bottom: number, top: number, holes?: number[][], rel?: number) {
    let x0 = Infinity, z0 = Infinity, x1 = -Infinity, z1 = -Infinity;
    for (let i = 0; i < outer.length; i += 2) {
      x0 = Math.min(x0, outer[i]); x1 = Math.max(x1, outer[i]);
      z0 = Math.min(z0, outer[i + 1]); z1 = Math.max(z1, outer[i + 1]);
    }
    const s: Solid = { outer, holes, bottom, top, rel, x0, z0, x1, z1 };
    this.insert(this.solids, x0, z0, x1, z1, s);
  }

  /** [bottom, top] of a solid at x/z (terrain-following ones vary) */
  private span(s: Solid, x: number, z: number): [number, number] {
    if (s.rel === undefined) return [s.bottom, s.top];
    const g = this.world.terrain.heightAt(x, z);
    return [g - 0.4, g + s.rel];
  }

  private inside(s: Solid, x: number, z: number) {
    if (x < s.x0 || x > s.x1 || z < s.z0 || z > s.z1) return false;
    if (!pointInRing(x, z, s.outer)) return false;
    return !s.holes?.some((h) => pointInRing(x, z, h));
  }

  /**
   * Height of whatever the feet would rest on at x/z, considering only floors
   * no higher than `reach` (so you can walk under bridges and up stairs, not
   * teleport onto roofs).
   */
  groundAt(x: number, z: number, reach: number): number {
    let g = this.world.terrain.heightAt(x, z);
    for (const f of this.surfaces) {
      const h = f(x, z);
      // surfaces are solid all the way down (the stands over the clamped hillside), so one
      // above `reach` reads as a wall the walker can't step onto
      if (h !== null) g = Math.max(g, h);
    }
    for (const d of this.at(this.decks, x, z)) {
      const dx = d.bx - d.ax, dz = d.bz - d.az, l2 = dx * dx + dz * dz || 1;
      const t = Math.max(0, Math.min(1, ((x - d.ax) * dx + (z - d.az) * dz) / l2));
      const ex = d.ax + dx * t - x, ez = d.az + dz * t - z;
      if (ex * ex + ez * ez > d.hw * d.hw) continue;
      const y = d.ay + (d.by - d.ay) * t;
      if (y <= reach && y > g) g = y;
    }
    for (const s of this.at(this.solids, x, z)) {
      const top = this.span(s, x, z)[1];
      if (top <= reach && top > g && this.inside(s, x, z)) g = top;
    }
    return g;
  }

  /**
   * Push a vertical capsule (feet at y, `height` tall, radius r) out of every
   * solid it overlaps vertically. Returns the corrected x/z.
   */
  pushOut(x: number, z: number, y: number, r: number, height: number, stepUp: number): [number, number] {
    for (let iter = 0; iter < 3; iter++) {
      let moved = false;
      for (const s of this.at(this.solids, x, z)) {
        const [bottom, top] = this.span(s, x, z);
        if (top <= y + stepUp || bottom >= y + height) continue;
        if (x < s.x0 - r || x > s.x1 + r || z < s.z0 - r || z > s.z1 + r) continue;
        const res = pushFromPoly(s, x, z, r, this.inside(s, x, z));
        if (res) { x = res[0]; z = res[1]; moved = true; }
      }
      for (const p of this.at(this.posts, x, z)) {
        if (p.top !== undefined && p.top <= y + stepUp) continue;
        const dx = x - p.x, dz = z - p.z, d = Math.hypot(dx, dz), m = p.r + r;
        if (d < m) {
          if (d < 1e-4) { x += m; } else { x = p.x + (dx / d) * m; z = p.z + (dz / d) * m; }
          moved = true;
        }
      }
      if (!moved) break;
    }
    x = Math.max(this.minX, Math.min(this.maxX, x));
    z = Math.max(this.minZ, Math.min(this.maxZ, z));
    return [x, z];
  }

  /** Is this point inside something solid (for the camera)? */
  blocked(x: number, y: number, z: number): boolean {
    if (y < this.world.terrain.heightAt(x, z) + 0.2) return true;
    for (const s of this.at(this.solids, x, z)) {
      const [bottom, top] = this.span(s, x, z);
      if (y > bottom && y < top + 0.2 && this.inside(s, x, z)) return true;
    }
    return false;
  }
}

const EMPTY: never[] = [];

/** nearest point on the polygon's boundary (outer ring + holes) */
function pushFromPoly(s: Solid, x: number, z: number, r: number, inside: boolean): [number, number] | null {
  let best = Infinity, bx = 0, bz = 0;
  const scan = (p: number[]) => {
    const n = p.length / 2;
    for (let i = 0, j = n - 1; i < n; j = i++) {
      const ax = p[j * 2], az = p[j * 2 + 1], cx = p[i * 2], cz = p[i * 2 + 1];
      const dx = cx - ax, dz = cz - az, l2 = dx * dx + dz * dz || 1;
      const t = Math.max(0, Math.min(1, ((x - ax) * dx + (z - az) * dz) / l2));
      const ex = ax + dx * t, ez = az + dz * t, d2 = (x - ex) ** 2 + (z - ez) ** 2;
      if (d2 < best) { best = d2; bx = ex; bz = ez; }
    }
  };
  scan(s.outer);
  s.holes?.forEach(scan);
  const d = Math.sqrt(best);
  if (!inside && d >= r) return null;
  if (d < 1e-5) return null;
  const nx = (x - bx) / d, nz = (z - bz) / d;
  // inside: the boundary is "behind" us, so push the other way past it
  return inside ? [bx - nx * r, bz - nz * r] : [bx + nx * r, bz + nz * r];
}
