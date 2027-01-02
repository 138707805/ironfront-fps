import { describe, expect, it } from 'vitest';
import { dropScene } from '../src/core/campaign10';
import { Dialogue } from '../src/core/dialogue';
import { Drop, DROP, LIGHTS, SKIRMISH, Skirmish, windAt, type DropEvent } from '../src/core/drop';
import { buildField } from '../src/core/fieldmap';
import { mulberry32 } from '../src/core/math';
import { idleInput, makeNav, Sim } from '../src/core/sim';

const field = buildField();
const nav = makeNav(field);
const fresh = (seed = 1): Drop => new Drop(mulberry32(seed));
const run = (d: Drop, sec: number, each: () => void = () => {}): DropEvent[] => {
  const out: DropEvent[] = [];
  for (let t = 0; t < sec && d.phase !== 'ground'; t += 1 / 30) {
    each();
    d.step(1 / 30);
    out.push(...d.events);
    d.events.length = 0;
  }
  return out;
};
/** 문밖으로 나와 낙하산이 다 펴진 상태 */
const hanging = (seed = 1): Drop => {
  const d = fresh(seed);
  d.jump(true);
  run(d, DROP.open + 1.5);
  return d;
};

describe('수송기', () => {
  it('문이 열리고, 초록 불이 켜진 뒤에만 뛸 수 있다', () => {
    const d = fresh();
    expect([d.phase, d.door, d.jump()]).toEqual(['plane', 0, false]);
    const ev = run(d, DROP.green - 0.5);
    expect(ev.map((e) => e.t)).toEqual(['door']);
    expect([d.door, d.jump()]).toEqual([1, false]);
    expect(run(d, 0.6).map((e) => e.t)).toEqual(['green']);
    expect([d.jump(), d.phase, d.jump()]).toEqual([true, 'fall', false]);
  });
  it('끝까지 망설이면 떠밀지 않고 기체와 함께 떨어진다', () => {
    const d = fresh();
    run(d, DROP.shove + 0.1);
    expect(d.phase).toBe('crash');
  });
  it('수송기는 동쪽으로 날아, 늦게 뛸수록 동쪽에서 떨어진다', () => {
    const d = fresh();
    run(d, 4);
    expect(d.x - DROP.plane.x).toBeCloseTo(DROP.plane.speed * 4, 0);
    expect([d.alt, d.z]).toEqual([DROP.alt, DROP.plane.z]);
  });
});

describe('낙하산', () => {
  it('잠깐 빠르게 떨어지다 낙하산이 펴지면 느려진다', () => {
    const d = fresh();
    d.jump(true);
    run(d, DROP.open - 0.1);
    const free = -d.vy;
    const ev = run(d, 2.5);
    expect(ev.some((e) => e.t === 'canopy')).toBe(true);
    expect(d.canopy).toBe(1);
    expect(free).toBeGreaterThan(DROP.sink * 1.8);
    expect(-d.vy).toBeCloseTo(DROP.sink, 0);
  });
  it('줄을 당긴 쪽으로 흐르고, 놓으면 바람의 속도가 된다', () => {
    const [e, w, n] = [hanging(), hanging(), hanging()];
    run(e, 5, () => e.steer(1, 0));
    run(w, 5, () => w.steer(-1, 0));
    run(n, 5, () => n.steer(0, 0));
    expect(e.x - n.x).toBeGreaterThan(15);
    expect(n.x - w.x).toBeGreaterThan(15);
    expect(n.vx).toBeCloseTo(n.wind.x, 0);
    expect(n.vz).toBeCloseTo(n.wind.z, 0);
  });
  it('조종은 바람을 이길 만큼 세고, 대각선이라고 더 빠르지 않다', () => {
    const top = DROP.pull / DROP.drag;
    for (let a = 0; a <= 250; a += 25) expect(Math.hypot(...Object.values(windAt(a, 1)))).toBeLessThan(top * 0.6);
    const d = hanging();
    run(d, 6, () => d.steer(1, 1));
    expect(Math.hypot(d.vx - d.wind.x, d.vz - d.wind.z)).toBeLessThan(top * 1.1);
  });
  it('바람은 높이마다 돌고, 땅 가까이서 약해진다', () => {
    const v = (a: number): number => Math.hypot(...Object.values(windAt(a, 0)));
    expect(v(200)).toBeGreaterThan(v(10) * 2);
    expect(windAt(200, 0)).not.toEqual(windAt(120, 0));
  });
  it('바람에 맡기면 멀리 떨어지고, 조종하면 원 안에 내린다', () => {
    const idle = fresh(2);
    run(idle, 90, () => idle.t >= DROP.shove - 0.1 && idle.jump());
    expect([idle.phase, idle.inside]).toEqual(['ground', false]);
    expect(idle.error).toBeGreaterThan(30);
    const d = fresh(2);
    run(d, 90, () => {
      if (d.phase === 'plane') d.jump();
      d.steer((DROP.zone.x - d.mark.x) * 0.1, (DROP.zone.z - d.mark.z) * 0.1);
    });
    expect([d.phase, d.inside]).toEqual(['ground', true]);
    expect(d.error).toBeLessThan(DROP.zone.r / 2);
  });
  it('착지 오차는 원 가운데까지의 거리이고, 원의 경계로 안팎을 가른다', () => {
    for (const [off, inside] of [[0, true], [DROP.zone.r - 0.1, true], [DROP.zone.r + 0.1, false]] as const) {
      const d = hanging();
      Object.assign(d, { x: DROP.zone.x + off, z: DROP.zone.z });
      d.land();
      expect(d.error).toBeCloseTo(off, 5);
      expect([d.inside, d.alt, d.phase]).toEqual([inside, 0, 'ground']);
      expect(d.events.find((e) => e.t === 'land')).toMatchObject({ inside });
    }
  });
  it('맵 밖으로 흘러가도 걸을 수 있는 땅에 내린다', () => {
    const d = hanging();
    Object.assign(d, { x: 400, z: -400 });
    d.land();
    expect([d.x, d.z]).toEqual([DROP.bounds.x, -DROP.bounds.z]);
  });
});

