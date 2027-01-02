// @ts-expect-error 이 저장소에는 node 형 정의가 없다
import { readFileSync } from 'node:fs';
import * as THREE from 'three';
import { afterEach, describe, expect, it, vi } from 'vitest';
import infilFront from '../src/missions/infil.ts?raw';
import landfallSrc from '../src/landfallfront.ts?raw';
import telView from '../src/view/missions/infil.ts?raw';
import viewmodel from '../src/view/viewmodel.ts?raw';
import { EXIT } from '../src/core/landfall';
import { CRAFT, CRAFTS } from '../src/core/landing';
import { landerAt, RAMP, rampAt, TROOPERS, trooperAt } from '../src/core/landingassault';
import { ABYSS, abyssAt, MURK, murkAt } from '../src/core/environment';
import { mulberry32, wrapAngle } from '../src/core/math';
import { MountainStealth, MountainTel, type MountainOp } from '../src/core/mountain';
import { buildMountain, massif, SITE } from '../src/core/mountmap';
import { DECK_GUN, REPAIR, Strait, SWEEP } from '../src/core/naval1';
import { CONVOY, Escort, EVADE, ROCKET, SHIP, TELEGRAPH, ZONE } from '../src/core/naval2';
import { DEPTH, Route, SONAR, STING } from '../src/core/naval3';
import { Last, RIPOSTE } from '../src/core/naval4';
import { panelOf } from '../src/core/navalhud';
import { ahead, ECHO, flat, Quarters, QUARTERS, yawOf } from '../src/core/navalop';
import { WORK, WORK_NAMES, workGaze, workMotion, workNames, workPhaseIndex, workSink, workSound, workSteps, type PlantMotion, type WorkKind } from '../src/core/plantmotion';
import { Raid, RAID, type SiteId } from '../src/core/raid';
import { makeNav, Sim } from '../src/core/sim';
import { sortie } from '../src/landfallfront';
import { chore } from '../src/missions/raid';
import { VERSION } from '../src/mp/roomcore';
import { APP_VERSION } from '../src/version';
import { TelView, type TelPose } from '../src/view/missions/infil';

const read = (p: string): string => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8') as string;
const FRONTS = [1, 2, 3, 4].map((n) => read(`src/missions/naval${n}.ts`));

const DT = 1 / 30;
/** 무엇을 부르고 읽어도 조용히 저를 돌려주는 대역. 화면과 소리가 없는 곳에서 규칙과 연결만 본다. */
const hollow = (own: Record<PropertyKey, unknown> = {}): never => {
  const me: unknown = new Proxy(function () {} as object, {
    get: (_, k) => (k in own ? own[k] : k === Symbol.iterator ? [][Symbol.iterator].bind([]) : k === Symbol.toPrimitive ? () => 0 : k === 'then' ? undefined : me),
    set: (_, k, v) => ((own[k] = v), true),
    has: (_, k) => k in own,
    apply: () => me,
    construct: () => me as object,
    deleteProperty: (_, k) => delete own[k],
  });
  return me as never;
};
afterEach(() => vi.unstubAllGlobals());

/* ====================== ③ 특수작전: 레이저와 손동작 ====================== */
const land = massif();
const layout = buildMountain();
const nav = makeNav(layout);
/** 땅에 선 복합 임무. 순찰은 멀리 치워 둔다. */
const ground = <K extends 'stealth' | 'tel'>(op: K) => {
  const m = (op === 'stealth' ? new MountainStealth(land, layout.lamps, mulberry32(7)) : new MountainTel(land, layout.lamps, mulberry32(7))) as K extends 'stealth' ? MountainStealth : MountainTel;
  const sim = new Sim({ ...layout, solids: Object.assign([...layout.solids], { land }) }, nav, 7, false, undefined, 0, m);
  m.setup(sim);
  sim.player.spawnAt = -99;
  const raid = new Raid(op, land, mulberry32(8));
  m.brief(raid, sim);
  const put = (x: number, z: number): void => void Object.assign(sim.player, { x, y: land.height(x, z), z, yaw: 0, pitch: 0, vx: 0, vy: 0, vz: 0 });
  const run = (sec: number, each?: () => void): void => {
    for (let t = 0; t < sec - 1e-6; t += DT) {
      each?.();
      sim.time += DT;
      if (m.aloft) m.fly(sim, DT);
      else m.step(sim, DT);
      m.events.length = 0;
    }
  };
  while (m.phase === 'drop') {
    Object.assign(m, { x: SITE.drop.x, z: SITE.drop.z });
    run(1);
  }
  sim.player.hp = 100;
  m.watch.guards.forEach((g, i) => {
    Object.assign(g.who, { x: -80 + i, z: -60, y: land.height(-80 + i, -60) });
    Object.assign(g, { route: [[-80 + i, -60]], leg: 0 });
  });
  return {
    m: m as MountainOp, own: m, sim, raid, run, put,
    at: (id: SiteId, off = 1.7): void => put(raid.site(id)!.x - off, raid.site(id)!.z),
    to: (stage: 'sabotage' | 'strike'): void => {
      while (!['strike', stage].includes(raid.stage) && raid.skip(m));
      run(DT);
    },
  };
};
type Ground = ReturnType<typeof ground>;
/** E를 누르고 있는 동안의 몸짓 */
const hold = (f: Ground, sec: number, each?: (m: PlantMotion) => void): PlantMotion[] => {
  const out: PlantMotion[] = [];
  f.run(sec, () => {
    f.m.holding = true;
    const now = f.raid.motion(f.m, f.sim);
    out.push(now);
    each?.(now);
  });
  f.m.holding = false;
  return out.filter((m) => m.vulnerable);
};

