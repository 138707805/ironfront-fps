import { describe, expect, it } from 'vitest';
import { fullKit, GUN_IDS, GUNS, NADE } from '../src/mp/loadout';
import { MAPS } from '../src/mp/maps2';
import { REACH, REF, strikeDamage } from '../src/mp/referee';
import { applyHit, applyMessage, buildSnap, HALF, hostOf, makeSession, publicPlayer, RULES, spawnOf, startRound, tickRound, validateMsg } from '../src/mp/roomcore';
import { aimOf, duel, msgs, OPEN, place, seat, strike, T0 } from './v250-room';

const parse = (m: object | string): unknown => validateMsg(typeof m === 'string' ? m : JSON.stringify(m));
const AIM = { x: 1, y: 0, z: 2, dx: 0, dy: 0, dz: -2 };

describe('새 메시지의 검사', () => {
  it('state의 새 칸은 있을 때만 붙는다', () => {
    const base = { t: 'state', x: 1, z: 2, yaw: 0, pitch: 0 };
    expect(parse(base)).toEqual(base);
    expect(parse({ ...base, y: 1.2, c: true, a: false, s: true })).toEqual({ ...base, y: 1.2, c: true, a: false, s: true });
    expect(parse({ ...base, y: 'x', c: 1, a: null, s: 'yes', w: 'rifle', hp: 5 })).toEqual(base);
  });
  it.each(GUN_IDS)('gear %s', (w) => expect(parse({ t: 'gear', w, extra: 1 })).toEqual({ t: 'gear', w }));
  it.each([['없는 총', { t: 'gear', w: 'laser' }], ['수류탄은 총이 아니다', { t: 'gear', w: 'nade' }], ['총이 없다', { t: 'gear' }], ['없는 맵', { t: 'map', map: 'moon' }], ['맵이 없다', { t: 'map' }]])('%s → null', (_, m) => expect(parse(m)).toBeNull());
  it.each(['yard', 'cross'])('map %s', (map) => expect(parse({ t: 'map', map })).toEqual({ t: 'map', map }));
  it('strike는 겨눈 쪽을 단위벡터로 고치고 모르는 칸을 버린다', () => expect(parse({ t: 'strike', ...AIM, dmg: 999, hits: [['b', 1, 0]] })).toEqual({ t: 'strike', x: 1, y: 0, z: 2, dx: 0, dy: 0, dz: -1, hits: [['b', 1, 0]] }));
  it.each([
    ['맞은 사람이 너무 많다', [['a', 0, 1], ['b', 0, 1], ['c', 0, 1], ['d', 0, 1]]], ['알의 수가 음수', [['b', -1, 1]]], ['알이 너무 많다', [['b', 10, 0]]], ['반 알', [['b', 0.5, 0]]], ['이름이 수', [[3, 0, 1]]], ['칸이 모자라다', [['b', 1]]], ['배열이 아니다', 'b'],
  ])('strike: %s → null', (_, hits) => expect(parse({ t: 'strike', ...AIM, hits })).toBeNull());
  it('자리나 겨눈 쪽이 없으면 받지 않는다', () => {
    expect(parse({ t: 'strike', dx: 0, dy: 0, dz: 1, hits: [] })).toBeNull();
    expect(parse({ t: 'throw', x: 0, y: 0, z: 0 })).toBeNull();
    expect(parse({ t: 'throw', ...AIM })).toEqual({ t: 'throw', ...AIM, dz: -1 });
  });
  it('가장 긴 strike도 한 통의 한도 안이다', () => expect(JSON.stringify({ t: 'strike', x: -21.123456789012345, y: 1.0045220622222206, z: -21.123456789012345, c: true, dx: -0.12345678901234567, dy: -0.12345678901234567, dz: -0.12345678901234567, hits: Array.from({ length: 2 }, () => ['a1b2c3d4', 9, 9]) }).length).toBeLessThan(RULES.maxBytes / 3));
});

