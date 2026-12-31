import { describe, expect, it } from 'vitest';
import { mulberry32 } from '../src/core/math';
import type { ServerMsg } from '../src/mp/protocol';
import {
  addPlayer, applyHit, applyMessage, buildSnap, CALLSIGNS, cleanNick, CLOSE, CODE_ALPHABET, CODE_LEN, connectedCount, countRate, defaultNick, disconnect, endRound, findPlayer, HALF, isLive, isToken, isValidCode, makeCode, makeRoom, makeSession,
  makeToken, MAX_PLAYERS, nextCheck, NICK_MAX, pickTeam, publicPlayer, reconnect, removePlayer, respawn, roomInfo, RULES, secureRng, shouldExpire, spawnOf, SPAWNS, startRound, sweep, tickRound, validateMsg, winnerOf, type Out, type Player, type Room, type Session,
} from '../src/mp/roomcore';

const T0 = 1_000_000;
const rng = mulberry32(21);
/** n명이 앉은 방. 소켓 하나하나가 join을 보낸 것과 같다. */
function seat(n: number): { room: Room; who: Session[]; p: Player[] } {
  const room = makeRoom('ABCD', T0);
  const who = Array.from({ length: n }, () => makeSession());
  for (const [i, w] of who.entries()) applyMessage(room, w, T0, { t: 'join', name: `호출-${i}` }, rng);
  return { room, who, p: [...room.players] };
}
function playing(n = 4) {
  const s = seat(n);
  startRound(s.room, T0);
  return s;
}
const kinds = (out: Out[]): string[] => out.map((o) => o.msg?.t ?? 'close');
const msgOf = <K extends ServerMsg['t']>(out: Out[], t: K): Extract<ServerMsg, { t: K }> => out.find((o) => o.msg?.t === t)!.msg as Extract<ServerMsg, { t: K }>;
/** a가 b를 쓰러뜨린다. 끝난 시각을 돌려준다. */
function down(room: Room, a: string, b: string, at: number): { at: number; out: Out[] } {
  let out: Out[] = [];
  for (let i = 0; i < 3; i++) out = applyHit(room, a, b, RULES.dmg, (at += RULES.hitGapMs));
  return { at, out };
}

describe('방 코드', () => {
  it('32자에 헷갈리는 글자가 없다', () => {
    expect(CODE_ALPHABET).toBe('ABCDEFGHJKLMNPQRSTUVWXYZ23456789');
    expect(new Set(CODE_ALPHABET).size).toBe(32);
    for (const c of 'IO01') expect(CODE_ALPHABET).not.toContain(c);
  });
  it('네 글자를 뽑고, 같은 씨앗이면 같은 코드다', () => {
    const codes = Array.from({ length: 500 }, (_, i) => makeCode(mulberry32(i)));
    expect(codes.every(isValidCode)).toBe(true);
    expect(makeCode(mulberry32(3))).toBe(codes[3]);
    expect(new Set(codes).size).toBeGreaterThan(490);
  });
  it('32자를 모두 쓴다', () => {
    const r = mulberry32(5);
    expect(new Set(Array.from({ length: 2000 }, () => makeCode(r)).join('')).size).toBe(32);
  });
  it('씨앗을 주지 않으면 짐작할 수 없는 난수를 쓴다', () => {
    expect(isValidCode(makeCode())).toBe(true);
    for (let i = 0; i < 200; i++) expect(secureRng()).toBeLessThan(1);
  });
  it.each([['ABCD', true], ['2Z9K', true], ['abcd', false], ['ABC', false], ['ABCDE', false], ['AB0D', false], ['ABID', false], ['', false], ['AB D', false], [undefined, false], [1234, false]])('%s → %s', (code, ok) => expect(isValidCode(code)).toBe(ok));
});

