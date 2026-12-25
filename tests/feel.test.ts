import { describe, expect, it } from 'vitest';
import { ASSIST, assistGain, assistPull, findAssist } from '../src/core/assist';
import { CASING_LIFE, CasingPool, MAX_CASINGS } from '../src/core/casings';
import { ARC_TIME, bearing, HitArcs, KillStreak, MAX_ARCS, streakLabel, STREAK_WINDOW } from '../src/core/feedback';
import { mulberry32 } from '../src/core/math';
import { cycleSlot, damageAt, Loadout, slotOfKey, spreadOf, SWITCH_TIME, WEAPON_ORDER, WEAPONS } from '../src/core/weapons';
import { of, place, quiet } from './helpers';

const smg = WEAPONS.smg;
const DEG = Math.PI / 180;

describe('기관단총 VP-9', () => {
  it('32발/160발, 900rpm 자동, 피해 18, 헤드샷 1.4배', () => {
    expect(smg).toMatchObject({ name: 'VP-9', auto: true, rpm: 900, mag: 32, reserve: 160, damage: 18, headMult: 1.4 });
    expect(damageAt(smg, 0, 'head')).toBeCloseTo(25.2);
  });
  it('소총보다 훨씬 가파르게 거리 감쇠된다', () => {
    const keep = (id: 'smg' | 'rifle', d: number): number => damageAt(WEAPONS[id], d, 'body') / damageAt(WEAPONS[id], 0, 'body');
    expect(keep('smg', 30)).toBeLessThan(0.55);
    expect(keep('rifle', 30)).toBeGreaterThan(0.95);
  });
  it('지향 사격은 크게 퍼지고 조준하면 80% 넘게 줄어든다', () => {
    const at = (ads: number): number => spreadOf(smg, { ads, speed: 0, airborne: false, bloom: 0 });
    expect(at(0)).toBeGreaterThan(spreadOf(WEAPONS.rifle, { ads: 0, speed: 0, airborne: false, bloom: 0 }));
    expect(at(1)).toBeLessThan(at(0) * 0.2);
  });
  it('재장전·전환·조준·이동이 네 무기 중 가장 빠르다', () => {
    for (const w of Object.values(WEAPONS)) {
      if (w === smg) continue;
      expect(smg.reload).toBeLessThan(w.reload);
      expect(smg.swap).toBeLessThan(w.swap);
      expect(smg.adsTime).toBeLessThan(w.adsTime);
      expect(smg.pace).toBeGreaterThan(w.pace);
    }
    const l = new Loadout();
    l.switchTo(3);
    expect(l.switchT).toBe(smg.swap);
    l.switchTo(0);
    expect(l.switchT).toBe(SWITCH_TIME);
  });
  it('주사율과 상관없이 표기 연사 속도로 나간다', () => {
    for (const fps of [30, 40, 50, 60, 144]) {
      const l = new Loadout(['smg']);
      l.slot.mag = 999;
      let n = 0;
      for (let i = 0; i < fps * 2; i++) {
        l.update(1 / fps);
        if (l.pull(true) === 'fire') n++;
      }
      expect(Math.abs(n - 30)).toBeLessThanOrEqual(1);
    }
  });
});

describe('네 무기 순환', () => {
  it('기존 1·2·3 순서를 지키고 4번이 기관단총이다', () => {
    expect(WEAPON_ORDER).toEqual(['rifle', 'dmr', 'shotgun', 'smg']);
    expect(['Digit1', 'Digit2', 'Digit3', 'Digit4', 'Digit5', 'KeyG'].map(slotOfKey)).toEqual([0, 1, 2, 3, -1, -1]);
  });
  it('휠과 터치 전환은 양방향으로 한 바퀴 돈다', () => {
    const go = (dir: 1 | -1): number[] => [0, 0, 0, 0].reduce<number[]>((a) => [...a, cycleSlot(a.at(-1)!, dir)], [0]);
    expect(go(1)).toEqual([0, 1, 2, 3, 0]);
    expect(go(-1)).toEqual([0, 3, 2, 1, 0]);
  });
});

