import { describe, expect, it } from 'vitest';
import { AA_SITES, HELO } from '../src/core/heloguns';
import { Guideway } from '../src/core/guideway';
import { mulberry32 } from '../src/core/math';
import { FAIL_TEXT, MOUNT, MountainStealth, MountainTel, RADIO, type MountainOp, type MountEvent } from '../src/core/mountain';
import { buildMountain, massif, SITE } from '../src/core/mountmap';
import { PLANT } from '../src/core/plantmotion';
import { lookout, LOOKOUT, Raid, RAID, RAID_STAGES, STAGE_NAME, type RaidEvent, type SiteId } from '../src/core/raid';
import { makeNav, Sim } from '../src/core/sim';
import { blocked } from '../src/core/solids';
import { BOMB } from '../src/core/stealth';
import { BODY, C4, LURE, MARK } from '../src/core/tactics';
import { heloState, idleHelo, idleRaid, raidState, chore, raidPanel } from '../src/missions/raid';

const DT = 1 / 30;
const land = massif();
const layout = buildMountain();
const nav = makeNav(layout);
type Kind = 'stealth' | 'tel';
const KINDS = ['stealth', 'tel'] as const;
const KEYS = Object.keys(RADIO) as (keyof typeof RADIO)[];
/** 내려선 자리에서 시작하는 복합 임무 */
const start = <K extends Kind>(op: K, seed = 7) => {
  const rng = mulberry32(seed);
  const m = (op === 'stealth' ? new MountainStealth(land, layout.lamps, rng) : new MountainTel(land, layout.lamps, rng)) as K extends 'stealth' ? MountainStealth : MountainTel;
  // 앞의 시험이 세운 시설이 남지 않게 판마다 제 상자를 쓴다
  const sim = new Sim({ ...layout, solids: Object.assign([...layout.solids], { land }) }, nav, 7, false, undefined, 0, m);
  m.setup(sim);
  sim.player.spawnAt = -99;
  const raid = new Raid(op, land, mulberry32(seed + 1));
  m.brief(raid, sim);
  const log: MountEvent[] = [];
  const f = {
    m: m as MountainOp & { plant?: number; stage?: string }, own: m, sim, raid, log,
    put: (x: number, z: number, yaw = 0): void => void Object.assign(sim.player, { x, y: land.height(x, z), z, yaw, pitch: 0, vx: 0, vy: 0, vz: 0 }),
    at: (id: SiteId, off = 1.7): void => {
      const s = raid.site(id)!;
      f.put(s.x - off, s.z);
    },
    run: (sec: number, each?: () => void | boolean): MountEvent[] => {
      const from = log.length;
      for (let t = 0; t < sec - 1e-6; t += DT) {
        if (each?.() === false) break;
        sim.time += DT;
        if (m.aloft) m.fly(sim, DT);
        else m.step(sim, DT);
        log.push(...m.events.splice(0));
      }
      return log.slice(from);
    },
    /** 보초를 멀리 치워 규칙만 본다 */
    calm: (): void => m.watch.guards.forEach((g, i) => {
      Object.assign(g.who, { x: -80 + i, z: -60, y: land.height(-80 + i, -60) });
      Object.assign(g, { route: [[-80 + i, -60]], leg: 0 });
    }),
    land: (): void => {
      while (m.phase === 'drop') {
        Object.assign(m, { x: SITE.drop.x, z: SITE.drop.z });
        f.run(1);
      }
      f.put(SITE.drop.x, SITE.drop.z);
      sim.player.hp = 100;
    },
    heard: (): string[] => log.flatMap((e) => (e.t === 'radio' ? KEYS.filter((k) => RADIO[k][1] === e.line) : [])),
    raids: (): RaidEvent[] => log.flatMap((e) => (e.t === 'raid' ? [e.e] : [])),
    to: (stage: (typeof RAID_STAGES)[number]): void => {
      if (m.phase === 'drop') f.land();
      f.calm();
      while (!['strike', stage].includes(raid.stage) && raid.skip(m));
      f.run(DT);
    },
    /** 손을 대고 있기 */
    work: (sec: number): void => {
      f.run(sec, () => void (m.holding = true));
      m.holding = false;
    },
    win: (): void => {
      if (op === 'stealth') {
        f.put(f.own.at.x - 1.5, f.own.at.z);
        const s = m as unknown as MountainStealth;
        s.arm();
        f.put(SITE.overlook.x, SITE.overlook.z);
        s.blow(sim);
      } else (m as unknown as { wreck?: () => void }).wreck?.();
      f.run(DT);
    },
  };
  return f;
};
/** 착륙장에서 헬기에 오른다 */
const board = (f: ReturnType<typeof start>): void => {
  f.raid.settle(f.m);
  f.put(SITE.pad.x - 4.4, SITE.pad.z);
  f.m.call();
  f.run(60, () => f.m.helo !== 'ready');
  expect(f.m.board(f.sim)).toBe(true);
};

