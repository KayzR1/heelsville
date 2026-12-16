/**
 * Real terrain: AWS "Terrarium" elevation tiles (public, mostly USGS 3DEP in the US).
 * Samples a regular grid in local meters and writes public/data/terrain.bin
 * (Uint16 little-endian, decimeters above `min`, row-major from north-west).
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { PNG } from 'pngjs';
import type { TerrainMeta } from '../src/world/campusTypes.ts';

const Z = 15;
const TILE_URL = (x: number, y: number) => `https://s3.amazonaws.com/elevation-tiles-prod/terrarium/${Z}/${x}/${y}.png`;

const lon2tx = (lon: number) => ((lon + 180) / 360) * 2 ** Z;
const lat2ty = (lat: number) => {
  const r = (lat * Math.PI) / 180;
  return ((1 - Math.log(Math.tan(r) + 1 / Math.cos(r)) / Math.PI) / 2) * 2 ** Z;
};

async function getTile(cacheDir: string, x: number, y: number): Promise<PNG> {
  const file = join(cacheDir, `t${Z}_${x}_${y}.png`);
  if (!existsSync(file)) {
    for (let attempt = 1; ; attempt++) {
      try {
        const res = await fetch(TILE_URL(x, y), { signal: AbortSignal.timeout(60_000) });
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        writeFileSync(file, Buffer.from(await res.arrayBuffer()));
        break;
      } catch (e) {
        if (attempt >= 4) throw e;
        await new Promise((r) => setTimeout(r, 1000 * attempt));
      }
    }
  }
  return PNG.sync.read(readFileSync(file));
}

export async function buildTerrain(opts: {
  cacheDir: string;
  outFile: string;
  bbox: { s: number; w: number; n: number; e: number };
  /** local meters -> lat/lon */
  unproject: (x: number, z: number) => [number, number];
  xmin: number; zmin: number; xmax: number; zmax: number;
  res: number;
}): Promise<TerrainMeta> {
  mkdirSync(opts.cacheDir, { recursive: true });
  const tiles = new Map<string, PNG>();
  const tx0 = Math.floor(lon2tx(opts.bbox.w)) - 1, tx1 = Math.floor(lon2tx(opts.bbox.e)) + 1;
  const ty0 = Math.floor(lat2ty(opts.bbox.n)) - 1, ty1 = Math.floor(lat2ty(opts.bbox.s)) + 1;
  for (let x = tx0; x <= tx1; x++) for (let y = ty0; y <= ty1; y++) tiles.set(`${x}/${y}`, await getTile(opts.cacheDir, x, y));

  const px = (gx: number, gy: number): number => {
    const tx = Math.floor(gx / 256), ty = Math.floor(gy / 256);
    const png = tiles.get(`${tx}/${ty}`)!;
    const i = ((gy - ty * 256) * 256 + (gx - tx * 256)) * 4;
    return png.data[i] * 256 + png.data[i + 1] + png.data[i + 2] / 256 - 32768;
  };
  const sample = (lat: number, lon: number) => {
    // bilinear in global pixel space
    const fx = lon2tx(lon) * 256 - 0.5, fy = lat2ty(lat) * 256 - 0.5;
    const x0 = Math.floor(fx), y0 = Math.floor(fy), ax = fx - x0, ay = fy - y0;
    return (px(x0, y0) * (1 - ax) + px(x0 + 1, y0) * ax) * (1 - ay) + (px(x0, y0 + 1) * (1 - ax) + px(x0 + 1, y0 + 1) * ax) * ay;
  };

  const nx = Math.ceil((opts.xmax - opts.xmin) / opts.res) + 1;
  const nz = Math.ceil((opts.zmax - opts.zmin) / opts.res) + 1;
  const h = new Float32Array(nx * nz);
  let min = Infinity, max = -Infinity;
  for (let j = 0; j < nz; j++) for (let i = 0; i < nx; i++) {
    const [lat, lon] = opts.unproject(opts.xmin + i * opts.res, opts.zmin + j * opts.res);
    const v = sample(lat, lon);
    h[j * nx + i] = v;
    if (v < min) min = v;
    if (v > max) max = v;
  }
  // light 3x3 blur to remove tile/quantization stair-steps (source is ~10 m anyway)
  const sm = new Float32Array(h.length);
  for (let j = 0; j < nz; j++) for (let i = 0; i < nx; i++) {
    let s = 0, c = 0;
    for (let dj = -1; dj <= 1; dj++) for (let di = -1; di <= 1; di++) {
      const ii = i + di, jj = j + dj;
      if (ii < 0 || jj < 0 || ii >= nx || jj >= nz) continue;
      const w = di === 0 && dj === 0 ? 4 : di === 0 || dj === 0 ? 2 : 1;
      s += h[jj * nx + ii] * w; c += w;
    }
    sm[j * nx + i] = s / c;
  }
  const u16 = new Uint16Array(nx * nz);
  for (let k = 0; k < u16.length; k++) u16[k] = Math.round((sm[k] - min) * 10);
  writeFileSync(opts.outFile, Buffer.from(u16.buffer));
  return { file: 'terrain.bin', nx, nz, x0: opts.xmin, z0: opts.zmin, res: opts.res, min: Math.round(min * 10) / 10, max: Math.round(max * 10) / 10 };
}
