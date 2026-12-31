import { describe, expect, it } from 'vitest';
import { Mission, SEIZE, ZERO_IN } from '../../normandy/src/core/mission';
import { beachNav, buildBeach, SITE, TOP } from '../../normandy/src/core/normandy';
import { PHYS } from '../../normandy/src/core/physics';
import { idleInput, Sim, type GameEvent, type PlayerInput } from '../../normandy/src/core/sim';
import { blocked, type Solid } from '../../normandy/src/core/solids';
import { cycleSlot } from '../../normandy/src/core/weapons';
import { GOALS, LINES, SQUAD, STAGES } from '../../normandy/src/normandy';
import { Pilot } from './pilot';

const map = buildBeach();
const nav = beachNav(map);
const DT = 1 / 30;
const begin = (from = 0, seed = 7): Sim => new Sim(map, nav, seed, false, undefined, (s) => new Mission(s, map, from));
const press = (over: Partial<PlayerInput> = {}): PlayerInput => ({ ...idleInput(), yaw: -Math.PI / 2, ...over });
/** 입력을 고정한 채 sec초 진행하며 일어난 일을 모은다 */
function run(sim: Sim, sec: number, over: Partial<PlayerInput> = {}): GameEvent[] {
  const log: GameEvent[] = [];
  for (let t = 0; t < sec; t += DT) {
    sim.step(DT, press(over));
    log.push(...sim.events.splice(0));
  }
  return log;
}
const put = (sim: Sim, p: { x: number; y: number; z: number }): void => void Object.assign(sim.player, { ...p, vx: 0, vz: 0 });
/** 적과 포격 없이 진행만 본다 */
const calm = (sim: Sim): void => {
  for (const s of sim.soldiers) if (s.team === 'enemy') s.brain!.idle = true;
  sim.player.hp = 1e6;
};

describe('노르망디 지도', () => {
  it('배에서 집결지까지, 반격이 오는 길목까지 모두 이어진다', () => {
    const at = (p: { x: number; y: number; z: number }): number => nav.nearest(p);
    const way = [{ x: -100, y: 0.2, z: 0 }, SITE.bank, SITE.wire, ...SITE.nests, SITE.door, SITE.gun, SITE.outside, SITE.rally, { x: 104, y: TOP, z: 0 }, { x: 102, y: TOP, z: -29 }, { x: 102, y: TOP, z: 27 }];
    for (let i = 1; i < way.length; i++) {
      const path = nav.path(at(way[i - 1]!), at(way[i]!));
      const end = path.at(-1)!;
      expect(Math.hypot(end.x - way[i]!.x, end.z - way[i]!.z), `${i}번째 길`).toBeLessThan(2.5);
    }
  });
  it('엄폐물 뒤에 앉으면 두 기관총 어느 쪽에서도 보이지 않는다', () => {
    expect(map.hides.length).toBeGreaterThan(50);
    for (const h of map.hides) for (const n of SITE.nests) {
      const seen = !blocked({ x: n.x, y: n.y + 1.6, z: n.z }, { x: h.x, y: h.y + PHYS.crouchHeight * 0.7, z: h.z }, map.solids);
      expect(seen, `${h.x.toFixed(1)}, ${h.z.toFixed(1)}`).toBe(false);
    }
  });
  it('철조망은 발만 막고 시선과 총알은 지나간다', () => {
    const wire: Solid = map.wire;
    expect(wire.open).toBe(true);
    expect(blocked({ x: -16, y: 5, z: 0 }, { x: -10, y: 5, z: 0 }, [wire])).toBe(false);
    const sim = begin(2);
    calm(sim);
    put(sim, { x: -16, y: 4, z: 0 });
    run(sim, 2, { mz: 1, sprint: true });
    expect(sim.player.x).toBeLessThan(-13.5);
  });
});

