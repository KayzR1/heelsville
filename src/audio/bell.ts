import type { AudioEngine } from './AudioEngine';

/**
 * A church-style bell by additive synthesis: inharmonic partials (hum, prime,
 * minor third, fifth, nominal, ...) each with its own exponential decay, plus
 * a short clang of filtered noise for the clapper strike.
 */
const PARTIALS: [ratio: number, amp: number, decay: number][] = [
  [0.5, 0.55, 7], [1, 1, 4.5], [1.183, 0.5, 3.2], [1.506, 0.38, 2.6], [2, 0.36, 2.1], [2.514, 0.2, 1.5], [2.662, 0.16, 1.2], [3.011, 0.09, 0.9],
];

export function strikeBell(a: AudioEngine, freq: number, when: number, gain = 0.5) {
  if (!a.ready) return;
  const ctx = a.ctx!;
  const out = ctx.createGain();
  out.gain.value = gain;
  out.connect(a.master!);
  for (const [r, amp, decay] of PARTIALS) {
    const o = ctx.createOscillator();
    o.frequency.value = freq * r;
    const g = ctx.createGain();
    g.gain.setValueAtTime(0, when);
    g.gain.linearRampToValueAtTime(amp, when + 0.004);
    g.gain.exponentialRampToValueAtTime(0.0001, when + decay);
    o.connect(g).connect(out);
    o.start(when);
    o.stop(when + decay + 0.05);
  }
  const n = ctx.createBufferSource();
  n.buffer = a.noise();
  const bp = ctx.createBiquadFilter();
  bp.type = 'bandpass'; bp.frequency.value = freq * 4; bp.Q.value = 3;
  const ng = ctx.createGain();
  ng.gain.setValueAtTime(0.5, when);
  ng.gain.exponentialRampToValueAtTime(0.001, when + 0.06);
  n.connect(bp).connect(ng).connect(out);
  n.start(when, Math.random());
  n.stop(when + 0.08);
}

// Westminster quarters in E major
const N: Record<string, number> = { B3: 246.94, E4: 329.63, 'F#4': 369.99, 'G#4': 415.3 };
const CHANGES = [
  ['G#4', 'F#4', 'E4', 'B3'],
  ['E4', 'G#4', 'F#4', 'B3'],
  ['E4', 'F#4', 'G#4', 'E4'],
  ['G#4', 'E4', 'F#4', 'B3'],
  ['B3', 'F#4', 'G#4', 'E4'],
];

/**
 * The full-hour Westminster chime (changes 2-5) followed by `hours` strikes on
 * the low hour bell. Returns its length in seconds.
 */
export function westminster(a: AudioEngine, hours: number): number {
  const t0 = a.now + 0.1;
  let t = t0;
  for (const c of [1, 2, 3, 4]) {
    CHANGES[c].forEach((note, i) => strikeBell(a, N[note], t + i * 0.7, i === 3 ? 0.42 : 0.32));
    t += 4 * 0.7 + 0.9;
  }
  t += 1.2;
  for (let h = 0; h < hours; h++) strikeBell(a, 164.81, t + h * 2.0, 0.6);
  return t - t0 + hours * 2.0 + 2.5;
}

/** a short peal off the hour: three strikes, rising */
export function peal(a: AudioEngine): number {
  const t0 = a.now + 0.05;
  ['B3', 'E4', 'G#4'].forEach((n, i) => strikeBell(a, N[n], t0 + i * 0.8, 0.4));
  strikeBell(a, 164.81, t0 + 2.6, 0.55);
  return 5.5;
}
