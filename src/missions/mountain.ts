import type * as THREE from 'three';
import { CRY } from '../core/crisis';
import { gap } from '../core/flight';
import { GARAGE, GETAWAY, Getaway, type GetawayEvent } from '../core/getaway';
import { Guideway } from '../core/guideway';
import { HELO, type HeloGunEvent } from '../core/heloguns';
import { HALO, Halo, verdictOf, type HaloEvent, type HaloPhase } from '../core/halo';
import type { Layout } from '../core/layout';
import { clamp, damp, lerp, mulberry32, smooth, wrapAngle, yawTo, type Rng, type Vec3 } from '../core/math';
import { mistAt, MOUNT, FAIL_TEXT, type MountainOp, type MountEvent, type MountPhase } from '../core/mountain';
import { PENNANTS, SITE } from '../core/mountmap';
import { nests, OffZone, zoneRadius, type ZoneEvent } from '../core/offzone';
import { IDLE_MOTION, tied, workGaze, workSink, workSound, type PlantMotion } from '../core/plantmotion';
import { lookout, Raid, STAGE_NAME, type RaidEvent } from '../core/raid';
import { MAX_HP, type PlayerInput } from '../core/sim';
import type { Solid } from '../core/solids';
import { SCOUT, THERMAL, type C4Mode } from '../core/tactics';
import { dotAlpha, dotRadius, type Dot } from '../core/threat';
import type { WatchEvent } from '../core/watch';
import { MG_KEY, RAID_KEYS } from '../input';
import type { Scene } from '../story';
import { SpecialUi, type SpecialHud } from '../ui/missions';
import { MountainUi } from '../ui/opshud';
import { setAir } from '../view/atmosphere';
import type { MountainView } from '../view/missions/mountain';
import { nestMuzzle } from '../view/nests';
import { at2, r2, rnd, SkyMission, visual } from './base';
import { chore, heloState, idleHelo, idleRaid, raidPanel, raidState } from './raid';

/** 내려앉아 무릎을 펴기까지(초). 이동안은 아직 총을 들지 않는다. */
const RISE = 1.5;
/** 무전 한마디가 화면에 머무는 시간(초) */
const HEAR = 6;
/** 헬기 왼쪽 문턱에 앉은 눈의 자리. 바닥에 가리지 않고 발밑까지 겨눈다. */
const SEAT = { x: -1.32, y: 1.6, z: 0.2 } as const;
/** 화물칸에서 고개를 돌릴 수 있는 각(꼬리를 기준으로) */
const CABIN = { yaw: 0.95, pitch: [-0.75, 0.4] } as const;
/** 헬기 문가에서 고개를 돌릴 수 있는 각(왼쪽 문을 기준으로) */
const PERCH = { yaw: 1.35, pitch: [-1.15, 0.5] } as const;
/** 헬기 문의 사수가 쏘는 예광탄의 빛깔과 적의 것 */
const [OURS, THEIRS] = [0x8fd0ff, 0xff6a30];
/** 멀리까지 보이는 렌즈(m) */
const FAR = 1500;

type Op = 'stealth' | 'tel';
/** getState().mountain. 산악 작전이 아닐 때도 모양은 같다. */
export const idleMountain = () => ({
  active: false, op: null as Op | null, phase: 'idle' as MountPhase | 'idle', alt: 0, descent: 0, landed: false, lz: { x: 0, z: 0, dist: 0, ready: false }, helo: { dist: 0, state: 'none' as MountainOp['helo'], aboard: false },
  objective: '', radio: { speaker: '', line: '', log: [] as { speaker: string; line: string }[] }, result: { won: false }, sec: 0,
});

/** getState().halo와 getState().mount. 산악 작전이 아닐 때도 모양은 같다. */
export const idleHalo = () => ({
  phase: 'idle' as HaloPhase | 'idle', alt: 0, descent: 0, ramp: 0, green: false, chuteOpen: false, reserveLeft: 0, mainFailed: false, verdict: null as ReturnType<typeof verdictOf> | null, pulledAt: null as number | null, hit: false,
  exfil: { mode: null as 'helo' | 'car' | null, car: { dist: 0, left: 0, speed: 0, smokes: 0, chasers: 0, downs: 0 } },
});
/** getState().guide.way */
export const idleWay = () => ({ active: false, goal: null as { x: number; z: number } | null, left: 0, next: null as { x: number; z: number } | null, turns: 0, arrived: false });
export const idleMount = () => ({ offzone: false, beyond: 0, radius: 0, heat: 0, firing: false, shots: 0, hits: 0, hp: 0 });

/** 고공침투 → 산악 임무 → 퇴출의 틀. 하늘과 헬기에서는 여기서, 땅에서는 보병 전장이 규칙을 굴린다. */
export abstract class MountainFront<M extends MountainOp> extends SkyMission<MountainView> {
  protected mission: M | null = null;
  protected readonly ui = new SpecialUi();
  private readonly mui = new MountainUi();
  protected fires: (Vec3 & { left: number; big: number })[] = [];
  private smoke = 0;
  /** 땅에 닿은 뒤의 시간 */
  private rise = 0;
  private gaze = 0;
  private flutter = 0;
  private cloth = 0;
  private walked = 0;
  private pulled = false;
  private heard = '';
  private heardT = 0;
  /** 헬기나 차가 돌린 만큼 고개도 함께 돌린다 */
  private heading = 0;
  /** 화면에만 쓰는 난수 */
  private readonly dice = visual(0x4a10);
  private leakT = 0;
  private roadT = 0;
  private burstNo = 0;
  /** 목표까지 걸어갈 길 */
  protected readonly route = new Guideway();
  /** 길섶에 세워 둔 차. 타고 나면 치운다. */
  private parked: Solid | null = null;
  /** 지금 두 손으로 하는 일의 몸짓. 화면과 조작이 함께 읽는다. */
  motion: PlantMotion = IDLE_MOTION;
  private ledT = 0;

  protected abstract readonly op: Op;
  protected abstract make(layout: Layout, rng: Rng): M;
  /** 걸어서 하는 임무의 할 일과 칸 */
  protected abstract hud(m: M): Omit<SpecialHud, 'time' | 'goal'> & { goal: string };
  /** 목표를 곧바로 이룬다 */
  protected abstract achieve(m: M): void;
  protected abstract onOp(e: MountEvent, m: M): void;

  protected async load(): Promise<MountainView> {
    return new (await import('../view/missions/mountain')).MountainView(this.op);
  }
  get clock(): number {
    return this.mission ? this.mission.time + this.rise : 0;
  }
  override get manned(): boolean {
    return this.on && !!this.mission && (this.mission.aloft || this.rise < RISE);
  }
  scene(): Scene | null {
    return null;
  }
  protected begin(): void {
    const { game } = this;
    this.mission = null;
    this.fires = [];
    this.rise = this.walked = 0;
    // 멀어지는 수송기를 잠깐 올려다본 뒤 아래를 본다
    this.gaze = 1.8;
    this.heard = '';
    game.deploy('mountain', 0, (layout) => {
      const rng = mulberry32((Math.random() * 1e9) | 0);
      this.mission = this.make(layout, rng);
      this.mission.rig(new Halo(rng), new OffZone(rng), new Getaway(rng));
      return this.mission;
    }, this.env);
    const { sim } = game;
    const m = this.mission!;
    m.setup(sim);
    m.brief(new Raid(this.op, m.land, mulberry32((Math.random() * 1e9) | 0)), sim);
    this.motion = IDLE_MOTION;
    const [gx, gy, gz] = [GARAGE.x, m.land.height(GARAGE.x, GARAGE.z), GARAGE.z];
    sim.solids.push((this.parked = { x0: gx - 2, x1: gx + 2, y0: gy, y1: gy + 1.4, z0: gz - 1.1, z1: gz + 1.1, mat: 'metal' }));
    // 총은 저절로 소음기를 단다. 고른 부착물은 건드리지 않는다.
    const mine = sim.fitting;
    sim.fitting = { ...mine, rifle: 'suppressor', smg: 'suppressor', dmr: 'suppressor' } as typeof mine;
    sim.equip();
    sim.fitting = mine;
    document.body.dataset.sub = this.op;
    Object.assign(game.input.state, { yaw: this.aft = yawTo(-m.vx, -m.vz), pitch: -0.05 });
    this.garb();
    this.ui.reset();
    game.input.lock();
    game.hud.banner('고공침투 · 강하 지점 접근 중', 'ally');
  }
  override close(): void {
    if (this.on) {
      delete document.body.dataset.sub;
      delete document.body.dataset.mountain;
      delete document.body.dataset.halo;
      delete document.body.dataset.raid;
      this.route.reset();
      this.game.hud.route = null;
      this.game.hud.pins = [];
      this.game.vm.plant = null;
      this.motion = IDLE_MOTION;
      this.mui.hide();
    }
    super.close();
  }
  /** 앉은 자리에 따라 보병 HUD를 걷고, 단계에 맞는 단추만 남긴다 */
  private garb(): void {
    const m = this.mission!;
    const { dataset } = document.body;
    const view = this.manned ? 'special' : undefined;
    if (dataset.view !== view || dataset.sky !== 'special') {
      this.dress('special', view ?? null);
      this.lens(FAR, view ? 0.25 : 0.12);
    }
    const h = m.phase === 'drop' && m.halo;
    if (h) dataset.halo = m.cabin ? 'cabin' : h.phase !== 'freefall' ? 'canopy' : h.mainFailed ? 'torn' : h.opened ? 'opening' : 'freefall';
    else delete dataset.halo;
    dataset.mountain = m.phase === 'drop' ? 'drop' : m.riding && !m.over ? 'ride' : m.aboard && !m.over ? 'gunner' : m.canBoard(this.game.sim) ? 'board' : m.phase === 'infil' ? 'infil' : 'exfil';
    if (m.raid && !m.aloft && !m.over) dataset.raid = m.raid.stage;
    else delete dataset.raid;
  }

