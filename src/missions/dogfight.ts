import type * as THREE from 'three';
import { duelScene } from '../core/campaign10';
import type { Dialogue } from '../core/dialogue';
import { DUEL, Dogfight, type Craft, type DuelEvent } from '../core/dogfight';
import { CLEAR } from '../core/environment';
import { angleOf, anglesTo, gap, sub } from '../core/flight';
import { clamp, damp, dirFromAngles, lerp, mulberry32, wrapAngle } from '../core/math';
import { BOOST_KEY } from '../input';
import { CAMPAIGN10, type Scene } from '../story';
import { DuelUi } from '../ui/missions';
import { setAir } from '../view/atmosphere';
import type { DuelView } from '../view/missions/dogfight';
import { at2, r2, rnd, SkyMission } from './base';

/** 휴대폰에서 기수를 예측점 쪽으로 끌어 주는 각 */
const PULL = 0.16;
/** 스로틀을 끝에서 끝까지 옮기는 데 걸리는 시간(초) */
const LEVER = 1.6;

/** 제8막 하늘의 결투 */
export class DuelFront extends SkyMission<DuelView> {
  readonly env = CLEAR;
  private rules: Dogfight | null = null;
  private readonly ui = new DuelUi();
  private was = { fire: false, boost: false };
  private pilot: { yaw: number; pitch: number } | null = null;
  /** 카메라가 뒤따르는 방향 */
  private cam = { yaw: 0, pitch: 0, bank: 0, back: 11, fov: 70 };
  private smoke = 0;
  private tailT = 0;

  get clock(): number {
    return this.rules!.time;
  }
  protected override get bare(): boolean {
    return true;
  }
  scene(d: Dialogue): Scene | null {
    return duelScene(this.rules!, d);
  }
  protected async load(): Promise<DuelView> {
    return new (await import('../view/missions/dogfight')).DuelView(this.game.mobile);
  }

  protected begin(): void {
    const { game } = this;
    this.rules = new Dogfight(mulberry32(Date.now() % 1e6));
    this.was = { fire: false, boost: false };
    this.pilot = null;
    this.cam = { yaw: 0, pitch: 0, bank: 0, back: 11, fov: 70 };
    this.tailT = 0;
    game.deploy('field', 0, undefined, this.env);
    this.dress('dogfight', 'dogfight');
    this.lens(4200);
    Object.assign(game.input.state, { yaw: 0, pitch: 0 });
    this.ui.reset();
    this.ui.say(game.input.touch ? '왼쪽 스틱으로 선회 · 오른쪽 단추로 사격과 부스트' : '마우스로 기수 조준 · 좌클릭 사격 · Shift 부스트', 0, 6);
    game.input.lock();
    game.hud.banner('제8막 · 하늘의 결투', 'ally');
  }

  protected tick(dt: number): void {
    const { game } = this;
    const g = this.rules!;
    if (game.phase === 'playing') this.control(g, dt);
    g.step(dt);
    for (const e of g.events.splice(0)) this.on8(e, g);
    this.trails(g, dt);
    if (game.phase !== 'playing') return;
    const k = clamp((g.me.speed - DUEL.slow) / (DUEL.fast + DUEL.boost - DUEL.slow), 0, 1);
    game.sound.props(g.me.alive ? 'fighter' : null, k);
    game.sound.rush(0.2 + k * 0.45 + Math.abs(g.me.bank) * 0.12, 0.4 + k * 0.5);
    // 꼬리를 물리면 경고를 되풀이한다
    if ((this.tailT -= dt) > 0) return;
    const tail = g.tail;
    this.tailT = tail === null ? 0.3 : 1.6;
    if (tail === null) return;
    this.ui.warn(`6시 적기! ${Math.round(tail)}m`, g.time);
    game.sound.warn(0.7);
  }
  private control(g: Dogfight, dt: number): void {
    const { input } = this.game;
    const { state } = input;
    const held = (...keys: string[]): boolean => keys.some((k) => input.held(k));
    const { look } = input;
    if (input.touch) {
      // 스틱: 기운 쪽으로 부드럽게 돌고, 놓으면 스스로 수평을 잡는다. 위로 밀면 오른다.
      if (state.mx || state.mz) this.pilot = null;
      if (!this.pilot) g.steer(state.mx, state.mz);
    } else {
      const bank = Number(held('KeyD', 'ArrowRight')) - Number(held('KeyA', 'ArrowLeft'));
      if (look.x || look.y || bank) this.pilot = null;
      if (bank) state.yaw = wrapAngle(state.yaw - bank * DUEL.yawRate * 1.1 * dt);
      if (!this.pilot) g.point(state.yaw, state.pitch);
      const lever = Number(held('KeyW', 'ArrowUp')) - Number(held('KeyS', 'ArrowDown', 'ControlLeft', 'ControlRight'));
      g.throttle = clamp(g.throttle + (lever * dt) / LEVER, 0, 1);
    }
    look.x = look.y = 0;
    if (this.pilot) g.point(this.pilot.yaw, this.pilot.pitch);
    this.help(g, dt);
    // 규칙이 가둔 겨눔을 입력에 돌려놓는다
    Object.assign(state, g.aim);
    const fire = state.fire || input.held('Space');
    const boost = held(BOOST_KEY, 'ShiftRight');
    if (fire !== this.was.fire) g.trigger = fire;
    if (boost !== this.was.boost) g.boosting = boost;
    this.was = { fire, boost };
    input.pressed.fire = false;
  }
  /** 조준 보조: 예측점이 가까우면 그쪽으로 조금 끌린다 */
  private help(g: Dogfight, dt: number): void {
    const f = this.game.assistOn && g.hands ? g.focus : null;
    const lead = f && g.lead(f);
    if (!lead || angleOf(sub(lead, g.me), dirFromAngles(g.me.yaw, g.me.pitch)) > PULL) return;
    const to = anglesTo(g.me, lead);
    const k = clamp(damp(9, dt) * 2, 0, 0.6);
    g.point(g.aim.yaw + wrapAngle(to.yaw - g.aim.yaw) * k, g.aim.pitch + (to.pitch - g.aim.pitch) * k);
  }

