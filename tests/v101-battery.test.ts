import { describe, expect, it } from 'vitest';
import { Airdrop, AIRDROP } from '../src/core/airdrop';
import { Battery, GUNS, GUN_Y, PASS, TRIO, type BatteryEvent } from '../src/core/battery';
import { buildField } from '../src/core/fieldmap';

const spots = [{ x: 0, y: 0, z: 0 }, { x: 8, y: 0, z: 12 }, { x: -10, y: 0, z: -9 }];
const fresh = (): { drop: Airdrop; aa: Battery } => ({ drop: new Airdrop(3, spots), aa: new Battery() });
/** 규칙과 대공포를 함께 돌린다. clear면 뛰어내린 적을 9초 만에 맞혀 다음 무리를 부른다. */
function run(s: { drop: Airdrop; aa: Battery }, sec: number, clear = false, dt = 1 / 30): BatteryEvent[] {
  const out: BatteryEvent[] = [];
  for (let t = 0; t < sec; t += dt) {
    s.drop.step(dt);
    if (clear) for (const j of s.drop.falling) if (j.t > 9) s.drop.shot(j, false);
    out.push(...s.aa.step(dt, s.drop));
  }
  return out;
}
const shots = (ev: BatteryEvent[]) => ev.filter((e) => e.t === 'shot');

