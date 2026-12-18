/** Tiny typed event bus: quests, UI and audio talk through it so new pieces plug in without editing Game. */
export interface GameEvents {
  'quest:complete': { id: string; title: string };
  'quest:progress': { id: string };
  'landmark:discovered': { id: string; title: string; fact: string; count: number; total: number };
  'mode:changed': { mode: string };
}

type Handler<T> = (e: T) => void;

export class EventBus {
  private readonly map = new Map<keyof GameEvents, Set<Handler<never>>>();
  on<K extends keyof GameEvents>(k: K, h: Handler<GameEvents[K]>) {
    let s = this.map.get(k);
    if (!s) this.map.set(k, (s = new Set()));
    s.add(h as Handler<never>);
    return () => s!.delete(h as Handler<never>);
  }
  emit<K extends keyof GameEvents>(k: K, e: GameEvents[K]) {
    for (const h of this.map.get(k) ?? []) (h as Handler<GameEvents[K]>)(e);
  }
}
