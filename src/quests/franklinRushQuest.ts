import * as THREE from 'three';
import type { Quest, QuestSystem } from './QuestSystem';
import { findRoute } from './pathfind';
import { Crowd, Route } from '../fx/Crowd';
import { Bonfire, Fireworks, makeBeam } from '../fx/Celebration';
import { beep, cheer, firework } from '../audio/sfx';
import { fmtTime } from '../ui/Hud';
import { confetti } from '../ui/Confetti';

const FINISH_R = 12;

/**
 * Rush Franklin Street: after a win over Duke, students run from the Smith
 * Center to Franklin & Columbia. Countdown, timer, a crowd running the real
 * paths with you, no flying; at the corner a bonfire and fireworks.
 */
export class FranklinRushQuest implements Quest {
  readonly id = 'franklinRush';
  readonly title = 'Rush Franklin Street';
  running = false;
  private t = 0;
  private start = new THREE.Vector3();
  private finish = new THREE.Vector3();
  private route: Route | null = null;
  private crowd: Crowd | null = null;
  private beam: THREE.Group | null = null;
  private fire: Bonfire | null = null;
  private fireworks: Fireworks | null = null;
  private party = 0; // seconds of celebration left
  private nextBurst = 0;
  private linger = 0;

  constructor(private readonly qs: QuestSystem) {
    const g = qs.game, smith = g.world.landmarks.get('smithCenter');
    const fc = g.world.campus.places.franklinColumbia ?? g.world.landmarks.get('franklinStreet')?.plan.anchor;
    if (!smith?.built.interact || !fc) return;
    this.start.copy(smith.built.interact);
    this.finish.set(fc.x, g.world.terrain.heightAt(fc.x, fc.z), fc.z);
    qs.interactables.push({
      pos: this.start, radius: 4, label: 'Start the Franklin Street rush',
      enabled: () => !this.running && !this.crowd,
      onInteract: () => this.begin(),
    });
  }

  detail() {
    const best = this.qs.game.save.data.bestRush;
    return this.running ? 'Run to Franklin & Columbia!' : best ? `Best ${fmtTime(best)}. Start at the Smith Center.` : 'Start at the Smith Center after a win over Duke.';
  }

  private begin() {
    const g = this.qs.game, qs = this.qs;
    if (!this.route) {
      const pts = findRoute(g.world.campus, [this.start.x, this.start.z], [this.finish.x, this.finish.z]);
      this.route = new Route(pts ?? [[this.start.x, this.start.z], [this.finish.x, this.finish.z]]);
    }
    g.ramAllowed = false;
    g.locked = true;
    // face the route
    const a = this.route.at(12, { x: 0, z: 0, dx: 0, dz: 0 });
    const yaw = Math.atan2(-(a.x - this.start.x), -(a.z - this.start.z));
    g.teleport(this.start.x, this.start.z, yaw);
    g.rig.yaw = yaw; g.rig.pitch = 0.2;
    this.crowd = new Crowd(this.route, g.world.terrain, g.opts.isTouch ? 90 : 200, !g.opts.isTouch);
    this.crowdFrozen = true;
    g.scene.add(this.crowd.group);
    this.crowd.update(0, g.time);
    this.beam = makeBeam();
    this.beam.position.copy(this.finish);
    g.scene.add(this.beam);
    cheer(g.audio, 3);
    g.hud.showBanner('Carolina beats Duke!<small>Rush Franklin Street</small>', 2400);
    const count = (n: string, go = false) => qs.once(() => { g.hud.showBanner(n, go ? 900 : 0); beep(g.audio, go); });
    qs.run(
      qs.wait(2.6),
      count('3'), qs.wait(0.9), count('2'), qs.wait(0.9), count('1'), qs.wait(0.9), count('GO!', true),
      qs.once(() => {
        g.locked = false;
        this.running = true;
        this.crowdFrozen = false;
        this.t = 0;
        g.hud.toast('No flying: the ram is grounded for the rush', 2600);
        qs.refresh();
      }),
    );
  }
  private crowdFrozen = false;

  private arrive() {
    const g = this.qs.game, save = g.save, time = this.t;
    this.running = false;
    g.ramAllowed = true;
    g.hud.setTimer(null);
    g.hud.setWaypoint(null);
    const prev = save.data.bestRush, record = !prev || time < prev;
    if (record) { save.data.bestRush = time; save.write(); }
    const first = this.qs.complete(this.id, this.title);
    // party at the corner
    this.fire = new Bonfire();
    this.fire.group.position.copy(this.finish);
    this.fireworks = new Fireworks();
    g.scene.add(this.fire.group, this.fireworks.points);
    this.party = 14; this.nextBurst = 0.2; this.linger = 40;
    this.beam?.removeFromParent(); this.beam = null;
    cheer(g.audio, 6);
    g.walk.character.cheer = 1;
    confetti(document.body);
    g.hud.showResults(
      `<h2>${record ? 'New record!' : 'You made it!'}</h2><div class="big">${fmtTime(time)}</div>` +
      `<p>${prev ? `Best: ${fmtTime(record ? time : prev)}` : 'Smith Center to Franklin & Columbia'}</p>` +
      `<p><small>${first ? 'Quest complete. ' : ''}Bonfire's lit. Go Heels!</small></p>`,
      () => { g.walk.character.cheer = 0; },
    );
  }

  update(dt: number, time: number) {
    const g = this.qs.game;
    if (this.crowd && !this.crowdFrozen) this.crowd.update(dt, time);
    if (this.beam) {
      const ring = this.beam.getObjectByName('ring')!;
      ring.scale.setScalar(1 + 0.08 * Math.sin(time * 3));
    }
    if (this.running) {
      this.t += dt;
      g.hud.setTimer(this.t);
      const p = g.mode.position, dx = this.finish.x - p.x, dz = this.finish.z - p.z, d = Math.hypot(dx, dz);
      // arrow relative to where the camera looks
      const f = g.rig.forward(new THREE.Vector3());
      g.hud.setWaypoint(Math.atan2(dx * -f.z + dz * f.x, dx * f.x + dz * f.z), d, 'Franklin & Columbia');
      if (d < FINISH_R) this.arrive();
    }
    if (this.fire) this.fire.update(dt, time);
    if (this.fireworks) {
      this.fireworks.update(dt);
      if (this.party > 0) {
        this.party -= dt; this.nextBurst -= dt;
        if (this.nextBurst <= 0) {
          this.nextBurst = 0.6 + Math.random() * 0.7;
          const x = this.finish.x + (Math.random() - 0.5) * 50, z = this.finish.z + (Math.random() - 0.5) * 50, y = this.finish.y + 45 + Math.random() * 30;
          firework(g.audio);
          setTimeout(() => this.fireworks?.burst(x, y, z), 1000);
        }
      }
    }
    if (this.linger > 0) {
      this.linger -= dt;
      if (this.linger <= 0) this.cleanup();
    }
  }

  private cleanup() {
    this.crowd?.dispose(); this.crowd = null;
    this.fire?.group.removeFromParent(); this.fire = null;
    this.fireworks?.points.removeFromParent(); this.fireworks = null;
    this.qs.refresh();
  }
}