describe('레이저는 발사대를 비출 때만 나온다', () => {
  it.each(['relay', 'radar', 'intel'] as const)('발사대를 먼저 찾은 뒤 %s에 손을 대도 레이저는 켜지지 않는다', (id) => {
    const f = ground('tel');
    f.to('sabotage');
    f.own.find();
    expect(f.own.stage).toBe('mark'); // 예전에는 이 국면에서 E만 눌러도 빔이 그려졌다
    f.at(id);
    let [lit, old] = [0, 0];
    const work = hold(f, RAID.work * 0.8, () => {
      lit += f.own.beam || f.own.lasing ? 1 : 0;
      old += f.m.holding && f.own.stage === 'mark' ? 1 : 0;
    });
    expect(work.length).toBeGreaterThan(60);
    expect(old).toBeGreaterThan(60); // 옛 그리기 조건(누르는 중 + mark)은 내내 참이었다
    expect(lit).toBe(0);
    expect(f.own.lock).toBe(0);
  });
  it('주표적 단계에서도 대공 진지에 손을 댄 동안에는 꺼지고, 물러나면 켜진다', () => {
    const f = ground('tel');
    f.to('strike');
    f.own.find();
    f.at('aa1');
    let lit = 0;
    const work = hold(f, RAID.work * 0.6, () => (lit += f.own.beam ? 1 : 0));
    expect(work.every((m) => m.kind === 'tamper')).toBe(true);
    expect([work.length > 40, lit]).toEqual([true, 0]);
    f.put(f.raid.site('aa1')!.x - 8, f.raid.site('aa1')!.z);
    f.m.holding = true;
    f.run(DT);
    expect(f.own.beam).toBe(true);
    f.m.holding = false;
    f.run(DT);
    expect(f.own.beam).toBe(false);
  });
  it('비추고 있으면 반드시 켜져 있고, 부순 뒤에는 꺼진다', () => {
    const f = ground('tel');
    f.to('strike');
    f.own.find();
    const { at } = f.own;
    f.put(at.x - 25, at.z);
    for (let i = 0; i < 40; i++) {
      const eye = f.sim.eye(f.sim.player);
      const [dx, dy, dz] = [f.own.at.x - eye.x, f.own.at.y - eye.y, f.own.at.z - eye.z];
      Object.assign(f.sim.player, { yaw: Math.atan2(-dx, -dz), pitch: Math.atan2(dy, Math.hypot(dx, dz)) });
      f.m.holding = true;
      f.run(DT);
      if (f.own.lasing) expect(f.own.beam).toBe(true);
    }
    f.own.strike();
    expect([f.own.beam, f.own.lasing]).toEqual([false, false]);
  });
  it('화면은 누르고 있는지가 아니라 레이저를 켰는지로 그린다', () => {
    vi.stubGlobal('document', hollow());
    const view = new TelView(130) as unknown as { update: TelView['update']; laser: THREE.Object3D; dot: THREE.Object3D };
    const pose: TelPose = { at: { x: 0, y: 1.7, z: -30 }, phase: 'mark', destroyed: false, countdown: 300, moving: false, yaw: 0, erect: 0, beam: false, lasing: false, eta: 0 };
    const eye = { x: 0, y: 1.6, z: 0, yaw: 0, pitch: 0 };
    const shown = (o: Partial<TelPose>): boolean => {
      view.update({ ...pose, ...o }, eye, DT, 1);
      expect(view.dot.visible).toBe(view.laser.visible);
      return view.laser.visible;
    };
    expect([shown({}), shown({ beam: true }), shown({ beam: true, lasing: true }), shown({ phase: 'inbound', beam: true })]).toEqual([false, true, true, true]);
    expect([shown({ phase: 'search', beam: true }), shown({ phase: 'failed', beam: true }), shown({ phase: 'exfil', beam: true })]).toEqual([false, false, false]);
    expect(telView).not.toContain('m.holding');
    expect(infilFront).toContain('beam: m.beam');
  });
});

