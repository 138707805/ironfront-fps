import * as THREE from 'three';
import { SEA_DAWN } from '../core/environment';
import { angleOf, anglesTo, clockAt, gap, sub } from '../core/flight';
import { clamp, damp, dirFromAngles, lerp, mulberry32, smooth, wrapAngle, type Vec3 } from '../core/math';
import { BOAT, CANNON, FLARE, JET, PHASE_TEXT, SITES, Sortie, type FailWhy, type ModernEvent, type ModernPhase, type Threat } from '../core/modern';
import { PHASE_CUE, Radio, type Voice } from '../core/modernradio';
import { BOOST_KEY } from '../input';
import { graphics } from '../render/graphics';
import { MODERN_LOOK } from '../render/postfx';
import type { Scene } from '../story';
import { GOAL, ModernUi } from '../ui/modern';
import { setAir } from '../view/atmosphere';
import type { ModernView } from '../view/missions/modern';
import { at2, r2, rnd, SkyMission } from './base';

/** 휴대폰에서 기수를 예측점 쪽으로 끌어 주는 각 */
const PULL = 0.13;
const LEVER = 1.6;
/** 뒤따르는 카메라: 거리와 높이(m), 순항에서의 시야각 */
const CHASE = { back: 23, up: 5.2, fov: 66 } as const;
/** 화자마다의 무전음 높이 */
const PITCH: Record<Voice, number> = { me: 1, eye: 1.28, deck: 0.78 };
const eye = new THREE.Vector3();
const to = new THREE.Vector3();

/** 현대전 · 항모 출격 */
export class ModernFront extends SkyMission<ModernView> {
  readonly env = SEA_DAWN;
  private rules: Sortie | null = null;
  private readonly ui = new ModernUi();
  private radio = new Radio();
  private cam = { yaw: 0, pitch: 0, bank: 0, back: CHASE.back as number, fov: CHASE.fov as number, shake: 0, blur: 0 };
  private sirenT = 0;
  private steamT = 0;
  private sprayT = 0;
  private cleared = false;

  get clock(): number {
    return this.rules!.time;
  }
  protected override get bare(): boolean {
    return true;
  }
  /** 무전은 막의 대사표 대신 전투의 때에 맞춰 흐른다 */
  scene(): Scene | null {
    return null;
  }
  protected async load(): Promise<ModernView> {
    const { ModernView } = await import('../view/missions/modern');
    return new ModernView(this.game.world.time, this.game.mobile);
  }

  /** 진 까닭 */
  get why(): FailWhy | null {
    return this.rules?.failed ?? null;
  }

  protected begin(): void {
    const { game } = this;
    this.rules = new Sortie(mulberry32(Date.now() % 1e6));
    this.radio = new Radio();
    this.cam = { yaw: 0, pitch: 0, bank: 0, back: CHASE.back, fov: CHASE.fov, shake: 0, blur: 0 };
    this.sirenT = this.steamT = this.sprayT = 0;
    this.cleared = this.auto = false;
    graphics.stage(true);
    game.look = MODERN_LOOK;
    game.deploy('field', 0, undefined, this.env);
    this.dress('modern', 'modern');
    this.lens(9500, 0.5);
    this.view?.reset();
    this.ui.reset();
    this.radio.say('scramble');
    this.ui.say(game.input.touch ? '갑판 정렬. 사출까지 기체가 알아서 움직입니다' : '갑판 정렬. 사출 뒤부터 마우스로 조종합니다', 0, 5);
    this.sync();
    game.input.lock();
    game.hud.banner('현대전 · 항모 출격', 'ally');
  }
  override close(): void {
    if (!this.on) return;
    super.close();
    graphics.stage(false);
    this.game.look = null;
    this.game.light();
  }

