import * as THREE from 'three';
import { ABYSS, abyssAt, SEA_DAWN, type Environment } from '../core/environment';
import { clamp, lerp, smooth, type Rng, type Vec3 } from '../core/math';
import { COUNT, Last, REENTRY, SLBM, type LastEvent } from '../core/naval4';
import { bearingOf, flat, yawOf } from '../core/navalop';
import { setAir } from '../view/atmosphere';
import type { DeepView } from '../view/missions/navaldeep';
import type { SeaView } from '../view/missions/navalsea';
import { r2, rnd, type MissionView } from './base';
import { LEVER } from './naval2';
import { TAIL } from './naval3';
import { NavalFront } from './navalop';

/** 물속과 물 위를 한 막 안에서 갈아 쓴다 */
class LastView implements MissionView {
  readonly group = new THREE.Group();
  constructor(readonly sea: SeaView, readonly deep: DeepView) {}
  show(under: boolean): void {
    this.group.clear();
    this.group.add(under ? this.deep.group : this.sea.group);
  }
}
/** 방공 구축함의 조준: 시야각과 앞질러 겨눌 점으로 끌어 주는 각 */
const SKY = { fov: 60, pull: 0.2, chase: 40 } as const;
/** 놓친 탄두가 떨어져 내리는 길 */
const FALL = { from: { x: 900, y: 2700, z: -3300 }, to: { x: 150, y: 0, z: -1050 } } as const;

/** 해전 제4막 · 마지막 카운트다운. 물속의 저지와 하늘의 요격. */
export class LastFront extends NavalFront<Last, LastView> {
  readonly act = 4;
  private fell = 0;

  get env(): Environment {
    return !this.rules || this.rules.under ? ABYSS : SEA_DAWN;
  }
  protected async load(): Promise<LastView> {
    const [sea, deep] = await Promise.all([this.kit.sea(), this.kit.deep()]);
    return new LastView(sea, deep);
  }
  protected override show(on: boolean): void {
    // 앞 막이 가져다 쓴 화면을 되찾는다
    if (on) this.view?.show(this.rules!.under);
    super.show(on);
  }
  protected make(rng: Rng): Last {
    return new Last(rng);
  }
  protected override begin(): void {
    this.rules = null;
    super.begin();
  }
  protected ready(g: Last): void {
    this.view?.deep.reset();
    this.view?.sea.reset();
    this.fell = 0;
    this.sync(g.me.yaw, TAIL.pitch);
    this.idle = 9;
    this.fov = TAIL.fov;
    this.ride.k = this.ride.hold = 0;
    this.radio.say('count');
    this.kit.ui.say(this.game.input.touch ? '[어뢰]를 쏘고 화면을 끌어 발사관으로 이끄세요' : 'E로 어뢰를 쏘고 마우스로 발사관까지 이끄세요', 0, 5);
  }
  /** 물 위로: 방공 구축함 「하늘방패」의 눈 */
  private rise(g: Last): void {
    this.stage(SEA_DAWN, 'naval-op-sky');
    this.view?.show(false);
    this.view?.sea.reset();
    this.game.fx.clear();
    this.sync(g.aim.yaw, g.aim.pitch);
    this.game.sound.quiet();
  }

  protected control(g: Last, dt: number): void {
    const { input } = this.game;
    const { state, taps } = input;
    if (!g.under) {
      const lead = g.prey && g.lead(g.prey);
      this.pull(lead, g.shield, SKY.pull, dt);
      g.point(state.yaw, state.pitch);
      this.sync(g.aim.yaw, g.aim.pitch);
      if (taps.has('Space') || input.pressed.fire || taps.has('KeyE') || this.auto) this.launch(g);
      return;
    }
    // 이끄는 어뢰가 있으면 보는 쪽을 그대로 둔다
    this.settleAim(g.me.yaw, TAIL.pitch, dt, g.led ? Infinity : 2.4);
    state.pitch = clamp(state.pitch, -0.6, 0.5);
    g.aim.yaw = state.yaw;
    g.steer(state.mx, g.me.lever + (state.mz * dt) / LEVER);
    if (taps.has('KeyE') || taps.has('Space') || input.pressed.fire) this.torpedo(g);
    if (taps.has('KeyF')) g.decoy();
  }
  private torpedo(g: Last): boolean {
    const ok = g.fire();
    if (!ok && g.torps) this.kit.ui.warn('어뢰 장전 중', g.time, 0.7);
    return ok;
  }
  private launch(g: Last): boolean {
    return g.intercept();
  }

  protected hum(g: Last): void {
    const { sound } = this.game;
    if (g.under) {
      sound.depths(0.7, 0.7);
      const eel = Math.min(Infinity, ...g.eels.filter((e) => !e.lure).map((e) => flat(e, g.me)));
      const led = g.led ? flat(g.led, g.me) * 1.5 : Infinity;
      const near = clamp(1 - Math.min(eel, led) / 700, 0, 1);
      return sound.propeller(Math.max(near * 0.85, 0.08), near > 0.1 ? 1.5 : 0.5);
    }
    const { prey } = g;
    sound.ascent(prey ? clamp(1 - prey.y / 3400, 0.1, 1) : this.fell ? this.fell / REENTRY : null);
  }

