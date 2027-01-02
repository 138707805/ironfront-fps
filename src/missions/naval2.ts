import * as THREE from 'three';
import { SEA_NOON } from '../core/environment';
import { clamp, type Rng } from '../core/math';
import { ACTIVE, CONTACT, Escort, ROCKET, TELEGRAPH, type EscortEvent } from '../core/naval2';
import { bearingOf, far, flat, relative, yawOf } from '../core/navalop';
import { setAir } from '../view/atmosphere';
import type { SeaView } from '../view/missions/navalsea';
import { r2, rnd } from './base';
import { NavalFront } from './navalop';

/** 뒤에서 내려다보는 거리와 높이, 시야각 */
const CHASE = { back: 172, up: 42, pitch: -0.13, fov: 60 } as const;
/** W·S로 출력을 끝까지 바꾸는 데 걸리는 시간 */
export const LEVER = 1.8;
const deg = (yaw: number): string => `${bearingOf(yaw)}도`;

/** 해전 제2막 · 물 밑의 그림자. 수송선단을 지키는 대잠전. */
export class EscortFront extends NavalFront<Escort, SeaView> {
  readonly act = 2;
  readonly env = SEA_NOON;
  private washT = 0;

  protected load(): Promise<SeaView> {
    return this.kit.sea();
  }
  protected make(rng: Rng): Escort {
    return new Escort(rng);
  }
  protected ready(g: Escort): void {
    this.view?.reset();
    // 지킬 선단을 먼저 돌아본 뒤 뱃머리로 돌아온다
    this.sync(g.me.yaw + 2.6, CHASE.pitch);
    this.idle = -1.2;
    this.fov = CHASE.fov;
    this.radio.say('escort');
    this.kit.ui.say(this.game.input.touch ? '왼쪽 단추로 속력과 키를 잡고, [헬기]로 접촉을 확인하세요' : 'W S 속력 단계 · A D 키 · T 헬기로 접촉을 확인하세요', 0, 5);
  }

  protected control(g: Escort, dt: number): void {
    const { input } = this.game;
    const { state, taps } = input;
    // 손을 놓으면 뱃머리 쪽을 보되, 접촉이 있으면 그쪽으로 조금 돌아선다
    const { contact } = g;
    this.settleAim(g.me.yaw - (contact ? clamp(relative(g.me, g.me.yaw, contact.at), -0.75, 0.75) : 0), CHASE.pitch, dt);
    state.pitch = clamp(state.pitch, -0.7, 0.12);
    g.aim.yaw = state.yaw;
    // 터치 단추도 같은 글쇠를 누른다
    g.helm(Number(this.held('KeyD', 'ArrowRight')) - Number(this.held('KeyA', 'ArrowLeft')));
    const step = Number(taps.has('KeyW') || taps.has('ArrowUp')) - Number(taps.has('KeyS') || taps.has('ArrowDown'));
    if (step) g.telegraph(g.order + step);
    if (taps.has('KeyQ')) this.listen(g);
    if (taps.has('KeyR')) this.ping(g);
    if (taps.has('KeyE')) this.attack(g);
    if (taps.has('KeyT')) this.helo(g);
    if (taps.has('KeyF')) g.decoy();
    if (taps.has('Space')) this.rocket(g);
    if (taps.has('KeyC')) this.evade(g);
  }
  private listen(g: Escort): boolean {
    if (g.mode === 'passive') this.kit.ui.say('이미 수동 소나로 듣고 있습니다', g.time, 1.2);
    g.listen();
    return true;
  }
  private ping(g: Escort): boolean {
    const ok = g.ping();
    if (!ok) this.kit.ui.warn(`능동 소나 충전 ${Math.ceil(g.pingT)}초`, g.time, 0.9);
    return ok;
  }
  private attack(g: Escort): boolean {
    const what = g.attack();
    if (!what && g.torps && (g.contact?.conf ?? 0) < CONTACT.solid) this.kit.ui.warn(g.contact ? '위치가 흐립니다 — 헬기나 능동 소나' : '접촉이 없습니다', g.time, 1.2);
    return !!what;
  }
  private helo(g: Escort): boolean {
    const ok = g.sendHelo();
    if (!ok) this.kit.ui.warn(!g.helo.trips ? '헬기 연료 소진' : g.helo.step !== 'deck' ? '헬기가 이미 나가 있습니다' : g.helo.t > 0 ? '헬기 정비 중' : '헬기를 보낼 접촉이 없습니다', g.time, 1.2);
    return ok;
  }

