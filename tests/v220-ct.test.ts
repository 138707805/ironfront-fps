import { describe, expect, it } from 'vitest';
import { CqbMission } from '../src/core/cqb';
import { buildDepot, DEPOT_PLAN } from '../src/core/depotmap';
import { FLASH } from '../src/core/flash';
import { idleInput, makeNav, Sim, type Soldier } from '../src/core/sim';
import { SMOKE } from '../src/core/smoke';
import { CT_KEYS, NVG_KEY, RAID_KEYS } from '../src/input';
// @ts-expect-error node의 형식 정의는 이 저장소에 없다. 파일을 읽는 데만 쓴다.
import { readFileSync } from 'node:fs';

const read = (p: string): string => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8') as string;
const map = buildDepot();
const nav = makeNav(map);
const DT = 1 / 30;
const room = () => {
  const m = new CqbMission(undefined, DEPOT_PLAN);
  const s = new Sim(map, nav, 5, false, undefined, 0, m);
  m.setup(s);
  s.player.spawnAt = -99;
  const run = (sec: number, each?: () => void): void => {
    for (let t = 0; t < sec - 1e-6; t += DT) {
      s.step(DT, { ...idleInput(), yaw: s.player.yaw, pitch: s.player.pitch });
      each?.();
      s.events.length = 0;
    }
  };
  return { m, s, run };
};
const foe = (s: Sim): Soldier => s.soldiers.find((q) => q.team === 'enemy' && q.alive)!;

describe('빠른 투척의 글쇠', () => {
  it.each([['섬광', CT_KEYS.flash, 'KeyT'], ['연막', CT_KEYS.smoke, 'KeyY']] as const)('%s은 %s에 걸렸다', (_n, got, want) => expect(got).toBe(want));
  it('투시경의 글쇠와 겹치지 않는다', () => expect(new Set([NVG_KEY, CT_KEYS.flash, CT_KEYS.smoke]).size).toBe(3));
  it('산악의 도구끼리도 겹치지 않는다', () => expect(new Set(Object.values(RAID_KEYS)).size).toBe(Object.keys(RAID_KEYS).length));
});

describe('섬광탄', () => {
  it('들고 간 만큼 던지고, 다 쓰면 던지지 못한다', () => {
    const { s, run } = room();
    const n = s.flashCount;
    expect(n).toBeGreaterThan(0);
    // 시작한 마당은 보급이 되는 자리라 건물 안에서 센다
    Object.assign(s.player, { x: -36, y: 0, z: 0, hp: 1e6 });
    for (let i = 0; i < n; i++) {
      expect(s.throwFlash()).toBe(true);
      run(s.cooldownOf('flash') + 0.1);
    }
    expect([s.flashCount, s.throwFlash()]).toEqual([0, false]);
  });
  it('연달아 던지지는 못한다', () => {
    const { s } = room();
    expect([s.throwFlash(), s.throwFlash()]).toEqual([true, false]);
  });
  it('터진 자리의 적은 눈이 멀었다가 되돌아온다', () => {
    const { s, run } = room();
    const e = foe(s);
    Object.assign(s.player, { x: e.x - 3, y: e.y, z: e.z, yaw: -Math.PI / 2, pitch: -0.9 });
    expect(s.flash.blindAt(s.eye(e))).toBe(0);
    s.throwFlash();
    let peak = 0;
    let sight = 1;
    let aim = 1;
    run(3, () => {
      const eye = s.eye(e);
      peak = Math.max(peak, s.flash.blindAt(eye));
      sight = Math.min(sight, s.flash.sightMult(eye));
      aim = Math.min(aim, s.flash.aimMult(eye));
    });
    expect(peak).toBeGreaterThan(0.6);
    expect(sight).toBeLessThan(0.6);
    expect(aim).toBeLessThan(0.6);
    run(FLASH.fade + 8);
    expect(s.flash.blindAt(s.eye(e))).toBe(0);
  });
  it('벽 뒤에는 닿지 않는다', () => {
    const { s, run } = room();
    // 마당에서 던지면 닫힌 문 안의 적은 멀쩡하다
    s.throwFlash();
    let worst = 0;
    run(4, () => {
      for (const e of s.soldiers) if (e.team === 'enemy' && e.x > -39) worst = Math.max(worst, s.flash.blindAt(s.eye(e)));
    });
    expect(worst).toBe(0);
  });
});

describe('연막탄', () => {
  it('들고 간 만큼 던진다', () => {
    const { s } = room();
    const n = s.smokeCount;
    expect(s.throwSmoke()).toBe(true);
    expect(s.smokeCount).toBe(n - 1);
    expect(s.throwSmoke()).toBe(false);
  });
  it('피어오르면 연기 너머의 눈이 짧아지고 조준이 흩어진다', () => {
    const { s, run } = room();
    Object.assign(s.player, { yaw: -Math.PI / 2, pitch: -0.5 });
    s.throwSmoke();
    let at: { x: number; y: number; z: number } | null = null;
    run(5, () => {
      const c = s.smoke.clouds[0];
      if (c) at = { x: c.x, y: c.y, z: c.z };
    });
    expect(at).not.toBeNull();
    const a = { x: at!.x - 7, y: at!.y + 1.5, z: at!.z };
    const b = { x: at!.x + 7, y: at!.y + 1.5, z: at!.z };
    expect(s.smoke.sight(a, b)).toBeLessThan(0.6);
    expect(s.smoke.aim(a, b)).toBeLessThan(0.8);
    expect(s.smoke.sight({ ...a, z: a.z + 30 }, { ...b, z: b.z + 30 })).toBe(1);
  });
  it('한 번 던지고 다시 던지기까지 말미가 있다', () => expect(SMOKE.cooldown).toBeGreaterThan(0));
});

describe('배선', () => {
  const ct = read('src/missions/ct.ts');
  it.each(['sim.throwFlash()', 'sim.throwSmoke()', 'CT_KEYS[k]', 'this.nvgUi.cans(game.sim)', 'throws: {'])('대테러 작전이 %s를 쓴다', (s) => expect(ct).toContain(s));
  it('투시경과 정전은 그대로다', () => {
    expect(ct).toContain('taps.has(NVG_KEY)');
    expect(ct).toContain('world.power(true)');
    expect(ct).toContain('delete document.body.dataset.ct');
  });
});
