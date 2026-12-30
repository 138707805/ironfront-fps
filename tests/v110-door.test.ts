import { describe, expect, it } from 'vitest';
import { buildBunker, CQB, CqbMission, Door, DOORS, type CqbEvent, type DoorDir } from '../src/core/cqb';
import { idleInput, makeNav, Sim, type PlayerInput } from '../src/core/sim';
import { blocked } from '../src/core/solids';
import { DOOR_PULL_KEY, MG_KEY } from '../src/input';

const map = buildBunker();
const nav = makeNav(map);
const DT = 1 / 30;
const battle = (seed = 5) => {
  const m = new CqbMission();
  const s = new Sim(map, nav, seed, false, undefined, 0, m);
  m.setup(s);
  const go = (sec: number, input: Partial<PlayerInput> = {}): CqbEvent[] => {
    const out: CqbEvent[] = [];
    for (let t = 0; t < sec - 1e-6; t += DT) {
      s.step(DT, { ...idleInput(), yaw: s.player.yaw, ...input });
      out.push(...m.events.splice(0));
      s.events.length = 0;
    }
    return out;
  };
  return { m, s, go };
};
const EAST = -Math.PI / 2;
const put = (s: Sim, x: number, z: number, yaw = EAST): void => void Object.assign(s.player, { x, z, yaw, vx: 0, vz: 0, spawnAt: -99 });
const door = (m: CqbMission, id: string): Door => m.doors.find((d) => d.def.id === id)!;
const entry = DOORS[0]!;
/** 그 방식으로 열어 처음 지나갈 수 있게 되기까지 */
const opensAt = (dir: DoorDir): number => {
  const d = new Door(entry);
  d.set(true, dir);
  let t = 0;
  while (!d.passable) {
    d.step(0.005);
    t += 0.005;
  }
  return t;
};

describe('여는 방향', () => {
  it('방향을 주지 않으면 예전처럼 밀어 연다', () => {
    const d = new Door(entry);
    expect(d.set(true)).toBe(true);
    expect([d.dir, d.hinge, d.swings]).toEqual(['push', -1, 1]);
  });
  it('밀면 저쪽으로, 당기면 여는 사람 쪽으로 돈다', () => {
    for (const x of [-48, -45]) for (const dir of ['push', 'pull'] as const) {
      const d = new Door(entry);
      d.set(true, dir, { x, z: 0.3 });
      const mine = x < entry.x ? -1 : 1;
      expect(d.swings, `${x} ${dir}`).toBe(dir === 'pull' ? mine : -mine);
    }
  });
  it('경첩은 밀든 당기든, 어느 쪽에 서든 문틀의 같은 기둥에 있다', () => {
    for (const z of [0.4, -0.4]) {
      const [push, pull] = [new Door(entry), new Door(entry)];
      push.set(true, 'push', { x: -48, z });
      pull.set(true, 'pull', { x: -48, z });
      expect(pull.hinge).toBe(entry.hinge);
      expect(push.hinge).toBe(entry.hinge);
    }
  });
  it('가로로 놓인 벽의 문도 같은 규칙을 따른다', () => {
    const def = DOORS.find((q) => q.axis === 'x')!;
    const d = new Door(def);
    d.set(true, 'pull', { x: def.x + 0.3, z: def.z - 1 });
    expect([d.hinge, d.swings]).toEqual([1, -1]);
  });
  it('밀면 0.45, 당기면 0.7만큼 열려야 지나간다', () => {
    expect(opensAt('push')).toBeCloseTo(CQB.swing * CQB.gap, 1);
    expect(opensAt('pull')).toBeCloseTo(CQB.swing * CQB.pull.gap, 1);
    const d = new Door(entry);
    d.set(true, 'pull');
    d.step(CQB.swing * 0.6);
    expect(d.passable).toBe(false);
    d.step(CQB.swing * 0.15);
    expect(d.passable).toBe(true);
  });
  it('다 열리기까지의 시간은 어느 쪽이든 같다', () => {
    const ends = (['push', 'pull'] as const).map((dir) => {
      const d = new Door(entry);
      d.set(true, dir);
      d.step(CQB.swing);
      return d.state;
    });
    expect(ends).toEqual(['open', 'open']);
  });
  it('닫히던 문을 도로 열어도 돌던 방향이 뒤집히지 않는다', () => {
    const d = new Door(entry);
    d.set(true, 'pull', { x: -48, z: 0.4 });
    d.step(9);
    d.set(false);
    d.step(CQB.swing * 0.3);
    d.set(true, 'push', { x: -45, z: -0.4 });
    expect([d.dir, d.hinge, d.swings]).toEqual(['pull', entry.hinge, -1]);
  });
  it('잠긴 문은 밀어도 당겨도 열리지 않는다', () => {
    const d = new Door(DOORS.find((q) => q.gate)!);
    expect([d.set(true, 'push'), d.set(true, 'pull'), d.dir]).toEqual([false, false, 'push']);
  });
});

