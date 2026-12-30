import type * as THREE from 'three';
import { gap } from '../core/flight';
import type { Layout } from '../core/layout';
import { clamp, damp, lerp, mulberry32, smooth, wrapAngle, yawTo, type Rng, type Vec3 } from '../core/math';
import { mistAt, MOUNT, FAIL_TEXT, type MountainOp, type MountEvent, type MountPhase } from '../core/mountain';
import { PENNANTS, SITE } from '../core/mountmap';
import type { WatchEvent } from '../core/watch';
import { MG_KEY } from '../input';
import type { Scene } from '../story';
import { SpecialUi, type SpecialHud } from '../ui/missions';
import { MountainUi } from '../ui/opshud';
import { setAir } from '../view/atmosphere';
import type { MountainView } from '../view/missions/mountain';
import { at2, r2, rnd, SkyMission } from './base';

/** 내려앉아 무릎을 펴기까지(초). 이동안은 아직 총을 들지 않는다. */
const RISE = 1.5;
/** 무전 한마디가 화면에 머무는 시간(초) */
const HEAR = 6;
/** 헬기 안에서 앉은 자리 */
const SEAT = { x: -0.45, y: 1.72, z: 0.3 } as const;
/** 멀리까지 보이는 렌즈(m) */
const FAR = 1500;

