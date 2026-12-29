import { describe, expect, it } from 'vitest';
import { ARC_TIME, bearing, HEAVY_DAMAGE, HitArcs, MAX_ARCS } from '../src/core/feedback';
import { yawTo } from '../src/core/math';

const me = { x: 0, z: 0 };
/** 북쪽(-z)을 보는 나를 기준으로 deg 방향의 자리 */
const at = (deg: number, r = 10) => ({ x: Math.sin((deg * Math.PI) / 180) * r, z: -Math.cos((deg * Math.PI) / 180) * r });
const angles = (h: HitArcs, yaw = 0) => h.list.map((a) => Math.round(bearing(yaw, a.x, a.z)));

describe('피격 방향', () => {
  it('호는 1.0~1.4초 떠 있고 최대 셋이다', () => {
    expect(ARC_TIME).toBeGreaterThanOrEqual(1);
    expect(ARC_TIME).toBeLessThanOrEqual(1.4);
    expect(MAX_ARCS).toBe(3);
  });
  it.each([0, 45, 90, 135, -45, -90, -135])('%i° 쪽에서 맞으면 그 방위를 가리킨다', (deg) => {
    const h = new HitArcs();
    h.add(me, at(deg), 0, false);
    expect(angles(h)[0]! + 0).toBe(deg);
  });
  it('바로 뒤는 180°다', () => {
    const h = new HitArcs();
    h.add(me, at(180), 0, false);
    expect(Math.abs(angles(h)[0]!)).toBe(180);
  });
  it('고개를 돌리면 호도 반대로 돈다', () => {
    const h = new HitArcs();
    h.add(me, at(90), 0, false);
    // 맞은 쪽을 바라보면 정면이 된다
    expect(angles(h, yawTo(1, 0))[0]! + 0).toBe(0);
    expect(angles(h, yawTo(-1, 0)).map(Math.abs)).toEqual([180]);
  });
  it('거리와 상관없이 방위만 따른다', () => {
    const h = new HitArcs();
    h.add(me, at(60, 2), 0, false);
    h.update(0);
    expect(angles(h)).toEqual([60]);
    h.add(me, at(60, 90), 0.1, false);
    expect(angles(h)).toEqual([60]);
  });
});

describe('호의 수명', () => {
  it('ARC_TIME이 지나면 사라진다', () => {
    const h = new HitArcs();
    h.add(me, at(0), 5, false);
    h.update(5 + ARC_TIME - 0.01);
    expect(h.list).toHaveLength(1);
    h.update(5 + ARC_TIME);
    expect(h.list).toHaveLength(0);
  });
  it('같은 쪽에서 또 맞으면 새로 뜨지 않고 시간만 늘어난다', () => {
    const h = new HitArcs();
    h.add(me, at(10), 0, false);
    h.add(me, at(25), 0.8, false);
    expect(h.list).toHaveLength(1);
    h.update(0.8 + ARC_TIME - 0.01);
    expect(angles(h)).toEqual([25]);
  });
  it('뒤쪽 ±180° 경계에서도 하나로 합친다', () => {
    const h = new HitArcs();
    h.add(me, at(172), 0, false);
    h.add(me, at(-172), 0.1, false);
    expect(h.list).toHaveLength(1);
  });
  it('네 방향에서 맞으면 가장 오래된 호가 빠진다', () => {
    const h = new HitArcs();
    [0, 90, 180, -90].forEach((d, i) => h.add(me, at(d), i * 0.1, false));
    expect(h.list).toHaveLength(MAX_ARCS);
    expect(angles(h).map((a) => ((a % 360) + 360) % 360)).toEqual([90, 180, 270]);
  });
});

describe('큰 피해', () => {
  it('큰 피해는 굵은 호로 남고, 같은 쪽의 작은 피해가 지우지 않는다', () => {
    const h = new HitArcs();
    h.add(me, at(0), 0, true);
    h.add(me, at(5), 0.2, false);
    expect(h.list).toMatchObject([{ heavy: true }]);
    h.add(me, at(120), 0.3, false);
    expect(h.list.map((a) => a.heavy)).toEqual([true, false]);
  });
  it('작은 피해 뒤에 큰 피해를 맞으면 굵어진다', () => {
    const h = new HitArcs();
    h.add(me, at(0), 0, false);
    h.add(me, at(0), 0.1, HEAVY_DAMAGE >= 25);
    expect(h.list).toMatchObject([{ heavy: true }]);
  });
  it('굵기는 호가 사라지면 이어지지 않는다', () => {
    const h = new HitArcs();
    h.add(me, at(0), 0, true);
    h.add(me, at(0), ARC_TIME + 0.1, false);
    expect(h.list).toMatchObject([{ heavy: false }]);
  });
});
