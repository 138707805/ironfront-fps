import { describe, expect, it } from 'vitest';
import { makeVehicle, type Vehicle } from '../src/core/antitank';
import { AttackDrone } from '../src/core/atdrone';
import { DroneGuard, GUARD, wearOf } from '../src/core/counterdrone';
import { CUAS, type Layer, type Uav } from '../src/core/cuas';
import { Agility, dodgeOdds, EVADE, HUMAN, passes, Rounds, SHARP, Weave, type GuardSkill } from '../src/core/droneevade';
import { anglesTo, gap } from '../src/core/flight';
import { dirFromAngles, mulberry32, wrapAngle, yawTo, type Rng, type Vec3 } from '../src/core/math';
import { idleInput, makeNav, Sim } from '../src/core/sim';
import { buildTrench } from '../src/core/trenchmap';
import { TrenchWar, WAR } from '../src/core/trenchwar';

const DT = 1 / 60;
const MAG = 30;
const SEEDS = Array.from({ length: 24 }, (_, i) => i + 1);
const mean = (list: readonly number[]): number => list.reduce((a, b) => a + b, 0) / list.length;

/** 참호로 달려드는 말벌 하나. amp가 0이면 곧게 난다. */
class Hornet implements Uav {
  readonly id = 0;
  readonly kind = 'wireless' as const;
  x = 0;
  y = 0;
  z = 0;
  vx = 0;
  vy = 0;
  vz = 0;
  hp = 3;
  hot = true;
  link = 0;
  spoof = 0;
  private readonly weave: Weave;
  private way: Vec3;
  constructor(rng: Rng, private readonly amp: number, private readonly speed = 20) {
    this.weave = new Weave(rng);
    this.way = { x: -26 + rng() * 6, y: 5 + rng() * 3, z: -34 - rng() * 6 };
    Object.assign(this, this.way);
  }
  step(dt: number): void {
    // 눈앞을 비껴 지나가며 다가온다
    const d = { x: 14 - this.way.x, y: 3 - this.way.y, z: -7 - this.way.z };
    const l = Math.hypot(d.x, d.y, d.z);
    const go = Math.min(l, this.speed * dt) / l;
    this.way = { x: this.way.x + d.x * go, y: this.way.y + d.y * go, z: this.way.z + d.z * go };
    const off = this.weave.step(dt, this.amp, yawTo(d.x, d.z));
    const was = { x: this.x, y: this.y, z: this.z };
    Object.assign(this, { x: this.way.x + off.x, y: this.way.y + off.y, z: this.way.z + off.z });
    [this.vx, this.vy, this.vz] = [(this.x - was.x) / dt, (this.y - was.y) / dt, (this.z - was.z) / dt];
  }
}
const EYE = { x: 0, y: 1.6, z: 0 };
const [O, AHEAD] = [{ x: 0, y: 0, z: 0 }, { x: 0, y: 0, z: -9 }];
/** 그 방향으로 멀리 있는 점 */
const along = (o: Vec3, yaw: number, pitch: number): Vec3 => {
  const d = dirFromAngles(yaw, pitch);
  return { x: o.x + d.x * 200, y: o.y + d.y * 200, z: o.z + d.z * 200 };
};
/** 0.2초 늦게 보고 손이 조금 떨리는 사람의 조준. speed는 앞지를 탄속. */
class Hand {
  private readonly seen: (Vec3 & { vx: number; vy: number; vz: number })[] = [];
  constructor(private readonly rng: Rng, private readonly shake = 0.004) {}
  aim(d: Uav, speed: number, eye: Vec3 = EYE): { yaw: number; pitch: number } {
    this.seen.push({ x: d.x, y: d.y, z: d.z, vx: d.vx, vy: d.vy, vz: d.vz });
    if (this.seen.length > 12) this.seen.shift();
    const s = this.seen[0]!;
    const t = this.seen.length * DT + gap(s, eye) / speed;
    const to = anglesTo(eye, { x: s.x + s.vx * t, y: s.y + s.vy * t, z: s.z + s.vz * t });
    const jit = (): number => (this.rng() + this.rng() - 1) * this.shake;
    return { yaw: to.yaw + jit(), pitch: to.pitch + jit() };
  }
}
/** 소총 한 탄창(30발, 초당 10발)을 비웠을 때 맞은 수 */
function magazine(seed: number, amp: number, body: number = EVADE.body): number {
  const [d, hand, r] = [new Hornet(mulberry32(seed), amp), new Hand(mulberry32(seed + 99)), new Rounds(body)];
  for (let i = 0; i < 30; i++) {
    hand.aim(d, EVADE.bullet);
    d.step(DT);
  }
  for (let i = 0; i < MAG * 6 + 20; i++) {
    const a = hand.aim(d, EVADE.bullet);
    d.step(DT);
    if (i % 6 === 0 && i < MAG * 6) r.fire(EYE, along(EYE, a.yaw, a.pitch));
    r.step(DT, [d]);
  }
  return r.hits;
}
const layout = buildTrench();
const nav = makeNav(layout);
type Tool = 'rifle' | 'ads' | 'shotgun' | 'net' | 'awl' | 'cdef';
const LAYER: Record<Tool, Layer> = { rifle: 'guns', ads: 'guns', shotgun: 'shotgun', net: 'net', awl: 'interceptor', cdef: 'guns' };
/** 진짜 참호에 드론 하나를 띄우고, 0.2초 늦게 보는 손이 그 무기만으로 막아 본다. 소총은 한 탄창만 쓴다. */
function defend(seed: number, by: Tool): { won: boolean; rounds: number; hits: number; shots: number } {
  const m = new TrenchWar(seed);
  const sim = new Sim(layout, nav, seed, false, undefined, 0, m);
  m.setup(sim);
  m.waves = false;
  m.enterPhase('swarm', 1e9);
  const p = sim.player;
  p.spawnAt = -99;
  for (const s of sim.soldiers) if (s !== p) Object.assign(s, { alive: false, respawnT: Infinity });
  const d = m.spawn(p, 'wireless');
  const hand = new Hand(mulberry32(seed + 77), 0.012);
  m.cuas.cdef.on = by === 'cdef';
  let shots = 0;
  for (let t = 0; t < 26 && d.hot; t += DT) {
    p.hp = 100;
    const eye = sim.eye(p);
    const a = hand.aim(d, by === 'net' ? CUAS.netgun.speed : by === 'shotgun' ? 400 : EVADE.bullet, eye);
    Object.assign(p, { yaw: a.yaw, pitch: a.pitch });
    const far = m.hides(eye, d) ? Infinity : gap(d, eye);
    if (by === 'shotgun' && far < 22 && m.cuas.fireShotgun(m.aimOf(sim), m.raid, m.hides)) shots++;
    if (by === 'net' && far < 14 && m.cuas.fireNet(m.aimOf(sim))) shots++;
    if (by === 'awl' && !shots && gap(d, eye) < 45 && m.cuas.launch(eye, m.raid)) shots++;
    sim.step(DT, { ...idleInput(), yaw: p.yaw, pitch: p.pitch, ads: by === 'ads', fire: (by === 'rifle' || by === 'ads') && far < 60 && m.war.rounds < MAG });
    m.news.length = m.events.length = m.out.length = 0;
  }
  return { won: m.cuas.kills[LAYER[by]] > 0, rounds: m.war.rounds, hits: m.war.rifleHits, shots };
}

