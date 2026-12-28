import type { Campus, Flat } from './campusTypes';
import { PALETTE } from '../game/config';
import { BoxIndex, UK, US, bbox, type UncData } from './uncData';

/**
 * Ground surface materials. The painter writes one into the texture's alpha
 * (k * 32 + 16) so the ground shader knows what to draw up close: brick
 * coursing on brick walks, flagstone joints on stone, speckle on asphalt...
 */
export const MAT = { GRASS: 0, CONCRETE: 1, BRICK: 2, ASPHALT: 3, STONE: 4, GRAVEL: 5, WOOD: 6, WATER: 7 } as const;

type Box = [number, number, number, number];
interface Op {
  box: Box;
  /** only drawn where UNC has no survey (OSM fills the gaps) */
  osmOnly?: boolean;
  path: Path2D;
  fill?: string;
  /** stroke color + width in meters */
  stroke?: string;
  width?: number;
  cap?: CanvasLineCap;
  dash?: [number, number];
  mat?: number;
  /** stroke material (when the stroke itself is a surface: roads, paths) */
  strokeMat?: number;
  shadow?: boolean;
  /** soft radial shade under a tree: center x, z, crown radius, trunk radius */
  shade?: [number, number, number, number];
}

const rgbMat = (k: number) => {
  const v = k * 32 + 16;
  return `rgb(${v},${v},${v})`;
};

/** stable per-feature tint so neighbouring slabs/lots differ slightly, like real paving of different ages */
function tint(hex: string, seed: number, amt: number) {
  const n = ((Math.sin(seed * 12.9898) * 43758.5453) % 1 + 1) % 1;
  const f = 1 + (n - 0.5) * 2 * amt;
  const c = parseInt(hex.slice(1), 16);
  const ch = (s: number) => Math.max(0, Math.min(255, Math.round(((c >> s) & 255) * f)));
  return `rgb(${ch(16)},${ch(8)},${ch(0)})`;
}

const SURF: Record<number, [string, number]> = {
  [US.CONCRETE]: ['#c9c3b7', MAT.CONCRETE],
  [US.BRICK]: ['#a95e46', MAT.BRICK],
  [US.ASPHALT]: ['#5a5b5f', MAT.ASPHALT],
  [US.STONE]: ['#a0978a', MAT.STONE],
  [US.GRAVEL]: ['#b9a98a', MAT.GRAVEL],
  [US.PERVIOUS]: ['#a49c8f', MAT.BRICK], // permeable concrete pavers: laid like brick
};

const EMPTY = new Path2D();

export class GroundPainter {
  private readonly ops: Op[] = [];
  private readonly index: BoxIndex<Op>;

