import { describe, expect, it } from 'vitest';
import { AA_SITES, HELO, HeloFight, orbitAt, type HeloGunEvent } from '../src/core/heloguns';
import { mulberry32, type Vec3 } from '../src/core/math';
import { massif, SITE } from '../src/core/mountmap';
import type { Solids } from '../src/core/solids';

const DT = 1 / 30;
const land = massif();
const open: Solids = Object.assign([], { land });
const make = (dead: number[] = [], seed = 5): HeloFight => new HeloFight(mulberry32(seed), dead);
const aimAt = (eye: Vec3, t: Vec3) => ({ eye, yaw: Math.atan2(-(t.x - eye.x), -(t.z - eye.z)), pitch: Math.atan2(t.y + 1.4 - eye.y, Math.hypot(t.x - eye.x, t.z - eye.z)) });
/** 가까운 저항부터 err만큼 빗겨 겨누며 끝까지 난다 */
function fly(f: HeloFight, err: number | null, seed = 3): { log: HeloGunEvent[]; sec: number; body: number } {
  const rng = mulberry32(seed);
  const log: HeloGunEvent[] = [];
  let [lift, sec, body] = [0, 0, 0];
  let off = [0, 0];
  let hold = 0;
  while (!f.gone && f.hp > 0 && sec < 80) {
    sec += DT;
    if (lift < HELO.lift) lift += DT;
    else f.fly(DT);
    const p = f.pose(lift < HELO.lift ? lift : null);
    const eye = { x: p.x, y: p.y + 1.6, z: p.z };
    const t = [...f.live].sort((a, b) => Math.hypot(a.x - p.x, a.z - p.z) - Math.hypot(b.x - p.x, b.z - p.z))[0];
    if ((hold -= DT) <= 0) [hold, off] = [0.3, [rng() - 0.5, rng() - 0.5]];
    const a = t && aimAt(eye, t);
    f.step(DT, eye, err !== null && a && f.heat < 0.9 ? { eye, yaw: a.yaw + off[0]! * err, pitch: a.pitch + off[1]! * err } : null, open);
    for (const e of f.events.splice(0)) {
      log.push(e);
      if (e.t === 'theirs') body += e.body;
    }
  }
  return { log, sec, body };
}

describe('저항의 자리', () => {
  const f = make();
  it.each(f.threats.map((t) => [t.id, t.kind, t] as const))('%d번(%s)은 땅 위에 살아 있다', (_i, _k, t) => {
    expect(t.y).toBeCloseTo(land.height(t.x, t.z), 6);
    expect([t.alive, t.hp]).toEqual([true, HELO[t.kind].hp]);
  });
  it('대공 진지와 소총수가 함께 있다', () => {
    expect(f.threats.filter((t) => t.kind === 'aa')).toHaveLength(3);
    expect(f.threats.filter((t) => t.kind === 'rifle')).toHaveLength(5);
  });
  it('앞의 둘은 땅에서 끌 수 있는 진지와 같은 자리다', () => expect(f.threats.slice(0, 2).map(({ x, z }) => ({ x, z }))).toEqual([...AA_SITES]));
  it('처음의 세기는 1이고 아무도 숙이지 않았다', () => expect([f.resistance, f.suppressed, f.kills, f.phase]).toEqual([1, 0, 0, 'lift']));
  it.each([[[0], 7], [[1], 7], [[0, 1], 6]] as const)('땅에서 %j번을 껐으면 저항은 %d곳이다', (dead, n) => expect(make([...dead]).live).toHaveLength(n));
});

describe('나는 길', () => {
  it('착륙장에서 곧게 떠오른다', () => {
    const f = make();
    expect(f.pose(0)).toMatchObject({ x: SITE.pad.x, y: SITE.pad.y, z: SITE.pad.z });
    expect(f.pose(HELO.lift).y).toBeCloseTo(SITE.pad.y + HELO.up, 6);
  });
  it.each(Array.from({ length: 15 }, (_, i) => i * 2.5))('떠오른 뒤 %d초에도 산에 닿지 않는다', (u) => {
    const p = orbitAt(u);
    expect(p.y - land.height(p.x, p.z)).toBeGreaterThan(8);
  });
  it('자리와 기수가 튀지 않는다', () => {
    for (let u = 0; u < HELO.orbit + HELO.exit; u += 0.1) {
      const [a, b] = [orbitAt(u), orbitAt(u + 0.1)];
      expect(Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z)).toBeLessThan(4.5);
      expect(Math.abs(Math.atan2(Math.sin(a.yaw - b.yaw), Math.cos(a.yaw - b.yaw)))).toBeLessThan(0.2);
    }
  });
  it('왼쪽 문이 계곡을 본다', () => {
    let good = 0;
    for (let u = 8; u < HELO.orbit; u++) {
      const p = orbitAt(u);
      const [lx, lz] = [-Math.cos(p.yaw), Math.sin(p.yaw)];
      if ((HELO.mid.x - p.x) * lx + (HELO.mid.z - p.z) * lz > 0) good++;
    }
    expect(good).toBeGreaterThan((HELO.orbit - 8) * 0.9);
  });
  it('저항이 꺼지면 서둘러 빠진다', () => {
    const [a, b] = [make(), make()];
    for (const t of b.threats) t.alive = false;
    for (let i = 0; i < 90; i++) for (const f of [a, b]) f.fly(DT);
    expect(b.u).toBeCloseTo(a.u * HELO.rush, 5);
  });
  it('떠오름 → 선회 → 이탈로 넘어간다', () => {
    const f = make();
    const seen = new Set([f.phase]);
    while (!f.gone) {
      f.fly(DT);
      seen.add(f.phase);
    }
    expect([...seen]).toEqual(['lift', 'orbit', 'exit']);
  });
});

