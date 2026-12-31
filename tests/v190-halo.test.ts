import { describe, expect, it } from 'vitest';
import { CRISIS } from '../src/core/crisis';
import { GARAGE, GETAWAY, Getaway, ROUTE_LEN, routeAt } from '../src/core/getaway';
import { HALO, Halo, verdictOf } from '../src/core/halo';
import { mulberry32 } from '../src/core/math';
import { COVER, FAIL_TEXT, MOUNT, MountainStealth, RADIO, type MountEvent } from '../src/core/mountain';
import { buildMountain, massif, SITE, trail } from '../src/core/mountmap';
import { NESTS, nests, OFFZONE, OffZone, zoneRadius } from '../src/core/offzone';
import { makeNav, Sim } from '../src/core/sim';

const DT = 1 / 30;
const land = massif();
const layout = buildMountain();
const nav = makeNav(layout);
const start = (seed = 7, faulty = false) => {
  const rng = mulberry32(seed);
  const m = new MountainStealth(land, layout.lamps, rng);
  m.rig(new Halo(rng), new OffZone(mulberry32(seed + 90)), new Getaway(mulberry32(seed + 40)));
  m.halo!.faulty = faulty;
  const sim = new Sim(layout, nav, 7, false, undefined, 0, m);
  m.setup(sim);
  sim.player.spawnAt = -99;
  return { m, sim };
};
type Run = ReturnType<typeof start>;
function run({ m, sim }: Run, sec: number, each: () => void | boolean = () => {}): MountEvent[] {
  const log: MountEvent[] = [];
  for (let t = 0; t < sec; t += DT) {
    if (each() === false) break;
    if (m.aloft) m.fly(sim, DT);
    else m.step(sim, DT);
    log.push(...m.events.splice(0));
  }
  return log;
}
/** 초록 불에 뛰어 착지 지점으로 몸을 기울이고, 띠 안에서 펴고, 찢기면 예비를 편다 */
const pilot = ({ m }: Run, openAt = 300, home = true) => (): boolean => {
  if (m.cabin) m.leap();
  else {
    if (m.halo!.phase === 'freefall' && !m.halo!.opened && m.alt < openAt) m.deploy();
    if (m.halo!.mainFailed) m.reserve();
    const [dx, dz] = [m.lz.x - m.mark.x, m.lz.z - m.mark.z];
    const d = Math.hypot(dx, dz) || 1;
    if (home) m.steer((dx / d) * Math.min(1, d / 12), (dz / d) * Math.min(1, d / 12), m.alt < 60);
  }
  return m.phase === 'drop';
};
const halos = (log: MountEvent[]): string[] => log.flatMap((e) => (e.t === 'halo' ? [e.e.t === 'hit' || e.e.t === 'crisis' ? e.e.e : e.e.t] : []));
const said = (log: MountEvent[]): string[] => log.flatMap((e) => (e.t === 'radio' ? [e.line] : []));

