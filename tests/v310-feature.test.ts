// @ts-expect-error 이 저장소에는 node 형 정의가 없다
import { readFileSync } from 'node:fs';
import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { Grid, Turns, type Thinker } from '../src/core/herd';
import { aiReport, decide, enter, hear, makeMind, makeSense, NERVE, roleOf, settle, STATES, suppress, type Role, type Sense, type State } from '../src/core/infantry';
import { mulberry32, yawTo } from '../src/core/math';
import { Perf } from '../src/core/perf';
import { idleInput, makeNav, Sim, type PlayerInput } from '../src/core/sim';
import { AT } from '../src/core/trenchguns';
import { buildTrench, DEPTH, inTrench } from '../src/core/trenchmap';
import { FEINT, FLANK, isTactic, TACTIC_ABOUT, TACTIC_NAME, TACTICS, type FeintOp, type FlankOp, type Tactic } from '../src/core/trenchops';
import { Rush, RUSH } from '../src/core/trenchrush';
import { TrenchWar, WAR, WAR_PHASES, type WarEvent, type WarPhase, type WarTank } from '../src/core/trenchwar';
import { tacticList } from '../src/ui/special';
import { APP_VERSION } from '../src/version';
import { SoldierView, type Figure } from '../src/view/soldiers';

const read = (p: string): string => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8') as string;
const html = read('index.html');
const css = read('src/style.css');
const game = read('src/game.ts');
const layout = buildTrench();
const nav = makeNav(layout);
const DT = 1 / 60;

interface Field {
  m: TrenchWar;
  sim: Sim;
  /** sec초를 돌리며 나온 소식을 모은다. each가 참을 돌려주면 멈춘다. */
  go(sec: number, each?: (t: number) => boolean | void, input?: Partial<PlayerInput>, dt?: number): WarEvent[];
}
/** tough면 플레이어와 참호선이 무너지지 않아 규칙만 볼 수 있다 */
function field(tactic: Tactic = 'frontal', phase: WarPhase | null = null, seed = 3, tough = true): Field {
  const m = new TrenchWar(seed, tactic);
  const sim = new Sim(layout, nav, seed, false, undefined, 0, m);
  m.setup(sim);
  if (phase) m.enterPhase(phase);
  return {
    m, sim,
    go(sec, each = () => {}, input = {}, dt = DT) {
      const log: WarEvent[] = [];
      for (let t = 0; t < sec - 1e-6; t += dt) {
        if (tough) {
          Object.assign(sim.player, { hp: 100, alive: true });
          m.line = 100;
        }
        sim.step(dt, { ...idleInput(), yaw: sim.player.yaw, pitch: sim.player.pitch, ...input });
        log.push(...m.news.splice(0));
        m.events.length = m.out.length = sim.events.length = 0;
        if (each(t)) break;
      }
      return log;
    },
  };
}
const has = <T extends WarEvent['t']>(log: readonly WarEvent[], t: T): Extract<WarEvent, { t: T }>[] => log.filter((e): e is Extract<WarEvent, { t: T }> => e.t === t);
const put = (sim: Sim, x: number, z: number, y = DEPTH): void => void Object.assign(sim.player, { x, y, z, vx: 0, vy: 0, vz: 0 });

