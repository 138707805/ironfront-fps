import { describe, expect, it } from 'vitest';
import { aimGrenade, BOT_NADE, wantsGrenade } from '../src/core/ai';
import { centerOf, COVER_HP } from '../src/core/covers';
import { GRENADE, predictBlast } from '../src/core/explosion';
import { BASES } from '../src/core/layout';
import { PLAYER_RESPAWN, Sim } from '../src/core/sim';
import { find, layout, nav, of, place, quiet, run } from './helpers';

const chance = { cooldown: 0, gap: 0, dist: 15, hidden: true, contesting: false, engaged: 0 };
/** 플레이어를 쓰러뜨리고 배치 화면을 연 상태 */
const fallen = (): Sim => {
  const s = quiet();
  const foe = s.soldiers.find((x) => x.team === 'enemy')!;
  s.damage(s.player, 9999, foe, false, 'rifle');
  s.openSpawnSelect();
  return s;
};

describe('봇 수류탄', () => {
  it('엄폐 뒤에 숨은 적, 거점 쟁탈, 긴 교전일 때만 던지려 한다', () => {
    expect(wantsGrenade(chance)).toBe(true);
    expect(wantsGrenade({ ...chance, hidden: false })).toBe(false);
    expect(wantsGrenade({ ...chance, hidden: false, contesting: true })).toBe(true);
    expect(wantsGrenade({ ...chance, hidden: false, engaged: 2 })).toBe(true);
  });
  it('쿨다운이 남았거나 사거리 8~26m 밖이면 던지지 않는다', () => {
    expect(wantsGrenade({ ...chance, cooldown: 0.1 })).toBe(false);
    expect(wantsGrenade({ ...chance, gap: 0.1 })).toBe(false);
    for (const dist of [BOT_NADE.min - 0.1, BOT_NADE.max + 0.1]) expect(wantsGrenade({ ...chance, dist })).toBe(false);
    for (const dist of [BOT_NADE.min, BOT_NADE.max]) expect(wantsGrenade({ ...chance, dist })).toBe(true);
  });
  it('포물선으로 던져 표적 가까이에서 터진다', () => {
    const from = { x: 0, y: 1.6, z: 0 };
    for (const d of [9, 16, 25]) {
      const g = aimGrenade(from, { x: 0, y: 0.1, z: -d }, [])!;
      expect(g.vy).toBeGreaterThan(0);
      expect(Math.abs(predictBlast(g, []).z + d)).toBeLessThan(BOT_NADE.miss);
    }
  });
  it('바로 앞이 벽으로 막혀 표적에 닿지 않으면 던지지 않는다', () => {
    const wall = { x0: -20, x1: 20, y0: 0, y1: 30, z0: -2, z1: -1, mat: 'concrete' as const };
    expect(aimGrenade({ x: 0, y: 1.6, z: 0 }, { x: 0, y: 0, z: -15 }, [wall])).toBeNull();
  });
  it('실전에서 외친 뒤 던지고, 같은 봇은 12초 안에 다시 던지지 않는다', () => {
    const s = new Sim(layout, nav, 3);
    const last = new Map<number, number>();
    let thrown = 0;
    for (let i = 0; i < 60; i++) {
      for (const e of run(s, 1)) {
        if (e.t === 'lob') thrown++;
        if (e.t !== 'shout') continue;
        expect(s.time - (last.get(e.who.id) ?? -99)).toBeGreaterThan(BOT_NADE.cooldownMin - 1.1);
        last.set(e.who.id, s.time);
      }
    }
    expect(last.size).toBeGreaterThan(0);
    expect(thrown).toBeGreaterThan(0);
  });
  it('적 봇의 수류탄은 플레이어와 아군 봇만, 아군 봇의 수류탄은 적 봇만 해친다', () => {
    for (const team of ['enemy', 'ally'] as const) {
      const s = quiet();
      const by = s.soldiers.find((x) => x.brain && x.team === team)!;
      const pal = s.soldiers.find((x) => x.brain && x.team === 'ally' && x !== by)!;
      const foe = s.soldiers.find((x) => x.brain && x.team === 'enemy' && x !== by)!;
      place(s.player, 0, 2, 40);
      place(pal, 2, 0, 40);
      place(foe, -2, 0, 40);
      s.explode({ x: 0, y: 40.5, z: 0 }, by, 'grenade');
      expect([s.player.hp < 100, pal.hp < 100, foe.hp < 100]).toEqual(team === 'enemy' ? [true, true, false] : [false, false, true]);
    }
  });
  it('봇 수류탄도 엄폐물을 부순다', () => {
    const s = quiet();
    const c = find(s, 'crate');
    const m = centerOf(c.def.solid);
    s.launch(s.soldiers.find((x) => x.team === 'enemy')!, { x: m.x, y: c.def.solid.y1 + 0.2, z: m.z, vx: 0, vy: 0, vz: 0, fuse: 0.1 });
    run(s, 0.3);
    expect(c.hp).toBeLessThan(COVER_HP.crate);
  });
  it('다가오는 적 수류탄의 방향·거리·남은 시간을 경고하고 아군 것은 무시한다', () => {
    const s = quiet();
    place(s.player, -14, 5);
    s.player.yaw = 0;
    const at = { x: -9, y: 1, z: 5, vx: 0, vy: 0, vz: 0, fuse: GRENADE.fuse };
    s.launch(s.soldiers.find((x) => x.brain && x.team === 'ally')!, at);
    expect(s.incoming()).toBeNull();
    s.launch(s.soldiers.find((x) => x.team === 'enemy')!, at);
    expect(s.incoming()).toMatchObject({ ttl: GRENADE.fuse });
    expect(s.incoming()!.angleDeg).toBeCloseTo(90);
    expect(s.incoming()!.dist).toBeCloseTo(5);
    place(s.player, 60, -40);
    expect(s.incoming()).toBeNull();
  });
});

