/**
 * Rendering switches for tracking down GPU-specific artifacts: add them to the
 * URL, e.g. ?nobump&noao. Each turns one effect off so a problem can be pinned
 * on a machine we can't test on. Active switches are listed on screen.
 */
const q = new URLSearchParams(location.search);
const on = (k: string) => q.has(k);

export const dbg = {
  /** no ambient occlusion */
  noao: on('noao'),
  /** no post chain at all (no AO, bloom, grade, grain): direct render */
  nopost: on('nopost'),
  /** no film grain */
  nograin: on('nograin'),
  /** no fine bump detail on any surface */
  nobump: on('nobump'),
  /** no procedural weathering at all (bump, grime, roughness variation) */
  noweather: on('noweather'),
  /** no close-up ground patterns (grass blades, brick coursing, joints) */
  nodetail: on('nodetail'),
  /** no sun shadows */
  noshadow: on('noshadow'),
  /** plain distance fog instead of height fog */
  nofog: on('nofog'),
};

export const activeDebugFlags = Object.entries(dbg).filter(([, v]) => v).map(([k]) => k);
