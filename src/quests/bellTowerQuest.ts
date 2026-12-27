import * as THREE from 'three';
import { ease, type Quest, type QuestSystem } from './QuestSystem';
import { peal, westminster } from '../audio/bell';
import { confetti } from '../ui/Confetti';

/**
 * Ring the Bell Tower: the camera spirals up the tower to the belfry, you ring
 * the bell, and it plays the Westminster chime with the hour if it's within two
 * minutes of the hour on your clock (a short peal otherwise), then rides back down.
 */
export class BellTowerQuest implements Quest {
  readonly id = 'bellTower';
  readonly title = 'Ring the Bell Tower';
  private ready = false;
  private ringing = false;

  constructor(private readonly qs: QuestSystem) {
    const g = qs.game, tower = g.world.landmarks.get('bellTower');
    const bell = tower?.built.parts?.bell;
    if (!tower?.built.interact || !bell) return;
    const spot = tower.built.interact.clone();
    qs.interactables.push({
      pos: spot, radius: 3.5, label: 'Climb the Bell Tower',
      enabled: () => true,
      onInteract: () => this.climb(bell, spot),
    });
    g.keyHandlers.push((code) => {
      if (this.ready && (code === 'KeyE' || code === 'Enter' || code === 'Space')) { this.ring(); return true; }
      return false;
    });
    g.hud.onAction = () => { if (this.ready) this.ring(); };
  }

  detail() { return this.qs.game.save.isDone(this.id) ? 'Rung. On the hour, it chimes the hour.' : 'Climb up and ring it (try on the hour).'; }

  private bell!: THREE.Object3D;
  private top = new THREE.Vector3();
  private base = new THREE.Vector3();
  private startAngle = 0;

  /** camera on a spiral around the tower: t = 0 at the base, 1 at the belfry */
  private spiral(t: number, cam: THREE.PerspectiveCamera) {
    const e = ease(t), a = this.startAngle + e * Math.PI * 2.4, r = 16 - 6.5 * e;
    const y = this.base.y + 2 + (this.top.y + 2 - this.base.y - 2) * e;
    cam.position.set(this.top.x + Math.cos(a) * r, y, this.top.z + Math.sin(a) * r);
    cam.lookAt(this.top.x, this.base.y + 6 + (this.top.y - 1 - this.base.y - 6) * Math.min(1, e * 1.3), this.top.z);
  }

  private climb(bell: THREE.Object3D, spot: THREE.Vector3) {
    const g = this.qs.game;
    this.bell = bell;
    bell.updateWorldMatrix(true, false);
    bell.getWorldPosition(this.top);
    this.base.set(this.top.x, spot.y, this.top.z);
    this.startAngle = Math.atan2(g.camera.position.z - this.top.z, g.camera.position.x - this.top.x);
    g.locked = true;
    g.camOverride = (_dt, cam) => this.spiral(0, cam);
    let t = 0;
    this.qs.run((dt) => {
      t = Math.min(1, t + dt / 3.2);
      g.camOverride = (_d, cam) => this.spiral(t, cam);
      if (t < 1) return false;
      this.ready = true;
      g.hud.setAction('Ring the bell');
      return true;
    });
  }

  private ring() {
    const g = this.qs.game;
    this.ready = false;
    g.hud.setAction(null);
    this.ringing = true;
    // Westminster on the hour (two minutes either side), by the player's own clock
    const now = new Date(), m = now.getMinutes();
    const onHour = m >= 58 || m <= 2;
    let hour = now.getHours() + (m >= 58 ? 1 : 0);
    hour = hour % 12 || 12;
    g.audio.unlock();
    const dur = onHour ? westminster(g.audio, hour) : peal(g.audio);
    g.hud.toast(onHour ? `Westminster chime · ${hour} o'clock` : 'Ding, dong!', 3000);
    const swingFor = Math.min(dur, onHour ? 24 : 5);
    let t = 0, skip = false, lastSwing = 1;
    const skipKey = (code: string) => { if (this.ringing && t > 2 && (code === 'KeyE' || code === 'Escape')) { skip = true; return true; } return false; };
    g.keyHandlers.push(skipKey);
    const orbit0 = Math.atan2(g.camera.position.z - this.top.z, g.camera.position.x - this.top.x);
    this.qs.run(
      (dt) => {
        t += dt;
        this.bell.rotation.z = 0.55 * Math.sin(t * 2.4) * Math.exp(-t * 0.12);
        // the clapper hits at each end of the swing: you feel it up here
        const swing = Math.cos(t * 2.4);
        if (swing * lastSwing < 0) g.rig.shake(0.16 * Math.exp(-t * 0.12));
        lastSwing = swing;
        g.camOverride = (_d, cam) => {
          const a = orbit0 + t * 0.12;
          cam.position.set(this.top.x + Math.cos(a) * 9.5, this.top.y + 2, this.top.z + Math.sin(a) * 9.5);
          cam.lookAt(this.top.x, this.top.y - 1, this.top.z);
        };
        if (t > 1.5 && t < 1.6) g.hud.toast('<small>E to come down</small>', 2500);
        return t >= swingFor || skip;
      },
      (() => {
        let d = 1, settle = this.bell.rotation.z;
        this.startAngle = orbit0 + t * 0.12 - Math.PI * 2.4; // so the ride down continues the orbit
        return (dt: number) => {
          d = Math.max(0, d - dt / 2.6);
          settle *= 0.94; this.bell.rotation.z = settle;
          g.camOverride = (_x, cam) => this.spiral(d, cam);
          return d === 0;
        };
      })(),
      this.qs.once(() => {
        this.bell.rotation.z = 0;
        this.ringing = false;
        g.keyHandlers.splice(g.keyHandlers.indexOf(skipKey), 1);
        g.camOverride = null;
        g.rig.snapTo(g.walk.focus);
        g.locked = false;
        if (this.qs.complete(this.id, this.title)) { g.hud.toast('Bell Tower rung!<small>Quest complete</small>', 3200, 'big'); confetti(document.body, 90); }
      }),
    );
  }
}
