import type * as THREE from 'three';
import { DEF, Defense, WAVES, type DefenseEvent, type Foe, type WaveNo } from '../core/defense';
import { DAWNLIGHT, type Environment } from '../core/environment';
import { angleOf, anglesTo, gap, sub } from '../core/flight';
import { damp, dirFromAngles, lerp, mulberry32, smooth, wrapAngle, type Vec3 } from '../core/math';
import { SHIELD } from '../core/shield';
import { buzz } from '../core/swarm';
import { AUTO_KEY, SHIELD_KEY } from '../input';
import type { Scene } from '../story';
import { SpecialUi, type SpecialHud } from '../ui/missions';
import { ShieldUi } from '../ui/opshud';
import { setAir } from '../view/atmosphere';
import type { DefenseView } from '../view/missions/defense';
import { at2, r2, rnd, SkyMission } from './base';

const ENV: Environment = { ...DAWNLIGHT, fog: 0.0011, lowFog: 0, mist: 0, rain: 0, glare: 0.25 };
const NIGHT = 0.22;
const PULL = 0.12;
const FOE_NAME: Record<Foe, string> = { shell: '포탄', cruise: '순항', ballistic: '탄도', drone: '드론' };
/** 엄폐호에 들어앉은 눈의 자리. 화면 모듈과 같은 값이다. */
const DEN = { y: 1.02, z: 3.7 } as const;

/** 공습 방어: 포탄, 미사일, 드론 편대의 세 파도를 대공포와 요격탄, 엄폐호로 버틴다 */
export class DefenseFront extends SkyMission<DefenseView> {
  readonly env = ENV;
  private rules: Defense | null = null;
  /** 이 파도부터 시작한다 */
  from: WaveNo = 1;
  private readonly ui = new SpecialUi();
  private readonly radar = new ShieldUi();
  private was = false;
  private smoke = 0;
  private hitT = 0;
  private fires: (Vec3 & { left: number })[] = [];

  get clock(): number {
    return this.rules?.time ?? 0;
  }
  protected override get bare(): boolean {
    return true;
  }
  scene(): Scene | null {
    return null;
  }
  protected async load(): Promise<DefenseView> {
    return new (await import('../view/missions/defense')).DefenseView();
  }
  protected begin(): void {
    const { game } = this;
    this.rules = new Defense(mulberry32(Date.now() % 1e6), this.from);
    this.was = false;
    this.fires = [];
    game.deploy('field', 0, undefined, this.env);
    this.dress('special', 'special');
    document.body.dataset.sub = 'defense';
    this.lens(4000);
    this.look();
    this.ui.reset();
    this.ui.say(game.input.touch ? '화면을 끌어 조준 · 붉은 단추로 연사' : '마우스 조준 · 좌클릭이나 Space로 연사', 0, 5);
    game.input.lock();
    game.hud.banner('공습 방어 · 세 파도를 막아라', 'ally');
  }
  override close(): void {
    if (this.on) delete document.body.dataset.sub;
    super.close();
  }
  private look(): void {
    const { yaw, pitch } = this.rules!.want;
    Object.assign(this.game.input.state, { yaw, pitch });
  }