  protected tick(dt: number): void {
    const { game } = this;
    const g = this.rules!;
    const { sound } = game;
    if (game.phase === 'playing') this.control(g, dt);
    g.step(dt);
    for (const e of g.events.splice(0)) this.hear(e, g);
    this.wash(g, dt);
    if (game.phase !== 'playing') return;
    const said = this.radio.step(dt);
    if (said) sound.talkback(PITCH[said.by]);
    const k = this.pace(g);
    sound.jet(g.failed ? 0.2 : Math.max(g.throttle * 0.8, k), g.phase === 'launch' ? g.launch.burner : g.burning ? 1 : 0);
    sound.vulcan(g.firing);
    sound.rush(g.phase === 'launch' ? g.launch.speed / 220 : 0.16 + k * 0.5 + Math.abs(g.me.bank) * 0.1, 0.35 + k * 0.55);
    // 미사일이 가까울수록 경보가 잦고 높아진다
    const { on, eta, threat } = g.rwr;
    if (!on) this.sirenT = 0;
    else if ((this.sirenT -= dt) <= 0) {
      const near = 1 - clamp(eta / 7, 0, 1);
      this.sirenT = lerp(0.62, 0.17, near);
      sound.rwr(near, threat === 'sam');
    }
  }
  /** 빠르기 0..1 */
  private pace(g: Sortie): number {
    return clamp((g.me.speed - JET.slow * 0.8) / (JET.fast + JET.boost - JET.slow * 0.8), 0, 1);
  }
  private control(g: Sortie, dt: number): void {
    const { input } = this.game;
    const { state, look, pressed } = input;
    const held = (...keys: string[]): boolean => keys.some((k) => input.held(k));
    if (g.flying) {
      if (input.touch) g.steer(state.mx, state.mz);
      else {
        const bank = Number(held('KeyD', 'ArrowRight')) - Number(held('KeyA', 'ArrowLeft'));
        if (bank) state.yaw = wrapAngle(state.yaw - bank * JET.yawRate * 1.1 * dt);
        g.point(state.yaw, state.pitch);
        const lever = Number(held('KeyW', 'ArrowUp')) - Number(held('KeyS', 'ArrowDown', 'ControlLeft', 'ControlRight'));
        g.throttle = clamp(g.throttle + (lever * dt) / LEVER, 0, 1);
      }
      this.help(g, dt);
      if (pressed.use || pressed.ads) this.missile();
      if (pressed.flare) this.flare();
    }
    look.x = look.y = 0;
    this.sync();
    g.trigger = this.auto || state.fire || input.held('Space');
    g.boosting = held(BOOST_KEY, 'ShiftRight');
    pressed.fire = pressed.use = pressed.ads = pressed.flare = false;
  }
  /** 검증 훅이 당기고 있는 방아쇠 */
  private auto = false;
  /** 규칙이 가둔 겨눔을 입력에 돌려놓는다 */
  private sync(): void {
    Object.assign(this.game.input.state, this.rules!.aim);
  }
  /** 조준 보조: 예측점이나 락온할 표적이 가까우면 그쪽으로 조금 끌린다 */
  private help(g: Sortie, dt: number): void {
    const f = this.game.assistOn && g.hands ? g.focus : null;
    if (!f) return;
    const at = gap(f, g.me) < CANNON.range ? g.lead(f) ?? f : f;
    if (angleOf(sub(at, g.me), dirFromAngles(g.me.yaw, g.me.pitch)) > PULL) return;
    const want = anglesTo(g.me, at);
    const k = clamp(damp(9, dt) * 1.6, 0, 0.5);
    g.point(g.aim.yaw + wrapAngle(want.yaw - g.aim.yaw) * k, g.aim.pitch + (want.pitch - g.aim.pitch) * k);
  }

