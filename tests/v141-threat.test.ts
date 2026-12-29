import { describe, expect, it } from 'vitest';
import { chestOf } from '../src/core/pillbox';
import type { Sim, Soldier } from '../src/core/sim';
import { blocked } from '../src/core/solids';
import { classify, dotAlpha, dotRadius, inView, markerAlpha, markersOf, markerSize, pulseAt, scan, strengthOf, THREAT, toScreen, type Clues, type Seen } from '../src/core/threat';
import { place, quiet } from './helpers';

const idle: Clues = { shotAgo: 99, tagAgo: 99, hunting: false, dist: 20, open: false };

/** 트인 길 한쪽 끝에 나를, d미터 앞에 적 하나를 세운다 */
const duel = (d = 20): { s: Sim; foe: Soldier } => {
  const s = quiet();
  s.time = 200;
  place(s.player, -10, -43);
  const foe = s.soldiers.find((b) => b.team === 'enemy')!;
  place(foe, -10 + d, -43);
  return { s, foe };
};
const hide = (s: Sim): void => {
  s.solids.push({ x0: -4, y0: 0, z0: -60, x1: -3.5, y1: 9, z1: -30, mat: 'concrete' });
};
const dot = (s: Sim, foe: Soldier) => scan(s).dots.find((d) => d.id === foe.id);
const seen = (s: Sim, foe: Soldier) => scan(s).seen.find((d) => d.id === foe.id);

describe('드러난 까닭', () => {
  it('쏜 지 2.5초까지는 발사 중이다', () => {
    expect(classify({ ...idle, shotAgo: 0 })).toBe('firing');
    expect(classify({ ...idle, shotAgo: THREAT.fire })).toBe('firing');
    expect(classify({ ...idle, shotAgo: THREAT.fire + 0.01 })).toBeNull();
  });
  it('나를 노리거나 내가 맞힌 지 3초까지는 교전 중이다', () => {
    expect(classify({ ...idle, hunting: true })).toBe('engaged');
    expect(classify({ ...idle, tagAgo: THREAT.hit })).toBe('engaged');
    expect(classify({ ...idle, tagAgo: THREAT.hit + 0.01 })).toBeNull();
  });
  it('시야가 열린 55m 안은 감지다', () => {
    expect(classify({ ...idle, open: true })).toBe('sensed');
    expect(classify({ ...idle, open: true, dist: THREAT.sense })).toBe('sensed');
    expect(classify({ ...idle, open: true, dist: THREAT.sense + 0.1 })).toBeNull();
    expect(classify(idle)).toBeNull();
  });
  it('발사 > 교전 > 감지 순으로 앞선다', () => {
    const all = { shotAgo: 1, tagAgo: 1, hunting: true, dist: 5, open: true };
    expect(classify(all)).toBe('firing');
    expect(classify({ ...all, shotAgo: 9 })).toBe('engaged');
    expect(classify({ ...all, shotAgo: 9, tagAgo: 9, hunting: false })).toBe('sensed');
  });
});

describe('거리와 높이에 따른 세기', () => {
  it('코앞의 같은 높이가 가장 세고, 아무리 약해도 바닥값이 있다', () => {
    expect(strengthOf(0, 0)).toBe(1);
    expect(strengthOf(999, 0)).toBe(0.25);
    expect(strengthOf(0, 999)).toBe(0.35);
    expect(strengthOf(999, -999)).toBeCloseTo(0.25 * 0.35);
  });
  it('멀수록 약해진다', () => {
    for (let d = 1; d <= 90; d++) expect(strengthOf(d, 0)).toBeLessThanOrEqual(strengthOf(d - 1, 0));
    expect(strengthOf(40, 0)).toBeLessThan(strengthOf(10, 0));
  });
  it('높이 차가 클수록 약해지고, 위아래는 같다', () => {
    for (let y = 1; y <= 30; y++) {
      expect(strengthOf(10, y)).toBeLessThanOrEqual(strengthOf(10, y - 1));
      expect(strengthOf(10, -y)).toBe(strengthOf(10, y));
    }
    expect(strengthOf(10, 8)).toBeLessThan(strengthOf(10, 0));
  });
  it.each([[0, 3], [1, 5.5], [0.5, 4.25], [-1, 3], [2, 5.5]])('세기 %f의 점은 반경 %fpx', (k, r) => {
    expect(dotRadius(k)).toBeCloseTo(r);
  });
  it('불투명도는 0.45에서 1까지, 발사 중이면 늘 1이다', () => {
    expect(dotAlpha(0, 'sensed')).toBeCloseTo(0.45);
    expect(dotAlpha(1, 'engaged')).toBe(1);
    for (const k of [0, 0.3, 1]) expect(dotAlpha(k, 'firing')).toBe(1);
  });
  it('발사 고리는 0에서 1로 되풀이해 퍼진다', () => {
    expect(pulseAt(0)).toBe(0);
    let last = 0;
    for (let t = 0.05; t < THREAT.pulse; t += 0.05) {
      expect(pulseAt(t)).toBeGreaterThan(last);
      expect((last = pulseAt(t))).toBeLessThan(1);
    }
    expect(pulseAt(THREAT.pulse + 0.1)).toBeCloseTo(pulseAt(0.1));
  });
  it('머리 위 표시는 16→10px, 0.9→0.45로 준다', () => {
    expect([markerSize(0), markerSize(THREAT.los), markerSize(500)]).toEqual([16, 10, 10]);
    expect(markerAlpha(0)).toBeCloseTo(0.9);
    expect(markerAlpha(THREAT.los)).toBeCloseTo(0.45);
    for (let d = 1; d <= 70; d++) {
      expect(markerSize(d)).toBeLessThanOrEqual(markerSize(d - 1));
      expect(markerAlpha(d)).toBeLessThanOrEqual(markerAlpha(d - 1));
    }
  });
});