describe('켜지 않으면 원래의 짧은 작전이다', () => {
  it.each(KINDS)('%s: brief를 부르지 않으면 늘어난 규칙이 없다', (op) => {
    const m = op === 'stealth' ? new MountainStealth(land, layout.lamps, mulberry32(7)) : new MountainTel(land, layout.lamps, mulberry32(7));
    expect([m.raid, m.primed]).toEqual([null, false]);
  });
});

describe('여섯 단계', () => {
  it('차례와 이름', () => expect(RAID_STAGES.map((s) => STAGE_NAME[s])).toEqual(['침투', '정찰', '교란 공작', '주표적', '역습', '퇴출']));
  it.each(KINDS)('%s: 내려서면 정찰이 시작된다', (op) => {
    const f = start(op);
    expect([f.raid.stage, f.raid.no]).toEqual(['insert', 1]);
    f.land();
    expect([f.raid.stage, f.raid.no]).toEqual(['recon', 2]);
    expect(f.heard()).toContain('recon');
  });
  it.each(KINDS)('%s: 단계는 되돌아가지 않고 한 번씩만 알린다', (op) => {
    const f = start(op);
    f.to('strike');
    f.raid.settle(f.m);
    f.raid.landed(f.m);
    f.run(0.1);
    expect(f.raid.stage).toBe('exfil');
    const names = f.raids().flatMap((e) => (e.t === 'stage' ? [e.stage] : []));
    expect(new Set(names).size).toBe(names.length);
  });
  it.each(KINDS)('%s: 할 일 목록이 단계마다 하나 이상이고, 마친 것은 표시된다', (op) => {
    const f = start(op);
    expect(new Set(f.raid.objectives.map((o) => o.stage)).size).toBe(6);
    expect(f.raid.objectives.filter((o) => o.done)).toHaveLength(0);
    f.to('strike');
    const done = f.raid.objectives.filter((o) => o.done).map((o) => o.id);
    expect(done).toEqual(expect.arrayContaining(['land', 'recon', 'relay', op === 'stealth' ? 'generator' : 'radar']));
    expect(done).not.toContain('main');
  });
  it.each(KINDS)('%s: 선택 목표가 셋이다', (op) => expect(start(op).raid.objectives.filter((o) => o.optional).map((o) => o.id)).toEqual(['intel', 'aa1', 'aa2']));
  it('두 작전의 공작이 다르다', () => expect(KINDS.map((op) => start(op).raid.sites.map((s) => s.id))).toEqual([['relay', 'generator', 'intel', 'aa1', 'aa2'], ['relay', 'radar', 'intel', 'aa1', 'aa2']]));
  it('늘어난 임무만큼 시간을 더 준다', () => {
    expect(start('stealth').own.lockdown).toBeGreaterThanOrEqual(RAID.lockdown + 60);
    expect(start('tel').own.countdown).toBeGreaterThan(RAID.launch);
  });
  it('자동 검증이 단계를 하나씩 건너뛴다', () => {
    const f = start('stealth');
    expect(f.raid.skip(f.m)).toBe(false);
    f.land();
    const seen: string[] = [f.raid.stage];
    while (f.raid.skip(f.m)) seen.push(f.raid.stage);
    expect(seen).toEqual(['recon', 'sabotage', 'sabotage', 'strike']);
  });
});

describe('시설의 자리', () => {
  const all = KINDS.flatMap((op) => start(op).raid.sites.map((s) => [op, s.id, s] as const));
  it.each(all)('%s의 %s에는 걸어갈 수 있다', (_op, _id, s) => {
    const n = nav.nodes[nav.nearest(s)]!;
    expect(Math.hypot(n.x - s.x, n.z - s.z)).toBeLessThan(RAID.reach);
    const path = nav.path(nav.nearest(SITE.drop), nav.nearest(s));
    expect(path.length).toBeGreaterThan(0);
  });
  it.each(all)('%s의 %s는 땅에 서 있고 길을 막는 상자가 있다', (op, id, s) => {
    expect(s.y).toBeCloseTo(land.height(s.x, s.z), 6);
    const f = start(op);
    expect(blocked({ x: s.x - 4, y: s.y + 0.8, z: s.z }, { x: s.x + 4, y: s.y + 0.8, z: s.z }, f.raid.solids()), id).toBe(true);
  });
  it('대공 진지는 헬기를 쏘는 바로 그 진지다', () => {
    const { raid } = start('stealth');
    expect(['aa1', 'aa2'].map((id) => raid.site(id as SiteId)!).map(({ x, z }) => ({ x, z }))).toEqual([...AA_SITES]);
  });
  it('감시 자리는 계곡보다 높다', () => {
    expect(lookout(land)).toEqual({ ...LOOKOUT, y: land.height(LOOKOUT.x, LOOKOUT.z) });
    expect(lookout(land).y).toBeGreaterThan(SITE.depot.y + 2);
  });
});

