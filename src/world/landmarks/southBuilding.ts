import * as THREE from 'three';
import { GeoBuilder, block, box, colonnade, cupola, frameFor, pediment, simplePlan, toMesh, type LandmarkDef } from './parts';
import { PALETTE } from '../../game/config';

const WHITE = '#f3efe6';
const SLATE = '#4a4c52';
/** new unsealed copper roof and cupola (2026), still shiny reddish-brown */
const COPPER = '#a85a3c';

/** South Building: 3-story brick, hipped slate roof, pedimented portico facing the Old Well, bell cupola. */
export const southBuilding: LandmarkDef = {
  id: 'southBuilding',
  title: 'South Building',
  fact: 'Its cornerstone was laid in 1798 but it took until 1814 to finish. Today it houses the Chancellor’s office.',
  plan({ campus }, named) {
    if (!named?.fp) return null;
    const f = frameFor(named, campus.named.oldWell);
    return simplePlan(named, f, 30, (ctx) => {
      const g = ctx.terrain.meanUnder(named.fp!);
      const gb = new GeoBuilder();
      const H = 13.5;
      const top = block(gb, { hl: f.hl, hw: f.hw, y0: -1, h: H + 1, wall: PALETTE.brick, trim: WHITE, roof: 'hipped', roofColor: COPPER, roofRise: Math.min(5, f.hw * 0.55) });
      // front portico on local -z
      const pw = Math.min(14, f.hl * 1.1), z = -f.hw - 1.6;
      box(gb, 0, -1, z + 0.6, pw + 2, 1.5, 4.2, '#d8d2c6'); // stoop
      colonnade(gb, -pw / 2, z, pw / 2, z, 0.5, 4, H - 1.5, 0.42, WHITE);
      box(gb, 0, H - 1, z + 0.7, pw + 1.2, 1.1, 3.0, WHITE); // entablature
      pediment(gb, 0, H + 0.1, z + 0.7, pw + 1.4, 3.0, 3.2, WHITE);
      // second, flatter pediment on the back (Polk Place side) as engaged pilasters
      colonnade(gb, -pw / 2, f.hw + 0.35, pw / 2, f.hw + 0.35, 0.5, 4, H - 1.5, 0.3, WHITE);
      pediment(gb, 0, H - 0.4, f.hw + 0.45, pw + 0.8, 0.9, 2.6, WHITE);
      cupola(gb, 0, top + Math.min(5, f.hw * 0.55) - 1.4, 0, 1.5, 7, WHITE, COPPER);
      const obj = f.place(new THREE.Group().add(toMesh(gb, ctx, 'landmark:southBuilding')), g);
      return { object: obj, colliders: [{ poly: f.rect(-f.hl, -f.hw - 3.3, f.hl, f.hw), bottom: g - 1, top: g + top }] };
    });
  },
};

function dorm(id: 'oldEast' | 'oldWest', title: string, fact: string): LandmarkDef {
  return {
    id, title, fact,
    plan({ campus }, named) {
      if (!named?.fp) return null;
      // both dorms face McCorkle Place / the Old Well side
      const f = frameFor(named, campus.named.oldWell);
      return simplePlan(named, f, 26, (ctx) => {
        const g = ctx.terrain.meanUnder(named.fp!);
        const gb = new GeoBuilder();
        const rise = Math.min(4.5, f.hw * 0.6);
        const top = block(gb, { hl: f.hl, hw: f.hw, y0: -1, h: 15.5, wall: PALETTE.brickVariants[id === 'oldEast' ? 2 : 3], trim: WHITE, roof: 'hipped', roofColor: SLATE, roofRise: rise });
        // end chimneys
        for (const s of [-1, 1]) box(gb, s * (f.hl - 2.2), top - 1, 0, 1.6, rise + 3.2, 2.4, PALETTE.brickVariants[1]);
        // door surrounds on the long sides
        for (const s of [-1, 1]) {
          box(gb, 0, -1, s * (f.hw + 0.15), 3.2, 4.6, 0.35, WHITE);
          box(gb, 0, -1, s * (f.hw + 0.25), 1.7, 3.6, 0.2, '#2d3c35');
        }
        const obj = f.place(new THREE.Group().add(toMesh(gb, ctx, `landmark:${id}`)), g);
        return { object: obj, colliders: [{ poly: f.rect(-f.hl, -f.hw, f.hl, f.hw), bottom: g - 1, top: g + top }] };
      });
    },
  };
}

export const oldEast = dorm('oldEast', 'Old East',
  'The oldest public university building in the United States: its cornerstone was laid on October 12, 1793 (now University Day).');
export const oldWest = dorm('oldWest', 'Old West',
  'Built in 1823 as Old East’s twin across from it by the Old Well. Both are still residence halls today.');
