import * as THREE from 'three';
import { extra } from './beach';
import { MATES } from './core/assaultcar';
import { Beachhead, muzzleOf, type BeachEvent } from './core/beachhead';
import { AT, EXIT, HATCH, IMPACT, type Cue, type CueId } from './core/landfall';
import { CRAFT, CRAFTS } from './core/landing';
import { clamp, lerp, mulberry32, smooth, wrapAngle, yawTo, type Vec3 } from './core/math';
import { PHYS } from './core/physics';
import { NESTS } from './core/resistance';
import { DRY, screenAt, SHOCK, type Screen } from './core/shellshock';
import type { GameEvent, Soldier } from './core/sim';
import type { Game } from './game';
import { LANDFALL_RADIO } from './story';
import { LandfallUi } from './ui/landfall';
import type { CabinLight } from './view/assaultcar';
import { Discs, Fleet } from './view/planes';
import type { Figure } from './view/soldiers';

/** 물보라와 탄막의 흩어짐. 규칙에는 닿지 않는다. */
const rng = mulberry32(240);
const rnd = (a: number): number => (rng() * 2 - 1) * a;
const v = new THREE.Vector3();
const TRACER = 0xffa04a;
/** 램프가 열리자마자 눈앞에서 쓰러지는 두 사람: 내려온 후방 램프 위 자리와 때(Landfall.rush) */
const FALLEN = [{ x: -66.7, z: 1.5, at: 0.2 }, { x: -66.3, z: -1.7, at: 0.42 }] as const;
/** 후방 램프가 땅에 닿는 서쪽 끝과, 분대가 차체 양옆으로 빠져나가는 자리 */
const RAMP_FOOT = CRAFTS[0].x - CRAFT.len / 2 - CRAFT.ramp;
const FLANK = 3.45;
/** 플레이어가 램프를 내려선 뒤 바라보는 쪽: 뒤쪽(바다 쪽)으로 열린 램프 밖 */
const FACING = Math.PI / 2;
/** 엄폐한 뒤 바라보는 쪽: 적이 있는 해변(+x) */
const ASHORE = -Math.PI / 2;
/** 램프가 열리기 전의 분대는 앉은 실루엣이 대신한다. 몸은 땅 밑에 둔다. */
const HIDDEN = -60;

/** 램프 윗면 높이: 경첩(차 꼬리)에서 서쪽 끝으로 내려가며 모래에 닿는다 */
const deck = (x: number): number => CRAFT.deck * clamp((x - RAMP_FOOT) / CRAFT.ramp, 0, 1);
/** 분대가 뛰는 길 go 0..1: 후방 램프로 서쪽에 내려서고, 차체 옆으로 빠져, 뱃전을 따라 해변의 제자리까지 */
function track(go: number, side: number, row: number, spot: { x: number; z: number }): { x: number; z: number } {
  const back = RAMP_FOOT + 1.8;
  const x0 = EXIT.x - 0.3 - row * 0.55;
  const z0 = side * (0.75 + (row % 2) * 0.25);
  const flank = side * (FLANK + row * 0.12);
  const [a, b, c] = [0.26, 0.46, 0.8];
  if (go < a) { const t = smooth(0, 1, go / a); return { x: lerp(x0, back, t), z: lerp(z0, side * 0.9, t) }; }
  if (go < b) { const t = smooth(0, 1, (go - a) / (b - a)); return { x: back, z: lerp(side * 0.9, flank, t) }; }
  if (go < c) { const t = smooth(0, 1, (go - b) / (c - b)); return { x: lerp(back, Math.min(spot.x, -52), t), z: flank }; }
  const t = smooth(0, 1, (go - c) / (1 - c));
  return { x: lerp(Math.min(spot.x, -52), spot.x, t), z: lerp(flank, spot.z, t) };
}
/**
 * 하차하는 분대원의 자리와 몸의 방향. 몸은 늘 뛰는 쪽을 본다: 램프 밖(바다)을 정면으로 내려와 길을 따라 돌고,
 * 제자리에 닿을 때 해변으로 돌아선다.
 */
