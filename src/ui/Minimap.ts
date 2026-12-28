import * as THREE from 'three';
import type { Game } from '../game/Game';
import type { QuestSystem } from '../quests/QuestSystem';
import { PALETTE } from '../game/config';

const AREA_COL: Record<string, string> = {
  grass: '#93c165', park: '#8fbf60', pitch: '#7cb556', wood: '#6a9a4c', water: '#6fa8cc', parking: '#b5b2ab',
  plaza: '#c98c72', track: '#c26a52', asphalt: '#9a999a',
};

/**
 * The map is drawn once into an offscreen canvas (areas, streets, paths,
 * buildings); each frame only that bitmap is blitted, rotated with the camera,
 * plus pins and the player arrow. M (or tapping it) opens the full map, where
 * tapping a discovered landmark fast-travels there.
 */
export class Minimap {
  private readonly base: HTMLCanvasElement;
  private readonly ppm: number; // base pixels per meter
  private readonly x0: number;
  private readonly z0: number;
  private readonly mini: HTMLCanvasElement;
  private readonly mctx: CanvasRenderingContext2D;
  private readonly full: HTMLElement;
  private readonly fcan: HTMLCanvasElement;
  private readonly fctx: CanvasRenderingContext2D;
  private readonly fade: HTMLElement;
  private open = false;
  private pins: { id: string; title: string; x: number; z: number; px: number; py: number }[] = [];
  private readonly size = 168;

  constructor(private readonly game: Game, private readonly qs: QuestSystem) {
    const w = game.world, t = w.terrain;
    this.x0 = t.x0; this.z0 = t.z0;
    this.ppm = game.opts.isTouch ? 0.6 : 0.85;
    this.base = document.createElement('canvas');
    this.base.width = Math.ceil(t.width * this.ppm);
    this.base.height = Math.ceil(t.depth * this.ppm);
    this.drawBase();

    const ui = document.getElementById('ui')!;
    this.mini = document.createElement('canvas');
    this.mini.className = 'minimap';
    const dpr = Math.min(devicePixelRatio, 2);
    this.mini.width = this.mini.height = this.size * dpr;
    this.mctx = this.mini.getContext('2d')!;
    this.mctx.scale(dpr, dpr);
    this.mini.addEventListener('click', () => this.toggle(true));
    ui.appendChild(this.mini);

    this.full = document.createElement('div');
    this.full.className = 'fullmap hidden';
    this.full.innerHTML = `<header><b>The University of North Carolina at Chapel Hill</b><span>Choose a discovered landmark to travel there</span><button aria-label="Close">Close</button></header>`;
    this.fcan = document.createElement('canvas');
    this.full.appendChild(this.fcan);
    this.fctx = this.fcan.getContext('2d')!;
    this.full.querySelector('button')!.addEventListener('click', () => this.toggle(false));
    this.fcan.addEventListener('click', (e) => this.tap(e));
    ui.appendChild(this.full);
    this.fade = document.createElement('div');
    this.fade.className = 'fade';
    document.body.appendChild(this.fade);

    game.keyHandlers.push((code) => {
      if (code === 'KeyM') { this.toggle(); return true; }
      if (code === 'Escape' && this.open) { this.toggle(false); return true; }
      return false;
    });
    game.systems.push(this);
  }

  private wx(x: number) { return (x - this.x0) * this.ppm; }
  private wz(z: number) { return (z - this.z0) * this.ppm; }

  private drawBase() {
    const c = this.base.getContext('2d')!, campus = this.game.world.campus;
    c.fillStyle = '#a7c784';
    c.fillRect(0, 0, this.base.width, this.base.height);
    const path = (p: number[], close: boolean) => {
      c.beginPath();
      for (let i = 0; i < p.length; i += 2) (i ? c.lineTo : c.moveTo).call(c, this.wx(p[i]), this.wz(p[i + 1]));
      if (close) c.closePath();
    };
    for (const a of campus.areas) {
      c.fillStyle = AREA_COL[a.k] ?? '#93c165';
      path(a.p, true);
      for (const h of a.holes ?? []) { for (let i = 0; i < h.length; i += 2) (i ? c.lineTo : c.moveTo).call(c, this.wx(h[i]), this.wz(h[i + 1])); c.closePath(); }
      c.fill('evenodd');
    }
    c.lineCap = c.lineJoin = 'round';
    const order = ['foot', 'steps', 'service', 'minor', 'major'] as const;
    for (const cls of order) {
      for (const r of campus.roads) {
        if (r.c !== cls) continue;
        const road = cls === 'service' || cls === 'minor' || cls === 'major';
        c.strokeStyle = road ? (cls === 'major' ? '#5b5b62' : '#77777c') : PALETTE.foot;
        c.lineWidth = road ? Math.max(1.6, r.w * this.ppm) : Math.max(1.1, r.w * this.ppm * 0.9);
        path(r.p, false);
        c.stroke();
      }
    }
    c.fillStyle = '#b3604a'; c.strokeStyle = '#7d3c2c'; c.lineWidth = 0.8;
    for (const b of this.game.world.placed) {
      path(b.b.p, true);
      c.fill(); c.stroke();
    }
  }

