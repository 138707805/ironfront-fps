import * as THREE from 'three';
import { extra, KNEEL } from '../beach';
import { ENVIRONMENTS, type Environment } from '../core/environment';
import { idleCuas, KIND_NAME, type Layer } from '../core/cuas';
import { AlarmBeat, closeness } from '../core/dronesound';
import { anglesTo } from '../core/flight';
import { AT, HeavyGun, HMG, isAtKind, type AtKind, type HmgEvent } from '../core/trenchguns';
import { Rush } from '../core/trenchrush';
import type { PlayerInput } from '../core/sim';
import { FOE_NAME, FPV, FpvDroner, type FpvEvent } from '../core/fpvdroner';
import { PHYS } from '../core/physics';
import { buzz } from '../core/swarm';
import { GUNNER, REACTION_NAME, runnerAt, SHOOTERS, SPOTS, TANK, type Reaction, type TrenchDrone, type TrenchEvent } from '../core/trench';
import { SHELTER_NAME, SITE_WAVE, type RaidDrone, type RaidEvent, type TrenchDefense } from '../core/trenchcuas';
import type { Pip } from '../core/threat';
import { bunkerAt, BUNKERS, DEPTH, HMG_POSTS, ROOFS, scorchAt } from '../core/trenchmap';
import { isWarPhase, TrenchWar, WAR, WAR_GOAL, WAR_NAME, WAR_PHASES, type WarEvent, type WarPhase } from '../core/trenchwar';
import { clamp, damp, lerp, type Vec3 } from '../core/math';
import { ARTILLERY_KEY, CUAS_KEYS, TRENCH_KEYS } from '../input';
import type { Line, Scene } from '../story';
import { CuasUi } from '../ui/cuas';
import { relabel, SpecialUi, type SpecialHud } from '../ui/missions';
import type { Figure } from '../view/soldiers';
import type { TrenchView } from '../view/missions/trench';
import { at2, r2, visual, SkyMission } from './base';

const { next, rnd } = visual(0x7d0e);

const ENV: Environment = { ...ENVIRONMENTS.overcast, label: '흐린 전선', rain: 0, fog: 0.0052, lowFog: 0.004, mist: 0.4 };
const SAY: Record<Reaction, { line: string; shout: string }> = {
  flee: { line: '① 대피 — 병사들이 엄폐호로 뜁니다', shout: '드론이다! 뛰어!' },
  rifle: { line: '② 소총 요격 — 드론을 겨눠 쏩니다', shout: '저기! 쏴서 떨어뜨려!' },
  jammer: { line: '③ 전파총 — 드론의 제어를 끊습니다', shout: '전파총 켠다!' },
  tank: { line: '④ 전차 피폭 — 들판의 전차를 보세요', shout: '전차 위에 드론!' },
};
/** 드론이 다가올 때의 무전. 세로 화면에서 한 줄에 드는 길이(24자)를 넘기지 않는다. */
const RADIO = {
  early: [['까치', '조기경보! 드론이 참호 쪽으로 온다!'], ['부엉이', '레이더에 접촉! 머리 위를 살펴!'], ['까치', '프로펠러 소리다. 덮개 가까이 붙어!']],
  enter: [['해머', '참호 안으로 들어온다!'], ['까치', '입구에서 막아!'], ['해머', '모서리를 돌아온다! 등 뒤를 봐!']],
  fiber: [['부엉이', '유선 드론이다! 재머 말고 쏴서 떨궈!']],
  site: [['부엉이', '「고요」 가동. 무선 드론은 길을 잃는다.']],
} as const satisfies Record<string, readonly Line[]>;
/** 국면마다의 첫 무전과, 싸움의 고비마다의 한마디 */
const ORDERS: Record<WarPhase, readonly Line[]> = {
  barrage: [['까치', '적 포격이다! 덮개나 대피굴로 뛰어!']],
  armor: [['부엉이', '전차가 온다! 대전차 무기를 들어!']],
  infiltrate: [['해머', '적 보병이 참호로 들어왔다! 모퉁이를 겨눠!']],
  swarm: [['까치', '드론 떼다! 산탄총과 그물을 들어!']],
  clear: [['해머', '마지막 총공세다. 한 발도 물러서지 마!']],
};
/** 국면마다 쓸 도구. 터치 화면에서는 글쇠 대신 단추 이름을 말한다. */
const HINT: Record<WarPhase, readonly [pc: string, touch: string]> = {
  barrage: ['Q 대피 → 포격이 멎으면 E 기관총', '「대피」 → 포격이 멎으면 「기관총」'],
  armor: ['F 대전차로 옆과 궤도를 · H 두 번 포격 · V 드론 · Space 기폭', '「대전차」로 옆과 궤도를 · 「포격」 두 번'],
  infiltrate: ['모퉁이를 겨누고 기다리세요 · C 숙이기 · G 수류탄', '모퉁이를 겨누세요 · 「엄폐」로 숙이기'],
  swarm: ['4 산탄총 · 3 그물 · T 요격기 · K 방어포', '「산탄」 · 「그물」 · 「요격기」 · 「방어포」'],
  clear: ['E 기관총으로 돌격을 · F 대전차로 전차를', '「기관총」으로 돌격을 · 「대전차」로 전차를'],
};
const FIELD = {
  lifted: [['해머', '포격이 멎었다! 기관총으로 뛰어!'], ['까치', '놈들이 온다! 기관총부터 잡아!']],
  rush: [['부엉이', '돌격이다! 철조망에서 끊어!'], ['해머', '다음 물결이다! 탄띠 확인해!']],
  leap: [['해머', '참호로 뛰어들었다! 몰아내!'], ['까치', '안으로 들어왔다! 등 뒤 조심!']],
  held: [['까치', '돌격이 꺾였다! 잘 버텼다!']],
  call: [['부엉이', '포대 수신. 좌표 확인, 곧 떨어진다.'], ['부엉이', '사격 임무 접수. 머리 숙여!']],
  down: [['해머', '전차 격파! 다음을 찾아!'], ['까치', '한 대 잡았다. 포탑이 멎었어.']],
  breach: [['해머', '전차가 참호 앞까지 왔다! 당장 막아!']],
  second: [['해머', '뒤 조가 들어온다! 반대쪽 모퉁이도 봐!']],
  rest: [['까치', '잠깐 멎었다. 탄부터 챙겨.'], ['부엉이', '보급이다. 드론 둘, 포격 한 번 더.']],
} as const satisfies Record<string, readonly Line[]>;
const DOWNED: Record<Layer, string> = { jam: '신호 끊김 — 추락', net: '그물에 걸렸습니다', shotgun: '산탄총 명중', interceptor: '「송곳」 요격', guns: '총포 명중' };
/** 손에 든 것. 소총 대신 화면에 선다. 앞의 셋은 잠깐 들었다 놓는다. */
export type Tool = Gadget | AtKind | 'hmg';
type Gadget = 'jammer' | 'shotgun' | 'netgun';
const HOLD: Record<Gadget, number> = { jammer: 0.25, shotgun: 0.9, netgun: 1 };
const muzzle = new THREE.Vector3();

/** 현대 참호전: 포격과 전차, 침투 보병, 드론 떼를 차례로 막아 참호선을 지킨다 */
export class TrenchFront extends SkyMission<TrenchView> {
  readonly env = ENV;
  private mission: TrenchWar | null = null;
  private readonly ui = new SpecialUi();
  private readonly net = new CuasUi();
  private figures: Figure[] = [];
  private smoke = 0;
  private stung = 0;
  private foes: Figure[] = [];
  /** 돌격해 오는 적의 몸. 규칙의 번호로 찾는다. */
  private readonly chargers = new Map<number, Figure>();
  /** 드론의 눈으로 보는 동안 참호에 둔 몸의 시선 */
  body = { yaw: 0, pitch: 0 };
  private readonly eye = { roll: 0, fov: 84 };
  private sent = { yaw: 0, pitch: 0 };
  private flying = false;
  private tool: Gadget | null = null;
  private toolT = 0;
  private kick = 0;
  private immuneT = 0;
  private readonly beat = new AlarmBeat();
  private fogT = 0;
  /** 자동 검증이 재머 건을 켜 둘 때 */
  private held = false;
  /** 포격을 부르려 겨누는 중인 시간. 0이면 겨누지 않는다. */
  private plotting = 0;
  private whistled = 0;
  private snapped = 0;
  private unlabel: (() => void) | null = null;
  /** 자동 검증이 기관총의 방아쇠를 당겨 둘 때 */
  private gunned = false;
  private yelled = 0;

