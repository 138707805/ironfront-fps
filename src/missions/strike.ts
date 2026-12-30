import type * as THREE from 'three';
import { Artillery, fireData, HOW } from '../core/artillery';
import { DAWNLIGHT, ENVIRONMENTS, MOONLIT, type Environment } from '../core/environment';
import { gap } from '../core/flight';
import { clamp, dirFromAngles, mulberry32, type Vec3 } from '../core/math';
import { MissileRaid } from '../core/missile';
import { BASE, EYE, type Compound, type Strike, type StrikeEvent } from '../core/strike';
import { buzz, SWARM, SwarmRaid } from '../core/swarm';
import type { Scene } from '../story';
import { SpecialUi, type SpecialHud } from '../ui/missions';
import { setAir } from '../view/atmosphere';
import type { StrikeView } from '../view/missions/strike';
import { at2, r2, rnd, SkyMission } from './base';

/** 멀리까지 보이는 고지라 안개를 걷는다 */
const far = (e: Environment, fog: number): Environment => ({ ...e, fog, lowFog: 0, mist: 0, rain: 0, glare: 0.3 });
const STAGES = [
  { env: far(ENVIRONMENTS.dusk, 0.0008), night: 0.3, name: '곡사포 포격', make: () => new Artillery(mulberry32(Date.now() % 1e6)) },
  { env: far(MOONLIT, 0.0007), night: 0.72, name: '미사일 공습', make: () => new MissileRaid(mulberry32(Date.now() % 1e6)) },
  { env: far(DAWNLIGHT, 0.0008), night: 0.16, name: '자폭 드론 편대', make: () => new SwarmRaid(mulberry32(Date.now() % 1e6)) },
] as const;
export type StageNo3 = 1 | 2 | 3;
/** 조준 보조: 표적 둘레 이만큼(m) 안이면 표적 가운데로 붙인다 */
const SNAP = 14;
const FOV = { eye: 44, zoom: 15, chase: 70 } as const;
const steps = (n: number): ('' | 'on' | 'done')[] => [1, 2, 3].map((i) => (i < n ? 'done' : i === n ? 'on' : ''));
const signed = (n: number, a: string, b: string): string => `${n < 0 ? b : a} ${Math.abs(Math.round(n))}`;

