import { describe, expect, it } from 'vitest';
import { buildField } from '../src/core/fieldmap';
import { idleInput, makeNav, Sim } from '../src/core/sim';
import { cloudDensity, cloudRadius, concealAt, SMOKE, SMOKE_EFFECT, smokeCoverage, SmokeField, type Cloud } from '../src/core/smoke';
import type { Solid } from '../src/core/solids';
import { slotOfKey, WEAPON_ORDER } from '../src/core/weapons';

const cloud = (o: Partial<Cloud> = {}): Cloud => ({ id: 1, x: 0, y: 0, z: 0, r: SMOKE.radius, age: 5, life: SMOKE.life, ...o });
const P = (x: number, z = 0, y = 1.4): { x: number; y: number; z: number } => ({ x, y, z });
const run = (f: SmokeField, sec: number): string[] => {
  const out: string[] = [];
  for (let t = 0; t < sec - 1e-6; t += 1 / 30) out.push(...f.step(1 / 30).map((e) => e.t));
  return out;
};
const field = buildField();
const nav = makeNav(field);

describe('구름의 수명', () => {
  it('13~15초 머물고 반경 6~7m, 높이 4m쯤이다', () => {
    expect(SMOKE.life).toBeGreaterThanOrEqual(13);
    expect(SMOKE.life).toBeLessThanOrEqual(15);
    expect(SMOKE.radius).toBeGreaterThanOrEqual(6);
    expect(SMOKE.radius).toBeLessThanOrEqual(7);
    expect(SMOKE.height).toBe(4);
  });
  it('작게 터져 부풀고, 다 부푼 뒤에는 커지지 않는다', () => {
    const r = [0, 0.3, 0.8, SMOKE.rise, 9].map((age) => cloudRadius(cloud({ age })));
    expect(r[0]).toBeCloseTo(SMOKE.radius / 4);
    expect(r[1]).toBeGreaterThan(r[0]!);
    expect(r[2]).toBeGreaterThan(r[1]!);
    expect(r[3]).toBeCloseTo(SMOKE.radius);
    expect(r[4]).toBeCloseTo(SMOKE.radius);
  });
  it('금세 짙어지고 마지막 몇 초에 옅어져 사라진다', () => {
    expect(cloudDensity(cloud({ age: 0 }))).toBe(0);
    expect(cloudDensity(cloud({ age: 1 }))).toBe(1);
    expect(cloudDensity(cloud({ age: SMOKE.life - SMOKE.fade }))).toBe(1);
    const late = cloudDensity(cloud({ age: SMOKE.life - 1 }));
    expect(late).toBeGreaterThan(0);
    expect(late).toBeLessThan(0.5);
    expect(cloudDensity(cloud({ age: SMOKE.life }))).toBe(0);
  });
  it('수명이 다하면 목록에서 빠진다', () => {
    const f = new SmokeField();
    f.add(P(0), undefined, 2);
    run(f, 1.8);
    expect(f.clouds).toHaveLength(1);
    run(f, 0.4);
    expect(f.idle).toBe(true);
  });
  it('바람에 살짝 밀린다. 실내에서는 그대로 있다', () => {
    const f = new SmokeField();
    f.add(P(0, 0, 0));
    run(f, 5);
    expect(f.clouds[0]!.x).toBeCloseTo(f.wind.x * 5, 1);
    const still = new SmokeField();
    still.wind.x = still.wind.z = 0;
    still.add(P(3, 2, 0));
    run(still, 5);
    expect(still.clouds[0]).toMatchObject({ x: 3, z: 2 });
  });
  it('구름은 정해진 수만큼만 남고 오래된 것부터 걷힌다', () => {
    const f = new SmokeField();
    for (let i = 0; i < SMOKE.max + 2; i++) f.add(P(i * 20));
    expect(f.clouds).toHaveLength(SMOKE.max);
    expect(f.clouds[0]!.x).toBe(40);
  });
});

