import * as THREE from 'three';
import { extra, KNEEL } from '../beach';
import { ENVIRONMENTS, type Environment } from '../core/environment';
import { anglesTo } from '../core/flight';
import { PHYS } from '../core/physics';
import { buzz } from '../core/swarm';
import { COVER_NAME, GUNNER, REACTION_NAME, REACTIONS, runnerAt, SHOOTERS, SPOTS, TANK, TrenchMission, type Reaction, type TrenchDrone, type TrenchEvent } from '../core/trench';
import { DEPTH, DUGOUTS } from '../core/trenchmap';
import type { Vec3 } from '../core/math';
import type { Scene } from '../story';
import { SpecialUi, type SpecialHud } from '../ui/missions';
import type { Figure } from '../view/soldiers';
import type { TrenchView } from '../view/missions/trench';
import { at2, r2, rnd, SkyMission } from './base';

const ENV: Environment = { ...ENVIRONMENTS.overcast, label: '흐린 전선', rain: 0, fog: 0.0052, lowFog: 0.004, mist: 0.4 };
const SAY: Record<Reaction, { line: string; shout: string }> = {
  flee: { line: '① 대피 — 병사들이 엄폐호로 뜁니다', shout: '드론이다! 뛰어!' },
  rifle: { line: '② 소총 요격 — 드론을 겨눠 쏩니다', shout: '저기! 쏴서 떨어뜨려!' },
  jammer: { line: '③ 전파총 — 드론의 제어를 끊습니다', shout: '전파총 켠다!' },
  tank: { line: '④ 전차 피폭 — 들판의 전차를 보세요', shout: '전차 위에 드론!' },
};
const muzzle = new THREE.Vector3();

/** 현대 참호전: 드론 아래를 지나며 네 가지 반응을 눈과 귀로 확인한다 */
export class TrenchFront extends SkyMission<TrenchView> {
  readonly env = ENV;
  private mission: TrenchMission | null = null;
  private readonly ui = new SpecialUi();
  private figures: Figure[] = [];
  private smoke = 0;
  private stung = 0;

  get clock(): number {
    return this.mission ? this.mission.time + this.mission.outro : 0;
  }
  /** 두 발로 뛰므로 보병 전장이 그대로 돈다 */
  override get manned(): boolean {
    return false;
  }
  scene(): Scene | null {
    return null;
  }
  /** 화면에 세울 단역: 뛰는 둘, 사수 둘, 전파총 병사 */
  get cast(): Figure[] {
    return this.on ? this.figures : [];
  }
  protected async load(): Promise<TrenchView> {
    return new (await import('../view/missions/trench')).TrenchView();
  }
  protected begin(): void {
    const { game } = this;
    game.deploy('trench', 0, () => (this.mission = new TrenchMission(Date.now() % 1e6)), this.env);
    this.mission!.setup(game.sim);
    this.dress('special');
    document.body.dataset.sub = 'trench';
    game.placePlayer();
    this.figures = [...[0, 1].map((i) => extra(900 + i, 'ally', runnerAt(i, 0), PHYS.height)), ...SHOOTERS.map((p, i) => extra(910 + i, 'ally', p, PHYS.height)), extra(920, 'ally', GUNNER, PHYS.height)];
    for (const f of this.figures) f.yaw = 0;
    this.stung = 0;
    this.ui.reset();
    this.ui.say('참호를 따라 동쪽으로 · 드론이 오면 덮개 밑으로', 0, 6);
    game.input.lock();
    game.hud.banner('참호 · 드론전', 'ally');
  }
  override close(): void {
    if (this.on) delete document.body.dataset.sub;
    super.close();
  }

