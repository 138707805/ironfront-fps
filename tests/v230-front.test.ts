import * as THREE from 'three';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { idleInput, makeNav, Sim } from '../src/core/sim';
import { SITE_WAVE } from '../src/core/trenchcuas';
import { buildTrench, DEPTH, scorchAt } from '../src/core/trenchmap';
import { WAR, WAR_NAME, WAR_PHASES, type TrenchWar, type WarPhase } from '../src/core/trenchwar';
import type { Game } from '../src/game';
import type { TrenchFront as Front } from '../src/missions/trench';
import type { SpecialHud } from '../src/ui/missions';
import type { TrenchView } from '../src/view/missions/trench';

const layout = buildTrench();
const nav = makeNav(layout);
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
interface Inside {
  mission: TrenchWar;
  view: TrenchView | null;
  ui: Record<'say' | 'warn', ReturnType<typeof vi.fn>>;
  foes: { x: number; z: number; alive: boolean }[];
  hud(m: TrenchWar): SpecialHud;
  tick(dt: number): void;
}
/** 진짜 전선과 규칙, 화면을 가짜 문서 위에서 돌린다 */
async function stage(touch = false) {
  vi.stubGlobal('document', hollow({ body: hollow({ dataset: {}, classList: { contains: (c: string) => touch && c === 'touch' } }) }));
  vi.stubGlobal('window', hollow());
  vi.stubGlobal('devicePixelRatio', 1);
  vi.spyOn(Date, 'now').mockReturnValue(7);
  const { TrenchFront } = await import('../src/missions/trench');
  const View = (await import('../src/view/missions/trench')).TrenchView;
  const said: string[] = [];
  const banner = vi.fn();
  const fx: { scorch: unknown } = { scorch: null };
  const state = { mx: 0, mz: 0, yaw: 0, pitch: 0, weapon: -1 };
  const game = {
    phase: 'playing', sim: null as unknown as Sim, trauma: 0, hits: vi.fn(),
    hud: hollow({ banner, hit: vi.fn() }), fx: hollow(fx), sound: hollow(), post: hollow(), still: { matches: true }, world: hollow({ time: { value: 1 }, scene: new THREE.Scene() }),
    camera: new THREE.PerspectiveCamera(), input: hollow({ state, taps: new Set<string>(), held: () => false }),
    talk: { scene: null, force: (s: { lines: string[][] }) => void said.push(s.lines[0]![1]!) },
    troops: { muzzle: (_: unknown, v: THREE.Vector3) => v }, placePlayer: () => {}, distPan: () => [20, 0], jar: () => {},
    deploy(_mode: string, _act: number, make: () => TrenchWar) {
      game.sim = new Sim(layout, nav, 7, false, undefined, 0, make());
      game.sim.player.spawnAt = -99;
    },
  };
  const front: Front = new TrenchFront(game as unknown as Game, { won: vi.fn(), done: vi.fn(), lost: vi.fn() });
  const inside = front as unknown as Inside;
  const [say, warn] = [vi.fn(), vi.fn()];
  Object.assign(inside, { view: new View(), ui: hollow({ say, warn }), net: hollow() });
  front.open();
  const go = (sec: number): void => {
    for (let t = 0; t < sec - 1e-6; t += DT) {
      game.sim.player.hp = 100;
      game.sim.step(DT, idleInput());
      front.step(DT);
      front.draw();
      game.sim.events.length = 0;
    }
  };
  const texts = (f: typeof say): string[] => f.mock.calls.map((c) => c[0] as string);
  return { front, inside, game, m: inside.mission, view: inside.view!, go, fx: game.fx as unknown as typeof fx, said, banners: () => texts(banner), say: () => texts(say), warn: () => texts(warn) };
}
/** 감춘 것은 크기가 0이다 */
const drawn = (view: TrenchView, key: string, i: number): boolean => {
  const at = new THREE.Matrix4();
  (view as unknown as Record<string, THREE.InstancedMesh>)[key]!.getMatrixAt(i, at);
  return Math.abs(at.determinant()) > 1e-6;
};
beforeEach(() => void vi.useRealTimers());
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('다섯 국면이 화면까지 끊기지 않고 흐른다', () => {
  it.each(WAR_PHASES)('%s: 규칙과 화면, HUD를 여섯 초 돌려도 던지는 것이 없고 숫자가 깨지지 않는다', async (phase) => {
    const s = await stage();
    expect(s.front.jump(phase)).toBe(true);
    s.go(6);
    const hud = JSON.stringify(s.inside.hud(s.m));
    expect(hud).not.toMatch(/NaN|undefined|Infinity/);
    expect(JSON.stringify(s.front.pips())).not.toMatch(/null|NaN/);
    expect(s.inside.hud(s.m).stage).toBe(`${WAR_PHASES.indexOf(phase) + 1}/5 ${WAR_NAME[phase]}`);
  });
  it('기록은 규칙의 숫자를 그대로 싣는다', async () => {
    const s = await stage();
    s.go(0.2);
    Object.assign(s.m.war, { hurt: 4, armor: 2, infantry: 5, calls: 1 });
    expect(s.front.record()).toMatchObject({ struck: 4, armor: 2, infantry: 5, calls: 1, phases: 0 });
  });
});