/* ====================== ① 성능 ====================== */
describe('생각할 차례를 나눈다', () => {
  it('한 프레임에 모두가 생각하지 않고, 저마다 1초에 열 번에서 열다섯 번 생각한다', () => {
    const turns = new Turns();
    const men: (Thinker & { n: number })[] = Array.from({ length: 50 }, (_, i) => ({ thinkT: turns.phase(i), n: 0 }));
    let peak = 0;
    for (let f = 0; f < 240; f++) {
      turns.begin(DT, men.length);
      for (const m of men) if (turns.take(m)) m.n++;
      peak = Math.max(peak, turns.thinking);
    }
    expect(peak).toBeLessThanOrEqual(men.length / 3);
    for (const m of men) expect(m.n / 4).toBeGreaterThanOrEqual(10);
    for (const m of men) expect(m.n / 4).toBeLessThanOrEqual(15);
  });
  it('프레임이 아주 길어도 절반 넘게 한꺼번에 생각하지 않고, 밀린 이도 차례가 온다', () => {
    const turns = new Turns();
    const men = Array.from({ length: 40 }, (_, i) => ({ thinkT: turns.phase(i), n: 0 }));
    for (let f = 0; f < 40; f++) {
      turns.begin(0.25, men.length);
      for (const m of men) if (turns.take(m)) m.n++;
      expect(turns.thinking).toBeLessThanOrEqual(20);
    }
    expect(Math.min(...men.map((m) => m.n))).toBeGreaterThan(5);
  });
});
describe('공간 그리드', () => {
  const roll = mulberry32(7);
  const dots = Array.from({ length: 60 }, () => ({ x: (roll() - 0.5) * 120, z: (roll() - 0.5) * 90 }));
  const grid = new Grid<{ x: number; z: number }>(6);
  for (const d of dots) grid.put(d);
  it('전수 순회와 같은 답을 훨씬 적은 비교로 찾는다', () => {
    grid.compared = 0;
    for (const d of dots) {
      const got = new Set<object>();
      grid.near(d.x, d.z, 8, (o) => got.add(o));
      expect(got).toEqual(new Set(dots.filter((o) => Math.hypot(o.x - d.x, o.z - d.z) <= 8)));
    }
    expect(grid.compared).toBeLessThan((dots.length * dots.length) / 4);
  });
  it('가장 가까운 것도 전수 순회와 같다', () => {
    for (const [x, z] of [[0, 0], [31, -20], [-44, 12]] as const) {
      const want = dots.filter((o) => Math.hypot(o.x - x, o.z - z) <= 30).sort((a, b) => Math.hypot(a.x - x, a.z - z) - Math.hypot(b.x - x, b.z - z))[0] ?? null;
      expect(grid.nearest(x, z, 30)).toBe(want);
    }
  });
  it('칸을 넘을 때만 옮겨 적고, 빼면 사라진다', () => {
    const g = new Grid<{ x: number; z: number }>(6);
    const o = { x: 1, z: 1 };
    g.put(o);
    for (let i = 0; i < 20; i++) {
      o.x += 0.2;
      g.put(o);
    }
    expect(g.moves).toBe(1);
    o.x = 7;
    g.put(o);
    expect([g.moves, g.count]).toEqual([2, 1]);
    g.drop(o);
    expect([g.count, g.nearest(7, 1, 50)]).toEqual([0, null]);
  });
  it('탄도를 따라 훑으면 선에 걸치는 것을 한 번씩만 부른다', () => {
    const seen: object[] = [];
    grid.along(-60, -40, 1, 0.6, 130, 1.5, (o) => seen.push(o));
    expect(new Set(seen).size).toBe(seen.length);
    const l = Math.hypot(1, 0.6);
    const near = dots.filter((o) => {
      const t = ((o.x + 60) * 1 + (o.z + 40) * 0.6) / l;
      return t > 0 && t < 130 && Math.abs((o.x + 60) * 0.6 - (o.z + 40)) / l <= 1.5;
    });
    for (const o of near) expect(seen).toContain(o);
  });
});
describe('수십 명 교전: trenchWarStress', () => {
  it('적 서른과 아군 스물을 세우고, 여러 프레임에 나눠 생각하며, 전수 순회보다 적게 견준다', () => {
    const { m, sim, go } = field('frontal', 'infiltrate');
    go(0.1);
    const got = m.stress(sim, 30, 20);
    expect(got).toEqual({ enemies: 30, allies: 20 });
    let [frames, brute, peak] = [0, 0, 0];
    const from = m.crowd.gridCompared;
    go(10, () => {
      const { aiThinking, aiTotal, raidersAlive, alliesAlive } = m.crowd;
      frames++;
      brute += (raidersAlive + alliesAlive) ** 2;
      peak = Math.max(peak, aiThinking / aiTotal);
      for (const c of m.rush.men) expect(Number.isFinite(c.x + c.z)).toBe(true);
    });
    expect(peak).toBeLessThanOrEqual(0.5);
    expect(m.crowd.gridCompared - from).toBeLessThan(brute / 2);
    expect(frames).toBeGreaterThan(500);
  });
  it.each(TACTICS)('%s에서도 부를 수 있다', (tactic) => {
    const { m, sim, go } = field(tactic);
    go(0.1);
    const got = m.stress(sim);
    expect(got.enemies).toBeGreaterThanOrEqual(30);
    expect(got.allies).toBeGreaterThanOrEqual(20);
    go(1);
  });
});
describe('오래 돌려도 쌓이지 않는다', () => {
  it('다섯 국면을 두 바퀴 돌려도 시신과 연막, 지뢰, 탄이 정해진 수를 넘지 않는다', () => {
    const { m, sim, go } = field('frontal', 'barrage', 5);
    let peak = 0;
    for (let i = 0; i < 2; i++) for (const phase of WAR_PHASES) {
      m.enterPhase(phase);
      go(22, () => {
        peak = Math.max(peak, m.rush.men.filter((c) => c.hp <= 0).length);
      }, {}, 1 / 30);
      expect(m.rounds.list.length + m.frags.length + m.shells.length).toBeLessThan(60);
      expect(sim.smoke.clouds.length).toBeLessThan(20);
      expect(m.mines.mines.length).toBeLessThanOrEqual(WAR.mine.left);
    }
    expect(peak).toBeLessThanOrEqual(RUSH.body.max + 14);
    expect(m.minds.size).toBeLessThanOrEqual(sim.soldiers.length);
    expect(m.rush.herd.count).toBe(m.rush.alive.length);
    expect(m.craters.length).toBeLessThan(80);
  });
});
describe('그리기: 병사가 늘어도 그리기 호출은 그대로다', () => {
  const body = (i: number, over: Partial<Figure> = {}): Figure => ({ brain: { windT: 0 }, loadout: { reloadT: 0, def: { id: 'rifle' } }, id: 100 + i, team: i % 2 ? 'enemy' : 'ally', x: (i % 10) * 2 - 9, y: 0, z: -6 - Math.floor(i / 10) * 9, yaw: 0, pitch: 0, height: 1.75, alive: true, ads: false, diedAt: 0, shotAt: -9, hurtAt: -9, chute: null, ...over }) as Figure;
  const cam = new THREE.PerspectiveCamera(75, 16 / 9, 0.1, 400);
  cam.position.set(0, 1.6, 4);
  cam.updateMatrixWorld();
  const nobody = { soldiers: [], time: 1, demo: false };
  it('다섯이든 백이든 메시 수가 같고, 먼 몸은 간소하게, 등 뒤의 몸은 아예 그리지 않는다', () => {
    const view = new SoldierView();
    const meshes = (): number => {
      let n = 0;
      view.group.traverse((o) => void (o instanceof THREE.InstancedMesh && n++));
      return n;
    };
    const at = meshes();
    view.update(nobody, DT, cam, Array.from({ length: 5 }, (_, i) => body(i)));
    expect(meshes()).toBe(at);
    view.update(nobody, DT, cam, Array.from({ length: 100 }, (_, i) => body(i)));
    expect(meshes()).toBe(at);
    expect(at).toBeLessThanOrEqual(10);
    expect(view.drawn.near).toBeGreaterThan(20);
    expect(view.drawn.far).toBeGreaterThan(20);
    view.update(nobody, DT, cam, Array.from({ length: 20 }, (_, i) => body(i, { z: 60 })));
    expect(view.drawn).toMatchObject({ near: 0, far: 0, culled: 20 });
  });
  it('병사가 들고 나기를 되풀이해도 자리표가 쌓이지 않는다', () => {
    const view = new SoldierView();
    const size = (): number => (view as unknown as { poses: Map<number, unknown> }).poses.size;
    for (let k = 0; k < 700; k++) view.update(nobody, DT, cam, Array.from({ length: 12 }, (_, i) => body(k * 12 + i)));
    // 300프레임마다 걷는다
    expect(size()).toBeLessThan(700 * 12 * 0.8);
  });
  it('참호전의 화면 파일은 프레임마다 새 재질이나 도형을 만들지 않는다', () => {
    const view = read('src/view/missions/trench.ts');
    const loop = view.slice(view.indexOf('  update(m: TrenchWar'));
    expect(loop).not.toMatch(/new THREE\.\w*(Geometry|Material|Mesh)\b/);
    expect(loop.slice(0, loop.indexOf('\n  }\n'))).not.toMatch(/new THREE\./);
  });
});
describe('성능 계측', () => {
  it('최근 2초의 평균과 느린 쪽 5%를 돌려준다', () => {
    const p = new Perf();
    expect(p.read()).toEqual({ fps: 0, frameMsP95: 0, cpuMsP95: 0 });
    for (let i = 0; i < 300; i++) p.add(100, 9);
    for (let i = 0; i < 200; i++) p.add(i % 10 ? 16 : 40, 4);
    const r = p.read();
    expect(r.fps).toBeGreaterThan(50);
    expect(r.fps).toBeLessThan(58);
    expect([r.frameMsP95, r.cpuMsP95]).toEqual([40, 4]);
  });
  it('getState().perf와 __IRONFRONT__.perf()가 같은 것을 돌려준다', () => {
    expect(game).toContain('perf: this.perf()');
    expect(read('src/main.ts')).toContain('perf: () => game.perf()');
    const body = game.slice(game.indexOf('  perf() {')).split('\n  }\n')[0]!;
    for (const k of ['perfLog.read()', 'this.stats', 'aiThinkingThisFrame', 'aiTotal', 'pooled', 'instances']) expect(body, k).toContain(k);
  });
  it.each(['trenchWarStart', 'trenchWarTactic', 'trenchWarPhase', 'trenchWarMountHmg', 'trenchWarTrigger', 'trenchWarAt', 'trenchWarFireAt', 'trenchWarStress', 'trenchWarTrackHit', 'trenchAiReport', 'teleport'])('디버그 훅 %s가 있다', (k) => {
    expect(game).toMatch(new RegExp(`\\n    ${k}: `));
  });
  it('많이 밀리면 해상도를 더 낮추고, 그 몫은 되돌린다', () => {
    expect(game).toContain('this.fps < 24 ? Math.min(floor, DEEP_DPR)');
    expect(game).toContain('this.raises < MAX_RAISES || this.dpr < floor');
  });
});