  toggle(open = !this.open) {
    if (open === this.open) return;
    this.open = open;
    this.full.classList.toggle('hidden', !open);
    if (open) { this.wasLocked = this.game.locked; this.game.locked = true; this.drawFull(); }
    else this.game.locked = this.wasLocked;
  }
  private wasLocked = false;
  get isOpen() { return this.open; }

  private drawFull() {
    const W = this.full.clientWidth, H = this.full.clientHeight - 48;
    const dpr = Math.min(devicePixelRatio, 2);
    this.fcan.width = W * dpr; this.fcan.height = H * dpr;
    this.fcan.style.width = `${W}px`; this.fcan.style.height = `${H}px`;
    const c = this.fctx;
    c.setTransform(dpr, 0, 0, dpr, 0, 0);
    c.fillStyle = '#a7c784'; c.fillRect(0, 0, W, H);
    // fit the campus core (the landmarks) plus margin rather than the whole terrain
    const lm = this.qs.explorer.landmarks;
    let x0 = Infinity, x1 = -Infinity, z0 = Infinity, z1 = -Infinity;
    for (const l of lm) { x0 = Math.min(x0, l.x); x1 = Math.max(x1, l.x); z0 = Math.min(z0, l.z); z1 = Math.max(z1, l.z); }
    const p = this.game.mode.position;
    x0 = Math.min(x0, p.x) - 250; x1 = Math.max(x1, p.x) + 250; z0 = Math.min(z0, p.z) - 250; z1 = Math.max(z1, p.z) + 250;
    // grow the short side so the map fills the screen
    const aspect = W / H;
    if ((x1 - x0) / (z1 - z0) < aspect) { const m = ((z1 - z0) * aspect - (x1 - x0)) / 2; x0 -= m; x1 += m; }
    else { const m = ((x1 - x0) / aspect - (z1 - z0)) / 2; z0 -= m; z1 += m; }
    const k = Math.min(W / (x1 - x0), H / (z1 - z0)); // css px per meter
    const ox = (W - (x1 - x0) * k) / 2, oz = (H - (z1 - z0) * k) / 2;
    const sx = (x: number) => ox + (x - x0) * k, sz = (z: number) => oz + (z - z0) * k;
    c.imageSmoothingEnabled = true;
    c.drawImage(this.base, this.wx(x0), this.wz(z0), (x1 - x0) * this.ppm, (z1 - z0) * this.ppm, ox, oz, (x1 - x0) * k, (z1 - z0) * k);
    this.pins = [];
    const save = this.game.save;
    c.textAlign = 'center';
    for (const l of lm) {
      const px = sx(l.x), py = sz(l.z), found = save.hasFound(l.id);
      this.pins.push({ id: l.id, title: l.title, x: l.x, z: l.z, px, py });
      c.beginPath(); c.arc(px, py, found ? 9 : 8, 0, Math.PI * 2);
      c.fillStyle = found ? '#b08a4e' : '#8d8a84'; c.fill();
      c.lineWidth = 2; c.strokeStyle = found ? '#2a1f12' : '#efe9dc'; c.stroke();
      c.font = '600 12px "Barlow Condensed", sans-serif';
      c.fillStyle = '#fff';
      c.fillText(found ? '' : '?', px, py + 4);
      if (found) {
        c.font = '600 14px "EB Garamond", serif';
        c.lineWidth = 3; c.strokeStyle = 'rgba(241,235,221,0.92)';
        c.strokeText(l.title, px, py - 14); c.fillStyle = '#1b1610'; c.fillText(l.title, px, py - 14);
      }
    }
    this.drawArrow(c, sx(p.x), sz(p.z), this.game.mode.yaw, 11);
  }

