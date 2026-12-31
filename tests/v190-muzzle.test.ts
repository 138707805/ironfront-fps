import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { FAR_SPECS, farBattery } from '../src/core/aafar';
import { AA_KINDS, AA_POSTS, AA_SEAT, AA_SPECS, AaPlayer, mouthOfPost, tubeOfPost, type AaNo } from '../src/core/aaplayer';
import { Airdrop } from '../src/core/airdrop';
import { Battery, GUN_Y, GUNS, type BatteryEvent } from '../src/core/battery';
import { anglesTo, gap } from '../src/core/flight';
import { dirFromAngles } from '../src/core/math';
import { AXIS_Y, MOUTH, mouthOf, PIT, tubeOfGun } from '../src/core/muzzle';
import front from '../src/missions/airdrop.ts?raw';
import aaView from '../src/view/aa.ts?raw';
import view from '../src/view/missions/airdrop.ts?raw';

type Shot = Extract<BatteryEvent, { t: 'shot' }>;
/** 화면이 총열을 놓는 셈을 그대로 해서 얻은 총구 */
const drawn = (at: { x: number; z: number }, yaw: number, pitch: number, t: { x: number; y: number; w: number; l: number }): THREE.Vector3 => {
  const q = new THREE.Quaternion().setFromEuler(new THREE.Euler(pitch, yaw, 0, 'YXZ'));
  const p = new THREE.Vector3(t.x, t.y, 0).applyQuaternion(q).add(new THREE.Vector3(at.x, GUN_Y, at.z));
  return new THREE.Vector3(0, MOUTH.y, MOUTH.z).applyMatrix4(new THREE.Matrix4().compose(p, q, new THREE.Vector3(t.w, t.w, t.l)));
};
const fight = (b: Battery, sec: number, order: boolean | null = null): { e: Shot; gun: { x: number; z: number; yaw: number; pitch: number } }[] => {
  const drop = new Airdrop(3, Array.from({ length: 24 }, (_, i) => ({ x: (i % 6) * 9 - 24, y: 0, z: -30 - Math.floor(i / 6) * 9 })));
  b.order = order;
  const out: { e: Shot; gun: { x: number; z: number; yaw: number; pitch: number } }[] = [];
  for (let i = 0; i < sec * 60; i++) for (const e of b.step(1 / 60, drop)) if (e.t === 'shot') out.push({ e, gun: { ...b.guns[e.gun]! } });
  return out;
};

describe('총구 셈', () => {
  it('회전축 높이는 포대의 값과 같다', () => expect(AXIS_Y).toBe(GUN_Y));
  it.each([[0, 0], [1.2, 0.4], [-2.6, 1.3], [Math.PI, -0.1]])('yaw %f, pitch %f에서 그림의 총구와 1mm 안에서 같다', (yaw, pitch) => {
    for (const g of GUNS) for (const side of [0, 1]) {
      const m = mouthOf(g, yaw, pitch, tubeOfGun(side));
      expect(drawn(g, yaw, pitch, tubeOfGun(side)).distanceTo(new THREE.Vector3(m.x, m.y, m.z))).toBeLessThan(1e-3);
    }
    AA_KINDS.forEach((k, i) => AA_SPECS[k].barrels.forEach((_, n) => {
      const m = mouthOfPost(i as AaNo, n, yaw, pitch);
      expect(drawn(AA_POSTS[i]!, yaw, pitch, tubeOfPost(i as AaNo, n)).distanceTo(new THREE.Vector3(m.x, m.y, m.z)), k).toBeLessThan(1e-3);
    }));
  });
  it('두 총열의 총구는 좌우로 벌어져 있다', () => {
    const [a, b] = [0, 1].map((s) => mouthOf(GUNS[0]!, 0.7, 0.5, tubeOfGun(s)));
    expect(gap(a!, b!)).toBeCloseTo(PIT.side * 2, 5);
  });
});

describe('아군 포대의 예광탄', () => {
  it.each([['가까운 편대', () => new Battery()], ['먼 편대', farBattery]] as const)('%s: 모든 발이 배치된 네 문의 총구에서 나간다', (_, make) => {
    const shots = fight(make(), 40);
    expect(shots.length).toBeGreaterThan(40);
    for (const { e, gun } of shots) {
      const g = GUNS[e.gun]!;
      expect(Math.hypot(e.from.x - g.x, e.from.z - g.z)).toBeLessThan(3);
      expect(gap(e.from, mouthOf(g, gun.yaw, gun.pitch, tubeOfGun(e.side)))).toBeLessThan(1e-6);
    }
  });
  it('첫 발부터 제자리다. 화면이 총열을 그리기 전에도 원점에서 쏘지 않는다', () => {
    const [first] = fight(farBattery(), 4, true);
    expect(Math.hypot(first!.e.from.x, first!.e.from.z)).toBeGreaterThan(20);
    expect(first!.e.from.y).toBeGreaterThan(1);
  });
  it('총열이 표적을 겨눈 뒤에만 쏘아, 줄기가 총열 옆으로 새지 않는다', () => {
    for (const { e, gun } of fight(farBattery(), 40)) {
      const d = dirFromAngles(gun.yaw, gun.pitch);
      const k = gap(e.from, e.to);
      const off = Math.acos(((e.to.x - e.from.x) * d.x + (e.to.y - e.from.y) * d.y + (e.to.z - e.from.z) * d.z) / k);
      expect(off).toBeLessThan(0.4);
    }
  });
  it('두 총열이 번갈아 쏜다', () => {
    const one = fight(new Battery(), 12, true).filter((s) => s.e.gun === 1).map((s) => s.e.side);
    one.forEach((s, i) => i && expect(s).toBe(1 - one[i - 1]!));
  });
});

describe('플레이어 포의 예광탄', () => {
  it.each([0, 1, 2] as const)('%i번 포: 총구는 그 포좌 3m 안이고, 쏜 탄은 총구 앞의 조준선 곁을 난다', (gun) => {
    const aa = new AaPlayer(FAR_SPECS);
    aa.mount(gun);
    aa.look(0.4, 0.7);
    aa.step(1 / 60, true, []);
    const e = aa.events.find((q) => q.t === 'shot')!;
    const m = mouthOfPost(gun, e.t === 'shot' ? e.barrel : 0, aa.yaw, aa.pitch);
    // 긴 88mm 포신은 회전축에서 5.7m 앞까지 나온다
    expect(gap(m, { ...AA_POSTS[gun]!, y: AA_SEAT.eye })).toBeLessThan(gun === 1 ? 6 : 3);
    const a = anglesTo({ ...AA_POSTS[gun]!, y: AA_SEAT.eye }, m);
    expect(Math.abs(a.yaw - 0.4)).toBeLessThan(0.25);
  });
  it('줄기의 뿌리는 지금 앉은 자리가 아니라 그 탄을 쏜 포에서 잡는다', () => {
    expect(aaView).toContain('AA_KINDS.indexOf(r.kind)');
    expect(aaView).toContain('mouthOfPost(gun, r.barrel');
    expect(view).toContain('this.tracers.update(aa.rounds, eye);');
  });
  it('화면은 지난 프레임의 행렬에서 총구를 읽지 않는다', () => {
    expect(view).not.toContain('getMatrixAt');
    expect(front).toContain('muzzle.set(e.from.x, e.from.y, e.from.z)');
    expect(front).toContain('mouthOfPost(e.gun, e.barrel, aa.yaw, aa.pitch)');
  });
});
