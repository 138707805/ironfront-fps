import { describe, expect, it } from 'vitest';
import { mulberry32 } from '../src/core/math';
import { COOP, COOP_IDS, COOPS, nextCoop, type CoopId } from '../src/mp/coop';
import { OP_IDS, OPS } from '../src/mp/ops';
import type { ClientMsg } from '../src/mp/protocol';
import { addPlayer, applyHit, buildSnap, CLOSE, disconnect, endRound, findPlayer, hostOf, pickTeam, publicPlayer, removePlayer, roomInfo, RULES, startRound, sweep, tickRound, validateMsg, winnerOf, type Out, type Room } from '../src/mp/roomcore';
import { BOT } from '../src/mp/squad';
import { aimOf, duel, msgs, place, seat, strike, T0 } from './v250-room';
import { CO3, calm, clear, fell, gather, pass, rout, sortie } from './v270-room';

const teams = (room: Room): string => room.players.map((p) => `${p.slot}:${p.team}`).join(' ');
/** id와 열쇠를 자리 이름으로 바꾼 글 */
const plain = (room: Room, v: unknown): string => room.players.reduce((t, p, i) => t.replaceAll(p.id, `<${i}>`).replaceAll(p.token, `<열쇠${i}>`), JSON.stringify(v));

describe('메시지 검사', () => {
  const ask = (v: unknown): ClientMsg | null => validateMsg(JSON.stringify(v));
  it.each([...CO3, 'none'] as const)('협동 %s를 받는다', (coop) => expect(ask({ t: 'coop', coop, more: 1 })).toEqual({ t: 'coop', coop }));
  it.each([['없는 작전', 'moon'], ['모드', 'beach'], ['숫자', 1], ['빈 칸', undefined], ['목록', ['coast']]])('%s은 버린다', (_, coop) => expect(ask({ t: 'coop', coop })).toBe(null));
  it('부활은 상대의 id만 남긴다', () => expect([ask({ t: 'revive', to: 'abc', hp: 100 }), ask({ t: 'revive' }), ask({ t: 'revive', to: 3 })]).toEqual([{ t: 'revive', to: 'abc' }, null, null]));
  it('다음 작전에는 딸린 칸이 없다', () => expect(ask({ t: 'next', coop: 'armor' })).toEqual({ t: 'next' }));
});

