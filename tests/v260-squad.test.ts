import { describe, expect, it } from 'vitest';
import { mulberry32 } from '../src/core/math';
import { PHYS } from '../src/core/physics';
import { topAt } from '../src/core/solids';
import { buried } from '../src/mp/maps2';
import { ATTACK, GUARD, OPS, type OpId } from '../src/mp/ops';
import type { ServerMsg } from '../src/mp/protocol';
import { applyHit, buildSnap, RULES, startRound, tickRound, type Out, type Room } from '../src/mp/roomcore';
import { aimSpot, BOT, botName, cellOf, chestOf, firstOrders, isBot, isOrder, makeBots, navOf, ORDER_NAME, ORDERS, pickMark, postOf, standAt, wayTo, type Order } from '../src/mp/squad';
import { aimOf, duel, msgs, place, seat, T0, type Seat } from './v250-room';
import { EASTWARD, front, gapOf, lone, mount, OPS3, park, run } from './v260-room';

const squad = (room: Room, team: number) => room.bots!.filter((b) => b.team === team);
/** 팀 병사들의 가운데 */
const mean = (room: Room, team: number): { x: number; z: number } => {
  const up = squad(room, team).filter((b) => b.alive);
  return { x: up.reduce((n, b) => n + b.x, 0) / up.length, z: up.reduce((n, b) => n + b.z, 0) / up.length };
};
/** 싸우지 않고 걷기만 하게, 한쪽 분대만 남긴다 */
const march = (op: OpId, team: 0 | 1, order: Order, ms: number, prep: (s: Seat) => void = () => {}) => {
  const s = front(op);
  s.room.bots = squad(s.room, team);
  for (const t of s.room.tanks!) t.auto = false;
  for (const p of s.p) if (p.team !== team) Object.assign(p, { alive: false, hp: 0, downAt: Infinity });
  prep(s);
  s.say(team, { t: 'order', order }, T0);
  const from = mean(s.room, team);
  const out = run(s.room, T0, ms);
  return { s, from, to: mean(s.room, team), out };
};

describe('병사의 수치', () => {
  it.each([['count', 5], ['hp', 100], ['sight', 28], ['range', 40], ['dropY', 40]] as const)('%s는 %d이다', (k, v) => expect(BOT[k]).toBe(v));
  it('0.6~1초마다 쏘고 한 발은 8~14다', () => expect([BOT.gapMs, BOT.dmg]).toEqual([[600, 1000], [8, 14]]));
  it('낙하산은 초속 1.5~2.5m다', () => {
    expect(BOT.fall[0]).toBeGreaterThanOrEqual(1.5);
    expect(BOT.fall[1]).toBeLessThanOrEqual(2.5);
  });
});

describe('나오는 병사', () => {
  it.each(OPS3)('%s: 팀마다 다섯이고 id가 겹치지 않는다', (op) => {
    const { room } = front(op);
    expect([squad(room, 0).length, squad(room, 1).length]).toEqual([5, 5]);
    expect(new Set([...room.bots!, ...room.players].map((b) => b.id)).size).toBe(12);
    expect(room.bots!.every((b) => isBot(b.id))).toBe(true);
  });
  it.each(OPS3)('%s: 흩어져 서고 벽에 묻히지 않는다', (op) => {
    const { room } = front(op);
    for (const a of room.bots!) {
      if (a.state !== 'drop') expect(buried(OPS[op].field.solids.filter((s) => s.prop !== 'ridge'), a.x, a.y, a.z), a.id).toBe(false);
      for (const b of room.bots!) if (a !== b && a.team === b.team) expect(gapOf(a, b), `${a.id} ${b.id}`).toBeGreaterThan(0.8);
    }
  });
  it.each(OPS3)('%s: 모든 병사가 거점까지 걸어갈 수 있다', (op) => {
    const nav = navOf(op);
    const way = wayTo(nav, standAt(nav, OPS[op], OPS[op].zone.x + 2.6, OPS[op].zone.z));
    for (const b of front(op).room.bots!) expect(way[cellOf(nav, b.x, b.z)], b.id).toBeLessThan(200);
  });
  it('이름은 팀의 이름표와 번호다', () => expect([botName('b0-1'), botName('b1-5')]).toEqual(['참호-1', '화살-5']));
  it('사람의 id는 병사로 보이지 않는다', () => {
    for (const id of ['abcd1234', 'b0', 'b2-1', 'b0-12', 't0']) expect(isBot(id), id).toBe(false);
  });
  it('맵만 고른 방에는 병사가 없다', () => {
    const { room } = duel('yard');
    run(room, T0, 2000);
    expect(['bots', 'orders', 'seed', 'ticks'].filter((k) => k in room)).toEqual([]);
  });
});

