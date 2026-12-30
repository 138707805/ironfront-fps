import { describe, expect, it } from 'vitest';
import { burstSize, compass, compassText, contactsOf, ESCORT_HULL, FAR_CALL, FAR_PACE, FAR_PASS, FAR_SLOTS, FAR_SPECS, farBattery, FarCall, farCall, farRange, farText, hullMax, leadFor, MAGNET, magnet, markOf, offAim, planeName, planesOf, rangeText, TRACE_FAR, traceWidth } from '../src/core/aafar';
import { AA_HULL, AA_KINDS, AA_SPECS, AaPlayer, rangeOf, type AaKind, type AaNo, type AaTarget } from '../src/core/aaplayer';
import { Airdrop } from '../src/core/airdrop';
import { escortAt, ESCORTS } from '../src/core/armada';
import { Battery, climbOf, PASS, TRIO } from '../src/core/battery';
import { anglesTo, gap } from '../src/core/flight';
import type { Vec3 } from '../src/core/math';

const plane = (o: Partial<AaTarget> = {}): AaTarget => ({ id: 0, plane: true, x: 0, y: 200, z: -800, vx: 0, vy: 0, vz: 90, ...o });
const spots: Vec3[] = [{ x: 0, y: 0, z: 0 }];
/** 표적을 시간만큼 흘려보내며 한 발을 쏘아 맞는지 본다 */
function shoot(gun: AaNo, t: AaTarget, sec = 3): { hit: boolean; at: number } {
  const aa = new AaPlayer(FAR_SPECS);
  aa.mount(gun);
  const l = leadFor(aa.eye, aa.spec!, t)!;
  aa.look(anglesTo(aa.eye, l).yaw, anglesTo(aa.eye, l).pitch);
  const dt = 1 / 60;
  const m = { ...t };
  for (let s = 0; s < sec; s += dt) {
    aa.step(dt, s === 0, [m]);
    if (aa.events.some((e) => e.t === 'hit')) return { hit: true, at: s };
    m.x += m.vx * dt;
    m.y += m.vy * dt;
    m.z += m.vz * dt;
  }
  return { hit: false, at: -1 };
}

describe('장거리 대공 제원', () => {
  it.each([['twin20', 850], ['flak88', 1400], ['quad', 700]] as const)('%s의 사거리는 약 %im다', (k, want) => {
    expect(Math.abs(farRange(k) - want)).toBeLessThan(15);
  });
  it('세 문의 사거리는 서로 다르고 기본 제원보다 두 배 넘게 길다', () => {
    expect(new Set(AA_KINDS.map((k) => Math.round(farRange(k)))).size).toBe(3);
    for (const k of AA_KINDS) expect(farRange(k)).toBeGreaterThan(rangeOf(AA_SPECS[k]) * 2);
  });
  it('기본 제원은 그대로다', () => {
    expect(AA_KINDS.map((k) => Math.round(rangeOf(AA_SPECS[k])))).toEqual([304, 420, 234]);
    expect(new AaPlayer().specs).toBe(AA_SPECS);
  });
  it('탄약·과열·발사 속도는 바뀌지 않는다', () => {
    for (const k of AA_KINDS) for (const f of ['mag', 'rate', 'heat', 'cool', 'reload', 'man', 'plane'] as const) expect(FAR_SPECS[k][f]).toBe(AA_SPECS[k][f]);
  });
});

