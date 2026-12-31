import * as THREE from 'three';
import type { Environment } from '../core/environment';
import { clamp, damp, lerp, mulberry32, smooth, wrapAngle, type Rng, type Vec3 } from '../core/math';
import { Net } from '../core/modernradio';
import type { NavalGame } from '../core/navalhud';
import { ahead, NAVAL_CUES, NAVAL_VOICES, navalOf, type NavalAct, type NavalCue, type NavalVoice } from '../core/navalop';
import type { Game } from '../game';
import { graphics } from '../render/graphics';
import { MODERN_LOOK } from '../render/postfx';
import type { Scene } from '../story';
import type { NavalUi } from '../ui/navalop';
import type { DeepView } from '../view/missions/navaldeep';
import type { SeaView } from '../view/missions/navalsea';
import { r2, rnd, SkyMission, type MissionEnd, type MissionView } from './base';

/** 화자마다의 무전음 높이 */
const PITCH: Readonly<Record<NavalVoice, number>> = { me: 1, cic: 1.15, sonar: 1.3, helo: 0.92, fleet: 0.78 };
/** 네 막이 함께 쓰는 것. 화면은 처음 부를 때 한 번만 만든다. */
export interface NavalKit {
  readonly ui: NavalUi;
  sea(): Promise<SeaView>;
  deep(): Promise<DeepView>;
}
const eye = new THREE.Vector3();

/** 해전 네 막의 공통 틀: 판을 펴고 걷기, 무전, 조준 보조, 물기둥과 수중 폭발, 검증 훅 */
export abstract class NavalFront<G extends NavalGame = NavalGame, V extends MissionView = MissionView> extends SkyMission<V> {
  abstract readonly act: NavalAct;
  protected rules: G | null = null;
  protected radio = new Net<NavalCue, NavalVoice>(NAVAL_CUES, NAVAL_VOICES);
  /** 검증 훅이 당기고 있는 방아쇠 */
  protected auto = false;
  protected blur = 0;
  protected fov = 62;

  constructor(game: Game, end: MissionEnd, protected readonly kit: NavalKit) {
    super(game, end);
  }

  protected abstract make(rng: Rng): G;
  /** 판을 편 뒤 막마다 할 일: 첫 무전과 시점 */
  protected abstract ready(g: G): void;
  protected abstract control(g: G, dt: number): void;
  protected abstract hear(e: G['events'][number], g: G): void;
  /** 이어지는 소리와 연기 */
  protected abstract hum(g: G, dt: number): void;

  get clock(): number {
    return this.rules!.time;
  }
  protected override get bare(): boolean {
    return true;
  }
  scene(): Scene | null {
    return null;
  }
  /** 진 까닭 */
  get why(): string | null {
    return this.rules?.failed ?? null;
  }

  protected begin(): void {
    const { game, act } = this;
    const g = (this.rules = this.make(mulberry32(Date.now() % 1e6)));
    this.radio = new Net<NavalCue, NavalVoice>(NAVAL_CUES, NAVAL_VOICES);
    this.auto = false;
    this.blur = 0;
    graphics.stage(true);
    game.look = MODERN_LOOK;
    game.deploy('field', 0, undefined, this.env);
    this.stage(this.env, `naval-op-${act}`);
    game.fx.clear();
    this.lens(9500, 0.5);
    this.kit.ui.open(act);
    this.ready(g);
    game.input.lock();
    const { no, title } = navalOf(act);
    game.hud.banner(`${no} · ${title}`, 'ally');
  }
  /** 화면의 옷과 빛. 제4막은 물속에서 물 위로 나오며 갈아입는다. */
  protected stage(env: Environment, sub: string): void {
    this.dress('navalop', 'navalop');
    document.body.dataset.sub = sub;
    this.game.relight(env);
  }
  override close(): void {
    if (!this.on) return;
    super.close();
    delete document.body.dataset.sub;
    graphics.stage(false);
    this.game.look = null;
    this.game.light();
  }

