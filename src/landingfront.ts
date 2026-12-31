import * as THREE from 'three';
import { extra } from './beach';
import { CRAFTS, type Shot } from './core/landing';
import { LANDING_ACT, LandingAct, type ActEvent } from './core/landingact';
import { landingsIn } from './core/landingassault';
import { coverSpot, farther, goOf, LandingRush, nearestSteel, paceAt, RUSH, Storm, STORM, type RushEvent } from './core/landingrush';
import { boatAt, boomsIn } from './core/landingwave';
import { SHORE } from './core/landmap';
import { clamp, damp, lerp, type Vec3 } from './core/math';
import { PHYS } from './core/physics';
import { NESTS } from './core/resistance';
import { blocked } from './core/solids';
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
/** 카운트다운 무전의 말하는 이. 5초는 대본에 있던 줄(60초 자리)이 맡는다. */
const CALLER = '노바';
const LAST_CALL = 60;

/** 상륙 90초(core/landingact)를 Game의 화면·소리·입력에 잇는다. 램프부터는 기존 상륙 연출이 이어받는다. */
export class LandingFront {
  readonly act = new LandingAct();
  /** 고속 상륙의 선체·침수·카운트다운과, 램프 앞의 탄막 */
  readonly rush = new LandingRush();
  readonly storm = new Storm(Math.random);
  private kmh = 0;
  private frontT = 0;
  /** 불타는 옆 배: RUSH.scars의 차례와 꺼지는 때(대본의 초) */
  private burning: { i: number; until: number }[] = [];
  private steel: Vec3[] = [];
  /** 숨을 장애물 */
  private cover: Vec3 | null = null;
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
  /** 이 줄기가 노리는 옆 배. 물을 훑으면 -1. */
  private at = -1;
  private from: Vec3 = NESTS[0]!;
  private shellT = 0;

  constructor(private readonly game: Game) {
    this.ui = new LandingUi({ pump: () => this.pump(), duck: () => this.duck(), skip: () => void game.skipLanding() });
  }

  start(): void {
    this.act.start();
    this.act.calm = this.game.still.matches;
    this.act.stretch = this.game.world.coast!.wave.stretch = RUSH.stretch;
    this.act.rock = (i) => (this.act.calm ? { y: 0, pitch: 0 } : this.rush.heave(this.go, i));
    this.rush.reset();
    this.burning = [];
    this.kmh = 0;
    this.calmDown();
    this.low = this.left = 0;
    this.dark = true;
    this.shellT = 2;
    this.downAt = Infinity;
    this.game.trauma = 0;
    this.ui.update(this.act, 9, 0, this.rush, 0);
  }
  stop(): void {
    this.act.skip();
    this.burning = [];
    if (this.game.world.coast) this.game.world.coast.wave.stretch = 1;
    this.game.sound.engine(null);
    this.game.sound.rush(null);
    this.calmDown();
    this.dawn(1);
  }
  /** 바다를 건너는 중. 램프가 내려오기 시작하면 해변의 첫 파도가 이어받는다. */
  get offshore(): boolean {
    return this.game.landing.active && this.act.active && !this.act.landed;
  }
  /** 우리 배가 기존 상륙 연출의 자리에서 벗어난 만큼 */
  get shift(): Vec3 {
    const { act, game } = this;
    return act.active ? { x: game.landing.offshore - act.gap, y: act.lift + act.rock(0).y, z: act.weave.z } : { x: 0, y: 0, z: 0 };
  }
  get craft(): Vec3 {
    const { x, y, z } = this.shift;
    const c = this.game.landing.craft;
    return { x: c.x + x, y, z: c.z + z };
  }
  /** 달리는 정도 0..1 */
  get go(): number {
    return this.act.active ? goOf(this.act.away, this.act.qte.active ? this.act.qte.speed : 1) : 0;
  }
  /** 갑판 위의 x에서, 뱃머리가 들린 만큼 달라지는 높이 */
  tilt(x: number): number {
    return this.act.active ? this.act.rock(0).pitch * (x - this.craft.x) : 0;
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
    if (r === 'hit') this.bail();
    else this.ui.say('박자가 어긋났다', false);
  }
  /** 박자를 맞힌 펌프: 물을 퍼내고, 뚫린 곳이 있으면 틈을 막는다 */
  private bail(): void {
    const e = this.rush.pump();
    if (e) return this.tell(e);
    const { breach } = this.rush;
    this.ui.say(breach ? `배수 · 틈막이 ${RUSH.patch.need - breach}/${RUSH.patch.need}` : '배수 · 출력 상승', true);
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
    if (ok) this.bail();
    return true;
  }

