/**
 * Title card shown while the campus loads: wordmark, a loading bar, the
 * controls for this device, and Start (which also unlocks audio).
 */
export class TitleScreen {
  readonly el: HTMLElement;
  private readonly bar: HTMLElement;
  private readonly btn: HTMLButtonElement;
  private readonly status: HTMLElement;

  constructor(isTouch: boolean, private readonly hasSave: boolean) {
    this.el = document.createElement('div');
    this.el.className = 'title';
    const controls = isTouch
      ? `<li><b>Left thumb</b> move</li><li><b>Drag</b> look · <b>pinch</b> zoom</li><li><b>Buttons</b> jump, ram, interact</li><li><b>Map</b> tap the minimap</li>`
      : `<li><kbd>W</kbd><kbd>A</kbd><kbd>S</kbd><kbd>D</kbd> move · <kbd>Shift</kbd> sprint · <kbd>Space</kbd> jump</li>
         <li><b>Drag</b> look · <b>wheel</b> zoom</li>
         <li><kbd>F</kbd> become the ram (fly) · <kbd>E</kbd> interact</li>
         <li><kbd>M</kbd> map &amp; fast travel · <kbd>Q</kbd> quests</li>`;
    this.el.innerHTML = `
      <div class="title-card">
        <p class="eyebrow">Chapel Hill, North Carolina · Est. 1789</p>
        <h1>Heelsville</h1>
        <p class="tag">A walk (and a flight) through the oldest public university in America, late on an autumn afternoon.</p>
        <div class="bar"><i></i></div>
        <div class="status">Loading the campus…</div>
        <button disabled>Start</button>
        <ul class="controls">${controls}</ul>
        <p class="quests-blurb">Drink from the Old Well · ring the Bell Tower · rush Franklin Street · find all the landmarks</p>
        <p class="credit">Map data © OpenStreetMap contributors (ODbL) · UNC Facilities GIS · fan project</p>
      </div>`;
    document.body.appendChild(this.el);
    this.bar = this.el.querySelector('.bar > i')!;
    this.btn = this.el.querySelector('button')!;
    this.status = this.el.querySelector('.status')!;
  }

  progress(f: number) { this.bar.style.width = `${Math.round(f * 100)}%`; }

  /** enable Start; resolves when it's pressed (or Enter/Space) */
  ready(): Promise<void> {
    this.progress(1);
    this.status.textContent = this.hasSave ? 'Welcome back. Your progress is saved on this device.' : 'Ready when you are.';
    this.btn.disabled = false;
    this.btn.textContent = this.hasSave ? 'Continue' : 'Start';
    this.btn.focus();
    return new Promise((resolve) => {
      const go = () => { removeEventListener('keydown', key); resolve(); };
      const key = (e: KeyboardEvent) => { if (e.code === 'Enter' || e.code === 'Space') { e.preventDefault(); go(); } };
      this.btn.addEventListener('click', go, { once: true });
      addEventListener('keydown', key);
    });
  }

  /** loading or startup failed: show why instead of a bar that never fills */
  fail(message: string) {
    this.el.classList.add('failed');
    this.status.textContent = message;
    this.btn.textContent = 'Reload';
    this.btn.disabled = false;
    this.btn.onclick = () => location.reload();
  }

  hide() {
    this.el.classList.add('out');
    setTimeout(() => this.el.remove(), 600);
  }
}
