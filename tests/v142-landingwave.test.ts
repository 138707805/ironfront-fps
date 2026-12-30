import { describe, expect, it } from 'vitest';
import { BARRAGE, FLEET } from '../src/core/barrage';
import { BOATS, FirstWave } from '../src/core/firstwave';
import { CRAFT, CRAFTS, LANDING_SEC } from '../src/core/landing';
import { LANDING_ACT } from '../src/core/landingact';
import { SHORE, WADE } from '../src/core/landmap';
import { HALF_Z } from '../src/core/layout';
import {
  boatAt, boomsIn, BURST_SEC, BURSTS, burstsAt, CHAINS, clearOfPlay, FAR_SHIPS, FLASHES, flashesAt, LANE, LSTS, MUZZLES, PACE, POOL, SETTLED, SMOKES, smokeAt, TOUCH, WAVE_BOATS, WAVE_LOSS, waveClock,
} from '../src/core/landingwave';

const wing = (w: string) => WAVE_BOATS.map((b, i) => ({ b, i })).filter((q) => q.b.wing === w);
/** 상륙 90초를 훑는 시각들 */
const TICKS = Array.from({ length: 181 }, (_, i) => i * 0.5);

describe('상륙 시계', () => {
  const idle = { phase: 'idle', elapsed: 0, sim: 0 } as const;
  it('90초 대본에서는 대본의 시각을 그대로 쓴다', () => {
    expect(waveClock({ ...idle, act: 0, away: 200 })).toBe(0);
    expect(waveClock({ ...idle, act: 41.5 })).toBe(41.5);
  });
  it('바다에서 기다리는 장면은 남은 거리로 시각을 짚는다', () => {
    expect(waveClock({ ...idle, act: null, away: LANDING_ACT.far })).toBe(0);
    expect(waveClock({ ...idle, away: 0 })).toBeCloseTo(TOUCH);
  });
  it('짧은 상륙 연출은 대본의 끝에 이어지고, 매치 시각이 뒤를 잇는다', () => {
    expect(waveClock({ phase: 'ramp', elapsed: 0, sim: 0 })).toBeCloseTo(LANDING_ACT.ramp);
    expect(waveClock({ phase: 'charge', elapsed: LANDING_SEC, sim: 0 })).toBeCloseTo(LANDING_ACT.sec);
    expect(waveClock({ phase: 'done', elapsed: LANDING_SEC, sim: 0 })).toBe(LANDING_ACT.sec);
    expect(waveClock({ phase: 'skipped', elapsed: 0, sim: 12 })).toBe(LANDING_ACT.sec + 12);
  });
  it('상륙이 없는 장면은 다 닿은 뒤다', () => {
    expect(waveClock(idle)).toBe(SETTLED);
  });
});

