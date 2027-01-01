import { describe, expect, it } from 'vitest';
import { groundUnder, PHYS } from '../src/core/physics';
import { blocked } from '../src/core/solids';
import { NADE_BLAST } from '../src/mp/loadout';
import { buried, MAP_IDS, MAPS } from '../src/mp/maps2';
import { ATTACK, causeName, GUARD, isOp, mirror, OP_BONUS, OP_IDS, OP_NAMES, OPS, ROCKET, ROCKET_BLAST, type WarPiece } from '../src/mp/ops';
import { applyMessage, buildSnap, endRound, hostOf, makeRoom, makeSession, roomInfo, RULES, startRound, tickRound, validateMsg, winnerOf } from '../src/mp/roomcore';
import { cellOf, navOf, standAt, wayTo } from '../src/mp/squad';
import { TANK } from '../src/mp/tank';
import { fieldOf } from '../src/mp/war';
import { aimOf, duel, msgs, place, seat, strike, T0 } from './v250-room';
import { front, gapOf, lone, mount, OPS3, park, quiet, run, sight, WESTWARD } from './v260-room';

const key = (p: WarPiece): string => [p.prop, p.x0, p.x1, p.y0, p.y1, p.z0 + 0, p.z1 + 0, p.ramp ?? ''].join();

describe('모드 셋', () => {
  it('차례와 이름', () => {
    expect(OP_IDS).toEqual(['beach', 'air', 'at']);
    expect(OP_IDS.map((o) => OP_NAMES[o])).toEqual(['상륙저지', '공수방어', '탱크저지']);
    expect([isOp('beach'), isOp('none'), isOp('yard'), isOp(null)]).toEqual([true, false, false, false]);
  });
  it.each(OPS3)('%s: 0번 팀이 지키고 1번 팀이 친다', (op) => expect([OPS[op].attack, GUARD, ATTACK]).toEqual([1, 0, 1]));
  it.each(OPS3)('%s: 두 팀에 저마다의 목표를 알린다', (op) => {
    expect(OPS[op].goal[0].length).toBeGreaterThan(8);
    expect(OPS[op].goal[0]).not.toBe(OPS[op].goal[1]);
  });
  it('맵은 여전히 둘이다', () => expect([MAP_IDS, Object.keys(MAPS)]).toEqual([['yard', 'cross'], ['yard', 'cross']]));
});