describe('정찰', () => {
  it('겨누고 있으면 표식되고, 다섯이면 넘어간다', () => {
    const f = start('stealth');
    f.land();
    f.calm();
    f.raid.ads = true;
    // 시설을 하나씩 가까이서 겨눈다
    for (const s of f.raid.sites) {
      f.put(s.x - 5, s.z, -Math.PI / 2);
      const eye = f.sim.eye(f.sim.player);
      f.sim.player.pitch = Math.atan2(s.y + 1.2 - eye.y, 5);
      f.run(MARK.dwell + 0.2);
    }
    expect(f.raid.marked).toBeGreaterThanOrEqual(MARK.need);
    expect(f.raid.stage).toBe('sabotage');
    expect(f.raids().filter((e) => e.t === 'mark').length).toBe(f.raid.marked);
  });
  it.each(KINDS)('%s: 감시 자리에서 쌍안경만으로 다섯 곳을 채울 수 있다', (op) => {
    const f = start(op);
    f.land();
    f.put(LOOKOUT.x, LOOKOUT.z);
    f.raid.ads = true;
    const eye = f.sim.eye(f.sim.player);
    // 보이는 쪽을 차례로 훑는다. 걷는 순찰은 따라가며 겨눈다.
    const aims = [...f.raid.sites.map((s) => () => ({ x: s.x, y: s.y + 1.2, z: s.z })), ...f.m.watch.guards.map(({ who }) => () => ({ x: who.x, y: who.y + 1.2, z: who.z }))];
    for (const aim of aims) f.run(MARK.dwell + 0.1, () => {
      const at = aim();
      f.sim.player.hp = 100;
      f.m.watch.level = 0;
      Object.assign(f.sim.player, { yaw: Math.atan2(-(at.x - eye.x), -(at.z - eye.z)), pitch: Math.atan2(at.y - eye.y, Math.hypot(at.x - eye.x, at.z - eye.z)) });
    });
    expect(f.raid.marked).toBeGreaterThanOrEqual(MARK.need);
  });
  it('스쳐 보면 표식되지 않는다', () => {
    const f = start('stealth');
    f.land();
    f.calm();
    const s = f.raid.site('relay')!;
    f.put(s.x - 5, s.z, -Math.PI / 2);
    f.run(MARK.dwell - 0.15);
    f.put(s.x - 5, s.z, Math.PI / 2);
    f.run(1);
    expect(f.raid.marked).toBe(0);
  });
  it('드론이 훑으면 그 아래가 표식된다', () => {
    const f = start('stealth');
    f.land();
    f.put(LOOKOUT.x, LOOKOUT.z);
    expect(f.raid.send(f.m, f.sim.player, f.raid.site('relay')!)).toBe(true);
    f.run(19, () => void (f.sim.player.hp = 100));
    expect(f.raid.marks.has('relay')).toBe(true);
    expect(f.raid.marked).toBeGreaterThanOrEqual(3);
    expect(f.raids().filter((e) => e.t === 'scout').map((e) => (e.t === 'scout' ? e.up : null))).toEqual([true, false]);
  });
  it('강하 중에는 드론도 돌도 없다', () => {
    const f = start('stealth');
    expect(f.raid.send(f.m, f.sim.player, { x: 0, z: 0 })).toBe(false);
    expect(f.raid.toss(f.m, f.sim)).toBe(false);
  });
  it('표식하지 않아도 공작을 하나 끝내면 넘어간다', () => {
    const f = start('stealth');
    f.land();
    f.calm();
    f.at('relay');
    f.work(RAID.work + 0.3);
    expect(f.raid.stage).toBe('sabotage');
  });
});