describe('회피 기동', () => {
  it('곧게 나는 흔들림은 0이고, 폭은 정한 만큼을 넘지 않는다', () => {
    const [calm, wild] = [new Weave(mulberry32(1)), new Weave(mulberry32(1))];
    for (let i = 0; i < 600; i++) {
      calm.step(DT, 0, 0.7);
      wild.step(DT, 2.8, 0.7);
      expect(Math.hypot(calm.off.x, calm.off.y, calm.off.z)).toBe(0);
      expect(Math.hypot(wild.off.x, wild.off.y, wild.off.z)).toBeLessThanOrEqual(2.8);
    }
  });
  it('나아가는 쪽이 아니라 옆과 위아래로만 꺾는다', () => {
    const w = new Weave(mulberry32(3));
    for (let i = 0; i < 300; i++) {
      w.step(DT, 3, 0);
      expect(Math.abs(w.off.z)).toBeLessThan(1e-9);
    }
    expect(Math.abs(w.off.x)).toBeGreaterThan(0);
  });
  it('꺾는 박자가 고르지 않아 외울 수 없다', () => {
    const w = new Weave(mulberry32(5));
    const beats: number[] = [];
    let [last, was, dir] = [0, 0, 0];
    for (let i = 0; i < 1200; i++) {
      w.step(DT, 3, 0);
      const now = Math.sign(w.off.x - was);
      if (now && dir && now !== dir) {
        beats.push((i - last) * DT);
        last = i;
      }
      dir = now || dir;
      was = w.off.x;
    }
    expect(beats.length).toBeGreaterThan(15);
    expect(Math.max(...beats)).toBeGreaterThan(Math.min(...beats) * 2);
  });
  it('기동의 세기는 꺾으면 오르고 곧게 날면 가라앉는다', () => {
    const a = new Agility();
    for (let i = 0; i < 60; i++) a.step(DT, i % 12 < 6 ? 8 : -8, 0, -20);
    const high = a.level;
    expect(high).toBeGreaterThan(0.3);
    for (let i = 0; i < 180; i++) a.step(DT, 0, 0, -20);
    expect(a.level).toBeLessThan(0.05);
  });
  it('세게 꺾으면 적이 맞힐 확률이 5분의 1로 준다', () => {
    expect(dodgeOdds(1)).toBeCloseTo(dodgeOdds(0) / 5);
    expect(dodgeOdds(0)).toBeLessThan(1);
    expect([dodgeOdds(-3), dodgeOdds(9)]).toEqual([dodgeOdds(0), dodgeOdds(1)]);
  });
});