  private drawArrow(c: CanvasRenderingContext2D, x: number, y: number, yaw: number, s: number) {
    c.save(); c.translate(x, y); c.rotate(-yaw);
    c.beginPath(); c.moveTo(0, -s); c.lineTo(s * 0.7, s * 0.75); c.lineTo(0, s * 0.35); c.lineTo(-s * 0.7, s * 0.75); c.closePath();
    c.fillStyle = '#f1ebdd'; c.fill(); c.lineWidth = 2; c.strokeStyle = '#1b1610'; c.stroke();
    c.restore();
  }

  private tap(e: MouseEvent) {
    const r = this.fcan.getBoundingClientRect(), x = e.clientX - r.left, y = e.clientY - r.top;
    let best: (typeof this.pins)[number] | null = null, bd = 26;
    for (const p of this.pins) { const d = Math.hypot(p.px - x, p.py - y); if (d < bd) { bd = d; best = p; } }
    if (!best) return;
    if (!this.game.save.hasFound(best.id)) { this.game.hud.toast('Find it first to unlock fast travel', 2200); return; }
    if (this.qs.rush.running || this.qs.busy) { this.game.hud.toast('Not during a quest', 2000); return; }
    this.travel(best.id);
  }

  /** fade out, move to a walkable spot near the landmark, fade in */
  travel(id: string) {
    const g = this.game, l = g.world.landmarks.get(id);
    if (!l) return;
    let spot = l.built.interact ? new THREE.Vector3(l.built.interact.x, 0, l.built.interact.z) : null;
    if (!spot) {
      const a = l.plan.anchor;
      outer: for (let r = 10; r < 200; r += 6) {
        for (let k = 0; k < 16; k++) {
          const t = (k / 16) * Math.PI * 2, x = a.x + Math.cos(t) * r, z = a.z + Math.sin(t) * r;
          const y = g.collision.groundAt(x, z, Infinity);
          if (!g.collision.blocked(x, y + 1, z) && Math.abs(y - g.world.terrain.heightAt(x, z)) < 0.6) { spot = new THREE.Vector3(x, 0, z); break outer; }
        }
      }
    }
    if (!spot) return;
    const a = l.plan.anchor, yaw = Math.atan2(-(a.x - spot.x), -(a.z - spot.z));
    this.toggle(false);
    this.fade.classList.add('on');
    setTimeout(() => {
      g.teleport(spot!.x, spot!.z, yaw);
      g.rig.pitch = 0.3;
      setTimeout(() => this.fade.classList.remove('on'), 120);
    }, 380);
  }

  update() {
    const c = this.mctx, S = this.size, g = this.game, p = g.mode.position;
    const alt = Math.max(0, p.y - g.world.terrain.heightAt(p.x, p.z));
    const metersAcross = 320 + Math.min(900, alt * 3);
    const k = S / metersAcross; // css px per meter
    c.save();
    c.clearRect(0, 0, S, S);
    c.beginPath(); c.arc(S / 2, S / 2, S / 2, 0, Math.PI * 2); c.clip();
    c.fillStyle = '#a7c784'; c.fillRect(0, 0, S, S);
    c.translate(S / 2, S / 2);
    const camYaw = g.camOverride ? g.mode.yaw : g.rig.yaw;
    c.rotate(camYaw);
    const sc = k / this.ppm;
    c.drawImage(this.base, -this.wx(p.x) * sc, -this.wz(p.z) * sc, this.base.width * sc, this.base.height * sc);
    // pins
    for (const l of this.qs.explorer.landmarks) {
      const x = (l.x - p.x) * k, y = (l.z - p.z) * k, d = Math.hypot(x, y), R = S / 2 - 8;
      const f = d > R ? R / d : 1, found = g.save.hasFound(l.id);
      c.beginPath(); c.arc(x * f, y * f, 5, 0, Math.PI * 2);
      c.fillStyle = found ? '#b08a4e' : '#8d8a84'; c.fill();
      c.lineWidth = 1.6; c.strokeStyle = found ? '#2a1f12' : '#efe9dc'; c.stroke();
    }
    c.restore();
    // player: points the way the character faces, relative to the view
    this.drawArrow(c, S / 2, S / 2, g.mode.yaw - camYaw, 8);
    // north marker on the rim
    const nx = S / 2 + Math.sin(camYaw) * (S / 2 - 9), ny = S / 2 - Math.cos(camYaw) * (S / 2 - 9);
    c.font = '600 12px "Barlow Condensed", sans-serif'; c.textAlign = 'center';
    c.fillStyle = '#1b1610'; c.fillText('N', nx, ny + 4);
  }
}