  protected tick(dt: number): void {
    const { game } = this;
    const d = this.rules!;
    if (game.phase === 'playing') this.control(d, dt);
    d.step(dt);
    for (const e of d.events.splice(0)) this.onDefense(e, d);
    this.trails(d, dt);
    if (game.phase !== 'playing') return;
    game.sound.raid(d.siren && !d.over, d.covered ? 0.55 : 1);
    const drones = d.foes.filter((f) => f.kind === 'drone');
    const near = drones.length ? drones.reduce((a, b) => (gap(a, DEF.eye) < gap(b, DEF.eye) ? a : b)) : null;
    // 멀리서부터 들리게 가까움을 넉넉히 잡는다
    game.sound.buzz(near ? Math.min(1, buzz(drones, DEF.eye) * 1.6 + 0.12) * (d.covered ? 0.55 : 1) : 0, near ? game.distPan(near.x, near.y, near.z)[1] : 0);
  }
  private control(d: Defense, dt: number): void {
    const { input } = this.game;
    const { state, pressed } = input;
    d.aim(state.yaw, state.pitch);
    const f = this.game.assistOn && !d.cover ? this.target(d) : null;
    const lead = f && d.lead(f);
    if (lead && angleOf(sub(lead, DEF.eye), dirFromAngles(d.want.yaw, d.want.pitch)) < PULL) {
      const to = anglesTo(DEF.eye, lead);
      const k = damp(3, dt);
      d.aim(d.want.yaw + wrapAngle(to.yaw - d.want.yaw) * k, d.want.pitch + (to.pitch - d.want.pitch) * k);
    }
    this.look();
    const fire = state.fire || input.held('Space');
    if (fire !== this.was) d.trigger = this.was = fire;
    if (pressed.fire && (d.overheated || d.cover)) this.game.sound.dry();
    if (pressed.use) this.hide();
    if (pressed.pull) this.intercept();
    if (input.taps.has(SHIELD_KEY)) this.umbrella();
    if (input.taps.has(AUTO_KEY)) this.autoShield();
    pressed.fire = pressed.use = pressed.pull = false;
  }
  /** 조준점에서 가장 가까운 표적 */
  private target(d: Defense): Defense['foes'][number] | null {
    const look = dirFromAngles(d.want.yaw, d.want.pitch);
    return d.foes.reduce<Defense['foes'][number] | null>((a, b) => (!a || angleOf(sub(b, DEF.eye), look) < angleOf(sub(a, DEF.eye), look) ? b : a), null);
  }
  hide(on?: boolean): boolean {
    if (!this.on || !this.rules!.hide(on)) return false;
    this.game.sound.thud(1, 0);
    return true;
  }
  intercept(): boolean {
    if (this.on && this.rules!.intercept()) return true;
    if (this.on) this.game.sound.dry();
    return false;
  }

  /** 철우산 수동 발사: 가장 급한 낙탄 예상 포탄으로 */
  umbrella(): boolean {
    if (!this.on) return false;
    const d = this.rules!;
    if (d.umbrella()) return true;
    this.game.sound.dry();
    if (!d.over) this.ui.say(!d.shield.ammo ? '철우산 재장전 중' : d.shield.next ? '철우산 교전 중 — 잠시 뒤에' : '막을 포탄이 없습니다', d.time, 1.6);
    return false;
  }
  autoShield(on?: boolean): boolean {
    if (!this.on || this.rules!.over) return false;
    const auto = this.rules!.shield.toggle(on);
    this.game.sound.ui();
    this.ui.say(auto ? '철우산 자동 — 급한 포탄부터 스스로 쏩니다' : '철우산 수동 — 직접 쏘세요', this.rules!.time, 2.4);
    return true;
  }