describe('멀리서 들어오는 편대', () => {
  it('1.5km 밖에서 나타난다', () => {
    const b = farBattery();
    b.pass();
    expect(Math.min(...planesOf(b).map((p) => Math.abs(p.z)))).toBeGreaterThan(1500);
  });
  it('가까운 편대보다 오래 하늘에 머문다', () => {
    expect(FAR_PASS.life).toBeGreaterThan(PASS.life * 2);
  });
  it('무리가 뛰어내릴 때 머리 위에 있다', () => {
    const b = farBattery();
    b.pass();
    b.t = FAR_PASS.lead;
    expect(Math.abs(b.plane(0).z)).toBeLessThan(40);
    expect(b.plane(0).y).toBeCloseTo(PASS.y);
  });
  it('멀수록 높이 떠서 내려온다', () => {
    expect(climbOf(FAR_PASS, -1500)).toBeGreaterThan(100);
    expect(climbOf(FAR_PASS, -200)).toBe(0);
    expect(climbOf(PASS, -1500)).toBe(0);
  });
  it('첫 무리와 무리 사이에 편대가 올 시간이 있다', () => {
    expect(FAR_PACE.first).toBeGreaterThan(FAR_PASS.lead);
    expect(FAR_PACE.rest).toBeGreaterThan(FAR_PASS.lead);
    expect(new Airdrop(1, spots, FAR_PACE).next).toBe(FAR_PACE.first);
    expect(new Airdrop(1, spots).next).toBe(4);
  });
  it('편대는 무리보다 먼저 떠서 제때 닿는다', () => {
    const d = new Airdrop(7, spots, FAR_PACE);
    const b = farBattery();
    let z = NaN;
    for (let t = 0; t < 24 && !d.wave; t += 0.1) {
      b.step(0.1, d);
      d.step(0.1);
      z = b.t >= 0 ? b.plane(0).z : NaN;
    }
    expect(d.wave).toBe(1);
    expect(Math.abs(z)).toBeLessThan(80);
  });
  it('수송기 셋과 바짝 따르는 호위 넷이 표적이다', () => {
    const b = farBattery();
    expect(planesOf(b)).toEqual([]);
    b.pass();
    const list = planesOf(b);
    expect(list).toHaveLength(FAR_SLOTS.length);
    expect(list.map((p) => planeName(p.id))).toEqual([...Array(3).fill('transport'), ...Array(4).fill('escort')]);
    expect(hullMax(0)).toBe(AA_HULL);
    expect(hullMax(3)).toBe(ESCORT_HULL);
  });
  it('기본 포대는 예전 비행로와 세 대 그대로다', () => {
    const b = new Battery();
    b.pass();
    expect(b.slots).toBe(TRIO);
    expect(b.plane(0)).toEqual({ x: -2, y: PASS.y, z: PASS.from });
    expect(b.flow(0)).toEqual({ vx: 0, vy: 0, vz: PASS.speed });
  });
  it('속도는 자리의 변화와 같다', () => {
    const b = farBattery();
    b.pass();
    for (const t of [2, 8, 14, 20]) {
      b.t = t;
      const [p, v] = [b.plane(1), b.flow(1)];
      b.t = t + 0.01;
      const n = b.plane(1);
      expect((n.z - p.z) / 0.01).toBeCloseTo(v.vz, 3);
      expect((n.y - p.y) / 0.01).toBeCloseTo(v.vy, 3);
    }
  });
  it('높은 데서 맞은 기체도 땅에 닿을 때 터진다', () => {
    const b = farBattery();
    const d = new Airdrop(1, spots, FAR_PACE);
    b.pass();
    b.t = 4;
    expect(b.plan.strike(0)).toBe(0);
    const high = b.plane(0).y;
    let low = high;
    for (let i = 0; i < 200; i++) {
      const e = b.step(0.05, d);
      low = Math.min(low, b.plane(0).y);
      if (e.some((v) => v.t === 'blast')) break;
    }
    expect(high).toBeGreaterThan(180);
    expect(low).toBeLessThan(4);
  });
  it('호위도 같은 비행로를 따른다', () => {
    const near = ESCORTS.findIndex((e) => e.near);
    expect(escortAt(near, 0, 0, FAR_PASS).z).toBeCloseTo(FAR_PASS.from + ESCORTS[near]!.z);
    expect(escortAt(near, 0).z).toBeCloseTo(PASS.from + ESCORTS[near]!.z);
  });
});