describe('이름과 열쇠', () => {
  it.each([
    ['  철벽  ', '철벽'], ['<b>참호</b>', 'b참호/b'], ['가\u0000나\u001b다\u202e', '가나다'], ['열두글자를넘어가는아주긴이름', '열두글자를넘어가는아주긴'], ['', ''], ['   ', ''], ['<>', ''], [42, ''], [null, ''],
  ])('%j → %j', (raw, want) => expect(cleanNick(raw)).toBe(want));
  it('그림 글자를 반으로 자르지 않는다', () => {
    const s = cleanNick('🎯'.repeat(20));
    expect([...s]).toHaveLength(NICK_MAX);
    expect(s).toBe('🎯'.repeat(NICK_MAX));
  });
  it('기본 이름은 호출명과 두 자리 숫자다', () => {
    const r = mulberry32(9);
    for (let i = 0; i < 100; i++) {
      const name = defaultNick(r);
      expect(name).toMatch(/^[가-힣]+-\d\d$/);
      expect(CALLSIGNS).toContain(name.split('-')[0]);
      expect(cleanNick(name)).toBe(name);
    }
  });
  it('재접속 열쇠는 32자 hex다', () => {
    expect(makeToken(rng)).toMatch(/^[0-9a-f]{32}$/);
    expect(makeToken()).not.toBe(makeToken());
  });
  it.each([['a'.repeat(16), true], ['0f'.repeat(16), true], ['a'.repeat(15), false], ['a'.repeat(33), false], ['g'.repeat(20), false], [undefined, false]])('열쇠 %s → %s', (t, ok) => expect(isToken(t)).toBe(ok));
});

describe('메시지 검사', () => {
  const ok = (o: unknown): unknown => validateMsg(JSON.stringify(o));
  it.each([['{'], ['null'], ['3'], ['"join"'], ['[]'], ['{}'], ['{"t":"admin"}'], ['{"t":"snap"}']])('%s는 버린다', (raw) => expect(validateMsg(raw)).toBeNull());
  it('join은 이름을 다듬고 꼴이 틀린 열쇠를 뺀다', () => {
    expect(ok({ t: 'join', name: ' <가> ', token: 'zz' })).toEqual({ t: 'join', name: '가' });
    expect(ok({ t: 'join', name: '가', token: 'AB'.repeat(16) })).toEqual({ t: 'join', name: '가', token: 'ab'.repeat(16) });
    expect(ok({ t: 'join' })).toEqual({ t: 'join', name: '' });
  });
  it('state는 네 수가 모두 있어야 한다', () => {
    expect(ok({ t: 'state', x: 1, z: 2, yaw: 3, pitch: 0, hp: 999 })).toEqual({ t: 'state', x: 1, z: 2, yaw: 3, pitch: 0 });
    expect(ok({ t: 'state', x: 1, z: 2, yaw: 3 })).toBeNull();
    expect(ok({ t: 'state', x: '1', z: 2, yaw: 3, pitch: 0 })).toBeNull();
    expect(validateMsg('{"t":"state","x":1e999,"z":0,"yaw":0,"pitch":0}')).toBeNull();
  });
  it('fire는 방향의 길이를 1로 맞춘다', () => {
    expect(ok({ t: 'fire', dx: 0, dy: 3, dz: -4 })).toEqual({ t: 'fire', dx: 0, dy: 0.6, dz: -0.8 });
    expect(ok({ t: 'fire', dx: 0, dy: 0, dz: 0 })).toBeNull();
    expect(ok({ t: 'fire', dx: 1e9, dy: 0, dz: 0 })).toBeNull();
  });
  it.each([[10, 10], [34, 34], [60, 60], [undefined, 34], [9, null], [61, null], [33.5, null], ['34', null], [-34, null]])('hit의 피해 %s → %s', (dmg, want) => {
    const m = ok({ t: 'hit', to: 'x', dmg }) as { dmg: number } | null;
    expect(m && m.dmg).toBe(want);
  });
  it('hit은 상대가 있어야 하고 ping은 핑을 0~9999로 자른다', () => {
    expect(ok({ t: 'hit', dmg: 34 })).toBeNull();
    expect(ok({ t: 'ping', c: 5, ms: 1e6 })).toEqual({ t: 'ping', c: 5, ms: 9999 });
    expect(ok({ t: 'ping', c: 5 })).toEqual({ t: 'ping', c: 5 });
    expect(ok({ t: 'ping' })).toBeNull();
  });
  it.each(['respawn', 'start', 'again', 'leave'] as const)('%s는 덧붙은 것을 버린다', (t) => expect(ok({ t, x: 1 })).toEqual({ t }));
});