describe('상륙정 물결의 자리', () => {
  it('12~20척이 좌우와 뒤에 나뉘어 있다', () => {
    expect(WAVE_BOATS.length).toBeGreaterThanOrEqual(12);
    expect(WAVE_BOATS.length).toBeLessThanOrEqual(20);
    for (const w of ['left', 'right']) {
      expect(wing(w).length).toBeGreaterThanOrEqual(6);
      expect(wing(w).length).toBeLessThanOrEqual(8);
    }
    expect(wing('rear').length).toBeGreaterThanOrEqual(3);
  });
  it('왼쪽 물결은 -z, 오른쪽 물결은 +z에 있고 기존 세 척의 줄 밖이다', () => {
    const out = Math.abs(CRAFTS[1].z) + CRAFT.wid;
    for (const { b } of wing('left')) expect(b.z).toBeLessThan(-out);
    for (const { b } of wing('right')) expect(b.z).toBeGreaterThan(out);
  });
  it('좌우 물결은 저마다 세 줄이고, 뒤 물결은 두 겹이다', () => {
    for (const w of ['left', 'right']) expect(new Set(wing(w).map(({ b }) => Math.round(Math.abs(b.z) / 8))).size).toBeGreaterThanOrEqual(3);
    const lag = wing('rear').map(({ b }) => b.lag).sort((a, b) => a - b);
    expect(lag.at(-1)! - lag[0]!).toBeGreaterThan(CRAFT.len * 1.5);
    expect(lag[0]!).toBeGreaterThan(CRAFT.len);
  });
  it('뒤 물결은 우리 배의 바로 뒤를 비켜 따라온다', () => {
    for (const { b } of wing('rear')) expect(Math.abs(b.z)).toBeGreaterThan(CRAFT.wid);
  });
  it('바깥 줄일수록 앞서 나가는 제대다', () => {
    const lead = (w: string, lo: number, hi: number): number => Math.min(...wing(w).filter(({ b }) => Math.abs(b.z) > lo && Math.abs(b.z) < hi).map(({ b }) => b.lag));
    for (const w of ['left', 'right']) {
      expect(lead(w, 55, 65)).toBeLessThan(lead(w, 35, 45));
      expect(lead(w, 70, 80)).toBeLessThan(lead(w, 55, 65));
    }
  });
  it('싸움터 안에 멈추는 배는 걸어 나갈 수 있는 물 밖에 선다', () => {
    for (const b of WAVE_BOATS) expect(clearOfPlay(b, HALF_Z)).toBe(true);
    expect(clearOfPlay({ wing: 'left', z: -41, land: -41, lag: 0, home: WADE, phase: 0 }, HALF_Z)).toBe(false);
  });
});

describe('해안으로 밀려오는 물결', () => {
  it('우리 배와 같은 빠르기로 200m를 온다', () => {
    expect(PACE * TOUCH).toBeCloseTo(LANDING_ACT.far);
    WAVE_BOATS.forEach((b, i) => {
      if (!WAVE_LOSS.some((l) => l.boat === i) && b.lag > -40) expect(boatAt(i, 15).x - boatAt(i, 5).x).toBeCloseTo(PACE * 10);
    });
  });
  it('뒤로 물러나는 일 없이 해안(+x)으로만 간다', () => {
    WAVE_BOATS.forEach((_, i) => TICKS.slice(1).forEach((t, k) => expect(boatAt(i, t).x).toBeGreaterThanOrEqual(boatAt(i, TICKS[k]!).x - 1e-9)));
  });
  it('멀쩡한 배는 저마다 제자리에 닿아 멈추고 항적이 꺼진다', () => {
    WAVE_BOATS.forEach((b, i) => {
      if (WAVE_LOSS.some((l) => l.boat === i)) return;
      const p = boatAt(i, SETTLED);
      expect([p.x, p.wake, p.burning, p.gone]).toEqual([b.home, 0, -1, false]);
      expect(p.x + CRAFT.len / 2).toBeLessThan(SHORE);
    });
  });
  it('달리는 동안 뒤로 항적을 남긴다', () => {
    const run = WAVE_BOATS.map((_, i) => boatAt(i, 10)).filter((p) => p.burning < 0);
    expect(run.every((p) => p.wake === 1)).toBe(true);
  });
  it('어느 때에도 두 배의 몸이 겹치지 않는다', () => {
    for (let t = 0; t <= 130; t += 1) {
      const at = WAVE_BOATS.map((_, i) => boatAt(i, t)).filter((p) => !p.gone);
      at.forEach((a, i) => at.slice(i + 1).forEach((b) => expect(Math.max(Math.abs(a.x - b.x) / CRAFT.len, Math.abs(a.z - b.z) / CRAFT.wid)).toBeGreaterThan(1)));
    }
  });
  it('같은 때를 물으면 늘 같은 자리다', () => {
    expect(WAVE_BOATS.map((_, i) => boatAt(i, 33.3, 4))).toEqual(WAVE_BOATS.map((_, i) => boatAt(i, 33.3, 4)));
  });
});

