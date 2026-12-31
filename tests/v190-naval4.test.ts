import { describe, expect, it } from 'vitest';
import { mulberry32 } from '../src/core/math';
import { COUNT, CROWN, LANCE, Last, LAST_PHASES, LURE, NEST, pathOf, REENTRY, RIPOSTE, SLBM, SPEAR, type LastEvent } from '../src/core/naval4';
import { flat, yawOf } from '../src/core/navalop';

const DT = 1 / 30;
const make = (seed = 3): Last => new Last(mulberry32(seed));
const run = (g: Last, sec: number, each?: () => void): LastEvent[] => {
  const out: LastEvent[] = [];
  for (let t = 0; t < sec; t += DT) {
    each?.();
    g.step(DT);
    out.push(...g.events.splice(0));
  }
  return out;
};
const kinds = (l: LastEvent[]): string[] => l.map((e) => e.t);
/** 되쏘지 않는 물속 */
const calm = (): Last => {
  const g = make();
  (g as unknown as { eelT: number }).eelT = 999;
  return g;
};
/** 탄 n발이 솟는 하늘 */
const sky = (n = 1): Last => {
  const g = make();
  for (let i = 0; i < 3 - n; i++) g.breakTube();
  g.jump('intercept');
  g.events = [];
  return g;
};
const follow = (g: Last): void => {
  const p = g.prey && g.lead(g.prey);
  if (!p) return;
  const e = g.shield;
  g.point(Math.atan2(e.x - p.x, e.z - p.z), Math.atan2(p.y - e.y, flat(p, e)));
};

describe('해전 제4막: 카운트다운', () => {
  it('국면은 저지 → 수면 돌파 → 요격 → 재진입 → 끝이다', () => expect(LAST_PHASES).toEqual(['count', 'breach', 'intercept', 'reentry', 'clear']));
  it('실제 시간대로 1초에 1씩 줄고, 초마다 알린다', () => {
    const g = calm();
    const ev = run(g, 5);
    expect(g.left).toBeCloseTo(COUNT.sec - 5, 0);
    expect(ev.filter((e) => e.t === 'tick').length).toBeGreaterThanOrEqual(4);
  });
  it('30초와 10초에 급해진다', () => {
    const g = calm();
    g.left = COUNT.half + 0.1;
    expect(kinds(run(g, 0.3))).toContain('half');
    g.left = COUNT.ten + 0.1;
    expect(kinds(run(g, 0.3))).toContain('ten');
  });
  it('0이 되면 남은 발사관 수만큼 솟는다', () => {
    const g = calm();
    g.breakTube();
    g.left = 0.05;
    run(g, 0.2);
    expect(g.phase).toBe('breach');
    expect(g.risers).toHaveLength(2);
    run(g, SLBM.breach + 0.1);
    expect(g.phase).toBe('intercept');
  });
  it('가만히 두면 탄두가 떨어져 진다', () => {
    const g = make();
    const ev = run(g, 160);
    expect(g.failed).toBe('impact');
    expect(ev.at(-1)).toEqual({ t: 'fail', why: 'impact' });
  });
  it('모르는 국면으로는 건너뛰지 않는다', () => expect(make().jump('x')).toBe(false));
});

