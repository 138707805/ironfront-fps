import * as THREE from 'three';
import { extra } from './beach';
import { CRAFTS, type Shot } from './core/landing';
import { LANDING_ACT, LandingAct, type ActEvent } from './core/landingact';
import { landingsIn } from './core/landingassault';
import { boomsIn } from './core/landingwave';
import { SHORE } from './core/landmap';
import { clamp, damp, lerp, type Vec3 } from './core/math';
import { PHYS } from './core/physics';
import { NESTS } from './core/resistance';
import type { Game } from './game';
import { LANDING_RADIO, type Line } from './story';
import { LandingUi } from './ui/landing';
import type { Figure } from './view/soldiers';

const rnd = (a: number): number => (Math.random() * 2 - 1) * a;
const pick = <T,>(list: readonly T[]): T => list[Math.floor(Math.random() * list.length)]!;
const v = new THREE.Vector3();
/** 옆 모래밭에서 돌아볼 자리 */
const BEACH = new THREE.Vector3(-42, 2, 0);
/** 박자 구간에서 Space를 이만큼(ms) 누르고 있으면 건너뛰기다 */
const HOLD = 800;

/** 상륙 90초(core/landingact)를 Game의 화면·소리·입력에 잇는다. 램프부터는 기존 상륙 연출이 이어받는다. */
export class LandingFront {
  readonly act = new LandingAct();
  private readonly ui: LandingUi;
  /** 뱃전 옆에 서 있다가 쓰러지는 전우 */
  private readonly mate: Figure = extra(930, 'ally', { x: 0, y: 0, z: 0 }, PHYS.height);
  private low = 0;
  private dark = false;
  private downAt = Infinity;
  private wakeT = 0;
  private volleyT = 0;
  private heard = 0;
  private fireT = 0;
  private left = 0;
  private from: Vec3 = NESTS[0]!;
  private shellT = 0;

  constructor(private readonly game: Game) {
    this.ui = new LandingUi({ pump: () => this.pump(), duck: () => this.duck(), skip: () => void game.skipLanding() });
  }

  start(): void {
    this.act.start();
    this.act.calm = this.game.still.matches;
    this.low = this.left = 0;
    this.dark = true;
    this.shellT = 2;
    this.downAt = Infinity;
    this.game.trauma = 0;
    this.ui.update(this.act, 9, 0);
  }
  stop(): void {
    this.act.skip();
    this.game.sound.engine(null);
    this.dawn(1);
  }
  /** 바다를 건너는 중. 램프가 내려오기 시작하면 해변의 첫 파도가 이어받는다. */
  get offshore(): boolean {
    return this.game.landing.active && this.act.active && !this.act.landed;
  }
  /** 우리 배가 기존 상륙 연출의 자리에서 벗어난 만큼 */
  get shift(): Vec3 {
    const { act, game } = this;
    return act.active ? { x: game.landing.offshore - act.away, y: act.lift, z: act.weave.z } : { x: 0, y: 0, z: 0 };
  }
  get craft(): Vec3 {
    const { x, y, z } = this.shift;
    const c = this.game.landing.craft;
    return { x: c.x + x, y, z: c.z + z };
  }
  /** 갑판에 더 세우는 사람 */
  cast(clock: number): Figure[] {
    const { act, craft: c } = this;
    if (!act.active) return [];
    const since = act.t - LANDING_ACT.fall;
    return [Object.assign(this.mate, { x: c.x - 0.9, y: c.y + 0.3, z: c.z - 1.5, alive: since < 0, diedAt: clock - since })];
  }

