import type * as THREE from 'three';
import { BOMBER, Bomber, FRIENDLY, MATES, scarOf, WING_COST, WING_LOSS, type BomberEvent } from '../core/bomber';
import { lightState } from '../core/backlight';
import { bomberScene } from '../core/campaign10';
import type { Dialogue } from '../core/dialogue';
import { join, type Fates } from '../core/drophit';
import { DAWNLIGHT } from '../core/environment';
import { angleOf, anglesTo, clockAt, gap, sub } from '../core/flight';
import { WingGunners, type WingEvent } from '../core/gunners';
import { Losses, type LossEvent } from '../core/losses';
import { clamp, damp, dirFromAngles, mulberry32, wrapAngle, type Vec3 } from '../core/math';
import { CAMPAIGN10, type Scene } from '../story';
import { BomberUi } from '../ui/missions';
import { setAir } from '../view/atmosphere';
import type { BomberView } from '../view/missions/bomber';
import { at2, r2, rnd, SkyMission } from './base';

/** 입자가 땅 아래로 잘리지 않게 편대를 통째로 들어 올린 높이 */
export const ALT = 600;
/** 편대가 나아가는 만큼 연기와 폭연이 뒤로 밀린다 */
const DRIFT = 46;
/** 휴대폰에서 조준점을 예측점 쪽으로 살짝 끌어 주는 각 */
const PULL = 0.11;
const up = (p: Vec3): Vec3 => ({ x: p.x, y: p.y + ALT, z: p.z });

/** 내 총에 떨어지는 동료: 때가 정해져 있지 않고, 잠깐 버티다 곧장 기운다 */
const FELLED = MATES.map(({ x }, id) => ({ id, at: Infinity, side: x < 0 ? 1 : -1, burn: 0.7, depth: 62 }) as const);

/** 제6막 폭격기 엄호 사수 */
export class BomberFront extends SkyMission<BomberView> {
  readonly env = DAWNLIGHT;
  private rules: Bomber | null = null;
  /** 정해진 때에 떨어져 나가는 동료 */
  private losses = new Losses(WING_LOSS);
  /** 내가 쏘아 떨어뜨린 동료 */
  private felled = new Losses(FELLED);
  private fates: Fates = join(this.losses, this.felled);
  private scoldT = 0;
  private readonly ui = new BomberUi();
  private was = false;
  private smoke = 0;
  private bombT = -1;
  /** 동료 사수들의 총소리를 다시 낼 때 */
  private chatterT = 0;

  get clock(): number {
    return this.rules!.time;
  }
  protected override get bare(): boolean {
    return true;
  }
  scene(d: Dialogue): Scene | null {
    return bomberScene(this.rules!, d);
  }
  protected async load(): Promise<BomberView> {
    return new (await import('../view/missions/bomber')).BomberView(this.game.mobile);
  }

  protected begin(): void {
    const { game } = this;
    const b = (this.rules = new Bomber(mulberry32(Date.now() % 1e6)));
    const gunners = (b.gunners = new WingGunners(mulberry32(Date.now() % 9973)));
    gunners.place = (id) => this.view?.mate(id, b, this.fates, game.world.time.value) ?? MATES[id]!;
    this.chatterT = 0;
    this.losses = new Losses(WING_LOSS);
    this.felled = new Losses(FELLED);
    this.fates = join(this.losses, this.felled);
    this.scoldT = 0;
    this.was = false;
    this.bombT = -1;
    game.deploy('field', 0, undefined, this.env);
    this.dress('bomber', 'bomber');
    this.lens(5000);
    this.look();
    this.ui.reset();
    this.ui.say(game.input.touch ? '화면을 끌어 조준 · 붉은 단추로 연사' : '마우스 조준 · 좌클릭이나 Space로 연사', 0, 6);
    game.input.lock();
    game.hud.banner('제6막 · 편대를 지켜라', 'ally');
  }
  private look(): void {
    const { yaw, pitch } = this.rules!.want;
    Object.assign(this.game.input.state, { yaw, pitch });
  }