describe('전장 셋', () => {
  it.each([['beach', 64], ['air', 68], ['at', 72]] as const)('%s는 한 변이 %dm다', (op, side) => {
    expect(OPS[op].field.half * 2).toBe(side);
    expect(OPS[op].field.note).toContain(`${side}×${side}m`);
  });
  it.each(OPS3)('%s: 위아래가 거울처럼 같다', (op) => {
    const all = OPS[op].field.solids as readonly WarPiece[];
    const set = new Set(all.map(key));
    for (const p of all) expect(set.has(key(mirror(p))), key(p)).toBe(true);
  });
  it.each(OPS3)('%s: 같은 조각이 두 번 놓이지 않는다', (op) => {
    const all = (OPS[op].field.solids as readonly WarPiece[]).map(key);
    expect(new Set(all).size).toBe(all.length);
  });
  it.each(OPS3)('%s: 조각은 모두 반듯하고 전장 둘레를 벗어나지 않는다', (op) => {
    const { half, solids } = OPS[op].field;
    for (const s of solids) {
      expect(s.x1 > s.x0 && s.y1 > s.y0 && s.z1 > s.z0, key(s)).toBe(true);
      expect(Math.max(-s.x0, s.x1, -s.z0, s.z1), key(s)).toBeLessThanOrEqual(half + 1.01);
    }
  });
  it.each(OPS3)('%s: 둘레가 막혀 있다', (op) => {
    const { half, solids } = OPS[op].field;
    for (const [x, z] of [[1, 0], [-1, 0], [0, 1], [0, -1]] as const) expect(blocked({ x: 0, y: 4.9, z: 0 }, { x: x * (half + 2), y: 4.9, z: z * (half + 2) }, solids)).toBe(true);
  });
  it.each(OPS3)('%s: 스폰은 팀마다 둘이고 몸이 묻히지 않는다', (op) => {
    const { spawns, solids } = OPS[op].field;
    for (const team of spawns) {
      expect(team).toHaveLength(2);
      for (const s of team) expect(buried(solids, s.x, groundUnder(s.x, s.z, 1, solids), s.z)).toBe(false);
    }
    expect(Math.min(...spawns[0]!.flatMap((a) => spawns[1]!.map((b) => gapOf(a, b))))).toBeGreaterThan(50);
  });
  it.each(OPS3)('%s: 적의 스폰이 서로 보이지 않거나 사거리 밖이다', (op) => {
    const { spawns, solids } = OPS[op].field;
    for (const a of spawns[0]!) for (const b of spawns[1]!) expect(gapOf(a, b) > 50 || blocked({ ...a, y: 1.5 }, { ...b, y: 1.5 }, solids)).toBe(true);
  });
  it.each(OPS3)('%s: 스폰과 거점과 길목이 걸어서 이어진다', (op) => {
    const o = OPS[op];
    const nav = navOf(op);
    const way = wayTo(nav, cellOf(nav, o.base.x, o.base.z));
    const spots = [...o.field.spawns.flat(), ...o.lanes.flat(), { x: o.zone.x + 3, z: o.zone.z }, ...(o.drops ?? [])];
    for (const s of spots) {
      expect(way[cellOf(nav, s.x, s.z)], `${s.x},${s.z}`).toBeLessThan(250);
      expect(standAt(nav, o, s.x, s.z)).toBe(cellOf(nav, s.x, s.z));
    }
  });
  it.each(OPS3)('%s: 거점은 지키는 쪽에 가깝고 전장 안에 있다', (op) => {
    const { zone, field } = OPS[op];
    expect(zone.x).toBeLessThan(0);
    expect(Math.abs(zone.x) + zone.r).toBeLessThan(field.half);
  });
  it.each(OPS3)('%s: 공격로는 셋이다', (op) => expect(OPS[op].lanes).toHaveLength(3));
  it.each(OPS3)('%s: top은 가장 높은 엄폐물이다', (op) => {
    const { top, solids } = OPS[op].field;
    expect(top).toBe(Math.max(...solids.filter((s) => !['edge', 'sea', 'pillar'].includes(s.prop)).map((s) => s.y1)));
    expect(top).toBeLessThan(5);
  });
  it('새 조각은 전장에만 있고 맵에는 없다', () => {
    const fresh = ['ridge', 'bunker', 'seawall', 'hedgehog', 'teeth', 'wire', 'rubble', 'boat', 'sea'];
    const used = new Set(OPS3.flatMap((op) => OPS[op].field.solids.map((s) => s.prop as string)));
    expect(fresh.filter((f) => !used.has(f))).toEqual([]);
    expect(MAP_IDS.flatMap((m) => MAPS[m].solids.map((s) => s.prop as string)).filter((p) => fresh.includes(p))).toEqual([]);
  });
  it('해안은 오른쪽이 물이고 공수는 하늘에서, 탱크저지는 도로로 온다', () => {
    expect([OPS.beach.shore! < OPS.beach.deep!, !!OPS.air.drops, !!OPS.at.exit, !!OPS.at.lastTanks]).toEqual([true, true, true, true]);
    expect(OPS.air.drops).toHaveLength(5);
  });
  it('fieldOf는 모드의 전장을, 없으면 고른 맵을 준다', () => {
    expect(fieldOf({ op: 'at', map: 'yard' })).toBe(OPS.at.field);
    expect(fieldOf({ map: 'cross' })).toBe(MAPS.cross);
  });
});