  get clock(): number {
    return this.mission ? this.mission.time + this.mission.outro : 0;
  }
  /** 두 발로 뛰므로 보병 전장이 그대로 돈다 */
  override get manned(): boolean {
    return false;
  }
  scene(): Scene | null {
    return null;
  }
  /** 화면에 세울 단역: 참호 너머의 적 보병, 그리고 장면을 틀었을 때만 뛰는 둘과 사수 둘, 전파총 병사 */
  get cast(): Figure[] {
    const m = this.mission;
    if (!this.on || !m) return [];
    const [a, b, c, d, gunner] = this.figures;
    const played = (k: Reaction, list: readonly (Figure | undefined)[]): Figure[] => (m.scenes.has(k) ? list.filter((f) => !!f) : []);
    return [...played('flee', [a, b]), ...played('rifle', [c, d]), ...played('jammer', [gunner]), ...this.foes, ...this.chargers.values()];
  }
  /** 공격 드론의 눈으로 보는 중인지 */
  get piloting(): boolean {
    return this.on && this.flying;
  }
  /** 소총 대신 다른 장비를 든 중인지 */
  get holding(): Tool | null {
    const m = this.live;
    if (!m || this.flying) return null;
    return this.toolT > 0 ? this.tool : m.hmg.mounted ? 'hmg' : m.at.weapon;
  }
  protected async load(): Promise<TrenchView> {
    return new (await import('../view/missions/trench')).TrenchView();
  }
  protected begin(): void {
    const { game } = this;
    game.deploy('trench', 0, () => (this.mission = new TrenchWar(Date.now() % 1e6)), this.env);
    this.mission!.setup(game.sim);
    this.dress('special');
    document.body.dataset.sub = 'trench';
    game.placePlayer();
    this.figures = [...[0, 1].map((i) => extra(900 + i, 'ally', runnerAt(i, 0), PHYS.height)), ...SHOOTERS.map((p, i) => extra(910 + i, 'ally', p, PHYS.height)), extra(920, 'ally', GUNNER, PHYS.height)];
    for (const f of this.figures) f.yaw = 0;
    this.foes = this.mission!.fpv.foes.filter((f) => f.kind === 'squad').map((f) => ({ ...extra(930 + f.id, 'enemy', f, f.id % 2 ? KNEEL : PHYS.height), yaw: Math.PI }));
    this.stung = this.toolT = this.immuneT = this.fogT = this.kick = this.plotting = this.whistled = this.snapped = this.yelled = 0;
    this.chargers.clear();
    game.fx.scorch = scorchAt;
    this.unlabel ??= relabel({ 't-adshotgun': '산탄', 't-netgun': '그물', 't-slide': '엄폐' });
    this.flying = this.held = this.gunned = false;
    this.ui.reset();
    this.ui.say('참호선을 지키세요 · 포격이 멎으면 기관총으로', 0, 6);
    game.input.lock();
    game.hud.banner('참호 공방전', 'ally');
  }
  override close(): void {
    if (this.on) {
      delete document.body.dataset.sub;
      this.net.close();
      this.game.fx.scorch = null;
      this.flying = false;
      this.mission?.rifle();
      this.game.sim.unarmed = false;
      this.game.hud.gear = null;
      this.unlabel?.();
      this.unlabel = null;
    }
    super.close();
  }

  protected tick(dt: number): void {
    const { game } = this;
    const m = this.mission!;
    this.toolT = Math.max(0, this.toolT - dt);
    this.kick = Math.max(0, this.kick - dt * 5);
    if (game.phase === 'playing' && !m.over && game.sim.player.alive) this.arm(m);
    else m.trigger = false;
    this.plotting = Math.max(0, this.plotting - dt);
    this.whistled = Math.max(0, this.whistled - dt);
    this.snapped = Math.max(0, this.snapped - dt);
    this.yelled = Math.max(0, this.yelled - dt);
    this.pilot(m, dt);
    this.swivel(m, dt);
    for (const e of m.news.splice(0)) this.onWar(e, m);
    for (const e of m.events.splice(0)) this.onTrench(e, m);
    for (const e of m.out.splice(0)) this.onRaid(e, m);
    for (const e of m.fpv.events.splice(0)) this.onDrone(e, m);
    this.pose(m);
    this.burnTank(m, dt);
    this.trails(m, dt);
    if (game.phase !== 'playing') return;
    this.hum(m);
    const { position: ear } = game.camera;
    const near = m.active.length ? m.active.reduce((a, b) => (Math.hypot(a.x - ear.x, a.z - ear.z) < Math.hypot(b.x - ear.x, b.z - ear.z) ? a : b)) : null;
    // 네 날개 드론 하나도 머리 위에서는 크게 들린다
    game.sound.buzz(near ? Math.min(1, buzz(m.active, ear) * 3.2) * (m.cover === 'roof' ? 0.5 : 1) : 0, near ? game.distPan(near.x, near.y, near.z)[1] : 0);
    const roll = m.armor.reduce((k, t) => Math.max(k, 1 - Math.hypot(t.foe.x - ear.x, t.foe.z - ear.z) / 62), 0);
    game.sound.engine(roll > 0 ? 0.55 : null, roll);
  }
  /** 다가오는 드론의 프로펠러와 경보 */
  private hum(m: TrenchDefense): void {
    const { sound, camera, sim } = this.game;
    const p = sim.player;
    const { position: c } = camera;
    const d = m.hot.length ? m.hot.reduce((a, b) => (Math.hypot(a.x - c.x, a.y - c.y, a.z - c.z) < Math.hypot(b.x - c.x, b.y - c.y, b.z - c.z) ? a : b)) : null;
    sound.fpvProp(d ? closeness(Math.hypot(d.x - c.x, d.y - c.y, d.z - c.z)) : null, d ? this.game.distPan(d.x, d.y, d.z)[1] : 0);
    const [near] = m.over ? [] : m.incoming(p);
    const beep = this.beat.at(m.time, near && p.alive ? near.eta : null);
    if (beep !== null) sound.droneAlarm(beep);
    if (near && near.eta < 2 && !this.flying) this.jolt(0.12 + 0.2 * (1 - near.eta / 2));
    sound.fpvMotor(m.fpv.flying ? m.fpv.speed / FPV.boost : null);
  }

  /* ---------- 장비 ---------- */
  private take(tool: Gadget): void {
    this.tool = tool;
    this.toolT = HOLD[tool];
  }
  /** 글쇠와 단추를 장비로 옮긴다 */
  private arm(m: TrenchWar): void {
    const { input } = this.game;
    const { taps, state } = input;
    const tap = (k: keyof typeof CUAS_KEYS): boolean => taps.has(CUAS_KEYS[k]);
    // 3과 4는 여기서 무기 칸이 아니라 넷건과 산탄총이다
    if (tap('netgun') || tap('shotgun')) state.weapon = -1;
    if (tap('drone') && !this.flying) this.launch();
    if (this.flying) {
      m.trigger = false;
      if (tap('detonate')) m.fpv.detonate();
      return;
    }
    m.trigger = input.held(CUAS_KEYS.jammer) || this.held;
    if (m.trigger && m.cuas.gun.battery > 0) this.take('jammer');
    if (tap('shotgun')) this.shotgun();
    if (tap('netgun')) this.netgun();
    if (tap('interceptor')) this.interceptor();
    if (tap('cdef')) this.cdef();
    // 장전 단추는 글쇠를 거치지 않고 온다
    if (taps.has('KeyR') || state.reload) m.cuas.fillShotgun();
    if (taps.has(ARTILLERY_KEY)) this.artillery();
    if (taps.has(TRENCH_KEYS.hmg)) m.hmg.mounted ? m.hmg.leave() : this.goto('hmg');
    if (taps.has(TRENCH_KEYS.shelter)) this.goto('shelter');
    if (taps.has(TRENCH_KEYS.at)) m.takeAt();
  }
  /** 가장 가까운 기관총이나 덮개로 달려간다 */
  private goto(to: 'hmg' | 'shelter'): void {
    const m = this.mission!;
    if (!m.goto(this.game.sim, to) || m.hmg.mounted) return;
    this.ui.say(to === 'hmg' ? '기관총으로 달립니다 · 움직이면 멈춥니다' : '대피합니다 · 움직이면 멈춥니다', m.time, 1.8);
  }
  /** 보병 전장에 넘길 조작. 총을 잡았거나 달려가는 중이면 규칙이 고쳐 적는다. */
  hands(s: PlayerInput): PlayerInput {
    const m = this.live;
    if (!m) return s;
    const out = m.hands(this.game.sim, { ...s, fire: s.fire || (this.gunned && m.hmg.mounted) });
    // 베껴 넘겼으므로 한 번만 쓰고 버리는 것은 여기서 지운다
    Object.assign(s, { jump: false, slide: false, reload: false, grenade: false, smoke: false, throw: false, weapon: -1 });
    return out;
  }
  /** 총을 잡고 있으면 돌릴 수 있는 만큼만 본다. 잡는 순간에는 들판 쪽으로 부드럽게 돌아선다. */
  private swivel(m: TrenchWar, dt: number): void {
    if (!m.hmg.mounted || this.flying) return;
    const { state: s } = this.game.input;
    const to = HeavyGun.clampAim(s.yaw, s.pitch);
    const k = damp(16, dt);
    s.yaw += (to.yaw - s.yaw) * k;
    s.pitch += (to.pitch - s.pitch) * k;
  }
  shotgun(): boolean {
    const m = this.mission!;
    const ok = m.cuas.fireShotgun(m.aimOf(this.game.sim), m.raid, m.hides);
    if (ok) {
      this.take('shotgun');
      this.kick = 1;
    } else if (m.cuas.shotgun.reload > 0) this.ui.say('산탄총 장전 중', m.time, 1.2);
    return ok;
  }
  netgun(): boolean {
    const m = this.mission!;
    const ok = m.cuas.fireNet(m.aimOf(this.game.sim));
    if (ok) {
      this.take('netgun');
      this.kick = 0.8;
    } else if (!m.cuas.netgun.charges) this.ui.say('그물이 떨어졌습니다', m.time, 1.4);
    return ok;
  }
  interceptor(): boolean {
    const m = this.mission!;
    const p = this.game.sim.player;
    const ok = m.cuas.launch({ x: p.x, y: p.y + 1.7, z: p.z }, m.raid);
    if (!ok) this.ui.say(m.cuas.interceptors.left ? '쫓을 드론이 없습니다' : '「송곳」을 모두 썼습니다', m.time, 1.4);
    return ok;
  }
  cdef(on?: boolean): boolean {
    const m = this.mission!;
    const ok = m.cuas.cdef.toggle(on);
    this.ui.say(ok ? '방어포 「문지기」 가동' : m.cuas.cdef.ammo ? '방어포 정지' : '방어포 탄약 없음', m.time, 1.6);
    this.game.sound.squelch();
    return ok;
  }