  protected hear(e: LastEvent, g: Last): void {
    const { game, radio } = this;
    const { ui } = this.kit;
    const { sound, hud, fx } = game;
    switch (e.t) {
      case 'phase':
        if (e.phase === 'breach') {
          this.rise(g);
          radio.say('breach');
          hud.banner('SLBM 수면 돌파', 'enemy');
          sound.siren();
          return this.jolt(0.8);
        }
        if (e.phase === 'intercept') ui.say(game.input.touch ? '노란 고리에 조준선을 얹고 [요격]' : '노란 고리에 조준선을 얹고 Space로 요격', g.time, 4);
        return e.phase === 'reentry' ? hud.banner('탄두 재진입', 'enemy') : undefined;
      case 'tick':
        if (e.left > COUNT.half && e.left % 10) return;
        return sound.countTick(e.left <= COUNT.ten);
      case 'quarters':
        hud.banner('전투배치 발령', 'enemy');
        sound.quarters();
        return void radio.say('quarters');
      case 'half':
        return void radio.say('half');
      case 'ten':
        hud.banner('발사 10초 전', 'enemy');
        return void radio.say('ten');
      case 'fire':
        sound.torpedo();
        this.jolt(0.25);
        return void radio.say('wire');
      case 'early':
        ui.warn('추적이 모자랍니다', g.time, 0.9);
        return void radio.say('early');
      case 'late':
        return ui.warn('요격 창이 닫혔습니다', g.time, 1);
      case 'dry':
        ui.warn({ torp: '어뢰 없음', lure: '기만기 없음', spear: '번개창 없음' }[e.what], g.time, 1.4);
        return sound.dry();
      case 'tube':
        this.burst(e.at, 3);
        ui.hit(true);
        sound.kill(true);
        hud.banner(`발사관 파괴 · 남은 ${e.left}`, 'ally');
        return void (e.left && radio.say('tubehit', { n: e.left }));
      case 'chaffed':
        sound.contact(0.6);
        return void radio.say('chaffed');
      case 'boom':
        this.burst(e.at, 1.6);
        return ui.say('적 기만기에 빗나감', g.time, 1.6);
      case 'hostile':
        sound.rwr(0.5, false);
        return void radio.say('hostile', { b: `${bearingOf(e.yaw)}도` });
      case 'lure':
        sound.chaff();
        return ui.say(`기만기 투하 · 남은 ${g.luresLeft}`, g.time, 1.4);
      case 'lured':
        this.burst(e.at, 1.4);
        return void radio.say('lured');
      case 'hurt':
        this.burst(e.at, 3);
        this.jolt(1);
        sound.clang(0, 0);
        ui.pulse();
        return ui.warn('어뢰 피격', g.time, 1.6);
      case 'surface':
        // 물기둥과 옆으로 깔리는 물안개
        for (let i = 0; i < 40; i++) fx.emit({ x: e.at.x + rnd(26), y: 3, z: e.at.z + rnd(26), vx: rnd(30), vy: 40 + Math.random() * 90, vz: rnd(30), life: 2.6 + Math.random() * 2, size: 22, grow: 34, color: 0xe8f1f5, alpha: 0.7, gravity: 34 });
        for (let i = 0; i < 24; i++) fx.emit({ x: e.at.x + rnd(40), y: 8, z: e.at.z + rnd(40), vx: rnd(70), vy: 6, vz: rnd(70), life: 5, size: 34, grow: 46, color: 0xdfe6ea, alpha: 0.46, drag: 0.5 });
        sound.explosion(120, 0, true);
        return this.jolt(0.5);
      case 'stage':
        fx.muzzle(new THREE.Vector3(e.at.x, e.at.y, e.at.z), 120, 0);
        for (let i = 0; i < 16; i++) fx.emit({ ...e.at, vx: rnd(60), vy: rnd(40), vz: rnd(60), life: 1.6, size: 26, grow: 30, color: i % 2 ? 0xffd9a0 : 0xd8dde2, alpha: 0.6, add: i % 2 ? 0.7 : 0 });
        return void radio.say('stage');
      case 'spear':
        this.flame(e.at, 2);
        sound.spear();
        this.jolt(0.5);
        return void radio.say('spear');
      case 'kill':
        this.blast(e.at, 30);
        for (let i = 0; i < 26; i++) fx.emit({ ...e.at, vx: rnd(190), vy: rnd(150), vz: rnd(190), life: 2.4 + Math.random() * 1.6, size: 12, grow: 5, color: i % 2 ? 0xffb45a : 0xfff0c8, add: 1, gravity: 26 });
        sound.skyburst(130, 0, true);
        ui.hit(true);
        sound.kill(true);
        hud.banner('요격 성공', 'ally');
        return void (e.left && radio.say('killup', { n: e.left }));
      case 'missed':
        this.blast(e.at, 9);
        sound.skyburst(260, 0, false);
        ui.warn('요격 실패 — 다시', g.time, 1.4);
        return void radio.say('missed');
      case 'leak':
        sound.siren();
        return void radio.say('impact');
      case 'prevented':
        return void radio.say('prevented');
      case 'done':
        hud.banner(g.risers.length ? '모두 요격' : '발사 저지', 'ally');
        if (g.risers.length) radio.say('victory');
        sound.captured();
        return this.win();
      case 'fail':
        if (e.why === 'impact') {
          this.blast({ ...FALL.to, y: 20 }, 40);
          for (let i = 0; i < 3; i++) this.column({ x: FALL.to.x + rnd(70), y: 0, z: FALL.to.z + rnd(70) }, 12);
          sound.explosion(30, 0, true);
        } else this.burst({ x: g.me.x, y: -g.me.y, z: g.me.z }, 3.4);
        hud.banner(e.why === 'impact' ? '탄두가 떨어졌다' : '은빛고래를 잃었다', 'enemy');
        radio.say('lost');
        this.jolt(1);
        return this.fail();
    }
  }

