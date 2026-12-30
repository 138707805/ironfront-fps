import { describe, expect, it } from 'vitest';
import { idleInput, makeNav, Sim } from '../src/core/sim';
import { TrenchMission } from '../src/core/trench';
import {
  altAt, cornersBetween, GUARD_TANK, KNOTS, lineUp, MOUTHS, mouthFor, NET_HALF, PATH, pathAt, pathOf, RAID, raidDamage, rayNear, sideOf, SITE_WAVE, TrenchDefense, waveOf,
  type RaidDrone, type RaidEvent, type RaidMode,
} from '../src/core/trenchcuas';
import { buildTrench, DEPTH, DUGOUTS, inTrench, LINE, underRoof } from '../src/core/trenchmap';

const layout = buildTrench();
const nav = makeNav(layout);
const DT = 1 / 30;
function field(seed = 5): { m: TrenchDefense; sim: Sim } {
  const m = new TrenchDefense(seed);
  const sim = new Sim(layout, nav, 7, false, undefined, 0, m);
  m.setup(sim);
  m.waves = false;
  sim.player.spawnAt = -99;
  return { m, sim };
}
const put = (sim: Sim, x: number, z: number, y = 0): void => void Object.assign(sim.player, { x, y, z, vx: 0, vy: 0, vz: 0 });
/** 규칙만 돌리며 드론이 지나온 상태와 자리를 적는다 */
function fly(m: TrenchDefense, sim: Sim, sec: number, each: (t: number) => void = () => {}): { log: RaidEvent[]; modes: RaidMode[]; trail: { x: number; y: number; z: number; mode: RaidMode; eta: number; hot: boolean }[] } {
  const log: RaidEvent[] = [];
  const modes: RaidMode[] = [];
  const trail: { x: number; y: number; z: number; mode: RaidMode; eta: number; hot: boolean }[] = [];
  for (let t = 0; t < sec; t += DT) {
    m.step(sim, DT);
    m.events.length = 0;
    log.push(...m.out.splice(0));
    const d = m.raid[0];
    if (d) {
      if (modes.at(-1) !== d.mode) modes.push(d.mode);
      trail.push({ x: d.x, y: d.y, z: d.z, mode: d.mode, eta: d.eta, hot: d.hot });
    }
    each(t);
  }
  return { log, modes, trail };
}
const has = <T extends RaidEvent['t']>(log: RaidEvent[], t: T): Extract<RaidEvent, { t: T }>[] => log.filter((e): e is Extract<RaidEvent, { t: T }> => e.t === t);
/** 그물 없는 입구로 들어오게 한다 */
const bare = (m: TrenchDefense): void => void m.nets.fill(false);

describe('참호의 길', () => {
  it('길의 길이는 중심선의 마디를 모두 더한 것이다', () => {
    const sum = LINE.slice(1).reduce((n, [x, z], i) => n + Math.hypot(x - LINE[i]![0], z - LINE[i]![1]), 0);
    expect(PATH).toBeCloseTo(sum);
    expect(KNOTS).toHaveLength(LINE.length);
  });
  it('길 위의 모든 자리가 참호 안이다', () => {
    for (let s = 0; s <= PATH; s += 0.5) {
      const { x, z } = pathAt(s);
      expect(inTrench(x, z), `${s}`).toBe(true);
    }
  });
  it('자리에서 길이로, 길이에서 자리로 되돌아온다', () => {
    for (let s = 0; s <= PATH; s += 3.7) {
      const { x, z } = pathAt(s);
      expect(pathOf(x, z).s).toBeCloseTo(s, 3);
      expect(pathOf(x, z).off).toBeLessThan(1e-6);
    }
  });
  it('참호 옆구리의 엄폐호도 가까운 길로 이어진다', () => {
    const { s, off } = pathOf(-31, 4);
    expect(pathAt(s).x).toBeCloseTo(-31);
    expect(off).toBeCloseTo(4);
  });
  it('사이에 낀 모서리를 센다', () => {
    expect(cornersBetween(2, 10)).toBe(0);
    expect(cornersBetween(2, KNOTS[3]! + 1)).toBe(3);
    expect(cornersBetween(0, PATH)).toBe(16);
  });
  it('입구는 모두 길 위에 있고 덮개에 가리지 않는다', () => {
    expect(MOUTHS.length).toBeGreaterThanOrEqual(6);
    for (const m of MOUTHS) {
      expect(pathOf(m.x, m.z).off).toBeLessThan(1e-6);
      expect(underRoof(m.x, m.z)).toBe(false);
    }
    expect(MOUTHS[0]!.net && MOUTHS.at(-1)!.net, '양 끝에는 그물').toBe(true);
    expect(MOUTHS.filter((m) => !m.net).length).toBeGreaterThanOrEqual(2);
  });
  it.each([-61, -45, -24, 0, 18, 40, 62])('x=%d에 있으면 뒤나 앞 12~46m 입구로 들어온다', (x) => {
    const { s } = pathOf(x, 0);
    for (const roll of [0, 0.4, 0.8, 0.99]) {
      const far = Math.abs(mouthFor(s, roll).s - s);
      expect(far).toBeGreaterThanOrEqual(12);
      expect(far).toBeLessThanOrEqual(46);
    }
  });
  it('참호를 덮은 천장은 위로 넘고 나머지는 낮게 난다', () => {
    expect(altAt(-17, -9, 1.5)).toBeGreaterThan(2.7);
    expect(altAt(0, 0, 1.5)).toBe(1.5);
    expect(altAt(-31, 0, 1.5), '옆구리 엄폐호 앞').toBe(1.5);
  });
});

