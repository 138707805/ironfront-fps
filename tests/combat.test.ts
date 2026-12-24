import { describe, expect, it } from 'vitest';
import { blastAt, blastDamage, GRENADE, stepGrenade } from '../src/core/explosion';
import { headCenterY, raySoldier } from '../src/core/hit';
import { mulberry32 } from '../src/core/math';
import type { Solid } from '../src/core/solids';
import {
  damageAt, Loadout, recoilKick, scatter, spreadOf, SWITCH_TIME, WEAPONS,
} from '../src/core/weapons';

const still = { ads: 0, speed: 0, airborne: false, bloom: 0 };

describe('히트박스', () => {
  const s = { x: 0, y: 0, z: -10, height: 1.8 };
  const fwd = { x: 0, y: 0, z: -1 };
  it('머리 높이는 헤드샷, 가슴 높이는 바디샷', () => {
    expect(raySoldier({ x: 0, y: headCenterY(s), z: 0 }, fwd, s, 100)?.part).toBe('head');
    expect(raySoldier({ x: 0, y: 1.1, z: 0 }, fwd, s, 100)?.part).toBe('body');
    expect(raySoldier({ x: 0, y: 0.3, z: 0 }, fwd, s, 100)?.part).toBe('body');
  });
  it('머리 위와 옆은 빗나간다', () => {
    expect(raySoldier({ x: 0, y: 1.85, z: 0 }, fwd, s, 100)).toBeNull();
    expect(raySoldier({ x: 0.45, y: 1.1, z: 0 }, fwd, s, 100)).toBeNull();
    // 머리는 몸통보다 좁다
    expect(raySoldier({ x: 0.28, y: headCenterY(s), z: 0 }, fwd, s, 100)).toBeNull();
    expect(raySoldier({ x: 0.28, y: 1.1, z: 0 }, fwd, s, 100)?.part).toBe('body');
  });
  it('몸을 낮추면 머리 위치도 내려간다', () => {
    const low = { ...s, height: 1.1 };
    expect(raySoldier({ x: 0, y: 1.6, z: 0 }, fwd, low, 100)).toBeNull();
    expect(raySoldier({ x: 0, y: headCenterY(low), z: 0 }, fwd, low, 100)?.part).toBe('head');
  });
  it('사거리 밖이거나 등 뒤면 맞지 않는다', () => {
    expect(raySoldier({ x: 0, y: 1, z: 0 }, fwd, s, 5)).toBeNull();
    expect(raySoldier({ x: 0, y: 1, z: 0 }, { x: 0, y: 0, z: 1 }, s, 100)).toBeNull();
  });
});

describe('무기 피해량', () => {
  it('헤드샷 배율이 무기마다 다르게 적용된다', () => {
    for (const w of Object.values(WEAPONS)) expect(damageAt(w, 0, 'head')).toBeCloseTo(w.damage * w.headMult);
    expect(new Set(Object.values(WEAPONS).map((w) => w.headMult)).size).toBe(3);
  });
  it('거리가 멀수록 줄고 최저값에서 멈춘다', () => {
    const w = WEAPONS.rifle;
    expect(damageAt(w, 10, 'body')).toBe(w.damage);
    expect(damageAt(w, 50, 'body')).toBeLessThan(w.damage);
    expect(damageAt(w, 500, 'body')).toBe(w.minDamage);
  });
  it('지정사수총은 헤드샷 한 발, 몸통은 두 발에 쓰러뜨린다', () => {
    expect(damageAt(WEAPONS.dmr, 60, 'head')).toBeGreaterThanOrEqual(100);
    expect(damageAt(WEAPONS.dmr, 60, 'body')).toBeLessThan(100);
    expect(damageAt(WEAPONS.dmr, 60, 'body') * 2).toBeGreaterThanOrEqual(100);
  });
  it('산탄총은 근거리 전탄 명중이면 즉사, 멀면 약하다', () => {
    const w = WEAPONS.shotgun;
    expect(damageAt(w, 4, 'body') * w.pellets).toBeGreaterThan(100);
    expect(damageAt(w, 30, 'body') * w.pellets).toBeLessThan(50);
  });
});