  /** 갑판의 증기와 수면을 스칠 때의 물보라 */
  private wash(g: Sortie, dt: number): void {
    const { fx } = this.game;
    const p = g.launch;
    if (g.phase === 'launch' && p.steam > 0.05 && (this.steamT -= dt) <= 0) {
      this.steamT = 0.035 / (0.35 + p.steam);
      const z = p.step === 'stroke' ? g.me.z + 6 + Math.random() * 40 : -30 - Math.random() ** 1.6 * 106;
      fx.emit({ x: BOAT.rail + rnd(0.5), y: BOAT.deck + 0.2, z: Math.min(z, -30), vx: rnd(1) + 1.2, vy: 1 + Math.random() * 2.6 * p.steam, vz: 3 + rnd(1.5), life: 1 + Math.random() * 1.5, size: 0.7 + p.steam, grow: 2.6, color: 0xe6e9ee, alpha: 0.3 + 0.25 * p.steam, drag: 0.9 });
    }
    const { me } = g;
    if (me.y < 26 && me.speed > 60 && Math.hypot(me.x, me.z) > 150 && (this.sprayT -= dt) <= 0) {
      this.sprayT = 0.02;
      for (const s of [-1, 1]) fx.emit({ x: me.x + s * (3 + Math.random() * 4), y: 0.6, z: me.z + 10 + rnd(4), vx: s * 9 + rnd(3), vy: 6 + Math.random() * 10, vz: -me.speed * 0.12, life: 0.7 + Math.random() * 0.6, size: 1, grow: 5, color: 0xe8f0f4, alpha: 0.34, gravity: 12 });
    }
  }
  private splash(p: Vec3): void {
    for (let i = 0; i < 18; i++) this.game.fx.emit({ x: p.x + rnd(3), y: 1, z: p.z + rnd(3), vx: rnd(6), vy: 14 + Math.random() * 22, vz: rnd(6), life: 1.5 + Math.random(), size: 2, grow: 4, color: 0xe8f2f6, alpha: 0.6, gravity: 15 });
  }
  private boom(p: Vec3, size: number, big = false): void {
    this.blast(p, size);
    const [d, pan] = this.game.distPan(p.x, p.y, p.z);
    this.game.sound.skyburst(d, pan, big);
    if (d < 160) this.jolt(0.7 - d / 320);
  }

