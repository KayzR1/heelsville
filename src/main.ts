import './ui/ui.css';
import { loadCampus } from './world/loadCampus';
import { Game } from './game/Game';

/**
 * Checkpoint 4: walk the campus or fly it as the ram (F). (Title screen, quests and the full UI come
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
ui.appendChild(hint);
game.hint = hint;
game.updateHint();

game.start();
canvas.focus();
(window as unknown as { __hv: unknown }).__hv = { game, world: game.world };
