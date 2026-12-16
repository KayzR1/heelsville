import type { Campus } from './campusTypes';
import { UncData, type UncJson } from './uncData';

export interface LoadedCampus {
  campus: Campus;
  terrain: Uint16Array | null;
  /** UNC Facilities GIS survey (null if not baked: the game falls back to OSM only) */
  unc: UncData | null;
}

/** Fetch with byte-level progress (falls back gracefully when Content-Length is missing, e.g. gzip). */
async function fetchWithProgress(url: string, onBytes: (n: number) => void): Promise<ArrayBuffer> {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`Failed to load ${url}: HTTP ${res.status}`);
  if (!res.body) {
    const buf = await res.arrayBuffer();
    onBytes(buf.byteLength);
    return buf;
  }
  const reader = res.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    chunks.push(value);
    total += value.byteLength;
    onBytes(total);
  }
  const out = new Uint8Array(total);
  let o = 0;
  for (const c of chunks) { out.set(c, o); o += c.byteLength; }
  return out.buffer;
}

/** Expected uncompressed sizes, only used to scale the progress bar. */
const EXPECTED_BYTES = 900_000 + 340_000 + 1_500_000 + 230_000;

export async function loadCampus(base: string, onProgress: (f: number) => void): Promise<LoadedCampus> {
  let a = 0, b = 0, c = 0, d = 0;
  const report = () => onProgress(Math.min(0.99, (a + b + c + d) / EXPECTED_BYTES));
  const uncP = Promise.all([
    fetchWithProgress(`${base}data/unc.bin`, (n) => { c = n; report(); }),
    fetchWithProgress(`${base}data/unc.json`, (n) => { d = n; report(); }),
  ]).then(([bin, json]) => new UncData(bin, JSON.parse(new TextDecoder().decode(json)) as UncJson))
    .catch((e) => { console.warn('[heelsville] UNC survey data unavailable, using OSM only', e); return null; });
  const campusBuf = await fetchWithProgress(`${base}data/campus.json`, (n) => { a = n; report(); });
  const campus = JSON.parse(new TextDecoder().decode(campusBuf)) as Campus;
  let terrain: Uint16Array | null = null;
  if (campus.meta.terrain) {
    const buf = await fetchWithProgress(`${base}data/${campus.meta.terrain.file}`, (n) => { b = n; report(); });
    terrain = new Uint16Array(buf);
  }
  const unc = await uncP;
  onProgress(1);
  return { campus, terrain, unc };
}