describe('명령', () => {
  it('말할 수 있는 명령은 셋이다', () => {
    expect(ORDERS.map((o) => ORDER_NAME[o])).toEqual(['돌격', '방어', '집결']);
    expect([isOrder('hold'), isOrder('run'), isOrder(1)]).toEqual([true, false, false]);
  });
  it('처음에는 지키는 쪽이 방어, 치는 쪽이 돌격이다', () => {
    expect(firstOrders(OPS.beach)).toEqual(['hold', 'assault']);
    expect(front('beach').room.orders).toEqual(['hold', 'assault']);
  });
  it('내린 명령은 모두에게 알리고 우리 분대만 바꾼다', () => {
    const s = front('beach');
    expect(s.say(0, { t: 'order', order: 'follow' }, T0)).toEqual([{ to: 'all', msg: { t: 'order', team: 0, by: s.p[0]!.id, order: 'follow' } }]);
    expect(s.room.orders).toEqual(['follow', 'assault']);
  });
  it('같은 사람이 같은 명령을 되풀이하면 조용하다', () => {
    const s = front('beach');
    s.say(0, { t: 'order', order: 'follow' }, T0);
    expect(s.say(0, { t: 'order', order: 'follow' }, T0)).toEqual([]);
  });
  it('같은 팀의 다른 사람이 명령을 이어받는다', () => {
    const s = front('beach', 4);
    s.say(0, { t: 'order', order: 'follow' }, T0);
    s.say(2, { t: 'order', order: 'follow' }, T0);
    expect(s.room.leads![0]).toBe(s.p[2]!.id);
  });
  it('명령자가 떠나면 처음 명령으로 돌아간다', () => {
    const s = front('beach', 4);
    s.say(0, { t: 'order', order: 'follow' }, T0);
    s.say(0, { t: 'leave' }, T0);
    run(s.room, T0, 200);
    expect([s.room.orders![0], s.room.leads![0]]).toEqual(['hold', null]);
  });
  it('판이 돌지 않거나 맵만 고른 방이면 듣지 않는다', () => {
    const lobby = seat(2, null);
    lobby.say(0, { t: 'op', op: 'beach' }, T0);
    expect(lobby.say(0, { t: 'order', order: 'follow' }, T0)).toEqual([]);
    expect(duel('yard').say(0, { t: 'order', order: 'follow' }, T0)).toEqual([]);
  });
  it('스냅샷이 명령과 내린 사람을 알린다', () => {
    const s = front('beach');
    s.say(1, { t: 'order', order: 'follow' }, T0);
    expect(buildSnap(s.room, T0).obj).toMatchObject({ orders: [1, 2], by: [-1, 1] });
  });
});

