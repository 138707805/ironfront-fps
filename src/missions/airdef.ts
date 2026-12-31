import * as THREE from 'three';
import { AIR, AIR_WAVES, AirDefense, isSystem, SYSTEM_TEXT, SYSTEMS, THREAT_TEXT, type AirEvent, type SystemId, type Threat } from '../core/airdef';
import { CITY, STAGE_TEXT, type ThreatKind } from '../core/aircity';
import { AIR_CUES, AIR_OP, AIR_VOICES, type AirCue, type AirVoice } from '../core/airdefop';
import { DAWNLIGHT, type Environment } from '../core/environment';
import { angleOf, anglesTo, gap, sub } from '../core/flight';
import { clamp, damp, dirFromAngles, lerp, mulberry32, smooth, wrapAngle, type Vec3 } from '../core/math';
import { Net } from '../core/modernradio';
import { buzz } from '../core/swarm';
import type { Game } from '../game';
import { graphics } from '../render/graphics';
import { MODERN_LOOK } from '../render/postfx';
import type { Scene } from '../story';
import type { AirDefUi } from '../ui/airdefop';
import { setAir } from '../view/atmosphere';
import type { CityView } from '../view/missions/airdef';
import { at2, r2, rnd, SkyMission, type MissionEnd } from './base';

/** 해 질 녘의 도시. 창의 불빛과 화재가 읽히고 하늘의 점이 묻히지 않을 만큼만 어둡다. */
const ENV: Environment = { ...DAWNLIGHT, label: '해 질 녘', fog: 0.0007, lowFog: 0, mist: 0, rain: 0, glare: 0.3 };
const NIGHT = 0.3;
/** 화자마다의 무전음 높이 */
const PITCH: Readonly<Record<AirVoice, number>> = { cmd: 0.86, radar: 1.2, fire: 1 };
/** 조준 보조가 끌어 주는 각(라디안) */
const PULL = 0.13;
const FOV = { wide: 62, zoom: 30 } as const;
const PICK = ['Digit1', 'Digit2', 'Digit3'] as const;
const muzzle = new THREE.Vector3();

/** 도시 방공망: 언덕의 두 포대와 도시 한가운데의 방공탑을 오가며 다섯 파도를 막는다 */
export class AirDefFront extends SkyMission<CityView> {
  readonly env = ENV;
  private rules: AirDefense | null = null;
  private radio = new Net<AirCue, AirVoice>(AIR_CUES, AIR_VOICES);
  /** 검증 훅이 당기고 있는 방아쇠 */
  private auto = false;
  private smoke = 0;
  private fov: number = FOV.wide;
  /** 떠나온 체계의 자리. 시점이 새 자리로 날아가는 동안만 쓴다. */
  private from: Vec3 = AIR.seat.gun;
  private refused = 0;
  private beep = 0;
  private half = false;

  constructor(game: Game, end: MissionEnd, private readonly ui: AirDefUi) {
    super(game, end);
  }
  get clock(): number {
    return this.rules?.time ?? 0;
  }
  protected override get bare(): boolean {
    return true;
  }
  scene(): Scene | null {
    return null;
  }
  protected async load(): Promise<CityView> {
    return new (await import('../view/missions/airdef')).CityView();
  }
  protected begin(): void {
    const { game } = this;
    this.rules = new AirDefense(mulberry32(Date.now() % 1e6));
    this.radio = new Net<AirCue, AirVoice>(AIR_CUES, AIR_VOICES);
    this.auto = this.half = false;
    this.smoke = this.refused = this.beep = 0;
    this.from = AIR.seat.gun;
    graphics.stage(true);
    game.look = MODERN_LOOK;
    game.deploy('field', 0, undefined, ENV);
    this.dress('airdef', 'airdef');
    game.relight(ENV);
    game.fx.clear();
    this.lens(4200, 0.3);
    this.look();
    this.ui.reset();
    this.radio.say('open');
    game.input.lock();
    game.hud.banner(`도시 방공 · ${AIR_OP.title}`, 'ally');
  }
  override close(): void {
    if (!this.on) return;
    super.close();
    graphics.stage(false);
    this.game.look = null;
    this.game.light();
  }
  private look(): void {
    const { yaw, pitch } = this.rules!.want;
    Object.assign(this.game.input.state, { yaw, pitch });
  }