describe('해전 제4막: 물속의 저지', () => {
  it('이끈 어뢰가 닿으면 발사관 하나가 부서진다', () => {
    const g = calm();
    g.fire();
    const ev = run(g, 24, () => {
      g.boss.decoyT = 99;
      g.aim.yaw = yawOf(g.me, g.boss);
    });
    expect(ev.find((e) => e.t === 'tube')).toMatchObject({ left: 2 });
    expect(g.tubesLeft).toBe(2);
  });
  it('어뢰는 보는 쪽으로 휜다', () => {
    const g = calm();
    g.fire();
    run(g, 5, () => (g.aim.yaw = 0.9));
    expect(g.led!.x).toBeLessThan(-30);
  });
  it('셋을 다 부수면 그 자리에서 끝난다', () => {
    const g = make();
    g.breakTube();
    g.breakTube();
    expect(g.over).toBe(false);
    g.breakTube();
    expect([g.phase, g.over, g.failed]).toEqual(['clear', true, null]);
    expect(kinds(g.events)).toEqual(expect.arrayContaining(['prevented', 'done']));
  });
  it('이미 부서진 발사관은 다시 세지 않는다', () => {
    const g = make();
    for (let i = 0; i < 3; i++) g.breakTube();
    expect(g.breakTube()).toBe(false);
    expect(g.tally.tubes).toBe(3);
  });
  it('맞은 곳에서 가까운 발사관부터 부서진다', () => {
    const g = make();
    g.breakTube(g.tube(2));
    expect(g.boss.tubes).toEqual([true, true, false]);
    g.breakTube(g.tube(2));
    expect(g.boss.tubes).toEqual([true, false, false]);
  });
  it('발사관 셋은 선체를 따라 늘어선다', () => {
    const g = make();
    expect(flat(g.tube(0), g.tube(1))).toBeCloseTo(CROWN.gap, 5);
    expect(flat(g.tube(0), g.tube(2))).toBeCloseTo(CROWN.gap * 2, 5);
  });
  it('어뢰가 다가오면 적이 기만기를 뿌린다', () => {
    const g = calm();
    g.fire();
    const ev = run(g, 16, () => (g.aim.yaw = yawOf(g.me, g.boss)));
    expect(kinds(ev)).toContain('chaffed');
  });
  it('이끌지 않는 어뢰는 기만기에 속는다', () => {
    const g = calm();
    g.fire();
    g.fish[0]!.wired = false;
    Object.assign(g.fish[0]!, { x: g.boss.x - 300, z: g.boss.z + 10, yaw: -Math.PI / 2 });
    g.chaff.push({ x: g.boss.x - 120, y: -60, z: g.boss.z, t: 0 });
    const ev = run(g, 9);
    expect(kinds(ev)).toContain('boom');
    expect(g.tubesLeft).toBe(3);
  });
  it('새로 쏘면 앞의 어뢰는 선을 놓는다', () => {
    const g = calm();
    g.fire();
    expect(g.fire()).toBe(false);
    run(g, LANCE.reload + 0.1);
    g.fire();
    expect(g.fish.map((f) => f.wired)).toEqual([false, true]);
    expect(g.led).toBe(g.fish[1]);
  });
  it('어뢰를 다 쓰면 알린다', () => {
    const g = calm();
    g.torps = 0;
    expect(g.fire()).toBe(false);
    expect(g.events.at(-1)).toEqual({ t: 'dry', what: 'torp' });
  });
  it('하늘에서는 어뢰를, 물속에서는 요격 미사일을 쏘지 못한다', () => {
    expect(make().intercept()).toBe(false);
    expect(sky().fire()).toBe(false);
    expect(sky().decoy()).toBe(false);
  });
  it('전략잠수함에 너무 바짝 붙지 않는다', () => {
    const g = calm();
    run(g, 60, () => {
      g.me.yaw = yawOf(g.me, g.boss);
      g.steer(0, 1);
    });
    expect(flat(g.me, g.boss)).toBeGreaterThan(235);
  });
});

describe('해전 제4막: 적 어뢰', () => {
  it('적도 어뢰를 되쏜다', () => {
    const g = make();
    const ev = run(g, RIPOSTE.first + 0.2);
    expect(kinds(ev)).toContain('hostile');
    expect(g.eels).toHaveLength(1);
  });
  it('맞으면 내구가 깎인다', () => {
    const g = make();
    run(g, 45);
    expect(g.hp).toBeLessThanOrEqual(100 - RIPOSTE.damage);
  });
  it('기만기를 던지면 빗나간다', () => {
    const g = make();
    let done = false;
    const ev = run(g, 34, () => {
      if (!done && g.eels.some((e) => flat(e, g.me) < 300)) done = g.decoy();
    });
    expect(kinds(ev)).toContain('lured');
    expect(g.hp).toBe(100);
  });
  it('기만기를 다 쓰면 알린다', () => {
    const g = make();
    g.luresLeft = 0;
    expect(g.decoy()).toBe(false);
    expect(g.events.at(-1)).toEqual({ t: 'dry', what: 'lure' });
  });
  it('기만기는 잇달아 던지지 못한다', () => {
    const g = calm();
    g.decoy();
    expect(g.decoy()).toBe(false);
    run(g, LURE.reload + 0.1);
    expect(g.decoy()).toBe(true);
  });
  it('내구가 바닥나면 선체로 진다', () => {
    const g = make();
    g.damage(100);
    run(g, 0.1);
    expect(g.failed).toBe('hull');
  });
  it('배는 속도와 키로 움직인다', () => {
    const g = calm();
    g.steer(1, 1);
    run(g, 6);
    expect(g.me.v).toBeCloseTo(NEST.fast, 1);
    expect(g.me.yaw).toBeLessThan(-1);
  });
});

