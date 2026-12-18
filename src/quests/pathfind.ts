import type { Campus } from '../world/campusTypes';

/**
 * Shortest walk over the mapped paths and streets (A*). Vertices of different
 * ways that sit within ~1.5 m are merged, so junctions connect even after the
 * data's simplification. Returns null if the two ends aren't connected.
 */
export function findRoute(campus: Campus, from: [number, number], to: [number, number]): [number, number][] | null {
  const CELL = 1.5;
  const key = (x: number, z: number) => `${Math.round(x / CELL)},${Math.round(z / CELL)}`;
  const ids = new Map<string, number>();
  const xs: number[] = [], zs: number[] = [], adj: number[][] = [];
  const node = (x: number, z: number) => {
    const k = key(x, z);
    let id = ids.get(k);
    if (id === undefined) { id = xs.length; ids.set(k, id); xs.push(x); zs.push(z); adj.push([]); }
    return id;
  };
  for (const r of campus.roads) {
    let prev = -1;
    for (let i = 0; i < r.p.length; i += 2) {
      const id = node(r.p[i], r.p[i + 1]);
      if (prev >= 0 && prev !== id) { adj[prev].push(id); adj[id].push(prev); }
      prev = id;
    }
  }
  const nearest = (x: number, z: number) => {
    let b = -1, bd = Infinity;
    for (let i = 0; i < xs.length; i++) { const d = (xs[i] - x) ** 2 + (zs[i] - z) ** 2; if (d < bd && adj[i].length) { bd = d; b = i; } }
    return b;
  };
  const a = nearest(from[0], from[1]), b = nearest(to[0], to[1]);
  if (a < 0 || b < 0) return null;
  // A* with a binary heap
  const n = xs.length, gs = new Float64Array(n).fill(Infinity), came = new Int32Array(n).fill(-1), closed = new Uint8Array(n);
  const h = (i: number) => Math.hypot(xs[i] - xs[b], zs[i] - zs[b]);
  const heap: [number, number][] = [];
  const push = (f: number, i: number) => {
    heap.push([f, i]);
    let c = heap.length - 1;
    while (c > 0) { const p = (c - 1) >> 1; if (heap[p][0] <= heap[c][0]) break; [heap[p], heap[c]] = [heap[c], heap[p]]; c = p; }
  };
  const pop = () => {
    const top = heap[0], last = heap.pop()!;
    if (heap.length) {
      heap[0] = last;
      let c = 0;
      for (;;) {
        const l = c * 2 + 1, r = l + 1;
        let m = c;
        if (l < heap.length && heap[l][0] < heap[m][0]) m = l;
        if (r < heap.length && heap[r][0] < heap[m][0]) m = r;
        if (m === c) break;
        [heap[m], heap[c]] = [heap[c], heap[m]]; c = m;
      }
    }
    return top;
  };
  gs[a] = 0; push(h(a), a);
  while (heap.length) {
    const [, i] = pop();
    if (closed[i]) continue;
    if (i === b) break;
    closed[i] = 1;
    for (const j of adj[i]) {
      const g = gs[i] + Math.hypot(xs[j] - xs[i], zs[j] - zs[i]);
      if (g < gs[j]) { gs[j] = g; came[j] = i; push(g + h(j), j); }
    }
  }
  if (b !== a && came[b] < 0) return null;
  const out: [number, number][] = [];
  for (let i = b; i >= 0; i = came[i]) out.push([xs[i], zs[i]]);
  out.reverse();
  return [from, ...out, to];
}