  protected tick(dt: number): void {
    const { game } = this;
    const m = this.mission!;
    for (const e of m.events.splice(0)) this.onTrench(e, m);
    this.pose(m);
    this.burnTank(m, dt);
    if (game.phase !== 'playing') return;
    const { position: ear } = game.camera;
    const near = m.active.length ? m.active.reduce((a, b) => (Math.hypot(a.x - ear.x, a.z - ear.z) < Math.hypot(b.x - ear.x, b.z - ear.z) ? a : b)) : null;
    // 네 날개 드론 하나도 머리 위에서는 크게 들린다
    game.sound.buzz(near ? Math.min(1, buzz(m.active, ear) * 3.2) * (m.cover === 'roof' ? 0.5 : 1) : 0, near ? game.distPan(near.x, near.y, near.z)[1] : 0);
    game.sound.jamming(m.jamming ? 1 / (1 + Math.hypot(GUNNER.x - ear.x, GUNNER.z - ear.z) / 14) : 0);
  }
  private drone(role: Reaction): TrenchDrone | null {
    return this.mission!.drones.find((d) => d.role === role && d.mode !== 'gone') ?? null;
  }
  /** 단역의 몸짓을 규칙의 시계에 맞춘다 */
  private pose(m: TrenchMission): void {
    const [a, b, s1, s2, gunner] = this.figures as [Figure, Figure, Figure, Figure, Figure];
    const flee = m.scenes.get('flee')?.t ?? 0;
    for (const [i, f] of [a, b].entries()) {
      const r = runnerAt(i, flee);
      const done = flee > 1 && !r.moving;
      Object.assign(f, { x: r.x, y: r.y, z: r.z, yaw: done ? 0.4 + i : r.moving ? r.yaw : 0, height: done ? KNEEL : PHYS.height });
    }
    const aim = (f: Figure, d: TrenchDrone | null, idle: number): void => {
      if (d) Object.assign(f, anglesTo({ x: f.x, y: f.y + 1.45, z: f.z }, d), { ads: 1 });
      else Object.assign(f, { yaw: idle, pitch: 0.12, ads: 0 });
    };
    const target = this.drone('rifle');
    aim(s1, target, 0.2);
    aim(s2, target, -0.3);
    aim(gunner, this.drone('jammer'), -0.1);
  }
  private burnTank(m: TrenchMission, dt: number): void {
    if (m.burning < 0 || (this.smoke -= dt) > 0) return;
    this.smoke = 0.05;
    const at = { x: TANK.to, y: DEPTH + 1.8, z: TANK.z };
    const hot = m.cooked < 0 || m.cooked < 9;
    if (Math.random() < 0.8) this.puff({ x: at.x + rnd(0.7), y: at.y, z: at.z + rnd(0.7) }, m.cooked > 0 ? 2.6 : 1.5, true, hot, 0, 4);
    // 해치에서 뿜는 불기둥: 유폭 직전부터 몇 초
    if (m.cooked > -0.8 && m.cooked < 2.4) for (let i = 0; i < 3; i++) this.game.fx.emit({ x: at.x + rnd(0.3), y: at.y + 0.3, z: at.z + rnd(0.3), vx: rnd(1.4), vy: 9 + Math.random() * 7, vz: rnd(1.4), life: 0.45, size: 1.4, grow: 1.6, color: i ? 0xff8a2c : 0xffe08a, add: 1 });
  }

