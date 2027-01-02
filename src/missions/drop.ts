import * as THREE from 'three';
import { dropScene } from '../core/campaign10';
import type { Dialogue } from '../core/dialogue';
import { Crisis, CRISIS, CRY, type CrisisEvent } from '../core/crisis';
import { Drop, DROP, PLANE_LOSS, Skirmish, WINGS, type DropEvent } from '../core/drop';
import { EXTRA_LOSS, join, NET, netAim, PlaneHit, type HitEvent } from '../core/drophit';
import { MOONLIT } from '../core/environment';
import { Losses, type LossEvent } from '../core/losses';
import { clamp, damp, lerp, mulberry32, smooth, wrapAngle, yawTo, type Vec3 } from '../core/math';
import { BAIL_OUT, CAMPAIGN10, DOOMED, LAST_CALL, type Scene } from '../story';
import { DropUi } from '../ui/missions';
import { setAir } from '../view/atmosphere';
import type { DropView } from '../view/missions/drop';
import { nestMuzzle } from '../view/nests';
import { r2, rnd, SkyMission } from './base';

/** 땅에 닿은 뒤 일어서서 총을 들기까지(초) */
const RISE = 1.5;
/** 앞선 대원 셋이 문을 빠져나가는 데 걸리는 시간(초). 그동안은 문가를 비워 준다. */
const MATES_OUT = 2;
/** 문 안에서 둘러볼 수 있는 폭 */
const CABIN = { yaw: 1.25, pitch: [-0.75, 0.6] } as const;
const NO_SKY = { planes: 0, farPlanes: 0, chutes: 0, landed: 0, horde: 0, sticks: 0 } as const;
const at = new THREE.Vector3();
const turn = new THREE.Euler();
const tilt = new THREE.Quaternion();

/** 제7막 아군 공수 강하: 수송기 문 → 낙하산 → 지상 합류 */
export class DropFront extends SkyMission<DropView> {
  readonly env = MOONLIT;
  private rules: Drop | null = null;
  /** 정해진 때에 대공포에 떨어지는 다른 수송기 */
  private losses = new Losses(PLANE_LOSS);
  /** 거기에 더해 떨어지는 네 대와, 내가 탄 기체 */
  private extra = new Losses(EXTRA_LOSS);
  private fates = join(this.losses, this.extra);
  private hit = new PlaneHit();
  /** 맞은 뒤 초록 불까지 기내에서 벌어지는 일 */
  private crisis = new Crisis(this.hit);
  private leakT = 0;
  /** 한 번 더 터질 추락 자리 */
  private echoes: (Vec3 & { wait: number })[] = [];
  /** 다음 대공포 구름과 다음 대공 예광탄까지(초) */
  private flakT = 1;
  private streamT = 0;
  private fight = new Skirmish();
  private readonly ui = new DropUi();
  private pilot: { x: number; z: number } | null = null;
  /** 착지하고 지난 시간. 아직이면 -1. */
  private rise = -1;
  private hum = 0;
  private flutter = 0;
  /** 마지막으로 둘러본 뒤 고개를 돌려주기까지(초) */
  private gaze = 0;
  /** 다음 난기류와 문밖을 스치는 예광탄까지, 추락하는 기내의 다음 불꽃까지(초) */
  private bumpT = 1;
  private volleyT = 1;
  private blazeT = 0;

  get clock(): number {
    const drop = this.rules!;
    return drop.time + (drop.phase === 'ground' ? drop.t + this.game.sim.time : 0);
  }
  override get manned(): boolean {
    return this.on && (this.rules!.phase !== 'ground' || (this.rise >= 0 && this.rise < RISE));
  }
  scene(d: Dialogue): Scene | null {
    return dropScene({ time: this.clock, drop: this.rules!, won: this.fight.done }, d);
  }
  protected async load(): Promise<DropView> {
    const view = new (await import('../view/missions/drop')).DropView();
    view.settle(this.game.world.hills);
    return view;
  }

  protected begin(): void {
    const { game } = this;
    this.rules = new Drop(mulberry32(Date.now() % 1e6), CRISIS.drop);
    this.losses = new Losses(PLANE_LOSS);
    this.extra = new Losses(EXTRA_LOSS);
    this.fates = join(this.losses, this.extra);
    this.hit = new PlaneHit();
    this.crisis = new Crisis(this.hit);
    this.echoes = [];
    this.fight = new Skirmish();
    this.pilot = null;
    this.rise = -1;
    [this.bumpT, this.volleyT, this.blazeT] = [1, 1, 0];
    game.deploy('field', 0, () => this.fight, this.env);
    this.dress('drop', 'drop');
    this.lens(2600);
    // 문을 바라보고 선다
    Object.assign(game.input.state, { yaw: 0, pitch: -0.04 });
    this.ui.reset();
    game.input.lock();
    game.hud.banner('제7막 · 아군 공수 강하', 'ally');
  }