describe('교란 공작', () => {
  it.each(['relay', 'generator', 'intel'] as const)('%s: 손을 대고 있으면 조용히 끝난다', (id) => {
    const f = start('stealth');
    f.to('sabotage');
    f.at(id);
    f.work(RAID.work - 0.4);
    expect(f.raid.site(id)!.done).toBe(false);
    f.work(0.8);
    expect(f.raid.site(id)).toMatchObject({ done: true, loud: false });
    expect(f.m.watch.level).toBe(0);
  });
  it('손을 떼면 진행이 천천히 풀린다', () => {
    const f = start('stealth');
    f.to('sabotage');
    f.at('relay');
    f.work(2.5);
    const was = f.raid.site('relay')!.work;
    f.run(1);
    expect(f.raid.site('relay')!.work).toBeCloseTo(was - RAID.slip, 2);
  });
  it('손이 닿지 않으면 되지 않는다', () => {
    const f = start('stealth');
    f.to('sabotage');
    f.at('relay', RAID.reach + 1);
    f.work(3);
    expect(f.raid.site('relay')!.work).toBe(0);
  });
  it('순서는 고를 수 있다: 발전기부터 해도 된다', () => {
    const f = start('stealth');
    f.to('sabotage');
    for (const id of ['generator', 'relay'] as const) {
      expect(f.raid.open).toBe(false);
      f.at(id);
      f.work(RAID.work + 0.3);
    }
    expect([f.raid.stage, f.raid.open]).toEqual(['strike', true]);
    expect(f.heard()).toContain('unlocked');
  });
  it('발전기가 멎으면 등불과 탐조등이 꺼진다', () => {
    const f = start('stealth');
    f.to('sabotage');
    expect(f.m.lit).toBe(true);
    f.at('generator');
    f.work(RAID.work + 0.3);
    expect([f.m.lit, f.m.watch.lamps.length]).toEqual([false, 0]);
    expect(f.heard()).toContain('dark');
  });
  it('중계기를 끊으면 들켜도 탄약고가 봉쇄되지 않는다', () => {
    const lose = (cut: boolean): boolean => {
      const f = start('stealth');
      f.to('sabotage');
      if (cut) {
        f.at('relay');
        f.work(RAID.work + 0.3);
      }
      f.put(-62, 30);
      f.m.watch.guards.length = 0;
      f.m.watch.alarm = true;
      f.own.lockdown = 2;
      f.run(4);
      return f.m.over;
    };
    expect([lose(false), lose(true)]).toEqual([true, false]);
  });
  it('총으로 부수면 빠르지만 경계가 오른다', () => {
    const f = start('stealth');
    f.to('sabotage');
    const s = f.raid.site('relay')!;
    f.put(s.x - 12, s.z, -Math.PI / 2);
    const eye = f.sim.eye(f.sim.player);
    f.sim.player.pitch = Math.atan2(s.y + 1 - eye.y, 12);
    for (let i = 0; i < RAID.shots; i++) {
      expect(s.done).toBe(false);
      f.sim.events = [{ t: 'shot', who: f.sim.player } as unknown as Sim['events'][number]];
      f.run(DT);
    }
    expect(s).toMatchObject({ done: true, loud: true });
    expect(f.m.watch.level + +f.m.watch.alarm * 100).toBeGreaterThan(20);
  });
  it('같은 총성을 두 번 세지 않는다', () => {
    const f = start('stealth');
    f.to('sabotage');
    const s = f.raid.site('relay')!;
    f.put(s.x - 12, s.z, -Math.PI / 2);
    f.sim.player.pitch = Math.atan2(s.y + 1 - f.sim.eye(f.sim.player).y, 12);
    f.sim.events = [{ t: 'shot', who: f.sim.player } as unknown as Sim['events'][number]];
    f.run(1);
    expect(s.hp).toBe(RAID.shots - 1);
  });
  it('주표적은 공작을 마쳐야 손댈 수 있다', () => {
    const f = start('stealth');
    f.land();
    f.calm();
    f.put(f.own.at.x - 1.5, f.own.at.z);
    expect(f.own.canPlant(f.sim)).toBe(false);
    f.to('strike');
    f.put(f.own.at.x - 1.5, f.own.at.z);
    expect(f.own.canPlant(f.sim)).toBe(true);
  });
});

describe('레이더의 폭약', () => {
  const laid = (mode: 'remote' | number) => {
    const f = start('tel');
    f.to('sabotage');
    f.raid.c4.set(mode);
    f.at('radar', 2.2);
    f.work(RAID.work + 0.3);
    return f;
  };
  it('붙이면 시계가 돌고, 끝나면 터진다', () => {
    const f = laid(30);
    const s = f.raid.site('radar')!;
    expect(f.raid.charge).toBe(s);
    expect(s.fuse).toBeGreaterThan(29);
    expect(f.m.primed).toBe(true);
    f.put(-62, 30);
    f.run(31);
    expect([s.done, f.raid.charge, f.m.primed]).toEqual([true, null, false]);
  });
  it('원격은 저절로 터지지 않는다', () => {
    const f = laid('remote');
    f.put(-62, 30);
    f.run(70);
    expect(f.raid.site('radar')!.done).toBe(false);
  });
  it.each([[C4.near - 2, false], [C4.near + 2, true], [C4.range - 3, true], [C4.range + 3, false]] as const)('원격은 %dm에서 터진다: %s', (d, ok) => {
    const f = laid('remote');
    const s = f.raid.site('radar')!;
    expect(f.raid.canBlow({ x: s.x - d, y: s.y, z: s.z })).toBe(ok);
  });
  it('지연으로 놓아도 물러나 E로 앞당겨 터뜨린다', () => {
    const f = laid(60);
    const s = f.raid.site('radar')!;
    expect(f.m.use(f.sim)).toBe(false);
    f.put(s.x - C4.near - 4, s.z);
    expect(f.m.use(f.sim)).toBe(true);
    expect(s.done).toBe(true);
  });
  it('곁에서 터지면 크게 다친다', () => {
    const f = laid(30);
    const s = f.raid.site('radar')!;
    f.run(31, () => {
      f.put(s.x - 3, s.z);
      f.sim.player.hp = Math.max(f.sim.player.hp, 1);
    });
    expect(f.sim.player.hp).toBeLessThan(60);
  });
  it('멀리서 터지면 가까운 순찰이 폭연 쪽으로 간다', () => {
    const f = laid('remote');
    const s = f.raid.site('radar')!;
    const g = f.m.watch.guards[0]!;
    Object.assign(g.who, { x: s.x + 18, z: s.z, y: land.height(s.x + 18, s.z) });
    f.put(s.x - 30, s.z);
    f.raid.blow(f.m, f.sim);
    expect(g.pull).toBeTruthy();
  });
  it('레이더가 살아 있으면 발사대를 비출 수 없다', () => {
    const f = start('tel');
    f.land();
    expect(f.raid.open).toBe(false);
    f.m.holding = true;
    f.run(0.5);
    expect(f.own.lasing).toBe(false);
  });
});