describe('투척과 기폭', () => {
  it('바닥에 닿고 약 1.2초 뒤에 터진다', () => {
    const f = new SmokeField();
    f.throw({ x: 0, y: 1.5, z: 0, vx: 8, vy: 3, vz: 0 });
    let t = 0;
    while (!f.cans[0]?.landed) t += 1 / 30, f.step(1 / 30);
    expect(f.idle).toBe(true);
    const ev = run(f, SMOKE.fuse - 0.1);
    expect(ev).not.toContain('pop');
    expect(run(f, 0.2)).toContain('pop');
    expect(f.clouds[0]!.x).toBeGreaterThan(4);
    expect(f.clouds[0]!.y).toBeLessThan(0.2);
  });
  it('벽에 부딪히면 튕겨 돌아온다', () => {
    const wall: Solid = { x0: 5, x1: 5.4, y0: 0, y1: 4, z0: -5, z1: 5, mat: 'concrete' };
    const f = new SmokeField([wall]);
    f.throw({ x: 0, y: 1.5, z: 0, vx: 14, vy: 2, vz: 0 });
    run(f, 3);
    expect(f.clouds[0]!.x).toBeLessThan(5);
  });
  it('pop은 가장 최근에 던진 통을 바로 터뜨리고, clear는 모두 걷는다', () => {
    const f = new SmokeField();
    expect(f.pop()).toBeNull();
    f.throw({ x: 1, y: 1, z: 0, vx: 0, vy: 0, vz: 0 });
    f.throw({ x: 9, y: 1, z: 0, vx: 0, vy: 0, vz: 0 });
    expect(f.pop()!.x).toBe(9);
    expect(f.cans).toHaveLength(1);
    f.clear();
    expect([f.cans.length, f.clouds.length]).toEqual([0, 0]);
  });
});

describe('시선 가림', () => {
  it('구름이 없거나 시선이 비켜 가면 0이다', () => {
    expect(smokeCoverage(P(-20), P(20), [])).toBe(0);
    expect(smokeCoverage(P(-20, 12), P(20, 12), [cloud()])).toBe(0);
    expect(smokeCoverage(P(-20), P(-8), [cloud()])).toBe(0);
  });
  it('구름 한가운데를 지나면 다 가리고, 가장자리는 덜 가린다', () => {
    expect(smokeCoverage(P(-20), P(20), [cloud()])).toBe(1);
    const edge = smokeCoverage(P(-20, 6.3), P(20, 6.3), [cloud()]);
    expect(edge).toBeGreaterThan(0);
    expect(edge).toBeLessThan(1);
  });
  it('방향을 뒤집어도 같고, 머리 위 높은 시선은 가리지 않는다', () => {
    const [a, b] = [P(-12, 2), P(9, 5)];
    expect(smokeCoverage(a, b, [cloud()])).toBeCloseTo(smokeCoverage(b, a, [cloud()]), 6);
    expect(smokeCoverage(P(-20, 0, 9), P(20, 0, 9), [cloud()])).toBe(0);
  });
  it('갓 터졌거나 옅어지는 구름은 덜 가린다', () => {
    const at = (age: number): number => smokeCoverage(P(-20, 4), P(20, 4), [cloud({ age })]);
    expect(at(0.15)).toBeLessThan(at(5));
    expect(at(SMOKE.life - 0.7)).toBeLessThan(at(5));
  });
  it('은폐도는 가운데에서 1, 밖에서 0이다', () => {
    expect(concealAt(P(0), [cloud()])).toBe(1);
    expect(concealAt(P(5.6), [cloud()])).toBeGreaterThan(0);
    expect(concealAt(P(5.6), [cloud()])).toBeLessThan(1);
    expect(concealAt(P(8), [cloud()])).toBe(0);
    expect(concealAt(P(0), [])).toBe(0);
  });
  it('벽 너머로는 연기가 새지 않는다', () => {
    const wall: Solid = { x0: 2, x1: 2.3, y0: 0, y1: 4, z0: -9, z1: 9, mat: 'concrete' };
    const [open, shut] = [new SmokeField(), new SmokeField([wall])];
    for (const f of [open, shut]) {
      f.add(P(0, 0, 0));
      run(f, 3);
    }
    expect(open.conceal(P(4))).toBeGreaterThan(0.5);
    expect(shut.conceal(P(4))).toBe(0);
    expect(shut.coverage(P(3.4, -4), P(3.4, 4))).toBe(0);
    expect(shut.conceal(P(-3))).toBeGreaterThan(0.5);
  });
});