  /* ---------- 입력 ---------- */
  /** 상륙 대본이 가져간 키면 true */
  key(code: string, repeat: boolean): boolean {
    if (!this.offshore) return false;
    if (code === 'KeyC') {
      if (!repeat) this.duck();
      return true;
    }
    if (code !== 'Space' || !this.act.pumping) return false;
    if (!repeat) {
      this.downAt = performance.now();
      this.pump();
    } else if (performance.now() - this.downAt > HOLD) this.game.skipLanding();
    return true;
  }
  private pump(): void {
    const r = this.act.pump();
    if (!r) return;
    this.game.sound.pump(r === 'hit');
    this.ui.say(r === 'hit' ? '배수 · 출력 상승' : '박자가 어긋났다', r === 'hit');
  }
  duck(on?: boolean): boolean {
    if (!this.offshore) return false;
    this.act.duck.toggle(on);
    this.game.sound.slide();
    return true;
  }
  judge(ok: boolean): boolean {
    if (!this.act.active || !this.act.qte.judge(ok)) return false;
    this.game.sound.pump(ok);
    return true;
  }

  /* ---------- 진행 ---------- */
  step(dt: number): void {
    const { act, game } = this;
    const from = act.t;
    for (const e of act.step(dt)) this.on(e);
    if (!this.offshore) return;
    const { sound } = game;
    // 둘레의 물결에서 배가 맞고 해안이 잇따라 터지는 소리
    for (const b of boomsIn(from, act.t)) {
      const [d, pan] = game.distPan(b.x, b.y, b.z);
      sound.explosion(d * 0.6, pan, true);
      sound.shell(d * 0.6, pan);
    }
    sound.engine(0.12 + 0.3 * ((act.qte.speed - 0.6) / 0.8), 0.95);
    this.wake(dt);
    if (act.act > 1) this.guns(dt);
  }
  /** 옆 모래밭에 닿는 램프와 병력의 총성. 매치가 시작된 뒤에는 멀고 드물게 깔린다. */
  skirmish(dt: number): void {
    const { game } = this;
    const wave = game.world.coast?.wave;
    if (!wave?.group.visible || !(game.landing.active || game.phase === 'playing')) return;
    const [from, t] = [this.heard, wave.clock];
    this.heard = t;
    // 대본을 건너뛴 사이의 소리를 한꺼번에 내지 않는다
    if (t > from && t - from < 1) for (const b of landingsIn(from, t)) game.sound.clang(...game.distPan(b.x, b.y, b.z));
    const { troops } = wave.assault;
    if (!troops || (this.volleyT -= dt) > 0) return;
    const calm = !game.landing.active;
    this.volleyT = (calm ? 1.6 : 0.5) + Math.random() * (calm ? 2.4 : 0.8);
    const [d, pan] = game.distPan(-30, 1, (Math.random() < 0.5 ? -1 : 1) * (62 + Math.random() * 40));
    game.sound.volley(d * (calm ? 1.6 : 1), pan);
  }
  caption(opening: readonly Line[]): void {
    const line = LANDING_RADIO.filter((r) => this.act.t >= r.at).at(-1)!.line;
    if (this.game.story.caption(typeof line === 'number' ? opening[line]! : line)) this.game.sound.squelch();
  }