describe('맵과 무기를 고른다', () => {
  it('방장만 맵을 고르고 모두에게 알린다', () => {
    const s = seat(2, null);
    expect(s.say(1, { t: 'map', map: 'cross' }, T0)).toEqual([]);
    expect(s.room.map).toBeUndefined();
    const out = s.say(0, { t: 'map', map: 'cross' }, T0);
    expect(out[0]).toMatchObject({ to: 'all', msg: { t: 'phase', phase: 'lobby', map: 'cross' } });
    expect(s.say(0, { t: 'map', map: 'cross' }, T0)).toEqual([]);
  });
  it('방장이 끊기면 다음 사람이 방장이다', () => {
    const s = seat(3);
    expect(hostOf(s.room.players)).toBe(s.p[0]);
    s.p[0]!.connected = false;
    expect(hostOf(s.room.players)).toBe(s.p[1]);
    s.say(1, { t: 'map', map: 'cross' }, T0);
    expect(s.room.map).toBe('cross');
  });
  it('세는 중이거나 싸우는 중에는 맵을 바꾸지 못한다', () => {
    const s = seat(2);
    s.say(0, { t: 'start' }, T0);
    s.say(0, { t: 'map', map: 'cross' }, T0 + 10);
    expect(s.room.map).toBe('yard');
    startRound(s.room, T0 + 3000);
    s.say(0, { t: 'map', map: 'cross' }, T0 + 3100);
    expect(s.room.map).toBe('yard');
  });
  it.each(['yard', 'cross'] as const)('%s: 네 사람이 저마다의 스폰에 선다', (map) => {
    const s = seat(4, map);
    startRound(s.room, T0);
    const at = s.p.map((p) => `${p.x},${p.z}`);
    expect(new Set(at).size).toBe(4);
    s.p.forEach((p) => expect(MAPS[map].spawns[p.team]).toContainEqual({ x: p.x, z: p.z }));
  });
  it('로비에서 고른 총이 알려지고 판에 들고 선다', () => {
    const s = seat(2);
    const out = s.say(1, { t: 'gear', w: 'dmr' }, T0);
    expect(msgs(out, 'joined')[0]!.player).toMatchObject({ id: s.p[1]!.id, w: 'dmr' });
    startRound(s.room, T0);
    expect([s.p[0]!.kit!.w, s.p[1]!.kit!.w]).toEqual(['rifle', 'dmr']);
  });
  it('싸우다 바꾸면 스냅샷이 알리고, 부활해도 그 총이다', () => {
    const s = duel();
    expect(s.say(0, { t: 'gear', w: 'smg' }, T0)).toEqual([]);
    expect(buildSnap(s.room, T0).more![0]![2]).toBe(1);
    applyHit(s.room, s.p[1]!.id, s.p[0]!.id, 60, T0 + 200);
    applyHit(s.room, s.p[1]!.id, s.p[0]!.id, 60, T0 + 400);
    expect(s.p[0]!.alive).toBe(false);
    s.say(0, { t: 'gear', w: 'shotgun' }, T0 + 500);
    s.say(0, { t: 'respawn' }, T0 + 400 + RULES.respawnMs);
    expect([s.p[0]!.alive, s.p[0]!.kit!.w, s.p[0]!.kit!.mags[2]]).toEqual([true, 'shotgun', 6]);
  });
  it('탄약과 이동 기록과 열쇠는 남에게 보이지 않는다', () => {
    const p = publicPlayer(seat(2).p[0]!) as unknown as Record<string, unknown>;
    for (const k of ['kit', 'track', 'token']) expect(k in p, k).toBe(false);
    expect(p).toMatchObject({ w: 'rifle', y: 0, c: false });
  });
  it('다시 들어온 사람은 제 탄약을 돌려받는다', () => {
    const s = duel();
    s.say(0, strike(s.p[0]!, s.p[1]!), T0 + 10);
    s.p[0]!.connected = false;
    const out = applyMessage(s.room, makeSession(), T0 + 100, { t: 'join', name: '호출-0', token: s.p[0]!.token });
    expect(msgs(out, 'welcome')[0]!.ammo).toEqual({ w: 'rifle', mags: [29, 30, 6, 7, 12], left: [120, 150, 30, 35, 60], nades: 2 });
  });
  it('방은 저장했다 꺼내도 같다', () => {
    const { room, p, say } = duel();
    say(0, { t: 'throw', ...aimOf(p[0]!, p[1]!) }, T0 + 10);
    expect(JSON.parse(JSON.stringify(room))).toEqual(room);
  });
});