  /* ---------- 한 걸음 ---------- */
  protected tick(dt: number): void {
    const { game } = this;
    const m = this.mission!;
    const { input, sim, sound } = game;
    const playing = game.phase === 'playing';
    if (m.cabin && playing) this.inside(m);
    else if (m.phase === 'drop' && playing) this.control(m, dt);
    if (m.riding) this.gunner(m, playing);
    else if (m.aboard) this.doorGun(m, playing);
    if (m.aloft) m.fly(sim, dt);
    else if (this.rise < RISE && (this.rise += dt) >= RISE) this.stand();
    for (const e of m.watch.events.splice(0)) this.alert(e);
    for (const e of m.events.splice(0)) this.onEvent(e, m);
    this.burnAll(dt);
    this.wash(m);
    if (m.phase === 'drop') this.engineFire(m, dt);
    if (m.riding) this.road(m, dt);
    this.heardT -= dt;
    this.garb();
    this.guide(m, dt);
    if (!playing) return;
    m.holding = !m.aloft && input.held(MG_KEY) && sim.player.alive;
    if (!this.manned && m.raid) this.tools(m, dt);
    if (input.pressed.use && sim.player.alive && !this.manned && m.use(sim) && m.riding) this.getIn(m);
    input.pressed.use = input.pressed.pull = false;
    sound.raid(m.watch.alarm && !m.over && !m.aboard, 0.8);
    this.noise(m, dt);
  }
  /** 꼬리를 보는 쪽 */
  private aft = 0;
  /** 화물칸: 둘러보다가 초록 불에 뛴다 */
  private inside(m: M): void {
    const { input, sound } = this.game;
    const { state } = input;
    input.pressed.fire = false;
    state.yaw = this.aft + clamp(wrapAngle(state.yaw - this.aft), -CABIN.yaw, CABIN.yaw);
    state.pitch = clamp(state.pitch, ...CABIN.pitch);
    // 한 번 누른 글쇠는 한 가지만 한다. 뛰자마자 낙하산이 펴지지 않게 지운다.
    if (!input.taps.delete('Space') || m.leap()) return;
    sound.dry();
    this.ui.say('초록 불을 기다리세요', this.clock, 1.4);
  }
  /** 낙하산을 펴는 두 글쇠 */
  private cords(m: M): void {
    const { input, sound } = this.game;
    const h = m.halo!;
    if (h.phase === 'freefall' && !h.opened && input.taps.delete('Space')) m.deploy();
    if (!input.taps.delete('KeyX') || m.reserve()) return;
    sound.dry();
    this.ui.say(h.reserveLeft ? '주 낙하산이 멀쩡합니다' : '예비 낙하산은 이미 썼습니다', this.clock, 1.6);
  }
  /** 뒷자리 총과 연막 */
  private gunner(m: M, playing: boolean): void {
    const { input } = this.game;
    const { state, pressed, taps } = input;
    m.aim = playing && (state.fire || input.held('Space')) ? { eye: this.seat(m), yaw: state.yaw, pitch: state.pitch } : null;
    if (playing && taps.has(MG_KEY) && !m.wheels!.smoke()) this.ui.say(m.wheels!.smokes ? '연막이 아직 짙습니다' : '연막을 다 썼습니다', this.clock, 1.4);
    pressed.fire = false;
  }
  /** 헬기 문가: 거치 총이나 개인화기로 땅의 저항을 쏜다 */
  private doorGun(m: M, playing: boolean): void {
    const { input, sound } = this.game;
    const { state, pressed, taps } = input;
    const f = m.raid?.fight;
    m.aim = f && playing && !m.over && (state.fire || input.held('Space')) ? { eye: this.perch(m), yaw: state.yaw, pitch: state.pitch } : null;
    pressed.fire = false;
    if (!f || !playing || m.over) return;
    if (taps.has(MG_KEY)) this.heloGun();
    if (taps.has(RAID_KEYS.thermal)) this.thermal();
    if (f.jam && taps.has('Space')) sound.dry();
  }
  /** 문가에 앉은 눈의 자리 */
  private perch(m: M): Vec3 {
    const p = m.bird;
    return { x: p.x + Math.cos(p.yaw) * SEAT.x + Math.sin(p.yaw) * SEAT.z, y: p.y + SEAT.y, z: p.z - Math.sin(p.yaw) * SEAT.x + Math.cos(p.yaw) * SEAT.z };
  }
  /** 땅에서 쓰는 도구의 글쇠와, 폭약을 놓는 손의 소리 */
  private tools(m: M, dt: number): void {
    const { input, sim, sound, vm } = this.game;
    const { taps } = input;
    const r = m.raid!;
    r.dragging = input.held(RAID_KEYS.body);
    r.ads = sim.player.ads > 0.6;
    if (taps.has(RAID_KEYS.thermal)) this.thermal();
    if (taps.has(RAID_KEYS.scout) && !this.recon()) this.refuse(r.scout.up ? '드론이 아직 하늘에 있습니다' : r.scout.left ? '드론 충전 중' : '드론을 다 띄웠습니다');
    if (taps.has(RAID_KEYS.lure) && !this.lure()) this.refuse(m.watch.alarm ? '들킨 뒤에는 통하지 않습니다' : r.lures.left ? '아직 던질 수 없습니다' : '돌이 없습니다');
    if (taps.has(RAID_KEYS.c4)) this.c4();
    if (taps.has(RAID_KEYS.detour)) {
      r.detour = !r.detour;
      sound.ui();
      this.ui.say(r.detour ? '우회로 안내 — 표식한 순찰을 피해 갑니다' : '지름길 안내', this.clock, 2);
    }
    const was = this.motion;
    const now = (this.motion = r.motion(m, sim));
    // 두 손으로 하는 일은 갈래(폭탄 설치·교란기·해킹·기계·확보)마다 다른 몸짓이다. 지금 하는 갈래를 화면에 그대로 넘긴다
    vm.plant = now.vulnerable ? { motion: now } : null;
    if (now.vulnerable && now.phase !== was.phase) {
      const at = workSound(now);
      (at === 1 ? () => sound.thud(0.5, 0) : at === 2 ? () => sound.latch() : at === 3 ? () => sound.key() : () => sound.breech())();
    }
    // 시계를 맞추거나 화면을 두드리는 동안에는 잦게, 다 놓은 폭약은 1초마다 운다
    const beat = now.phase === 'armed' ? 1 : now.phase === 'arm' || now.phase === 'timer' || now.phase === 'code' ? 0.24 : 0;
    if (!beat) return void (this.ledT = 0);
    if ((this.ledT -= dt) > 0) return;
    this.ledT = beat;
    sound.tick(true);
  }
  private refuse(why: string): void {
    this.game.sound.dry();
    this.ui.say(why, this.clock, 1.6);
  }
  /** 손이 폭약에 묶인 동안에는 보병의 조작을 줄인다 */
  hands(i: PlayerInput): PlayerInput {
    return this.motion.vulnerable && !this.manned ? tied(i) : i;
  }
  /** 문가에서 개인화기를 들고 있는지. 1인칭 총을 그린다. */
  get shouldered(): boolean {
    const f = this.live?.raid?.fight;
    return !!f && !f.mounted;
  }
  private getIn(m: M): void {
    const { game } = this;
    const { sim } = game;
    sim.solids.splice(sim.solids.indexOf(this.parked!), 1);
    this.heading = m.wheels!.pose.yaw;
    Object.assign(game.input.state, { yaw: wrapAngle(this.heading + Math.PI), pitch: 0, fire: false });
    this.garb();
    game.sound.door();
    game.hud.banner('전술 차량 탑승 · 추격을 따돌리세요', 'ally');
  }
  /** 뒷자리에서 보는 눈 */
  private seat(m: M): Vec3 {
    const p = m.wheels!.pose;
    return { x: p.x + Math.sin(p.yaw) * 0.75, y: p.y + 2.25, z: p.z + Math.cos(p.yaw) * 0.75 };
  }
  /** 스틱과 단추는 보는 쪽을 기준으로 줄을 당긴다 */
  private control(m: M, dt: number): void {
    const { input, sound } = this.game;
    const { state } = input;
    input.pressed.fire = false;
    if (m.halo) this.cords(m);
    const { mx, mz, yaw } = state;
    const brake = input.held('Space');
    m.steer(Math.cos(yaw) * mx - Math.sin(yaw) * mz, -Math.sin(yaw) * mx - Math.cos(yaw) * mz, brake);
    const pull = !!mx || brake;
    if (pull && !this.pulled && m.canopy > 0.9) sound.risers(brake ? 1 : 0.6);
    this.pulled = pull;
    // 둘러보지 않는 동안에는 착지 지점이 화면 가운데에 오도록 고개를 돌려 숙인다
    this.gaze = input.look.x || input.look.y ? 3 : this.gaze - dt;
    if (this.gaze > 0) return;
    const d = m.lzDist(m);
    if (d > 9) state.yaw = wrapAngle(state.yaw + wrapAngle(yawTo(m.lz.x - m.x, m.lz.z - m.z) - state.yaw) * damp(0.9, dt));
    state.pitch = lerp(state.pitch, -clamp(Math.atan2(m.alt, d) - 0.24, 0.08, 1.05) * smooth(0, 70, m.alt), damp(1.4, dt));
  }
  /** 일어서서 총을 든다 */
  private stand(): void {
    this.rise = RISE;
    this.game.placePlayer();
    this.garb();
  }
  private onEvent(e: MountEvent, m: M): void {
    const { game, ui } = this;
    const { sound, hud } = game;
    switch (e.t) {
      case 'radio':
        this.heard = `${e.speaker} — ${e.line}`;
        this.heardT = HEAR;
        return sound.squelch();
      case 'canopy':
        this.jolt(0.5);
        return sound.canopy(3, 0);
      case 'lost':
        return ui.warn('지점에서 벗어남 — 방향을 다시 잡으세요', this.clock, 3);
      case 'land':
        this.rise = 0;
        this.jolt(clamp(e.speed / 22, 0.25, 0.8));
        sound.land(4 + e.speed * 0.5);
        sound.thud(2, 0);
        for (let i = 0; i < 9; i++) this.puff({ x: m.x + rnd(1.6), y: m.y + 0.2, z: m.z + rnd(1.6) }, 1.1, false, false, 0, 1.8);
        ui.say(e.inside ? `착지 성공 · 오차 ${e.error.toFixed(1)}m` : `빗나간 착지 · 지점에서 ${Math.round(e.error)}m`, this.clock, 4);
        return hud.banner(e.inside ? '착지 성공 · 산악 침투 시작' : '착지 · 산악 침투 시작', 'ally');
      case 'exfil':
        sound.captured();
        return hud.banner('목표 달성 · 퇴출 지점으로', 'ally');
      case 'helo':
        if (e.state === 'inbound') hud.banner('퇴출 지점 도착 · 헬기 접근 중', 'ally');
        else if (e.state === 'ready') sound.order();
        else if (e.state === 'lift') {
          this.heading = m.bird.yaw;
          Object.assign(game.input.state, { yaw: wrapAngle(this.heading + Math.PI / 2), pitch: -0.12, fire: false });
          sound.door();
          hud.banner(m.raid ? '탑승 완료 · 문의 총을 잡으세요' : '탑승 완료 · 이탈합니다', 'ally');
        }
        return;
      case 'done':
        hud.banner('작전 성공', 'ally');
        return this.win();
      case 'fail':
        ui.say(FAIL_TEXT[e.why], this.clock, 4);
        if (e.why === 'crash') {
          this.jolt(1);
          sound.thud(0, 0);
        }
        if (m.fallen) {
          hud.banner('작전 실패', 'enemy');
          this.fail();
        }
        return sound.lost();
      case 'halo':
        return this.onHalo(e.e, m);
      case 'zone':
        return this.onZone(e.e, m);
      case 'car':
        return this.onCar(e.e, m);
      case 'raid':
        return this.onRaid(e.e, m);
      case 'gun':
        return this.onGun(e.e, m);
      case 'cover':
        this.trace(e.from, e.to, OURS, 1.3);
        return sound.smallArms(...game.distPan(e.from.x, e.from.y, e.from.z), true);
      default:
        this.onOp(e, m);
    }
  }
  private trace(from: Vec3, to: Vec3, color: number, fat: number): void {
    this.game.fx.tracerLine(this.game.camera.position.clone().set(from.x, from.y, from.z), to, color, fat);
  }
  /** 하늘이나 차에서 맞았다 */
  private wounded(m: M, what: string): void {
    const { game, ui } = this;
    this.jolt(0.75);
    ui.hurt();
    this.mui.hurt();
    game.sound.plate();
    game.sound.hurt(true);
    if (!m.over) ui.say(`피격 — ${what}`, this.clock, 1.6);
  }
  /** 늘린 임무의 단계와 공작, 도구 */
  private onRaid(e: RaidEvent, m: M): void {
    const { game, ui } = this;
    const { sound, hud, fx, input } = game;
    const { touch } = input;
    const r = m.raid!;
    switch (e.t) {
      case 'stage':
        // 내려선 순간에는 착지 안내가 먼저다
        if (e.stage === 'recon') return;
        sound.order();
        hud.banner(`${r.no}/6 ${STAGE_NAME[e.stage]}`, e.stage === 'counter' ? 'enemy' : 'ally');
        if (e.stage === 'sabotage') ui.say(touch ? '표시한 시설에서 공작 단추를 누르고 계세요' : '표시한 시설에서 E를 누르고 계세요', this.clock, 4);
        if (e.stage === 'strike' && r.op === 'tel') ui.say(touch ? '레이저 단추를 누른 채 발사대를 겨누세요' : 'E를 누른 채 발사대를 겨누세요', this.clock, 5);
        if (e.stage === 'counter') ui.say('대공 진지를 끄면 헬기가 덜 맞습니다', this.clock, 5);
        return;
      case 'mark':
        sound.tick(true);
        return ui.say(`표식 ${e.count} — ${e.name}`, this.clock, 1.5);
      case 'work':
        return sound.breech();
      case 'charged':
        sound.armed();
        return ui.say(r.c4.mode === 'remote' ? `설치 완료 — 물러나 ${touch ? '' : 'E로 '}기폭하세요` : `설치 완료 — ${r.c4.delay}초 뒤 폭발`, this.clock, 4);
      case 'site': {
        const { x, y, z } = e.at;
        const at = game.distPan(x, y, z);
        if (e.id === 'radar') {
          this.boom(e.at, 1.1);
          this.fires.push({ x, y: y + 1, z, left: 60, big: 1 });
        } else {
          this.sparks({ x, y: y + 1.3, z }, 12);
          if (e.id === 'generator') sound.engineDie(...at);
          else if (e.id === 'intel') sound.key();
          else sound.short();
          if (e.loud) sound.clang(...at);
        }
        ui.hit(true);
        return ui.say(`${r.site(e.id)!.name} ${e.id === 'intel' ? '확보' : '침묵'}${e.loud && e.id !== 'radar' ? ' — 총성에 경계가 올랐습니다' : ''}`, this.clock, 3.4);
      }
      case 'stone':
        sound.bounce();
        this.puff({ x: e.at.x, y: e.at.y + 0.2, z: e.at.z }, 0.5, false, false, 0, 0.9);
        fx.muzzle(game.camera.position.clone().set(e.at.x, e.at.y + 0.3, e.at.z), 0.3, 0);
        return ui.say(e.drawn ? `순찰 ${e.drawn}명이 소리 쪽으로 갑니다` : '아무도 듣지 못했습니다', this.clock, 2.2);
      case 'body':
        if (e.e === 'hidden') {
          sound.gravel(false);
          return ui.say('시체를 숨겼습니다', this.clock, 2);
        }
        return ui.warn(e.e === 'called' ? '응답 없는 초소 — 순찰이 확인하러 갑니다' : '시체가 발견됐습니다', this.clock, 3);
      case 'wave':
        ui.warn(`증원 ${e.no}/${e.of} 접근`, this.clock, 3);
        return e.no === 1 ? sound.siren() : sound.alarm();
      case 'slip':
        this.jolt(0.6);
        this.mui.hurt();
        return ui.warn('피격 — 손을 놓쳤습니다', this.clock, 2);
      case 'scout':
        sound.drone(e.up);
        return ui.say(e.up ? '정찰 드론 이륙 — 아래를 훑습니다' : `드론 귀환 — 표식 ${r.marked}`, this.clock, 2.4);
      case 'flat':
        sound.nvg(false);
        return ui.say('열상 전지 방전 — 되차는 중', this.clock, 2.4);
    }
  }
  /** 퇴출 헬기의 교전 */
  private onGun(e: HeloGunEvent, m: M): void {
    const { game, ui } = this;
    const { sound, input, fx } = game;
    const f = m.raid!.fight!;
    const { next, rnd: r } = this.dice;
    if (e.t === 'overheat') {
      sound.overheat();
      return ui.warn('총열 과열 — 식을 때까지 멈추세요', this.clock, 2);
    }
    if (e.t === 'reload') return sound.latch();
    if (e.t === 'dry') return sound.dry();
    if (e.t === 'clear') {
      sound.captured();
      return game.hud.banner('저항 제압 · 무사히 이탈합니다', 'ally');
    }
    if (e.t === 'mine') {
      this.trace(this.view?.doorMuzzle(this.perch(m), input.state) ?? this.perch(m), e.to, OURS, 1.5);
      if (f.mounted) {
        // 한 번의 소리가 석 발이다
        if (this.burstNo++ % 3 === 0) sound.smallArms(2, 0, true);
        this.jolt(0.1);
      } else {
        sound.smallArms(1, 0, false);
        game.vm.fired(game.sim.player.loadout.def.id);
      }
      if (!e.hit) return;
      this.sparks(e.to, 2);
      return ui.hit(false);
    }
    const t = f.threats[e.id]!;
    if (e.t === 'down') {
      if (t.kind === 'aa') {
        this.boom(t, 0.8);
        this.fires.push({ x: t.x, y: t.y + 0.8, z: t.z, left: 40, big: 0.9 });
      } else this.puff({ x: t.x, y: t.y + 0.6, z: t.z }, 1, false, false, 0, 1.4);
      ui.hit(true);
      return ui.say(`${t.kind === 'aa' ? '대공 진지' : '소총수'} 제압 — 남은 저항 ${f.live.length}`, this.clock, 1.8);
    }
    const p = m.bird;
    const aa = t.kind === 'aa';
    const from = aa ? nestMuzzle(t, p) : { x: t.x, y: t.y + 1.5, z: t.z };
    const miss = e.hit ? 0.7 : 5;
    const to = { x: p.x + r(miss), y: p.y + 1.4 + r(miss), z: p.z + r(miss) };
    for (let i = 0; i < (aa ? 3 : 1); i++) this.trace(from, { x: to.x + r(2 * i), y: to.y + r(2 * i), z: to.z + r(2 * i) }, THEIRS, aa ? 2.2 : 1.3);
    fx.muzzle(game.camera.position.clone().set(from.x, from.y, from.z), aa ? 1.6 : 0.7, 0);
    const [d, pan] = game.distPan(from.x, from.y, from.z);
    sound.smallArms(d * 0.4, pan, aa);
    if (aa && next() < 0.35) this.flak({ x: p.x + r(15), y: p.y + 2 + r(8), z: p.z + r(15) }, 0.8);
    if (!e.hit) return void (next() < 0.35 && sound.whiz(2 + next() * 3, r(0.8)));
    this.sparks({ x: to.x, y: to.y, z: to.z }, 5);
    if (e.body) return this.wounded(m, '헬기 안까지 뚫렸습니다');
    this.jolt(aa ? 0.7 : 0.35);
    sound.plate();
    if (aa || f.hp < 40) ui.warn(f.hp < 40 ? `기체 위험 — ${Math.ceil(f.hp)}%` : '기체 피격', this.clock, 1.4);
  }
  /** 기내와 자유 낙하, 두 낙하산 */
  private onHalo(e: HaloEvent, m: M): void {
    const { game, ui } = this;
    const { sound, hud, input } = game;
    const { touch } = input;
    switch (e.t) {
      case 'ramp':
        this.jolt(0.35);
        sound.door();
        return ui.say('램프 개방 — 강풍 주의', this.clock, 2.4);
      case 'green':
        hud.banner(touch ? '초록 불 — 강하!' : '초록 불 — Space로 강하!', 'ally');
        return sound.bell();
      case 'jump':
        Object.assign(input.state, { pitch: -0.35 });
        this.gaze = 1.1;
        this.jolt(0.8);
        ui.say(touch ? '초록 띠에 들면 산개 단추' : '초록 띠에 들면 Space로 산개', this.clock, 5);
        return sound.leap();
      case 'deploy':
        sound.risers(1);
        return;
      case 'early':
        return ui.warn('너무 높은 산개 — 방공망에 드러남', this.clock, 4);
      case 'canopy':
        this.jolt(0.8);
        ui.say(touch ? '감속 단추로 사뿐히 내리세요' : 'WASD 활공 · Space 감속', this.clock, 4);
        return sound.canopy(3, 0);
      case 'fault':
        this.jolt(1);
        sound.tear();
        sound.alarm();
        hud.banner(touch ? '주 낙하산 이상! 예비산개!' : '주 낙하산 이상! X로 예비산개!', 'enemy');
        return ui.warn('주 낙하산 이상!', this.clock, 4);
      case 'reserve':
        sound.risers(1);
        return;
      case 'reserved':
        this.jolt(0.9);
        hud.banner('예비 낙하산 펴짐', 'ally');
        return sound.canopy(1, 0);
      case 'verdict':
        if (e.at === 'ok') {
          ui.say(touch ? '지금 산개하세요' : '지금 Space로 산개하세요', this.clock, 2.4);
          return sound.order();
        }
        return ui.warn('고도 부족 — 즉시 산개!', this.clock, 3);
      case 'beep':
        return m.halo!.mainFailed ? sound.alarm() : sound.warn(m.alt < HALO.low ? 0.5 : 1.6);
      case 'hit':
        if (e.e === 'beep') return sound.alarm();
        if (e.e === 'stall') return m.cabin ? sound.stall() : undefined;
        if (e.e === 'hit') {
          const at = this.engine(m, 0);
          this.blast(at, 0.9);
          this.jolt(1);
          sound.rip();
          ui.warn('피격 — 엔진 1기 정지', this.clock, 3);
          this.announce('왼쪽 엔진 화재! 손잡이를 잡아라!');
        }
        return;
      case 'crisis':
        if (e.e === 'cry') {
          hud.banner(`대원 · “${CRY}”`, 'enemy');
          return sound.squelch();
        }
        if (e.e === 'dark') {
          sound.short();
          this.announce('전원 상실, 비상등으로 전환!');
          return ui.say('기내 전원 상실 — 비상등', this.clock, 2);
        }
        if (e.e === 'low') {
          ui.warn('고도 상실 — 강하 준비', this.clock, 2.4);
          this.announce('고도를 못 지킨다. 초록 불에 뛰어라!');
          return sound.warn(1.4);
        }
        return this.flareUp(m);
    }
  }
  /** 타던 엔진이 한 번 더 터진다: 파편이 외피를 때리고 불똥이 램프로 들이친다 */
  private flareUp(m: M): void {
    const { rnd: r, next } = this.dice;
    this.blast(this.engine(m, 3), 0.8);
    this.jolt(0.95);
    this.game.sound.plate();
    this.game.sound.explosion(9, 0.5, false);
    for (let i = 0; i < 22; i++) {
      const p = this.behind(m, r(1.3), 0.5 + next() * 1.6, 1.4);
      this.game.fx.emit({ ...p, vx: m.vx + r(3), vy: r(2), vz: m.vz + r(3), life: 0.3 + next() * 0.4, size: 0.04, color: i % 3 ? 0xffc861 : 0xffffff, add: 1, gravity: 6 });
    }
  }
  /** 기내 방송. 무전 기록에는 남지 않는다. */
  private announce(line: string): void {
    this.heard = `기내 방송 — ${line}`;
    this.heardT = HEAR * 0.7;
    this.game.sound.squelch();
  }
  /** 화물칸 바닥을 기준으로 꼬리 쪽 d미터, 오른쪽 side, 위로 up인 자리 */
  private behind(m: M, side: number, up: number, d: number): Vec3 {
    const [s, c] = [Math.sin(this.aft), Math.cos(this.aft)];
    return { x: m.x - s * d + c * side, y: m.y + up, z: m.z - c * d - s * side };
  }
  /** 맞은 왼쪽 엔진(꼬리를 보고 서면 오른쪽)의 뒤 d미터 */
  private engine(m: M, d: number): Vec3 {
    return this.behind(m, 6.4, 1.4, 4 + d);
  }
  /** 멎은 엔진의 불과 연기, 뒤로 흐르는 불똥. 뛰어내린 뒤에는 멀어지는 기체가 끌고 간다. */
  private engineFire(m: M, dt: number): void {
    const { next, rnd: r } = this.dice;
    const { fx } = this.game;
    const h = m.halo;
    if (!h?.hit.hit || (this.leakT -= dt) > 0) return;
    this.leakT = 0.05;
    const tail = m.cabin ? null : this.view?.wake;
    if (tail) return this.puff({ x: tail.x + r(0.6), y: tail.y + r(0.4), z: tail.z + r(0.6) }, 2, true, true, 0, 3.2);
    if (!m.cabin) return;
    this.puff(this.engine(m, 6 + next() * 8), 1.8, true, false, 0, 2.6);
    // 불길은 기체에 매달려 뒤로 눕는다
    for (let i = 0; i < 7; i++) fx.emit({ ...this.engine(m, i * 2.8 + next() * 2.8), vx: m.vx * 0.86 + r(0.8), vy: r(0.8), vz: m.vz * 0.86 + r(0.8), life: 0.35 + next() * 0.25, size: 2.4 - i * 0.18, grow: -0.5, color: i < 2 ? 0xffc868 : i < 4 ? 0xff8a2a : 0xf0501c, alpha: 0.8, add: 0.45 });
    for (let i = 0; i < 4; i++) fx.emit({ ...this.engine(m, next() * 2), vx: m.vx * 0.55 + r(3), vy: r(2.4), vz: m.vz * 0.55 + r(3), life: 0.5 + next() * 0.7, size: 0.16, color: i % 2 ? 0xffb23e : 0xfff0c0, add: 1, gravity: 5 });
    if (next() < 0.6) fx.emit({ ...this.behind(m, r(1.2), 2.1, -0.4 - next()), vx: m.vx, vy: -0.4, vz: m.vz, life: 1.4, size: 0.28, grow: 0.5, color: 0x6a625c, alpha: 0.36 });
  }
  /** 강하 구역을 벗어났거나 드러난 낙하산을 노리는 사격 */
  private onZone(e: ZoneEvent, m: M): void {
    const { game, ui } = this;
    const { sound } = game;
    if (e.t === 'out') return sound.siren();
    if (e.t === 'back') {
      ui.say('작전 구역 복귀', this.clock, 2);
      return sound.order();
    }
    const from = nestMuzzle(nests()[e.nest]!, m);
    const { next, rnd: r } = this.dice;
    const miss = e.hit ? 0.5 : 7;
    const to = { x: m.x + r(miss), y: m.y + 1 + r(miss), z: m.z + r(miss) };
    for (let i = 0; i < 3; i++) this.trace(from, { x: to.x + r(3 * i), y: to.y + r(3 * i), z: to.z + r(3 * i) }, THEIRS, 2.4);
    const [d, pan] = game.distPan(from.x, from.y, from.z);
    sound.smallArms(d * 0.35, pan, true);
    if (!e.hit || next() < 0.4) this.flak({ x: m.x + r(16) - Math.sin(game.input.state.yaw) * 14, y: m.y + r(9), z: m.z + r(16) - Math.cos(game.input.state.yaw) * 14 }, 1);
    if (!e.hit) return sound.whiz(3 + next() * 4, r(0.8));
    this.wounded(m, '강하 중 대공 사격');
    for (let i = 0; i < 10; i++) game.fx.emit({ x: m.x + r(0.6), y: m.y + 1.4 + r(0.5), z: m.z + r(0.6), vx: m.vx + r(5), vy: m.vy + r(5), vz: m.vz + r(5), life: 0.4, size: 0.09, color: i % 2 ? 0xffc861 : 0xffffff, add: 1, gravity: 6 });
  }
  /** 차에서 벌어지는 일 */
  private onCar(e: GetawayEvent, m: M): void {
    const { game, ui } = this;
    const { sound, input } = game;
    const w = m.wheels!;
    const { rnd: r } = this.dice;
    if (e.t === 'chase') {
      ui.warn('추격 차량 접근', this.clock, 2.4);
      return e.id ? undefined : sound.siren();
    }
    if (e.t === 'smoke') {
      sound.airburst(6, 0, false);
      return ui.say('연막 전개', this.clock, 1.8);
    }
    if (e.t === 'mine') {
      const from = this.view?.muzzle(m, input.state);
      if (from) this.trace(from, e.to, OURS, 1.5);
      // 한 번의 소리가 석 발이다
      if (this.burstNo++ % 3 === 0) sound.smallArms(2, 0, true);
      this.jolt(0.14);
      if (e.hit) {
        this.sparks(e.to, 3);
        ui.hit(false);
      }
      return;
    }
    const f = w.foes.find((c) => c.id === e.id)!;
    const p = w.foePose(f);
    if (e.t === 'down') {
      this.boom({ x: p.x, y: p.y, z: p.z }, 0.8);
      this.fires.push({ x: p.x, y: p.y + 0.8, z: p.z, left: 40, big: 1 });
      ui.hit(true);
      return ui.say(w.foes.every((c) => c.down >= 0) && w.foes.length === GETAWAY.foes ? '추격 차량 모두 격파' : '추격 차량 격파', this.clock, 2.4);
    }
    const me = w.pose;
    const miss = e.hit ? 0.7 : 2.6;
    this.trace({ x: p.x - Math.sin(p.yaw) * 1.2, y: p.y + 2, z: p.z - Math.cos(p.yaw) * 1.2 }, { x: me.x + r(miss), y: me.y + 1.4 + r(miss * 0.5), z: me.z + r(miss) }, THEIRS, 1.4);
    const [d, pan] = game.distPan(p.x, p.y, p.z);
    sound.smallArms(d, pan, false);
    if (!e.hit) return void (this.dice.next() < 0.3 && sound.whiz(1.5, r(0.7)));
    this.sparks({ x: me.x + r(0.8), y: me.y + 1.2, z: me.z + r(0.8) }, 5);
    this.wounded(m, '추격 차량의 사격');
  }
  /** 달리는 차의 흙먼지와 연막 */
  private road(m: M, dt: number): void {
    if ((this.roadT -= dt) > 0) return;
    this.roadT = 0.05;
    const w = m.wheels!;
    const { fx } = this.game;
    const { next, rnd: r } = this.dice;
    const cars = [w.pose, ...w.foes.filter((f) => f.down < 0).map((f) => w.foePose(f))];
    for (const [i, p] of cars.entries()) for (const s of [-0.85, 0.85]) if (next() < w.speed / 16) fx.emit({ x: p.x + Math.cos(p.yaw) * s + Math.sin(p.yaw) * 1.9, y: p.y + 0.2, z: p.z - Math.sin(p.yaw) * s + Math.cos(p.yaw) * 1.9, vx: r(1.2), vy: 0.9, vz: r(1.2), life: 0.8 + next() * 0.7, size: 0.7, grow: 2.2, color: 0x7d725e, alpha: i ? 0.34 : 0.2, drag: 1.2 });
    if (w.veil <= 0) return;
    const p = w.poseAt(w.s - 7);
    for (let i = 0; i < 3; i++) fx.emit({ x: p.x + r(3), y: p.y + 0.6 + next() * 1.6, z: p.z + r(3), vx: r(1.4), vy: 0.7, vz: r(1.4), life: 2.4 + next(), size: 2.4, grow: 2.2, color: 0xaab2b6, alpha: 0.5, drag: 0.8 });
  }
  protected alert(e: WatchEvent): void {
    const { game, ui } = this;
    if (e.t === 'wary') {
      game.hud.callout(e.who, '거기 누구냐?', game.sim.time);
      ui.warn('수상히 여김 — 숨으세요', this.clock, 2);
      return game.sound.shout(...game.distPan(e.who.x, e.who.y + 1.6, e.who.z), true);
    }
    if (e.t === 'takedown') {
      ui.say('조용히 제압', this.clock, 1.8);
      return game.sound.thud(1, 0);
    }
    game.hud.banner('발각 — 교전', 'enemy');
    ui.warn('발각됐습니다', this.clock, 3);
    game.sound.siren();
  }

