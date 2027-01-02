import * as THREE from 'three';
import { ABYSS, MURK, murkAt } from '../core/environment';
import { clamp, lerp, smooth, type Rng } from '../core/math';
import { DEPTH, GOAL, PLANE, Route, SONAR, type RouteEvent } from '../core/naval3';
import { bearingOf, far, flat, yawOf } from '../core/navalop';
import { setAir } from '../view/atmosphere';
import type { DeepView } from '../view/missions/navaldeep';
import { r2 } from './base';
import { LEVER } from './naval2';
import { NavalFront } from './navalop';

/** 잠수함을 뒤따르는 거리와 높이, 시야각 */
export const TAIL = { back: 104, near: 30, up: 15, pitch: -0.08, fov: 64 } as const;
/** 흐린 물에서는 제 배가 보이는 데까지 다가선다 */
const CLOSE = { back: 76, up: 11 } as const;
/** 구축함의 방위를 도로 읽는다 */
const deg = (yaw: number): string => `${bearingOf(yaw)}도`;

/** 해전 제3막 · 소리 없는 항로. 잠수함 「은빛고래」의 잠입. */
export class RouteFront extends NavalFront<Route, DeepView> {
  readonly act = 3;
  readonly env = ABYSS;
  /** 오르내리기를 바꾼 순간 탱크 소리를 낸다 */
  private climb = 0;
  /** 눈이 있는 깊이. 흐린 정도는 이것으로 정한다. */
  private sunk = 0;

  protected load(): Promise<DeepView> {
    return this.kit.deep();
  }
  protected make(rng: Rng): Route {
    return new Route(rng);
  }
  protected ready(g: Route): void {
    this.view?.reset();
    this.sync(g.me.yaw, TAIL.pitch);
    this.idle = 9;
    this.fov = TAIL.fov;
    this.ride.k = this.ride.hold = 0;
    this.climb = 0;
    this.radio.say('slip');
    this.kit.ui.say(this.game.input.touch ? '물속은 보이지 않습니다. 소나의 방위선을 따라 [잠항]으로 약층 밑에 숨으세요' : '물속은 보이지 않습니다. 소나의 방위선을 따라 C로 약층 밑에 숨으세요', 0, 6);
  }

  protected control(g: Route, dt: number): void {
    const { input } = this.game;
    const { state, taps } = input;
    // 이끄는 어뢰가 있으면 보는 쪽을 그대로 둔다
    this.settleAim(g.me.yaw, TAIL.pitch, dt, g.led ? Infinity : 1.8);
    state.pitch = clamp(state.pitch, -0.6, 0.5);
    g.aim.yaw = state.yaw;
    const climb = Number(input.held('Space')) - Number(input.held('KeyC'));
    if (climb && climb !== this.climb) this.game.sound.ballast(climb > 0);
    this.climb = climb;
    g.steer(state.mx, g.me.lever + (state.mz * dt) / LEVER, climb);
    if (taps.has('KeyV')) this.plunge(g);
    if (taps.has('KeyE')) this.fire(g);
    if (taps.has('KeyF')) g.decoy();
    if (taps.has('KeyR')) this.ping(g);
  }
  private ping(g: Route): boolean {
    const ok = g.ping();
    if (!ok) this.kit.ui.warn(`능동 소나 충전 ${Math.ceil(g.pingT)}초`, g.time, 0.9);
    return ok;
  }
  private plunge(g: Route): boolean {
    const ok = g.plunge();
    if (!ok && g.crash.reload > 0) this.kit.ui.warn(`긴급잠항 준비 ${Math.ceil(g.crash.reload)}초`, g.time, 0.9);
    return ok;
  }
  private fire(g: Route): boolean {
    const ok = g.fire();
    if (!ok && g.torps) this.kit.ui.warn('어뢰 장전 중', g.time, 0.9);
    return ok;
  }

  protected hum(g: Route): void {
    const { sound } = this.game;
    sound.depths(0.6 + g.me.y / 420, g.quiet ? 1 : 0.25);
    const hunter = g.active.map((h) => flat(h, g.me)).sort((a, b) => a - b)[0] ?? Infinity;
    const led = g.led ? flat(g.led, g.me) : Infinity;
    const near = clamp(1 - Math.min(hunter, led * 1.6) / 780, 0, 1) * (g.below && hunter < led ? 0.45 : 1);
    const mine = clamp((g.me.v - 6) / 26, 0, 0.36);
    sound.propeller(Math.max(near * 0.8, mine) || null, near * 0.8 > mine ? 0.9 : g.me.v / 16);
    const { plane } = g;
    sound.props(plane.on ? 'transport' : null, clamp(1 - flat(plane, g.me) / 700, 0, 1) * 0.5);
  }

