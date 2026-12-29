import { describe, expect, it } from 'vitest';
import { CRAFTS, Landing, LANDING_SEC } from '../src/core/landing';
import { LANDING_ACT, LandingAct, type ActEvent } from '../src/core/landingact';
import { DUCK } from '../src/core/landingduck';

const A = LANDING_ACT;
const begin = (t = 0): LandingAct => {
  const m = new LandingAct();
  m.start();
  if (t) m.seek(t);
  return m;
};
const roll = (m: LandingAct, sec: number, dt = 1 / 60, on: () => void = () => {}): { e: ActEvent; t: number }[] => {
  const out: { e: ActEvent; t: number }[] = [];
  for (let i = 0; i < Math.round(sec / dt); i++) {
    for (const e of m.step(dt)) out.push({ e, t: m.t });
    on();
  }
  return out;
};
const names = (ev: { e: ActEvent }[], ...t: ActEvent['t'][]): ActEvent[] => ev.map((x) => x.e).filter((e) => t.includes(e.t));

describe('상륙 90초 3막의 시각', () => {
  it('막은 0·25·60초에 시작하고 90초에 끝난다', () => {
    expect(A.acts.map((a) => a.from)).toEqual([0, 25, 60]);
    expect(A.sec).toBe(90);
  });
  it.each([[0, 1, '정적'], [24.9, 1, '정적'], [25, 2, '탐조등'], [59.9, 2, '탐조등'], [60, 3, '램프 5초! 숙여!'], [89, 3, '램프 5초! 숙여!']] as const)('%f초는 제%i막 「%s」이다', (t, no, label) => {
    expect(begin(t).state()).toMatchObject({ act: no, label });
  });
  it('끝까지 흘리면 사건이 순서대로 한 번씩 일어난다', () => {
    const ev = roll(begin(), 91);
    expect(names(ev, 'act', 'light', 'boat', 'fall', 'ramp', 'end')).toEqual([
      { t: 'boat' }, { t: 'fall' }, { t: 'act', no: 2 }, { t: 'light', i: 0 }, { t: 'light', i: 1 }, { t: 'light', i: 2 },
      { t: 'act', no: 3 }, { t: 'ramp' }, { t: 'end' },
    ]);
  });
  it('느린 기기의 긴 걸음에서도 같은 사건이 한 번씩만 일어난다', () => {
    const count = (dt: number): number[] => (['boat', 'fall', 'light', 'count', 'ramp', 'end', 'shot', 'open'] as const).map((t) => names(roll(begin(), 91, dt), t).length);
    expect(count(0.2)).toEqual(count(1 / 60));
  });
  it('기존 상륙 연출의 길이와 규칙은 그대로이고, 램프가 그 길이만큼 앞서 내려온다', () => {
    expect(LANDING_SEC).toBeGreaterThanOrEqual(4);
    expect(LANDING_SEC).toBeLessThanOrEqual(6);
    expect(A.ramp + LANDING_SEC).toBeCloseTo(A.sec);
    const l = new Landing();
    l.start();
    expect(l.active).toBe(true);
  });
});

describe('1막 정적', () => {
  it('옆 상륙정이 맞고 가라앉고 전우 한 명이 쓰러지는 일이 25초 전에 끝난다', () => {
    expect(A.boat.hit).toBeGreaterThan(0);
    expect(A.boat.sunk).toBeLessThan(25);
    expect(A.fall).toBeLessThan(25);
  });
  it('맞기 전에는 멀쩡하고, 맞은 뒤에는 점점 깊이 잠기며 기운다', () => {
    expect(begin(A.boat.hit - 0.5).sinking).toBeNull();
    const [a, b] = [begin(14).sinking!, begin(A.boat.sunk).sinking!];
    expect(b.drop).toBeGreaterThan(a.drop);
    expect(Math.abs(b.roll)).toBeGreaterThan(Math.abs(a.roll));
    expect(b.k).toBe(1);
  });
  it('첫 탐조등은 25초에 켜지고 그 전에는 어둡다', () => {
    expect(begin(24.9).state().searchlights).toEqual({ on: false, count: 0 });
    expect(begin(25).state().searchlights).toEqual({ on: true, count: 1 });
  });
  it('총도 펌프도 없이 조용하다', () => {
    const ev = roll(begin(), 24.9);
    expect(names(ev, 'shot', 'open', 'miss', 'leak')).toEqual([]);
    expect(begin(20).pump()).toBeNull();
  });
});

describe('2막 탐조등과 돌파', () => {
  it('탐조등이 셋까지 늘어난다', () => {
    expect(A.lights.map((t) => begin(t).lights)).toEqual([1, 2, 3]);
    expect(begin(50).state().searchlights.count).toBe(3);
  });
  it('빛줄기는 좌우로 훑다가 사격 구간에는 배에 달라붙는다', () => {
    const reach = (t: number): number => Math.max(...[0, 1, 2].map((i) => Math.abs(begin(t).beam(i).z)));
    expect(reach(40)).toBeGreaterThan(20);
    expect(reach(33.5)).toBeLessThan(4);
  });
  it('뱃머리는 입력 없이 좌우로 흔들리고, 움직임 줄이기에서는 멈춘다', () => {
    const z = Array.from({ length: 40 }, (_, i) => begin(34 + i).weave.z);
    expect(Math.min(...z)).toBeLessThan(-1);
    expect(Math.max(...z)).toBeGreaterThan(1);
    const m = begin(40);
    m.calm = true;
    expect(Math.abs(m.weave.z) + Math.abs(m.weave.yaw) + Math.abs(m.weave.roll)).toBe(0);
  });
  it('좌우로 모는 입력이 없다', () => {
    const own = [...Object.getOwnPropertyNames(LandingAct.prototype), ...Object.keys(new LandingAct())];
    expect(own.filter((k) => /steer|dodge|left|right|strafe/i.test(k))).toEqual([]);
  });
  it('펌프를 잘 밟은 배는 앞서 가고, 놓친 배는 더 자주 물이 샌다', () => {
    const [good, bad] = [begin(25), begin(25)];
    const a = roll(good, 40, 1 / 60, () => good.qte.window && good.pump());
    const b = roll(bad, 40);
    expect(good.away).toBeLessThan(bad.away);
    expect(names(a, 'leak').length).toBeLessThan(names(b, 'leak').length);
  });
});

