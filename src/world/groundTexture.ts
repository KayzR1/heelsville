import * as THREE from 'three';
import type { Campus, Flat } from './campusTypes';
import type { Terrain } from './terrain';
import { PALETTE } from '../game/config';

/**
 * Paints lawns, paths, roads, plazas and soft building contact shadows into one
 * canvas texture that is draped over the terrain mesh. One draw call, no
 * z-fighting, and it follows the real hills perfectly.
 */
export function paintGroundTexture(campus: Campus, terrain: Terrain, size: number, maxAniso: number): THREE.CanvasTexture {
  const cv = document.createElement('canvas');
  cv.width = cv.height = size;
  const ctx = cv.getContext('2d')!;
  const sx = size / terrain.width, sz = size / terrain.depth;
  const tx = (x: number) => (x - terrain.x0) * sx;
  const tz = (z: number) => (z - terrain.z0) * sz;

  const path = (p: Flat, close: boolean) => {
    ctx.moveTo(tx(p[0]), tz(p[1]));
    for (let i = 2; i < p.length; i += 2) ctx.lineTo(tx(p[i]), tz(p[i + 1]));
    if (close) ctx.closePath();
  };
  const fillPoly = (p: Flat, holes: Flat[] | undefined, color: string) => {
    ctx.beginPath();
    path(p, true);
    holes?.forEach((h) => path(h, true));
    ctx.fillStyle = color;
    ctx.fill('evenodd');
  };

  // base: mown grass with subtle mottling
  ctx.fillStyle = PALETTE.groundBase;
  ctx.fillRect(0, 0, size, size);
  const rnd = mulberry32(7);
  for (let i = 0; i < size * 1.5; i++) {
    ctx.fillStyle = rnd() < 0.5 ? 'rgba(255,240,180,0.05)' : 'rgba(40,70,20,0.06)';
    const r = (8 + rnd() * 40) * (size / 2048);
    ctx.beginPath();
    ctx.arc(rnd() * size, rnd() * size, r, 0, Math.PI * 2);
    ctx.fill();
  }

  const order: Campus['areas'][number]['k'][] = ['wood', 'park', 'grass', 'pitch', 'track', 'water', 'parking', 'asphalt', 'plaza'];
  for (const k of order) for (const a of campus.areas) if (a.k === k) fillPoly(a.p, a.holes, PALETTE.area[k]);

  // roads: dark edge pass then fill pass, big to small
  const px = (m: number) => Math.max(1, m * sx);
  const roadOrder = ['major', 'minor', 'service'] as const;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  for (const pass of [0, 1]) {
    for (const c of roadOrder) for (const r of campus.roads) {
      if (r.c !== c || r.br) continue;
      ctx.beginPath();
      path(r.p, false);
      ctx.strokeStyle = pass === 0 ? PALETTE.roadEdge : PALETTE.road[c];
      ctx.lineWidth = px(r.w + (pass === 0 ? 0.6 : 0));
      ctx.stroke();
    }
  }
  // brick walkways + steps
  for (const pass of [0, 1]) {
    for (const r of campus.roads) {
      if ((r.c !== 'foot' && r.c !== 'steps') || r.x || r.br) continue;
      ctx.beginPath();
      path(r.p, false);
      ctx.strokeStyle = pass === 0 ? PALETTE.footEdge : r.c === 'steps' ? PALETTE.steps : PALETTE.foot;
      ctx.lineWidth = px(r.w + (pass === 0 ? 0.8 : 0));
      ctx.stroke();
    }
  }

  // zebra crosswalks
  ctx.save();
  ctx.lineCap = 'butt';
  for (const r of campus.roads) {
    if (!r.x) continue;
    ctx.beginPath();
    path(r.p, false);
    ctx.strokeStyle = PALETTE.road.minor;
    ctx.lineWidth = px(r.w);
    ctx.stroke();
    ctx.setLineDash([px(0.5), px(0.6)]);
    ctx.strokeStyle = 'rgba(240,236,226,0.9)';
    ctx.lineWidth = px(r.w * 0.9);
    ctx.stroke();
    ctx.setLineDash([]);
  }
  ctx.restore();

  // soft contact shadows around buildings (cheap ambient occlusion)
  ctx.save();
  ctx.shadowColor = 'rgba(30,20,10,0.45)';
  ctx.shadowBlur = Math.max(2, 1.5 * sx);
  ctx.fillStyle = 'rgba(60,45,30,0.5)';
  for (const b of campus.buildings) {
    if (b.open) continue;
    ctx.beginPath();
    path(b.p, true);
    ctx.fill();
  }
  ctx.restore();

  const tex = new THREE.CanvasTexture(cv);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = maxAniso;
  tex.generateMipmaps = true;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  return tex;
}

export function mulberry32(seed: number) {
  return () => {
    seed |= 0; seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