  /** 상한 기체의 연기, 추락하는 기체의 불, 급히 도는 날개 끝의 흰 줄 */
  private trails(g: Dogfight, dt: number): void {
    if ((this.smoke -= dt) > 0) return;
    this.smoke = 0.04;
    for (const c of [g.me, ...g.crafts]) {
      const max = c.side === 'me' ? DUEL.hp : c.side === 'ally' ? 60 : DUEL.foeHp;
      if (c.state === 'falling') this.puff(c, 2.2, true, c.t < 3, 0, 3.4);
      else if (c.hp < max * 0.55) this.puff(c, c.side === 'me' ? 0.6 : 1.1, c.hp < max * 0.3, false, 0, 1.8);
      if (c.state !== 'fly' || Math.abs(c.bank) < 0.62) continue;
      const r = { x: Math.cos(c.yaw), z: -Math.sin(c.yaw) };
      for (const s of [-1, 1]) this.game.fx.emit({ x: c.x + r.x * s * 5.2 * Math.cos(c.bank), y: c.y - s * Math.sin(-c.bank) * 5.2, z: c.z + r.z * s * 5.2 * Math.cos(c.bank), life: 0.7, size: 0.34, grow: 0.7, color: 0xf2f6f8, alpha: 0.34 });
    }
  }
  private pan(c: Craft): [number, number] {
    return this.game.distPan(c.x, c.y, c.z);
  }

  private on8(e: DuelEvent, g: Dogfight): void {
    const { game, ui } = this;
    const { fx, sound, hud } = game;
    switch (e.t) {
      case 'shot':
        sound.twin(e.side);
        fx.muzzle(this.view!.gun(g.me, e.side), 0.9, 0);
        return this.jolt(0.12);
      case 'gun': {
        const from = this.view!.point(e.who);
        const foe = e.who.side === 'enemy';
        fx.tracerLine(from, { x: e.to.x + rnd(5), y: e.to.y + rnd(4), z: e.to.z + rnd(5) }, foe ? 0xff8a4a : 0xbfe0ff);
        const [d, pan] = this.pan(e.who);
        return sound.strafe(d, pan);
      }
      case 'hit':
        this.sparks(e.who, e.mine ? 8 : 4);
        if (!e.mine) return;
        ui.hit(false);
        return sound.hit(false);
      case 'hurt':
        ui.pulse();
        ui.warn('피격', g.time, 0.9);
        sound.clang(0, 0);
        this.jolt(0.55);
        return game.shower(0.12);
      case 'kill': {
        this.blast(e.who, 1);
        const [d, pan] = this.pan(e.who);
        sound.airburst(d, pan, true);
        if (!e.mine) {
          ui.say(`아군기 격추 — 남은 적 ${e.left}기`, g.time, 1.8);
          return this.chat(CAMPAIGN10.lines.mate);
        }
        ui.hit(true);
        ui.say(`격추! 남은 적 ${e.left}기`, g.time, 2);
        sound.kill(true);
        return this.chat(CAMPAIGN10.lines.dogfight);
      }
      case 'lost': {
        this.blast(e.who, 0.9);
        const [d, pan] = this.pan(e.who);
        sound.airburst(d, pan, true);
        hud.banner('아군기 하나를 잃었다', 'enemy');
        return this.chat(CAMPAIGN10.lines.lost);
      }
      case 'wave':
        ui.warn(`적 전투기 ${e.clock}시 방향`, g.time, 2.2);
        ui.say(`${e.no}/${g.waves}번째 편대 — ${e.count}기`, g.time);
        return sound.order();
      case 'done':
        hud.banner(g.withdrawn ? '적 편대 퇴각 — 하늘을 지켰다' : '하늘을 되찾았다', 'ally');
        sound.captured();
        return this.win();
      case 'fail':
        this.blast(g.me, 0.8);
        sound.explosion(2, 0, true);
        sound.dive(0);
        this.jolt(1);
        return this.fail();
    }
  }