export function sortie(go: number, side: number, row: number, spot: { x: number; z: number }): Vec3 & { yaw: number } {
  const { x, z } = track(go, side, row, spot);
  // 앞뒤로 조금 떨어진 두 자리를 이은 쪽이라 모퉁이에서 홱 꺾이지 않는다
  const [from, to] = [track(Math.max(0, go - 0.035), side, row, spot), track(Math.min(1, go + 0.035), side, row, spot)];
  const yaw = yawTo(to.x - from.x, to.z - from.z);
  return { x, y: deck(x), z, yaw: wrapAngle(yaw + wrapAngle(ASHORE - yaw) * smooth(0.94, 1, go)) };
}

/** 접안 시네마틱(core/landfall)과 쉘쇼크(core/shellshock), 해변 돌파 임무(core/beachhead)를 Game의 화면·소리·입력에 잇는다. */
export class LandfallFront {
  private readonly ui: LandfallUi;
  private squad: Soldier[] = [];
  private spots: Vec3[] = [];
  private fallen: Figure[] = [];
  /** 연출 시계. 끝난 뒤에도 렌즈가 마를 때까지 이어 센다. */
  private clock = Infinity;
  private washT = 0;
  private fireT = 0;
  private misty = false;
  private shut = false;
  /** 폭탄을 떨구는 드론. 전장 거리에서도 읽히게 크게 그린다. */
  private readonly quad = new Fleet('quad', 1, new Discs(1));

  constructor(private readonly game: Game) {
    this.ui = new LandfallUi(() => void game.skipLanding());
  }
  /** 자유 모드의 돌파 임무. 캠페인과 다중 시점은 저마다의 목표를 따른다. */
  get op(): Beachhead | null {
    const { mission } = this.game.sim;
    return mission instanceof Beachhead ? mission : null;
  }
  /** 옆의 차들이 물 위에 있어 해변의 첫 파도가 시작되지 않았다 */
  get offshore(): boolean {
    const { landing } = this.game;
    return landing.active && landing.elapsed <= 0;
  }
  private get screen(): Screen {
    return screenAt(this.clock, this.game.still.matches);
  }

  /* ---------- 시작과 끝 ---------- */
  open(): void {
    const { game } = this;
    const { sim, landing } = game;
    this.squad = sim.soldiers.filter((s) => s.brain && s.team === 'ally');
    this.spots = this.squad.map(({ x, y, z }) => ({ x, y, z }));
    this.fallen = FALLEN.map((_, i) => extra(940 + i, 'ally', { x: EXIT.x, y: HIDDEN, z: 0 }, PHYS.height));
    this.stand();
    landing.start();
    game.beach.open();
    this.op?.muster(sim);
    this.op?.watch(game.beach.holdout!.posts.filter((p) => p.kind === 'nest'));
    this.clock = this.washT = 0;
    this.fireT = 0;
    game.trauma = 0;
    // PLAY를 누른 클릭의 효력이 남아 있을 때 잠가 두어야, 끝나자마자 끊김 없이 둘러볼 수 있다
    game.input.lock();
    game.sound.cabin(true);
    game.world.scene.add(this.quad.mesh);
    this.seal(true);
    this.pose();
    this.ui.caption(['', '']);
  }
  close(): void {
    const { sound } = this.game;
    sound.carrier(null);
    sound.clearEars();
    this.clock = Infinity;
    this.squad = [];
    this.spots = [];
    this.fallen = [];
    this.seal(false);
    this.mist(1);
    this.ui.screen(null);
    this.ui.op(null, null, null, EXIT, 0);
    this.fly();
  }
  /** 플레이어는 늘 후방 램프 문턱에서 시작한다. 연출의 마지막 눈높이와 같은 자리다. */
  private stand(): void {
    const { player } = this.game.sim;
    Object.assign(player, EXIT, { vx: 0, vy: 0, vz: 0, yaw: FACING, pitch: 0, grounded: true });
  }
  /** 연출이 끝났거나 건너뛰었다: 조작을 돌려준다 */
  begin(skipped: boolean): void {
    const { game, op } = this;
    const { sim, sound } = game;
    this.pose();
    this.stand();
    sim.player.spawnAt = sim.time;
    sound.carrier(null);
    sound.clearEars();
    game.trauma = 0;
    game.post.shock = 0;
    this.seal(false);
    this.mist(1);
    this.clock = skipped ? Infinity : AT.end;
    this.ui.caption(['', '']);
    if (op) game.hud.banner(`${op.current!.name} · ${op.current!.order}`, 'ally');
  }