describe('침투', () => {
  it('멀리서 12~16m 높이, 초속 15m로 다가온다', () => {
    const { m, sim } = field();
    put(sim, -10, -4);
    m.spawn(sim.player);
    const { trail } = fly(m, sim, 6);
    const cruise = trail.slice(60);
    expect(cruise.every((d) => d.mode === 'approach')).toBe(true);
    expect(Math.min(...cruise.map((d) => d.y))).toBeGreaterThanOrEqual(12);
    const [a, b] = [trail[60]!, trail[90]!];
    expect(Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z)).toBeCloseTo(15, 0);
  });
  it('입구 위에서 가라앉아 참호 안으로 들어오고 모서리를 돌아 쫓아와 터진다', () => {
    const { m, sim } = field();
    bare(m);
    put(sim, -10, -4);
    m.spawn(sim.player, 'wireless', 'player', true);
    const { log, modes, trail } = fly(m, sim, 12);
    expect(modes.slice(0, 4)).toEqual(['approach', 'enter', 'chase', 'strike']);
    expect(has(log, 'enter')).toHaveLength(1);
    expect(has(log, 'corner').length).toBeGreaterThanOrEqual(1);
    const low = trail.filter((d) => d.mode === 'chase' && altAt(d.x, d.z, 0) === 0).slice(15);
    for (const d of low) {
      expect(inTrench(d.x, d.z)).toBe(true);
      expect(d.y).toBeGreaterThan(1);
      expect(d.y).toBeLessThan(3.6);
    }
    expect(low.some((d) => d.y < DEPTH + 0.4), '들판보다 낮게 난다').toBe(true);
    expect(has(log, 'boom')).toHaveLength(1);
    expect(sim.player.hp).toBeLessThan(60);
  });
  it('모서리에서는 잠깐 느려진다', () => {
    const { m, sim } = field();
    bare(m);
    put(sim, -10, -4);
    const d = m.spawn(sim.player, 'wireless', 'player', true);
    const pace: { s: number; corner: boolean }[] = [];
    let was = d.s;
    fly(m, sim, 9, () => {
      if (d.mode === 'chase') pace.push({ s: Math.abs(d.s - was) / DT, corner: d.cornerT > 0 });
      was = d.s;
    });
    const mean = (l: { s: number }[]): number => l.reduce((n, q) => n + q.s, 0) / l.length;
    const slow = pace.filter((q) => q.corner).slice(1);
    const fast = pace.filter((q) => !q.corner).slice(1);
    expect(slow.length).toBeGreaterThan(3);
    expect(mean(slow)).toBeLessThan(mean(fast) * 0.7);
  });
  it('플레이어가 달아나면 뒤를 쫓는다', () => {
    const { m, sim } = field();
    bare(m);
    put(sim, 0, 0);
    const d = m.spawn(sim.player, 'wireless', 'player', true);
    while (d.mode !== 'chase') fly(m, sim, DT);
    const from = d.s;
    let s = pathOf(0, 0).s;
    const away = Math.sign(s - from);
    fly(m, sim, 1.6, () => {
      s += away * 5 * DT;
      const at = pathAt(s);
      put(sim, at.x, at.z);
    });
    expect(Math.abs(d.s - from)).toBeGreaterThan(8);
    expect(Math.sign(d.s - from)).toBe(away);
  });
  it('들판에 나와 있으면 참호를 거치지 않고 바로 내리꽂는다', () => {
    const { m, sim } = field();
    put(sim, -16, 12, DEPTH);
    m.spawn(sim.player, 'wireless', 'player', true);
    const { modes, log } = fly(m, sim, 6);
    expect(modes).toContain('strike');
    expect(modes).not.toContain('enter');
    expect(has(log, 'hurt')[0]?.where).toBe('open');
  });
  it('띄운 수를 센다', () => {
    const { m, sim } = field();
    m.spawn(sim.player);
    m.spawn(sim.player, 'fiber');
    expect(m.spawned).toBe(2);
    expect(m.hot.map((d) => d.kind)).toEqual(['wireless', 'fiber']);
    expect(m.hunted).toBe(true);
  });
});