  /** 포격: 처음 누르면 자리를 겨누고, 다시 누르면 부른다 */
  artillery(): boolean {
    const m = this.mission!;
    const { battery: b } = m;
    if (b.called || b.cooldown > 0 || !b.left) {
      this.ui.say(!b.left && !b.called ? '포격 요청을 모두 썼습니다' : b.called ? '포격이 떨어지는 중입니다' : `포대 재장전 · ${Math.ceil(b.cooldown)}초`, m.time, 1.6);
      return false;
    }
    if (!this.plotting) {
      this.plotting = 12;
      return true;
    }
    this.plotting = 0;
    return this.strike();
  }
  private aimed(m: TrenchWar) {
    const { sim, input } = this.game;
    return m.plot(sim.eye(sim.player), input.state.yaw, input.state.pitch);
  }
  /** 겨눈 자리에, 또는 받은 자리에 포격을 부른다 */
  strike(at?: { x: number; z: number }): boolean {
    const m = this.live;
    if (!m || m.over) return false;
    return m.call(this.game.sim.eye(this.game.sim.player), at ? { ...at, y: DEPTH } : this.aimed(m).at) === 'ok';
  }

  /* ---------- 공격 드론 ---------- */
  launch(): boolean {
    const m = this.mission;
    const { sim, input } = this.game;
    if (!this.on || !m || m.over || !sim.player.alive) return false;
    const p = sim.player;
    if (!m.fpv.launch({ x: p.x, y: p.y + 1.5, z: p.z }, p.yaw)) {
      this.ui.say(m.fpv.cooldown > 0 ? `드론 준비 중 · ${Math.ceil(m.fpv.cooldown)}초` : '공격 드론을 모두 썼습니다', m.time, 1.6);
      return false;
    }
    const { state: s } = input;
    // 조종기를 잡으려면 총부터 놓는다
    m.rifle();
    this.body = { yaw: s.yaw, pitch: s.pitch };
    input.setAds(false);
    s.fire = false;
    this.sent = { yaw: (s.yaw = m.fpv.yaw), pitch: (s.pitch = m.fpv.pitch) };
    Object.assign(this.eye, { roll: 0, fov: 84 });
    this.flying = true;
    this.toolT = this.plotting = 0;
    this.dress('special', 'fpv');
    return true;
  }
  detonate(): boolean {
    return !!this.mission && this.mission.fpv.detonate() !== null;
  }
  /** 손의 움직임을 드론에 넘기고, 드론이 사라지면 몸으로 돌아온다 */
  private pilot(m: TrenchDefense, dt: number): void {
    const { input, sim } = this.game;
    const { state: s } = input;
    const q = m.fpv;
    if (this.flying && q.flying) {
      q.yaw += s.yaw - this.sent.yaw;
      q.pitch = clamp(q.pitch + s.pitch - this.sent.pitch, -1.45, 1.45);
    }
    q.step(dt, this.flying ? { mx: s.mx, mz: s.mz, sprint: s.sprint } : { mx: 0, mz: 0, sprint: false }, sim.solids);
    if (!this.flying) return;
    this.sent = { yaw: (s.yaw = q.yaw), pitch: (s.pitch = q.pitch) };
    // 드론을 모는 동안 누른 것이 돌아온 뒤에 한꺼번에 나가지 않게 한다
    Object.assign(s, { jump: false, slide: false, throw: false, smoke: false, grenade: false, weapon: -1, reload: false });
    if (q.watching && sim.player.alive && !m.over) return;
    this.flying = false;
    Object.assign(s, this.body);
    this.dress('special');
  }
  private onDrone(e: FpvEvent, m: TrenchWar): void {
    const { game, ui } = this;
    const { fx, sound } = game;
    switch (e.t) {
      case 'launch':
        ui.say('드론 이륙 · 전차는 3m 안에서 기폭', m.time, 3.4);
        return sound.interceptorUp();
      case 'weak':
        ui.say('신호 약함 — 자동 귀환', m.time, 2.4);
        return sound.squelch();
      case 'shot': {
        const [d, pan] = game.distPan(e.from.x, e.from.y, e.from.z);
        fx.muzzle(muzzle.set(e.from.x, e.from.y, e.from.z), 0.6, 10);
        fx.tracerLine(muzzle, e.to, 0xff8a5a);
        const f = this.foes.find((q) => Math.abs(q.x - e.from.x) < 0.01);
        if (f) f.shotAt = this.clock;
        return sound.gun('rifle', d, pan);
      }
      case 'hit':
        this.jolt(0.5);
        this.sparks(e.at, 7);
        return sound.clang(1, 0);
      case 'down':
        ui.say(e.why === 'signal' ? '신호가 끊겼습니다' : e.why === 'wall' ? '드론이 부딪혔습니다' : '드론이 맞았습니다', m.time, 2.4);
        this.sparks(e.at, 12);
        this.jolt(0.8);
        return sound.droneDown(2, 0);
      case 'boom':
        this.burst(e.at, 1.5);
        sound.droneBlast(game.distPan(e.at.x, e.at.y, e.at.z)[0] * 0.4, 0);
        m.rush.blast(e.at, WAR.bang.drone.r, WAR.bang.drone.n, m.time);
        ui.say(e.kills ? `기폭 — 적 ${e.kills} 제압` : '기폭 — 빗나갔습니다', m.time, 2.6);
        if (e.kills) sound.kill(true);
        return;
      case 'crash':
        this.burst(e.at, 0.9);
        return sound.droneBlast(...game.distPan(e.at.x, e.at.y, e.at.z));
      case 'kill': {
        const f = this.foes.find((q) => Math.abs(q.x - e.foe.x) < 0.01 && Math.abs(q.z - e.foe.z) < 0.01);
        if (f) Object.assign(f, { alive: false, diedAt: this.clock });
        else {
          this.blast({ x: e.foe.x, y: e.foe.y + 1, z: e.foe.z }, e.foe.kind === 'tank' ? 2 : 1.3);
          fx.debris(e.foe.x, e.foe.y + 0.6, e.foe.z, 0, 1, 0, 0x6d5c42, 18, 0.3, 11, 2.6, DEPTH, [1, 0.5, 1.6]);
        }
        return;
      }
      case 'ready':
        ui.say('공격 드론 준비 완료', m.time, 1.8);
        return sound.squelch();
    }
  }
  /** 드론 폭발: 섬광과 불꽃, 검은 연기, 파편, 흙먼지 */
  private burst(at: Vec3, k: number): void {
    const { fx } = this.game;
    fx.explosion(at.x, Math.max(at.y, 0.1), at.z, at.y - scorchAt(at.x, at.y, at.z).y < 1.2, k > 1.2, k);
    fx.debris(at.x, at.y, at.z, 0, 0.6, 0, 0x2d3236, 12, 0.16, 9, 1.8, 0, [1, 0.3, 2]);
    for (let i = 0; i < 5; i++) this.puff({ x: at.x + rnd(0.7), y: at.y + 0.3 + rnd(0.3), z: at.z + rnd(0.7) }, 1.1 * k, true, i < 2, 0, 2.2);
  }

