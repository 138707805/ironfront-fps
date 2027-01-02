import { makeBody } from './physics';
import { POSTS } from './assault';
import { lob } from './explosion';
import { BREAKERS, MORTAR, SHORE, WALL, WRECKS } from './landmap';
import { CRAFT, CRAFTS } from './landing';
import { clamp, damp, lerp, type Team, type Vec3 } from './math';
import { chestOf } from './pillbox';
import { NESTS } from './resistance';
import type { Mission, Sim, Soldier } from './sim';
import { blocked, rayWorld, type Solid } from './solids';
import type { Point } from './conquest';
import type { StageNo } from './frontline';

/**
 * 램프에서 뛰어내린 뒤의 돌파전. 거점과 전선(core/frontline)의 규칙은 그대로 두고, 그 위에 목표 사슬과
 * 해변의 위협(기관총 화망·박격포·투하 드론), 증원의 수를 얹는다. 자유 모드의 해안 상륙작전에서만 쓴다.
 */
export type StepId = 'ashore' | 'cover' | 'seawall' | 'bunker';
export const STEPS: readonly { readonly id: StepId; readonly name: string; readonly order: string }[] = [
  { id: 'ashore', name: '해변 하선', order: '물가를 벗어나 모래밭으로!' },
  { id: 'cover', name: '첫 엄폐물', order: '엄폐물 뒤에 붙어라!' },
  { id: 'seawall', name: '방파제 돌파', order: '기관총을 제압하고 돌파구로!' },
  { id: 'bunker', name: '해안 벙커 소탕', order: '벙커와 지휘 진지를 소탕하라!' },
];
export const LANDOP = {
  /** 이만큼 올라오면 하선, 이만큼 가면 엄폐물을 거치지 않았어도 다음 단계로 친다 */
  ashore: SHORE + 1.5,
  inland: -30,
  /** 방파제의 돌파구와, 그곳을 지났다고 보는 x */
  breach: { x: (WALL.x0 + WALL.x1) / 2, y: 0, z: 0 },
  through: WALL.x1 + 0.6,
  /** 전선마다 길이 열리는 데 필요한 제압. 그 전에는 거점이 넘어오지 않는다. */
  gate: { need: [14, 9, 9], kill: 1, mate: 0.4, nest: 1.5, pillbox: 4 },
  /** 전선마다 나올 적의 수와, 한꺼번에 서 있는 수, 한 명씩 채우는 간격(초) */
  foes: [28, 17, 17],
  cap: 9,
  refill: 2.6,
  /** 기관총 화망: 노출되고 이만큼(초) 지나면 맞기 시작한다 */
  mg: { reach: 46, warm: 1.1, cool: 1.6, every: 0.32, damage: 15 },
  mortar: { first: 8.5, gap: [7, 10.5], flight: 2.5, miss: [2.8, 6.5], near: 10, far: 72 },
  drone: { at: [16, 0], hp: 3, height: 9.5, orbit: 8, speed: 7.5, drop: [5.5, 8], loads: 4, size: 0.85 },
  /** 몸을 가려 준다고 보는 거리와 눈높이 */
  shield: { reach: 1.9, height: 0.6 },
} as const;

export type CoverState = 'hot' | 'safe' | 'open';
/** 다음 엄폐물: 서야 할 자리와 이름 */
export interface Shelter extends Vec3 {
  name: string;
}
/** 화면과 소리로 옮길 일들 */
export type BeachEvent =
  | { t: 'step'; id: StepId; no: number }
  | { t: 'gate' }
  | { t: 'mg'; from: Vec3; to: Vec3 }
  | { t: 'mortar'; from: Vec3; to: Vec3 }
  | { t: 'drone'; ev: 'in' | 'drop' | 'hit' | 'down' | 'crash'; at: Vec3 };
/** 방벽 위 기관총 자리. core/resistance의 Post가 그대로 들어온다. */
export interface Gun {
  readonly at: Vec3;
  downT: number;
}
export interface Raider extends Vec3 {
  yaw: number;
  hp: number;
  loads: number;
  wait: number;
  age: number;
  vy: number;
}