/* ====================== ② 보병의 판단 ====================== */
const sense = (o: Partial<Sense> = {}): Sense => ({ ...makeSense(), ...o });
describe('보병의 역할과 상태', () => {
  it('여덟 명마다 기관총 사수와 대전차병, 의무병이 하나씩 있다', () => {
    const n = (r: Role): number => Array.from({ length: 8 }, (_, i) => roleOf(i)).filter((q) => q === r).length;
    expect([n('rifleman'), n('mg'), n('at'), n('medic')]).toEqual([5, 1, 1, 1]);
  });
  it('엄폐까지 뛰고, 엄폐하면 쏘고, 동료가 쏘면 다음 엄폐로 옮긴다', () => {
    const m = makeMind('rifleman');
    expect(decide(m, sense())).toBe('advance');
    enter(m, 'advance');
    m.t = 2;
    const there = sense({ shielded: true, cover: 0.8, seen: true });
    const first = decide(m, there);
    expect(['cover', 'suppress']).toContain(first);
    enter(m, first);
    m.t = 3;
    expect(decide(m, { ...there, firing: 2, allies: 3 })).toBe('bound');
    // 쏘아 주는 동료가 없으면 엄폐를 떠나 옮기지 않는다
    expect(decide(m, there)).not.toBe('bound');
  });
  it('기관총 사수는 소총수보다 오래 제압 사격을 한다', () => {
    const s = sense({ shielded: true, cover: 0.7, seen: true, firing: 1, allies: 2 });
    const hold = (role: Role): number => {
      const m = makeMind(role);
      enter(m, 'suppress');
      let t = 0;
      for (; t < 12 && decide(m, s) === 'suppress'; t += 0.1) m.t += 0.1;
      return t;
    };
    expect(hold('mg')).toBeGreaterThan(hold('rifleman') + 1);
  });
  it('제압되면 사기가 떨어져 숨고, 다치면 물러서며, 옆이 비었으면 돌아간다', () => {
    const open = sense({ seen: true });
    const m = makeMind('rifleman');
    m.t = 2;
    expect(decide(m, open)).toBe('advance');
    for (let i = 0; i < 6; i++) suppress(m, 0.15);
    expect(m.supp).toBeGreaterThan(0.8);
    expect(m.morale).toBeLessThan(0.8);
    expect(['cover', 'retreat']).toContain(decide(m, open));
    expect(decide(m, sense({ seen: true, flank: 1 }))).toBe('flank');
    expect(decide(m, sense({ seen: true, hp: 0.25, danger: 0.8 }))).toBe('retreat');
  });
  it('조용해지면 사기를 되찾아 다시 나아가고, 엄폐하면 더 빨리 가라앉는다', () => {
    const [a, b] = [makeMind('rifleman'), makeMind('rifleman')];
    for (const m of [a, b]) for (let i = 0; i < 8; i++) suppress(m, 0.15);
    for (let t = 0; t < 2; t += 0.1) {
      settle(a, 0.1, true);
      settle(b, 0.1, false);
    }
    expect(a.supp).toBeLessThan(b.supp);
    for (let t = 0; t < 12; t += 0.1) settle(a, 0.1, true);
    expect([a.supp, a.morale]).toEqual([0, 1]);
    expect(decide(a, sense())).toBe('advance');
  });
  it('보이지 않아도 소리가 난 쪽을 경계하고, 멀면 듣지 못한다', () => {
    const m = makeMind('rifleman');
    expect(hear(m, { x: 0, z: 0 }, { x: 30, z: 0 }, 20)).toBe(false);
    expect(m.alertT).toBe(0);
    expect(hear(m, { x: 0, z: 0 }, { x: 15, z: 0 }, 46)).toBe(true);
    expect([m.earX, m.earZ, m.alertT]).toEqual([15, 0, NERVE.alert]);
    const quiet = makeMind('rifleman');
    enter(m, 'cover');
    enter(quiet, 'cover');
    m.t = quiet.t = 2;
    const s = sense({ shielded: true, cover: 0.5 });
    expect(decide(m, s)).toBe('cover');
    expect(decide(quiet, s)).toBe('advance');
  });
  it('쓰러진 이는 스스로 일어서지 못하고, 요약은 죽은 이를 역할에서 뺀다', () => {
    const list = ['downed', 'dead', 'cover'].map((s) => Object.assign(makeMind('medic'), { state: s as State }));
    expect(decide(list[0]!, sense())).toBe('downed');
    const r = aiReport(list);
    expect(r.roles.medic).toBe(2);
    expect([r.states.downed, r.states.dead, r.states.cover]).toEqual([1, 1, 1]);
    expect(Object.keys(r.states).sort()).toEqual([...STATES].sort());
  });
});
describe('들판에서 서로 도우며 싸운다', () => {
  it('돌격하는 동안 엄폐·제압·약진·우회·후퇴가 모두 나온다', () => {
    const { m, sim, go } = field('frontal', 'infiltrate');
    go(0.1);
    m.stress(sim, 30, 20);
    const seen = new Set<string>();
    const log = go(40, (t) => {
      for (const r of m.roster()) seen.add(r.state);
      if (Math.floor(t * 4) % 2) for (const c of m.rush.alive) if (Math.abs(c.x - sim.player.x) < 12) suppress(c.mind, 0.01);
    });
    for (const s of ['advance', 'cover', 'suppress', 'bound', 'retreat', 'flank', 'downed']) expect(seen, s).toContain(s);
    expect(has(log, 'cover').length + has(log, 'snipe').length).toBeGreaterThan(5);
    const ai = m.report(sim.player).ai;
    expect(ai.avgMorale).toBeGreaterThan(0);
    expect(ai.avgMorale).toBeLessThanOrEqual(1);
    expect(ai.avgSuppression).toBeGreaterThanOrEqual(0);
  });
  it('의무병이 곁의 부상자를 일으킨다', () => {
    const rush = new Rush(mulberry32(4));
    let revived = 0;
    for (let k = 0; k < 12 && !revived; k++) {
      rush.clear();
      const hurt = rush.spawn(0, -40, 'assault', 'rifleman');
      rush.spawn(3, -41, 'assault', 'medic');
      rush.hurt(hurt, RUSH.hp + 5, 'rifle', 0);
      for (let t = 0; t < 8; t += DT) rush.step(DT, t, { x: 40, y: 0, z: 0 }, []);
      revived = rush.stats.revived;
      if (revived) expect(hurt.hp).toBeGreaterThan(0);
    }
    expect(revived).toBe(1);
  });
  it('서로 겹치거나 물건에 끼이지 않고, 제자리에서 떨지 않는다', () => {
    const { m, sim, go } = field('frontal', 'infiltrate', 2);
    go(0.1);
    m.stress(sim, 30, 20);
    const was = new Map<number, { x: number; z: number; dx: number; dz: number }>();
    const shake = new Map<number, number>();
    let [pairs, over, stuck] = [0, 0, 0];
    go(20, () => {
      const live = m.rush.alive.filter((c) => c.mode !== 'leap');
      for (let a = 0; a < live.length; a++) for (let b = a + 1; b < live.length; b++) {
        pairs++;
        if (Math.hypot(live[a]!.x - live[b]!.x, live[a]!.z - live[b]!.z) < 0.5) over++;
      }
      for (const c of live) {
        if (c.z < -6) for (const s of sim.solids) if (s.mat !== 'dirt' && s.y0 < DEPTH + 1 && s.y1 > DEPTH + 0.6 && c.x > s.x0 && c.x < s.x1 && c.z > s.z0 && c.z < s.z1) stuck++;
        const o = was.get(c.id);
        const [dx, dz] = o ? [c.x - o.x, c.z - o.z] : [0, 0];
        // 걸음이 바로 앞 걸음과 정반대면 떤 것으로 센다
        if (o && dx * o.dx + dz * o.dz < -1e-5) shake.set(c.id, (shake.get(c.id) ?? 0) + 1);
        was.set(c.id, { x: c.x, z: c.z, dx, dz });
      }
    });
    expect(over / pairs).toBeLessThan(0.002);
    expect(stuck).toBe(0);
    for (const n of shake.values()) expect(n).toBeLessThan(40);
  });
  it('명부에 아군과 적이 역할·상태와 함께 실린다', () => {
    const { m, sim, go } = field('frontal', 'infiltrate');
    go(0.1);
    m.stress(sim, 12, 12);
    go(1);
    const list = m.roster();
    expect(new Set(list.map((r) => r.side))).toEqual(new Set(['ally', 'enemy']));
    for (const r of list) {
      expect(['rifleman', 'mg', 'at', 'medic']).toContain(r.role);
      expect(STATES).toContain(r.state);
    }
    expect(new Set(list.map((r) => r.id)).size).toBe(list.length);
  });
  it('전우는 따르거나 자리를 지킨다', () => {
    const { m, go } = field('frontal', 'infiltrate');
    go(0.1);
    expect(['follow', 'hold']).toContain(m.matesOrder);
  });
});