describe('폭탄과 두 손', () => {
  const ready = () => {
    const f = start('stealth');
    f.to('strike');
    f.put(f.own.at.x - 1.5, f.own.at.z);
    return f;
  };
  it('네 자세를 차례로 거친다', () => {
    const f = ready();
    const seen: string[] = [];
    f.run(BOMB.plant + 0.3, () => {
      f.m.holding = true;
      const { phase } = f.raid.motion(f.m, f.sim);
      if (seen.at(-1) !== phase) seen.push(phase);
    });
    expect(seen).toEqual(['idle', 'kneel', 'place', 'wire', 'arm', 'armed']);
    expect(f.own.stage).toBe('armed');
  });
  it('맞으면 손을 놓치고 진행이 되돌아가며 더 다친다', () => {
    const f = ready();
    f.work(BOMB.plant * 0.6);
    const was = f.own.plant;
    f.m.holding = true;
    f.sim.player.hp -= 20;
    f.run(DT, () => void (f.m.holding = true));
    expect(f.raids().some((e) => e.t === 'slip')).toBe(true);
    expect(f.own.plant).toBeLessThan(was - PLANT.back + 0.05);
    expect(f.sim.player.hp).toBeCloseTo(100 - 20 * (1 + PLANT.extra), 3);
    expect(f.raid.stun).toBeGreaterThan(0.5);
  });
  it('놓친 손은 잠시 뒤에야 다시 댄다', () => {
    const f = ready();
    f.work(1);
    f.m.holding = true;
    f.sim.player.hp -= 10;
    f.run(DT);
    const low = f.own.plant;
    f.work(PLANT.stun * 0.6);
    expect(f.own.plant).toBeLessThanOrEqual(low);
    f.work(PLANT.stun);
    expect(f.own.plant).toBeGreaterThan(0);
  });
  it('손을 대지 않을 때 맞으면 더 다치지 않는다', () => {
    const f = ready();
    f.run(0.2);
    f.sim.player.hp -= 20;
    f.run(DT);
    expect(f.sim.player.hp).toBe(80);
    expect(f.raids().some((e) => e.t === 'slip')).toBe(false);
  });
  it.each([30, 45, 60])('지연 %d초로 맞추면 그만큼 뒤에 터진다', (sec) => {
    const f = ready();
    f.raid.c4.set(sec);
    f.work(BOMB.plant + 0.2);
    expect(f.own.fuse).toBeGreaterThan(sec - 1);
    expect(f.own.fuse).toBeLessThanOrEqual(sec);
  });
  it('원격으로 놓으면 기다려도 터지지 않고, 물러나 누르면 터진다', () => {
    const f = ready();
    f.raid.c4.set('remote');
    f.work(BOMB.plant + 0.2);
    f.put(SITE.overlook.x, SITE.overlook.z);
    f.run(70, () => void (f.sim.player.hp = 100));
    expect(f.m.phase).toBe('infil');
    expect(f.m.detonate(f.sim)).toBe(true);
    expect([f.m.phase, f.raid.stage]).toEqual(['exfil', 'counter']);
  });
  it('원격 신호가 닿지 않으면 터지지 않는다', () => {
    const f = ready();
    f.raid.c4.set('remote');
    f.work(BOMB.plant + 0.2);
    f.put(f.own.at.x - C4.range - 6, SITE.drop.z);
    expect(f.m.detonate(f.sim)).toBe(false);
  });
  it('안전거리 안에서는 터뜨리지 못한다', () => {
    const f = ready();
    f.work(BOMB.plant + 0.2);
    expect(f.m.detonate(f.sim)).toBe(false);
  });
});