describe('명령대로 움직인다', () => {
  it('돌격하면 치는 쪽이 거점으로 다가간다', () => {
    const { from, to } = march('beach', ATTACK, 'assault', 6000);
    expect(gapOf(to, OPS.beach.zone)).toBeLessThan(gapOf(from, OPS.beach.zone) - 8);
  });
  it.each(OPS3)('%s: 지키는 쪽도 돌격하면 적의 출발선으로 나아간다', (op) => {
    const { from, to } = march(op, GUARD, 'assault', 7000);
    expect(to.x).toBeGreaterThan(from.x + 12);
  });
  it.each(OPS3)('%s: 방어하면 거점 반경 7m 안에 모여 선다', (op) => {
    const { s } = march(op, GUARD, 'hold', 12_000);
    for (const b of s.room.bots!) expect(gapOf(b, OPS[op].zone), b.id).toBeLessThan(7.5);
  });
  it.each(OPS3)('%s: 집결하면 명령자의 3~7m 뒤에 선다', (op) => {
    const { s } = march(op, GUARD, 'follow', 12_000, (q) => void Object.assign(q.p[0]!, { x: -16, z: 9, yaw: EASTWARD }));
    const lead = s.p[0]!;
    for (const b of s.room.bots!) {
      expect(gapOf(b, lead), b.id).toBeLessThan(8);
      expect(b.x, b.id).toBeLessThan(lead.x + 0.5);
    }
  });
  it('집결한 분대는 명령자가 옮기면 따라온다', () => {
    const { s } = march('beach', GUARD, 'follow', 6000);
    Object.assign(s.p[0]!, { x: 8, z: 0, yaw: EASTWARD });
    run(s.room, T0 + 6000, 12_000);
    expect(gapOf(mean(s.room, 0), s.p[0]!)).toBeLessThan(7);
  });
  it('같은 씨앗에서 명령 셋의 자리가 서로 다르다', () => {
    const at = (o: Order) => march('beach', ATTACK, o, 8000, (s) => void Object.assign(s.p[1]!, { x: 24, z: 20 })).to;
    const [assault, hold, follow] = [at('assault'), at('hold'), at('follow')];
    expect(gapOf(hold, OPS.beach.base)).toBeLessThan(4);
    expect(gapOf(assault, hold)).toBeGreaterThan(8);
    expect(gapOf(follow, { x: 24, z: 20 })).toBeLessThan(8);
  });
  it('돌격 중에 방어를 받으면 거점으로 돌아온다', () => {
    const { s, to } = march('beach', GUARD, 'assault', 8000);
    expect(gapOf(to, OPS.beach.zone)).toBeGreaterThan(8);
    s.say(0, { t: 'order', order: 'hold' }, T0 + 8000);
    run(s.room, T0 + 8000, 12_000);
    expect(gapOf(mean(s.room, 0), OPS.beach.zone)).toBeLessThan(4);
  });
  it('먼저 쏘는 상대도 명령에 따라 달라진다', () => {
    const s = front('beach');
    const b = lone(s, 'b0-1', 0, 0);
    const marks = [{ id: '나', team: 1 as const, x: 5, y: 0, z: 0 }, { id: '거점', team: 1 as const, x: -12, y: 0, z: 1 }, { id: '명령자', team: 1 as const, x: 12, y: 0, z: 2 }];
    const pick = (o: Order): string | undefined => pickMark('beach', b, o, { x: 12, z: 0, yaw: 0 }, marks, () => false)?.id;
    expect([pick('assault'), pick('hold'), pick('follow')]).toEqual(['나', '거점', '명령자']);
  });
  it('탱크저지의 돌격 분대는 남은 공격 전차의 곁을 지킨다', () => {
    const s = front('at');
    const b = s.room.bots!.find((q) => q.id === 'b1-1')!;
    const tank = { x: 27, z: -8 };
    expect(gapOf(aimSpot('at', b, 'assault', null, tank), tank)).toBeCloseTo(4.5, 5);
    expect(gapOf(aimSpot('at', b, 'assault', null), tank)).toBeGreaterThan(8);
  });
  it('전차가 나아가면 호위도 함께 나아간다', () => {
    const { s } = march('at', ATTACK, 'assault', 30_000, (q) => q.room.tanks!.forEach((t) => (t.auto = t.team === ATTACK)));
    const lead = s.room.tanks![1]!;
    expect(lead.x).toBeLessThan(18);
    for (const b of s.room.bots!) expect(Math.min(...s.room.tanks!.slice(1).map((t) => gapOf(t, b))), b.id).toBeLessThan(8);
  });
  it('지키는 자리는 편마다 다르다', () => expect([postOf(OPS.at, GUARD), postOf(OPS.at, ATTACK)]).toEqual([OPS.at.zone, OPS.at.base]));
});