  /* ---------- 연출 ---------- */
  /** dt는 실제 시간이다. 세상은 landing.tempo만큼 느리게 흐른다. 끝났으면 true. */
  step(dt: number): boolean {
    const { game } = this;
    const { landing, sound } = game;
    for (const c of landing.step(dt)) this.on(c);
    this.clock = landing.t;
    if (!landing.active) return true;
    this.seal(landing.sealed);
    this.pose();
    const { t } = landing;
    const hull = landing.pose(0, game.world.time.value, undefined, game.still.matches);
    const ground = smooth(IMPACT - 0.05, IMPACT + 0.35, t);
    const load = t < IMPACT ? 0.7 : 0.35 + 0.65 * (1 - smooth(AT.ramp - 0.5, AT.ramp, t));
    sound.carrier(1 - ground, load * (t > AT.shock ? 0.4 : 1));
    const world = dt * landing.tempo;
    if (!landing.sealed) this.wash(world);
    if (t > AT.slow) this.barrage(world);
    // 짙은 새벽 안개를 뚫고 다가가, 램프가 열리면 걷힌다
    const near = smooth(HATCH.up, AT.beach, t);
    this.mist(lerp(0.62, 0.8, near) + 0.2 * smooth(AT.slow, AT.end, t), lerp(2.6, 1.7, near) - 0.7 * smooth(AT.slow, AT.end, t));
    const line = (game.tide.active ? LANDFALL_RADIO.tide : LANDFALL_RADIO.dawn).filter((r) => t >= r.at).at(-1);
    if (line && this.ui.caption(line.line)) sound.squelch();
    if (t > IMPACT && t < AT.ramp && !game.still.matches && rng() < world * 30) this.drip(hull);
    return false;
  }
  private on(c: Cue): void {
    const { game } = this;
    const { sound, fx, camera: { position: eye } } = game;
    const act: Record<CueId, () => void> = {
      hatch: () => {
        sound.clang(1, 0);
        sound.cabin(false);
      },
      flak: () => {
        game.shell(c.x!, c.z!);
        sound.farGun(rnd(0.7));
      },
      near: () => {
        game.shell(eye.x + 5.5, eye.z - 3.6);
        sound.explosion(5, -0.3, true);
        // 솟은 물이 머리 위로 쏟아진다
        for (let i = 0; i < 60; i++) fx.emit({ x: eye.x + 2.4 + rnd(2), y: eye.y + 0.4 + rng() * 3, z: eye.z + rnd(2.4), vx: -3 - rng() * 4, vy: 1 + rnd(2), vz: rnd(1.6), life: 0.9, size: 0.07 + rng() * 0.12, grow: 0.5, color: 0xe8f3f6, alpha: 0.75, gravity: 11 });
      },
      shut: () => {
        sound.clang(1, 0);
        sound.slam(0.5);
        sound.cabin(true);
      },
      breath: () => {
        sound.breath(0.85, false, 0.2);
        sound.breath(1.05, true, 0.26, 0.95);
      },
      impact: () => {
        sound.beached();
        sound.clang(3, 0.3);
        for (let i = 0; i < 26; i++) this.drip(game.landing.pose(0, game.world.time.value));
      },
      pivot: () => sound.clang(5, -0.4),
      park: () => {
        sound.clang(3, 0.1);
        sound.breath(0.6, false, 0.3);
      },
      hydraulic: () => sound.hydraulics(AT.slow + 0.1 - c.at),
      open: () => {
        sound.cabin(false);
        for (let i = 0; i < 14; i++) this.fire();
      },
      blast: () => {
        const at = { x: CRAFTS[0].x + 9.4, y: 0, z: 4.2 };
        fx.explosion(at.x, at.y, at.z, true, true);
        game.world.coast!.shell(at.x, 0, at.z, true);
        sound.explosion(6, 0.35, true);
        sound.shell(8, 0.35);
      },
      shock: () => sound.shellshock(),
      go: () => {},
    };
    act[c.id]();
  }
  /**
   * 분대는 램프가 열리는 섬광 속에서 앉은 실루엣과 바뀌어, 후방 램프로 서쪽에 내려선 뒤 차체 양옆을 돌아
   * 해변의 제자리로 흩어진다. 차체는 뱃머리를 해변에 두고 서 있으므로 램프는 적의 반대쪽으로 열린다.
   */
  private pose(): void {
    const { landing, beach } = this.game;
    const k = landing.rush;
    const out = landing.over || landing.t > AT.slow + 0.05;
    this.squad.forEach((s, i) => {
      const spot = this.spots[i]!;
      if (landing.over) return void Object.assign(s, spot, { yaw: ASHORE });
      if (!out) return void Object.assign(s, { x: EXIT.x, y: HIDDEN, z: 0 });
      const row = i >> 1;
      const side = i % 2 ? 1 : -1;
      const go = clamp((k - row * 0.07) / (1 - row * 0.07), 0, 1);
      Object.assign(s, sortie(go, side, row, spot), { height: PHYS.height });
    });
    this.fallen.forEach((f, i) => {
      const { x: tx, z, at } = FALLEN[i]!;
      if (!f.alive) return;
      const go = clamp(k / at, 0, 1);
      const x = lerp(EXIT.x - 0.6, tx, go);
      Object.assign(f, out && landing.active ? { x, y: deck(x), z: lerp(z * 0.4, z, go), yaw: yawTo(tx - EXIT.x + 0.6, z * 0.6) } : { y: HIDDEN });
      if (go < 1 || !landing.active) return;
      Object.assign(f, { alive: false, diedAt: beach.clock });
      this.game.fx.impact(x, 1.2, z, 1, 0.3, 0, 'flesh');
      this.game.sound.cry(...this.game.distPan(x, 1.4, z));
    });
  }
  get cast(): Figure[] {
    return this.fallen.filter((f) => f.y > HIDDEN);
  }
  /** 뱃머리의 물보라와 양옆으로 갈라지는 물벽, 뒤로 길게 남는 항적, 모래에 오르면 궤도가 뿌리는 모래 */
  private wash(dt: number): void {
    const { landing, fx, world: { time } } = this.game;
    for (this.washT += dt * 30; this.washT >= 1; this.washT--) {
      CRAFTS.forEach((_, i) => {
        const p = landing.pose(i, time.value);
        const s = rng() < 0.5 ? -1 : 1;
        if (p.afloat > 0.3) {
          // 물 위에서는 뱃머리(-x)가 해변(+x)을 본다: 뱃머리에서 갈라진 물벽이 양옆으로 휘어지고
          fx.emit({ x: p.x + 6.6 + rnd(0.4), y: 0.5, z: p.z + s * (1 + rng() * 1.4), vx: -1 + rnd(1), vy: 2.8 + rng() * 3.4, vz: s * (1.8 + rng() * 3.2), life: 1, size: 0.36, grow: 2.1, color: 0xf0f6f8, alpha: 0.58, gravity: 9 });
          fx.emit({ x: p.x + 5.2 + rnd(0.6), y: 0.35, z: p.z + s * (2.2 + rng() * 0.8), vx: -0.4 + rnd(0.8), vy: 1.5 + rng() * 2, vz: s * (1.2 + rng() * 2.2), life: 0.9, size: 0.28, grow: 1.9, color: 0xf4fafb, alpha: 0.5, gravity: 8 });
          // 꼬리 뒤로 길게 남는 거품 항적과 갈라지는 두 물길
          fx.emit({ x: p.x - 6.2 + rnd(0.8), y: 0.2, z: p.z + rnd(1.6), vx: -3 - rng() * 3.4, vy: 0.6 + rng(), vz: rnd(0.9), life: 2.2, size: 0.62, grow: 1.4, color: 0xe4eef2, alpha: 0.36, gravity: 1 });
          if (rng() < 0.6) fx.emit({ x: p.x - 8.5 - rng() * 4, y: 0.16, z: p.z + s * (1.4 + rng() * 2.6), vx: -2.4 - rng() * 2, vy: 0.3 + rng() * 0.5, vz: s * (0.7 + rng() * 1.2), life: 2.6, size: 0.5, grow: 1.7, color: 0xeaf2f5, alpha: 0.3, gravity: 0.5 });
        } else if (landing.off(i) > 0.05) {
          // 궤도가 모래를 밀어내며 뿌리는 모래와 남은 물기
          fx.emit({ x: p.x + rnd(5), y: 0.3, z: p.z + s * 2.8, vx: rnd(1), vy: 2 + rng() * 2, vz: s * (1 + rng() * 2), life: 0.9, size: 0.3, grow: 1.4, color: rng() < 0.5 ? 0xb79a6c : 0xe8f2f4, alpha: 0.6, gravity: 10 });
          if (rng() < 0.35) fx.emit({ x: p.x - 3 + rnd(2), y: 0.25, z: p.z + s * (2.4 + rng()), vx: rnd(0.6), vy: 1.2 + rng(), vz: s * (0.6 + rng()), life: 1.2, size: 0.34, grow: 1.5, color: rng() < 0.5 ? 0xa98d63 : 0xeef4f4, alpha: 0.42, gravity: 6 });
        }
      });
    }
  }
  /** 충격에 실내의 먼지가 떨어진다. 붉은 등에 물든 색이다. */
  private drip(hull: Vec3): void {
    this.game.fx.emit({ x: hull.x + rnd(3), y: hull.y + 2.5, z: hull.z + rnd(1.6), vx: rnd(0.3), vy: -0.4, vz: rnd(0.3), life: 1.1, size: 0.025 + rng() * 0.03, color: 0x6a3a2c, alpha: 0.7, gravity: 2.4 });
  }
  /** 램프 정면으로 쏟아지는 예광탄 */
  private barrage(dt: number): void {
    for (this.fireT += dt * 34; this.fireT >= 1; this.fireT--) this.fire();
  }
  private fire(): void {
    const { fx, sound, distPan } = this.game;
    const n = NESTS[Math.floor(rng() * NESTS.length)]!;
    const from = muzzleOf({ at: n, downT: 0 });
    v.set(from.x, from.y, from.z);
    // 적의 총은 뱃머리(경사 철갑)에 부딪히거나 그 너머 모래에 박힌다. 차체 뒤쪽으로 열린 램프는 그늘이라 닿지 않는다
    const hull = rng() < 0.55;
    const to = hull ? { x: CRAFTS[0].x + 4.4 + rnd(1.7), y: 0.5 + rng() * 2.5, z: (rng() < 0.5 ? -1 : 1) * (0.3 + rng() * 2.2) } : { x: CRAFTS[0].x + 5 + rng() * 11, y: 0.1, z: rnd(10) };
    fx.muzzle(v, 1.9, 0);
    fx.tracerLine(v, to, TRACER, 1.5);
    if (hull) fx.impact(to.x, to.y, to.z, 1, 0.4, 0, 'metal');
    else this.game.splat(to);
    const [d, pan] = distPan.call(this.game, from.x, from.y, from.z);
    if (rng() < 0.5) sound.pillbox(d * 0.5, pan);
    if (hull && rng() < 0.3) sound.ricochet(3, rnd(0.8), true);
  }
  /** 닫힌 차 안에서는 바깥 전장을 통째로 그리지 않는다. 기운 바닥으로 모래가 비쳐 들지도 않는다. */
  private seal(on: boolean): void {
    if (on !== this.shut) this.game.world.cover((this.shut = on));
  }
  private mist(k: number, haze = 1): void {
    const on = k < 1 || haze !== 1;
    if (!on && !this.misty) return;
    this.misty = on;
    this.game.dim(Math.min(1, k), undefined, haze);
  }