type Op = 'stealth' | 'tel';
/** getState().mountain. 산악 작전이 아닐 때도 모양은 같다. */
export const idleMountain = () => ({
  active: false, op: null as Op | null, phase: 'idle' as MountPhase | 'idle', alt: 0, descent: 0, landed: false, lz: { x: 0, z: 0, dist: 0, ready: false }, helo: { dist: 0, state: 'none' as MountainOp['helo'], aboard: false },
  objective: '', radio: { speaker: '', line: '', log: [] as { speaker: string; line: string }[] }, result: { won: false }, sec: 0,
});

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
  /** 헬기가 돌린 만큼 고개도 함께 돌린다 */
  private heading = 0;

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
    game.deploy('mountain', 0, (layout) => (this.mission = this.make(layout, mulberry32((Math.random() * 1e9) | 0))), this.env);
    const { sim } = game;
    const m = this.mission!;
    m.setup(sim);
    // 총은 저절로 소음기를 단다. 고른 부착물은 건드리지 않는다.
    const mine = sim.fitting;
    sim.fitting = { ...mine, rifle: 'suppressor', smg: 'suppressor', dmr: 'suppressor' } as typeof mine;
    sim.equip();
    sim.fitting = mine;
    document.body.dataset.sub = this.op;
    Object.assign(game.input.state, { yaw: yawTo(m.lz.x - m.x, m.lz.z - m.z), pitch: 0.12 });
    this.garb();
    this.ui.reset();
    game.input.lock();
    game.sound.leap();
    game.hud.banner('고공침투 · 착지 지점으로 활공하세요', 'ally');
  }
  override close(): void {
    if (this.on) {
      delete document.body.dataset.sub;
      delete document.body.dataset.mountain;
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
    dataset.mountain = m.phase === 'drop' ? 'drop' : m.canBoard(this.game.sim) ? 'board' : m.phase === 'infil' ? 'infil' : 'exfil';
  }

  /* ---------- 한 걸음 ---------- */
  protected tick(dt: number): void {
    const { game } = this;
    const m = this.mission!;
    const { input, sim, sound } = game;
    const playing = game.phase === 'playing';
    if (m.phase === 'drop') this.control(m, dt);
    if (m.aloft) m.fly(sim, dt);
    else if (this.rise < RISE && (this.rise += dt) >= RISE) this.stand();
    for (const e of m.watch.events.splice(0)) this.alert(e);
    for (const e of m.events.splice(0)) this.onEvent(e, m);
    this.burnAll(dt);
    this.wash(m);
    this.heardT -= dt;
    this.garb();
    if (!playing) return;
    m.holding = !m.aloft && input.held(MG_KEY) && sim.player.alive;
    if (input.pressed.use && sim.player.alive && !this.manned) m.use(sim);
    input.pressed.use = input.pressed.pull = false;
    sound.raid(m.watch.alarm && !m.over && !m.aboard, 0.8);
    this.noise(m, dt);
  }
  /** 스틱과 단추는 보는 쪽을 기준으로 줄을 당긴다 */
  private control(m: M, dt: number): void {
    const { input, sound } = this.game;
    const { state } = input;
    input.pressed.fire = false;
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
          Object.assign(game.input.state, { yaw: wrapAngle(this.heading + Math.PI / 2), pitch: -0.12 });
          sound.door();
          hud.banner('탑승 완료 · 이탈합니다', 'ally');
        }
        return;
      case 'done':
        hud.banner('작전 성공', 'ally');
        return this.win();
      case 'fail':
        ui.say(FAIL_TEXT[e.why], this.clock, 4);
        return sound.lost();
      default:
        this.onOp(e, m);
    }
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
    if (m.phase === 'drop') {
      const swing = m.canopy * calm;
      const tumble = (1 - m.canopy) * calm * Math.sin(Math.min(1, m.t / MOUNT.open) * Math.PI);
      c.position.set(m.x + Math.sin(m.t * 0.8) * 0.3 * swing, m.y + 1.6, m.z + Math.cos(m.t * 0.7) * 0.25 * swing);
      const roll = (m.vx * Math.cos(i.yaw) - m.vz * Math.sin(i.yaw)) * 0.012 * m.canopy;
      c.rotation.set(i.pitch - tumble * 0.4 + Math.sin(m.t * 0.8) * 0.025 * swing + rnd(0.05) * s, i.yaw + rnd(0.04) * s, -roll + Math.sin(m.t * 0.63) * 0.035 * swing + tumble * 0.3, 'YXZ');
      return game.setFov(lerp(88, 76, m.canopy));
    }
    if (m.aboard) {
      // 왼쪽 문가에 앉아 멀어지는 산을 본다
      const p = m.bird;
      i.yaw = wrapAngle(i.yaw + wrapAngle(p.yaw - this.heading));
      this.heading = p.yaw;
      const buzz = calm * 0.008 * Math.sin(m.time * 42);
      c.position.set(p.x + Math.cos(p.yaw) * SEAT.x + Math.sin(p.yaw) * SEAT.z, p.y + SEAT.y + buzz, p.z - Math.sin(p.yaw) * SEAT.x + Math.cos(p.yaw) * SEAT.z);
      c.rotation.set(i.pitch + rnd(0.03) * s, i.yaw, p.bank * 0.5 + buzz, 'YXZ');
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
    const { x, y, z } = m.phase === 'drop' ? { x: m.x, y: m.y - m.alt, z: m.z } : m.aboard ? SITE.pad : this.game.sim.player;
    out.set(x, y, z);
  }
  /** 지금 내가 있는 자리 */
  private get me(): Vec3 {
    const m = this.mission!;
    return m.phase === 'drop' ? m : m.aboard ? m.bird : this.game.sim.player;
  }
  private get objective(): string {
    const m = this.mission!;
    const { touch } = this.game.input;
    if (m.phase === 'drop') return m.lost ? '착지 지점 쪽으로 방향을 다시 잡으세요' : !m.canopy ? '자유 낙하 — 낙하산이 곧 펴집니다' : m.alt < 70 ? (touch ? '감속 단추로 사뿐히 내리세요' : 'Space로 감속해 사뿐히 내리세요') : '초록 원으로 활공하세요';
    if (m.phase === 'infil') return this.hud(m).goal;
    if (m.phase === 'exfil') return m.aboard ? '계곡 안개 속으로 이탈합니다' : m.helo === 'none' ? '퇴출 지점으로 이동하세요' : m.helo !== 'ready' ? '헬기가 앉을 때까지 버티세요' : m.canBoard(this.game.sim) ? (touch ? '탑승 단추를 누르세요' : 'E를 눌러 탑승하세요') : '헬기 문 앞으로 가세요';
    return m.phase === 'done' ? '작전 성공' : FAIL_TEXT[m.why ?? 'down'];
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
      data: [['시야', w.guards.some((g) => g.sees > 0) ? '보임' : '가림'], ['소리', v < 1 || low ? '조용' : v > 5 ? '큼' : '작음'], ['빛', w.light > 0.5 ? '밝음' : w.light > 0.1 ? '희미' : '어둠'], ['자세', low ? '숙임' : '서기']],
    };
  }
  private panel(m: M): SpecialHud {
    const { goal: _, ...own } = this.hud(m);
    const time = this.clock;
    const goal = this.objective;
    if (m.phase === 'drop') {
      const { x, z } = m.wind;
      return { time, stage: own.stage, count: '강하 중', goal, data: [['하강', `${Math.round(m.descent)}m/s`], ['풍속', `${Math.round(Math.hypot(x, z))}m/s`], ['거리', `${Math.round(m.lzDist(m))}m`], ['낙하산', !m.canopy ? '접힘' : m.braking ? '감속' : '펴짐']], goals: [{ at: { ...m.lz, y: m.lz.y + 1 }, label: `착지 ${Math.round(m.lzDist(m))}m` }] };
    }
    if (m.phase === 'infil') return { time, goal, ...own, ...this.watching() };
    if (m.aboard || m.over) return { time, stage: own.stage, count: '', goal };
    const at = m.goal;
    return { time, stage: own.stage, count: `퇴출 ${Math.ceil(m.left)}초`, goal, ...this.watching(), hint: m.canBoard(this.game.sim) ? `${this.game.input.touch ? '' : 'E '}탑승` : '', goals: [{ at: { ...at, y: at.y + 1.4 }, label: m.helo === 'ready' ? '탑승' : `퇴출 ${Math.round(m.lzDist(this.me))}m` }, ...(m.helo === 'none' || m.helo === 'ready' ? [] : [{ at: { ...m.bird, y: m.bird.y + 2 }, label: `헬기 ${Math.round(gap(m.bird, this.me))}m` }])] };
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
    const low = mistAt(me.y, m.time);
    setAir({ ...this.env, fog: this.mist(cloud, 0.4, this.env.fog * (m.phase === 'drop' ? 0.62 : 1 + low * 1.1)), lowFog: this.env.lowFog * thick });
    this.view?.update(m, game.camera, { yaw, pitch }, m.phase === 'drop' ? 0 : m.time - this.landedAt, thick, dt, time);
    const panel = this.panel(m);
    this.ui.update(panel, game.camera);
    this.mui.update(m, me, yaw, panel.count, this.objective, this.heardT > 0 ? this.heard : '');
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
  /** 목표를 이루고 퇴출을 연다 */
  exfil(): boolean {
    const m = this.live;
    if (!m) return false;
    this.land();
    if (m.phase !== 'infil') return m.phase === 'exfil';
    this.achieve(m);
    return true;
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
  /** 다음 단계로: 강하 → 임무 → 퇴출 → 헬기 → 탑승 → 이탈 */
  advance(): boolean {
    const m = this.live;
    if (!m) return false;
    if (m.phase === 'drop') return this.land();
    if (m.phase === 'infil') return this.exfil();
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
  /** 두 작전이 함께 내보이는 값 */
  protected common(m: M) {
    const { player: p } = this.game.sim;
    return { state: m.phase === 'done' ? 'won' : m.phase === 'failed' || !p.alive ? 'lost' : 'playing', phase: m.phase, sec: r2(m.time), hp: Math.max(0, Math.ceil(p.hp)), player: at2(p), alert: this.guard(), exit: { x: SITE.lz.x, z: SITE.lz.z } };
  }
}
