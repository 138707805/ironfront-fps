import type * as THREE from 'three';
import { AirdropMission, type AirdropEvent } from '../core/airdrop';
import { airdropScene } from '../core/campaign10';
import type { Dialogue } from '../core/dialogue';
import { ENVIRONMENTS } from '../core/environment';
import { LINE_X } from '../core/fieldmap';
import { clamp } from '../core/math';
import { makeBody } from '../core/physics';
import { CAMPAIGN10, type Scene } from '../story';
import { AirdropUi } from '../ui/missions';
import type { AirdropView } from '../view/missions/airdrop';
import { at2, r2, rnd, SkyMission } from './base';

/** 플레이어와 분대가 서는 참호 자리 */
const POSTS = [[-7, 0], [-13, 1], [-20, 1], [9, 1], [15, 1], [22, 1], [28, 1], [-28, 1]] as const;

/** 제5막 적 공수 저지. 보병 전장 위에 낙하산 무리를 얹는다. */
export class AirdropFront extends SkyMission<AirdropView> {
  readonly env = ENVIRONMENTS.dusk;
  private mission: AirdropMission | null = null;
  private readonly ui = new AirdropUi();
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
    if (game.phase !== 'playing') return;
    const near = this.view?.planes(game.camera.position) ?? null;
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
  private on5(e: AirdropEvent): void {
    const { game, ui } = this;
    const { sound, fx, hud } = game;
    const { drop } = this.mission!;
    switch (e.t) {
      case 'wave':
        this.view?.pass(e.no);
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
    this.view?.update(drop, dt, this.game.world.time.value);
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
  complete(): boolean {
    if (!this.on || this.mission!.drop.over) return false;
    this.mission!.drop.complete();
    for (const e of this.mission!.drop.events.splice(0)) this.on5(e);
    return true;
  }
  state() {
    const drop = this.on ? this.mission!.drop : null;
    if (!drop) return { active: false, wave: 0, waves: 0, inbound: 0, downed: 0, landed: 0, total: 0, left: 0, lineHp: 0, done: false, failed: false, sec: 0, targets: [] };
    return {
      active: true, wave: drop.wave, waves: drop.waves, inbound: drop.inbound, downed: drop.downed, landed: drop.landed, total: drop.total, left: drop.left,
      lineHp: Math.ceil(drop.lineHp), done: drop.done, failed: drop.failed, sec: r2(drop.time), mine: drop.mine, cleared: drop.cleared,
      targets: drop.jumpers.map((j) => ({ id: j.id, state: j.state, ...at2(j) })),
    };
  }
}