describe('로비에서 고르기', () => {
  it.each(CO3)('방장이 %s를 고르면 모두에게 알린다', (coop) => {
    const s = seat(3, null);
    const out = s.say(0, { t: 'coop', coop }, T0);
    expect(s.room).toMatchObject({ coop, map: 'yard', roundSec: COOP.timeSec, stage: 0, coopRevives: 0 });
    expect(msgs(out, 'phase')).toEqual([expect.objectContaining({ phase: 'lobby', coop, map: 'yard' })]);
    expect(out.at(-1)!.msg!.t).toBe('phase');
  });
  it('모두 블루가드가 되고 바뀐 사람을 알린다', () => {
    const s = seat(4, 'cross');
    const out = s.say(0, { t: 'coop', coop: 'town' }, T0);
    expect(teams(s.room)).toBe('0:0 1:0 2:0 3:0');
    expect(msgs(out, 'joined').map((m) => [m.player.id, m.player.team, m.player.slot])).toEqual(s.p.map((p, i) => [p.id, 0, i]));
  });
  it('협동 방의 전술 모드 칸은 비고, 서로 바꿔 고를 수 있다', () => {
    const s = seat(2, null);
    s.say(0, { t: 'op', op: 'at' }, T0);
    s.say(0, { t: 'coop', coop: 'coast' }, T0);
    expect([s.room.op, s.room.coop, 'troops' in s.room]).toEqual([undefined, 'coast', false]);
    const out = s.say(0, { t: 'op', op: 'air' }, T0);
    expect([s.room.op, s.room.coop, s.room.stage, s.room.coopRevives, s.room.roundSec]).toEqual(['air', undefined, undefined, undefined, 180]);
    expect(msgs(out, 'phase')[0]).toMatchObject({ op: 'air' });
    expect('coop' in msgs(out, 'phase')[0]!).toBe(false);
    expect(teams(s.room)).toBe('0:0 1:1');
  });
  it.each(CO3)('%s에서 다른 작전으로 바로 바꾼다', (from) => {
    const s = gather(from, 3);
    const to = nextCoop(from);
    s.say(0, { t: 'coop', coop: to }, T0);
    expect([s.room.coop, s.room.tanks!.length, s.room.bots!.length]).toEqual([to, Math.min(3, COOPS[to].tanks.length), COOPS[to].allies.length + 4]);
    expect(s.p.map((p) => p.x)).toEqual([0, 1, 2].map((i) => COOPS[to].spawns[i]!.x));
  });
  it.each(['none', 'map', 'same map', 'op'] as const)('%s으로 협동을 끄면 처음 온 차례로 두 편이 된다', (how) => {
    const s = seat(4, 'yard');
    const before = plain(s.room, s.room);
    s.say(0, { t: 'coop', coop: 'armor' }, T0);
    const m: ClientMsg = how === 'none' ? { t: 'coop', coop: 'none' } : how === 'op' ? { t: 'op', op: 'none' } : { t: 'map', map: how === 'map' ? 'cross' : 'yard' };
    s.say(0, m, T0);
    expect(teams(s.room)).toBe('0:0 1:1 2:0 3:1');
    if (how !== 'map') expect(JSON.parse(plain(s.room, s.room))).toEqual(JSON.parse(before));
    for (const k of ['coop', 'stage', 'coopRevives', 'op', 'bots', 'tanks', 'hold', 'orders', 'seed', 'ticks', 'tickAt', 'leads']) expect(k in s.room, k).toBe(false);
    for (const k of ['revives', 'wrecks', 'rockets', 'tank']) expect(k in s.p[0]!, k).toBe(false);
  });
  it('자리가 빈 채로 꺼도 번호가 0부터 다시 매겨진다', () => {
    const s = gather('coast', 4);
    removePlayer(s.room, s.p[1]!.id);
    s.say(0, { t: 'coop', coop: 'none' }, T0);
    expect(teams(s.room)).toBe('0:0 1:1 2:0');
  });
  it('방장이 아니면 고르지 못한다', () => {
    const s = seat(2, null);
    expect([s.say(1, { t: 'coop', coop: 'coast' }, T0), 'coop' in s.room]).toEqual([[], false]);
  });
  it('세는 동안과 싸우는 동안과 끝난 뒤에는 바꾸지 못한다', () => {
    const s = gather('coast');
    s.say(0, { t: 'start' }, T0);
    expect(s.room.startAt).toBe(T0 + RULES.countdownMs);
    for (const phase of ['lobby', 'playing', 'ended'] as const) {
      s.room.phase = phase;
      expect(s.say(0, { t: 'coop', coop: 'town' }, T0 + 10)).toEqual([]);
      s.room.startAt = 0;
      if (phase === 'lobby') s.room.startAt = T0 + 1;
      expect(s.room.coop).toBe('coast');
    }
  });
  it('이미 고른 작전이나 이미 꺼진 것을 다시 말해도 조용하다', () => {
    const s = gather('town');
    expect(s.say(0, { t: 'coop', coop: 'town' }, T0)).toEqual([]);
    expect(seat(2, null).say(0, { t: 'coop', coop: 'none' }, T0)).toEqual([]);
  });
  it('협동이 아닌 방은 부활과 다음 작전을 듣지 않는다', () => {
    for (const map of [null, 'yard'] as const) {
      const s = seat(2, map);
      startRound(s.room, T0);
      expect(s.say(0, { t: 'revive', to: s.p[1]!.id }, T0)).toEqual([]);
      endRound(s.room);
      expect([s.say(0, { t: 'next' }, T0), s.room.phase]).toEqual([[], 'ended']);
    }
  });
});