  private hear(e: ModernEvent, g: Sortie): void {
    const { game, ui, radio } = this;
    const { fx, sound, hud } = game;
    switch (e.t) {
      case 'phase': {
        const cue = PHASE_CUE[e.phase];
        if (cue) radio.say(cue);
        if (e.phase === 'climb') this.sync();
        ui.say(GOAL[e.phase], g.time, 4);
        if (e.phase !== 'climb') hud.banner(PHASE_TEXT[e.phase], e.phase === 'sam' || e.phase === 'ace' ? 'enemy' : 'ally');
        return e.phase === 'sam' ? sound.order() : undefined;
      }
      case 'step':
        if (e.step === 'steam') {
          radio.say('steam');
          return sound.steam();
        }
        if (e.step === 'lock') {
          radio.say('lock');
          return sound.latch();
        }
        if (e.step === 'burner') radio.say('burner');
        if (e.step !== 'stroke') return;
        radio.say('away');
        hud.banner('사출!', 'ally');
        sound.catapult();
        return this.jolt(0.9);
      case 'land':
        if (e.step !== 'arrest') return;
        radio.say('trap');
        sound.arrest();
        for (const s of [-1, 1]) this.puff({ x: g.me.x + s * 1.6, y: BOAT.deck + 0.4, z: g.me.z + 3 }, 1.4, false, false, 0, 1.2);
        return this.jolt(0.75);
      case 'inside':
        if (e.on || this.cleared || (g.phase !== 'cloud' && g.phase !== 'intercept')) return;
        this.cleared = true;
        return void radio.say('clear');
      case 'contact':
        radio.say(e.role === 'ace' ? 'ace' : 'contact', { clock: e.clock, n: e.n });
        return sound.order();
      case 'shot':
        fx.muzzle(this.view!.muzzle(g.me), 1.1, 0);
        return this.jolt(0.1);
      case 'dry':
        ui.warn('기총 탄약 없음', g.time, 1);
        return sound.clang(4, 0);
      case 'hot':
        return ui.warn('기총 과열 — 잠시 식히세요', g.time, 1.4);
      case 'rearm':
        ui.say('예비 무장창을 열었습니다', g.time, 2.4);
        return void radio.say('rearm');
      case 'beep':
        return sound.lockBeep(e.freq, e.stage === 4);
      case 'locked':
        return void radio.say('locked', { name: e.name });
      case 'fire':
        sound.missile(6, 0);
        this.jolt(0.3);
        return void radio.say('fire');
      case 'sam': {
        const site = SITES.find((s) => gap(s, e.at) < 30) ?? e.at;
        for (let i = 0; i < 14; i++) this.puff({ x: site.x + rnd(10), y: e.at.y + rnd(3), z: site.z + rnd(10) }, 5, false, i < 6, 0, 3.6);
        return;
      }
      case 'incoming': {
        sound.missile(...game.distPan(e.m.x, e.m.y, e.m.z));
        return void radio.say(e.m.from === 'sam' ? 'sam' : 'missile', { clock: e.clock });
      }
      case 'flare':
        sound.flares(FLARE.each, FLARE.every);
        return void radio.say('flare');
      case 'noflare':
        ui.warn('플레어 없음 — 급히 꺾으세요', g.time, 1.4);
        return void radio.say('noflare');
      case 'foeflare':
        return void radio.say('foeflare');
      case 'decoyed':
        ui.say('기만 성공', g.time, 1.4);
        return void radio.say('decoyed');
      case 'evaded':
        ui.say('회피 성공', g.time, 1.4);
        return void radio.say('evaded');
      case 'burst':
        return this.boom(e.at, 1.6);
      case 'gun': {
        const from = this.view!.muzzle(e.who);
        fx.tracerLine(from, { x: e.to.x + rnd(7), y: e.to.y + rnd(5), z: e.to.z + rnd(7) }, 0xff8a4a);
        return sound.strafe(...game.distPan(from.x, from.y, from.z));
      }
      case 'hit':
        this.sparks(e.at, 6);
        ui.hit(false);
        return sound.hit(false);
      case 'kill':
        this.boom(e.who, 3.2, true);
        ui.hit(true);
        ui.say(`${g.nameOf(e.who.id)} 격추`, g.time, 2);
        sound.kill(true);
        return void radio.say(e.who.role === 'ace' ? 'acekill' : e.by === 'gun' ? 'gunkill' : 'kill', { n: e.left });
      case 'sunk':
        for (const x of [-36, -8, 24]) this.boom({ x: e.at.x + x, y: 9 + rnd(3), z: e.at.z }, 5, true);
        hud.banner('발사함 격파', 'ally');
        return void radio.say('sunk');
      case 'splash':
        return this.splash(e.at);
      case 'hurt':
        ui.pulse();
        ui.warn(e.by === 'missile' ? '미사일 피격' : '기총 피격', g.time, 1);
        sound.clang(0, 0);
        this.jolt(e.by === 'missile' ? 0.95 : 0.4);
        return void radio.say('hurt');
      case 'lowhull':
      case 'lowfuel':
      case 'time':
        ui.warn({ lowhull: '기체 손상 심각', lowfuel: '연료 부족 — 철벽으로 돌아가세요', time: '남은 시간 1분' }[e.t], g.time, 3);
        return void radio.say(e.t);
      case 'done':
        hud.banner('귀환 완료', 'ally');
        sound.captured();
        return this.win();
      case 'fail':
        radio.say('lost');
        if (e.why === 'hull') this.boom(g.me, 3, true);
        hud.banner({ hull: '기체를 잃었다', fuel: '연료 소진', time: '시간 초과' }[e.why], 'enemy');
        sound.dive(0);
        this.jolt(1);
        return this.fail();
    }
  }