  protected tick(dt: number): void {
    const { game, radio } = this;
    const g = this.rules!;
    const playing = game.phase === 'playing';
    if (playing) this.control(g, dt);
    g.step(dt);
    this.empty(g);
    this.trails(g, dt);
    if (!playing) return;
    const said = radio.step(dt);
    if (said) game.sound.talkback(PITCH[said.by]);
    this.hum(g);
  }
  private empty(g: AirDefense): void {
    for (const e of g.events.splice(0)) this.hear(e, g);
  }
  private control(g: AirDefense, dt: number): void {
    const { input } = this.game;
    const { state, pressed, taps } = input;
    g.point(state.yaw, state.pitch);
    if (this.game.assistOn) this.pull(g, dt);
    if (taps.has('KeyQ') || taps.has('Tab')) this.swap();
    PICK.forEach((key, i) => taps.has(key) && this.swap(SYSTEMS[i]));
    if (taps.has('KeyR') || state.reload) this.reload();
    const fire = state.fire || input.held('Space') || this.auto;
    if (g.mode === 'missile') {
      g.trigger = false;
      // 누르고 있으면 락온이 차는 대로 나간다
      if (pressed.fire || (fire && g.missile.lock && g.missile.lock.k >= 1)) g.launch();
    } else {
      g.trigger = fire;
      const { hot, mag } = g[g.mode];
      if (pressed.fire && (hot || !mag)) this.game.sound.dry();
    }
    this.look();
    input.look.x = input.look.y = 0;
    state.reload = false;
    pressed.fire = pressed.use = pressed.ads = pressed.flare = pressed.pull = false;
  }
  /** 조준 보조: 겨눌 점이 조준선에 가까우면 그쪽으로 조금 끌린다 */
  private pull(g: AirDefense, dt: number): void {
    const f = g.focus;
    const at = f && (g.mode === 'missile' ? f : g.lead(f));
    if (!at || angleOf(sub(at, g.eye), dirFromAngles(g.want.yaw, g.want.pitch)) > PULL) return;
    const to = anglesTo(g.eye, at);
    const k = damp(5, dt);
    g.point(g.want.yaw + wrapAngle(to.yaw - g.want.yaw) * k, g.want.pitch + (to.pitch - g.want.pitch) * k);
  }
  /** 체계를 바꾼다. 비우면 다음 것. */
  swap(to?: SystemId): boolean {
    const g = this.rules;
    if (!this.on || !g) return false;
    const was = g.eye;
    if (!g.swap(to)) return false;
    this.from = was;
    this.look();
    this.empty(g);
    return true;
  }
  reload(): boolean {
    const g = this.rules;
    if (!this.on || !g?.reload()) return false;
    this.empty(g);
    return true;
  }

