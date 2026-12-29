import * as THREE from 'three';
import { CRAFTS } from './core/landing';
import { SHORE } from './core/landmap';
import { mulberry32, type Vec3 } from './core/math';
import { PHYS } from './core/physics';
import { FirstWave, RUNNERS } from './core/firstwave';
import { Resistance, type Post } from './core/resistance';
import type { GameEvent } from './core/sim';
import type { Game } from './game';
import type { Figure } from './view/soldiers';

const muzzle = new THREE.Vector3();
const rnd = (a: number): number => (Math.random() * 2 - 1) * a;
const SHOUTS = ['맞았다! 끌어내!', '엎드려!', '여기 한 명 쓰러졌어!'] as const;
export const KNEEL = 1.2;

/** 단역의 이름표는 매치의 병사 번호와 겹치지 않는다 */
export const extra = (id: number, team: Figure['team'], at: Vec3, height: number): Figure => ({
  id, team, ...at, yaw: -Math.PI / 2, pitch: 0, height, alive: true, ads: 0, diedAt: 0, shotAt: -9, hurtAt: -9, chute: false,
  brain: { windT: 0 }, loadout: { reloadT: 0, def: { id: 'rifle' } },
});

/**
 * 상륙 해변의 연출. 첫 파도의 희생(core/firstwave)과 남은 저항(core/resistance)을 Game의 화면과 소리에 잇는다.
 * 규칙에는 끼지 않는다: 아무도 다치지 않고 점수도 없다.
 */
export class Beach {
  wave: FirstWave | null = null;
  holdout: Resistance | null = null;
  private runners: Figure[] = [];
  private foes: Figure[] = [];
  private due = 0;
  private told = false;

  constructor(private readonly game: Game) {}

  open(): void {
    this.wave = new FirstWave();
    // 판마다 같은 씨앗: 같은 시각에는 같은 연출이 나온다
    this.holdout = new Resistance(mulberry32(1011));
    this.runners = RUNNERS.map((_, i) => extra(900 + i, 'ally', this.wave!.runner(i), PHYS.height));
    this.foes = this.holdout.posts.map((p, i) => extra(950 + i, 'enemy', p.at, KNEEL));
    this.told = false;
  }
  close(): void {
    this.wave = this.holdout = null;
    this.runners = this.foes = [];
  }

  /** 지금 화면에 세울 단역. 저항이 끝나면 방벽 위는 비고, 쓰러진 전우는 남는다. */
  get cast(): Figure[] {
    const { wave, holdout } = this;
    if (!wave) return [];
    const { boat } = this.game;
    return [...boat.cast(wave.clock), ...(boat.offshore ? [] : this.runners.filter((_, i) => wave.seen(i))), ...(holdout!.active ? this.foes : [])];
  }
  get clock(): number {
    return this.wave?.clock ?? 0;
  }

  step(dt: number): void {
    const { game, wave, holdout } = this;
    if (!wave || !holdout || game.manned) return;
    const { sim, landing, boat } = game;
    const live = game.phase === 'playing';
    // 바다를 건너는 동안의 일은 상륙 대본이 전한다. 여기서는 시계만 맞춘다.
    const offshore = boat.offshore;
    const events = wave.step(landing.active ? Math.max(0, boat.act.wave - wave.clock) : dt);
    for (const e of offshore ? [] : events) {
      if (e.t === 'fall') this.fall(e.i, e.at, live);
      else if (e.t === 'hit') this.boom(e.at, live);
    }
    this.runners.forEach((r, i) => {
      if (r.alive) Object.assign(r, wave.runner(i), wave.down(i) && { alive: false, diedAt: RUNNERS[i]!.falls });
    });
    this.burn(dt);
    if (offshore) return;

    if (sim.front && (sim.front.stage > 1 || sim.front.done)) holdout.stop();
    const me = landing.active ? game.camera.position : sim.player;
    const foes = [...this.runners.filter((r, i) => r.alive && wave.seen(i)), ...sim.soldiers.filter((s) => s.team === 'ally' && s.alive && s.x < -8)];
    for (const e of holdout.step(dt, foes, me)) {
      if (e.t === 'shell') game.shell(e.x, e.z);
      else this.fire(e.post, e.to, live);
    }
    this.foes.forEach((f, i) => {
      const p = holdout.posts[i]!;
      if (f.alive && p.downT > 0) Object.assign(f, { alive: false, diedAt: wave.clock });
      else if (!f.alive && !(p.downT > 0)) f.alive = true;
      f.yaw = p.yaw;
      f.pitch = p.pitch;
    });
    if (this.told || !live || landing.active || !holdout.active || sim.pillboxes.some((b) => b.alive && b.def.offAt)) return;
    this.told = true;
    game.radio.say('holdout', sim.time);
  }

