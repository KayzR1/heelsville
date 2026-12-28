/** All DOM overlays during play. Plain elements, styled in ui.css. */
const el = <K extends keyof HTMLElementTagNameMap>(tag: K, cls: string, parent?: HTMLElement, html?: string) => {
  const e = document.createElement(tag);
  e.className = cls;
  if (html !== undefined) e.innerHTML = html;
  parent?.appendChild(e);
  return e;
};

export interface QuestRow { id: string; title: string; detail: string; done: boolean }

export class Hud {
  readonly root: HTMLElement;
  private readonly prompt: HTMLButtonElement;
  private readonly toastBox: HTMLElement;
  private readonly card: HTMLElement;
  private readonly panel: HTMLElement;
  private readonly panelList: HTMLElement;
  private readonly counter: HTMLElement;
  private readonly timer: HTMLElement;
  private readonly arrow: HTMLElement;
  private readonly banner: HTMLElement;
  private readonly results: HTMLElement;
  readonly action: HTMLButtonElement;
  private cardTimer = 0;
  private bannerTimer = 0;
  /** tapping the prompt does the same as pressing E */
  onPromptTap: () => void = () => {};
  onAction: () => void = () => {};

  constructor(ui: HTMLElement, isTouch: boolean) {
    this.root = el('div', 'hud', ui);
    this.prompt = el('button', 'prompt hidden', this.root);
    this.prompt.addEventListener('click', () => this.onPromptTap());
    this.toastBox = el('div', 'toasts', this.root);
    this.card = el('div', 'namecard hidden', this.root);
    this.panel = el('div', 'quests', this.root);
    const head = el('button', 'quests-head', this.panel, `<span>Field notes</span>${isTouch ? '' : '<kbd>Q</kbd>'}`);
    head.addEventListener('click', () => this.togglePanel());
    this.panelList = el('ul', 'quests-list', this.panel);
    this.counter = el('div', 'counter', this.root);
    this.timer = el('div', 'timer hidden', this.root);
    this.arrow = el('div', 'waypoint hidden', this.root, '<i></i><span></span>');
    this.banner = el('div', 'banner hidden', this.root);
    this.results = el('div', 'results hidden', this.root);
    this.action = el('button', 'action hidden', this.root);
    this.action.addEventListener('click', () => this.onAction());
  }

  get promptVisible() { return !this.prompt.classList.contains('hidden'); }
  get actionVisible() { return !this.action.classList.contains('hidden'); }

  setPrompt(text: string | null) {
    if (!text) { this.prompt.classList.add('hidden'); return; }
    this.prompt.innerHTML = `${document.body.classList.contains('is-touch') ? '' : '<kbd>E</kbd> '}${text}`;
    this.prompt.classList.remove('hidden');
  }

  toast(html: string, ms = 3200, cls = '') {
    const t = el('div', `toast ${cls}`, this.toastBox, html);
    requestAnimationFrame(() => t.classList.add('in'));
    setTimeout(() => { t.classList.remove('in'); setTimeout(() => t.remove(), 400); }, ms);
  }

  nameCard(title: string, fact: string, foot: string) {
    this.card.innerHTML = `<div class="plaque"><small>Discovered</small><h2>${esc(title)}</h2><p>${esc(fact)}</p><footer>${esc(foot)}</footer></div>`;
    this.card.classList.remove('hidden', 'out');
    clearTimeout(this.cardTimer);
    this.cardTimer = window.setTimeout(() => {
      this.card.classList.add('out');
      this.cardTimer = window.setTimeout(() => this.card.classList.add('hidden'), 400);
    }, 6000);
  }

  setQuests(rows: QuestRow[]) {
    this.panelList.innerHTML = rows.map((r) =>
      `<li class="${r.done ? 'done' : ''}"><b></b><div><span>${esc(r.title)}</span><small>${esc(r.detail)}</small></div></li>`).join('');
  }
  togglePanel(open?: boolean) { this.panel.classList.toggle('collapsed', open === undefined ? undefined : !open); }

  setCounter(found: number, total: number) { this.counter.innerHTML = `Landmarks <b>${found}</b><i>/</i>${total}`; }

  setTimer(sec: number | null) {
    if (sec === null) { this.timer.classList.add('hidden'); return; }
    this.timer.classList.remove('hidden');
    this.timer.innerHTML = `<small>Elapsed</small>${fmtTime(sec)}`;
  }

  /** angle: radians, 0 = straight ahead on screen */
  setWaypoint(angle: number | null, meters = 0, label = '') {
    if (angle === null) { this.arrow.classList.add('hidden'); return; }
    this.arrow.classList.remove('hidden');
    (this.arrow.firstChild as HTMLElement).style.transform = `rotate(${angle}rad)`;
    (this.arrow.lastChild as HTMLElement).textContent = `${label} ${Math.round(meters)} m`;
  }

  showBanner(html: string, ms = 2000) {
    this.banner.innerHTML = html;
    this.banner.classList.remove('hidden');
    this.banner.classList.remove('pop'); void this.banner.offsetWidth; this.banner.classList.add('pop');
    clearTimeout(this.bannerTimer);
    if (ms > 0) this.bannerTimer = window.setTimeout(() => this.banner.classList.add('hidden'), ms);
  }
  hideBanner() { this.banner.classList.add('hidden'); }

  showResults(html: string, onClose: () => void) {
    this.results.innerHTML = `${html}<button>Keep exploring</button>`;
    this.results.classList.remove('hidden');
    this.results.querySelector('button')!.addEventListener('click', () => { this.results.classList.add('hidden'); onClose(); });
  }
  get resultsOpen() { return !this.results.classList.contains('hidden'); }
  closeResults() { (this.results.querySelector('button') as HTMLButtonElement | null)?.click(); }

  setAction(text: string | null) {
    if (!text) { this.action.classList.add('hidden'); return; }
    this.action.innerHTML = text;
    this.action.classList.remove('hidden');
  }
}

export const fmtTime = (s: number) => `${Math.floor(s / 60)}:${(s % 60).toFixed(1).padStart(4, '0')}`;
const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);
