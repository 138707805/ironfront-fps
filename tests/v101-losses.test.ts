import { describe, expect, it } from 'vitest';
import { Bomber, MATES, WING_COST, WING_LOSS } from '../src/core/bomber';
import { DROP, PLANE_LOSS, WINGS } from '../src/core/drop';
import { BURN, DEPTH, diveOf, Losses, type LossEvent, type LossPlan } from '../src/core/losses';
import { mulberry32 } from '../src/core/math';

const run = (l: Losses, sec: number, dt = 1 / 30): (LossEvent & { at: number })[] => {
  const out: (LossEvent & { at: number })[] = [];
  for (let t = 0; t < sec; t += dt) for (const e of l.step(dt)) out.push({ ...e, at: l.clock });
  return out;
};
const ONE: readonly LossPlan[] = [{ id: 3, at: 2, side: 1 }];

describe('편대에서 떨어져 나가는 기체', () => {
  it('정해진 때에 맞고, 줄을 벗어나고, 터진다', () => {
    const ev = run(new Losses(ONE), 20);
    expect(ev.map((e) => e.t)).toEqual(['hit', 'fall', 'blast']);
    expect(ev[0]!.at).toBeCloseTo(2, 1);
    expect(ev[1]!.at).toBeCloseTo(2 + BURN, 1);
    expect(ev[2]!.at).toBeCloseTo(2 + BURN + diveOf(), 1);
  });
  it('걸음의 길이가 달라도 같은 일이 한 번씩만 일어난다', () => {
    for (const dt of [1 / 144, 1 / 60, 0.1, 0.5]) expect(run(new Losses(ONE), 20, dt).map((e) => e.t)).toEqual(['hit', 'fall', 'blast']);
  });
  it('한 걸음에 끝까지 건너뛰어도 순서대로 모두 알린다', () => {
    expect(new Losses(ONE).step(60).map((e) => e.t)).toEqual(['hit', 'fall', 'blast']);
  });
  it('맞기 전에는 제자리이고, 터진 뒤에는 사라진 것으로 친다', () => {
    const l = new Losses(ONE);
    l.step(1.9);
    expect([l.tumble(3), l.hit(3), l.down(3), l.lost]).toEqual([null, false, false, 0]);
    l.step(0.2);
    expect([l.tumble(3)!.stage, l.hit(3), l.down(3), l.lost]).toEqual(['burning', true, false, 1]);
    l.step(BURN);
    expect(l.tumble(3)!.stage).toBe('falling');
    l.step(diveOf());
    expect([l.tumble(3)!.stage, l.down(3)]).toEqual(['gone', true]);
  });
  it('떨어질수록 낮아지고 뒤로 처지며 더 기운다', () => {
    const l = new Losses([{ id: 0, at: 0, side: 1 }]);
    let was = { y: 0, z: 0 };
    l.step(1e-3);
    for (let i = 0; i < 30; i++) {
      l.step(0.3);
      const t = l.tumble(0)!;
      if (t.stage === 'gone') break;
      expect(t.y).toBeLessThan(was.y);
      expect(t.z).toBeGreaterThan(was.z);
      was = t;
    }
    expect(l.tumble(0)!.bank).toBeGreaterThan(1.5);
    expect(l.tumble(0)!.pitch).toBeLessThan(-0.8);
  });
  it('side가 반대면 반대쪽으로 기울고 미끄러진다', () => {
    const l = new Losses([{ id: 0, at: 0, side: 1 }, { id: 1, at: 0, side: -1 }]);
    l.step(BURN + 3);
    const [a, b] = [l.tumble(0)!, l.tumble(1)!];
    expect(a.x).toBeCloseTo(-b.x, 6);
    expect(Math.sign(a.bank)).toBe(1);
    expect(Math.sign(b.bank)).toBe(-1);
  });
  it('터지는 순간 정해진 높이만큼 내려와 있다', () => {
    for (const [burn, depth] of [[BURN, DEPTH], [0.8, 96], [2.4, 262]] as const) {
      const l = new Losses([{ id: 0, at: 0, side: 1, burn, depth }]);
      l.step(burn + diveOf(burn, depth) + 0.01);
      expect(l.tumble(0)!.y).toBeCloseTo(-depth, 3);
      expect(l.down(0)).toBe(true);
    }
  });
  it('앞당겨 맞히면 바로 맞은 것으로 치고 그때부터 같은 순서로 떨어진다', () => {
    const l = new Losses([{ id: 7, at: 50, side: 1 }, { id: 8, at: 60, side: 1 }]);
    l.step(1);
    expect(l.strike()).toBe(7);
    expect([l.hit(7), l.hit(8), l.lost]).toEqual([true, false, 1]);
    const ev = run(l, 20);
    expect(ev.map((e) => [e.id, e.t])).toEqual([[7, 'hit'], [7, 'fall'], [7, 'blast']]);
  });
  it('남은 기체가 없으면 null이다', () => {
    const l = new Losses(ONE);
    expect([l.strike(), l.strike()]).toEqual([3, null]);
  });
  it('앞당겨 맞은 기체는 정해진 때가 와도 다시 맞지 않는다', () => {
    const l = new Losses(ONE);
    l.strike();
    expect(run(l, 20).filter((e) => e.t === 'hit')).toHaveLength(1);
  });
});