describe('모드 고르기', () => {
  it('방장이 고르면 전차와 병사가 생기고 모두에게 알린다', () => {
    const s = seat(2, 'cross');
    const [m] = msgs(s.say(0, { t: 'op', op: 'air' }, T0), 'phase');
    expect(m).toMatchObject({ phase: 'lobby', op: 'air', map: 'cross' });
    expect([s.room.tanks!.length, s.room.bots!.length, roomInfo(s.room, T0).op]).toEqual([2, 10, 'air']);
    expect(s.p.map((p) => p.x)).toEqual([-31, 31]);
  });
  it('맵을 고르지 않은 방이면 기본 맵도 정해진다', () => {
    const s = seat(2, null);
    s.say(0, { t: 'op', op: 'beach' }, T0);
    expect(s.room.map).toBe('yard');
  });
  it('방장이 아니면 고르지 못한다', () => {
    const s = seat(2);
    expect(s.say(1, { t: 'op', op: 'beach' }, T0)).toEqual([]);
    expect('op' in s.room).toBe(false);
  });
  it('세는 중이거나 판이 돌면 바꾸지 못한다', () => {
    const s = seat(2);
    s.say(0, { t: 'start' }, T0);
    expect(s.say(0, { t: 'op', op: 'beach' }, T0 + 10)).toEqual([]);
    startRound(s.room, T0 + 3000);
    expect(s.say(0, { t: 'op', op: 'beach' }, T0 + 3010)).toEqual([]);
  });
  it('같은 것을 다시 고르면 조용하다', () => {
    const s = seat(2);
    expect(s.say(0, { t: 'op', op: 'none' }, T0)).toEqual([]);
    s.say(0, { t: 'op', op: 'at' }, T0);
    expect(s.say(0, { t: 'op', op: 'at' }, T0)).toEqual([]);
  });
  it.each(OPS3)('%s를 골랐다 풀면 처음부터 맵만 고른 방과 똑같다', (op) => {
    const [a, b] = [seat(2, 'cross'), seat(2, 'cross')];
    a.say(0, { t: 'op', op }, T0);
    const out = a.say(0, { t: 'op', op: 'none' }, T0);
    expect(msgs(out, 'phase')[0]).not.toHaveProperty('op');
    const plain = (r: typeof a.room) => JSON.stringify({ ...r, players: r.players.map(({ id: _i, token: _t, ...p }) => p) });
    expect(Object.keys(a.room).sort()).toEqual(Object.keys(b.room).sort());
    expect(JSON.parse(plain(a.room))).toEqual(JSON.parse(plain(b.room)));
  });
  it('방장이 나가면 다음 사람이 고른다', () => {
    const s = seat(3);
    s.say(0, { t: 'leave' }, T0);
    expect(hostOf(s.room.players)).toBe(s.p[1]);
    s.say(1, { t: 'op', op: 'beach' }, T0);
    expect(s.room.op).toBe('beach');
  });
  it('늦게 들어온 사람도 모드를 알고 로켓을 받는다', () => {
    const s = front('beach');
    const late = makeSession();
    const [m] = msgs(applyMessage(s.room, late, T0 + 1000, { t: 'join', name: '늦은이' }), 'welcome');
    expect(m!.room.op).toBe('beach');
    expect(s.room.players[2]).toMatchObject({ rockets: 2 });
    expect(m!.players.every((p) => !('rockets' in p) && !('tank' in p) && !('rocketAt' in p))).toBe(true);
  });
});

describe('메시지 거르기', () => {
  const ok = (m: object) => validateMsg(JSON.stringify(m));
  it.each(['beach', 'air', 'at', 'none'])('op %s', (op) => expect(ok({ t: 'op', op, x: 1 })).toEqual({ t: 'op', op }));
  it.each([['op', { op: 'moon' }], ['op', {}], ['order', { order: 'run' }], ['order', {}], ['board', { tank: 't10' }], ['board', { tank: 3 }], ['board', {}], ['drive', { f: 1 }], ['drive', { f: '1', r: 0 }], ['cannon', { dx: 1 }], ['rocket', {}]] as const)('%s의 잘못된 값 %o는 버린다', (t, m) => expect(ok({ t, ...m })).toBe(null));
  it.each(['assault', 'hold', 'follow'])('order %s', (order) => expect(ok({ t: 'order', order })).toEqual({ t: 'order', order }));
  it('board는 전차의 id나 null이다', () => expect([ok({ t: 'board', tank: 't1' }), ok({ t: 'board', tank: null })]).toEqual([{ t: 'board', tank: 't1' }, { t: 'board', tank: null }]));
  it('drive는 -1..1로 자른다', () => expect(ok({ t: 'drive', f: 9, r: -9 })).toEqual({ t: 'drive', f: 1, r: -1 }));
  it.each(['cannon', 'rocket'] as const)('%s는 사격과 같은 조준을 받고 방향의 길이를 1로 맞춘다', (t) => {
    const m = ok({ t, x: 1, y: 0, z: 2, dx: 0, dy: 0, dz: -1, extra: 5 });
    expect(m).toEqual({ t, x: 1, y: 0, z: 2, dx: 0, dy: 0, dz: -1 });
  });
});