describe('해전 제4막: 떠오르는 탄', () => {
  const at = { x: 0, z: -SLBM.from };
  it('솟기 전에는 물 밑에 있다', () => expect(pathOf(-1, 1, at).y).toBeLessThan(0));
  it('시간이 갈수록 높아지고 빨라진다', () => {
    const y = [1, 4, 8, 12, 18].map((t) => pathOf(t, 1, at).y);
    for (let i = 1; i < y.length; i++) expect(y[i]!).toBeGreaterThan(y[i - 1]!);
    expect(y[2]! - y[1]!).toBeGreaterThan(y[1]! - y[0]!);
  });
  it('처음에는 곧게, 나중에는 옆으로 눕는다', () => {
    expect(Math.abs(pathOf(2, 1, at).x)).toBeLessThan(1);
    expect(pathOf(12, 1, at).x).toBeGreaterThan(300);
    expect(pathOf(12, -1, at).x).toBeLessThan(-300);
  });
  it('길은 끊기지 않는다', () => {
    for (let t = 0.1; t < SLBM.out; t += 0.1) {
      const [a, b] = [pathOf(t, 1, at), pathOf(t + 0.1, 1, at)];
      expect(Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z)).toBeLessThan(80);
    }
  });
  it('차례로 솟는다', () => {
    const g = sky(3);
    const ev = run(g, 3);
    expect(ev.filter((e) => e.t === 'surface')).toHaveLength(1);
    expect(kinds(run(g, SLBM.gap))).toContain('surface');
  });
  it('추진이 끝나면 분리되어 중간 단계로 간다', () => {
    const g = sky();
    const ev = run(g, SLBM.boost + 1.6);
    expect(kinds(ev)).toContain('stage');
    expect(g.risers[0]!.state).toBe('mid');
  });
  it('놓치면 재진입하고, 잠시 뒤 진다', () => {
    const g = sky();
    const ev = run(g, SLBM.out + 1.6);
    expect(kinds(ev)).toContain('leak');
    expect(g.phase).toBe('reentry');
    expect(g.failed).toBeNull();
    run(g, REENTRY + 0.1);
    expect(g.failed).toBe('impact');
  });
});

