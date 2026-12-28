import type { Game } from '../game/Game';

const STICK_R = 58; // px the knob can travel

/**
 * Phone and tablet controls, written into the same Input fields the keyboard
 * uses:
 * - a joystick that appears wherever the left thumb lands (lower-left area)
 * - drag anywhere else to look, pinch to zoom
 * - buttons: Jump (Climb as the ram), Dive and Boost (ram only), Ram/Land, Interact
 *   (lit when there's something to do)
 */
export class TouchControls {
  private readonly layer: HTMLElement;
  private readonly base: HTMLElement;
  private readonly knob: HTMLElement;
  private stickId: number | null = null;
  private sx = 0;
  private sy = 0;
  private readonly looks = new Map<number, { x: number; y: number }>();
  private pinch = 0;
  private readonly btn: Record<'jump' | 'dive' | 'boost' | 'ram' | 'act', HTMLButtonElement>;
  enabled = false;

  constructor(private readonly game: Game, private readonly canvas: HTMLCanvasElement) {
    const ui = document.getElementById('ui')!;
    this.layer = document.createElement('div');
    this.layer.className = 'touch hidden';
    this.base = document.createElement('div');
    this.base.className = 'stick hidden';
    this.knob = document.createElement('i');
    this.base.appendChild(this.knob);
    this.layer.appendChild(this.base);
    const mk = (cls: string, label: string) => {
      const b = document.createElement('button');
      b.className = `tbtn ${cls}`;
      b.innerHTML = label;
      this.layer.appendChild(b);
      return b;
    };
    this.btn = {
      jump: mk('jump', `${ICON.up}<span>Jump</span>`),
      dive: mk('dive hidden', `${ICON.down}<span>Dive</span>`),
      boost: mk('boost hidden', `${ICON.boost}<span>Boost</span>`),
      ram: mk('ram', `${ICON.horn}<span>Ram</span>`),
      act: mk('act', `${ICON.hand}<span>Use</span>`),
    };
    ui.appendChild(this.layer);

    const input = game.input;
    this.hold(this.btn.jump, (on) => { input.touchJump = on; if (on) input.press('Space'); });
    this.hold(this.btn.dive, (on) => { input.touchDescend = on; });
    this.hold(this.btn.boost, (on) => { input.touchSprint = on; });
    this.hold(this.btn.ram, (on) => { if (on) input.press('KeyF'); });
    this.hold(this.btn.act, (on) => { if (on) input.press('KeyE'); });

    canvas.addEventListener('pointerdown', (e) => this.down(e));
    canvas.addEventListener('pointermove', (e) => this.move(e));
    for (const ev of ['pointerup', 'pointercancel'] as const) canvas.addEventListener(ev, (e) => this.up(e));
    // a touchscreen laptop: turn the controls on at the first touch
    addEventListener('pointerdown', (e) => { if (e.pointerType === 'touch' && !this.enabled) this.enable(); }, { capture: true });
    game.systems.push(this);
  }

  enable() {
    this.enabled = true;
    this.layer.classList.remove('hidden');
    document.body.classList.add('is-touch');
    this.game.updateHint();
  }

  /** press-and-hold button; `fn(true)` on press, `fn(false)` on release */
  private hold(b: HTMLButtonElement, fn: (on: boolean) => void) {
    let id: number | null = null;
    b.addEventListener('pointerdown', (e) => {
      e.preventDefault(); e.stopPropagation();
      id = e.pointerId; b.setPointerCapture(e.pointerId); b.classList.add('down'); fn(true);
    });
    const off = (e: PointerEvent) => { if (e.pointerId !== id) return; id = null; b.classList.remove('down'); fn(false); };
    b.addEventListener('pointerup', off);
    b.addEventListener('pointercancel', off);
    b.addEventListener('contextmenu', (e) => e.preventDefault());
  }