/** 방벽 위 기관총의 총구 */
export const muzzleOf = ({ at }: Gun): Vec3 => ({ x: at.x - 1.6, y: at.y + 0.7, z: at.z });
const inside = (s: Solid, x: number, y: number, z: number, r: number): boolean => x > s.x0 - r && x < s.x1 + r && z > s.z0 - r && z < s.z1 + r && y > s.y0 - 0.1 && y < s.y1;

/** 그 자리에서 적이 있는 쪽으로 몸을 가려 주는 단단한 것이 있는지 */
export function shielded(at: Vec3, solids: readonly Solid[], toward: Vec3 = { x: at.x + 30, y: 0, z: at.z }): boolean {
  const { reach, height } = LANDOP.shield;
  const o = { x: at.x, y: at.y + height, z: at.z };
  const l = Math.hypot(toward.x - at.x, toward.z - at.z) || 1;
  const hit = rayWorld(o, { x: (toward.x - at.x) / l, y: 0, z: (toward.z - at.z) / l }, reach, solids);
  return !!hit?.solid && !hit.solid.ramp;
}
/** 플레이어가 탄 상륙돌격차의 몸 안: 그 차체는 엄폐물이 아니라 타고 내린 차다 */
const ownCraft = (x: number, z: number): boolean => CRAFTS.some((c) => Math.abs(x - c.x) < CRAFT.len / 2 + 1.2 && Math.abs(z - c.z) < CRAFT.wid / 2 + 0.8);
/** 이름표: 멈춰 선 장갑차와 방파제 블록은 따로 부른다 */
function nameOf(s: Solid): string {
  const [x, z] = [(s.x0 + s.x1) / 2, (s.z0 + s.z1) / 2];
  if (s.mat === 'metal' && CRAFTS.some((c) => Math.abs(c.x - x) < 7.2 && Math.abs(c.z - z) < 3)) return '상륙돌격차';
  if (s.mat === 'metal' && WRECKS.some((w) => Math.abs(w.x - x) < 7.2 && Math.abs(w.z - z) < 3)) return '멈춰 선 장갑차';
  if (BREAKERS.some((b) => Math.abs(b.x - x) < 0.2 && Math.abs(b.z - z) < 0.2)) return '방파제 블록';
  return s.mat === 'sand' ? '모래주머니' : s.mat === 'concrete' ? '콘크리트 방벽' : s.mat === 'metal' ? '철재 장애물' : '엄폐물';
}
/** 앞쪽에서 가장 가까운 엄폐물. 서쪽 면에 바짝 붙은 자리를 준다. */
export function nextShelter(me: Vec3, solids: readonly Solid[], limit = Infinity): Shelter | null {
  const list = solids.flatMap((s) => {
    const x = s.x0 - 0.75;
    if (s.ramp || Math.abs(s.y0 - me.y) > 0.5 || s.y1 - me.y < 0.75 || s.y1 - me.y > 5 || s.z1 - s.z0 < 0.9 || x < me.x + 2 || x > Math.min(limit, me.x + 24)) return [];
    const z = clamp(me.z, s.z0 + 0.45, s.z1 - 0.45);
    if (Math.abs(z - me.z) > 14 || ownCraft(x, z)) return [];
    return [{ s, x, z, cost: Math.hypot(x - me.x, z - me.z) + Math.abs(z - me.z) * 0.6 }];
  }).sort((a, b) => a.cost - b.cost);
  const spot = list.find(({ x, z }) => !solids.some((o) => inside(o, x, me.y + 0.5, z, 0.32)) && shielded({ x, y: me.y, z }, solids));
  return spot ? { x: spot.x, y: me.y, z: spot.z, name: nameOf(spot.s) } : null;
}

export class Beachhead implements Mission {
  /** 지금 단계의 차례(0부터). STEPS.length면 모두 끝났다. */
  at = 0;
  t = 0;
  suppression = 0;
  cover: CoverState = 'open';
  next: Shelter | null = null;
  /** 기관총에 드러나 있던 시간 */
  heat = 0;
  drone: Raider | null = null;
  shells = 0;
  downed = 0;
  readonly events: BeachEvent[] = [];
  /** 방벽 위 기관총. 해변의 연출(core/resistance)이 돌면 그 자리들로 갈아 끼운다. */
  guns: readonly Gun[] = NESTS.map((at) => ({ at, downT: 0 }));
  private mustered = false;
  private stage: StageNo = 1;
  private reserve = 0;
  private refillT = 0;
  private hurtT = 0;
  private mortarT: number = LANDOP.mortar.first;
  private scoutT = 0;
  private quiet: boolean[] = [];
  private broke = 0;
  private kills = 0;
  private deaths = 0;
  private opened = false;
  /** 다음 드론이 올 때. 해변에서 한 번, 벙커 앞에서 한 번. */
  private raids: number[] = [LANDOP.drone.at[0]];
  private crew: Soldier | null = null;