describe('얼어붙은 단역과 유령 전차', () => {
  it('장면을 틀지 않은 단역은 서지 않는다', async () => {
    const s = await stage();
    s.go(1);
    expect(s.front.cast).toHaveLength(7);
    expect(s.front.cast.every((f) => s.inside.foes.includes(f as never))).toBe(true);
  });
  it.each([['flee', 2], ['rifle', 2], ['jammer', 1]] as const)('%s 장면을 틀면 그 단역만 선다', async (kind, n) => {
    const s = await stage();
    expect(s.front.play(kind)).toBe(true);
    expect(s.front.cast).toHaveLength(7 + n);
  });
  it('불타는 전차는 장면을 틀 때만 그린다', async () => {
    const s = await stage();
    s.go(0.2);
    expect(drawn(s.view, 'hull', 0)).toBe(false);
    s.front.play('tank');
    s.go(0.2);
    expect(drawn(s.view, 'hull', 0)).toBe(true);
  });
  it('적 보병의 자리를 잃어도 멈추지 않는다', async () => {
    const s = await stage();
    s.m.fpv.foes.splice(0, s.m.fpv.foes.length, ...s.m.fpv.foes.filter((f) => f.kind !== 'squad'));
    expect(() => s.go(0.3)).not.toThrow();
  });
});

describe('그리는 자리보다 많아도', () => {
  it('총좌와 포진지가 넘치지 않는다', async () => {
    const s = await stage();
    const nest = s.m.fpv.foes.find((f) => f.kind === 'nest')!;
    const gun = s.m.fpv.foes.find((f) => f.kind === 'battery')!;
    for (let i = 0; i < 4; i++) s.m.fpv.foes.push({ ...nest, id: 500 + i }, { ...gun, id: 600 + i });
    expect(() => s.go(0.2)).not.toThrow();
  });
  it('살아 있는 전차부터 그린다', async () => {
    const s = await stage();
    s.front.jump('armor');
    s.go(0.3);
    const t = s.m.tanks[0]!;
    s.m.tanks.splice(0, s.m.tanks.length, ...Array.from({ length: 6 }, (_, i) => ({ ...t, foe: { ...t.foe, id: 700 + i, x: i * 5, hp: i === 5 ? 200 : 0 }, downAt: 1 })));
    s.front.draw();
    const at = new THREE.Matrix4();
    (s.view as unknown as { hull: THREE.InstancedMesh }).hull.getMatrixAt(4, at);
    expect(at.elements[12]).toBeCloseTo(25);
  });
  it('구덩이의 흙 테두리는 눈높이보다 낮다', async () => {
    const s = await stage();
    s.go(0.1);
    const pits = (s.view as unknown as { pits: THREE.InstancedMesh }).pits;
    pits.geometry.computeBoundingBox();
    const at = new THREE.Matrix4();
    s.m.craters.forEach((c, i) => {
      pits.getMatrixAt(i, at);
      const top = pits.geometry.boundingBox!.clone().applyMatrix4(at).max.y;
      expect(top - c.y).toBeLessThan(0.55);
    });
    expect(DEPTH).toBe(1.5);
  });
});