/* ====================== ③ 세 전술 ====================== */
describe('세 전술', () => {
  it('이름과 설명이 있고, 저마다 국면과 목표 문구가 있다', () => {
    expect(TACTICS).toEqual(['frontal', 'feint', 'flank']);
    expect([isTactic('feint'), isTactic('x')]).toEqual([true, false]);
    for (const t of TACTICS) {
      expect(TACTIC_NAME[t].length + TACTIC_ABOUT[t].length).toBeGreaterThan(8);
      const { m, sim, go } = field(t);
      const log = go(0.5);
      const r = m.report(sim.player);
      expect([r.tactic, r.stageNo]).toEqual([t, 1]);
      expect(r.stages).toBeGreaterThanOrEqual(3);
      expect(r.objective).toMatch(/세요/);
      expect(r.objective.length).toBeLessThan(40);
      expect(t === 'frontal' || has(log, 'stage').length).toBeTruthy();
    }
  });
  it('전면전은 전의 다섯 국면 점프를 그대로 받는다', () => {
    for (const phase of WAR_PHASES) {
      const { m, sim, go } = field('frontal', phase);
      go(0.5);
      expect(m.report(sim.player)).toMatchObject({ tactic: 'frontal', phase });
    }
  });
  it('마지막 파도가 꺾이면 아군이 참호를 나서 되받아친다', () => {
    const { m, go } = field('frontal', 'clear');
    const log = go(90, () => {
      for (const c of m.rush.alive) if (m.phaseT % 1 < DT) m.rush.hurt(c, 40, 'rifle', m.time);
      return m.counter;
    });
    expect(m.counter).toBe(true);
    expect(has(log, 'counter')[0]!.n).toBeGreaterThan(0);
  });
});
describe('교란', () => {
  const start = (seed = 3, tough = true): Field & { op: FeintOp } => {
    const f = field('feint', null, seed, tough);
    return { ...f, op: f.m.op as FeintOp };
  };
  it('고르지 않으면 무전이 쪽을 정해 준다', () => {
    const { op, go } = start();
    expect(op.stage.id).toBe('plan');
    const log = go(FEINT.plan + 1);
    expect(op.side).not.toBeNull();
    expect(op.stage.id).toBe('decoy');
    expect(has(log, 'radio').length).toBeGreaterThan(0);
  });
  it('양동이 무르익으면 예비대가 그쪽으로 끌려가고 반대쪽 틈이 열린다', () => {
    const { m, op, sim, go } = start();
    expect(op.choose('west')).toBe(true);
    expect(op.choose('east')).toBe(false);
    put(sim, -31, 3.5, 0);
    const was = op.reserveX;
    const log = go(40, () => {
      m.call(sim.player, { x: -32, y: 1.5, z: -24 });
      return op.stage.id === 'breach' && op.pull > 0.75;
    });
    expect(op.stage.id).toBe('breach');
    expect(op.gap.x).toBeGreaterThan(40);
    go(5);
    expect(op.reserveX).toBeLessThan(was - 8);
    expect(has(log, 'stage').map((e) => e.no)).toEqual([1, 2, 3]);
    const r = op.report().feint;
    expect(r).toMatchObject({ side: 'west', mainSide: 'east', collapsed: false, open: true });
    expect(r.reserve.alive).toBeGreaterThan(0);
  });
  it('양동이 일찍 꺼지면 예비대가 돌아와 틈을 막는다', () => {
    const { m, op, go } = start();
    op.choose('east');
    go(1);
    // 양동조가 쓰러지고 포격도 사격도 없다
    for (const g of m.garrison.men) if (g.order === 'sortie') m.garrison.hurt(g, 999, m.time);
    const log = go(130, () => op.collapsed);
    expect(op.collapsed).toBe(true);
    expect(has(log, 'radio').some((e) => e.text.includes('예비대'))).toBe(true);
    expect(op.reserve.some((c) => c.order === 'hunt')).toBe(true);
    expect(op.status).toContain('예비대');
  });
  it('아군만으로는 틈을 끝내 굳히지 못하고, 내가 가면 이긴다', () => {
    const { m, op, sim, go } = start(2);
    op.choose('west');
    put(sim, -31, 3.5, 0);
    go(150, () => {
      if (op.stage.id !== 'secure') m.call(sim.player, { x: -32, y: 1.5, z: -24 });
      return op.holdT >= FEINT.hold * FEINT.most;
    });
    expect(op.stage.id).toBe('secure');
    go(12);
    expect(m.done).toBe(false);
    expect(op.holdT).toBeLessThan(FEINT.hold);
    put(sim, op.gap.x, op.gap.z);
    go(20, () => m.over);
    expect([m.done, m.failed]).toEqual([true, false]);
    expect(m.score).toBeGreaterThan(300);
    expect(m.reason).toContain('틈');
  });
  it('아무것도 하지 않으면 이기지 못한다', () => {
    const { m, go } = start(4, false);
    go(FEINT.limit + 20, () => m.over, {}, 1 / 30);
    expect([m.done, m.failed]).toEqual([false, true]);
    expect(m.reason).toMatch(/(습니다|세요)\.$/);
  });
  it('연막 너머로는 적의 사격이 덜 맞는다', () => {
    const { m, sim, go } = start();
    go(0.1);
    const [from, to] = [{ x: 0, y: 2, z: -40 }, { x: 0, y: 2, z: -5 }];
    const clear = sim.smoke.aim(from, to);
    m.screen(0, -20, 7, 20);
    go(2.5);
    expect(sim.smoke.aim(from, to)).toBeLessThan(clear * 0.5);
  });
});
describe('후방기습', () => {
  const start = (seed = 3): Field & { op: FlankOp } => {
    const f = field('flank', null, seed);
    return { ...f, op: f.m.op as FlankOp };
  };
  it('포진지와 지휘부, 보급고가 목표이고 밤이라 보초의 눈이 짧다', () => {
    const { op, m, sim, go } = start();
    go(0.2);
    expect(op.targets.map((t) => t.id)).toEqual(['battery', 'hq', 'depot']);
    const r = op.report().flank;
    expect(r).toMatchObject({ detection: 0, alarms: 0, stealth: true, night: true, destroyed: 0 });
    expect(r.sight).toBeLessThan(FLANK.sight.range);
    expect(m.report(sim.player)).toMatchObject({ tactic: 'flank', stage: 'infil' });
  });
  it('보초 앞에 서면 들켜 경계가 오르고 추격을 받는다', () => {
    const { op, sim, go } = start();
    go(0.2);
    const s = op.sentries[0]!.c;
    const log = go(12, () => {
      put(sim, s.x - Math.sin(s.yaw) * 9, s.z - Math.cos(s.yaw) * 9);
      return op.spotted;
    });
    expect(op.spotted).toBe(true);
    expect(op.alarms).toBe(1);
    expect(has(log, 'alarm').length).toBeGreaterThan(0);
    expect(op.report().flank.stealth).toBe(false);
  });
  it('보초의 등 뒤로 지나가면 들키지 않는다', () => {
    const { op, sim, go } = start();
    go(0.2);
    const s = op.sentries[0]!.c;
    go(3, () => put(sim, s.x + Math.sin(s.yaw) * 12, s.z + Math.cos(s.yaw) * 12));
    expect(op.spotted).toBe(false);
  });
  it('세 목표를 폭약으로 부수고 참호로 돌아오면 이긴다', () => {
    const { op, m, sim, go } = start();
    go(0.2);
    for (const t of op.targets) {
      const log = go(25, () => {
        put(sim, t.x + 2, t.z + 2);
        if (t.hp > 0 && op.action(sim)) op.act(sim);
        return t.hp <= 0;
      });
      expect(t.hp, t.id).toBeLessThanOrEqual(0);
      expect(has(log, 'target').length).toBeGreaterThan(0);
    }
    expect(op.report().flank.destroyed).toBe(3);
    expect(op.stage.id).toBe('exfil');
    put(sim, FLANK.start.x, FLANK.start.z, 0);
    expect(inTrench(FLANK.start.x, FLANK.start.z)).toBe(true);
    go(2, () => m.over);
    expect(m.done).toBe(true);
  });
  it('들키지 않고 끝내면 점수가 더 높다', () => {
    const score = (alarm: boolean): number => {
      const { op } = start();
      for (const t of op.targets) t.hp = 0;
      if (alarm) op.alarms = 1;
      return op.score;
    };
    expect(score(false)).toBeGreaterThan(score(true));
  });
});