describe('유인과 우회', () => {
  it('던진 돌이 떨어지면 끌려간 수를 알린다', () => {
    const f = start('stealth');
    f.land();
    const g = f.m.watch.guards[0]!.who;
    f.put(g.x - 15, g.z);
    expect(f.raid.toss(f.m, f.sim, { x: g.x + 2, z: g.z + 2 })).toBe(true);
    f.run(LURE.fly + 0.2, () => void (f.m.watch.level = 0));
    const e = f.raids().find((q) => q.t === 'stone');
    expect(e && e.t === 'stone' && e.drawn).toBeGreaterThan(0);
  });
  it('들킨 뒤에는 던지지 못한다', () => {
    const f = start('stealth');
    f.land();
    f.m.watch.alarm = true;
    expect(f.raid.toss(f.m, f.sim)).toBe(false);
  });
  it('표식한 순찰이 있어야 우회로에 값이 붙는다', () => {
    const f = start('stealth');
    f.land();
    expect(f.raid.toll(f.m)).toBeUndefined();
    const g = f.m.watch.guards[0]!;
    f.raid.marks.add(g.who.id);
    const toll = f.raid.toll(f.m)!;
    const [x, z] = g.route[0]!;
    expect(toll({ x, y: 0, z })).toBeCloseTo(RAID.toll, 6);
    expect(toll({ x: x + 200, y: 0, z })).toBe(0);
    f.raid.detour = false;
    expect(f.raid.toll(f.m)).toBeUndefined();
  });
  it('들키면 지름길로 안내한다', () => {
    const f = start('stealth');
    f.land();
    f.raid.marks.add(f.m.watch.guards[0]!.who.id);
    f.m.watch.alarm = true;
    expect(f.raid.toll(f.m)).toBeUndefined();
  });
  it('우회로는 순찰에서 더 멀리 떨어져 간다', () => {
    const f = start('stealth');
    f.land();
    for (const g of f.m.watch.guards) f.raid.marks.add(g.who.id);
    const toll = f.raid.toll(f.m)!;
    const [a, b] = [nav.nearest(SITE.drop), nav.nearest(SITE.depot)];
    // 1m마다 치르는 값의 합
    const cost = (path: readonly { x: number; y: number; z: number }[]): number => {
      let sum = 0;
      for (let i = 1; i < path.length; i++) {
        const [p, q] = [path[i - 1]!, path[i]!];
        const d = Math.hypot(q.x - p.x, q.z - p.z);
        for (let s = 0; s < d; s++) sum += toll({ x: p.x + ((q.x - p.x) * s) / d, y: 0, z: p.z + ((q.z - p.z) * s) / d });
      }
      return sum;
    };
    const [near, far] = [nav.path(a, b), nav.path(a, b, toll)];
    expect(far.length).toBeGreaterThan(0);
    expect(cost(far)).toBeLessThan(cost(near) * 0.85);
  });
  it('값이 없으면 길찾기는 예전과 똑같다', () => {
    const [a, b] = [nav.nearest(SITE.drop), nav.nearest(SITE.overlook)];
    expect(nav.path(a, b, () => 0).at(-1)).toEqual(nav.path(a, b).at(-1));
  });
  it('안내선이 값을 받아 길을 바꾼다', () => {
    const f = start('stealth');
    f.land();
    for (const g of f.m.watch.guards) f.raid.marks.add(g.who.id);
    const me = { ...SITE.drop };
    const [plain, round] = [new Guideway(), new Guideway()];
    const goal = { ...SITE.depot };
    plain.update(nav, me, goal, 0.1);
    round.update(nav, me, goal, 0.1, f.raid.toll(f.m));
    expect(plain.path.length).toBeGreaterThan(1);
    expect(round.path.length).toBeGreaterThan(1);
    expect(round.path).not.toEqual(plain.path);
  });
});

describe('시체 은닉의 이득', () => {
  it('방치하면 순찰이 확인하러 오고, 숨기면 조용하다', () => {
    const go = (hide: boolean) => {
      const f = start('stealth');
      f.to('sabotage');
      const { who } = f.m.watch.guards[0]!;
      Object.assign(who, { x: -30, z: 5, y: land.height(-30, 5), alive: false, hp: 0, diedAt: f.sim.time });
      f.put(-31, 5);
      f.run(BODY.call + 2, () => void (f.raid.dragging = hide));
      return f.raids().flatMap((e) => (e.t === 'body' ? [e.e] : []));
    };
    expect(go(false)).toEqual(['called']);
    expect(go(true)).toEqual(['hidden']);
  });
});