describe('빠르기 제한', () => {
  const burst = (n: number, who = makeSession(), at = T0): string[] => Array.from({ length: n }, () => countRate(who, at));
  it('1초에 40개까지 듣고, 80개를 넘기면 끊는다', () => {
    const r = burst(81);
    expect(r.slice(0, 40).every((x) => x === 'ok')).toBe(true);
    expect(r.slice(40, 80).every((x) => x === 'drop')).toBe(true);
    expect(r[80]).toBe('close');
  });
  it('1초가 지나면 다시 센다', () => {
    const who = makeSession();
    burst(60, who);
    expect(countRate(who, T0 + 999)).toBe('drop');
    expect(countRate(who, T0 + 1000)).toBe('ok');
  });
  it('시계가 뒤로 가도 갇히지 않는다', () => {
    const who = makeSession();
    burst(60, who);
    expect(countRate(who, T0 - 5000)).toBe('ok');
  });
});

describe('자리와 팀', () => {
  it('2대2로 번갈아 앉고 자리 번호의 홀짝이 팀이다', () => {
    const { p } = seat(4);
    expect(p.map((q) => q.team)).toEqual([0, 1, 0, 1]);
    expect(p.map((q) => q.slot)).toEqual([0, 1, 2, 3]);
  });
  it('빈 방이면 0번 팀, 적은 쪽이 있으면 그쪽이다', () => {
    const { room, p } = seat(3);
    expect(pickTeam(makeRoom('ABCD', T0))).toBe(0);
    expect(pickTeam(room)).toBe(1);
    removePlayer(room, p[0]!.id);
    removePlayer(room, p[2]!.id);
    expect(pickTeam(room)).toBe(0);
  });
  it('나간 자리에 다음 사람이 앉는다', () => {
    const { room, p } = seat(4);
    removePlayer(room, p[1]!.id);
    const q = addPlayer(room, T0, '새벽', 'new', rng)!;
    expect([q.team, q.slot]).toEqual([1, 1]);
  });
  it('다섯째는 full을 받고 4001로 닫힌다', () => {
    const { room } = seat(MAX_PLAYERS);
    const who = makeSession();
    const out = applyMessage(room, who, T0, { t: 'join', name: '다섯' }, rng);
    expect(out).toEqual([{ to: 'me', msg: { t: 'error', code: 'full' }, close: { code: CLOSE.full, reason: 'full' } }]);
    expect(CLOSE.full).toBe(4001);
    expect([who.id, room.players.length]).toEqual([null, 4]);
  });
  it('이름이 비면 호출명을 준다', () => {
    const room = makeRoom('ABCD', T0);
    expect(addPlayer(room, T0, ' <> ', 'a', rng)!.name).toMatch(/^[가-힣]+-\d\d$/);
  });
  it('welcome은 나에게, joined는 남에게 간다', () => {
    const { room } = seat(1);
    const who = makeSession();
    const out = applyMessage(room, who, T0, { t: 'join', name: '선봉' }, rng);
    expect(out.map((o) => [o.to, o.msg!.t])).toEqual([['me', 'welcome'], ['others', 'joined']]);
    const w = msgOf(out, 'welcome');
    expect(w.you).toMatchObject({ id: who.id, name: '선봉', team: 1, slot: 1 });
    expect(isToken(w.you.token)).toBe(true);
    expect(w.room).toMatchObject({ code: 'ABCD', mode: '2v2', max: 4, phase: 'lobby', scores: [0, 0], target: 15, roundSec: 180 });
    expect(w.players).toHaveLength(2);
  });
  it('남의 열쇠는 어디에도 실리지 않는다', () => {
    const { room, p } = seat(2);
    expect(publicPlayer(p[0]!)).not.toHaveProperty('token');
    const out = applyMessage(room, makeSession(), T0, { t: 'join', name: '가' }, rng);
    const text = JSON.stringify([msgOf(out, 'welcome').players, msgOf(out, 'joined'), buildSnap(room, T0), roomInfo(room, T0)]);
    for (const q of room.players) expect(text).not.toContain(q.token);
  });
  it('한 소켓은 한 번만 들어온다', () => {
    const { room, who } = seat(1);
    expect(kinds(applyMessage(room, who[0]!, T0, { t: 'join', name: '또' }, rng))).toEqual(['error']);
    expect(room.players).toHaveLength(1);
  });
  it('들어오지 않은 소켓의 말은 듣지 않는다', () => {
    const { room } = seat(2);
    expect(msgOf(applyMessage(room, makeSession(), T0, { t: 'start' }), 'error').code).toBe('bad_msg');
    expect(room.startAt).toBe(0);
  });
  it('스폰은 팀의 진영이고 벽 안쪽이다', () => {
    const { p } = seat(4);
    for (const q of p) {
      expect(Math.sign(spawnOf(q).x)).toBe(q.team ? 1 : -1);
      expect([q.x, q.z]).toEqual([spawnOf(q).x, spawnOf(q).z]);
    }
    for (const s of SPAWNS.flat()) expect(Math.max(Math.abs(s.x), Math.abs(s.z))).toBeLessThan(HALF);
    expect(new Set(SPAWNS.flat().map((s) => `${s.x},${s.z}`)).size).toBe(4);
  });
});