describe('한편이 되는 자리', () => {
  it('늦게 온 사람도 0번 팀이고 가장 앞의 빈자리에 앉는다', () => {
    const s = gather('coast', 3);
    removePlayer(s.room, s.p[1]!.id);
    expect(pickTeam(s.room)).toBe(0);
    const late = addPlayer(s.room, T0, '늦은이', 'zz')!;
    expect([late.team, late.slot, late.x, late.z]).toEqual([0, 1, COOPS.coast.spawns[1]!.x, COOPS.coast.spawns[1]!.z]);
    expect(late).toMatchObject({ rockets: 2, revives: 0, wrecks: 0, hp: 100 });
  });
  it('다섯째 사람은 들어오지 못한다', () => expect(addPlayer(gather('town', 4).room, T0, '다섯', 'zz')).toBe(null));
  it('시작할 때 편을 고르지 않는다', () => {
    const s = gather('armor', 4);
    const out = startRound(s.room, T0);
    expect(teams(s.room)).toBe('0:0 1:0 2:0 3:0');
    expect(msgs(out, 'joined')).toEqual([]);
  });
  it('서로 쏘아도 다치지 않는다', () => {
    const s = sortie('coast');
    place(s.p[0]!, { x: 10, z: 0 }, T0);
    place(s.p[1]!, { x: 6, z: 0 }, T0);
    expect(msgs(s.say(0, strike(s.p[0]!, s.p[1]!), T0 + 50), 'hit')).toEqual([]);
    expect(applyHit(s.room, s.p[0]!.id, s.p[1]!.id, 34, T0 + 500)).toEqual([]);
    expect(s.p[1]!.hp).toBe(100);
  });
  it('둘이 모이기 전에는 시작하지 못한다', () => {
    const s = gather('coast', 1);
    s.say(0, { t: 'start' }, T0);
    expect(s.room.startAt).toBe(0);
  });
  it('누구든 시작을 누르면 3초 뒤 판이 열린다', () => {
    const s = gather('coast', 2);
    s.say(1, { t: 'start' }, T0);
    const out = tickRound(s.room, T0 + RULES.countdownMs);
    expect([s.room.phase, msgs(out, 'phase')[0]?.coop]).toEqual(['playing', 'coast']);
  });
  it('방 소개와 처음 인사에 작전이 실린다', () => {
    const s = gather('town');
    expect(roomInfo(s.room, T0)).toMatchObject({ coop: 'town', roundSec: 480 });
    const back = s.say(1, { t: 'join', name: '다시', token: s.p[1]!.token }, T0);
    expect(back).toBeDefined();
    expect('coop' in roomInfo(seat(2, 'yard').room, T0)).toBe(false);
  });
});

