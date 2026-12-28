import { describe, expect, it } from 'vitest';
import { AntitankMission, buildCrossroads } from '../src/core/antitank';
import { AUTO_FIRE, autoFire, autoReach } from '../src/core/assist';
import { yawTo } from '../src/core/math';
import { makeNav, Sim, type Soldier } from '../src/core/sim';
import { SMOKE } from '../src/core/smoke';
import { WEAPON_ORDER, WEAPONS } from '../src/core/weapons';
import { of, place, quiet, run } from './helpers';

const DEG = Math.PI / 180;
/** 본부 앞 큰길에 플레이어를, d미터 앞에 적을 세운다. 길에 가리는 것이 없게 엄폐물은 치운다. */
const range = (d: number, seed = 1): { s: Sim; foe: Soldier; yaw: number } => {
  const s = quiet(seed);
  s.solids.length = 0;
  place(s.player, 0, 0);
  const foe = s.soldiers.find((b) => b.team === 'enemy')!;
  place(foe, 0, -d);
  return { s, foe, yaw: yawTo(0, -1) };
};
const wall = { x0: -5, x1: 5, y0: 0, y1: 5, z0: -6, z1: -5, mat: 'concrete' as const };

describe('자동 발사', () => {
  it('조준선에 적이 걸리면 쏘고, 비켜 있으면 쏘지 않는다', () => {
    const { s, yaw } = range(15);
    expect(autoFire(s, yaw, 0)).toBe(true);
    expect(autoFire(s, yaw + 6 * DEG, 0)).toBe(false);
    expect(autoFire(s, yaw + Math.PI, 0)).toBe(false);
    expect(autoFire(s, yaw, 0.6)).toBe(false);
  });
  it('조준선이 몸 가장자리를 조금 벗어나도 쏜다', () => {
    const { s, yaw } = range(20);
    const edge = [...Array(60).keys()].map((i) => i * 0.1).find((deg) => !s.cast(s.eye(s.player), { x: Math.sin(deg * DEG), y: 0, z: -Math.cos(deg * DEG) }, 'ally', 60).victim)!;
    expect(autoFire(s, yaw - (edge + AUTO_FIRE.slack * 0.6) * DEG, 0)).toBe(true);
    expect(autoFire(s, yaw - (edge + AUTO_FIRE.slack * 1.6) * DEG, 0)).toBe(false);
  });
  it('벽 뒤의 적에게는 쏘지 않는다', () => {
    const { s, yaw } = range(15);
    s.solids.push(wall);
    expect(autoFire(s, yaw, 0)).toBe(false);
  });
  it('아군에게도, 아군이 가로막은 적에게도 쏘지 않는다', () => {
    const { s, foe, yaw } = range(15);
    const pal = s.soldiers.find((b) => b.team === 'ally' && b.brain)!;
    place(pal, 0, -8);
    expect(autoFire(s, yaw, 0)).toBe(false);
    foe.alive = false;
    expect(autoFire(s, yaw, 0)).toBe(false);
    // 적의 뒤에 선 아군은 상관없다
    foe.alive = true;
    place(pal, 0, -25);
    expect(autoFire(s, yaw, 0)).toBe(true);
  });
  it('조준선 한가운데가 벽 모서리나 아군이면 바로 옆에 보이는 적에게도 쏘지 않는다', () => {
    const { s, foe, yaw } = range(20);
    // 적의 몸은 조준선 왼쪽으로 살짝 비켜 있고, 한가운데는 비어 있다
    while (s.cast(s.eye(s.player), { x: 0, y: 0, z: -1 }, 'ally', 60).victim) foe.x -= 0.02;
    expect(autoFire(s, yaw, 0)).toBe(true);
    s.solids.push({ ...wall, x0: -0.02 });
    expect(autoFire(s, yaw, 0)).toBe(false);
    s.solids.length = 0;
    place(s.soldiers.find((b) => b.team === 'ally' && b.brain)!, 0.15, -8);
    expect(autoFire(s, yaw, 0)).toBe(false);
  });
  it('짙은 연기 너머로는 쏘지 않는다', () => {
    const { s, yaw } = range(15);
    s.smoke.add({ x: 0, y: 0, z: -8 }).age = SMOKE.rise;
    expect(autoFire(s, yaw, 0)).toBe(false);
  });
  it('먼 적은 조준해야 쏘고, 거리는 총마다 다르다', () => {
    for (const id of WEAPON_ORDER) expect(autoReach(WEAPONS[id], 1), id).toBeGreaterThan(autoReach(WEAPONS[id], 0));
    expect(autoReach(WEAPONS.rifle, 0)).toBeGreaterThan(autoReach(WEAPONS.shotgun, 0));
    expect(autoReach(WEAPONS.dmr, 1)).toBe(AUTO_FIRE.range);
    const { s, yaw } = range(60);
    expect(autoFire(s, yaw, 0)).toBe(false);
    s.player.ads = 1;
    expect(autoFire(s, yaw, 0)).toBe(true);
  });
  it('쓰러졌거나, 재장전·교체 중이거나, 탄창이 비었으면 당기지 않는다', () => {
    const { s, yaw } = range(15);
    const g = s.player.loadout;
    g.switchTo(1);
    expect(autoFire(s, yaw, 0)).toBe(false);
    g.switchT = 0;
    expect(autoFire(s, yaw, 0)).toBe(true);
    g.slot.mag--;
    g.reload();
    expect(autoFire(s, yaw, 0)).toBe(false);
    g.reloadT = 0;
    g.slot.mag = 0;
    expect(autoFire(s, yaw, 0)).toBe(false);
    g.slot.mag = 5;
    s.player.alive = false;
    expect(autoFire(s, yaw, 0)).toBe(false);
  });
  it('총이 없는 대전차 막에서는 로켓을 저절로 쏘지 않는다', () => {
    const field = buildCrossroads();
    const m = new AntitankMission();
    const s = new Sim(field, makeNav(field), 5, false, undefined, 0, m);
    m.setup(s);
    s.solids.length = 0;
    place(s.player, 0, 0);
    const foe = s.soldiers.find((b) => b.team === 'enemy') ?? s.soldiers.find((b) => b !== s.player);
    if (foe) {
      place(foe, 0, -15);
      foe.team = 'enemy';
    }
    expect(autoFire(s, yawTo(0, -1), 0)).toBe(false);
  });
  it('조준선만 맞추고 있으면 가까운 적을 쓰러뜨린다', () => {
    const { s, foe, yaw } = range(12);
    let shots = 0;
    for (let i = 0; i < 120 && foe.alive; i++) shots += of(run(s, 1 / 60, { yaw, pitch: 0, fire: autoFire(s, yaw, 0) }), 'shot').filter((e) => e.who === s.player).length;
    expect(foe.alive).toBe(false);
    expect(shots).toBeGreaterThan(2);
  });
});