describe('경보', () => {
  it('닿기 6~10초 전에 조기경보, 2.5초 전부터 경보를 낸다', () => {
    const { m, sim } = field();
    bare(m);
    put(sim, -10, -4);
    m.spawn(sim.player);
    let early = 0;
    let alarm = 0;
    let boom = 0;
    let t = 0;
    for (; t < 24 && !boom; t += DT) {
      m.step(sim, DT);
      for (const e of m.out.splice(0)) {
        if (e.t === 'early') early = t;
        if (e.t === 'alarm') alarm ||= t;
        if (e.t === 'boom') boom = t;
      }
    }
    expect(boom - early).toBeGreaterThan(6);
    expect(boom - early).toBeLessThan(12);
    expect(boom - alarm).toBeGreaterThan(1.6);
    expect(boom - alarm).toBeLessThan(3.4);
  });
  it('도달 시간은 다가올수록 줄고 실제로 걸린 시간과 크게 다르지 않다', () => {
    const { m, sim } = field();
    bare(m);
    put(sim, 18, 5);
    const d = m.spawn(sim.player, 'fiber', 'player', true);
    const etas: number[] = [];
    let t = 0;
    for (; t < 14 && d.hot; t += DT) {
      m.step(sim, DT);
      if (d.hot) etas.push(d.eta);
    }
    expect(Math.abs(etas[0]! - t)).toBeLessThan(1.8);
    expect(etas.at(-1)!).toBeLessThan(0.3);
  });
  it('가까운 차례로 늘어놓고 거리·시간·종류·고도를 준다', () => {
    const { m, sim } = field();
    put(sim, 0, 0);
    m.spawn(sim.player);
    m.spawn(sim.player, 'fiber', 'player', true);
    fly(m, sim, 0.2);
    const [a, b] = m.incoming(sim.player);
    expect(a).toMatchObject({ kind: 'fiber', id: 1 });
    expect(a!.eta).toBeLessThan(b!.eta);
    expect(a!.dist).toBeLessThan(b!.dist);
    expect(a!.alt).toBeGreaterThan(3);
    expect(Object.keys(a!).sort()).toEqual(['alt', 'dist', 'eta', 'id', 'kind']);
  });
  it('전차로 가는 드론은 플레이어 경보에 넣지 않는다', () => {
    const { m, sim } = field();
    m.spawn(sim.player, 'wireless', 'tank');
    expect(m.incoming(sim.player)).toHaveLength(0);
    expect(m.hunted).toBe(false);
  });
  it('어느 쪽에서 오는지 시선 기준으로 준다', () => {
    const p = { x: 0, y: 0, z: 0 };
    expect(sideOf(p, 0, { x: 0, y: 0, z: -5 })).toBe(0);
    expect(sideOf(p, 0, { x: 5, y: 0, z: 0 })).toBe(90);
    expect(sideOf(p, 0, { x: -5, y: 0, z: 0 })).toBe(-90);
    expect(Math.abs(sideOf(p, -Math.PI / 2, { x: 5, y: 0, z: 0 }))).toBe(0);
  });
});