describe('세 단계', () => {
  it.each(CO3)('%s: 차례로 깨면 이긴다', (id) => {
    const s = sortie(id, 2);
    const total: Out[] = [];
    let now = T0;
    for (const i of [0, 1, 2]) {
      expect([s.room.stage, s.room.phase]).toEqual([i, 'playing']);
      const step = clear(s, now);
      total.push(...step.out);
      now = step.now;
    }
    expect(msgs(total, 'coopstage')).toEqual([1, 2].map((stage) => ({ t: 'coopstage', stage, name: COOPS[id].stages[stage]!.name, total: 3 })));
    const [end] = msgs(total, 'end');
    expect([s.room.phase, end!.winner, winnerOf(s.room.scores)]).toEqual(['ended', 0, 0]);
    expect(total.at(-1)!.msg!.t).toBe('end');
    expect(now - T0).toBeLessThan(26_000);
  });
  it.each(CO3)('%s: 점수에서 뒤져 있어도 작전을 깨면 이긴 것이다', (id) => {
    const s = sortie(id);
    s.room.scores = [3, 40];
    let now = T0;
    for (let i = 0; i < 3; i++) now = clear(s, now).now;
    expect([s.room.phase, winnerOf(s.room.scores)]).toEqual(['ended', 0]);
  });
  it.each(CO3)('%s: 첫 거점은 10초에 찬다', (id) => {
    const s = sortie(id);
    rout(s.room, T0);
    const { zone } = COOPS[id].stages[0];
    for (const p of s.p) place(p, zone, T0);
    pass(s.room, T0, 9800);
    expect(s.room.stage).toBe(0);
    expect(s.room.hold).toBeCloseTo(9.8, 5);
    pass(s.room, T0 + 9800, 300);
    expect([s.room.stage, s.room.hold]).toEqual([1, 0]);
  });
  it('적이 함께 있으면 멈추고, 떠나면 이어서 찬다', () => {
    const s = sortie('town');
    rout(s.room, T0);
    const { zone } = COOPS.town.stages[0];
    s.room.bots = [Object.assign(s.room.bots!.find((b) => b.team)!, { alive: true, hp: 100, x: zone.x + 2, z: zone.z })];
    place(s.p[0]!, zone, T0);
    s.room.hold = 4;
    pass(s.room, T0, 2000);
    expect(s.room.hold).toBe(4);
    s.room.bots = [];
    pass(s.room, T0 + 2000, 1000);
    expect(s.room.hold).toBeCloseTo(5, 5);
  });
  it('비어 있으면 절반 빠르기로 줄고 0에서 멈춘다', () => {
    const s = sortie('town');
    s.room.bots = [];
    s.room.hold = 4;
    pass(s.room, T0, 2000);
    expect(s.room.hold).toBeCloseTo(3, 5);
    pass(s.room, T0 + 2000, 8000);
    expect(s.room.hold).toBe(0);
  });
  it('적만 있으면 차지 않고 줄어든다', () => {
    const s = sortie('coast');
    for (const b of s.room.bots!) if (!b.team) Object.assign(b, { alive: false });
    s.room.hold = 5;
    pass(s.room, T0, 2000);
    expect(s.room.hold).toBeCloseTo(4, 5);
  });
  it('쓰러진 사람과 끊긴 사람은 거점을 차지하지 못한다', () => {
    const s = sortie('coast', 3);
    s.room.bots = [];
    for (const p of s.p.slice(0, 2)) place(p, COOPS.coast.stages[0].zone, T0);
    fell(s.room, s.p[0]!, T0);
    disconnect(s.room, s.p[1]!.id, T0);
    pass(s.room, T0, 1000);
    expect(s.room.hold).toBe(0);
  });
  it('우리 병사만 있어도 거점이 찬다', () => {
    const s = sortie('coast');
    rout(s.room, T0);
    Object.assign(s.room.bots!.find((b) => b.id === 'b0-1')!, { x: -5, z: 1 });
    pass(s.room, T0, 1000);
    expect(s.room.hold).toBeCloseTo(1, 5);
  });
  it.each([['coast', 6], ['town', 8]] as const)('%s: 증원 %d명을 모두 쓰러뜨려야 넘어간다', (id, n) => {
    const s = sortie(id);
    let { now } = clear(s, T0);
    const foes = s.room.bots!.filter((b) => b.team);
    expect(foes.map((b) => b.id)).toEqual(Array.from({ length: n }, (_, i) => `b1-${i + 1}`));
    expect(buildSnap(s.room, now).obj!.prog).toBe(0);
    foes.forEach((b, i) => {
      Object.assign(b, { alive: false, hp: 0, downAt: now });
      if (i < n - 1) pass(s.room, now, 100);
      now += i < n - 1 ? 100 : 0;
      if (i < n - 1) expect([s.room.stage, buildSnap(s.room, now).obj!.prog]).toEqual([1, Math.floor(((i + 1) / n) * 100)]);
    });
    pass(s.room, now, 100);
    expect(s.room.stage).toBe(2);
  });
  it('쓰러진 적은 시간이 지나도 다시 오지 않는다', () => {
    const s = sortie('coast');
    const { now } = clear(s, T0);
    Object.assign(s.room.bots!.find((b) => b.id === 'b1-1')!, { alive: false, hp: 0, downAt: now });
    pass(s.room, now, BOT.backMs + 20_000);
    expect(s.room.bots!.find((b) => b.id === 'b1-1')!.alive).toBe(false);
  });
  it('쓰러진 우리 병사는 단계가 바뀔 때 돌아온다', () => {
    const s = sortie('coast');
    const mate = s.room.bots!.find((b) => b.id === 'b0-2')!;
    Object.assign(mate, { alive: false, hp: 0, downAt: T0 });
    pass(s.room, T0, 5000);
    expect(s.room.bots!.filter((b) => !b.team && b.alive)).toHaveLength(2);
    clear(s, T0 + 5000);
    expect(s.room.bots!.filter((b) => !b.team && b.alive).map((b) => b.id)).toEqual(['b0-1', 'b0-2', 'b0-3']);
  });
  it('해안의 지휘관은 체력 260으로 호위 둘과 나온다', () => {
    const s = sortie('coast');
    const { now } = clear(s, clear(s, T0).now);
    expect(s.room.stage).toBe(2);
    expect(s.room.bots!.filter((b) => b.team).map((b) => [b.id, b.hp])).toEqual([['b1-1', 100], ['b1-2', 100], ['b1-9', 260]]);
    const chief = s.room.bots!.find((b) => b.id === 'b1-9')!;
    chief.hp = 130;
    expect(buildSnap(s.room, now).obj!.prog).toBe(50);
    Object.assign(chief, { hp: 0, alive: false });
    const out = pass(s.room, now, 100);
    expect(msgs(out, 'end')[0]!.winner).toBe(0);
    expect(s.room.bots!.filter((b) => b.team && b.alive)).toHaveLength(2);
  });
  it('도심의 마지막 거점은 12초고, 지휘관이 버티면 차지 않는다', () => {
    const s = sortie('town');
    const { now } = clear(s, clear(s, T0).now);
    const { zone } = COOPS.town.stages[2];
    for (const b of s.room.bots!) if (b.id !== 'b1-9') Object.assign(b, { alive: false, hp: 0 });
    const chief = s.room.bots!.find((b) => b.id === 'b1-9')!;
    expect(chief.hp).toBe(COOP.chiefHp);
    for (const p of s.p) place(p, { x: zone.x, z: zone.z + 2.4 }, now);
    const stay = (): void => void Object.assign(chief, { x: zone.x + 2, z: zone.z - 3 });
    pass(s.room, now, 3000, { each: stay });
    expect(s.room.hold).toBe(0);
    Object.assign(chief, { alive: false, hp: 0 });
    pass(s.room, now + 3000, 11_800);
    expect(s.room.phase).toBe('playing');
    pass(s.room, now + 14_800, 300);
    expect([s.room.phase, winnerOf(s.room.scores)]).toEqual(['ended', 0]);
  });
  it('사람이 병사를 쏘면 킬과 팀 점수가 오른다', () => {
    const s = sortie('coast');
    const foe = Object.assign(s.room.bots!.find((b) => b.id === 'b1-1')!, { x: 0, z: 0, hp: 20 });
    s.room.bots = [foe];
    place(s.p[0]!, { x: 8, z: 0 }, T0);
    const out = s.say(0, { t: 'strike', ...aimOf(s.p[0]!, foe), hits: [['b1-1', 0, 1]] }, T0 + 100);
    expect(msgs(out, 'botdown')).toEqual([expect.objectContaining({ id: 'b1-1', by: s.p[0]!.id })]);
    expect([s.p[0]!.kills, s.room.scores]).toEqual([1, [1, 0]]);
  });
  it('열다섯 킬로는 끝나지 않는다', () => {
    const s = sortie('coast');
    s.room.scores = [40, 40];
    fell(s.room, s.p[0]!, T0);
    pass(s.room, T0, 500);
    expect(s.room.phase).toBe('playing');
  });
  it('우리 병사의 총은 적을 30%만 깎는다', () => {
    const s = sortie('town');
    const { zone } = COOPS.town.stages[0];
    const mate = Object.assign(s.room.bots!.find((b) => b.id === 'b0-1')!, { x: zone.x - 6, z: 0 });
    const foe = Object.assign(s.room.bots!.find((b) => b.id === 'b1-1')!, { x: zone.x + 3, z: 0 });
    s.room.bots = [mate, foe];
    let least = 100;
    pass(s.room, T0, 20_000, { hot: true, each: () => {
      least = Math.min(least, foe.hp);
      Object.assign(mate, { hp: 100 });
      for (const t of s.room.tanks!) t.shotAt = 9e15;
    } });
    expect(least).toBeLessThan(100);
    expect(100 - least).toBeGreaterThanOrEqual(Math.ceil(BOT.dmg[0] * COOP.aid));
    expect(s.room.phase).toBe('playing');
  });
  it('적 병사의 총은 사람에게 1.6배로 아프다', () => {
    const s = sortie('town');
    const foe = Object.assign(s.room.bots!.find((b) => b.id === 'b1-1')!, { x: 2, z: 0 });
    s.room.bots = [foe];
    place(s.p[0]!, { x: -7, z: 0 }, T0);
    const hits: number[] = [];
    pass(s.room, T0, 15_000, { hot: true, each: () => {
      if (s.p[0]!.hp < 100) hits.push(100 - s.p[0]!.hp);
      s.p[0]!.hp = 100;
      foe.hp = 100;
      for (const t of s.room.tanks!) t.shotAt = 9e15;
    } });
    expect(hits.length).toBeGreaterThan(0);
    for (const d of hits) expect(d >= Math.round(BOT.dmg[0] * 1.6) && d <= Math.round(BOT.dmg[1] * 1.6), String(d)).toBe(true);
  });
});