  private hear(e: AirEvent, g: AirDefense): void {
    const { game, ui, radio } = this;
    const { fx, sound } = game;
    const name = (id: number): string => g.city.buildings[id]!.lot.name;
    switch (e.t) {
      case 'wave': {
        const w = AIR_WAVES[e.no - 1]!;
        radio.say(`wave${e.no}` as AirCue);
        game.hud.banner(`파도 ${e.no}/${AIR_WAVES.length} · ${w.name}`, 'enemy');
        return sound.alarm();
      }
      case 'clear':
        if (e.no < AIR_WAVES.length) radio.say('clear');
        ui.say(`${e.no}번째 파도를 막았습니다${e.no < AIR_WAVES.length ? ' · 탄 보급' : ''}`, g.time, 3);
        return sound.captured();
      case 'shot':
        if (this.view) fx.muzzle(this.view.fired(e.by), e.by === 'gun' ? 1.9 : 1.1, 0);
        if (!e.auto) this.jolt(e.by === 'gun' ? 0.17 : 0.1);
        return;
      case 'launch':
        this.exhaust(AIR.seat.missile);
        this.jolt(0.3);
        return sound.lance();
      case 'nolock':
      case 'empty':
        // 누르고 있는 동안 되풀이하지 않는다
        if (g.time < this.refused) return;
        this.refused = g.time + 0.5;
        ui.say(e.t === 'nolock' ? '락온이 다 차야 나갑니다' : '탄이 없습니다 — 체계를 바꾸세요', g.time, 1.4);
        return sound.dry();
      case 'locked':
        return sound.lockBeep(1180, true);
      case 'reload':
        return sound.latch();
      case 'loaded':
        return sound.breech();
      case 'hot':
        if (e.by === g.mode) ui.say('과열 — 다른 체계로 바꾸세요', g.time, 2);
        return sound.overheat();
      case 'cooled':
        return e.by === g.mode ? sound.breech() : undefined;
      case 'swap':
        ui.say(`${SYSTEM_TEXT[e.to].label} 「${SYSTEM_TEXT[e.to].name}」 · ${SYSTEM_TEXT[e.to].good}`, g.time, 1.8);
        return sound.station(SYSTEMS.indexOf(e.to));
      case 'hit':
        this.sparks(e.at, 5);
        ui.hit(false);
        return sound.hit(false);
      case 'burst':
        this.blast(e.at, 1.2);
        return sound.skyKill(...game.distPan(e.at.x, e.at.y, e.at.z));
      case 'kill': {
        this.blast(e.at, e.kind === 'hornet' ? 1.1 : e.kind === 'shell' ? 0.8 : 2);
        this.sparks(e.at, e.by === 'missile' ? 14 : 7);
        if (!e.auto) {
          ui.hit(true);
          ui.say(`${THREAT_TEXT[e.kind]} 요격`, g.time, 1.2);
          sound.kill(true);
        }
        return sound.skyKill(...game.distPan(e.at.x, e.at.y, e.at.z));
      }
      case 'barrage':
        radio.say('barrage', { name: name(e.goal) });
        return sound.whistle(e.eta, ...game.distPan(e.at.x, e.at.y, e.at.z));
      case 'inbound':
        if (e.kind === 'ballistic') radio.say('ballistic');
        return sound.rwr(0.4, e.kind === 'ballistic');
      case 'struck': {
        const big = e.kind === 'cruise' || e.kind === 'ballistic';
        const [d, pan] = game.distPan(e.at.x, e.at.y, e.at.z);
        this.blast(e.at, big ? 3 : 1.7);
        fx.debris(e.at.x, e.at.y, e.at.z, 0, 0.3, 0.7, 0x8c867c, big ? 22 : 10, 0.9, big ? 20 : 13, 3.4, 0, [1, 0.5, 1]);
        for (let i = 0; i < (big ? 10 : 5); i++) this.puff({ x: e.at.x + rnd(4), y: e.at.y + rnd(3), z: e.at.z + rnd(4) }, big ? 6 : 3.6, false, false, 0, 3.4);
        this.jolt(clamp((big ? 95 : 45) / (d + 30), 0, 0.7));
        radio.say('hit', { name: name(e.id) });
        ui.warn(`${name(e.id)} 피격 · ${STAGE_TEXT[e.stage]}`, g.time, 2);
        ui.pulse();
        this.watch(g);
        return e.kind === 'shell' ? sound.impact(d * 0.5, pan, false) : sound.explosion(d * 0.4, pan, big);
      }
      case 'ignite': {
        const { lot } = g.city.buildings[e.id]!;
        radio.say(e.from === null ? 'ignite' : 'spread', { name: lot.name });
        if (e.from !== null) ui.warn(`${lot.name}까지 불이 번졌습니다`, g.time, 2.4);
        return sound.ignite(game.distPan(lot.x, lot.h, lot.z)[0] * 0.2, 0);
      }
      case 'out':
        return;
      case 'collapse': {
        const { lot } = g.city.buildings[e.id]!;
        const [d, pan] = game.distPan(lot.x, 6, lot.z);
        for (let i = 0; i < 26; i++) {
          const a = i * 0.7;
          fx.emit({ x: lot.x + Math.cos(a) * lot.w * 0.4, y: 1 + rnd(2), z: lot.z + Math.sin(a) * lot.d * 0.4, vx: Math.cos(a) * 11, vy: 2.5 + Math.random() * 6, vz: Math.sin(a) * 11, life: 4 + Math.random() * 3, size: 6, grow: 4.2, color: i % 3 ? 0x8d857a : 0x6a635a, alpha: 0.62, drag: 0.9 });
        }
        radio.say('collapse', { name: lot.name });
        ui.warn(`${lot.name} 붕괴`, g.time, 3);
        ui.pulse();
        this.jolt(clamp(110 / (d + 40), 0, 0.8));
        this.watch(g);
        return sound.collapse(d, pan);
      }
      case 'won':
        radio.say('won');
        ui.say('다섯 파도를 모두 막았습니다', g.time, 4);
        return this.win();
      case 'lost':
        radio.say('lost');
        ui.warn(`도시 방호율 ${CITY.lost * 100}% 아래`, g.time, 4);
        sound.lost();
        return this.fail();
    }
  }
  /** 방호율이 처음 60% 아래로 내려가면 한 번 말한다 */
  private watch(g: AirDefense): void {
    if (this.half || g.city.guard >= 0.6) return;
    this.half = true;
    this.radio.say('half');
  }
  /** 타는 도시의 소리 크기 0..1. 불 소리는 Game이 전장마다 한 번만 정한다. */
  get blaze(): number {
    return this.on ? Math.min(0.5, this.rules!.city.fires * 0.1) : 0;
  }
  /** 이어지는 소리: 포성, 드론 떼, 락온 */
  private hum(g: AirDefense): void {
    const { sound } = this.game;
    const firing = (by: 'gun' | 'gate'): boolean => g.rounds.some((r) => r.by === by && r.left > (by === 'gun' ? AIR.gun.life : AIR.gate.range / AIR.gate.speed) - 0.1);
    sound.cityGun(firing('gun'), g.gun.heat / 100);
    sound.gateGun(firing('gate'), g.mode === 'gate' ? 1 : 0.3);
    const drones = g.threats.filter((f) => f.kind === 'hornet');
    const near = drones.reduce<Threat | null>((a, b) => (a && gap(a, g.eye) < gap(b, g.eye) ? a : b), null);
    sound.buzz(near ? Math.min(0.8, buzz(drones, g.eye) + 0.06) : 0, near ? this.game.distPan(near.x, near.y, near.z)[1] : 0);
    // 락온이 찰수록 높아지는 삑 소리
    const lock = g.missile.lock;
    if (lock && lock.k < 1 && g.time > this.beep) {
      this.beep = g.time + 0.26 - lock.k * 0.14;
      sound.lockBeep(620 + 420 * lock.k, false);
    }
  }
  /** 발사관을 박차고 나온 불기둥과 언덕을 덮는 연기 */
  private exhaust(p: Vec3): void {
    const { fx } = this.game;
    fx.muzzle(muzzle.set(p.x - 5, p.y, p.z - 6), 9, 0);
    for (let i = 0; i < 16; i++) fx.emit({ x: p.x - 5 + rnd(1), y: p.y - 3 + rnd(1), z: p.z - 6 + rnd(1), vx: rnd(6), vy: i < 6 ? 10 : 2, vz: rnd(6), life: i < 6 ? 0.4 : 1.5 + Math.random(), size: i < 6 ? 1.6 : 2, grow: i < 6 ? 0.6 : 2.2, color: i < 6 ? 0xffb85a : 0xd8d4cc, alpha: i < 6 ? 0.95 : 0.42, add: i < 6 ? 0.9 : 0, drag: 1.2 });
  }
  /** 미사일의 꼬리, 타는 건물의 불길과 연기 기둥, 뜯겨 나간 외벽 */
  private trails(g: AirDefense, dt: number): void {
    const { view } = this;
    if (view) for (const t of view.torn.splice(0).slice(0, 14)) this.game.fx.debris(t.x, t.y, t.z, rnd(0.5), 0.3, 0.6, t.color, 2, 1.3, 9, 3.2, 0, [1.4, 1, 0.3]);
    if ((this.smoke -= dt) > 0) return;
    this.smoke = 0.05;
    const { fx } = this.game;
    const tail = (m: Vec3 & { vx: number; vy: number; vz: number }, size: number, color: number, life: number, hot: boolean): void => {
      const v = Math.hypot(m.vx, m.vy, m.vz) || 1;
      const at = (k: number): Vec3 => ({ x: m.x - (m.vx / v) * k + rnd(0.3), y: m.y - (m.vy / v) * k + rnd(0.3), z: m.z - (m.vz / v) * k + rnd(0.3) });
      for (const k of [3, 3 + v * 0.025]) fx.emit({ ...at(k), vy: 0.6, life, size, grow: size * 0.9, color, alpha: 0.5 });
      if (hot) fx.emit({ ...at(3.4), life: 0.09, size: size * 1.7, color: 0xffb45a, add: 1 });
    };
    for (const f of g.threats) {
      if (f.t < 0) continue;
      if (f.kind === 'cruise') tail(f, 1.7, 0xc8cacc, 1.8, true);
      else if (f.kind === 'ballistic') tail(f, 2.6, 0xe2dcd2, 2.8, true);
      else if (f.kind === 'shell') tail(f, 1.1, 0x9a958c, 0.6, false);
    }
    for (const s of g.spears) tail(s, 1.9, 0xf4eee2, 3, true);
    for (const b of g.city.buildings) {
      const { lot } = b;
      if (!b.standing) {
        // 무너진 자리에서는 한동안 먼지와 연기만 오른다
        if (b.fell < 40 && Math.random() < 0.12) this.puff({ x: lot.x + rnd(lot.w * 0.4), y: 4, z: lot.z + rnd(lot.d * 0.4) }, 5, true, false, 0, 6);
        continue;
      }
      if (b.fire <= 0 || Math.random() > 0.3 + b.fire * 0.6) continue;
      const w = b.wounds[Math.floor(Math.random() * b.wounds.length)];
      const at = w && Math.random() < 0.65 ? { x: w.x + rnd(3), y: w.y + rnd(2), z: w.z + rnd(2) } : { x: lot.x + rnd(lot.w * 0.4), y: lot.h + 1, z: lot.z + rnd(lot.d * 0.4) };
      for (let i = 0; i < 3; i++) fx.emit({ x: at.x + rnd(2), y: at.y + i, z: at.z + rnd(1.5), vx: rnd(1), vy: 4 + Math.random() * 5, vz: rnd(1), life: 0.8 + Math.random() * 0.4, size: 3 + 2.6 * b.fire, grow: 0.6, color: i ? 0xff6a1a : 0xffc05a, alpha: 0.9, add: 0.75, drag: 0.6 });
      fx.emit({ x: at.x, y: at.y + 3, z: at.z, vx: 2.4 + rnd(0.8), vy: 6.5 + rnd(1.5), vz: 0.8 + rnd(0.8), life: 6 + Math.random() * 3, size: 3.4 + 2 * b.fire, grow: 2.4, color: Math.random() < 0.7 ? 0x2c2826 : 0x4a4440, alpha: 0.5, drag: 0.12 });
    }
  }

