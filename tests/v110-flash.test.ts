import { describe, expect, it } from 'vitest';
import { AntitankMission, buildCrossroads } from '../src/core/antitank';
import { makeBrain } from '../src/core/ai';
import { buildBunker, CqbMission, NEST } from '../src/core/cqb';
import { FLASH, FLASH_EFFECT, FlashField } from '../src/core/flash';
import { yawTo } from '../src/core/math';
import { idleInput, makeNav, Sim, type Soldier } from '../src/core/sim';
import type { Solid } from '../src/core/solids';
import { of, place, quiet, run } from './helpers';

const O = { x: 0, y: 0, z: 0 };
const eye = (x: number, z = 0, y = 1.6): { x: number; y: number; z: number } => ({ x, y, z });
const wall: Solid = { x0: 3, y0: 0, z0: -5, x1: 3.3, y1: 3, z1: 5, mat: 'concrete' };

describe('섬광', () => {
  it('터진 적이 없으면 아무도 눈이 멀지 않는다', () => {
    const f = new FlashField();
    expect(f.idle).toBe(true);
    expect([f.blindAt(eye(0)), f.sightMult(eye(0)), f.aimMult(eye(0))]).toEqual([0, 1, 1]);
  });
  it('눈앞에서 터지면 시야와 명중률이 바닥까지 떨어진다', () => {
    const f = new FlashField();
    f.pop(O);
    expect(f.blindAt(eye(2))).toBe(1);
    expect(f.sightMult(eye(2))).toBeCloseTo(1 - FLASH_EFFECT.sight);
    expect(f.aimMult(eye(2))).toBeCloseTo(1 - FLASH_EFFECT.aim);
  });
  it('멀수록 약하고, 반경 밖에는 닿지 않는다', () => {
    const f = new FlashField();
    f.pop(O);
    const at = [4, 9, 12, 15].map((x) => f.blindAt(eye(x)));
    expect(at).toEqual([...at].sort((a, b) => b - a));
    expect(at[1]).toBeGreaterThan(at[2]!);
    expect(at[3]).toBeGreaterThan(0);
    expect(f.blindAt(eye(FLASH.radius + 0.1))).toBe(0);
  });
  it('시간이 갈수록 돌아오고, 3.4초가 지나면 다 낫는다', () => {
    const f = new FlashField();
    f.pop(O);
    f.step(1);
    expect(f.blindAt(eye(2))).toBe(1);
    f.step(1.6);
    const half = f.blindAt(eye(2));
    expect(half).toBeGreaterThan(0);
    expect(half).toBeLessThan(1);
    f.step(FLASH.blind - 2.6 + 0.01);
    expect(f.idle).toBe(true);
  });
  it('벽 뒤의 눈은 멀지 않고, 허리 높이 엄폐는 막지 못한다', () => {
    const behind = new FlashField([wall]);
    behind.pop(O);
    expect(behind.blindAt(eye(6))).toBe(0);
    const low = new FlashField([{ ...wall, y1: 1 }]);
    low.pop(O);
    expect(low.blindAt(eye(6))).toBeGreaterThan(0.9);
  });
  it('여러 발이 겹치면 가장 센 것만 듣고, 네 발까지만 남는다', () => {
    const f = new FlashField();
    for (let i = 0; i < 7; i++) f.pop({ x: i, y: 0, z: 0 });
    expect(f.flashes).toHaveLength(FLASH.max);
    expect(f.blindAt(eye(4))).toBe(1);
  });
  it('던진 섬광탄은 어딘가에 닿고 0.7초 뒤 한 번 터진다', () => {
    const f = new FlashField();
    f.throw({ x: 0, y: 1.6, z: 0, vx: 5, vy: 2, vz: 0 });
    const seen: string[] = [];
    let landed = 0;
    let popped = 0;
    for (let t = 0; t < 3; t += 1 / 60) {
      for (const e of f.step(1 / 60)) {
        seen.push(e.t);
        if (e.t === 'bounce' && !landed) landed = t;
        if (e.t === 'pop') popped = t;
      }
    }
    expect(seen.filter((t) => t === 'pop')).toHaveLength(1);
    expect(popped - landed).toBeGreaterThan(FLASH.fuse - 0.05);
    expect(popped - landed).toBeLessThan(FLASH.fuse + 0.05);
    expect(f.cans).toHaveLength(0);
  });
});

/** 서로 마주 본 플레이어와 적 한 명 */
const duel = (gap: number, seed = 1): { s: Sim; foe: Soldier } => {
  const s = quiet(seed);
  // 맵 한복판의 엄폐물에 가리지 않게 빈 전장을 쓴다
  s.solids.length = 0;
  const foe = s.soldiers.find((q) => q.team === 'enemy')!;
  place(s.player, 0, 0);
  s.player.hp = 1e6;
  place(foe, 0, -gap);
  foe.yaw = yawTo(0, 1);
  foe.brain = makeBrain(0.8);
  foe.brain.nadeT = 1e6;
  return { s, foe };
};

