import { describe, expect, it } from 'vitest';
import { AIRDROP } from '../src/core/airdrop';
import {
  airTime, ARMADA, armadaAt, cycleOf, DISTANT, driftAt, DRIFTS, escortAt, escortClock, ESCORT_LIFE, ESCORTS, FIELD, HORIZON, horizonAt, landingOf, NEAR,
} from '../src/core/armada';
import { GUNS, PASS, TRIO } from '../src/core/battery';
import { DROP, PLANE_LOSS, WINGS } from '../src/core/drop';
import { EXTRA_LOSS } from '../src/core/drophit';
import { HALF_X, HALF_Z } from '../src/core/layout';

const gap = (a: { x: number; y: number; z: number }, b: { x: number; y: number; z: number }): number => Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z);
const mean = (n: readonly number[]): number => n.reduce((a, b) => a + b, 0) / n.length;
const span = (n: readonly number[]): number => Math.max(...n) - Math.min(...n);

describe('제7막 편대의 자리', () => {
  it('새 수송기는 24~36대이고, 내 기체와 앞 편대까지 30대를 넘는다', () => {
    expect(ARMADA.length).toBeGreaterThanOrEqual(24);
    expect(ARMADA.length).toBeLessThanOrEqual(36);
    expect(ARMADA.length + WINGS.length + 1).toBeGreaterThanOrEqual(30);
  });
  it('가까운 열, 중거리, 원거리가 모두 있고 앞의 둘과 뒤의 하나로 나누어 그린다', () => {
    for (const tier of ['near', 'mid', 'far'] as const) expect(ARMADA.filter((s) => s.tier === tier).length).toBeGreaterThanOrEqual(6);
    expect(NEAR.length + DISTANT.length).toBe(ARMADA.length);
    expect(DISTANT.length).toBeGreaterThan(NEAR.length);
  });
  it('층이 멀수록 내 기체에서 더 떨어져 있다', () => {
    const far = (tier: string): number => mean(ARMADA.filter((s) => s.tier === tier).map((s) => Math.hypot(s.x, s.y, s.z)));
    expect(far('near')).toBeLessThan(far('mid'));
    expect(far('mid')).toBeLessThan(far('far'));
  });
  it('위아래로 수십 미터의 층이 지고, 내 기체보다 높은 것과 낮은 것이 섞인다', () => {
    const y = ARMADA.map((s) => s.y);
    expect(span(y)).toBeGreaterThan(60);
    expect(Math.min(...y)).toBeLessThan(-10);
    expect(Math.max(...y)).toBeGreaterThan(10);
  });
  it('앞뒤로 여러 물결이 이어진다', () => {
    const x = ARMADA.map((s) => s.x);
    expect(span(x)).toBeGreaterThan(600);
    expect(x.filter((v) => v > 0).length).toBeGreaterThanOrEqual(6);
    expect(x.filter((v) => v < -300).length).toBeGreaterThanOrEqual(6);
  });
  it('왼쪽 문밖(북쪽)에 많이 보이고, 남쪽에도 한 무리가 난다', () => {
    expect(ARMADA.filter((s) => s.z < 0).length).toBeGreaterThan(ARMADA.length / 2);
    expect(ARMADA.some((s) => s.z > 60)).toBe(true);
  });
  it('셋씩 쐐기를 이루고, 두 날개는 선두의 뒤 양옆에 선다', () => {
    const vics = new Set(ARMADA.map((s) => s.vic));
    expect(vics.size * 3).toBe(ARMADA.length);
    for (const v of vics) {
      const [lead, left, right] = ARMADA.filter((s) => s.vic === v);
      expect(left!.x).toBeLessThan(lead!.x - 15);
      expect(right!.x).toBeLessThan(lead!.x - 15);
      expect(left!.z).toBeLessThan(lead!.z - 15);
      expect(right!.z).toBeGreaterThan(lead!.z + 15);
    }
  });
  it('어느 때에도 서로 날개가 닿지 않는다', () => {
    for (const time of [0, 3.3, 11, 27]) {
      const at = ARMADA.map((s) => armadaAt(s, 0, time));
      at.forEach((a, i) => at.slice(i + 1).forEach((b) => expect(gap(a, b)).toBeGreaterThan(26)));
    }
  });
  it('내 기체와 앞 편대와도 겹치지 않는다', () => {
    const old = [{ x: 0, y: 0, z: 0 }, ...WINGS];
    for (const s of ARMADA) for (const w of old) expect(gap(s, w)).toBeGreaterThan(30);
  });
  it('떨어지는 앞 편대의 길(북쪽으로 기운다)에서 가까운 열은 빗겨나 있다', () => {
    const lost = [...PLANE_LOSS, ...EXTRA_LOSS].map((l) => WINGS[l.id]!);
    for (const s of NEAR) for (const w of lost) expect(Math.hypot(s.x - w.x, s.z - w.z)).toBeGreaterThan(30);
  });
});

