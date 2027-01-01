import { describe, expect, it } from 'vitest';
import { COOPS, REVIVE } from '../src/mp/coop';
import { addPlayer, buildSnap, disconnect, respawn, RULES, startRound, type Out } from '../src/mp/roomcore';
import { aimOf, msgs, place, seat, T0, type Seat } from './v250-room';
import { front, mount, park } from './v260-room';
import { CO3, clear, fell, pass, sortie } from './v270-room';

/** 0번이 서 있고 1번이 gap미터 옆에 쓰러져 있다. 나머지는 멀리 서 있고 병사는 없다. */
function fallen(gap = 2, n = 3): Seat {
  const s = sortie('coast', n);
  s.room.bots = s.room.bots!.filter((b) => b.team);
  place(s.p[0]!, { x: 12, z: 0 }, T0);
  place(s.p[1]!, { x: 12, z: gap }, T0);
  fell(s.room, s.p[1]!, T0);
  return s;
}
const lift = (s: Seat, now = T0 + 1000, by = 0, to = 1): Out[] => s.say(by, { t: 'revive', to: s.p[to]!.id }, now);
const obj = (s: Seat, now: number) => buildSnap(s.room, now).obj!;

describe('쓰러짐', () => {
  it('쓰러지면 알리고 다운을 센다. 판은 이어진다.', () => {
    const s = sortie('coast', 2);
    const out = fell(s.room, s.p[1]!, T0 + 10);
    expect(msgs(out, 'down')).toEqual([expect.objectContaining({ id: s.p[1]!.id, by: 'b1-1' })]);
    expect(s.p[1]).toMatchObject({ alive: false, hp: 0, deaths: 1, downAt: T0 + 10 });
    expect(s.room.phase).toBe('playing');
  });
  it.each([0, RULES.respawnMs, 10_000, REVIVE.graceMs, 60_000])('%dms 뒤에도 저절로 일어나지 않는다', (ms) => {
    const s = fallen();
    expect(msgs(pass(s.room, T0, Math.max(100, ms)), 'respawn')).toEqual([]);
    expect(s.p[1]!.alive).toBe(false);
  });
  it('되살아나기를 직접 불러도 아무 일도 없다', () => {
    const s = fallen();
    expect(respawn(s.room, s.p[1]!.id, T0 + 60_000)).toEqual([]);
    expect(s.p[1]!.alive).toBe(false);
  });
  it('맵 방과 전술 모드에서는 예전처럼 3초 뒤 스스로 나온다', () => {
    const map = seat(2);
    startRound(map.room, T0);
    for (const s of [map, front('beach')]) {
      fell(s.room, s.p[0]!, T0);
      expect(msgs(respawn(s.room, s.p[0]!.id, T0 + RULES.respawnMs), 'respawn')).toHaveLength(1);
    }
  });
  it('걷지도 쏘지도 던지지도 타지도 못한다', () => {
    const s = fallen(2);
    const [, p] = s.p as [typeof s.p[0], NonNullable<typeof s.p[1]>];
    const foe = s.room.bots![0]!;
    park(s.room.tanks![0]!, 12, 4.6);
    for (const m of [
      { t: 'state', x: 13, y: 0, z: 2, yaw: 0, pitch: 0 }, { t: 'strike', ...aimOf(p, foe), hits: [[foe.id, 0, 1]] }, { t: 'rocket', ...aimOf(p, foe) }, { t: 'throw', ...aimOf(p, foe) }, { t: 'board', tank: 't0' }, { t: 'revive', to: s.p[0]!.id },
    ] as const) s.say(1, m as never, T0 + 500);
    expect([p.x, p.z, p.rockets, p.tank, s.room.tanks![0]!.rider, foe.hp, s.room.nades?.length ?? 0]).toEqual([12, 2, 2, undefined, null, 100, 0]);
  });
});

