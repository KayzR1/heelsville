/** A burst of Carolina-blue, white and navy paper on a 2D canvas over the game. Removes itself when done. */
export function confetti(parent: HTMLElement, count = 160) {
  const c = document.createElement('canvas');
  c.className = 'confetti';
  const dpr = Math.min(devicePixelRatio, 2);
  c.width = innerWidth * dpr; c.height = innerHeight * dpr;
  parent.appendChild(c);
  const g = c.getContext('2d')!;
  g.scale(dpr, dpr);
  const colors = ['#7bafd4', '#ffffff', '#13294b', '#a9cbe5', '#f2c94c'];
  const ps = Array.from({ length: count }, () => {
    const a = -Math.PI / 2 + (Math.random() - 0.5) * 1.6, v = 7 + Math.random() * 9;
    return {
      x: innerWidth / 2 + (Math.random() - 0.5) * 120, y: innerHeight * 0.62,
      vx: Math.cos(a) * v, vy: Math.sin(a) * v, r: Math.random() * 6, vr: (Math.random() - 0.5) * 0.4,
      w: 6 + Math.random() * 6, h: 3 + Math.random() * 4, c: colors[(Math.random() * colors.length) | 0],
    };
  });
  const t0 = performance.now();
  const tick = (now: number) => {
    const t = (now - t0) / 1000;
    g.clearRect(0, 0, innerWidth, innerHeight);
    for (const p of ps) {
      p.vy += 0.32; p.vx *= 0.99; p.vy *= 0.99;
      p.x += p.vx + Math.sin(t * 3 + p.r) * 0.6; p.y += p.vy; p.r += p.vr;
      g.save(); g.translate(p.x, p.y); g.rotate(p.r);
      g.globalAlpha = Math.max(0, 1 - Math.max(0, t - 2.2) / 0.8);
      g.fillStyle = p.c; g.fillRect(-p.w / 2, -p.h / 2, p.w, p.h * Math.abs(Math.cos(p.r * 2)) + 0.5);
      g.restore();
    }
    if (t < 3) requestAnimationFrame(tick); else c.remove();
  };
  requestAnimationFrame(tick);
}