describe('대전차 로켓', () => {
  it.each([['count', 2], ['gapMs', 5000], ['range', 70], ['tank', 180], ['body', 110]] as const)('%s는 %d다', (k, v) => expect(ROCKET[k]).toBe(v));
  it('3.5m 안에서 70까지 나눠 준다', () => expect(ROCKET_BLAST).toMatchObject({ radius: 3.5, damage: 70 }));
  /** 0번이 (4, 0)에서 겨눈다 */
  const shooter = (op: 'beach' | 'at' = 'beach', n = 2) => {
    const s = quiet(op, n);
    place(s.p[0]!, { x: 6, z: 0 }, T0);
    for (const t of s.room.tanks!) park(t, t.x, op === 'beach' ? 25 : t.z);
    return { s, fire: (at: { x: number; y?: number; z: number }, now = T0 + 50, chest = 1) => s.say(0, { t: 'rocket', ...sight(s.p[0]!, PHYS.height - 0.18, at, chest) }, now) };
  };
  it('전차를 바로 맞히면 180이 깎인다', () => {
    const { s, fire } = shooter();
    park(s.room.tanks![1]!, 20, 0);
    const out = fire({ x: 20, z: 0 });
    expect(msgs(out, 'tankhit')).toEqual([{ t: 'tankhit', tank: 't1', dmg: 180, hp: 240, by: s.p[0]!.id }]);
    expect(out.map((o) => o.msg!.t)).toEqual(['rocket', 'boom', 'tankhit']);
  });
  it('세 발이면 부서진다', () => expect(Math.ceil(TANK.hp / ROCKET.tank)).toBe(3));
  it('두 발뿐이고 5초를 기다려야 한다', () => {
    const { s, fire } = shooter();
    expect(fire({ x: 20, z: 0 }, T0 + 50).length).toBeGreaterThan(0);
    expect(fire({ x: 20, z: 0 }, T0 + 3000)).toEqual([]);
    expect(fire({ x: 20, z: 0 }, T0 + 5100).length).toBeGreaterThan(0);
    expect(fire({ x: 20, z: 0 }, T0 + 20_000)).toEqual([]);
    expect(s.p[0]!.rockets).toBe(0);
  });
  it('남은 수는 스냅샷으로 온다', () => {
    const { s, fire } = shooter();
    fire({ x: 20, z: 0 });
    expect(buildSnap(s.room, T0 + 60).obj!.rk).toEqual([1, 2]);
  });
  it('사람이 바로 맞으면 쓰러지고 까닭은 로켓이다', () => {
    const { s, fire } = shooter();
    place(s.p[1]!, { x: 14, z: 0 }, T0);
    expect(msgs(fire(s.p[1]!), 'down')).toEqual([{ t: 'down', id: s.p[1]!.id, by: s.p[0]!.id, w: 'rocket' }]);
  });
  it('병사가 맞으면 botdown이 온다', () => {
    const s = front('beach');
    for (const t of s.room.tanks!) Object.assign(t, { auto: false });
    const b = lone(s, 'b1-1', 14, 0);
    place(s.p[0]!, { x: 6, z: 0 }, T0);
    expect(msgs(s.say(0, { t: 'rocket', ...aimOf(s.p[0]!, b) }, T0 + 50), 'botdown')).toEqual([{ t: 'botdown', id: 'b1-1', by: s.p[0]!.id, w: 'rocket' }]);
  });
  it('곁에서 터지면 덜 다치고, 멀면 다치지 않는다', () => {
    const hurt = (z: number): number => {
      const { s, fire } = shooter();
      place(s.p[1]!, { x: 14, z }, T0);
      fire({ x: 14, z: 0 }, T0 + 50, 0);
      return 100 - s.p[1]!.hp;
    };
    expect(hurt(1.5)).toBeGreaterThan(0);
    expect(hurt(1.5)).toBeLessThanOrEqual(70);
    expect(hurt(5)).toBe(0);
  });
  it('벽에 맞으면 벽에서 터진다', () => {
    const { s, fire } = shooter();
    place(s.p[0]!, { x: 12, z: 9.5 }, T0);
    const [b] = msgs(fire({ x: 0, z: 9.5 }, T0 + 50, 0.5), 'boom');
    expect(b!.x).toBeGreaterThan(4.3);
    expect(b!.x).toBeLessThan(5);
  });
  it('나와 우리 편은 다치지 않는다', () => {
    const { s, fire } = shooter('beach', 4);
    place(s.p[2]!, { x: 8, z: 1 }, T0);
    fire({ x: 8, z: 0 }, T0 + 50, 0);
    expect([s.p[0]!.hp, s.p[2]!.hp]).toEqual([100, 100]);
  });
  it('70m보다 먼 곳에는 닿지 않는다', () => {
    const { s } = shooter();
    const [r] = msgs(s.say(0, { t: 'rocket', x: 6, y: 0, z: 0, dx: 0, dy: 1, dz: 0 }, T0 + 50), 'rocket');
    expect(r!.y).toBeLessThanOrEqual(70 + PHYS.height);
    expect(r!.y).toBeGreaterThan(70);
  });
  it('쓰러지거나 판이 아니면 쏘지 못한다', () => {
    const { s, fire } = shooter();
    s.p[0]!.alive = false;
    expect(fire({ x: 20, z: 0 })).toEqual([]);
    s.p[0]!.alive = true;
    s.room.phase = 'ended';
    expect(fire({ x: 20, z: 0 })).toEqual([]);
  });
  it('다시 나오면 두 발이 채워진다', () => {
    const { s, fire } = shooter();
    fire({ x: 20, z: 0 });
    Object.assign(s.p[0]!, { alive: false, hp: 0, downAt: T0 + 100 });
    run(s.room, T0 + 100, RULES.respawnMs + 200);
    expect(s.p[0]!.rockets).toBe(2);
  });
  it('맵 방에서는 로켓이 없다', () => {
    const s = duel('yard');
    expect(s.say(0, { t: 'rocket', ...aimOf(s.p[0]!, s.p[1]!) }, T0 + 50)).toEqual([]);
    expect('rockets' in s.p[0]!).toBe(false);
  });
  it('이름은 주포와 로켓이 늘고 나머지는 그대로다', () => expect([causeName('cannon'), causeName('rocket'), causeName('rifle'), causeName('nade')]).toEqual(['주포', '대전차 로켓', '돌격소총', '수류탄']));
});