  protected hear(e: RouteEvent, g: Route): void {
    const { game, radio } = this;
    const { ui } = this.kit;
    const { sound, hud } = game;
    switch (e.t) {
      case 'phase':
        if (e.phase === 'picket' || e.phase === 'harbor' || e.phase === 'identify') radio.say(e.phase);
        if (e.phase === 'picket') hud.banner('초계망 진입', 'enemy');
        if (e.phase === 'harbor') hud.banner('쇠고리 만', 'ally');
        return e.phase === 'identify' ? sound.order() : undefined;
      case 'layer':
        ui.say(e.under ? '수온약층 아래 — 위의 소나가 약해집니다' : '수온약층 위 — 잘 들립니다', g.time, 2.4);
        return void (e.under && radio.say('layer'));
      case 'loud':
        return void radio.say('loud');
      case 'ping':
        return sound.sonarPing(false, e.k);
      case 'sonar':
        sound.sonarPing(true);
        ui.warn(e.n ? `위치 노출 — ${far(e.dist)} 구축함이 들었습니다` : `위치 노출 ${SONAR.exposed}초`, g.time, 2.4);
        radio.say('exposed');
        return void (e.n ? radio.say('ping', { r: far(e.dist) }) : radio.say('noping'));
      case 'quarters':
        hud.banner('전투배치 발령', 'enemy');
        sound.quarters();
        return void radio.say('quarters');
      case 'echo':
        return sound.contact(0.45);
      case 'hostile':
        hud.banner('어뢰 접근!', 'enemy');
        sound.rwr(0.6, false);
        return void radio.say('hostile', { b: deg(e.yaw) });
      case 'lured':
        ui.say('어뢰가 기만기로 꺾였습니다', g.time, 2);
        return void radio.say('lured');
      case 'plane':
        return void radio.say('plane');
      case 'buoy':
        return sound.contact(0.4);
      case 'caught':
        hud.banner('발각', 'enemy');
        sound.siren();
        return void radio.say('caught');
      case 'drop':
        return sound.chargeDrop(1);
      case 'blast':
        return this.burst(e.at, 1.9);
      case 'hurt':
        ui.pulse();
        if (e.by !== 'crush') {
          this.jolt(1);
          sound.clang(0, 0);
        }
        return ui.warn({ charge: '폭뢰 피격 — 깊이를 바꾸세요', torp: '어뢰 피격 — 기만기를 쓰세요', crush: '선체 압괴 — 올라가세요' }[e.by], g.time, 1.8);
      case 'crash':
        sound.diveAlarm();
        sound.ballast(false);
        this.jolt(0.5);
        return void radio.say('crash');
      case 'creak':
        sound.creak(e.k);
        this.jolt(0.16 + e.k * 0.22);
        if (g.me.y > DEPTH.crush) ui.warn('압괴 심도 — 올라가세요', g.time, 1.4);
        return void radio.say('deep');
      case 'battery':
        ui.warn('전지 부족 — 속력을 줄이세요', g.time, 2.4);
        return void radio.say('battery');
      case 'fire':
        sound.torpedo();
        this.jolt(0.25);
        ui.say('어뢰 유도 중 — 보는 쪽으로 휩니다', g.time, 2.6);
        return void radio.say('wire');
      case 'cut':
        ui.warn('유도선 끊김', g.time, 1.4);
        return void radio.say('cut');
      case 'puppet':
        sound.chaff();
        return ui.say(`기만기 투하 · 남은 ${g.puppetsLeft}`, g.time, 1.4);
      case 'dry':
        ui.warn({ torp: '어뢰 없음', puppet: '기만기 없음', battery: '전지가 모자랍니다' }[e.what], g.time, 1.4);
        return sound.dry();
      case 'kill':
        this.burst(e.at, 4);
        ui.hit(true);
        sound.kill(true);
        hud.banner(`${e.foe.name} 격침`, 'ally');
        return void radio.say('killed');
      case 'boom':
        return this.burst(e.at, 2);
      case 'found':
        sound.contact();
        ui.hit(true);
        return void radio.say('found');
      case 'done':
        hud.banner('전략잠수함 확인', 'ally');
        sound.captured();
        return this.win();
      case 'fail':
        hud.banner({ hull: '은빛고래를 잃었다', crush: '압괴', power: '전지 소진' }[e.why] ?? '작전 실패', 'enemy');
        sound.creak(1);
        if (e.why !== 'power') this.burst({ x: g.me.x, y: -g.me.y, z: g.me.z }, 3);
        this.jolt(1);
        return this.fail();
    }
  }