/* ====================== ④ 전차 저지 ====================== */
describe('적 전차 저지', () => {
  const armor = (seed = 3, guarded = false): Field & { t: WarTank } => {
    const f = field('frontal', 'armor', seed);
    f.go(12, () => f.m.tanks.length > 0 && f.m.tanks[0]!.foe.z > -46 && (!guarded || f.m.rush.escorts(f.m.tanks[0]!.foe.id) > 0));
    for (const a of f.m.allies) a.hp = 0;
    return { ...f, t: f.m.tanks[0]! };
  };
  it('궤도가 다하면 영영 서지만 포탑은 계속 돌고 쏜다', () => {
    const { m, sim, t, go } = armor();
    m.cutTrack(t, WAR.track.hp / 2);
    expect([t.mobilityKill, t.trackHp]).toEqual([false, WAR.track.hp / 2]);
    m.cutTrack(t, WAR.track.hp / 2);
    expect([t.mobilityKill, t.trackHp]).toEqual([true, 0]);
    const z = t.foe.z;
    put(sim, t.foe.x + 24, 0, 0);
    const turret = t.turret;
    let turned = 0;
    const log = go(16, () => {
      t.foe.hp = WAR.tank.hp;
      turned = Math.max(turned, Math.abs(t.turret - turret));
    });
    expect(t.foe.z).toBe(z);
    expect(turned).toBeGreaterThan(0.1);
    expect(has(log, 'mobility')).toHaveLength(1);
    expect(has(log, 'cannon').some((e) => e.foe)).toBe(true);
    expect(m.report(sim.player).tanks[0]).toMatchObject({ immobilized: true, mobilityKill: true, trackHp: 0 });
  });
  it('옆을 쏘면 정면보다 크게 다치고 약점으로 센다', () => {
    const shoot = (dx: number, dz: number): { lost: number; weak: number } => {
      const { m, sim, t, go } = armor();
      for (const g of m.garrison.men) g.hp = 0;
      go(0.1);
      const was = t.foe.hp;
      put(sim, t.foe.x + dx, t.foe.z + dz);
      m.takeAt('recoilless');
      go(0.5, () => void (sim.player.y = DEPTH));
      const eye = sim.eye(sim.player);
      const d = { x: t.foe.x - eye.x, y: DEPTH + 1.5 - eye.y, z: t.foe.z - eye.z };
      m.fireAt(sim, yawTo(d.x, d.z), Math.atan2(d.y, Math.hypot(d.x, d.z)));
      go(1);
      return { lost: was - t.foe.hp, weak: t.weak };
    };
    const [side, front] = [shoot(16, 0), shoot(0, 16)];
    expect(side.lost).toBeGreaterThan(front.lost * 1.5);
    expect(side.weak).toBe(1);
    expect(front.weak).toBe(0);
    expect(AT.recoilless.damage).toBeGreaterThan(0);
  });
  it('위협받으면 연막을 펼쳐 정해진 동안 명중이 떨어지고, 다 쓰면 펼치지 못한다', () => {
    const { m, sim, t, go } = armor();
    t.screens = WAR.screen.count;
    t.screenT = 0;
    const eye = { x: t.foe.x, y: 1.5, z: 0 };
    const to = { x: t.foe.x, y: DEPTH + 1.5, z: t.foe.z };
    const clear = sim.smoke.aim(eye, to);
    m.cutTrack(t, 100);
    expect(m.threaten(t)).toBe(true);
    expect(m.threaten(t)).toBe(false);
    go(2.5);
    expect(m.report(sim.player).tanks[0]!.smoke).toBe(true);
    expect(sim.smoke.aim(eye, to)).toBeLessThan(clear * 0.6);
    t.screens = 0;
    t.screenT = 0;
    expect(m.threaten(t)).toBe(false);
  });
  it('호위 보병이 전차 뒤에 붙어 함께 온다', () => {
    const { m, sim, t, go } = armor(3, true);
    let near = 0;
    go(6, () => {
      const mine = m.rush.alive.filter((c) => c.order === 'escort' && c.ward === t.foe.id);
      if (mine.some((c) => c.z < t.foe.z && Math.hypot(c.x - t.foe.x, c.z - t.foe.z) < 9)) near++;
    });
    expect(near).toBeGreaterThan(60);
    expect(m.report(sim.player).tanks[0]!.escort).toBeGreaterThan(0);
  });
  it('위협받으면 호위의 일부가 흩어져 사수를 찾는다', () => {
    const { m, t } = armor(3, true);
    const n = m.rush.escorts(t.foe.id);
    expect(n).toBeGreaterThan(1);
    t.screenT = 0;
    m.threaten(t);
    expect(m.rush.escorts(t.foe.id)).toBeLessThan(n);
  });
  it('매복한 아군 대전차병이 멈춘 전차의 옆을 쏜다', () => {
    const { m, t, go } = armor();
    m.cutTrack(t, 100);
    const log = go(30, () => void (t.foe.hp = WAR.tank.hp));
    const mine = has(log, 'ambush').filter((e) => !e.foe);
    expect(mine.length).toBeGreaterThan(0);
    expect(mine.some((e) => e.hit && e.spot)).toBe(true);
  });
  it('지뢰를 밟으면 궤도가 끊기고 크게 다친다', () => {
    const { m, sim, t, go } = armor();
    for (const g of m.garrison.men) g.hp = 0;
    put(sim, t.foe.x, t.foe.z + 9);
    const mine = m.layMine(sim);
    expect(mine).not.toBeNull();
    expect(m.mines.left).toBe(WAR.mine.left - 1);
    const was = t.foe.hp;
    const log = go(10, () => {
      if (t.foe.z < -20) put(sim, 60, 2, 0);
      return t.mobilityKill;
    });
    expect(t.mobilityKill).toBe(true);
    expect(was - t.foe.hp).toBeGreaterThanOrEqual(WAR.mine.damage * 0.9);
    expect(has(log, 'mine').map((e) => e.state)).toContain('blast');
  });
  it('상태에 전차마다의 형편이 모두 실린다', () => {
    const { m, sim } = armor();
    for (const k of ['immobilized', 'mobilityKill', 'trackHp', 'smoke', 'escort', 'weakHits', 'turret', 'hp']) expect(m.report(sim.player).tanks[0]).toHaveProperty(k);
  });
});