describe('재접속 유예', () => {
  it('끊기면 자리·팀·점수를 두고 connected만 내린다', () => {
    const { room, p } = playing(2);
    p[0]!.score = 4;
    const out = disconnect(room, p[0]!.id, T0 + 10);
    expect(msgOf(out, 'joined').player).toMatchObject({ id: p[0]!.id, connected: false, score: 4 });
    expect(connectedCount(room)).toBe(1);
    expect(room.players).toHaveLength(2);
  });
  it('같은 열쇠면 그 사람으로 돌아온다', () => {
    const { room, p } = playing(4);
    Object.assign(p[1]!, { kills: 3, score: 3 });
    disconnect(room, p[1]!.id, T0);
    const who = makeSession();
    const out = applyMessage(room, who, T0 + 44_000, { t: 'join', name: '딴이름', token: p[1]!.token }, rng);
    expect(who.id).toBe(p[1]!.id);
    expect(msgOf(out, 'welcome').you).toMatchObject({ name: p[1]!.name, team: 1, slot: 1 });
    expect(findPlayer(room, who.id)).toMatchObject({ connected: true, kills: 3, score: 3 });
  });
  it('유예 중인 자리는 새 사람이 앉지 못한다', () => {
    const { room, p } = seat(4);
    disconnect(room, p[2]!.id, T0);
    expect(kinds(applyMessage(room, makeSession(), T0 + 44_999, { t: 'join', name: '새' }, rng))).toEqual(['error']);
    const out = applyMessage(room, makeSession(), T0 + 45_000, { t: 'join', name: '새' }, rng);
    expect(kinds(out)).toEqual(['left', 'welcome', 'joined']);
    expect(findPlayer(room, p[2]!.id)).toBeUndefined();
  });
  it('45초가 지나야 치운다. 붙어 있는 사람은 그대로다.', () => {
    const { room, p } = seat(2);
    disconnect(room, p[0]!.id, T0);
    expect(sweep(room, T0 + RULES.graceMs - 1)).toEqual([]);
    expect(sweep(room, T0 + RULES.graceMs)).toEqual([{ to: 'all', msg: { t: 'left', id: p[0]!.id } }]);
    expect(sweep(room, T0 + 1e9)).toEqual([]);
    expect(room.players).toHaveLength(1);
  });
  it('유예가 지난 열쇠로 오면 새 사람이다', () => {
    const { room, p } = seat(2);
    const { token, id } = p[0]!;
    disconnect(room, id, T0);
    const who = makeSession();
    applyMessage(room, who, T0 + 50_000, { t: 'join', name: '가', token }, rng);
    expect(who.id).not.toBe(id);
  });
  it('두 번 끊겨도 한 번만 알리고, 모르는 열쇠는 아무도 아니다', () => {
    const { room, p } = seat(2);
    disconnect(room, p[0]!.id, T0);
    expect(disconnect(room, p[0]!.id, T0 + 5)).toEqual([]);
    expect(disconnect(room, 'nobody', T0)).toEqual([]);
    expect(reconnect(room, 'f'.repeat(32), T0)).toBeNull();
    expect(reconnect(room, undefined, T0)).toBeNull();
  });
});