describe('해전 제4막: 요격', () => {
  it('남은 탄보다 요격 미사일이 여유 있게 있다', () => {
    expect(sky(1).spearsLeft).toBe(1 + SPEAR.spare);
    expect(sky(3).spearsLeft).toBe(3 + SPEAR.spare);
  });
  it('앞질러 겨눌 점에 조준선을 얹으면 제원이 찬다', () => {
    const g = sky();
    run(g, 1.5);
    run(g, SPEAR.fill + 0.1, () => follow(g));
    expect(g.track.k).toBeGreaterThan(0.95);
    run(g, 1, () => g.point(2, 0));
    expect(g.track.k).toBeLessThan(0.6);
  });
  it('앞지른 점은 지금 자리보다 앞(위)에 있다', () => {
    const g = sky();
    run(g, 4);
    expect(g.lead(g.prey!)!.y).toBeGreaterThan(g.prey!.y + 50);
  });
  it('제원이 가득하면 추진 단계에서 떨어뜨린다', () => {
    const g = sky();
    run(g, 3.2, () => follow(g));
    expect(g.intercept()).toBe(true);
    const ev = run(g, 8, () => follow(g));
    expect(ev.find((e) => e.t === 'kill')).toMatchObject({ left: 0 });
    expect(g.phase).toBe('clear');
  });
  it('요격 미사일은 짐작한 시간에 만난다', () => {
    const g = sky();
    run(g, 3.2, () => follow(g));
    g.intercept();
    const eta = g.spears[0]!.eta;
    const t = g.time;
    run(g, eta - 0.1);
    expect(g.spears).toHaveLength(1);
    const ev = run(g, 0.3);
    expect(kinds(ev)).toContain('kill');
    expect(g.time - t).toBeGreaterThan(eta - 0.2);
  });
  it('제원이 모자란 채로 쏘면 빗나간다', () => {
    const g = sky();
    run(g, 2);
    Object.assign(g.track, { id: g.prey!.id, k: 0.4 });
    expect(g.intercept()).toBe(true);
    const ev = run(g, 8);
    expect(kinds(ev)).toContain('missed');
    expect(g.risers[0]!.state).not.toBe('dead');
  });
  it('제원이 거의 없으면 쏘지 않고 알린다', () => {
    const g = sky();
    run(g, 2);
    expect(g.intercept()).toBe(false);
    expect(kinds(g.events)).toContain('early');
    expect(g.spearsLeft).toBe(1 + SPEAR.spare);
  });
  it('중간 단계에서는 같은 제원이라도 더 빗나간다', () => {
    const shoot = (t: number): number => {
      const g = sky();
      run(g, t + 1.2);
      Object.assign(g.track, { id: g.prey!.id, k: 0.75 });
      g.intercept();
      return g.spears[0]!.miss;
    };
    expect(shoot(12.5)).toBeGreaterThan(shoot(4) * 1.3);
    expect(shoot(4)).toBeLessThan(SPEAR.kill);
    expect(shoot(12.5)).toBeGreaterThan(SPEAR.kill);
  });
  it('요격 창을 넘기면 늦었다고 알린다', () => {
    const g = sky();
    run(g, SLBM.out - 0.5);
    Object.assign(g.track, { id: g.prey!.id, k: 1 });
    expect(g.intercept()).toBe(false);
    expect(kinds(g.events)).toContain('late');
  });
  it('탄이 없으면 알린다', () => {
    const g = sky();
    run(g, 2);
    g.spearsLeft = 0;
    expect(g.intercept()).toBe(false);
    expect(g.events.at(-1)).toEqual({ t: 'dry', what: 'spear' });
  });
  it('떨어뜨리면 다음 탄을 새로 좇는다', () => {
    const g = sky(2);
    run(g, 3.2, () => follow(g));
    const first = g.track.id;
    g.intercept();
    run(g, SLBM.gap, () => follow(g));
    expect(g.track.id).not.toBe(first);
    expect(g.flying).toHaveLength(1);
  });
  it('세 발이 다 솟아도 침착하면 모두 막는다', () => {
    for (const seed of [1, 2, 3]) {
      const g = make(seed);
      const r = mulberry32(seed);
      g.jump('intercept');
      let think = 0;
      run(g, 60, () => {
        if (g.over || (think -= DT) > 0) return;
        think = 0.25;
        follow(g);
        g.point(g.aim.yaw + (r() - 0.5) * 0.05, g.aim.pitch + (r() - 0.5) * 0.05);
        if (g.track.k > 0.85 && !g.spears.some((s) => s.target === g.prey?.id)) g.intercept();
      });
      expect(g.phase).toBe('clear');
      expect(g.record().killed).toBe(3);
    }
  });
  it('레이더에는 솟은 탄과 요격 미사일만 뜬다', () => {
    const g = sky(3);
    run(g, 2);
    expect(g.blips().map((b) => b.kind)).toEqual(['riser']);
    g.ready();
    g.intercept();
    expect(g.blips().map((b) => b.kind)).toEqual(['riser', 'spear']);
  });
  it('물속 소나에는 전략잠수함과 어뢰가 뜬다', () => {
    const g = make();
    g.fire();
    run(g, RIPOSTE.first + 0.2);
    expect(g.blips().map((b) => b.kind)).toEqual(expect.arrayContaining(['boss', 'eel', 'torp']));
  });
  it('기록에 부순 발사관과 떨어뜨린 탄이 남는다', () => {
    const g = make();
    g.breakTube();
    expect(g.record()).toMatchObject({ tubes: 1, killed: 0, hp: 100, left: COUNT.sec });
  });
});