describe('기내에서 램프로', () => {
  it('하늘이 아니라 수송기 안에서 시작하고, 저절로 떨어지지 않는다', () => {
    const s = start();
    expect([s.m.cabin, s.m.halo!.phase, s.m.phase]).toEqual([true, 'cabin', 'drop']);
    const { y } = s.m;
    run(s, 1.2);
    expect(s.m.y).toBeCloseTo(y, 5);
    expect(s.m.descent).toBe(0);
  });
  it('램프가 열리고, 맞고, 초록 불이 켜지는 차례로 온다', () => {
    const s = start();
    const log = halos(run(s, 20, () => s.m.cabin)).filter((e) => e !== 'beep');
    expect(log).toEqual(['ramp', 'hit', 'cry', 'stall', 'burst', 'dark', 'low', 'burst', 'green', 'shout', 'bail', 'jump']);
  });
  it('기내에서 8초에서 12초를 보낸다', () => {
    const s = start();
    let t = 0;
    run(s, 20, () => ((t += DT), s.m.cabin));
    expect(t).toBeGreaterThan(8);
    expect(t).toBeLessThanOrEqual(12.1);
    const q = start(3);
    let u = 0;
    run(q, 20, () => ((u += DT), q.m.leap(), q.m.cabin));
    expect(u).toBeGreaterThanOrEqual(8);
  });
  it('초록 불 전에는 뛰지 못하고, 켜지면 뛴다', () => {
    const s = start();
    run(s, HALO.green - 0.4);
    expect(s.m.leap()).toBe(false);
    run(s, 0.6);
    expect(s.m.leap()).toBe(true);
    expect(s.m.halo!.phase).toBe('freefall');
    expect(said(s.m.events)).toContain(RADIO.jump[1]);
  });
  it('맞은 기체는 처지지만 뛰어내릴 높이는 남는다', () => {
    const s = start();
    const { y } = s.m;
    run(s, HALO.green);
    expect(y - s.m.y).toBeGreaterThan(8);
    expect(y - s.m.y).toBeLessThanOrEqual(CRISIS.sag);
    expect(s.m.alt).toBeGreaterThan(560);
  });
  it('초록 불이 켜질 때 착지 지점에서 정해진 거리에 있다', () => {
    for (let seed = 1; seed <= 12; seed++) {
      const s = start(seed);
      run(s, HALO.green);
      expect(s.m.lzDist(s.m), `${seed}`).toBeGreaterThan(MOUNT.away[0] - 8);
      expect(s.m.lzDist(s.m), `${seed}`).toBeLessThan(MOUNT.away[1] + 8);
      expect(OffZone.beyond(s.m, s.m.alt), `${seed}`).toBe(0);
    }
  });
});

describe('손으로 하는 산개', () => {
  it('산개하지 않으면 낙하산은 저절로 펴지지 않고, 추락한다', () => {
    const s = start();
    const log = run(s, 60, () => (s.m.leap(), s.m.phase === 'drop'));
    expect([s.m.phase, s.m.why]).toEqual(['failed', 'crash']);
    expect(s.m.fallen).toBe(true);
    expect(s.sim.player.hp).toBe(0);
    expect(log.some((e) => e.t === 'canopy' || e.t === 'land')).toBe(false);
  });
  it('초록 띠 안에서 펴면 살아서 내린다', () => {
    for (let seed = 1; seed <= 20; seed++) {
      const s = start(seed);
      run(s, 90, pilot(s));
      expect(s.m.phase, `${seed}`).toBe('infil');
      expect(s.m.halo!.phase, `${seed}`).toBe('ground');
      expect(s.sim.player.hp, `${seed}`).toBeGreaterThan(60);
    }
  });
  it('자유 낙하에서 몸을 기울여, 스무 시드 가운데 열여섯은 원 안에 내린다', () => {
    let inside = 0;
    for (let seed = 1; seed <= 20; seed++) {
      const s = start(seed);
      run(s, 90, pilot(s, HALO.band[1]));
      if (s.m.inside) inside++;
    }
    expect(inside).toBeGreaterThanOrEqual(16);
  });
  it('고도계: 띠보다 높으면 기다리고, 띠 안이면 펴고, 아래면 늦다', () => {
    expect([verdictOf(HALO.band[1] + 1), verdictOf(HALO.band[1]), verdictOf(HALO.band[0]), verdictOf(HALO.band[0] - 1)]).toEqual(['high', 'ok', 'ok', 'low']);
  });
  it('띠에 들면 한 번 알리고, 낮아질수록 다급하게 울린다', () => {
    const s = start();
    const log = halos(run(s, 60, () => (s.m.leap(), s.m.phase === 'drop')));
    expect(log.filter((e) => e === 'verdict')).toHaveLength(2);
    expect(log.filter((e) => e === 'beep').length).toBeGreaterThan(8);
  });
  it('한 번만 펼 수 있다', () => {
    const s = start();
    run(s, HALO.green + 4, () => void s.m.leap());
    expect([s.m.deploy(), s.m.deploy()]).toEqual([true, false]);
  });
  it('너무 높이 펴면 드러나 맞고, 띠 안에서 펴면 맞지 않는다', () => {
    const hurt = (at: number): number => {
      let hits = 0;
      for (let seed = 1; seed <= 8; seed++) {
        const s = start(seed);
        run(s, 120, pilot(s, at));
        hits += s.m.zone!.hits;
      }
      return hits;
    };
    expect(hurt(600)).toBeGreaterThan(8);
    expect(hurt(300)).toBe(0);
  });
});