describe('시작과 카운트다운', () => {
  it('혼자서는 시작하지 못한다', () => {
    const { room, who } = seat(1);
    expect(applyMessage(room, who[0]!, T0, { t: 'start' })).toEqual([]);
    expect(isLive(room)).toBe(false);
  });
  it('끊긴 사람은 인원에 넣지 않는다', () => {
    const { room, who, p } = seat(2);
    disconnect(room, p[1]!.id, T0);
    expect(applyMessage(room, who[0]!, T0, { t: 'start' })).toEqual([]);
  });
  it('둘이면 3초를 세고 판을 연다', () => {
    const { room, who } = seat(2);
    const m = msgOf(applyMessage(room, who[1]!, T0, { t: 'start' }), 'phase');
    expect(m).toMatchObject({ phase: 'lobby', countdown: 3 });
    expect(tickRound(room, T0 + 2999)).toEqual([]);
    const out = tickRound(room, T0 + 3000);
    expect(kinds(out)).toEqual(['phase', 'respawn', 'respawn']);
    expect(msgOf(out, 'phase')).toMatchObject({ phase: 'playing', countdown: 0, roundEnd: T0 + 3000 + 180_000 });
  });
  it('세는 중에 또 누르거나 판 중에 눌러도 그대로다', () => {
    const { room, who } = seat(2);
    applyMessage(room, who[0]!, T0, { t: 'start' });
    expect(applyMessage(room, who[1]!, T0 + 1000, { t: 'start' })).toEqual([]);
    expect(room.startAt).toBe(T0 + 3000);
    tickRound(room, T0 + 3000);
    expect(applyMessage(room, who[0]!, T0 + 3100, { t: 'start' })).toEqual([]);
  });
  it.each(['끊기면', '나가면'])('세는 중에 한 명만 남게 %s 멈춘다', (how) => {
    const { room, who, p } = seat(2);
    applyMessage(room, who[0]!, T0, { t: 'start' });
    const out = how === '끊기면' ? disconnect(room, p[1]!.id, T0 + 500) : applyMessage(room, who[1]!, T0 + 500, { t: 'leave' });
    expect(msgOf(out, 'phase')).toMatchObject({ phase: 'lobby', countdown: 0 });
    expect(room.startAt).toBe(0);
    expect(tickRound(room, T0 + 5000)).toEqual([]);
  });
  it('한쪽에 둘이 몰렸으면 나중 사람을 옮긴다', () => {
    const { room, p } = seat(4);
    removePlayer(room, p[1]!.id);
    removePlayer(room, p[3]!.id);
    const out = startRound(room, T0);
    expect(room.players.map((q) => q.team).sort()).toEqual([0, 1]);
    expect(msgOf(out, 'joined').player).toMatchObject({ id: p[2]!.id, team: 1, slot: 1 });
    expect(Math.sign(p[2]!.x)).toBe(1);
  });
  it('3명이면 2대1로 연다', () => {
    const { room } = playing(3);
    expect(room.players.map((q) => q.team)).toEqual([0, 1, 0]);
  });
});

