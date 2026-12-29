import { describe, expect, it } from 'vitest';
import { AA_HULL, AA_KINDS, AA_POSTS, AA_SEAT, AA_SPECS, AaPlayer, burstDamage, rangeOf, type AaEvent, type AaKind, type AaNo, type AaTarget } from '../src/core/aaplayer';
import { AIRDROP, AirdropMission } from '../src/core/airdrop';
import { Battery, GUNS, PASS, TRIO } from '../src/core/battery';
import { buildField, LINE_X } from '../src/core/fieldmap';
import { gap, type Mover } from '../src/core/flight';
import { idleInput, makeNav, Sim } from '../src/core/sim';

const DT = 1 / 60;
const field = buildField();
const no = (k: AaKind): AaNo => AA_KINDS.indexOf(k) as AaNo;
const still = (id: number, x: number, y: number, z: number, plane = false): AaTarget => ({ id, plane, x, y, z, vx: 0, vy: 0, vz: 0 });
const seat = (k: AaKind): AaPlayer => {
  const a = new AaPlayer();
  a.mount(no(k));
  return a;
};
/** 표적을 옮기며 sec초를 쏜다. aim이면 첫 표적을 앞질러 겨눈다. */
function shoot(a: AaPlayer, sec: number, targets: AaTarget[], trigger = true, aim = true): AaEvent[] {
  const out: AaEvent[] = [];
  for (let i = 0; i < Math.round(sec / DT); i++) {
    const t = targets[0];
    if (aim && t) {
      const s = a.spec!;
      const lead = gap(a.eye, t) / s.speed;
      a.point = { x: t.x + t.vx * lead, y: t.y + t.vy * lead, z: t.z + t.vz * lead };
    }
    for (const m of targets as (AaTarget & { -readonly [K in keyof Mover]: number })[]) Object.assign(m, { x: m.x + m.vx * DT, y: m.y + m.vy * DT, z: m.z + m.vz * DT });
    a.step(DT, trigger, targets);
    out.push(...a.events.splice(0));
  }
  return out;
}
const of = <T extends AaEvent['t']>(ev: AaEvent[], t: T) => ev.filter((e): e is Extract<AaEvent, { t: T }> => e.t === t);
const sum = (ev: AaEvent[], plane: boolean): number => of(ev, 'hit').filter((e) => e.who.plane === plane).reduce((n, e) => n + e.damage, 0);
const { twin20, flak88, quad } = AA_SPECS;

describe('세 문의 자리', () => {
  it('세 종류가 한 문씩, 방어선 참호 바로 뒤에 있다', () => {
    expect(AA_KINDS).toEqual(['twin20', 'flak88', 'quad']);
    expect(AA_POSTS).toHaveLength(3);
    for (const p of AA_POSTS) expect(Math.abs(p.x - LINE_X)).toBeLessThan(6);
  });
  it('서로 떨어져 있고 아군 포대 네 문과도 겹치지 않는다', () => {
    AA_POSTS.forEach((p, i) => {
      for (const q of AA_POSTS.slice(i + 1)) expect(Math.hypot(p.x - q.x, p.z - q.z)).toBeGreaterThan(10);
      for (const g of GUNS) expect(Math.hypot(p.x - g.x, p.z - g.z)).toBeGreaterThan(5);
    });
  });
  it('포좌도 내려서는 자리도 벽이나 모래주머니와 겹치지 않는다', () => {
    const free = (p: { x: number; z: number }, r: number): boolean => !field.solids.some((s) => s.y0 < 1.5 && s.y1 < 39 && p.x > s.x0 - r && p.x < s.x1 + r && p.z > s.z0 - r && p.z < s.z1 + r);
    for (const p of AA_POSTS) {
      expect(free(p, 1)).toBe(true);
      expect(free(p.exit, 0.45)).toBe(true);
      expect(Math.hypot(p.exit.x - p.x, p.exit.z - p.z)).toBeLessThan(AA_SEAT.reach);
    }
  });
});