describe('걷기', () => {
  it.each(OPS3)('%s: 30초를 싸우는 동안 벽에 끼거나 밖으로 나가지 않는다', (op) => {
    const s = front(op);
    const { half, solids } = OPS[op].field;
    const walls = solids.filter((w) => w.prop !== 'ridge');
    run(s.room, T0, 30_000, () => {
      for (const b of s.room.bots!) {
        if (!b.alive || b.state === 'drop') continue;
        if (Math.max(Math.abs(b.x), Math.abs(b.z)) > half) throw new Error(`${b.id} 밖 ${b.x},${b.z}`);
        // 몸 가운데가 벽 속이면 낀 것이다. 발 높이의 단은 밟고 선 것이다.
        const w = walls.find((q) => b.x > q.x0 && b.x < q.x1 && b.z > q.z0 && b.z < q.z1 && q.y0 < b.y + PHYS.height && topAt(q, b.x, b.z) > b.y + 0.9);
        if (w) throw new Error(`${b.id} ${w.prop} ${b.x},${b.z}`);
      }
    });
    expect(s.room.ticks).toBe(300);
  });
  it('한 틱에 제 걸음보다 멀리 가지 않는다', () => {
    const s = front('at');
    let last = new Map(s.room.bots!.map((b) => [b.id, { x: b.x, z: b.z, alive: true }]));
    run(s.room, T0, 20_000, () => {
      for (const b of s.room.bots!) {
        const was = last.get(b.id)!;
        // 밀려난 몫까지 쳐준다
        if (b.alive && was.alive) expect(gapOf(b, was)).toBeLessThan(BOT.speed * 0.1 + 0.9);
      }
      last = new Map(s.room.bots!.map((b) => [b.id, { x: b.x, z: b.z, alive: b.alive }]));
    });
  });
  it.each(OPS3)('%s: 세워 둔 전차에 막히지 않고 돌아간다', (op) => {
    // 전차의 둘레 여러 곳에서 반대편의 명령자에게 모이게 한다
    for (const [dx, dz] of [[3, -2.3], [-3, -2.3], [0, -2.3], [3.4, 0], [2.5, 2.3]] as const) {
      const s = front(op);
      for (const t of s.room.tanks!) t.auto = false;
      const t = s.room.tanks![0]!;
      for (const p of s.p) Object.assign(p, p.team ? { alive: false, downAt: Infinity } : { x: t.x + 9, z: t.z - dz * 2, yaw: EASTWARD });
      const b = lone(s, 'b0-1', t.x + dx, t.z + dz);
      s.say(0, { t: 'order', order: 'follow' }, T0);
      run(s.room, T0, 9000);
      const spot = aimSpot(op, b, 'follow', s.p[0]!);
      expect(gapOf(b, spot), `${dx},${dz} → ${b.x.toFixed(1)},${b.z.toFixed(1)}`).toBeLessThan(3.5);
    }
  });
  it('전차와 겹쳐 서지 않는다', () => {
    const s = front('beach');
    const b = lone(s, 'b0-1', -10, 0);
    park(s.room.tanks![0]!, -10, 0.5);
    s.room.tanks![1]!.auto = false;
    run(s.room, T0, 1500);
    expect(Math.abs(b.z - 0.5) > 1.5 || Math.abs(b.x + 10) > 2.6).toBe(true);
  });
});

describe('싸우기', () => {
  /** b0-1 하나와 1번 사람이 마주 선다 */
  const face = (d = 10) => {
    const s = front('beach');
    for (const t of s.room.tanks!) t.auto = false;
    const b = lone(s, 'b0-1', -8, 0);
    place(s.p[1]!, { x: -8 + d, z: 0 }, T0);
    place(s.p[0]!, { x: -30, z: 28 }, T0);
    return { s, b };
  };
  it('보이는 적에게 멈춰 쏜다', () => {
    const { s, b } = face();
    const out = run(s.room, T0, 10_000);
    const shots = msgs(out, 'shot');
    expect(shots.length).toBeGreaterThanOrEqual(7);
    expect(shots.length).toBeLessThanOrEqual(16);
    expect(shots.every((m) => m.id === b.id && m.w === 'rifle')).toBe(true);
  });
  it('맞으면 기존 hit이 병사의 이름으로 오고 피해는 8~14다', () => {
    const { s } = face();
    const hits = msgs(run(s.room, T0, 10_000), 'hit');
    expect(hits.length).toBeGreaterThan(0);
    for (const h of hits) {
      expect([h.by, h.to, h.w]).toEqual(['b0-1', s.p[1]!.id, 'rifle']);
      expect(h.dmg).toBeGreaterThanOrEqual(8);
      expect(h.dmg).toBeLessThanOrEqual(14);
    }
  });
  it('사람을 쓰러뜨리면 기존 down이 오고 팀이 점수를 얻는다', () => {
    const { s } = face();
    s.p[1]!.hp = 1;
    const downs = msgs(run(s.room, T0, 8000), 'down');
    expect(downs[0]).toMatchObject({ id: s.p[1]!.id, by: 'b0-1' });
    expect(s.room.scores[0]).toBeGreaterThan(0);
  });
  it('28m 밖의 적은 알아보지 못한다', () => {
    const { s } = face(29);
    place(s.p[1]!, { x: 20.5, z: 0 }, T0);
    s.say(0, { t: 'order', order: 'hold' }, T0);
    expect(msgs(run(s.room, T0, 1000), 'shot')).toEqual([]);
  });
  it('벽 너머의 적에게는 쏘지 않는다', () => {
    const { s } = face();
    const b = lone(s, 'b0-1', -7, 7);
    expect(pickMark('beach', b, 'assault', null, [{ id: 'x', team: 1, x: -7, y: 0, z: 18 }], () => false)).toBe(null);
    expect(pickMark('beach', b, 'assault', null, [{ id: 'x', team: 1, x: 2, y: 0, z: 7 }], () => false)?.id).toBe('x');
  });
  it('우리 편은 쏘지 않는다', () => {
    const { s, b } = face();
    expect(pickMark('beach', b, 'hold', null, [{ id: 'x', team: 0, x: -4, y: 0, z: 0 }], () => false)).toBe(null);
    place(s.p[1]!, { x: 28, z: 28 }, T0);
    place(s.p[0]!, { x: -4, z: 0 }, T0);
    run(s.room, T0, 5000);
    expect(s.p[0]!.hp).toBe(100);
  });
  it('전차에 탄 사람은 겨누지 않는다', () => {
    const { s } = face();
    mount(s, 1, park(s.room.tanks![1]!, 2, 0));
    expect(msgs(run(s.room, T0, 4000), 'shot')).toEqual([]);
  });
  it('병사끼리도 싸운다', () => {
    const s = front('beach');
    for (const t of s.room.tanks!) t.auto = false;
    const out = run(s.room, T0, 60_000);
    const downs = msgs(out, 'botdown');
    expect(downs.some((m) => m.id.startsWith('b0') && isBot(m.by))).toBe(true);
    expect(downs.some((m) => m.id.startsWith('b1') && isBot(m.by))).toBe(true);
  });
});