  constructor(campus: Campus, private readonly unc: UncData | null, trees: readonly { x: number; z: number; w: number; s: number }[] = []) {
    const ops = this.ops;
    const pathOf = (p: ArrayLike<number>, close: boolean, to = new Path2D()) => {
      to.moveTo(p[0], p[1]);
      for (let i = 2; i < p.length; i += 2) to.lineTo(p[i], p[i + 1]);
      if (close) to.closePath();
      return to;
    };
    const grow = (b: Box, m: number): Box => [b[0] - m, b[1] - m, b[2] + m, b[3] + m];
    const polyOp = (rings: ArrayLike<number>[], o: Omit<Op, 'box' | 'path'>) => {
      const path = new Path2D();
      for (const r of rings) pathOf(r, true, path);
      ops.push({ box: grow(bbox(rings[0]), (o.width ?? 0) + 0.5), path, ...o });
    };
    const lineOp = (p: Flat | Float32Array | number[], o: Omit<Op, 'box' | 'path'>) => {
      ops.push({ box: grow(bbox(p), (o.width ?? 1) / 2 + 0.5), path: pathOf(p, false), ...o });
    };
    const covered = (b: Box) => !!unc && unc.covered((b[0] + b[2]) / 2, (b[1] + b[3]) / 2);

    // --- OSM land cover ---
    const areaMat: Record<string, number> = {
      wood: MAT.GRASS, park: MAT.GRASS, grass: MAT.GRASS, pitch: MAT.GRASS, track: MAT.GRAVEL,
      water: MAT.WATER, parking: MAT.ASPHALT, asphalt: MAT.ASPHALT, plaza: MAT.CONCRETE,
    };
    const order: Campus['areas'][number]['k'][] = ['wood', 'park', 'grass', 'pitch', 'track', 'water', 'parking', 'asphalt', 'plaza'];
    for (const k of order) for (const a of campus.areas) {
      if (a.k !== k) continue;
      const paved = k === 'parking' || k === 'asphalt' || k === 'plaza';
      polyOp([a.p, ...(a.holes ?? [])], {
        fill: k === 'plaza' ? '#bdb6aa' : PALETTE.area[k],
        mat: areaMat[k], osmOnly: paved,
      });
    }

    // --- OSM roads: underlay everywhere (UNC's surveyed pavement goes on top) ---
    for (const pass of [0, 1]) {
      for (const c of ['major', 'minor', 'service'] as const) for (const r of campus.roads) {
        if (r.c !== c || r.br) continue;
        // service drives inside the survey are already mapped as UNC driveways / lots
        if (c === 'service' && covered(bbox(r.p))) continue;
        lineOp(r.p, {
          stroke: pass === 0 ? PALETTE.roadEdge : PALETTE.road[c], width: r.w + (pass === 0 ? 0.6 : 0),
          cap: 'round', strokeMat: pass === 0 ? MAT.CONCRETE : MAT.ASPHALT,
        });
      }
    }
    // --- center lines: double yellow on through streets, stopping short of intersections ---
    const centerLines = () => {
      const k = (x: number, z: number) => `${Math.round(x)},${Math.round(z)}`;
      const use = new Map<string, number>();
      for (const r of campus.roads) {
        if (r.c === 'foot' || r.c === 'steps') continue;
        for (let i = 0; i < r.p.length; i += 2) use.set(k(r.p[i], r.p[i + 1]), (use.get(k(r.p[i], r.p[i + 1])) ?? 0) + 1);
      }
      const junctions: number[] = [];
      for (const r of campus.roads) for (let i = 0; i < r.p.length; i += 2) {
        if ((use.get(k(r.p[i], r.p[i + 1])) ?? 0) > 1) junctions.push(r.p[i], r.p[i + 1]);
      }
      const jIndex = new BoxIndex(Array.from({ length: junctions.length / 2 }, (_, i) => {
        const x = junctions[i * 2], z = junctions[i * 2 + 1];
        return { box: [x, z, x, z] as Box };
      }), 32);
      const nearJunction = (x: number, z: number) => jIndex.query(x - 9, z - 9, x + 9, z + 9).some((j) => Math.hypot(j.box[0] - x, j.box[1] - z) < 9);
      for (const r of campus.roads) {
        if ((r.c !== 'major' && r.c !== 'minor') || r.br || r.w < 6) continue;
        // resample at 1 m, keep runs away from junctions
        let run: number[] = [];
        const flush = () => {
          if (run.length >= 8) for (const off of [-0.16, 0.16]) {
            const q = offsetLine(run, off);
            if (q) lineOp(q, { stroke: 'rgba(226,180,60,0.92)', width: 0.11, cap: 'butt' });
          }
          run = [];
        };
        for (let i = 2; i < r.p.length; i += 2) {
          const ax = r.p[i - 2], az = r.p[i - 1], bx = r.p[i], bz = r.p[i + 1];
          const n = Math.max(1, Math.ceil(Math.hypot(bx - ax, bz - az)));
          for (let t = i === 2 ? 0 : 1; t <= n; t++) {
            const x = ax + ((bx - ax) * t) / n, z = az + ((bz - az) * t) / n;
            if (nearJunction(x, z)) flush(); else run.push(x, z);
          }
        }
        flush();
      }
    };

    // --- OSM paths, only outside the survey ---
    for (const pass of [0, 1]) for (const r of campus.roads) {
      if ((r.c !== 'foot' && r.c !== 'steps') || r.x || r.br) continue;
      lineOp(r.p, {
        stroke: pass === 0 ? '#a8a296' : r.c === 'steps' ? PALETTE.steps : '#c6c0b4', width: r.w + (pass === 0 ? 0.3 : 0),
        cap: 'round', strokeMat: MAT.CONCRETE, osmOnly: true,
      });
    }
    for (const r of campus.roads) {
      if (!r.x) continue;
      lineOp(r.p, { stroke: 'rgba(240,236,226,0.92)', width: r.w * 0.9, dash: [0.5, 0.6], cap: 'butt', osmOnly: true });
    }

    if (!unc) centerLines();
    // --- UNC survey: every curb, gutter, sidewalk, step and lot ---
    if (unc) {
      const kindStyle = (kind: number, surf: number): [string, number] | null => {
        if (SURF[surf] && kind !== UK.CURB && kind !== UK.GUTTER && kind !== UK.STEPS) {
          const [c, m] = SURF[surf];
          if (kind === UK.ROAD && surf === US.ASPHALT) return ['#4f5054', m];
          return [c, m];
        }
        switch (kind) {
          case UK.ROAD: return ['#505155', MAT.ASPHALT];
          case UK.PARKING: return ['#5d5e62', MAT.ASPHALT];
          case UK.DRIVEWAY: return ['#bdb7ab', MAT.CONCRETE];
          case UK.GUTTER: return ['#aaa498', MAT.CONCRETE];
          case UK.CURB: return [surf === US.STONE ? '#a29a8d' : '#d9d3c7', MAT.CONCRETE];
          case UK.SIDEWALK: case UK.RAMP: case UK.BRIDGE: return ['#c9c3b7', MAT.CONCRETE];
          case UK.STEPS: return ['#cdc6b8', MAT.CONCRETE];
          case UK.PATIO: return ['#ab9b87', MAT.STONE];
          case UK.DECK: return ['#8c6c4c', MAT.WOOD];
          case UK.PAD: return ['#bfb9ad', MAT.CONCRETE];
          case UK.FOUNTAIN: return ['#5f9fc4', MAT.WATER];
          case UK.RIPRAP: return ['#8b867c', MAT.STONE];
          case UK.RETAINING_WALL: case UK.HEADWALL: return ['#8f877a', MAT.STONE];
          case UK.ORNAM_WALL: return ['#9c8f7c', MAT.STONE];
          case UK.SHED: return ['#6f665c', MAT.CONCRETE];
          default: return null;
        }
      };
      const layer = [UK.ROAD, UK.PARKING, UK.DRIVEWAY, UK.BRIDGE, UK.GUTTER, UK.SIDEWALK, UK.RAMP, UK.CURB, UK.STEPS,
        UK.PATIO, UK.PAD, UK.DECK, UK.FOUNTAIN, UK.RIPRAP, UK.SHED];
      for (const kind of layer) {
        if (kind === UK.GUTTER) centerLines();
        unc.polys.forEach((p, i) => {
          if (p.kind !== kind) return;
          const st = kindStyle(p.kind, p.surf);
          if (!st) return;
          const fill = tint(st[0], i, p.kind === UK.ROAD || p.kind === UK.PARKING ? 0.035 : 0.05);
          // a hairline seam where slabs meet, darker tread nosing on steps
          const seam = p.kind === UK.STEPS ? 'rgba(70,60,50,0.55)' : 'rgba(60,50,40,0.22)';
          polyOp(p.rings, { fill, mat: st[1], stroke: seam, width: p.kind === UK.STEPS ? 0.06 : 0.05 });
        });
      }
      // lines: trails, then paint
      for (const l of unc.lines) {
        if (l.kind === UK.TRAIL) lineOp(l.pts, { stroke: '#9c8a6a', width: 1.1, cap: 'round', strokeMat: MAT.GRAVEL });
      }
      for (const l of unc.lines) {
        if (l.kind === UK.PARKING_LINE) lineOp(l.pts, { stroke: 'rgba(236,232,220,0.9)', width: 0.12, cap: 'butt' });
        else if (l.kind === UK.CROSSWALK) lineOp(l.pts, { stroke: 'rgba(242,238,228,0.95)', width: 0.3, cap: 'butt' });
      }
      // overhead canopies and arbors: just their soft shade
      for (const p of unc.polys) {
        if (p.kind === UK.CANOPY || p.kind === UK.ARBOR || p.kind === UK.SHELTER) polyOp(p.rings, { fill: 'rgba(30,24,16,0.16)' });
      }
      // walls on top of paving so the 3D walls sit on their own footprint
      for (const kind of [UK.RETAINING_WALL, UK.HEADWALL, UK.ORNAM_WALL]) {
        for (const p of unc.polys) {
          if (p.kind !== kind) continue;
          const st = kindStyle(kind, p.surf)!;
          polyOp(p.rings, { fill: st[0], mat: st[1] });
        }
      }
    }

    // --- soft contact shadows around buildings (cheap ambient occlusion) ---
    for (const b of campus.buildings) {
      if (b.open) continue;
      polyOp([b.p], { fill: 'rgba(60,45,30,0.5)', shadow: true });
    }

    // --- shade under trees: dark at the trunk, a faint pool under the crown ---
    for (const t of trees) {
      const r = Math.max(1.6, t.w * 0.5);
      ops.push({ box: [t.x - r, t.z - r, t.x + r, t.z + r], path: EMPTY, shade: [t.x, t.z, r, 0.28 * t.s + 0.05] });
    }

    this.index = new BoxIndex(ops, 64);
  }

