/**
 * Unified input state. Keyboard and mouse feed it here; the touch controls
 * (Checkpoint 6) write the same fields, so modes never care where input came from.
 */
export class Input {
  /** movement on the ground plane, -1..1 (x right, y forward) */
  moveX = 0;
  moveY = 0;
  /** held buttons */
  jump = false;
  sprint = false;
  descend = false;
  /** accumulated look drag in pixels since last frame, and zoom steps */
  lookDX = 0;
  lookDY = 0;
  zoom = 0;
  /** one-shot presses, cleared each frame by `endFrame()` */
  private pressed = new Set<string>();
  private keys = new Set<string>();
  private dragging = false;
  private lastX = 0;
  private lastY = 0;
  /** touch controls set this while a stick is held */
  stick: { x: number; y: number } | null = null;

  constructor(el: HTMLElement) {
    addEventListener('keydown', (e) => {
      if (e.target instanceof HTMLInputElement) return;
      if (!this.keys.has(e.code)) this.pressed.add(e.code);
      this.keys.add(e.code);
      if (['Space', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(e.code)) e.preventDefault();
    });
    addEventListener('keyup', (e) => this.keys.delete(e.code));
    addEventListener('blur', () => this.keys.clear());

    el.addEventListener('pointerdown', (e) => {
      if (e.pointerType === 'touch') return; // touch look is handled by TouchControls
      this.dragging = true;
      this.lastX = e.clientX; this.lastY = e.clientY;
      el.setPointerCapture(e.pointerId);
    });
    el.addEventListener('pointermove', (e) => {
      if (!this.dragging || e.pointerType === 'touch') return;
      this.lookDX += e.clientX - this.lastX;
      this.lookDY += e.clientY - this.lastY;
      this.lastX = e.clientX; this.lastY = e.clientY;
    });
    const up = () => { this.dragging = false; };
    el.addEventListener('pointerup', up);
    el.addEventListener('pointercancel', up);
    el.addEventListener('wheel', (e) => { this.zoom += Math.sign(e.deltaY); e.preventDefault(); }, { passive: false });
    el.addEventListener('contextmenu', (e) => e.preventDefault());
  }

  /** feed a look drag from elsewhere (touch) */
  look(dx: number, dy: number) { this.lookDX += dx; this.lookDY += dy; }
  /** simulate a one-shot button (touch buttons) */
  press(code: string) { this.pressed.add(code); }

  /** forget held keys (pausing: nothing stays pressed down across the menu) */
  releaseAll() { this.keys.clear(); this.pressed.clear(); }

  /** true once on the frame a key went down */
  hit(code: string) { return this.pressed.has(code); }

  /** sample held keys into the axes; call once per frame before modes update */
  beginFrame() {
    const k = this.keys;
    let x = 0, y = 0;
    if (k.has('KeyA') || k.has('ArrowLeft')) x -= 1;
    if (k.has('KeyD') || k.has('ArrowRight')) x += 1;
    if (k.has('KeyW') || k.has('ArrowUp')) y += 1;
    if (k.has('KeyS') || k.has('ArrowDown')) y -= 1;
    if (this.stick) { x = this.stick.x; y = this.stick.y; }
    const l = Math.hypot(x, y);
    if (l > 1) { x /= l; y /= l; }
    this.moveX = x; this.moveY = y;
    this.jump = k.has('Space') || this.touchJump;
    this.sprint = k.has('ShiftLeft') || k.has('ShiftRight') || this.touchSprint;
    this.descend = k.has('KeyC') || k.has('ControlLeft') || this.touchDescend;
  }
  touchJump = false;
  touchSprint = false;
  touchDescend = false;

  /** one-shot presses are consumed by the first simulation step of a frame */
  endFramePresses() { this.pressed.clear(); }

  /** presses survive frames with no simulation step (high refresh rates) */
  endFrame() {
    this.lookDX = 0; this.lookDY = 0; this.zoom = 0;
  }
}
