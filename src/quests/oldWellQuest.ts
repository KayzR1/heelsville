import * as THREE from 'three';
import type { Quest, QuestSystem } from './QuestSystem';
import { slurp } from '../audio/sfx';
import { confetti } from '../ui/Confetti';
import { BURST } from '../fx/Bursts';

/** Drink from the Old Well: by campus legend, a sip on the first day of classes means straight A's. */
export class OldWellQuest implements Quest {
  readonly id = 'oldWell';
  readonly title = 'Drink from the Old Well';
  constructor(private readonly qs: QuestSystem) {
    const g = qs.game, well = g.world.landmarks.get('oldWell');
    if (!well?.built.interact) return;
    const spot = well.built.interact.clone(), c = well.plan.anchor;
    qs.interactables.push({
      pos: spot, radius: 3.2, label: 'Drink from the Old Well',
      enabled: () => true,
      onInteract: () => this.play(spot.x, spot.z, Math.atan2(-(c.x - spot.x), -(c.z - spot.z))),
    });
  }

  detail() { return this.qs.game.save.isDone(this.id) ? 'A 4.0, secured.' : 'Take a sip at the fountain.'; }

  private play(x: number, z: number, yaw: number) {
    const g = this.qs.game, ch = g.walk.character;
    g.locked = true;
    g.teleport(x, z, yaw);
    g.rig.yaw = yaw + 1.1; g.rig.pitch = 0.18; g.rig.distance = 4.2;
    let sipped = false;
    this.qs.run(
      this.qs.wait(0.5, (t) => { ch.drink = t; }),
      this.qs.wait(1.6, (t) => {
        if (t > 0.1 && !sipped) {
          sipped = true;
          slurp(g.audio);
          // water splashing in the basin
          const w = g.world.landmarks.get('oldWell')!.plan.anchor, y = g.walk.position.y;
          for (let k = 0; k < 3; k++) setTimeout(() => g.bursts.emit(new THREE.Vector3(w.x, y + 1.0, w.z), 14, BURST.splash), k * 260);
        }
      }),
      this.qs.wait(0.5, (t) => { ch.drink = 1 - t; }),
      this.qs.once(() => {
        ch.drink = 0;
        g.locked = false;
        const first = this.qs.complete(this.id, this.title);
        g.hud.toast(`4.0 secured<small>${first ? 'The Old Well never lies.' : 'Still a 4.0. Stay hydrated.'}</small>`, 3600, 'big');
        confetti(document.body);
      }),
    );
  }
}