  /* ---------- 화면 ---------- */
  camera(dt: number): void {
    const { game } = this;
    const { landing, camera: c, still } = game;
    const t = game.world.time.value + dt;
    const q = landing.camera(t, still.matches);
    const s = this.screen;
    game.trauma = Math.max(0, game.trauma - dt * 1.5);
    const sh = still.matches ? 0 : Math.max(s.shake ** 2, game.trauma ** 2 * 0.6 * (1 - smooth(AT.end - 0.4, AT.end, landing.t)));
    const a = landing.t * 38;
    c.up.set(0, 1, 0);
    c.position.set(q.x + Math.sin(a * 0.91) * sh * 0.09, q.y + Math.sin(a * 1.19 + 1) * sh * 0.1, q.z + Math.sin(a * 1.03 + 2) * sh * 0.09);
    c.rotation.set(q.pitch + Math.sin(a * 1.1) * sh * 0.05, q.yaw + Math.sin(a * 0.83 + 2) * sh * 0.04, q.roll + s.roll + Math.sin(a * 1.27 + 4) * sh * 0.06, 'YXZ');
    game.setFov(q.fov + s.fov);
    game.post.shock = Math.max(s.shock, landing.t > AT.slow ? 0 : game.post.shock);
  }
  /** 실내의 빛. 램프가 열린 섬광 뒤에는 앉은 실루엣을 걷는다. */
  get light(): CabinLight | null {
    const { landing, still } = this.game;
    const { t } = landing;
    if (!landing.active || t > AT.slow + 0.05) return null;
    const jolt = t > IMPACT ? Math.exp(-(t - IMPACT) * 2.4) : 0;
    // 충격에 등이 깜빡인다
    const flicker = still.matches ? 1 : 1 - jolt * (0.4 + 0.4 * Math.sin(t * 47));
    return {
      red: 0.85 * flicker, door: landing.ramp,
      hatch: t < HATCH.shut ? smooth(0.7, HATCH.up, t) : 1 - smooth(HATCH.shut, HATCH.shut + 0.25, t),
      brace: Math.max(jolt, smooth(HATCH.near, HATCH.near + 0.15, t) * (1 - smooth(HATCH.shut + 0.5, HATCH.shut + 1.4, t)), smooth(AT.ramp + 0.6, AT.slow, t) * 0.5),
    };
  }
  /** 카메라가 자리를 잡은 뒤 */
  draw(dt: number): void {
    const { game, op } = this;
    const { landing, sim } = game;
    if (!landing.active) this.clock += dt;
    const live = game.phase === 'playing' || game.phase === 'paused';
    this.ui.screen(live && (landing.active || this.clock < AT.end + DRY) ? this.screen : null, landing.phase);
    const here = !!op && live && !op.done && !sim.winner;
    const on = here && !landing.active;
    this.ui.op(here ? op : null, on ? op.state(sim) : null, on ? op.goal(sim) : null, sim.player, game.input.state.yaw);
    if (op) game.hud.route = on && sim.player.alive ? [op.goal(sim)] : null;
    this.fly();
  }
  private fly(): void {
    const d = this.op?.drone;
    this.quad.begin();
    if (d) this.quad.put({ x: d.x, y: d.y, z: d.z, yaw: d.yaw, pitch: -0.12, bank: d.hp > 0 ? Math.sin(d.age * 2) * 0.08 : d.age * 5 }, null, 1.9);
    this.quad.end();
  }

