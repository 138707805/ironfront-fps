import { describe, expect, it } from 'vitest';
import { Artillery, HOW } from '../src/core/artillery';
import { mulberry32 } from '../src/core/math';
import { MissileRaid, RACK } from '../src/core/missile';
import { AIR, BASE, closest, EASY, EYE, type Strike, type StrikeEvent } from '../src/core/strike';
import { SWARM, SwarmRaid } from '../src/core/swarm';
import { AUTO, SwarmAuto } from '../src/core/swarmauto';
import { statRows } from '../src/ui/special';

const DT = 1 / 30;
const make = {
  포격: (n: number): Strike => new Artillery(mulberry32(n), EASY),
  미사일: (n: number): Strike => new MissileRaid(mulberry32(n), EASY),
  편대: (n: number): Strike => new SwarmAuto(mulberry32(n)),
} as const;
type Kind = keyof typeof make;
const KINDS = Object.keys(make) as Kind[];
const aimAt = (s: Strike): void => {
  const g = s.field.goals.find((q) => q.alive);
  if (g) s.aim = { x: g.x, y: 0, z: g.z };
};
/** 남은 첫 표적을 겨누고 쏠 수 있을 때마다 쏜다 */
function play(s: Strike, max = 240, each: () => void = () => {}): StrikeEvent[] {
  const log: StrikeEvent[] = [];
  for (let t = 0; t < max && !s.over; t += DT) {
    aimAt(s);
    s.fire();
    each();
    s.step(DT);
    log.push(...s.field.events.splice(0));
  }
  return log;
}
/** 쏘지 않고 시간만 보낸다 */
function wait(s: Strike, sec: number): StrikeEvent[] {
  const log: StrikeEvent[] = [];
  for (let t = 0; t < sec; t += DT) {
    s.step(DT);
    log.push(...s.field.events.splice(0));
  }
  return log;
}

describe('겨누고 쏘기만 하면 이기는 공습', () => {
  it.each(KINDS)('%s: 서른 판 가운데 여덟에 일곱은 이긴다', (k) => {
    let won = 0;
    for (let n = 1; n <= 30; n++) {
      const s = make[k](n);
      play(s);
      if (s.done) won++;
    }
    expect(won).toBeGreaterThanOrEqual(26);
  });
  it.each(KINDS)('%s: 일부는 요격당하고 일부는 명중한다', (k) => {
    let [down, hit, fired] = [0, 0, 0];
    for (let n = 1; n <= 20; n++) {
      const s = make[k](n);
      play(s);
      down += s.counter.intercepted;
      hit += s.counter.hits;
      fired += s.counter.fired;
    }
    expect(down).toBeGreaterThan(fired * 0.04);
    expect(hit).toBeGreaterThan(fired * 0.25);
    expect(down + hit).toBeLessThanOrEqual(fired);
  });
  it.each(KINDS)('%s: 요격은 땅이 아닌 공중에서 일어난다', (k) => {
    const at: number[] = [];
    for (let n = 1; n <= 8; n++) for (const e of play(make[k](n))) if (e.t === 'burst' && e.hit) at.push(e.at.y);
    expect(at.length).toBeGreaterThan(3);
    expect(at.filter((y) => y > 3).length).toBeGreaterThan(at.length * 0.8);
  });
  it.each(KINDS)('%s: 적 요격탄이 떠올라 우리 탄을 쫓는다', (k) => {
    const s = make[k](3);
    let near = Infinity;
    const log = play(s, 60, () => {
      for (const m of s.field.sams) near = Math.min(near, m.y);
    });
    expect(log.some((e) => e.t === 'sam')).toBe(true);
    expect(s.field.samsFired).toBeGreaterThan(0);
    expect(near).toBeLessThan(Infinity);
  });
  it.each(KINDS)('%s: 같은 씨앗이면 같은 판이다', (k) => {
    const once = (): object => {
      const s = make[k](9);
      play(s);
      return { ...s.counter, time: s.time };
    };
    expect(once()).toEqual(once());
  });
  it.each(KINDS)('%s: 바로 끝내기가 통한다', (k) => {
    const s = make[k](2);
    expect(s.complete()).toBe(true);
    expect([s.done, s.field.cleared, s.complete(), s.fire()]).toEqual([true, true, false, false]);
  });
});