  protected tick(dt: number): void {
    const { game } = this;
    const drop = this.rules!;
    const playing = game.phase === 'playing';
    if (drop.phase !== 'ground') {
      if (playing) this.control(drop, dt);
      const left = drop.left;
      drop.step(dt);
      // 남은 시간을 초마다 센다
      if (playing && left !== null && drop.left !== null && Math.ceil(left) !== Math.ceil(drop.left)) game.sound.countTick(left < 4);
      for (const e of drop.events.splice(0)) this.on7(e, drop);
    } else if (this.rise >= 0 && this.rise < RISE) {
      this.rise += dt;
      if (this.rise >= RISE) this.stand();
    } else if (this.fight.done && !this.won) {
      this.won = true;
      game.hud.banner('마을 확보 — 합류 완료', 'ally');
      game.sound.captured();
      this.end.won(this.record());
    }
    for (const e of this.losses.step(dt)) this.wing(e, 1);
    for (const e of this.extra.step(dt)) this.wing(e, 1.6);
    for (const e of this.hit.step(dt, drop)) this.onHit(e, drop);
    for (const e of this.crisis.step(dt, drop.phase === 'plane')) this.onCrisis(e, drop);
    drop.sag = this.crisis.lost;
    for (const f of this.echoes) if ((f.wait -= dt) <= 0) this.crash(f);
    this.echoes = this.echoes.filter((f) => f.wait > 0);
    if (this.hit.hit && drop.phase !== 'ground') this.leak(drop, dt);
    if (drop.phase === 'plane') this.turbulence(drop, dt);
    else if (drop.phase === 'crash') this.blaze(drop, dt);
    if (drop.phase !== 'ground' && !drop.wrecked) this.barrage(drop, dt);
    if (playing) this.noise(drop, dt);
  }
  /** 다른 수송기의 자리 */
  private at = (id: number): Vec3 => this.view!.transport(id, this.fates, this.game.world.time.value);
  /** 기내가 덜컹이고, 문 바로 앞을 예광탄이 훑고 올라간다 */
  private turbulence(drop: Drop, dt: number): void {
    const { game } = this;
    if (!this.view) return;
    if ((this.bumpT -= dt) <= 0) {
      this.bumpT = 0.9 + Math.random() * 1.5;
      this.jolt(0.34 + Math.random() * 0.22);
      if (Math.random() < 0.5) game.sound.rattle();
      // 천장 틈에서 먼지가 떨어진다
      const p = this.view.indoors(rnd(1.8), 2.3, 0.3 + Math.random() * 0.8);
      for (let i = 0; i < 5; i++) game.fx.emit({ x: p.x + rnd(0.2), y: p.y, z: p.z + rnd(0.2), vx: DROP.plane.speed + rnd(0.3), vy: -0.3 - Math.random() * 0.4, life: 0.9, size: 0.07, grow: 0.1, color: 0xa09888, alpha: 0.5 });
    }
    if (drop.door < 0.6 || (this.volleyT -= dt) > 0) return;
    this.volleyT = 0.5 + Math.random() * 0.8;
    const far = -7 - Math.random() * 16;
    const at = rnd(7);
    for (let i = 0; i < 4; i++) {
      const [from, to] = [this.view.indoors(at + i * 1.3 - 5, -46, far - 6), this.view.indoors(at + i * 1.3 + 4, 26, far)];
      game.fx.tracerLine(from, to, i % 2 ? 0xff5a20 : 0xffc43a, 1.6);
    }
    game.sound.whiz(-far, clamp(at / 7, -1, 1));
  }
  /** 곤두박질치는 기내: 불길이 문과 천장으로 번지고 경보가 그치지 않는다 */
  private blaze(drop: Drop, dt: number): void {
    const { game } = this;
    if (drop.wrecked || !this.view) return;
    this.jolt(0.55 + Math.min(0.35, drop.t * 0.1));
    if ((this.blazeT -= dt) > 0) return;
    this.blazeT = 0.05;
    for (let i = 0; i < 7; i++) {
      // 대부분은 내가 보는 문틀을 타고 오른다
      const p = i < 5 ? this.view.indoors((i % 2 ? 1 : -1) * (0.45 + Math.random() * 0.5), Math.random() * 2.1, -0.95) : this.view.indoors(rnd(3.4), 0.2 + Math.random() * 2.2, Math.random() < 0.5 ? -0.7 : 1.9);
      game.fx.emit({ x: p.x, y: p.y, z: p.z, vx: drop.vx + rnd(1), vy: drop.vy + 1.6, vz: rnd(0.6), life: 0.28 + Math.random() * 0.25, size: 0.55, grow: 0.7, color: i % 2 ? 0xff5a14 : 0xffb040, alpha: 0.9, add: 0.9 });
      if (i < 2) game.fx.emit({ x: p.x, y: p.y, z: p.z, vx: drop.vx, vy: drop.vy + 1, life: 0.9, size: 0.6, grow: 1.1, color: 0x1d1a19, alpha: 0.55 });
    }
    if (Math.floor(drop.t / 0.3) !== Math.floor((drop.t - 0.05) / 0.3)) game.sound.alarm();
  }
  /** 편대 둘레에서 터지는 대공포와 땅에서 솟는 예광탄. 나를 노리는 예광탄은 규칙(core/drop)이 따로 쏜다. */
  private barrage(drop: Drop, dt: number): void {
    this.burn(dt, this.fates, this.at);
    const near = WINGS.map((_, id) => id).filter((id) => !this.fates.down(id)).map(this.at).sort((a, b) => Math.abs(a.x - drop.x) - Math.abs(b.x - drop.x))[0];
    if (!near || Math.abs(near.x - drop.x) > 260) return;
    if ((this.flakT -= dt) <= 0) {
      this.flakT = 0.12 + Math.random() * 0.16;
      // 셋에 한 발은 내 바로 곁에서 터진다. 기내에 있으면 문밖이다.
      const mine = drop.alt > 110 && Math.random() < 0.34;
      const a = drop.phase === 'plane' ? -Math.PI / 2 + rnd(0.9) : Math.random() * 6.28;
      const r = 20 + Math.random() * 30;
      const p = mine ? { x: drop.x + Math.cos(a) * r, y: drop.alt + rnd(11), z: drop.z + Math.sin(a) * r } : { x: near.x + rnd(58), y: near.y + rnd(22), z: near.z + rnd(34) };
      const d = this.burst(p, 0.8 + Math.random() * 0.6);
      if (d < 70) this.jolt(0.5 - d / 180);
    }
    if ((this.streamT -= dt) > 0) return;
    this.streamT = 0.1;
    // 화점 넷씩 번갈아 쏘아 하늘에 그물을 친다
    const n = Math.floor(drop.time * 10);
    NET.forEach(({ x, z, color }, i) => {
      const to = (n + i) % 3 ? netAim(i, drop.time) : null;
      if (to) this.game.fx.tracerLine(this.view!.point(nestMuzzle({ x, y: 0, z }, near)), { x: near.x + to.x, y: near.y + to.y, z: near.z + to.z }, color, 2.4);
    });
  }
  /** 대공포 한 발: 주황 섬광이 꺼지면 검은 덩어리 서넛이 흩어져 머문다. 카메라까지의 거리를 돌려준다. */
  private burst(p: Vec3, size: number): number {
    const { game } = this;
    const { fx } = game;
    fx.muzzle(this.view!.point(p), 9 * size, 0);
    const lumps = 3 + Math.floor(Math.random() * 3);
    for (let i = 0; i < lumps; i++) {
      const [x, y, z] = [rnd(3.4 * size), rnd(2.6 * size), rnd(3.4 * size)];
      for (let j = 0; j < 3; j++) fx.emit({ x: p.x + x + rnd(size), y: p.y + y + rnd(size), z: p.z + z + rnd(size), vx: x * 0.8, vy: y * 0.6 - 0.3, vz: z * 0.8, life: 3 + Math.random() * 2.4, size: 2.3 * size, grow: 1.9, color: j ? 0x17171a : 0x3a3634, alpha: 0.8, drag: 0.9 });
    }
    for (let i = 0; i < 4; i++) fx.emit({ x: p.x + rnd(size), y: p.y + rnd(size), z: p.z + rnd(size), life: 0.22 + Math.random() * 0.2, size: (3.4 - i * 0.5) * size, grow: 3, color: i % 2 ? 0xffc23a : 0xff6a1a, alpha: 0.95, add: 0.9 });
    this.sparks(p, 4);
    const [d, pan] = game.distPan(p.x, p.y, p.z);
    game.sound.airburst(d, pan, false);
    return d;
  }
  /** 내가 탄 수송기에 일어나는 일 */
  private onHit(e: HitEvent, drop: Drop): void {
    const { game, ui } = this;
    const { fx, sound } = game;
    if (e === 'beep') return sound.alarm();
    if (e === 'stall') return drop.phase === 'plane' ? sound.stall() : undefined;
    if (e === 'shout') return game.talk.force(BAIL_OUT, this.clock);
    if (e === 'bail') {
      ui.warn('마지막 경고 — 지금 뛰세요', drop.time, 3.4);
      sound.warn(1.4);
      return game.talk.force(LAST_CALL, this.clock);
    }
    if (!this.view) return;
    const at = this.view.engine();
    this.blast(at, 0.9);
    this.jolt(1);
    ui.pulse();
    ui.warn('피격 — 엔진 1기 정지', drop.time, 4);
    sound.rip();
    // 문가와 천장 틈으로 불꽃과 파편이 쏟아진다
    for (const [x, y] of [[0.9, 2], [-0.9, 2], [2.4, 2.3], [-2.2, 2.3]] as const) {
      const p = this.view.indoors(x, y, -0.5);
      for (let i = 0; i < 16; i++) fx.emit({ x: p.x, y: p.y, z: p.z, vx: DROP.plane.speed + rnd(3), vy: 0.5 - Math.random() * 2.4, vz: Math.random() * 3.4, life: 0.5 + Math.random() * 0.6, size: 0.035, color: i % 2 ? 0xffc861 : 0xfff0c0, add: 1, gravity: 7 });
    }
  }
  /** 초록 불까지 이어지는 기내의 위급한 몇 초 */
  private onCrisis(e: CrisisEvent, drop: Drop): void {
    const { game, ui } = this;
    const { sound, hud } = game;
    if (e === 'cry') {
      hud.banner(`대원 · “${CRY}”`, 'enemy');
      return sound.squelch();
    }
    if (e === 'dark') {
      sound.short();
      return ui.say('기내 전원 상실 — 비상등', drop.time, 2);
    }
    if (e === 'low') {
      ui.warn('고도 상실 — 강하 준비', drop.time, 3);
      return sound.warn(1.4);
    }
    if (!this.view) return;
    // 문 바로 바깥에서 한 발 더 터진다. 파편이 외피를 때린다.
    const at = this.view.indoors(rnd(3), 2 + rnd(1.5), -9 - Math.random() * 4);
    this.burst(at, 1.5);
    this.jolt(0.95);
    ui.pulse();
    sound.plate();
    for (let i = 0; i < 26; i++) {
      const p = this.view.indoors(rnd(2.6), 0.4 + Math.random() * 1.9, -0.7);
      game.fx.emit({ x: p.x, y: p.y, z: p.z, vx: DROP.plane.speed + rnd(4), vy: rnd(2.4), vz: 1 + Math.random() * 4.5, life: 0.3 + Math.random() * 0.4, size: 0.04, color: i % 3 ? 0xffc861 : 0xffffff, add: 1, gravity: 6 });
    }
  }
  /** 맞은 기체: 엔진이 끄는 불과 연기, 기내 틈에서 새는 불꽃과 연기 */
  private leak(drop: Drop, dt: number): void {
    const { fx } = this.game;
    const { t } = this.hit;
    if ((this.leakT -= dt) > 0 || !this.view) return;
    this.leakT = 0.05;
    const e = this.view.engine();
    const near = Math.hypot(e.x - drop.x, e.z - drop.z) < 230;
    if (near) {
      this.puff({ x: e.x - 1.5, y: e.y + 0.2, z: e.z }, 1.3, true, false, 0, 3.4);
      for (let i = 0; i < 3; i++) fx.emit({ x: e.x + rnd(0.6), y: e.y + 0.3 + rnd(0.3), z: e.z + rnd(0.4), vx: 5, vy: 0.7, life: 0.28 + Math.random() * 0.25, size: 1.3, grow: -0.3, color: i % 2 ? 0xff5a14 : 0xffb040, alpha: 0.9, add: 0.85 });
    }
    if (drop.phase !== 'plane' || t > 9) return;
    const side = Math.random() < 0.5 ? -1 : 1;
    const crack = this.view.indoors(side * (0.95 + Math.random() * 1.6), 2.3, -0.35 + Math.random() * 0.5);
    const thick = 1 - smooth(6, 9, t) * 0.4;
    if (Math.random() < thick) fx.emit({ x: crack.x, y: crack.y, z: crack.z, vx: DROP.plane.speed + rnd(0.3), vy: -0.4, vz: 0.1 - Math.random() * 0.3, life: 1.6, size: 0.3, grow: 0.55, color: 0x6a625c, alpha: 0.42 });
    // 열린 문으로 바람줄기가 스친다
    if (drop.door > 0.5) for (let i = 0; i < 2; i++) {
      const g = this.view.indoors(2.4, 0.5 + Math.random() * 1.6, -1.1 - Math.random() * 1.6);
      fx.emit({ x: g.x, y: g.y, z: g.z, vx: -26, vy: rnd(1), vz: rnd(1), life: 0.18, size: 0.03, color: 0xb8c6d2, alpha: 0.5 });
    }
    if (Math.sin(t * 5) > 0.3) for (let i = 0; i < 4; i++) fx.emit({ x: crack.x, y: crack.y, z: crack.z, vx: DROP.plane.speed + rnd(1.4), vy: -Math.random(), vz: rnd(1.2), life: 0.45, size: 0.04, color: 0xffd27a, add: 1, gravity: 7 });
  }
  /** 다른 수송기가 맞고, 줄을 벗어나고, 들판에 부딪힌다 */
  private wing({ t, id }: LossEvent, k: number): void {
    const { game, ui } = this;
    if (!this.view || this.rules!.phase === 'ground' || this.rules!.phase === 'crash') return;
    const at = this.at(id);
    const [d, pan] = game.distPan(at.x, at.y, at.z);
    if (t === 'blast') {
      this.crash(at);
      if (k > 1) this.echoes.push({ ...at, x: at.x + 9, wait: 0.5 }, { ...at, x: at.x - 7, z: at.z + 8, wait: 1.1 });
      return;
    }
    this.blast(at, (t === 'hit' ? 1.6 : 1) * k);
    if (t === 'fall') return game.sound.strafe(d, pan);
    game.sound.airburst(d, pan, true);
    this.jolt(0.4);
    ui.warn('아군 수송기 피격', this.rules!.time);
    this.chat(CAMPAIGN10.lines.carrier);
  }
  private control(drop: Drop, dt: number): void {
    const { input } = this.game;
    const { state, pressed } = input;
    if (drop.phase === 'plane' || drop.phase === 'crash') {
      state.yaw = clamp(state.yaw, -CABIN.yaw, CABIN.yaw);
      state.pitch = clamp(state.pitch, ...CABIN.pitch);
      if (!pressed.fire) return;
      pressed.fire = false;
      // 곤두박질치는 기내에서는 몸이 벽에 눌려 문까지 갈 수 없다
      if (drop.phase === 'crash') return;
      if (!drop.jump()) {
        this.game.sound.dry();
        this.ui.say('초록 불을 기다리세요', drop.time, 1.4);
      }
      return;
    }
    pressed.fire = false;
    // 스틱은 보는 쪽을 기준으로 당긴다
    const { mx, mz, yaw } = state;
    if (mx || mz) this.pilot = null;
    const { x, z } = this.pilot ?? { x: Math.cos(yaw) * mx - Math.sin(yaw) * mz, z: -Math.sin(yaw) * mx - Math.cos(yaw) * mz };
    drop.steer(x, z);
    // 둘러보지 않는 동안에는 집결지가 화면 가운데 아래에 오도록 고개를 숙인다
    this.gaze = input.look.x || input.look.y ? 3 : this.gaze - dt;
    if (this.gaze > 0) return;
    const [dx, dz] = [DROP.zone.x - drop.x, DROP.zone.z - drop.z];
    if (drop.distance > 9) state.yaw = wrapAngle(state.yaw + wrapAngle(yawTo(dx, dz) - state.yaw) * damp(0.9, dt));
    const down = clamp(Math.atan2(drop.alt, drop.distance) - 0.3, 0.08, 1.02) * smooth(0, 50, drop.alt);
    state.pitch = lerp(state.pitch, -down, damp(1.2, dt));
  }
  private noise(drop: Drop, dt: number): void {
    const { sound } = this.game;
    if (drop.phase === 'plane') {
      // 하나 남은 엔진은 쳐지고, 박자가 어긋나 울렁인다
      const lame = (1 - this.hit.engine) * (0.42 + 0.16 * Math.sin(drop.time * 11));
      sound.props('transport', (1 - drop.door * 0.25) * (1 - lame));
      return sound.rush(0.12 + drop.door * 0.7, 0.4);
    }
    if (drop.phase === 'ground' || drop.wrecked) {
      sound.props(null);
      return sound.rush(null);
    }
    if (drop.phase === 'crash') {
      sound.props('transport', 0.7);
      return sound.rush(1, 0.5 + Math.min(0.5, drop.t * 0.14));
    }
    sound.props(drop.t < 5 ? 'transport' : null, 0.7 - drop.t * 0.14);
    sound.rush(lerp(0.95, 0.28, drop.canopy) * lerp(0.6, 1, smooth(0, 120, drop.alt)), lerp(0.9, 0.35, drop.canopy));
    if ((this.flutter -= dt) <= 0 && drop.canopy) {
      this.flutter = 0.6 + Math.random();
      sound.flap(5, rnd(0.5));
    }
    if ((this.hum -= dt) <= 0) {
      this.hum = 1.1;
      sound.beam(drop.expose);
    }
  }