describe('역습', () => {
  const hit = (op: Kind = 'stealth', before: (f: ReturnType<typeof start>) => void = () => {}) => {
    const f = start(op);
    f.to('strike');
    before(f);
    f.raid.struckMain(f.m);
    (f.m as { phase: string }).phase = 'exfil';
    return f;
  };
  it('폭파하면 퇴출에 앞서 역습이 시작된다', () => {
    const f = start('stealth');
    f.to('strike');
    f.win();
    expect([f.m.phase, f.raid.stage, f.raid.clear]).toEqual(['exfil', 'counter', false]);
    expect(f.heard()).toContain('counter');
  });
  it.each([
    ['그대로', [] as SiteId[], false, 2],
    ['지도를 손에 넣음', ['intel'] as SiteId[], false, 1],
    ['요란하게 부숨', [] as SiteId[], true, 3],
    ['지도와 총성', ['intel'] as SiteId[], true, 2],
  ])('%s: 물결의 수가 달라진다', (_n, done, loud, waves) => {
    const f = hit('stealth', ({ raid }) => {
      for (const id of done) raid.site(id)!.done = true;
      if (loud) raid.site('relay')!.loud = true;
    });
    expect(f.raid.waves).toBe(waves);
  });
  it('물결은 때를 두고 오고, 쓰러진 몸이 증원으로 일어선다', () => {
    const f = hit();
    f.put(-62, 30);
    for (const { who } of f.m.watch.guards) Object.assign(who, { alive: false, hp: 0 });
    f.run(RAID.first + 0.5, () => void (f.sim.player.hp = 100));
    expect(f.raid.spawned).toBe(1);
    const n = f.raid.hunters(f.m).length;
    expect(n).toBeGreaterThan(0);
    expect(n).toBeLessThanOrEqual(RAID.squad);
    for (const w of f.raid.hunters(f.m)) expect(Math.hypot(w.x - f.sim.player.x, w.z - f.sim.player.z)).toBeGreaterThan(RAID.spawn - 8);
  });
  it('다 꺾으면 헬기를 부를 수 있다', () => {
    const f = hit();
    f.put(-62, 30);
    f.run(RAID.first + RAID.gap + 2, () => {
      f.sim.player.hp = 100;
      for (const { who } of f.m.watch.guards) Object.assign(who, { alive: false, hp: 0 });
    });
    expect([f.raid.stage, f.raid.clear]).toEqual(['exfil', true]);
    expect(f.heard()).toContain('broken');
  });
  it('버티기만 해도 따돌린 것으로 친다', () => {
    const f = hit();
    f.run(RAID.lose + 2, () => {
      f.put(-62, 30);
      f.sim.player.hp = 100;
    });
    expect(f.raid.clear).toBe(true);
  });
  it('역습이 끝나기 전에는 헬기도 차도 오지 않는다', () => {
    const f = hit();
    f.put(SITE.pad.x - 4.4, SITE.pad.z);
    f.run(3, () => void (f.sim.player.hp = 100));
    expect(f.m.helo).toBe('none');
    f.raid.settle(f.m);
    f.run(1, () => void (f.sim.player.hp = 100));
    expect(f.m.helo).not.toBe('none');
  });
  it('대공 진지는 역습 때도 손으로 끈다', () => {
    const f = hit();
    f.m.watch.guards.length = 0;
    f.raid.waves = 9;
    f.at('aa1');
    f.work(RAID.work + 0.3);
    expect(f.raid.site('aa1')!.done).toBe(true);
    expect(f.heard()).toContain('aadown');
  });
});

describe('헬기의 교전', () => {
  const up = (off: SiteId[] = []) => {
    const f = start('stealth');
    f.to('strike');
    for (const id of off) f.raid.site(id)!.done = true;
    f.win();
    f.m.watch.guards.length = 0;
    board(f);
    return f;
  };
  it('오르면 저항이 시작되고 기장이 알린다', () => {
    const f = up();
    f.run(0.1);
    expect(f.raid.fight!.live).toHaveLength(8);
    expect(f.heard()).toContain('gunner');
  });
  it.each([[['aa1'], 7], [['aa2'], 7], [['aa1', 'aa2'], 6]] as const)('땅에서 %j를 껐으면 저항은 %d곳이다', (off, n) => expect(up([...off] as SiteId[]).raid.fight!.live).toHaveLength(n));
  it('방아쇠를 당기면 총알이 나가고 저항이 준다', () => {
    const f = up();
    f.run(HELO.lift + 28, () => {
      const p = f.m.bird;
      const eye = { x: p.x, y: p.y + 1.6, z: p.z };
      const t = [...f.raid.fight!.live].sort((a, b) => Math.hypot(a.x - p.x, a.z - p.z) - Math.hypot(b.x - p.x, b.z - p.z))[0];
      f.m.aim = t && f.raid.fight!.heat < 0.9 ? { eye, yaw: Math.atan2(-(t.x - eye.x), -(t.z - eye.z)), pitch: Math.atan2(t.y + 1.4 - eye.y, Math.hypot(t.x - eye.x, t.z - eye.z)) } : null;
      return !f.m.over;
    });
    expect(f.raid.fight!.kills).toBeGreaterThanOrEqual(6);
    expect(f.log.some((e) => e.t === 'gun' && e.e.t === 'down')).toBe(true);
    f.m.aim = null;
    f.run(40, () => !f.m.over);
    expect(f.m.phase).toBe('done');
  });
  it('기체가 떨어지면 작전은 실패한다', () => {
    const f = up();
    f.run(HELO.lift + 2);
    f.raid.fight!.hp = 0.1;
    f.run(20, () => {
      f.sim.player.hp = 100;
      return !f.m.over;
    });
    expect([f.m.phase, f.m.why]).toEqual(['failed', 'downed']);
    expect(f.heard()).toContain('downed');
  });
  it('사람이 쓰러져도 끝이다', () => {
    const f = up();
    f.run(HELO.lift);
    f.run(30, () => {
      f.sim.player.hp = Math.min(f.sim.player.hp, 1);
      return !f.m.over;
    });
    expect([f.m.phase, f.m.why]).toEqual(['failed', 'down']);
  });
  it('교전이 없던 때와 달리 한동안 싸우고 빠진다', () => {
    const f = up();
    for (const t of f.raid.fight!.threats) t.hp = t.alive ? 1e9 : 0;
    let sec = 0;
    f.run(80, () => {
      sec += DT;
      f.raid.fight!.hp = 100;
      f.sim.player.hp = 100;
      return !f.m.over;
    });
    expect(f.m.phase).toBe('done');
    expect(sec).toBeGreaterThan(HELO.orbit);
    expect(sec).toBeGreaterThan(MOUNT.clearing + 10);
  });
});