/** 공습 1~3단계: 관측 고지에서 포격과 미사일을 부르고, 드론 편대를 몰고 들어간다 */
export class StrikeFront extends SkyMission<StrikeView> {
  stage: StageNo3 = 1;
  private rules: Strike | null = null;
  private readonly ui = new SpecialUi();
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
    Object.assign(game.input.state, { yaw: 0, pitch: this.stage === 3 ? -0.12 : -0.11 });
    this.ui.reset();
    this.ui.say(['표적에 조준점을 두고 시험탄을 쏘세요', '표적에 조준점을 두고 발사하세요', '낮게 붙어 간 뒤 표적을 겨누고 돌입'][this.stage - 1]!, 0, 6);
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
    if (game.phase === 'playing') this.control(s, dt);
    s.step(dt);
    for (const e of s.field.events.splice(0)) this.onStrike(e, s);
    this.trails(s, dt);
    if (game.phase !== 'playing') return;
    game.sound.raid(s.field.siren && !s.done, 0.75);
    if (s instanceof SwarmRaid) game.sound.buzz(s.over && !s.left ? 0 : buzz(s.drones.filter((d) => d.state !== 'gone'), game.camera.position), clamp((s.lead.x - game.camera.position.x) / 60, -0.6, 0.6));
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
  private control(s: Strike, dt: number): void {
    const { input } = this.game;
    const { state, pressed } = input;
    if (s instanceof SwarmRaid) {
      s.steer(state.yaw, state.mz, dt);
      state.pitch = clamp(state.pitch, -0.9, 0.25);
      s.aim = this.sight(this.game.camera.position);
    } else {
      state.yaw = clamp(state.yaw, -0.7, 0.7);
      state.pitch = clamp(state.pitch, -0.6, 0.45);
      s.aim = this.sight(EYE);
      if (s instanceof Artillery && s.mark) s.dial(state.mx, state.mz, dt);
    }
    if (pressed.fire) this.fire();
    if (pressed.use) this.act();
    if (pressed.pull) this.alt();
    pressed.fire = pressed.use = pressed.pull = false;
  }
  fire(): boolean {
    if (!this.on || !this.rules!.fire()) return false;
    if (this.stage === 1) this.ui.say('시험탄 — 탄착을 보세요', this.clock, 3);
    return true;
  }
  /** E: 집중 사격 · 저고도 · 산개 */
  act(): boolean {
    const s = this.rules;
    if (!this.on || !s?.act()) return false;
    this.game.sound.ui();
    this.ui.say(s instanceof MissileRaid ? (s.low ? '저고도 비행 — 요격탄이 놓칩니다' : '고도 회복 — 빨라집니다') : s instanceof SwarmRaid ? '편대 산개' : '집중 사격', this.clock, 2);
    return true;
  }
  /** Q: 새 표적 · 분산 · 낮게 */
  alt(): boolean {
    const s = this.rules;
    if (!this.on || !s?.alt()) return false;
    this.game.sound.ui();
    this.ui.say(s instanceof MissileRaid ? '분산 — 기만체를 뿌렸습니다' : s instanceof SwarmRaid ? '초저고도로 내려갑니다' : '새 표적을 잡았습니다', this.clock, 2);
    return true;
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
        return sound.strafe(...heard(e.from));
      case 'burst': {
        if (e.hit) {
          this.blast(e.at, 1.5);
          return sound.airburst(...heard(e.at), true);
        }
        if (s.time < this.flakT) return;
        this.flakT = s.time + 0.12;
        this.flak(e.at, 1.3);
        return;
      }
      case 'impact': {
        const near = game.distPan(e.at.x, 0, e.at.z)[0];
        fx.explosion(e.at.x, 0.2, e.at.z, true, e.big, e.big ? 3.4 : this.stage === 3 ? 1.6 : 2.4);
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
        return ui.warn(e.kind === 'drone' ? '드론 격추됨' : '요격당했습니다', s.time, 1.6);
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
    if (s instanceof Artillery) for (const p of s.shells) if (p.t > 0.4) trail(p, 1.4, 0x8d8a84, 0.8, 2);
    if (s instanceof MissileRaid) {
      for (const m of s.missiles) trail(m, 2.4, 0xd6d8da, 2.6, 5);
      for (const d of s.decoys) this.game.fx.emit({ x: d.x, y: d.y, z: d.z, life: 0.5, size: 2.6, grow: -2, color: 0xfff0b0, add: 1 });
    }
    for (const m of s.field.sams) trail(m, 1.7, 0xf0e2cc, 1.9, 3);
    this.fires = this.fires.filter((f) => (f.left -= 0.04) > 0);
    for (const f of this.fires) if (Math.random() < 0.32) this.puff({ x: f.x + rnd(5), y: 2 + Math.random() * 5, z: f.z + rnd(5) }, 8 * f.big + 3, true, true, 1.5, 5.5);
  }

  private get dist(): number {
    const { lead } = this.rules as SwarmRaid;
    return Math.hypot(lead.x - BASE.x, lead.z - BASE.z);
  }
  private hud(s: Strike): SpecialHud {
    const { field } = s;
    const left = field.goals.filter((g) => g.alive);
    const common = {
      time: s.time, stage: `${this.stage}단계 · ${STAGES[this.stage - 1]!.name}`, count: `표적 ${field.destroyed}/${field.targets.length}`, steps: steps(this.stage), reticle: !s.over,
      siren: field.siren && !s.over ? '적 공습경보 · 방공망 가동' : null, goals: s.over ? [] : left.map((g) => ({ at: { x: g.x, y: 9, z: g.z }, label: g.name })),
    };
    if (s instanceof Artillery) {
      const at = fireData(s.laid);
      const eta = s.shells.length ? Math.min(...s.shells.map((q) => (1 - q.t) * HOW.flight)) : null;
      return {
        ...common, a: s.volleys ? '집중' : null, b: '표적', lead: s.mark && !s.over ? { ...s.laid, y: 1 } : null,
        goal: s.done ? '표적을 모두 부쉈습니다' : eta !== null ? `탄착까지 ${eta.toFixed(1)}초` : !s.mark ? '연료고에 시험탄 한 발을 떨어뜨리세요' : s.last && Math.hypot(s.last.right, s.last.over) < 16 ? '오차가 줄었습니다. 집중 사격하세요' : s.last ? '오차만큼 반대로 고치고 다시 쏘세요' : '시험탄으로 오차를 확인하세요',
        data: [['거리', `${Math.round(at.range)}m`], ['방위', `${at.bearing.toFixed(1)}°`], ['고각', `${at.elevation.toFixed(1)}°`], ['오차', s.last ? `${signed(s.last.right, '우', '좌')} ${signed(s.last.over, '원', '근')}` : '—']],
        hint: this.game.input.touch ? `시험탄 ${s.probes} · 집중 ${s.volleys} · 스틱으로 보정` : `시험탄 ${s.probes} · E 집중 ${s.volleys} · Q 새 표적 · WASD 보정`,
      };
    }
    if (s instanceof MissileRaid) {
      const chased = s.chased;
      const lead = s.missiles[0];
      return {
        ...common, a: s.low ? '고도↑' : '저고도', b: s.chaff ? '분산' : null,
        goal: s.done ? '표적을 모두 부쉈습니다' : lead ? '조준점으로 유도 중. 맞을 때까지 표적을 겨누세요' : '표적을 겨누고 발사하세요',
        data: [['남은 수', `${s.left}`], ['다음', s.next === 'ballistic' ? '탄도' : s.next ? '순항' : '—'], ['고도', lead ? `${Math.round(lead.y)}m` : '—'], ['분산', `${s.chaff}`]],
        gauge: { label: chased === null ? '요격 위험 없음' : '요격탄 추적 중', k: chased === null ? 0 : clamp(1 - chased / 6.5, 0.12, 1), level: chased === null ? '' : 'hot' },
        hint: this.game.input.touch ? (s.low ? '저고도 — 느리지만 안전' : '고고도 — 빠르지만 드러남') : `E ${s.low ? '고도 회복' : '저고도'} · Q 분산`,
        warn: chased !== null ? '요격탄 접근 — 저고도나 분산' : null,
        foes: s.over ? [] : field.sams.slice(0, 3).map((m) => ({ at: m, label: '요격탄' })),
      };
    }
    const w = s as SwarmRaid;
    const seen = w.left ? w.drones.filter((d) => d.state !== 'gone').reduce((n, d) => n + d.seen, 0) / w.left : 0;
    return {
      ...common, a: w.coolT > 0 ? `${Math.ceil(w.coolT)}초` : '산개', b: '낮게',
      goal: s.done ? '표적을 모두 부쉈습니다' : this.dist > 260 ? '낮게 날아 적 진지로 접근하세요' : '표적을 겨누고 네 대씩 돌입시키세요',
      data: [['남은 드론', `${w.left}`], ['고도', `${Math.round(w.lead.y)}m`], ['거리', `${Math.round(this.dist)}m`], ['돌입', `${w.diving}`]],
      gauge: { label: '방공망 노출', k: clamp(seen * 1.25, 0, 1), level: seen > 0.45 ? 'hot' : '' },
      hint: this.game.input.touch ? '스틱 위아래로 고도 조절' : 'W S 고도 · E 산개 · Q 낮게',
    };
  }

  override record(): object {
    const s = this.rules!;
    const f = s.field;
    return { sec: r2(s.time), destroyed: f.destroyed, total: f.targets.length, chains: f.chains, impacts: f.impacts, intercepted: f.intercepted, evaded: f.evaded };
  }
  complete(): boolean {
    return this.on && this.rules!.complete();
  }
  camera(dt: number): void {
    const { game } = this;
    const { camera, input } = game;
    const s = this.rules!;
    const j = this.shake(dt) * 0.02;
    const { yaw, pitch } = input.state;
    if (s instanceof SwarmRaid) {
      // 편대의 뒤 위에서 따라간다. 돌면 카메라도 돈다.
      const d = dirFromAngles(yaw, 0);
      camera.position.set(s.lead.x - d.x * 26, s.lead.y + 9, s.lead.z - d.z * 26 + 9);
    } else camera.position.set(EYE.x, EYE.y, EYE.z);
    camera.rotation.set(pitch + rnd(j), yaw + rnd(j), rnd(j) * 0.5, 'YXZ');
    game.setFov(s instanceof SwarmRaid ? FOV.chase : input.state.ads ? FOV.zoom : FOV.eye);
  }
  focus(out: THREE.Vector3): void {
    if (this.stage === 3) out.copy(this.game.camera.position);
    else out.set(BASE.x, 0, BASE.z);
  }
  draw(dt: number, playing: boolean): void {
    if (!this.view) return;
    const { env, night } = STAGES[this.stage - 1]!;
    setAir(env, 'all');
    this.view.update(this.rules!, dt, night);
    if (playing) this.ui.update(this.hud(this.rules!), this.game.camera);
  }

  /** 단계마다의 수치. 자동 검증이 읽는다. */
  state() {
    const s = this.on ? this.rules : null;
    if (!s) return { state: 'idle' };
    const f: Compound = s.field;
    const near = (p: Vec3) => ({ ...at2(p), dist: Math.round(gap(p, this.game.camera.position)) });
    return {
      state: s.done ? 'won' : s.failed ? 'lost' : 'playing', sec: r2(s.time), aim: at2(s.aim),
      siren: f.siren, tracers: f.tracers, samsFired: f.samsFired, samsUp: f.sams.length, intercepted: f.intercepted, evaded: f.evaded,
      impacts: f.impacts, craters: f.craters.length, chains: f.chains, targets: f.goals.map((g) => ({ id: g.id, name: g.name, hp: Math.round(g.left), alive: g.alive, x: g.x, z: g.z })), destroyed: f.destroyed,
      artillery: s instanceof Artillery ? { phase: s.phase, ...fireData(s.laid), mark: s.mark && at2(s.mark), correction: { right: r2(s.corr.right), over: r2(s.corr.over) }, last: s.last && { right: r2(s.last.right), over: r2(s.last.over) }, probes: s.probes, volleys: s.volleys, fired: s.fired, shells: s.shells.map(near) } : null,
      missiles: s instanceof MissileRaid ? { left: s.left, next: s.next, launched: s.launched, hits: s.hits, lost: s.lost, low: s.low, chaff: s.chaff, chased: s.chased, decoys: s.decoys.length, flying: s.missiles.map((m) => ({ kind: m.kind, ...near(m) })) } : null,
      drones: s instanceof SwarmRaid ? { total: SWARM.count, left: s.left, flying: s.flying.length, diving: s.diving, sent: s.sent, hits: s.hits, downed: f.intercepted, spread: r2(s.spread), altitude: r2(s.lead.y), distance: Math.round(this.dist) } : null,
    };
  }
  /** 조준점을 표적으로 옮긴다. id를 비우면 남은 첫 표적 (자동 검증용) */
  aimAt(id?: string): boolean {
    const s = this.rules;
    if (!this.on || !s) return false;
    const g = s.field.goals.find((q) => (id ? q.id === id : q.alive));
    if (!g) return false;
    const eye = s instanceof SwarmRaid ? this.game.camera.position : EYE;
    const [dx, dz] = [g.x - eye.x, g.z - eye.z];
    Object.assign(this.game.input.state, { yaw: Math.atan2(-dx, -dz), pitch: -Math.atan2(eye.y, Math.hypot(dx, dz)) });
    s.aim = { x: g.x, y: 0, z: g.z };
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
