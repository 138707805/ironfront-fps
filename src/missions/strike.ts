import type * as THREE from 'three';
import { Artillery, fireData } from '../core/artillery';
import { DAWNLIGHT, ENVIRONMENTS, MOONLIT, type Environment } from '../core/environment';
import { gap } from '../core/flight';
import { clamp, dirFromAngles, mulberry32, type Vec3 } from '../core/math';
import { MissileRaid } from '../core/missile';
import { BASE, EASY, EYE, type Compound, type Strike, type StrikeEvent } from '../core/strike';
import { buzz, SWARM } from '../core/swarm';
import { AUTO, SwarmAuto } from '../core/swarmauto';
import type { Scene } from '../story';
import { SpecialUi, type SpecialHud } from '../ui/missions';
import { StrikeUi, type GuideNo } from '../ui/opshud';
import { setAir } from '../view/atmosphere';
import type { StrikeView } from '../view/missions/strike';
import { at2, r2, rnd, SkyMission } from './base';

/** 멀리까지 보이는 고지라 안개를 걷는다 */
const far = (e: Environment, fog: number): Environment => ({ ...e, fog, lowFog: 0, mist: 0, rain: 0, glare: 0.3 });
const STAGES = [
  { env: far(ENVIRONMENTS.dusk, 0.0008), night: 0.3, name: '곡사포 포격', make: () => new Artillery(mulberry32(Date.now() % 1e6), EASY) },
  { env: far(MOONLIT, 0.0007), night: 0.72, name: '미사일 공습', make: () => new MissileRaid(mulberry32(Date.now() % 1e6), EASY) },
  { env: far(DAWNLIGHT, 0.0008), night: 0.16, name: '자폭 드론 편대', make: () => new SwarmAuto(mulberry32(Date.now() % 1e6)) },
] as const;
export type StageNo3 = 1 | 2 | 3;
/** 조준 보조: 표적 둘레 이만큼(m) 안이면 표적 가운데로 붙인다 */
const SNAP = 22;
const FOV = { eye: 44, zoom: 15 } as const;
const signed = (n: number, a: string, b: string): string => `${n < 0 ? b : a} ${Math.abs(Math.round(n))}`;

/** 공습 1~3단계: 관측 고지에서 표적을 겨누고 쏜다. 포격, 미사일, 스스로 파고드는 드론 편대가 차례로 나온다. */
export class StrikeFront extends SkyMission<StrikeView> {
  stage: StageNo3 = 1;
  private rules: Strike | null = null;
  private readonly ui = new SpecialUi();
  private readonly board = new StrikeUi();
  private smoke = 0;
  private fires: (Vec3 & { left: number; big: number })[] = [];
  private flakT = 0;
  private gunT = 0;
  private beepT = 0;