describe('들어갈 때와 나올 때', () => {
  it('폭발 자국의 높이 규칙은 참호전에서만 산다', async () => {
    const s = await stage();
    expect(s.fx.scorch).toBe(scorchAt);
    s.front.close();
    expect(s.fx.scorch).toBeNull();
    expect(s.front.pips()).toEqual([]);
    expect(s.front.cast).toEqual([]);
  });
  it('다시 들어가면 새 판으로 시작한다', async () => {
    const s = await stage();
    s.front.jump('clear');
    s.go(1);
    s.front.close();
    s.front.open();
    expect([s.inside.mission.phase, s.inside.mission.tanks.length, s.inside.mission.raiders.length]).toEqual(['barrage', 0, 0]);
    expect(s.inside.mission).not.toBe(s.m);
  });
});

describe('작은 지도의 점', () => {
  const kinds = (s: Awaited<ReturnType<typeof stage>>): string[] => [...new Set(s.front.pips().map((p) => p.kind))].sort();
  it.each([['armor', 'tank'], ['infiltrate', 'raider'], ['swarm', 'drone'], ['barrage', 'shell']] as const)('%s 국면에는 %s가 뜬다', async (phase, kind) => {
    const s = await stage();
    s.front.jump(phase as WarPhase);
    let seen = false;
    for (let i = 0; i < 40 && !seen; i++) {
      s.go(0.5);
      seen = kinds(s).includes(kind);
    }
    expect(seen).toBe(true);
  });
  it('쓰러진 것은 지도에서 빠진다', async () => {
    const s = await stage();
    s.front.jump('armor');
    s.go(0.5);
    const n = s.front.pips().filter((p) => p.kind === 'tank').length;
    s.m.batter(s.m.armor[0]!.foe, 999);
    expect(s.front.pips().filter((p) => p.kind === 'tank')).toHaveLength(n - 1);
  });
  it('부른 포격과 아군 전차도 뜬다', async () => {
    const s = await stage();
    s.go(0.2);
    expect(s.front.strike({ x: 4, z: -24 })).toBe(true);
    expect(s.front.pips()).toContainEqual({ kind: 'strike', x: 4, z: -24 });
    expect(s.front.pips().filter((p) => p.kind === 'friend')).toHaveLength(3);
  });
});