describe('드러나는 정도', () => {
  it('닫혀 있거나 덜 열렸으면 0, 활짝 밀면 1이다', () => {
    const d = new Door(entry);
    expect(d.exposed).toBe(0);
    d.set(true);
    d.step(CQB.swing * 0.4);
    expect(d.exposed).toBe(0);
    d.step(9);
    expect(d.exposed).toBe(1);
  });
  it('같은 만큼 열렸을 때 당긴 문이 언제나 덜 드러낸다', () => {
    const [push, pull] = [new Door(entry), new Door(entry)];
    push.set(true, 'push');
    pull.set(true, 'pull');
    for (let t = 0; t <= CQB.swing; t += DT) {
      push.step(DT);
      pull.step(DT);
      if (push.passable) expect(pull.exposed).toBeLessThan(push.exposed);
    }
    expect(pull.exposed).toBeCloseTo(1 - CQB.pull.cover);
  });
  it('문에서 떨어지면 임무의 노출 수치도 0이 된다', () => {
    const { m, s, go } = battle();
    put(s, -48, 0);
    m.use(s);
    go(1);
    expect(m.exposure(s.player)).toBe(1);
    put(s, -54, 0);
    expect(m.exposure(s.player)).toBe(0);
  });
});

describe('문 앞에서', () => {
  it('닫힌 문을 바라보면 고를 수 있고, 등지거나 열려 있거나 잠겼으면 없다', () => {
    const { m, s, go } = battle();
    put(s, -48, 0);
    expect(m.prompt(s)).toBe(door(m, 'entry'));
    put(s, -48, 0, Math.PI / 2);
    expect(m.prompt(s)).toBeNull();
    put(s, -48, 0);
    m.use(s, 'pull');
    go(1);
    expect(m.prompt(s)).toBeNull();
    put(s, -27, 10);
    expect(m.doorNear(s.player)!.locked).toBe(true);
    expect(m.prompt(s)).toBeNull();
  });
  it('밀면 제자리에 서 있고, 당기면 0.55m 물러난다', () => {
    const moved = (mode: DoorDir): number => {
      const { m, s, go } = battle();
      put(s, -48, 0);
      m.use(s, mode);
      go(0.5);
      return s.player.x + 48;
    };
    expect(moved('push')).toBeCloseTo(0);
    expect(moved('pull')).toBeCloseTo(-CQB.pull.back, 2);
  });
  it('등 뒤가 막혔으면 물러날 수 있는 만큼만 물러난다', () => {
    const { m, s, go } = battle();
    put(s, -48, 0);
    s.solids.push({ x0: -49, y0: 0, z0: -2, x1: -48.6, y1: 2, z1: 2, mat: 'wood' });
    m.use(s, 'pull');
    go(0.5);
    expect(s.player.x).toBeGreaterThan(-48.3);
    expect(s.player.x).toBeLessThan(-48.1);
  });
  it('멀리서 부른 문은 플레이어를 움직이지 않는다', () => {
    const { m, s, go } = battle();
    expect(m.openDoor(s, 'entry', 'pull')).toBe(door(m, 'entry'));
    const { x } = s.player;
    go(0.5);
    expect(s.player.x).toBeCloseTo(x);
  });
  it('당긴 문은 민 문보다 늦게 시야와 길이 트인다', () => {
    const clear = (mode: DoorDir): number => {
      const { m, s } = battle();
      put(s, -48, 0);
      m.use(s, mode);
      for (let t = 0; t < 2; t += DT) {
        s.step(DT, { ...idleInput(), yaw: EAST });
        if (!blocked({ x: -48, y: 1.4, z: 0 }, { x: -44, y: 1.4, z: 0 }, s.solids)) return t;
      }
      return 9;
    };
    expect(clear('pull') - clear('push')).toBeGreaterThan(0.1);
    expect(clear('pull')).toBeLessThan(CQB.swing);
  });
  it('여는 사건에 방향이 실리고, 예전 칸은 그대로다', () => {
    const { m, s } = battle();
    put(s, -48, 0);
    m.use(s, 'pull');
    m.openDoor(s, 'store');
    const ev = m.events.filter((e) => e.t === 'door');
    expect(ev.map((e) => e.t === 'door' && [e.open, e.mine, e.dir])).toEqual([[true, true, 'pull'], [true, true, 'push']]);
  });
  it('열린 문은 어느 키로든 닫힌다', () => {
    for (const mode of ['push', 'pull'] as const) {
      const { m, s, go } = battle();
      put(s, -48.6, 0);
      m.use(s);
      go(1);
      expect(m.use(s, mode)).toBe(true);
      expect(door(m, 'entry').state).toBe('closing');
    }
  });
});

