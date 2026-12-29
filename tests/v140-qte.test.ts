import { describe, expect, it } from 'vitest';
import { LandingQte, QTE, QTE_BEATS } from '../src/core/landingqte';

const DT = 1 / 60;
/** 시각 a에서 b까지 걸으며 일어난 일과 그때를 모은다. on은 걸음마다 불린다. */
function walk(q: LandingQte, a: number, b: number, on: (t: number) => void = () => {}): { e: string; t: number }[] {
  const out: { e: string; t: number }[] = [];
  for (let t = a + DT; t <= b; t += DT) {
    for (const e of q.step(t)) out.push({ e, t });
    on(t);
  }
  return out;
}
const openAt = (i: number): number => QTE.first + i * QTE.every;
/** i번째 창이 열린 직후 */
const at = (i: number, into = 0.2): LandingQte => {
  const q = new LandingQte();
  q.seek(openAt(i) + into);
  return q;
};

describe('기관실 QTE의 박자표', () => {
  it('25~85초에만 돌고, 주기는 2.4~3.2초, 창은 0.85초다', () => {
    expect([QTE.from, QTE.to, QTE.open]).toEqual([25, 85, 0.85]);
    expect(QTE.every).toBeGreaterThanOrEqual(2.4);
    expect(QTE.every).toBeLessThanOrEqual(3.2);
  });
  it('첫 창은 25초 뒤에 열리고 마지막 창은 85초 전에 닫힌다', () => {
    expect(QTE.first).toBeGreaterThan(QTE.from);
    expect(openAt(QTE_BEATS - 1) + QTE.open).toBeLessThanOrEqual(QTE.to);
    expect(openAt(QTE_BEATS) + QTE.open).toBeGreaterThan(QTE.to);
  });
  it('처음부터 끝까지 흘리면 창이 정한 수만큼 규칙적으로 열린다', () => {
    const q = new LandingQte();
    const opens = walk(q, 0, 90).filter((e) => e.e === 'open').map((e) => e.t);
    expect(opens).toHaveLength(QTE_BEATS);
    expect(q.beats).toBe(QTE_BEATS);
    opens.forEach((t, i) => expect(t).toBeCloseTo(openAt(i), 1));
  });
  it('1막과 85초 뒤에는 꺼져 있고 누름도 세지 않는다', () => {
    for (const t of [0, 10, 24.9, 85, 89]) {
      const q = new LandingQte();
      q.seek(t);
      expect(q.active, `${t}초`).toBe(false);
      expect(q.press()).toBeNull();
      expect([q.misses, q.output, q.prompt]).toEqual([0, QTE.start, '']);
    }
  });
  it('걸음이 길어도 창을 건너뛰지 않는다', () => {
    for (const dt of [1 / 144, 1 / 20, 1 / 5]) {
      const q = new LandingQte();
      for (let t = 0; t < 90; t += dt) q.step(t);
      expect(q.beats, `dt ${dt}`).toBe(QTE_BEATS);
    }
  });
});

describe('창 안과 창 밖', () => {
  it('창 안에 누르면 성공이고 출력과 속도가 오른다', () => {
    const q = at(0);
    expect(q.window).toBe(true);
    const speed = q.speed;
    expect(q.press()).toBe('hit');
    expect([q.hits, q.misses, q.window]).toEqual([1, 0, false]);
    expect(q.output).toBeCloseTo(QTE.start + QTE.hit);
    expect(q.speed).toBeGreaterThan(speed);
  });
  it('창을 놓치면 한 번만 실패로 세고 출력이 떨어진다', () => {
    const q = at(0);
    const ev = walk(q, openAt(0) + 0.2, openAt(1) - 0.1);
    expect(ev.map((e) => e.e)).toEqual(['miss']);
    expect(ev[0]!.t).toBeCloseTo(openAt(0) + QTE.open, 1);
    expect([q.hits, q.misses]).toEqual([0, 1]);
    expect(q.output).toBeCloseTo(QTE.start - QTE.miss);
  });
  it('창 밖에서 누르면 실패이고, 놓친 것보다는 덜 깎인다', () => {
    const q = at(0, QTE.open + 0.5);
    expect(q.window).toBe(false);
    expect(q.press()).toBe('stray');
    expect(q.misses).toBe(1);
    expect(q.output).toBeCloseTo(QTE.start - QTE.stray);
    expect(QTE.stray).toBeLessThan(QTE.miss);
  });
  it('이미 맞힌 창에서 더 두드린 것은 벌하지 않는다', () => {
    const q = at(3);
    q.press();
    expect(q.press()).toBeNull();
    expect([q.hits, q.misses]).toEqual([1, 0]);
  });
  it('두드리기만 하면 손해다: 창 밖 누름이 쌓인다', () => {
    const q = new LandingQte();
    let n = 0;
    walk(q, 25, 85, () => ++n % 20 === 0 && q.press());
    expect(q.misses).toBeGreaterThan(q.hits);
    expect(q.output).toBeLessThan(QTE.start);
  });
});

