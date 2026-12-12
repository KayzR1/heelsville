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
    asphalt: '#58585c',
  },
  road: { major: '#4d4d52', minor: '#58585c', service: '#68686a' },
  roadEdge: '#9d978c', // curb
  foot: '#b96a4f', // Chapel Hill brick walks
  footEdge: '#94523d',
  steps: '#cdb79c',
  brick: '#a5503c',
  brickVariants: ['#a5503c', '#9c4a37', '#ae5a42', '#b0644a', '#94463a', '#a95a40'],
  siding: ['#f1ece1', '#e8dcc2', '#d9d4c7', '#c9d3d6', '#efe3b8', '#b9c4b0', '#e5d5c3', '#f4efe6'],
  stucco: ['#d8c7a8', '#cdbb9b', '#e2d6bf', '#c9b593'],
  shingles: ['#4e4f55', '#5b5550', '#6a4a3e', '#3f4448', '#5e5a52'],
  concrete: '#bdb7ad',
  trim: '#efe6d6',
  roof: '#6f6a66',
  roofDark: '#55514d',
  white: '#f4f1ea',
  skyTop: '#4f86c6',
  skyMid: '#9cc0e0',
  skyHorizon: '#f6cf9e',
  fog: '#e8d2b4',
  sun: '#ffd49a',
  /** golden hour: low sun in the west-southwest (direction the light comes FROM) */
  sunDir: [-0.78, 0.26, 0.42] as [number, number, number],
  treeLeaf: ['#4f7a34', '#5a8a3a', '#6a9440', '#466f30', '#73993f', '#5f8a2f'],
  treePine: ['#36582e', '#3e6334', '#2f4f2a'],
  trunk: '#7a5d42',
  skirt: '#4d6e36',
};
