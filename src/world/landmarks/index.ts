import type { LandmarkDef } from './parts';
import { oldWell } from './oldWell';
import { southBuilding, oldEast, oldWest } from './southBuilding';
import { wilsonLibrary, bellTower, davisLibrary, planetarium } from './academic';
import { kenanStadium, smithCenter } from './athletics';
import { pit, daviePoplar, franklinStreet } from './campusLife';

/**
 * Every hand-modeled landmark. To add one: write a LandmarkDef (see parts.ts),
 * add an OSM name lookup in landmarkNames.ts if it replaces a mapped feature,
 * and list it here. The explorer quest counts this array.
 */
export const LANDMARKS: LandmarkDef[] = [
  oldWell, southBuilding, oldEast, oldWest, wilsonLibrary, bellTower,
  kenanStadium, smithCenter, pit, davisLibrary, planetarium, daviePoplar, franklinStreet,
];

export type { LandmarkDef, LandmarkPlan, LandmarkBuilt, Collider } from './parts';