  live(points: readonly Point[]): readonly Point[] {
    return [points[this.stage - 1]!];
  }
  get current(): (typeof STEPS)[number] | null {
    return STEPS[this.at] ?? null;
  }
  get done(): boolean {
    return this.at >= STEPS.length;
  }
  get gate(): boolean {
    return this.opened;
  }
  get need(): number {
    return LANDOP.gate.need[this.stage - 1]!;
  }
  private foesOf(sim: Sim): Soldier[] {
    return sim.soldiers.filter((s) => s.team === 'enemy');
  }
  /** 남은 적: 서 있는 수와 이 단계에 더 올 수 */
  left(sim: Sim): number {
    return this.foesOf(sim).filter((s) => s.alive).length + this.reserve;
  }

  /** 첫 적을 진지에 세우고 연막을 친다. 램프가 열리기 전에 부르면 해변에 이미 서 있다. */
  muster(sim: Sim): void {
    if (this.mustered) return;
    this.mustered = true;
    this.reserve = LANDOP.foes[0];
    const list = this.foesOf(sim);
    [...POSTS, [MORTAR.x + 1.2, MORTAR.z] as const].forEach(([x, z], i) => {
      const s = list[i]!;
      sim.spawn(s, true);
      const n = sim.nav.nodes[sim.nav.nearest({ x, y: 0, z })]!;
      Object.assign(s, makeBody(n.x, n.y, n.z), { yaw: Math.PI / 2 });
      this.reserve--;
    });
    // 마지막 한 명은 박격포를 맡아 자리를 뜨지 않는다
    this.crew = list[POSTS.length]!;
    this.crew.brain!.post = { x: this.crew.x, y: 0, z: this.crew.z, r: 1.6 };
    sim.smoke.add({ x: -39, y: 0, z: -5.5 }, 6, 30);
    sim.smoke.add({ x: -35.5, y: 0, z: 9 }, 6, 26);
    this.deaths = list.reduce((n, s) => n + s.deaths, 0);
    this.kills = sim.player.kills;
    this.broke = sim.pillboxes.filter((b) => !b.alive).length;
    this.quiet = this.guns.map((g) => g.downT > 0);
  }
  /** 해변의 연출이 세운 기관총 자리를 따라간다 */
  watch(guns: readonly Gun[]): void {
    this.guns = guns;
    this.quiet = guns.map((g) => g.downT > 0);
  }
  get mortarUp(): boolean {
    return !!this.crew?.alive && this.stage < 3;
  }

  step(sim: Sim, dt: number): void {
    this.muster(sim);
    this.t += dt;
    const f = sim.front!;
    if (f.stage !== this.stage) {
      // 다음 전선: 남은 증원은 버리고 새로 센다
      this.stage = f.stage;
      this.reserve = LANDOP.foes[this.stage - 1]!;
      this.suppression = 0;
      this.opened = false;
    }
    this.count(sim);
    // 아직 버티는 적이 있으면 거점은 절반까지만 기운다
    if (!this.opened) f.open.value = Math.min(f.open.value, -0.05);
    this.refill(sim, dt);
    this.mg(sim, dt);
    this.mortar(sim, dt);
    this.raid(sim, dt);
    this.progress(sim, f.stage, f.done);
    if ((this.scoutT -= dt) > 0) return;
    this.scoutT = 0.25;
    const p = sim.player;
    // 방벽을 넘기 전에는 벽 너머의 것을 가리키지 않는다
    this.next = p.alive ? nextShelter(p, sim.solids, this.stage === 1 ? WALL.x0 : Infinity) : null;
  }

