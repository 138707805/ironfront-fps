import { describe, expect, it } from 'vitest';
import { mulberry32, wrapAngle } from '../src/core/math';
import { CELL, DEPTH, DETECT, GOAL, PATROLS, PLUNGE, PUPPET, RAIN, Route, ROUTE_PHASES, UNDER, WHALE, WIRE, type RouteEvent } from '../src/core/naval3';
import { ahead, flat, yawOf } from '../src/core/navalop';

const DT = 1 / 30;
const make = (seed = 3): Route => new Route(mulberry32(seed));
const run = (g: Route, sec: number, each?: () => void): RouteEvent[] => {
  const out: RouteEvent[] = [];
  for (let t = 0; t < sec; t += DT) {
    each?.();
    g.step(DT);
    out.push(...g.events.splice(0));
  }
  return out;
};
const kinds = (l: RouteEvent[]): string[] => l.map((e) => e.t);
/** 위에 아무도 없는 바다 */
const calm = (): Route => {
  const g = make();
  g.hunters = [];
  g.plane.t = 9999;
  return g;
};
/** 구축함 하나를 앞 d(m)에 세운 판 */
const near = (d: number): { g: Route; foe: Route['hunters'][number] } => {
  const g = calm();
  const foe = make().hunters[0]!;
  Object.assign(foe, { x: 0, z: -d, home: { x: 0, z: -d }, span: 0, pingT: 999, v: 0 });
  g.hunters = [foe];
  return { g, foe };
};

describe('해전 제3막: 흐름', () => {
  it('국면은 출발 → 초계선 → 만 → 확인 → 끝의 차례다', () => expect(ROUTE_PHASES).toEqual(['depart', 'picket', 'harbor', 'identify', 'clear']));
  it('남쪽에서 북쪽으로 나아가며 국면이 바뀐다', () => {
    const g = calm();
    g.steer(0, 1, 0);
    const ev = run(g, 40, () => (g.battery = 100));
    expect(g.phase).toBe('picket');
    expect(ev.some((e) => e.t === 'phase' && e.phase === 'picket')).toBe(true);
    g.me.z = -1210;
    run(g, 0.1);
    expect(g.phase).toBe('harbor');
  });
  it('가야 할 곳은 국면마다 앞으로 옮겨 간다', () => {
    const g = make();
    const at = ['depart', 'picket', 'harbor'].map((p) => {
      g.phase = p as Route['phase'];
      return g.goal.z;
    });
    expect(at[0]!).toBeGreaterThan(at[1]!);
    expect(at[1]!).toBeGreaterThan(at[2]!);
  });
  it('순찰 길은 가는 길을 막고 서 있다', () => {
    expect(PATROLS).toHaveLength(3);
    for (const [, x, z, span] of PATROLS) {
      expect(z).toBeGreaterThan(GOAL.z);
      expect(Math.abs(x)).toBeLessThan(span);
    }
  });
  it('모르는 국면으로는 건너뛰지 않는다', () => expect(make().jump('x')).toBe(false));
  it('건너뛰면 그 자리의 바다에서 이어진다', () => {
    const g = make();
    expect(g.jump('identify')).toBe(true);
    expect(flat(g.me, GOAL.boss)).toBeLessThan(GOAL.range);
  });
});