  protected tick(dt: number): void {
    const { game } = this;
    const b = this.rules!;
    if (game.phase === 'playing') this.control(b, dt);
    b.step(dt);
    for (const e of b.events.splice(0)) this.on6(e, b);
    for (const e of b.gunners!.events.splice(0)) this.wing(e, b);
    if (b.wave || this.losses.lost) for (const e of this.losses.step(dt)) this.wingman(e, b);
    for (const e of this.felled.step(dt)) if (e.t !== 'hit') this.wingman(e, b);
    this.trails(b, dt);
    // 불길은 안쪽 엔진에서 시작해 몸통으로 번지고, 연기는 떨어지는 길을 따라 길게 남는다
    this.burn(dt, this.fates, (id) => {
      const at = up(this.view!.mate(id, b, this.fates, game.world.time.value));
      return this.fates.tumble(id)!.stage === 'burning' ? { ...at, x: at.x - Math.sign(MATES[id]!.x) * 5.2 } : at;
    }, DRIFT);
    if (this.bombT >= 0) this.bombs(dt);
    if (game.phase !== 'playing') return;
    game.sound.props('bomber', 0.5);
    game.sound.rush(0.34, 0.3);
  }
  private control(b: Bomber, dt: number): void {
    const { input } = this.game;
    const { state } = input;
    b.aim(state.yaw, state.pitch);
    const f = this.game.assistOn ? b.focus : null;
    const lead = f && b.lead(f);
    if (lead && lead.t < BOMBER.life && angleOf(sub(lead, BOMBER.eye), dirFromAngles(b.want.yaw, b.want.pitch)) < PULL) {
      const to = anglesTo(BOMBER.eye, lead);
      const k = damp(2.6, dt);
      b.aim(b.want.yaw + wrapAngle(to.yaw - b.want.yaw) * k, b.want.pitch + (to.pitch - b.want.pitch) * k);
    }
    this.look();
    const fire = state.fire || input.held('Space');
    // 바뀔 때만 옮겨야 자동 검증의 값이 남는다
    if (fire !== this.was) b.trigger = this.was = fire;
    if (input.pressed.fire && b.overheated) this.game.sound.dry();
    input.pressed.fire = false;
  }

  /** 상한 적기는 옅은 연기를, 떨어지는 적기는 불과 검은 연기를 끈다 */
  private trails(b: Bomber, dt: number): void {
    if ((this.smoke -= dt) > 0) return;
    this.smoke = 0.045;
    for (const p of b.raiders) {
      if (p.state === 'falling') this.puff(up(p), 2.4, true, p.t < 2.4, DRIFT, 3);
      else if (p.alive && p.hp < BOMBER.hp * 0.6) this.puff(up(p), 1.1, false, false, DRIFT * 0.6, 1.2);
    }
    // 내 총에 상한 동료: 엔진의 검은 연기, 심하면 불꽃과 불똥
    b.friendly.damage.forEach((n, id) => {
      const stage = scarOf(n);
      if (!stage || this.fates.hit(id)) return;
      const m = this.view!.mate(id, b, this.fates, this.game.world.time.value);
      const at = up({ x: m.x - Math.sign(MATES[id]!.x) * 5.2, y: m.y + 0.4, z: m.z - 2 });
      this.puff(at, stage === 'fire' ? 2.2 : 1.5, true, stage === 'fire', DRIFT, 3.2);
      if (stage === 'fire') {
        this.puff({ ...at, z: at.z + 2 }, 1.7, true, true, DRIFT, 2.2);
        if (Math.random() < 0.3) this.sparks(at, 3, DRIFT);
      }
    });
    // 편대가 깎이면 뒤쪽 기체의 엔진이 연기를 낸다
    if (b.formation < 60) this.puff(up({ x: MATES[2]!.x + 5.2, y: MATES[2]!.y, z: MATES[2]!.z }), 1.2, true, b.formation < 30, DRIFT, 2.2);
    if (b.formation < 35 && !this.losses.hit(1)) this.puff(up({ x: MATES[1]!.x - 5.2, y: MATES[1]!.y, z: MATES[1]!.z }), 1.2, true, true, DRIFT, 2.2);
  }
  /** 떨어뜨린 폭탄이 닿을 즈음 구름 틈으로 섬광이 번진다 */
  private bombs(dt: number): void {
    const was = this.bombT;
    this.bombT += dt;
    if (this.bombT > 4 && Math.floor(this.bombT * 5) !== Math.floor(was * 5)) {
      const at = { x: rnd(120), y: ALT - 240, z: -60 + (this.bombT - 4) * 45 + rnd(40) };
      this.game.fx.muzzle(this.view!.point(at), 60, 0);
      for (let i = 0; i < 4; i++) this.puff({ x: at.x + rnd(10), y: at.y, z: at.z + rnd(10) }, 13, true, true, DRIFT, 3.4);
      this.game.sound.shell(150, rnd(0.5));
    }
    if (this.bombT > 8) this.bombT = -1;
  }