describe('엄폐와 피해', () => {
  it('참호 안에서 맞으면 크고, 숙이면 줄고, 그물과 덮개 밑이면 크게 준다', () => {
    const at = (w: Parameters<typeof raidDamage>[0], low = false): number => raidDamage(w, 1, low);
    expect(at('open')).toBeGreaterThan(at('trench'));
    expect(at('trench')).toBeGreaterThan(45);
    expect(at('trench', true)).toBeLessThan(at('trench'));
    expect(at('net')).toBeLessThan(at('trench') * 0.3);
    expect(at('roof')).toBeLessThan(at('trench') * 0.15);
  });
  it('멀수록 덜 다치고 폭발 밖에서는 다치지 않는다', () => {
    expect(raidDamage('trench', 5, false)).toBeLessThan(raidDamage('trench', 1, false));
    expect(raidDamage('open', RAID.blast + 0.1, false)).toBe(0);
  });
  it('덮개 밑으로 숨으면 놓치고 입구 앞에서 찾다가 터진다', () => {
    const { m, sim } = field();
    bare(m);
    put(sim, -31, 4);
    m.spawn(sim.player, 'wireless', 'player', true);
    const { log, modes } = fly(m, sim, 16);
    expect(modes).toContain('search');
    expect(has(log, 'lose').length).toBeGreaterThanOrEqual(1);
    const boom = has(log, 'boom')[0]!;
    expect(underRoof(boom.at.x, boom.at.z), '덮개 안으로는 못 들어온다').toBe(false);
    expect(Math.hypot(boom.at.x + 31, boom.at.z)).toBeLessThan(6);
    expect(sim.player.hp).toBeGreaterThan(90);
  });
  it('숨었다가 다시 나오면 다시 쫓는다', () => {
    const { m, sim } = field();
    bare(m);
    put(sim, -31, 4);
    const d = m.spawn(sim.player, 'wireless', 'player', true);
    while (d.mode !== 'search') fly(m, sim, DT);
    fly(m, sim, 1);
    put(sim, -26, 0);
    const { modes } = fly(m, sim, 3);
    expect(modes).toContain('chase');
    expect(d.hot).toBe(false);
    expect(sim.player.hp).toBeLessThan(80);
  });
  it('참호를 가로지르는 덮개 밑에 있으면 드론은 천장 위에서 멈춘다', () => {
    const { m, sim } = field();
    bare(m);
    const roof = DUGOUTS.find((r) => r.id === 'cover-1')!;
    put(sim, (roof.x0 + roof.x1) / 2, -9);
    m.spawn(sim.player, 'fiber', 'player', true);
    const { trail } = fly(m, sim, 16);
    for (const d of trail) if (d.hot && underRoof(d.x, d.z)) expect(d.y, `${d.x} ${d.z}`).toBeGreaterThan(2.3);
    expect(sim.player.hp).toBeGreaterThan(90);
  });
});