  camera(dt: number): void {
    const { game, cam } = this;
    const { me, burning } = this.rules!;
    const c = game.camera;
    const s = this.shake(dt);
    const k = damp(7, dt);
    cam.yaw = wrapAngle(cam.yaw + wrapAngle(me.yaw - cam.yaw) * k);
    cam.pitch = lerp(cam.pitch, me.pitch, k);
    cam.bank = lerp(cam.bank, me.bank, damp(5, dt));
    cam.back = lerp(cam.back, burning ? 12.8 : 10.6, damp(3, dt));
    const f = dirFromAngles(cam.yaw, cam.pitch);
    // 기체 위 뒤쪽에서 기수와 날개를 내려다본다
    c.position.set(me.x - f.x * cam.back, me.y - f.y * cam.back + 3.3 * Math.cos(cam.pitch), me.z - f.z * cam.back);
    c.rotation.set(cam.pitch + 0.035 + rnd(0.02) * s, cam.yaw + rnd(0.02) * s, cam.bank * (game.still.matches ? 0.12 : 0.42) + rnd(0.02) * s, 'YXZ');
    cam.fov = lerp(cam.fov, burning ? 82 : 70, damp(4, dt));
    game.setFov(cam.fov);
  }
  focus(out: THREE.Vector3): void {
    const { x, y, z } = this.rules!.me;
    out.set(x, y, z);
  }
  draw(dt: number, playing: boolean): void {
    const { game } = this;
    const g = this.rules!;
    const k = clamp((g.me.speed - DUEL.slow) / (DUEL.fast + DUEL.boost - DUEL.slow), 0, 1);
    setAir({ ...this.env, fog: this.mist(this.view?.clouds.density(game.camera.position) ?? 0, k, 0.00052), lowFog: 0 }, 'all');
    if (playing) this.streak({ speed: k, boost: g.burning, yaw: -Math.sin(g.me.bank) * 0.8, dive: Math.max(0, -g.me.pitch) });
    this.view?.update(g, dt, game.world.time.value, game.camera);
    if (playing) this.ui.update(g, game.camera);
  }

  record() {
    const g = this.rules!;
    return { kills: g.kills, total: g.total, hp: Math.ceil(g.me.hp), allies: g.mates.length, accuracy: g.accuracy, sec: g.time };
  }
  /* ---------- 자동 검증용 ---------- */
  /** 비우면 가장 가까운 적기의 예측점으로 기수를 돌린다 */
  steer(yaw?: number, pitch?: number): boolean {
    if (!this.on || this.rules!.over) return false;
    const g = this.rules!;
    const f = g.focus;
    const lead = f && (g.lead(f) ?? f);
    if (yaw === undefined && !lead) return false;
    this.pilot = yaw === undefined ? anglesTo(g.me, lead!) : { yaw, pitch: pitch ?? 0 };
    return true;
  }
  throttle(n: number): boolean {
    if (!this.on) return false;
    this.rules!.throttle = clamp(n, 0, 1);
    return true;
  }
  boost(on: boolean): boolean {
    if (!this.on) return false;
    this.rules!.boosting = on;
    return true;
  }
  fire(on: boolean): boolean {
    if (!this.on || this.rules!.over) return false;
    this.rules!.trigger = on;
    return true;
  }
  private drain<T>(result: T): T {
    if (this.view) for (const e of this.rules!.events.splice(0)) this.on8(e, this.rules!);
    return result;
  }
  kill(n = 1): number {
    return this.on ? this.drain(this.rules!.shootDown(n)) : 0;
  }
  damage(n: number): boolean {
    if (!this.on || this.rules!.over) return false;
    this.rules!.damage(n);
    return this.drain(true);
  }
  complete(): boolean {
    if (!this.on || this.rules!.over) return false;
    this.rules!.complete();
    if (this.view) return this.drain(true);
    this.rules!.events.length = 0;
    this.win();
    return true;
  }
  state() {
    const g = this.on ? this.rules! : null;
    if (!g) return { active: false, x: 0, y: 0, z: 0, yaw: 0, pitch: 0, bank: 0, speed: 0, throttle: 0, boost: 0, burning: false, firing: false, hp: 0, wave: 0, waves: 0, kills: 0, total: 0, allies: 0, shots: 0, hits: 0, accuracy: 0, done: false, failed: false, sec: 0, targets: [] };
    const { me } = g;
    return {
      active: true, ...at2(me), yaw: me.yaw, pitch: me.pitch, bank: r2(me.bank), speed: r2(me.speed), throttle: r2(g.throttle), boost: r2(g.boost), burning: g.burning, firing: g.firing,
      hp: Math.ceil(me.hp), wave: g.wave, waves: g.waves, kills: g.kills, mateKills: g.mateKills, total: g.total, left: g.total - g.downed, allies: g.mates.length, shots: g.shotsFired, hits: g.shotsHit, accuracy: r2(g.accuracy),
      tail: g.tail === null ? null : r2(g.tail), stray: g.stray, withdrawn: g.withdrawn, done: g.done, failed: g.failed, sec: r2(g.time),
      targets: g.foes.map((c) => ({ id: c.id, hp: c.hp, mode: c.mode, dist: Math.round(gap(c, me)), ...at2(c) })),
    };
  }
}