  protected tick(dt: number): void {
    const { game, radio } = this;
    const g = this.rules!;
    const playing = game.phase === 'playing';
    if (playing) {
      this.control(g, dt);
      const { look, pressed } = game.input;
      look.x = look.y = 0;
      pressed.fire = pressed.use = pressed.ads = pressed.flare = false;
    }
    g.step(dt);
    this.empty(g);
    if (!playing) return;
    const said = radio.step(dt);
    if (said) game.sound.talkback(PITCH[said.by]);
    this.hum(g, dt);
  }
  private empty(g: G): void {
    for (const e of g.events.splice(0)) this.hear(e, g);
  }
  protected held(...keys: string[]): boolean {
    return keys.some((k) => this.game.input.held(k));
  }
  /** 규칙의 겨눔을 입력에 돌려놓는다 */
  protected sync(yaw: number, pitch: number): void {
    Object.assign(this.game.input.state, { yaw, pitch });
  }
  /** 조준 보조: 앞질러 겨눌 점이 cone 안이면 그쪽으로 조금 끌린다 */
  protected pull(at: Vec3 | null, from: Vec3, cone: number, dt: number): void {
    const { state } = this.game.input;
    if (!at || !this.game.assistOn) return;
    const [dy, dp] = [wrapAngle(Math.atan2(from.x - at.x, from.z - at.z) - state.yaw), Math.atan2(at.y - from.y, Math.hypot(at.x - from.x, at.z - from.z)) - state.pitch];
    if (Math.hypot(dy, dp) > cone) return;
    const k = clamp(damp(9, dt) * 1.4, 0, 0.5);
    this.sync(state.yaw + dy * k, state.pitch + dp * k);
  }
  /** 손을 놓으면 시점이 뱃머리 뒤로 돌아온다. idle: 놓은 뒤의 시간 */
  protected idle = 0;
  protected settleAim(yaw: number, pitch: number, dt: number, wait = 1.6): void {
    const { state, look } = this.game.input;
    this.idle = look.x || look.y ? 0 : this.idle + dt;
    if (this.idle < wait) return;
    const k = damp(1.6, dt);
    this.sync(state.yaw + wrapAngle(yaw - state.yaw) * k, state.pitch + (pitch - state.pitch) * k);
  }

  /* ---------- 카메라 ---------- */
  /** 자리와 각을 놓고 흔든다 */
  protected frame(p: Vec3, yaw: number, pitch: number, roll: number, fov: number, dt: number): void {
    const { game } = this;
    const c = game.camera;
    const s = this.shake(dt);
    this.fov += (fov - this.fov) * damp(7, dt);
    c.position.set(p.x + rnd(0.5) * s, p.y + rnd(0.5) * s, p.z + rnd(0.4) * s);
    c.rotation.set(pitch + rnd(0.02) * s, yaw + rnd(0.018) * s, roll + rnd(0.022) * s, 'YXZ');
    game.setFov(this.fov);
  }
  /** 배를 뒤에서 내려다보는 시점. min, max: 카메라 높이의 한계 */
  protected chase(p: Vec3, yaw: number, pitch: number, back: number, up: number, min: number, max: number): Vec3 {
    const q = ahead(p, yaw, -back * Math.cos(pitch));
    return eye.set(q.x, clamp(p.y + up - Math.sin(pitch) * back, min, max), q.z);
  }

  /** 이끄는 어뢰로 옮겨 타는 눈. 터진 자리에 잠깐 머물렀다가 배로 돌아온다. k: 0 배 .. 1 어뢰 */
  protected readonly ride = { k: 0, hold: 0, at: { x: 0, y: 0, z: 0 } };
  protected follow(me: Vec3, led: Vec3 | null, dt: number): Vec3 {
    const { ride } = this;
    if (led && Math.hypot(led.x - me.x, led.z - me.z) > 60) Object.assign(ride, { hold: 1.1, at: { x: led.x, y: led.y, z: led.z } });
    else ride.hold = led ? 0 : ride.hold - dt;
    ride.k = clamp(ride.k + (ride.hold > 0 ? dt : -dt) * 1.5, 0, 1);
    const k = smooth(0, 1, ride.k);
    return { x: lerp(me.x, ride.at.x, k), y: lerp(me.y, ride.at.y, k), z: lerp(me.z, ride.at.z, k) };
  }