describe('날아가는 소총탄', () => {
  const still = (x: number): Uav => Object.assign(new Hornet(mulberry32(1), 0), { x, y: 0, z: -30, vx: 0, vy: 0, vz: 0 });
  it('몸에 닿은 탄만 맞는다', () => {
    for (const [x, hits] of [[0, 1], [EVADE.body - 0.02, 1], [EVADE.body + 0.05, 0]] as const) {
      const r = new Rounds();
      r.fire(O, AHEAD);
      for (let i = 0; i < 12; i++) r.step(DT, [still(x)]);
      expect(r.hits, `${x}`).toBe(hits);
    }
  });
  it('빠른 탄이 한 틱에 드론을 지나쳐도 놓치지 않는다', () => {
    const p = { x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: -640 };
    expect(passes(p, { x: 0, y: 0.1, z: -5, vx: 0, vy: 0, vz: 0 }, DT)).toBeCloseTo(0.1);
    expect(passes(p, { x: 0, y: 0, z: -50, vx: 0, vy: 0, vz: 0 }, DT)).toBeGreaterThan(30);
  });
  it('한 발은 하나만 맞히고, 가린 것 뒤는 맞히지 못한다', () => {
    const r = new Rounds();
    r.fire(O, AHEAD);
    let n = 0;
    for (let i = 0; i < 12; i++) n += r.step(DT, [still(0), still(0)]).length;
    expect(n).toBe(1);
    const s = new Rounds();
    s.fire(O, AHEAD);
    for (let i = 0; i < 12; i++) s.step(DT, [still(0)], () => true);
    expect(s.hits).toBe(0);
  });
  it('날 시간이 다하면 사라진다', () => {
    const r = new Rounds();
    r.fire(O, AHEAD);
    for (let i = 0; i < 20; i++) r.step(DT, []);
    expect(r.list).toHaveLength(0);
    expect(EVADE.bullet * EVADE.life).toBeGreaterThan(100);
  });
});

