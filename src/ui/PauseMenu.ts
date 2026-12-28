import type { Game } from '../game/Game';
import { saveSettings, type Quality, type Settings } from '../game/settings';

/**
 * Esc (or the button by the minimap) pauses: the world, the clock and the
 * sound all stop. From here: sound on/off, graphics quality (a reload, since
 * it changes how the world is built) and a progress reset.
 */
export class PauseMenu {
  private readonly el: HTMLElement;
  private readonly btn: HTMLButtonElement;
  private readonly soundBtn: HTMLButtonElement;
  private readonly resetBtn: HTMLButtonElement;
  private readonly applyBtn: HTMLButtonElement;
  private readonly startQuality: Quality;
  private confirmReset = false;

  constructor(private readonly game: Game, private readonly settings: Settings, ui: HTMLElement, private readonly isTouch: boolean) {
    this.startQuality = settings.quality;
    this.btn = document.createElement('button');
    this.btn.className = 'pause-btn';
    this.btn.setAttribute('aria-label', 'Pause');
    this.btn.innerHTML = '<i></i><i></i>';
    this.btn.addEventListener('click', () => this.open());
    ui.appendChild(this.btn);

    this.el = document.createElement('div');
    this.el.className = 'pause hidden';
    this.el.innerHTML = `
      <div class="pause-card" role="dialog" aria-label="Paused">
        <h2>Paused</h2>
        <button class="resume">Resume</button>
        <dl>
          <dt>Sound</dt><dd><button class="opt sound"></button></dd>
          <dt>Graphics</dt>
          <dd class="seg">${(['auto', 'high', 'low'] as const).map((q) => `<button class="opt" data-q="${q}">${q}</button>`).join('')}</dd>
          <dt>Progress</dt><dd><button class="opt reset">Reset</button></dd>
        </dl>
        <p class="pause-note"></p>
        <button class="opt apply hidden">Reload to apply</button>
        <p class="pause-keys">${isTouch ? 'Tap Resume to keep exploring' : '<kbd>Esc</kbd> resume'}</p>
      </div>`;
    ui.appendChild(this.el);
    this.soundBtn = this.el.querySelector('.sound')!;
    this.resetBtn = this.el.querySelector('.reset')!;
    this.applyBtn = this.el.querySelector('.apply')!;
    this.el.querySelector('.resume')!.addEventListener('click', () => this.close());
    this.soundBtn.addEventListener('click', () => {
      settings.sound = !settings.sound;
      game.audio.setMuted(!settings.sound);
      saveSettings(settings);
      this.refresh();
    });
    for (const b of this.el.querySelectorAll<HTMLButtonElement>('[data-q]')) {
      b.addEventListener('click', () => {
        settings.quality = b.dataset.q as Quality;
        saveSettings(settings);
        this.refresh();
      });
    }
    this.applyBtn.addEventListener('click', () => location.reload());
    this.resetBtn.addEventListener('click', () => {
      if (!this.confirmReset) { this.confirmReset = true; this.refresh(); return; }
      game.save.reset();
      location.reload();
    });
    // clicks on the dimmed backdrop resume
    this.el.addEventListener('click', (e) => { if (e.target === this.el) this.close(); });

    game.pauseHandler = () => (game.paused ? this.close() : this.open());
    document.addEventListener('visibilitychange', () => { if (document.hidden) this.open(); });
    this.refresh();
  }

  get isOpen() { return this.game.paused; }

  open() {
    if (this.game.paused || !this.game.canPause) return;
    this.confirmReset = false;
    this.refresh();
    this.game.setPaused(true);
    this.el.classList.remove('hidden');
    this.btn.classList.add('hidden');
    (this.el.querySelector('.resume') as HTMLButtonElement).focus();
  }

  close() {
    if (!this.game.paused) return;
    this.el.classList.add('hidden');
    this.btn.classList.remove('hidden');
    this.game.setPaused(false);
    (document.getElementById('game') as HTMLCanvasElement).focus();
  }

  private refresh() {
    const s = this.settings;
    this.soundBtn.textContent = s.sound ? 'On' : 'Off';
    this.soundBtn.classList.toggle('on', s.sound);
    for (const b of this.el.querySelectorAll<HTMLButtonElement>('[data-q]')) b.classList.toggle('on', b.dataset.q === s.quality);
    this.resetBtn.textContent = this.confirmReset ? 'Sure? Tap again' : 'Reset';
    this.resetBtn.classList.toggle('warn', this.confirmReset);
    const changed = s.quality !== this.startQuality;
    this.applyBtn.classList.toggle('hidden', !changed);
    const note = this.el.querySelector('.pause-note')!;
    note.textContent = changed
      ? 'Graphics changes rebuild the world. Your progress is kept.'
      : s.quality === 'auto' ? `Auto: ${this.isTouch ? 'phone' : 'desktop'} quality, resolution adapts to keep it smooth.` : 'Resolution still adapts to keep it smooth.';
  }
}