describe('세 종류의 제원', () => {
  it.each(['rate', 'speed', 'man', 'plane', 'heat', 'cool', 'mag', 'reload', 'spread'] as const)('%s가 셋 다 다르다', (k) => {
    expect(new Set(AA_KINDS.map((n) => AA_SPECS[n][k])).size).toBe(3);
  });
  it('총열은 2·1·4개이고 사거리도 서로 다르다', () => {
    expect(AA_KINDS.map((k) => AA_SPECS[k].barrels.length)).toEqual([2, 1, 4]);
    expect(new Set(AA_KINDS.map((k) => rangeOf(AA_SPECS[k]))).size).toBe(3);
  });
  it('20mm는 초당 열 발, 88mm는 장전 2~3초의 단발, 4연장은 가장 촘촘하다', () => {
    expect(twin20.rate).toBe(10);
    expect(flak88.mag).toBe(1);
    expect(flak88.reload).toBeGreaterThanOrEqual(2);
    expect(flak88.reload).toBeLessThanOrEqual(3);
    expect(quad.rate).toBeGreaterThan(twin20.rate * 2);
  });
  it('88mm만 시한신관이고 한 발이 가장 무겁다', () => {
    expect(AA_KINDS.filter((k) => AA_SPECS[k].fuse)).toEqual(['flak88']);
    expect(flak88.man).toBeGreaterThan(twin20.man);
    expect(flak88.plane).toBeGreaterThanOrEqual(AA_HULL);
  });
  it('20mm는 한 발이 4연장보다 무겁고 조준이 곧다', () => {
    expect(twin20.man).toBeGreaterThan(quad.man);
    expect(twin20.spread).toBeLessThan(quad.spread);
  });
});

describe('탑승과 하차', () => {
  it('가까이 서야 손이 닿고, 가장 가까운 포를 고른다', () => {
    const a = new AaPlayer();
    AA_POSTS.forEach((p, i) => expect(a.near(p.exit)).toBe(i));
    expect(a.near({ x: 0, z: 0 })).toBeNull();
  });
  it('타면 종류와 탄이 보이고, 내리면 사라진다', () => {
    const a = new AaPlayer();
    expect([a.kind, a.spec, a.rack]).toEqual([null, null, null]);
    expect(a.mount(2)).toBe(true);
    expect(a.kind).toBe('quad');
    expect(a.rack!.ammo).toBe(quad.mag);
    expect(a.unmount()).toBe(true);
    expect([a.gun, a.kind]).toEqual([null, null]);
    expect(a.unmount()).toBe(false);
  });
  it('같은 포에 거듭 타지는 못하지만 다른 포로는 옮겨 탄다', () => {
    const a = seat('twin20');
    expect(a.mount(0)).toBe(false);
    expect(a.mount(1)).toBe(true);
    expect(a.kind).toBe('flak88');
  });
  it('내리면 방아쇠와 조준점이 풀린다', () => {
    const a = seat('twin20');
    Object.assign(a, { hold: true, point: { x: 0, y: 50, z: 0 } });
    a.unmount();
    expect([a.hold, a.point]).toEqual([false, null]);
    expect(shoot(a, 1, [], true, false)).toEqual([]);
  });
  it('총구는 땅 밑이나 머리 뒤로 넘어가지 않는다', () => {
    const a = seat('twin20');
    a.look(0, -2);
    expect(a.pitch).toBe(AA_SEAT.pitch[0]);
    a.look(0, 3);
    expect(a.pitch).toBe(AA_SEAT.pitch[1]);
  });
  it('조준점을 주면 그쪽을 본다', () => {
    const a = seat('flak88');
    a.point = { x: a.eye.x + 50, y: a.eye.y + 50, z: a.eye.z };
    a.step(DT, false, []);
    expect(a.yaw).toBeCloseTo(-Math.PI / 2);
    expect(a.pitch).toBeCloseTo(Math.PI / 4);
  });
});

