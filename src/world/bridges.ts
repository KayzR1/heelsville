import * as THREE from 'three';
import type { Campus } from './campusTypes';
import type { Terrain } from './terrain';
import { GeoBuilder } from './geoBuilder';

/** A walkable bridge deck: polyline with deck heights, and its width. */
export interface BridgeDeck {
  pts: THREE.Vector3[];
  w: number;
}

const unit = new THREE.BoxGeometry(1, 1, 1);
const DECK = { foot: '#b8b0a3', steps: '#b8b0a3', service: '#8f8a83' } as Record<string, string>;

/**
 * OSM bridge ways become raised decks: heights run straight between the
 * ground at each end (never dipping into the terrain), with railings and
 * piers where the deck is well above the ground.
 */
export function buildBridges(campus: Campus, terrain: Terrain, material: THREE.Material, shadows: boolean) {
  const gb = new GeoBuilder();
  const decks: BridgeDeck[] = [];
  const m = new THREE.Matrix4();
  const X = new THREE.Vector3(), Y = new THREE.Vector3(), Z = new THREE.Vector3(), C = new THREE.Vector3();
  /** box spanning a → b (centers), `w` wide (horizontal), `h` thick, its top at the a–b line */
  const beam = (a: THREE.Vector3, b: THREE.Vector3, w: number, h: number, color: string, side = 0) => {
    X.subVectors(b, a);
    Z.set(-X.z, 0, X.x).normalize();
    Y.set(0, 1, 0);
    C.addVectors(a, b).multiplyScalar(0.5).addScaledVector(Z, side).addScaledVector(Y, -h / 2);
    m.makeBasis(X, Y.clone().multiplyScalar(h), Z.clone().multiplyScalar(w)).setPosition(C);
    gb.add(unit, m, color);
  };

  for (const r of campus.roads) {
    if (!r.br || r.p.length < 4) continue;
    const n = r.p.length / 2;
    const dist = [0];
    for (let i = 1; i < n; i++) dist.push(dist[i - 1] + Math.hypot(r.p[i * 2] - r.p[i * 2 - 2], r.p[i * 2 + 1] - r.p[i * 2 - 1]));
    const L = dist[n - 1];
    if (L < 1) continue;
    const h0 = terrain.heightAt(r.p[0], r.p[1]) + 0.12, h1 = terrain.heightAt(r.p[n * 2 - 2], r.p[n * 2 - 1]) + 0.12;
    // densify long segments so the deck can clear bumps under it
    const pts: THREE.Vector3[] = [];
    for (let i = 0; i < n; i++) {
      const ax = r.p[i * 2], az = r.p[i * 2 + 1];
      const steps = i < n - 1 ? Math.max(1, Math.ceil((dist[i + 1] - dist[i]) / 6)) : 1;
      for (let s = 0; s < steps; s++) {
        if (i === n - 1 && s > 0) break;
        const t = s / steps;
        const x = i < n - 1 ? ax + (r.p[i * 2 + 2] - ax) * t : ax, z = i < n - 1 ? az + (r.p[i * 2 + 3] - az) * t : az;
        const d = dist[i] + (i < n - 1 ? (dist[i + 1] - dist[i]) * t : 0);
        const y = Math.max(h0 + ((h1 - h0) * d) / L, terrain.heightAt(x, z) + 0.25);
        pts.push(new THREE.Vector3(x, y, z));
      }
    }
    const w = Math.max(2.2, r.w + 0.6);
    decks.push({ pts, w });
    const color = DECK[r.c] ?? DECK.foot;
    for (let i = 1; i < pts.length; i++) {
      const a = pts[i - 1], b = pts[i];
      beam(a, b, w, 0.45, color);
      // top and middle rails along each side
      for (const s of [-1, 1]) {
        const ra = a.clone().setY(a.y + 1.05), rb = b.clone().setY(b.y + 1.05);
        beam(ra, rb, 0.09, 0.09, '#5b5853', s * (w / 2 - 0.05));
        beam(a.clone().setY(a.y + 0.55), b.clone().setY(b.y + 0.55), 0.05, 0.05, '#5b5853', s * (w / 2 - 0.05));
      }
    }
    // posts at each vertex on both sides, piers where it is high
    for (let i = 0; i < pts.length; i++) {
      const p = pts[i];
      const prev = pts[Math.max(0, i - 1)], next = pts[Math.min(pts.length - 1, i + 1)];
      Z.set(-(next.z - prev.z), 0, next.x - prev.x).normalize();
      for (const s of [-1, 1]) {
        m.makeScale(0.1, 1.05, 0.1).setPosition(p.x + Z.x * s * (w / 2 - 0.05), p.y + 0.525, p.z + Z.z * s * (w / 2 - 0.05));
        gb.add(unit, m, '#5b5853');
      }
      const g = terrain.heightAt(p.x, p.z);
      if (p.y - g > 1.8 && i > 0 && i < pts.length - 1 && i % 2 === 0) {
        const hgt = p.y - 0.45 - g + 0.5;
        m.makeScale(0.7, hgt, Math.min(w * 0.6, 2)).setPosition(p.x, g - 0.5 + hgt / 2, p.z);
        gb.add(unit, m, '#a39d94');
      }
    }
  }
  const mesh = new THREE.Mesh(gb.geometry(), material);
  mesh.name = 'bridges';
  mesh.castShadow = shadows;
  mesh.receiveShadow = shadows;
  return { mesh, decks };
}
