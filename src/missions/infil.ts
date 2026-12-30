import type * as THREE from 'three';
import { MOONLIT, type Environment } from '../core/environment';
import type { Vec3 } from '../core/math';
import { CAMP, LAUNCH, TEL_ROAD, TEL_HIDES } from '../core/opsmap';
import type { Sim } from '../core/sim';
import { BOMB, StealthMission, type StealthEvent } from '../core/stealth';
import { TEL, TelMission, type TelEvent } from '../core/tel';
import type { Watch, WatchEvent } from '../core/watch';
import { MG_KEY } from '../input';
import type { Scene } from '../story';
import { SpecialUi, type SpecialHud } from '../ui/missions';
import type { StealthView, TelView } from '../view/missions/infil';
import { at2, r2, rnd, SkyMission, type MissionView } from './base';

const NIGHT: Environment = { ...MOONLIT, label: '한밤', fog: 0.006, lowFog: 0.005, mist: 0.3, rain: 0, sun: { ...MOONLIT.sun, power: 2.2 }, sky: { ...MOONLIT.sky, power: 1.7 } };
const MOON: Environment = { ...MOONLIT, fog: 0.0048, lowFog: 0.004, mist: 0.3, rain: 0 };
const mmss = (s: number): string => `${Math.floor(Math.max(0, s) / 60)}:${String(Math.floor(Math.max(0, s) % 60)).padStart(2, '0')}`;
type Quiet = { watch: Watch; time: number; outro: number; over: boolean; setup(sim: Sim): void };

/** 들키지 않아야 하는 두 작전의 공통 틀: 소음기, 경계 게이지, 보초의 반응 */
abstract class QuietFront<M extends Quiet, V extends MissionView> extends SkyMission<V> {
  protected mission: M | null = null;
  protected readonly ui = new SpecialUi();
  private smoke = 0;
  protected fires: (Vec3 & { left: number; big: number })[] = [];

