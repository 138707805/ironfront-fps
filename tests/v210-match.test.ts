import { describe, expect, it } from 'vitest';
import { mulberry32 } from '../src/core/math';
import { aimOf, ARENA, castShot, clock, EYE, eyeOf, GUN, makeLocal, resultText, scoreText, shotsToDown, walk } from '../src/mp/match';
import { addPlayer, applyHit, HALF, makeRoom, RULES, SPAWNS, startRound, tickRound } from '../src/mp/roomcore';

const look = (yaw: number, pitch = 0) => aimOf({ x: 0, z: 0, yaw, pitch });
/** a에서 b를 보는 각 */
const toward = (a: { x: number; z: number }, b: { x: number; z: number }): number => Math.atan2(-(b.x - a.x), -(b.z - a.z));

describe('참호 마당', () => {
  it('36×36m이고 벽으로 막혀 있다', () => {
    expect(HALF * 2).toBe(36);
    const edge = ARENA.filter((b) => b.prop === 'edge');
    expect(edge).toHaveLength(4);
    for (const b of edge) expect(b.y1).toBeGreaterThan(2.5);
  });
  it('참호 벽·모래주머니·상자·벙커가 있다', () => {
    const n = (p: string): number => ARENA.filter((b) => b.prop === p).length;
    expect([n('trench'), n('bags'), n('crate'), n('bunker')]).toEqual([10, 8, 10, 1]);
  });
  it('반 바퀴 돌리면 똑같아 두 진영이 공평하다', () => {
    const key = (x0: number, x1: number, z0: number, z1: number, y1: number): string => [x0, x1, z0, z1, y1].map((v) => (Math.round(v * 1000) / 1000 || 0).toFixed(3)).join();
    const all = new Set(ARENA.map((b) => key(b.x0, b.x1, b.z0, b.z1, b.y1)));
    for (const b of ARENA) expect(all.has(key(-b.x1, -b.x0, -b.z1, -b.z0, b.y1))).toBe(true);
  });
  it('엄폐물이 서로 파고들지 않는다', () => {
    for (const [i, a] of ARENA.entries()) for (const b of ARENA.slice(i + 1)) if (a.prop !== 'edge' || b.prop !== 'edge') expect(a.x0 < b.x1 - 0.01 && b.x0 < a.x1 - 0.01 && a.z0 < b.z1 - 0.01 && b.z0 < a.z1 - 0.01, `${JSON.stringify(a)} ${JSON.stringify(b)}`).toBe(false);
  });
  it('스폰은 비어 있고 맞은편 스폰이 보이지 않는다', () => {
    for (const s of SPAWNS.flat()) expect(ARENA.some((b) => s.x > b.x0 - 0.4 && s.x < b.x1 + 0.4 && s.z > b.z0 - 0.4 && s.z < b.z1 + 0.4)).toBe(false);
    for (const a of SPAWNS[0]) for (const b of SPAWNS[1]) expect(castShot(eyeOf(a), look(toward(a, b)), [{ id: 'b', ...b }]).id).toBeNull();
  });
  it('두 진영 사이로 걸어갈 수 있다', () => {
    // 격자로 번져 나가 맞은편 스폰에 닿는지 본다
    const free = (x: number, z: number): boolean => Math.abs(x) < HALF - 0.4 && Math.abs(z) < HALF - 0.4 && !ARENA.some((b) => x > b.x0 - 0.4 && x < b.x1 + 0.4 && z > b.z0 - 0.4 && z < b.z1 + 0.4);
    const seen = new Set(['-15,-4']);
    const queue = [[-15, -4]];
    for (const [x, z] of queue) for (const [dx, dz] of [[0.5, 0], [-0.5, 0], [0, 0.5], [0, -0.5]] as const) {
      const [a, b] = [x! + dx, z! + dz];
      if (free(a, b) && !seen.has(`${a},${b}`)) seen.add(`${a},${b}`), queue.push([a, b]);
    }
    for (const s of SPAWNS.flat()) expect(seen.has(`${s.x},${s.z}`)).toBe(true);
    expect(seen.size).toBeGreaterThan(3500);
  });
});

describe('걷기', () => {
  const go = (mx: number, mz: number, yaw: number, sec: number, from = { x: -15, z: -4 }) => {
    const b = makeLocal(from.x, from.z);
    for (let i = 0; i < sec * 60; i++) walk(b, { mx, mz, yaw }, 1 / 60);
    return b;
  };
  it('앞은 보는 쪽이고 오른쪽은 그 오른쪽이다', () => {
    expect(go(0, 1, Math.PI, 0.5).z).toBeGreaterThan(-3);
    expect(go(1, 0, 0, 0.5).x).toBeGreaterThan(-14);
    expect(go(0, 1, Math.PI / 2, 0.5).x).toBeLessThan(-15.5);
  });
  it('비스듬히 가도 더 빠르지 않다', () => {
    const [a, b] = [go(0, 1, 0, 0.8, { x: -9, z: 0 }), go(1, 1, Math.PI / 4, 0.8, { x: -9, z: 0 })];
    expect(Math.hypot(b.x + 9, b.z)).toBeCloseTo(Math.hypot(a.x + 9, a.z), 1);
  });
  it('벽과 경계를 뚫지 못한다', () => {
    const r = mulberry32(3);
    const b = makeLocal(-15, -4);
    for (let i = 0; i < 6000; i++) {
      if (i % 40 === 0) b.vx = b.vz = 0;
      walk(b, { mx: r() * 2 - 1, mz: 1, yaw: Math.floor(i / 40) * 2.4 }, 1 / 30);
      expect(Math.max(Math.abs(b.x), Math.abs(b.z))).toBeLessThan(HALF);
      expect(ARENA.some((s) => b.x > s.x0 && b.x < s.x1 && b.z > s.z0 && b.z < s.z1)).toBe(false);
    }
  });
});