describe('명중과 다운', () => {
  it('34짜리 세 발에 쓰러진다', () => {
    const { room, p } = playing();
    const { out } = down(room, p[0]!.id, p[1]!.id, T0);
    expect(kinds(out)).toEqual(['hit', 'down']);
    expect(p[1]).toMatchObject({ hp: 0, alive: false, deaths: 1 });
    expect(p[0]).toMatchObject({ kills: 1, score: 1 });
    expect(room.scores).toEqual([1, 0]);
  });
  it('hit은 남은 체력을 알린다', () => {
    const { room, p } = playing();
    expect(applyHit(room, p[0]!.id, p[1]!.id, 34, T0 + 1000)).toEqual([{ to: 'all', msg: { t: 'hit', by: p[0]!.id, to: p[1]!.id, dmg: 34, hp: 66 } }]);
  });
  it.each<[string, (s: ReturnType<typeof playing>) => [string, string]]>([
    ['같은 편', ({ p }) => [p[0]!.id, p[2]!.id]],
    ['자기 자신', ({ p }) => [p[0]!.id, p[0]!.id]],
    ['없는 사람', ({ p }) => [p[0]!.id, 'ghost']],
    ['쓰러진 상대', ({ room, p }) => (down(room, p[2]!.id, p[1]!.id, T0), [p[0]!.id, p[1]!.id])],
    ['쓰러진 채로 쏜 것', ({ room, p }) => (down(room, p[1]!.id, p[0]!.id, T0), [p[0]!.id, p[1]!.id])],
  ])('%s은 맞지 않는다', (_, pick) => {
    const s = playing();
    const [a, b] = pick(s);
    const before = JSON.stringify(s.room);
    expect(applyHit(s.room, a, b, 34, T0 + 9000)).toEqual([]);
    expect(JSON.stringify(s.room)).toBe(before);
  });
  it('로비와 끝난 판에서는 맞지 않는다', () => {
    const { room, p } = seat(2);
    expect(applyHit(room, p[0]!.id, p[1]!.id, 34, T0)).toEqual([]);
    startRound(room, T0);
    endRound(room);
    expect(applyHit(room, p[0]!.id, p[1]!.id, 34, T0 + 500)).toEqual([]);
  });
  it('120ms보다 잦은 명중은 버린다', () => {
    const { room, p } = playing();
    applyHit(room, p[0]!.id, p[1]!.id, 34, T0 + 1000);
    expect(applyHit(room, p[0]!.id, p[1]!.id, 34, T0 + 1119)).toEqual([]);
    expect(applyHit(room, p[0]!.id, p[1]!.id, 34, T0 + 1120)).toHaveLength(1);
  });
  it('쿨다운은 사람마다 따로다', () => {
    const { room, p } = playing();
    applyHit(room, p[0]!.id, p[1]!.id, 34, T0 + 1000);
    expect(applyHit(room, p[2]!.id, p[1]!.id, 34, T0 + 1001)).toHaveLength(1);
    expect(p[1]!.hp).toBe(32);
  });
  it('fire는 남에게만 가고 쿨다운과 생존을 본다', () => {
    const { room, who, p } = playing();
    const fire = (at: number): Out[] => applyMessage(room, who[0]!, at, { t: 'fire', dx: 0, dy: 0, dz: -1 });
    expect(fire(T0 + 500)).toEqual([{ to: 'others', msg: { t: 'shot', id: p[0]!.id, dx: 0, dy: 0, dz: -1 } }]);
    expect(fire(T0 + 600)).toEqual([]);
    down(room, p[1]!.id, p[0]!.id, T0 + 700);
    expect(fire(T0 + 3000)).toEqual([]);
  });
});

describe('부활', () => {
  it('3초 뒤 팀 스폰에서 저절로 일어난다', () => {
    const { room, p } = playing();
    Object.assign(p[1]!, { x: 2, z: 3 });
    const { at } = down(room, p[0]!.id, p[1]!.id, T0);
    expect(tickRound(room, at + 2999)).toEqual([]);
    expect(tickRound(room, at + 3000)).toEqual([{ to: 'all', msg: { t: 'respawn', id: p[1]!.id, ...spawnOf(p[1]!) } }]);
    expect(p[1]).toMatchObject({ hp: 100, alive: true, ...spawnOf(p[1]!) });
  });
  it('재촉해도 3초보다 빠르지 않고, 살아 있으면 아무 일도 없다', () => {
    const { room, who, p } = playing();
    expect(respawn(room, p[1]!.id, T0 + 9000)).toEqual([]);
    const { at } = down(room, p[0]!.id, p[1]!.id, T0);
    expect(applyMessage(room, who[1]!, at + 2000, { t: 'respawn' })).toEqual([]);
    expect(kinds(applyMessage(room, who[1]!, at + 3000, { t: 'respawn' }))).toEqual(['respawn']);
  });
  it('끊긴 사람은 돌아온 뒤에 일어난다', () => {
    const { room, p } = playing();
    const { at } = down(room, p[0]!.id, p[1]!.id, T0);
    disconnect(room, p[1]!.id, at);
    expect(tickRound(room, at + 10_000)).toEqual([]);
    reconnect(room, p[1]!.token, at + 11_000);
    expect(kinds(tickRound(room, at + 11_000))).toEqual(['respawn']);
  });
  it('쓰러진 동안 보낸 자리는 듣지 않는다', () => {
    const { room, who, p } = playing();
    down(room, p[0]!.id, p[1]!.id, T0);
    const { x, z } = p[1]!;
    applyMessage(room, who[1]!, T0 + 1000, { t: 'state', x: 0, z: 0, yaw: 0, pitch: 0 });
    expect([p[1]!.x, p[1]!.z]).toEqual([x, z]);
  });
});