describe('제7막 편대의 움직임', () => {
  it('내 기체를 따라 같은 빠르기로 나아간다', () => {
    for (const s of ARMADA) expect(armadaAt(s, 130, 5).x - armadaAt(s, 0, 5).x).toBeCloseTo(130);
  });
  it('흔들림은 1m 안쪽이고 기울기는 눈에 띄지 않을 만큼이다', () => {
    for (const s of ARMADA) for (let t = 0; t < 30; t += 1.7) {
      const p = armadaAt(s, 0, t);
      expect(Math.abs(p.y - DROP.alt - s.y)).toBeLessThanOrEqual(1);
      expect(Math.abs(p.bank)).toBeLessThan(0.05);
    }
  });
  it('같은 때를 물으면 늘 같은 자리다', () => {
    expect(ARMADA.map((s) => armadaAt(s, 40, 7.7))).toEqual(ARMADA.map((s) => armadaAt(s, 40, 7.7)));
  });
  it('가장 낮은 기체도 땅과 낙하산 무리 위를 난다', () => {
    expect(DROP.alt + Math.min(...ARMADA.map((s) => s.y)) - 1).toBeGreaterThan(150);
  });
});

describe('제7막 낙하산 무리', () => {
  it('80~160개가 한 하늘에 있다', () => {
    expect(DRIFTS).toHaveLength(FIELD.count);
    expect(FIELD.count).toBeGreaterThanOrEqual(80);
    expect(FIELD.count).toBeLessThanOrEqual(160);
  });
  it('발밑에서 지평선까지 이어진다', () => {
    const far = DRIFTS.map((d) => Math.hypot(d.x, d.z));
    expect(Math.min(...far)).toBeLessThan(160);
    expect(Math.max(...far)).toBeGreaterThan(700);
    expect(far.filter((r) => r < 400).length).toBeGreaterThan(40);
  });
  it('펴지는 자리와 내려앉는 자리가 모두 싸움터 밖이다', () => {
    expect(FIELD.clear.x).toBeGreaterThan(HALF_X);
    expect(FIELD.clear.z).toBeGreaterThan(HALF_Z);
    for (const d of DRIFTS) for (const p of [d, landingOf(d)]) expect(Math.abs(p.x) >= FIELD.clear.x || Math.abs(p.z) >= FIELD.clear.z).toBe(true);
  });
  it('처음부터 하늘에 떠 있는 무리와 이미 내려앉은 무리가 함께 보인다', () => {
    for (const t of [0, 6, 15, 40, 90]) {
      const down = DRIFTS.filter((d) => driftAt(d, t).y <= 0).length;
      expect(down).toBeGreaterThan(20);
      expect(DRIFTS.length - down).toBeGreaterThan(40);
    }
  });
  it('일정한 빠르기로 내려오며 바람에 밀린다', () => {
    const d = { ...DRIFTS[0]!, phase: 0 };
    const [a, b] = [driftAt(d, 4), driftAt(d, 9)];
    expect(a.y - b.y).toBeCloseTo(FIELD.sink * 5);
    expect(b.x - a.x).toBeCloseTo(FIELD.wind.x * 5);
    expect(b.z - a.z).toBeCloseTo(FIELD.wind.z * 5);
  });
  it('땅에 닿으면 멈춰 천이 주저앉고, 한참 누워 있다가 다시 위에서 시작한다', () => {
    const d = { ...DRIFTS[3]!, phase: 0 };
    const at = airTime(d);
    const [just, lying] = [driftAt(d, at + 0.1), driftAt(d, at + 5)];
    expect([just.y, lying.y]).toEqual([0, 0]);
    expect([lying.x, lying.z]).toEqual([landingOf(d).x, landingOf(d).z]);
    expect(just.flat).toBeLessThan(0.2);
    expect(lying.flat).toBe(1);
    expect(cycleOf(d) - at).toBeCloseTo(FIELD.lie);
    expect(driftAt(d, cycleOf(d) + 0.5).y).toBeGreaterThan(d.top - 10);
  });
  it('막 뛰어내린 낙하산은 접혀 있다가 펴진다', () => {
    const d = { ...DRIFTS[5]!, phase: 0 };
    expect(driftAt(d, 0).open).toBe(0);
    expect(driftAt(d, 1.5).open).toBe(1);
  });
  it('언덕에 내려앉는 것은 그 높이에서 멈춘다', () => {
    const d = { ...DRIFTS[7]!, phase: 0 };
    expect(airTime(d, 30)).toBeLessThan(airTime(d));
    expect(driftAt(d, airTime(d, 30) + 2, 30).y).toBe(30);
  });
  it('수송기보다 낮은 데서 펴진다', () => {
    expect(FIELD.top[1]).toBeLessThan(DROP.alt);
  });
});