  private on(e: ActEvent): void {
    const { act, game, craft: c } = this;
    const { fx, sound } = game;
    switch (e.t) {
      case 'boat':
        return game.beach.boom({ x: CRAFTS[1].x - act.off(1), y: 1.4, z: CRAFTS[1].z }, true);
      case 'fall':
        fx.impact(c.x - 0.9, c.y + 1.5, c.z - 1.5, 1, 0.3, 0, 'flesh');
        sound.farGun(-0.3);
        return sound.cry(...game.distPan(c.x - 0.9, 1.5, c.z - 1.5));
      case 'light':
        return sound.clang(18, (e.i - 1) * 0.5);
      case 'count':
        return sound.warn(e.n * 0.4);
      case 'miss':
        sound.pump(false);
        return this.ui.say('놓쳤다 · 출력 저하', false);
      case 'leak':
        // 물막이 틈으로 샌다
        sound.splat(true, 6, 0);
        for (let i = 0; i < 6; i++) fx.emit({ x: c.x - 1 + rnd(2), y: c.y + 1.6, z: c.z + 2.2, vx: rnd(0.6), vy: 1.5 + Math.random() * 2, vz: -1.5 - Math.random(), life: 0.7, size: 0.12, grow: 0.7, color: 0xdfeaee, alpha: 0.7, gravity: 9 });
        return;
      case 'shot':
        return this.shot(e.blocked);
    }
  }
  /** 뱃전을 두드리는 한 줄기 */
  private shot(blocked: boolean): void {
    const { game, craft: c } = this;
    const { fx, sound } = game;
    const nest = pick(NESTS);
    v.set(nest.x - 1.9, nest.y + 0.7, nest.z);
    fx.muzzle(v, 2.4, 0);
    for (let i = 0; i < 2; i++) {
      const at = { x: c.x + 5.9 - i * 3, y: c.y + 1.9 + Math.random() * 0.5, z: c.z + rnd(2.3) };
      fx.tracerLine(v, at, 0xffa04a, 1.6);
      fx.impact(at.x, at.y, at.z, 0.4, 0.8, 0, 'metal');
      // 튕겨 오르는 탄
      fx.tracerLine(new THREE.Vector3(at.x, at.y, at.z), { x: at.x - 14 - Math.random() * 20, y: 9 + Math.random() * 14, z: at.z + rnd(18) }, 0xffd9a0, 0.8);
    }
    const [d, pan] = game.distPan(c.x + 5, 2, c.z + rnd(2));
    if (blocked) sound.ricochet(d, pan, true);
    else sound.pierce(d, pan);
    game.trauma = Math.max(game.trauma, blocked ? 0.42 : 0.72);
    this.ui.say(blocked ? '도탄! 숙여서 막았다' : '피탄! 출력 저하', blocked);
  }
  /** 뒤로 끌리는 물거품과, 돌파하며 부서지는 뱃머리 물보라 */
  private wake(dt: number): void {
    const { act, game: { fx } } = this;
    const k = act.qte.speed;
    for (this.wakeT += dt * 13 * k; this.wakeT >= 1; this.wakeT--) {
      CRAFTS.forEach((c, i) => {
        if (i === 1 && act.sinking) return;
        const x = c.x - act.off(i);
        const z = c.z + (i ? 0 : act.weave.z);
        fx.emit({ x: x - 6.4, y: 0.25, z: z + rnd(1.7), vx: -1.5 - Math.random() * 2, vy: 0.4 + Math.random() * 0.8, vz: rnd(0.8), life: 1.7, size: 0.55, grow: 1.3, color: 0xe4eef2, alpha: 0.36, gravity: 1 });
        if (act.act > 1 && Math.random() < 0.45 * k) {
          const s = Math.random() < 0.5 ? -1 : 1;
          fx.emit({ x: x + 6, y: 0.7, z: z + s * 2.5, vx: 1.5 + rnd(1), vy: 3.6 + Math.random() * 3.4 * k, vz: s * (1.6 + Math.random() * 2.4), life: 0.9, size: 0.3, grow: 1.6, color: 0xf0f6f8, alpha: 0.6, gravity: 9 });
        }
      });
    }
  }
  /** 방벽 위 기관총이 번갈아 바다를 훑고, 포탄이 배 둘레에 떨어진다 */
  private guns(dt: number): void {
    const { act, game, craft: c } = this;
    if ((this.shellT -= dt) <= 0) {
      this.shellT = 2.4 + Math.random() * 2.6;
      const s = Math.random() < 0.5 ? -1 : 1;
      const x = Math.min(SHORE - 6, c.x + 6 + rnd(20));
      game.shell(x, c.z + s * (13 + Math.random() * 24));
    }
    if ((this.fireT -= dt) > 0) return;
    if (this.left-- <= 0) {
      this.left = 6 + Math.floor(Math.random() * 8);
      this.from = pick(NESTS);
      this.fireT = 0.3 + Math.random() * 0.7;
      return;
    }
    this.fireT = 0.12;
    v.set(this.from.x - 1.9, this.from.y + 0.7, this.from.z);
    const near = act.duck.warn ? 6 : 15;
    const to = { x: Math.min(SHORE - 4, c.x + 4 + rnd(12)), y: 0.2, z: c.z + (Math.random() < 0.5 ? -1 : 1) * (3.4 + Math.random() * near) };
    game.fx.muzzle(v, 1.8, 0);
    game.fx.tracerLine(v, to, 0xffa04a);
    game.splat(to);
    const [d, pan] = game.distPan(this.from.x, this.from.y, this.from.z);
    game.sound.pillbox(d * 0.5, pan);
  }

