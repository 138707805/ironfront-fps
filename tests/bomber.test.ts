import { describe, expect, it } from 'vitest';
import { Bomber, BOMBER, BOMBER_TOTAL, BOMBER_WAVES, BOMB_RUN, MATES, SIGHT, type BomberEvent } from '../src/core/bomber';
import { bomberScene } from '../src/core/campaign10';
import { Dialogue } from '../src/core/dialogue';
import { angleOf, anglesTo, clockAt, flyRound, gap, len, turnToward } from '../src/core/flight';
import { mulberry32 } from '../src/core/math';

const fresh = (seed = 1): Bomber => new Bomber(mulberry32(seed));
const run = (b: Bomber, sec: number, each: () => void = () => {}): BomberEvent[] => {
  const out: BomberEvent[] = [];
  for (let t = 0; t < sec; t += 1 / 30) {
    each();
    b.step(1 / 30);
    out.push(...b.events);
    b.events.length = 0;
  }
  return out;
};
const count = (ev: BomberEvent[], t: BomberEvent['t']): number => ev.filter((e) => e.t === t).length;

describe('비행 계산', () => {
  it('방향은 정해진 각만큼만 돌고, 다 돌면 멈춘다', () => {
    const [a, b] = [{ x: 0, y: 0, z: -1 }, { x: 1, y: 0, z: 0 }];
    const c = turnToward(a, b, 0.3);
    expect(angleOf(a, c)).toBeCloseTo(0.3, 5);
    expect(len(c)).toBeCloseTo(1, 6);
    expect(angleOf(turnToward(a, b, 9), b)).toBeLessThan(1e-5);
    expect(angleOf(turnToward(a, { x: 0, y: 0, z: 1 }, 0.2), a)).toBeCloseTo(0.2, 5);
  });
  it('한 틱에 수십 m를 가는 탄도 지나친 표적을 맞힌다', () => {
    const p = { x: 0, y: 0, z: -15, vx: 0, vy: 0, vz: 0 };
    expect(flyRound({ x: 1, y: 0, z: 0, vx: 0, vy: 0, vz: -900, left: 1 }, 1 / 30, [p], () => 3)).toBe(p);
    expect(flyRound({ x: 6, y: 0, z: 0, vx: 0, vy: 0, vz: -900, left: 1 }, 1 / 30, [p], () => 3)).toBeNull();
  });
  it('방위를 시계로 읽는다: 앞은 열두 시, 오른쪽은 세 시, 뒤는 여섯 시', () => {
    expect([0, -Math.PI / 2, Math.PI, -Math.PI, Math.PI / 2, 0.52].map(clockAt)).toEqual([12, 3, 6, 6, 9, 11]);
  });
});

describe('터렛', () => {
  it('좌우로는 한 바퀴 돌고 상하는 막혀 있다', () => {
    const b = fresh();
    b.aim(3, 2);
    run(b, 1.5);
    expect(b.yaw).toBeCloseTo(3, 3);
    expect(b.pitch).toBeCloseTo(BOMBER.pitch[1], 3);
    b.aim(3, -2);
    run(b, 1);
    expect(b.pitch).toBeCloseTo(BOMBER.pitch[0], 3);
  });
  it('정해진 빠르기로 뒤따라 돌고, 가까운 쪽으로 돈다', () => {
    const b = fresh();
    b.aim(1.5, 0.2);
    run(b, 0.2);
    expect(b.yaw).toBeLessThan(BOMBER.slew * 0.24);
    b.yaw = 3;
    b.aim(-3, 0.2);
    b.step(1 / 30);
    expect(Math.abs(b.yaw)).toBeGreaterThan(3);
  });
  it('누르는 동안 정해진 빠르기로 쏘고 총열을 번갈아 쓴다', () => {
    const b = fresh();
    b.trigger = true;
    const shots = run(b, 1).filter((e) => e.t === 'shot');
    expect(Math.abs(shots.length - BOMBER.rate)).toBeLessThanOrEqual(1);
    expect(shots.map((e) => (e.t === 'shot' ? e.side : 0)).slice(0, 4)).toEqual([-1, 1, -1, 1]);
  });
  it('계속 쏘면 과열로 잠기고, 식어야 다시 나간다', () => {
    const b = fresh();
    b.trigger = true;
    const ev = run(b, 5);
    expect(count(ev, 'overheat')).toBe(1);
    expect([b.overheated, b.status, b.firing]).toEqual([true, '과열', false]);
    const was = b.shotsFired;
    run(b, 0.5);
    expect(b.shotsFired).toBe(was);
    expect(count(run(b, BOMBER.lock), 'cooled')).toBe(1);
    expect(b.shotsFired).toBeGreaterThan(was);
  });
  it('손을 떼면 과열이 식는다', () => {
    const b = fresh();
    b.trigger = true;
    run(b, 2);
    b.trigger = false;
    const h = b.heat;
    run(b, 0.5);
    expect(Math.abs(h - b.heat - BOMBER.cool * 0.5)).toBeLessThan(2);
    expect(b.status).toBe('식는 중');
    run(b, 4);
    expect([b.heat, b.status]).toEqual([0, '사격 가능']);
  });
});