describe('맞기', () => {
  /** 0번 사람이 b1-1을 마주 본다 */
  const aimed = (d = 8) => {
    const s = front('beach');
    for (const t of s.room.tanks!) t.auto = false;
    const b = lone(s, 'b1-1', -4 + d, 0);
    place(s.p[0]!, { x: -4, z: 0 }, T0);
    return { s, b, shoot: (now: number, head = 0, body = 1, tilt = 0) => s.say(0, { t: 'strike', ...aimOf(s.p[0]!, { ...b, z: b.z + tilt }), hits: [[b.id, head, body]] }, now) };
  };
  it('소총 한 발은 사람에게처럼 깎이고 맞힌 표시가 온다', () => {
    const { s, b, shoot } = aimed();
    const [h] = msgs(shoot(T0 + 50), 'hit');
    expect(h).toMatchObject({ by: s.p[0]!.id, to: b.id, w: 'rifle', hp: b.hp });
    expect(b.hp).toBe(100 - h!.dmg);
  });
  it('머리는 더 아프다', () => {
    const [a, c] = [aimed(), aimed()];
    a.shoot(T0 + 50, 1, 0);
    c.shoot(T0 + 50, 0, 1);
    expect(a.b.hp).toBeLessThan(c.b.hp);
  });
  it('빗나간 선으로는 맞지 않는다', () => {
    const { b, shoot } = aimed();
    expect(msgs(shoot(T0 + 50, 0, 1, 4), 'hit')).toEqual([]);
    expect(b.hp).toBe(100);
  });
  it('우리 병사는 맞지 않는다', () => {
    const { s, b, shoot } = aimed();
    b.team = 0;
    b.id = 'b0-1';
    expect(msgs(shoot(T0 + 50), 'hit')).toEqual([]);
    expect([b.hp, s.room.scores]).toEqual([100, [0, 0]]);
  });
  it('벽 너머로는 맞지 않는다', () => {
    const { s, b } = aimed();
    Object.assign(b, { x: -7, z: 7 });
    place(s.p[0]!, { x: -7, z: 18 }, T0);
    expect(msgs(s.say(0, { t: 'strike', ...aimOf(s.p[0]!, b), hits: [[b.id, 0, 1]] }, T0 + 50), 'hit')).toEqual([]);
  });
  it('쓰러뜨리면 botdown이 오고 점수와 처치가 오른다', () => {
    const { s, b, shoot } = aimed();
    b.hp = 1;
    const out = shoot(T0 + 50);
    expect(msgs(out, 'botdown')).toEqual([{ t: 'botdown', id: b.id, by: s.p[0]!.id, w: 'rifle' }]);
    expect([s.p[0]!.kills, s.room.scores, b.alive, b.state]).toEqual([1, [1, 0], false, 'down']);
  });
  it('수류탄에도 다친다', () => {
    const { s, b } = aimed(7);
    s.say(0, { t: 'throw', ...aimOf(s.p[0]!, b) }, T0 + 50);
    Object.assign(s.room.nades![0]!, { x: b.x, y: 0.3, z: b.z + 0.5 });
    const out = run(s.room, T0, 3000);
    expect(msgs(out, 'hit').some((h) => h.to === b.id && h.w === 'nade')).toBe(true);
  });
  it('쓰러진 병사는 6~8초 뒤 제 쪽에서 다시 나온다', () => {
    const s = front('beach');
    for (const t of s.room.tanks!) t.auto = false;
    for (const p of s.p) Object.assign(p, { alive: false, downAt: Infinity });
    s.room.bots = squad(s.room, 1);
    for (const b of s.room.bots) Object.assign(b, { alive: false, hp: 0, downAt: T0, state: 'down', x: 0, z: 0 });
    const back: number[] = [];
    run(s.room, T0, 9000, (now) => void (back.length < 5 && s.room.bots!.filter((b) => b.alive).length > back.length && back.push(...Array.from({ length: s.room.bots!.filter((b) => b.alive).length - back.length }, () => now - T0 - 100))));
    expect(back).toHaveLength(5);
    expect(Math.min(...back)).toBeGreaterThanOrEqual(6000);
    expect(Math.max(...back)).toBeLessThanOrEqual(8000);
    expect(s.room.bots.every((b) => b.hp > 0 && b.x > 0)).toBe(true);
  });
  it('옛 hit 말로는 병사를 맞히지 못한다', () => {
    const { s, b } = aimed();
    expect(applyHit(s.room, s.p[0]!.id, b.id, 34, T0 + 50)).toEqual([]);
    expect(b.hp).toBe(100);
  });
  it('병사의 몸은 사람과 같은 크기다', () => expect([BOT.height, chestOf({ x: 0, y: 1, z: 0 }).y]).toEqual([PHYS.height, 1 + PHYS.height * 0.7]));
});