  private onDefense(e: DefenseEvent, d: Defense): void {
    const { game, ui } = this;
    const { fx, sound } = game;
    switch (e.t) {
      case 'siren':
        return ui.say('공습경보 — 자리를 지키세요', d.time, 3);
      case 'wave': {
        const w = WAVES[e.no - 1]!;
        game.hud.banner(`${e.no}번째 파도 · ${w.name}`, 'enemy');
        ui.say(w.hint, d.time, 5);
        return sound.alarm();
      }
      case 'clear':
        ui.say(`${e.no}번째 파도를 막았습니다`, d.time, 3);
        return sound.captured();
      case 'shot': {
        sound.twin(d.shots % 2 ? 1 : -1);
        if (this.view) fx.muzzle(this.view.fired(), 1.5, 0);
        return this.jolt(0.16);
      }
      case 'sam':
        for (let i = 0; i < 8; i++) this.puff({ x: 5.6 + rnd(1.4), y: 1, z: 4 + rnd(1.4) }, 2.4, false, i < 3, 0, 2.6);
        return sound.rocket();
      case 'shield': {
        const { x, y, z } = SHIELD.at;
        for (let i = 0; i < 10; i++) this.puff({ x: x + rnd(1.6), y: y - 1.6 + rnd(0.6), z: z + rnd(1.6) }, 2.8, false, i < 4, 0, 3);
        this.jolt(0.12);
        return sound.interceptor(4, 0.35);
      }
      case 'shieldmiss':
        ui.say('철우산 빗나감 — 엄폐하세요', d.time, 1.6);
        return void this.flak(e.at, 0.9);
      case 'hit':
        this.sparks(e.at, 6);
        ui.hit(false);
        return sound.hit(false);
      case 'down': {
        if (e.by === 'shield') return this.burst(e.at, d);
        this.blast(e.at, e.kind === 'drone' ? 1 : 1.7);
        ui.hit(true);
        ui.say(`${FOE_NAME[e.kind]} ${e.by === 'sam' ? '요격' : '격추'}`, d.time, 1.4);
        sound.kill(true);
        const [r, pan] = game.distPan(e.at.x, e.at.y, e.at.z);
        return sound.airburst(r * 0.5, pan, true);
      }
      case 'impact': {
        const big = e.kind !== 'shell' && e.kind !== 'drone';
        fx.explosion(e.at.x, 0.2, e.at.z, true, big, big ? 1.8 : 1.15);
        for (let i = 0; i < 6; i++) this.puff({ x: e.at.x + rnd(2), y: 1 + i, z: e.at.z + rnd(2) }, big ? 5 : 3, true, i < 2, 0, 4);
        if (big) this.fires.push({ ...e.at, left: 30 });
        this.jolt(Math.min(0.9, 9 / (e.near + 6)));
        return sound.explosion(e.near * 0.6, game.distPan(e.at.x, 0, e.at.z)[1], big);
      }
      case 'hurt':
        if (e.damage < 1) return;
        ui.hurt();
        if (d.time > this.hitT) ui.warn(d.covered ? '파편 — 엄폐 중' : '피격 — 엄폐하세요', d.time, 1.4);
        this.hitT = d.time + 1;
        return sound.hurt(e.damage > 25);
      case 'overheat':
        ui.say('과열 — 식을 때까지 숨으세요', d.time, 2);
        return sound.overheat();
      case 'cooled':
        return sound.breech();
      case 'done':
        ui.say('세 파도를 모두 막았습니다', d.time, 4);
        return this.win();
      case 'fail':
        ui.say(d.hp <= 0 ? '쓰러졌습니다' : '진지가 무너졌습니다', d.time, 4);
        sound.lost();
        return this.fail();
    }
  }
  /** 요격 미사일과 포탄이 만난다: 섬광, 파편, 남는 연기 */
  private burst(at: Vec3, d: Defense): void {
    const { game, ui } = this;
    this.blast(at, 1.5);
    this.sparks(at, 16);
    game.fx.muzzle(at as THREE.Vector3, 26, 0);
    game.fx.debris(at.x, at.y, at.z, 0, 0.2, 0, 0x5a5348, 10, 0.55, 22, 3, 0, [1, 0.3, 1.6]);
    ui.hit(true);
    ui.say('철우산 요격 성공', d.time, 1.6);
    const [r, pan] = game.distPan(at.x, at.y, at.z);
    game.sound.proximity(r * 0.5, pan);
  }
  private trails(d: Defense, dt: number): void {
    if ((this.smoke -= dt) > 0) return;
    this.smoke = 0.04;
    const { fx } = this.game;
    const tail = (m: Vec3 & { vx: number; vy: number; vz: number }, size: number, color: number, life: number): void => {
      const v = Math.hypot(m.vx, m.vy, m.vz) || 1;
      for (const k of [3, 3 + v * 0.02]) fx.emit({ x: m.x - (m.vx / v) * k + rnd(0.2), y: m.y - (m.vy / v) * k + rnd(0.2), z: m.z - (m.vz / v) * k + rnd(0.2), vy: 0.5, life, size, grow: size * 0.8, color, alpha: 0.5 });
      if (size > 1.5) fx.emit({ x: m.x - (m.vx / v) * 3, y: m.y - (m.vy / v) * 3, z: m.z - (m.vz / v) * 3, life: 0.08, size: size * 1.6, color: 0xffb45a, add: 1 });
    };
    for (const f of d.foes) {
      if (f.kind === 'cruise' || f.kind === 'ballistic') tail(f, 2.3, 0xd6d8da, 2.4);
      else if (f.kind === 'shell' && f.t > f.flight * 0.45) tail(f, 1.2, 0x9a958c, 0.7);
    }
    for (const m of d.missiles) tail(m, 1.6, 0xf0e8d8, 1.8);
    for (const m of d.shield.up) tail(m, 1.9, 0xf6f2ea, 3.4);
    this.fires = this.fires.filter((f) => (f.left -= 0.04) > 0);
    for (const f of this.fires) if (Math.random() < 0.3) this.puff({ x: f.x + rnd(1.5), y: 0.8 + Math.random(), z: f.z + rnd(1.5) }, 2.6, true, true, 0, 3.4);
    // 진지가 상하면 뒤쪽 천막에서 불이 난다
    if (d.base < 60 && Math.random() < 0.35) this.puff({ x: -24 + rnd(2), y: 3, z: -8 + rnd(2) }, 4, true, true, 0, 4);
    if (d.base < 30 && Math.random() < 0.35) this.puff({ x: 23 + rnd(2), y: 3, z: -14 + rnd(2) }, 4, true, true, 0, 4);
  }