  private rocket(g: Escort): boolean {
    const ok = g.rocket();
    if (!ok && g.rockets) this.kit.ui.warn(g.rocketT > 0 ? `대잠 로켓 장전 ${Math.ceil(g.rocketT)}초` : g.incoming || g.contact ? `로켓 사거리 ${far(ROCKET.range)} 밖이거나 위치가 흐립니다` : '노릴 어뢰나 접촉이 없습니다', g.time, 1.2);
    return ok;
  }
  private evade(g: Escort): boolean {
    const ok = g.evade();
    if (!ok) this.kit.ui.warn(g.convoy.evade ? '선단이 이미 회피 중입니다' : `선단 회피 대기 ${Math.ceil(g.convoy.wait)}초`, g.time, 1.2);
    return ok;
  }

  protected hum(g: Escort, dt: number): void {
    const { sound, fx } = this.game;
    const { me, helo, danger } = g;
    sound.engine(0.24 + (Math.abs(me.v) / 16) * 0.5, 0.4);
    sound.depths(g.mode === 'passive' ? 0.75 : 0.3, g.hush);
    sound.chopper(helo.step === 'deck' ? 0 : clamp(1 - flat(helo, me) / 700, 0.12, 0.8));
    const near = danger ? clamp(1 - danger.dist / 900, 0, 1) : g.contact ? g.contact.conf * 0.22 : 0;
    sound.propeller(near > 0.02 ? near : null, danger ? 1.6 : 0.4);
    // 헬기 바람에 이는 물안개
    if (helo.step !== 'dip' || (this.washT -= dt) > 0) return;
    this.washT = 0.04;
    const a = Math.random() * Math.PI * 2;
    fx.emit({ x: helo.x + Math.cos(a) * 9, y: 0.8, z: helo.z + Math.sin(a) * 9, vx: Math.cos(a) * 12, vy: 1.4, vz: Math.sin(a) * 12, life: 1.1, size: 2.4, grow: 5, color: 0xeaf4f8, alpha: 0.3, drag: 1.2 });
  }

