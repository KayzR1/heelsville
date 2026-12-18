import type { Quest, QuestSystem } from './QuestSystem';
import { chime } from '../audio/sfx';
import { confetti } from '../ui/Confetti';

/** Landmark explorer: find all the hand-modeled landmarks; each shows a name card with a fact. */
export class ExplorerQuest implements Quest {
  readonly id = 'explorer';
  readonly title = 'Landmark explorer';
  private readonly spots: { id: string; title: string; fact: string; x: number; z: number; r: number; also?: { x: number; z: number; r: number } }[] = [];
  private acc = 0;

  constructor(private readonly qs: QuestSystem) {
    const fc = qs.game.world.campus.places.franklinColumbia;
    for (const [id, l] of qs.game.world.landmarks) {
      const a = l.plan.anchor, it = l.built.interact;
      // big buildings count from their entrance; small ones from close by
      const r = Math.max(16, Math.min(90, l.plan.radius * 0.7), it ? Math.hypot(it.x - a.x, it.z - a.z) + 10 : 0);
      this.spots.push({ id, title: l.def.title, fact: l.def.fact, x: a.x, z: a.z, r, also: id === 'franklinStreet' && fc ? { x: fc.x, z: fc.z, r: 35 } : undefined });
    }
    this.updateCounter();
  }

  get total() { return this.spots.length; }
  get found() { return this.spots.filter((s) => this.qs.game.save.hasFound(s.id)).length; }
  /** landmark list for the map */
  get landmarks() { return this.spots; }

  detail() { return `${this.found}/${this.total} found. Walk or fly up to each one.`; }

  private updateCounter() { this.qs.game.hud.setCounter(this.found, this.total); }

  update(dt: number) {
    this.acc += dt;
    if (this.acc < 0.25) return;
    this.acc = 0;
    const g = this.qs.game, p = g.mode.position, save = g.save;
    if (g.locked && !this.qs.busy) return; // title screen / map open
    for (const s of this.spots) {
      if (save.hasFound(s.id)) continue;
      const near = Math.hypot(s.x - p.x, s.z - p.z) <= s.r || (s.also && Math.hypot(s.also.x - p.x, s.also.z - p.z) <= s.also.r);
      if (!near) continue;
      if (p.y - g.world.terrain.heightAt(p.x, p.z) > 90) continue; // too high up to count
      save.discover(s.id);
      const n = this.found;
      g.hud.nameCard(s.title, s.fact, `${n}/${this.total} landmarks found`);
      chime(g.audio);
      g.bus.emit('landmark:discovered', { id: s.id, title: s.title, fact: s.fact, count: n, total: this.total });
      this.updateCounter();
      this.qs.refresh();
      if (n === this.total && this.qs.complete(this.id, this.title)) {
        g.hud.toast('Every landmark found!<small>You know Chapel Hill like a senior.</small>', 4500, 'big');
        confetti(document.body);
      }
      break;
    }
  }
}