describe('포탄을 맞는 배', () => {
  it('일부만 맞고, 절반 넘게는 해안에 닿는다', () => {
    expect(WAVE_LOSS.length).toBeGreaterThanOrEqual(3);
    expect(WAVE_LOSS.length).toBeLessThan(WAVE_BOATS.length / 2);
    expect(new Set(WAVE_LOSS.map((l) => l.boat)).size).toBe(WAVE_LOSS.length);
  });
  it('상륙 90초 안에서 차례로 맞고, 좌우와 뒤가 모두 겪는다', () => {
    const at = WAVE_LOSS.map((l) => l.at);
    expect(at).toEqual([...at].sort((a, b) => a - b));
    expect(at.every((t) => t > 0 && t < LANDING_ACT.sec)).toBe(true);
    expect(new Set(WAVE_LOSS.map((l) => WAVE_BOATS[l.boat]!.wing)).size).toBe(3);
  });
  it('맞기 전에는 멀쩡하고, 맞은 뒤로 타면서 기울어진다', () => {
    for (const l of WAVE_LOSS) {
      expect(boatAt(l.boat, l.at - 0.1).burning).toBe(-1);
      const [a, b] = [boatAt(l.boat, l.at + 1), boatAt(l.boat, l.at + 6)];
      expect(a.burning).toBeCloseTo(1);
      expect(Math.abs(b.roll)).toBeGreaterThan(Math.abs(a.roll));
      expect(b.y).toBeLessThan(a.y);
      expect(b.wake).toBeLessThan(0.1);
    }
  });
  it('가라앉는 배는 정한 시간 뒤 사라지고, 기운 배는 떠서 계속 탄다', () => {
    expect(WAVE_LOSS.some((l) => l.sinks) && WAVE_LOSS.some((l) => !l.sinks)).toBe(true);
    for (const l of WAVE_LOSS) {
      expect(boatAt(l.boat, l.at + l.sinks / 2).gone).toBe(false);
      expect(boatAt(l.boat, l.at + l.sinks + 0.1).gone).toBe(l.sinks > 0);
      expect(boatAt(l.boat, SETTLED).gone).toBe(l.sinks > 0);
    }
  });
  it('맞는 순간 그 자리에서 불기둥과 물기둥이 선다', () => {
    for (const l of WAVE_LOSS) {
      const p = boatAt(l.boat, l.at);
      const near = BURSTS.filter((b) => Math.abs(b.at - l.at) < 0.1 && Math.hypot(b.x - p.x, b.z - p.z) < 6).map((b) => b.kind);
      expect(near).toEqual(expect.arrayContaining(['fire', 'water']));
    }
  });
});

describe('큰 배', () => {
  const inside = (s: { x: number; z: number }): boolean => s.x <= -140 && s.x >= -360 && Math.abs(s.z) <= 260;
  it('대형 상륙함 2~3척이 물결 바깥에 뱃머리를 해안으로 두고 선다', () => {
    expect(LSTS.length).toBeGreaterThanOrEqual(2);
    expect(LSTS.length).toBeLessThanOrEqual(3);
    for (const s of LSTS) {
      expect(inside(s)).toBe(true);
      expect(Math.abs(s.yaw)).toBeLessThan(0.3);
      expect(Math.abs(s.z)).toBeGreaterThan(90);
    }
  });
  it('구축함과 수송선 6~10척이 먼바다에 늘어선다', () => {
    expect(FAR_SHIPS.length).toBeGreaterThanOrEqual(6);
    expect(FAR_SHIPS.length).toBeLessThanOrEqual(10);
    expect(FAR_SHIPS.every(inside)).toBe(true);
    for (const kind of ['escort', 'cargo']) expect(FAR_SHIPS.filter((s) => s.kind === kind).length).toBeGreaterThanOrEqual(3);
    expect(FAR_SHIPS.some((s) => s.z < -100) && FAR_SHIPS.some((s) => s.z > 100)).toBe(true);
  });
  it('서로도, 물결이 지나는 길과도 겹치지 않는다', () => {
    const ships = [...LSTS, ...FAR_SHIPS];
    ships.forEach((a, i) => ships.slice(i + 1).forEach((b) => expect(Math.hypot(a.x - b.x, a.z - b.z)).toBeGreaterThan(38)));
    for (const s of LSTS) for (const b of WAVE_BOATS) expect(Math.abs(s.z - b.z)).toBeGreaterThan(25);
  });
});