  protected hear(e: EscortEvent, g: Escort): void {
    const { game, radio } = this;
    const { ui } = this.kit;
    const { sound, hud } = game;
    switch (e.t) {
      case 'phase':
        if (e.phase === 'hunter') return hud.banner('적 잠수함 침투', 'enemy');
        if (e.phase !== 'pack') return;
        radio.say('pack');
        hud.banner('늪뱀 두 척 추가', 'enemy');
        return sound.siren();
      case 'whisper':
        sound.contact(0.5);
        return void radio.say('whisper', { b: deg(e.yaw) });
      case 'mode':
        return ui.say(e.mode === 'passive' ? '수동 소나 · 은신' : '능동 소나 · 위치 노출', g.time, 1.8);
      case 'telegraph':
        sound.order();
        return ui.say(`속력 · ${TELEGRAPH[e.no]!.name}`, g.time, 1.2);
      case 'quarters':
        hud.banner('전투배치 발령', 'enemy');
        sound.quarters();
        return void radio.say('quarters');
      case 'rocket':
        sound.rocket();
        this.flame(e.at, 0.55);
        this.jolt(0.3);
        ui.say(`대잠 로켓 ${e.eel ? '· 어뢰 요격' : ''} · 남은 ${g.rockets}`, g.time, 1.6);
        return void radio.say('rocket');
      case 'stopped':
        this.boom({ ...e.at, y: 2 }, 2.4);
        this.column(e.at, 2.6);
        ui.hit(true);
        ui.say('적 어뢰 요격', g.time, 1.8);
        return void radio.say('stopfish');
      case 'evade':
        sound.siren();
        hud.banner('선단 회피 기동', 'ally');
        return void radio.say('evade');
      case 'evaded':
        ui.say(`${e.ship.name} 어뢰 회피`, g.time, 1.6);
        return void radio.say('evaded');
      case 'ping':
        sound.sonarPing(true);
        ui.warn(`위치 노출 ${ACTIVE.exposed}초 — 적 어뢰 주의`, g.time, 2);
        radio.say('exposed');
        if (!e.n) return void radio.say('noping');
        sound.contact();
        return void (radio.say('ping', { r: far(e.dist) }) || ui.say(`반향 ${e.n} · ${far(e.dist)}`, g.time, 1.6));
      case 'helo':
        if (e.step === 'out') return void radio.say('helo');
        if (e.step === 'dip') return void radio.say('dip');
        if (e.step !== 'back') return;
        if (e.found) sound.contact();
        return void radio.say(e.found ? 'fix' : 'nofix');
      case 'torp':
        sound.torpedo();
        this.column(e.at, 0.8);
        return void radio.say('torp');
      case 'charges':
        sound.chargeDrop();
        for (let i = 0; i < 10; i++) this.puff({ x: e.at.x + rnd(3), y: 10, z: e.at.z + rnd(3) }, 1.6, false, i < 3, 0, 1.4);
        return void radio.say('charges');
      case 'deep':
        return this.burst(e.at, 2.2);
      case 'dry':
        ui.warn({ torp: '어뢰 없음', charge: '폭뢰 없음', noise: '기만기 없음', helo: '헬기 연료 소진', rocket: '대잠 로켓 없음' }[e.what], g.time, 1.4);
        return sound.dry();
      case 'nofix':
        return ui.warn('위치가 흐립니다 — 헬기나 능동 소나', g.time, 1.4);
      case 'boom':
        return this.burst(e.at, 1.6);
      case 'subhit':
        ui.hit(false);
        ui.say(`${e.sub.name} 명중`, g.time, 1.6);
        return sound.hit(false);
      case 'foiled':
        this.burst(e.at, 1.1);
        ui.say('적 기만기에 빗나감', g.time, 1.6);
        return void radio.say('foiled');
      case 'subdown':
        this.burst({ x: e.sub.x, y: e.sub.y, z: e.sub.z }, 2.8);
        ui.hit(true);
        sound.kill(true);
        sound.creak(1);
        hud.banner(`${e.sub.name} 격침`, 'ally');
        return void radio.say('subdown', { n: e.left });
      case 'hostile':
        sound.rwr(0.5, false);
        return void radio.say('hostile', { b: deg(e.yaw) });
      case 'noise':
        sound.chaff();
        return ui.say(`기만기 투하 · 남은 ${g.decoys}`, g.time, 1.4);
      case 'lured':
        ui.say('어뢰가 기만기로 꺾였습니다', g.time, 2);
        return void radio.say('lured');
      case 'dodged':
        return ui.say('어뢰 회피', g.time, 1.4);
      case 'cargohit':
        this.boom({ x: e.ship.x, y: 6, z: e.ship.z }, 4, true);
        this.column({ ...e.ship, y: 0 }, 3);
        ui.pulse();
        ui.warn(`${e.ship.name} 피격`, g.time, 2);
        return void radio.say('shiphit');
      case 'cargolost':
        this.boom({ x: e.ship.x, y: 9, z: e.ship.z }, 6, true);
        hud.banner(`${e.ship.name} 침몰`, 'enemy');
        sound.lost();
        return void radio.say('shiplost');
      case 'hurt':
        this.boom(e.at, 4, true);
        this.column(e.at, 3.4);
        this.jolt(1);
        sound.clang(0, 0);
        ui.pulse();
        ui.warn('어뢰 피격 — 침수', g.time, 1.8);
        return void radio.say('hit');
      case 'done':
        hud.banner('선단 호위 성공', 'ally');
        radio.say('escort_clear');
        sound.captured();
        return this.win();
      case 'fail':
        hud.banner(e.why === 'convoy' ? '선단이 흩어졌다' : '새벽별을 잃었다', 'enemy');
        if (e.why === 'hull') this.boom({ x: g.me.x, y: 9, z: g.me.z }, 6, true);
        radio.say('lost');
        this.jolt(1);
        return this.fail();
    }
  }