describe('제5막 호위와 후속 편대', () => {
  it('기존 세 대에 8~12대가 더해진다', () => {
    expect(ESCORTS.length).toBeGreaterThanOrEqual(8);
    expect(ESCORTS.length).toBeLessThanOrEqual(12);
  });
  it('좌우와 위아래와 뒤로 층이 진다', () => {
    expect(ESCORTS.filter((e) => e.x < -20).length).toBeGreaterThanOrEqual(3);
    expect(ESCORTS.filter((e) => e.x > 20).length).toBeGreaterThanOrEqual(3);
    expect(span(ESCORTS.map((e) => e.y))).toBeGreaterThan(30);
    expect(span(ESCORTS.map((e) => e.z))).toBeGreaterThan(150);
  });
  it('모두 낙하산을 떨구는 세 대보다 높고 뒤에서 난다', () => {
    const [top, last] = [Math.max(...TRIO.map((p) => p[1])), Math.max(...TRIO.map((p) => p[2]))];
    for (const e of ESCORTS) {
      expect(e.y).toBeGreaterThan(top);
      expect(e.z).toBeLessThan(last);
    }
  });
  it('세 대와도, 서로도 겹치지 않는다', () => {
    const at = [...TRIO.map(([x, y, z]) => ({ x, y, z })), ...ESCORTS];
    at.forEach((a, i) => at.slice(i + 1).forEach((b) => expect(gap(a, b)).toBeGreaterThan(24)));
  });
  it('세 대와 같은 빠르기로 같은 길을 지난다', () => {
    ESCORTS.forEach((e, i) => {
      expect(escortAt(i, 3).z - escortAt(i, 1).z).toBeCloseTo(PASS.speed * 2);
      expect(escortAt(i, 0).z).toBeCloseTo(PASS.from + e.z);
      expect(escortAt(i, 2).y).toBeGreaterThan(PASS.y);
    });
  });
  it('맨 뒤의 기체까지 남쪽 하늘로 빠져나간 뒤에 사라진다', () => {
    ESCORTS.forEach((_, i) => expect(escortAt(i, ESCORT_LIFE).z).toBeGreaterThan(400));
  });
  it('시계는 앞선 세 대를 따르다가, 세 대가 떠난 뒤 꼬리가 다 지나갈 때까지 이어진다', () => {
    expect(escortClock(-1, 0.5, 0.1)).toBe(0.5);
    expect(escortClock(5, 5.1, 0.1)).toBe(5.1);
    expect(escortClock(PASS.life, -1, 0.5)).toBe(PASS.life + 0.5);
    expect(escortClock(ESCORT_LIFE, -1, 0.1)).toBe(-1);
    expect(escortClock(-1, -1, 0.1)).toBe(-1);
  });
});

describe('제5막 먼 낙하산', () => {
  it('60~120개가 마을 너머 하늘에 흩어진다', () => {
    expect(HORIZON.count).toBeGreaterThanOrEqual(60);
    expect(HORIZON.count).toBeLessThanOrEqual(120);
    const at = Array.from({ length: HORIZON.count }, (_, i) => horizonAt(i, 0));
    expect(Math.min(...at.map((p) => p.x))).toBeGreaterThan(HALF_X + 50);
    expect(span(at.map((p) => p.z))).toBeGreaterThan(500);
    expect(span(at.map((p) => p.y))).toBeGreaterThan(120);
  });
  it('천천히 내려오고, 땅 밑으로 사라지면 위에서 다시 시작한다', () => {
    for (let i = 0; i < HORIZON.count; i++) for (const t of [0, 20, 61, 300]) {
      const { y } = horizonAt(i, t);
      expect(y).toBeLessThanOrEqual(HORIZON.top);
      expect(y).toBeGreaterThan(-8.01);
    }
    const falling = Array.from({ length: HORIZON.count }, (_, i) => horizonAt(i, 1).y - horizonAt(i, 0).y);
    expect(falling.filter((d) => Math.abs(d + HORIZON.sink) < 1e-6).length).toBeGreaterThan(HORIZON.count * 0.9);
  });
  it('같은 때를 물으면 늘 같은 자리다', () => {
    expect(horizonAt(11, 42)).toEqual(horizonAt(11, 42));
  });
});

describe('기존 편대의 고정값', () => {
  it('제7막의 앞 편대와 손실 표는 그대로다', () => {
    expect(WINGS).toHaveLength(7);
    expect(PLANE_LOSS.map((l) => [l.id, l.at])).toEqual([[0, 4.4], [2, 12.5], [6, 22]]);
    expect(EXTRA_LOSS).toHaveLength(4);
  });
  it('제5막의 세 대, 진지, 무리마다 내리는 수는 그대로다', () => {
    expect(TRIO).toHaveLength(3);
    expect(GUNS).toHaveLength(4);
    expect(PASS).toEqual({ y: 96, speed: 64, from: -230, life: 11, lead: 3.4 });
    expect(AIRDROP.waves).toEqual([4, 5, 6, 6, 7]);
  });
});