describe('부활', () => {
  it('동료가 곁에서 살리면 체력 60으로 그 자리에서 일어난다', () => {
    const s = fallen();
    const out = lift(s);
    expect(out).toEqual([{ to: 'all', msg: { t: 'revived', id: s.p[1]!.id, by: s.p[0]!.id, hp: 60, x: 12, z: 2 } }]);
    expect(s.p[1]).toMatchObject({ alive: true, hp: 60, x: 12, z: 2, deaths: 1, c: false });
  });
  it('횟수와 점수가 오른다', () => {
    const s = fallen();
    lift(s);
    expect([s.room.coopRevives, s.p[0]!.revives, s.p[0]!.score, s.p[0]!.kills, s.p[1]!.revives]).toEqual([1, 1, 1, 0, 0]);
    expect(obj(s, T0 + 1000)).toMatchObject({ revives: 1, revive: [], gone: [] });
    expect(s.room.scores).toEqual([0, 1]);
  });
  it.each([[0.5, true], [2.9, true], [REVIVE.range, true], [3.1, false], [8, false]])('%dm 떨어지면 %s', (gap, ok) => {
    const s = fallen(gap);
    expect(lift(s).length > 0).toBe(ok);
    expect(s.p[1]!.alive).toBe(ok);
  });
  it('높이도 거리에 든다', () => {
    const s = fallen(1);
    s.p[0]!.y = 3.3;
    expect(lift(s)).toEqual([]);
  });
  it.each([[100, true], [14_900, true], [REVIVE.graceMs, false], [20_000, false]])('쓰러지고 %dms 뒤에는 %s', (ms, ok) => {
    const s = fallen();
    expect(lift(s, T0 + ms).length > 0).toBe(ok);
  });
  it('쓰러진 사람은 남을 살리지 못한다', () => {
    const s = fallen();
    fell(s.room, s.p[0]!, T0);
    expect([lift(s), s.p[1]!.alive]).toEqual([[], false]);
  });
  it('전차에 탄 사람은 내려야 살릴 수 있다', () => {
    const s = fallen(2);
    mount(s, 0, park(s.room.tanks![0]!, 12, -2), T0 + 100);
    place(s.p[1]!, { x: 12, z: 0.5 }, T0);
    s.p[1]!.alive = false;
    expect(lift(s)).toEqual([]);
    s.say(0, { t: 'board', tank: null }, T0 + 1100);
    place(s.p[0]!, { x: 12, z: 2 }, T0 + 1100);
    expect(lift(s, T0 + 1200)).toHaveLength(1);
  });
  it('서 있는 사람과 나 자신과 없는 사람과 병사에게는 아무 일도 없다', () => {
    const s = fallen();
    expect([2, 0].map((i) => lift(s, T0 + 1000, 0, i))).toEqual([[], []]);
    for (const to of ['none', 'b0-1', '']) expect(s.say(0, { t: 'revive', to }, T0 + 1000)).toEqual([]);
    expect(s.room.coopRevives).toBe(0);
  });
  it('다른 팀으로 적힌 사람은 살리지 못한다', () => {
    const s = fallen();
    s.p[1]!.team = 1;
    expect(lift(s)).toEqual([]);
  });
  it('두 번 눌러도 한 번만 살린다', () => {
    const s = fallen();
    lift(s);
    expect([lift(s, T0 + 1100), s.room.coopRevives]).toEqual([[], 1]);
  });
  it('판이 돌지 않으면 듣지 않는다', () => {
    const s = fallen();
    s.room.phase = 'ended';
    expect(lift(s)).toEqual([]);
  });
  it('총과 탄약과 로켓은 쓰러지기 전 그대로다', () => {
    const s = fallen();
    Object.assign(s.p[1]!, { rockets: 1 });
    s.p[1]!.kit!.mags[0] = 7;
    lift(s);
    expect([s.p[1]!.rockets, s.p[1]!.kit!.mags[0]]).toEqual([1, 7]);
  });
  it('일어난 사람은 바로 걷고 쏜다', () => {
    const s = fallen();
    lift(s);
    const foe = Object.assign(s.room.bots![0]!, { x: 4, z: 2, y: 0 });
    s.say(1, { t: 'state', x: 12.3, y: 0, z: 2, yaw: 0, pitch: 0 }, T0 + 1100);
    expect(s.p[1]!.x).toBeCloseTo(12.3, 5);
    expect(msgs(s.say(1, { t: 'strike', ...aimOf(s.p[1]!, foe), hits: [[foe.id, 0, 1]] }, T0 + 1300), 'hit')).toHaveLength(1);
  });
  it('다시 쓰러지면 유예도 새로 15초다', () => {
    const s = fallen();
    lift(s, T0 + 14_000);
    fell(s.room, s.p[1]!, T0 + 16_000);
    expect(s.p[1]!.deaths).toBe(2);
    expect(lift(s, T0 + 30_000)).toHaveLength(1);
    expect(s.room.coopRevives).toBe(2);
  });
  it('그 자리에 전차가 서 있으면 옆으로 비켜 일어난다', () => {
    const s = fallen(1);
    park(s.room.tanks![0]!, 12, 2.4);
    const [out] = msgs(lift(s), 'revived');
    expect(s.p[1]!.alive).toBe(true);
    expect(Math.abs(s.p[1]!.z - 2.4)).toBeGreaterThan(1.5);
    expect([out!.x, out!.z]).toEqual([Math.round(s.p[1]!.x * 100) / 100, Math.round(s.p[1]!.z * 100) / 100]);
  });
  it('지붕에서 쓰러진 사람은 지붕에서 일어난다', () => {
    const s = sortie('town', 2);
    for (const [i, x] of [[0, -14], [1, -15.5]] as const) place(s.p[i]!, { x, z: -14, y: 3.3 }, T0);
    fell(s.room, s.p[1]!, T0);
    lift(s);
    expect(s.p[1]).toMatchObject({ alive: true, y: 3.3 });
  });
  it.each(CO3)('%s의 단계가 넘어가도 쓰러진 사람은 그대로 살릴 수 있다', (id) => {
    const s = sortie(id, 2);
    place(s.p[1]!, COOPS[id].stages[0].zone, T0);
    fell(s.room, s.p[1]!, T0);
    const { now } = clear(s, T0);
    expect([s.room.stage, s.p[1]!.alive]).toEqual([1, false]);
    place(s.p[0]!, { x: s.p[1]!.x + 1, z: s.p[1]!.z }, now);
    expect(lift(s, now)).toHaveLength(1);
  });
});