describe('지도의 붉은 점', () => {
  it('눈앞의 적은 감지로 뜬다', () => {
    const { s, foe } = duel(20);
    const d = dot(s, foe)!;
    expect(d).toMatchObject({ id: foe.id, x: 10, y: 0, z: -43, dy: 0, state: 'sensed' });
    expect(d.dist).toBeCloseTo(20);
    expect(d.strength).toBeCloseTo(strengthOf(20, 0));
    expect(d.alpha).toBeCloseTo(dotAlpha(d.strength, 'sensed'));
    expect(d.r).toBeCloseTo(dotRadius(d.strength));
  });
  it('벽 뒤에 가만히 있으면 뜨지 않는다', () => {
    const { s, foe } = duel(20);
    hide(s);
    expect(dot(s, foe)).toBeUndefined();
    expect(scan(s).dots).toHaveLength(0);
  });
  it('벽 뒤라도 쏘면 2.5초 동안 뜬다', () => {
    const { s, foe } = duel(20);
    hide(s);
    foe.shotAt = s.time - 1;
    expect(dot(s, foe)).toMatchObject({ state: 'firing', alpha: 1 });
    foe.shotAt = s.time - 2.6;
    expect(dot(s, foe)).toBeUndefined();
  });
  it.each(['visible', 'alertT', 'seenT'] as const)('나를 노리는 적은 %s만으로도 교전으로 뜬다', (k) => {
    const { s, foe } = duel(20);
    hide(s);
    foe.brain!.target = s.player;
    expect(dot(s, foe)).toBeUndefined();
    Object.assign(foe.brain!, { [k]: k === 'visible' ? true : 1 });
    expect(dot(s, foe)!.state).toBe('engaged');
  });
  it('다른 아군을 노리는 적은 교전으로 치지 않는다', () => {
    const { s, foe } = duel(20);
    hide(s);
    Object.assign(foe.brain!, { target: s.soldiers.find((b) => b.brain && b.team === 'ally')!, visible: true, seenT: 3 });
    expect(dot(s, foe)).toBeUndefined();
  });
  it('내가 맞힌 적은 3초 동안 뜬다', () => {
    const { s, foe } = duel(20);
    hide(s);
    s.damage(foe, 10, s.player, false, 'rifle');
    expect(dot(s, foe)!.state).toBe('engaged');
    s.time += 2.9;
    expect(dot(s, foe)!.state).toBe('engaged');
    s.time += 0.2;
    expect(dot(s, foe)).toBeUndefined();
  });
  it('아군이 맞힌 것은 내가 맞힌 것이 아니다', () => {
    const { s, foe } = duel(20);
    hide(s);
    s.damage(foe, 10, s.soldiers.find((b) => b.brain && b.team === 'ally')!, false, 'rifle');
    expect(foe.hurtAt).toBe(s.time);
    expect(dot(s, foe)).toBeUndefined();
  });
  it('되살아난 적은 앞서 맞힌 것으로 드러나지 않는다', () => {
    const { s, foe } = duel(20);
    hide(s);
    s.damage(foe, 10, s.player, false, 'rifle');
    foe.hurtAt = -99;
    expect(dot(s, foe)).toBeUndefined();
  });
  it('55m를 넘으면 보여도 뜨지 않지만, 쏘면 뜬다', () => {
    const { s, foe } = duel(THREAT.sense + 3);
    expect(blocked(s.eye(s.player), chestOf(foe), s.solids)).toBe(false);
    expect(dot(s, foe)).toBeUndefined();
    foe.shotAt = s.time;
    expect(dot(s, foe)!.state).toBe('firing');
  });
  it('짙은 연막 너머는 뜨지 않고, 걷히면 다시 뜬다', () => {
    const { s, foe } = duel(20);
    s.smoke.add({ x: 0, y: 0, z: -43 }, 6.5, 14).age = 3;
    expect(dot(s, foe)).toBeUndefined();
    s.smoke.clear();
    expect(dot(s, foe)!.state).toBe('sensed');
  });
  it('섬광에 눈이 멀면 감지하지 못한다', () => {
    const { s, foe } = duel(20);
    s.flash.pop({ x: -8, y: 0, z: -43 });
    expect(s.flash.blindAt(s.eye(s.player))).toBeGreaterThan(THREAT.blind);
    expect(dot(s, foe)).toBeUndefined();
  });
  it('쓰러진 적과 아군은 찍지 않고, 내가 쓰러지면 아무것도 찍지 않는다', () => {
    const { s, foe } = duel(20);
    place(s.soldiers.find((b) => b.brain && b.team === 'ally')!, 0, -43);
    expect(scan(s).dots.map((d) => d.id)).toEqual([foe.id]);
    foe.alive = false;
    expect(scan(s).dots).toHaveLength(0);
    foe.alive = true;
    s.player.alive = false;
    expect(scan(s)).toEqual({ dots: [], seen: [] });
  });
  it('위층의 적은 dy가 +이고 같은 거리보다 옅다', () => {
    const { s, foe } = duel(12);
    const flat = dot(s, foe)!;
    foe.y = 6;
    const high = dot(s, foe)!;
    expect(high.dy).toBe(6);
    expect(high.strength).toBeLessThan(flat.strength);
    expect(high.r).toBeLessThan(flat.r);
  });
});