describe('폭격기 편대의 손실', () => {
  it('첫 파도 뒤 10초와 25초에 서로 다른 동료가 맞는다', () => {
    expect(WING_LOSS.map((p) => p.at)).toEqual([10, 25]);
    expect(new Set(WING_LOSS.map((p) => p.id)).size).toBe(2);
    for (const p of WING_LOSS) expect(MATES[p.id]).toBeDefined();
  });
  it('내 기체에서 먼 쪽으로 기울어 나를 덮치지 않는다', () => {
    const l = new Losses(WING_LOSS);
    l.step(25 + BURN + 4);
    for (const { id } of WING_LOSS) expect(Math.sign(l.tumble(id)!.x)).toBe(Math.sign(MATES[id]!.x));
  });
  it('두 대를 잃어도 그것만으로 편대가 무너지지 않는다', () => {
    const b = new Bomber(mulberry32(1));
    for (const _ of WING_LOSS) b.damageFormation(Math.min(WING_COST, b.formation - 1));
    expect(b.formation).toBe(100 - WING_COST * 2);
    b.damageFormation(b.formation - 1);
    b.damageFormation(Math.min(WING_COST, b.formation - 1));
    expect([b.formation, b.failed]).toEqual([1, false]);
  });
  it('떨어져 나간 동료를 노리던 적기는 내 기체 쪽으로 돌아서고, 난수는 그대로다', () => {
    const play = (gone: readonly number[]): Bomber => {
      const b = new Bomber(mulberry32(9));
      for (const id of gone) b.gone.add(id);
      for (let t = 0; t < 14; t += 1 / 30) b.step(1 / 30);
      return b;
    };
    const [a, b] = [play([]), play([0, 1, 2, 3])];
    expect(b.wave).toBe(a.wave);
    expect(b.raiders.map((r) => r.id)).toEqual(a.raiders.map((r) => r.id));
    expect(b.raiders.map((r) => r.mark)).toEqual(a.raiders.map((r) => r.mark));
  });
});

describe('수송기 편대의 손실', () => {
  it('셋이 정해진 때에 떨어지고 모두 편대에 있는 기체다', () => {
    expect(PLANE_LOSS).toHaveLength(3);
    expect(PLANE_LOSS.map((p) => p.at)).toEqual([...PLANE_LOSS.map((p) => p.at)].sort((a, b) => a - b));
    for (const p of PLANE_LOSS) expect(WINGS[p.id]).toBeDefined();
  });
  it('첫 대는 문이 열린 뒤, 스스로 떠밀리기 전에 맞는다', () => {
    expect(PLANE_LOSS[0]!.at).toBeGreaterThan(DROP.door[1]);
    expect(PLANE_LOSS[0]!.at).toBeLessThan(DROP.shove);
  });
  it('문 밖(북쪽)에 보이는 기체가 먼저 맞고, 떨어질수록 더 멀어진다', () => {
    const first = WINGS[PLANE_LOSS[0]!.id]!;
    expect(first.z).toBeLessThan(0);
    const l = new Losses(PLANE_LOSS);
    l.step(PLANE_LOSS[0]!.at + 6);
    expect(l.tumble(PLANE_LOSS[0]!.id)!.x).toBeLessThan(-3);
  });
  it('들판에 닿는 높이에서 터진다', () => {
    for (const p of PLANE_LOSS) expect(p.depth).toBe(DROP.alt + WINGS[p.id]!.y);
  });
  it('착지하기 전에 세 대가 모두 맞는다', () => {
    const down = DROP.green + DROP.alt / DROP.sink;
    expect(PLANE_LOSS.at(-1)!.at).toBeLessThan(down);
  });
  it('편대의 기체끼리, 또 내 기체와 겹치지 않는다', () => {
    const all = [{ x: 0, y: 0, z: 0 }, ...WINGS];
    all.forEach((a, i) => all.slice(i + 1).forEach((b) => expect(Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z)).toBeGreaterThan(30)));
  });
});