describe('시설마다 손동작이 다르다', () => {
  const KINDS: readonly WorkKind[] = ['bomb', 'rig', 'hack', 'tamper', 'take'];
  it.each([['tel', 'relay', 'hack'], ['tel', 'radar', 'hack'], ['stealth', 'relay', 'hack'], ['stealth', 'generator', 'rig'], ['tel', 'aa1', 'tamper'], ['stealth', 'aa2', 'tamper'], ['tel', 'intel', 'take']] as const)('%s의 %s는 %s', (op, id, kind) => {
    const f = ground(op);
    f.to('sabotage');
    f.at(id);
    const work = hold(f, RAID.work + 0.2);
    expect(work.length).toBeGreaterThan(100);
    expect(new Set(work.map((m) => m.kind))).toEqual(new Set([kind]));
    expect([...new Set(work.map((m) => m.phase))]).toEqual([...WORK[kind].order]);
    // 손대는 시간과 방식은 그대로다: 레이더만 물러나 터뜨린다
    const s = f.raid.site(id)!;
    expect([s.how, s.done, s.fuse >= 0]).toEqual(id === 'radar' ? ['charge', false, true] : ['cut', true, false]);
  });
  it('네 칸의 이름이 갈래마다 다르고 칸에 든다', () => {
    expect(WORK_NAMES).toEqual({
      bomb: ['무릎', '거치', '결선', '점등'], rig: ['무릎', '부착', '배선', '타이머'], hack: ['단말', '케이블', '해킹', '접속'], tamper: ['덮개', '레버', '신관', '차단'], take: ['집기', '들기', '접기', '넣기'],
    });
    for (const k of KINDS) for (const name of workNames(k)) expect(name.length).toBeLessThanOrEqual(3);
  });
  it.each(KINDS)('%s의 자세는 0에서 1까지 빈틈없이 이어진다', (k) => {
    const { order, steps } = WORK[k];
    expect(order).toHaveLength(4);
    expect([steps[order[0]!]![0], steps[order[3]!]![1]]).toEqual([0, 1]);
    for (let i = 1; i < 4; i++) expect(steps[order[i]!]![0]).toBe(steps[order[i - 1]!]![1]);
    const sounds = order.map((s) => workSound(workMotion(k, (steps[s]![0] + steps[s]![1]) / 2, true, false)));
    expect([...sounds].sort()).toEqual([0, 1, 2, 3]);
    expect(workSteps(workMotion(k, 0.99, true, false))).toEqual(['done', 'done', 'done', 'on']);
    expect(workPhaseIndex(workMotion(k, 0.01, true, false))).toBe(0);
  });
  it('무릎은 붙이는 일(폭약·교란기)에만 꿇고, 해킹이 가장 꼿꼿하다', () => {
    const at = (k: WorkKind): PlantMotion => workMotion(k, 0.5, true, false);
    expect(KINDS.map((k) => at(k).kneeling)).toEqual([true, true, false, false, false]);
    expect(workSink(at('hack'))).toBeLessThan(workSink(at('tamper')));
    expect(workSink(at('tamper'))).toBeLessThan(workSink(at('rig')));
    expect(workGaze(at('hack'))).toBeGreaterThan(workGaze(at('rig')));
  });
  it('확인 등은 타이머를 맞추고 접속할 때만 깜빡인다', () => {
    const lit = (k: WorkKind, p: number): boolean => Array.from({ length: 20 }, (_, i) => workMotion(k, p, true, false, i / 50).led).some(Boolean);
    expect([lit('rig', 0.9), lit('rig', 0.5), lit('hack', 0.95), lit('hack', 0.6), lit('tamper', 0.95), lit('take', 0.95)]).toEqual([true, false, true, false, false, false]);
  });
  it('화면의 도구도 갈래마다 따로 보인다', () => {
    for (const s of ["bag.visible = kind === 'bomb'", "jam.visible = kind === 'rig'", "pad.visible = port.visible = kind === 'hack'", "box.visible = kind === 'tamper'", "paper.visible = kind === 'take'"]) expect(viewmodel, s).toContain(s);
  });
  it.each([['relay', '해킹'], ['generator', '교란기 부착'], ['aa1', '신관 제거'], ['intel', '확보']] as const)('%s 앞의 안내는 %s이다', (id, verb) => {
    const f = ground('stealth');
    f.to('sabotage');
    f.at(id);
    expect(chore(f.m, f.sim, false).hint).toContain(verb);
    expect(chore(f.m, f.sim, true).hint).not.toMatch(/^E /);
  });
});