describe('머리 위 표시', () => {
  const front = () => ({ visible: true, screenX: 1, screenY: 1 });
  it('시야가 열린 적에만 서고, 벽 뒤에는 쏘고 있어도 서지 않는다', () => {
    const { s, foe } = duel(20);
    expect(seen(s, foe)).toMatchObject({ dist: 20, dy: 0, state: 'sensed' });
    hide(s);
    foe.shotAt = s.time;
    Object.assign(foe.brain!, { target: s.player, visible: true });
    expect(dot(s, foe)!.state).toBe('firing');
    expect(seen(s, foe)).toBeUndefined();
  });
  it('몸은 가려도 머리가 보이면 선다', () => {
    const { s, foe } = duel(20);
    s.solids.push({ x0: 8, y0: 0, z0: -60, x1: 8.5, y1: 1.3, z1: -30, mat: 'concrete' });
    expect(dot(s, foe)).toBeUndefined();
    expect(seen(s, foe)).toBeDefined();
  });
  it('짙은 연막 너머나 연막 속에는 서지 않는다', () => {
    for (const x of [0, 10]) {
      const { s, foe } = duel(20);
      s.smoke.add({ x, y: 0, z: -43 }, 6.5, 14).age = 3;
      expect(seen(s, foe)).toBeUndefined();
      expect(inView(s, s.eye(s.player), s.eye(foe))).toBe(false);
    }
  });
  it('섬광에 눈이 멀면 서지 않는다', () => {
    const { s, foe } = duel(20);
    s.flash.pop({ x: -8, y: 0, z: -43 });
    expect(seen(s, foe)).toBeUndefined();
  });
  it('65m까지 서고 그 너머는 서지 않는다', () => {
    const near = duel(THREAT.los - 1);
    expect(blocked(near.s.eye(near.s.player), near.s.eye(near.foe), near.s.solids)).toBe(false);
    expect(seen(near.s, near.foe)).toBeDefined();
    const far = duel(THREAT.los + 1);
    expect(seen(far.s, far.foe)).toBeUndefined();
  });
  it('숙인 적의 표시는 그만큼 낮게 선다', () => {
    const { s, foe } = duel(20);
    const stand = seen(s, foe)!.top.y;
    foe.height = 1.05;
    expect(stand - seen(s, foe)!.top.y).toBeCloseTo(0.75);
  });
  it('화면 가운데는 보이고, 밖이거나 뒤면 보이지 않는다', () => {
    expect(toScreen(0, 0, 10, 800, 600)).toEqual({ visible: true, screenX: 400, screenY: 300 });
    expect(toScreen(-1, 1, 10, 800, 600)).toEqual({ visible: true, screenX: 0, screenY: 0 });
    for (const [x, y, depth] of [[1.01, 0, 10], [0, -1.01, 10], [0, 0, -10], [0, 0, 0]] as const) {
      expect(toScreen(x, y, depth, 800, 600).visible).toBe(false);
    }
  });
  it('여덟까지만, 화면에 드는 적과 가까운 적부터 고른다', () => {
    const list: Seen[] = Array.from({ length: 12 }, (_, id) => ({ id, dist: 60 - id * 4, dy: 0, state: 'sensed', top: { x: id, y: 0, z: 0 } }));
    const got = markersOf(list, (at) => ({ ...front(), visible: at.x < 10 }));
    expect(got).toHaveLength(THREAT.markers);
    expect(got.map((m) => m.id)).toEqual([9, 8, 7, 6, 5, 4, 3, 2]);
    const few = markersOf(list.slice(8), (at) => ({ ...front(), visible: at.x < 10 }));
    expect(few.map((m) => [m.id, m.visible])).toEqual([[9, true], [8, true], [11, false], [10, false]]);
  });
  it('상태에 정해진 항목만 담는다', () => {
    const { s } = duel(20);
    expect(Object.keys(markersOf(scan(s).seen, front)[0]!).sort()).toEqual(['dist', 'dy', 'id', 'screenX', 'screenY', 'state', 'visible']);
    expect(Object.keys(scan(s).dots[0]!).sort()).toEqual(['alpha', 'dist', 'dy', 'id', 'r', 'state', 'strength', 'x', 'y', 'z']);
  });
});