  /* ---------- 카메라 ---------- */
  camera(dt: number): void {
    const { game, cam } = this;
    const g = this.rules!;
    const { me, launch, landing } = g;
    const c = game.camera;
    const trauma = this.shake(dt);
    const calm = game.still.matches ? 0 : 1;
    const k = damp(6.5, dt);
    cam.yaw = wrapAngle(cam.yaw + wrapAngle(me.yaw - cam.yaw) * k);
    cam.pitch = lerp(cam.pitch, me.pitch, k);
    cam.bank = lerp(cam.bank, me.bank, damp(5, dt));
    cam.back = lerp(cam.back, g.burning ? CHASE.back + 4 : CHASE.back, damp(3, dt));
    const f = dirFromAngles(cam.yaw, cam.pitch);
    eye.set(me.x - f.x * cam.back, me.y - f.y * cam.back + CHASE.up * Math.cos(cam.pitch), me.z - f.z * cam.back);
    c.rotation.set(cam.pitch - 0.02, cam.yaw, cam.bank * (calm ? 0.36 : 0.1), 'YXZ');
    let fov = CHASE.fov + this.pace(g) * 8 + (g.burning ? 14 : 0);
    let shake = trauma + (g.burning ? 0.16 : 0) + Math.min(0.12, g.cloud.density * 0.12);
    if (g.phase === 'launch') {
      fov = launch.fov;
      shake = Math.max(trauma, launch.shake);
      if (launch.step !== 'dip' && launch.step !== 'away') this.deckShot(g, c);
      cam.fov = fov;
    } else if (landing?.step === 'approach') {
      // 뒤 옆 높은 곳에서 갑판과 기체를 한 화면에 담는다
      eye.set(me.x + 13, me.y + 9, me.z + 27);
      this.look(c, to.set(me.x + 1, me.y - 1, me.z - 40));
      fov = 58;
      cam.fov = fov;
    } else if (landing && (landing.step === 'arrest' || landing.step === 'park')) {
      // 갑판에 선 눈으로 멈추는 기체를 맞는다
      eye.set(-15, BOAT.deck + 3.4, -4);
      this.look(c, to.set(me.x, me.y + 1, me.z));
      fov = 46;
      cam.fov = fov;
    } else cam.fov = lerp(cam.fov, fov, damp(4, dt));
    // 파도에 잠기지 않게 받친다
    eye.y = Math.max(eye.y, 3.2);
    cam.shake = Math.min(1, shake) * calm;
    const s = cam.shake;
    c.position.set(eye.x + rnd(0.16) * s, eye.y + rnd(0.2) * s, eye.z + rnd(0.1) * s);
    c.rotation.x += rnd(0.011) * s;
    c.rotation.y += rnd(0.009) * s;
    c.rotation.z += rnd(0.014) * s;
    game.setFov(cam.fov);
  }
  private look(c: THREE.PerspectiveCamera, at: THREE.Vector3): void {
    c.rotation.set(Math.atan2(at.y - eye.y, Math.hypot(at.x - eye.x, at.z - eye.z)), Math.atan2(eye.x - at.x, eye.z - at.z), 0, 'YXZ');
  }
  /** 갑판의 세 장면: 정렬은 옆에서, 셔틀은 앞바퀴 높이에서, 출력을 올리면 기체 뒤로 돌아온다 */
  private deckShot({ me, launch: { step, k } }: Sortie, c: THREE.PerspectiveCamera): void {
    const y = BOAT.deck;
    const chase = eye.clone();
    if (step === 'align') {
      eye.set(BOAT.rail - 13, y + 3.4 + k * 1.2, -12 - k * 9);
      return this.look(c, to.set(me.x, me.y + 0.6, me.z - 1));
    }
    if (step === 'steam' || step === 'lock') {
      const t = step === 'steam' ? k * 0.5 : 0.5 + k * 0.5;
      eye.set(BOAT.rail - 5.5 + t * 1.6, y + 1.1 + t * 0.5, -46 + t * 3);
      return this.look(c, to.set(BOAT.rail, y + 1.6, me.z - 3));
    }
    const t = step === 'burner' ? smooth(0, 1, k) * 0.25 : lerp(0.25, 1, smooth(0, 0.55, k));
    eye.set(lerp(me.x - 13, chase.x, t), lerp(y + 2, chase.y, t), lerp(me.z + 9, chase.z, t));
    this.look(c, to.set(me.x, lerp(y + 3.2, me.y + 2.4, t), me.z - lerp(-3, 30, t)));
  }
  focus(out: THREE.Vector3): void {
    const { x, y, z } = this.rules!.me;
    out.set(x, y, z);
  }
  draw(dt: number, playing: boolean): void {
    const { game, view, cam } = this;
    const g = this.rules!;
    const { launch, me } = g;
    const k = this.pace(g);
    const density = view ? Math.max(g.cloud.density, view.clouds.density(game.camera.position) * 0.8) : 0;
    setAir({ ...this.env, fog: this.mist(density, k, this.env.fog), lowFog: 0 }, 'all');
    const rush = g.phase === 'launch' ? { speed: 0 } : { speed: k * 0.9, boost: g.burning, yaw: -Math.sin(me.bank) * 0.85, dive: Math.max(0, -me.pitch) * k };
    if (playing) cam.blur = this.streak(rush, g.phase === 'launch' ? launch.blur : 0);
    view?.update(g, dt, game.renderer.domElement.height, game.camera);
    if (playing) this.ui.update(g, this.radio, game.camera);
  }

