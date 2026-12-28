import type * as THREE from 'three';
import { dropScene } from '../core/campaign10';
import type { Dialogue } from '../core/dialogue';
import { Drop, DROP, LIGHTS, PLANE_LOSS, Skirmish, WINGS, type DropEvent } from '../core/drop';
import { MOONLIT } from '../core/environment';
import { Losses, type LossEvent } from '../core/losses';
import { clamp, damp, lerp, mulberry32, smooth, wrapAngle, yawTo, type Vec3 } from '../core/math';
import { CAMPAIGN10, type Scene } from '../story';
import { DropUi } from '../ui/missions';
import { setAir } from '../view/atmosphere';
import type { DropView } from '../view/missions/drop';
import { r2, rnd, SkyMission } from './base';

/** 땅에 닿은 뒤 일어서서 총을 들기까지(초) */
const RISE = 1.5;
/** 문 안에서 둘러볼 수 있는 폭 */
const CABIN = { yaw: 1.25, pitch: [-0.75, 0.6] } as const;

/** 제7막 아군 공수 강하: 수송기 문 → 낙하산 → 지상 합류 */
export class DropFront extends SkyMission<DropView> {
  readonly env = MOONLIT;
  private rules: Drop | null = null;
  /** 정해진 때에 대공포에 떨어지는 다른 수송기 */
  private losses = new Losses(PLANE_LOSS);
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
    return new (await import('../view/missions/drop')).DropView();
  }

  protected begin(): void {
    const { game } = this;
    this.rules = new Drop(mulberry32(Date.now() % 1e6));
    this.losses = new Losses(PLANE_LOSS);
    this.fight = new Skirmish();
    this.pilot = null;
    this.rise = -1;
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
      drop.step(dt);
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
    for (const e of this.losses.step(dt)) this.wing(e);
    if (drop.phase !== 'ground') this.barrage(drop, dt);
    if (playing) this.noise(drop, dt);
  }
  /** 다른 수송기의 자리 */
  private at = (id: number): Vec3 => this.view!.transport(id, this.losses, this.game.world.time.value);
  /** 편대 둘레에서 터지는 대공포와 땅에서 솟는 예광탄. 나를 노리는 예광탄은 규칙(core/drop)이 따로 쏜다. */
  private barrage(drop: Drop, dt: number): void {
    this.burn(dt, this.losses, this.at);
    const near = WINGS.map((_, id) => id).filter((id) => !this.losses.down(id)).map(this.at).sort((a, b) => Math.abs(a.x - drop.x) - Math.abs(b.x - drop.x))[0];
    if (!near || Math.abs(near.x - drop.x) > 260) return;
    if ((this.flakT -= dt) <= 0) {
      this.flakT = 0.28 + Math.random() * 0.5;
      if (this.flak({ x: near.x + rnd(46), y: near.y + rnd(16), z: near.z + rnd(24) }, 0.8 + Math.random() * 0.5) < 60) this.jolt(0.2);
    }
    if ((this.streamT -= dt) > 0) return;
    // 여섯 발에 한 번 숨을 고른다
    this.streamT = Math.random() < 0.16 ? 0.7 : 0.1;
    const { x, z } = LIGHTS[Math.floor(drop.time / 3) % LIGHTS.length]!;
    this.game.fx.tracerLine(this.view!.point({ x: x + 5, y: 1, z: z + 3 }), { x: near.x + 8 + rnd(16), y: near.y + rnd(12), z: near.z + rnd(16) }, Math.floor(drop.time / 3) % 2 ? 0x18ff38 : 0xff3008, 2.4);
  }
  /** 다른 수송기가 맞고, 줄을 벗어나고, 들판에 부딪힌다 */
  private wing({ t, id }: LossEvent): void {
    const { game, ui } = this;
    if (!this.view || this.rules!.phase === 'ground') return;
    const at = this.at(id);
    const [d, pan] = game.distPan(at.x, at.y, at.z);
    if (t === 'blast') return this.crash(at);
    this.blast(at, t === 'hit' ? 1.6 : 1);
    if (t === 'fall') return game.sound.strafe(d, pan);
    game.sound.airburst(d, pan, true);
    this.jolt(0.4);
    ui.warn('아군 수송기 피격', this.rules!.time);
    this.chat(CAMPAIGN10.lines.carrier);
  }
  private control(drop: Drop, dt: number): void {
    const { input } = this.game;
    const { state, pressed } = input;
    if (drop.phase === 'plane') {
      state.yaw = clamp(state.yaw, -CABIN.yaw, CABIN.yaw);
      state.pitch = clamp(state.pitch, ...CABIN.pitch);
      if (!pressed.fire) return;
      pressed.fire = false;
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
      sound.props('transport', 1 - drop.door * 0.25);
      return sound.rush(0.12 + drop.door * 0.7, 0.4);
    }
    if (drop.phase === 'ground') {
      sound.props(null);
      return sound.rush(null);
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
        this.jolt(0.9);
        return sound.canopy(0, 0);
      case 'lit':
        ui.warn('서치라이트 · 예광탄', drop.time);
        return sound.warn(0.4);
      case 'dark':
        return ui.say('빛에서 벗어났다', drop.time, 1.4);
      case 'tracer': {
        const from = this.view!.point(e.from);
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
    if (drop.phase === 'plane') {
      // 문 앞에 서서 흔들리는 기체에 몸을 맡긴다
      c.position.set(drop.x + Math.sin(t * 1.3) * 0.015 * calm, drop.alt + 1.62 + Math.sin(t * 7) * 0.006 * calm + rnd(0.03) * s, drop.z + lerp(0.42, -0.2, smooth(DROP.green, DROP.green + 1, drop.t)));
      c.rotation.set(i.pitch + rnd(0.02) * s, i.yaw + rnd(0.02) * s, Math.sin(t * 0.9) * 0.018 * calm, 'YXZ');
      return game.setFov(74);
    }
    if (drop.phase === 'fall') {
      const k = smooth(0, 0.6, drop.t);
      const swing = drop.canopy * calm;
      // 자유 낙하 동안에는 몸이 굴렀다가 낙하산이 펴지며 바로 선다
      const tumble = (1 - drop.canopy) * calm * Math.sin(Math.min(1, drop.t / 1.5) * Math.PI);
      c.position.set(drop.x + Math.sin(t * 0.8) * 0.3 * swing, drop.alt + lerp(1.62, 1.55, k), drop.z - (1 - k) * 0.2 + Math.cos(t * 0.7) * 0.25 * swing);
      const lean = (drop.vx * Math.cos(i.yaw) - drop.vz * Math.sin(i.yaw)) * 0.016 * drop.canopy;
      c.rotation.set(i.pitch - tumble * 0.5 + Math.sin(t * 0.8) * 0.03 * swing + rnd(0.05) * s, i.yaw + rnd(0.04) * s, -lean + Math.sin(t * 0.63) * 0.04 * swing + tumble * 0.4, 'YXZ');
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
    this.view?.update(drop, dt, game.world.time.value, this.rise < 0 ? 0 : this.rise + (this.manned ? 0 : 1 + game.sim.time), game.camera, this.losses);
    if (playing) this.ui.update(drop, game.camera, this.manned ? null : this.fight.foesLeft(game.sim), this.manned);
  }

  record() {
    const drop = this.rules!;
    const { player: { kills, deaths }, time } = this.game.sim;
    return { error: r2(Math.max(0, drop.error)), inside: drop.inside ? 1 : 0, kills, deaths, sec: drop.time + time };
  }
  /* ---------- 자동 검증용 ---------- */
  private get airborne(): Drop | null {
    return this.on && this.rules!.phase !== 'ground' ? this.rules : null;
  }
  private drain(): void {
    for (const e of this.rules!.events.splice(0)) if (this.view || e.t === 'land') this.on7(e, this.rules!);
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
  /** 빛에 드러난 정도를 0..1로 바로 정한다 */
  expose(n = 1): boolean {
    const drop = this.airborne;
    if (drop?.phase !== 'fall') return false;
    drop.expose = clamp(n, 0, 1);
    return true;
  }
  complete(): boolean {
    if (!this.on || this.won) return false;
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
    const planes = WINGS.map((_, id) => ({ id, hit: this.on && this.losses.hit(id), down: this.on && this.losses.down(id) }));
    const drop = this.on ? this.rules! : null;
    if (!drop) return { active: false, phase: 'plane', alt: 0, x: 0, z: 0, door: 0, green: false, canopy: 0, distance: 0, error: -1, inside: false, expose: 0, hp: 0, wind: { x: 0, z: 0 }, lights: [], foes: 0, done: false, failed: false, sec: 0, planes };
    const { sim } = this.game;
    return {
      active: true, phase: drop.phase, alt: r2(drop.alt), x: r2(drop.x), z: r2(drop.z), vx: r2(drop.vx), vy: r2(drop.vy), vz: r2(drop.vz), door: r2(drop.door), green: drop.green, canopy: r2(drop.canopy),
      zone: { ...DROP.zone }, distance: r2(drop.distance), error: r2(drop.error), inside: drop.inside, expose: r2(drop.expose), hp: Math.ceil(drop.hp),
      wind: { x: r2(drop.wind.x), z: r2(drop.wind.z) }, lights: drop.lights.map((l) => ({ x: l.x, z: l.z, tracking: l.tracking })),
      manned: this.manned, foes: this.fight.foesLeft(sim), kills: sim.player.kills, deaths: sim.player.deaths, done: this.fight.done, failed: sim.winner === 'enemy', sec: r2(drop.time + sim.time), planes,
    };
  }
}
