/** Progress kept in localStorage under a versioned key; a broken or old record starts fresh. */
const KEY = 'heelsville:v1';

export interface SaveData {
  completed: string[];
  discovered: string[];
  /** best Franklin rush time, seconds */
  bestRush?: number;
}

export class Save {
  data: SaveData = { completed: [], discovered: [] };

  constructor() {
    try {
      const raw = localStorage.getItem(KEY);
      if (raw) {
        const d = JSON.parse(raw) as Partial<SaveData>;
        this.data = {
          completed: Array.isArray(d.completed) ? d.completed.filter((s) => typeof s === 'string') : [],
          discovered: Array.isArray(d.discovered) ? d.discovered.filter((s) => typeof s === 'string') : [],
          bestRush: typeof d.bestRush === 'number' && d.bestRush > 0 ? d.bestRush : undefined,
        };
      }
    } catch { /* private mode or corrupt: play without saving */ }
  }

  write() {
    try { localStorage.setItem(KEY, JSON.stringify(this.data)); } catch { /* storage full or blocked */ }
  }

  /** forget all progress (quests, landmarks, best time) */
  reset() {
    this.data = { completed: [], discovered: [] };
    try { localStorage.removeItem(KEY); } catch { /* blocked */ }
  }

  isDone(id: string) { return this.data.completed.includes(id); }
  complete(id: string) { if (!this.isDone(id)) { this.data.completed.push(id); this.write(); } }
  hasFound(id: string) { return this.data.discovered.includes(id); }
  discover(id: string) { if (!this.hasFound(id)) { this.data.discovered.push(id); this.write(); } }
}