  /* ---------- 소리와 먼지 ---------- */
  private noise(m: M, dt: number): void {
    const { sound, sim } = this.game;
    const { player: p } = sim;
    sound.burning(m.cabin && m.halo!.hit.hit ? 0.35 + m.halo!.ramp * 0.5 : 0);
    sound.truck(m.riding ? m.wheels!.speed / GETAWAY.speed : null);
    if (m.riding) {
      sound.props(null);
      return sound.rush(0.35, 0.3);
    }
    if (m.cabin) {
      const { hit, ramp } = m.halo!;
      const lame = (1 - hit.engine) * (0.42 + 0.16 * Math.sin(m.time * 11));
      sound.props('transport', (1 - ramp * 0.2) * (1 - lame));
      return sound.rush(0.1 + ramp * 0.8, 0.45);
    }
    const heli = m.helo === 'none' ? 0 : m.aboard ? 0.8 : 1 / (1 + this.game.camera.position.distanceTo(m.bird as unknown as THREE.Vector3) * 0.03);
    sound.chopper(heli);
    if (m.phase === 'drop') {
      sound.props(m.t < 4 ? 'transport' : null, 0.8 - m.t * 0.2);
      sound.rush(lerp(1, 0.32, m.canopy) * (m.braking ? 0.8 : 1), lerp(0.95, 0.35, m.canopy));
      if ((this.flutter -= dt) <= 0 && m.canopy) {
        this.flutter = 0.6 + Math.random();
        sound.flap(5, rnd(0.5));
      }
      return;
    }
    sound.props(null);
    // 능선에서는 바람이 세고 날카롭고, 계곡에서는 낮게 운다
    const high = smooth(12, 34, p.y);
    sound.rush(m.aboard ? 0.5 : lerp(0.12, 0.3, high) * (1 + 0.35 * Math.sin(m.time * 0.6)), lerp(0.05, 0.3, high));
    if (this.manned || !p.alive) return;
    const v = Math.hypot(p.vx, p.vz);
    if (p.grounded && (this.walked += v * dt) > (v > 5 ? 2.3 : 1.7)) {
      this.walked = 0;
      if (!p.crouch) sound.gravel(v > 5);
    }
    if ((this.cloth -= dt) > 0) return;
    this.cloth = 1.4 + Math.random() * 1.6;
    const flag = PENNANTS.map((f) => ({ f, d: Math.hypot(f.x - p.x, f.z - p.z) })).sort((a, b) => a.d - b.d)[0]!;
    if (flag.d < 40) sound.pennant(...this.game.distPan(flag.f.x, p.y + 4, flag.f.z));
  }
  /** 헬기 바람에 이는 먼지 */
  private wash(m: M): void {
    const p = m.bird;
    const h = p.y - SITE.pad.y;
    if (m.helo === 'none' || h > 18 || Math.random() < 0.35) return;
    const a = Math.random() * Math.PI * 2;
    const r = 4 + Math.random() * 3;
    const k = 1 - h / 20;
    this.game.fx.emit({ x: p.x + Math.cos(a) * r, y: SITE.pad.y + 0.3, z: p.z + Math.sin(a) * r, vx: Math.cos(a) * 9 * k, vy: 0.8, vz: Math.sin(a) * 9 * k, life: 0.9 + Math.random() * 0.6, size: 1.1, grow: 2.6, color: 0x8d8574, alpha: 0.3 * k, drag: 1.4 });
  }
  protected burnAll(dt: number): void {
    if ((this.smoke -= dt) > 0) return;
    this.smoke = 0.05;
    this.fires = this.fires.filter((f) => (f.left -= 0.05) > 0);
    for (const f of this.fires) if (Math.random() < 0.7) this.puff({ x: f.x + rnd(2.4 * f.big), y: f.y + Math.random() * f.big, z: f.z + rnd(2.4 * f.big) }, 2 * f.big, true, true, 0, 3.6);
  }
  /** 땅 위의 큰 폭발. at.y는 땅의 높이다. */
  protected boom(at: Vec3, k: number): void {
    const { game } = this;
    const [d, pan] = game.distPan(at.x, at.y, at.z);
    this.blast({ ...at, y: at.y + 2 }, 2.2 * k);
    game.fx.explosion(at.x, at.y + 0.1, at.z, true, true, 1.5 * k);
    for (let i = 0; i < 4; i++) game.fx.explosion(at.x + rnd(4 * k), at.y + 0.5 + Math.random() * 2, at.z + rnd(4 * k), i % 2 > 0, true, 1.1);
    game.fx.debris(at.x, at.y + 1, at.z, 0, 1, 0, 0x4a4238, 30, 0.36, 16, 3, at.y, [1, 0.4, 1.6]);
    this.jolt(Math.min(1, 16 / (d + 8)));
    game.sound.explosion(d * 0.5, pan, true);
  }