  private on7(e: DropEvent, drop: Drop): void {
    const { game, ui } = this;
    const { fx, sound, hud } = game;
    switch (e.t) {
      case 'door':
        ui.say('문이 열린다 — 줄을 걸어라', drop.time, 2.6);
        this.jolt(0.4);
        return sound.door();
      case 'green':
        hud.banner('초록 불 — 뛰어!', 'ally');
        return sound.bell();
      case 'jump': {
        // 집결지 쪽으로 몸을 돌린다
        Object.assign(game.input.state, { yaw: yawTo(DROP.zone.x - drop.x, DROP.zone.z - drop.z), pitch: -0.42 });
        this.jolt(0.8);
        ui.say(game.input.touch ? '왼쪽 스틱으로 조종 — 불빛 원 안으로' : 'WASD로 조종 — 불빛 원 안으로', drop.time, 6);
        return sound.leap();
      }
      case 'canopy':
        // 천이 바람을 물며 몸이 위로 채인다
        this.jolt(1);
        sound.flap(2, 0);
        for (let i = 0; i < 14; i++) fx.emit({ x: drop.x + rnd(1.2), y: drop.alt + 3 + Math.random() * 3, z: drop.z + rnd(1.2), vx: drop.vx + rnd(5), vy: drop.vy + 9, vz: drop.vz + rnd(5), life: 0.4, size: 0.06, grow: 0.2, color: 0xd8e2ea, alpha: 0.6 });
        return sound.canopy(0, 0);
      case 'doom': {
        if (!this.view) return;
        ui.warn('탈출 실패 — 추락', drop.time, 9);
        ui.pulse();
        for (const [x, y, z, k] of [[-3, 1, -7, 1.3], [3, 2.4, -5, 1.5], [0.6, 2.2, -2.4, 0.7]] as const) this.blast(this.view.indoors(x, y, z), k);
        this.jolt(1);
        sound.rip();
        sound.explosion(3, -0.3, true);
        sound.dive(0);
        return game.talk.force(DOOMED, this.clock);
      }
      case 'wreck':
        return this.wreck(drop);
      case 'lit':
        ui.warn('서치라이트 · 예광탄', drop.time);
        return sound.warn(0.4);
      case 'dark':
        return ui.say('빛에서 벗어났다', drop.time, 1.4);
      case 'tracer': {
        const from = this.view!.point(nestMuzzle({ ...e.from, y: 0 }, drop));
        fx.tracerLine(from, e.to, 0xff8a4a);
        sound.pillbox(...game.distPan(from.x, from.y, from.z));
        if (!e.near) return;
        this.jolt(0.24);
        return sound.whiz(...game.distPan(e.to.x, e.to.y, e.to.z));
      }
      case 'hurt':
        ui.pulse();
        this.jolt(0.5);
        return sound.hurt(false);
      case 'land':
        return this.landed(drop, e.error, e.inside);
    }
  }
  /** 기체가 땅에 부딪혀 터진다. 나는 살아남지 못한다. */
  private wreck(drop: Drop): void {
    const { game } = this;
    for (const [x, z, wait] of [[0, 0, 0], [9, -6, 0.35], [-12, 5, 0.8], [18, 4, 1.3]] as const) {
      const p = { x: drop.x + x, y: 1, z: drop.z + z };
      if (wait) this.echoes.push({ ...p, wait });
      else this.crash(p);
    }
    game.sound.explosion(2, 0, true);
    game.sound.hurt(true);
    game.trauma = 1;
    game.talk.stop(this.clock);
    game.hud.banner('수송기와 함께 추락 — 전사', 'enemy');
    this.fail();
  }
  private landed(drop: Drop, error: number, inside: boolean): void {
    const { game, ui } = this;
    this.rise = 0;
    game.trauma = 1;
    game.sound.thud(0, 0);
    game.sound.props(null);
    game.sound.rush(null);
    for (let i = 0; i < 26; i++) {
      const a = (i / 26) * Math.PI * 2;
      game.fx.emit({ x: drop.x, y: 0.2, z: drop.z, vx: Math.cos(a) * 3.4, vy: 0.8 + Math.random(), vz: Math.sin(a) * 3.4, life: 1.3, size: 0.7, grow: 1.6, color: 0x8d8a80, alpha: 0.4, drag: 2.4 });
    }
    ui.landed(error, inside);
    // 늘어진 천이 풀썩 주저앉고, 둘레에서 분대가 차례로 땅을 구른다
    game.sound.flap(3, 0.3);
    for (let i = 0; i < 10; i++) game.fx.emit({ x: drop.x - 2 + rnd(2), y: 0.6 + Math.random(), z: drop.z + 1.6 + rnd(2), vx: rnd(1.4), vy: 0.3, vz: rnd(1.4), life: 1.6, size: 0.9, grow: 1.2, color: 0x9a978c, alpha: 0.3, drag: 1.6 });
    // 하늘에서 하던 말은 땅에 닿으며 끊긴다
    game.talk.stop(this.clock);
    // 분대도 둘레에 내려앉는다. 일어서는 동안 보병 전장은 멈춰 있다.
    this.fight.begin(game.sim, drop, Math.max(DROP.floor, drop.hp));
  }
  /** 낙하산을 벗고 총을 든다. 여기부터는 보병 전장이다. */
  private stand(): void {
    const { game } = this;
    this.lens(null);
    this.dress('ground');
    game.input.clear();
    game.placePlayer();
    game.input.lock();
    game.hud.banner('분대 합류 — 동쪽 마을의 적 소대를 밀어내세요', 'ally');
    game.sound.swap();
  }