describe('임무 진행', () => {
  it('처음부터 끝까지 이어진다: 쓰러져도 저장 지점에서 다시 시작해 마친다', () => {
    let [from, deaths] = [0, 0];
    const seen: number[] = [];
    for (;;) {
      const sim = begin(from, 40 + deaths);
      const pilot = new Pilot(sim, nav, map.hides);
      for (let k = 0; k < 30 * 300 && sim.player.alive && !sim.winner; k++) {
        const { stage } = sim.mission!;
        if (seen.at(-1) !== stage) seen.push(stage);
        sim.step(DT, pilot.input(DT));
        sim.events.length = 0;
      }
      if (sim.winner) break;
      expect(sim.player.alive, `${STAGES[sim.mission!.stage]!.name}에서 막힘: ${sim.mission!.goal}`).toBe(false);
      expect(++deaths).toBeLessThan(9);
      from = sim.mission!.stage;
    }
    expect(seen).toEqual([0, 1, 2, 3, 4, 5]);
  }, 60000);

  it('상륙정에서는 둘러보기만 하고, 램프가 내려가면 갯벌이 시작된다', () => {
    const sim = begin();
    const x = sim.player.x;
    run(sim, 1, { mz: 1, sprint: true });
    expect(sim.mission!.id).toBe('boat');
    expect(sim.player.x - x).toBeLessThan(10);
    const log = run(sim, 21.5);
    expect(log.some((e) => e.t === 'ramp')).toBe(true);
    expect(log.filter((e) => e.t === 'say').length).toBeGreaterThanOrEqual(LINES.ride.length);
    expect(sim.mission!.id).toBe('beach');
  });
  it('E를 누르고 있으면 상륙정 장면을 건너뛴다', () => {
    const sim = begin();
    run(sim, 4, { use: true });
    expect(sim.mission!.id).toBe('beach');
  });
  it('몸을 드러낸 채 달리면 기관총이 조준을 좁히고, 엄폐하면 풀린다', () => {
    const sim = begin(1);
    calm(sim);
    const p = { x: -70, y: 0.8, z: 0 };
    for (let i = 0; i < ZERO_IN * 10; i++) {
      put(sim, p);
      run(sim, 0.1);
    }
    const m = sim.mission!;
    expect(m.exposed).toBeGreaterThan(ZERO_IN * 0.8);
    const h = map.hides.find((q) => q.x < -50 && q.x > -65)!;
    for (let i = 0; i < 30; i++) {
      put(sim, h);
      sim.player.crouch = true;
      run(sim, 0.1);
    }
    expect(m.exposed).toBe(0);
  });
  it('폭약통을 챙겨 밀어 넣어야 철조망이 열린다', () => {
    const sim = begin(2);
    calm(sim);
    const m = sim.mission!;
    put(sim, SITE.charge);
    run(sim, 1, { use: true });
    expect(m.carrying).toBe(true);
    expect(sim.solids).toContain(map.wire);
    run(sim, 4.2);
    expect(m.goal).toBe(GOALS.wire);
    put(sim, SITE.wire);
    run(sim, 2.5, { use: true });
    put(sim, { x: -23.5, y: 2.1, z: 3 });
    const log = run(sim, 6.5);
    expect(log.some((e) => e.t === 'wire')).toBe(true);
    expect(sim.solids).not.toContain(map.wire);
    expect(m.id).toBe('nests');
  });
  it('기관총 사수는 멀리서 쏘면 이어받고, 가까이 가서 쓰러뜨려야 진지가 멎는다', () => {
    const sim = begin(3);
    calm(sim);
    const m = sim.mission!;
    put(sim, { x: -19, y: 3.4, z: 0 });
    sim.damage(m.crews[0]!, 999, sim.player, false, 'garand');
    run(sim, 8);
    expect(m.crews[0]!.alive).toBe(true);
    for (const [i, n] of SITE.nests.entries()) {
      put(sim, { x: n.x + 2, y: n.y, z: n.z });
      expect(Math.hypot(2, 0)).toBeLessThan(SEIZE);
      calm(sim);
      sim.damage(m.crews[i]!, 999, sim.player, false, 'garand');
      run(sim, 0.3);
    }
    expect(m.id).toBe('bunker');
  });
  it('흰 띠 밖의 지뢰를 밟으면 다치고, 같은 지뢰는 다시 터지지 않는다', () => {
    const sim = begin(3);
    const mine = map.mines[0]!;
    calm(sim);
    sim.player.hp = 500;
    run(sim, 2);
    put(sim, mine);
    run(sim, 0.1);
    expect(sim.player.hp).toBeLessThan(500);
    expect(sim.mission!.tripped.size).toBe(1);
    put(sim, mine);
    run(sim, 0.1);
    expect(sim.mission!.tripped.size).toBe(1);
  });
  it('벙커에 폭약을 놓고 남아 있으면 쓰러지고, 나오면 집결지로 이어진다', () => {
    const plant = (leave: boolean): Sim => {
      const sim = begin(4);
      calm(sim);
      run(sim, 2);
      put(sim, SITE.door);
      run(sim, 0.2);
      put(sim, SITE.gun);
      calm(sim);
      run(sim, 2.6, { use: true });
      expect(sim.mission!.fuse?.kind).toBe('gun');
      sim.player.hp = 100;
      if (leave) {
        put(sim, { x: 46, y: 9.7, z: -4 });
        sim.player.hp = 1e6;
      }
      run(sim, 9);
      return sim;
    };
    expect(plant(false).player.alive).toBe(false);
    expect(plant(true).mission!.id).toBe('hold');
  });
  it('저장 지점에서 시작하면 앞 단계의 결과가 남아 있다', () => {
    STAGES.forEach((s, from) => {
      const sim = begin(from);
      const m = sim.mission!;
      expect(m.id).toBe(s.id);
      expect(sim.solids.includes(map.wire)).toBe(from < 3);
      expect(m.taken).toEqual([from >= 4, from >= 4]);
      expect(m.wrecked).toBe(from >= 5);
      expect(m.heroes).toHaveLength(SQUAD.length);
      expect(sim.events.some((e) => e.t === 'goal')).toBe(true);
    });
  });
  it('쓰러지면 부활하지 않고 임무가 다시 시작하기를 기다린다', () => {
    const sim = begin(5);
    run(sim, 2);
    sim.damage(sim.player, 999, sim.player, false, 'grenade');
    run(sim, 8);
    expect(sim.player.alive).toBe(false);
  });
});

