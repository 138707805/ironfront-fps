import { describe, expect, it } from 'vitest';
import { Airdrop, AIRDROP, AIRDROP_TOTAL, AirdropMission, DROP_AREA, type AirdropEvent } from '../src/core/airdrop';
import { airdropScene } from '../src/core/campaign10';
import { Dialogue } from '../src/core/dialogue';
import { buildField, FIELD_POINTS, landingSpots, LINE_X } from '../src/core/fieldmap';
import { idleInput, makeNav, Sim } from '../src/core/sim';

const field = buildField();
const nav = makeNav(field);
const spots = landingSpots(60, 3, DROP_AREA, field.solids);
const run = (a: Airdrop, sec: number): AirdropEvent[] => {
  const out: AirdropEvent[] = [];
  for (let t = 0; t < sec; t += 1 / 30) {
    a.step(1 / 30);
    out.push(...a.events);
    a.events.length = 0;
  }
  return out;
};
const fresh = (seed = 1): Airdrop => new Airdrop(seed, spots);
const battle = (seed = 1): { m: AirdropMission; s: Sim; go: (sec: number) => void } => {
  const m = new AirdropMission(field, seed);
  const s = new Sim(field, nav, seed, false, undefined, 0, m);
  const go = (sec: number): void => {
    for (let t = 0; t < sec; t += 1 / 30) s.step(1 / 30, idleInput());
  };
  return { m, s, go };
};

describe('들판 맵', () => {
  it('거점 셋과 본부가 모두 걸어서 이어진다', () => {
    for (const p of [...FIELD_POINTS, field.bases.ally, field.bases.enemy]) {
      const n = nav.nodes[nav.nearest(p)]!;
      expect(Math.hypot(n.x - p.x, n.z - p.z), JSON.stringify(p)).toBeLessThan(3);
    }
  });
  it('방어선에는 부술 수 있는 엄폐물과 깃발, 등불이 있다', () => {
    expect(field.covers.filter((c) => c.kind === 'sandbag' && c.x < -30).length).toBeGreaterThanOrEqual(8);
    expect(field.flags.filter((f) => f.team === 'ally').length).toBeGreaterThanOrEqual(5);
    expect(field.lamps.length).toBeGreaterThanOrEqual(8);
  });
  it('내려앉을 자리는 들판 안이고 건초더미나 벽과 겹치지 않는다', () => {
    expect(spots).toHaveLength(60);
    for (const p of spots) {
      expect(p.x).toBeGreaterThan(LINE_X + 15);
      expect(field.solids.some((q) => q.y1 < 39 && p.x > q.x0 && p.x < q.x1 && p.z > q.z0 && p.z < q.z1)).toBe(false);
    }
  });
});

