import type { Campus } from './campusTypes';

export interface LoadedCampus {
  campus: Campus;
  terrain: Uint16Array | null;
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
const EXPECTED_BYTES = 900_000 + 340_000;

export async function loadCampus(base: string, onProgress: (f: number) => void): Promise<LoadedCampus> {
  let a = 0, b = 0;
  const report = () => onProgress(Math.min(0.99, (a + b) / EXPECTED_BYTES));
  const campusBuf = await fetchWithProgress(`${base}data/campus.json`, (n) => { a = n; report(); });
  const campus = JSON.parse(new TextDecoder().decode(campusBuf)) as Campus;
  let terrain: Uint16Array | null = null;
  if (campus.meta.terrain) {
    const buf = await fetchWithProgress(`${base}data/${campus.meta.terrain.file}`, (n) => { b = n; report(); });
    terrain = new Uint16Array(buf);
  }
  onProgress(1);
  return { campus, terrain };
}