describe('소리', () => {
  /** 문에서 gap만큼 떨어진 적이 움직이기까지. 듣지 못하면 -1. */
  const wakes = (mode: DoorDir, gap: number, seed = 5): number => {
    const { m, s } = battle(seed);
    const foe = m.foes[0]!;
    for (const f of m.foes) if (f !== foe) f.who.alive = false;
    Object.assign(foe.who, { x: -46.5 + gap, z: 0 });
    // 벽에 막히지 않게 문만 남긴다
    s.solids.length = 0;
    put(s, -48, 0);
    m.use(s, mode);
    return foe.wakeT;
  };
  it('민 문은 11m, 당긴 문은 그 0.65배까지 들린다', () => {
    expect(wakes('push', 10.5)).toBeGreaterThan(0);
    expect(wakes('push', 11.5)).toBe(-1);
    expect(wakes('pull', CQB.hear.door * CQB.pull.noise - 0.2)).toBeGreaterThan(0);
    expect(wakes('pull', CQB.hear.door * CQB.pull.noise + 0.2)).toBe(-1);
  });
  it('당긴 문 소리를 들은 적은 0.3초 늦게 움직인다', () => {
    for (const seed of [1, 5, 9]) expect(wakes('pull', 5, seed) - wakes('push', 5, seed)).toBeCloseTo(CQB.pull.delay);
  });
  it('적이 여는 문은 늘 자기 앞으로 민다', () => {
    const { m, s, go } = battle();
    put(s, -54, 0);
    const foe = m.foes.find((f) => !f.def.hold)!;
    for (const f of m.foes) if (f !== foe) f.who.alive = false;
    const d = door(m, 'guard');
    foe.who.brain!.path = [{ x: d.def.x, y: 0, z: d.def.z + 2 }];
    foe.who.brain!.repathT = 9;
    Object.assign(foe.who, { x: d.def.x, z: d.def.z - 1 });
    const ev = go(0.1).filter((e) => e.t === 'door');
    expect(ev.map((e) => e.t === 'door' && [e.mine, e.dir])).toEqual([[false, 'push']]);
    expect(d.swings).toBe(1);
  });
  it('미는 키와 당기는 키는 E와 Q다', () => {
    expect([MG_KEY, DOOR_PULL_KEY]).toEqual(['KeyE', 'KeyQ']);
  });
});