/* ====================== ⑤ 수륙양용차 하차 ====================== */
describe('하차하는 병력은 앞을 보고 뛴다', () => {
  const SPOTS = [{ x: -47, z: 8 }, { x: -44, z: -11 }, { x: -52, z: 5 }, { x: -49, z: -4 }];
  const paths = SPOTS.flatMap((spot, i) => [0, 1, 2].map((row) => ({ spot, row, side: i % 2 ? -1 : 1 })));
  const facing = (yaw: number) => ({ x: -Math.sin(yaw), z: -Math.cos(yaw) });
  it('후방 램프를 내려오는 동안에는 램프 밖(바다)을 정면으로 본다', () => {
    for (const { spot, row, side } of paths) for (const go of [0, 0.05, 0.1, 0.15, 0.2]) {
      const p = sortie(go, side, row, spot);
      expect(facing(p.yaw).x).toBeLessThan(-0.95);
    }
    expect(sortie(0, 1, 0, SPOTS[0]!).x).toBeLessThan(EXIT.x);
    expect(sortie(0.26, 1, 0, SPOTS[0]!).x).toBeLessThan(CRAFTS[0].x - CRAFT.len / 2);
  });
  it('한 걸음도 뒷걸음치지 않는다', () => {
    for (const { spot, row, side } of paths) for (let go = 0.005; go < 1; go += 0.005) {
      const [a, b] = [sortie(go - 0.005, side, row, spot), sortie(go, side, row, spot)];
      const [dx, dz] = [b.x - a.x, b.z - a.z];
      const d = Math.hypot(dx, dz);
      if (d < 1e-4) continue;
      const f = facing(b.yaw);
      // 모퉁이에서는 몸이 먼저 돌고, 마지막에 해변으로 돌아서며 멎는 동안에는 옆걸음까지만
      expect((dx * f.x + dz * f.z) / d, `${go.toFixed(3)} ${row} ${side}`).toBeGreaterThan(go > 0.93 ? -0.01 : 0.35);
    }
  });
  it('몸은 홱 돌지 않고, 제자리에서는 해변(+x)을 본다', () => {
    for (const { spot, row, side } of paths) {
      for (let go = 0.005; go <= 1; go += 0.005) expect(Math.abs(wrapAngle(sortie(go, side, row, spot).yaw - sortie(go - 0.005, side, row, spot).yaw))).toBeLessThan(0.6);
      const end = sortie(1, side, row, spot);
      expect([end.x, end.z]).toEqual([expect.closeTo(spot.x, 6), expect.closeTo(spot.z, 6)]);
      expect(facing(end.yaw).x).toBeCloseTo(1, 6);
    }
  });
  it('연출은 그 방향을 병사에게 그대로 싣고, 플레이어의 눈도 램프 밖을 본다', () => {
    expect(landfallSrc).toContain('Object.assign(s, sortie(go, side, row, spot), { height: PHYS.height })');
    expect(landfallSrc).toContain('Object.assign(s, spot, { yaw: ASHORE })');
    expect(landfallSrc).toContain('yaw: yawTo(tx - EXIT.x + 0.6, z * 0.6)');
    expect(facing(Math.PI / 2).x).toBeCloseTo(-1, 9);
  });
  it('둘레 물결의 병력도 램프가 열린 쪽으로 나와 뛰는 쪽을 본다', () => {
    TROOPERS.forEach((q, i) => {
      if (q.leave === Infinity) return;
      expect(rampAt(q.lander, q.leave)).toBeGreaterThan(0.85);
      expect(Math.abs(landerAt(q.lander, q.leave).yaw)).toBeLessThan(0.3);
      for (let t = q.leave; t < q.leave + 22; t += 0.1) {
        const [a, b] = [trooperAt(i, t), trooperAt(i, t + 0.05)];
        const d = Math.hypot(b.x - a.x, b.z - a.z);
        // 이 화면의 병사는 앞이 +x다 (view/assault)
        if (b.state === 'charge' && d > 0.02) expect((Math.cos(b.yaw) * (b.x - a.x) - Math.sin(b.yaw) * (b.z - a.z)) / d, `${i} ${t}`).toBeGreaterThan(0.5);
      }
    });
    expect(RAMP.len).toBe(CRAFT.ramp);
  });
});

/* ====================== ① 해전: 전투배치·일제사격·근접 방어·응급수리 ====================== */
const pump = <E extends { t: string }>(g: { step(dt: number): void; events: E[] }, sec: number, each?: () => void): E[] => {
  const out: E[] = [];
  for (let t = 0; t < sec; t += DT) {
    each?.();
    g.step(DT);
    out.push(...g.events.splice(0));
  }
  return out;
};
const names = (l: readonly { t: string }[]): string[] => l.map((e) => e.t);
/** 정면에 호위함 하나만 있고, 그 배는 스스로 쏘지 않는 판 */
const strait = (d = 1500) => {
  const g = new Strait(mulberry32(3));
  g.phase = 'frigates';
  const foe = g.spawn('frigate', 0, d);
  foe.shootT = foe.gunT = 999;
  return { g, foe };
};