  record() {
    return this.rules!.record();
  }

  /* ---------- 자동 검증용 ---------- */
  private get live(): AirDefense | null {
    return this.on && !this.rules!.over ? this.rules : null;
  }
  complete(): boolean {
    const g = this.live;
    if (!g?.finish()) return false;
    this.empty(g);
    return true;
  }
  /** 파도를 바로 연다 (1~5) */
  jump(no: number): boolean {
    const g = this.live;
    if (!g?.jump(no)) return false;
    this.empty(g);
    return true;
  }
  setMode(mode: string): boolean {
    return !!this.live && isSystem(mode) && (this.rules!.mode === mode || this.swap(mode));
  }
  /** 가장 급한 위협을 겨눈다. kind를 주면 그 종류만. */
  aimAt(kind?: string): boolean {
    const g = this.live;
    const f = g?.threats.filter((q) => q.t >= 0 && (!kind || q.kind === kind)).sort((a, b) => g.eta(a) - g.eta(b))[0];
    if (!g || !f) return false;
    const to = anglesTo(g.eye, g.mode === 'missile' ? f : g.lead(f) ?? f);
    g.point(to.yaw, to.pitch);
    this.look();
    return true;
  }
  /** 방아쇠: 비우면 당기고, false면 놓는다. 미사일은 락온을 채워 바로 쏜다. */
  shoot(on = true): boolean {
    const g = this.live;
    if (!g) return false;
    if (g.mode !== 'missile') {
      this.auto = on;
      return true;
    }
    this.auto = false;
    if (!on) return true;
    const f = g.missile.lock ? g.find(g.missile.lock.id) : g.focus;
    if (!f) return false;
    g.swapT = 0;
    g.missile.lock = { id: f.id, k: 1 };
    const done = g.launch();
    this.empty(g);
    return done;
  }
  spawn(kind: ThreatKind, goal?: number): boolean {
    const g = this.live;
    if (!g) return false;
    g.spawn(kind, goal);
    this.empty(g);
    return true;
  }
  /** 건물 하나를 때린다: 건물 번호와 맞는 것의 종류 */
  strike(id: number, kind: ThreatKind = 'cruise'): boolean {
    const g = this.live;
    const b = g?.city.buildings[id];
    if (!g || !b) return false;
    g.city.hit(id, kind, { x: b.lot.x, y: b.lot.h * 0.6, z: b.lot.z + b.lot.d / 2 });
    return true;
  }

