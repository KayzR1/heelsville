import '@fontsource/eb-garamond/latin-400.css';
import '@fontsource/eb-garamond/latin-400-italic.css';
import '@fontsource/eb-garamond/latin-600.css';
import '@fontsource/barlow-condensed/latin-500.css';
import '@fontsource/barlow-condensed/latin-600.css';
import './ui/ui.css';
import { loadCampus } from './world/loadCampus';
import { Game } from './game/Game';
import { QuestSystem } from './quests/QuestSystem';
import { Minimap } from './ui/Minimap';
import { TitleScreen } from './ui/TitleScreen';
import { Save } from './game/save';
import { TouchControls } from './ui/TouchControls';
import { activeDebugFlags } from './render/debugFlags';

/**
 * Boot: title card while the campus loads, then a slow flyover behind it
 * until Start. Add ?debug to the URL for fps / draw-call stats.
 */
const canvas = document.getElementById('game') as HTMLCanvasElement;
const ui = document.getElementById('ui')!;
const isTouch = matchMedia('(pointer: coarse)').matches;
const params = new URLSearchParams(location.search);
const debug = params.has('debug');

const peek = new Save().data;
const title = new TitleScreen(isTouch, peek.completed.length + peek.discovered.length > 0);
const loaded = await loadCampus(import.meta.env.BASE_URL, (f) => title.progress(f * 0.9));
const game = new Game(canvas, loaded, { isTouch, debug });
const quests = new QuestSystem(game);
const map = new Minimap(game, quests);
const touch = new TouchControls(game, canvas);
if (isTouch) { touch.enable(); game.hud.togglePanel(false); }

if (game.pipeline.opts.post === false) {
  const v = document.createElement('div');
  v.className = 'vignette';
  ui.prepend(v);
}
if (activeDebugFlags.length) {
  const f = document.createElement('div');
  f.className = 'debug-flags';
  f.textContent = activeDebugFlags.join(' · ');
  ui.appendChild(f);
}
const hint = document.createElement('div');
hint.className = 'hint';
ui.appendChild(hint);
game.hint = hint;
game.updateHint();

// behind the title: a slow orbit over McCorkle Place
const well = game.world.landmarks.get('oldWell')?.plan.anchor ?? { x: 0, z: 0 };
const wy = game.world.terrain.heightAt(well.x, well.z);
let orbit = 0;
game.locked = true;
game.camOverride = (dt, cam) => {
  orbit += dt * 0.05;
  cam.position.set(well.x + Math.cos(orbit) * 170, wy + 75, well.z + Math.sin(orbit) * 170);
  cam.lookAt(well.x, wy + 5, well.z);
};
game.start();

if (!params.has('skiptitle')) await title.ready();
title.hide();
game.camOverride = null;
game.locked = false;
game.unlockAudio();
ui.classList.add('playing');
canvas.focus();
game.hud.toast(`Find all ${quests.explorer.total} landmarks<small>${isTouch ? 'Tap the minimap for the map · Ram to fly' : 'Q quests · M map · F fly'}</small>`, 4200);

(window as unknown as { __hv: unknown }).__hv = { game, world: game.world, quests, map, touch };