  /** 제압을 센다 */
  private count(sim: Sim): void {
    const { gate } = LANDOP;
    const deaths = this.foesOf(sim).reduce((n, s) => n + s.deaths, 0);
    const mine = sim.player.kills - this.kills;
    const mates = Math.max(0, deaths - this.deaths - mine);
    const broke = sim.pillboxes.filter((b) => !b.alive).length;
    let nests = 0;
    this.guns.forEach((g, i) => {
      const down = g.downT > 0;
      if (down && !this.quiet[i]) nests++;
      this.quiet[i] = down;
    });
    this.downed += mine + mates;
    this.suppression += mine * gate.kill + mates * gate.mate + nests * gate.nest + (broke - this.broke) * gate.pillbox;
    [this.kills, this.deaths, this.broke] = [sim.player.kills, deaths, broke];
    if (this.opened || (this.suppression < this.need && this.left(sim) > 0)) return;
    this.opened = true;
    this.events.push({ t: 'gate' });
  }
  private refill(sim: Sim, dt: number): void {
    if ((this.refillT -= dt) > 0 || this.reserve <= 0 || sim.front!.done) return;
    const list = this.foesOf(sim);
    if (list.filter((s) => s.alive).length >= LANDOP.cap) return;
    const s = list.find((q) => !q.alive && sim.time - q.diedAt > 2);
    if (!s) return;
    this.refillT = LANDOP.refill;
    this.reserve--;
    sim.spawn(s, true);
  }

  /** 플레이어가 화망에 드러났는지. 드러난 채 머물면 맞는다. HUD의 엄폐 표시도 이 판정 하나를 쓴다. */
  private mg(sim: Sim, dt: number): void {
    const p = sim.player;
    const { mg } = LANDOP;
    if (!p.alive) {
      this.heat = 0;
      this.cover = 'open';
      return;
    }
    const chest = chestOf(p);
    const sees = (o: Vec3): boolean => Math.hypot(o.x - p.x, o.z - p.z) < mg.reach && !blocked(o, chest, sim.solids) && (sim.smoke.idle || sim.smoke.coverage(o, chest) < 0.6);
    const gun = this.stage === 1 ? this.guns.find((g) => !(g.downT > 0) && sees(muzzleOf(g))) : undefined;
    const box = sim.pillboxes.find((b) => b.alive && b.active && b.inSight);
    const from = gun ? muzzleOf(gun) : (box?.def ?? null);
    this.cover = from ? 'hot' : shielded(p, sim.solids) ? 'safe' : 'open';
    this.heat = clamp(this.heat + (from ? dt : -dt * mg.cool), 0, mg.warm + 1);
    // 토치카의 사격은 Sim이 스스로 쏜다. 여기서는 방벽 위 기관총만 맡는다.
    if (!gun || sim.sheltered || this.heat < mg.warm || (this.hurtT -= dt) > 0) return;
    this.hurtT = mg.every;
    const o = muzzleOf(gun);
    Object.assign(sim.gunner, o);
    this.events.push({ t: 'mg', from: o, to: chest });
    sim.damage(p, mg.damage, sim.gunner, false, 'pillbox', o);
  }

  private mortar(sim: Sim, dt: number): void {
    const { mortar } = LANDOP;
    if (!this.mortarUp || (this.mortarT -= dt) > 0) return;
    const p = sim.player;
    const d = Math.hypot(p.x - MORTAR.x, p.z - MORTAR.z);
    this.mortarT = lerp(...(mortar.gap as readonly [number, number]), sim.rng());
    if (!p.alive || sim.sheltered || d < mortar.near || d > mortar.far) return;
    const a = sim.rng() * Math.PI * 2;
    const r = lerp(...(mortar.miss as readonly [number, number]), sim.rng());
    const x = p.x + Math.cos(a) * r;
    const from = { x: MORTAR.x - 0.6, y: 1.5, z: MORTAR.z };
    // 방벽 위에 걸리지 않게 해변에 있는 동안에는 벽 앞에 떨어뜨린다
    const to = { x: p.x < WALL.x0 ? Math.min(x, WALL.x0 - 1.5) : x, y: p.y + 0.15, z: p.z + Math.sin(a) * r };
    this.shells++;
    Object.assign(sim.gunner, from);
    sim.launch(sim.gunner, { ...from, ...lob(from, to, mortar.flight), fuse: mortar.flight + 0.05 });
    this.events.push({ t: 'mortar', from, to });
  }