describe('발사와 탄', () => {
  it('방아쇠를 당긴 동안만 제 연사대로 쏜다', () => {
    const shots = (k: AaKind, sec: number): number => of(shoot(seat(k), sec, [], true, false), 'shot').length;
    expect(shots('twin20', 2)).toBeGreaterThanOrEqual(19);
    expect(shots('twin20', 2)).toBeLessThanOrEqual(21);
    expect(shots('quad', 2) / shots('twin20', 2)).toBeCloseTo(quad.rate / twin20.rate, 0);
    expect(shots('flak88', 2)).toBe(1);
    expect(shoot(seat('twin20'), 1, [], false, false)).toEqual([]);
  });
  it('총열이 번갈아 불을 뿜는다', () => {
    const order = (k: AaKind): number[] => of(shoot(seat(k), 1, [], true, false), 'shot').slice(0, 5).map((e) => e.barrel);
    expect(order('twin20')).toEqual([0, 1, 0, 1, 0]);
    expect(order('quad')).toEqual([0, 1, 2, 3, 0]);
  });
  it('탄이 떨어지면 다시 채울 때까지 쏘지 못한다', () => {
    const a = seat('flak88');
    const ev = shoot(a, 2.3, [], true, false);
    expect(of(ev, 'shot')).toHaveLength(1);
    expect(of(ev, 'empty')).toHaveLength(1);
    expect(a.rack!.ammo).toBe(0);
    const more = shoot(a, 0.3, [], true, false);
    expect(of(more, 'loaded')).toHaveLength(1);
    expect(of(more, 'shot')).toHaveLength(1);
  });
  it('내려 있는 동안에도 장전과 냉각은 이어진다', () => {
    const a = seat('flak88');
    shoot(a, 0.1, [], true, false);
    a.unmount();
    shoot(a, flak88.reload, [], false, false);
    a.mount(1);
    expect(a.rack!.ammo).toBe(1);
  });
  it('사거리를 넘은 탄은 사라진다', () => {
    const a = seat('twin20');
    shoot(a, 0.2, [], true, false);
    expect(a.rounds.length).toBeGreaterThan(0);
    shoot(a, twin20.life + 0.1, [], false, false);
    expect(a.rounds).toEqual([]);
  });
  it('벽은 탄을 막고 뒤의 표적을 가린다', () => {
    const a = seat('twin20');
    const t = still(1, a.eye.x + 30, a.eye.y, a.eye.z);
    const wall = [{ x0: t.x - 12, x1: t.x - 11, y0: 0, y1: 8, z0: t.z - 5, z1: t.z + 5, mat: 'wood' as const }];
    a.point = t;
    const ev: AaEvent[] = [];
    for (let i = 0; i < 60; i++) {
      a.step(DT, true, [t], wall);
      ev.push(...a.events.splice(0));
    }
    expect(of(ev, 'hit')).toEqual([]);
    expect(of(ev, 'ground').length).toBeGreaterThan(3);
  });
});