describe('탄퍼짐과 반동', () => {
  it('조준하면 줄고, 이동·점프·연사하면 늘어난다', () => {
    for (const w of Object.values(WEAPONS)) {
      const hip = spreadOf(w, still);
      expect(spreadOf(w, { ...still, ads: 1 })).toBeLessThan(hip);
      expect(spreadOf(w, { ...still, speed: 5 })).toBeGreaterThan(hip);
      expect(spreadOf(w, { ...still, airborne: true })).toBeGreaterThan(hip);
      expect(spreadOf(w, { ...still, bloom: 2 })).toBeGreaterThan(hip);
    }
  });
  it('흩어진 탄은 항상 원뿔 안의 단위 벡터다', () => {
    const rng = mulberry32(1);
    const d = { x: 0.6, y: 0, z: -0.8 };
    const cos = Math.cos((3 * Math.PI) / 180);
    for (let i = 0; i < 500; i++) {
      const v = scatter(d, 3, rng);
      expect(Math.hypot(v.x, v.y, v.z)).toBeCloseTo(1);
      expect(v.x * d.x + v.y * d.y + v.z * d.z).toBeGreaterThanOrEqual(cos - 1e-9);
    }
  });
  it('조준 시 반동이 작아진다', () => {
    const mid = (): number => 0.5;
    expect(recoilKick(WEAPONS.rifle, 1, mid).pitch).toBeLessThan(recoilKick(WEAPONS.rifle, 0, mid).pitch);
  });
});

describe('연사·재장전·무기 전환', () => {
  it('돌격소총은 누르고 있으면 분당 발사 속도대로 나간다', () => {
    const l = new Loadout();
    let n = 0;
    for (let t = 0; t < 1; t += 1 / 240) {
      l.update(1 / 240);
      if (l.pull(true) === 'fire') n++;
    }
    expect(n).toBeGreaterThanOrEqual(10);
    expect(n).toBeLessThanOrEqual(12);
    expect(l.slot.mag).toBe(30 - n);
  });
  it('반자동은 방아쇠를 놓아야 다음 발이 나간다', () => {
    const l = new Loadout(['dmr']);
    expect(l.pull(true)).toBe('fire');
    l.update(1);
    expect(l.pull(true)).toBeNull();
    l.pull(false);
    expect(l.pull(true)).toBe('fire');
  });
  it('재장전은 시간이 지나야 끝나고 예비탄에서 채운다', () => {
    const l = new Loadout();
    l.slot.mag = 4;
    l.slot.reserve = 10;
    expect(l.reload()).toBe(true);
    expect(l.pull(true)).toBeNull();
    expect(l.update(WEAPONS.rifle.reload - 0.1)).toBeNull();
    expect(l.slot.mag).toBe(4);
    expect(l.update(0.2)).toBe('reloaded');
    expect(l.slot).toMatchObject({ mag: 14, reserve: 0 });
  });
  it('가득 찼거나 예비탄이 없으면 재장전하지 않고, 빈 총은 딸깍거린다', () => {
    const l = new Loadout();
    expect(l.reload()).toBe(false);
    l.slot.mag = l.slot.reserve = 0;
    expect(l.reload()).toBe(false);
    expect(l.pull(true)).toBe('dry');
  });
  it('전환하면 재장전이 취소되고 탄약은 무기별로 유지된다', () => {
    const l = new Loadout();
    l.pull(true);
    l.reload();
    expect(l.switchTo(1)).toBe(true);
    expect(l.reloadT).toBe(0);
    expect(l.def.id).toBe('dmr');
    expect(l.pull(true)).toBeNull();
    l.update(SWITCH_TIME);
    l.pull(false);
    expect(l.pull(true)).toBe('fire');
    l.switchTo(0);
    expect(l.slot.mag).toBe(29);
    expect(l.switchTo(0)).toBe(false);
    expect(l.switchTo(7)).toBe(false);
  });
});

describe('수류탄', () => {
  const wall: Solid = { x0: 1, y0: 0, z0: -3, x1: 1.3, y1: 3, z1: 3, mat: 'concrete' };
  const man = (x: number) => ({ x, y: 0, z: 0, height: 1.8 });
  it('중심에서 최대, 가장자리로 갈수록 줄어 반경 밖은 0', () => {
    expect(blastDamage(0)).toBe(GRENADE.damage);
    expect(blastDamage(5)).toBeLessThan(blastDamage(3));
    expect(blastDamage(GRENADE.radius)).toBe(0);
  });
  it('엄폐물 뒤에서는 피해가 없다', () => {
    const c = { x: 0, y: 0.3, z: 0 };
    expect(blastAt(c, man(3), [])).toBeGreaterThan(80);
    expect(blastAt(c, man(3), [wall])).toBe(0);
    expect(blastAt(c, man(20), [])).toBe(0);
  });
  it('벽과 바닥에 튕기고 신관 시간이 되면 터진다', () => {
    const g = { x: 0, y: 1.5, z: 0, vx: 8, vy: 0, vz: 0, fuse: GRENADE.fuse };
    let bounced = false;
    for (let t = 0; t < GRENADE.fuse - 0.05; t += 1 / 60) {
      bounced = stepGrenade(g, 1 / 60, [wall]) || bounced;
      expect(g.x).toBeLessThan(1);
      expect(g.y).toBeGreaterThan(0);
    }
    expect(bounced).toBe(true);
    expect(g.fuse).toBeGreaterThan(0);
    stepGrenade(g, 0.1, [wall]);
    expect(g.fuse).toBeLessThanOrEqual(0);
  });
});