  private hud(d: Defense): SpecialHud {
    const w = d.wave ? WAVES[d.wave - 1]! : null;
    const f = d.focus;
    const lead = d.cover ? null : ((t) => t && d.lead(t))(this.target(d));
    return {
      time: d.time, stage: w ? `파도 ${d.wave}/3 · ${w.name}` : '공습 방어', count: d.state === 'wave' ? `남은 표적 ${d.left}` : d.state === 'rest' ? '숨 고르기' : '대기',
      goal: d.state === 'won' ? '세 파도를 모두 막았습니다' : d.state === 'lost' ? '방어 실패' : d.state === 'ready' ? '곧 첫 파도가 옵니다' : d.state === 'rest' ? '다음 파도를 준비하세요' : w!.hint,
      cover: { label: d.covered ? '엄폐 중' : d.cover ? '숨는 중' : '노출', safe: d.covered },
      data: [['진지', `${Math.ceil(d.base)}%`], ['요격탄', `${d.sams}`], ['격추', `${d.downed}`], ['착탄', f ? `${Math.max(0, f.flight - f.t).toFixed(1)}초` : '—']],
      gauge: { label: d.overheated ? '과열 — 식는 중' : '포신 온도', k: d.heat / 100, level: d.overheated ? 'lock' : d.heat > 70 ? 'hot' : '' },
      steps: [0, 1, 2].map((i) => (d.results[i] ? 'done' : i === d.wave - 1 && !d.over ? 'on' : '')),
      hint: this.game.input.touch ? undefined : d.cover ? 'E 나오기 · Q 요격탄' : 'E 엄폐 · Q 요격탄',
      siren: d.siren && !d.over ? '공습경보' : null, hp: d.hp, reticle: !d.over && !d.cover, lead: d.over ? null : lead,
      goals: d.over ? [] : d.shield.incoming.slice(0, 2).map((i) => ({ at: { x: i.x, y: 0.4, z: i.z }, label: `낙탄 ${i.eta.toFixed(1)}초` })),
      foes: d.over ? [] : [...d.foes].sort((a, b) => a.flight - a.t - (b.flight - b.t)).slice(0, 3).map((q) => ({ at: q, label: FOE_NAME[q.kind] })),
      a: d.cover ? '나오기' : '엄폐', b: `요격 ${d.sams}`,
    } as SpecialHud;
  }
  override record(): object {
    const d = this.rules!;
    return { sec: r2(d.time), waves: d.results.filter(Boolean).length, downed: d.downed, bySam: d.bySam, byShield: d.shield.kills, leaked: d.leaked, hp: Math.ceil(d.hp), base: Math.ceil(d.base) };
  }
  /** 남은 파도를 모두 막아 낸다 (자동 검증용) */
  complete(): boolean {
    const d = this.rules;
    if (!this.on || !d || d.over) return false;
    while (!d.over) d.clearWave();
    return true;
  }
  advance(): boolean {
    return this.on && this.rules!.clearWave();
  }
  jump(no: WaveNo): boolean {
    if (!this.on || this.rules!.over) return false;
    this.rules!.jump(no);
    return true;
  }
  hurt(n: number): boolean {
    if (!this.on || this.rules!.over) return false;
    this.rules!.hurt(n);
    return true;
  }
  /** 가장 급한 표적의 예측점을 겨눈다 (자동 검증용) */
  aimAt(): boolean {
    const d = this.rules;
    const f = this.on && d ? d.focus : null;
    const p = f && d!.lead(f);
    if (!p) return false;
    const to = anglesTo(DEF.eye, p);
    d!.aim(to.yaw, to.pitch);
    this.look();
    return true;
  }
  fire(on: boolean): boolean {
    if (!this.on || this.rules!.over) return false;
    this.rules!.trigger = on;
    return true;
  }
  camera(dt: number): void {
    const { camera } = this.game;
    const d = this.rules!;
    const j = this.shake(dt) * 0.045;
    const k = smooth(0, 1, d.duck);
    camera.position.set(0, lerp(DEF.eye.y, DEN.y, k), lerp(DEF.eye.z, DEN.z, k));
    camera.rotation.set(d.pitch * (1 - k * 0.55) + rnd(j), d.yaw * (1 - k * 0.3) + rnd(j), rnd(j) * 0.6, 'YXZ');
    this.game.setFov(this.game.input.state.ads && !d.cover ? 34 : 64);
  }
  focus(out: THREE.Vector3): void {
    out.set(0, 0, -6);
  }
  draw(dt: number, playing: boolean): void {
    if (!this.view) return;
    setAir(ENV, 'all');
    this.view.update(this.rules!, dt, NIGHT);
    if (!playing) return;
    this.ui.update(this.hud(this.rules!), this.game.camera);
    this.radar.update(this.rules!.shield, this.game.input.touch);
  }
  state() {
    const d = this.on ? this.rules : null;
    if (!d) return { state: 'idle' };
    return {
      state: d.state === 'won' ? 'won' : d.state === 'lost' ? 'lost' : 'playing', sec: r2(d.time), phase: d.state, wave: d.wave, waveName: d.wave ? WAVES[d.wave - 1]!.name : '', results: d.results, siren: d.siren,
      hp: Math.ceil(d.hp), base: Math.ceil(d.base), cover: d.cover, covered: d.covered, yaw: r2(d.yaw), pitch: r2(d.pitch), heat: Math.round(d.heat), overheated: d.overheated, interceptors: d.sams, interceptorsUp: d.missiles.length,
      shield: { ammo: d.shield.ammo, max: SHIELD.max, auto: d.shield.auto, cooldown: r2(d.shield.cooldown), fired: d.shield.fired, kills: d.shield.kills, up: d.shield.up.length, incoming: d.shield.incoming.map((i) => ({ eta: r2(i.eta), dist: r2(i.dist), x: r2(i.x), z: r2(i.z) })), active: d.shield.active },
      left: d.left, shots: d.shots, downed: d.downed, bySam: d.bySam, leaked: d.leaked, craters: d.craters.length, foes: d.foes.map((f) => ({ id: f.id, kind: f.kind, eta: r2(f.flight - f.t), ...at2(f) })),
    };
  }
}