  /* ---------- 연출 ---------- */
  /** 물기둥 */
  protected column(p: Vec3, size: number): void {
    const { fx } = this.game;
    for (let i = 0; i < 16; i++) fx.emit({ x: p.x + rnd(size), y: 1, z: p.z + rnd(size), vx: rnd(2.4 * size), vy: (9 + Math.random() * 17) * Math.sqrt(size), vz: rnd(2.4 * size), life: 1.6 + Math.random() * 1.1, size: 1.6 * size, grow: 2.6 * size, color: 0xe4eff4, alpha: 0.66, gravity: 15 });
    for (let i = 0; i < 7; i++) fx.emit({ x: p.x + rnd(2 * size), y: 0.8, z: p.z + rnd(2 * size), vx: rnd(7 * size), vy: 2.4, vz: rnd(7 * size), life: 1.5, size: 2 * size, grow: 4 * size, color: 0xd6e6ec, alpha: 0.4, drag: 1.4 });
  }
  /** 물 위의 폭발. 가까우면 흔들린다. */
  protected boom(p: Vec3, size: number, big = false): void {
    this.blast(p, size);
    const [d, pan] = this.game.distPan(p.x, p.y, p.z);
    this.game.sound.explosion(Math.min(d, 400) * 0.35, pan, big);
    if (d < 420) this.jolt(0.85 - d / 500);
  }
  /** 물속 폭발: 하얀 섬광과 부풀어 오르는 거품. 물 위에서 보면 솟구치는 물기둥. */
  protected burst(p: Vec3, size: number): void {
    const { game } = this;
    const { fx, sound } = game;
    const [d, pan] = game.distPan(p.x, p.y, p.z);
    sound.deepBlast(d, pan);
    if (d < 520) this.jolt(0.95 - d / 580);
    if (game.camera.position.y > 0) return this.column(p, size * 1.4);
    fx.muzzle(eye.set(p.x, p.y, p.z), size * 13, 0);
    for (let i = 0; i < 24; i++) {
      const hot = i < 7;
      fx.emit({ x: p.x + rnd(3 * size), y: p.y + rnd(3 * size), z: p.z + rnd(3 * size), vx: rnd(15 * size), vy: rnd(12 * size) + 5, vz: rnd(15 * size), life: hot ? 0.35 : 1.7 + Math.random() * 1.7, size: (hot ? 6 : 3.4) * size, grow: (hot ? 5 : 3.4) * size, color: hot ? 0xfff0c4 : 0xbfe6ec, alpha: hot ? 0.9 : 0.42, add: hot ? 1 : 0.35, gravity: -3, drag: 1.6 });
    }
  }
  /** 수직 발사관의 불기둥과 옆으로 깔리는 연기 */
  protected flame(p: Vec3, size: number): void {
    const { fx } = this.game;
    fx.muzzle(eye.set(p.x, p.y + 3, p.z), size * 9, 0);
    // 불기둥, 그 뒤를 따라 솟는 연기 기둥, 갑판을 타고 퍼지는 연기
    for (let i = 0; i < 34; i++) {
      const [hot, tall] = [i < 10, i < 24];
      fx.emit({ x: p.x + rnd(1.2), y: p.y + (tall ? Math.random() * 6 : 0), z: p.z + rnd(1.2), vx: rnd(tall ? 1.6 : 9), vy: hot ? 14 + Math.random() * 26 : tall ? 6 + Math.random() * 28 : 1.5, vz: rnd(tall ? 1.6 : 9), life: hot ? 0.6 + Math.random() * 0.3 : 1.7 + Math.random() * 1.3, size: (hot ? 2 : 1.7) * size, grow: hot ? 0.4 : 1.7, color: hot ? (i % 2 ? 0xffb04a : 0xffe0a0) : 0xdfe3e6, alpha: hot ? 0.95 : 0.55, add: hot ? 0.9 : 0, drag: hot ? 0.2 : 0.9 });
    }
  }

  record(): Record<string, number> {
    return this.rules!.record();
  }

  /* ---------- 자동 검증용 ---------- */
  protected get live(): G | null {
    return this.on && !this.rules!.over ? this.rules : null;
  }
  protected drain<T>(result: T): T {
    if (this.view) this.empty(this.rules!);
    return result;
  }
  /** 조준·락온·장전을 바로 마친 상태로 만든다 */
  aimReady(): boolean {
    const g = this.live;
    if (!g?.ready()) return false;
    // 다음 걸음에 손의 각이 겨눔을 되돌리지 않게 맞춰 둔다
    if ('aim' in g) this.sync(g.aim.yaw, 'pitch' in g.aim ? g.aim.pitch : this.game.input.state.pitch);
    return this.drain(true);
  }
  setHp(n: number): boolean {
    const g = this.live;
    if (!g || !Number.isFinite(n)) return false;
    g.damage(g.hp - clamp(n, 0, 100));
    return this.drain(true);
  }
  jump(phase: string): boolean {
    return !!this.live && this.drain(this.live.jump(phase));
  }
  /** 방아쇠: 비우면 당기고, false면 놓는다 */
  grip(on = true): boolean {
    if (!this.live) return false;
    this.auto = on;
    return true;
  }
  abstract shoot(kind: string): boolean;
  /** 지금 잡고 있는 접촉 */
  abstract contact(): object | null;
  complete(): boolean {
    if (!this.live) return false;
    this.live.jump('clear');
    if (this.view) return this.drain(true);
    this.rules!.events.length = 0;
    this.win();
    return true;
  }
  /** 막마다의 숫자들 */
  protected abstract detail(g: G): object;
  state() {
    const g = this.rules!;
    const { x, y, z, yaw } = g.me;
    return { phase: g.phase as string, hp: Math.ceil(g.hp), sec: r2(g.time), failed: g.failed, x: r2(x), y: r2(y), z: r2(z), yaw: r2(yaw), radio: this.radio.state, ...this.detail(g) };
  }
}