describe('피해는 서버가 정한다', () => {
  it.each(GUN_IDS)('%s의 몸과 머리', (w) => {
    for (const head of [0, 1]) {
      const s = duel();
      s.p[0]!.kit = fullKit(w);
      const dist = Math.hypot(10, 1.62 - 0.9);
      const [hit] = msgs(s.say(0, strike(s.p[0]!, s.p[1]!, head, 1 - head), T0 + 10), 'hit');
      const dmg = strikeDamage(GUNS[w], dist, head, 1 - head);
      expect(hit).toEqual({ t: 'hit', by: s.p[0]!.id, to: s.p[1]!.id, dmg, hp: 100 - dmg, w, ...(head && { hs: true }) });
    }
  });
  it('쏜 쪽이 적은 피해 숫자는 쓰이지 않는다', () => {
    const s = duel();
    const m = parse({ ...strike(s.p[0]!, s.p[1]!), dmg: 100, w: 'dmr' }) as Parameters<typeof s.say>[1];
    expect(msgs(s.say(0, m, T0 + 10), 'hit')[0]).toMatchObject({ dmg: 26, w: 'rifle' });
  });
  it('옛 hit과 fire로는 아무도 다치지 않는다', () => {
    const s = duel();
    expect(s.say(0, { t: 'hit', to: s.p[1]!.id, dmg: 60 }, T0 + 10)).toEqual([]);
    expect(s.say(0, { t: 'fire', dx: 1, dy: 0, dz: 0 }, T0 + 10)).toEqual([]);
    expect(s.p[1]!.hp).toBe(100);
  });
  it('같은 편과 자기와 없는 사람은 맞지 않는다', () => {
    const s = duel('yard', 4);
    place(s.p[2]!, OPEN.yard[1], T0);
    for (const to of [s.p[2]!.id, s.p[0]!.id, 'ghost']) {
      const out = s.say(0, { t: 'strike', ...aimOf(s.p[0]!, OPEN.yard[1]), hits: [[to, 0, 1]] }, (T0 + 1000));
      expect(msgs(out, 'hit'), to).toEqual([]);
      s.p[0]!.kit!.fireAt = 0;
    }
    expect(s.p.map((p) => p.hp)).toEqual([100, 100, 100, 100]);
  });
  it('쓰러뜨리면 점수와 무기와 머리를 함께 알린다', () => {
    const s = duel();
    s.p[0]!.kit = fullKit('dmr');
    const out = s.say(0, strike(s.p[0]!, s.p[1]!, 1, 0), T0 + 10);
    expect(msgs(out, 'down')[0]).toEqual({ t: 'down', id: s.p[1]!.id, by: s.p[0]!.id, w: 'dmr', hs: true });
    expect([s.p[1]!.alive, s.p[0]!.kills, s.room.scores[0]]).toEqual([false, 1, 1]);
  });
  it('쏜 총은 남에게만, 총의 이름과 함께 알린다', () => {
    const s = duel();
    expect(s.say(0, { t: 'strike', ...aimOf(s.p[0]!, s.p[1]!), hits: [] }, T0 + 10)[0]).toMatchObject({ to: 'others', msg: { t: 'shot', id: s.p[0]!.id, w: 'rifle' } });
  });
  it('산탄 한 번은 아홉 알까지다', () => {
    const s = duel('yard', 4);
    s.p[0]!.kit = fullKit('shotgun');
    place(s.p[1]!, { x: -2, z: -16 }, T0);
    place(s.p[3]!, { x: -1.5, z: -16 }, T0);
    const out = s.say(0, { t: 'strike', ...aimOf(s.p[0]!, s.p[1]!), hits: [[s.p[1]!.id, 0, 6], [s.p[3]!.id, 0, 6]] }, T0 + 10);
    expect(msgs(out, 'hit').map((h) => h.to)).toEqual([s.p[1]!.id]);
  });
  it('쓰러진 사람은 쏘지도 던지지도 못한다', () => {
    const s = duel();
    const [a, b] = [s.p[0]!, s.p[1]!];
    a.alive = false;
    expect([s.say(0, strike(a, b), T0 + 10), s.say(0, { t: 'throw', ...aimOf(a, b) }, T0 + 10)]).toEqual([[], []]);
  });
});