  /** 동료 폭격기가 맞고, 줄을 벗어나고, 구름 속에서 터진다 */
  private wingman({ t, id }: LossEvent, b: Bomber): void {
    const { game, ui } = this;
    const at = up(this.view!.mate(id, b, this.fates, game.world.time.value));
    const [d, pan] = game.distPan(at.x, at.y, at.z);
    const { x, z } = MATES[id]!;
    if (t === 'hit') {
      b.gone.add(id);
      this.blast({ x: at.x - Math.sign(x) * 5.2, y: at.y + 0.3, z: at.z - 3 }, 1.5, DRIFT);
      game.sound.airburst(d, pan, true);
      this.jolt(0.45);
      // 편대 게이지도 함께 준다. 이것 때문에 지지는 않는다.
      if (!b.over) b.damageFormation(Math.min(WING_COST, b.formation - 1));
      ui.warn(`아군 폭격기 피격 ${clockAt(Math.atan2(-x, -z))}시 방향`, b.time);
      ui.pulse();
      return this.chat(CAMPAIGN10.lines.wing.slice(0, 1));
    }
    if (t === 'fall') {
      this.blast(at, 1.1, DRIFT * 0.5);
      game.sound.strafe(d, pan);
      return b.friendly.failed ? undefined : this.chat(CAMPAIGN10.lines.wing.slice(1));
    }
    this.blast(at, 3.2, 0);
    game.sound.explosion(Math.min(d, 90), pan, true);
  }
  /** 아군을 쏘았다: 장갑음과 불똥, 화면 경고, 경고음, 기장의 고함 */
  private scold(id: number, at: Vec3, b: Bomber): void {
    const { game, ui } = this;
    this.sparks(up(at), 9, DRIFT);
    const { x, y, z } = MATES[id]!;
    game.sound.clang(Math.hypot(x, y, z) * 0.35, clamp(x / 40, -0.8, 0.8));
    ui.friendlyFire(b.time);
    if (b.time < this.scoldT) return;
    this.scoldT = b.time + 1.6;
    game.sound.friendly();
    if (b.friendly.hits === 1) game.talk.force(this.line('hit'), b.time);
  }
  private line(k: keyof typeof CAMPAIGN10.friendly): Scene {
    return { id: `c10-friendly-${k}`, title: '', lines: [CAMPAIGN10.friendly[k]] } as unknown as Scene;
  }
  /** 동료 사수의 포구 화염과 명중 불똥. 소리는 여럿을 묶어 띄엄띄엄 낸다. */
  private wing(e: WingEvent, b: Bomber): void {
    const { game } = this;
    if (e.t === 'winghit') return this.sparks(up(e.at), 4, DRIFT);
    const from = this.view!.point(up(e.from));
    game.fx.muzzle(from, 1.4, 0);
    if (b.time < this.chatterT) return;
    this.chatterT = b.time + 0.24;
    game.sound.strafe(game.distPan(from.x, from.y, from.z)[0] * 1.6, game.distPan(from.x, from.y, from.z)[1]);
  }
  private on6(e: BomberEvent, b: Bomber): void {
    const { game, ui } = this;
    const { fx, sound, hud } = game;
    switch (e.t) {
      case 'shot':
        sound.twin(e.side);
        this.view?.recoil(e.side);
        fx.muzzle(this.view!.muzzle(e.side), 1.5, 0);
        return this.jolt(0.2);
      case 'overheat':
        ui.say('과열 — 식을 때까지 기다리세요', b.time, 2);
        return sound.overheat();
      case 'cooled':
        return sound.breech();
      case 'wave':
        ui.warn(`적 요격기 ${e.clock}시 방향`, b.time);
        ui.say(`${e.no}/${b.waves}번째 파도 — ${e.count}기`, b.time);
        return sound.order();
      case 'hit':
        this.sparks(up(e.at), 7, DRIFT);
        ui.hit(false);
        return sound.hit(false);
      case 'kill': {
        const at = up(e.who);
        this.blast(at, 1.15, DRIFT);
        if (e.by === undefined) {
          ui.hit(true);
          sound.kill(true);
        }
        ui.say(e.by === undefined ? '적 요격기 격추' : `${e.by + 2}번기 사수가 적 요격기 격추`, b.time, 1.8);
        sound.airburst(...game.distPan(at.x, at.y, at.z), true);
        return e.by === undefined && b.kills % 3 === 1 ? this.chat(CAMPAIGN10.lines.bomber) : undefined;
      }
      case 'gun': {
        const from = this.view!.point(up(e.who));
        fx.tracerLine(from, { x: e.to.x + rnd(9), y: e.to.y + ALT + rnd(5), z: e.to.z + rnd(9) }, 0xff9a5a);
        fx.muzzle(from, 1.6, 0);
        return sound.strafe(...game.distPan(from.x, from.y, from.z));
      }
      case 'formation':
        ui.pulse();
        this.jolt(0.34);
        if (e.hp < 100) sound.clang(6, rnd(0.8));
        return;
      case 'friendly':
        return this.scold(e.id, e.at, b);
      case 'friendlystage':
        game.talk.force(this.line(e.stage), b.time);
        if (e.stage !== 'down') return ui.say(e.stage === 'smoke' ? '아군기 엔진에서 연기가 납니다' : '아군기에 불이 붙었습니다', b.time);
        this.felled.strike(e.id);
        this.blast(up(MATES[e.id]!), 1.7, DRIFT);
        return this.jolt(0.6);
      case 'flak':
        return this.flak(up(e.at), e.at.size, DRIFT) < 46 ? this.jolt(0.3) : undefined;
      case 'bombs':
        this.bombT = 0;
        this.view?.release();
        hud.banner('폭격 지점 통과', 'ally');
        return sound.ramp();
      case 'done':
        hud.banner('편대 귀환', 'ally');
        sound.captured();
        return this.win();
      case 'fail':
        if (b.friendly.failed) {
          hud.banner('아군 오사로 호위 실패', 'enemy');
          sound.lost();
          this.fail();
          // 떨어진 동료가 구름에 닿아 터지는 것까지 보고 카드를 띄운다
          this.hold = 4.8;
          return;
        }
        hud.banner('편대가 흩어진다', 'enemy');
        this.blast(up({ x: -5, y: 0.6, z: -4 }), 1.6, DRIFT);
        sound.explosion(4, -0.3, true);
        this.jolt(1);
        return this.fail();
    }
  }