describe('그물과 우리', () => {
  it('그물이 덮인 입구로 가라앉으면 걸려 터지고 그물은 한 번 쓰고 없어진다', () => {
    const { m, sim } = field();
    const mouth = MOUTHS.find((q) => q.net && q.id > 0)!;
    put(sim, mouth.x + 1, mouth.z);
    const d = m.spawn(sim.player, 'wireless', 'player', true);
    Object.assign(d, { mouth, s: mouth.s, mode: 'enter', x: mouth.x, z: mouth.z, y: 6 });
    const left = m.netsLeft;
    const { log } = fly(m, sim, 2);
    expect(has(log, 'snag')[0]?.mouth).toBe(mouth.id);
    expect(m.netsLeft).toBe(left - 1);
    expect(m.nets[mouth.id]).toBe(false);
    expect(m.cuas.kills.net).toBe(1);
    expect(sim.player.hp).toBeGreaterThan(80);
  });
  it('찢어진 자리로는 그대로 들어온다', () => {
    const { m, sim } = field();
    const mouth = MOUTHS.find((q) => q.net && q.id > 0)!;
    m.nets[mouth.id] = false;
    put(sim, mouth.x + 14, mouth.z);
    const d = m.spawn(sim.player, 'wireless', 'player', true);
    Object.assign(d, { mouth, s: mouth.s, mode: 'enter', x: mouth.x, z: mouth.z, y: 6 });
    fly(m, sim, 1);
    expect(d.mode).not.toBe('gone');
    expect(d.y).toBeLessThan(2.4);
  });
  it('멀쩡한 그물 밑에 있으면 그물이 가려 준다', () => {
    const { m } = field();
    const mouth = MOUTHS.find((q) => q.net)!;
    const p = { x: mouth.x, y: 0, z: mouth.z };
    expect(m.shelter(p)).toBe('net');
    expect(m.netOver(mouth.x + NET_HALF + 0.1, mouth.z)).toBeNull();
    m.nets[mouth.id] = false;
    expect(m.shelter(p)).toBe('trench');
  });
  it('전차로 간 드론은 우리에 걸려 밖에서 터지고 판이 하나씩 떨어진다', () => {
    const { m, sim } = field();
    put(sim, 30, 0);
    const hp: number[] = [];
    for (let i = 0; i < 4; i++) {
      m.spawn(sim.player, 'wireless', 'tank', true);
      const { log } = fly(m, sim, 4);
      const e = has(log, 'cage')[0]!;
      expect(e.held).toBe(i < 3);
      expect(e.at.y).toBeGreaterThan(DEPTH + 2);
      hp.push(100 - m.tank.hp);
    }
    expect(m.tank.cage).toBe(0);
    expect(hp[2]!).toBeLessThan(30);
    expect(hp[3]! - hp[2]!, '우리가 없으면 훨씬 크다').toBeGreaterThan(hp[0]! * 3);
    expect(sim.player.hp).toBe(100);
  });
  it('우리를 쓴 전차는 참호 밖 들판에 서 있다', () => {
    expect(inTrench(GUARD_TANK.x, GUARD_TANK.z)).toBe(false);
  });
  it('수동 방호의 형편을 준다', () => {
    const { m } = field();
    expect(m.passive()).toEqual({ net: MOUTHS.filter((q) => q.net).length, dugout: DUGOUTS.length, cage: 3 });
  });
});

describe('격추', () => {
  const near = (m: TrenchDefense, sim: Sim, kind: 'wireless' | 'fiber' = 'wireless'): RaidDrone => {
    put(sim, 40, 0);
    const d = m.spawn(sim.player, kind, 'player', true);
    Object.assign(d, { x: 47, y: 5, z: -8 });
    return d;
  };
  it('소총으로 무선은 두 발, 유선은 세 발에 떨어진다', () => {
    expect(RAID.hp).toEqual({ wireless: 2, fiber: 3 });
    const { m, sim } = field();
    const d = near(m, sim);
    m.cuas.hurt(d, 1, 'guns');
    expect(d.hot).toBe(true);
    m.cuas.hurt(d, 1, 'guns');
    expect(d.mode).toBe('fall');
    const { log } = fly(m, sim, 3);
    expect(has(log, 'kill')[0]?.by).toBe('guns');
    expect(has(log, 'land')).toHaveLength(1);
    expect(m.cuas.kills.guns).toBe(1);
    expect(sim.player.hp, '떨어진 드론은 해치지 않는다').toBe(100);
  });
  it('플레이어가 쏜 총알이 드론을 스치면 맞는다', () => {
    const { m, sim } = field();
    put(sim, -45, 9);
    const d = m.spawn(sim.player, 'wireless', 'player', true);
    const eye = sim.eye(sim.player);
    Object.assign(d, { x: eye.x + 8, y: eye.y + 3, z: eye.z });
    Object.assign(sim.player, { yaw: -Math.PI / 2, pitch: Math.atan2(3, 8) });
    sim.events.push({ t: 'shot', who: sim.player, impacts: [] } as unknown as (typeof sim.events)[number]);
    m.step(sim, DT);
    expect(d.hp).toBe(1);
    m.step(sim, DT);
    expect(d.hp, '한 발은 한 번만 센다').toBe(1);
  });
  it('마지막 12m 안에서는 넉넉히 봐준다', () => {
    const eye = { x: 0, y: 0, z: 0 };
    const dir = { x: 1, y: 0, z: 0 };
    expect(rayNear(eye, dir, { x: 10, y: 1.4, z: 0 })).toBe(true);
    expect(rayNear(eye, dir, { x: 20, y: 1.4, z: 0 })).toBe(false);
    expect(rayNear(eye, dir, { x: 20, y: 0.7, z: 0 })).toBe(true);
    expect(rayNear(eye, dir, { x: -10, y: 0, z: 0 })).toBe(false);
  });
  it('끊긴 드론은 비틀거리다 떨어지고 쏜 드론은 곧장 떨어진다', () => {
    const { m, sim } = field();
    const d = near(m, sim);
    d.y = 9;
    m.cuas.kill(d, 'jam', 'gun');
    const { modes, log } = fly(m, sim, 4);
    expect(modes[0]).toBe('lost');
    expect(has(log, 'land')).toHaveLength(1);
    expect(m.raid).toHaveLength(0);
  });
  it('속은 드론은 길을 벗어나 멀리 간다', () => {
    const { m, sim } = field();
    const d = near(m, sim);
    Object.assign(d, { y: 13, vx: -10, vz: 6 });
    m.cuas.kill(d, 'jam', 'site');
    expect(d.mode).toBe('stray');
    const { trail, log } = fly(m, sim, 8);
    expect(Math.hypot(trail.at(-1)!.x - 47, trail.at(-1)!.z + 8)).toBeGreaterThan(6);
    expect(has(log, 'boom')).toHaveLength(0);
  });
});