describe('아군 대공포', () => {
  it('진지 넷이 방어선 둘레에 있고 예광탄은 빨강·초록·노랑이다', () => {
    expect(GUNS).toHaveLength(4);
    const hue = (c: number): string => (((c >> 16) & 255) > 180 ? (((c >> 8) & 255) > 120 ? '노랑' : '빨강') : '초록');
    expect(new Set(GUNS.map((g) => hue(g.tracer)))).toEqual(new Set(['빨강', '초록', '노랑']));
  });
  it('벽이나 모래주머니와 겹치지 않는다', () => {
    const { solids } = buildField();
    for (const g of GUNS) expect(solids.some((s) => s.y0 < 1 && s.y1 < 39 && g.x > s.x0 - 2 && g.x < s.x1 + 2 && g.z > s.z0 - 2 && g.z < s.z1 + 2)).toBe(false);
  });
  it('첫 무리가 뛰어내리기 전에 편대가 나타나고 포가 불을 뿜는다', () => {
    const s = fresh();
    const ev = run(s, 2.5);
    expect(s.drop.wave).toBe(0);
    expect(s.aa.t).toBeGreaterThan(0);
    expect(shots(ev).length).toBeGreaterThan(10);
  });
  it('첫 편대에서 정해진 한 대를 스스로 떨어뜨린다', () => {
    const s = fresh();
    const ev = run(s, 12);
    expect(ev.filter((e) => e.t === 'hit')).toHaveLength(1);
    expect(ev.filter((e) => e.t === 'blast')).toHaveLength(1);
    expect(s.aa.downed).toBe(1);
  });
  it('같은 때에 같은 수송기가 맞는다', () => {
    const when = (): number => {
      const s = fresh();
      for (let t = 0; t < 12; t += 1 / 30) {
        s.drop.step(1 / 30);
        if (s.aa.step(1 / 30, s.drop).some((e) => e.t === 'hit')) return t;
      }
      return -1;
    };
    expect(when()).toBe(when());
    expect(when()).toBeGreaterThan(0);
  });
  it('다섯 무리를 지나는 동안 여러 대를 떨어뜨리지만 전부는 아니다', () => {
    const s = fresh();
    run(s, 160, true);
    expect(s.drop.wave).toBe(s.drop.waves);
    expect(s.aa.downed).toBeGreaterThanOrEqual(4);
    expect(s.aa.downed).toBeLessThan(TRIO.length * AIRDROP.waves.length);
  });
  it('방어 규칙의 숫자는 하나도 건드리지 않는다', () => {
    const [a, b] = [fresh(), fresh()];
    run(a, 40);
    for (let t = 0; t < 40; t += 1 / 30) b.drop.step(1 / 30);
    const pick = (d: Airdrop) => [d.wave, d.downed, d.mine, d.landed, d.cleared, d.lineHp, d.left, d.jumpers.map((j) => [j.id, j.x, j.y, j.z, j.state])];
    expect(pick(a.drop)).toEqual(pick(b.drop));
    expect(a.aa.downed).toBeGreaterThan(0);
  });
  it('바로 맞힌 수를 돌려주고, 한 편대는 세 대까지다', () => {
    const s = fresh();
    run(s, 1.5);
    expect(s.aa.strike(2)).toBe(2);
    expect(s.aa.downed).toBe(2);
    expect(s.aa.strike(5)).toBe(1);
    expect(s.aa.strike()).toBe(0);
    expect(s.aa.downed).toBe(3);
  });
  it('하늘이 비었어도 한 편대를 불러와 맞힌다', () => {
    const s = fresh();
    expect(s.aa.t).toBe(-1);
    expect(s.aa.strike()).toBe(1);
    expect(s.aa.t).toBeGreaterThan(0);
    // 불러온 편대는 저절로 떨어지는 기체가 없다
    run(s, 9);
    expect(s.aa.downed).toBe(1);
  });
  it('편대가 지나가면 하늘이 비고, 세어 둔 수는 남는다', () => {
    const s = fresh();
    run(s, 16);
    expect(s.aa.t).toBe(-1);
    expect(s.aa.downed).toBe(1);
  });
  it('떨어지는 기체가 있으면 땅에 닿을 때까지 지켜본다', () => {
    const s = fresh();
    run(s, 0.7 + PASS.life - 0.5);
    s.aa.strike(1);
    const ev = run(s, 12);
    expect(ev.filter((e) => e.t === 'blast')).toHaveLength(1);
    expect(s.aa.t).toBe(-1);
  });
  it('맞은 수송기는 방어선에서 먼 동쪽으로 미끄러지며 땅에 닿는다', () => {
    const s = fresh();
    s.aa.strike(1);
    const from = s.aa.plane(0);
    for (let i = 0; i < 400 && !s.aa.plan.down(0); i++) s.aa.step(1 / 60, s.drop);
    const at = s.aa.plane(0);
    expect(at.y).toBeCloseTo(0, 0);
    expect(at.x).toBeGreaterThan(from.x + 15);
  });
  it('쏘라면 계속 쏘고, 멈추라면 멈추고, 맡기면 스스로 정한다', () => {
    const s = fresh();
    s.aa.order = false;
    expect(shots(run(s, 3))).toHaveLength(0);
    expect(s.aa.firing).toBe(false);
    s.aa.order = true;
    s.aa.step(1 / 30, s.drop);
    expect(s.aa.guns.every((g) => g.firing)).toBe(true);
    s.aa.order = null;
    const ev = run(s, 20);
    expect(shots(ev).length).toBeGreaterThan(0);
  });
  it('막이 끝나면 포성이 멎는다', () => {
    const s = fresh();
    run(s, 6);
    s.drop.complete();
    run(s, 0.1);
    expect(shots(run(s, 5))).toHaveLength(0);
  });
  it('포신은 하늘을 향하고, 쏜 탄은 표적 둘레에 모인다', () => {
    const s = fresh();
    run(s, 2);
    for (const g of s.aa.guns) expect(g.pitch).toBeGreaterThan(0.1);
    for (const e of shots(run(s, 1))) if (e.t === 'shot') expect(e.to.y).toBeGreaterThan(GUN_Y + 20);
  });
  it('네 문이 함께 쏘아도 1초에 서른 발 남짓이라 예광탄 자리(72)가 넘치지 않는다', () => {
    const s = fresh();
    s.aa.order = true;
    expect(shots(run(s, 10, false, 1 / 60)).length / 10).toBeLessThan(36);
  });
  it('느린 기기의 긴 걸음에서도 한 문이 한 걸음에 한 발만 낸다', () => {
    const s = fresh();
    s.aa.order = true;
    for (let i = 0; i < 20; i++) expect(shots(s.aa.step(0.2, s.drop)).length).toBeLessThanOrEqual(GUNS.length);
  });
});
