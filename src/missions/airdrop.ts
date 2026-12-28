import * as THREE from 'three';
import { extra, KNEEL } from '../beach';
import { AirdropMission, type AirdropEvent } from '../core/airdrop';
import { Battery, GUNS, type BatteryEvent } from '../core/battery';
import { airdropScene } from '../core/campaign10';
import type { Dialogue } from '../core/dialogue';
import { ENVIRONMENTS } from '../core/environment';
import { LINE_X } from '../core/fieldmap';
import { clamp } from '../core/math';
import { makeBody } from '../core/physics';
import { CAMPAIGN10, type Scene } from '../story';
import { AirdropUi } from '../ui/missions';
import type { AirdropView } from '../view/missions/airdrop';
import type { Figure } from '../view/soldiers';
import { at2, r2, rnd, SkyMission } from './base';

/** 플레이어와 분대가 서는 참호 자리 */
const POSTS = [[-7, 0], [-13, 1], [-20, 1], [9, 1], [15, 1], [22, 1], [28, 1], [-28, 1]] as const;

const muzzle = new THREE.Vector3();

/** 제5막 적 공수 저지. 보병 전장 위에 낙하산 무리를 얹는다. */
export class AirdropFront extends SkyMission<AirdropView> {
  readonly env = ENVIRONMENTS.dusk;
  private mission: AirdropMission | null = null;
  private readonly ui = new AirdropUi();
  /** 아군 대공포. 적 수송기만 노리고 규칙에는 끼지 않는다. */
  private battery = new Battery();
  private readonly rounds = GUNS.map(() => 0);
  /** 포좌 곁에서 탄약을 대는 병사 */
  readonly cast: readonly Figure[] = GUNS.map(({ x, z }, i) => ({ ...extra(980 + i, 'ally', { x: x + 0.3, y: 0, z: z + (i % 2 ? -1.75 : 1.75) }, KNEEL), pitch: 0.2 }));
  private windT = 0;
  private gunT = 3;

  get clock(): number {
    return this.mission!.drop.time;
  }
  /** 총을 든 채로 싸우므로 보병 전장이 그대로 돈다 */
  override get manned(): boolean {
    return false;
  }
  scene(d: Dialogue): Scene | null {
    return airdropScene(this.mission!.drop, d);
  }
  protected async load(): Promise<AirdropView> {
    return new (await import('../view/missions/airdrop')).AirdropView();
  }

  protected begin(): void {
    const { game } = this;
    game.deploy('field', 0, (layout) => (this.mission = new AirdropMission(layout, Date.now() % 1e6)), this.env);
    this.battery = new Battery();
    this.view?.clear();
    this.dress('airdrop');
    this.station();
    this.ui.reset();
    game.input.lock();
    game.hud.banner('제5막 · 적 공수 저지', 'ally');
  }
  /** 분대를 참호에 세우고 들판을 바라보게 한다 */
  private station(): void {
    const { sim } = this.game;
    const team = [sim.player, ...sim.soldiers.filter((s) => s.brain && s.team === 'ally')];
    team.forEach((s, i) => {
      const [z] = POSTS[i % POSTS.length]!;
      Object.assign(s, makeBody(LINE_X + 4.7, 0, z), { yaw: -Math.PI / 2, pitch: 0 });
      if (s.brain) s.brain.repathT = 0;
    });
    this.game.placePlayer();
    // 고개를 들면 바로 하늘이다
    this.game.input.state.pitch = 0.16;
  }