describe('파도', () => {
  it('뒤로 갈수록 늘고 셋째부터 유선이 섞인다', () => {
    const size = (n: number): number => waveOf(n).wireless + waveOf(n).fiber;
    for (let n = 1; n < 6; n++) expect(size(n + 1)).toBeGreaterThanOrEqual(size(n));
    expect(waveOf(1).fiber + waveOf(2).fiber).toBe(0);
    expect(waveOf(3).fiber).toBeGreaterThan(0);
    expect(waveOf(99)).toEqual(waveOf(5));
    expect(lineUp(4)).toEqual(['wireless', 'wireless', 'fiber', 'fiber']);
  });
  it('첫 파도는 8초 뒤에 오고 셋째부터 거점 재머가 스스로 켜진다', () => {
    const { m, sim } = field();
    m.waves = true;
    put(sim, -61, 4);
    const { log } = fly(m, sim, RAID.first + 0.5);
    expect(has(log, 'wave')).toEqual([{ t: 'wave', no: 1, wireless: 1, fiber: 0 }]);
    expect(m.cuas.site.auto).toBe(false);
    while (m.wave < SITE_WAVE) m.startWave();
    expect(m.cuas.site.auto).toBe(true);
  });
  it('한꺼번에 여섯을 넘기지 않는다', () => {
    const { m, sim } = field();
    m.waves = true;
    put(sim, -61, 4);
    let most = 0;
    fly(m, sim, 90, () => (most = Math.max(most, m.hot.length)));
    expect(m.wave).toBeGreaterThanOrEqual(3);
    expect(most).toBeLessThanOrEqual(RAID.max);
    expect(sim.player.alive, '덮개 밑에서는 오래 버틴다').toBe(true);
  });
  it('같은 씨앗이면 똑같이 온다', () => {
    const go = (): string => {
      const { m, sim } = field(9);
      m.waves = true;
      put(sim, -45, 9);
      return JSON.stringify(fly(m, sim, 20).trail.filter((_, i) => i % 40 === 0));
    };
    expect(go()).toBe(go());
  });
});

describe('기존 참호 미션', () => {
  it('맴도는 드론은 새 미션에서만 끈다', () => {
    const old = new TrenchMission(5);
    const sim = new Sim(layout, nav, 7, false, undefined, 0, old);
    old.setup(sim);
    for (let t = 0; t < 12; t += DT) old.step(sim, DT);
    expect(old.drones.some((d) => d.role === 'hunter')).toBe(true);
    const { m, sim: s2 } = field();
    fly(m, s2, 12);
    expect(m.drones.some((d) => d.role === 'hunter')).toBe(false);
  });
  it('네 반응을 모두 보고 동쪽 엄폐호에 닿으면 이긴다', () => {
    const { m, sim } = field();
    for (const k of ['flee', 'rifle', 'jammer', 'tank'] as const) m.seen.add(k);
    const goal = DUGOUTS.at(-1)!;
    put(sim, (goal.x0 + goal.x1) / 2, 4);
    m.step(sim, DT);
    expect(m.done).toBe(true);
    expect(idleInput().fire).toBe(false);
  });
});