describe('적 요격기', () => {
  it('여섯 파도, 모두 20~28기이고 뒤에서도 온다', () => {
    expect(BOMBER_WAVES).toHaveLength(6);
    expect(BOMBER_TOTAL).toBeGreaterThanOrEqual(20);
    expect(BOMBER_TOTAL).toBeLessThanOrEqual(28);
    const clocks = BOMBER_WAVES.flat().map((g) => clockAt(g.from));
    expect(clocks).toContain(12);
    expect(clocks).toContain(6);
  });
  it('편대를 향해 곧게 다가와 스쳐 지나간 뒤 돌아서 다시 덤빈다', () => {
    const b = fresh(2);
    b.formation = 1e9;
    run(b, 3);
    const p = b.alive[0]!;
    const d = len(p);
    run(b, 1);
    expect(len(p)).toBeLessThan(d - 60);
    const seen = new Set<string>();
    run(b, 30, () => seen.add(p.state));
    expect(seen).toEqual(new Set(['attack', 'break', 'turn']));
  });
  it('가까워지면 편대를 쏘아 내구도를 깎는다', () => {
    const b = fresh(3);
    const ev = run(b, 9);
    expect(count(ev, 'gun')).toBeGreaterThan(0);
    expect(b.formation).toBeLessThan(BOMBER.formation);
  });
  it('조준점은 적기가 나아갈 앞쪽이고, 거기를 쏘면 맞는다', () => {
    const b = fresh(5);
    run(b, 5);
    const p = b.focus!;
    const l = b.lead(p)!;
    expect(l.t).toBeGreaterThan(0);
    expect(gap(l, { x: p.x + p.vx * l.t, y: p.y + p.vy * l.t, z: p.z + p.vz * l.t })).toBeLessThan(1e-6);
    const hp = p.hp;
    b.trigger = true;
    run(b, 1.6, () => {
      const q = b.lead(p) ?? p;
      const a = anglesTo(BOMBER.eye, q);
      b.aim(a.yaw, a.pitch);
    });
    expect(p.hp).toBeLessThan(hp);
    expect(b.shotsHit).toBeGreaterThan(0);
  });
  it('내구도가 다하면 떨어지고, 격추로 한 번만 센다', () => {
    const b = fresh();
    run(b, 4);
    const p = b.alive[0]!;
    b.hurt(p, 1);
    expect(p.alive).toBe(true);
    b.hurt(p, 999);
    b.hurt(p, 999);
    expect([p.alive, p.state, b.kills]).toEqual([false, 'falling', 1]);
    const y = p.y;
    run(b, 3);
    expect(p.y).toBeLessThan(y - 60);
    run(b, 5);
    expect(p.state).toBe('gone');
  });
  it('초점은 조준선에 가장 가까운 적기, 위협은 다가오는 방향이다', () => {
    const b = fresh();
    run(b, 7);
    const p = b.alive.at(-1)!;
    const a = anglesTo(BOMBER.eye, p);
    Object.assign(b, { yaw: a.yaw, pitch: a.pitch });
    expect(b.focus).toBe(p);
    expect(b.threat).toBe(12);
  });
});