  private down(e: PointerEvent) {
    if (e.pointerType !== 'touch') return;
    if (!this.enabled) this.enable();
    this.canvas.setPointerCapture(e.pointerId);
    const W = innerWidth, H = innerHeight;
    if (this.stickId === null && e.clientX < W * 0.45 && e.clientY > H * 0.35) {
      this.stickId = e.pointerId;
      this.sx = e.clientX; this.sy = e.clientY;
      this.base.style.transform = `translate(${this.sx}px, ${this.sy}px)`;
      this.knob.style.transform = '';
      this.base.classList.remove('hidden');
      return;
    }
    this.looks.set(e.pointerId, { x: e.clientX, y: e.clientY });
    this.pinch = this.spread();
  }

  private move(e: PointerEvent) {
    if (e.pointerType !== 'touch') return;
    const input = this.game.input;
    if (e.pointerId === this.stickId) {
      let dx = e.clientX - this.sx, dy = e.clientY - this.sy;
      const l = Math.hypot(dx, dy);
      if (l > STICK_R) { dx *= STICK_R / l; dy *= STICK_R / l; }
      this.knob.style.transform = `translate(${dx}px, ${dy}px)`;
      // small dead zone, then full range
      const m = Math.min(1, l / STICK_R);
      const nx = l ? dx / Math.min(l, STICK_R) : 0, ny = l ? dy / Math.min(l, STICK_R) : 0;
      const mag = m < 0.12 ? 0 : (m - 0.12) / 0.88;
      input.stick = { x: nx * mag, y: -ny * mag };
      // push all the way to run (walking only; the ram has its own Boost)
      if (this.game.mode === this.game.walk) input.touchSprint = mag > 0.92;
      return;
    }
    const p = this.looks.get(e.pointerId);
    if (!p) return;
    if (this.looks.size === 1) input.look((e.clientX - p.x) * 1.3, (e.clientY - p.y) * 1.3);
    p.x = e.clientX; p.y = e.clientY;
    if (this.looks.size >= 2) {
      const s = this.spread();
      if (this.pinch > 0) input.zoom += (this.pinch - s) / 40;
      this.pinch = s;
    }
  }

  private up(e: PointerEvent) {
    if (e.pointerId === this.stickId) {
      this.stickId = null;
      this.base.classList.add('hidden');
      this.game.input.stick = null;
      if (this.game.mode === this.game.walk) this.game.input.touchSprint = false;
      return;
    }
    this.looks.delete(e.pointerId);
    this.pinch = this.spread();
  }

  /** distance between the first two look fingers */
  private spread() {
    const v = [...this.looks.values()];
    return v.length >= 2 ? Math.hypot(v[0].x - v[1].x, v[0].y - v[1].y) : 0;
  }

  update() {
    if (!this.enabled) return;
    const g = this.game, flying = g.mode === g.ram;
    this.btn.dive.classList.toggle('hidden', !flying);
    this.btn.boost.classList.toggle('hidden', !flying);
    this.btn.jump.querySelector('span')!.textContent = flying ? 'Climb' : 'Jump';
    this.btn.ram.querySelector('span')!.textContent = flying ? 'Land' : 'Ram';
    this.btn.ram.classList.toggle('off', !flying && !g.ramAllowed);
    this.btn.act.classList.toggle('lit', g.hud.promptVisible || g.hud.actionVisible);
    this.layer.classList.toggle('busy', g.locked);
  }
}

/** line icons (stroke only, inherit the button's color) */
const svg = (d: string) => `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="${d}"/></svg>`;
const ICON = {
  up: svg('M5 15l7-7 7 7'),
  down: svg('M5 9l7 7 7-7'),
  boost: svg('M5 6l6 6-6 6M12 6l6 6-6 6'),
  // a curled ram's horn
  horn: svg('M6 19c-2-3-2-8 1-11 3-3 8-3 10 0 2 3 0 7-3 7-2 0-4-2-3-4 1-2 3-1 3 0'),
  hand: svg('M8 13V6a1.5 1.5 0 013 0v5m0-6a1.5 1.5 0 013 0v6m0-5a1.5 1.5 0 013 0v7c0 4-2.5 7-6 7-2.5 0-4-1.5-5.5-4L5 14a1.5 1.5 0 012.5-1.5L8 13'),
};