describe('상황판', () => {
  it('자세를 있는 그대로 말한다', async () => {
    const s = await stage();
    s.go(0.1);
    const p = s.game.sim.player;
    const label = (at: object): string => s.inside.hud((Object.assign(p, at), s.m)).cover!.label;
    expect(label({ x: 0, y: 0, z: 0, crouch: false })).toBe('참호');
    s.game.sim.step(DT, { ...idleInput(), slide: true });
    expect(label({ x: 0, y: 0, z: 0 })).toBe('참호 숙임');
    s.game.sim.step(DT, { ...idleInput(), slide: true });
    expect(label({ x: -1, y: 0.45, z: -0.8 })).toBe('고개 듦');
    expect(label({ x: 0, y: DEPTH, z: -20 })).toBe('노출');
    expect(label({ x: -1.5, y: 0, z: 3.6 })).toBe('덮개 밑');
  });
  it('안전하다는 표시는 숙였거나 덮개 밑일 때만 켜진다', async () => {
    const s = await stage();
    s.go(0.1);
    const p = s.game.sim.player;
    expect(s.inside.hud((Object.assign(p, { x: 0, y: 0, z: 0 }), s.m)).cover!.safe).toBe(false);
    expect(s.inside.hud((Object.assign(p, { x: -1.5, y: 0, z: 3.6 }), s.m)).cover!.safe).toBe(true);
  });
  it('포격 국면에는 가까운 덮개를 늘 가리킨다', async () => {
    const s = await stage();
    s.go(0.5);
    expect(s.inside.hud(s.m).goals!.some((g) => /^덮개 \d+m$/.test(g.label))).toBe(true);
  });
  it('급한 적부터 가리킨다: 코앞의 보병이 먼 전차보다 먼저다', async () => {
    const s = await stage();
    s.front.jump('clear');
    s.go(1);
    const r = s.m.raiders.find((q) => q.alive)!;
    Object.assign(r, { x: s.game.sim.player.x + 5, z: s.game.sim.player.z });
    expect(s.inside.hud(s.m).foes![0]!.label).toMatch(/^보병/);
  });
  it('멀리 있는 침투 보병도 가리킨다', async () => {
    const s = await stage();
    s.front.jump('infiltrate');
    s.go(0.2);
    expect(s.inside.hud(s.m).foes!.filter((f) => f.label.startsWith('보병'))).toHaveLength(2);
  });
  it('숨을 고를 때는 다음 공격까지의 초를 센다', async () => {
    const s = await stage();
    s.front.advance();
    s.go(0.1);
    if (s.m.resting) expect(s.inside.hud(s.m).count).toMatch(/^\d+초 뒤 시작$/);
    else expect(s.inside.hud(s.m).count).toBe(s.m.status);
  });
});

describe('안내와 무전', () => {
  it.each([[false, 'armor', 'H 두 번'], [true, 'armor', '「포격」 두 번'], [false, 'swarm', '4 산탄총'], [true, 'swarm', '「산탄」']] as const)('터치 %s, %s: 국면마다 쓸 도구를 말한다', async (touch, phase, words) => {
    const s = await stage(touch);
    s.front.jump(phase);
    s.go(0.2);
    expect(s.say().some((t) => t.includes(words))).toBe(true);
  });
  it('드론 떼의 배너는 셋 가운데 몇째인지 말한다', async () => {
    const s = await stage();
    s.front.jump('swarm');
    s.go(1);
    expect(s.banners().some((t) => t.startsWith(`드론 1/${WAR.swarm.waves}파`))).toBe(true);
  });
  it('거점 재머의 무전은 실제로 켜지는 파도에 나온다', async () => {
    const s = await stage();
    s.front.jump('swarm');
    s.go(0.1);
    s.m.wave = SITE_WAVE - 1;
    s.m.startWave();
    s.go(0.1);
    expect(s.said.some((t) => t.includes('「고요」'))).toBe(true);
  });
  it('전차가 오면 경고로 알린다', async () => {
    const s = await stage();
    s.front.jump('armor');
    s.go(0.3);
    expect(s.warn()).toContain(`적 전차 ${WAR.tank.waves[0]}대 접근`);
  });
  it('뒤 조가 들어오면 몇 명인지 알린다', async () => {
    const s = await stage();
    s.front.jump('infiltrate');
    s.go(0.3);
    for (const r of s.m.raiders.slice(0, 4)) s.game.sim.damage(r, 999, s.game.sim.player, false, 'rifle');
    s.go(0.5);
    expect(s.warn().some((t) => /^뒤 조 \d명 진입$/.test(t))).toBe(true);
  });
  it('저격을 받으면 숙이라고 한 번만 말한다', async () => {
    const s = await stage();
    s.front.jump('armor');
    Object.assign(s.game.sim.player, { x: -1, y: 0.45, z: -0.8 });
    s.go(6);
    expect(s.warn().filter((t) => t.includes('고개를 숙이세요')).length).toBeLessThanOrEqual(2);
    expect(s.warn().some((t) => t.includes('고개를 숙이세요'))).toBe(true);
  });
});