describe('맞혔다는 말을 확인한다', () => {
  const dmgAt = (s: ReturnType<typeof duel>, now = T0 + 10, m = strike(s.p[0]!, s.p[1]!)): number => msgs(s.say(0, m, now), 'hit').reduce((n, h) => n + h.dmg, 0);
  it('등지고 쏜 것은 맞지 않는다', () => {
    const s = duel();
    const a = aimOf(s.p[0]!, s.p[1]!);
    expect(dmgAt(s, T0 + 10, { t: 'strike', ...a, dx: -a.dx, hits: [[s.p[1]!.id, 1, 0]] })).toBe(0);
  });
  it.each([['yard', { x: -21.5, z: -5 }, { x: 21.5, z: 5 }], ['cross', { x: -19.5, z: -3.2 }, { x: 19.5, z: 3.2 }]] as const)('%s: 벽 너머는 맞지 않는다', (map, A, B) => {
    const s = duel(map);
    place(s.p[0]!, A, T0);
    place(s.p[1]!, B, T0);
    expect(dmgAt(s)).toBe(0);
  });
  it('사거리 밖은 맞지 않는다', () => {
    const s = duel();
    s.p[0]!.kit = fullKit('shotgun');
    place(s.p[0]!, { x: -22, z: -20 }, T0);
    place(s.p[1]!, { x: 22, z: -20 }, T0);
    expect(dmgAt(s)).toBe(0);
  });
  it('방금까지 있던 자리는 통신이 밀린 만큼 봐준다', () => {
    const s = duel();
    const old = strike(s.p[0]!, s.p[1]!);
    s.p[1]!.track!.trail.length = 0;
    s.p[1]!.track!.trail.push([T0, 6, 0, -16, 1.8], [T0 + 300, 6, 0, -21, 1.8]);
    expect(dmgAt(s, T0 + 400, old)).toBe(26);
  });
  it('한참 전의 자리는 봐주지 않는다', () => {
    const s = duel();
    const old = strike(s.p[0]!, s.p[1]!);
    s.p[1]!.track!.trail.length = 0;
    s.p[1]!.track!.trail.push([T0, 6, 0, -16, 1.8], [T0 + 300, 6, 0, -21, 1.8]);
    expect(dmgAt(s, T0 + REF.backMs + 500, old)).toBe(0);
  });
  it('낮은 엄폐물 뒤에 앉으면 맞지 않고, 서면 맞는다', () => {
    // 가운데 길의 콘크리트 턱을 사이에 둔다
    const low = MAPS.cross.solids.find((p) => p.prop === 'barrier' && p.x1 - p.x0 < 1.2 && p.z1 - p.z0 > 2)!;
    const z = (low.z0 + low.z1) / 2;
    const near = { x: low.x1 + 0.5, z };
    const far = { x: low.x0 - 5, z };
    const hp = (crouch: boolean): number => {
      const s = duel('cross');
      place(s.p[0]!, far, T0, true);
      place(s.p[1]!, near, T0, crouch);
      return dmgAt(s);
    };
    expect(low.y1).toBeGreaterThan(0.95);
    expect([hp(true), hp(false) > 0]).toEqual([0, true]);
  });
});