describe('사격', () => {
  const me = { x: -9, z: 0 };
  it('조준선 위의 사람이 맞는다', () => {
    const s = castShot(eyeOf(me), look(0), [{ id: 'a', x: -9, z: -8 }]);
    expect(s.id).toBe('a');
    expect(s.t).toBeGreaterThan(7.3);
    expect(s.t).toBeLessThan(8);
    expect(s.wall).toBeNull();
    expect(s.at.y).toBeCloseTo(EYE);
  });
  it.each([[0.02, true], [0.12, false], [-0.12, false], [Math.PI, false]])('각이 %f 어긋나면 맞음: %s', (off, hit) => expect(castShot(eyeOf(me), look(off), [{ id: 'a', x: -9, z: -8 }]).id !== null).toBe(hit));
  it('머리 위로 쏘면 빗나간다', () => expect(castShot(eyeOf(me), look(0, 0.2), [{ id: 'a', x: -9, z: -8 }]).id).toBeNull());
  it('둘이 겹치면 앞사람이 맞는다', () => {
    const marks = [{ id: 'far', x: -9, z: -12 }, { id: 'near', x: -9, z: -6 }];
    expect(castShot(eyeOf(me), look(0), marks).id).toBe('near');
    expect(castShot(eyeOf(me), look(0), marks.reverse()).id).toBe('near');
  });
  it('벽 뒤의 사람은 맞지 않고, 벽의 자리를 준다', () => {
    const [a, b] = [{ x: -14, z: -4 }, { x: -9, z: -4 }];
    const s = castShot(eyeOf(a), look(toward(a, b)), [{ id: 'b', ...b }]);
    expect(s.id).toBeNull();
    expect(s.wall).toMatchObject({ mat: 'wood', nx: -1 });
    expect(s.at.x).toBeCloseTo(-11.6);
  });
  it('허리 높이의 모래주머니 너머는 머리가 보인다', () => {
    const [a, b] = [{ x: -9, z: 0 }, { x: -4.6, z: 0 }];
    expect(castShot(eyeOf(a), look(toward(a, b)), [{ id: 'b', ...b }]).id).toBe('b');
    expect(castShot(eyeOf(a), look(toward(a, b), -0.25), [{ id: 'b', ...b }]).id).toBeNull();
  });
  it('60m가 끝이다', () => {
    expect(GUN.range).toBe(60);
    const s = castShot({ x: 0, y: 30, z: 0 }, { x: 1, y: 0, z: 0 }, []);
    expect(s).toMatchObject({ t: 60, id: null, wall: null });
    expect(castShot(eyeOf(me), look(0), [{ id: 'a', x: -9, z: -8 }], 5).id).toBeNull();
  });
  it('마당 어디서 쏴도 마당 안에서 멎는다', () => {
    const r = mulberry32(12);
    for (let i = 0; i < 400; i++) {
      const s = castShot(eyeOf({ x: -9, z: 0 }), look(r() * Math.PI * 2), []);
      expect(Math.max(Math.abs(s.at.x), Math.abs(s.at.z))).toBeLessThanOrEqual(HALF + 0.01);
      expect(s.wall).not.toBeNull();
    }
  });
});

describe('피해와 부활', () => {
  it('34짜리는 세 발이고 연사 간격이 서버의 쿨다운보다 길다', () => {
    expect([shotsToDown(), shotsToDown(60), shotsToDown(10)]).toEqual([3, 2, 10]);
    expect(GUN.gap * 1000).toBeGreaterThan(RULES.hitGapMs);
  });
  it('쏘고 맞히고 쓰러지고 일어난다', () => {
    const room = makeRoom('ABCD', 0);
    const rng = mulberry32(1);
    const [a, b] = [addPlayer(room, 0, '가', 'a', rng)!, addPlayer(room, 0, '나', 'b', rng)!];
    startRound(room, 0);
    Object.assign(a, { x: -9, z: 0 });
    Object.assign(b, { x: -9, z: -8 });
    let [t, shots] = [1000, 0];
    while (b.alive) {
      const s = castShot(eyeOf(a), look(toward(a, b)), [b]);
      applyHit(room, 'a', s.id!, RULES.dmg, t);
      shots++;
      t += GUN.gap * 1000;
    }
    expect(shots).toBe(shotsToDown());
    expect(room.scores).toEqual([1, 0]);
    tickRound(room, b.downAt + RULES.respawnMs);
    expect(b).toMatchObject({ alive: true, hp: 100, x: 15 });
  });
});

describe('화면에 적을 글', () => {
  it.each([[180, '3:00'], [179.2, '3:00'], [61, '1:01'], [60, '1:00'], [9.1, '0:10'], [0, '0:00']])('%f초 → %s', (s, want) => expect(clock(s)).toBe(want));
  it('점수는 늘 아군이 앞이다', () => expect([scoreText([3, 7], 0), scoreText([3, 7], 1)]).toEqual(['3 : 7', '7 : 3']));
  it('결과 세 가지', () => expect([resultText(0), resultText(1), resultText(null)]).toEqual(['블루가드 승리', '아이언크라운 승리', '무승부']));
});
