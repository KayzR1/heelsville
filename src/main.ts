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
import { loadSettings } from './game/settings';
import { PauseMenu } from './ui/PauseMenu';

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
const settings = loadSettings();

// no WebGL 2: say so plainly instead of a blank page
const probe = document.createElement('canvas').getContext('webgl2');
if (!probe) {
  title.fail('This browser can\'t draw 3D graphics (WebGL 2 is off or unsupported). Try a current Chrome, Edge, Firefox or Safari, and check that hardware acceleration is on.');
  throw new Error('WebGL 2 unavailable');
}
probe.getExtension('WEBGL_lose_context')?.loseContext();

const loaded = await loadCampus(import.meta.env.BASE_URL, (f) => title.progress(f * 0.9)).catch((e) => {
  title.fail('The campus map didn\'t load. Check your connection and reload the page.');
  throw e;
});
let game: Game;
try {
  game = new Game(canvas, loaded, { isTouch, debug, lowGfx: settings.quality === 'auto' ? isTouch : settings.quality === 'low' });
} catch (e) {
  title.fail('The 3D view couldn\'t start on this device. Reloading sometimes helps; if not, try the Low graphics setting in another browser.');
  throw e;
}
canvas.addEventListener('webglcontextlost', (e) => {
  e.preventDefault();
  game.hud.toast('The graphics driver reset<small>Reload the page to keep playing</small>', 600000);
});
const quests = new QuestSystem(game);
const map = new Minimap(game, quests);
const touch = new TouchControls(game, canvas);
const pause = new PauseMenu(game, settings, ui, isTouch);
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
game.audio.setMuted(!settings.sound);
game.canPause = true;
ui.classList.add('playing');
canvas.focus();
game.hud.toast(`Find all ${quests.explorer.total} landmarks<small>${isTouch ? 'Tap the minimap for the map · Ram to fly' : 'Q quests · M map · F fly · Esc pause'}</small>`, 4200);

(window as unknown as { __hv: unknown }).__hv = { game, world: game.world, quests, map, touch, pause };