const straight = mean(SEEDS.map((s) => magazine(s, 0)));
const weaving = mean(SEEDS.map((s) => magazine(s, WAR.sway.approach!)));
describe('소총으로는 거의 맞지 않는다', () => {
  it('곧게 날면 맞던 것이 꺾으면 5분의 1 아래로 준다', () => {
    expect(straight).toBeGreaterThan(3);
    expect(weaving / straight).toBeLessThan(0.2);
  });
  it('기존 판정의 몸집이었다면 몇 배는 더 맞았다', () => expect(mean(SEEDS.map((s) => magazine(s, WAR.sway.approach!, 0.85)))).toBeGreaterThan(Math.max(0.2, weaving * 4)));
});

describe('참호에서 무기마다 재 본 격추', () => {
  const runs = Object.fromEntries((Object.keys(LAYER) as Tool[]).map((by) => [by, SEEDS.map((s) => defend(s, by))])) as Record<Tool, ReturnType<typeof defend>[]>;
  const won = (by: Tool): number => mean(runs[by].map((r) => Number(r.won)));
  /** 한 탄창(30발)당 맞은 수 */
  const perMag = (by: Tool): number => (mean(runs[by].map((r) => r.hits)) / mean(runs[by].map((r) => r.rounds))) * MAG;
  it('소총은 한 탄창을 다 비워도 한 발 맞을까 말까다', () => {
    expect(perMag('rifle')).toBeLessThan(1);
    expect(perMag('ads')).toBeLessThan(1.6);
    expect(perMag('rifle') + perMag('ads')).toBeGreaterThan(0.1);
  });
  it('지향 사격 한 탄창으로는 다섯에 넷은 놓친다', () => expect(won('rifle')).toBeLessThan(0.25));
  it('정조준해도 반 넘게는 떨어뜨리지 못한다', () => expect(won('ads')).toBeLessThan(0.6));
  it.each([['shotgun', 0.7], ['net', 0.8], ['awl', 0.85], ['cdef', 0.6]] as const)('%s는 대개 막아 낸다', (by, least) => expect(won(by)).toBeGreaterThan(least));
  it('산탄총은 두 발 안팎, 그물과 요격기는 하나면 된다', () => {
    const used = (by: Tool): number => mean(runs[by].filter((r) => r.won).map((r) => r.shots));
    expect(used('shotgun')).toBeLessThan(2.5);
    expect(used('net')).toBeLessThan(1.6);
    expect(used('awl')).toBe(1);
  });
  it('어느 전용 무기든 소총 지향 사격보다 세 배 넘게 낫다', () => {
    for (const by of ['shotgun', 'net', 'awl', 'cdef'] as const) expect(won(by), by).toBeGreaterThan(won('rifle') * 3);
  });
});
describe('적 사수도 사람이다', () => {
  interface Duel {
    t: number;
    hp: number;
    hits: number;
    shots: number;
    first: number;
  }
  /** 장갑차 둘의 호위 앞 45m를 맴도는 드론. dodge면 0.3초마다 방향을 바꾼다. */
  const duel = (seed: number, skill: GuardSkill, dodge: boolean, sec = 14): Duel => {
    const [g, q, rng] = [new DroneGuard(mulberry32(seed), skill), new AttackDrone(), mulberry32(seed + 40)];
    const vs: Vehicle[] = [0, 1].map((i) => Object.assign(makeVehicle(i, 'car', 'north'), { x: 60 + i * 11, z: 5, heading: Math.PI / 2 }));
    q.launch({ x: 16, y: 1.6, z: 5 }, yawTo(1, 0));
    q.count = 1;
    let [t, mx, my, turn, first] = [0, 1, 0, 0, -1];
    for (; t < sec && g.hp > 0; t += DT) {
      if ((turn -= DT) <= 0) {
        turn = dodge ? 0.25 + rng() * 0.3 : 2.4;
        [mx, my] = dodge ? [rng() < 0.5 ? -1 : 1, rng() - 0.5] : [-mx, 0];
      }
      q.vx = 0;
      Object.assign(q, { vx: 0, vy: my * 10, vz: mx * 15 });
      Object.assign(q, { x: 18, y: Math.min(20, Math.max(8, q.y + q.vy * DT)), z: Math.min(30, Math.max(-20, q.z + q.vz * DT)) });
      g.step(DT, q, vs, []);
      if (first < 0 && g.hits) first = t;
    }
    return { t, hp: g.hp, hits: g.hits, shots: g.shots, first };
  };
  const of = (skill: GuardSkill, dodge: boolean): Duel[] => SEEDS.slice(0, 12).map((s) => duel(s, skill, dodge));
  const [sharp, plain, dodging] = [of(SHARP, false), of(HUMAN, false), of(HUMAN, true)];
  const lost = (list: readonly Duel[]): number => mean(list.map((d) => (GUARD.hp - Math.max(0, d.hp)) / d.t));

  it('기본 솜씨는 기존 사수 그대로다', () => {
    expect(SHARP).toEqual({ lag: 0, lead: 0, scatter: 1, damage: 1, rest: 1, warn: 0 });
    expect(new DroneGuard(mulberry32(1)).skill).toBe(SHARP);
  });
  it('사람다운 사수는 늦게 보고, 앞지름을 틀리고, 더 쉬고, 덜 아프다', () => {
    expect(HUMAN.lag).toBeGreaterThan(0.3);
    expect(HUMAN.lead).toBeGreaterThan(0.3);
    expect(HUMAN.rest).toBeGreaterThan(1.2);
    expect(HUMAN.damage).toBeLessThan(1);
    expect(HUMAN.warn).toBeGreaterThanOrEqual(3);
  });
  it('초당 피해가 기존 사수보다 훨씬 적다', () => expect(lost(plain)).toBeLessThan(lost(sharp) * 0.7));
  it('회피 기동을 하면 더 적게 맞는다', () => {
    const odds = (list: readonly Duel[]): number => list.reduce((n, d) => n + d.hits, 0) / list.reduce((n, d) => n + d.shots, 0);
    expect(odds(dodging)).toBeLessThan(odds(plain));
    expect(lost(dodging)).toBeLessThan(lost(plain));
  });
  it('즉사는 없다: 눈에 띄고 4초 안에 떨어지지 않는다', () => {
    for (const d of [...plain, ...dodging]) expect(d.t).toBeGreaterThan(4);
    expect(Math.max(GUARD.rifle.damage, GUARD.gun.damage) * HUMAN.damage).toBeLessThan(GUARD.hp / 4);
  });
  it('그래도 긴장은 남는다: 가만히 맴돌면 맞아서 깎인다', () => {
    expect(mean(plain.map((d) => d.hits))).toBeGreaterThan(1);
    expect(wearOf(GUARD.smoke)).toBe('smoke');
  });
  it('처음 몇 발은 크게 빗나가는 예광탄이다', () => {
    const early = (skill: GuardSkill): number => mean(SEEDS.slice(0, 12).map((s) => {
      const d = duel(s, skill, false, 3);
      return d.hits / Math.max(1, d.shots);
    }));
    expect(early(HUMAN)).toBeLessThan(early(SHARP));
  });
  it('겨눔은 한 바퀴를 넘겨도 어긋나지 않는다', () => {
    const g = new DroneGuard(mulberry32(2), HUMAN);
    const q = new AttackDrone();
    const vs = [Object.assign(makeVehicle(0, 'car', 'north'), { x: 0, z: 0 })];
    q.launch({ x: 0, y: 1.6, z: 30 }, 0);
    for (let i = 0; i < 900; i++) {
      const a = i * DT;
      Object.assign(q, { x: Math.sin(a) * 30, y: 9, z: Math.cos(a) * 30, vx: Math.cos(a) * 30, vy: 0, vz: -Math.sin(a) * 30 });
      g.step(DT, q, vs, []);
      for (const s of g.shooters) expect(Math.abs(s.yaw)).toBeLessThanOrEqual(Math.PI + 1e-9);
    }
    expect(Math.abs(wrapAngle(Math.PI * 3))).toBeCloseTo(Math.PI);
  });
});