describe('해전 제3막: 깊이', () => {
  it('내려가고 올라온다', () => {
    const g = calm();
    g.steer(0, 0.3, -1);
    run(g, 4);
    expect(g.deep).toBeCloseTo(WHALE.start + WHALE.dive * 4, -0.5);
    g.steer(0, 0.3, 1);
    run(g, 4);
    expect(g.deep).toBeLessThan(WHALE.start + WHALE.dive * 4 - 20);
  });
  it('물 밖으로는 나가지 않고 바닥 밑으로도 가지 않는다', () => {
    const g = calm();
    g.steer(0, 0.3, 1);
    run(g, 30);
    expect(g.deep).toBe(WHALE.min);
    g.me.y = DEPTH.floor;
    g.steer(0, 0.3, -1);
    run(g, 0.1);
    expect(g.deep).toBeLessThan(DEPTH.floor);
  });
  it('약층을 지나면 위아래를 알린다', () => {
    const g = calm();
    g.me.y = DEPTH.layer - 3;
    g.steer(0, 0.3, -1);
    expect(run(g, 1).find((e) => e.t === 'layer')).toEqual({ t: 'layer', under: true });
    g.steer(0, 0.3, 1);
    expect(run(g, 1).find((e) => e.t === 'layer')).toEqual({ t: 'layer', under: false });
  });
  it('압괴 심도에 가까우면 선체가 삐걱거리지만 다치지는 않는다', () => {
    const g = calm();
    g.me.y = DEPTH.warn + 10;
    const ev = run(g, 6);
    expect(kinds(ev)).toContain('creak');
    expect(g.hp).toBe(100);
  });
  it('압괴 심도를 넘으면 깊을수록 빨리 찌그러진다', () => {
    const [a, b] = [calm(), calm()];
    a.me.y = DEPTH.crush + 10;
    b.me.y = DEPTH.crush + 30;
    run(a, 3);
    run(b, 3);
    expect(a.hp).toBeLessThan(100);
    expect(100 - b.hp).toBeGreaterThan((100 - a.hp) * 2.5);
  });
  it('오래 버티면 압괴로 진다', () => {
    const g = calm();
    run(g, 60, () => (g.me.y = DEPTH.crush + 25));
    expect(g.failed).toBe('crush');
  });
  it('눈금은 얕은 곳부터 충전 < 약층 < 경고 < 압괴 < 바닥이다', () => {
    const d = [DEPTH.snorkel, DEPTH.layer, DEPTH.warn, DEPTH.crush, DEPTH.floor];
    expect([...d].sort((a, b) => a - b)).toEqual(d);
  });
});

describe('해전 제3막: 전지와 소리', () => {
  it('빠를수록 전지를 많이 쓴다', () => {
    const [a, b] = [calm(), calm()];
    a.steer(0, 0.3, 0);
    b.steer(0, 1, 0);
    run(a, 20);
    run(b, 20);
    expect(100 - b.battery).toBeGreaterThan((100 - a.battery) * 3);
  });
  it('얕은 곳에서는 충전된다', () => {
    const g = calm();
    g.battery = 40;
    g.me.y = DEPTH.snorkel - 3;
    g.steer(0, 0.2, 0);
    run(g, 5);
    expect(g.battery).toBeGreaterThan(55);
  });
  it('전지가 바닥나면 멈춰 서고, 오래 두면 진다', () => {
    const g = calm();
    g.battery = 0.01;
    g.steer(0, 1, 0);
    run(g, 8);
    expect(g.me.v).toBeLessThanOrEqual(3.01);
    run(g, CELL.dead);
    expect(g.failed).toBe('power');
  });
  it('전지가 얼마 없으면 한 번 알린다', () => {
    const g = calm();
    g.battery = CELL.low + 0.05;
    expect(run(g, 3).filter((e) => e.t === 'battery')).toHaveLength(1);
  });
  it('느리면 조용하고 빠르면 시끄럽다', () => {
    const g = calm();
    g.steer(0, 0.3, 0);
    run(g, 6);
    const low = g.noise;
    expect(g.quiet).toBe(true);
    g.steer(0, 1, 0);
    run(g, 8);
    expect(g.noise).toBeGreaterThan(low * 3);
    expect(g.quiet).toBe(false);
  });
});