  camera(dt: number): void {
    const { game } = this;
    const drop = this.rules!;
    const c = game.camera;
    const s = this.shake(dt);
    const i = game.input.state;
    const t = drop.time;
    const calm = game.still.matches ? 0 : 1;
    const { hit } = this;
    // 기울어진 바닥에 맞서 몸은 절반쯤만 함께 기운다
    const lean = drop.phase === 'plane' || drop.phase === 'crash' ? 0.55 : 0.55 * (1 - smooth(0, 0.7, drop.t));
    // 추락하는 동안에는 기체와 한몸으로 구른다
    const { roll, nose } = drop.spin;
    tilt.setFromEuler(turn.set(-hit.tilt * lean - roll, 0, -hit.nose * lean - nose));
    if (drop.wrecked) {
      // 몸을 떠난 눈이 불타는 잔해를 내려다본다
      const a = 0.9 + drop.t * 0.1;
      c.position.set(drop.x - Math.cos(a) * 30, 11, drop.z + Math.sin(a) * 30);
      c.lookAt(drop.x, 3, drop.z);
      c.rotateZ(rnd(0.02) * s);
      return game.setFov(70);
    }
    if (drop.phase === 'plane' || drop.phase === 'crash') {
      // 문 앞에 서서 흔들리는 기체에 몸을 맡긴다
      const r = Math.max(s, hit.rattle * 0.55 * calm, this.crisis.shock * 0.7 * calm);
      at.set(Math.sin(t * 1.3) * 0.015 * calm + rnd(0.02) * r, 1.62 + Math.sin(t * 7) * 0.006 * calm + rnd(0.05) * r, drop.phase === 'crash' ? 0.42 : lerp(0.42, -0.2, smooth(CRISIS.drop.green + MATES_OUT, CRISIS.drop.green + MATES_OUT + 0.8, drop.t)));
      at.applyEuler(turn.set(-hit.tilt - roll, 0, -hit.nose - nose));
      c.position.set(drop.x + at.x, drop.alt + at.y, drop.z + at.z);
      c.rotation.set(i.pitch + rnd(0.026) * r, i.yaw + rnd(0.02) * r, Math.sin(t * 0.9) * 0.018 * calm + rnd(0.03) * r, 'YXZ');
      c.quaternion.premultiply(tilt);
      return game.setFov(74);
    }
    if (drop.phase === 'fall') {
      const k = smooth(0, 0.6, drop.t);
      const swing = drop.canopy * calm;
      // 낙하산이 펴지는 순간 고개가 꺾였다가 되돌아온다
      const since = drop.t - DROP.open;
      const snap = since > 0 ? Math.exp(-since * 2.6) * Math.sin(since * 9) * calm : 0;
      // 자유 낙하 동안에는 몸이 굴렀다가 낙하산이 펴지며 바로 선다
      const tumble = (1 - drop.canopy) * calm * Math.sin(Math.min(1, drop.t / 1.5) * Math.PI);
      c.position.set(drop.x + Math.sin(t * 0.8) * 0.3 * swing, drop.alt + lerp(1.62, 1.55, k), drop.z - (1 - k) * 0.2 + Math.cos(t * 0.7) * 0.25 * swing);
      const roll = (drop.vx * Math.cos(i.yaw) - drop.vz * Math.sin(i.yaw)) * 0.016 * drop.canopy;
      c.rotation.set(i.pitch - tumble * 0.5 - snap * 0.22 + Math.sin(t * 0.8) * 0.03 * swing + rnd(0.05) * s, i.yaw + rnd(0.04) * s, -roll + Math.sin(t * 0.63) * 0.04 * swing + tumble * 0.4, 'YXZ');
      c.quaternion.premultiply(tilt);
      return game.setFov(lerp(88, 76, drop.canopy));
    }
    // 무릎을 굽혀 받아 내고 일어선다
    const p = game.sim.player;
    const k = smooth(0.35, RISE, this.rise);
    const dip = Math.sin(clamp(this.rise / 0.75, 0, 1) * Math.PI) * 0.75;
    c.position.set(lerp(drop.x, p.x, k), Math.max(0.45, 1.6 - dip) + p.y, lerp(drop.z, p.z, k));
    i.yaw = wrapAngle(i.yaw + wrapAngle(p.yaw - i.yaw) * damp(3, dt));
    i.pitch = lerp(i.pitch, 0, damp(3, dt));
    c.rotation.set(i.pitch - dip * 0.35 + rnd(0.04) * s, i.yaw + rnd(0.03) * s, dip * 0.1 + rnd(0.03) * s, 'YXZ');
    game.setFov(75);
  }
  focus(out: THREE.Vector3): void {
    const { x, z, alt } = this.rules!;
    out.set(x, alt > 60 ? alt : 0, z);
  }
  draw(dt: number, playing: boolean): void {
    const { game } = this;
    const drop = this.rules!;
    // 높은 곳에서는 땅이 보이도록 안개를 걷고, 내려올수록 밤안개가 돌아온다
    const k = this.manned ? smooth(4, 70, drop.alt) : 0;
    setAir({ ...this.env, fog: lerp(this.env.fog, 0.0011, k), lowFog: lerp(this.env.lowFog, 0.0002, k) }, false);
    if (playing && drop.phase === 'fall') this.streak({ speed: 1 - drop.canopy, dive: 1 - drop.canopy });
    this.view?.update(drop, dt, game.world.time.value, this.rise < 0 ? 0 : this.rise + (this.manned ? 0 : 1 + game.sim.time), game.camera, this.fates, this.hit, this.crisis);
    if (playing) this.ui.update(drop, this.hit, this.crisis.lost, game.camera, this.manned ? null : this.fight.foesLeft(game.sim), this.manned);
  }