describe('연사와 탄창과 장전도 서버가 센다', () => {
  it.each(GUN_IDS)('%s: 한꺼번에 몰아 쏴도 표의 연사를 넘지 못한다', (w) => {
    const s = duel();
    s.p[0]!.kit = fullKit(w);
    let shots = 0;
    for (let t = 0; t < 1000; t += 10) shots += msgs(s.say(0, { t: 'strike', ...aimOf(s.p[0]!, s.p[1]!), hits: [] }, T0 + t), 'shot').length;
    expect(shots).toBeLessThanOrEqual(Math.min(GUNS[w].mag, Math.ceil((1000 + REF.slackMs) / GUNS[w].gapMs) + 1));
    expect(shots).toBeGreaterThan(1);
  });
  it('탄창이 비면 피해가 없고 제 탄약을 알려 준다', () => {
    const s = duel();
    s.p[0]!.kit!.mags[0] = 0;
    const out = s.say(0, strike(s.p[0]!, s.p[1]!), T0 + 10);
    expect(out).toEqual([{ to: 'me', msg: { t: 'ammo', w: 'rifle', mags: [0, 30, 6, 7, 12], left: [120, 150, 30, 35, 60], nades: 2 } }]);
    expect(s.p[1]!.hp).toBe(100);
  });
  it('장전하는 동안에는 쏘지 못하고, 끝나면 찬다', () => {
    const s = duel();
    const fire = (t: number): number => msgs(s.say(0, strike(s.p[0]!, s.p[1]!), T0 + t), 'hit').length;
    expect(fire(0)).toBe(1);
    s.say(0, { t: 'reload' }, T0 + 200);
    expect([fire(1000), fire(2000), fire(2300)]).toEqual([0, 0, 1]);
    expect([s.p[0]!.kit!.mags[0], s.p[0]!.kit!.left[0]]).toEqual([29, 119]);
  });
  it('바꿔 들자마자는 쏘지 못한다', () => {
    const s = duel();
    s.say(0, { t: 'gear', w: 'dmr' }, T0);
    expect(msgs(s.say(0, strike(s.p[0]!, s.p[1]!), T0 + 50), 'hit')).toEqual([]);
    expect(msgs(s.say(0, strike(s.p[0]!, s.p[1]!), T0 + 310), 'hit')).toHaveLength(1);
  });
  it('부활하면 탄약과 수류탄이 새것이다', () => {
    const s = duel();
    Object.assign(s.p[0]!, { alive: false, downAt: T0, hp: 0 });
    Object.assign(s.p[0]!.kit!, { mags: [0, 0, 0, 0, 0], nades: 0 });
    s.say(0, { t: 'respawn' }, T0 + RULES.respawnMs);
    expect(s.p[0]!.kit).toMatchObject({ mags: [30, 30, 6, 7, 12], nades: 2 });
  });
});