/* ====================== ⑤ 화면 ====================== */
describe('전술 고르기와 HUD', () => {
  it('세 단추가 전술의 이름과 시험 이름표를 달고 있다', () => {
    const list = tacticList();
    for (const t of TACTICS) {
      expect(list).toContain(`data-testid="trench-tactic-${t}"`);
      expect(list).toContain(TACTIC_NAME[t]);
    }
    expect(list.split('<button')).toHaveLength(4);
  });
  it('지금 전술과 목표, 양동의 두 방향이 HUD에 하나씩 있다', () => {
    for (const id of ['trench-tactic', 'trench-objective', 'trench-feint-west', 'trench-feint-east']) expect(html.split(`data-testid="${id}"`), id).toHaveLength(2);
    expect(css).toContain('#trench-sides');
    expect(read('src/ui/hudsafe.ts')).toContain('#trench-sides');
  });
  it('휴대폰에도 지뢰와 명령 단추가 있다', () => {
    const touch = html.slice(html.indexOf('id="touch"'));
    for (const id of ['t-trench-mine', 't-op-act']) expect(touch).toContain(`id="${id}"`);
  });
  it('난수는 씨앗에서만 나온다', () => {
    for (const f of ['herd', 'infantry', 'garrison', 'trenchops', 'trenchrush', 'trenchwar', 'perf']) expect(read(`src/core/${f}.ts`), f).not.toContain(['Math', 'random'].join('.'));
  });
  it('같은 씨앗이면 같은 싸움이 된다', () => {
    const play = (): string => {
      const { m, sim, go } = field('frontal', 'infiltrate', 9);
      go(0.1);
      m.stress(sim, 20, 10);
      go(6);
      return JSON.stringify(m.roster());
    };
    expect(play()).toBe(play());
  });
});