describe('전투배치', () => {
  it('첫 접촉에 한 번 발령되고, 붉은 등은 켜졌다가 서서히 가라앉는다', () => {
    const g = new Strait(mulberry32(3));
    expect([g.quarters.on, g.quarters.at, g.quarters.light]).toEqual([false, -1, 0]);
    const ev = pump(g, SWEEP + 0.3);
    expect(ev.filter((e) => e.t === 'quarters')).toEqual([{ t: 'quarters', why: 'contact' }]);
    expect(g.quarters.at).toBeCloseTo(SWEEP, 0);
    const bright = g.quarters.light;
    expect(bright).toBeGreaterThan(0.9);
    pump(g, 3);
    expect(g.quarters.light).toBeLessThan(bright - 0.2);
    expect(g.quarters.light).toBeGreaterThanOrEqual(QUARTERS.rest);
  });
  it('피격되면 다시 울리되, 잇달아 맞는 동안에는 등만 다시 켜진다', () => {
    const q = new Quarters();
    expect(q.call(5)).toBe(true);
    for (let i = 0; i < 300; i++) q.step(DT);
    expect(q.light).toBe(QUARTERS.rest);
    expect([q.call(5 + QUARTERS.again - 1), q.light, q.at]).toEqual([false, 1, 5]);
    expect([q.call(5 + QUARTERS.again), q.at]).toEqual([true, 5 + QUARTERS.again]);
    q.stand();
    expect([q.on, q.light]).toEqual([false, 0]);
  });
  it('네 막이 모두 적과 맞닥뜨리면 발령한다', () => {
    const escort = new Escort(mulberry32(3));
    escort.bite(escort.spawn(-1, 0), 0);
    const route = new Route(mulberry32(3));
    route.alarm();
    const last = new Last(mulberry32(3));
    expect(names(escort.events)).toContain('quarters');
    expect(names(route.events)).toContain('quarters');
    expect(names(pump(last, RIPOSTE.first + 1))).toContain('quarters');
    for (const g of [escort, route, last]) expect(panelOf(g).lamp).toBeGreaterThan(0.5);
  });
  it('네 막의 연결부가 경종·배너·무전을 내고 상태를 내보낸다', () => {
    for (const [i, f] of FRONTS.entries()) {
      for (const s of ['sound.quarters()', '전투배치 발령', "radio.say('quarters')", 'quarters: { on:']) expect(f.includes(s), `제${i + 1}막 ${s}`).toBe(true);
    }
  });
});

describe('주포 일제사격', () => {
  it('한 번 누르면 세 문이 짧은 간격으로 쏘고, 장전은 전과 같다', () => {
    const { g } = strait();
    g.events = [];
    expect(g.fire()).toBe(true);
    expect(g.fire()).toBe(false);
    const guns = [...g.events.splice(0), ...pump(g, DECK_GUN.gap * DECK_GUN.guns)].filter((e) => e.t === 'gun');
    expect(guns.map((e) => 'no' in e && e.no)).toEqual([0, 1, 2]);
    expect([g.shells.length, g.tally.fired, DECK_GUN.reload]).toEqual([DECK_GUN.guns, DECK_GUN.guns, 1.35]);
    pump(g, DECK_GUN.reload);
    expect(g.fire()).toBe(true);
  });
  it('세 발이 저마다 떨어진 자리에 물기둥이나 명중을 남긴다', () => {
    const { g, foe } = strait();
    foe.hp = foe.max = 1e4;
    g.fire();
    const ev = pump(g, 9);
    const ends = ev.filter((e) => e.t === 'splash' || e.t === 'burst');
    expect(ends.length).toBe(DECK_GUN.guns);
  });
});

describe('빈 바다로 쏜 일제사격', () => {
  it('탄착이 나뉘어 물기둥 셋이 따로 솟는다', () => {
    const g = new Strait(mulberry32(3));
    g.fire();
    const xs = pump(g, 5).flatMap((e) => (e.t === 'splash' ? [e.at.x] : [])).sort((a, b) => a - b);
    expect(xs).toHaveLength(DECK_GUN.guns);
    for (let i = 1; i < xs.length; i++) expect(xs[i]! - xs[i - 1]!).toBeGreaterThan(DECK_GUN.loose / 2);
  });
});

describe('근접 방어와 응급수리', () => {
  it('근접포가 미사일을 좇는 동안 무엇을 쏘는지 안다', () => {
    const { g, foe } = strait();
    const c = g.sting(foe);
    Object.assign(c, { x: 0, y: 20, z: -500 });
    pump(g, 0.2);
    expect([g.ciws.firing, g.prey?.id]).toEqual([true, c.id]);
  });
  it('미사일에 맞으면 불이 나고 물이 새며, 응급수리로 끄고 막는다', () => {
    const { g } = strait();
    expect(g.repair()).toBe(false);
    g.body.hit(30, 1, 2);
    expect([g.body.fires.length, g.body.broken]).toEqual([2, true]);
    pump(g, 2);
    const { flood, hp } = g.body;
    expect(flood).toBeGreaterThan(0);
    expect(g.repair()).toBe(true);
    expect(names(pump(g, REPAIR.sec + 0.1))).toContain('mended');
    expect([g.body.fires.length, g.body.leaks.length]).toEqual([0, 0]);
    expect(g.body.flood).toBeLessThan(flood);
    expect(g.body.hp).toBeGreaterThan(hp);
  });
  it('불은 놔두면 선체를 갉아 먹는다', () => {
    const [a, b] = [strait().g, strait().g];
    a.body.hit(20, 0, 2);
    b.body.hit(20, 0, 0);
    pump(a, 12);
    pump(b, 12);
    expect(a.body.hp).toBeLessThan(b.body.hp);
  });
  it('수리반은 횟수와 쉬는 시간이 정해져 있다', () => {
    const { g } = strait();
    g.body.hit(5, 0, 1);
    expect([g.repair(), g.repairs]).toEqual([true, REPAIR.ammo - 1]);
    g.body.hit(5, 0, 1);
    expect(g.repair()).toBe(false);
    pump(g, REPAIR.reload + 0.1);
    g.body.hit(5, 0, 1);
    expect(g.repair()).toBe(true);
    Object.assign(g, { repairs: 0, repairT: 0 });
    g.events = [];
    expect(g.repair()).toBe(false);
    expect(g.events).toEqual([{ t: 'dry', what: 'repair' }]);
  });
});