  camera(dt: number): void {
    const { me } = this.rules!;
    const { yaw, pitch } = this.game.input.state;
    const g = this.rules!;
    const at = this.follow({ x: me.x, y: -me.y, z: me.z }, g.led, dt);
    const { k } = this.ride;
    this.sunk = -at.y;
    const blind = smooth(MURK.clear, MURK.full, me.y);
    const p = this.chase(at, yaw, pitch, lerp(lerp(TAIL.back, CLOSE.back, blind), TAIL.near, k), lerp(lerp(TAIL.up, CLOSE.up, blind), 5, k), -DEPTH.floor + 12, -4);
    // 정체를 확인하는 동안에는 눈을 좁혀 들여다본다
    this.frame(p, yaw, pitch, this.game.still.matches ? 0 : me.turn * 0.05 * (1 - k), TAIL.fov - (g.phase === 'identify' ? g.scan * 26 : 0), dt);
  }
  focus(out: THREE.Vector3): void {
    const { x, y, z } = this.rules!.me;
    out.set(x, -y, z);
  }
  draw(dt: number, playing: boolean): void {
    const { game, view } = this;
    const g = this.rules!;
    const murk = murkAt(this.sunk);
    setAir({ ...ABYSS, fog: this.mist(0, 0.1, murk.fog), lowFog: 0, air: murk.air }, 'all');
    if (playing) this.blur = this.streak({ speed: g.crash.left ? 0.5 : 0 });
    view?.route(g, dt, game.renderer.domElement.height, game.camera, murk);
    if (playing) this.kit.ui.update(g, this.radio, game.camera);
  }

  /* ---------- 자동 검증용 ---------- */
  shoot(kind: string): boolean {
    const g = this.live;
    if (!g) return false;
    const act = { torpedo: () => this.fire(g), decoy: () => g.decoy(), crash: () => this.plunge(g), ping: () => this.ping(g) }[kind];
    return !!act && this.drain(act());
  }
  contact() {
    const g = this.on ? this.rules! : null;
    if (!g) return null;
    const at = { bearing: bearingOf(yawOf(g.me, GOAL.boss)), dist: Math.round(flat(GOAL.boss, g.me)) };
    return { id: 0, name: '전략잠수함', ...at, conf: r2(g.scan) };
  }
  protected detail(g: Route) {
    const { me, crash, danger } = g;
    return {
      sight: Math.round(murkAt(me.y).sight), ping: { reload: r2(g.pingT), every: SONAR.reload }, exposed: g.exposed > 0, echoes: g.echoes.list.filter((e) => e.wait <= 0).map(({ kind, left }) => ({ kind, left: r2(left) })), threats: g.eels.filter((e) => !e.lure).length, nearest: danger && Math.round(danger.dist),
      quarters: { on: g.quarters.on, at: r2(g.quarters.at), light: r2(g.quarters.light) },
      depth: Math.round(me.y), layer: g.below ? 'below' : 'above', speed: r2(me.v), lever: r2(me.lever), quiet: g.quiet, noise: r2(g.noise), detect: r2(g.detect), battery: r2(g.battery), crush: DEPTH.crush,
      crash: { on: crash.left > 0, reload: r2(crash.reload) }, torpedoes: g.torps, guiding: !!g.led, decoys: g.puppetsLeft, scan: r2(g.scan), hunters: g.hunters.map((h) => ({ id: h.id, name: h.name, state: h.state, dist: Math.round(flat(h, me)) })), charges: g.charges.length, buoys: g.buoys.length, plane: g.plane.on && PLANE.y, tally: { ...g.tally },
    };
  }
}