describe('과열', () => {
  it('4연장은 계속 쏘면 100%에서 잠기고, 식은 뒤에 다시 나간다', () => {
    const a = seat('quad');
    const ev = shoot(a, 100 / (quad.rate * quad.heat) + 0.3, [], true, false);
    expect(of(ev, 'jam')).toHaveLength(1);
    expect(a.rack!.jam).toBeGreaterThan(0);
    expect(shoot(a, quad.lock - 0.5, [], true, false)).toEqual([]);
    const back = shoot(a, 0.6, [], true, false);
    expect(of(back, 'ready')).toHaveLength(1);
    expect(of(back, 'shot').length).toBeGreaterThan(0);
  });
  it('끊어 쏘면 잠기지 않는다', () => {
    const a = seat('quad');
    const ev = Array.from({ length: 6 }, () => [...shoot(a, 1, [], true, false), ...shoot(a, 1, [], false, false)]).flat();
    expect(of(ev, 'jam')).toEqual([]);
  });
  it('쏘는 동안에는 식지 않고, 손을 떼면 식는다', () => {
    const a = seat('quad');
    shoot(a, 1, [], true, false);
    const hot = a.rack!.heat;
    expect(hot).toBeCloseTo(quad.rate * quad.heat, -1);
    shoot(a, 0.5, [], false, false);
    expect(a.rack!.heat).toBeLessThan(hot);
    shoot(a, 3, [], false, false);
    expect(a.rack!.heat).toBe(0);
  });
  it('20mm는 탄창 하나를 다 비워도 잠기지 않는다', () => {
    const a = seat('twin20');
    const ev = shoot(a, twin20.mag / twin20.rate + 0.2, [], true, false);
    expect(of(ev, 'empty')).toHaveLength(1);
    expect(of(ev, 'jam')).toEqual([]);
  });
});

describe('시한신관', () => {
  it('반경 절반까지 온전하고 끝에서 45%, 밖에서는 0이다', () => {
    const { man, plane } = flak88.fuse!;
    expect(burstDamage(flak88, false, 0)).toBe(flak88.man);
    expect(burstDamage(flak88, false, man / 2)).toBe(flak88.man);
    expect(burstDamage(flak88, false, man)).toBeCloseTo(flak88.man * 0.45);
    expect(burstDamage(flak88, false, man + 0.1)).toBe(0);
    expect(burstDamage(flak88, true, plane * 0.9)).toBeGreaterThan(0);
    expect(burstDamage(flak88, true, plane + 0.1)).toBe(0);
  });
  it('신관이 없는 포는 범위 피해도 없다', () => {
    expect(burstDamage(twin20, false, 0.5)).toBe(0);
    expect(burstDamage(quad, true, 1)).toBe(0);
  });
  it('겨눈 거리에서 터져 둘레의 낙하산 여러 명을 함께 잡는다', () => {
    const a = seat('flak88');
    const men = [0, 4, -4].map((d, i) => still(i, 10, 40, a.eye.z + d));
    const far = still(9, 10, 40, a.eye.z + 40);
    const ev = shoot(a, 1, [...men, far]);
    const [burst] = of(ev, 'burst');
    expect(gap(burst!.at, men[0]!)).toBeLessThan(2.5);
    expect(of(ev, 'hit').map((e) => e.who.id).sort()).toEqual([0, 1, 2]);
    for (const e of of(ev, 'hit')) expect(e.damage).toBeGreaterThanOrEqual(100);
  });
  it('조준점이 없으면 조준선 가까운 표적에 맞춰 터진다', () => {
    const a = seat('flak88');
    const t = still(3, a.eye.x + 60, a.eye.y + 60, a.eye.z + 3);
    a.look(-Math.PI / 2, Math.PI / 4);
    expect(a.focus([t])).toBe(t);
    const [burst] = of(shoot(a, 1, [t], true, false), 'burst');
    expect(gap(burst!.at, t)).toBeLessThan(6);
  });
  it('겨눈 데에 아무도 없으면 정한 거리에서 터진다', () => {
    const a = seat('flak88');
    a.look(-Math.PI / 2, 1);
    expect(a.focus([still(1, a.eye.x - 60, 60, 0)])).toBeNull();
    const [burst] = of(shoot(a, 1, [], true, false), 'burst');
    expect(gap(burst!.at, a.eye)).toBeCloseTo(rangeOf(flak88) * AA_SEAT.idle, 0);
  });
});