describe('자리와 높이의 검사', () => {
  const go = (s: ReturnType<typeof duel>, x: number, y: number, z: number, now: number, more = {}) => s.say(0, { t: 'state', x, y, z, yaw: 0, pitch: 0, ...more }, now);
  it('자세가 스냅샷의 새 줄로 나가고, 옛 줄은 여덟 칸 그대로다', () => {
    const s = duel();
    go(s, -4, 0.8, -16, T0 + 100, { c: true, a: true });
    const snap = buildSnap(s.room, T0 + 100);
    expect(snap.players.every((r) => r.length === 8)).toBe(true);
    expect(snap.more).toEqual([[0.8, 3, 0], [0, 0, 0]]);
    go(s, -4, 0, -16, T0 + 700, { s: true });
    expect(buildSnap(s.room, T0 + 700).more![0]).toEqual([0, 4, 0]);
  });
  it('네 사람의 스냅샷이 한 통의 한도 안이다', () => expect(JSON.stringify(buildSnap(duel('yard', 4).room, 1_800_000_000_000)).length).toBeLessThan(520));
  it('맵이 없는 방의 스냅샷에는 새 줄이 없다', () => {
    const s = seat(4, null);
    startRound(s.room, T0);
    expect(Object.keys(buildSnap(s.room, T0))).toEqual(['t', 'seq', 'ts', 'players']);
  });
  it('달리는 만큼은 받아 준다', () => {
    const s = duel();
    for (let i = 1; i <= 20; i++) expect(go(s, -4 + i * 0.4, 0, -16, T0 + i * 100)).toEqual([]);
    expect(s.p[0]!.x).toBeCloseTo(4, 6);
  });
  it('질주보다 빨리 계속 갈 수는 없다', () => {
    const s = duel();
    s.p[0]!.track!.budget = 0;
    let x = -4;
    for (let i = 1; i <= 100; i++) {
      x = s.p[0]!.x + 0.4;
      go(s, Math.min(x, 22), 0, -16, T0 + i * 10);
    }
    expect(s.p[0]!.x + 4).toBeLessThanOrEqual(REACH * 1 + 0.5);
  });
  it('건너뛴 자리는 돌려보낸다', () => {
    const s = duel();
    expect(go(s, 20, 0, 20, T0 + 100)).toEqual([{ to: 'me', msg: { t: 'fix', x: -4, y: 0, z: -16 } }]);
    expect([s.p[0]!.x, s.p[0]!.z]).toEqual([-4, -16]);
  });
  it('벽 속에 설 수 없다', () => {
    const w = MAPS.yard.solids.find((p) => p.prop === 'trench')!;
    const s = duel();
    place(s.p[0]!, { x: w.x0 - 1, z: (w.z0 + w.z1) / 2 }, T0);
    expect(msgs(go(s, (w.x0 + w.x1) / 2, 0, (w.z0 + w.z1) / 2, T0 + 300), 'fix')).toHaveLength(1);
  });
  it.each([[0.9, true], [1.15, true], [1.6, false], [3, false]])('한 번 뛰어 %s m → %s', (y, ok) => expect(go(duel(), -4, y, -16, T0 + 200).length === 0).toBe(ok));
  it('떠 있기만 할 수는 없다', () => {
    const s = duel();
    const fixes: number[] = [];
    for (let t = 100; t <= 3000; t += 100) if (go(s, -4, 0.9, -16, T0 + t).length) fixes.push(t);
    expect(fixes[0]).toBeLessThanOrEqual(REF.airMs + 200);
    expect(fixes[0]).toBeGreaterThan(1000);
  });
  it('높이는 맵 안으로 자르고, 수가 아닌 것은 애초에 버린다', () => {
    const s = duel();
    go(s, -4, -5, -16, T0 + 100);
    expect(s.p[0]!.y).toBe(0);
    expect(parse({ t: 'state', x: 1, z: 1, yaw: 0, pitch: 0, y: 1e999 })).not.toHaveProperty('y');
  });
  it('로비에서는 자리를 받지 않는다', () => {
    const s = seat(2);
    const before = { ...s.p[0]! };
    go(s, 0, 1, 0, T0 + 100);
    expect(s.p[0]).toMatchObject({ x: before.x, y: 0, z: before.z });
  });
  it('쏜 순간의 자리도 같은 검사를 거친다', () => {
    const s = duel();
    const out = s.say(0, { ...strike(s.p[0]!, s.p[1]!), x: 21, z: 20 } as Parameters<typeof s.say>[1], T0 + 10);
    expect(out.map((o) => o.msg!.t)).toEqual(['fix']);
    expect(s.p[1]!.hp).toBe(100);
  });
});