describe('낙하산', () => {
  it('공격 분대는 40m에서 뛰어내려 15~25초쯤 내려온다', () => {
    const s = front('air');
    const jump = squad(s.room, 1);
    expect(jump.map((b) => [b.y, b.state])).toEqual(jump.map(() => [40, 'drop']));
    run(s.room, T0, 15_000);
    expect(jump.every((b) => b.state === 'drop' && b.y > 0)).toBe(true);
    run(s.room, T0 + 15_000, 10_000);
    expect(jump.every((b) => b.state !== 'drop')).toBe(true);
  });
  it('내려오는 동안에는 쏘지 않지만 맞기는 한다', () => {
    const s = front('air');
    for (const t of s.room.tanks!) t.auto = false;
    const b = lone(s, 'b1-1', 13, 0, 10);
    Object.assign(b, { state: 'drop' });
    place(s.p[0]!, { x: 2, z: 0 }, T0);
    expect(msgs(s.say(0, { t: 'strike', ...aimOf(s.p[0]!, b), hits: [[b.id, 0, 1]] }, T0 + 50), 'hit')).toHaveLength(1);
    expect(msgs(run(s.room, T0, 1000), 'shot')).toEqual([]);
  });
  it('내려오는 병사는 스냅샷에 2로 적힌다', () => {
    const snap = buildSnap(front('air').room, T0);
    expect(snap.bots!.map((b) => b[5])).toEqual([1, 1, 1, 1, 1, 2, 2, 2, 2, 2]);
    expect(snap.bots![5]![6]).toBe(40);
  });
  it('바다와 땅으로 오는 전장에는 낙하산이 없다', () => {
    for (const op of ['beach', 'at'] as const) expect(front(op).room.bots!.some((b) => b.state === 'drop')).toBe(false);
  });
});