describe('피격 방향', () => {
  const me = { x: 0, z: 0 };
  it('앞 0 · 오른쪽 90 · 왼쪽 -90 · 뒤 180도로 계산한다', () => {
    expect(bearing(0, 0, -5)).toBeCloseTo(0);
    expect(bearing(0, 5, 0)).toBeCloseTo(90);
    expect(bearing(0, -5, 0)).toBeCloseTo(-90);
    expect(Math.abs(bearing(0, 0, 5))).toBeCloseTo(180);
  });
  it('시선을 돌리면 방위각도 따라 돈다', () => {
    // 왼쪽(서쪽)을 보면 북쪽의 적은 오른쪽에 있다
    expect(bearing(Math.PI / 2, 0, -5)).toBeCloseTo(90);
    expect(bearing(-Math.PI / 2, 5, 0)).toBeCloseTo(0);
  });
  it('최근 세 방향까지만 쌓이고 1초 뒤 사라진다', () => {
    const h = new HitArcs();
    for (const [i, p] of [{ x: 0, z: -9 }, { x: 9, z: 0 }, { x: 0, z: 9 }, { x: -9, z: 0 }].entries()) h.add(me, p, i * 0.1, false);
    expect(h.list).toHaveLength(MAX_ARCS);
    expect(h.list[0]).toMatchObject({ x: 9, z: 0 });
    h.update(0.3 + ARC_TIME);
    expect(h.list).toHaveLength(0);
  });
  it('같은 쪽에서 또 맞으면 갱신하고, 큰 피해 표시는 유지한다', () => {
    const h = new HitArcs();
    h.add(me, { x: 0, z: -9 }, 0, true);
    h.add(me, { x: 1, z: -9 }, 0.5, false);
    expect(h.list).toMatchObject([{ at: 0.5, heavy: true }]);
  });
  it('피해 이벤트에 날아온 위치가 담긴다', () => {
    const s = quiet();
    const foe = s.soldiers.find((x) => x.team === 'enemy')!;
    place(foe, 12, 3);
    s.damage(s.player, 10, foe, false, 'rifle');
    s.damage(s.player, 10, foe, false, 'grenade', { x: -3, y: 0, z: 8 });
    expect(of(s.events, 'hit').map((e) => [e.from.x, e.from.z])).toEqual([[12, 3], [-3, 8]]);
  });
});

describe('연속 처치', () => {
  it('더블킬 → 트리플킬 → 멀티킬 → 에이스로 이어진다', () => {
    const k = new KillStreak();
    expect([0, 3, 6, 9, 12, 15].map((t) => streakLabel(k.add(t)))).toEqual(['', '더블킬', '트리플킬', '멀티킬', '에이스', '에이스']);
  });
  it('4초가 지나면 처음부터 다시 센다', () => {
    const k = new KillStreak();
    k.add(0);
    expect(k.add(STREAK_WINDOW)).toBe(2);
    expect(k.at(STREAK_WINDOW * 2 + 0.01)).toBe(0);
    expect(k.add(STREAK_WINDOW * 2 + 0.01)).toBe(1);
    expect(k.left(STREAK_WINDOW * 2 + 1.01)).toBeCloseTo(3);
  });
  it('적을 쓰러뜨리면 처치마다 연속 수를 알린다', () => {
    const s = quiet();
    for (const e of s.soldiers.filter((x) => x.team === 'enemy').slice(0, 3)) {
      e.alive = true;
      s.damage(e, 999, s.player, false, 'smg');
    }
    expect(of(s.events, 'streak').map((e) => e.count)).toEqual([1, 2, 3]);
  });
});