describe('실패', () => {
  it.each(CO3)('%s: 480초가 지나면 진다', (id) => {
    const s = sortie(id);
    s.room.bots = s.room.bots!.filter((b) => b.team);
    s.room.tickAt = s.room.roundEnd - 200;
    expect(msgs(pass(s.room, s.room.roundEnd - 200, 100), 'end')).toEqual([]);
    const out = pass(s.room, s.room.roundEnd - 100, 200);
    expect(msgs(out, 'end').map((m) => m.winner)).toEqual([1]);
    expect(s.room.phase).toBe('ended');
  });
  it.each(CO3)('%s: 모두 쓰러지면 바로 진다', (id) => {
    const s = sortie(id, 3);
    for (const p of s.p.slice(0, 2)) fell(s.room, p, T0);
    expect(msgs(pass(s.room, T0, 200), 'end')).toEqual([]);
    fell(s.room, s.p[2]!, T0 + 200);
    expect(msgs(pass(s.room, T0 + 200, 100), 'end').map((m) => m.winner)).toEqual([1]);
  });
  it('점수에서 앞서 있어도 실패는 실패다', () => {
    const s = sortie('coast');
    s.room.scores = [30, 1];
    for (const p of s.p) fell(s.room, p, T0);
    pass(s.room, T0, 100);
    expect(winnerOf(s.room.scores)).toBe(1);
  });
  it('마지막 한 방과 함께 모두 쓰러지면 깬 것으로 친다', () => {
    const s = sortie('coast');
    const { now } = clear(s, clear(s, T0).now);
    rout(s.room, now);
    for (const p of s.p) fell(s.room, p, now);
    expect(msgs(pass(s.room, now, 100), 'end')[0]!.winner).toBe(0);
  });
  it('모두 떠난 방에서는 진 것으로 치지 않는다', () => {
    const s = sortie('coast');
    for (const p of s.p) {
      fell(s.room, p, T0);
      disconnect(s.room, p.id, T0);
    }
    expect(msgs(pass(s.room, T0, 200), 'end')).toEqual([]);
  });
});

