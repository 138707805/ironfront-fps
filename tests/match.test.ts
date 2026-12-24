import { describe, expect, it } from 'vitest';
import { inZone } from '../src/core/conquest';
import { headCenterY } from '../src/core/hit';
import { BASES, buildLayout, POINT_DEFS } from '../src/core/layout';
import { yawTo } from '../src/core/math';
import { ALLY_BOTS, ENEMY_BOTS, idleInput, makeNav, PLAYER_RESPAWN, Sim, type GameEvent, type Soldier } from '../src/core/sim';

const layout = buildLayout();
const nav = makeNav(layout);
const match = (seed = 1, demo = false): Sim => new Sim(layout, nav, seed, demo);

/** 봇을 멈춰 두고 플레이어 상호작용만 본다 */
const frozen = (): Sim => {
  const s = match();
  for (const b of s.soldiers) if (b.brain) Object.assign(b, { alive: false, respawnT: Infinity });
  return s;
};
const place = (s: Soldier, x: number, z: number, y = 0): void => {
  Object.assign(s, { x, y, z, vx: 0, vz: 0, alive: true, hp: 100, spawnAt: -9 });
};
const run = (s: Sim, sec: number, over = {}): GameEvent[] => {
  const out: GameEvent[] = [];
  for (let t = 0; t < sec; t += 1 / 60) {
    s.step(1 / 60, { ...idleInput(), ...over });
    out.push(...s.events);
    s.events.length = 0;
  }
  return out;
};

describe('맵과 길찾기', () => {
  it('두 기지에서 모든 거점까지 걸어갈 수 있다', () => {
    for (const b of Object.values(BASES)) {
      for (const p of POINT_DEFS) {
        const path = nav.path(nav.nearest(b), nav.nearest(p));
        expect(path.length).toBeGreaterThan(0);
        const end = path.at(-1)!;
        expect(Math.hypot(end.x - p.x, end.z - p.z)).toBeLessThan(2);
        expect(Math.abs(end.y - p.y)).toBeLessThan(0.6);
      }
    }
  });
  it('다리는 위아래 두 층, 건물은 2층까지 이어진다', () => {
    const levels = (x: number, z: number): number[] => nav.nodes.filter((n) => Math.hypot(n.x - x, n.z - z) < 0.8).map((n) => n.y);
    expect(new Set(levels(34.5, 37.5))).toEqual(new Set([0, 4]));
    const from = nav.nearest({ x: 0, y: 0, z: 5 });
    const up = nav.path(from, nav.nearest({ x: -18, y: 3.2, z: -11.5 }));
    expect(up.at(-1)!.y).toBeCloseTo(3.2);
  });
});

describe('매치', () => {
  it('아군 5~7명, 적군 7~9명으로 시작한다', () => {
    const s = match();
    const n = (t: string): number => s.soldiers.filter((b) => b.brain && b.team === t).length;
    expect([n('ally'), n('enemy')]).toEqual([ALLY_BOTS, ENEMY_BOTS]);
    expect(ALLY_BOTS).toBeGreaterThanOrEqual(5);
    expect(ENEMY_BOTS).toBeLessThanOrEqual(9);
  });
  it('머리를 조준해 쏘면 헤드샷으로 처치되고 적 티켓이 1 줄어든다', () => {
    const s = frozen();
    const foe = s.soldiers.find((b) => b.team === 'enemy')!;
    place(s.player, -10, 2);
    s.player.loadout.switchTo(1);
    s.player.ads = 1;
    run(s, 0.6, { yaw: yawTo(1, 0), ads: true });
    place(foe, 2, 2, 0.35);
    const pitch = Math.atan2(headCenterY(foe) - s.eye(s.player).y, foe.x - s.player.x);
    const ev = run(s, 0.01, { yaw: yawTo(1, 0), pitch, ads: true, fire: true });
    expect(ev.find((e) => e.t === 'kill')).toMatchObject({ head: true, cause: 'dmr', victim: foe });
    expect(s.tickets.enemy).toBe(199);
    expect(s.player.kills).toBe(1);
  });
  it('아군은 쏘거나 폭발에 휘말려도 다치지 않는다', () => {
    const s = frozen();
    const pal = s.soldiers.find((b) => b.brain && b.team === 'ally')!;
    place(s.player, -10, 2);
    place(pal, -6, 2);
    pal.brain!.thinkT = pal.brain!.repathT = Infinity;
    s.grenades.push({ x: -6, y: 0.3, z: 3, vx: 0, vy: 0, vz: 0, fuse: 0, by: s.player });
    run(s, 0.3, { yaw: yawTo(1, 0), fire: true });
    expect(pal.hp).toBe(100);
  });
  it('플레이어는 3초 뒤 기지에서, 아군 거점이 있으면 그 근처에서 부활한다', () => {
    const s = frozen();
    const foe = s.soldiers.find((b) => b.team === 'enemy')!;
    const die = (): void => {
      s.player.spawnAt = -9;
      s.damage(s.player, 999, foe, false, 'rifle');
      expect(s.player.alive).toBe(false);
      run(s, PLAYER_RESPAWN - 0.1);
      expect(s.player.alive).toBe(false);
      run(s, 0.2);
      expect(s.player).toMatchObject({ alive: true, hp: 100 });
    };
    die();
    expect(Math.hypot(s.player.x - BASES.ally.x, s.player.z)).toBeLessThan(12);
    Object.assign(s.points[0]!, { owner: 'ally', value: 1 });
    die();
    expect(Math.hypot(s.player.x + 36, s.player.z + 36)).toBeLessThan(16);
  });
  it('플레이어가 거점에 서 있으면 점령하고 기록된다', () => {
    const s = frozen();
    place(s.player, -36, -33);
    const ev = run(s, 8);
    expect(inZone(s.points[0]!, s.player)).toBe(true);
    expect(ev.some((e) => e.t === 'point' && e.ev.kind === 'captured' && e.ev.team === 'ally')).toBe(true);
    expect(s.captures).toBe(1);
  });
  it('회복은 잠시 피격이 없을 때 시작된다', () => {
    const s = frozen();
    s.player.hp = 40;
    s.player.hurtAt = s.time;
    run(s, 3);
    expect(s.player.hp).toBe(40);
    run(s, 5);
    expect(s.player.hp).toBe(100);
  });
  it('봇끼리 거점을 점령하고 교전해 승패가 난다', () => {
    const s = match(3);
    s.tickets.ally = s.tickets.enemy = 45;
    let kills = 0;
    const taken = new Set<string>();
    while (!s.winner && s.time < 300) {
      s.step(1 / 30, idleInput());
      for (const e of s.events) {
        if (e.t === 'kill') kills++;
        if (e.t === 'point' && e.ev.kind === 'captured') taken.add(e.point.id);
      }
      s.events.length = 0;
    }
    expect(s.winner).not.toBeNull();
    expect(kills).toBeGreaterThan(10);
    expect(taken.size).toBe(3);
    const frozenAt = s.time;
    s.step(1, idleInput());
    expect(s.time).toBe(frozenAt);
  });
  it('타이틀 데모는 티켓이 줄지 않고 끝나지 않는다', () => {
    const s = match(5, true);
    run(s, 40);
    expect(s.tickets).toEqual({ ally: 200, enemy: 200 });
    expect(s.player.alive).toBe(false);
  });
});