  /* ---------- 진행 ---------- */
  step(dt: number): void {
    const { act, game } = this;
    const { sound } = game;
    const [from, gap] = [act.t, act.gap];
    for (const e of act.step(this.rush.scripted(dt, from))) this.on(e);
    if (!act.active) return;
    this.kmh += (LandingRush.kmh(gap, act.gap, dt) - this.kmh) * damp(5, dt);
    for (const e of this.rush.step(dt, act.t, this.go)) this.tell(e);
    this.blaze(dt);
    if (act.landed) this.front(dt);
    if (!this.offshore) return;
    if (this.rush.breach) this.leak(dt);
    // 둘레의 물결에서 배가 맞고 해안이 잇따라 터지는 소리
    for (const b of boomsIn(from, act.t)) {
      const [d, pan] = game.distPan(b.x, b.y, b.z);
      sound.explosion(d * 0.6, pan, true);
      sound.shell(d * 0.6, pan);
    }
    sound.engine(0.5 + 0.45 * ((act.qte.speed - 0.6) / 0.8), 1.15);
    sound.rush(0.2 + 0.4 * this.go, 0.12);
    this.wake(dt);
    if (act.act > 1) this.guns(dt);
  }
  /** 옆 모래밭에 닿는 램프와 병력의 총성. 매치가 시작된 뒤에는 멀고 드물게 깔린다. */
  skirmish(dt: number): void {
    const { game } = this;
    if (!game.landing.active) this.storming(dt);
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
    const { act, rush } = this;
    const calling = act.active && rush.callAge < RUSH.callFor && rush.eta > 6;
    // '램프 5초!'는 정말 5초가 남은 때로 미룬다
    const last = LANDING_RADIO.find((r) => r.at === LAST_CALL)!;
    const rows = LANDING_RADIO.filter((r) => act.t >= r.at && r !== last);
    const line = calling ? ([CALLER, rush.call] as Line) : act.active && !act.landed && rush.eta <= 5 && rush.eta > 1.8 ? last.line : rows.at(-1)!.line;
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
    this.ui.say(blocked ? '도탄! 숙여서 막았다' : '피탄! 선체 손상', blocked);
    for (const e of this.rush.shot(blocked)) this.tell(e);
  }
  /* ---------- 고속 상륙과 버티기 (core/landingrush) ---------- */
  private tell(e: RushEvent): void {
    const { act, game, craft: c } = this;
    const { fx, sound } = game;
    switch (e.t) {
      case 'call':
        return sound.warn(0.4 + 6 / e.sec);
      case 'slam':
        return this.slam(e.k);
      case 'near':
        game.shell(c.x + 3, c.z - 6);
        fx.explosion(c.x + 3, 0.5, c.z - 5.4, false, true);
        game.trauma = Math.max(game.trauma, 1);
        return;
      case 'breach':
        sound.pierce(4, -0.3);
        sound.clang(3, -0.3);
        game.trauma = Math.max(game.trauma, 0.8);
        return this.ui.say('선체 파손! 펌프 박자로 틈을 막아라', false);
      case 'sealed':
        sound.clang(2, 0.1);
        return this.ui.say('틈을 막았다 · 물이 빠진다', true);
      case 'drown':
        sound.splat(true, 3, 0);
        return this.ui.say('물이 가득 찼다! 선체 손상', false);
      case 'scar': {
        const at = this.scar(e.i);
        const [d, pan] = game.distPan(at.x, 1, at.z);
        fx.explosion(at.x + 1, 1.2, at.z, false, !e.again);
        sound.explosion(d * (e.again ? 0.8 : 0.6), pan, true);
        if (!e.again) {
          game.world.coast!.shell(at.x + 4, 0, at.z + 4, false);
          this.burning.push({ i: e.i, until: act.t + RUSH.scars[e.i]!.sec });
        }
        game.trauma = Math.max(game.trauma, 0.3);
      }
    }
  }
  /** 맞은 옆 배가 지금 있는 자리 */
  private scar(i: number): { x: number; z: number } {
    const s = RUSH.scars[i]!;
    const { act } = this;
    if ('craft' in s) return { x: CRAFTS[s.craft].x - act.off(s.craft), z: CRAFTS[s.craft].z };
    const p = boatAt(s.wave, act.t);
    return { x: farther(p.x, act.stretch), z: p.z };
  }
  /** 불길과 연기를 달고 달리는 옆 배 */
  private blaze(dt: number): void {
    const { fx } = this.game;
    this.burning = this.burning.filter((b) => this.act.t < b.until);
    for (const { i } of this.burning) {
      if (Math.random() > dt * 26) continue;
      const { x, z } = this.scar(i);
      fx.emit({ x: x - 1 + rnd(2.4), y: 1.6, z: z + rnd(1.4), vx: -3 + rnd(0.6), vy: 2.2 + Math.random() * 2.2, vz: rnd(0.5), life: 0.5 + Math.random() * 0.4, size: 1.5, grow: 0.3, color: Math.random() < 0.5 ? 0xff6a1a : 0xffa234, alpha: 0.8, add: 0.35, drag: 0.9 });
      fx.emit({ x: x - 2 + rnd(1.4), y: 2.8, z: z + rnd(1), vx: -4 + rnd(0.6), vy: 2.6 + Math.random() * 1.4, vz: rnd(0.4), life: 3.2, size: 1.5, grow: 1.9, color: 0x2a2523, alpha: 0.6, drag: 0.25 });
    }
  }
  /** 뱃머리가 물결을 때린다: 양옆으로 부서지는 물보라와 갑판에 튀는 물 */
  private slam(k: number): void {
    const { game, craft: c } = this;
    game.sound.slam(k);
    if (!this.act.calm) game.trauma = Math.max(game.trauma, 0.2 + 0.18 * k);
    for (let i = 0; i < 22; i++) {
      const s = i % 2 ? 1 : -1;
      const over = i > 16;
      game.fx.emit({ x: c.x + 6.2 + rnd(0.5), y: c.y + (over ? 1.8 : 0.6), z: c.z + s * (over ? Math.random() * 2 : 2.6), vx: over ? -5 - Math.random() * 3 : -2 + rnd(1.6), vy: 3 + Math.random() * 4.4 * k, vz: s * (over ? 0.5 : 2.2 + Math.random() * 4), life: 0.8 + Math.random() * 0.4, size: over ? 0.12 : 0.36, grow: over ? 0.6 : 2, color: 0xf2f8fa, alpha: 0.62, gravity: 10 });
    }
  }
  /** 뚫린 뱃전으로 물이 뿜어 들어온다 */
  private leak(dt: number): void {
    const { game: { fx }, craft: c } = this;
    if (Math.random() > dt * 30) return;
    for (let i = 0; i < 2; i++) fx.emit({ x: c.x + 1.2 + rnd(0.25), y: c.y + 1, z: c.z - 2.25, vx: rnd(0.8), vy: 1.6 + Math.random() * 1.6, vz: 2.6 + Math.random() * 2.4, life: 0.6, size: 0.12, grow: 0.8, color: 0xdfeaee, alpha: 0.75, gravity: 9 });
  }
  /** 램프가 내려오는 동안 정면에서 쏟아지는 기관총: 뱃머리와 램프에 불꽃이 튄다 */
  private front(dt: number): void {
    const { game, craft: c } = this;
    for (this.frontT += dt * 17; this.frontT >= 1; this.frontT--) {
      const n = pick(NESTS);
      v.set(n.x - 1.9, n.y + 0.7, n.z);
      const to = { x: c.x + 5 + rnd(3), y: 0.4 + Math.random() * 2.2, z: c.z + rnd(3.4) };
      game.fx.muzzle(v, 2, 0);
      game.fx.tracerLine(v, to, 0xffa04a, 1.3);
      if (Math.random() < 0.6) game.fx.impact(to.x, to.y, to.z, 1, 0.5, 0, 'metal');
      const [d, pan] = game.distPan(n.x, n.y, n.z);
      game.sound.pillbox(d * 0.5, pan);
      if (Math.random() < 0.3) game.sound.ricochet(4, rnd(0.8), true);
    }
  }
  /** 램프를 내려섰다: 버틴 만큼의 체력으로 시작하고, 탄막이 우리를 노린다 */
  ashore(): void {
    const { game, rush } = this;
    const p = game.sim.player;
    if (rush.hp < p.hp) {
      p.hp = rush.hp;
      p.hurtAt = game.sim.time;
    }
    this.steel = game.sim.solids.filter((s) => s.mat === 'metal' && s.y1 === 1.2 && Math.abs(s.x1 - s.x0 - 1.1) < 1e-6).map((s) => ({ x: (s.x0 + s.x1) / 2, y: 0, z: (s.z0 + s.z1) / 2 }));
    this.storm.start(NESTS.length);
  }
  private calmDown(): void {
    this.storm.stop();
    this.cover = this.game.hud.route = null;
    this.ui.cover(null, false);
  }
  /** 내려선 뒤의 탄막. 철재 장애물 뒤로 숨으면 잦아든다. */
  private storming(dt: number): void {
    const { game, storm } = this;
    if (!storm.active) return;
    const { sim, fx, sound } = game;
    const p = sim.player;
    if (!p.alive || game.phase !== 'playing' || game.manned || !game.beach.holdout?.active) return void (game.phase === 'playing' && this.calmDown());
    const chest = { x: p.x, y: p.y + Math.min(1.05, p.height * 0.6), z: p.z };
    const guns = NESTS.map((n) => ({ x: n.x - 1.6, y: n.y + 0.7, z: n.z }));
    const hidden = guns.filter((g) => blocked(chest, g, sim.solids)).length * 2 > guns.length;
    if (!hidden || !this.cover) this.cover = nearestSteel(p, this.steel);
    for (const e of storm.step(dt, chest, hidden, this.cover)) {
      if (e.t === 'end') {
        this.calmDown();
        if (e.how !== 'time') game.hud.banner(e.how === 'cover' ? '탄막이 지나갔다 · 전진!' : '탄막 돌파!', 'ally');
        return;
      }
      const n = guns[e.gun]!;
      if (e.t === 'hurt') {
        const foe = sim.soldiers.find((s) => s.team === 'enemy');
        const was = p.hp;
        if (foe) sim.damage(p, STORM.damage, foe, false, 'pillbox', n);
        storm.took(was - p.hp);
        continue;
      }
      v.set(n.x, n.y, n.z);
      fx.muzzle(v, 1.7, 0);
      fx.tracerLine(v, e.to, 0xffa04a, 1.2);
      if (e.to.y > 0.05 && hidden) {
        fx.impact(e.to.x, e.to.y, e.to.z, 1, 0.6, 0, 'metal');
        if (Math.random() < 0.4) sound.ricochet(2, rnd(0.6), true);
      } else game.splat({ ...e.to, y: 0 });
      const [d, pan] = game.distPan(n.x, n.y, n.z);
      sound.pillbox(d * 0.55, pan);
      if (Math.random() < 0.25) sound.whiz(1.5, rnd(0.9));
    }
    const spot = this.cover && coverSpot(this.cover);
    game.hud.route = spot && !hidden ? [spot] : null;
    this.ui.cover(spot && { dx: spot.x - p.x, dz: spot.z - p.z, yaw: game.input.state.yaw, left: storm.left }, hidden);
  }
  /** debug: 선체를 n으로 맞추거나 뱃전을 뚫는다 */
  wound(n: number): boolean {
    if (!Number.isFinite(n)) return false;
    for (const e of this.rush.set(n)) this.tell(e);
    return true;
  }
  tear(): boolean {
    if (this.rush.breach) return false;
    this.tell(this.rush.tear());
    return true;
  }
  rushState() {
    return { ...this.rush.state(), kmh: Math.round(this.kmh), pace: paceAt(this.act.t), stretch: this.act.stretch, storm: this.storm.state() };
  }
  /** 뒤로 끌리는 물거품과, 돌파하며 부서지는 뱃머리 물보라 */
  private wake(dt: number): void {
    const { act, game: { fx } } = this;
    const k = act.qte.speed;
    for (this.wakeT += dt * 20 * k; this.wakeT >= 1; this.wakeT--) {
      CRAFTS.forEach((c, i) => {
        if (i === 1 && act.sinking) return;
        const x = c.x - act.off(i);
        const z = c.z + (i ? 0 : act.weave.z);
        fx.emit({ x: x - 6.4, y: 0.25, z: z + rnd(1.7), vx: -3 - Math.random() * 4, vy: 0.4 + Math.random() * 0.8, vz: rnd(0.8), life: 1.7, size: 0.55, grow: 1.3, color: 0xe4eef2, alpha: 0.36, gravity: 1 });
        if (Math.random() < 0.5 * k) {
          const s = Math.random() < 0.5 ? -1 : 1;
          fx.emit({ x: x + 6, y: 0.7, z: z + s * 2.5, vx: 1.5 + rnd(1), vy: 3.6 + Math.random() * 3.4 * k, vz: s * (1.6 + Math.random() * 2.4), life: 0.9, size: 0.42, grow: 2.2, color: 0xf0f6f8, alpha: 0.6, gravity: 9 });
          // 물 위에 남아 뱃전을 스쳐 지나가는 거품
          fx.emit({ x: x + 6.5, y: 0.3, z: z + s * (3 + Math.random() * 1.6), vy: 0.2, vz: s * 0.8, life: 1.9, size: 0.6, grow: 1.1, color: 0xeef5f7, alpha: 0.42 });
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
      this.at = Math.random() < 0.35 ? Math.floor(Math.random() * RUSH.scars.length) : -1;
      this.fireT = 0.3 + Math.random() * 0.7;
      return;
    }
    this.fireT = 0.12;
    v.set(this.from.x - 1.9, this.from.y + 0.7, this.from.z);
    const near = act.duck.warn ? 6 : 15;
    const to = { x: Math.min(SHORE - 4, c.x + 4 + rnd(12)), y: 0.2, z: c.z + (Math.random() < 0.5 ? -1 : 1) * (3.4 + Math.random() * near) };
    game.fx.muzzle(v, 1.8, 0);
    if (this.at >= 0) {
      // 옆 배의 뱃전을 두드린다
      const s = this.scar(this.at);
      Object.assign(to, { x: s.x + 5.6 + rnd(1.5), y: 1 + Math.random(), z: s.z + rnd(2.4) });
      game.fx.impact(to.x, to.y, to.z, 0.6, 0.8, 0, 'metal');
    } else game.splat(to);
    game.fx.tracerLine(v, to, 0xffa04a);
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
    const rise = this.tilt(x);
    game.camera.position.set(x + Math.sin(t * 0.91) * sh * 0.14, y + rise + sway + Math.sin(t * 1.19 + 1) * sh * 0.2, z + Math.sin(t * 1.03 + 2) * sh * 0.14);
    // 맞은 왼쪽 배를 돌아본다
    const g = calm ? 0 : act.glance * 0.85;
    const boat = CRAFTS[1];
    const bx = boat.x - act.off(1);
    const roll = act.weave.roll * 0.7 + Math.sin(t * 1.27) * sh * 0.05;
    game.camera.up.set(0, Math.cos(roll), Math.sin(roll));
    v.set(lerp(lx, bx + 4, g), lerp(ly + this.tilt(lx) * 0.35, 1.2, g), lerp(lz, boat.z, g));
    // 병력이 뛰는 옆 모래밭도 잠깐 당겨 본다. 옆 배의 뱃전 너머가 보이게 눈을 높인다.
    const aside = Math.abs(act.aside);
    game.camera.position.y += aside * 7;
    game.camera.lookAt(v.lerp(BEACH.setZ(Math.sign(act.aside) * 76), aside * 0.94));
    if (act.active && !act.landed && !calm) game.setFov(lerp(62, 71, this.go));
    if (aside) game.setFov(lerp(62, 30, aside));
  }
  /** 카메라가 자리를 잡은 뒤 */
  draw(dt: number): void {
    const { game, act } = this;
    if (!game.landing.active) return;
    const lit = game.world.coast!.lights.glare;
    this.ui.update(act, dt, clamp(lit, 0, 1) * (game.still.matches ? 0.2 : 0.5), this.rush, this.kmh);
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
    this.rush.seek(sec);
    this.burning = [];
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