  /* ---------- 다가오는 드론 ---------- */
  private onRaid(e: RaidEvent, m: TrenchDefense): void {
    const { game, ui } = this;
    const { fx, sound, hud } = game;
    const pan = (p: Vec3): [number, number] => game.distPan(p.x, p.y, p.z);
    switch (e.t) {
      case 'wave':
        hud.banner(`드론 ${e.no}/${WAR.swarm.waves}파 · 무선 ${e.wireless}${e.fiber ? ` · 유선 ${e.fiber}` : ''}`, 'enemy');
        // 거점 재머는 규칙의 파도 번호로 켜진다. 화면의 번호와 하나 어긋난다.
        if (m.wave === SITE_WAVE) this.chat(RADIO.site);
        return;
      case 'early':
        ui.say(`조기경보 · ${KIND_NAME[e.kind]} 드론 ${Math.round(e.sec)}초`, m.time, 2.6);
        this.chat(e.kind === 'fiber' ? RADIO.fiber : RADIO.early);
        return sound.acousticAlert(this.panOf(e.id));
      case 'ping':
        return sound.radarPing(e.kind === 'fiber');
      case 'enter':
        this.chat(RADIO.enter);
        ui.warn('참호 안으로 들어온다!', m.time, 2);
        return sound.alarm();
      case 'corner':
        return sound.radarPing(false);
      case 'alarm':
        return sound.alarm();
      case 'lose':
        return ui.say('드론이 표적을 놓쳤습니다 — 움직이지 마세요', m.time, 2.2);
      case 'snag':
        ui.say('입구 그물이 막았습니다 · 그물 파손', m.time, 2.4);
        return sound.netCatch(...pan(e.at));
      case 'cage':
        ui.say(e.held ? '전차 철망이 드론을 막았습니다' : `전차 피격 · 장갑 ${Math.round(e.hp)}%`, m.time, 2.6);
        this.sparks(e.at, 14);
        return sound.clang(...pan(e.at));
      case 'boom': {
        const [d, side] = pan(e.at);
        this.burst(e.at, 1);
        this.jolt(Math.min(1, 9 / (d + 4)));
        return sound.droneBlast(d, side);
      }
      case 'hurt':
        ui.warn(e.where === 'roof' ? '덮개가 막았습니다' : e.where === 'net' ? '그물이 받아 냈습니다' : `드론 명중 — ${SHELTER_NAME[e.where]}`, m.time, 1.8);
        return e.where === 'roof' ? undefined : ui.hurt();
      case 'kill':
        ui.say(`격추! ${DOWNED[e.by]}`, m.time, 2);
        sound.kill(true);
        this.sparks(e.at, 10);
        for (let i = 0; i < 4; i++) this.puff(e.at, 0.8, true, i < 2);
        fx.debris(e.at.x, e.at.y, e.at.z, 0, 0.4, 0, 0x2d3236, 7, 0.14, 7, 1.6, 0, [1, 0.3, 2]);
        return sound.droneDown(...pan(e.at));
      case 'land':
        this.sparks(e.at, 6);
        for (let i = 0; i < 3; i++) this.puff(e.at, 0.9, i < 2, false);
        return sound.clang(...pan(e.at));
      case 'cut':
        return undefined;
      case 'immune':
        this.immuneT = m.time + 3;
        return ui.warn('재밍 무효 — 광섬유 유선', m.time, 2.2);
      case 'site':
        return e.on ? ui.say('거점 재머 방사 중', m.time, 1.8) : undefined;
      case 'scatter': {
        const { from, dir } = e;
        muzzle.set(from.x + dir.x * 0.8, from.y + dir.y * 0.8 - 0.1, from.z + dir.z * 0.8);
        fx.muzzle(muzzle, 1.1, 16);
        for (let i = 0; i < 8; i++) fx.tracerLine(muzzle, { x: from.x + dir.x * 22 + rnd(2.4), y: from.y + dir.y * 22 + rnd(2.4), z: from.z + dir.z * 22 + rnd(2.4) }, 0xffd58a);
        this.jolt(0.25);
        return sound.scatter();
      }
      case 'netshot':
        return sound.netShot();
      case 'netcatch':
        return sound.netCatch(...pan(e.at));
      case 'intercept':
        ui.say('「송곳」 출격', m.time, 1.6);
        return sound.interceptorUp();
      case 'ram':
        this.burst(e.at, 0.7);
        return sound.droneBlast(...pan(e.at));
      case 'cdef':
        fx.muzzle(muzzle.set(e.from.x, e.from.y, e.from.z), 0.7, 10);
        fx.tracerLine(muzzle, e.to, 0xffe08a);
        return sound.cdefBurst(...pan(e.from));
      case 'hot':
        return ui.say('방어포 과열 — 잠시 식힙니다', m.time, 1.8);
      case 'spark':
        return this.sparks(e.at, 5);
      case 'reload':
        return undefined;
    }
  }
  private panOf(id: number): number {
    const d = this.mission!.raid.find((q) => q.id === id);
    return d ? this.game.distPan(d.x, d.y, d.z)[1] : 0;
  }
  /** 떨어지는 드론의 연기, 비틀거리는 드론의 불꽃, 부서진 진지의 연기 */
  private trails(m: TrenchDefense, dt: number): void {
    if ((this.fogT -= dt) > 0) return;
    this.fogT = 0.05;
    for (const d of m.raid) if (!d.hot) this.puff(d, 0.45, true, d.mode === 'fall' || d.mode === 'lost', 0, 1.1);
    const q = m.fpv;
    if (q.state === 'crash') this.puff(q.at, 0.5, true, true, 0, 1.2);
    for (const f of q.foes) if (f.hp <= 0 && f.kind !== 'squad' && next() < 0.35) this.puff({ x: f.x, y: f.y + 1, z: f.z }, 1.7, true, next() < 0.3, 0, 4);
    if (m.tank.hp <= 0 && next() < 0.4) this.puff({ x: -42, y: DEPTH + 1.8, z: 17 }, 1.6, true, false, 0, 4);
  }
  private drone(role: Reaction): TrenchDrone | null {
    return this.mission!.drones.find((d) => d.role === role && d.mode !== 'gone') ?? null;
  }
  /** 단역의 몸짓을 규칙의 시계에 맞춘다 */
  private pose(m: TrenchWar): void {
    const gone = new Set(this.chargers.keys());
    for (const c of m.rush.men) {
      gone.delete(c.id);
      let f = this.chargers.get(c.id);
      if (!f) this.chargers.set(c.id, (f = extra(1000 + c.id, 'enemy', c, PHYS.height)));
      const tall = Rush.height(c);
      // 엎드린 자세가 따로 없어 무릎 꿇은 몸을 그만큼 땅에 붙인다
      Object.assign(f, { x: c.x, y: c.y - (c.mode === 'down' ? KNEEL - tall : 0), z: c.z, yaw: c.yaw, height: tall < 1.6 ? KNEEL : PHYS.height, alive: c.hp > 0, diedAt: c.diedAt, hurtAt: c.hurtAt, ads: this.clock - f.shotAt < 1 ? 1 : 0 });
    }
    for (const id of gone) this.chargers.delete(id);
    const [a, b, s1, s2, gunner] = this.figures as [Figure, Figure, Figure, Figure, Figure];
    const flee = m.scenes.get('flee')?.t ?? 0;
    for (const [i, f] of [a, b].entries()) {
      const r = runnerAt(i, flee);
      const done = flee > 1 && !r.moving;
      Object.assign(f, { x: r.x, y: r.y, z: r.z, yaw: done ? 0.4 + i : r.moving ? r.yaw : 0, height: done ? KNEEL : PHYS.height });
    }
    const aim = (f: Figure, d: TrenchDrone | null, idle: number): void => {
      if (d) Object.assign(f, anglesTo({ x: f.x, y: f.y + 1.45, z: f.z }, d), { ads: 1 });
      else Object.assign(f, { yaw: idle, pitch: 0.12, ads: 0 });
    };
    const target = this.drone('rifle');
    aim(s1, target, 0.2);
    aim(s2, target, -0.3);
    aim(gunner, this.drone('jammer'), -0.1);
    for (const f of this.foes) {
      const q = m.fpv.foes.find((o) => Math.abs(o.x - f.x) < 0.01 && Math.abs(o.z - f.z) < 0.01);
      if (q && f.alive) Object.assign(f, { yaw: q.yaw, ads: q.shotAt > 0 && this.clock - f.shotAt < 1.5 ? 1 : 0, pitch: q.shotAt > 0 ? 0.25 : 0 });
    }
  }
  private burnTank(m: TrenchDefense, dt: number): void {
    if (m.burning < 0 || (this.smoke -= dt) > 0) return;
    this.smoke = 0.05;
    const at = { x: TANK.to, y: DEPTH + 1.8, z: TANK.z };
    const hot = m.cooked < 0 || m.cooked < 9;
    if (next() < 0.8) this.puff({ x: at.x + rnd(0.7), y: at.y, z: at.z + rnd(0.7) }, m.cooked > 0 ? 2.6 : 1.5, true, hot, 0, 4);
    // 해치에서 뿜는 불기둥: 유폭 직전부터 몇 초
    if (m.cooked > -0.8 && m.cooked < 2.4) for (let i = 0; i < 3; i++) this.game.fx.emit({ x: at.x + rnd(0.3), y: at.y + 0.3, z: at.z + rnd(0.3), vx: rnd(1.4), vy: 9 + next() * 7, vz: rnd(1.4), life: 0.45, size: 1.4, grow: 1.6, color: i ? 0xff8a2c : 0xffe08a, add: 1 });
  }