  /** 폭탄을 떨구는 네 날개 드론. 총으로 세 발 맞히면 떨어진다. */
  private raid(sim: Sim, dt: number): void {
    const { drone: how } = LANDOP;
    const p = sim.player;
    if (!this.drone) {
      if (!this.raids.length || this.t < this.raids[0]! || !p.alive || sim.front!.done) return;
      this.raids.shift();
      this.drone = { x: p.x + 46, y: p.y + how.height + 7, z: p.z + (sim.rng() < 0.5 ? -24 : 24), yaw: 0, hp: how.hp, loads: how.loads, wait: 4, age: 0, vy: 0 };
      this.events.push({ t: 'drone', ev: 'in', at: { ...this.drone } });
      return;
    }
    const d = this.drone;
    d.age += dt;
    if (d.hp <= 0) {
      d.vy -= 9 * dt;
      d.y += d.vy * dt;
      d.x += Math.sin(d.age * 7) * dt * 3;
      d.yaw += dt * 9;
      const floor = rayWorld({ x: d.x, y: d.y + 1, z: d.z }, { x: 0, y: -1, z: 0 }, 60, sim.solids);
      if (d.y > (floor ? d.y + 1 - floor.t : 0) + 0.2 && d.y > 0.2) return;
      this.events.push({ t: 'drone', ev: 'crash', at: { x: d.x, y: Math.max(0, d.y), z: d.z } });
      this.drone = null;
      return;
    }
    const gone = d.loads <= 0 || !p.alive;
    const a = d.age * 0.55;
    const [tx, tz] = gone ? [p.x + 70, d.z] : [p.x + Math.cos(a) * how.orbit, p.z + Math.sin(a) * how.orbit];
    const [dx, dz] = [tx - d.x, tz - d.z];
    const l = Math.hypot(dx, dz) || 1;
    const v = Math.min(l, how.speed * dt * (l > 14 ? 1.7 : 1));
    d.x += (dx / l) * v;
    d.z += (dz / l) * v;
    d.y += (p.y + how.height + Math.sin(d.age * 1.7) * 0.5 + (gone ? 9 : 0) - d.y) * damp(1.2, dt);
    d.yaw = Math.atan2(-dx, -dz);
    if (gone) {
      if (l < 6 || d.age > 60) this.drone = null;
      return;
    }
    const flat = Math.hypot(d.x - p.x, d.z - p.z);
    if ((d.wait -= dt) > 0 || flat > how.orbit + 3 || sim.sheltered) return;
    d.wait = lerp(...(how.drop as readonly [number, number]), sim.rng());
    d.loads--;
    // 도는 자리에서 플레이어 쪽으로 던지듯 떨군다. 지붕 아래면 지붕이 막는다.
    const from = { x: d.x, y: d.y - 0.5, z: d.z };
    const to = { x: p.x + (sim.rng() - 0.5) * 7, y: p.y + 0.15, z: p.z + (sim.rng() - 0.5) * 7 };
    const fall = 1.7;
    Object.assign(sim.gunner, from);
    sim.launch(sim.gunner, { ...from, ...lob(from, to, fall), fuse: fall + 0.35 });
    this.events.push({ t: 'drone', ev: 'drop', at: from });
  }
  /** 플레이어의 탄이 드론을 스쳤으면 true. from에서 to까지의 선분으로 잰다. */
  struck(from: Vec3, to: Vec3): boolean {
    const d = this.drone;
    if (!d || d.hp <= 0) return false;
    const v = { x: to.x - from.x, y: to.y - from.y, z: to.z - from.z };
    const len = v.x ** 2 + v.y ** 2 + v.z ** 2 || 1;
    const k = clamp(((d.x - from.x) * v.x + (d.y - from.y) * v.y + (d.z - from.z) * v.z) / len, 0, 1);
    if (Math.hypot(from.x + v.x * k - d.x, from.y + v.y * k - d.y, from.z + v.z * k - d.z) > LANDOP.drone.size) return false;
    const down = --d.hp <= 0;
    this.events.push({ t: 'drone', ev: down ? 'down' : 'hit', at: { x: d.x, y: d.y, z: d.z } });
    return true;
  }