  record() {
    const drop = this.rules!;
    const { player: { kills, deaths }, time } = this.game.sim;
    return { ...(drop.phase === 'crash' && { crashed: 1 }), error: r2(Math.max(0, drop.error)), inside: drop.inside ? 1 : 0, kills, deaths, sec: drop.time + time };
  }
  /* ---------- 자동 검증용 ---------- */
  private get airborne(): Drop | null {
    return this.on && (this.rules!.phase === 'plane' || this.rules!.phase === 'fall') ? this.rules : null;
  }
  private drain(): void {
    for (const e of this.rules!.events.splice(0)) if (this.view || e.t === 'land') this.on7(e, this.rules!);
  }
  /** 강하 제한 시각을 지금 넘긴다. 기체가 추락해 실패로 끝난다. */
  doom(): boolean {
    if (!this.airborne?.doom()) return false;
    this.drain();
    return true;
  }
  jump(): boolean {
    if (!this.airborne?.jump(true)) return false;
    this.drain();
    return true;
  }
  /** 월드 축으로 당긴다: x는 동쪽, z는 남쪽이 +. 0, 0이면 놓는다. */
  steer(x: number, z: number): boolean {
    if (this.airborne?.phase !== 'fall') return false;
    this.pilot = x || z ? { x: clamp(x, -1, 1), z: clamp(z, -1, 1) } : null;
    return true;
  }
  land(): boolean {
    const drop = this.airborne;
    if (!drop) return false;
    drop.jump(true);
    drop.land();
    this.drain();
    return true;
  }
  /** 다른 수송기 n대를 지금 맞힌다. 맞힌 수를 돌려준다. */
  planeHit(n = 1): number {
    if (!this.airborne) return 0;
    let hit = 0;
    while (hit < n && this.losses.strike() !== null) hit++;
    return hit;
  }
  /** 추가로 떨어지는 수송기 n대를 지금 맞힌다. 맞힌 수를 돌려준다. */
  extraHit(n = 1): number {
    if (!this.airborne) return 0;
    let hit = 0;
    while (hit < n && this.extra.strike() !== null) hit++;
    return hit;
  }
  /** 내가 탄 수송기가 지금 맞는다. 이미 맞았거나 뛰어내렸으면 false. */
  selfHit(): boolean {
    const drop = this.airborne;
    if (drop?.phase !== 'plane' || !this.hit.strike()) return false;
    this.onHit('hit', drop);
    return true;
  }
  /** 빛에 드러난 정도를 0..1로 바로 정한다 */
  expose(n = 1): boolean {
    const drop = this.airborne;
    if (drop?.phase !== 'fall') return false;
    drop.expose = clamp(n, 0, 1);
    return true;
  }
  complete(): boolean {
    if (!this.on || this.won || this.rules!.phase === 'crash') return false;
    this.land();
    if (this.rise < RISE) {
      this.rise = RISE;
      this.stand();
    }
    this.fight.complete(this.game.sim);
    // 적 소대가 비었는지는 규칙이 다음 걸음에 본다
    this.fight.step(this.game.sim, 0);
    this.tick(0);
    return true;
  }
  state() {
    const planes = WINGS.map((_, id) => ({ id, hit: this.on && this.fates.hit(id), down: this.on && this.fates.down(id) }));
    const { hit: h, extra } = this;
    const hit = {
      hit: this.on && h.hit, t: this.on ? r2(h.t) : 0, engine: this.on ? r2(h.engine) : 1, tilt: this.on ? r2(h.tilt) : 0, alarm: this.on && h.alarm, light: this.on ? h.light : 'red' as const, forced: this.on && h.forced,
      extraHit: this.on ? extra.lost : 0, extraDown: this.on ? EXTRA_LOSS.filter(({ id }) => extra.down(id)).length : 0,
    };
    const drop = this.on ? this.rules! : null;
    if (!drop) return { active: false, phase: 'plane', alt: 0, x: 0, z: 0, door: 0, green: false, canopy: 0, distance: 0, error: -1, inside: false, expose: 0, hp: 0, wind: { x: 0, z: 0 }, lights: [], foes: 0, done: false, failed: false, countdown: null, crashed: false, mates: 0, sec: 0, planes, hit, formation: NO_SKY, crisis: { dark: false, lost: 0, shock: 0 } };
    const { sim } = this.game;
    return {
      active: true, phase: drop.phase, alt: r2(drop.alt), x: r2(drop.x), z: r2(drop.z), vx: r2(drop.vx), vy: r2(drop.vy), vz: r2(drop.vz), door: r2(drop.door), green: drop.green, canopy: r2(drop.canopy),
      zone: { ...DROP.zone }, distance: r2(drop.distance), error: r2(drop.error), inside: drop.inside, expose: r2(drop.expose), hp: Math.ceil(drop.hp),
      wind: { x: r2(drop.wind.x), z: r2(drop.wind.z) }, lights: drop.lights.map((l) => ({ x: l.x, z: l.z, tracking: l.tracking })),
      manned: this.manned, foes: this.fight.foesLeft(sim), kills: sim.player.kills, deaths: sim.player.deaths, done: this.fight.done, failed: sim.winner === 'enemy' || drop.phase === 'crash', countdown: drop.left === null ? null : r2(drop.left), crashed: drop.wrecked, mates: this.view?.leapt ?? 0, sec: r2(drop.time + sim.time), planes, hit, formation: this.view?.formation ?? NO_SKY, crisis: { dark: this.crisis.dark, lost: r2(this.crisis.lost), shock: r2(this.crisis.shock) },
    };
  }
}
