/**
 * Render-wide shared state: one time uniform that every animated shader
 * (wind, flicker, dust) reads, and the quality tier chosen at boot.
 */
import * as THREE from 'three';

export const shared = {
  uTime: { value: 0 },
  /** 'high' = desktop (post-processing, bump detail); 'low' = phones */
  tier: 'high' as 'high' | 'low',
  /**
   * Ground height field for contact shading: every weathered material darkens
   * its sides near the ground (see surface.ts). Filled in by World.
   * box = (x0, z0, 1/width, 1/depth), info = (nx, nz, min height, 0)
   */
  uGroundH: { value: null as THREE.Texture | null },
  uGroundBox: { value: new THREE.Vector4(0, 0, 1, 1) },
  uGroundInfo: { value: new THREE.Vector4(2, 2, 0, 0) },
};