  /* ---------- 화면 ---------- */
  camera(dt: number): void {
    const { game } = this;
    const g = this.rules!;
    const s = this.shake(dt);
    const k = smooth(0, 1, 1 - g.swapT / AIR.swap);
    const [a, b] = [this.from, g.eye];
    this.fov += ((game.input.state.ads ? FOV.zoom : FOV.wide) - this.fov) * damp(9, dt);
    game.camera.position.set(lerp(a.x, b.x, k) + rnd(0.1) * s, lerp(a.y, b.y, k) + Math.sin(Math.PI * k) * 6 + rnd(0.1) * s, lerp(a.z, b.z, k) + rnd(0.1) * s);
    game.camera.rotation.set(g.want.pitch + rnd(0.012) * s, g.want.yaw + rnd(0.012) * s, rnd(0.01) * s, 'YXZ');
    game.setFov(this.fov);
  }
  focus(out: THREE.Vector3): void {
    out.set(0, 0, -150);
  }
  draw(dt: number, playing: boolean): void {
    if (!this.view) return;
    setAir(ENV, 'all');
    this.view.update(this.rules!, dt, NIGHT);
    if (playing) this.ui.update(this.rules!, this.radio, this.game.camera);
  }
  state() {
    const g = this.on ? this.rules : null;
    if (!g) return { state: 'idle' as string };
    const { city, missile: m, gun, gate } = g;
    return {
      state: g.over ? g.state : 'playing', phase: g.state as string, sec: r2(g.time), wave: g.wave, waves: AIR_WAVES.length, waveName: AIR_WAVES[g.wave - 1]?.name ?? '', left: g.left,
      mode: g.mode as string, system: SYSTEM_TEXT[g.mode].name, swapping: g.swapT > 0, yaw: r2(g.want.yaw), pitch: r2(g.want.pitch),
      guard: Math.round(city.guard * 1000) / 10, grade: g.grade as string, standing: city.standing, fires: city.fires, ignited: city.ignited,
      gun: { mag: gun.mag, stock: gun.stock, heat: Math.round(gun.heat), hot: gun.hot, reload: r2(gun.reload) },
      missile: { ready: m.ready, stock: m.stock, reload: r2(m.reload), lock: m.lock && { id: m.lock.id, k: r2(m.lock.k) }, up: g.spears.length },
      gate: { mag: gate.mag, heat: Math.round(gate.heat), hot: gate.hot, reload: r2(gate.reload), auto: g.mode !== 'gate' && g.auto },
      kills: g.kills, killed: { ...g.killed }, by: { ...g.by }, shots: { ...g.shots }, leaked: g.leaked,
      threats: g.threats.map((f) => ({ id: f.id, kind: f.kind as string, goal: f.goal, hp: Math.round(f.hp), eta: r2(g.eta(f)), ...at2(f) })),
      buildings: city.buildings.map((b) => ({ id: b.id, name: b.lot.name, zone: b.lot.zone as string, stage: b.stage as string, hp: Math.round(b.left * 100), fire: r2(b.fire) })),
      radio: this.radio.state,
    };
  }
}
