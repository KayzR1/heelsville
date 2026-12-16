/**
 * How each landmark is found in OpenStreetMap data. Shared by the fetch
 * script (to build the `named` index in campus.json) and the game.
 *
 * Patterns are case-insensitive regexes matched against the OSM `name` tag
 * (and `alt_name` / `official_name`). Never hardcode coordinates here.
 */
export interface LandmarkLookup {
  id: string;
  /** Regex sources, tried in order; the first pattern with a match wins. */
  patterns: string[];
  /** Prefer elements with these tags when several match. */
  prefer?: 'building' | 'node';
}

export const LANDMARK_LOOKUPS: LandmarkLookup[] = [
  { id: 'oldWell', patterns: ['^Old Well$'] },
  { id: 'southBuilding', patterns: ['^South Building$'], prefer: 'building' },
  { id: 'oldEast', patterns: ['^Old East'], prefer: 'building' },
  { id: 'oldWest', patterns: ['^Old West'], prefer: 'building' },
  { id: 'wilsonLibrary', patterns: ['Wilson (Special Collections )?Library'], prefer: 'building' },
  { id: 'bellTower', patterns: ['Morehead.Patterson Bell Tower', 'Bell Tower'] },
  { id: 'kenanStadium', patterns: ['Kenan (Memorial )?Stadium'] },
  { id: 'smithCenter', patterns: ['Smith Center'], prefer: 'building' },
  { id: 'pit', patterns: ['^The Pit$', '^Pit$'] },
  { id: 'davisLibrary', patterns: ['Davis Library'], prefer: 'building' },
  { id: 'planetarium', patterns: ['Morehead Planetarium'], prefer: 'building' },
  { id: 'daviePoplar', patterns: ['^Davie Poplar$', 'Davie Poplar'] },
];