describe('결정론과 무게', () => {
  const play = (op: OpId, n = 2): { room: Room; out: Out[]; each: number[] } => {
    const s = front(op, n);
    const each: number[] = [];
    const out: Out[] = [];
    for (let i = 1; i <= 400 && s.room.phase === 'playing'; i++) {
      if (i === 50) s.say(0, { t: 'order', order: 'assault' }, T0 + i * 100 - 50);
      for (const p of s.p) p.lastSeen = T0 + i * 100;
      const got = tickRound(s.room, T0 + i * 100);
      each.push(got.length);
      out.push(...got);
    }
    return { room: s.room, out, each };
  };
  it.each(OPS3)('%s: 같은 씨앗과 같은 입력이면 40초 뒤가 똑같다', (op) => {
    const strip = (r: Room) => JSON.stringify({ bots: r.bots, tanks: r.tanks, hold: r.hold, scores: r.scores });
    const [a, b] = [play(op), play(op)];
    expect(strip(a.room)).toBe(strip(b.room));
    expect(a.each).toEqual(b.each);
  });
  it('씨앗은 판마다 1에서 다시 시작한다', () => {
    const { room } = front('beach');
    run(room, T0, 1000);
    expect([room.seed, room.ticks]).toEqual([1, 10]);
    startRound(room, T0 + 2000);
    expect([room.seed, room.ticks]).toEqual([1, 0]);
  });
  it('도중에 저장했다 읽어도 같은 판이 이어진다', () => {
    const a = front('at').room;
    run(a, T0, 9000);
    const b = JSON.parse(JSON.stringify(a)) as Room;
    run(a, T0 + 9000, 9000);
    run(b, T0 + 9000, 9000);
    expect(JSON.stringify(b)).toBe(JSON.stringify(a));
  });
  it.each(OPS3)('%s: 한 틱의 소식은 평균 3개, 많아도 20개를 넘지 않는다', (op) => {
    const { each } = play(op, 4);
    expect(each.reduce((n, v) => n + v, 0) / each.length).toBeLessThan(3);
    expect(Math.max(...each)).toBeLessThanOrEqual(20);
  });
  it.each(OPS3)('%s: 한 틱은 평균 2ms 안에 끝난다', (op) => {
    const s = front(op, 4);
    run(s.room, T0, 3000);
    const from = performance.now();
    run(s.room, T0 + 3000, 10_000);
    expect((performance.now() - from) / 100).toBeLessThan(2);
  });
  it('네 사람이 있어도 스냅샷은 1KB가 안 된다', () => {
    for (const op of OPS3) expect(JSON.stringify(buildSnap(play(op, 4).room, T0)).length, op).toBeLessThan(1000);
  });
  it('방은 저장 한도(128KB)보다 훨씬 작다', () => expect(JSON.stringify(play('at', 4).room).length).toBeLessThan(12_000));
  it('병사를 만드는 난수는 넘겨받은 것만 쓴다', () => {
    const mk = () => makeBots('beach', T0, mulberry32(3));
    expect(mk()).toEqual(mk());
  });
  it('시계가 오래 멈췄다 돌아도 한꺼번에 날아가지 않는다', () => {
    const s = front('beach');
    const was = s.room.bots!.map((b) => ({ x: b.x, z: b.z }));
    for (const p of s.p) p.lastSeen = T0 + 20_000;
    tickRound(s.room, T0 + 20_000);
    s.room.bots!.forEach((b, i) => expect(gapOf(b, was[i]!)).toBeLessThan(BOT.speed * 0.25 + 1));
  });
  it('병사가 있어도 사람의 재등장 규칙은 그대로다', () => {
    const s = front('beach');
    Object.assign(s.p[0]!, { alive: false, hp: 0, downAt: T0 });
    const back = msgs(run(s.room, T0, RULES.respawnMs + 100), 'respawn' as ServerMsg['t'] & 'respawn');
    expect(back.map((m) => m.id)).toEqual([s.p[0]!.id]);
  });
  it('연사하는 사람의 명중은 서버가 병사마다 다시 본다', () => {
    const s = front('beach');
    for (const t of s.room.tanks!) t.auto = false;
    const b = lone(s, 'b1-1', 4, 0);
    place(s.p[0]!, { x: -4, z: 0 }, T0);
    b.hp = 1000;
    const shots = Array.from({ length: 12 }, (_, i) => msgs(s.say(0, { t: 'strike', ...aimOf(s.p[0]!, b), hits: [[b.id, 0, 1]] }, T0 + 50 + i), 'hit').length);
    expect(shots[0]).toBe(1);
    expect(shots.reduce((n, v) => n + v, 0)).toBeLessThanOrEqual(3);
  });
});