  /**
   * Paint world rect [x0, x0 + wPx/ppm] x [z0, z0 + hPx/ppm] into the canvas.
   * pass 'color' paints surfaces; pass 'mat' paints material ids (gray levels).
   */
  paint(ctx: CanvasRenderingContext2D, x0: number, z0: number, ppm: number, wPx: number, hPx: number, pass: 'color' | 'mat') {
    const x1 = x0 + wPx / ppm, z1 = z0 + hPx / ppm;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.shadowBlur = 0;
    ctx.shadowColor = 'transparent';
    ctx.fillStyle = pass === 'color' ? PALETTE.groundBase : rgbMat(MAT.GRASS);
    ctx.fillRect(0, 0, wPx, hPx);
    ctx.setTransform(ppm, 0, 0, ppm, -x0 * ppm, -z0 * ppm);
    ctx.lineJoin = 'round';

    const ops = this.index.query(x0, z0, x1, z1);
    const clip = this.uncoveredClip(x0, z0, x1, z1);
    let clipped = false;
    for (const op of ops) {
      if (op.osmOnly) {
        if (clip === 'none') continue;
        if (clip !== 'all' && !clipped) { ctx.save(); ctx.clip(clip); clipped = true; }
      } else if (clipped) { ctx.restore(); clipped = false; }

      if (pass === 'mat') {
        if (op.fill && op.mat !== undefined) { ctx.fillStyle = rgbMat(op.mat); ctx.fill(op.path, 'evenodd'); }
        if (op.stroke && op.strokeMat !== undefined) {
          ctx.strokeStyle = rgbMat(op.strokeMat);
          ctx.lineWidth = op.width!;
          ctx.lineCap = op.cap ?? 'round';
          ctx.stroke(op.path);
        }
        continue;
      }
      if (op.shade) {
        const [cx, cz, r, tr] = op.shade;
        const g = ctx.createRadialGradient(cx, cz, 0, cx, cz, r);
        const k = Math.min(0.8, (tr * 4) / r);
        g.addColorStop(0, 'rgba(28,20,10,0.6)');
        g.addColorStop(k * 0.5, 'rgba(28,20,10,0.42)');
        g.addColorStop(k, 'rgba(28,20,10,0.2)');
        g.addColorStop(Math.min(0.95, k + 0.3), 'rgba(28,20,10,0.12)');
        g.addColorStop(1, 'rgba(28,20,10,0)');
        ctx.fillStyle = g;
        ctx.fillRect(cx - r, cz - r, r * 2, r * 2);
        continue;
      }
      if (op.shadow) {
        ctx.save();
        ctx.shadowColor = 'rgba(30,20,10,0.45)';
        ctx.shadowBlur = Math.max(2, 1.5 * ppm);
        ctx.fillStyle = op.fill!;
        ctx.fill(op.path);
        ctx.restore();
        continue;
      }
      if (op.fill) { ctx.fillStyle = op.fill; ctx.fill(op.path, 'evenodd'); }
      if (op.stroke) {
        // hairline seams are pointless (and shimmer) once a pixel is wider than them
        if (op.fill && op.width! * ppm < 0.6) continue;
        ctx.strokeStyle = op.stroke;
        ctx.lineWidth = Math.max(op.width!, 1 / ppm);
        ctx.lineCap = op.cap ?? 'round';
        if (op.dash) ctx.setLineDash(op.dash);
        ctx.stroke(op.path);
        if (op.dash) ctx.setLineDash([]);
      }
    }
    if (clipped) ctx.restore();
    ctx.setTransform(1, 0, 0, 1, 0, 0);
  }