describe('다시 하기와 다음 작전', () => {
  const ended = (id: CoopId, n = 2) => {
    const s = sortie(id, n);
    s.p[0]!.kills = 4;
    s.p[1]!.revives = 2;
    s.room.coopRevives = 2;
    for (const p of s.p) fell(s.room, p, T0);
    pass(s.room, T0, 100);
    return s;
  };
  it.each(CO3)('%s: 다시 하기는 같은 작전의 로비로 간다', (id) => {
    const s = ended(id);
    const out = s.say(1, { t: 'again' }, T0 + 500);
    expect(msgs(out, 'phase')).toEqual([expect.objectContaining({ phase: 'lobby', coop: id, scores: [0, 0], roundEnd: 0 })]);
    expect(s.room).toMatchObject({ coop: id, stage: 0, coopRevives: 0, phase: 'lobby', startAt: 0 });
    expect(s.p.map((p) => [p.kills, p.deaths, p.revives, p.wrecks])).toEqual([[0, 0, 0, 0], [0, 0, 0, 0]]);
  });
  it.each(CO3)('%s: 다음 작전을 누르면 넘어가서 3초를 센다', (id) => {
    const s = ended(id);
    const to = nextCoop(id);
    const out = s.say(1, { t: 'next' }, T0 + 500);
    expect(msgs(out, 'phase')).toEqual([expect.objectContaining({ phase: 'lobby', coop: to, countdown: 3, scores: [0, 0] })]);
    expect(s.room.startAt).toBe(T0 + 500 + RULES.countdownMs);
    for (const p of s.p) p.lastSeen = T0 + 3500;
    tickRound(s.room, T0 + 3500);
    expect([s.room.phase, s.room.coop, s.room.stage]).toEqual(['playing', to, 0]);
    expect(s.p.map((p) => [p.alive, p.hp, p.x, p.z])).toEqual([0, 1].map((i) => [true, 100, COOPS[to].spawns[i]!.x, COOPS[to].spawns[i]!.z]));
    expect(s.room.bots!.filter((b) => b.team).map((b) => b.id)).toEqual(COOPS[to].stages[0].foes.map((f) => `b1-${f.no}`));
  });
  it('둘이 함께 눌러도 한 번만 넘어간다', () => {
    const s = ended('coast');
    s.say(0, { t: 'next' }, T0 + 500);
    expect([s.say(1, { t: 'next' }, T0 + 510), s.room.coop]).toEqual([[], 'town']);
  });
  it('혼자 남았으면 로비에서 기다린다', () => {
    const s = ended('coast');
    disconnect(s.room, s.p[1]!.id, T0 + 300);
    s.say(0, { t: 'next' }, T0 + 500);
    expect([s.room.coop, s.room.phase, s.room.startAt]).toEqual(['town', 'lobby', 0]);
  });
  it('싸우는 동안에는 넘어가지 못한다', () => {
    const s = sortie('coast');
    expect([s.say(0, { t: 'next' }, T0 + 100), s.room.coop, s.room.phase]).toEqual([[], 'coast', 'playing']);
  });
});