  /* ---------- 눈 ---------- */
  camera(dt: number): void {
    const { game } = this;
    const m = this.mission!;
    const c = game.camera;
    const s = this.shake(dt);
    const i = game.input.state;
    const calm = game.still.matches ? 0 : 1;
    const h = m.halo;
    if (h && m.cabin) {
      // 의자에서 일어나 램프 끝으로 걸어간다. 기운 바닥과 떠는 기체를 따라간다.
      const { hit, crisis } = h;
      const buzz = calm * (0.004 + hit.rattle * 0.011) * Math.sin(m.time * 47);
      // 엔진 하나로 버티는 기체는 천천히 뒤뚱거린다
      const roll = calm * hit.rattle * Math.sin(m.time * 2.3) * 0.07;
      const step = Math.sin(m.time * 7.4) * 0.03 * smooth(4.4, 5, h.t) * (1 - smooth(8.2, 8.8, h.t)) * calm;
      const eye = this.view?.eye(m) ?? { x: m.x, y: m.y + 1.6, z: m.z };
      c.position.set(eye.x, eye.y + buzz + step, eye.z);
      const k = wrapAngle(i.yaw - this.aft);
      c.rotation.set(i.pitch + hit.nose * 0.4 * Math.cos(k) + buzz + rnd(0.05) * s, i.yaw + rnd(0.04) * s, -hit.tilt * 0.8 * Math.cos(k) + roll + rnd(0.03) * s + crisis.shock * 0.02, 'YXZ');
      return game.setFov(76);
    }
    if (m.riding) {
      const p = m.wheels!.pose;
      i.yaw = wrapAngle(i.yaw + wrapAngle(p.yaw - this.heading));
      this.heading = p.yaw;
      i.pitch = clamp(i.pitch, -0.6, 0.5);
      const e = this.seat(m);
      const bump = calm * (m.wheels!.speed / GETAWAY.speed) * (Math.sin(m.time * 23) * 0.012 + Math.sin(m.time * 9.1) * 0.02);
      c.position.set(e.x, e.y + bump, e.z);
      c.rotation.set(i.pitch + bump * 0.4 + rnd(0.03) * s, i.yaw + rnd(0.02) * s, p.roll * -0.5 + bump * 0.5, 'YXZ');
      return game.setFov(74);
    }
    if (m.phase === 'drop') {
      const wild = (h?.wild ?? 0) * calm;
      const swing = m.canopy * calm;
      const tumble = (1 - m.canopy) * calm * Math.sin(Math.min(1, m.t / MOUNT.open) * Math.PI);
      c.position.set(m.x + Math.sin(m.t * 0.8) * 0.3 * swing, m.y + 1.6, m.z + Math.cos(m.t * 0.7) * 0.25 * swing);
      const roll = (m.vx * Math.cos(i.yaw) - m.vz * Math.sin(i.yaw)) * 0.012 * m.canopy;
      c.rotation.set(i.pitch - tumble * 0.4 + Math.sin(m.t * 0.8) * 0.025 * swing + rnd(0.05) * s + Math.cos(m.t * HALO.spin * 1.3) * 0.12 * wild, i.yaw + rnd(0.04) * s + Math.sin(m.t * HALO.spin) * 0.34 * wild, -roll + Math.sin(m.t * 0.63) * 0.035 * swing + tumble * 0.3 + Math.sin(m.t * HALO.spin + 0.8) * 0.3 * wild, 'YXZ');
      return game.setFov(lerp(88, 76, m.canopy));
    }
    if (m.aboard) {
      // 왼쪽 문가에 앉아 멀어지는 산을 본다
      const p = m.bird;
      const door = p.yaw + Math.PI / 2;
      i.yaw = wrapAngle(door + clamp(wrapAngle(i.yaw - this.heading - Math.PI / 2), -PERCH.yaw, PERCH.yaw));
      this.heading = p.yaw;
      i.pitch = clamp(i.pitch, ...PERCH.pitch);
      const buzz = calm * 0.008 * Math.sin(m.time * 42);
      const e = this.perch(m);
      c.position.set(e.x, e.y + buzz, e.z);
      c.rotation.set(i.pitch + rnd(0.03) * s, i.yaw + rnd(0.02) * s, p.bank * 0.5 + buzz + rnd(0.02) * s, 'YXZ');
      return game.setFov(76);
    }
    // 무릎을 굽혀 받아 내고, 표적 쪽으로 몸을 돌리며 일어선다
    const p = game.sim.player;
    const dip = Math.sin(clamp(this.rise / 0.8, 0, 1) * Math.PI) * 0.8;
    c.position.set(p.x, p.y + 1.6 - dip, p.z);
    i.yaw = wrapAngle(i.yaw + wrapAngle(p.yaw - i.yaw) * damp(4, dt));
    i.pitch = lerp(i.pitch, 0, damp(4, dt));
    c.rotation.set(i.pitch - dip * 0.35 + rnd(0.04) * s, i.yaw + rnd(0.03) * s, dip * 0.1, 'YXZ');
    game.setFov(75);
  }
  focus(out: THREE.Vector3): void {
    const m = this.mission!;
    const { x, y, z } = m.phase === 'drop' ? { x: m.x, y: m.y - m.alt, z: m.z } : m.riding ? m.wheels!.pose : m.aboard ? SITE.pad : this.game.sim.player;
    out.set(x, y, z);
  }
  /** 지금 내가 있는 자리 */
  private get me(): Vec3 {
    const m = this.mission!;
    return m.phase === 'drop' ? m : m.riding ? m.wheels!.pose : m.aboard ? m.bird : this.game.sim.player;
  }
  private get objective(): string {
    const m = this.mission!;
    const { touch } = this.game.input;
    if (m.phase === 'drop' && m.zone?.out) return m.zone.firing ? '피격 중 — 화살표 쪽으로 돌아가세요' : '구역을 벗어남 — 화살표 쪽으로 돌아가세요';
    if (m.phase === 'drop' && m.halo && m.canopy < 0.6) return this.leaping(m, touch);
    if (m.phase === 'drop') return m.lost ? '착지 지점 쪽으로 방향을 다시 잡으세요' : !m.canopy ? '자유 낙하 — 낙하산이 곧 펴집니다' : m.alt < 70 ? (touch ? '감속 단추로 사뿐히 내리세요' : 'Space로 감속해 사뿐히 내리세요') : '초록 원으로 활공하세요';
    if (m.raid && !m.aloft && this.early(m)) return raidPanel(m, this.game.sim, touch).goal;
    if (m.phase === 'infil') return this.hud(m).goal;
    if (m.phase === 'exfil' && m.aboard && !m.riding && m.raid?.fight?.phase !== 'exit' && m.raid?.fight?.live.length) return '예광탄이 솟는 곳을 쏴 제압하세요';
    if (m.phase === 'exfil' && m.riding) return m.wheels!.left < 60 ? '안개 속으로 빠져나갑니다' : touch ? '뒤쫓는 차를 쏘고 연막으로 가리세요' : '좌클릭 사격 · E 연막으로 추격을 떼어 내세요';
    if (m.phase === 'exfil' && m.wheels && !m.aboard && m.helo === 'none') return m.canDrive(this.game.sim) ? (touch ? '탑승 단추로 차에 오르세요' : 'E를 눌러 차에 오르세요') : '헬기나 전술 차량으로 이동하세요';
    if (m.phase === 'exfil') return m.aboard ? '계곡 안개 속으로 이탈합니다' : m.helo === 'none' ? '퇴출 지점으로 이동하세요' : m.helo !== 'ready' ? '헬기가 앉을 때까지 버티세요' : m.canBoard(this.game.sim) ? (touch ? '탑승 단추를 누르세요' : 'E를 눌러 탑승하세요') : '헬기 문 앞으로 가세요';
    return m.phase === 'done' ? '작전 성공' : FAIL_TEXT[m.why ?? 'down'];
  }
  /** 뛰고 펴기까지의 한 줄 */
  private leaping(m: M, touch: boolean): string {
    const h = m.halo!;
    if (m.cabin) return h.green ? (touch ? '초록 불! 강하 단추를 누르세요' : '초록 불! Space로 뛰어내리세요') : h.hit.hit ? '엔진 피격 — 초록 불까지 버티세요' : '강하 지점 접근 — 초록 불을 기다리세요';
    if (h.mainFailed && !h.spare) return h.reserveLeft ? (touch ? '주 낙하산 이상! 예비산개!' : '주 낙하산 이상! X로 예비산개!') : '예비 낙하산이 펴집니다';
    if (h.opened || h.phase === 'reserve') return '낙하산이 펴집니다';
    const at = verdictOf(m.alt);
    return at === 'high' ? '몸을 기울여 초록 원 위로 흐르세요' : at === 'ok' ? (touch ? '초록 띠! 산개 단추를 누르세요' : '초록 띠! Space로 산개하세요') : '고도 부족! 즉시 산개하세요';
  }
  /** 주표적에 앞선 두 단계이거나 역습 중인지. 할 일을 늘린 임무가 정한다. */
  private early(m: M): boolean {
    return !!m.raid && (m.phase === 'infil' ? !m.raid.open : m.phase === 'exfil' && !m.raid.clear);
  }
  /** 지금 걸어갈 곳. 정찰할 때는 계곡이 내려다보이는 자리부터 간다. */
  protected lead(m: M): Vec3 | null {
    const { raid: r } = m;
    if (r && !m.aloft && this.early(m)) {
      if (r.stage === 'recon') return lookout(m.land);
      const next = r.charge ? null : r.next(this.me);
      // 역습 때 대공 진지는 가는 길에 있을 때만 들른다
      if (r.stage !== 'counter' || (next && Math.hypot(next.x - this.me.x, next.z - this.me.z) < m.lzDist(this.me))) return next;
    }
    if (m.phase === 'infil') return m.goal;
    if (m.phase !== 'exfil' || m.aboard) return null;
    if (m.helo !== 'none' || !m.wheels) return m.goal;
    const { me } = this;
    return Math.hypot(GARAGE.x - me.x, GARAGE.z - me.z) < m.lzDist(me) ? GARAGE : m.lz;
  }
  private guide(m: M, dt: number): void {
    const { route: r, game } = this;
    r.update(game.sim.nav, game.sim.player, this.manned || m.over ? null : this.lead(m), dt, m.raid?.toll(m));
    game.hud.route = r.path.length ? r.path : null;
    if (!r.took()) return;
    this.mui.arrive();
    game.sound.order();
  }
  way(): ReturnType<typeof idleWay> {
    const { route: r } = this;
    if (!this.on || !r.goal) return idleWay();
    const next = r.path[0];
    return { active: true, goal: at2(r.goal), left: r2(r.left(this.me)), next: next ? at2(next) : null, turns: r.path.length, arrived: r.arrived };
  }
  /** 경계 게이지와 그것을 올리는 네 가지 */
  private watching(): Pick<SpecialHud, 'gauge' | 'data' | 'hp'> {
    const { watch: w } = this.mission!;
    const p = this.game.sim.player;
    const v = Math.hypot(p.vx, p.vz);
    const low = p.crouch || p.slideT > 0;
    return {
      hp: p.hp,
      gauge: { label: w.alarm ? '발각' : `경계 ${Math.round(w.level)}%`, k: w.level / 100, level: w.alarm ? 'lock' : w.level > 38 ? 'hot' : '' },
      data: [['시야', w.guards.some((g) => g.sees > 0) ? '보임' : '가림'], ['소리', v < 1 || low ? '조용' : v > 5 ? '큼' : '작음'], ['빛', w.light > 0.5 ? '밝음' : w.light > 0.1 ? '희미' : '어둠'], ['자세', this.motion.kneeling ? '무릎' : this.motion.vulnerable || low ? '숙임' : '서기']],
    };
  }
  private panel(m: M): SpecialHud {
    const { goal: _, ...own } = this.hud(m);
    const time = this.clock;
    const goal = this.objective;
    if (m.phase === 'drop') {
      const { x, z } = m.wind;
      if (m.cabin) return { time, stage: own.stage, count: '기내', goal };
      return { ...(m.halo ? { hp: this.game.sim.player.hp } : {}), time, stage: own.stage, count: '강하 중', goal, data: [['하강', `${Math.round(m.descent)}m/s`], ['풍속', `${Math.round(Math.hypot(x, z))}m/s`], ['거리', `${Math.round(m.lzDist(m))}m`], ['낙하산', m.halo?.mainFailed && !m.halo.spare ? '이상' : !m.canopy ? '접힘' : m.halo?.spare ? '예비' : m.braking ? '감속' : '펴짐']], goals: [{ at: { ...m.lz, y: m.lz.y + 1 }, label: `착지 ${Math.round(m.lzDist(m))}m` }] };
    }
    const { sim, input } = this.game;
    const { stage } = own;
    if (this.early(m)) return { time, stage, ...raidPanel(m, sim, input.touch), ...this.watching() };
    if (m.phase === 'infil') return { time, goal, ...own, ...(m.raid && !own.hint ? chore(m, sim, input.touch) : {}), ...this.watching() };
    const f = m.raid?.fight;
    if (f && m.aboard && !m.over) {
      const live = f.phase === 'exit' ? [] : f.live.map((t) => ({ t, d: gap(t, this.me) })).sort((a, b) => a.d - b.d);
      const cap = f.mounted ? HELO.gun.ammo : HELO.arm.mag;
      const left = f.mounted ? f.ammo : f.mag;
      return {
        time, stage, count: '헬기 교전', goal, hp: sim.player.hp, reticle: true,
        data: [['기체', `${Math.ceil(f.hp)}%`], ['저항', `${f.live.length}곳`], [f.mounted ? '거치 총' : '개인화기', left ? `${left}/${cap}` : f.mounted ? '소진' : '장전 중'], ['제압', `${f.kills}`]],
        gauge: f.mounted ? { label: f.jam ? '과열 — 식는 중' : '총열', k: f.heat, level: f.jam ? 'lock' : f.heat > 0.7 ? 'hot' : '' } : undefined,
        foes: live.slice(0, 3).map(({ t, d }) => ({ at: { x: t.x, y: t.y + 1.8, z: t.z }, label: `${t.kind === 'aa' ? '대공' : '소총'} ${Math.round(d)}m` })),
      };
    }
    if (m.riding && !m.over) {
      const w = m.wheels!;
      const live = w.foes.filter((f) => f.down < 0);
      const near = live.map((f) => gap(w.foePose(f), this.me)).sort((a, b) => a - b)[0];
      return { time, stage: own.stage, count: '차량 퇴출', goal, hp: this.game.sim.player.hp, reticle: true, data: [['속도', `${Math.round(w.speed * 3.6)}km/h`], ['추격', near ? `${live.length}대 ${Math.round(near)}m` : '없음'], ['연막', w.veil > 0 ? '전개 중' : `${w.smokes}개`], ['남은 길', `${Math.round(w.left)}m`]], foes: live.map((f) => ({ at: { ...w.foePose(f), y: w.foePose(f).y + 1.2 }, label: `${Math.round(gap(w.foePose(f), this.me))}m` })) };
    }
    if (m.aboard || m.over) return { time, stage: own.stage, count: '', goal };
    const at = m.goal;
    return { time, stage: own.stage, count: `퇴출 ${Math.ceil(m.left)}초`, goal, ...this.watching(), hint: m.canBoard(this.game.sim) ? `${this.game.input.touch ? '' : 'E '}${m.canDrive(this.game.sim) ? '차량 ' : ''}탑승` : '', goals: [{ at: { ...at, y: at.y + 1.4 }, label: m.helo === 'ready' ? '탑승' : `${m.wheels ? '헬기' : '퇴출'} ${Math.round(m.lzDist(this.me))}m` }, ...(m.wheels && m.helo === 'none' ? [{ at: { ...GARAGE, y: GARAGE.y + 2.2 }, label: `차량 ${Math.round(Math.hypot(GARAGE.x - this.me.x, GARAGE.z - this.me.z))}m` }] : []), ...(m.helo === 'none' || m.helo === 'ready' ? [] : [{ at: { ...m.bird, y: m.bird.y + 2 }, label: `헬기 ${Math.round(gap(m.bird, this.me))}m` }])] };
  }
  draw(dt: number): void {
    const { game } = this;
    const m = this.mission!;
    const { me } = this;
    const { yaw, pitch } = game.input.state;
    const time = game.world.time.value;
    // 낮은 구름을 지날 때는 눈앞이 뿌옇고, 계곡은 시간이 갈수록 안개에 잠긴다
    const cloud = m.phase === 'drop' ? smooth(255, 284, m.y) * (1 - smooth(304, 336, m.y)) : 0;
    const thick = lerp(0.7, 1, smooth(0, 240, m.time));
    const low = Math.max(mistAt(me.y, m.time), m.riding ? m.wheels!.fade * 2.4 : 0);
    // 열상은 안개를 꿰뚫는다
    const hot = !!m.raid?.thermal.on && !m.over && m.phase !== 'drop';
    const clear = hot ? 0.3 : 1;
    setAir({ ...this.env, fog: this.mist(cloud, 0.4, this.env.fog * (m.phase === 'drop' ? 0.62 : 1 + low * 1.1) * clear), lowFog: this.env.lowFog * thick * clear });
    game.post.thermal = game.troops.heat = hot ? 1 : 0;
    this.view?.update(m, game.camera, { yaw, pitch }, m.phase === 'drop' ? 0 : m.time - this.landedAt, thick, dt, time);
    const panel = this.panel(m);
    this.ui.update(panel, game.camera);
    this.mui.update(m, me, yaw, panel.count, this.objective, this.heardT > 0 ? this.heard : '');
    this.mui.dive(m, yaw, game.input.touch);
    this.mui.way(this.route, me, yaw);
    this.mui.tools(m, this.motion, game.sim, game.input.touch, game.post.enabled);
    game.hud.pins = m.raid && !m.aloft && !m.over ? m.raid.sites.filter((q) => !q.done && (!q.optional || m.raid!.marks.has(q.id) || (m.raid!.stage === 'counter') === q.id.startsWith('aa'))) : [];
    this.view?.guide(this.route, me, time);
  }
  /** 착지한 시각. 접힌 낙하산이 얼마나 주저앉았는지 센다. */
  private get landedAt(): number {
    const m = this.mission!;
    if (m.phase === 'drop') this.touched = 0;
    else this.touched ||= m.time;
    return this.touched;
  }
  private touched = 0;