describe('강화 수류탄', () => {
  const toss = (op: 'beach' | 'air' | 'at', gap: number) => {
    const s = quiet(op);
    const t = park(s.room.tanks![1]!, op === 'air' ? 5 : 22, op === 'air' ? -28 : 0);
    place(s.p[0]!, { x: -6, z: 0 }, T0);
    s.say(0, { t: 'throw', ...aimOf(s.p[0]!, { x: 4, z: 0 }) }, T0 + 50);
    Object.assign(s.room.nades![0]!, { x: t.x, y: 0.4, z: t.z + TANK.halfW + gap });
    return msgs(run(s.room, T0, 3000), 'tankhit').map((m) => m.dmg);
  };
  it.each([['beach', 100], ['air', 100], ['at', 120]] as const)('%s: 전차 곁에서 터지면 %d이 깎인다', (op, dmg) => {
    expect(OPS[op].nade).toBe(dmg);
    expect(toss(op, 0.5)).toEqual([dmg]);
  });
  it('폭발 반경의 절반을 벗어나면 전차는 다치지 않는다', () => expect(toss('at', NADE_BLAST.radius / 2 + 0.3)).toEqual([]));
  it('제 편 전차는 다치지 않는다', () => {
    const s = quiet('beach');
    const t = s.room.tanks![0]!;
    place(s.p[0]!, { x: -6, z: 0 }, T0);
    s.say(0, { t: 'throw', ...aimOf(s.p[0]!, { x: 4, z: 0 }) }, T0 + 50);
    Object.assign(s.room.nades![0]!, { x: t.x, y: 0.4, z: t.z + 2 });
    run(s.room, T0, 3000);
    expect(t.hp).toBe(TANK.hp);
  });
});

