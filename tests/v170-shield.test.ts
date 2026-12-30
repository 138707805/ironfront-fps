import { describe, expect, it } from 'vitest';
import { arc } from '../src/core/artillery';
import { DEF, Defense, WAVES, type DefenseEvent } from '../src/core/defense';
import { gap } from '../src/core/flight';
import { mulberry32 } from '../src/core/math';
import { predict, Shield, SHIELD, type Falling } from '../src/core/shield';

const DT = 1 / 30;
const FLIGHT = 6.6;
const APEX = 260;
const G = (8 * APEX) / FLIGHT ** 2;
/** 규칙과 같은 포물선 위의 포탄 하나 */
function shell(id: number, to: { x: number; z: number }, t: number, from = { x: 0, z: -900 }): Falling {
  const at = (s: number) => arc({ x: from.x, y: 0, z: from.z }, { x: to.x, y: 0, z: to.z }, APEX, Math.min(1, s / FLIGHT));
  const [p, q] = [at(t), at(t + 1e-4)];
  return { id, ...p, vx: (q.x - p.x) / 1e-4, vy: (q.y - p.y) / 1e-4, vz: (q.z - p.z) / 1e-4 };
}
/** 포탄들을 날려 보내며 방어 체계만 돌린다 */
function fly(s: Shield, tos: { x: number; z: number }[], sec: number, each: (t: number) => void = () => {}) {
  const dead = new Set<number>();
  const log: Shield['events'] = [];
  for (let t = 0; t < sec; t += DT) {
    each(t);
    s.step(DT, tos.flatMap((to, i) => (t < FLIGHT && !dead.has(i) ? [shell(i, to, t)] : [])));
    for (const e of s.events.splice(0)) {
      log.push(e);
      if (e.t === 'kill') dead.add(e.id);
    }
  }
  return { log, dead };
}
function run(d: Defense, until: () => boolean, max = 60, each: () => void = () => {}): DefenseEvent[] {
  const log: DefenseEvent[] = [];
  for (let t = 0; t < max && !until(); t += DT) {
    each();
    d.step(DT);
    log.push(...d.events.splice(0));
  }
  return log;
}

describe('낙탄 예상', () => {
  it.each([[0, 0], [12, -4], [-30, 8], [40, 20]])('(%i, %i)에 떨어질 포탄의 자리를 오차 2m 안으로 내다본다', (x, z) => {
    for (const t of [1, 2.5, 4, 5.5]) {
      const p = predict(shell(1, { x, z }, t), G);
      expect(Math.hypot(p.x - x, p.z - z)).toBeLessThan(2);
      expect(p.eta).toBeCloseTo(FLIGHT - t, 1);
      expect(p.dist).toBeCloseTo(Math.hypot(p.x, p.z), 6);
    }
  });
  it('시간이 갈수록 남은 초가 준다', () => {
    const eta = [1, 2, 3, 4, 5].map((t) => predict(shell(1, { x: 5, z: 5 }, t), G).eta);
    expect(eta).toEqual([...eta].sort((a, b) => b - a));
  });
  it('레이더 거리 밖과 땅바닥의 포탄은 잡히지 않는다', () => {
    const s = new Shield(G);
    s.auto = false;
    s.step(DT, [{ id: 1, x: 0, y: 200, z: -SHIELD.radar.range - 1, vx: 0, vy: 0, vz: 100 }, { id: 2, x: 0, y: SHIELD.radar.floor - 1, z: -100, vx: 0, vy: -40, vz: 40 }]);
    expect(s.incoming).toEqual([]);
    expect(s.active).toBe(false);
  });
  it('급한 순서로 늘어선다', () => {
    const s = new Shield(G);
    s.auto = false;
    s.step(DT, [shell(1, { x: 0, z: 0 }, 2), shell(2, { x: 9, z: 0 }, 4.5), shell(3, { x: 4, z: 9 }, 3.2)]);
    expect(s.incoming.map((i) => i.id)).toEqual([2, 3, 1]);
    expect(s.active).toBe(true);
  });
});

