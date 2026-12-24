import { describe, expect, it } from 'vitest';
import {
  captureSpeed, CAPTURE_RATE, DRAIN_PER_POINT, drainTickets, loseTickets, makePoint, makeTickets,
  objectiveScore, START_TICKETS, stepPoint, winnerOf, type CaptureEvent, type Point,
} from '../src/core/conquest';

const hold = (p: Point, allies: number, enemies: number, sec: number): CaptureEvent[] => {
  const out: CaptureEvent[] = [];
  for (let t = 0; t < sec; t += 0.1) {
    const e = stepPoint(p, allies, enemies, 0.1);
    if (e) out.push(e);
  }
  return out;
};
const make = (owner: Point['owner'], value: number): Point => ({ ...makePoint('B', 0, 0, 0, 10), owner, value });

describe('거점 점령', () => {
  it('중립 거점을 혼자 점령하면 정해진 시간 뒤 아군 소유가 된다', () => {
    const p = make('neutral', 0);
    expect(hold(p, 1, 0, 1 / CAPTURE_RATE - 0.5)).toEqual([]);
    expect(p.owner).toBe('neutral');
    expect(p.capturing).toBe('ally');
    expect(hold(p, 1, 0, 1)).toEqual([{ kind: 'captured', team: 'ally' }]);
    expect(p).toMatchObject({ owner: 'ally', value: 1, capturing: null });
  });
  it('적 거점은 중립화를 거쳐 점령된다', () => {
    const p = make('enemy', -1);
    expect(hold(p, 2, 0, 20)).toEqual([
      { kind: 'lost', team: 'enemy' },
      { kind: 'captured', team: 'ally' },
    ]);
  });
  it('인원이 많을수록 빠르지만 상한이 있다', () => {
    expect(captureSpeed(3, 0)).toBeGreaterThan(captureSpeed(1, 0));
    expect(captureSpeed(20, 0)).toBe(captureSpeed(8, 0));
    expect(captureSpeed(0, 2)).toBe(-captureSpeed(2, 0));
  });
  it('동수 교전이면 멈추고 contested가 된다', () => {
    const p = make('ally', 0.6);
    hold(p, 2, 2, 5);
    expect(p).toMatchObject({ value: 0.6, contested: true, capturing: null });
  });
  it('교전 중 우세하면 느리게 진행된다', () => {
    expect(captureSpeed(3, 2)).toBeGreaterThan(0);
    expect(captureSpeed(3, 2)).toBeLessThan(captureSpeed(1, 0));
  });
  it('비면 소유 팀 게이지로 복귀하고, 중립은 0으로 돌아간다', () => {
    const mine = make('ally', 0.3);
    hold(mine, 0, 0, 20);
    expect(mine.value).toBe(1);
    const none = make('neutral', -0.5);
    expect(hold(none, 0, 0, 20)).toEqual([]);
    expect(none.value).toBe(0);
  });
});

describe('티켓과 승패', () => {
  it('보유 거점 수에 비례해 상대 티켓이 줄어든다', () => {
    const t = makeTickets();
    drainTickets(t, [make('ally', 1), make('ally', 1), make('enemy', -1), make('neutral', 0)], 10);
    expect(START_TICKETS - t.enemy).toBeCloseTo(DRAIN_PER_POINT * 20);
    expect(START_TICKETS - t.ally).toBeCloseTo(DRAIN_PER_POINT * 10);
  });
  it('사망하면 1장 줄고 0 아래로 내려가지 않는다', () => {
    const t = makeTickets();
    loseTickets(t, 'enemy');
    expect(t).toEqual({ ally: 200, enemy: 199 });
    loseTickets(t, 'enemy', 999);
    expect(t.enemy).toBe(0);
  });
  it('티켓이 0이 된 쪽이 진다', () => {
    expect(winnerOf({ ally: 1, enemy: 1 })).toBeNull();
    expect(winnerOf({ ally: 30, enemy: 0 })).toBe('ally');
    expect(winnerOf({ ally: 0, enemy: 30 })).toBe('enemy');
  });
});

describe('분대 배치 우선순위', () => {
  it('뺏기는 아군 거점 > 중립 > 적 거점 > 안전한 아군 거점', () => {
    const lossy: Point = { ...make('ally', 0.5), capturing: 'enemy' };
    const s = [lossy, make('neutral', 0), make('enemy', -1), make('ally', 1)].map((p) => objectiveScore(p, 'ally', 20, 0));
    expect([...s].sort((a, b) => b - a)).toEqual(s);
  });
  it('이미 많이 배정됐거나 멀면 점수가 낮아진다', () => {
    const p = make('neutral', 0);
    expect(objectiveScore(p, 'ally', 20, 3)).toBeLessThan(objectiveScore(p, 'ally', 20, 0));
    expect(objectiveScore(p, 'ally', 90, 0)).toBeLessThan(objectiveScore(p, 'ally', 20, 0));
  });
});