describe('자리와 스냅샷', () => {
  it('state는 마당 안으로 자르고 각을 접는다', () => {
    const { room, who, p } = playing();
    applyMessage(room, who[0]!, T0, { t: 'state', x: 999, z: -999, yaw: Math.PI * 3, pitch: 9 });
    expect([p[0]!.x, p[0]!.z, p[0]!.pitch]).toEqual([HALF, -HALF, 1.5]);
    expect(Math.abs(p[0]!.yaw)).toBeCloseTo(Math.PI);
  });
  it('로비에서는 자리를 옮기지 못한다', () => {
    const { room, who, p } = seat(2);
    applyMessage(room, who[0]!, T0, { t: 'state', x: 1, z: 1, yaw: 0, pitch: 0 });
    expect(p[0]!.x).toBe(spawnOf(p[0]!).x);
  });
  it('스냅샷은 [id,x,z,yaw,pitch,hp,alive,kills]이고 번호가 오른다', () => {
    const { room, who, p } = playing(2);
    applyMessage(room, who[0]!, T0, { t: 'state', x: 1.23456, z: -2.98765, yaw: 0.12345, pitch: -0.5 });
    const a = buildSnap(room, T0 + 5);
    expect(a).toMatchObject({ t: 'snap', seq: 1, ts: T0 + 5 });
    expect(a.players[0]).toEqual([p[0]!.id, 1.23, -2.99, 0.123, -0.5, 100, 1, 0]);
    expect(buildSnap(room, T0).seq).toBe(2);
  });
  it('네 명의 스냅샷은 1KB보다 훨씬 작다', () => expect(JSON.stringify(buildSnap(playing().room, Date.now())).length).toBeLessThan(400));
  it('ping은 같은 값을 돌려주고 모두의 핑을 싣는다', () => {
    const { room, who, p } = seat(2);
    applyMessage(room, who[1]!, T0, { t: 'ping', c: 1, ms: 37 });
    const m = msgOf(applyMessage(room, who[0]!, T0, { t: 'ping', c: 77 }), 'pong');
    expect(m).toEqual({ t: 'pong', c: 77, pings: [[p[0]!.id, 0], [p[1]!.id, 37]] });
  });
});