describe('같은 씨앗이면 같은 판', () => {
  const play = (id: CoopId): string => {
    const s = sortie(id, 4);
    const rng = mulberry32(7);
    const lines: string[] = [];
    const { room } = s;
    for (let n = 1; n <= 450 && room.phase === 'playing'; n++) {
      const now = T0 + n * 100;
      const i = Math.floor(rng() * 4);
      const p = room.players[i]!;
      const foe = room.bots!.find((b) => b.alive && b.team);
      const k = rng();
      const m: ClientMsg | null = k < 0.4 ? { t: 'state', x: p.x - 0.3, y: p.y!, z: p.z, yaw: 0, pitch: 0 } : k < 0.8 && foe ? { t: 'strike', ...aimOf(p, foe), hits: [[foe.id, 0, 1]] } : k < 0.85 && foe ? { t: 'rocket', ...aimOf(p, foe) } : k < 0.95 ? { t: 'revive', to: room.players[(i + 1) % 4]!.id } : null;
      if (m) lines.push(plain(room, s.say(i, m, now)));
      for (const q of room.players) q.lastSeen = now;
      lines.push(plain(room, tickRound(room, now)));
      if (room.phase === 'playing') lines.push(plain(room, buildSnap(room, now)));
    }
    return lines.join('\n');
  };
  it.each(CO3)('%s: 두 번 돌려도 한 글자도 다르지 않다', (id) => expect(play(id)).toBe(play(id)));
  it.each(CO3)('%s: 저장했다 이어도 한 글자도 다르지 않게 이어진다', (id) => {
    const { room } = sortie(id, 4);
    pass(room, T0, 3000, { hot: true });
    const copy = JSON.parse(JSON.stringify(room)) as Room;
    for (let n = 1; n <= 50; n++) expect(JSON.stringify(tickRound(copy, T0 + 3000 + n * 100))).toBe(JSON.stringify(tickRound(room, T0 + 3000 + n * 100)));
    expect(JSON.stringify(copy)).toBe(JSON.stringify(room));
  });
});