  private onTrench(e: TrenchEvent, m: TrenchMission): void {
    const { game, ui } = this;
    const { fx, sound, hud, sim } = game;
    const pan = (p: Vec3): [number, number] => game.distPan(p.x, p.y, p.z);
    switch (e.t) {
      case 'start': {
        const who = { flee: this.figures[0]!, rifle: this.figures[2]!, jammer: this.figures[4]!, tank: null }[e.kind];
        const at = who ?? { x: TANK.to, y: DEPTH, z: TANK.z };
        ui.say(SAY[e.kind].line, m.time, 5);
        if (who) hud.callout({ team: 'ally', alive: true, x: who.x, y: who.y, z: who.z }, SAY[e.kind].shout, sim.time);
        return sound.shout(...pan(at), false);
      }
      case 'seen':
        ui.say(`${REACTION_NAME[e.kind]} 확인 · ${m.seen.size}/4`, m.time, 3);
        return sound.squelch();
      case 'shot': {
        const f = this.figures.slice(2, 4).reduce((a, b) => (Math.abs(a.x - e.from.x) < Math.abs(b.x - e.from.x) ? a : b));
        f.shotAt = this.clock;
        fx.muzzle(muzzle.set(e.from.x, e.from.y, e.from.z), 0.5, 12);
        fx.tracerLine(muzzle, e.to, 0xffc766);
        return sound.gun('rifle', ...pan(e.from));
      }
      case 'jam':
        return e.on ? ui.say('전파 방사 — 드론이 비틀거립니다', m.time, 3) : undefined;
      case 'hunter':
        return sound.alarm();
      case 'spark':
        return this.sparks(e.at, 6);
      case 'down':
        ui.say(e.by === 'player' ? '드론 격추' : e.by === 'jammer' ? '제어 상실 — 추락' : '소총에 맞아 추락', m.time, 2.4);
        if (e.by === 'player') sound.kill(true);
        return sound.clang(...pan(e.at));
      case 'blast': {
        const [d, p] = pan(e.at);
        fx.explosion(e.at.x, Math.max(e.at.y, 0.1), e.at.z, e.at.y < DEPTH + 0.6, e.big, e.big ? 1.3 : 0.8);
        this.jolt(Math.min(0.8, 7 / (d + 5)));
        return sound.explosion(d, p, e.big);
      }
      case 'cook': {
        const [d, p] = pan(e.at);
        this.blast(e.at, 2.2);
        fx.explosion(e.at.x, e.at.y, e.at.z, false, true, 1.8);
        fx.debris(e.at.x, e.at.y, e.at.z, 0, 1, 0, 0x3a3532, 26, 0.34, 15, 3, DEPTH, [1, 0.35, 1.8]);
        ui.say('유폭 — 포탑이 날아갔습니다', m.time, 3.4);
        this.jolt(0.7);
        return sound.explosion(d * 0.6, p, true);
      }
      case 'struck':
        if (m.time < this.stung) return;
        this.stung = m.time + 0.5;
        ui.warn(e.cover === 'roof' ? '덮개가 막았습니다' : e.cover === 'trench' ? '파편 — 숙이거나 덮개 밑으로' : '직격 — 노출됐습니다', m.time, 1.8);
        return e.cover === 'roof' ? undefined : ui.hurt();
      case 'done':
        game.hud.banner('네 반응 확인 · 엄폐호 도착', 'ally');
        this.won = true;
        return this.end.won(this.record());
      case 'fail':
        return sound.lost();
    }
  }