describe('무리와 낙하', () => {
  it('다섯 무리, 모두 24~30명이다', () => {
    expect(AIRDROP.waves).toHaveLength(5);
    expect(AIRDROP_TOTAL).toBeGreaterThanOrEqual(24);
    expect(AIRDROP_TOTAL).toBeLessThanOrEqual(30);
  });
  it('첫 무리는 잠시 뒤 정해진 수만큼 차례로 뛰어내린다', () => {
    const a = fresh();
    expect(run(a, AIRDROP.first - 0.2)).toEqual([]);
    const ev = run(a, 5);
    expect(ev.find((e) => e.t === 'wave')).toEqual({ t: 'wave', no: 1, count: 4 });
    expect(ev.filter((e) => e.t === 'jump')).toHaveLength(4);
    expect(a.falling).toHaveLength(4);
  });
  it('일정한 빠르기로 내려오며 바람에 흘러 정해진 자리에 닿는다', () => {
    const a = fresh(4);
    run(a, AIRDROP.first + 0.1);
    const j = a.falling[0]!;
    const [y0, x0] = [j.y, j.x];
    run(a, 2);
    expect(y0 - j.y).toBeCloseTo(AIRDROP.fall * 2, 0);
    expect(j.x - x0).toBeCloseTo(j.wind.x * 2, 0);
    // 지금 속도로 끝까지 흘러가면 착지점이다
    const T = Airdrop.airtime(j.y);
    expect(Math.hypot(j.x + j.wind.x * T - j.tx, j.z + j.wind.z * T - j.tz)).toBeLessThan(0.5);
  });
  it('쏘지 않으면 땅에 닿아 지상 전투원이 된다', () => {
    const a = fresh();
    const ev = run(a, AIRDROP.first + Airdrop.airtime(AIRDROP.alt) + 1);
    expect(ev.some((e) => e.t === 'land')).toBe(true);
    expect(a.landed).toBeGreaterThan(0);
    expect(a.grounded[0]).toMatchObject({ y: 0, state: 'ground' });
  });
  it('하늘에서 맞으면 낙하 저지로 세고 빠르게 떨어진다', () => {
    const a = fresh();
    run(a, AIRDROP.first + 1);
    const j = a.falling[0]!;
    a.shot(j, true);
    expect([a.downed, a.mine, a.landed, j.state]).toEqual([1, 1, 0, 'downed']);
    const y = j.y;
    run(a, 1);
    expect(y - j.y).toBeGreaterThan(AIRDROP.fall * 2);
    expect(run(a, 8).some((e) => e.t === 'crash')).toBe(true);
  });
  it('땅에서 쓰러뜨린 적은 낙하 저지가 아니다', () => {
    const a = fresh();
    run(a, AIRDROP.first + 0.5);
    a.land();
    run(a, 0.2);
    a.shot(a.grounded[0]!, true);
    expect([a.downed, a.landed, a.cleared]).toEqual([0, 1, 1]);
  });
  it('한 번에 여덟 자리를 넘지 않고, 자리는 겹치지 않는다', () => {
    const a = fresh(7);
    a.lineHp = 1e9;
    for (let i = 0; i < 140; i++) {
      run(a, 1);
      const used = a.jumpers.map((j) => j.slot);
      expect(used.length).toBeLessThanOrEqual(AIRDROP.slots);
      expect(new Set(used).size).toBe(used.length);
    }
  });
  it('빨리 치우면 다음 무리가 일찍 온다', () => {
    const a = fresh();
    run(a, AIRDROP.first + 4);
    for (const j of a.falling) a.shot(j, true);
    const ev = run(a, AIRDROP.rest + 1);
    expect(ev.some((e) => e.t === 'wave' && e.no === 2)).toBe(true);
  });
});

describe('방어선과 승패', () => {
  it('내려선 적이 가까울수록 방어선이 빨리 깎인다', () => {
    const loss = (x: number): number => {
      const a = fresh();
      run(a, AIRDROP.first + 0.3);
      a.land();
      run(a, 0.1);
      a.grounded[0]!.x = x;
      const was = a.lineHp;
      run(a, 1);
      return was - a.lineHp;
    };
    expect(loss(LINE_X + 80)).toBe(0);
    expect(loss(LINE_X + 40)).toBeGreaterThan(0);
    expect(loss(LINE_X + 10)).toBeGreaterThan(loss(LINE_X + 40) * 2);
  });
  it('방어선이 0이면 바로 실패하고 더 깎이지 않는다', () => {
    const a = fresh();
    a.damageLine(40);
    expect([a.lineHp, a.failed]).toEqual([60, false]);
    a.damageLine(999);
    a.damageLine(5);
    expect([a.lineHp, a.failed, a.done]).toEqual([0, true, false]);
    expect(a.events.filter((e) => e.t === 'fail')).toHaveLength(1);
  });
  it('모든 무리를 치우면 완료다', () => {
    const a = fresh();
    for (let i = 0; i < 600 && !a.over; i++) {
      run(a, 0.5);
      for (const j of a.falling) a.shot(j, true);
    }
    expect([a.done, a.downed, a.landed, a.lineHp]).toEqual([true, AIRDROP_TOTAL, 0, 100]);
  });
  it('complete는 남은 수를 모두 낙하 저지로 센다', () => {
    const a = fresh();
    run(a, 8);
    a.complete();
    expect([a.done, a.left, a.downed + a.cleared]).toEqual([true, 0, AIRDROP_TOTAL]);
  });
});