describe('조준 보조', () => {
  const eye = { x: 0, y: 1.6, z: 0 };
  /** 정면에서 deg도 벗어난 d미터 앞의 적 */
  const foe = (deg: number, d = 20) => ({ x: Math.sin(deg * DEG) * d, y: 0, z: -Math.cos(deg * DEG) * d, height: 1.8 });
  it('7도 원뿔과 60m 안의 적만 잡는다', () => {
    expect(findAssist(eye, 0, 0, [foe(5)], [])?.angle).toBeCloseTo(5, 1);
    expect(findAssist(eye, 0, 0, [foe(9)], [])).toBeNull();
    expect(findAssist(eye, 0, 0, [foe(0, 59)], [])).not.toBeNull();
    expect(findAssist(eye, 0, 0, [foe(0, 61)], [])).toBeNull();
  });
  it('벽에 가린 적은 무시하고 조준선에 가장 가까운 적을 고른다', () => {
    const wall = { x0: -5, x1: 5, y0: 0, y1: 5, z0: -11, z1: -10, mat: 'concrete' as const };
    expect(findAssist(eye, 0, 0, [foe(2)], [wall])).toBeNull();
    expect(findAssist(eye, 0, 0, [foe(6), foe(-2)], [])?.angle).toBeCloseTo(2, 1);
  });
  it('표적 위에서 감도가 0.7배로 부드럽게 줄어든다', () => {
    const gain = (deg: number): number => assistGain(findAssist(eye, 0, 0, [foe(deg)], []));
    expect(assistGain(null)).toBe(1);
    expect(gain(0)).toBeCloseTo(ASSIST.slow);
    expect(gain(4)).toBeGreaterThan(gain(1));
    expect(gain(6.9)).toBeCloseTo(1, 1);
  });
  it('자석 보정은 적 쪽으로 조금씩, 발사·조준 중에는 더 강하게 끈다', () => {
    const a = findAssist(eye, 0, 0, [foe(3)], []);
    const soft = assistPull(a, false, 1 / 60);
    const hot = assistPull(a, true, 1 / 60);
    // 오른쪽 적이면 yaw가 줄어든다
    expect(soft.yaw).toBeLessThan(0);
    expect(hot.yaw).toBeLessThan(soft.yaw);
    expect(Math.abs(hot.yaw)).toBeLessThan(0.25 * DEG);
    expect(assistPull(null, true, 1 / 60)).toEqual({ yaw: 0, pitch: 0 });
  });
  it('계속 끌어도 표적을 지나치지 않고 수렴한다', () => {
    let yaw = 0;
    for (let i = 0; i < 180; i++) yaw += assistPull(findAssist(eye, yaw, 0, [foe(3)], []), true, 1 / 60).yaw;
    expect(yaw / DEG).toBeGreaterThan(-3.01);
    expect(yaw / DEG).toBeLessThan(-2.5);
  });
});

describe('탄피 풀', () => {
  const eject = (p: CasingPool, id: (typeof WEAPON_ORDER)[number] = 'rifle') =>
    p.eject(id, { x: 0, y: 1.4, z: 0 }, { x: 1, y: 0, z: 0 }, { vx: 0, vz: 0 }, 0, mulberry32(4));
  it('가득 차면 새로 만들지 않고 가장 오래된 탄피를 재사용한다', () => {
    const p = new CasingPool();
    const first = eject(p);
    for (let i = 1; i < MAX_CASINGS; i++) eject(p);
    expect(p.live).toBe(MAX_CASINGS);
    expect(eject(p)).toBe(first);
    expect(p.items).toHaveLength(MAX_CASINGS);
  });
  it('오른쪽 위로 튀어나와 회전하며 떨어지고, 바닥에서 튕긴 뒤 사라진다', () => {
    const p = new CasingPool();
    const c = eject(p);
    expect(c.v.x).toBeGreaterThan(1);
    expect(c.v.y).toBeGreaterThan(1);
    const rot = c.rot;
    for (let i = 0; i < 90; i++) p.step(1 / 60);
    expect(c.rot).toBeGreaterThan(rot);
    expect(c.bounces).toBeGreaterThan(0);
    expect(c.p.y).toBeGreaterThan(0);
    expect(c.p.y).toBeLessThan(0.3);
    for (let i = 0; i < CASING_LIFE * 60; i++) p.step(1 / 60);
    expect(p.live).toBe(0);
  });
  it('기관단총 탄피는 소총보다 작고 빠르게 나간다', () => {
    const p = new CasingPool();
    expect(eject(p, 'smg').v.x).toBeGreaterThan(eject(p, 'rifle').v.x);
  });
});
