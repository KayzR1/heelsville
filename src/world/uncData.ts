/**
 * UNC-Chapel Hill Facilities GIS, baked by scripts/fetch-unc.ts:
 * surveyed sidewalks / steps / curbs / roads / lots with their real surface
 * material, walls and patios, fences, crosswalk and parking stripes, every
 * light pole, benches, and the campus tree inventory.
 */

/** polygon kinds (must match scripts/fetch-unc.ts) */
export const UK = {
  ROAD: 1, PARKING: 2, DRIVEWAY: 3, GUTTER: 4, CURB: 5, SIDEWALK: 6, RAMP: 7, STEPS: 8, BRIDGE: 9,
  RETAINING_WALL: 20, ORNAM_WALL: 21, PATIO: 22, DECK: 23, PAD: 24, HEADWALL: 25, FOUNTAIN: 26, RIPRAP: 27,
  SHED: 28, CANOPY: 29, ARBOR: 30, SHELTER: 31,
  FENCE: 40, GUARDRAIL: 41, CROSSWALK: 50, PARKING_LINE: 51, TRAIL: 52,
} as const;

/** surface codes */
export const US = { NONE: 0, CONCRETE: 1, BRICK: 2, ASPHALT: 3, STONE: 4, GRAVEL: 5, PERVIOUS: 6 } as const;

export interface UncPoly {
  kind: number;
  surf: number;
  /** rings as flat [x, z, x, z, ...]; first is the outer ring */
  rings: Float32Array[];
  box: [number, number, number, number];
}
export interface UncLine {
  kind: number;
  pts: Float32Array;
  box: [number, number, number, number];
}
/** [x, z, kind (0 broadleaf, 1 tall broadleaf, 2 pine, 3 conifer/evergreen, 4 magnolia, 5 ornamental), height m, canopy m, historic] */
export type UncTree = [number, number, number, number, number, number];

export interface UncJson {
  source: string;
  /** [x, z, style (1 lantern, 2 globe, 3 cobra head, 4 shoebox, 5 other, 6 athletics), mount height m, pole color, luminaires] */
  lights: [number, number, number, number, number, number][];
  benches: [number, number][];
  trees: UncTree[];
  floors: Record<string, number>;
  names: Record<string, string>;
  /** year built, by OSM building id */
  years: Record<string, number>;
  /** exact stadium footprints (flat x/z rings), by UNC name, e.g. Kenan's two grandstands */
  stadiums?: Record<string, number[][]>;
  coverage: { x0: number; z0: number; cell: number; nx: number; nz: number; bits: string };
}

export class UncData {
  readonly polys: UncPoly[] = [];
  readonly lines: UncLine[] = [];
  readonly json: UncJson;
  private readonly cov: Uint8Array;

  constructor(bin: ArrayBuffer, json: UncJson) {
    this.json = json;
    this.cov = Uint8Array.from(json.coverage.bits, (c) => (c === '1' ? 1 : 0));
    const dv = new DataView(bin);
    const magic = String.fromCharCode(dv.getUint8(0), dv.getUint8(1), dv.getUint8(2), dv.getUint8(3));
    if (magic !== 'UNC2') throw new Error(`unc.bin: unexpected format ${magic}`);
    const np = dv.getUint32(4, true), nl = dv.getUint32(8, true);
    let o = 12;
    const readPts = (n: number) => {
      const a = new Float32Array(n * 2);
      let x = 0, z = 0;
      for (let i = 0; i < n; i++) {
        x += dv.getInt16(o, true); z += dv.getInt16(o + 2, true); o += 4;
        a[i * 2] = x / 10; a[i * 2 + 1] = z / 10;
      }
      return a;
    };
    for (let i = 0; i < np; i++) {
      const kind = dv.getUint8(o), surf = dv.getUint8(o + 1), nr = dv.getUint8(o + 2);
      o += 3;
      const counts: number[] = [];
      for (let r = 0; r < nr; r++) { counts.push(dv.getUint16(o, true)); o += 2; }
      const rings = counts.map(readPts);
      this.polys.push({ kind, surf, rings, box: bbox(rings[0]) });
    }
    for (let i = 0; i < nl; i++) {
      const kind = dv.getUint8(o), n = dv.getUint16(o + 1, true);
      o += 3;
      const pts = readPts(n);
      this.lines.push({ kind, pts, box: bbox(pts) });
    }
  }

  /** true where UNC has surveyed the ground (its paths replace OSM's there) */
  covered(x: number, z: number): boolean {
    const c = this.json.coverage;
    const i = Math.floor((x - c.x0) / c.cell), j = Math.floor((z - c.z0) / c.cell);
    return i >= 0 && j >= 0 && i < c.nx && j < c.nz && this.cov[j * c.nx + i] === 1;
  }
}

export function bbox(p: ArrayLike<number>): [number, number, number, number] {
  let x0 = Infinity, z0 = Infinity, x1 = -Infinity, z1 = -Infinity;
  for (let i = 0; i < p.length; i += 2) {
    x0 = Math.min(x0, p[i]); x1 = Math.max(x1, p[i]);
    z0 = Math.min(z0, p[i + 1]); z1 = Math.max(z1, p[i + 1]);
  }
  return [x0, z0, x1, z1];
}

/** Uniform-grid bucket index over bounding boxes, for "what touches this tile". */
export class BoxIndex<T extends { box: [number, number, number, number] }> {
  private readonly cells = new Map<number, T[]>();
  private readonly order = new Map<T, number>();
  constructor(items: Iterable<T>, private readonly cell = 64) {
    for (const it of items) {
      this.order.set(it, this.order.size);
      const [x0, z0, x1, z1] = it.box;
      for (let j = Math.floor(z0 / cell); j <= Math.floor(z1 / cell); j++) {
        for (let i = Math.floor(x0 / cell); i <= Math.floor(x1 / cell); i++) {
          const k = key(i, j);
          let a = this.cells.get(k);
          if (!a) this.cells.set(k, (a = []));
          a.push(it);
        }
      }
    }
  }
  /** items whose boxes may touch the rect, each once, in their original order */
  query(x0: number, z0: number, x1: number, z1: number): T[] {
    const c = this.cell;
    const seen = new Set<T>();
    for (let j = Math.floor(z0 / c); j <= Math.floor(z1 / c); j++) {
      for (let i = Math.floor(x0 / c); i <= Math.floor(x1 / c); i++) {
        for (const it of this.cells.get(key(i, j)) ?? []) {
          const b = it.box;
          if (b[0] <= x1 && b[2] >= x0 && b[1] <= z1 && b[3] >= z0) seen.add(it);
        }
      }
    }
    return [...seen].sort((a, b) => this.order.get(a)! - this.order.get(b)!);
  }
}
const key = (i: number, j: number) => (i + 32768) * 65536 + (j + 32768);