describe('보병 전장 위의 낙하', () => {
  it('적은 스스로 나타나지 않고, 낙하산에 매달려 내려오는 동안 쏘지 않는다', () => {
    const { m, s, go } = battle();
    expect(s.soldiers.filter((q) => q.team === 'enemy' && q.alive)).toHaveLength(0);
    go(AIRDROP.first + 1);
    const q = m.soldier(s, m.drop.falling[0]!);
    expect([q.alive, q.chute]).toEqual([true, true]);
    expect(q.y).toBeGreaterThan(50);
    expect(q.y).toBeCloseTo(m.drop.falling[0]!.y, 5);
    expect(s.points[0]!.owner).toBe('ally');
    expect(s.live).toHaveLength(1);
  });
  it('플레이어의 총알이 하늘의 적을 맞히면 낙하 저지가 되고, 땅에서야 쓰러진다', () => {
    const { m, s, go } = battle(2);
    go(AIRDROP.first + 1);
    expect(m.hit(s, 1)).toBe(1);
    go(0.1);
    expect([m.drop.downed, m.drop.mine]).toEqual([1, 1]);
    const j = m.drop.jumpers.find((q) => q.state === 'downed')!;
    const q = m.soldier(s, j);
    expect(q.alive).toBe(false);
    expect(s.time - q.diedAt).toBeLessThan(0.05);
    go(8);
    expect(q.chute).toBe(false);
  });
  it('착지한 적은 보통 적이 되어 방어선으로 걸어온다', () => {
    const { m, s, go } = battle(3);
    for (const q of s.soldiers) if (q.team === 'ally') Object.assign(q, { alive: false, respawnT: Infinity });
    go(AIRDROP.first + 0.5);
    m.drop.land();
    go(0.2);
    const j = m.drop.grounded[0]!;
    const q = m.soldier(s, j);
    expect([q.chute, q.y < 0.5]).toEqual([false, true]);
    const x = q.x;
    go(4);
    expect(q.x).toBeLessThan(x - 4);
    expect(j.x).toBeCloseTo(q.x, 5);
  });
  it('방어선이 무너지면 지고, 모두 막으면 숨을 고른 뒤 이긴다', () => {
    const lose = battle();
    lose.go(1);
    lose.m.drop.damageLine(100);
    lose.go(0.1);
    expect(lose.s.winner).toBe('enemy');
    const win = battle();
    win.go(6);
    win.m.drop.complete();
    win.go(1);
    expect(win.s.winner).toBeNull();
    win.go(AIRDROP.outro);
    expect(win.s.winner).toBe('ally');
  });
  it('임무가 없는 보통 매치는 그대로다: 적이 처음부터 서 있고 티켓이 준다', () => {
    const s = new Sim(field, nav, 1);
    expect(s.soldiers.filter((q) => q.team === 'enemy' && q.alive)).toHaveLength(8);
    expect(s.live).toHaveLength(3);
    expect(s.soldiers.some((q) => q.chute)).toBe(false);
  });
});

it('무전은 상황에 맞는 장면을 한 번씩만 고른다', () => {
  const a = fresh();
  const d = new Dialogue();
  expect(airdropScene(a, d)).toBeNull();
  run(a, AIRDROP.first + 0.2);
  const s = airdropScene(a, d)!;
  expect(s.id).toBe('c10-air-start');
  d.play(s, a.time);
  expect(airdropScene(a, d)).toBeNull();
  a.lineHp = 30;
  a.time = 60;
  for (let t = a.time - 50; t <= a.time; t += 0.1) d.update(t);
  expect(airdropScene(a, d)?.id).toBe('c10-air-low');
  a.done = true;
  expect(airdropScene(a, d)?.id).toBe('c10-air-done');
});