  /* ---------- 포병과 전차, 침투 보병 ---------- */
  private onWar(e: WarEvent, m: TrenchWar): void {
    const { game, ui } = this;
    const { fx, sound, hud } = game;
    const p = game.sim.player;
    const pan = (q: Vec3): [number, number] => game.distPan(q.x, q.y, q.z);
    switch (e.t) {
      case 'rest':
        this.chat(FIELD.rest);
        return ui.say(`숨 고르기 · 다음 「${WAR_NAME[e.phase]}」`, m.time, 3.6);
      case 'phase':
        hud.banner(`${e.no}/5 ${WAR_NAME[e.phase]}`, 'enemy');
        ui.say(HINT[e.phase][document.body.classList.contains('touch') ? 1 : 0], m.time, 5);
        this.chat(ORDERS[e.phase]);
        return sound.farAlert();
      case 'cleared':
        return ui.say(`「${WAR_NAME[e.what]}」 막아 냈습니다`, m.time, 2.6);
      case 'whistle': {
        const [d, side] = pan(e.at);
        if (e.foe && Math.hypot(e.at.x - p.x, e.at.z - p.z) < 11 && m.shelter(p) !== 'roof') ui.warn(`포탄 낙하 ${e.sec.toFixed(1)}초 — 덮개로!`, m.time, 1.2);
        if (d > 34 || this.whistled > 0) return;
        this.whistled = 0.28;
        return sound.whistle(e.sec, d, side);
      }
      case 'shell': {
        const [d, side] = pan(e.at);
        fx.explosion(e.at.x, Math.max(e.at.y, 0.1), e.at.z, true, d < 30, 1.25);
        fx.debris(e.at.x, e.at.y + 0.3, e.at.z, 0, 1, 0, 0x5b4a33, 10, 0.24, 12, 2.2, e.deep ? 0 : DEPTH, [1, 0.6, 1.3]);
        for (let i = 0; i < 4; i++) this.puff({ x: e.at.x + rnd(1.4), y: e.at.y + 0.6 + i * 0.5, z: e.at.z + rnd(1.4) }, 1.7, i % 2 === 0, i === 0, 0, 3);
        this.jolt(Math.min(0.9, 6.5 / (d + 5)));
        return sound.impact(d, side, e.deep);
      }
      case 'struck':
        if (m.time < this.stung) return;
        this.stung = m.time + 0.4;
        if (e.where === 'roof') return ui.warn('덮개가 막았습니다', m.time, 1.2);
        ui.warn(e.by === 'tank' ? '전차 포탄 — 숙이세요' : e.where === 'open' ? '포격 직격 — 노출됐습니다' : '포탄 파편 — 덮개 밑으로', m.time, 1.6);
        return ui.hurt();
      case 'call':
        this.chat(FIELD.call);
        ui.say(`포격 요청 · 방위 ${String(Math.round(e.bearing)).padStart(3, '0')}° · ${Math.round(e.dist)}m`, m.time, 2.4);
        return sound.squelch();
      case 'count':
        ui.say(`포격 낙하 ${e.n}초 전`, m.time, 1);
        return sound.countTick(e.n === 1);
      case 'salvo':
        ui.say('포격 낙하!', m.time, 1.6);
        return sound.battery(WAR.call.shells);
      case 'armor':
        ui.warn(`적 전차 ${e.n}대 접근`, m.time, 2.6);
        return sound.farAlert();
      case 'sight':
        return Math.hypot(e.at.x - p.x, e.at.z - p.z) < 60 && m.shelter(p) !== 'roof' ? ui.warn('전차가 겨눈다 — 숙이세요', m.time, 1.3) : undefined;
      case 'cannon': {
        fx.muzzle(muzzle.set(e.from.x, e.from.y, e.from.z), 2.4, 20);
        fx.tracerLine(muzzle, e.to, e.foe ? 0xff9a5a : 0xffe9b0);
        if (e.foe || !e.hit) fx.explosion(e.to.x, e.to.y, e.to.z, true, false, 0.9);
        const [d, side] = pan(e.from);
        this.jolt(Math.min(0.55, 5 / (d + 6)));
        return sound.cannon(Math.max(1, d), side);
      }
      case 'tankhit':
        this.sparks(e.at, 12);
        return sound.clang(...pan(e.at));
      case 'tankdown': {
        this.chat(FIELD.down);
        ui.say(`전차 격파${e.left ? ` · 남은 전차 ${e.left}` : ''}`, m.time, 2.4);
        const [d, side] = pan(e.at);
        this.blast(e.at, 1.6);
        return sound.explosion(d * 0.7, side, true);
      }
      case 'breach':
        this.chat(FIELD.breach);
        ui.warn('전차가 참호에 닿았습니다', m.time, 2.4);
        return sound.alarm();
      case 'raiders':
        ui.warn(`적 보병 ${e.n}명 침투 — 양쪽 모퉁이`, m.time, 2.6);
        return sound.shout(24, 0, true);
      case 'second':
        this.chat(FIELD.second);
        ui.warn(`뒤 조 ${e.n}명 진입`, m.time, 2.2);
        return sound.shout(24, 0, true);
      case 'snipe': {
        const [d, side] = pan(e.from);
        fx.muzzle(muzzle.set(e.from.x, e.from.y, e.from.z), 0.6, 10);
        fx.tracerLine(muzzle, e.to, 0xff8a5a);
        const f = this.foes.find((q) => Math.abs(q.x - e.from.x) < 0.01);
        if (f) f.shotAt = this.clock;
        if (!e.hit) sound.whiz(0.8, side);
        if (!this.snapped) ui.warn('적 진지가 쏜다 — 고개를 숙이세요', m.time, 1.6);
        this.snapped = 6;
        return sound.gun('rifle', d, side);
      }
      case 'mark':
        this.sparks(e.at, 5);
        hud.hit(false, !e.left);
        if (!e.left) ui.say(`적 ${FOE_NAME[e.kind]} 제압`, m.time, 1.8);
        return sound.hit(false);

      /* 포격이 온다 → 걷혔다 → 돌격을 막는다 */
      case 'siren':
        ui.warn('적 포격 경보 — 덮개나 대피굴로!', m.time, 3.4);
        return sound.siren();
      case 'lifted':
        hud.banner('포격 종료 — 기관총으로!', 'enemy');
        ui.warn('적 보병 돌격 — 기관총을 잡으세요', m.time, 3.4);
        this.chat(FIELD.lifted);
        return sound.farAlert();
      case 'rush':
        ui.warn(`돌격 ${e.no}/${e.of} · 적 ${e.n}명`, m.time, 2.6);
        if (e.no > 1) this.chat(FIELD.rush);
        return sound.shout(30, 0, true);
      case 'fell':
        if (e.by === 'hmg' || e.by === 'rifle') hud.hit(false, true);
        if (!e.left) this.chat(FIELD.held);
        return e.by === 'mate' ? undefined : sound.kill(false);
      case 'leap':
        ui.warn('적이 참호로 뛰어들었다!', m.time, 1.8);
        if (!this.yelled) this.chat(FIELD.leap);
        this.yelled = 8;
        return sound.shout(...pan(e.at), true);
      case 'lob':
        if (Math.hypot(e.to.x - p.x, e.to.z - p.z) < 6) ui.warn('수류탄 — 피하세요!', m.time, 1.2);
        return sound.throwIt();
      case 'volley': {
        const f = this.chargers.get(e.who);
        if (f) f.shotAt = this.clock;
        fx.muzzle(muzzle.set(e.from.x, e.from.y, e.from.z), 0.5, 8);
        return sound.smallArms(...pan(e.from), false);
      }
      case 'volleyhit':
        fx.tracerLine(muzzle.set(e.from.x, e.from.y, e.from.z), e.to, 0xff8a5a);
        return e.hit ? undefined : sound.whiz(0.9, pan(e.from)[1]);
      case 'frag':
        fx.explosion(e.at.x, Math.max(e.at.y, 0.1), e.at.z, true, false, 0.7);
        this.jolt(Math.min(0.7, 4 / (pan(e.at)[0] + 4)));
        return sound.explosion(...pan(e.at), false);
      case 'cover':
        // 여럿이 한꺼번에 쏘므로 소리는 이따금만 낸다
        fx.tracerLine(muzzle.set(e.from.x, e.from.y, e.from.z), e.to, 0xffe9b0);
        return next() < 0.3 ? sound.smallArms(...pan(e.from), false) : undefined;

      /* 기관총과 대전차 무기 */
      case 'hmg':
        return this.onGun(e.ev, m);
      case 'burst': {
        fx.muzzle(muzzle.set(e.from.x, e.from.y, e.from.z), 1, 14);
        // 세 발에 하나가 예광탄이다
        if (m.hmg.ammo % 3 === 0) fx.tracerLine(muzzle, e.to, 0xffe08a);
        if (e.hit === 'metal') this.sparks(e.to, 3);
        else if (e.hit === 'dirt') this.puff(e.to, 0.4, false, false, 0, 0.7);
        else if (e.hit) hud.hit(false, e.hit === 'down');
        if (e.hit === 'metal' && next() < 0.3) sound.ricochet(...pan(e.to));
        this.kick = 0.5;
        this.jolt(0.16);
        return sound.coax();
      }
      case 'atpick':
        ui.say(e.kind ? `${AT[e.kind].name} · ${m.at.ammo[e.kind]}발` : '소총', m.time, 1.6);
        return sound.swap();
      case 'atready':
        ui.say(`${AT[e.kind].name} 장전 완료`, m.time, 1.2);
        return sound.latch();
      case 'atfire': {
        if (e.kind === 'grenade') return sound.throwIt();
        const { from, dir } = e;
        fx.muzzle(muzzle.set(from.x + dir.x * 0.6, from.y + dir.y * 0.6, from.z + dir.z * 0.6), 1.8, 18);
        // 뒤로 뿜는 불길과 먼지
        for (let i = 0; i < 6; i++) this.puff({ x: from.x - dir.x * (1 + i * 0.5), y: from.y - 0.1, z: from.z - dir.z * (1 + i * 0.5) }, 0.9, false, i < 2, 0, 1.3);
        this.kick = 1;
        this.jolt(0.45);
        return e.kind === 'rocket' ? sound.rocket() : sound.cannon(3, 0);
      }
      case 'athit': {
        const [d, side] = pan(e.at);
        fx.explosion(e.at.x, e.at.y, e.at.z, !e.spot, true, e.spot ? 1.4 : 1.1);
        if (e.spot) {
          this.sparks(e.at, 18);
          hud.hit(e.weak, e.down);
          ui.say(e.down ? `격파 — ${e.spot}` : `${e.spot} · 피해 ${e.n}`, m.time, 2.4);
          sound.clang(d, side);
        }
        this.jolt(Math.min(0.6, 6 / (d + 6)));
        return sound.explosion(d, side, true);
      }
    }
  }
  private onGun(ev: HmgEvent, m: TrenchWar): void {
    const { ui } = this;
    const { sound } = this.game;
    switch (ev) {
      case 'mount':
        this.game.input.setAds(false);
        ui.say('중기관총 거치 · 짧게 끊어 쏘세요', m.time, 2.2);
        return sound.latch();
      case 'leave':
        return sound.swap();
      case 'jam':
        ui.warn(`총열 과열 — ${HMG.lock}초`, m.time, HMG.lock);
        return sound.overheat();
      case 'cooled':
        ui.say('총열이 식었습니다', m.time, 1.2);
        return sound.armed();
      case 'reload':
        ui.say('탄띠를 갈고 있습니다', m.time, HMG.reload);
        return sound.breech();
      case 'loaded':
        ui.say(`탄띠 장전 · 남은 탄띠 ${m.hmg.belts}`, m.time, 1.4);
        return sound.armed();
      case 'empty':
        ui.warn('탄띠가 없습니다 — 소총을 드세요', m.time, 1.6);
        return sound.dry();
    }
  }
  private onTrench(e: TrenchEvent, m: TrenchDefense): void {
    const { game, ui } = this;
    const { fx, sound, hud } = game;
    const pan = (p: Vec3): [number, number] => game.distPan(p.x, p.y, p.z);
    switch (e.t) {
      case 'start': {
        const who = { flee: this.figures[0]!, rifle: this.figures[2]!, jammer: this.figures[4]!, tank: null }[e.kind];
        const at = who ?? { x: TANK.to, y: DEPTH, z: TANK.z };
        ui.say(SAY[e.kind].line, m.time, 5);
        if (who) hud.callout({ team: 'ally', alive: true, x: who.x, y: who.y, z: who.z }, SAY[e.kind].shout, game.sim.time);
        return sound.shout(...pan(at), false);
      }
      case 'seen':
        ui.say(`${REACTION_NAME[e.kind]} 확인 · ${m.seen.size}/4`, m.time, 3);
        return sound.squelch();
      case 'shot': {
        const f = this.figures.slice(2, 4).reduce((a, b) => (Math.abs(a.x - e.from.x) < Math.abs(b.x - e.from.x) ? a : b));
        f.shotAt = this.clock;
        fx.muzzle(muzzle.set(e.from.x, e.from.y, e.from.z), 0.5, 12);
        fx.tracerLine(muzzle, e.to, 0xffc766);
        return sound.gun('rifle', ...pan(e.from));
      }
      case 'jam':
        return e.on ? ui.say('전파 방사 — 드론이 비틀거립니다', m.time, 3) : undefined;
      case 'hunter':
        return sound.alarm();
      case 'spark':
        return this.sparks(e.at, 6);
      case 'down':
        ui.say(e.by === 'player' ? '드론 격추' : e.by === 'jammer' ? '제어 상실 — 추락' : '소총에 맞아 추락', m.time, 2.4);
        if (e.by === 'player') sound.kill(true);
        return sound.clang(...pan(e.at));
      case 'blast': {
        const [d, p] = pan(e.at);
        fx.explosion(e.at.x, Math.max(e.at.y, 0.1), e.at.z, e.at.y < DEPTH + 0.6, e.big, e.big ? 1.3 : 0.8);
        this.jolt(Math.min(0.8, 7 / (d + 5)));
        return sound.explosion(d, p, e.big);
      }
      case 'cook': {
        const [d, p] = pan(e.at);
        this.blast(e.at, 2.2);
        fx.explosion(e.at.x, e.at.y, e.at.z, false, true, 1.8);
        fx.debris(e.at.x, e.at.y, e.at.z, 0, 1, 0, 0x3a3532, 26, 0.34, 15, 3, DEPTH, [1, 0.35, 1.8]);
        ui.say('유폭 — 포탑이 날아갔습니다', m.time, 3.4);
        this.jolt(0.7);
        return sound.explosion(d * 0.6, p, true);
      }
      case 'struck':
        if (m.time < this.stung) return;
        this.stung = m.time + 0.5;
        ui.warn(e.cover === 'roof' ? '덮개가 막았습니다' : e.cover === 'trench' ? '파편 — 숙이거나 덮개 밑으로' : '직격 — 노출됐습니다', m.time, 1.8);
        return e.cover === 'roof' ? undefined : ui.hurt();
      case 'done':
        game.hud.banner('참호선 사수 — 방어 성공', 'ally');
        this.won = true;
        return this.end.won(this.record());
      case 'fail':
        return sound.lost();
    }
  }