  /** 플레이어의 총알과 폭발이 방벽 위의 자리를 잠재운다 */
  hear(e: GameEvent): void {
    const { holdout, game } = this;
    if (!holdout?.active) return;
    if (e.t === 'explosion') holdout.blast(e).forEach((p) => this.hush(p));
    else if (e.t === 'shot' && !e.who.brain) {
      const eye = game.sim.eye(e.who);
      for (const to of e.impacts) {
        const p = holdout.struck(eye, to);
        if (!p) continue;
        this.hush(p);
        game.hud.hit(false, true);
      }
    }
  }
  private hush({ at }: Post): void {
    this.game.fx.impact(at.x - 0.2, at.y + 0.9, at.z, -1, 0, 0, 'flesh');
  }

  private fire(p: Post, to: Vec3, live: boolean): void {
    const { fx, sound } = this.game;
    const nest = p.kind === 'nest';
    const reach = nest ? 1.9 : 1;
    muzzle.set(p.at.x - Math.sin(p.yaw) * reach, p.at.y + (nest ? 0.68 : 0.95), p.at.z - Math.cos(p.yaw) * reach);
    fx.muzzle(muzzle, nest ? 1.3 : 0.9, 0);
    fx.tracerLine(muzzle, to, 0xffa04a);
    this.foes[this.holdout!.posts.indexOf(p)]!.shotAt = this.clock;
    this.game.splat({ ...to, y: to.x < SHORE ? 0.1 : 0 });
    if (!live) return;
    const [d, pan] = this.game.distPan(p.at.x, p.at.y, p.at.z);
    if (nest) sound.pillbox(d, pan);
    else sound.gun('rifle', d, pan);
  }
  private fall(i: number, at: Vec3, live: boolean): void {
    const { game } = this;
    game.fx.impact(at.x, 1.15, at.z, 1, 0.3, 0, 'flesh');
    for (let k = 0; k < 3; k++) game.splat({ x: at.x + rnd(1.2), y: 0, z: at.z + rnd(1.2) });
    if (!live) return;
    game.sound.cry(...game.distPan(at.x, 1.4, at.z));
    // 연출 동안에는 자막이, 그 뒤에는 말풍선과 무전이 전한다
    if (game.landing.active) return;
    game.hud.callout({ team: 'ally', alive: true, ...at }, SHOUTS[i % SHOUTS.length]!, game.sim.time);
    game.radio.say('manDown', game.sim.time);
  }
  /** 옆 배가 포탄에 맞았다 */
  boom(at: Vec3, live: boolean): void {
    const { game } = this;
    game.fx.explosion(at.x + 1, at.y, at.z, false, true);
    game.world.coast!.shell(at.x + 3, 0, at.z + (at.z > 0 ? 5 : -5), false);
    if (!live) return;
    const [d, pan] = game.distPan(at.x, at.y, at.z);
    game.sound.explosion(d, pan, true);
    game.sound.shell(d, pan);
    game.trauma = Math.max(game.trauma, 0.4);
    game.radio.say('boatDown', game.sim.time);
  }

  /** 맞은 배의 불길과 연기 기둥. 가라앉은 뒤에도 잔불과 연기는 남는다. */
  private burn(dt: number): void {
    const { fx } = this.game;
    // 느린 화면에서도 기둥이 끊기지 않게 밀린 몫까지 뿜는다
    for (this.due += dt * 11; this.due >= 1; this.due--) {
      CRAFTS.forEach((c, id) => {
        const { act } = this.game.boat;
        const w = (id === 1 && act.sinking) || this.wave!.wreck(id);
        if (!w) return;
        const x = c.x - act.off(id);
        const y = Math.max(0.2, 1.7 - w.drop);
        if (Math.random() < 1.1 - w.k * 0.5) fx.emit({ x: x - 0.5 + rnd(3.6 - w.k * 1.6), y, z: c.z + rnd(1.5), vx: rnd(0.5), vy: 2.4 + Math.random() * 2.2, vz: rnd(0.5), life: 0.6 + Math.random() * 0.5, size: 1.9 - w.k * 0.8, grow: 0.3, color: Math.random() < 0.5 ? 0xff6a1a : 0xffa234, alpha: 0.8, add: 0.35, drag: 0.9 });
        if (Math.random() < 0.72 - w.k * 0.22) fx.emit({ x: x - 2 + rnd(1.6), y: y + 1, z: c.z + rnd(1.1), vx: -0.6 + rnd(0.3), vy: 3 + Math.random() * 1.6, vz: 0.7 + rnd(0.3), life: 6 + Math.random() * 2.5, size: 2.2, grow: 2.4, color: Math.random() < 0.6 ? 0x26211f : 0x453d39, alpha: 0.66, drag: 0.1 });
      });
    }
  }

  state(): { resistance: ReturnType<Resistance['state']>; allyFallen: number; boats: ReturnType<FirstWave['boats']> } {
    const left = this.game.sim.pillboxes.filter((b) => b.alive).length;
    return {
      resistance: this.holdout?.state(left) ?? { active: false, mgnests: 0, infantry: 0, shells: 0, pillboxesAlive: left },
      allyFallen: this.wave?.fallen ?? 0,
      boats: (this.wave ?? new FirstWave()).boats(),
    };
  }
}