  protected tick(dt: number): void {
    const { game } = this;
    const { drop } = this.mission!;
    for (const e of drop.events.splice(0)) this.on5(e);
    for (const e of this.battery.step(dt, drop)) this.onAA(e);
    this.burn(dt, this.battery.plan, (id) => this.battery.plane(id));
    if (game.phase !== 'playing') return;
    const near = this.view?.planes(game.camera.position, this.battery) ?? null;
    game.sound.props(near === null ? null : 'transport', near ?? 0);
    // 머리 위 천이 바람에 펄럭이고 먼 데서 총성이 이어진다
    if ((this.windT -= dt) <= 0) {
      this.windT = 0.5 + Math.random() * 0.7;
      const j = drop.falling[Math.floor(Math.random() * drop.falling.length)];
      if (j) game.sound.flap(...game.distPan(j.x, j.y + 6, j.z));
    }
    if ((this.gunT -= dt) <= 0) {
      this.gunT = 2.5 + Math.random() * 4;
      game.sound.farGun(rnd(0.8));
    }
  }
  private onAA(e: BatteryEvent): void {
    const { game, view } = this;
    const { sound, fx } = game;
    if (!view) return;
    if (e.t === 'shot') {
      const n = this.rounds[e.gun]!++;
      view.fired(e.gun);
      view.muzzle(e.gun, n % 2, muzzle);
      fx.muzzle(muzzle, 2.4, 0);
      fx.tracerLine(muzzle, e.to, GUNS[e.gun]!.tracer, 2.6);
      // 네 문이 함께 쏘아도 소리가 뭉치지 않게 두 발에 한 번만 낸다
      if (n % 2) sound.pillbox(...game.distPan(muzzle.x, muzzle.y, muzzle.z));
      if (e.burst) this.flak(e.to, 0.62);
      return;
    }
    const at = this.battery.plane(e.id);
    const [d, pan] = game.distPan(at.x, at.y, at.z);
    if (e.t === 'blast') return this.crash({ ...at, y: 0.5 });
    this.blast(at, e.t === 'hit' ? 1.8 : 1.1);
    if (e.t === 'fall') return sound.strafe(d, pan);
    sound.airburst(d, pan, true);
    this.ui.say(`아군 대공포, 적 수송기 격추 ${this.battery.downed}대`, this.clock, 2.4);
    this.chat(CAMPAIGN10.lines.battery);
  }
  private on5(e: AirdropEvent): void {
    const { game, ui } = this;
    const { sound, fx, hud } = game;
    const { drop } = this.mission!;
    switch (e.t) {
      case 'wave':
        this.battery.pass();
        ui.alert('낙하산 편대 진입', drop.time);
        ui.say(`${e.no}/${drop.waves}번째 무리 — ${e.count}명`, drop.time);
        return sound.siren();
      case 'jump':
        return sound.canopy(...game.distPan(e.who.x, e.who.y, e.who.z));
      case 'downed':
        if (!e.who.mine) return;
        ui.say(`낙하 저지 ${drop.downed}/${drop.total}`, drop.time, 1.6);
        return drop.mine % 4 === 1 ? this.chat(CAMPAIGN10.lines.airdrop) : undefined;
      case 'land':
      case 'crash': {
        const { x, z } = e.who;
        for (let i = 0; i < 9; i++) fx.emit({ x: x + rnd(0.7), y: 0.2, z: z + rnd(0.7), vx: rnd(1.8), vy: 0.9 + Math.random(), vz: rnd(1.8), life: 1.2, size: 0.6, grow: 1.5, color: 0xb39c72, alpha: 0.42, drag: 1.8 });
        sound.thud(...game.distPan(x, 0, z));
        if (e.t === 'land') ui.say('적 착지 — 방어선으로 다가온다', drop.time, 1.8);
        return;
      }
      case 'line':
        ui.pulse();
        if (e.hp < 100) sound.cover('sandbag', false, 14, rnd(0.6));
        return;
      case 'done':
        hud.banner('방어선 사수!', 'ally');
        sound.captured();
        this.won = true;
        return this.end.won(this.record());
      case 'fail':
        hud.banner('방어선이 뚫렸다', 'enemy');
        return sound.lost();
    }
  }

  camera(): void {
    /* 보병의 눈은 Game이 맡는다 */
  }
  focus(out: THREE.Vector3): void {
    out.set(LINE_X, 0, 0);
  }
  draw(dt: number): void {
    const { drop } = this.mission!;
    this.view?.update(drop, this.battery, dt, this.game.world.time.value);
    this.ui.update(drop);
  }

  record() {
    const { drop } = this.mission!;
    return { downed: drop.downed, landed: drop.landed, total: drop.total, line: Math.ceil(drop.lineHp), accuracy: clamp(this.game.record.accuracy / 100, 0, 1), sec: drop.time };
  }
  /* ---------- 자동 검증용 ---------- */
  hit(n = 1): number {
    return this.on ? this.mission!.hit(this.game.sim, n) : 0;
  }
  land(n = 1): number {
    return this.on ? this.mission!.drop.land(n) : 0;
  }
  damage(n: number): boolean {
    if (!this.on || this.mission!.drop.over) return false;
    this.mission!.drop.damageLine(n);
    return true;
  }
  /** 아군 대공포가 적 수송기 n대를 지금 떨어뜨린다. 떨어뜨린 수를 돌려준다. */
  aaDown(n = 1): number {
    return this.on ? this.battery.strike(n) : 0;
  }
  /** 아군 대공포를 계속 쏘게(true) 하거나 멈춘다(false). null이면 다시 스스로 정한다. */
  aaFire(on: boolean | null = true): boolean {
    if (!this.on) return false;
    this.battery.order = on;
    return true;
  }
  complete(): boolean {
    if (!this.on || this.mission!.drop.over) return false;
    this.mission!.drop.complete();
    for (const e of this.mission!.drop.events.splice(0)) this.on5(e);
    return true;
  }
  state() {
    const aa = { guns: this.on ? GUNS.length : 0, firing: this.on && this.battery.firing, aiDowned: this.on ? this.battery.downed : 0 };
    const drop = this.on ? this.mission!.drop : null;
    if (!drop) return { active: false, wave: 0, waves: 0, inbound: 0, downed: 0, landed: 0, total: 0, left: 0, lineHp: 0, done: false, failed: false, sec: 0, targets: [], aa };
    return {
      active: true, wave: drop.wave, waves: drop.waves, inbound: drop.inbound, downed: drop.downed, landed: drop.landed, total: drop.total, left: drop.left,
      lineHp: Math.ceil(drop.lineHp), done: drop.done, failed: drop.failed, sec: r2(drop.time), mine: drop.mine, cleared: drop.cleared,
      targets: drop.jumpers.map((j) => ({ id: j.id, state: j.state, ...at2(j) })), aa,
    };
  }
}