/* ====================== ④ 선단 호위: 조함과 대어뢰 방어 ====================== */
/** 잠수함 하나가 앞 d(m)에 있고 스스로 쏘지 않는 판 */
const escort = (d = 700) => {
  const g = new Escort(mulberry32(3));
  g.phase = 'hunter';
  const sub = g.spawn(-1, 0);
  Object.assign(sub, ahead(g.me, 0, d), { fireT: 999, y: 100 });
  g.events = [];
  return { g, sub };
};

describe('속력 텔레그래프와 조함', () => {
  it('후진·정지·순항·전진 네 단이고, 끝에서는 더 가지 않는다', () => {
    expect(TELEGRAPH.map((t) => t.name)).toEqual(['후진', '정지', '순항', '전진']);
    const { g } = escort();
    expect(g.telegraph(3)).toBe(true);
    expect([g.order, g.telegraph(9), g.order]).toEqual([3, false, 3]);
  });
  it.each([[3, TELEGRAPH[3].v], [2, TELEGRAPH[2].v], [1, 0], [0, TELEGRAPH[0].v]] as const)('%i단을 걸면 8초 안에 그 속력이 된다', (no, v) => {
    const { g } = escort();
    g.telegraph(no);
    pump(g, 8);
    expect(g.me.v).toBeCloseTo(v, 0);
  });
  it('키를 놓으면 곧 곧게 가고, 정지해 있어도 조금은 돈다', () => {
    const { g } = escort();
    g.telegraph(3);
    g.helm(1);
    pump(g, 4);
    g.helm(0);
    pump(g, 1.2);
    const yaw = g.me.yaw;
    expect(Math.abs(yaw)).toBeGreaterThan(0.8);
    pump(g, 1);
    expect(Math.abs(wrapAngle(g.me.yaw - yaw))).toBeLessThan(0.05);
  });
  it('예전의 레버 조작도 그대로 듣는다', () => {
    const { g } = escort();
    g.steer(0, 1);
    pump(g, 8);
    expect(g.me.v).toBeCloseTo(SHIP.fast, 0);
  });
});

describe('어뢰를 막는 네 가지', () => {
  it('① 선단으로 오는 어뢰의 방위와 표적, 거리를 알린다', () => {
    const { g, sub } = escort();
    expect(g.incoming).toBeNull();
    g.bite(sub, 2);
    expect(g.incoming).toMatchObject({ target: 2, name: g.ships[1]!.name });
    const { threat } = panelOf(g);
    expect(threat!.text).toMatch(new RegExp(`^어뢰 접근! \\d{3}° · ${g.ships[1]!.name} `));
  });
  it('② 기만기를 던지면 어뢰가 그쪽으로 꺾인다', () => {
    const { g } = escort();
    g.telegraph(1);
    const eel = g.bite({ ...g.subs[0]!, ...ahead(g.me, Math.PI, 500) }, 0);
    expect(g.decoy()).toBe(true);
    const ev = pump(g, 2);
    expect(names(ev)).toContain('lured');
    expect(eel.lure).not.toBeNull();
    pump(g, 16);
    expect([g.eels.length, g.body.hp]).toEqual([0, 100]);
  });
  it('③ 대잠 로켓은 구축함으로 곧게 오는 어뢰를 열에 아홉 요격한다', () => {
    let stopped = 0;
    for (let seed = 1; seed <= 20; seed++) {
      const g = new Escort(mulberry32(seed));
      g.phase = 'hunter';
      g.telegraph(2);
      const sub = g.spawn(-1, 0);
      Object.assign(sub, ahead(g.me, (seed / 20) * Math.PI * 2, 650), { fireT: 999 });
      g.bite(sub, 0);
      pump(g, 1.5);
      expect(g.rocket()).toBe(true);
      pump(g, 8);
      stopped += g.tally.stopped;
    }
    expect(stopped).toBeGreaterThanOrEqual(18);
  });
  it('③ 로켓은 겨눌 것이 없으면 탄을 쓰지 않고, 또렷한 접촉이면 잠수함을 친다', () => {
    const { g, sub } = escort(600);
    expect([g.rocket(), g.rockets]).toEqual([false, ROCKET.ammo]);
    g.reveal();
    expect(g.rocket()).toBe(true);
    pump(g, 11);
    expect(sub.hp).toBeLessThan(100);
  });
  it('④ 회피를 명령하면 수송선이 흩어져 지그재그로 가고, 끝나면 제자리로 모인다', () => {
    const { g } = escort(1400);
    g.subs = [];
    const calm = g.ships.map((s) => s.x);
    pump(g, 5);
    g.ships.forEach((s, i) => expect(Math.abs(s.x - calm[i]!)).toBeLessThan(1));
    expect(g.evade()).toBe(true);
    expect(g.evade()).toBe(false);
    const seen: number[] = [];
    pump(g, EVADE.sec, () => void seen.push(g.ships[0]!.x));
    expect(Math.max(...seen) - Math.min(...seen)).toBeGreaterThan(EVADE.weave);
    expect(Math.abs(Math.max(...g.ships.map((s) => s.x)) - Math.min(...g.ships.map((s) => s.x)))).toBeGreaterThan(260);
    pump(g, 12);
    g.ships.forEach((s, i) => expect(Math.abs(s.x - calm[i]!)).toBeLessThan(2));
  });
  it('④ 회피 중에는 어뢰가 수송선을 덜 맞힌다', () => {
    const hits = (evade: boolean): number => {
      let n = 0;
      for (let seed = 1; seed <= 24; seed++) {
        const g = new Escort(mulberry32(seed));
        g.phase = 'hunter';
        g.telegraph(1);
        const sub = g.spawn(seed % 2 ? 1 : -1, 0);
        Object.assign(sub, { x: seed % 2 ? 620 : -620, z: -60, fireT: 999 });
        g.bite(sub, seed % 2 ? 2 : 1);
        if (evade) g.evade();
        pump(g, 40);
        n += g.ships.reduce((a, s) => a + (CONVOY.hp - s.hp), 0);
      }
      return n;
    };
    const [straight, weaving] = [hits(false), hits(true)];
    expect(straight).toBeGreaterThan(12);
    expect(weaving).toBeLessThan(straight * 0.6);
  });
  it('호위 자리는 선단을 중심으로 위협 쪽에 있다', () => {
    const { g, sub } = escort(900);
    g.bite(sub, 1);
    pump(g, 6);
    expect(flat(g.station, g.hub)).toBeCloseTo(ZONE.stand, 0);
    expect(ZONE.stand).toBeLessThan(ZONE.r);
    expect(Math.abs(wrapAngle(yawOf(g.hub, g.station) - yawOf(g.hub, sub)))).toBeLessThan(0.8);
  });
});