describe('실시간 집계', () => {
  it.each(KINDS)('%s: 0에서 시작해 쏘는 즉시 오른다', (k) => {
    const s = make[k](1);
    expect(s.counter).toEqual({ fired: 0, intercepted: 0, hits: 0, downed: 0 });
    aimAt(s);
    s.fire();
    s.step(DT);
    expect(s.counter.fired).toBeGreaterThan(0);
  });
  it.each(KINDS)('%s: 요격 이벤트와 숫자가 맞는다', (k) => {
    const s = make[k](5);
    const log = play(s);
    expect(log.filter((e) => e.t === 'down')).toHaveLength(s.counter.intercepted);
    expect(s.counter.downed).toBe(s.counter.intercepted);
  });
  it.each(KINDS)('%s: 묶음의 요약을 더하면 전체와 맞는다', (k) => {
    const s = make[k](6);
    const log = [...play(s), ...wait(s, 12)];
    const salvos = log.flatMap((e) => (e.t === 'salvo' ? [e.salvo] : []));
    expect(salvos.length).toBeGreaterThan(0);
    for (const v of salvos) {
      expect(v.left).toBe(0);
      expect(v.hits + v.downed).toBeLessThanOrEqual(v.size);
      expect(v.name.length).toBeGreaterThan(1);
    }
    expect(salvos.reduce((n, v) => n + v.hits, 0)).toBeLessThanOrEqual(s.counter.hits);
    expect(s.summary).toEqual(salvos.at(-1));
  });
  it('결과 카드에 발사·명중·요격 합계가 적힌다', () => {
    const rows = statRows({ fired: 24, hits: 11, intercepted: 7, destroyed: 4, total: 4 });
    for (const t of ['<dt>발사</dt><dd>24</dd>', '<dt>명중</dt><dd>11</dd>', '<dt>요격당함</dt><dd>7</dd>', '<dd>4/4</dd>']) expect(rows).toContain(t);
  });
});

describe('자율 편대', () => {
  const swarm = (n = 1): SwarmAuto => new SwarmAuto(mulberry32(n));
  it('한 번에 여섯 대가 한꺼번에 떠나고 스물네 대를 네 편대로 쓴다', () => {
    const s = swarm();
    const sizes: number[] = [];
    while (s.left) {
      aimAt(s);
      const before = s.left;
      if (s.fire()) sizes.push(before - s.left);
      s.step(DT);
      if (s.over) break;
    }
    expect(AUTO.wing).toBeGreaterThanOrEqual(6);
    expect(AUTO.wing).toBeLessThanOrEqual(8);
    expect(sizes).toEqual([6, 6, 6, 6]);
    expect(s.counter.fired).toBe(SWARM.count);
  });
  it('편대 사이에는 잠깐의 뜸이 있다', () => {
    const s = swarm();
    expect([s.fire(), s.fire()]).toEqual([true, false]);
    wait(s, AUTO.gap + 0.1);
    expect(s.fire()).toBe(true);
  });
  it('떠난 뒤에는 조종할 수 없다', () => {
    const s = swarm();
    expect('steer' in s).toBe(false);
    expect([s.act(), s.alt()]).toEqual([false, false]);
  });
  it('겨눈 표적으로 스스로 간다. 조준점을 옮겨도 따라오지 않는다', () => {
    const s = swarm(4);
    const radar = s.field.goals.find((g) => g.id === 'radar')!;
    s.aim = { x: radar.x, y: 0, z: radar.z };
    s.fire();
    s.aim = { x: -200, y: 0, z: -300 };
    wait(s, 1);
    expect(s.drones.length).toBeGreaterThan(0);
    for (const d of s.drones) expect(d.goal?.id).toBe('radar');
  });
  it('표적에서 먼 곳을 겨누면 그 자리로 간다', () => {
    const s = swarm();
    s.aim = { x: 0, y: 0, z: -200 };
    s.fire();
    expect(s.drones.every((d) => d.goal === null && d.to.z === -200)).toBe(true);
    expect(s.drones[0]!.salvo.name).toBe('조준점');
    expect(wait(s, 12).filter((e) => e.t === 'impact').length).toBeGreaterThan(3);
  });
  it('맡은 표적이 먼저 무너지면 가장 가까운 남은 표적으로 돌린다', () => {
    const s = swarm(2);
    aimAt(s);
    s.fire();
    const first = s.drones[0]!.goal!;
    first.alive = false;
    s.step(DT);
    for (const d of s.drones) {
      expect(d.goal!.alive).toBe(true);
      expect(d.goal!.id).not.toBe(first.id);
    }
  });
  it('떠난 뒤 낮게 깔려 파고든다', () => {
    const s = swarm(3);
    aimAt(s);
    s.fire();
    wait(s, 4.2);
    expect(s.drones.length).toBeGreaterThan(0);
    for (const d of s.drones) expect(d.y).toBeLessThan(26);
  });
  it('이륙 자리는 고지의 양옆 뒤다', () => {
    const s = swarm();
    s.fire();
    expect(s.drones.every((d) => d.z > EYE.z && Math.abs(d.x) > 20)).toBe(true);
    expect(new Set(s.drones.map((d) => Math.sign(d.x))).size).toBe(2);
  });
  it('뭉쳐 날면 방공망에 더 드러난다', () => {
    const seen = (spread: number): number => {
      const s = swarm(1);
      s.fire();
      s.drones.forEach((d, i) => Object.assign(d, { x: i * spread, y: 14, z: -100 }));
      s.step(DT);
      return s.drones[0]!.seen;
    };
    expect(seen(3)).toBeGreaterThan(seen(60));
  });
  it('방공망에 가까워지면 경보가 울린다', () => {
    const s = swarm();
    aimAt(s);
    s.fire();
    expect(s.field.siren).toBe(false);
    wait(s, 5);
    expect(s.field.siren).toBe(true);
  });
  it('다 쓰고도 표적이 남으면 진다', () => {
    const s = swarm(1);
    for (let i = 0; i < 4; i++) {
      s.aim = { x: 0, y: 0, z: -150 };
      s.fire();
      wait(s, 2);
    }
    wait(s, 20);
    expect([s.left, s.failed, s.done]).toEqual([0, true, false]);
  });
});