describe('적의 시야와 명중률', () => {
  it('다 가리면 시야 15%, 명중 25%만 남고 연기 속이면 시야가 더 준다', () => {
    const f = new SmokeField();
    f.clouds.push(cloud());
    expect(f.sight(P(-20), P(20))).toBeCloseTo(1 - SMOKE_EFFECT.sight);
    expect(f.aim(P(-20), P(20))).toBeCloseTo(1 - SMOKE_EFFECT.aim);
    expect(f.sight(P(-20), P(0))).toBeLessThan(f.sight(P(-20), P(20)));
  });
  it('구름이 없으면 배율은 정확히 1이다', () => {
    const f = new SmokeField();
    expect([f.sight(P(0), P(9)), f.aim(P(0), P(9)), f.coverage(P(0), P(9)), f.conceal(P(0))]).toEqual([1, 1, 0, 0]);
  });
  it('구름을 한 번도 쓰지 않은 전투는 연막 규칙이 없던 때와 똑같이 흐른다', () => {
    // 걷힌 구름만 있던 판과 아예 없던 판의 결과가 한 자리도 다르지 않다
    const play = (touch: boolean): string => {
      const s = new Sim(field, nav, 7);
      if (touch) {
        s.smoke.add({ x: 70, y: 0, z: 50 });
        s.smoke.clear();
      }
      for (let i = 0; i < 30 * 20; i++) s.step(1 / 30, idleInput());
      return JSON.stringify(s.soldiers.map((q) => [q.x, q.z, q.hp, q.alive, q.loadout.slot.mag]));
    };
    expect(play(true)).toBe(play(false));
  });
  it('짙은 구름이 사이에 끼면 적이 플레이어를 덜 맞힌다', () => {
    const hurt = (smoke: boolean): number => {
      let sum = 0;
      for (let seed = 1; seed <= 6; seed++) {
        const s = new Sim(field, nav, seed);
        const foe = s.soldiers.find((q) => q.brain && q.team === 'enemy')!;
        for (const q of s.soldiers) if (q.brain && q !== foe) Object.assign(q, { alive: false, respawnT: Infinity });
        Object.assign(s.player, { x: -20, z: 0, spawnAt: -99 });
        for (let i = 0; i < 30 * 5; i++) {
          Object.assign(foe, { x: 4, z: 0, yaw: Math.PI / 2, spawnAt: -99 });
          if (smoke && s.smoke.idle) s.smoke.add({ x: -8, y: 0, z: 0 });
          const hp = s.player.hp;
          s.step(1 / 30, idleInput());
          sum += Math.max(0, hp - s.player.hp);
          s.player.hp = 100;
        }
      }
      return sum;
    };
    const [clear, veiled] = [hurt(false), hurt(true)];
    expect(clear).toBeGreaterThan(20);
    expect(veiled).toBeLessThan(clear * 0.5);
  });
});

describe('플레이어의 연막탄', () => {
  const fresh = (): Sim => new Sim(field, nav, 3);
  const press = (s: Sim, n = 1): void => {
    for (let i = 0; i < n; i++) s.step(1 / 30, { ...idleInput(), smoke: true });
  };
  it('5번 키는 무기 슬롯이 아니고, 무기는 여전히 네 자루다', () => {
    expect(slotOfKey('Digit5')).toBe(-1);
    expect(WEAPON_ORDER).toHaveLength(4);
  });
  it('2~3개를 들고 시작하고, 던지면 하나 줄며 1초 안에는 또 던지지 못한다', () => {
    const s = fresh();
    expect(SMOKE.count).toBeGreaterThanOrEqual(2);
    expect(SMOKE.count).toBeLessThanOrEqual(3);
    press(s, 10);
    expect(s.smokeCount).toBe(SMOKE.count - 1);
    expect(s.smoke.cans).toHaveLength(1);
    press(s, 30);
    expect(s.smokeCount).toBe(SMOKE.count - 2);
  });
  it('수류탄 수는 그대로이고, 다 쓰면 나가지 않는다', () => {
    const s = fresh();
    const { grenadeCount } = s;
    press(s, 30 * 5);
    expect(s.smokeCount).toBe(0);
    expect(s.grenadeCount).toBe(grenadeCount);
    expect(s.throwSmoke()).toBe(false);
  });
  it('던진 자리에 구름이 피고 사건으로 알린다', () => {
    const s = fresh();
    press(s);
    for (let i = 0; i < 30 * 4; i++) s.step(1 / 30, idleInput());
    expect(s.smoke.clouds).toHaveLength(1);
    expect(s.events.filter((e) => e.t === 'smoke').map((e) => e.t === 'smoke' && e.pop)).toEqual([false, true]);
  });
  it('연기 속에 서면 은폐로 읽히고, 걷히면 원래대로 돌아온다', () => {
    const s = fresh();
    s.smoke.add({ x: s.player.x, y: 0, z: s.player.z });
    for (let i = 0; i < 60; i++) s.step(1 / 30, idleInput());
    const v = s.smokeView({ x: s.player.x + 25, y: 1.6, z: s.player.z });
    expect(v.conceal).toBeGreaterThan(0.9);
    expect(v.sight).toBeLessThan(0.3);
    expect(v.aim).toBeLessThan(0.5);
    s.smoke.clear();
    expect(s.smokeView()).toEqual({ conceal: 0, sight: 1, aim: 1 });
  });
});