describe('해전 제3막: 발각', () => {
  it('시끄럽게 다가가면 게이지가 오른다', () => {
    const { g } = near(300);
    g.steer(0, 1, 0);
    run(g, 5);
    expect(g.detect).toBeGreaterThan(20);
  });
  it('같은 소리라도 약층 밑에서는 덜 들린다', () => {
    const [a, b] = [near(300), near(300)];
    b.g.me.y = DEPTH.layer + 20;
    for (const { g } of [a, b]) {
      g.me.v = 14;
      g.steer(0, 1, 0);
      run(g, 1.5);
    }
    expect(b.g.detect).toBeLessThan(a.g.detect * (UNDER + 0.2));
  });
  it('조용히 멀리 있으면 잦아든다', () => {
    const { g } = near(DETECT.range + 300);
    g.detect = 50;
    g.steer(0, 0.2, 0);
    run(g, 4);
    expect(g.detect).toBeCloseTo(50 - DETECT.cool * 4, 0);
  });
  it('능동 소나에 맞으면 껑충 뛴다', () => {
    const { g, foe } = near(200);
    foe.pingT = 0.05;
    g.steer(0, 0, 0);
    g.me.v = 0;
    const ev = run(g, 0.1);
    expect(kinds(ev)).toContain('ping');
    expect(g.detect).toBeGreaterThan(DETECT.ping * 0.6);
  });
  it('가득 차면 들키고 구축함이 쫓아와 폭뢰가 떨어진다', () => {
    const { g, foe } = near(400);
    g.me.v = 15;
    g.steer(0, 1, 0);
    g.detect = 99.9;
    const ev = run(g, 0.2);
    expect(kinds(ev)).toContain('caught');
    expect(foe.state).toBe('hunt');
    expect(g.charges).toHaveLength(RAIN.n);
    expect(g.detect).toBeLessThan(DETECT.left + 5);
    expect(g.peak).toBe(100);
  });
  it('가만히 있으면 폭뢰에 다친다', () => {
    const { g } = near(900);
    g.steer(0, 0, 0);
    g.me.v = 0;
    g.alarm();
    const ev = run(g, 14);
    expect(ev.filter((e) => e.t === 'blast')).toHaveLength(RAIN.n);
    expect(g.hp).toBeLessThan(75);
  });
  it('긴급 잠항으로 깊이를 바꾸면 훨씬 덜 다친다', () => {
    const [a, b] = [near(900), near(900)];
    for (const { g } of [a, b]) g.alarm();
    b.g.plunge();
    run(a.g, 14);
    run(b.g, 14);
    expect(b.g.hp).toBeGreaterThan(a.g.hp + 10);
  });
  it('초계기가 지나가며 청음 부표를 떨어뜨린다', () => {
    const g = calm();
    g.plane.t = 0.1;
    g.steer(0, 0.1, 0);
    const ev = run(g, 20);
    expect(kinds(ev)).toContain('plane');
    expect(ev.filter((e) => e.t === 'buoy')).toHaveLength(3);
    expect(g.blips().some((b) => b.kind === 'buoy')).toBe(true);
  });
  it('부표 곁에서 시끄러우면 들린다', () => {
    const g = calm();
    g.steer(0, 1, 0);
    g.me.v = 15;
    g.buoys.push({ x: 0, y: 0, z: -40, t: 0 });
    run(g, 2);
    expect(g.detect).toBeGreaterThan(5);
  });
  it('부표는 시간이 지나면 꺼진다', () => {
    const g = calm();
    g.buoys.push({ x: 0, y: 0, z: -40, t: 33.9 });
    run(g, 0.3);
    expect(g.buoys).toHaveLength(0);
  });
});

describe('해전 제3막: 긴급 잠항과 기만기', () => {
  it('긴급 잠항은 빠르게 가라앉고 전지를 쓴다', () => {
    const g = calm();
    expect(g.plunge()).toBe(true);
    expect(g.battery).toBe(100 - CELL.crash);
    run(g, 1);
    expect(g.noise).toBeGreaterThan(0.4);
    run(g, PLUNGE.sec - 1);
    expect(g.deep).toBeGreaterThan(WHALE.start + PLUNGE.speed * PLUNGE.sec * 0.95);
  });
  it('다시 쓰려면 기다려야 하고, 전지가 모자라면 못 한다', () => {
    const g = calm();
    g.plunge();
    expect(g.plunge()).toBe(false);
    run(g, PLUNGE.reload + 0.1);
    g.battery = CELL.crash - 1;
    expect(g.plunge()).toBe(false);
    expect(g.events.at(-1)).toEqual({ t: 'dry', what: 'battery' });
  });
  it('깊은 데서 쓰면 압괴 심도를 넘을 수 있다', () => {
    const g = calm();
    g.me.y = 200;
    g.plunge();
    run(g, PLUNGE.sec + 1);
    expect(g.deep).toBeGreaterThan(DEPTH.crush);
    expect(g.hp).toBeLessThan(100);
  });
  it('기만기는 게이지를 낮추고 쫓는 배를 돌려세운다', () => {
    const { g, foe } = near(300);
    foe.state = 'hunt';
    g.detect = 60;
    g.me.yaw = 1;
    expect(g.decoy()).toBe(true);
    expect(g.detect).toBe(60 - PUPPET.calm);
    expect(foe.datum).toEqual({ x: g.puppets[0]!.x, z: g.puppets[0]!.z });
  });
  it('기만기가 떠 있을 때 들키면 폭뢰는 기만기로 간다', () => {
    const { g } = near(900);
    g.steer(0, 1, 0);
    g.decoy();
    run(g, 8);
    g.alarm();
    for (const c of g.charges) expect(flat(c, g.puppets[0]!)).toBeLessThan(62);
  });
  it('기만기를 다 쓰면 알린다', () => {
    const g = calm();
    g.puppetsLeft = 0;
    expect(g.decoy()).toBe(false);
    expect(g.events.at(-1)).toEqual({ t: 'dry', what: 'puppet' });
  });
});