  /* ---------- 화면 ---------- */
  camera(dt: number, base: Shot): void {
    const { act, game, shift: s } = this;
    this.low += ((act.duck.down && this.offshore ? 1 : 0) - this.low) * damp(8, dt);
    const { x, y, z, lx, ly, lz } = act.shot({ x: base.x + s.x, y: base.y + s.y, z: base.z + s.z, lx: base.lx + s.x, ly: base.ly + s.y, lz: base.lz + s.z }, this.low);
    game.trauma = Math.max(0, game.trauma - dt * 1.5);
    const calm = game.still.matches;
    const sh = calm ? 0 : game.trauma ** 2;
    const sway = calm ? 0 : Math.sin((act.active ? act.t : game.landing.elapsed) * 1.4) * 0.06;
    const t = act.t * 38;
    game.camera.position.set(x + Math.sin(t * 0.91) * sh * 0.14, y + sway + Math.sin(t * 1.19 + 1) * sh * 0.2, z + Math.sin(t * 1.03 + 2) * sh * 0.14);
    // 맞은 왼쪽 배를 돌아본다
    const g = calm ? 0 : act.glance * 0.85;
    const boat = CRAFTS[1];
    const bx = boat.x - act.off(1);
    const roll = act.weave.roll * 0.7 + Math.sin(t * 1.27) * sh * 0.05;
    game.camera.up.set(0, Math.cos(roll), Math.sin(roll));
    v.set(lerp(lx, bx + 4, g), lerp(ly, 1.2, g), lerp(lz, boat.z, g));
    // 병력이 뛰는 옆 모래밭도 잠깐 당겨 본다. 옆 배의 뱃전 너머가 보이게 눈을 높인다.
    const aside = Math.abs(act.aside);
    game.camera.position.y += aside * 7;
    game.camera.lookAt(v.lerp(BEACH.setZ(Math.sign(act.aside) * 76), aside * 0.94));
    if (aside) game.setFov(lerp(62, 30, aside));
  }
  /** 카메라가 자리를 잡은 뒤 */
  draw(dt: number): void {
    const { game, act } = this;
    if (!game.landing.active) return;
    const lit = game.world.coast!.lights.glare;
    this.ui.update(act, dt, clamp(lit, 0, 1) * (game.still.matches ? 0.2 : 0.5));
    this.dawn(act.dawn, act.haze);
  }
  private dawn(k: number, haze = 1): void {
    if (k === 1 && !this.dark) return;
    this.dark = k < 1;
    this.game.dim(k, undefined, haze);
  }
  /** 대본을 그 초로 옮긴다. 되감으면 첫 파도도 처음부터 다시 센다. */
  seek(sec: number): boolean {
    const { act, game: { landing, beach } } = this;
    const back = sec < act.t;
    if (!landing.active || !act.seek(sec)) return false;
    if (back) {
      landing.start();
      beach.open();
    }
    // 마지막 순간은 다음 걸음이 끝낸다
    landing.step(Math.min(LANDING_ACT.sec - LANDING_ACT.ramp - 1e-3, act.landed) - landing.elapsed);
    beach.wave!.step(Math.max(0, act.wave - beach.wave!.clock));
    return true;
  }
}