describe('발사와 교전', () => {
  it('자동이면 스스로 쏘아 포탄을 공중에서 부순다', () => {
    const s = new Shield(G);
    const { log, dead } = fly(s, [{ x: 3, z: -2 }], 8);
    expect(log.map((e) => e.t)).toEqual(['fire', 'kill']);
    expect(log[0]).toMatchObject({ auto: true });
    expect(dead.has(0)).toBe(true);
    expect([s.fired, s.kills]).toEqual([1, 1]);
  });
  it('요격은 땅에서 떨어진 공중에서 일어난다', () => {
    const { log } = fly(new Shield(G), [{ x: -8, z: 4 }], 8);
    const kill = log.find((e) => e.t === 'kill')!;
    expect(kill.t === 'kill' && kill.at.y).toBeGreaterThan(20);
  });
  it('자동을 끄면 쏘지 않는다', () => {
    const s = new Shield(G);
    expect(s.toggle(false)).toBe(false);
    expect(fly(s, [{ x: 0, z: 0 }], 8).log).toEqual([]);
    expect(s.toggle()).toBe(true);
  });
  it('수동은 가장 급한 포탄으로 간다', () => {
    const s = new Shield(G);
    s.auto = false;
    s.step(DT, [shell(1, { x: 0, z: 0 }, 2), shell(2, { x: 9, z: 0 }, 4)]);
    expect(s.fire()).toBe(true);
    expect(s.up[0]!.target).toBe(2);
    expect(s.events).toEqual([{ t: 'fire', auto: false }]);
  });
  it('맡은 포탄에는 겹쳐 쏘지 않는다', () => {
    const s = new Shield(G);
    s.auto = false;
    const list = [shell(1, { x: 0, z: 0 }, 2), shell(2, { x: 9, z: 0 }, 4)];
    s.step(DT, list);
    s.fire();
    expect(s.next?.id).toBe(1);
  });
  it('너무 늦은 포탄은 넘긴다', () => {
    const s = new Shield(G);
    s.auto = false;
    s.step(DT, [shell(1, { x: 0, z: 0 }, FLIGHT - SHIELD.late + 0.2)]);
    expect(s.next).toBeNull();
    expect(s.fire()).toBe(false);
  });
  it('한꺼번에 떠 있는 수와 다시 쏘기까지의 시간에 끝이 있다', () => {
    const s = new Shield(G);
    s.auto = false;
    const list = [0, 1, 2, 3].map((i) => shell(i, { x: i * 6, z: 0 }, 2));
    s.step(DT, list);
    expect(s.fire()).toBe(true);
    expect(s.fire()).toBe(false);
    for (let t = 0; t < SHIELD.gap + 2 * DT; t += DT) s.step(DT, list);
    expect(s.fire()).toBe(true);
    for (let t = 0; t < SHIELD.gap + 2 * DT; t += DT) s.step(DT, list);
    expect(s.up).toHaveLength(SHIELD.tubes);
    expect(s.fire()).toBe(false);
  });
  it('쏜 만큼 줄고 시간이 지나야 하나씩 찬다', () => {
    const s = new Shield(G);
    s.auto = false;
    s.step(DT, [shell(1, { x: 0, z: 0 }, 3)]);
    s.fire();
    expect(s.ammo).toBe(SHIELD.max - 1);
    for (let t = 0; t < SHIELD.reload - 0.2; t += DT) s.step(DT, []);
    expect(s.ammo).toBe(SHIELD.max - 1);
    for (let t = 0; t < 0.4; t += DT) s.step(DT, []);
    expect(s.ammo).toBe(SHIELD.max);
  });
  it('바닥나면 못 쏜다', () => {
    const s = new Shield(G);
    s.ammo = 0;
    s.step(DT, [shell(1, { x: 0, z: 0 }, 3)]);
    expect([s.ready, s.fire(), s.fired]).toEqual([false, false, 0]);
  });
  it('쫓던 포탄이 사라지면 빗나간 것으로 끝난다', () => {
    const s = new Shield(G);
    s.auto = false;
    s.step(DT, [shell(1, { x: 0, z: 0 }, 3)]);
    s.fire();
    s.events.length = 0;
    s.step(DT, []);
    expect(s.up).toEqual([]);
    expect(s.events[0]!.t).toBe('miss');
  });
});