describe('주 낙하산 이상과 예비산개', () => {
  it('찢기면 빨라지고, 예비를 펴면 산다', () => {
    const s = start(5, true);
    const log = run(s, 90, pilot(s));
    expect(halos(log)).toEqual(expect.arrayContaining(['deploy', 'fault', 'reserve', 'reserved']));
    expect(said(log)).toEqual(expect.arrayContaining([RADIO.fault[1], RADIO.reserved[1]]));
    expect(s.m.phase).toBe('infil');
    expect(s.m.halo).toMatchObject({ mainFailed: true, reserveLeft: 0 });
  });
  it('찢긴 채 두면 하강 속도가 도로 치솟아 추락한다', () => {
    const s = start(5, true);
    let low = Infinity;
    let after = 0;
    run(s, 90, () => {
      s.m.leap();
      if (s.m.alt < 300) s.m.deploy();
      if (s.m.halo!.opened && !s.m.halo!.mainFailed) low = Math.min(low, s.m.descent);
      if (s.m.halo!.mainFailed) after = Math.max(after, s.m.descent);
      return s.m.phase === 'drop';
    });
    expect(after).toBeGreaterThan(HALO.fatal + 10);
    expect(s.m.why).toBe('crash');
  });
  it('예비는 한 번뿐이고, 멀쩡한 낙하산 아래에서는 펴지 않는다', () => {
    const s = start();
    run(s, 60, () => (pilot(s)(), s.m.halo!.phase !== 'canopy'));
    expect(s.m.reserve()).toBe(false);
    const f = start(5, true);
    run(f, 60, () => (f.m.leap(), f.m.alt < 300 && f.m.deploy(), !f.m.halo!.mainFailed));
    expect([f.m.reserve(), f.m.reserve()]).toEqual([true, false]);
  });
  it('너무 늦게 편 예비는 살리지 못한다', () => {
    const s = start(5, true);
    run(s, 90, () => {
      s.m.leap();
      if (s.m.alt < 300) s.m.deploy();
      if (s.m.alt < 14) s.m.reserve();
      return s.m.phase === 'drop';
    });
    expect(s.m.why).toBe('crash');
  });
  it('일정한 확률로 찢긴다', () => {
    let n = 0;
    for (let i = 0; i < 2000; i++) if (new Halo(mulberry32(i)).faulty) n++;
    expect(n / 2000).toBeGreaterThan(HALO.fault - 0.06);
    expect(n / 2000).toBeLessThan(HALO.fault + 0.06);
  });
  it('검증용으로 바로 찢을 수 있다', () => {
    const s = start();
    expect(s.m.halo!.tear()).toBe(false);
    run(s, 60, () => (pilot(s)(), s.m.halo!.phase !== 'canopy'));
    expect(s.m.halo!.tear()).toBe(true);
    expect([s.m.halo!.phase, s.m.halo!.mainFailed]).toEqual(['freefall', true]);
  });
});