describe('낙하산과 수송기', () => {
  const jumper = (): AaTarget => ({ ...still(1, -4, 34, 6), vx: 0.4, vy: -AIRDROP.fall });
  /** 편대가 실제로 나타나는 자리에서 실제 빠르기로 지나간다 */
  const trio = (): AaTarget[] => TRIO.map(([x, y, z], id) => ({ id, plane: true, x, y: PASS.y + y, z: PASS.from + z, vx: 0, vy: 0, vz: PASS.speed }));
  it.each(AA_KINDS)('%s는 내려오는 낙하산병을 쓰러뜨린다', (k) => {
    expect(sum(shoot(seat(k), 3, [jumper()]), false)).toBeGreaterThanOrEqual(100);
  });
  it.each(AA_KINDS)('%s는 한 번 지나가는 편대에서 수송기를 떨어뜨린다', (k) => {
    const a = seat(k);
    const ev = shoot(a, PASS.life, trio());
    expect(of(ev, 'hit').some((e) => e.down)).toBe(true);
    expect(a.planes).toBeGreaterThan(0);
  });
  it('88mm 한 발은 나란히 나는 두 대에 함께 닿고, 20mm는 한 대에만 닿는다', () => {
    const pair = (): AaTarget[] => [still(0, 0, 90, 0, true), still(1, 0, 90, 24, true)];
    const who = (k: AaKind): number => new Set(of(shoot(seat(k), 1, pair()), 'hit').map((e) => e.who.id)).size;
    expect(who('flak88')).toBe(2);
    expect(who('twin20')).toBe(1);
  });
  it('20mm는 사람에게 강하고 기체에는 약하다', () => {
    expect(twin20.plane / twin20.man).toBeLessThan(quad.plane / quad.man);
    expect(twin20.plane / twin20.man).toBeLessThan(flak88.plane / flak88.man);
  });
  it('한 대는 한 번만 떨어지고, 상처는 편대가 바뀌면 잊는다', () => {
    const a = seat('quad');
    const t = still(0, 0, 60, 16, true);
    const ev = shoot(a, 3, [t]);
    expect(of(ev, 'hit').filter((e) => e.down)).toHaveLength(1);
    expect(a.planes).toBe(1);
    // 편대가 지나가고 포가 식기를 기다린다
    shoot(a, 6, [], false, false);
    expect(of(shoot(a, 3, [still(0, 0, 60, 16, true)]), 'hit').some((e) => e.down)).toBe(true);
  });
});

describe('기존 규칙과의 연결', () => {
  it('대공포로 쓰러뜨린 낙하산병은 낙하 저지와 내 몫에 함께 오른다', () => {
    const m = new AirdropMission(field, 1);
    const sim = new Sim(field, makeNav(field), 1, false, undefined, 0, m);
    for (let t = 0; t < AIRDROP.first + 3; t += 1 / 30) sim.step(1 / 30, idleInput());
    const j = m.drop.falling[0]!;
    const s = m.soldier(sim, j);
    const downed = m.drop.downed;
    sim.damage(s, AA_SPECS.flak88.man, sim.player, false, 'aa', { x: LINE_X, y: 2, z: 4 });
    for (let t = 0; t < 0.2; t += 1 / 30) sim.step(1 / 30, idleInput());
    expect(s.alive).toBe(false);
    expect([m.drop.downed, m.drop.mine]).toEqual([downed + 1, 1]);
    expect(j).toMatchObject({ state: 'downed', mine: true });
  });
  it('수송기 격추는 기존 편대의 손실 표를 그대로 쓴다', () => {
    const b = new Battery();
    b.pass();
    expect(b.plan.strike(1)).toBe(1);
    expect(b.downed).toBe(1);
    expect(b.tumble(1)).not.toBeNull();
    expect(b.plan.strike(1)).toBeNull();
  });
  it('플레이어 포를 쏘아도 아군 포대의 상태는 바뀌지 않는다', () => {
    const b = new Battery();
    const before = JSON.stringify(b);
    shoot(seat('quad'), 1, [still(0, 0, 60, 16, true)]);
    expect(JSON.stringify(b)).toBe(before);
  });
});