describe('수류탄', () => {
  /** 발밑에 떨어뜨리고 터질 때까지 돌린다 */
  const boom = (s: ReturnType<typeof duel>, at: { x: number; z: number; y?: number }) => {
    s.say(0, { t: 'throw', ...aimOf(s.p[0]!, s.p[1]!) }, T0 + 10);
    Object.assign(s.room.nades![0]!, { x: at.x, y: at.y ?? 0.09, z: at.z });
    return tickRound(s.room, T0 + 10 + NADE.fuse * 1000);
  };
  it('던지면 모두에게 알리고 둘까지만 나간다', () => {
    const s = duel();
    const throwAt = (t: number) => msgs(s.say(0, { t: 'throw', ...aimOf(s.p[0]!, s.p[1]!) }, T0 + t), 'nade');
    const [n] = throwAt(10);
    expect(n).toMatchObject({ id: 1, by: s.p[0]!.id, fuse: 2.6 });
    expect([throwAt(100), throwAt(900).length, throwAt(5000)]).toEqual([[], 1, []]);
    expect(s.p[0]!.kit!.nades).toBe(0);
  });
  it('신관이 다 타기 전에는 터지지 않고, 한 번만 터진다', () => {
    const s = duel();
    s.say(0, { t: 'throw', ...aimOf(s.p[0]!, s.p[1]!) }, T0);
    expect(msgs(tickRound(s.room, T0 + 2590), 'boom')).toHaveLength(0);
    expect(msgs(tickRound(s.room, T0 + 2600), 'boom')).toHaveLength(1);
    expect(msgs(tickRound(s.room, T0 + 2700), 'boom')).toHaveLength(0);
  });
  it('곁에서 터지면 쓰러지고, 멀수록 덜 아프고, 5.5m 밖은 멀쩡하다', () => {
    const at = (d: number): number => {
      const s = duel();
      boom(s, { x: 6 - d, z: -16 });
      return 100 - s.p[1]!.hp;
    };
    const dmg = [0.5, 2.5, 3.5, 4.5, 5.6].map(at);
    expect(dmg[0]).toBe(100);
    expect([...dmg].sort((a, b) => b - a)).toEqual(dmg);
    expect(dmg[3]).toBeGreaterThan(0);
    expect(dmg[4]).toBe(0);
  });
  it('벽 뒤는 막아 준다', () => {
    const w = MAPS.yard.solids.find((p) => p.prop === 'trench' && p.x1 - p.x0 < 1)!;
    const z = (w.z0 + w.z1) / 2;
    const hurt = (side: number): number => {
      const s = duel();
      place(s.p[1]!, { x: w.x1 + 1, z }, T0);
      boom(s, { x: side < 0 ? w.x0 - 1 : w.x1 + 3.6, z });
      return 100 - s.p[1]!.hp;
    };
    expect(hurt(-1)).toBeLessThan(hurt(1) * 0.5);
  });
  it('던진 사람과 같은 편은 다치지 않는다', () => {
    const s = duel('yard', 4);
    place(s.p[0]!, { x: 5.5, z: -16 }, T0);
    place(s.p[2]!, { x: 6.5, z: -16 }, T0);
    const out = boom(s, { x: 6, z: -16 });
    expect(msgs(out, 'hit').map((h) => [h.to, h.w])).toEqual([[s.p[1]!.id, 'nade']]);
    expect([s.p[0]!.hp, s.p[2]!.hp]).toEqual([100, 100]);
    expect(msgs(out, 'down')[0]).toMatchObject({ w: 'nade', by: s.p[0]!.id });
  });
  it('새 판에는 날아가던 것이 없다', () => {
    const s = duel();
    s.say(0, { t: 'throw', ...aimOf(s.p[0]!, s.p[1]!) }, T0);
    startRound(s.room, T0 + 100);
    expect(s.room.nades).toEqual([]);
  });
});

describe('옛 방은 그대로다', () => {
  it('맵이 없는 방은 36m 마당과 옛 스폰과 옛 피해로 논다', () => {
    const s = seat(2, null);
    startRound(s.room, T0);
    expect([s.p[0]!.x, s.p[0]!.z]).toEqual([spawnOf(s.p[0]!).x, spawnOf(s.p[0]!).z]);
    s.say(0, { t: 'state', x: 99, z: -99, yaw: 0, pitch: 0, y: 3, c: true }, T0 + 100);
    expect(s.p[0]).toMatchObject({ x: HALF, z: -HALF });
    for (const k of ['y', 'c', 'w', 'kit', 'track']) expect(k in s.p[0]!, k).toBe(false);
    expect(s.say(0, { t: 'hit', to: s.p[1]!.id, dmg: 34 }, T0 + 200)).toEqual([{ to: 'all', msg: { t: 'hit', by: s.p[0]!.id, to: s.p[1]!.id, dmg: 34, hp: 66 } }]);
  });
  it.each([{ t: 'gear', w: 'dmr' }, { t: 'reload' }, { t: 'strike', ...AIM, hits: [] }, { t: 'throw', ...AIM }] as const)('맵이 없는 방에서 아무 일도 없는 것: $t', (m) => {
    const s = seat(2, null);
    startRound(s.room, T0);
    const before = JSON.stringify(s.room);
    expect(s.say(0, m as Parameters<typeof s.say>[1], T0)).toEqual([]);
    expect(JSON.stringify(s.room)).toBe(before);
  });
});
