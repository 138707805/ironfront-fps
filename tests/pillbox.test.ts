import { describe, expect, it } from 'vitest';
import { covers, hurtPillbox, makePillbox, PILLBOX, stepPillbox, type PillboxDef } from '../src/core/pillbox';
import type { Solid } from '../src/core/solids';
import { quietCoast } from './coast';
import { of, place, run } from './helpers';

const box = (x0: number, y0: number, z0: number, x1: number, y1: number, z1: number): Solid => ({ x0, y0, z0, x1, y1, z1 }) as Solid;
// 서쪽(-x)을 보는 토치카
const def: PillboxDef = { id: 'T', x: 0, y: 1.6, z: 0, yaw: Math.PI / 2, solid: box(0.2, 0, -2, 3, 2.4, 2), offAt: 0 };
const man = (x: number, z: number, height = 1.8) => ({ x, y: 0, z, height });
/** 보이는 상태로 sec초 굴려 몇 발 쏘는지 */
const shots = (sec: number, seen = true, p = makePillbox(def)): number => {
  let n = 0;
  for (let t = 0; t < sec; t += 0.01) if (stepPillbox(p, seen, 0.01)) n++;
  return n;
};

describe('토치카 시야', () => {
  it('사거리 안, 부채꼴 안에서만 본다', () => {
    expect(covers(def, man(-20, 0), [])).toBe(true);
    expect(covers(def, man(-PILLBOX.range - 1, 0), [])).toBe(false);
    expect(covers(def, man(20, 0), [])).toBe(false);
    const edge = (PILLBOX.fov / 360) * Math.PI;
    for (const [k, seen] of [[0.95, true], [1.05, false], [-0.95, true], [-1.05, false]] as const) {
      expect(covers(def, man(-Math.cos(edge * k) * 15, Math.sin(edge * k) * 15), [])).toBe(seen);
    }
  });
  it('허리까지 오는 엄폐물 뒤에 있으면 보이지 않는다', () => {
    const bags = box(-19, 0, -2, -18, 1.25, 2);
    expect(covers(def, man(-20, 0), [bags])).toBe(false);
    expect(covers(def, man(-20, 8), [bags])).toBe(true);
    expect(covers(def, man(-16, 0), [bags])).toBe(true);
  });
});

describe('토치카 사격', () => {
  it('발견하고 바로 쏘지 않고, 경고를 보고 숨을 틈을 준다', () => {
    expect(PILLBOX.spot).toBeGreaterThanOrEqual(0.8);
    expect(shots(PILLBOX.spot - 0.05)).toBe(0);
    expect(shots(PILLBOX.spot + 0.05)).toBe(1);
  });
  it('점사로 끊어 쏘고 사이에 쉰다', () => {
    const burst = PILLBOX.spot + PILLBOX.burst * PILLBOX.rate + 0.1;
    expect(shots(burst)).toBe(PILLBOX.burst);
    expect(shots(burst + PILLBOX.rest - 0.3)).toBe(PILLBOX.burst);
    expect(shots(burst + PILLBOX.rest + 0.2)).toBeGreaterThan(PILLBOX.burst);
  });
  it('놓치면 발견부터 다시 시작한다', () => {
    const p = makePillbox(def);
    shots(PILLBOX.spot + 0.3, true, p);
    expect(p.firing).toBe(true);
    shots(0.02, false, p);
    expect(p).toMatchObject({ firing: false, spotT: 0, burst: 0 });
    expect(shots(PILLBOX.spot - 0.05, true, p)).toBe(0);
  });
  it('꺼졌거나 부서지면 쏘지 않는다', () => {
    const off = makePillbox(def);
    off.active = false;
    expect(shots(5, true, off)).toBe(0);
    const dead = makePillbox(def);
    hurtPillbox(dead, PILLBOX.hp);
    expect(shots(5, true, dead)).toBe(0);
  });
  it('피해가 쌓이면 한 번만 부서진다', () => {
    const p = makePillbox(def);
    expect(hurtPillbox(p, PILLBOX.hp - 1)).toBe(false);
    expect(p).toMatchObject({ alive: true, hp: 1 });
    expect(hurtPillbox(p, 5)).toBe(true);
    expect(p).toMatchObject({ alive: false, active: false, firing: false, hp: 0 });
    expect(hurtPillbox(p, 5)).toBe(false);
  });
});

describe('해안의 토치카', () => {
  /** 첫 토치카 정면, 총구가 보이는 자리에 선다 */
  const facing = (seed = 1) => {
    const s = quietCoast(seed);
    const b = s.pillboxes[0]!;
    s.pillboxes.slice(1).forEach((o) => (o.active = false));
    for (let d = 8; d < 24; d += 0.5) {
      place(s.player, b.def.x - d, b.def.z);
      if (covers(b.def, s.player, s.solids)) return { s, b };
    }
    throw new Error('토치카 정면에 트인 자리가 없다');
  };
  it('토치카는 두세 개이고 서로 다른 이름을 갖는다', () => {
    const { pillboxes } = quietCoast();
    expect(pillboxes.length).toBeGreaterThanOrEqual(2);
    expect(pillboxes.length).toBeLessThanOrEqual(3);
    expect(new Set(pillboxes.map((b) => b.def.id)).size).toBe(pillboxes.length);
  });
  it('사선에 선 플레이어를 경고 뒤에 쏘아 맞힌다', () => {
    const { s, b } = facing();
    run(s, 0.1);
    expect(b.inSight).toBe(true);
    expect(s.player.hp).toBe(100);
    const ev = run(s, 2.5);
    expect(of(ev, 'pillshot').length).toBeGreaterThanOrEqual(5);
    expect(s.player.hp).toBeLessThan(100);
  });
  it('사거리 밖에서는 안전하다', () => {
    const s = quietCoast();
    place(s.player, -48, 0);
    expect(of(run(s, 5), 'pillshot')).toEqual([]);
    expect(s.pillboxes.some((b) => b.inSight)).toBe(false);
    expect(s.player.hp).toBe(100);
  });
  it('총알은 덜 먹히고 폭발은 크게 먹히며, 부서지면 조용해진다', () => {
    const { s, b } = facing();
    const { x, y, z } = b.def;
    s.explode({ x: x - 0.5, y, z }, s.player, 'grenade');
    const hurt = PILLBOX.hp - b.hp;
    expect(hurt).toBeGreaterThan(100);
    let broke = 0;
    for (let i = 0; i < 8 && b.alive; i++) {
      s.explode({ x: x - 0.5, y, z }, s.player, 'grenade');
      broke += of(s.events, 'pillbox').filter((e) => e.broke).length;
      s.events.length = 0;
    }
    expect(b.alive).toBe(false);
    expect(broke).toBe(1);
    Object.assign(s.player, { hp: 100, alive: true });
    expect(of(run(s, 4), 'pillshot')).toEqual([]);
  });
  it('전선 2, 3이 열릴 때 하나씩 무력화되고 절벽의 것은 끝까지 버틴다', () => {
    const s = quietCoast();
    const on = () => s.pillboxes.filter((b) => b.active).length;
    expect(on()).toBe(3);
    s.captureStage();
    expect(on()).toBe(2);
    s.captureStage();
    expect(on()).toBe(1);
    expect(s.pillboxes.every((b) => b.alive)).toBe(true);
  });
});