describe('서치라이트', () => {
  /** 첫 빛줄기를 늘 나에게 맞춘다 */
  const catchMe = (d: Drop) => (): void => {
    const l = d.lights[0]!;
    l.dir = { x: d.x - l.x, y: d.alt - l.y, z: d.z - l.z };
  };
  it('셋이 하늘을 훑고, 빛 속에 있으면 노출이 오른다', () => {
    const d = hanging();
    const was = d.lights.map((l) => l.dir.x);
    d.expose = 0;
    run(d, 1, catchMe(d));
    expect(d.expose).toBeCloseTo(DROP.lit, 1);
    expect(d.lights).toHaveLength(LIGHTS.length);
    expect(d.lights.some((l, i) => l.dir.x !== was[i])).toBe(true);
  });
  it('오래 드러나면 예광탄이 노리고 다치지만, 공중에서 쓰러지지는 않는다', () => {
    const d = hanging();
    d.alt = 400;
    const ev = run(d, 30, catchMe(d));
    expect(ev.some((e) => e.t === 'lit')).toBe(true);
    expect(ev.filter((e) => e.t === 'tracer').length).toBeGreaterThan(30);
    expect(ev.some((e) => e.t === 'tracer' && e.near)).toBe(true);
    expect(d.hp).toBe(DROP.floor);
  });
  it('빛에서 벗어나면 다시 어둠에 숨는다', () => {
    const d = hanging();
    d.expose = 0.9;
    run(d, 4, () => d.lights.forEach((l) => (l.dir = { x: 0, y: -1, z: 0 })));
    expect(d.expose).toBeLessThan(0.1);
  });
});

describe('지상 합류 교전', () => {
  const land = (hp = 80): { m: Skirmish; s: Sim; go: (sec: number) => void } => {
    const m = new Skirmish();
    const s = new Sim(field, nav, 3, false, undefined, 0, m);
    m.begin(s, { x: DROP.zone.x, z: DROP.zone.z }, hp);
    const go = (sec: number): void => {
      for (let t = 0; t < sec; t += 1 / 30) s.step(1 / 30, idleInput());
    };
    return { m, s, go };
  };
  it('착지한 자리에 서고, 분대가 둘레에 모이고, 적 소대는 마을에 있다', () => {
    const { m, s } = land();
    expect(Math.hypot(s.player.x - DROP.zone.x, s.player.z - DROP.zone.z)).toBeLessThan(2);
    expect(s.player.hp).toBe(80);
    const mates = s.soldiers.filter((q) => q.brain && q.team === 'ally');
    for (const q of mates) expect(Math.hypot(q.x - s.player.x, q.z - s.player.z)).toBeLessThan(10);
    const foes = s.soldiers.filter((q) => q.team === 'enemy' && q.alive);
    expect([mates.length, foes.length, m.foesLeft(s)]).toEqual([6, SKIRMISH.foes, SKIRMISH.foes]);
    for (const q of foes) expect(q.x).toBeGreaterThan(28);
    expect(s.live.map((p) => p.id)).toEqual(['C']);
  });
  it('내리기 전에는 적이 없고 승패도 나지 않는다', () => {
    const m = new Skirmish();
    const s = new Sim(field, nav, 3, false, undefined, 0, m);
    for (let i = 0; i < 60; i++) s.step(1 / 30, idleInput());
    expect([m.done, s.winner, m.foesLeft(s)]).toEqual([false, null, SKIRMISH.foes]);
  });
  it('소대를 모두 쓰러뜨리면 이기고, 되살아나지 않는다', () => {
    const { m, s, go } = land();
    m.complete(s);
    go(0.1);
    expect([m.done, s.winner]).toEqual([true, null]);
    go(SKIRMISH.outro);
    expect([s.winner, m.foesLeft(s)]).toEqual(['ally', 0]);
  });
  it('마을 C를 점령해도 이긴다', () => {
    const { m, s, go } = land();
    s.frozen = true;
    Object.assign(s.points[2]!, { owner: 'ally', value: 1 });
    go(0.1);
    expect(m.done).toBe(true);
  });
  it('세 번 쓰러지면 집결지를 잃는다', () => {
    const { s, go } = land();
    s.player.deaths = SKIRMISH.lives;
    go(0.1);
    expect(s.winner).toBe('enemy');
  });
});

it('무전은 문, 초록 불, 강하, 착지 순서로 이어진다', () => {
  const d = fresh();
  const at = (won = false): string | undefined => dropScene({ time: d.time, drop: d, won }, new Dialogue())?.id;
  expect(at()).toBeUndefined();
  run(d, 2);
  expect(at()).toBe('c10-drop-door');
  run(d, DROP.green);
  expect(at()).toBe('c10-drop-go');
  d.jump();
  run(d, 4);
  d.expose = 0.9;
  expect(at()).toBe('c10-drop-lit');
  d.land();
  expect([at(), at(true)]).toEqual(['c10-drop-ground', 'c10-drop-done']);
});
