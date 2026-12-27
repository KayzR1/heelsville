import * as THREE from 'three';
import type { Game } from '../game/Game';
import { OldWellQuest } from './oldWellQuest';
import { BellTowerQuest } from './bellTowerQuest';
import { FranklinRushQuest } from './franklinRushQuest';
import { BURST } from '../fx/Bursts';
import { ExplorerQuest } from './explorerQuest';

/** Something the player can walk up to and press E on. */
export interface Interactable {
  pos: THREE.Vector3;
  radius: number;
  label: string;
  enabled(): boolean;
  onInteract(): void;
}

export interface Quest {
  readonly id: string;
  readonly title: string;
  detail(): string;
  update?(dt: number, time: number): void;
}

/** A cutscene step: called every frame until it returns true. */
export type Script = (dt: number) => boolean;

/**
 * Owns the four quests, the interact prompt and cutscene scripts. Quests
 * register interactables and call `complete(id)`; progress lives in Save.
 */
export class QuestSystem {
  readonly interactables: Interactable[] = [];
  readonly quests: Quest[];
  private scripts: Script[] = [];
  private current: Interactable | null = null;
  readonly explorer: ExplorerQuest;
  readonly rush: FranklinRushQuest;

  constructor(readonly game: Game) {
    this.explorer = new ExplorerQuest(this);
    this.rush = new FranklinRushQuest(this);
    this.quests = [new OldWellQuest(this), new BellTowerQuest(this), this.rush, this.explorer];
    game.hud.onPromptTap = () => this.interact();
    game.keyHandlers.push((code) => {
      if (code === 'KeyE' || code === 'Enter') {
        if (game.hud.resultsOpen) { game.hud.closeResults(); return true; }
        if (code === 'KeyE') return this.interact();
      }
      if (code === 'Escape' && game.hud.resultsOpen) { game.hud.closeResults(); return true; }
      if (code === 'KeyQ') { game.hud.togglePanel(); return true; }
      return false;
    });
    game.systems.push(this);
    this.refresh();
  }

  /** run a cutscene step every frame until it returns true; scripts run one after another */
  run(...steps: Script[]) { this.scripts.push(...steps); }
  get busy() { return this.scripts.length > 0; }

  /** a step that waits `sec` seconds, calling `tick(t 0..1)` meanwhile */
  wait(sec: number, tick?: (t: number) => void): Script {
    let t = 0;
    return (dt) => { t += dt; tick?.(Math.min(1, t / sec)); return t >= sec; };
  }
  /** a step that runs `fn` once */
  once(fn: () => void): Script { return () => { fn(); return true; }; }

  complete(id: string, title: string) {
    const first = !this.game.save.isDone(id);
    this.game.save.complete(id);
    if (first) this.game.bus.emit('quest:complete', { id, title });
    this.refresh();
    return first;
  }

  refresh() {
    const s = this.game.save;
    this.game.hud.setQuests(this.quests.map((q) => ({ id: q.id, title: q.title, detail: q.detail(), done: s.isDone(q.id) })));
  }

  private interact() {
    if (!this.current || this.busy || this.game.locked) return false;
    // a little burst of warm sparks where you reached out
    const p = this.game.walk.position;
    this.game.bursts.emit(new THREE.Vector3(p.x, p.y + 1.1, p.z), 22, BURST.spark);
    this.current.onInteract();
    this.game.hud.setPrompt(null);
    return true;
  }

  update(dt: number, time: number) {
    if (this.scripts.length && this.scripts[0](dt)) this.scripts.shift();
    for (const q of this.quests) q.update?.(dt, time);
    // nearest interactable in reach (on foot, not in a cutscene)
    const g = this.game;
    let best: Interactable | null = null, bd = Infinity;
    if (g.mode === g.walk && !g.locked && !this.busy) {
      const p = g.walk.position;
      for (const it of this.interactables) {
        if (!it.enabled()) continue;
        const d = Math.hypot(it.pos.x - p.x, it.pos.z - p.z);
        if (d < it.radius && Math.abs(it.pos.y - p.y) < 4 && d < bd) { bd = d; best = it; }
      }
    }
    if (best !== this.current) {
      this.current = best;
      g.hud.setPrompt(best ? best.label : null);
    }
  }
}

export const ease = (t: number) => (t < 0.5 ? 2 * t * t : 1 - (-2 * t + 2) ** 2 / 2);