  /* ---------- 돌파전 ---------- */
  hear(e: GameEvent): void {
    const { op, game } = this;
    if (!op?.drone || e.t !== 'shot' || e.who !== game.sim.player) return;
    const eye = game.sim.eye(e.who);
    if (e.impacts.some((to) => op.struck(eye, to))) game.hud.hit(false, op.drone.hp <= 0);
  }
  /** 임무가 알린 일을 화면과 소리로 옮긴다 */
  tell(): void {
    for (const e of this.op?.events.splice(0) ?? []) this.show(e);
  }
  private show(e: BeachEvent): void {
    const { game, op } = this;
    const { fx, sound, hud } = game;
    switch (e.t) {
      case 'step': {
        const s = op!.current!;
        sound.order();
        return hud.banner(`${e.no}단계 ${s.name} · ${s.order}`, 'ally');
      }
      case 'gate':
        sound.captured();
        return hud.banner(op!.current?.id === 'bunker' ? '적 진지 침묵! 거점을 점령하라' : '기관총 제압! 돌파구로!', 'ally');
      case 'mg':
        v.set(e.from.x, e.from.y, e.from.z);
        fx.muzzle(v, 1.6, 0);
        fx.tracerLine(v, e.to, TRACER, 1.4);
        return sound.pillbox(...game.distPan(e.from.x, e.from.y, e.from.z));
      case 'mortar': {
        const [d, pan] = game.distPan(e.from.x, e.from.y, e.from.z);
        v.set(e.from.x, e.from.y, e.from.z);
        fx.muzzle(v, 1.4, 0);
        sound.explosion(d * 1.6, pan);
        return hud.callout({ team: 'ally', alive: true, x: e.to.x, y: e.to.y, z: e.to.z }, '박격포! 피해!', game.sim.time);
      }
      case 'drone': {
        const [d, pan] = game.distPan(e.at.x, e.at.y, e.at.z);
        if (e.ev === 'in') {
          sound.droneAlarm(0.8);
          return hud.banner('투하 드론 접근! 쏘아 떨궈라', 'enemy');
        }
        if (e.ev === 'drop') return sound.whiz(d * 0.3, pan);
        if (e.ev === 'hit') return sound.clang(d, pan);
        if (e.ev === 'down') {
          sound.droneDown(d, pan);
          return hud.banner('드론 격추!', 'ally');
        }
        fx.explosion(e.at.x, e.at.y, e.at.z, true, false);
        return sound.droneBlast(d, pan);
      }
    }
  }

  state() {
    const { game, op } = this;
    const { landing, sim } = game;
    const s = this.screen;
    return {
      cinema: { ...landing.state(), tempo: landing.tempo, sealed: landing.sealed, mates: landing.active && landing.t <= AT.slow ? MATES.length : 0, shock: SHOCK.sec, screen: { flash: s.flash, dark: s.dark, shake: s.shake, fov: s.fov, drops: s.drops, dust: s.dust } },
      op: op && op.state(sim),
    };
  }
  /** 자동 검증용: 시네마틱의 그 초로 옮긴다 */
  seek(sec: number): boolean {
    const { game } = this;
    if (game.phase !== 'playing' || !game.landing.seek(sec)) return false;
    this.clock = game.landing.t;
    this.pose();
    return true;
  }
  /** 자동 검증용: 지금 단계를 끝낸다 */
  advance(): boolean {
    const { game, op } = this;
    if (game.phase !== 'playing' || !op || op.done) return false;
    game.skipLanding();
    return op.advance(game.sim);
  }
}
