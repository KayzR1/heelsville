/**
 * Render-wide shared state: one time uniform that every animated shader
 * (wind, flicker, dust) reads, and the quality tier chosen at boot.
 */
export const shared = {
  uTime: { value: 0 },
  /** 'high' = desktop (post-processing, bump detail); 'low' = phones */
  tier: 'high' as 'high' | 'low',
};