  /** region of the rect outside UNC's survey, as a clip path ('all' = fully outside, 'none' = fully inside) */
  private uncoveredClip(x0: number, z0: number, x1: number, z1: number): Path2D | 'all' | 'none' {
    const unc = this.unc;
    if (!unc) return 'all';
    const c = unc.json.coverage;
    const p = new Path2D();
    let any = false, all = true;
    const i0 = Math.floor((x0 - c.x0) / c.cell), i1 = Math.floor((x1 - c.x0) / c.cell);
    const j0 = Math.floor((z0 - c.z0) / c.cell), j1 = Math.floor((z1 - c.z0) / c.cell);
    for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) {
      const cx = c.x0 + (i + 0.5) * c.cell, cz = c.z0 + (j + 0.5) * c.cell;
      if (unc.covered(cx, cz)) { all = false; continue; }
      any = true;
      p.rect(c.x0 + i * c.cell, c.z0 + j * c.cell, c.cell, c.cell);
    }
    return all ? 'all' : any ? p : 'none';
  }
}

/** polyline offset sideways by d meters (miter-free: fine for gentle street curves) */
function offsetLine(p: ArrayLike<number>, d: number): number[] | null {
  const n = p.length / 2;
  if (n < 2) return null;
  const out: number[] = [];
  for (let i = 0; i < n; i++) {
    const a = Math.max(0, i - 1), b = Math.min(n - 1, i + 1);
    const dx = p[b * 2] - p[a * 2], dz = p[b * 2 + 1] - p[a * 2 + 1];
    const l = Math.hypot(dx, dz) || 1;
    out.push(p[i * 2] - (dz / l) * d, p[i * 2 + 1] + (dx / l) * d);
  }
  return out;
}