/* ====================== ② 잠수함: 저시야와 소나 항법 ====================== */
describe('물속의 시야', () => {
  const lum = (d: number): number => murkAt(d).air.haze.reduce((a, b) => a + b, 0);
  it('잠망경 깊이까지는 지금처럼 보이고, 잠기면 급격히 좁아진다', () => {
    for (const d of [0, DEPTH.snorkel, MURK.clear]) expect(murkAt(d)).toMatchObject({ fog: ABYSS.fog, dim: 1, air: abyssAt(d) });
    expect(murkAt(DEPTH.snorkel).sight / murkAt(MURK.full).sight).toBeGreaterThan(4);
    expect(murkAt(DEPTH.layer).sight).toBeLessThan(130);
  });
  it('깊을수록 가시거리가 짧고 어둡다', () => {
    const deep = [20, 40, 60, 90, 130, 180, 230, 260];
    for (const f of [(d: number) => murkAt(d).sight, lum, (d: number) => murkAt(d).dim]) for (let i = 1; i < deep.length; i++) expect(f(deep[i]!)).toBeLessThan(f(deep[i - 1]!));
  });
  it('제 배는 어느 깊이에서도 카메라에서 알아볼 수 있다', () => {
    const seen = Math.exp(-((88 * murkAt(DEPTH.crush).fog) ** 2));
    expect(seen).toBeGreaterThan(0.05);
  });
  it('흐린 물은 제3막만 쓴다', () => {
    expect(FRONTS[2]).toContain('murkAt(this.sunk)');
    expect(FRONTS[3]).not.toContain('murkAt');
  });
});