describe('땅의 사격', () => {
  it('가만히 있으면 기체가 크게 상한다', () => {
    const f = make();
    const { log } = fly(f, null);
    expect(log.filter((e) => e.t === 'theirs').length).toBeGreaterThan(60);
    expect(f.hp).toBeLessThan(40);
  });
  it('뜨자마자 쏘지는 않는다', () => {
    const f = make();
    for (let t = 0; t < HELO.grace - 0.05; t += DT) f.step(DT, f.pose(t), null, open);
    expect(f.events).toEqual([]);
  });
  it('이탈하는 동안에는 쏘지 않는다', () => {
    const f = make();
    f.u = HELO.orbit;
    for (let i = 0; i < 200; i++) f.step(DT, { x: 20, y: 40, z: 6 }, null, open);
    expect(f.events).toEqual([]);
  });
  it('맞은 만큼 기체가 깎이고, 사람까지 다치는 것은 가끔이다', () => {
    const f = make();
    const { log } = fly(f, null);
    const hits = log.flatMap((e) => (e.t === 'theirs' && e.hit ? [e] : []));
    expect(HELO.hp - hits.reduce((n, e) => n + e.hull, 0)).toBeLessThanOrEqual(f.hp + 1e-6);
    const hurt = hits.filter((e) => e.body > 0).length;
    expect(hurt).toBeGreaterThan(0);
    expect(hurt / hits.length).toBeLessThan(0.55);
  });
  it('빗나간 사격은 아무것도 깎지 않는다', () => {
    const { log } = fly(make(), null);
    for (const e of log) if (e.t === 'theirs' && !e.hit) expect([e.hull, e.body]).toEqual([0, 0]);
  });
  it('기체가 다하면 떨어지기 시작한다', () => {
    const f = make();
    f.u = 10;
    const y = f.pose(null).y;
    f.hp = 0.1;
    for (let i = 0; i < 400 && f.hp > 0; i++) f.step(DT, f.pose(null), null, open);
    expect(f.hp).toBe(0);
    const was = f.u;
    for (let i = 0; i < 40; i++) f.fly(DT);
    expect(f.pose(null).y).toBeLessThan(orbitAt(was).y);
    expect(f.pose(null).y).toBeLessThan(y);
  });
});