describe('작전 구역 이탈', () => {
  const stray = (seed = 4) => {
    const s = start(seed);
    run(s, 60, () => (pilot(s)(), s.m.halo!.phase !== 'canopy'));
    Object.assign(s.m, { x: SITE.drop.x - 420, z: SITE.drop.z + 60, y: land.height(SITE.drop.x - 420, SITE.drop.z + 60) + 260, vx: 0, vz: 0 });
    return s;
  };
  it('높을수록 넓고, 땅에서도 여유가 있다', () => {
    expect(zoneRadius(0)).toBe(OFFZONE.base);
    expect(zoneRadius(700)).toBeGreaterThan(MOUNT.away[1] + 60);
    expect(zoneRadius(700)).toBeGreaterThan(zoneRadius(200));
  });
  it('벗어나면 경고하고, 말미가 지나면 쏜다', () => {
    const s = stray();
    const log = run(s, OFFZONE.grace - 0.2, () => void s.m.steer(-1, 0));
    expect(log.some((e) => e.t === 'zone' && e.e.t === 'out')).toBe(true);
    expect(said(log)).toContain(RADIO.zone[1]);
    expect(s.m.zone!.shots).toBe(0);
    expect(s.sim.player.hp).toBe(100);
    run(s, 5, () => void s.m.steer(-1, 0));
    expect(s.m.zone!.shots).toBeGreaterThan(4);
    expect(s.sim.player.hp).toBeLessThan(100);
  });
  it('계속 머물면 쓰러진다', () => {
    let dead = 0;
    for (let seed = 1; seed <= 6; seed++) {
      const s = stray(seed);
      run(s, 60, () => {
        s.m.steer(-1, 0);
        s.m.y = Math.max(s.m.y, land.height(s.m.x, s.m.z) + 200);
        return s.m.phase === 'drop';
      });
      if (s.m.why === 'shot') dead++;
    }
    expect(dead).toBe(6);
  });
  it('구역으로 돌아오면 바로 멎고, 복귀를 알린다', () => {
    const s = stray();
    run(s, OFFZONE.grace + 1);
    Object.assign(s.m, { x: SITE.drop.x + 30, z: SITE.drop.z, y: SITE.drop.y + 240 });
    const { shots } = s.m.zone!;
    const log = run(s, 4);
    expect(log.some((e) => e.t === 'zone' && e.e.t === 'back')).toBe(true);
    expect(s.m.zone!.shots).toBe(shots);
    expect(said(log)).toContain(RADIO.back[1]);
  });
  it('다친 채로 내려도 낫지 않는다', () => {
    const s = start();
    run(s, 60, () => (pilot(s)(), s.m.halo!.phase !== 'canopy'));
    s.sim.player.hp = 22;
    run(s, 60, pilot(s));
    expect(s.m.phase).toBe('infil');
    expect(s.sim.player.hp).toBeLessThanOrEqual(22);
  });
  it('쏘는 자리는 땅에 붙어 있다', () => {
    expect(nests()).toHaveLength(NESTS.length);
    for (const n of nests()) expect(n.y).toBeCloseTo(land.height(n.x, n.z));
  });
  it('기존 작전 규칙만 쓰면 구역도 기내도 없다', () => {
    const m = new MountainStealth(land, layout.lamps, mulberry32(1));
    expect([m.halo, m.zone, m.wheels, m.cabin, m.riding]).toEqual([null, null, null, false, false]);
  });
});