describe('승패', () => {
  /** 사람을 모두 멀리 치워 둔 조용한 판 */
  const still = (op: 'beach' | 'air' | 'at') => {
    const s = quiet(op);
    if (op === 'air') s.room.bots = [Object.assign(front(op).room.bots!.find((b) => b.id === 'b1-1')!, { y: 5000 })];
    for (const p of s.p) place(p, { x: 20, z: 30 }, T0);
    return s;
  };
  const end = (s: ReturnType<typeof still>, ms: number, from = T0) => msgs(run(s.room, from, ms, (now) => s.p.forEach((p) => remainAt(p, now))), 'end');
  const remainAt = (p: { hp: number }, _now: number): void => void (p.hp = 100);
  it.each(OPS3)('%s: 3분을 버티면 지킨 쪽이 이긴다', (op) => {
    const s = still(op);
    s.room.scores = [3, 9];
    const [m] = end(s, RULES.roundSec * 1000 + 200);
    expect(m).toMatchObject({ t: 'end', winner: 0, scores: [9 + OP_BONUS, 9] });
    expect([s.room.phase, winnerOf(s.room.scores)]).toEqual(['ended', 0]);
  });
  it.each(OPS3)('%s: 거점을 14초 차지하면 친 쪽이 이긴다', (op) => {
    const s = still(op);
    place(s.p[1]!, { x: OPS[op].zone.x + 3, z: 1 }, T0);
    expect(end(s, 13_800)).toEqual([]);
    expect(buildSnap(s.room, T0 + 13_800).obj!.hold).toBeGreaterThan(95);
    expect(end(s, 400, T0 + 13_800)[0]).toMatchObject({ winner: 1 });
  });
  it('지키는 쪽이 함께 서면 차오르지 않고, 친 쪽이 떠나면 천천히 줄어든다', () => {
    const s = still('beach');
    place(s.p[1]!, { x: -15, z: 1 }, T0);
    run(s.room, T0, 6000);
    const had = s.room.hold!;
    expect(had).toBeCloseTo(6, 1);
    place(s.p[0]!, { x: -20, z: 1 }, T0 + 6000);
    run(s.room, T0 + 6000, 2000);
    expect(s.room.hold).toBeCloseTo(had, 5);
    place(s.p[1]!, { x: 20, z: 30 }, T0 + 8000);
    run(s.room, T0 + 8000, 2000);
    expect(s.room.hold).toBeCloseTo(had - 1, 1);
  });
  it('병사도 거점을 차지한다', () => {
    const s = front('beach');
    for (const t of s.room.tanks!) t.auto = false;
    for (const p of s.p) place(p, { x: 20, z: 30 }, T0);
    lone(s, 'b1-1', -15, 0);
    expect(msgs(run(s.room, T0, 20_000), 'end')[0]).toMatchObject({ winner: 1 });
  });
  it('쓰러지거나 끊긴 사람은 세지 않는다', () => {
    const s = still('beach');
    place(s.p[1]!, { x: -15, z: 1 }, T0);
    Object.assign(s.p[1]!, { alive: false, downAt: Infinity });
    run(s.room, T0, 3000);
    expect(s.room.hold).toBe(0);
  });
  it('탱크저지: 공격 전차를 모두 부수면 지킨 쪽이 이긴다', () => {
    const s = still('at');
    Object.assign(s.room.tanks![1]!, { alive: false, hp: 0, downAt: T0 });
    expect(end(s, 20_000)).toEqual([]);
    expect(s.room.tanks![1]!.alive).toBe(false);
    Object.assign(s.room.tanks![2]!, { alive: false, hp: 0, downAt: T0 });
    expect(end(s, 200, T0 + 20_000)[0]).toMatchObject({ winner: 0 });
  });
  it('탱크저지: 공격 전차가 종점에 닿으면 친 쪽이 이긴다', () => {
    const s = still('at');
    park(s.room.tanks![1]!, -20, 0, WESTWARD);
    mount(s, 1, s.room.tanks![1]!);
    const out = run(s.room, T0, 6000, (now) => s.say(1, { t: 'drive', f: 1, r: 0 }, now));
    expect(msgs(out, 'end')[0]).toMatchObject({ winner: 1 });
    expect(s.room.tanks![1]!.x).toBeLessThan(-25);
  });
  it('탱크저지: 지키는 쪽 전차는 종점에 있어도 괜찮다', () => {
    const s = still('at');
    park(s.room.tanks![0]!, -30, 0);
    expect(end(s, 2000)).toEqual([]);
  });
  it('공수방어: 낙하 병력이 다하면 지킨 쪽이 이긴다', () => {
    const s = still('air');
    s.room.troops = 0;
    expect(end(s, 1000)).toEqual([]);
    Object.assign(s.room.bots![0]!, { alive: false, hp: 0, downAt: T0 + 1000, state: 'down' });
    expect(end(s, 200, T0 + 1000)[0]).toMatchObject({ winner: 0 });
  });
  it('공수방어: 낙하 병력은 20명이고 다시 올 때마다 준다', () => {
    const s = front('air');
    expect([OPS.air.troops, s.room.troops, buildSnap(s.room, T0).obj!.troops]).toEqual([20, 15, 20]);
    const b = s.room.bots!.find((q) => q.id === 'b1-1')!;
    Object.assign(b, { alive: false, hp: 0, downAt: T0 - 9000, state: 'down' });
    run(s.room, T0, 200);
    expect([b.alive, b.state, s.room.troops]).toEqual([true, 'drop', 14]);
  });
  it('해안과 탱크저지에는 병력의 끝이 없다', () => {
    for (const op of ['beach', 'at'] as const) expect(['troops' in front(op).room, 'troops' in buildSnap(front(op).room, T0).obj!]).toEqual([false, false]);
  });
  it('열다섯 명을 쓰러뜨려도 판은 끝나지 않는다', () => {
    const s = still('beach');
    s.room.scores = [14, 0];
    place(s.p[0]!, { x: 6, z: 0 }, T0);
    place(s.p[1]!, { x: 14, z: 0 }, T0);
    s.p[1]!.hp = 1;
    const out = s.say(0, strike(s.p[0]!, s.p[1]!), T0 + 50);
    expect(msgs(out, 'down')).toHaveLength(1);
    expect([msgs(out, 'end').length, s.room.phase, s.room.scores[0]]).toEqual([0, 'playing', 15]);
  });
  it('끝난 판에서는 전차도 병사도 멎는다', () => {
    const s = front('beach');
    endRound(s.room);
    const was = JSON.stringify([s.room.bots, s.room.tanks, s.room.hold]);
    tickRound(s.room, T0 + 100);
    expect(JSON.stringify([s.room.bots, s.room.tanks, s.room.hold])).toBe(was);
  });
  it('다시 하면 거점과 전차와 병사가 처음으로 돌아간다', () => {
    const s = front('at');
    run(s.room, T0, 30_000);
    endRound(s.room);
    for (const i of [0, 1]) s.say(i, { t: 'again' }, T0 + 31_000);
    startRound(s.room, T0 + 32_000);
    expect(s.room).toMatchObject({ hold: 0, ticks: 0, scores: [0, 0], orders: ['hold', 'assault'], leads: [null, null] });
    expect(s.room.tanks!.every((t) => t.hp === TANK.hp && t.alive)).toBe(true);
  });
});