describe('유예와 탈락', () => {
  it('스냅샷이 살릴 수 있는 사람과 탈락한 사람의 차례를 알린다', () => {
    const s = fallen(2, 4);
    fell(s.room, s.p[3]!, T0 + 5000);
    expect(obj(s, T0 + 6000)).toMatchObject({ revive: [1, 3], gone: [] });
    expect(obj(s, T0 + 14_999)).toMatchObject({ revive: [1, 3], gone: [] });
    expect(obj(s, T0 + 15_000)).toMatchObject({ revive: [3], gone: [1] });
    expect(obj(s, T0 + 20_000)).toMatchObject({ revive: [], gone: [1, 3] });
  });
  it('탈락한 사람은 그 판에서 다시 나오지 않는다', () => {
    const s = fallen();
    pass(s.room, T0, 16_000);
    place(s.p[0]!, { x: 12, z: 1 }, T0 + 16_000);
    expect([lift(s, T0 + 16_000), s.p[1]!.alive, s.room.phase]).toEqual([[], false, 'playing']);
  });
  it('탈락해도 방에는 남고, 다음 판에서는 다시 선다', () => {
    const s = fallen();
    pass(s.room, T0, 16_000);
    s.room.phase = 'ended';
    s.say(1, { t: 'again' }, T0 + 17_000);
    startRound(s.room, T0 + 18_000);
    expect(s.p[1]).toMatchObject({ alive: true, hp: 100, deaths: 0, revives: 0, rockets: 2 });
    expect(obj(s, T0 + 18_000)).toMatchObject({ revive: [], gone: [] });
  });
  it('한 사람이라도 서 있으면 이어 간다', () => {
    const s = fallen(2, 4);
    fell(s.room, s.p[2]!, T0);
    fell(s.room, s.p[3]!, T0);
    expect(msgs(pass(s.room, T0, 20_000), 'end')).toEqual([]);
  });
  it('살릴 수 있는 사람이 남았어도 서 있는 사람이 없으면 진다', () => {
    const s = fallen(2, 2);
    fell(s.room, s.p[0]!, T0 + 100);
    const out = pass(s.room, T0 + 100, 100);
    expect(msgs(out, 'end')).toEqual([expect.objectContaining({ winner: 1 })]);
    expect(lift(s, T0 + 300)).toEqual([]);
  });
  it('혼자 하는 판은 쓰러지는 대로 끝난다', () => {
    const s = sortie('town', 1);
    fell(s.room, s.p[0]!, T0);
    expect(msgs(pass(s.room, T0, 100), 'end')[0]!.winner).toBe(1);
  });
  it('끊긴 사람도 곁에 가면 살릴 수 있다', () => {
    const s = fallen();
    disconnect(s.room, s.p[1]!.id, T0 + 200);
    expect(lift(s)).toHaveLength(1);
  });
  it('판에 새로 들어온 사람은 시작 자리에 서고 팀을 이어 준다', () => {
    const s = fallen(2, 2);
    const late = addPlayer(s.room, T0 + 500, '늦은이', 'zz')!;
    expect(late).toMatchObject({ alive: true, team: 0, slot: 2 });
    fell(s.room, s.p[0]!, T0 + 600);
    expect(msgs(pass(s.room, T0 + 600, 300), 'end')).toEqual([]);
  });
});