describe('화면에 내보이는 값', () => {
  it('산악 작전이 아닐 때의 모양이 작전 중과 같다', () => {
    const f = start('stealth');
    f.land();
    const [idle, live] = [idleRaid(), raidState(f.m, f.sim, f.raid.motion(f.m, f.sim))];
    expect(Object.keys(live).sort()).toEqual(Object.keys(idle).sort());
    for (const k of ['stage', 'heloCombat', 'plantMotion', 'thermal', 'drone', 'lure', 'bodies', 'c4', 'wave'] as const) expect(Object.keys(live[k]).sort(), k).toEqual(Object.keys(idle[k]).sort());
  });
  it('단계의 번호와 이름', () => {
    const f = start('stealth');
    f.to('strike');
    expect(raidState(f.m, f.sim, f.raid.motion(f.m, f.sim)).stage).toEqual({ id: 'strike', name: '주표적', no: 4, total: 6 });
  });
  it('헬기 상태의 모양', () => {
    const f = start('stealth');
    expect(heloState(f.m)).toEqual({ ...idleHelo(), phase: 'none' });
    f.to('strike');
    f.win();
    f.m.watch.guards.length = 0;
    board(f);
    const h = heloState(f.m);
    expect(h).toMatchObject({ aboard: true, phase: 'lift', resistance: 1, heloHp: 100, kills: 0, suppressed: 0, gun: { mounted: true, ammo: 320, heat: 0 } });
    for (const t of h.threats) expect(Object.keys(t).sort()).toEqual(['alive', 'id', 'kind', 'x', 'z']);
  });
  it.each([[true, false], [false, true]])('할 일 안내는 글쇠 이름을 터치 화면에 적지 않는다 (터치 %s)', (touch, key) => {
    const f = start('stealth');
    f.to('sabotage');
    f.at('relay');
    const c = chore(f.m, f.sim, touch);
    expect(c.hint!.startsWith('E ')).toBe(key);
    expect(c.a).toBe('공작');
    expect(raidPanel(f.m, f.sim, touch).goal).toContain('통신 중계기');
  });
  it('표식은 넷을 넘지 않는다', () => {
    const f = start('tel');
    f.land();
    for (const s of f.raid.sites) f.raid.marks.add(s.id);
    expect(raidPanel(f.m, f.sim, false).goals!.length).toBeLessThanOrEqual(4);
  });
  it('레이더가 살아 있을 때 발사대를 찾으면 비추라고 하지 않는다', () => {
    const f = start('tel');
    f.land();
    (f.m as MountainTel).find();
    f.run(0.1);
    expect(f.heard()).toContain('early');
    expect(f.heard()).not.toContain('found');
  });
  it.each(['recon', 'early', 'sabotage', 'unlocked', 'skies', 'counter', 'broken', 'relay', 'dark', 'radar', 'intel', 'aadown', 'wave', 'hidden', 'rollcall', 'corpse', 'scoutup', 'gunner', 'swept', 'downed'] as const)('무전 %s은 한 줄에 든다', (k) => {
    const [who, line] = RADIO[k];
    expect(who.length).toBeGreaterThan(0);
    expect(line.length).toBeLessThanOrEqual(26);
  });
  it('격추된 까닭을 적는다', () => expect(FAIL_TEXT.downed).toContain('헬기'));
});

describe('한 판을 끝까지', () => {
  it.each(KINDS)('%s: 침투부터 이탈까지, 원래보다 두 배 넘게 길다', (op) => {
    const f = start(op);
    f.land();
    f.calm();
    // 정찰
    f.put(LOOKOUT.x, LOOKOUT.z);
    f.raid.send(f.m, f.sim.player, f.raid.site('relay')!);
    f.run(19);
    for (const s of f.raid.sites) f.raid.marks.add(s.id);
    f.run(0.1);
    // 공작
    const t0 = f.m.time;
    for (const s of f.raid.sites.filter((q) => !q.optional)) {
      f.at(s.id, s.how === 'charge' ? 2.2 : 1.7);
      f.work(RAID.work + 0.3);
      if (s.how === 'charge') {
        f.put(s.x - 30, s.z);
        f.m.use(f.sim);
      }
    }
    f.run(0.1);
    expect(f.raid.stage).toBe('strike');
    expect(f.m.time - t0).toBeGreaterThan(RAID.work * 2);
    if (op === 'stealth') f.win();
    else {
      f.raid.struckMain(f.m);
      (f.m as { phase: string }).phase = 'exfil';
    }
    f.put(-62, 30);
    f.run(RAID.lose + 2, () => {
      f.sim.player.hp = 100;
      for (const { who } of f.m.watch.guards) Object.assign(who, { alive: false, hp: 0 });
    });
    expect(f.raid.clear).toBe(true);
    board(f);
    for (const t of f.raid.fight!.threats) t.alive = false;
    f.run(60, () => !f.m.over);
    expect(f.m.phase).toBe('done');
    const stages = f.raids().flatMap((e) => (e.t === 'stage' ? [e.stage] : []));
    expect(stages).toEqual(['recon', 'sabotage', 'strike', 'counter', 'exfil']);
  });
});