describe('판의 끝', () => {
  it('15점에 닿으면 바로 끝난다', () => {
    const { room, p } = playing();
    let at = T0;
    for (let i = 0; i < RULES.target; i++) {
      const r = down(room, p[0]!.id, p[1]!.id, at);
      at = r.at + RULES.respawnMs;
      if (i < RULES.target - 1) {
        expect(kinds(tickRound(room, at))).toEqual(['respawn']);
        continue;
      }
      expect(kinds(r.out)).toEqual(['hit', 'down', 'end']);
      expect(msgOf(r.out, 'end')).toEqual({ t: 'end', scores: [15, 0], winner: 0 });
    }
    expect(room.phase).toBe('ended');
    expect(isLive(room)).toBe(false);
  });
  it('180초가 지나면 점수대로 끝난다', () => {
    const { room, p } = playing();
    down(room, p[1]!.id, p[0]!.id, T0);
    expect(kinds(tickRound(room, T0 + 179_999))).toEqual(['respawn']);
    expect(msgOf(tickRound(room, T0 + 180_000), 'end')).toEqual({ t: 'end', scores: [0, 1], winner: 1 });
  });
  it('점수가 같으면 무승부다', () => {
    const { room } = playing();
    expect(msgOf(tickRound(room, T0 + 180_000), 'end').winner).toBeNull();
    expect([winnerOf([3, 3]), winnerOf([4, 3]), winnerOf([1, 9])]).toEqual([null, 0, 1]);
  });
  it('끝난 뒤의 again은 점수와 체력을 되돌려 로비로 간다', () => {
    const { room, who, p } = playing();
    down(room, p[0]!.id, p[1]!.id, T0);
    expect(applyMessage(room, who[0]!, T0 + 900, { t: 'again' })).toEqual([]);
    tickRound(room, T0 + 180_000);
    expect(msgOf(applyMessage(room, who[2]!, T0 + 181_000, { t: 'again' }), 'phase')).toMatchObject({ phase: 'lobby', scores: [0, 0] });
    expect(room.players.every((q) => q.hp === 100 && q.alive && !q.kills && !q.deaths && !q.score)).toBe(true);
    expect(kinds(applyMessage(room, who[0]!, T0 + 182_000, { t: 'start' }))).toEqual(['phase']);
  });
  it('leave는 자리를 바로 비우고 소켓을 닫는다', () => {
    const { room, who, p } = playing();
    const out = applyMessage(room, who[3]!, T0, { t: 'leave' });
    expect(out).toEqual([{ to: 'all', msg: { t: 'left', id: p[3]!.id } }, { to: 'me', close: { code: 1000, reason: 'leave' } }]);
    expect(who[3]!.id).toBeNull();
    expect(room.players).toHaveLength(3);
  });
});

describe('방의 수명', () => {
  it('120초 동안 조용하면 지운다', () => {
    const room = makeRoom('ABCD', T0);
    expect(shouldExpire(room, T0 + 119_999)).toBe(false);
    expect(shouldExpire(room, T0 + 120_000)).toBe(true);
  });
  it('말이 오가면 미뤄진다', () => {
    const { room, who } = seat(1);
    applyMessage(room, who[0]!, T0 + 100_000, { t: 'ping', c: 1 });
    expect(shouldExpire(room, T0 + 200_000)).toBe(false);
    expect(shouldExpire(room, T0 + 220_000)).toBe(true);
  });
  it('마지막 사람이 끊긴 때부터 센다', () => {
    const { room, p } = seat(1);
    disconnect(room, p[0]!.id, T0 + 60_000);
    expect(shouldExpire(room, T0 + 179_999)).toBe(false);
    expect(shouldExpire(room, T0 + 180_000)).toBe(true);
  });
  it('두 시간이 지나면 붐벼도 지운다', () => {
    const { room, who } = seat(2);
    const end = T0 + 2 * 3600_000;
    applyMessage(room, who[0]!, end - 1, { t: 'ping', c: 1 });
    expect(shouldExpire(room, end - 1)).toBe(false);
    expect(shouldExpire(room, end)).toBe(true);
  });
  it('다음에 볼 때는 가장 이른 것이다', () => {
    const { room, who, p } = seat(2);
    expect(nextCheck(room)).toBe(T0 + 120_000);
    disconnect(room, p[0]!.id, T0 + 1000);
    expect(nextCheck(room)).toBe(T0 + 46_000);
    sweep(room, T0 + 46_000);
    applyMessage(room, who[1]!, T0 + 2 * 3600_000 - 10, { t: 'ping', c: 1 });
    expect(nextCheck(room)).toBe(T0 + 2 * 3600_000);
  });
  it('방은 그대로 적어 두었다가 되살릴 수 있다', () => {
    const { room } = playing();
    expect(JSON.parse(JSON.stringify(room))).toEqual(room);
  });
  it('코드 길이와 정원이 응답과 맞는다', () => expect([CODE_LEN, MAX_PLAYERS]).toEqual([4, 4]));
});