describe('리드 계산', () => {
  const eye = { x: 0, y: 2, z: 0 };
  it.each(AA_KINDS)('%s: 도달 시간은 요격점까지의 거리 ÷ 탄속이다', (k) => {
    const l = leadFor(eye, FAR_SPECS[k], plane({ z: -500 }))!;
    expect(l.eta).toBeCloseTo(gap(eye, l) / FAR_SPECS[k].speed, 6);
  });
  it.each(AA_KINDS)('%s: 요격점은 그 시간 뒤의 표적 자리다', (k) => {
    const t = plane({ x: 120, vx: 40, vy: -9 });
    const l = leadFor(eye, FAR_SPECS[k], t)!;
    expect(l.x).toBeCloseTo(t.x + t.vx * l.eta, 6);
    expect(l.y).toBeCloseTo(t.y + t.vy * l.eta, 6);
    expect(l.z).toBeCloseTo(t.z + t.vz * l.eta, 6);
  });
  it('멈춘 표적이면 요격점이 곧 표적이다', () => {
    const l = leadFor(eye, FAR_SPECS.twin20, plane({ vz: 0 }))!;
    expect(l.z).toBeCloseTo(-800);
  });
  it('움직이는 표적의 앞을 짚는다', () => {
    expect(leadFor(eye, FAR_SPECS.quad, plane({ z: -400 }))!.z).toBeGreaterThan(-400);
    expect(leadFor(eye, FAR_SPECS.quad, plane({ z: -400, vz: -90 }))!.z).toBeLessThan(-400);
  });
  it('느린 탄일수록 더 멀리 앞을 짚는다', () => {
    const [slow, fast] = (['quad', 'flak88'] as const).map((k) => leadFor(eye, FAR_SPECS[k], plane())!);
    expect(slow!.z).toBeGreaterThan(fast!.z);
    expect(slow!.eta).toBeGreaterThan(fast!.eta);
  });
  it.each([['twin20', 700, true], ['twin20', 1300, false], ['flak88', 1300, true], ['flak88', 1800, false], ['quad', 600, true], ['quad', 1000, false]] as const)('%s: %im 떨어진 표적의 사거리 판정', (k, far, want) => {
    expect(leadFor(eye, FAR_SPECS[k], plane({ y: 100, z: -far }))!.inRange).toBe(want);
  });
  it('사거리 문구', () => {
    expect(rangeText({ inRange: false, dist: 1312 })).toBe('사거리 밖 1.3km');
    expect(rangeText({ inRange: true, dist: 640 })).toBe('교전 가능');
    expect(farText(999.6)).toBe('1000m');
    expect(farText(1000)).toBe('1.0km');
  });
  it.each([[0, 700], [1, 1250], [2, 560]] as const)('%i번 포: 링을 겨눠 쏘면 %im의 움직이는 수송기에 맞는다', (gun, far) => {
    expect(shoot(gun, plane({ x: 30, z: -far, y: 180, vy: -9 })).hit).toBe(true);
  });
  it('옆으로 가로지르는 표적도 맞는다', () => {
    expect(shoot(0, plane({ x: -300, z: -500, vx: 90, vz: 0 })).hit).toBe(true);
  });
  it('사거리 밖이면 링을 겨눠도 닿지 않는다', () => {
    expect(shoot(2, plane({ z: -1200, vz: 0 })).hit).toBe(false);
  });
});

