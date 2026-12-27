import { describe, expect, it } from 'vitest';
import { duelScene } from '../src/core/campaign10';
import { Dialogue } from '../src/core/dialogue';
import { Dogfight, DUEL, DUEL_MATES, DUEL_TOTAL, DUEL_WAVES, type Craft, type DuelEvent } from '../src/core/dogfight';
import { anglesTo, gap } from '../src/core/flight';
import { dirFromAngles, mulberry32 } from '../src/core/math';

const fresh = (seed = 1): Dogfight => new Dogfight(mulberry32(seed));
const run = (g: Dogfight, sec: number, each: () => void = () => {}): DuelEvent[] => {
  const out: DuelEvent[] = [];
  for (let t = 0; t < sec; t += 1 / 30) {
    each();
    g.step(1 / 30);
    out.push(...g.events);
    g.events.length = 0;
  }
  return out;
};
/** 적도 아군도 없이 혼자 난다 */
const alone = (): Dogfight => {
  const g = fresh();
  g.crafts = [];
  Object.assign(g, { rest: 1e9 });
  return g;
};
/** 적기 하나를 내 앞에 놓는다 */
const ahead = (g: Dogfight, dist: number, over: Partial<Craft> = {}): Craft => {
  if (!g.wave) run(g, 0.6);
  const c = g.foes[0]!;
  const d = dirFromAngles(g.me.yaw, g.me.pitch);
  Object.assign(c, { x: g.me.x + d.x * dist, y: g.me.y + d.y * dist, z: g.me.z + d.z * dist }, over);
  return c;
};

describe('비행', () => {
  it('스틱을 오른쪽으로 밀면 오른쪽으로 돌며 그쪽으로 기운다', () => {
    const g = alone();
    run(g, 1, () => g.steer(1, 0));
    expect(g.me.yaw).toBeLessThan(-0.5);
    expect(g.me.bank).toBeLessThan(-0.5);
    expect(g.me.x).toBeGreaterThan(5);
  });
  it('손을 떼면 날개와 기수가 스스로 수평으로 돌아온다', () => {
    const g = alone();
    run(g, 1.2, () => g.steer(-1, 1));
    expect([g.me.bank > 0.5, g.me.pitch > 0.3]).toEqual([true, true]);
    run(g, 3, () => g.steer(0, 0));
    expect(Math.abs(g.me.bank)).toBeLessThan(0.05);
    expect(Math.abs(g.me.pitch)).toBeLessThan(0.05);
  });
  it('기울기와 피치는 한계를 넘지 않아 뒤집히지 않는다', () => {
    const g = alone();
    run(g, 12, () => {
      g.steer(1, 1);
      expect(Math.abs(g.me.bank)).toBeLessThanOrEqual(DUEL.bank + 1e-6);
      expect(Math.abs(g.me.pitch)).toBeLessThanOrEqual(DUEL.climb + 1e-6);
    });
  });
  it('마우스로 겨눈 방향까지 기수가 따라가 멈춘다', () => {
    const g = alone();
    run(g, 3, () => g.point(0.9, 0.3));
    expect(g.me.yaw).toBeCloseTo(0.9, 1);
    expect(g.me.pitch).toBeCloseTo(0.3, 1);
    expect(Math.abs(g.me.bank)).toBeLessThan(0.1);
  });
  it('겨눔은 기수에서 너무 멀리 벗어나지 않는다', () => {
    const g = alone();
    g.point(3, 1.5);
    expect(g.aim.yaw - g.me.yaw).toBeCloseTo(0.75, 5);
    expect(g.aim.pitch).toBeLessThanOrEqual(0.6 + 1e-9);
  });
  it('스로틀과 부스트로 속도가 달라지고, 부스트는 바닥난다', () => {
    const g = alone();
    g.throttle = 0;
    run(g, 5);
    expect(g.me.speed).toBeCloseTo(DUEL.slow, 0);
    g.throttle = 1;
    run(g, 5);
    expect(g.me.speed).toBeCloseTo(DUEL.fast, 0);
    g.boosting = true;
    run(g, 2.5);
    expect(g.me.speed).toBeGreaterThan(DUEL.fast + 20);
    run(g, 2);
    expect(g.boost).toBeLessThan(0.25);
    g.boosting = false;
    run(g, DUEL.refill);
    expect(g.boost).toBe(1);
  });
  it('오르면 느려지고 내리꽂으면 빨라진다', () => {
    const [up, down] = [alone(), alone()];
    run(up, 2.5, () => up.steer(0, 1));
    run(down, 2, () => down.steer(0, -1));
    expect(up.me.speed).toBeLessThan(down.me.speed - 10);
  });
  it('땅에 닿기 전에 기수를 들고, 싸움터 밖에서는 가운데로 돌아선다', () => {
    const g = alone();
    run(g, 25, () => g.steer(0, -1));
    expect(g.me.y).toBeGreaterThan(DUEL.floor * 0.6);
    const s = alone();
    s.me.z = -DUEL.arena - 120;
    expect(s.stray).toBe(true);
    run(s, 14);
    expect(s.stray).toBe(false);
  });
});