describe('눈이 먼 적', () => {
  it('막 터진 섬광 안의 적은 20m 앞의 플레이어도 알아보지 못한다', () => {
    const open = duel(20);
    run(open.s, 0.4);
    expect(open.foe.brain!.target).toBe(open.s.player);
    const blind = duel(20);
    blind.s.flash.pop({ x: 0, y: 0, z: -20 });
    run(blind.s, 0.4);
    expect(blind.foe.brain!.target).toBeNull();
  });
  it('눈이 돌아오면 다시 알아본다', () => {
    const { s, foe } = duel(20);
    foe.brain!.post = { x: 0, y: 0, z: -20, r: 3 };
    s.flash.pop({ x: 0, y: 0, z: -20 });
    let saw = -1;
    for (let t = 0; t < 6 && saw < 0; t += 1 / 60) {
      foe.yaw = yawTo(s.player.x - foe.x, s.player.z - foe.z);
      run(s, 1 / 60);
      if (foe.brain!.target) saw = t;
    }
    expect(saw).toBeGreaterThan(1.8);
    expect(saw).toBeLessThan(FLASH.blind + 0.5);
  });
  it('가까이 마주 서 있어도 눈이 먼 적은 훨씬 못 맞힌다', () => {
    const hits = (flash: boolean): number => {
      let n = 0;
      for (let seed = 1; seed <= 8; seed++) {
        const { s, foe } = duel(4.5, seed);
        for (let i = 0; i < 180; i++) {
          if (flash && i % 60 === 0) s.flash.pop({ x: foe.x, y: 0, z: foe.z });
          foe.loadout.refill();
          n += of(run(s, 1 / 60), 'hit').filter((e) => e.victim === s.player).length;
        }
      }
      return n;
    };
    const [clear, dazed] = [hits(false), hits(true)];
    expect(clear).toBeGreaterThan(20);
    expect(dazed).toBeLessThan(clear * 0.6);
  });
  it('아군의 눈은 멀지 않는다', () => {
    const s = quiet();
    s.solids.length = 0;
    const [ally, foe] = [s.soldiers.find((q) => q.brain && q.team === 'ally')!, s.soldiers.find((q) => q.team === 'enemy')!];
    place(ally, 0, 0);
    place(foe, 0, -20);
    ally.yaw = yawTo(0, -1);
    s.flash.pop(O);
    run(s, 0.4);
    expect(ally.brain!.target).toBe(foe);
  });
  it('flashView는 가장 가까운 적의 눈으로 재고, 적이 없으면 1이다', () => {
    const { s, foe } = duel(10);
    expect(s.flashView()).toEqual({ blind: 0, sight: 1, aim: 1 });
    s.flash.pop({ x: 0, y: 0, z: -10 });
    expect(s.flashView().sight).toBeCloseTo(1 - FLASH_EFFECT.sight);
    foe.alive = false;
    expect(s.flashView()).toEqual({ blind: 0, sight: 1, aim: 1 });
  });
});

describe('차량과 기관총', () => {
  it('차량도 눈이 멀면 플레이어를 놓친다', () => {
    const map = buildCrossroads();
    const m = new AntitankMission();
    const s = new Sim(map, makeNav(map), 5, false, undefined, 0, m);
    m.aimZone(s, 'side');
    const step = (): void => s.step(1 / 30, { ...idleInput(), yaw: s.player.yaw, pitch: s.player.pitch });
    step();
    const v = m.nearest(s)!;
    expect(v.sees).toBe(true);
    s.flash.pop({ x: v.x, y: 0, z: v.z });
    step();
    expect(v.sees).toBe(false);
  });
  it('벙커의 거치 기관총도 눈이 멀면 조준을 잃는다', () => {
    const map = buildBunker();
    const aims = (flash: boolean): boolean => {
      const m = new CqbMission();
      const s = new Sim(map, makeNav(map), 5, false, undefined, 0, m);
      m.setup(s);
      m.skip(s);
      m.skip(s);
      Object.assign(s.player, { x: 0, z: 12, spawnAt: -99, hp: 1e6 });
      let shots = 0;
      for (let i = 0; i < 60; i++) {
        if (flash && i % 30 === 0) s.flash.pop({ x: NEST.x - 3, y: 0, z: NEST.z });
        Object.assign(s.player, { x: 0, z: 12 });
        s.step(1 / 30, idleInput());
        shots += m.events.splice(0).filter((e) => e.t === 'mg').length;
      }
      return shots > 0;
    };
    expect(aims(false)).toBe(true);
    expect(aims(true)).toBe(false);
  });
});