  get env(): Environment {
    return STAGES[this.stage - 1]!.env;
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
  protected async load(): Promise<StrikeView> {
    return new (await import('../view/missions/strike')).StrikeView();
  }

  protected begin(): void {
    const { game } = this;
    const { make, name } = STAGES[this.stage - 1]!;
    this.rules = make();
    this.fires = [];
    this.smoke = this.flakT = this.gunT = this.beepT = 0;
    game.deploy('field', 0, undefined, this.env);
    this.dress('special', 'special');
    document.body.dataset.sub = `strike-${this.stage}`;
    this.lens(5000);
    Object.assign(game.input.state, { yaw: 0, pitch: -0.11 });
    this.ui.reset();
    this.ui.say('표적을 겨누고 발사하세요', 0, 5);
    game.input.lock();
    game.hud.banner(`공습 ${this.stage}단계 · ${name}`, 'ally');
  }
  override close(): void {
    if (this.on) delete document.body.dataset.sub;
    super.close();
  }

  protected tick(dt: number): void {
    const { game } = this;
    const s = this.rules!;
    if (game.phase === 'playing') this.control(s);
    s.step(dt);
    for (const e of s.field.events.splice(0)) this.onStrike(e, s);
    this.trails(s, dt);
    if (game.phase !== 'playing') return;
    game.sound.raid(s.field.siren && !s.over, 0.75);
    if (s instanceof SwarmAuto) game.sound.buzz(buzz(s.drones, game.camera.position), clamp((s.drones[0]?.x ?? 0) / 60, -0.6, 0.6));
    if (s instanceof MissileRaid && s.chased !== null && (this.beepT -= dt) <= 0) {
      this.beepT = 0.7;
      game.sound.alarm();
    }
  }
  /** 화면 가운데가 닿는 땅. 하늘을 보면 가장 먼 곳이다. */
  private sight(from: Vec3): Vec3 {
    const { yaw, pitch } = this.game.input.state;
    const d = dirFromAngles(yaw, Math.min(pitch, -0.03));
    const t = Math.min(from.y / -d.y, 900);
    const at = { x: from.x + d.x * t, y: 0, z: from.z + d.z * t };
    const near = this.game.assistOn && this.rules!.field.goals.find((g) => g.alive && Math.hypot(g.x - at.x, g.z - at.z) < SNAP);
    return near ? { x: near.x, y: 0, z: near.z } : at;
  }
  private control(s: Strike): void {
    const { input } = this.game;
    const { state, pressed } = input;
    state.yaw = clamp(state.yaw, -0.7, 0.7);
    state.pitch = clamp(state.pitch, -0.6, 0.45);
    s.aim = this.sight(EYE);
    if (pressed.fire) this.fire();
    if (pressed.use) this.act();
    if (pressed.pull) this.alt();
    pressed.fire = pressed.use = pressed.pull = false;
  }
  fire(): boolean {
    const s = this.rules!;
    if (!this.on || s.over) return false;
    const { pick } = s;
    if (!s.fire()) {
      this.game.sound.dry();
      return false;
    }
    this.ui.say(`${s instanceof SwarmAuto ? '편대 일제 발사' : '발사'} — ${pick && Math.hypot(pick.x - s.aim.x, pick.z - s.aim.z) < 40 ? pick.name : '조준점'}`, this.clock, 2);
    return true;
  }
  /** 겨누고 쏘는 것 말고는 손댈 일이 없다. 저고도와 분산은 미사일 규칙에 그대로 남아 있어 글쇠로만 쓸 수 있다. */
  act(): boolean {
    return this.on && this.rules!.act();
  }
  alt(): boolean {
    return this.on && this.rules!.alt();
  }

  private onStrike(e: StrikeEvent, s: Strike): void {
    const { game, ui } = this;
    const { fx, sound } = game;
    const heard = (p: Vec3): [number, number] => {
      const [d, pan] = game.distPan(p.x, p.y, p.z);
      return [d * 0.32, pan];
    };
    switch (e.t) {
      case 'siren':
        return ui.say('적 진지에 공습경보가 울립니다', s.time, 3);
      case 'launch':
        if (e.kind === 'shell') return sound.farGun(-0.4);
        if (e.kind === 'drone') return sound.dive(0);
        return sound.rocket();
      case 'tracer': {
        const from = game.camera.position.clone().set(e.from.x, e.from.y + 2, e.from.z);
        fx.tracerLine(from, e.to, 0xff9a4a, 3);
        if (e.hit) this.sparks(e.to, 5);
        if ((this.gunT -= 1) > 0) return;
        this.gunT = 5;
        fx.muzzle(from, 7, 0);
        return sound.strafe(...heard(e.from));
      }
      case 'sam':
        for (let i = 0; i < 7; i++) this.puff({ x: e.from.x + rnd(3), y: 1.5, z: e.from.z + rnd(3) }, 4, false, i < 2, 0, 3);
        fx.muzzle(e.from as THREE.Vector3, 16, 0);
        return sound.interceptor(...heard(e.from));
      case 'burst': {
        if (e.hit) {
          // 우리 탄이 떨어지는 자리: 섬광과 화염, 쏟아지는 파편, 오래 남는 검은 연기
          this.blast(e.at, 2.2);
          fx.muzzle(e.at as THREE.Vector3, 46, 0);
          fx.debris(e.at.x, e.at.y, e.at.z, 0, 0.1, 0, 0x4a443c, 12, 0.9, 26, 4, 0, [1, 0.3, 1.8]);
          for (let i = 0; i < 5; i++) this.puff({ x: e.at.x + rnd(5), y: e.at.y + rnd(5), z: e.at.z + rnd(5) }, 7, true, i < 2, -1.5, 3.4);
          return sound.proximity(...heard(e.at));
        }
        if (s.time < this.flakT) return;
        this.flakT = s.time + 0.12;
        this.flak(e.at, 1.3);
        return;
      }
      case 'impact': {
        const near = game.distPan(e.at.x, 0, e.at.z)[0];
        fx.explosion(e.at.x, 0.2, e.at.z, true, e.big, e.big ? 3.4 : 2.4);
        this.sparks({ ...e.at, y: 2 }, 6);
        for (let i = 0; i < 6; i++) this.puff({ x: e.at.x + rnd(5), y: 2 + i * 1.8, z: e.at.z + rnd(5) }, e.big ? 9 : 6, true, i < 3, 0, 5);
        this.jolt(clamp(60 / (near + 40), 0.1, e.big ? 0.5 : 0.32));
        return sound.shell(...heard(e.at));
      }
      case 'site': {
        const { site, chain } = e;
        this.blast({ x: site.x, y: 6, z: site.z }, site.chain ? 4.4 : 2.8);
        if (site.chain) for (let i = 0; i < 3; i++) fx.explosion(site.x + rnd(9), 1, site.z + rnd(9), true, true, 3.6);
        this.fires.push({ x: site.x, y: 2, z: site.z, left: 45, big: site.chain ? 1 : 0.55 });
        this.jolt(0.45);
        sound.explosion(20, 0, true);
        const goal = s.field.targets.includes(site.id);
        if (goal) {
          ui.hit(true);
          sound.kill(true);
        }
        return ui.say(`${chain ? '연쇄 폭발 · ' : ''}${site.name} 파괴`, s.time, 2.6);
      }
      case 'splash':
        ui.hit(false);
        return ui.say(`탄착: ${signed(e.right, '오른쪽', '왼쪽')}m · ${signed(e.over, '멀리', '가까이')}m`, s.time, 5);
      case 'down':
        return ui.warn('요격당했습니다', s.time, 1.3);
      case 'salvo': {
        const { name, hits, downed, size } = e.salvo;
        return ui.say(size > 1 ? `${name}: 명중 ${hits} · 요격 ${downed}` : `${name}: ${hits ? '명중' : downed ? '요격당함' : '빗나감'}`, s.time, 3);
      }
      case 'say':
        return ui.say(e.text, s.time);
      case 'done':
        ui.say('표적을 모두 부쉈습니다', s.time, 4);
        sound.captured();
        return this.win();
      case 'fail':
        ui.say('남은 화력이 없습니다', s.time, 4);
        sound.lost();
        return this.fail();
    }
  }

  /** 비행 연기와 화재. 입자 수가 넘치지 않게 박자를 정해 뿜는다. */
  private trails(s: Strike, dt: number): void {
    if ((this.smoke -= dt) > 0) return;
    this.smoke = 0.04;
    const { fx } = this.game;
    const trail = (m: Vec3 & { vx: number; vy: number; vz: number }, size: number, color: number, life: number, back: number): void => {
      const v = Math.hypot(m.vx, m.vy, m.vz) || 1;
      // 빠른 탄은 한 박자에 여러 미터를 가므로 두 점을 놓아 잇는다
      for (const k of [back, back + v * 0.02]) fx.emit({ x: m.x - (m.vx / v) * k + rnd(0.3), y: m.y - (m.vy / v) * k + rnd(0.3), z: m.z - (m.vz / v) * k + rnd(0.3), vy: 0.6, life, size, grow: size * 0.7, color, alpha: 0.55 });
    };
    if (s instanceof Artillery) for (const p of s.shells) if (p.t > 0.4) trail(p, 1.8, 0xa8a49c, 1.1, 2);
    if (s instanceof MissileRaid) {
      for (const m of s.missiles) trail(m, 2.4, 0xd6d8da, 2.6, 5);
      for (const d of s.decoys) this.game.fx.emit({ x: d.x, y: d.y, z: d.z, life: 0.5, size: 2.6, grow: -2, color: 0xfff0b0, add: 1 });
    }
    if (s instanceof SwarmAuto) for (const d of s.drones) if (Math.random() < 0.25) trail(d, 0.9, 0x9a968e, 0.7, 5);
    for (const m of s.field.sams) trail(m, 2.3, 0xf4e8d4, 2.6, 3);
    this.fires = this.fires.filter((f) => (f.left -= 0.04) > 0);
    for (const f of this.fires) if (Math.random() < 0.32) this.puff({ x: f.x + rnd(5), y: 2 + Math.random() * 5, z: f.z + rnd(5) }, 8 * f.big + 3, true, true, 1.5, 5.5);
  }

  private hud(s: Strike): SpecialHud {
    const { field } = s;
    const up = this.flying(s);
    const n = s instanceof Artillery ? s.volleys : (s as MissileRaid | SwarmAuto).left;
    return {
      time: s.time, stage: `${this.stage}단계 · ${STAGES[this.stage - 1]!.name}`, count: `표적 ${field.destroyed}/${field.targets.length}`, reticle: !s.over,
      siren: field.siren && !s.over ? '적 공습경보 · 방공망 가동' : null,
      goals: s.over ? [] : field.goals.filter((g) => g.alive).map((g) => ({ at: { x: g.x, y: 9, z: g.z }, label: g.name })),
      foes: s.over ? [] : field.sams.slice(0, 3).map((m) => ({ at: m, label: '적 요격탄' })),
      goal: s.done ? '표적을 모두 부쉈습니다' : s.failed ? '남은 화력이 없습니다' : this.guide(s) === 1 ? '표적에 조준점을 맞추세요' : this.guide(s) === 2 ? `지금 발사하세요 — ${s.pick!.name}` : `결과를 지켜보세요 — ${up}${s instanceof SwarmAuto ? '대 돌입 중' : '발 비행 중'}`,
      hint: `${this.game.input.touch ? '붉은 단추' : 'Space · 클릭'} 발사 — 남은 ${s instanceof Artillery ? `포격 ${n}회` : s instanceof SwarmAuto ? `드론 ${n}대` : `미사일 ${n}발`}`,
    };
  }
  private flying(s: Strike): number {
    return s instanceof Artillery ? s.shells.length : s instanceof MissileRaid ? s.missiles.length : (s as SwarmAuto).drones.length;
  }
  /** 지금 할 일: ① 표적 지정 ② 발사 ③ 결과 */
  private guide(s: Strike): GuideNo {
    const { pick, aim } = s;
    const locked = !!pick && Math.hypot(pick.x - aim.x, pick.z - aim.z) < pick.r + 6;
    // 겨눈 표적으로 이미 날아가는 것이 있으면 끝을 본다
    if (this.flying(s) && !(locked && s instanceof MissileRaid && s.left && s.missiles.length < 2)) return 3;
    return locked ? 2 : 1;
  }

  override record(): object {
    const s = this.rules!;
    const f = s.field;
    const { fired, hits, intercepted } = s.counter;
    return { sec: r2(s.time), destroyed: f.destroyed, total: f.targets.length, fired, hits, intercepted, chains: f.chains, impacts: f.impacts, evaded: f.evaded };
  }
  complete(): boolean {
    return this.on && this.rules!.complete();
  }
  camera(dt: number): void {
    const { game } = this;
    const { camera, input } = game;
    const j = this.shake(dt) * 0.02;
    const { yaw, pitch } = input.state;
    camera.position.set(EYE.x, EYE.y, EYE.z);
    camera.rotation.set(pitch + rnd(j), yaw + rnd(j), rnd(j) * 0.5, 'YXZ');
    game.setFov(input.state.ads ? FOV.zoom : FOV.eye);
  }
  focus(out: THREE.Vector3): void {
    out.set(BASE.x, 0, BASE.z);
  }
  draw(dt: number, playing: boolean): void {
    if (!this.view) return;
    const { env, night } = STAGES[this.stage - 1]!;
    setAir(env, 'all');
    this.view.update(this.rules!, dt, night);
    if (!playing) return;
    const s = this.rules!;
    this.ui.update(this.hud(s), this.game.camera);
    this.board.update(s.counter, this.guide(s), !s.over && this.guide(s) === 2);
  }

  /** 단계마다의 수치. 자동 검증이 읽는다. */
  state() {
    const s = this.on ? this.rules : null;
    if (!s) return { state: 'idle', counter: { fired: 0, intercepted: 0, hits: 0, downed: 0 }, swarm: null };
    const f: Compound = s.field;
    const near = (p: Vec3) => ({ ...at2(p), dist: Math.round(gap(p, this.game.camera.position)) });
    return {
      state: s.done ? 'won' : s.failed ? 'lost' : 'playing', sec: r2(s.time), aim: at2(s.aim),
      counter: { ...s.counter }, guide: this.guide(s), summary: s.summary && { ...s.summary },
      siren: f.siren, tracers: f.tracers, samsFired: f.samsFired, samsUp: f.sams.length, intercepted: f.intercepted, evaded: f.evaded,
      impacts: f.impacts, craters: f.craters.length, chains: f.chains, targets: f.goals.map((g) => ({ id: g.id, name: g.name, hp: Math.round(g.left), alive: g.alive, x: g.x, z: g.z })), destroyed: f.destroyed,
      artillery: s instanceof Artillery ? { phase: s.phase, ...fireData(s.laid), mark: s.mark && at2(s.mark), correction: { right: r2(s.corr.right), over: r2(s.corr.over) }, last: s.last && { right: r2(s.last.right), over: r2(s.last.over) }, probes: s.probes, volleys: s.volleys, fired: s.fired, shells: s.shells.map(near) } : null,
      missiles: s instanceof MissileRaid ? { left: s.left, next: s.next, launched: s.launched, hits: s.hits, lost: s.lost, low: s.low, chaff: s.chaff, chased: s.chased, decoys: s.decoys.length, flying: s.missiles.map((m) => ({ kind: m.kind, ...near(m) })) } : null,
      drones: s instanceof SwarmAuto ? { total: SWARM.count, left: s.left + s.drones.length, flying: s.left, diving: s.drones.length, sent: s.counter.fired, hits: s.counter.hits, downed: s.counter.downed, spread: 1, altitude: r2(s.drones[0]?.y ?? 0), distance: s.drones[0] ? Math.round(Math.hypot(s.drones[0].x - BASE.x, s.drones[0].z - BASE.z)) : 0 } : null,
      swarm: s instanceof SwarmAuto ? { left: s.left, wing: AUTO.wing, fired: s.counter.fired, downed: s.counter.downed, hits: s.counter.hits, flying: s.drones.length, sorties: s.sorties, mode: 'auto' as const } : null,
    };
  }
  /** 조준점을 표적으로 옮긴다. id를 비우면 남은 첫 표적 (자동 검증용) */
  aimAt(id?: string): boolean {
    const s = this.rules;
    if (!this.on || !s) return false;
    const g = s.field.goals.find((q) => (id ? q.id === id : q.alive));
    if (!g) return false;
    return this.aimTo(g.x, g.z);
  }
  /** 땅 위의 그 자리를 겨눈다 (자동 검증용) */
  aimTo(x: number, z: number): boolean {
    if (!this.on || z > -20) return false;
    Object.assign(this.game.input.state, { yaw: Math.atan2(-(x - EYE.x), -(z - EYE.z)), pitch: -Math.atan2(EYE.y, Math.hypot(x - EYE.x, z - EYE.z)) });
    this.rules!.aim = { x, y: 0, z };
    return true;
  }
  /** 보정을 바로 맞춘다 (자동 검증용) */
  correct(): boolean {
    const s = this.rules;
    if (!this.on || !(s instanceof Artillery)) return false;
    s.corr.right = -s.bias.right;
    s.corr.over = -s.bias.over;
    return true;
  }
}