describe('편대와 승패', () => {
  it('편대가 0이면 실패하고 사격이 멈춘다', () => {
    const b = fresh();
    b.trigger = true;
    b.damageFormation(30);
    expect([b.formation, b.failed]).toEqual([70, false]);
    b.damageFormation(200);
    expect([b.formation, b.failed, b.trigger, b.firing]).toEqual([0, true, false, false]);
    b.damageFormation(10);
    expect(b.events.filter((e) => e.t === 'fail')).toHaveLength(1);
  });
  it('파도를 비우면 숨을 고르고 다음 파도가 온다', () => {
    const b = fresh();
    run(b, 3);
    expect([b.wave, b.shootDown(9)]).toEqual([1, 3]);
    expect(count(run(b, BOMBER.rest - 0.3), 'wave')).toBe(0);
    expect(run(b, 0.6).find((e) => e.t === 'wave')).toMatchObject({ no: 2, count: 4 });
  });
  it('네 번째 파도를 막으면 폭격 지점을 지나고 더 오래 쉰다', () => {
    const b = fresh();
    for (let i = 0; i < BOMB_RUN; i++) {
      b.shootDown(9);
      if (i < BOMB_RUN - 1) run(b, BOMBER.rest + 0.2);
    }
    // v0.30.0: 저절로 떨어지지 않는다. 투하 지점이 열리면 직접 누른다.
    expect([b.events.some((e) => e.t === 'approach'), b.bombed, b.drop()]).toEqual([true, false, false]);
    run(b, SIGHT.lead + 0.1);
    b.events.length = 0;
    expect(b.drop()).toBe(true);
    expect(b.events.some((e) => e.t === 'bombs')).toBe(true);
    expect(b.bombed).toBe(true);
    b.events.length = 0;
    expect(count(run(b, BOMBER.run - 0.5), 'wave')).toBe(0);
    expect(count(run(b, 1), 'wave')).toBe(1);
  });
  it('여섯 파도를 모두 막으면 완료다', () => {
    const b = fresh();
    const ev = run(b, 90, () => b.shootDown(9));
    expect([b.done, b.kills, b.wave, count(ev, 'done')]).toEqual([true, BOMBER_TOTAL, 6, 1]);
  });
  it('complete는 남은 파도까지 모두 격추로 센다', () => {
    const b = fresh();
    b.complete();
    expect([b.done, b.failed, b.kills]).toEqual([true, false, BOMBER_TOTAL]);
    expect(b.shootDown()).toBe(0);
  });
  it('가만히 있으면 편대를 잃는다', () => {
    const b = fresh();
    run(b, 200);
    expect(b.failed).toBe(true);
  });
  it('대공 포화는 편대 둘레에서 터지고, 겹쳐 나는 동료는 없다', () => {
    const b = fresh();
    b.formation = 1e9;
    for (const e of run(b, 20)) if (e.t === 'flak') expect(Math.hypot(e.at.x, e.at.z)).toBeGreaterThan(30);
    const all = [{ x: 0, y: 0, z: 0 }, ...MATES];
    all.forEach((p, i) => all.slice(i + 1).forEach((q) => expect(gap(p, q)).toBeGreaterThan(25)));
  });
  it('무전은 시작·피해·폭격·귀환을 차례로 고른다', () => {
    const b = fresh();
    expect(bomberScene(b, new Dialogue())).toBeNull();
    run(b, 3);
    expect(bomberScene(b, new Dialogue())?.id).toBe('c10-gun-start');
    b.formation = 70;
    expect(bomberScene(b, new Dialogue())?.id).toBe('c10-gun-hurt');
    b.formation = 20;
    expect(bomberScene(b, new Dialogue())?.id).toBe('c10-gun-low');
    b.complete();
    expect(bomberScene(b, new Dialogue())?.id).toBe('c10-gun-done');
  });
  it('같은 씨앗이면 같은 싸움이다', () => {
    const [a, b] = [fresh(8), fresh(8)];
    run(a, 12);
    run(b, 12);
    expect(a.raiders.map((p) => [p.x, p.y, p.state])).toEqual(b.raiders.map((p) => [p.x, p.y, p.state]));
  });
});