describe('사격', () => {
  it('누르는 동안 연사하고 탄은 유한한 시간 날다 사라진다', () => {
    const g = alone();
    g.trigger = true;
    expect(Math.abs(run(g, 1).filter((e) => e.t === 'shot').length - DUEL.rate)).toBeLessThanOrEqual(1);
    g.trigger = false;
    run(g, DUEL.life + 0.1);
    expect(g.rounds).toHaveLength(0);
  });
  it('앞에 있는 적기를 맞히고, 다 깎으면 내 격추다', () => {
    const g = fresh();
    ahead(g, 150);
    const f = g.foes[0]!;
    g.trigger = true;
    const ev = run(g, 2.4, () => {
      if (f.alive) ahead(g, 150, { vx: g.me.vx, vy: g.me.vy, vz: g.me.vz });
    });
    expect(ev.some((e) => e.t === 'hit' && e.mine)).toBe(true);
    expect([f.alive, g.kills]).toEqual([false, 1]);
    expect(g.accuracy).toBeGreaterThan(0.15);
  });
  it('조준점은 적기의 앞이다', () => {
    const g = fresh();
    const c = ahead(g, 300, { vx: 60, vy: 0, vz: 0 });
    const l = g.lead(c)!;
    expect(l.x).toBeGreaterThan(c.x + 20);
    expect(l.t).toBeCloseTo(gap(l, g.me) / DUEL.speed, 5);
  });
  it('초점은 조준선에 가장 가까운 적기다', () => {
    const g = fresh();
    const c = ahead(g, 250);
    expect(g.focus).toBe(c);
  });
});

describe('적과 아군', () => {
  it('적 전투기는 6~10기이고 여러 파도로 오며, 아군은 셋이다', () => {
    expect(DUEL_TOTAL).toBeGreaterThanOrEqual(6);
    expect(DUEL_TOTAL).toBeLessThanOrEqual(10);
    expect(DUEL_WAVES.length).toBeGreaterThan(1);
    expect(fresh().mates).toHaveLength(DUEL_MATES);
  });
  it('꼬리를 문 적은 나를 쏘고, 그 사실을 알린다', () => {
    const g = fresh(3);
    run(g, 0.6);
    g.crafts = g.foes.slice(0, 1);
    const f = g.foes[0]!;
    const hp = g.me.hp;
    const ev = run(g, 6, () => {
      const d = dirFromAngles(g.me.yaw, g.me.pitch);
      Object.assign(f, { x: g.me.x - d.x * 120, y: g.me.y - d.y * 120, z: g.me.z - d.z * 120, yaw: g.me.yaw, pitch: g.me.pitch, target: g.me.id, mode: 'chase', t: 0 });
      g.throttle = 0.6;
    });
    expect(g.tail).not.toBeNull();
    expect(ev.some((e) => e.t === 'gun')).toBe(true);
    expect(g.me.hp).toBeLessThan(hp);
  });
  it('아군이 떨어뜨린 적은 아군의 격추로 센다', () => {
    const g = fresh();
    run(g, 0.6);
    g.hurt(g.foes[0]!, 999, false);
    expect([g.kills, g.mateKills, g.downed]).toEqual([0, 1, 1]);
    g.hurt(g.mates[0]!, 999, false);
    expect(g.events.some((e) => e.t === 'lost' && e.left === 2)).toBe(true);
    expect(g.downed).toBe(1);
  });
  it('겨눠진 적은 꺾어 달아났다가 다시 덤빈다', () => {
    const g = fresh(6);
    const seen = new Set<string>();
    run(g, 60, () => {
      g.me.hp = 100;
      for (const c of g.foes) seen.add(c.mode);
      const f = g.focus;
      if (f) {
        const a = anglesTo(g.me, f);
        g.point(a.yaw, a.pitch);
      }
    });
    expect(seen).toEqual(new Set(['chase', 'evade', 'extend']));
  });
  it('모두 싸움터 언저리와 정해진 높이 안에서 난다', () => {
    const g = fresh(9);
    run(g, 60, () => {
      g.me.hp = 100;
      for (const c of [...g.foes, ...g.mates]) {
        expect(Math.hypot(c.x, c.z)).toBeLessThan(DUEL.arena + 330);
        expect(c.y).toBeGreaterThan(30);
      }
    });
  });
});

describe('승패', () => {
  it('내구도가 0이면 격추되고 바로 실패다', () => {
    const g = fresh();
    g.damage(40);
    expect([g.me.hp, g.failed]).toEqual([60, false]);
    g.damage(999);
    expect([g.me.hp, g.me.alive, g.failed, g.firing]).toEqual([0, false, true, false]);
    const y = g.me.y;
    run(g, 2);
    expect(g.me.y).toBeLessThan(y);
  });
  it('적을 모두 떨어뜨리면 파도를 거쳐 완료된다', () => {
    const g = fresh();
    const ev = run(g, 40, () => g.shootDown(9));
    expect(ev.filter((e) => e.t === 'wave').map((e) => (e.t === 'wave' ? e.count : 0))).toHaveLength(DUEL_WAVES.length);
    expect([g.done, g.kills, g.downed]).toEqual([true, DUEL_TOTAL, DUEL_TOTAL]);
  });
  it('시간을 버티면 남은 적이 물러나 완료된다', () => {
    const g = fresh();
    run(g, 0.6);
    g.wave = g.waves;
    g.time = DUEL.limit;
    g.step(0.1);
    expect([g.done, g.withdrawn, g.kills]).toEqual([true, true, 0]);
  });
  it('complete는 남은 적을 모두 내 격추로 센다', () => {
    const g = fresh();
    g.complete();
    expect([g.done, g.kills, g.shootDown()]).toEqual([true, DUEL_TOTAL, 0]);
  });
  it('무전은 상황에 맞게 고른다', () => {
    const g = fresh();
    run(g, 0.6);
    expect(duelScene(g, new Dialogue())?.id).toBe('c10-duel-start');
    g.me.hp = 20;
    expect(duelScene(g, new Dialogue())?.id).toBe('c10-duel-low');
    g.complete();
    expect(duelScene(g, new Dialogue())?.id).toBe('c10-duel-done');
  });
});
