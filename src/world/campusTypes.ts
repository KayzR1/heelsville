/**
 * Shape of public/data/campus.json. Coordinates are local meters around
 * meta.origin: +x = east, +z = south (so north is -z, matching Three.js
 * "forward"). Point lists are flat arrays [x0, z0, x1, z1, ...] rounded to 0.1 m.
 */
export type Flat = number[];

export interface CampusBuilding {
  id: string; // "way/123" | "relation/456"
  n?: string; // name
  h: number; // roof height (m)
  mh?: number; // min_height (m)
  hs: 't' | 'l' | 'c' | 'o' | 'd'; // height source: OSM height | OSM levels | curated stories | Overture | type/size default
  p: Flat; // outer ring, CCW, not closed
  holes?: Flat[];
  t?: string; // OSM building=* value when not "yes"
  col?: string; // building:colour
  rcol?: string; // roof:colour
  roof?: string; // roof:shape when not flat
  /** roof added on top of the given height (inferred from UNC's year-built records, not OSM) */
  roofAbove?: 1;
  open?: 1; // open-sided structure: roof on posts (canopy, shelter, Old Well)
}

export interface CampusPoi {
  n: string; // name
  k: string; // "shop:books" | "restaurant" | ...
  x: number;
  z: number;
  st?: string; // addr:street
}

export type RoadClass = 'foot' | 'steps' | 'service' | 'minor' | 'major';
export interface CampusRoad {
  c: RoadClass;
  w: number; // width (m)
  n?: string;
  br?: 1; // bridge
  x?: 1; // crossing (zebra)
  p: Flat; // polyline
}

export type AreaKind = 'grass' | 'park' | 'pitch' | 'wood' | 'water' | 'parking' | 'plaza' | 'track' | 'asphalt';
export interface CampusArea {
  k: AreaKind;
  p: Flat;
  holes?: Flat[];
}

export interface NamedFeature {
  name: string;
  osm: string;
  x: number;
  z: number;
  /** footprint if the match is an area/building */
  fp?: Flat;
  h?: number;
  /** how it was resolved: direct name match or a documented derivation */
  how: 'name' | 'derived';
  note?: string;
}

export interface Campus {
  meta: {
    origin: { lat: number; lon: number };
    bbox: { s: number; w: number; n: number; e: number };
    size: { w: number; h: number }; // meters
    source: string;
    generated: string;
    attribution: string;
    terrain?: TerrainMeta;
  };
  buildings: CampusBuilding[];
  roads: CampusRoad[];
  areas: CampusArea[];
  trees: Flat;
  pois: CampusPoi[];
  named: Record<string, NamedFeature>;
  places: Record<string, { x: number; z: number; note?: string }>;
}

/** Heightfield in public/data/terrain.bin: Uint16 LE decimeters above `min`, row-major, row 0 = z0 (north). */
export interface TerrainMeta {
  file: string;
  nx: number;
  nz: number;
  x0: number;
  z0: number;
  res: number; // meters between samples
  min: number; // meters above sea level of value 0
  max: number;
}