  record() {
    const { fuel, ...r } = this.rules!.record();
    return { ...r, fuelLeft: fuel };
  }
  /* ---------- 자동 검증용 ---------- */
  private get live(): Sortie | null {
    return this.on && !this.rules!.over ? this.rules : null;
  }
  private drain<T>(result: T): T {
    if (this.view) for (const e of this.rules!.events.splice(0)) this.hear(e, this.rules!);
    this.sync();
    return result;
  }
  stage(phase: ModernPhase): boolean {
    if (!this.live) return false;
    this.view?.reset();
    this.radio = new Radio();
    this.live.jump(phase);
    const { yaw, pitch } = this.rules!.me;
    Object.assign(this.cam, { yaw, pitch, bank: 0 });
    return this.drain(true);
  }
  skipLaunch(): boolean {
    return !!this.live && this.drain(this.live.skipLaunch());
  }
  lockOn(id?: number): number | null {
    return this.live ? this.drain(this.live.lockOn(id)) : null;
  }
  /** 비우면 당기고, false면 놓는다 */
  fire(on = true): boolean {
    if (!this.live?.flying) return false;
    this.auto = on;
    return true;
  }
  missile(): boolean {
    const g = this.live;
    if (!g?.flying) return false;
    const m = g.fire();
    if (!m && g.missilesLeft && g.lock.gauge < 1) this.ui.warn('락온이 아직입니다', g.time, 0.8);
    else if (!m && !g.missilesLeft) this.ui.warn('미사일 없음', g.time, 0.8);
    return !!m;
  }
  flare(): boolean {
    return !!this.live?.flare();
  }
  threat(kind: Threat): number | null {
    return this.live ? this.drain(this.live.threat(kind)) : null;
  }
  damage(n: number): boolean {
    if (!this.live) return false;
    this.live.damage(n);
    return this.drain(true);
  }
  kill(id: number): boolean {
    return !!this.live && this.drain(this.live.kill(id));
  }
  place(x: number, y: number, z: number): boolean {
    if (!this.live?.flying) return false;
    this.live.place(x, y, z);
    return true;
  }
  complete(): boolean {
    if (!this.live) return false;
    this.live.complete();
    if (this.view) return this.drain(true);
    this.rules!.events.length = 0;
    this.win();
    return true;
  }
  state() {
    const g = this.on ? this.rules! : null;
    const { cam, radio } = this;
    if (!g) return IDLE;
    const { me, lock, rwr, cloud } = g;
    return {
      phase: g.phase as ModernPhase | null, step: (g.phase === 'launch' ? g.launch.step : g.landing?.step ?? null) as string | null, sec: r2(g.time), left: r2(g.left),
      ...at2(me), yaw: r2(me.yaw), pitch: r2(me.pitch), bank: r2(me.bank), alt: Math.round(me.y), speed: r2(me.speed), throttle: r2(g.throttle), boost: r2(g.boost), afterburner: g.burning, fuel: r2(g.fuel), hull: Math.ceil(g.hull),
      gun: { ammo: g.ammo, heat: r2(g.heat), overheated: g.overheated, firing: g.firing, shots: g.shots, hits: g.shotsHit },
      missiles: { left: g.missilesLeft, flying: g.missiles.filter((m) => m.from === 'me').length, fired: g.missilesFired, hits: g.missileHits, lock: r2(lock.gauge), lockId: lock.id, lockTarget: lock.id === null ? '' : g.nameOf(lock.id) },
      flares: { left: g.flaresLeft, active: g.flares.filter((f) => !f.foe).length, decoys: g.decoys, deceived: g.deceived },
      rwr: { on: rwr.on, threat: rwr.threat as string | null, dist: Math.round(rwr.dist), eta: r2(rwr.eta), dir: rwr.dir, source: rwr.source },
      enemies: [...g.foes.map((f) => ({ id: f.id, role: f.role as string, hp: f.hp, state: f.state as string, dist: Math.round(gap(f, me)), clock: clockAt(wrapAngle(anglesTo(me, f).yaw - me.yaw)) })), ...(g.phase === 'sam' || g.phase === 'ace' ? [{ id: g.ship.id as number, role: 'ship', hp: g.ship.hp, state: g.ship.state as string, dist: Math.round(gap(g.ship, me)), clock: clockAt(wrapAngle(anglesTo(me, g.ship).yaw - me.yaw)) }] : [])],
      kills: g.kills, gunKills: g.gunKills, samsFired: g.samsFired, samsUp: g.samsUp, evaded: g.evaded, hitCount: g.hitCount,
      radio: radio.state, cloud: { inside: cloud.inside, density: r2(cloud.density) }, fov: r2(cam.fov), shake: r2(cam.shake), blur: r2(cam.blur), done: g.done, failed: g.failed as string | null,
    };
  }
}
/** 쉬고 있을 때도 같은 모양의 상태를 낸다 */
const IDLE = {
  phase: null as ModernPhase | null, step: null as string | null, sec: 0, left: 0, x: 0, y: 0, z: 0, yaw: 0, pitch: 0, bank: 0, alt: 0, speed: 0, throttle: 0, boost: 0, afterburner: false, fuel: 0, hull: 0,
  gun: { ammo: 0, heat: 0, overheated: false, firing: false, shots: 0, hits: 0 }, missiles: { left: 0, flying: 0, fired: 0, hits: 0, lock: 0, lockId: null as number | null, lockTarget: '' },
  flares: { left: 0, active: 0, decoys: 0, deceived: 0 }, rwr: { on: false, threat: null as string | null, dist: 0, eta: 0, dir: 0, source: '' },
  enemies: [] as { id: number; role: string; hp: number; state: string; dist: number; clock: number }[], kills: 0, gunKills: 0, samsFired: 0, samsUp: 0, evaded: 0, hitCount: 0,
  radio: { speaker: '', line: '', log: [] as { speaker: string; line: string; sec: number }[] }, cloud: { inside: false, density: 0 }, fov: 0, shake: 0, blur: 0, done: false, failed: null as string | null,
};