  private hud(m: TrenchMission): SpecialHud {
    const { sim } = this.game;
    const p = sim.player;
    const hunter = m.drones.filter((d) => d.role === 'hunter' && d.mode !== 'gone' && d.mode !== 'fall');
    const next = m.running ?? m.next;
    const goal = DUGOUTS.at(-1)!;
    const to = next ? SPOTS[next].see : { x: (goal.x0 + goal.x1) / 2, y: 0, z: (goal.z0 + goal.z1) / 2 };
    const dist = Math.round(Math.hypot(to.x - p.x, to.z - p.z));
    const roof = DUGOUTS.map((d) => ({ x: (d.x0 + d.x1) / 2, y: 1.2, z: (d.z0 + d.z1) / 2 })).sort((a, b) => Math.hypot(a.x - p.x, a.z - p.z) - Math.hypot(b.x - p.x, b.z - p.z))[0]!;
    const hunted = hunter.length > 0 && !m.over;
    return {
      time: this.clock, stage: '참호 · 드론전', count: `반응 ${m.seen.size}/4`, cover: { label: COVER_NAME[m.cover], safe: m.cover === 'roof' },
      goal: m.done ? '엄폐호에 닿았습니다' : m.failed ? '쓰러졌습니다' : m.running ? SAY[m.running].line : next ? `동쪽으로 — ${REACTION_NAME[next]} 지점 ${dist}m` : `동쪽 끝 엄폐호로 — ${dist}m`,
      data: REACTIONS.map((k) => [REACTION_NAME[k].replace('소총 요격', '소총').replace('전차 피폭', '전차'), m.seen.has(k) ? '확인' : m.running === k ? '진행' : '—'] as const),
      warn: hunted ? (m.cover === 'roof' ? '드론 접근 — 덮개 밑 유지' : '드론이 노립니다 — 덮개 밑으로') : null,
      goals: m.over ? [] : [...(dist > 3 ? [{ at: { x: to.x, y: 1.6, z: to.z }, label: `${dist}m` }] : []), ...(hunted && m.cover !== 'roof' ? [{ at: roof, label: '덮개' }] : [])],
      foes: m.over ? [] : hunter.slice(0, 3).map((d) => ({ at: d, label: '드론' })), hp: p.hp,
    };
  }
  override record(): object {
    const m = this.mission!;
    return { sec: r2(m.time), seen: m.seen.size, downed: m.downed, byPlayer: m.count.player, struck: m.struck };
  }
  /** 네 장면을 모두 본 것으로 치고 엄폐호에 닿는다 (자동 검증용) */
  complete(): boolean {
    const m = this.mission;
    if (!this.on || !m || m.over) return false;
    for (const k of REACTIONS) m.seen.add(k);
    m.finish();
    return true;
  }
  /** 다음 반응 지점으로 가서 튼다. 다 보았으면 끝낸다. (자동 검증용) */
  advance(): boolean {
    const m = this.mission;
    if (!this.on || !m || m.over) return false;
    return m.next ? this.play(m.next) : this.complete();
  }
  /** 장면 하나를 가장 잘 보이는 자리에서 처음부터 튼다 */
  play(kind: Reaction): boolean {
    const m = this.mission;
    if (!this.on || !m || m.over) return false;
    const { sim } = this.game;
    const { see, look } = SPOTS[kind];
    Object.assign(sim.player, see, { vx: 0, vy: 0, vz: 0, ...anglesTo({ x: see.x, y: see.y + 1.6, z: see.z }, look) });
    this.game.placePlayer();
    m.play(kind);
    return true;
  }
  camera(): void {
    /* 보병의 눈은 Game이 맡는다 */
  }
  focus(out: THREE.Vector3): void {
    const { x, y, z } = this.game.sim.player;
    out.set(x, y, z);
  }
  draw(): void {
    const { game } = this;
    const m = this.mission!;
    const gunner = this.figures[4]!;
    game.troops.muzzle(gunner, muzzle);
    this.view?.update(m, muzzle, this.drone('jammer'), game.world.time.value);
    this.ui.update(this.hud(m), game.camera);
  }
  state() {
    const m = this.on ? this.mission : null;
    if (!m) return { state: 'idle' };
    const { player: p } = this.game.sim;
    const seen = (k: Reaction) => ({ seen: m.seen.has(k), running: m.running === k, sec: r2(m.scenes.get(k)?.t ?? 0) });
    return {
      state: m.done ? 'won' : m.failed || !p.alive ? 'lost' : 'playing', sec: r2(m.time), hp: Math.max(0, Math.ceil(p.hp)), cover: m.cover, player: at2(p), hunted: m.hunted, struck: m.struck,
      reactions: {
        flee: { ...seen('flee'), count: m.count.fled, runners: [0, 1].map((i) => ((r) => ({ ...at2(r), moving: r.moving }))(runnerAt(i, m.scenes.get('flee')?.t ?? 0))) },
        rifle: { ...seen('rifle'), count: m.count.shotDown, shots: m.scenes.get('rifle')?.fired ?? 0 },
        jammer: { ...seen('jammer'), count: m.count.jammed, jamming: m.jamming, wobble: r2(this.drone('jammer')?.wobble ?? 0) },
        tank: { ...seen('tank'), count: m.count.tankHits, burning: m.burning >= 0, cooked: m.cooked >= 0 },
      },
      seen: m.seen.size, drones: m.active.map((d) => ({ role: d.role, mode: d.mode, ...at2(d) })), droneCount: m.active.length, spawned: m.spawned, downed: m.downed,
    };
  }
}