describe('쉬운 포격과 미사일', () => {
  it('발사 한 번이 곧 집중 사격이다', () => {
    const s = new Artillery(mulberry32(1), EASY);
    expect(s.volleys).toBe(HOW.easy.volleys);
    aimAt(s);
    expect(s.fire()).toBe(true);
    expect(s.phase).toBe('volley');
    wait(s, HOW.volley * HOW.gap + 0.5);
    expect(s.counter.fired).toBe(HOW.volley);
  });
  it('첫 묶음이 떨어지면 오차가 저절로 고쳐진다', () => {
    const s = new Artillery(mulberry32(2), EASY);
    expect(Math.hypot(s.bias.right, s.bias.over)).toBeLessThan(12);
    aimAt(s);
    s.fire();
    wait(s, HOW.flight + 0.5);
    expect(s.bias).toEqual({ right: 0, over: 0 });
  });
  it('쉬움을 넘기지 않으면 예전 포격 그대로다', () => {
    const s = new Artillery(mulberry32(2));
    expect(s.volleys).toBe(HOW.volleys);
    s.fire();
    expect(s.phase).toBe('flight');
    expect(s.shells[0]!.probe).toBe(true);
    wait(s, 5);
    expect(s.shells.every((q) => !q.lockable)).toBe(true);
  });
  it('미사일은 쏠 때 겨눈 자리로 간다', () => {
    const s = new MissileRaid(mulberry32(3), EASY);
    const g = s.field.goals[0]!;
    s.aim = { x: g.x, y: 0, z: g.z };
    s.fire();
    s.aim = { x: -300, y: 0, z: -100 };
    wait(s, 1);
    expect(s.missiles[0]!.to).toMatchObject({ x: g.x, z: g.z });
  });
  it('쉬운 공습은 미사일을 여섯 발 더 싣는다', () => {
    expect(new MissileRaid(mulberry32(1), EASY).left).toBe(RACK.length + 6);
    expect(new MissileRaid(mulberry32(1)).left).toBe(RACK.length);
  });
  it('쉬운 방공망의 확률은 모두 원래보다 낮다', () => {
    expect(EASY.gun).toBeLessThan(1);
    expect(EASY.sure).toBeLessThan(1);
    expect(AUTO.easy.gun).toBeLessThan(1);
    expect(EASY.reload).toBeGreaterThanOrEqual(1);
  });
  it('예전 편대 규칙의 수치는 그대로다', () => {
    expect(SWARM).toMatchObject({ count: 24, wing: 4, speed: 36, dash: 64, blast: 9, damage: 60 });
    expect(AIR.gun.hit).toBe(0.07);
    expect(new SwarmRaid(mulberry32(1)).left).toBe(24);
  });
  it('가장 가까운 남은 표적을 고른다', () => {
    const s = new SwarmAuto(mulberry32(1));
    const [a, b] = s.field.goals;
    expect(closest(s.field.goals, a!)?.id).toBe(a!.id);
    a!.alive = false;
    expect(closest(s.field.goals, a!)?.id).not.toBe(a!.id);
    expect(closest([b!], BASE)?.id).toBe(b!.id);
    expect(closest([], BASE)).toBeNull();
  });
});