describe('새 조작', () => {
  it('앉으면 낮아지고 느려지며, 달리면 일어선다', () => {
    const sim = begin(5);
    run(sim, 0.5, { slide: true });
    sim.player.crouch = true;
    run(sim, 0.5, { mz: 1 });
    expect(sim.player.height).toBeCloseTo(PHYS.crouchHeight, 1);
    expect(Math.hypot(sim.player.vx, sim.player.vz)).toBeLessThan(PHYS.crouchWalk + 0.1);
    run(sim, 0.6, { mz: 1, sprint: true });
    expect(sim.player.crouch).toBe(false);
    expect(sim.player.height).toBeCloseTo(PHYS.height, 1);
  });
  it('근접 공격은 코앞의 적만 한 번에 쓰러뜨린다', () => {
    const sim = begin(5);
    const p = sim.player;
    put(sim, SITE.rally);
    const near = sim.recruit('독일군', 'enemy', 'kar98k', { x: p.x + 1.6, y: p.y, z: p.z }, { idle: true });
    const far = sim.recruit('독일군', 'enemy', 'kar98k', { x: p.x + 5, y: p.y, z: p.z }, { idle: true });
    sim.step(DT, press({ melee: true }));
    expect(near.alive).toBe(false);
    expect(far.alive).toBe(true);
    expect(sim.events).toContainEqual({ t: 'melee', hit: true });
  });
  it('두 자루만 들면 무기 전환이 둘 사이를 오간다', () => {
    expect(begin().player.loadout.slots.map((s) => s.def.id)).toEqual(['garand', 'thompson']);
    expect([cycleSlot(0, 1, 2), cycleSlot(1, 1, 2), cycleSlot(0, -1, 2)]).toEqual([1, 0, 1]);
  });
});