describe('능동 소나의 대가', () => {
  const dive = (): Route => {
    const g = new Route(mulberry32(3));
    g.plane.t = 9999;
    g.me.y = 140;
    for (const h of g.hunters) Object.assign(h, { pingT: 999 });
    return g;
  };
  it('쏘지 않으면 적함은 방위만 안다', () => {
    const g = dive();
    const foes = g.blips(SONAR.range).filter((b) => b.kind === 'foe');
    expect(foes.length).toBeGreaterThan(0);
    for (const b of foes) expect(b.k).toBeNull();
    expect(panelOf(g).contact!.line).toContain('거리 모름');
    expect(g.echoes.list).toEqual([]);
  });
  it('물결이 닿은 차례로 번쩍이고, 7초에 걸쳐 사라진다', () => {
    const g = dive();
    expect(g.ping()).toBe(true);
    expect(g.ping()).toBe(false);
    expect(g.echoes.list.every((e) => e.wait > 0 || flat(e, g.me) < 1)).toBe(true);
    let last = 0;
    pump(g, SONAR.range / SONAR.wave + 0.1, () => {
      const r = g.wave < 0 ? SONAR.range : g.wave;
      for (const e of g.echoes.list) if (e.wait <= 0) expect(flat(e, { x: 0, z: 0 })).toBeLessThan(r + 60);
      last = Math.max(last, g.echoes.list.filter((e) => e.wait <= 0).length);
    });
    expect(last).toBeGreaterThan(8);
    expect(new Set(g.echoes.list.map((e) => e.kind))).toEqual(new Set(['foe', 'rock']));
    const k = panelOf(g).scope!.echoes!.map((e) => e.glow);
    pump(g, 2);
    expect(Math.max(...panelOf(g).scope!.echoes!.map((e) => e.glow))).toBeLessThan(Math.max(...k));
    pump(g, ECHO.life);
    expect(g.echoes.list).toEqual([]);
  });
  it('반향이 남은 동안에만 적함의 거리와 자리가 뜬다', () => {
    const g = dive();
    const pins = (): number => panelOf(g).marks.filter((m) => m.label.includes('초계함') || m.label.includes('문지기')).length;
    expect(pins()).toBe(0);
    g.ping();
    pump(g, 1.5);
    expect(pins()).toBeGreaterThan(0);
    expect(panelOf(g).contact!.line).not.toContain('거리 모름');
    pump(g, 10);
    expect(pins()).toBe(0);
  });
  it('발각이 오르고, 가까운 구축함이 이 자리로 달려오며 어뢰를 쏜다', () => {
    const g = dive();
    const [near] = [...g.hunters].sort((a, b) => flat(a, g.me) - flat(b, g.me));
    g.ping();
    expect(g.detect).toBeCloseTo(SONAR.give, 0);
    expect([near!.state, near!.datum]).toEqual(['hunt', { x: g.me.x, z: g.me.z }]);
    expect(names(g.events)).toEqual(['sonar', 'hostile', 'quarters']);
    expect(g.exposed).toBe(SONAR.exposed);
    const p = panelOf(g);
    expect(p.threat!.text).toContain('어뢰 접근!');
    expect(p.scope!.title).toContain('위치 노출');
  });
  it('그 어뢰는 가만있으면 맞고, 기만기로 꺾을 수 있다', () => {
    const shot = (decoy: boolean): Route => {
      const g = dive();
      g.steer(0, 0, 0);
      const h = Object.assign(g.hunters[0]!, ahead(g.me, 0, 420));
      g.hunters = [h];
      g.sting(h);
      h.state = 'sunk';
      pump(g, 30, () => {
        if (decoy && g.danger && g.danger.dist < 300) g.decoy();
      });
      return g;
    };
    expect(shot(false).hp).toBe(100 - STING.damage);
    const safe = shot(true);
    expect([safe.hp, safe.eels.length]).toEqual([100, 0]);
  });
});

/* ====================== 화면과 조작 ====================== */
describe('새 단추와 글쇠, 검증용 상태', () => {
  const html = read('index.html');
  it.each([['repair', 'KeyQ'], ['rocket', 'Space'], ['evade', 'KeyC'], ['faster', 'KeyW'], ['slower', 'KeyS'], ['port', 'KeyA'], ['starboard', 'KeyD'], ['active', 'KeyR']] as const)('%s 단추가 하나 있고 %s에 이어진다', (id, key) => {
    expect(html.split(`data-testid="touch-naval-${id}"`)).toHaveLength(2);
    expect(read('src/input.ts')).toContain(`['t-naval-${id}', '${key}']`);
  });
  it('원형 화면은 2·3막이 500·1000·1500m 고리와 물결, 반향을 함께 쓴다', () => {
    for (const g of [new Escort(mulberry32(3)), new Route(mulberry32(3))]) {
      expect(g.ping()).toBe(true);
      for (let t = 0; t < 0.5; t += DT) g.step(DT);
      const { scope } = panelOf(g);
      expect([scope!.kind, scope!.range]).toEqual(['sonar', 1500]);
      expect(scope!.wave).toBeGreaterThan(0);
    }
  });
  it('navalState에 새 상태가 나온다', () => {
    for (const s of ['repair: {', 'fires:']) expect(FRONTS[0]).toContain(s);
    for (const s of ['telegraph: {', 'rocket: {', 'evade:', 'decoy:', 'incoming', 'echoes']) expect(FRONTS[1]).toContain(s);
    for (const s of ['sight:', 'ping: {', 'exposed:', 'echoes:', 'threats:']) expect(FRONTS[2]).toContain(s);
  });
});

/* ====================== ⑥ 판과 안내문 ====================== */
describe('판과 안내문', () => {
  it('화면만 0.30.0이고 서버와 꾸러미는 그대로다', () => {
    const pkg = JSON.parse(read('package.json')) as { version: string; dependencies: object };
    expect([APP_VERSION, VERSION, pkg.version, Object.keys(pkg.dependencies)]).toEqual(['0.30.0', '0.21.0', '0.16.0', ['three']]);
  });
  it('README의 새 절이 맨 끝에 하나 있고, 쓰지 않는 말이 없다', () => {
    const readme = read('README.md');
    const HEAD = 'v0.29.0에서 바뀐 것\n------------------\n';
    expect(readme.split(HEAD)).toHaveLength(2);
    const section = readme.slice(readme.indexOf(HEAD), readme.indexOf('v0.30.0에서 바뀐 것\n'));
    expect(section.match(/에서 바뀐 것\n-{10,}/g)).toHaveLength(1);
    for (const s of ['**배포하지 않았습니다.**', '### 이번 판의 한계']) expect(section).toContain(s);
    expect(section).not.toMatch(/https?:\/\/|^ {0,3}## /m);
  });
});