describe('스냅샷', () => {
  it.each(OPS3)('%s: 기존 칸은 그대로 두고 셋을 덧붙인다', (op) => {
    const snap = buildSnap(front(op, 4).room, T0);
    expect(Object.keys(snap)).toEqual(['t', 'seq', 'ts', 'players', 'more', 'bots', 'tanks', 'obj']);
    for (const r of snap.players) expect(r).toHaveLength(8);
    for (const r of snap.more!) expect(r).toHaveLength(3);
    for (const r of snap.bots!) expect(r).toHaveLength(7);
    for (const r of snap.tanks!) expect(r).toHaveLength(8);
  });
  it('목표 칸에는 점수와 점유와 명령과 로켓이 있다', () => expect(buildSnap(front('beach').room, T0).obj).toEqual({ sc: [0, 0], hold: 0, orders: [1, 0], by: [-1, -1], rk: [2, 2] }));
  it.each(['yard', 'cross'] as const)('%s 방의 스냅샷에는 새 칸이 없다', (map) => expect(Object.keys(buildSnap(duel(map).room, T0))).toEqual(['t', 'seq', 'ts', 'players', 'more']));
  it('맵 없는 옛 방의 스냅샷은 네 칸뿐이다', () => {
    const s = seat(2, null);
    startRound(s.room, T0);
    expect(Object.keys(buildSnap(s.room, T0))).toEqual(['t', 'seq', 'ts', 'players']);
  });
  it('갓 만든 방에는 새 칸이 하나도 없다', () => {
    const room = makeRoom('ABCD', T0);
    expect(['op', 'tanks', 'bots', 'orders', 'leads', 'seed', 'ticks', 'tickAt', 'hold', 'troops'].filter((k) => k in room)).toEqual([]);
    expect('op' in roomInfo(room, T0)).toBe(false);
  });
});