describe('출력과 속도', () => {
  it('속도 배율은 0.6~1.4배다', () => {
    const q = new LandingQte();
    expect(q.speed).toBeCloseTo(1);
    q.output = 0;
    expect(q.speed).toBeCloseTo(0.6);
    q.output = 1;
    expect(q.speed).toBeCloseTo(1.4);
  });
  it('모두 맞히면 출력이 가득 차고, 모두 놓치면 바닥이다', () => {
    const good = new LandingQte();
    walk(good, 25, 85, () => good.window && good.press());
    expect([good.hits, good.misses, good.output]).toEqual([QTE_BEATS, 0, 1]);
    const bad = new LandingQte();
    walk(bad, 25, 85);
    expect([bad.hits, bad.misses, bad.output]).toEqual([0, QTE_BEATS, 0]);
  });
  it('출력은 0과 1을 넘지 않는다', () => {
    const q = at(0);
    q.hurt(9, false);
    expect(q.output).toBe(0);
    for (let i = 0; i < 30; i++) {
      q.window = true;
      q.judge(true);
    }
    expect(q.output).toBe(1);
  });
  it('안내 문구는 창이 열렸을 때 바뀐다', () => {
    expect(at(0).prompt).toBe('지금! 펌프');
    expect(at(0, 1.5).prompt).toBe('박자를 기다려');
  });
});

describe('판정·건너뛰기·흔들림', () => {
  it('judge는 열린 창에만 듣고 성공과 실패를 가른다', () => {
    const q = at(1);
    expect(q.judge(false)).toBe(true);
    expect([q.hits, q.misses]).toEqual([0, 1]);
    expect(q.judge(true)).toBe(false);
    const p = at(1);
    expect(p.judge(true)).toBe(true);
    expect([p.hits, p.misses]).toEqual([1, 0]);
  });
  it('건너뛴 사이의 창은 놓친 것으로 세지 않는다', () => {
    const q = new LandingQte();
    q.seek(80);
    expect(q.misses).toBe(0);
    expect(q.beats).toBeLessThanOrEqual(1);
  });
  it('창 한가운데로 건너뛰면 그 창이 열려 있다', () => {
    expect(at(5, 0.4)).toMatchObject({ window: true, beats: 1 });
    expect(at(5, 1.2)).toMatchObject({ window: false, beats: 0 });
  });
  it('서서 맞아 흔들리면 다음 창이 짧아지고, 시간이 지나면 돌아온다', () => {
    const q = at(0, 1);
    q.hurt(0.05, true);
    expect(q.span).toBe(QTE.shaken);
    const ev = walk(q, openAt(0) + 1, openAt(1) + QTE.open);
    expect(ev.map((e) => e.e)).toEqual(['open', 'miss']);
    expect(ev[1]!.t - ev[0]!.t).toBeCloseTo(QTE.shaken, 1);
    walk(q, openAt(1) + QTE.open, openAt(3) + 0.1);
    expect(q.span).toBe(QTE.open);
  });
  it('흔들리지 않은 피해는 창의 길이를 바꾸지 않는다', () => {
    const q = at(0, 1);
    q.hurt(0.05, false);
    expect(q.span).toBe(QTE.open);
  });
  it('바늘은 창의 자리(끝쪽)에 왔을 때 창이 열린다', () => {
    const edge = 1 - QTE.open / QTE.every;
    const q = at(2, 0.01);
    expect(q.tempo).toBeCloseTo(edge, 1);
    q.step(openAt(2) + QTE.open - 0.01);
    expect(q.tempo).toBeGreaterThan(0.97);
    q.step(openAt(2) + QTE.open + 0.05);
    expect(q.tempo).toBeLessThan(0.05);
  });
});