describe('퇴출: 차량과 헬기', () => {
  const ready = (seed = 2) => {
    const s = start(seed);
    run(s, 90, pilot(s));
    s.m.watch.guards.length = 0;
    s.m.arm();
    Object.assign(s.sim.player, { x: SITE.overlook.x, z: SITE.overlook.z, y: SITE.overlook.y });
    s.m.use(s.sim);
    return s;
  };
  const drive = (s: Run) => {
    Object.assign(s.sim.player, { x: GARAGE.x + 2, z: GARAGE.z, y: land.height(GARAGE.x + 2, GARAGE.z) });
    return s.m.use(s.sim);
  };
  it('목표를 이루면 두 갈래를 알린다', () => {
    const s = ready();
    expect(said(s.m.events)).toContain(RADIO.choose[1]);
    expect(s.m.halo!.phase).toBe('exfil');
  });
  it('차 곁에서만 오를 수 있고, 오르면 달린다', () => {
    const s = ready();
    expect(s.m.canDrive(s.sim)).toBe(false);
    expect(drive(s)).toBe(true);
    expect([s.m.riding, s.m.aboard, s.m.aloft]).toEqual([true, true, true]);
    run(s, 4);
    expect(s.m.wheels!.s).toBeGreaterThan(20);
  });
  it('길은 걸을 수 있는 땅만 지나고, 끊기지 않는다', () => {
    for (let d = 0; d < ROUTE_LEN - GETAWAY.fade; d += 1) {
      const p = routeAt(d);
      const n = routeAt(d + 0.5);
      expect(Math.hypot(n.x - p.x, n.z - p.z)).toBeLessThan(0.75);
      expect(trail(p.x, p.z).gap, `${d}`).toBeLessThan(2);
      expect(land.steep(p.x, p.z), `${d}`).toBe(false);
    }
  });
  it('가만히 있어도 14초에서 24초 사이에 길 끝에 닿는다', () => {
    let won = 0;
    for (let seed = 1; seed <= 10; seed++) {
      const s = ready(seed);
      drive(s);
      s.sim.player.hp = 100;
      const from = s.m.time;
      run(s, 40, () => !s.m.over);
      if (s.m.phase === 'done') {
        won++;
        expect(s.m.time - from).toBeGreaterThan(14);
        expect(s.m.time - from).toBeLessThan(24);
      }
    }
    expect(won).toBeGreaterThan(3);
  });
  it('추격차 둘이 붙어 쏘고, 겨눠 쏘면 부서진다', () => {
    const w = new Getaway(mulberry32(3));
    w.start();
    let hits = 0;
    for (let t = 0; t < 12; t += DT) {
      const { pose } = w;
      const f = w.foes.find((c) => c.down < 0);
      const at = f && w.foePose(f);
      const eye = { x: pose.x, y: pose.y + 1.9, z: pose.z };
      const d = at && Math.hypot(at.x - eye.x, at.z - eye.z);
      w.step(DT, at ? { eye, yaw: Math.atan2(-(at.x - eye.x), -(at.z - eye.z)), pitch: Math.atan2(at.y + 1 - eye.y, d!) } : null);
      hits += w.events.splice(0).filter((e) => e.t === 'mine' && e.hit).length;
    }
    expect(w.downs).toBe(GETAWAY.foes);
    expect(hits).toBeGreaterThanOrEqual(GETAWAY.foes * Math.ceil(GETAWAY.hp / GETAWAY.hit));
  });
  it('연막은 셋이고, 가리는 동안 거의 맞지 않는다', () => {
    const hits = (veil: boolean): number => {
      let n = 0;
      for (let seed = 1; seed <= 12; seed++) {
        const w = new Getaway(mulberry32(seed));
        w.start();
        for (let t = 0; t < 14; t += DT) {
          if (veil) w.smoke();
          w.step(DT, null);
          n += w.events.splice(0).filter((e) => e.t === 'theirs' && e.hit).length;
        }
        if (veil) expect(w.smokes).toBeLessThan(GETAWAY.smoke);
      }
      return n;
    };
    expect(hits(true)).toBeLessThan(hits(false) * 0.6);
  });
  it('부서진 발사대가 길을 막으면 비켜 간다', () => {
    const w = new Getaway(mulberry32(1));
    const at = routeAt(60);
    w.wreck = { x: at.x, z: at.z };
    const p = w.poseAt(60);
    expect(Math.hypot(p.x - at.x, p.z - at.z)).toBeGreaterThan(3.8);
    expect(w.poseAt(110).x).toBeCloseTo(routeAt(110).x, 5);
  });
  it('헬기는 지금처럼 부르면 오고, 문의 사수가 몰려오는 보초를 쓰러뜨린다', () => {
    const s = start(2);
    run(s, 90, pilot(s));
    s.m.arm();
    s.m.watch.sound(s.sim);
    Object.assign(s.sim.player, { x: SITE.pad.x - 4.4, z: SITE.pad.z, y: SITE.pad.y });
    s.m.use(s.sim);
    const before = s.m.watch.left;
    const log = run(s, 24, () => {
      s.sim.player.hp = 100;
      s.m.watch.guards.slice(0, 3).forEach((g, i) => g.who.alive && Object.assign(g.who, { x: SITE.pad.x - 14 - i * 2, z: SITE.pad.z + 2, y: land.height(SITE.pad.x - 14 - i * 2, SITE.pad.z + 2) }));
    });
    expect(s.m.helo).toBe('ready');
    expect(log.filter((e) => e.t === 'cover').length).toBeGreaterThan(5);
    expect(s.m.watch.left).toBeLessThan(before);
    expect(COVER.range).toBeGreaterThan(40);
  });
  it('차에서 쓰러지면 진다', () => {
    const s = ready();
    drive(s);
    s.sim.player.hp = 1;
    run(s, 30, () => !s.m.over);
    expect([s.m.phase, s.m.why, s.m.fallen]).toEqual(['failed', 'down', true]);
  });
  it('실패 문구가 갖춰져 있다', () => {
    expect(FAIL_TEXT.crash).toMatch(/추락/);
    expect(FAIL_TEXT.shot).toMatch(/니다$/);
  });
});