describe('연막', () => {
  it('물가의 연막통과 해안 곳곳의 연기 기둥이 모두 있다', () => {
    expect(SMOKES.filter((s) => s.kind === 'screen').length).toBeGreaterThanOrEqual(3);
    expect(SMOKES.filter((s) => s.kind === 'column').length).toBeGreaterThanOrEqual(4);
  });
  it('막이 갈수록 짙어진다', () => {
    expect(smokeAt(0)).toEqual([]);
    expect(smokeAt(20).length).toBeLessThan(smokeAt(45).length);
    expect(smokeAt(45).length).toBeGreaterThanOrEqual(8);
  });
  it('싸움터 안의 연기는 매치가 시작되기 전에 모두 걷힌다', () => {
    for (const s of smokeAt(LANDING_ACT.sec).filter((s) => s.kind !== 'boat')) expect(Math.abs(s.z)).toBeGreaterThan(HALF_Z);
    expect(smokeAt(LANDING_ACT.sec).some((s) => s.kind === 'screen')).toBe(false);
  });
  it('맞은 배의 연기는 배를 따라 오르고, 가라앉은 뒤 얼마쯤 남았다 걷힌다', () => {
    const l = WAVE_LOSS[0]!;
    const boat = (t: number) => smokeAt(t).filter((s) => s.kind === 'boat');
    expect(boat(l.at - 0.1)).toEqual([]);
    expect(boat(l.at + 3)[0]!.x).toBeCloseTo(boatAt(l.boat, l.at + 3).x - 1);
    expect(boat(l.at + l.sinks + 4)).toHaveLength(1);
    expect(smokeAt(SETTLED).filter((s) => s.kind === 'boat')).toEqual([]);
  });
  it('짙기는 언제나 0에서 1 사이다', () => {
    for (const t of TICKS) for (const s of smokeAt(t)) expect(s.k >= 0 && s.k <= 1).toBe(true);
  });
});