  private progress(sim: Sim, stage: StageNo, done: boolean): void {
    const p = sim.player;
    // 동료들이 먼저 끝냈으면 플레이어가 어디에 있든 사슬도 끝난다
    if (done) this.at = STEPS.length;
    const here = (): boolean => {
      switch (STEPS[this.at]?.id) {
        case 'ashore':
          return p.x > LANDOP.ashore;
        case 'cover':
          return stage > 1 || p.x > LANDOP.inland || (this.cover === 'safe' && p.grounded);
        case 'seawall':
          return stage > 2 || ((this.opened || stage > 1) && p.x > LANDOP.through);
        default:
          return false;
      }
    };
    while (this.at < STEPS.length && p.alive && here()) {
      const { id } = STEPS[this.at]!;
      this.at++;
      if (id === 'seawall') {
        // 돌파구를 지났으면 해변은 우리 것이다: 거점 하나에 매달려 멈추지 않게 전선을 함께 넘긴다
        if (sim.front!.stage === 1) sim.captureStage(1);
        this.raids.push(this.t + 12);
      }
      const next = STEPS[this.at];
      if (next) this.events.push({ t: 'step', id: next.id, no: this.at + 1 });
    }
  }

  /** 지금 가야 할 곳과 이름 */
  goal(sim: Sim): Vec3 & { name: string } {
    const p = sim.player;
    switch (STEPS[this.at]?.id) {
      case 'ashore':
        return { x: LANDOP.ashore + 1, y: 0, z: p.z, name: '모래밭' };
      case 'cover':
        return this.next ?? { x: LANDOP.inland, y: 0, z: 0, name: '앞쪽 모래밭' };
      case 'seawall': {
        if (this.opened || this.stage > 1) return { ...LANDOP.breach, name: '방파제 돌파구' };
        const gap = (q: Vec3): number => Math.hypot(q.x - p.x, q.z - p.z);
        const guns = this.guns.filter((g) => !(g.downT > 0)).map((g) => ({ ...g.at, name: '기관총 진지' }));
        const foes = this.foesOf(sim).filter((s) => s.alive).map(({ x, y, z }) => ({ x, y, z, name: '적 보병' }));
        return [...guns, ...foes].sort((a, b) => gap(a) - gap(b))[0] ?? { ...LANDOP.breach, name: '방파제 돌파구' };
      }
      default: {
        const { x, y, z } = sim.front!.open;
        return { x, y, z, name: this.stage > 2 ? '지휘 진지' : '해안 벙커' };
      }
    }
  }
  judge(sim: Sim): Team | null {
    return sim.front!.done ? 'ally' : sim.tickets.ally <= 0 ? 'enemy' : null;
  }
  /** 다음 드론을 지금 부른다 (자동 검증용) */
  scramble(): boolean {
    if (this.drone || this.done) return false;
    this.raids.unshift(0);
    return true;
  }
  /** 지금 단계를 바로 끝낸다 (자동 검증용) */
  advance(sim: Sim): boolean {
    const id = STEPS[this.at]?.id;
    if (!id) return false;
    if (id === 'bunker') {
      sim.captureStage();
      return true;
    }
    if (id === 'seawall') this.suppression = Math.max(this.suppression, this.need);
    const spot = id === 'ashore' ? { x: LANDOP.ashore + 0.5, z: sim.player.z } : id === 'cover' ? { x: LANDOP.inland + 0.5, z: 0 } : { x: LANDOP.through + 0.6, z: 0 };
    Object.assign(sim.player, { x: spot.x, y: 0, z: spot.z, vx: 0, vy: 0, vz: 0 });
    return true;
  }
  state(sim: Sim): { step: number; id: StepId | 'done'; name: string; suppression: number; need: number; gate: boolean; foes: number; cover: CoverState; next: Shelter | null; goal: { name: string; dist: number } | null; mortar: boolean; drone: number; shells: number; downed: number } {
    const g = this.done ? null : this.goal(sim);
    return {
      step: Math.min(this.at + 1, STEPS.length), id: STEPS[this.at]?.id ?? 'done', name: STEPS[this.at]?.name ?? '작전 성공', suppression: Math.min(this.need, this.suppression), need: this.need, gate: this.opened,
      foes: this.left(sim), cover: this.cover, next: this.next, goal: g && { name: g.name, dist: Math.hypot(g.x - sim.player.x, g.z - sim.player.z) }, mortar: this.mortarUp, drone: this.drone?.hp ?? 0, shells: this.shells, downed: this.downed,
    };
  }
}