describe('문의 총', () => {
  const eye = { x: 20, y: 60, z: 5 };
  it('겨눈 저항을 쓰러뜨리면 그쪽 사격이 줄어든다', () => {
    const f = make();
    const t = f.threats[3]!;
    let n = 0;
    while (t.alive && n < 50) {
      f.shoot(aimAt(eye, t), open);
      n++;
    }
    expect(n).toBe(Math.ceil(HELO.rifle.hp / HELO.gun.hit));
    expect([f.kills, f.live.length, f.hits]).toEqual([1, 7, n]);
    expect(f.resistance).toBeLessThan(1);
    expect(f.events.at(-1)).toEqual({ t: 'down', id: 3 });
  });
  it('곁을 스치면 고개를 숙인다', () => {
    const f = make();
    const a = aimAt(eye, f.threats[2]!);
    f.shoot({ ...a, pitch: a.pitch + HELO.gun.cone * 1.6 }, open);
    expect([f.hits, f.threats[2]!.quiet > 0, f.suppressed > 0]).toEqual([0, true, true]);
  });
  it('엉뚱한 하늘을 쏘면 아무도 숙이지 않는다', () => {
    const f = make();
    f.shoot({ eye, yaw: 0, pitch: 1.2 }, open);
    expect([f.suppressed, f.hits, f.shots]).toEqual([0, 0, 1]);
  });
  it('계속 쏘면 달아올라 멎고, 식으면 다시 쏜다', () => {
    const f = make();
    const aim = { eye, yaw: 0, pitch: 1.2 };
    let t = 0;
    for (; !f.jam && t < 20; t += DT) f.step(DT, { x: 0, y: 900, z: 0 }, aim, open);
    expect(t).toBeGreaterThan(2);
    expect(t).toBeLessThan(7);
    expect(f.events.some((e) => e.t === 'overheat')).toBe(true);
    const left = f.ammo;
    expect(f.shoot(aim, open)).toBe(false);
    expect(f.ammo).toBe(left);
    for (let i = 0; i < 90; i++) f.step(DT, { x: 0, y: 900, z: 0 }, null, open);
    expect([f.jam, f.ready, f.shoot(aim, open)]).toEqual([false, true, true]);
  });
  it('짧게 끊어 쏘면 달아오르지 않는다', () => {
    const f = make();
    for (let t = 0; t < 20; t += DT) f.step(DT, { x: 0, y: 900, z: 0 }, t % 1.4 < 0.7 ? { eye, yaw: 0, pitch: 1.2 } : null, open);
    expect(f.jam).toBe(false);
  });
  it('탄이 떨어지면 빈 소리만 난다', () => {
    const f = make();
    f.ammo = 1;
    expect(f.shoot({ eye, yaw: 0, pitch: 1.2 }, open)).toBe(true);
    f.events = [];
    f.step(1, { x: 0, y: 900, z: 0 }, null, open);
    expect(f.shoot({ eye, yaw: 0, pitch: 1.2 }, open)).toBe(false);
    expect(f.events).toEqual([{ t: 'dry' }]);
  });
  it('개인화기는 달아오르지 않는 대신 탄창을 간다', () => {
    const f = make();
    expect(f.swap(false)).toBe(true);
    for (let i = 0; i < HELO.arm.mag; i++) f.shoot({ eye, yaw: 0, pitch: 1.2 }, open);
    expect([f.heat, f.ammo, f.mag, f.ready]).toEqual([0, HELO.gun.ammo, 0, false]);
    expect(f.events.at(-2)).toEqual({ t: 'reload' });
    for (let t = 0; t < HELO.arm.reload + 0.1; t += DT) f.step(DT, { x: 0, y: 900, z: 0 }, null, open);
    expect([f.mag, f.ready]).toEqual([HELO.arm.mag, true]);
  });
  it('같은 총을 다시 잡으면 바뀐 것이 없다', () => {
    const f = make();
    expect([f.swap(true), f.swap(), f.mounted, f.swap(false)]).toEqual([false, true, false, false]);
  });
  it('벽 너머의 저항은 맞지 않는다', () => {
    const f = make();
    const t = f.threats[3]!;
    const wall: Solids = Object.assign([{ x0: t.x - 3, x1: t.x + 3, y0: t.y + 4, y1: t.y + 5, z0: t.z - 3, z1: t.z + 3, mat: 'concrete' as const }], { land });
    f.shoot(aimAt({ x: t.x, y: t.y + 40, z: t.z + 1 }, t), wall);
    expect(f.hits).toBe(0);
  });
});

describe('한 판의 균형', () => {
  it.each([1, 2, 3, 4])('잘 쏘면 살아서 저항을 거의 다 꺾는다 (씨앗 %d)', (seed) => {
    const f = make([], seed);
    fly(f, 0.06, seed);
    expect(f.hp).toBeGreaterThan(25);
    expect(f.kills).toBeGreaterThanOrEqual(6);
  });
  it.each([1, 2, 3, 4])('잘 쏠수록, 가만히 있을 때보다 기체가 덜 상한다 (씨앗 %d)', (seed) => {
    const [good, idle] = [make([], seed), make([], seed)];
    fly(good, 0.06, seed);
    fly(idle, null, seed);
    expect(good.hp).toBeGreaterThan(idle.hp + 20);
  });
  it('땅에서 대공 진지 둘을 꺼 두면 하늘길이 편하다', () => {
    const sum = (dead: number[]): number => [1, 2, 3, 4, 5, 6].reduce((n, seed) => {
      const f = make(dead, seed);
      fly(f, 0.16, seed);
      return n + f.hp;
    }, 0);
    expect(sum([0, 1])).toBeGreaterThan(sum([]) + 40);
  });
  it('다 꺾으면 한 번 알리고 일찍 빠진다', () => {
    const f = make([0, 1, 2, 4, 5, 6, 7]);
    const { log, sec } = fly(f, 0.02);
    expect(log.filter((e) => e.t === 'clear')).toHaveLength(1);
    expect(sec).toBeLessThan(HELO.lift + HELO.orbit + HELO.exit - 5);
  });
  it('같은 씨앗은 같은 판을 만든다', () => expect(fly(make([], 9), 0.1, 9).log).toEqual(fly(make([], 9), 0.1, 9).log));
});