describe('물보라와 포격', () => {
  it('물기둥, 모래기둥, 불기둥, 기관총 물보라가 모두 나온다', () => {
    for (const kind of ['water', 'sand', 'fire', 'gun'] as const) expect(BURSTS.filter((b) => b.kind === kind).length).toBeGreaterThanOrEqual(10);
  });
  it('막이 바뀔수록 잦아진다', () => {
    const rate = (from: number, to: number): number => BURSTS.filter((b) => b.kind !== 'gun' && b.at >= from && b.at < to).length / (to - from);
    expect(rate(0, 25)).toBeLessThan(rate(25, 60));
    expect(rate(25, 60)).toBeLessThan(rate(60, 89));
  });
  it('우리 배가 지나는 물길에는 떨어지지 않는다', () => {
    const fallen = BURSTS.filter((b) => !WAVE_LOSS.some((l) => Math.abs(b.at - l.at) < 0.06));
    for (const b of fallen) expect(Math.abs(b.z)).toBeGreaterThanOrEqual(LANE);
    expect(LANE).toBeGreaterThan(CRAFT.wid);
  });
  it('물기둥은 바다에, 모래기둥은 뭍에 선다', () => {
    for (const b of BURSTS) if (b.kind === 'water' || b.kind === 'gun') expect(b.x).toBeLessThan(SHORE);
      else if (b.kind === 'sand') expect(b.x).toBeGreaterThan(SHORE);
  });
  it('매치가 시작되면 새로 터지는 것이 없다', () => {
    expect(Math.max(...BURSTS.map((b) => b.at))).toBeLessThan(LANDING_ACT.sec);
    expect(burstsAt(LANDING_ACT.sec + 1.5)).toEqual([]);
    expect(flashesAt(LANDING_ACT.sec + 1)).toEqual([]);
  });
  it('저마다 정한 시간만 서 있다', () => {
    const b = BURSTS.find((q) => q.kind === 'water')!;
    const at = (t: number) => burstsAt(t).find((q) => q.at === b.at && q.kind === 'water');
    expect(at(b.at)!.age).toBe(0);
    expect(at(b.at + BURST_SEC.water / 2)!.age).toBeCloseTo(0.5);
    expect(at(b.at + BURST_SEC.water + 0.01)).toBeUndefined();
  });
  it('90초 내내 함께 그리는 수가 한도를 넘지 않는다', () => {
    let puffs = 0;
    for (let t = 0; t <= 200; t += 0.1) {
      expect(burstsAt(t).length).toBeLessThanOrEqual(POOL.bursts);
      puffs = Math.max(puffs, smokeAt(t).length + flashesAt(t).length + WAVE_LOSS.length);
    }
    expect(puffs).toBeLessThanOrEqual(POOL.puffs);
  });
  it('총구 섬광은 탐조등이 켜지기 전부터 토치카와 진지에서 번쩍인다', () => {
    const guns = FLASHES.filter((f) => f.sec < 0.1);
    expect(guns[0]!.at).toBeLessThan(LANDING_ACT.lights[0]);
    for (const f of guns) expect(MUZZLES.some((m) => m.x === f.x && m.y === f.y && m.z === f.z)).toBe(true);
    expect(MUZZLES.length).toBeGreaterThanOrEqual(3);
  });
  it('연쇄 폭발은 한 번에 여섯이 잇따르고, 뒤로 갈수록 잦다', () => {
    for (const at of CHAINS) expect(FLASHES.filter((f) => f.sec === 0.55 && f.at >= at && f.at < at + 1.3)).toHaveLength(6);
    const wait = CHAINS.slice(1).map((t, i) => t - CHAINS[i]!);
    expect(wait.at(-1)!).toBeLessThan(wait[0]!);
  });
  it('섬광은 켜진 순간 가장 밝고 곧 꺼진다', () => {
    for (const t of TICKS) for (const f of flashesAt(t)) expect(f.k > 0 && f.k <= 1).toBe(true);
  });
  it('큰 폭발음은 배가 맞을 때와 연쇄 폭발의 머리에서 한 번씩만 난다', () => {
    let n = 0;
    for (let t = 0; t < LANDING_ACT.sec; t += 1 / 60) n += boomsIn(t, t + 1 / 60).length;
    expect(n).toBe(WAVE_LOSS.length + CHAINS.length);
    expect(boomsIn(WAVE_LOSS[0]!.at - 0.01, WAVE_LOSS[0]!.at)).toHaveLength(1);
    expect(boomsIn(WAVE_LOSS[0]!.at, WAVE_LOSS[0]!.at)).toEqual([]);
  });
});

describe('기존 상륙의 고정값', () => {
  it('상륙정 세 척, 앞선 두 척의 일정, 함대 세 척은 그대로다', () => {
    expect(CRAFTS).toEqual([{ x: -59, z: 0 }, { x: -59, z: -28 }, { x: -59, z: 28 }]);
    expect(BOATS.map((b) => [b.id, b.hit, b.sunk])).toEqual([[1, 0.9, 14], [2, 23, 38]]);
    expect(FLEET).toHaveLength(3);
    expect([BARRAGE.per, BARRAGE.salvos]).toEqual([6, 4]);
    expect([LANDING_SEC, LANDING_ACT.sec]).toEqual([4.6, 90]);
  });
  it('첫 물결의 사건은 새 물결과 상관없이 똑같이 흐른다', () => {
    const run = () => {
      const w = new FirstWave();
      return JSON.stringify(Array.from({ length: 120 }, () => w.step(0.05)));
    };
    const before = run();
    smokeAt(30); burstsAt(30); flashesAt(30);
    expect(run()).toBe(before);
  });
});