describe('3막 카운트다운', () => {
  it.each([[60, 5], [65, 4], [70, 3], [75, 2], [80, 1], [84.9, 1]])('%f초에는 %i을 센다', (t, n) => {
    expect(begin(t).countdown).toBe(n);
  });
  it('60초 전과 다 센 뒤, 쉬는 동안에는 null이다', () => {
    expect([0, 30, 59.9, 85, 89].map((t) => begin(t).countdown)).toEqual([null, null, null, null, null]);
    const m = begin(70);
    m.skip();
    expect(m.countdown).toBeNull();
  });
  it('5부터 1까지 차례로 알린다', () => {
    expect(names(roll(begin(59), 31), 'count')).toEqual([5, 4, 3, 2, 1].map((n) => ({ t: 'count', n })));
  });
  it('세는 동안에도 사격 창과 펌프 창이 함께 온다', () => {
    const ev = roll(begin(60), 25);
    expect(names(ev, 'shot').length).toBeGreaterThan(5);
    expect(names(ev, 'open').length).toBeGreaterThan(5);
    expect(DUCK.fire.filter(([a, b]) => a >= 60 && b <= 85)).toHaveLength(2);
  });
  it('다 세면 램프가 내려오고, 그때 배는 해변에 닿아 있다', () => {
    const m = begin(80);
    roll(m, A.ramp - 80 + 1.3);
    expect(m.landed).toBeGreaterThan(1);
    expect(m.away).toBe(0);
    expect(m.lift).toBe(0);
  });
});

describe('해변까지의 거리', () => {
  it('배는 멈추거나 물러서지 않고 다가간다', () => {
    const m = begin();
    let was = m.away;
    roll(m, 88, 1 / 60, () => {
      expect(m.away).toBeLessThanOrEqual(was);
      was = m.away;
    });
    expect(was).toBe(0);
  });
  it('펌프를 모두 맞혀도, 모두 놓쳐도 같은 때에 닿는다', () => {
    const land = (pump: boolean): number => {
      const m = begin();
      while (m.away > 0) {
        m.step(1 / 60);
        if (pump && m.qte.window) m.pump();
      }
      return m.t;
    };
    expect(land(true)).toBeCloseTo(land(false), 1);
  });
  it('왼쪽 배는 맞은 자리에 멈추고, 오른쪽 배는 나란히 간다', () => {
    expect(CRAFTS).toHaveLength(3);
    expect(begin(12).off(1)).toBe(begin(40).off(1));
    expect(begin(40).off(2)).toBeLessThan(begin(40).off(0));
    expect(begin(40).off(2)).toBeGreaterThan(begin(40).off(0) * 0.8);
  });
});

describe('건너뛰기와 이동', () => {
  it.each([1, 24, 40, 63, 88])('%i초에 건너뛰어도 그 자리에서 끝난다', (t) => {
    const m = begin(t);
    m.skip();
    expect(m.state()).toMatchObject({ active: false, countdown: null, qte: { active: false, window: false, prompt: '' }, duck: { warn: false }, searchlights: { on: false, count: 0 } });
    expect(m.step(1)).toEqual([]);
    expect(m.pump()).toBeNull();
  });
  it('그 초로 옮기고, 지나친 사건은 다시 알리지 않는다', () => {
    const m = begin();
    expect(m.seek(61)).toBe(true);
    expect(m.t).toBe(61);
    expect(names(roll(m, 1 / 60), 'act', 'light', 'boat', 'fall', 'count')).toEqual([]);
  });
  it('0~90초 밖이나 쉬는 동안에는 옮기지 않는다', () => {
    const m = begin(10);
    expect([m.seek(-1), m.seek(91), m.seek(NaN)]).toEqual([false, false, false]);
    expect(m.t).toBe(10);
    expect(new LandingAct().seek(30)).toBe(false);
  });
  it('다시 시작하면 지난 기록이 남지 않는다', () => {
    const m = begin(33);
    m.duck.toggle(true);
    roll(m, 5);
    m.start();
    expect(m.state()).toMatchObject({ active: true, t: 0, act: 1, qte: { output: 0.5, beats: 0, hits: 0, misses: 0 }, duck: { down: false, hits: 0, blocked: 0 } });
  });
  it('Space는 펌프가 돌 때만 펌프이고 그 밖에는 건너뛰기에 남겨 둔다', () => {
    expect([5, 24.9, 25, 60, 84.9, 88].map((t) => begin(t).pumping)).toEqual([false, false, true, true, true, false]);
  });
  it('상태의 열쇠 이름이 약속과 같다', () => {
    const s = begin(30).state();
    expect(Object.keys(s)).toEqual(['active', 't', 'act', 'label', 'countdown', 'qte', 'duck', 'searchlights']);
    expect(Object.keys(s.qte)).toEqual(['active', 'output', 'speed', 'beats', 'hits', 'misses', 'window', 'prompt']);
    expect(Object.keys(s.duck)).toEqual(['down', 'warn', 'hits', 'blocked']);
  });
});
