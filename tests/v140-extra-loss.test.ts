import { describe, expect, it } from 'vitest';
import { DROP, PLANE_LOSS, WINGS } from '../src/core/drop';
import { EXTRA_LOSS, join } from '../src/core/drophit';
import { BURN, diveOf, Losses } from '../src/core/losses';

const end = (p: (typeof EXTRA_LOSS)[number]): number => p.at + p.burn! + diveOf(p.burn, p.depth);

describe('더 떨어지는 편대기의 일정', () => {
  it('기존 세 대는 그대로 두고 네 대를 더한다', () => {
    expect(PLANE_LOSS.map((p) => [p.id, p.at])).toEqual([[0, 4.4], [2, 12.5], [6, 22]]);
    expect(EXTRA_LOSS).toHaveLength(4);
  });
  it('기존 세 대와 겹치지 않는, 실제 편대의 기체다', () => {
    const ids = [...PLANE_LOSS, ...EXTRA_LOSS].map((p) => p.id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const id of ids) expect(WINGS[id]).toBeDefined();
  });
  it('때가 서로 벌어져 하나씩 눈에 들어온다', () => {
    const at = [...PLANE_LOSS, ...EXTRA_LOSS].map((p) => p.at).sort((a, b) => a - b);
    at.slice(1).forEach((t, i) => expect(t - at[i]!).toBeGreaterThan(1.5));
  });
  it('문이 열린 뒤에 맞기 시작한다', () => {
    for (const p of EXTRA_LOSS) expect(p.at).toBeGreaterThan(DROP.door[1]);
  });
  it('기본보다 오래 타고, 제 높이에서 들판까지 떨어진다', () => {
    for (const p of EXTRA_LOSS) {
      expect(p.burn).toBeGreaterThan(BURN);
      expect(p.burn).toBeGreaterThan(PLANE_LOSS[0]!.burn!);
      expect(p.depth).toBe(DROP.alt + WINGS[p.id]!.y);
    }
  });
  it('한쪽으로만 몰리지 않고 양쪽으로 기운다', () => {
    expect(new Set(EXTRA_LOSS.map((p) => p.side))).toEqual(new Set([1, -1]));
  });
});

describe('추락의 흐름', () => {
  const run = (sec: number, dt = 1 / 30): { l: Losses; ev: string[] } => {
    const l = new Losses(EXTRA_LOSS);
    const ev: string[] = [];
    for (let t = 0; t < sec; t += dt) ev.push(...l.step(dt).map((e) => `${e.t}${e.id}`));
    return { l, ev };
  };
  const last = Math.max(...EXTRA_LOSS.map(end));
  it('네 대 모두 맞고, 떨어지고, 들판에 부딪힌다', () => {
    const { l, ev } = run(last + 1);
    for (const { id } of EXTRA_LOSS) expect(ev.filter((e) => e.endsWith(String(id)))).toEqual([`hit${id}`, `fall${id}`, `blast${id}`]);
    expect(EXTRA_LOSS.every((p) => l.down(p.id))).toBe(true);
    expect(l.lost).toBe(4);
  });
  it('걸음이 길어도 같은 일이 같은 수만큼 일어난다', () => {
    expect(run(last + 1, 0.25).ev.sort()).toEqual(run(last + 1).ev.sort());
  });
  it('불붙어 버티다가 기운 쪽으로 돌며 땅까지 내려간다', () => {
    const p = EXTRA_LOSS[0]!;
    const burning = run(p.at + 1).l.tumble(p.id)!;
    const falling = run(p.at + p.burn! + 4).l.tumble(p.id)!;
    expect([burning.stage, falling.stage]).toEqual(['burning', 'falling']);
    expect(Math.sign(falling.bank)).toBe(p.side);
    expect(Math.abs(falling.bank)).toBeGreaterThan(Math.abs(burning.bank));
    const ground = run(end(p) + 0.5).l.tumble(p.id)!;
    expect(ground.stage).toBe('gone');
    expect(-ground.y).toBeCloseTo(p.depth!, 0);
  });
});

describe('지금 맞히기와 두 표 합치기', () => {
  it('부를 때마다 성한 다음 기체가 맞고, 다 맞으면 없다', () => {
    const l = new Losses(EXTRA_LOSS);
    expect([1, 2, 3, 4, 5].map(() => l.strike())).toEqual([...EXTRA_LOSS.map((p) => p.id), null]);
  });
  it('id를 주면 그 기체만 맞고, 두 번은 맞지 않는다', () => {
    const l = new Losses(EXTRA_LOSS);
    expect(l.strike(4)).toBe(4);
    expect(l.strike(4)).toBeNull();
    expect(l.strike(99)).toBeNull();
    expect(l.lost).toBe(1);
  });
  it('화면은 두 표를 하나처럼 읽는다', () => {
    const [a, b] = [new Losses(PLANE_LOSS), new Losses(EXTRA_LOSS)];
    const f = join(a, b);
    expect(f.plan.map((p) => p.id).sort()).toEqual([0, 1, 2, 3, 4, 5, 6]);
    a.strike(0);
    b.strike(3);
    a.step(1);
    b.step(1);
    expect([0, 1, 2, 3].map((id) => f.hit(id))).toEqual([true, false, false, true]);
    expect(f.tumble(3)).toEqual(b.tumble(3));
    expect(f.tumble(0)).toEqual(a.tumble(0));
    expect(f.tumble(1)).toBeNull();
    a.step(30);
    expect([f.down(0), f.down(3)]).toEqual([true, false]);
  });
});