describe('방어전과의 연동', () => {
  it('기관포로는 포탄을 한 발도 떨어뜨리지 못한다', () => {
    for (const seed of [1, 2, 3]) {
      const d = new Defense(mulberry32(seed));
      d.shield.toggle(false);
      const log = run(d, () => d.wave === 2 || d.over, 60, () => {
        const f = d.focus;
        // 포탄 바로 앞을 겨눠 쉬지 않고 쏜다
        if (f) d.aim(Math.atan2(-(f.x + f.vx * 0.5), -(f.z + f.vz * 0.5)), Math.atan2(f.y, Math.hypot(f.x, f.z)));
        d.trigger = true;
      });
      // 과열로 잠기는 동안을 빼고도 수십 발은 나간다
      expect(d.shots).toBeGreaterThan(50);
      expect(log.filter((e) => e.t === 'down')).toEqual([]);
      expect(log.filter((e) => e.t === 'hit')).toEqual([]);
    }
  });
  it('포탄에는 예측 조준점이 없고 미사일과 드론에는 있다', () => {
    const lead = (no: 1 | 2 | 3): boolean => {
      const d = new Defense(mulberry32(4), no);
      let seen = false;
      run(d, () => seen || d.over, 20, () => (seen ||= d.foes.some((f) => d.lead(f))));
      return seen;
    };
    expect([lead(1), lead(2), lead(3)]).toEqual([false, true, true]);
  });
  it('요격탄은 포탄에 쓰이지 않는다', () => {
    const d = new Defense(mulberry32(5));
    run(d, () => d.foes.length > 1, 10);
    expect(d.intercept()).toBe(false);
    expect(d.sams).toBe(DEF.sam.count);
  });
  it('자동 철우산이 포탄 일부를 막지만 다 막지는 못한다', () => {
    for (const seed of [1, 2, 3, 4]) {
      const d = new Defense(mulberry32(seed));
      run(d, () => d.wave === 2 || d.over, 60, () => d.hide(true));
      expect(d.shield.kills).toBeGreaterThanOrEqual(4);
      expect(d.leaked).toBeGreaterThanOrEqual(4);
      expect(d.shield.kills + d.leaked).toBe(WAVES[0].kinds.length);
      expect(d.downed).toBe(d.shield.kills);
    }
  });
  it('철우산을 끄면 포탄이 모두 떨어지고 진지가 더 다친다', () => {
    const base = (auto: boolean): number => {
      const d = new Defense(mulberry32(6));
      d.shield.toggle(auto);
      run(d, () => d.wave === 2 || d.over, 60, () => d.hide(true));
      return d.base;
    };
    expect(base(true)).toBeGreaterThan(base(false));
  });
  it('수동 발사는 이벤트를 남기고 격추는 철우산의 몫으로 적힌다', () => {
    const d = new Defense(mulberry32(7));
    d.shield.toggle(false);
    d.hide(true);
    const log = run(d, () => d.wave === 2 || d.over, 60, () => void (d.shield.next && d.shield.next.eta < 4 && d.umbrella()));
    expect(log.some((e) => e.t === 'shield' && !e.auto)).toBe(true);
    const by = log.flatMap((e) => (e.t === 'down' ? [e.by] : []));
    expect(by.length).toBeGreaterThan(3);
    expect(new Set(by)).toEqual(new Set(['shield']));
  });
  it('급한 포탄을 골라 손으로 쏘면 아무것도 안 할 때보다 많이 막는다', () => {
    const kills = (hand: boolean): number => {
      let n = 0;
      for (const seed of [1, 2, 3, 4]) {
        const d = new Defense(mulberry32(seed));
        d.shield.toggle(false);
        d.hide(true);
        run(d, () => d.wave === 2 || d.over, 60, () => void (hand && d.shield.next && d.shield.next.eta < 4 && d.umbrella()));
        n += d.shield.kills;
      }
      return n;
    };
    expect(kills(false)).toBe(0);
    expect(kills(true)).toBeGreaterThan(8);
  });
  it('미사일과 드론은 레이더의 낙탄 예상에 끼지 않는다', () => {
    for (const no of [2, 3] as const) {
      const d = new Defense(mulberry32(8), no);
      run(d, () => d.foes.length > 2, 20);
      expect(d.shield.incoming).toEqual([]);
      expect(d.umbrella()).toBe(false);
    }
  });
  it('엄폐하면 못 막은 포탄의 피해가 크게 준다', () => {
    const hp = (cover: boolean): number => {
      const d = new Defense(mulberry32(9));
      d.shield.toggle(false);
      let low = DEF.hp as number;
      run(d, () => d.wave === 2 || d.over, 60, () => {
        d.hide(cover);
        low = Math.min(low, d.hp);
      });
      return low;
    };
    expect(hp(true)).toBeGreaterThan(hp(false) + 20);
  });
  it('clearWave는 철우산이 날아가는 중에도 모두 치운다', () => {
    const d = new Defense(mulberry32(10));
    run(d, () => d.shield.up.length > 0, 20);
    expect(d.clearWave()).toBe(true);
    expect(d.foes).toEqual([]);
    for (let i = 0; i < 60; i++) d.step(DT);
    expect(d.shield.up).toEqual([]);
  });
  it('같은 씨앗이면 같은 결과다', () => {
    const play = (): number[] => {
      const d = new Defense(mulberry32(11));
      run(d, () => d.wave === 2 || d.over, 60, () => d.hide(true));
      return [d.shield.fired, d.shield.kills, d.leaked, d.base];
    };
    expect(play()).toEqual(play());
  });
  it('발사관은 진지 곁에 있다', () => {
    expect(gap(SHIELD.at, { x: 0, y: 0, z: 0 })).toBeLessThan(12);
  });
});
