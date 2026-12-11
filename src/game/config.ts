/** Global look & tuning. Keep colors here so the whole game stays consistent. */

export const CAROLINA_BLUE = '#7BAFD4';

/**
 * UNC branding toggle (interlocking "NC" at midfield, Rameses-style ram with
 * Carolina-blue horns, end-zone lettering). Personal project: on by default.
 * Set to false before sharing publicly if you want to avoid trademarked marks.
 */
export const BRANDING = true;

export const PALETTE = {
  groundBase: '#86a85a',
  area: {
    grass: '#7db04c',
    park: '#78aa4a',
    pitch: '#6aaa44',
    track: '#b0573e',
    wood: '#5b8a3e',
    water: '#5f9fc4',
    parking: '#8e8d88',
    plaza: '#b4664c',
  },
  road: { major: '#4d4d52', minor: '#58585c', service: '#68686a' },
  roadEdge: '#c9c2b2',
  foot: '#b96a4f', // Chapel Hill brick walks
  footEdge: '#94523d',
  steps: '#cdb79c',
  brick: '#a5503c',
  brickVariants: ['#a5503c', '#9c4a37', '#ae5a42', '#b0644a', '#94463a', '#a95a40'],
  trim: '#efe6d6',
  roof: '#6f6a66',
  white: '#f4f1ea',
  skyTop: '#6f9fd0',
  skyHorizon: '#f3c99a',
  fog: '#e9c9a4',
  sun: '#ffd7a0',
};
