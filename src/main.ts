import './ui/ui.css';
import { loadCampus } from './world/loadCampus';
import { Game } from './game/Game';

/**
 * Checkpoint 3: walk the campus. (Title screen, quests and the full UI come
 * in later checkpoints.) Add ?debug to the URL for fps / draw-call stats.
 */
const canvas = document.getElementById('game') as HTMLCanvasElement;
const ui = document.getElementById('ui')!;
const isTouch = matchMedia('(pointer: coarse)').matches;
const debug = new URLSearchParams(location.search).has('debug');

const loading = document.createElement('div');
loading.className = 'loading';
loading.innerHTML = '<div><div>Loading Heelsville…</div><div class="bar"><i></i></div></div>';
document.body.appendChild(loading);
const bar = loading.querySelector('i')!;

const loaded = await loadCampus(import.meta.env.BASE_URL, (f) => (bar.style.width = `${f * 100}%`));
const game = new Game(canvas, loaded, { isTouch, debug });
loading.remove();

const hint = document.createElement('div');
hint.className = 'hint';
hint.textContent = isTouch ? 'Touch controls arrive in a later checkpoint' : 'WASD move · drag to look · wheel zoom · Space jump · Shift sprint';
ui.appendChild(hint);

game.start();
canvas.focus();
(window as unknown as { __hv: unknown }).__hv = { game, world: game.world };
