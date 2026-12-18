import type { AudioEngine } from './AudioEngine';

/** short synthesized effects */
const noiseSrc = (a: AudioEngine) => { const s = a.ctx!.createBufferSource(); s.buffer = a.noise(); return s; };

/** a long drink from the Old Well: bubbly filtered noise with a rising gulp */
export function slurp(a: AudioEngine) {
  if (!a.ready) return;
  const ctx = a.ctx!, t = a.now;
  const n = noiseSrc(a), bp = ctx.createBiquadFilter(), g = ctx.createGain();
  bp.type = 'bandpass'; bp.Q.value = 6;
  bp.frequency.setValueAtTime(500, t);
  bp.frequency.exponentialRampToValueAtTime(1600, t + 0.9);
  g.gain.setValueAtTime(0, t);
  g.gain.linearRampToValueAtTime(0.5, t + 0.08);
  // wobble: the bubbles
  const lfo = ctx.createOscillator(), lg = ctx.createGain();
  lfo.frequency.value = 18; lg.gain.value = 0.25;
  lfo.connect(lg).connect(g.gain);
  g.gain.setTargetAtTime(0, t + 0.9, 0.08);
  n.connect(bp).connect(g).connect(a.master!);
  n.start(t); n.stop(t + 1.3); lfo.start(t); lfo.stop(t + 1.3);
  for (const dt of [1.15, 1.45]) {
    const o = ctx.createOscillator(), og = ctx.createGain();
    o.frequency.setValueAtTime(180, t + dt);
    o.frequency.exponentialRampToValueAtTime(420, t + dt + 0.09);
    og.gain.setValueAtTime(0.25, t + dt);
    og.gain.exponentialRampToValueAtTime(0.001, t + dt + 0.12);
    o.connect(og).connect(a.master!);
    o.start(t + dt); o.stop(t + dt + 0.15);
  }
}

/** crowd cheer: layered band-passed noise swelling and fading, with a few whoops */
export function cheer(a: AudioEngine, dur = 4) {
  if (!a.ready) return;
  const ctx = a.ctx!, t = a.now;
  for (const [f, q, amp] of [[700, 0.8, 0.35], [1400, 1.2, 0.25], [2600, 1.5, 0.12]] as const) {
    const n = noiseSrc(a), bp = ctx.createBiquadFilter(), g = ctx.createGain();
    bp.type = 'bandpass'; bp.frequency.value = f; bp.Q.value = q;
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(amp, t + 0.5);
    g.gain.setValueAtTime(amp, t + dur * 0.6);
    g.gain.exponentialRampToValueAtTime(0.001, t + dur);
    n.loop = true;
    n.connect(bp).connect(g).connect(a.master!);
    n.start(t, Math.random()); n.stop(t + dur);
  }
  for (let i = 0; i < 6; i++) {
    const s = t + 0.3 + Math.random() * dur * 0.6, o = ctx.createOscillator(), g = ctx.createGain();
    o.type = 'sawtooth';
    const f0 = 500 + Math.random() * 400;
    o.frequency.setValueAtTime(f0, s);
    o.frequency.exponentialRampToValueAtTime(f0 * 1.8, s + 0.25);
    o.frequency.exponentialRampToValueAtTime(f0 * 1.3, s + 0.5);
    const lp = ctx.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 1800;
    g.gain.setValueAtTime(0, s); g.gain.linearRampToValueAtTime(0.05, s + 0.05); g.gain.exponentialRampToValueAtTime(0.001, s + 0.55);
    o.connect(lp).connect(g).connect(a.master!);
    o.start(s); o.stop(s + 0.6);
  }
}