  camera(dt: number): void {
    const g = this.rules!;
    const { yaw, pitch } = this.game.input.state;
    const p = this.chase({ x: g.me.x, y: 0, z: g.me.z }, yaw, pitch, CHASE.back, CHASE.up, 14, 190);
    this.frame(p, yaw, pitch, 0, CHASE.fov, dt);
  }
  focus(out: THREE.Vector3): void {
    out.set(this.rules!.me.x, 6, this.rules!.me.z);
  }
  draw(dt: number, playing: boolean): void {
    const { game, view } = this;
    const g = this.rules!;
    setAir({ ...this.env, fog: this.mist(0, 0.1, this.env.fog), lowFog: 0 }, 'all');
    if (playing) this.blur = this.streak({ speed: 0 });
    view?.escort(g, dt, game.renderer.domElement.height, game.camera);
    if (playing) this.kit.ui.update(g, this.radio, game.camera);
  }

  /* ---------- 자동 검증용 ---------- */
  shoot(kind: string): boolean {
    const g = this.live;
    if (!g) return false;
    const act = { torpedo: () => this.attack(g), charge: () => this.attack(g), ping: () => this.ping(g), passive: () => this.listen(g), helo: () => this.helo(g), decoy: () => g.decoy(), rocket: () => this.rocket(g), evade: () => this.evade(g), ...Object.fromEntries(TELEGRAPH.map(({ id }, i) => [id, () => g.telegraph(i)])) }[kind];
    return !!act && this.drain(act());
  }
  contact() {
    const g = this.on ? this.rules! : null;
    const c = g?.contact;
    return c ? { id: c.id, name: c.name, bearing: bearingOf(yawOf(g!.me, c.at)), dist: c.ranged ? Math.round(flat(c.at, g!.me)) : null, conf: r2(c.conf), by: c.by } : null;
  }
  protected detail(g: Escort) {
    const { me, danger, helo, quarters, convoy, incoming, station } = g;
    return {
      telegraph: { no: g.order, ...TELEGRAPH[g.order]! }, quarters: { on: quarters.on, at: r2(quarters.at), light: r2(quarters.light) }, rocket: { left: g.rockets, wait: r2(g.rocketT), flying: g.flights.length }, decoy: { left: g.decoys, out: g.noises.length, lured: g.eels.filter((e) => e.lure).length },
      evade: { on: convoy.evade > 0, left: r2(convoy.evade), wait: r2(convoy.wait) }, incoming: incoming && { target: incoming.name, bearing: bearingOf(yawOf(me, incoming)), gap: Math.round(incoming.gap) }, station: { x: r2(station.x), z: r2(station.z), dist: Math.round(flat(station, me)) }, echoes: g.echoes.list.filter((e) => e.wait <= 0).length,
      flood: r2(g.body.flood), speed: r2(me.v), lever: r2(me.lever), sonar: g.mode, exposed: g.exposed > 0, ping: { reload: r2(g.pingT), every: ACTIVE.reload }, contacts: [...g.contacts.values()].map((c) => ({ id: c.id, conf: r2(c.conf), by: c.by, ranged: c.ranged })),
      torpedoes: g.torps, charges: g.racks, decoys: g.decoys, helo: { step: helo.step, trips: helo.trips }, convoy: { afloat: g.afloat.length, of: g.ships.length }, subs: g.subs.map((s) => ({ id: s.id, name: s.name, state: s.state, hp: Math.ceil(s.hp) })), threats: g.eels.filter((e) => !e.lure).length, nearest: danger ? Math.round(danger.dist) : null, tally: { ...g.tally },
    };
  }
}