  private hud(m: TrenchWar): SpecialHud {
    const { sim } = this.game;
    const p = sim.player;
    const hunter: readonly RaidDrone[] = m.hot.filter((d) => d.aim === 'player');
    const near = m.over ? null : m.incoming(p)[0];
    if (this.flying) {
      const { target, state } = m.fpv;
      return { time: this.clock, stage: '공격 드론', count: `남은 드론 ${m.fpv.available}`, goal: state === 'flying' ? '적 진지와 전차에 붙어 기폭' : '몸으로 돌아갑니다', foes: target ? [{ at: { x: target.x, y: target.y + 1, z: target.z }, label: '' }] : [], hp: p.hp };
    }
    const far = (q: { x: number; z: number }): number => Math.round(Math.hypot(q.x - p.x, q.z - p.z));
    const roof = [...ROOFS, ...BUNKERS.map((k) => k.well)].map((d, i) => ({ x: (d.x0 + d.x1) / 2, y: 1.2, z: (d.z0 + d.z1) / 2, name: i < ROOFS.length ? '덮개' : '대피굴' })).sort((a, b) => far(a) - far(b))[0]!;
    const post = HeavyGun.nearest(p);
    const wanted = m.lifted && m.rush.on && !m.hmg.mounted;
    const [charger] = m.rush.alive.map((c) => ({ c, far: far(c) })).sort((a, b) => a.far - b.far);
    // 포격 국면에는 다음 휘슬 전에 자리를 잡도록 덮개를 늘 가리킨다
    const danger = (m.phase === 'barrage' && !m.resting && !m.lifted) || m.shells.some((q) => q.foe && far(q) < 12) || (!!near && near.eta < 9);
    const aim = this.plotting ? this.aimed(m) : null;
    const { called, left } = m.battery;
    const foes = [
      // 표식은 셋뿐이다. 곧 닿을 드론, 가까운 보병, 전차 차례로 급하다.
      ...[...hunter].sort((a, b) => a.eta - b.eta).slice(0, 2).map((d) => ({ at: d as Vec3, label: `${d.kind === 'fiber' ? '유선' : '드론'} ${Math.round(Math.hypot(d.x - p.x, d.y - p.y - 1, d.z - p.z))}m`, rush: d.eta })),
      ...m.raiders.filter((q) => q.alive).map((q) => ({ at: { x: q.x, y: q.y + 2.1, z: q.z }, label: `보병 ${far(q)}m`, rush: 2 + far(q) / 6 })).sort((a, b) => a.rush - b.rush).slice(0, 2),
      ...m.armor.map((t) => ({ at: { x: t.foe.x, y: DEPTH + 3, z: t.foe.z }, label: `적 전차 ${far(t.foe)}m`, rush: t.aim ? 1 : t.breached ? 4 : 7 })),
      ...(charger ? [{ at: { x: charger.c.x, y: charger.c.y + 2.1, z: charger.c.z }, label: `돌격 ${charger.far}m`, rush: 2.5 + charger.far / 8 }] : []),
    ].sort((a, b) => a.rush - b.rush);
    const where = m.shelter(p);
    const peek = m.exposed(p);
    const stance = bunkerAt(p) ? '대피굴 안' : where === 'open' ? '노출' : peek ? '고개 듦' : where === 'trench' && p.crouch ? '참호 숙임' : SHELTER_NAME[where];
    const no = `${m.stageNo}/5 ${WAR_NAME[m.phase]}`;
    return {
      time: this.clock, stage: no, count: m.resting ? `${Math.ceil(-m.phaseT)}초 뒤 시작` : m.status, cover: { label: stance, safe: !peek && (where === 'roof' || where === 'net' || stance === '참호 숙임') },
      goal: m.done ? '참호선을 지켰습니다' : m.why === 'line' ? '참호선이 무너졌습니다' : m.failed ? '쓰러졌습니다' : aim ? `포격 방위 ${String(Math.round(aim.bearing)).padStart(3, '0')}° · ${Math.round(aim.dist)}m${aim.tank ? ' · 전차' : ''} — 한 번 더 눌러 확정` : m.resting ? '탄을 채우고 다음 공격에 대비하세요' : WAR_GOAL[m.phase],
      data: [['참호선', `${Math.ceil(m.line)}%`], ['전차', String(m.armor.length)], ['보병', String(m.afoot + m.rush.left)], ['포격', called ? `${Math.ceil(called.t)}초` : String(left)]],
      gauge: { label: '참호선', k: m.line / WAR.line, level: m.line < 35 ? 'hot' : '' },
      goals: m.over ? [] : [...(called ? [{ at: { ...called.at, y: DEPTH + 1 }, label: `포격 ${Math.ceil(called.t)}초` }] : []), ...(danger && m.cover !== 'roof' ? [{ at: roof, label: `${roof.name} ${far(roof)}m` }] : []), ...(wanted ? [{ at: { ...HMG_POSTS[post.i]!, y: DEPTH + 0.9 }, label: `기관총 ${Math.round(post.far)}m` }] : [])],
      foes: m.over ? [] : foes, hp: p.hp, ...(m.over ? {} : this.grip(m, post.far)),
    };
  }
  /** 손에 잡은 것의 형편: 과열, 탄띠, 장전. 탄약 칸에도 같은 것을 적는다. */
  private grip(m: TrenchWar, far: number): Pick<SpecialHud, 'hint' | 'progress'> {
    const { hmg: g, at: k } = m;
    const touch = document.body.classList.contains('touch');
    const { hud } = this.game;
    hud.gear = g.mounted ? { name: '중기관총', count: `${g.ammo}/${g.belts * HMG.belt}`, busy: g.reloadT > 0 ? '탄띠 교체' : g.jamT > 0 ? '과열' : null, low: g.ammo < HMG.belt * 0.2 }
      : k.weapon ? { name: AT[k.weapon].name, count: String(k.ammo[k.weapon]), busy: k.reloadT > 0 ? '장전 중' : null, low: k.ammo[k.weapon] < 2 } : null;
    if (g.mounted) return { hint: g.jamT > 0 ? `과열 ${g.jamT.toFixed(1)}초` : g.reloadT > 0 ? `탄띠 교체 ${g.reloadT.toFixed(1)}초` : `총열 ${Math.round(g.heat)}%`, progress: g.reloadT > 0 ? 1 - g.reloadT / HMG.reload : g.heat / 100 };
    if (k.weapon) return k.reloadT > 0 ? { hint: '장전 중', progress: 1 - k.reloadT / AT[k.weapon].reload } : {};
    return far < HMG.reach && !m.resting ? { hint: touch ? '「기관총」을 눌러 잡기' : 'E — 중기관총 잡기' } : {};
  }
  override record(): object {
    const m = this.mission!;
    return { sec: r2(m.time), line: Math.ceil(m.line), phases: m.done ? WAR_PHASES.length : m.stageNo - 1, armor: m.war.armor, infantry: m.war.infantry, charge: m.rush.stats.felled, downed: m.cuas.total, posts: m.fpv.kills, calls: m.war.calls, struck: m.war.hurt };
  }
  override get reason(): string {
    return this.mission?.reason ?? '';
  }
  /** 바로 막아 내거나, 참호선을 무너뜨린다 (자동 검증용) */
  complete(won = true): boolean {
    const m = this.mission;
    if (!this.on || !m || m.over) return false;
    if (won) m.finish();
    else m.wear(WAR.line);
    return true;
  }
  /** 지금 국면을 치우고 다음으로 넘어간다. 마지막이면 이긴다. (자동 검증용) */
  advance(): boolean {
    const m = this.mission;
    if (!this.on || !m || m.over) return false;
    m.skip();
    return true;
  }
  /** 국면을 처음부터 연다 (자동 검증용) */
  jump(phase: unknown): boolean {
    const m = this.live;
    if (!m || m.over || !isWarPhase(phase)) return false;
    m.enterPhase(phase);
    return true;
  }
  /** 장면 하나를 가장 잘 보이는 자리에서 처음부터 튼다 */
  play(kind: Reaction): boolean {
    const m = this.mission;
    if (!this.on || !m || m.over) return false;
    const { sim } = this.game;
    const { see, look } = SPOTS[kind];
    Object.assign(sim.player, see, { vx: 0, vy: 0, vz: 0, ...anglesTo({ x: see.x, y: see.y + 1.6, z: see.z }, look) });
    this.game.placePlayer();
    m.play(kind);
    return true;
  }
  /** 보병의 눈은 Game이 맡고, 여기서는 드론의 눈만 놓는다 */
  camera(dt = 0): void {
    const m = this.mission;
    if (!this.flying || !m) return;
    const { camera: c, world, still } = this.game;
    const { eye } = this;
    const q = m.fpv;
    // 옆으로 미는 만큼, 그리고 빠를수록 기체가 기운다
    const slip = q.vx * Math.cos(q.yaw) - q.vz * Math.sin(q.yaw);
    eye.roll = lerp(eye.roll, clamp(-slip * 0.026, -0.45, 0.45), damp(7, dt));
    eye.fov = lerp(eye.fov, 82 + Math.min(12, q.speed * 0.45), damp(3, dt));
    const rough = q.state === 'crash' ? 0.05 : 0.0022 + 0.012 * Math.max(0, 0.5 - q.signal);
    const sh = this.shake(dt) * 0.06 + (still.matches ? 0 : rough);
    const t = world.time.value * 60;
    // 터진 뒤에는 조금 물러나 불길을 본다
    const back = q.state === 'boom' ? 4 + q.t * 5 : 0;
    c.position.set(q.x + Math.sin(q.yaw) * back, q.y + 0.1 + back * 0.5, q.z + Math.cos(q.yaw) * back);
    c.rotation.set(q.pitch - Math.min(0.1, q.speed * 0.004) + Math.sin(t * 1.1) * sh, q.yaw + Math.sin(t * 0.83 + 2) * sh, eye.roll + Math.sin(t * 1.27 + 4) * sh, 'YXZ');
    this.game.setFov(eye.fov);
  }
  focus(out: THREE.Vector3): void {
    const { x, y, z } = this.flying ? this.mission!.fpv : this.game.sim.player;
    out.set(x, y, z);
  }
  draw(): void {
    const { game } = this;
    const m = this.mission!;
    const gunner = m.scenes.has('jammer') ? this.figures[4] : undefined;
    this.view?.update(m, gunner ? game.troops.muzzle(gunner, muzzle) : null, this.drone('jammer'), game.world.time.value, { camera: game.camera, tool: this.holding, kick: this.kick, piloting: this.flying, mark: this.plotting ? this.aimed(m).at : null, aim: this.flying ? this.body : game.input.state });
    this.ui.update(this.hud(m), game.camera);
    this.net.update(m, { ...game.sim.player, yaw: this.flying ? this.body.yaw : game.input.state.yaw }, m.time < this.immuneT, this.plotting > 0);
  }
  /** 작은 지도에 얹을 것: 전차, 침투 보병, 드론, 떨어질 포탄, 부른 포격 */
  pips(): Pip[] {
    const m = this.live;
    if (!m || m.over) return [];
    const { called } = m.battery;
    return [
      ...m.shells.filter((q) => q.foe).map((q): Pip => ({ kind: 'shell', x: q.x, z: q.z })),
      ...(called ? [{ kind: 'strike' as const, x: called.at.x, z: called.at.z }] : []),
      ...m.guards.map((q): Pip => ({ kind: 'friend', x: q.x, z: q.z })),
      ...m.armor.map((t): Pip => ({ kind: 'tank', x: t.foe.x, z: t.foe.z })),
      ...m.raiders.filter((q) => q.alive).map((q): Pip => ({ kind: 'raider', x: q.x, z: q.z })),
      ...m.hot.map((d): Pip => ({ kind: 'drone', x: d.x, z: d.z })),
    ];
  }
  /* ---------- 자동 검증용 ---------- */
  /** 그 자리(기본은 가장 가까운)의 기관총으로 옮겨 바로 잡는다 */
  mountGun(i?: number): boolean {
    const m = this.live;
    const { sim } = this.game;
    if (!m || m.over || !sim.player.alive) return false;
    const at = HMG_POSTS[i ?? HeavyGun.nearest(sim.player).i];
    if (!at) return false;
    m.rifle();
    Object.assign(sim.player, HeavyGun.stand(HMG_POSTS.indexOf(at)), { vx: 0, vy: 0, vz: 0, yaw: 0, pitch: 0 });
    this.game.placePlayer();
    return m.goto(sim, 'hmg');
  }
  /** 잡은 기관총의 방아쇠를 당긴 채로 두거나 놓는다 */
  gunTrigger(on: boolean): boolean {
    this.gunned = on && !!this.live?.hmg.mounted;
    return this.gunned === on;
  }
  shelter(): boolean {
    return !!this.live && this.live.goto(this.game.sim, 'shelter');
  }
  /** 대전차 무기를 꺼낸다. 비우면 다음 것, null이면 소총 */
  takeAt(kind?: unknown): AtKind | null {
    const m = this.live;
    return m && !m.over && (kind == null || isAtKind(kind)) ? m.takeAt(kind) : null;
  }
  /** 들고 있는 대전차 무기를 그 점(비우면 가장 가까운 적 전차)으로 쏜다. 떨어지는 만큼 들어 올린다. */
  fireAt(x?: number, y?: number, z?: number): boolean {
    const m = this.live;
    if (!m || m.over) return false;
    const { sim } = this.game;
    const eye = sim.eye(sim.player);
    const near = m.armor.map((t) => t.foe).sort((a, b) => Math.hypot(a.x - eye.x, a.z - eye.z) - Math.hypot(b.x - eye.x, b.z - eye.z))[0];
    if (!near && (x === undefined || z === undefined)) return false;
    const at = { x: x ?? near!.x, y: y ?? DEPTH + 1.1, z: z ?? near!.z };
    const kind = m.at.weapon ?? m.takeAt();
    if (!kind) return false;
    const { speed, gravity, lift } = AT[kind];
    const to = anglesTo(eye, at);
    const drop = 0.5 * Math.asin(Math.min(1, (gravity * Math.hypot(at.x - eye.x, at.z - eye.z)) / speed ** 2));
    return m.fireAt(sim, to.yaw, to.pitch + drop - lift);
  }
  get live(): TrenchWar | null {
    return this.on ? this.mission : null;
  }
  /** 재머 건의 방아쇠를 당긴 채로 두거나 놓는다 */
  jam(on: boolean): boolean {
    if (!this.live) return false;
    this.held = on;
    return true;
  }
  spawnDrone(kind?: 'wireless' | 'fiber', near = false): number | null {
    const m = this.live;
    return m && !m.over ? m.spawn(this.game.sim.player, kind, 'player', near).id : null;
  }
  jumpDrone(x?: number, y?: number, z?: number): boolean {
    const q = this.live?.fpv;
    if (!q?.flying) return false;
    const f = q.foes.find((o) => o.hp > 0)!;
    Object.assign(q, { x: x ?? f.x, y: y ?? f.y + 4, z: z ?? f.z + 5, vx: 0, vy: 0, vz: 0 });
    return true;
  }
  cuasState() {
    const m = this.live;
    return m ? m.cuas.state(m.passive()) : idleCuas();
  }
  incoming() {
    const m = this.live;
    return m && !m.over ? m.incoming(this.game.sim.player).map((d) => ({ id: d.id, dist: r2(d.dist), eta: r2(d.eta), kind: d.kind, alt: r2(d.alt) })) : [];
  }
  fpvState() {
    return (this.live?.fpv ?? new FpvDroner(() => 0.5)).report();
  }
  /** getState의 trenchwar: 국면과 포병, 전차, 침투 보병 */
  war() {
    const m = this.live;
    if (!m) return { active: false as const };
    return { active: true as const, state: m.done ? 'won' : m.failed ? 'lost' : 'playing', sec: r2(m.time), hp: Math.max(0, Math.ceil(this.game.sim.player.hp)), shelter: m.shelter(this.game.sim.player), plotting: this.plotting > 0, ...m.report(this.game.sim.player), drones: { incoming: m.hot.length, available: m.fpv.available, kills: m.fpv.kills } };
  }
  /** getState의 trench: 침투 드론과 방어망, 공격 드론 */
  defense() {
    const m = this.live;
    return { active: !!m, cuas: this.cuasState(), incoming: this.incoming(), wave: m?.wave ?? 0, attackDrone: this.fpvState(), piloting: this.piloting, shelter: m ? m.shelter(this.game.sim.player) : null, tank: m ? { hp: r2(m.tank.hp), cage: m.tank.cage } : null, raid: m?.raid.map((d) => ({ id: d.id, kind: d.kind, mode: d.mode, ...at2(d), hp: d.hp })) ?? [] };
  }
  state() {
    const m = this.on ? this.mission : null;
    if (!m) return { state: 'idle' };
    const { player: p } = this.game.sim;
    const seen = (k: Reaction) => ({ seen: m.seen.has(k), running: m.running === k, sec: r2(m.scenes.get(k)?.t ?? 0) });
    return {
      state: m.done ? 'won' : m.failed || !p.alive ? 'lost' : 'playing', sec: r2(m.time), hp: Math.max(0, Math.ceil(p.hp)), cover: m.cover, player: at2(p), hunted: m.hunted, struck: m.struck,
      reactions: {
        flee: { ...seen('flee'), count: m.count.fled, runners: [0, 1].map((i) => ((r) => ({ ...at2(r), moving: r.moving }))(runnerAt(i, m.scenes.get('flee')?.t ?? 0))) },
        rifle: { ...seen('rifle'), count: m.count.shotDown, shots: m.scenes.get('rifle')?.fired ?? 0 },
        jammer: { ...seen('jammer'), count: m.count.jammed, jamming: m.jamming, wobble: r2(this.drone('jammer')?.wobble ?? 0) },
        tank: { ...seen('tank'), count: m.count.tankHits, burning: m.burning >= 0, cooked: m.cooked >= 0 },
      },
      seen: m.seen.size, drones: [...m.active.map((d) => ({ role: d.role as string, mode: d.mode as string, ...at2(d) })), ...m.raid.map((d) => ({ role: 'hunter', mode: d.mode as string, ...at2(d) }))], droneCount: m.active.length + m.raid.length, spawned: m.spawned, downed: m.downed,
    };
  }
}