  get clock(): number {
    return this.mission ? this.mission.time + this.mission.outro : 0;
  }
  override get manned(): boolean {
    return false;
  }
  scene(): Scene | null {
    return null;
  }
  /** 총은 저절로 소음기를 단다. 고른 부착물은 건드리지 않는다. */
  protected enter(sub: string): void {
    const { sim } = this.game;
    this.mission!.setup(sim);
    const mine = sim.fitting;
    sim.fitting = { ...mine, rifle: 'suppressor', smg: 'suppressor', dmr: 'suppressor' } as typeof mine;
    sim.equip();
    sim.fitting = mine;
    this.fires = [];
    this.dress('special');
    document.body.dataset.sub = sub;
    this.game.placePlayer();
    this.ui.reset();
    this.game.input.lock();
  }
  override close(): void {
    if (this.on) delete document.body.dataset.sub;
    super.close();
  }
  protected alert(e: WatchEvent): void {
    const { game, ui } = this;
    if (e.t === 'wary') {
      game.hud.callout(e.who, '거기 누구냐?', game.sim.time);
      ui.warn('수상히 여김 — 숨으세요', this.clock, 2);
      return game.sound.shout(...game.distPan(e.who.x, 1.6, e.who.z), true);
    }
    if (e.t === 'takedown') {
      ui.say('조용히 제압', this.clock, 1.8);
      return game.sound.thud(1, 0);
    }
    game.hud.banner('발각 — 교전', 'enemy');
    ui.warn('발각됐습니다', this.clock, 3);
    game.sound.siren();
  }
  /** 경계 게이지와 그것을 올리는 네 가지 */
  protected watching(): Pick<SpecialHud, 'gauge' | 'data' | 'hp'> {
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
  protected burnAll(dt: number): void {
    if ((this.smoke -= dt) > 0) return;
    this.smoke = 0.05;
    this.fires = this.fires.filter((f) => (f.left -= 0.05) > 0);
    for (const f of this.fires) if (Math.random() < 0.7) this.puff({ x: f.x + rnd(2.4 * f.big), y: f.y + Math.random() * f.big, z: f.z + rnd(2.4 * f.big) }, 2 * f.big, true, true, 0, 3.6);
  }
  protected boom(at: Vec3, k: number): void {
    const { game } = this;
    const [d, pan] = game.distPan(at.x, at.y, at.z);
    this.blast({ ...at, y: at.y + 1.5 }, 2.2 * k);
    game.fx.explosion(at.x, Math.max(0.1, at.y), at.z, true, true, 1.5 * k);
    for (let i = 0; i < 4; i++) game.fx.explosion(at.x + rnd(4 * k), 0.5 + Math.random() * 2, at.z + rnd(4 * k), i % 2 > 0, true, 1.1);
    game.fx.debris(at.x, at.y + 1, at.z, 0, 1, 0, 0x4a4238, 30, 0.36, 16, 3, 0, [1, 0.4, 1.6]);
    this.jolt(Math.min(1, 16 / (d + 8)));
    game.sound.explosion(d * 0.5, pan, true);
  }
  camera(): void {
    /* 보병의 눈은 Game이 맡는다 */
  }
  focus(out: THREE.Vector3): void {
    const { x, y, z } = this.game.sim.player;
    out.set(x, y, z);
  }
  protected guard() {
    const { watch: w } = this.mission!;
    return { level: Math.round(w.level), peak: Math.round(w.peak), alarm: w.alarm, light: r2(w.light), seen: r2(Math.max(0, ...w.guards.map((g) => g.sees))), guards: w.left, takedowns: w.takedowns };
  }
  /** 경계를 그만큼 올린다 (자동 검증용) */
  raise(n: number): boolean {
    if (!this.on || this.mission!.over) return false;
    this.mission!.watch.raise(n, this.game.sim);
    return true;
  }
  protected put(at: { x: number; z: number }, yaw?: number): void {
    const p = this.game.sim.player;
    Object.assign(p, { x: at.x, y: 0, z: at.z, vx: 0, vy: 0, vz: 0 }, yaw === undefined ? {} : { yaw, pitch: 0 });
    this.game.placePlayer();
  }
}

/** 은밀 침투 · 폭탄 설치 */
export class StealthFront extends QuietFront<StealthMission, StealthView> {
  readonly env = NIGHT;
  protected async load(): Promise<StealthView> {
    return new (await import('../view/missions/infil')).StealthView();
  }
  protected begin(): void {
    const { game } = this;
    game.deploy('camp', 0, (layout) => (this.mission = new StealthMission(layout.lamps)), this.env);
    this.enter('stealth');
    this.ui.say('숙이고 어두운 곳으로 · 달리면 들립니다', 0, 6);
    game.hud.banner('은밀 침투 · 탄약고에 폭탄 설치', 'ally');
  }
  protected tick(dt: number): void {
    const { game } = this;
    const m = this.mission!;
    const { input, sim } = game;
    for (const e of m.watch.events.splice(0)) this.alert(e);
    for (const e of m.events.splice(0)) this.onStealth(e);
    this.burnAll(dt);
    if (game.phase !== 'playing') return;
    m.holding = input.held(MG_KEY) && sim.player.alive;
    if (input.pressed.use && sim.player.alive) m.use(sim);
    input.pressed.use = input.pressed.pull = false;
    game.sound.raid(m.watch.alarm && !m.over, 0.8);
  }
  private onStealth(e: StealthEvent): void {
    const { game, ui } = this;
    switch (e.t) {
      case 'planting':
        return game.sound.breech();
      case 'planted':
        ui.say(`설치 완료 — ${BOMB.safe}m 밖에서 ${game.input.touch ? '' : 'E로 '}폭파`, this.clock, 5);
        game.hud.banner('폭탄 설치 완료 · 물러나세요', 'ally');
        return game.sound.captured();
      case 'blown':
        this.boom(e.at, 1.6);
        this.fires.push({ ...e.at, y: 1.5, left: 60, big: 1.7 });
        this.view?.wreck(true);
        ui.say('탄약고 폭파 — 탈출 지점으로', this.clock, 5);
        return game.hud.banner('폭파 성공 · 탈출하세요', 'ally');
      case 'done':
        game.hud.banner('탈출 성공', 'ally');
        this.won = true;
        return this.end.won(this.record());
      case 'fail':
        ui.say(e.why === 'lockdown' ? '탄약고가 봉쇄됐습니다' : '쓰러졌습니다', this.clock, 4);
        return game.sound.lost();
    }
  }
  private hud(m: StealthMission): SpecialHud {
    const { sim } = this.game;
    const { touch } = this.game.input;
    const p = sim.player;
    const d = Math.round(Math.hypot(m.goal.x - p.x, m.goal.z - p.z));
    const [plant, blow, prey] = [m.canPlant(sim), m.canBlow(sim), !m.over && !!m.watch.prey(sim)];
    const key = touch ? '' : 'E ';
    const away = Math.hypot(m.at.x - p.x, m.at.z - p.z);
    return {
      time: this.clock, stage: '은밀 침투', count: m.phase === 'armed' ? `폭발 ${Math.ceil(m.fuse)}초` : m.watch.alarm && m.phase === 'infil' ? `봉쇄 ${Math.ceil(m.lockdown)}초` : `보초 ${m.watch.left}`,
      goal: { infil: `탄약고에 폭탄 설치 — ${d}m`, armed: away < BOMB.safe ? `물러나세요 — ${Math.max(0, Math.ceil(BOMB.safe - away))}m 더` : '폭파하세요', exfil: `탈출 지점으로 — ${d}m`, done: '임무 완료', failed: '임무 실패' }[m.phase],
      ...this.watching(), steps: (['infil', 'armed', 'exfil'] as const).map((k, i) => { const n = { infil: 0, armed: 1, exfil: 2, done: 3, failed: 0 }[m.phase]; return i < n ? 'done' : m.phase === k ? 'on' : ''; }),
      hint: plant ? `${key}누르기 — 폭탄 설치 ${Math.round(m.plant * 100)}%` : prey ? `${key}제압` : blow ? `${key}폭파` : '', progress: plant ? m.plant : undefined,
      goals: m.over ? [] : [{ at: { ...m.goal, y: 1.4 }, label: `${d}m` }], a: m.over ? null : plant ? '설치' : prey ? '제압' : blow ? '폭파' : null,
    };
  }
  draw(): void {
    const m = this.mission!;
    if (m.phase === 'infil' || m.phase === 'armed') this.view?.wreck(false);
    this.view?.update(m, this.game.world.time.value);
    this.ui.update(this.hud(m), this.game.camera);
  }
  override record(): object {
    const m = this.mission!;
    return { sec: r2(m.time), peak: Math.round(m.watch.peak), alarm: m.watch.alarm, takedowns: m.watch.takedowns };
  }
  /** 다음 국면으로: 설치 → 폭파 → 탈출 (자동 검증용) */
  advance(): boolean {
    const m = this.mission;
    if (!this.on || !m || m.over) return false;
    const { sim } = this.game;
    if (m.phase === 'infil') {
      this.put(m.at, -Math.PI / 2);
      m.arm();
    } else if (m.phase === 'armed') {
      this.put(CAMP.start, -Math.PI / 2);
      m.blow(sim);
    } else this.put(CAMP.exit);
    return true;
  }
  complete(): boolean {
    if (!this.on || this.mission!.over) return false;
    while (this.mission!.phase !== 'exfil') this.advance();
    this.put(CAMP.exit);
    this.mission!.step(this.game.sim, 0);
    return true;
  }
  state() {
    const m = this.on ? this.mission : null;
    if (!m) return { state: 'idle' };
    const { player: p } = this.game.sim;
    return { state: m.phase === 'done' ? 'won' : m.phase === 'failed' || !p.alive ? 'lost' : 'playing', phase: m.phase, sec: r2(m.time), hp: Math.max(0, Math.ceil(p.hp)), player: at2(p), alert: this.guard(), plant: r2(m.plant), fuse: r2(m.fuse), lockdown: r2(m.lockdown), bomb: at2(m.at), goal: at2(m.goal), exit: CAMP.exit };
  }
}

/** 이동식 발사대 정찰 · 항공화력 유도 */
export class TelFront extends QuietFront<TelMission, TelView> {
  readonly env = MOON;
  private beepT = 0;
  protected async load(): Promise<TelView> {
    return new (await import('../view/missions/infil')).TelView();
  }
  protected begin(): void {
    const { game } = this;
    game.deploy('launch', 0, (layout) => (this.mission = new TelMission(layout.lamps)), this.env);
    this.enter('tel');
    this.beepT = 0;
    this.ui.say('숲길을 살피며 이동식 발사대를 찾으세요', 0, 6);
    game.hud.banner('정찰 · 이동식 발사대를 찾아라', 'ally');
  }
  protected tick(dt: number): void {
    const { game } = this;
    const m = this.mission!;
    const { input, sim, sound } = game;
    for (const e of m.watch.events.splice(0)) this.alert(e);
    for (const e of m.events.splice(0)) this.onTel(e, m);
    this.burnAll(dt);
    const tail = this.view?.plume;
    if (tail) for (let i = 0; i < 3; i++) this.puff({ x: tail.x, y: Math.max(0.5, tail.y - 4 - i), z: tail.z }, 2.6, false, true, 0, 3);
    if (game.phase !== 'playing') return;
    m.holding = input.held(MG_KEY) && sim.player.alive;
    if (input.pressed.use && sim.player.alive) m.watch.takedown(sim);
    input.pressed.use = input.pressed.pull = false;
    sound.raid(m.watch.alarm && !m.over, 0.8);
    const coming = m.phase === 'inbound' ? 1 - m.eta / TEL.inbound : m.phase === 'drop' ? 1 : m.destroyed ? 0 : null;
    sound.rush(coming && coming > 0.45 ? (coming - 0.45) * 1.6 : null, 0.5);
    if (m.lasing && (this.beepT -= dt) <= 0) {
      this.beepT = 0.55 - m.lock * 0.38;
      sound.ui();
    }
  }
  private onTel(e: TelEvent, m: TelMission): void {
    const { game, ui } = this;
    const { sound, hud } = game;
    switch (e.t) {
      case 'found':
        hud.banner('발사대 발견 · 레이저로 비추세요', 'ally');
        ui.say(game.input.touch ? '레이저 단추를 누른 채 발사대를 겨누세요' : 'E를 누른 채 발사대를 겨누세요', this.clock, 5);
        return sound.captured();
      case 'moving':
        return m.phase === 'search' ? undefined : ui.say(e.on ? '발사대가 움직입니다' : '발사대가 멈췄습니다', this.clock, 2.6);
      case 'lock':
        return sound.order();
      case 'inbound':
        ui.say(`항공기 진입 — ${TEL.inbound}초 동안 비추세요`, this.clock, 5);
        return sound.squelch();
      case 'abort':
        ui.warn(`조준을 놓쳐 항공기가 돌아갑니다 · 남은 출격 ${e.left}`, this.clock, 3);
        return sound.lost();
      case 'drop':
        ui.say('투하 — 엎드리세요', this.clock, 2);
        return sound.dive(game.distPan(m.at.x, 20, m.at.z)[1]);
      case 'hit':
        this.boom(e.at, 1.7);
        this.fires.push({ ...e.at, y: 1.4, left: 60, big: 1.4 });
        ui.say('발사대 격파 — 탈출 지점으로', this.clock, 5);
        return hud.banner('명중 · 발사대 격파', 'ally');
      case 'launch':
        this.boom({ ...e.at, y: 0.2 }, 0.7);
        ui.warn('발사를 막지 못했습니다', this.clock, 4);
        return sound.rocket();
      case 'done':
        hud.banner('탈출 성공', 'ally');
        this.won = true;
        return this.end.won(this.record());
      case 'fail':
        ui.say({ down: '쓰러졌습니다', launch: '발사대가 미사일을 쐈습니다', spent: '남은 출격이 없습니다' }[e.why], this.clock, 4);
        return sound.lost();
    }
  }
  private hud(m: TelMission): SpecialHud {
    const { sim } = this.game;
    const key = this.game.input.touch ? '' : 'E ';
    const p = sim.player;
    const prey = !m.over && !!m.watch.prey(sim);
    const lase = m.phase === 'mark' || m.phase === 'inbound';
    const out = Math.round(Math.hypot(LAUNCH.exit.x - p.x, LAUNCH.exit.z - p.z));
    const d = Math.round(m.dist(sim));
    const why = !m.clear(sim) ? '시야가 가렸습니다' : d >= TEL.range ? '더 다가가세요' : m.off(sim) >= TEL.aim ? '발사대를 겨누세요' : `${key}누르기 — 레이저`;
    return {
      time: this.clock, stage: '정찰 · 화력 유도', count: m.destroyed ? '격파' : `발사 ${mmss(m.countdown)}`,
      goal: { search: '이동식 발사대를 찾으세요', mark: `레이저로 비추세요 — ${d}m`, inbound: `항공기 도착 ${Math.ceil(m.eta)}초 — 계속 비추세요`, drop: '투하', exfil: `탈출 지점으로 — ${out}m`, done: '임무 완료', failed: '임무 실패' }[m.phase],
      ...this.watching(), steps: [0, 1, 2, 3].map((i) => { const n = { search: 0, mark: 1, inbound: 2, drop: 2, exfil: 3, done: 4, failed: 0 }[m.phase]; return i < n ? 'done' : i === n && m.phase !== 'failed' ? 'on' : ''; }),
      hint: lase ? (m.lasing ? `레이저 조준 ${Math.round(m.lock * 100)}%` : why) : prey ? `${key}제압` : '', progress: lase ? m.lock : undefined,
      warn: !m.over && m.erect > 0 && !m.destroyed ? '발사관이 서고 있습니다' : null,
      goals: m.over ? [] : m.phase === 'search' ? TEL_HIDES.map((i) => ({ at: { x: TEL_ROAD[i]![0], y: 2, z: TEL_ROAD[i]![1] }, label: '의심 지점' })) : m.destroyed ? [{ at: { ...LAUNCH.exit, y: 1.4 }, label: `${out}m` }] : [{ at: m.at, label: `${d}m` }],
      a: m.over ? null : lase ? '레이저' : prey ? '제압' : null,
    };
  }
  draw(dt: number): void {
    const { game } = this;
    const m = this.mission!;
    const { x, y, z } = game.camera.position;
    const { yaw, pitch } = game.sim.player;
    this.view?.update(m, { x, y, z, yaw, pitch }, dt, game.world.time.value);
    this.ui.update(this.hud(m), game.camera);
  }
  override record(): object {
    const m = this.mission!;
    return { sec: r2(m.time), left: Math.round(m.countdown), sorties: TEL.sorties - m.sorties, peak: Math.round(m.watch.peak), alarm: m.watch.alarm };
  }
  /** 다음 국면으로: 발견 → 유도 → 명중 → 탈출 (자동 검증용) */
  advance(): boolean {
    const m = this.mission;
    if (!this.on || !m || m.over) return false;
    if (m.phase === 'search') m.phase = 'mark';
    else if (m.phase === 'mark') m.lock = 1;
    else if (m.phase === 'inbound') m.eta = 0;
    else if (m.phase === 'drop') m.eta = 0;
    else this.put(LAUNCH.exit);
    return true;
  }
  complete(): boolean {
    const m = this.mission;
    if (!this.on || !m || m.over) return false;
    if (!m.destroyed) m.strike();
    this.put(LAUNCH.exit);
    m.step(this.game.sim, 0);
    return true;
  }
  state() {
    const m = this.on ? this.mission : null;
    if (!m) return { state: 'idle' };
    const { sim } = this.game;
    const p = sim.player;
    return {
      state: m.phase === 'done' ? 'won' : m.phase === 'failed' || !p.alive ? 'lost' : 'playing', phase: m.phase, sec: r2(m.time), hp: Math.max(0, Math.ceil(p.hp)), player: at2(p), alert: this.guard(),
      tel: { ...at2(m.at), moving: m.moving, erect: r2(m.erect), destroyed: m.destroyed, dist: Math.round(m.dist(sim)), clear: m.clear(sim) }, laser: { on: m.lasing, lock: r2(m.lock) }, eta: m.phase === 'inbound' || m.phase === 'drop' ? r2(m.eta) : null, sorties: m.sorties, countdown: Math.round(m.countdown), exit: LAUNCH.exit,
    };
  }
  /** 발사대가 보이는 자리에 서서 겨눈다 (자동 검증용) */
  aimAt(): boolean {
    const m = this.mission;
    if (!this.on || !m) return false;
    const { sim } = this.game;
    const p = sim.player;
    const eye = sim.eye(p);
    const [dx, dy, dz] = [m.at.x - eye.x, m.at.y - eye.y, m.at.z - eye.z];
    Object.assign(p, { yaw: Math.atan2(-dx, -dz), pitch: Math.atan2(dy, Math.hypot(dx, dz)) });
    Object.assign(this.game.input.state, { yaw: p.yaw, pitch: p.pitch });
    return true;
  }
}