  /* ---------- 자동 검증용 ---------- */
  protected guard() {
    const { watch: w } = this.mission!;
    return { level: Math.round(w.level), peak: Math.round(w.peak), alarm: w.alarm, light: r2(w.light), seen: r2(Math.max(0, ...w.guards.map((g) => g.sees))), guards: w.left, takedowns: w.takedowns };
  }
  /** 경계를 그만큼 올린다 */
  raise(n: number): boolean {
    if (!this.on || this.mission!.over) return false;
    this.mission!.watch.raise(n, this.game.sim);
    return true;
  }
  protected get live(): M | null {
    return this.on && this.mission && !this.mission.over ? this.mission : null;
  }
  /** alt: 강하 중에만, 땅에서 잰 높이 */
  put(x: number, z: number, yaw?: number, alt?: number): boolean {
    const m = this.live;
    if (!m || m.aboard) return false;
    if (m.phase === 'drop') {
      if (m.halo && alt !== undefined) m.hang();
      Object.assign(m, { x, z }, alt === undefined ? {} : { y: m.land.height(x, z) + Math.max(1, alt), t: Math.max(m.t, MOUNT.open + 1.2) });
      return true;
    }
    Object.assign(this.game.sim.player, { x, y: m.land.height(x, z), z, vx: 0, vy: 0, vz: 0 }, yaw === undefined ? {} : { yaw, pitch: 0 });
    this.game.placePlayer();
    return true;
  }
  /** 착지 지점 한가운데에 바로 내려앉는다 */
  land(): boolean {
    const m = this.live;
    if (!m || m.phase !== 'drop') return false;
    Object.assign(m, { ...SITE.drop, vx: 0, vy: -6, vz: 0, canopy: 1 });
    m.touch(this.game.sim);
    return true;
  }
  /** 목표를 이루고 역습까지 넘겨 퇴출을 연다 */
  exfil(): boolean {
    const m = this.live;
    if (!m) return false;
    this.land();
    if (m.phase === 'infil') this.strikeNow(m);
    if (m.phase !== 'exfil') return false;
    m.raid?.settle(m);
    return true;
  }
  /** 남은 공작을 모두 마치고 주표적을 이룬다 */
  private strikeNow(m: M): void {
    while (m.raid && !m.raid.open) m.raid.skip(m);
    this.achieve(m);
  }
  /** 퇴출 지점에 서서 헬기가 내려앉은 때로 간다 */
  pickup(): boolean {
    const m = this.live;
    if (!m || !this.exfil() || m.aboard) return false;
    this.stand();
    this.put(SITE.pad.x - 4.4, SITE.pad.z, -Math.PI / 2);
    m.call();
    for (let i = 0; i < 400 && m.helo !== 'ready' && !m.over; i++) m.step(this.game.sim, 0.05);
    return m.helo === 'ready';
  }
  jump(phase: string): boolean {
    if (phase === 'drop') {
      if (this.live?.phase === 'drop') return true;
      this.close();
      this.open();
      return true;
    }
    if (phase === 'infil') return this.live?.phase === 'infil' || this.land();
    return phase === 'exfil' ? this.exfil() : phase === 'helo' && this.pickup();
  }
  /** 다음 단계로: 강하 → 정찰 → 공작 하나씩 → 주표적 → 역습 → 퇴출 → 헬기 → 탑승 → 이탈 */
  advance(): boolean {
    const m = this.live;
    if (!m) return false;
    const { raid: r } = m;
    const { player } = this.game.sim;
    // 건너뛰는 사이에 맞은 상처가 다음 단계를 망치지 않게 한다
    if (r) player.hp = MAX_HP;
    if (m.phase === 'drop') return this.land();
    if (m.phase === 'infil') {
      if (r && !r.open) return r.skip(m);
      this.achieve(m);
      // 역습은 내려섰던 자리에서 맞는다. 터뜨린 자리에 서 있으면 숨을 틈이 없다.
      if (r) this.put(SITE.drop.x, SITE.drop.z);
      return true;
    }
    if (r && !r.clear) return this.exfil();
    if (m.helo !== 'ready' && !m.aboard) return this.pickup();
    if (m.aboard) m.finish();
    else {
      this.put(SITE.pad.x - 4.4, SITE.pad.z);
      m.board(this.game.sim);
    }
    return true;
  }
  complete(): boolean {
    const m = this.live;
    if (!m) return false;
    this.exfil();
    m.finish();
    return true;
  }
  /* 고고도 강하와 차량 퇴출의 검증용 손잡이 */
  /** 초록 불을 기다리지 않고 뛴다 */
  leap(): boolean {
    return !!this.live?.leap(true);
  }
  deploy(): boolean {
    return !!this.live?.deploy();
  }
  reserve(): boolean {
    return !!this.live?.reserve();
  }
  tear(): boolean {
    return !!this.live?.halo?.tear();
  }
  /** 목표를 이루고 차에 올라 달린다 */
  drive(): boolean {
    const m = this.live;
    if (!m || m.riding || !this.exfil() || m.aboard) return false;
    this.stand();
    this.put(GARAGE.x, GARAGE.z - 3);
    if (!m.board(this.game.sim)) return false;
    this.getIn(m);
    return true;
  }
  /* 복합 임무와 도구의 검증용 손잡이. 글쇠도 같은 것을 부른다. */
  private get walk(): M | null {
    const m = this.live;
    return m?.raid && !m.aloft ? m : null;
  }
  thermal(on?: boolean): boolean {
    const t = this.live?.phase === 'drop' ? null : this.live?.raid?.thermal;
    if (!t) return false;
    const was = t.on;
    if (!t.toggle(on)) this.refuse(`전지가 ${THERMAL.min}초보다 적습니다`);
    else if (t.on !== was) this.game.sound.nvg(t.on);
    return t.on;
  }
  /** 보는 쪽 하늘로 드론을 띄운다 */
  recon(): boolean {
    const m = this.walk;
    if (!m) return false;
    const { player: p } = this.game.sim;
    const { yaw } = this.game.input.state;
    return m.raid!.send(m, p, { x: p.x - Math.sin(yaw) * SCOUT.ahead, z: p.z - Math.cos(yaw) * SCOUT.ahead });
  }
  /** 돌을 던진다. 자리를 주지 않으면 보는 쪽이다. */
  lure(x?: number, z?: number): boolean {
    const m = this.walk;
    const ok = !!m && m.raid!.toss(m, this.game.sim, x === undefined || z === undefined ? undefined : { x, z });
    if (ok) {
      this.game.sound.throwIt();
      this.game.vm.threw();
    }
    return ok;
  }
  /** 폭약의 기폭 방식을 바꾼다. 비우면 다음 것으로. 이미 놓은 폭약은 바꿀 수 없다. */
  c4(to?: C4Mode | number): string {
    const m = this.walk;
    if (!m) return '';
    const { c4 } = m.raid!;
    if (m.primed) {
      this.refuse('이미 놓은 폭약입니다');
      return '';
    }
    if (to === undefined) c4.cycle();
    else if (!c4.set(to)) return '';
    this.game.sound.ui();
    this.ui.say(`기폭 방식 — ${c4.label}${c4.mode === 'remote' ? '' : ' 지연'}`, this.clock, 1.6);
    return c4.label;
  }
  /** 붙여 둔 폭약이나 탄약고의 폭탄을 터뜨린다. 안전거리와 신호가 닿는 거리를 지켜야 한다. */
  blowC4(): boolean {
    const m = this.walk;
    if (!m) return false;
    const { sim } = this.game;
    return m.raid!.blow(m, sim) || m.detonate(sim);
  }
  /** 거치 총을 잡거나(true) 놓고 개인화기를 든다(false). 지금 거치 총인지 돌려준다. */
  heloGun(on?: boolean): boolean {
    const f = this.live?.raid?.fight;
    if (!f) return false;
    if (f.swap(on)) {
      this.game.sound.latch();
      this.ui.say(f.mounted ? '거치 총 — 빠르지만 달아오릅니다' : '개인화기 — 곧고 달아오르지 않습니다', this.clock, 2);
    }
    return f.mounted;
  }
  /** 가장 가까운 저항을 겨누어 한 발 쏜다 */
  heloFire(): boolean {
    const m = this.live;
    const f = m?.raid?.fight;
    if (!m || !f) return false;
    const { sim, input } = this.game;
    const eye = this.perch(m);
    const t = f.live.map((q) => ({ q, d: gap(q, eye) })).sort((a, b) => a.d - b.d)[0]?.q;
    if (t) Object.assign(input.state, { yaw: yawTo(t.x - eye.x, t.z - eye.z), pitch: Math.atan2(t.y + 1.4 - eye.y, Math.hypot(t.x - eye.x, t.z - eye.z)) });
    const ok = f.shoot({ eye, yaw: input.state.yaw, pitch: input.state.pitch }, sim.solids);
    m.report(sim, f);
    return ok;
  }
  heloState(): ReturnType<typeof idleHelo> {
    const m = this.on ? this.mission : null;
    return m ? heloState(m) : idleHelo();
  }
  raid(): ReturnType<typeof idleRaid> {
    const m = this.on ? this.mission : null;
    return m ? raidState(m, this.game.sim, m.over || m.aloft ? IDLE_MOTION : m.raid?.motion(m, this.game.sim) ?? IDLE_MOTION) : idleRaid();
  }
  /** 새 시설들의 자리와 진행 */
  sites() {
    return (this.live?.raid?.sites ?? []).map(({ id, name, x, y, z, how, optional, done, work, fuse }) => ({ id, name, x: r2(x), y: r2(y), z: r2(z), how, optional, done, work: r2(work), fuse: r2(fuse) }));
  }
  /** 미니맵에 붉게 찍을 표식한 보초 */
  dots(): Dot[] {
    const m = this.walk;
    if (!m) return [];
    const { player: p } = this.game.sim;
    return m.watch.guards.filter(({ who }) => who.alive && m.raid!.marks.has(who.id)).map(({ who: { id, x, y, z } }) => {
      const dist = Math.hypot(x - p.x, z - p.z);
      return { id, x, y, z, dist, dy: y - p.y, state: 'sensed', strength: 0.7, alpha: dotAlpha(0.7, 'sensed'), r: dotRadius(0.6) };
    });
  }
  /** 몸을 낮춘 만큼 내려가는 눈높이(m)와 내려다보는 각의 몫. 플레이어 카메라가 쓴다. */
  get bow(): { sink: number; gaze: number } {
    return { sink: workSink(this.motion), gaze: workGaze(this.motion) };
  }
  get escort(): number {
    return this.on ? this.view?.escort ?? 0 : 0;
  }
  halo(): ReturnType<typeof idleHalo> {
    const m = this.on ? this.mission : null;
    const h = m?.halo;
    if (!m || !h) return idleHalo();
    const w = m.wheels!;
    const p = this.me;
    return {
      phase: h.phase, alt: r2(m.alt), descent: r2(m.descent), ramp: r2(h.ramp), green: h.green, chuteOpen: h.falling && h.canopy > 0.95, reserveLeft: h.reserveLeft, mainFailed: h.mainFailed, verdict: h.falling ? verdictOf(m.alt) : null, pulledAt: h.pulledAt < 0 ? null : r2(h.pulledAt), hit: h.hit.hit,
      exfil: { mode: m.riding ? 'car' : m.helo === 'none' ? null : 'helo', car: { dist: r2(Math.hypot(GARAGE.x - p.x, GARAGE.z - p.z)), left: r2(w.left), speed: r2(w.speed), smokes: w.smokes, chasers: w.foes.filter((f) => f.down < 0).length, downs: w.downs } },
    };
  }
  mount(): ReturnType<typeof idleMount> {
    const m = this.on ? this.mission : null;
    const z = m?.zone;
    if (!m || !z) return idleMount();
    return { offzone: z.out, beyond: m.phase === 'drop' ? r2(OffZone.beyond(m, m.alt)) : 0, radius: r2(zoneRadius(m.alt)), heat: r2(z.heat), firing: z.out && z.firing, shots: z.shots, hits: z.hits, hp: Math.max(0, Math.ceil(this.game.sim.player.hp)) };
  }
  mountain(): ReturnType<typeof idleMountain> {
    const m = this.on ? this.mission : null;
    if (!m) return idleMountain();
    const { me } = this;
    const { x, z } = m.lz;
    const dist = m.lzDist(me);
    return {
      active: true, op: this.op, phase: m.phase, alt: r2(m.alt), descent: r2(m.descent), landed: m.phase !== 'drop', lz: { x, z, dist: r2(dist), ready: m.phase === 'exfil' && (m.helo !== 'none' || dist <= MOUNT.lz) },
      helo: { dist: m.helo === 'none' ? 0 : r2(gap(m.bird, me)), state: m.helo, aboard: m.aboard },
      objective: this.objective, radio: { ...(m.radio.at(-1) ?? { speaker: '', line: '' }), log: m.radio.map((l) => ({ ...l })) }, result: { won: m.phase === 'done' }, sec: r2(m.time),
    };
  }
  /** getState().special.raid */
  protected brief(m: M) {
    const { stage, no = 0, objectives = [] } = m.raid ?? {};
    return { stage: stage ?? null, name: stage ? STAGE_NAME[stage] : '', no, total: 6, objectives };
  }
  /** 두 작전이 함께 내보이는 값 */
  protected common(m: M) {
    const { player: p } = this.game.sim;
    return { state: m.phase === 'done' ? 'won' : m.phase === 'failed' || !p.alive ? 'lost' : 'playing', phase: m.phase, sec: r2(m.time), hp: Math.max(0, Math.ceil(p.hp)), player: at2(p), alert: this.guard(), exit: { x: SITE.lz.x, z: SITE.lz.z } };
  }
}