  camera(dt: number): void {
    const g = this.rules!;
    if (!g.under) {
      const [at] = this.fall;
      // 놓친 탄두가 보이면 눈이 그쪽을 따라간다
      const k = at ? smooth(0, 0.9, this.fell) : 0;
      const [yaw, pitch] = at ? [yawOf(g.shield, at), Math.atan2(at.y - g.shield.y, flat(at, g.shield))] : [0, 0];
      return this.frame(g.shield, lerp(g.aim.yaw, yaw, k), lerp(g.aim.pitch, pitch - 0.06, k), 0, lerp(SKY.fov, SKY.chase, k), dt);
    }
    const { yaw, pitch } = this.game.input.state;
    const at = this.follow({ x: g.me.x, y: -g.me.y, z: g.me.z }, g.led, dt);
    const { k } = this.ride;
    const p = this.chase(at, yaw, pitch, lerp(TAIL.back, TAIL.near, k), lerp(TAIL.up, 5, k), -260, -4);
    this.frame(p, yaw, pitch, this.game.still.matches ? 0 : g.me.turn * 0.05 * (1 - k), TAIL.fov, dt);
  }
  focus(out: THREE.Vector3): void {
    const g = this.rules!;
    if (g.under) out.set(g.me.x, -g.me.y, g.me.z);
    else out.set(0, 6, 0);
  }
  /** 떨어지는 탄두의 자리와 그 뒤에 끌리는 불꼬리 */
  private get fall(): Vec3[] {
    const { from, to } = FALL;
    return Array.from({ length: this.fell ? 9 : 0 }, (_, i) => {
      const u = Math.max(0, clamp(this.fell / REENTRY, 0, 1) ** 1.25 - i * 0.011);
      return { x: lerp(from.x, to.x, u), y: lerp(from.y, to.y, u), z: lerp(from.z, to.z, u) };
    });
  }
  draw(dt: number, playing: boolean): void {
    const { game, view } = this;
    const g = this.rules!;
    const { env } = this;
    const height = game.renderer.domElement.height;
    if (g.phase === 'reentry' && playing) this.fell += dt;
    else if (g.failed) this.fell = 0;
    setAir({ ...env, fog: this.mist(0, 0.1, env.fog), lowFog: 0, ...(g.under && { air: abyssAt(-game.camera.position.y) }) }, 'all');
    if (playing) this.blur = this.streak({ speed: 0 });
    if (g.under) view?.deep.last(g, dt, height, game.camera);
    else view?.sea.last(g, dt, height, game.camera, this.fall);
    if (playing) this.kit.ui.update(g, this.radio, game.camera);
  }

  /* ---------- 자동 검증용 ---------- */
  shoot(kind: string): boolean {
    const g = this.live;
    if (!g) return false;
    const act = { torpedo: () => this.torpedo(g), decoy: () => g.decoy(), intercept: () => this.launch(g) }[kind];
    return !!act && this.drain(act());
  }
  contact() {
    const g = this.on ? this.rules! : null;
    if (!g) return null;
    const p = g.under ? g.boss : g.prey;
    const from = g.under ? g.me : g.shield;
    return p ? { id: g.under ? 0 : g.prey!.id, name: g.under ? '깊은왕관' : '탄도탄', bearing: bearingOf(yawOf(from, p)), dist: Math.round(flat(p, from)), conf: g.under ? 1 : r2(g.track.k) } : null;
  }
  protected detail(g: Last) {
    const { prey } = g;
    return {
      under: g.under, left: r2(g.left), of: COUNT.sec, tubes: g.tubesLeft, depth: Math.round(g.me.y), torpedoes: g.torps, guiding: !!g.led, decoys: g.luresLeft, threats: g.eels.filter((e) => !e.lure).length,
      quarters: { on: g.quarters.on, at: r2(g.quarters.at), light: r2(g.quarters.light) },
      track: r2(g.track.k), spears: g.spearsLeft, window: prey ? r2(Math.max(0, SLBM.out - prey.t)) : null, risers: g.risers.map((r) => ({ id: r.id, state: r.state, alt: Math.round(r.y) })), tally: { ...g.tally },
    };
  }
}