describe('배치 선택', () => {
  it('본부와 아군이 점령한 거점만 고를 수 있고 잠긴 이유를 알려 준다', () => {
    const s = fallen();
    s.points[0]!.owner = 'ally';
    s.points[1]!.owner = 'enemy';
    const o = s.spawnOptions();
    expect(o.map((x) => x.selectable)).toEqual([true, true, false, false]);
    expect(o.map((x) => x.reason)).toEqual(['', '', '적 점령 중', '중립 거점']);
    expect(s.pickSpawn('b')).toBe(false);
    expect(s.pickSpawn('c')).toBe(false);
    expect(s.spawnPick).toBe('hq');
    expect(s.pickSpawn('a')).toBe(true);
    expect(s.spawnOptions().filter((x) => x.selected).map((x) => x.id)).toEqual(['a']);
  });
  it('3초가 지나야 고른 거점에서 부활한다', () => {
    const s = fallen();
    s.points[2]!.owner = 'ally';
    s.pickSpawn('c');
    run(s, PLAYER_RESPAWN - 0.1);
    expect(s.player.alive).toBe(false);
    run(s, 0.2);
    expect(s.player.alive).toBe(true);
    expect(Math.hypot(s.player.x - s.points[2]!.x, s.player.z - s.points[2]!.z)).toBeLessThan(14);
  });
  it('고르지 않으면 거점을 가지고 있어도 본부에서 부활한다', () => {
    const s = fallen();
    s.points[0]!.owner = 'ally';
    run(s, PLAYER_RESPAWN + 0.1);
    expect(Math.hypot(s.player.x - BASES.ally.x, s.player.z - BASES.ally.z)).toBeLessThan(12);
  });
  it('기다리는 사이 고른 거점을 빼앗기면 본부로 되돌린다', () => {
    const s = fallen();
    s.points[1]!.owner = 'ally';
    s.pickSpawn('b');
    s.points[1]!.owner = 'enemy';
    run(s, 0.1);
    expect(s.spawnPick).toBe('hq');
  });
  it('살아 있을 때는 고를 수 없고, 부활하면 선택이 지워진다', () => {
    const s = quiet();
    expect(s.pickSpawn('hq')).toBe(false);
    const f = fallen();
    run(f, PLAYER_RESPAWN + 0.1);
    expect(f.spawnPick).toBeNull();
    expect(of(f.events, 'spawn')).toHaveLength(0);
  });
});