describe('해전 제3막: 유선 어뢰', () => {
  it('보는 쪽으로 휘어 간다', () => {
    const g = calm();
    g.steer(0, 0.2, 0);
    g.fire();
    g.aim.yaw = 0.7;
    run(g, 6);
    expect(g.led!.x).toBeLessThan(-40);
    g.aim.yaw = -0.7;
    run(g, 9);
    expect(g.led!.x).toBeGreaterThan(-10);
  });
  it('가까이 이끌면 스스로 물고 들어가 잡는다', () => {
    const { g, foe } = near(520);
    g.steer(0, 0.2, 0);
    g.fire();
    const ev = run(g, 18, () => (g.aim.yaw = yawOf(g.me, foe)));
    expect(kinds(ev)).toContain('kill');
    expect(foe.state).toBe('sunk');
    expect(g.active).toHaveLength(0);
  });
  it('너무 빨리 달리면 유도선이 끊긴다', () => {
    const g = calm();
    g.fire();
    g.steer(0, 1, 0);
    expect(kinds(run(g, 8))).toContain('cut');
    expect(g.led).toBeNull();
  });
  it('새로 쏘면 앞의 어뢰는 선을 놓는다', () => {
    const g = calm();
    g.steer(0, 0.2, 0);
    g.fire();
    expect(g.fire()).toBe(false);
    run(g, WIRE.reload + 0.1);
    g.fire();
    expect(g.fish.map((f) => f.wired)).toEqual([false, true]);
  });
  it('쏘면 소리가 난다', () => {
    const g = calm();
    g.steer(0, 0.2, 0);
    run(g, 3);
    const was = g.noise;
    g.fire();
    run(g, 0.1);
    expect(g.noise).toBeGreaterThan(was + 0.3);
  });
  it('다 쓰면 알린다', () => {
    const g = calm();
    g.torps = 0;
    expect(g.fire()).toBe(false);
    expect(g.events.at(-1)).toEqual({ t: 'dry', what: 'torp' });
  });
});

describe('해전 제3막: 확인', () => {
  const at = (): Route => {
    const g = calm();
    g.jump('identify');
    g.events = [];
    g.steer(0, 0.1, 0);
    return g;
  };
  it('뱃머리 앞에 두고 조용히 다가가면 정체를 확인한다', () => {
    const g = at();
    const ev = run(g, GOAL.sec + 0.5);
    expect(kinds(ev)).toContain('found');
    expect(g.phase).toBe('clear');
  });
  it('등을 돌리거나 시끄러우면 확인이 멈춘다', () => {
    const a = at();
    a.me.yaw = Math.PI;
    run(a, 2);
    expect(a.scan).toBe(0);
    const b = at();
    b.me.v = 15;
    b.steer(0, 1, 0);
    run(b, 1);
    expect(b.sighting).toBe(false);
  });
  it('조용히 깊게 가면 들키지 않고 끝까지 간다', () => {
    const g = make(1);
    let think = 0;
    run(g, 320, () => {
      if (g.over || (think -= DT) > 0) return;
      think = 0.4;
      g.steer(-wrapAngle(yawOf(g.me, g.goal) - g.me.yaw) * 2, flat(g.me, GOAL.boss) < 330 ? 0.2 : 0.4, g.me.y > 154 ? 1 : g.me.y < 146 ? -1 : 0);
      if (g.detect > 65) g.decoy();
      g.ready();
      if (!g.fish.length && g.active.some((h) => flat(h, g.me) < 500)) g.fire();
    });
    expect(g.phase).toBe('clear');
    expect(g.record().caught).toBe(0);
    expect(g.time).toBeGreaterThan(120);
    expect(g.time).toBeLessThan(260);
  });
  it('기록에 최고 발각과 남은 전지가 남는다', () => {
    const g = make();
    expect(g.record()).toMatchObject({ peak: 0, battery: 100, hp: 100, sunk: 0 });
  });
  it('소나 화면에는 가까운 것만 뜬다', () => {
    const { g } = near(500);
    expect(g.blips(900).map((b) => b.kind)).toEqual(['foe']);
    expect(g.blips(300)).toEqual([]);
    Object.assign(g.me, ahead(GOAL.boss, Math.PI, 300));
    expect(g.blips(900).map((b) => b.kind)).toContain('boss');
  });
});