  camera(dt: number): void {
    const { game } = this;
    const b = this.rules!;
    const c = game.camera;
    const s = this.shake(dt);
    const t = b.time;
    // 편대가 기류에 천천히 오르내린다
    const calm = game.still.matches ? 0 : 1;
    c.position.set(BOMBER.eye.x + rnd(0.05) * s, BOMBER.eye.y + ALT + rnd(0.05) * s, BOMBER.eye.z);
    c.rotation.set(b.pitch + rnd(0.012) * s, b.yaw + rnd(0.012) * s, Math.sin(t * 0.5) * 0.012 * calm, 'YXZ');
    game.setFov(72);
  }
  focus(out: THREE.Vector3): void {
    out.set(0, ALT, 0);
  }
  draw(dt: number, playing: boolean): void {
    const { game } = this;
    const b = this.rules!;
    setAir({ ...this.env, fog: this.mist((this.view?.clouds.density(game.camera.position) ?? 0) * 0.6, 0.6, 0.00036), lowFog: 0 }, 'all');
    this.view?.update(b, dt, game.world.time.value, ALT, this.fates);
    if (playing) this.ui.update(b, game.camera, ALT, this.losses.lost + this.felled.lost);
  }

  record() {
    const b = this.rules!;
    return { kills: b.kills, total: b.total, formation: Math.ceil(b.formation), accuracy: b.accuracy, sec: b.time, wing: b.wingKills, ...(b.friendly.failed && { friendlyFire: b.friendly.hits, friendlyDown: b.friendly.downed }) };
  }
  /* ---------- 자동 검증용 ---------- */
  /** 비우면 가장 가까운 적기의 예측점을 겨눈다 */
  aim(yaw?: number, pitch?: number): boolean {
    if (!this.on) return false;
    const b = this.rules!;
    const f = b.focus;
    const lead = f && b.lead(f);
    if (yaw === undefined && !lead) return false;
    const to = yaw === undefined ? anglesTo(BOMBER.eye, lead!) : { yaw, pitch: pitch ?? b.want.pitch };
    b.aim(to.yaw, to.pitch);
    Object.assign(b, b.want);
    this.look();
    return true;
  }
  fire(on: boolean): boolean {
    if (!this.on || this.rules!.over) return false;
    this.rules!.trigger = on;
    return true;
  }
  /** 비우면 바로 과열시킨다 */
  heat(n = 100): boolean {
    if (!this.on || this.rules!.over) return false;
    if (n >= 100) this.rules!.overheat();
    else this.rules!.heat = Math.max(0, n);
    return true;
  }
  /** 동료 사수들의 지금 */
  gunners() {
    const w = this.on ? this.rules!.gunners : null;
    if (!w) return { active: false, posts: 0, firing: 0, tracking: 0, shots: 0, hits: 0, kills: 0, by: [] as number[] };
    return { active: true, posts: w.crew.length, firing: w.crew.filter((g) => g.firing).length, tracking: w.crew.filter((g) => g.target !== null).length, shots: w.shots, hits: w.hits, kills: w.total, by: [...w.kills] };
  }
  private drain<T>(result: T): T {
    if (this.view) for (const e of this.rules!.events.splice(0)) this.on6(e, this.rules!);
    return result;
  }
  kill(n = 1): number {
    return this.on ? this.drain(this.rules!.shootDown(n)) : 0;
  }
  damage(n: number): boolean {
    if (!this.on || this.rules!.over) return false;
    this.rules!.damageFormation(n);
    return this.drain(true);
  }
  /** 다음 동료를 지금 맞힌다. 맞은 동료의 차례나 null. */
  wingmanHit(): number | null {
    if (!this.on || this.rules!.over) return null;
    return this.losses.strike();
  }
  /** 그 동료를 n발 맞힌다. 비우면 성한 첫 동료를 한 발. */
  friendlyHit(id = this.nextMate, n = 1): boolean {
    if (!this.on) return false;
    let ok = false;
    for (let i = 0; i < n; i++) ok = this.rules!.wound(id, FRIENDLY.damage) || ok;
    return this.drain(ok);
  }
  /** 그 동료를 내 총으로 떨어뜨린다. 호위 실패로 끝난다. */
  friendlyKill(id = this.nextMate): boolean {
    return this.on && this.drain(this.rules!.wound(id, FRIENDLY.max));
  }
  private get nextMate(): number {
    return MATES.findIndex((_, id) => !this.rules?.gone.has(id));
  }
  complete(): boolean {
    if (!this.on || this.rules!.over) return false;
    this.rules!.complete();
    // 화면이 오기 전이라도 기록은 바로 남긴다
    if (this.view) return this.drain(true);
    this.rules!.events.length = 0;
    this.win();
    return true;
  }
  state() {
    const b = this.on ? this.rules! : null;
    if (!b) return { active: false, yaw: 0, pitch: 0, heat: 0, overheated: false, firing: false, status: '', formation: 0, wave: 0, waves: 0, kills: 0, total: 0, shots: 0, hits: 0, accuracy: 0, done: false, failed: false, sec: 0, targets: [], gunners: this.gunners(), wingmen: [], formationLost: 0, light: lightState(false, DAWNLIGHT), friendly: { damage: MATES.map(() => 0), smoke: false, fire: false, downed: 0, hits: 0, warned: false, failed: false } };
    return {
      active: true, yaw: b.yaw, pitch: b.pitch, heat: Math.round(b.heat), overheated: b.overheated, firing: b.firing, status: b.status, formation: Math.ceil(b.formation), wave: b.wave, waves: b.waves,
      kills: b.kills, total: b.total, shots: b.shotsFired, hits: b.shotsHit, accuracy: r2(b.accuracy), bombed: b.bombed, threat: b.threat, done: b.done, failed: b.failed, sec: r2(b.time),
      targets: b.raiders.filter((p) => p.state !== 'gone').map((p) => ({ id: p.id, state: p.state, alive: p.alive, hp: p.hp, dist: Math.round(gap(p, BOMBER.eye)), ...at2(p) })),
      gunners: this.gunners(),
      wingmen: MATES.map((_, id) => ({ id, hit: this.fates.hit(id), down: this.fates.down(id) })), formationLost: this.losses.lost, light: lightState(true, DAWNLIGHT),
      friendly: { damage: [...b.friendly.damage], smoke: b.friendly.damage.some((n) => n >= FRIENDLY.smoke), fire: b.friendly.damage.some((n) => n >= FRIENDLY.fire), downed: b.friendly.downed, hits: b.friendly.hits, warned: b.friendly.hits > 0, failed: b.friendly.failed },
    };
  }
}