/** firework: a whistle up, then a crackling pop */
export function firework(a: AudioEngine, delay = 0) {
  if (!a.ready) return;
  const ctx = a.ctx!, t = a.now + delay;
  const o = ctx.createOscillator(), og = ctx.createGain();
  o.frequency.setValueAtTime(900, t);
  o.frequency.exponentialRampToValueAtTime(2200, t + 0.9);
  og.gain.setValueAtTime(0.04, t); og.gain.linearRampToValueAtTime(0, t + 0.95);
  o.connect(og).connect(a.master!); o.start(t); o.stop(t + 1);
  const b = t + 1;
  const n = noiseSrc(a), lp = ctx.createBiquadFilter(), g = ctx.createGain();
  lp.type = 'lowpass'; lp.frequency.setValueAtTime(3000, b); lp.frequency.exponentialRampToValueAtTime(200, b + 0.8);
  g.gain.setValueAtTime(0.9, b); g.gain.exponentialRampToValueAtTime(0.001, b + 1.0);
  n.connect(lp).connect(g).connect(a.master!); n.start(b, Math.random()); n.stop(b + 1.1);
  for (let i = 0; i < 10; i++) { // crackle
    const s = b + 0.2 + Math.random() * 0.9, c = noiseSrc(a), cg = ctx.createGain(), hp = ctx.createBiquadFilter();
    hp.type = 'highpass'; hp.frequency.value = 2500;
    cg.gain.setValueAtTime(0.18, s); cg.gain.exponentialRampToValueAtTime(0.001, s + 0.03);
    c.connect(hp).connect(cg).connect(a.master!); c.start(s, Math.random()); c.stop(s + 0.04);
  }
}

/** discovery chime: two soft rising notes */
export function chime(a: AudioEngine) {
  if (!a.ready) return;
  const ctx = a.ctx!, t = a.now;
  [[659.25, 0], [987.77, 0.12]].forEach(([f, d]) => {
    const o = ctx.createOscillator(), g = ctx.createGain();
    o.type = 'triangle'; o.frequency.value = f;
    g.gain.setValueAtTime(0, t + d); g.gain.linearRampToValueAtTime(0.2, t + d + 0.01); g.gain.exponentialRampToValueAtTime(0.001, t + d + 0.9);
    o.connect(g).connect(a.master!); o.start(t + d); o.stop(t + d + 1);
  });
}

/** countdown beep; `go` is the higher final one */
export function beep(a: AudioEngine, go = false) {
  if (!a.ready) return;
  const ctx = a.ctx!, t = a.now, o = ctx.createOscillator(), g = ctx.createGain();
  o.type = 'square'; o.frequency.value = go ? 880 : 440;
  g.gain.setValueAtTime(0.08, t); g.gain.exponentialRampToValueAtTime(0.001, t + (go ? 0.5 : 0.2));
  o.connect(g).connect(a.master!); o.start(t); o.stop(t + 0.55);
}

/** the poof of turning into the ram */
export function whoosh(a: AudioEngine) {
  if (!a.ready) return;
  const ctx = a.ctx!, t = a.now, n = noiseSrc(a), bp = ctx.createBiquadFilter(), g = ctx.createGain();
  bp.type = 'bandpass'; bp.Q.value = 1.2;
  bp.frequency.setValueAtTime(300, t); bp.frequency.exponentialRampToValueAtTime(2500, t + 0.35);
  g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(0.4, t + 0.08); g.gain.exponentialRampToValueAtTime(0.001, t + 0.5);
  n.connect(bp).connect(g).connect(a.master!); n.start(t, Math.random()); n.stop(t + 0.55);
}

/** steady wind while flying: returns a setter for its loudness (0..1) */
export function windLoop(a: AudioEngine): ((level: number) => void) | null {
  if (!a.ctx) return null;
  const ctx = a.ctx, n = noiseSrc(a), lp = ctx.createBiquadFilter(), g = ctx.createGain();
  n.loop = true; lp.type = 'lowpass'; lp.frequency.value = 500; g.gain.value = 0;
  n.connect(lp).connect(g).connect(a.master!); n.start();
  return (level: number) => {
    g.gain.setTargetAtTime(0.22 * level, ctx.currentTime, 0.2);
    lp.frequency.setTargetAtTime(300 + 1400 * level, ctx.currentTime, 0.2);
  };
}