describe('표적 고르기와 자석', () => {
  const seat = (gun: AaNo = 0): AaPlayer => {
    const aa = new AaPlayer(FAR_SPECS);
    aa.mount(gun);
    return aa;
  };
  it('앉지 않으면 표식이 없다', () => {
    expect(markOf(new AaPlayer(FAR_SPECS), [plane()])).toBeNull();
  });
  it('조준선에 가까운 기체를 고른다', () => {
    const aa = seat();
    const [a, b] = [plane({ id: 0, x: -200, z: -500 }), plane({ id: 1, x: 200, z: -500 })];
    const to = anglesTo(aa.eye, leadFor(aa.eye, aa.spec!, b)!);
    aa.look(to.yaw, to.pitch);
    expect(markOf(aa, [a, b])!.target.id).toBe(1);
  });
  it('사거리 안의 기체를 먼저 고른다', () => {
    const aa = seat();
    aa.look(0, 0.2);
    expect(markOf(aa, [plane({ id: 0, z: -1500 }), plane({ id: 1, x: 150, z: -600 })])!.target.id).toBe(1);
  });
  it('사거리 밖뿐이면 그것을 회색으로라도 가리킨다', () => {
    const l = markOf(seat(), [plane({ z: -1500 })])!;
    expect(l.inRange).toBe(false);
    expect(l.target.dist).toBeGreaterThan(1490);
  });
  it('맞은 기체의 남은 내구도를 보인다', () => {
    const aa = seat();
    const t = plane({ z: -500, vz: 0 });
    const a = anglesTo(aa.eye, t);
    aa.look(a.yaw, a.pitch);
    for (let i = 0; i < 90; i++) aa.step(1 / 60, i < 20, [t]);
    const l = markOf(aa, [t])!;
    expect(l.target.hp).toBeLessThan(AA_HULL);
    expect(l.target.hp).toBe(aa.hullOf(t));
  });
  it('자석은 링 가까이에서만 약하게 당긴다', () => {
    const aa = seat();
    const l = leadFor(aa.eye, aa.spec!, plane({ z: -500 }))!;
    const to = anglesTo(aa.eye, l);
    const near = { yaw: to.yaw + 0.04, pitch: to.pitch };
    const far = { yaw: to.yaw + 0.3, pitch: to.pitch };
    const m = magnet(aa.eye, near, l, 1 / 60);
    expect(offAim(aa.eye, m, l)).toBeLessThan(offAim(aa.eye, near, l));
    expect(offAim(aa.eye, m, l)).toBeGreaterThan(offAim(aa.eye, near, l) * 0.9);
    expect(magnet(aa.eye, far, l, 1 / 60)).toEqual(far);
    expect(0.3).toBeGreaterThan(MAGNET.gate);
  });
  it('사거리 밖이거나 표적이 없으면 당기지 않는다', () => {
    const aa = seat();
    const aim = { yaw: 0, pitch: 0.1 };
    expect(magnet(aa.eye, aim, null, 0.1)).toEqual(aim);
    expect(magnet(aa.eye, aim, leadFor(aa.eye, aa.spec!, plane({ z: -1500 })), 0.1)).toEqual(aim);
  });
  it('기존 자동 예측 조준은 늘어난 사거리에서도 표적을 찾는다', () => {
    const t = plane({ z: -780, y: 150 });
    const look = (aa: AaPlayer): AaPlayer => {
      aa.mount(0);
      const a = anglesTo(aa.eye, leadFor(aa.eye, aa.spec!, t)!);
      aa.look(a.yaw, a.pitch);
      return aa;
    };
    expect(look(new AaPlayer(FAR_SPECS)).focus([t])).toBe(t);
    expect(look(new AaPlayer()).focus([t])).toBeNull();
  });
  it('시한신관은 먼 표적의 도달 시간에 맞춘다', () => {
    const aa = seat(1);
    const t = plane({ z: -1200 });
    const l = leadFor(aa.eye, aa.spec!, t)!;
    const a = anglesTo(aa.eye, l);
    aa.look(a.yaw, a.pitch);
    expect(aa.fuse([t])).toBeCloseTo(l.eta, 6);
    expect(l.eta).toBeGreaterThan(1.3);
  });
});

describe('원거리 식별', () => {
  it.each([[0, -10, '북 000°'], [10, 0, '동 090°'], [0, 10, '남 180°'], [-10, 0, '서 270°'], [10, -10, '북동 045°'], [-1, -100, '북 359°']] as const)('(%i, %i)의 방위', (x, z, want) => {
    expect(compassText(compass({ x: 0, y: 0, z: 0 }, { x, y: 0, z }))).toBe(want);
  });
  it('접촉 목록은 가까운 차례이고 종류·고도·내구도를 싣는다', () => {
    const b = farBattery();
    b.pass();
    const list = contactsOf({ x: 0, y: 2, z: 0 }, planesOf(b), () => 77);
    expect(list.map((c) => c.dist)).toEqual([...list.map((c) => c.dist)].sort((p, q) => p - q));
    expect(list[0]).toMatchObject({ kind: 'transport', hp: 77 });
    expect(list[0]!.dist).toBeGreaterThan(1500);
    expect(list[0]!.alt).toBeGreaterThan(200);
  });
  it('무전은 편대마다 한 번만 울린다', () => {
    const c = new FarCall();
    expect([FAR_CALL + 50, FAR_CALL - 1, 900, 300].map((d) => c.step(d))).toEqual([false, true, false, false]);
    expect(c.step(null)).toBe(false);
    expect(c.step(1500)).toBe(true);
    expect(farCall(1500)).toBe('수송기 편대, 1.5km — 방공포 준비');
  });
});

describe('예광탄의 굵기', () => {
  it.each(AA_KINDS)('%s: 1km 밖에서도 한 점은 넘는다', (k: AaKind) => {
    // 세로 390px 화면(높이 844, 시야 72°)에서 1km의 1m는 0.58px이다
    const px = 844 / 2 / Math.tan((36 * Math.PI) / 180) / 1000;
    expect(traceWidth(TRACE_FAR[k].glow, 1000) * px).toBeGreaterThan(1.5);
  });
  it('가까우면 원래 굵기다', () => {
    expect(traceWidth(0.1, 5)).toBe(0.1);
  });
  it('먼 파열 구름은 커지지만 한도가 있다', () => {
    expect(burstSize(1000)).toBeGreaterThan(burstSize(100) * 2);
    expect(burstSize(9000)).toBe(6);
  });
});