describe('스냅샷', () => {
  it.each(CO3)('%s: 칸의 차례는 그대로고 새 칸을 만들지 않는다', (id) => {
    const snap = buildSnap(sortie(id).room, T0);
    expect(Object.keys(snap)).toEqual(['t', 'seq', 'ts', 'players', 'more', 'bots', 'tanks', 'obj']);
    expect(Object.keys(snap.obj!)).toEqual(['sc', 'hold', 'orders', 'by', 'rk', 'stage', 'name', 'prog', 'revives', 'revive', 'gone']);
    expect(snap.obj).toMatchObject({ stage: 0, name: COOPS[id].stages[0].name, prog: 0, revives: 0, revive: [], gone: [], by: [-1, -1], rk: [2, 2] });
  });
  it('전술 모드의 목표 칸에는 협동의 칸이 없다', () => {
    for (const op of OP_IDS) {
      const s = seat(2, null);
      s.say(0, { t: 'op', op }, T0);
      startRound(s.room, T0);
      expect(Object.keys(buildSnap(s.room, T0).obj!)).toEqual(['sc', 'hold', 'orders', 'by', 'rk', ...(OPS[op].troops ? ['troops'] : [])]);
    }
  });
  it('맵 방의 스냅샷에는 아무것도 붙지 않는다', () => expect(Object.keys(buildSnap(duel().room, T0))).toEqual(['t', 'seq', 'ts', 'players', 'more']));
  it.each(CO3)('%s: 네 사람의 스냅샷은 2킬로바이트 아래다', (id) => {
    const s = sortie(id, 4);
    const { now } = clear(s, T0);
    expect(new TextEncoder().encode(JSON.stringify(buildSnap(s.room, now))).length).toBeLessThan(2048);
  });
  it('방에는 필요한 칸만 더 있다', () => {
    const map = Object.keys(seat(2, 'yard').room);
    expect(Object.keys(gather('coast').room).filter((k) => !map.includes(k)).sort()).toEqual(['bots', 'coop', 'coopRevives', 'hold', 'leads', 'orders', 'seed', 'stage', 'tanks', 'tickAt', 'ticks']);
    expect(Object.keys(publicPlayer(gather('coast').p[0]!)).filter((k) => !(k in publicPlayer(seat(2, 'yard').p[0]!))).sort()).toEqual(['revives', 'wrecks']);
  });
  it.each(CO3)('%s: 조용한 판에서는 소식을 보내지 않는다', (id) => {
    const s = sortie(id);
    calm(s.room);
    expect(pass(s.room, T0, 1500)).toEqual([]);
  });
});

describe('떠난 사람', () => {
  it('끊겼다 돌아온 사람은 그 자리에서 이어 싸운다', () => {
    const s = sortie('coast', 3);
    place(s.p[1]!, { x: 12, z: 1 }, T0);
    disconnect(s.room, s.p[1]!.id, T0);
    pass(s.room, T0, 1000);
    s.who[1]!.id = null;
    s.say(1, { t: 'join', name: '호출-1', token: s.p[1]!.token }, T0 + 1000);
    expect(s.room.players[1]).toMatchObject({ connected: true, team: 0, slot: 1, x: 12, alive: true });
  });
  it('자리를 비운 지 45초가 지나면 빠지고, 남은 사람의 편은 그대로다', () => {
    const s = sortie('coast', 3);
    disconnect(s.room, s.p[0]!.id, T0);
    sweep(s.room, T0 + 45_001);
    expect(findPlayer(s.room, s.p[0]!.id)).toBeUndefined();
    expect(teams(s.room)).toBe('1:0 2:0');
    expect(hostOf(s.room.players)).toBe(s.p[1]);
    expect(CLOSE.silent).toBe(4002);
  });
  it('작전 이름은 셋 그대로 방마다 하나다', () => expect(COOP_IDS.map((id) => gather(id).room.coop)).toEqual([...CO3]));
});
