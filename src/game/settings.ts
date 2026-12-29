/** Player preferences, kept apart from progress so a progress reset leaves them alone. */
const KEY = 'heelsville:settings';

export type Quality = 'auto' | 'high' | 'low';
export interface Settings {
  sound: boolean;
  /** auto = high on desktop, low on phones and tablets */
  quality: Quality;
}

export function loadSettings(): Settings {
  const s: Settings = { sound: true, quality: 'auto' };
  try {
    const d = JSON.parse(localStorage.getItem(KEY) ?? '{}') as Partial<Settings>;
    if (typeof d.sound === 'boolean') s.sound = d.sound;
    if (d.quality === 'high' || d.quality === 'low' || d.quality === 'auto') s.quality = d.quality;
  } catch { /* defaults */ }
  return s;
}

export function saveSettings(s: Settings) {
  try { localStorage.setItem(KEY, JSON.stringify(s)); } catch { /* blocked */ }
}