/* ====================== 판과 안내문 ====================== */
describe('판과 안내문', () => {
  it('판 번호는 0.31.0이고, 꾸러미의 번호는 그대로다', () => expect([APP_VERSION, (JSON.parse(read('package.json')) as { version: string }).version]).toEqual(['0.31.0', '0.16.0']));
  it('README의 새 절이 맨 끝에 하나 있고, 새 훅과 이름표가 적혀 있다', () => {
    const readme = read('README.md');
    const HEAD = 'v0.31.0에서 바뀐 것\n------------------\n';
    expect(readme.split(HEAD)).toHaveLength(2);
    const section = readme.slice(readme.indexOf(HEAD));
    expect(section.match(/에서 바뀐 것\n-{10,}/g)).toHaveLength(1);
    for (const s of ['**배포하지 않았습니다.**', '### 이번 판의 한계', 'trenchWarStress', 'trenchWarTactic', 'trenchWarTrackHit', 'trenchAiReport', 'coopSoloStart', 'mp-coop-arc1', 'mp-fullscreen']) expect(section).toContain(s);
    expect(section).not.toMatch(/https?:\/\/|^ {0,3}## /m);
  });
  it('새 규칙 파일은 시드로만 굴러간다', () => {
    for (const f of ['herd', 'infantry', 'garrison', 'trenchops', 'trenchwar', 'trenchrush']) expect(read(`src/core/${f}.ts`), f).not.toContain('Math.random');
  });
});
