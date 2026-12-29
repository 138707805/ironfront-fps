import { describe, expect, it } from 'vitest';
import { LandingAct } from '../src/core/landingact';
import { DUCK, LandingDuck } from '../src/core/landingduck';
import { QTE } from '../src/core/landingqte';

const at = (t: number, down = false): LandingDuck => {
  const d = new LandingDuck();
  d.seek(t);
  d.toggle(down);
  return d;
};
const sweep = (d: LandingDuck, a: number, b: number, dt = 1 / 60): boolean[] => {
  const out: boolean[] = [];
  d.seek(a);
  for (let t = a + dt; t <= b; t += dt) out.push(...d.step(t));
  return out;
};
/** 대본을 a초부터 b초까지 흘린다. 펌프는 만지지 않는다. */
const act = (a: number, b: number, down: boolean): LandingAct => {
  const m = new LandingAct();
  m.start();
  m.seek(a);
  m.duck.toggle(down);
  while (m.t < b) m.step(1 / 60);
  return m;
};

describe('기관총 사격 창', () => {
  it('2막과 3막에 네 번, 요청한 시각에 온다', () => {
    expect(DUCK.fire).toEqual([[32, 36], [44, 48], [66, 69], [78, 81]]);
  });
  it.each([[32, 36], [44, 48], [66, 69], [78, 81]])('%i~%i초에만 경고가 뜬다', (a, b) => {
    expect(at(a - 0.1).warn).toBe(false);
    expect(at(a).warn).toBe(true);
    expect(at((a + b) / 2).warn).toBe(true);
    expect(at(b).warn).toBe(false);
  });
  it('경고가 첫 발보다 먼저 떠서 숙일 틈이 있다', () => {
    const d = new LandingDuck();
    expect(sweep(d, 31.9, 32 + DUCK.lead - 0.05)).toEqual([]);
    expect(d.warn).toBe(true);
    expect(sweep(d, 32 + DUCK.lead - 0.05, 32 + DUCK.lead + 0.05)).toHaveLength(1);
  });
  it('사격 창 밖에서는 총알이 오지 않는다', () => {
    const d = new LandingDuck();
    expect([...sweep(d, 0, 32), ...sweep(d, 36, 44), ...sweep(d, 48, 66), ...sweep(d, 81, 90)]).toEqual([]);
  });
  it('걸음의 길이가 달라도 날아온 수가 같다', () => {
    const n = [1 / 144, 1 / 60, 0.2].map((dt) => sweep(new LandingDuck(), 30, 83, dt).length);
    expect(new Set(n).size).toBe(1);
    expect(n[0]).toBeGreaterThan(20);
  });
  it('탐조등은 사격 동안 배에 달라붙고 그 밖에는 흩어진다', () => {
    expect(at(33).lock).toBe(1);
    expect(at(40).lock).toBe(0);
    expect(at(31.5).lock).toBeGreaterThan(0);
  });
});

describe('숙이기', () => {
  it('누를 때마다 숙이고 풀린다', () => {
    const d = new LandingDuck();
    expect(d.down).toBe(false);
    d.toggle();
    expect(d.down).toBe(true);
    d.toggle();
    expect(d.down).toBe(false);
  });
  it('켜고 끄기를 정해 주면 그대로 따른다', () => {
    const d = new LandingDuck();
    d.toggle(true);
    d.toggle(true);
    expect(d.down).toBe(true);
    d.toggle(false);
    expect(d.down).toBe(false);
  });
  it('숙여서 막은 것은 도탄으로, 서서 맞은 것은 피탄으로 센다', () => {
    const d = at(32, true);
    const saved = sweep(d, 32, 36);
    expect(saved.every(Boolean)).toBe(true);
    expect([d.hits, d.blocked]).toEqual([0, saved.length]);
    d.toggle(false);
    const hurt = sweep(d, 44, 48);
    expect(hurt.some(Boolean)).toBe(false);
    expect(d.hits).toBe(hurt.length);
  });
  it('숙이면 피해가 정확히 70% 줄어든다', () => {
    expect(at(33, false).take(1)).toBe(1);
    expect(at(33, true).take(1)).toBeCloseTo(0.3);
    expect(1 - DUCK.keep).toBeCloseTo(0.7);
  });
});

describe('숙이기와 기관실의 연계', () => {
  it('서서 맞으면 숙였을 때보다 출력과 속도가 크게 떨어진다', () => {
    const [stand, low] = [act(32, 34.1, false), act(32, 34.1, true)];
    expect(low.qte.output).toBeGreaterThan(stand.qte.output);
    expect(low.qte.speed).toBeGreaterThan(stand.qte.speed);
    expect(stand.duck.hits).toBe(low.duck.blocked);
  });
  it('같은 구간의 총탄 손실이 30%만 남는다', () => {
    const loss = (down: boolean): number => {
      const m = new LandingAct();
      m.start();
      m.seek(32);
      m.duck.toggle(down);
      let n = 0;
      for (let i = 0; i < 60 * 1.6; i++) {
        const before = m.qte.output;
        if (m.step(1 / 60).some((e) => e.t === 'shot')) n += before - m.qte.output;
      }
      return n;
    };
    expect(loss(true) / loss(false)).toBeCloseTo(DUCK.keep, 5);
  });
  it('서서 맞은 뒤에 열리는 창은 짧아 놓치기 쉽다', () => {
    const next = (down: boolean): number => {
      const m = act(32, 34.5, down);
      while (!m.qte.window) m.step(1 / 60);
      return m.qte.span;
    };
    expect(next(false)).toBe(QTE.shaken);
    expect(next(true)).toBe(QTE.open);
  });
  it('침수도 숙이고 있으면 30%만 입는다', () => {
    const leak = (down: boolean): { lost: number; blocked: boolean } => {
      const m = new LandingAct();
      m.start();
      m.seek(37);
      m.duck.toggle(down);
      for (;;) {
        const before = m.qte.output;
        const e = m.step(1 / 60);
        const l = e.find((x) => x.t === 'leak');
        if (l && l.t === 'leak' && !e.some((x) => x.t === 'miss')) return { lost: before - m.qte.output, blocked: l.blocked };
      }
    };
    expect(leak(true).lost / leak(false).lost).toBeCloseTo(DUCK.keep, 5);
    expect([leak(true).blocked, leak(false).blocked]).toEqual([true, false]);
  });
});
