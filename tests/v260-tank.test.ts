import { describe, expect, it } from 'vitest';
import { groundUnder } from '../src/core/physics';
import { OPS } from '../src/mp/ops';
import { applyMessage, buildSnap, endRound, removePlayer, RULES, startRound } from '../src/mp/roomcore';
import { fits, floorAt, hullGap, makeTank, rayTank, SHELL_BLAST, shoved, TANK } from '../src/mp/tank';
import { aimOf, msgs, place, strike, T0 } from './v250-room';
import { EASTWARD, front, gapOf, lay, mount, OPS3, park, quiet, run, sight, turned, WESTWARD } from './v260-room';

describe('전차의 수치', () => {
  it.each([['hp', 420], ['fwd', 6.2], ['back', 2.8], ['turn', 1], ['turret', 1.4], ['gapMs', 4500], ['shell', 160], ['body', 130], ['board', 3.2], ['out', 2], ['respawnMs', 15000]] as const)('%s는 %d다', (k, v) => expect(TANK[k]).toBe(v));
  it('포탄은 4.6m 안에서 75까지 나눠 준다', () => expect(SHELL_BLAST).toMatchObject({ radius: 4.6, damage: 75 }));
  it('직격은 전차에 140~180이고 세 발이면 부서진다', () => {
    expect(TANK.shell).toBeGreaterThanOrEqual(140);
    expect(TANK.shell).toBeLessThanOrEqual(180);
    expect(Math.ceil(TANK.hp / TANK.shell)).toBe(3);
  });
});

describe('만들어지는 전차', () => {
  it.each(OPS3)('%s: 팀마다 하나 이상이고 새 전차는 말짱하다', (op) => {
    const { tanks } = front(op).room;
    for (const team of [0, 1]) expect(tanks!.filter((t) => t.team === team).length).toBeGreaterThanOrEqual(1);
    for (const t of tanks!) expect(t).toMatchObject({ hp: TANK.hp, alive: true, rider: null });
  });
  it('탱크저지의 치는 쪽은 두 대다', () => expect(front('at').room.tanks!.filter((t) => t.team === 1)).toHaveLength(2));
  it.each(OPS3)('%s: id는 t0부터 차례다', (op) => expect(front(op).room.tanks!.map((t) => t.id)).toEqual(OPS[op].tanks.map((_, i) => `t${i}`)));
  it.each(OPS3)('%s: 첫 자리는 비어 있고 서로 떨어져 있다', (op) => {
    const { tanks } = front(op).room;
    for (const t of tanks!) expect(fits(OPS[op], t, t, tanks!), t.id).toBe(true);
    for (const a of tanks!) for (const b of tanks!) if (a !== b) expect(gapOf(a, b)).toBeGreaterThan(TANK.halfL * 2);
  });
  it.each(OPS3)('%s: 저장했다 읽어도 같다', (op) => {
    const { room } = front(op);
    expect(JSON.parse(JSON.stringify(room))).toEqual(room);
  });
  it('맵 방에는 전차가 없고 탈 수도 없다', () => {
    const s = front('beach');
    expect('tanks' in s.room).toBe(true);
    endRound(s.room);
    s.room.phase = 'lobby';
    s.say(0, { t: 'op', op: 'none' }, T0);
    startRound(s.room, T0);
    expect('tanks' in s.room).toBe(false);
    expect(s.say(0, { t: 'board', tank: 't0' }, T0)).toEqual([]);
    expect('tank' in s.p[0]!).toBe(false);
  });
});

describe('타기', () => {
  it('곁에 선 우리 전차에 탄다', () => {
    const s = quiet('beach');
    const t = s.room.tanks![0]!;
    const p = mount(s, 0, t);
    expect([t.rider, p.tank]).toEqual([p.id, 't0']);
    expect([p.x, p.z]).toEqual([t.x, t.z]);
  });
  it('타도 무기와 탄약은 그대로다', () => {
    const s = quiet('beach');
    const had = structuredClone(s.p[0]!.kit);
    mount(s, 0, s.room.tanks![0]!);
    expect(s.p[0]!.kit).toEqual(had);
  });
  it('스냅샷이 탄 사람의 번호를 알린다', () => {
    const s = quiet('beach');
    expect(buildSnap(s.room, T0).tanks![0]![7]).toBe(-1);
    mount(s, 0, s.room.tanks![0]!);
    expect(buildSnap(s.room, T0).tanks![0]![7]).toBe(0);
  });
  it.each([[TANK.board - 0.05, true], [TANK.board + 0.05, false]])('%d m 떨어지면 %s', (d, ok) => {
    const s = quiet('beach');
    const t = s.room.tanks![0]!;
    place(s.p[0]!, { x: t.x, z: t.z + d }, T0);
    s.say(0, { t: 'board', tank: 't0' }, T0);
    expect(!!t.rider).toBe(ok);
  });
  it('적의 전차에는 타지 못한다', () => {
    const s = quiet('beach');
    mount(s, 1, s.room.tanks![0]!);
    expect(s.room.tanks![0]!.rider).toBe(null);
    expect('tank' in s.p[1]!).toBe(false);
  });
  it('이미 누가 탄 전차에는 타지 못한다', () => {
    const s = quiet('beach', 4);
    mount(s, 0, s.room.tanks![0]!);
    mount(s, 2, s.room.tanks![0]!);
    expect(s.room.tanks![0]!.rider).toBe(s.p[0]!.id);
    expect('tank' in s.p[2]!).toBe(false);
  });
  it('이미 탄 사람은 다른 전차로 옮겨 타지 못한다', () => {
    const s = quiet('at');
    const [, a, b] = s.room.tanks!;
    park(a!, 29, -5);
    park(b!, 29, -1.5);
    mount(s, 1, a!);
    s.say(1, { t: 'board', tank: 't2' }, T0);
    expect([a!.rider, b!.rider]).toEqual([s.p[1]!.id, null]);
  });
  it('부서진 전차에는 타지 못한다', () => {
    const s = quiet('beach');
    Object.assign(s.room.tanks![0]!, { alive: false, hp: 0, downAt: T0 });
    mount(s, 0, s.room.tanks![0]!);
    expect('tank' in s.p[0]!).toBe(false);
  });
  it('쓰러진 사람은 타지 못한다', () => {
    const s = quiet('beach');
    Object.assign(s.p[0]!, { alive: false, hp: 0 });
    mount(s, 0, s.room.tanks![0]!);
    expect(s.room.tanks![0]!.rider).toBe(null);
  });
  it('판이 돌지 않으면 타지 못한다', () => {
    const s = quiet('beach');
    s.room.phase = 'ended';
    mount(s, 0, s.room.tanks![0]!);
    expect(s.room.tanks![0]!.rider).toBe(null);
  });
  it('없는 전차를 말해도 탈이 없다', () => expect(quiet('beach').say(0, { t: 'board', tank: 't9' }, T0)).toEqual([]));
});

describe('탄 동안', () => {
  it('걸어서 옮긴 자리는 듣지 않고 시점만 받는다', () => {
    const s = quiet('beach');
    const p = mount(s, 0, s.room.tanks![0]!);
    expect(s.say(0, { t: 'state', x: 0, y: 0, z: 0, yaw: 1, pitch: 0.2 } as never, T0 + 100)).toEqual([]);
    expect([p.x, p.yaw, p.pitch]).toEqual([-27, 1, 0.2]);
  });
  it('총과 수류탄과 로켓을 쓰지 못한다', () => {
    const s = quiet('beach');
    const p = mount(s, 0, s.room.tanks![0]!);
    const kit = structuredClone(p.kit);
    for (const m of [strike(p, s.p[1]!), { t: 'throw', ...aimOf(p, s.p[1]!) }, { t: 'rocket', ...aimOf(p, s.p[1]!) }] as const) expect(s.say(0, m, T0 + 50)).toEqual([]);
    expect([p.kit, p.rockets]).toEqual([kit, 2]);
  });
  it('적의 총알은 탄 사람도 전차도 다치게 하지 못한다', () => {
    const s = quiet('beach');
    const t = park(s.room.tanks![0]!, 6, 0);
    const p = mount(s, 0, t);
    place(s.p[1]!, { x: 14, z: 0 }, T0);
    const out = s.say(1, strike(s.p[1]!, p), T0 + 50);
    expect(msgs(out, 'hit')).toEqual([]);
    expect([p.hp, t.hp]).toEqual([100, TANK.hp]);
  });
  it('전차 뒤에 선 사람은 총에 맞지 않는다', () => {
    const s = quiet('beach');
    place(s.p[0]!, { x: 6, z: 0 }, T0);
    place(s.p[1]!, { x: 14, z: 0 }, T0);
    park(s.room.tanks![0]!, 10, 0, 0);
    expect(msgs(s.say(1, strike(s.p[1]!, s.p[0]!), T0 + 50), 'hit')).toEqual([]);
    park(s.room.tanks![0]!, 10, 8, 0);
    expect(msgs(s.say(1, strike(s.p[1]!, s.p[0]!), T0 + 1000), 'hit')).toHaveLength(1);
  });
});

describe('내리기', () => {
  it('2m 옆에 서고 그 자리를 알린다', () => {
    const s = quiet('beach');
    const t = park(s.room.tanks![0]!, 8, 0);
    const p = mount(s, 0, t);
    const out = s.say(0, { t: 'board', tank: null }, T0 + 200);
    expect(out).toEqual([{ to: 'me', msg: { t: 'fix', x: p.x, y: p.y, z: p.z } }]);
    expect(gapOf(p, t)).toBeCloseTo(TANK.out, 5);
    expect([t.rider, 'tank' in p]).toEqual([null, false]);
  });
  it('왼쪽이 막혔으면 오른쪽에 선다', () => {
    const s = quiet('beach');
    const t = park(s.room.tanks![0]!, 8, 0);
    mount(s, 0, t);
    s.say(0, { t: 'board', tank: null }, T0);
    const first = s.p[0]!.z;
    mount(s, 0, t, T0 + 300);
    park(s.room.tanks![1]!, 8, first * 1.9);
    s.say(0, { t: 'board', tank: null }, T0 + 400);
    expect(Math.sign(s.p[0]!.z)).toBe(-Math.sign(first));
  });
  it('내린 자리에서 바로 걸을 수 있다', () => {
    const s = quiet('beach');
    const p = mount(s, 0, park(s.room.tanks![0]!, 8, 0));
    run(s.room, T0, 2000);
    s.say(0, { t: 'board', tank: null }, T0 + 2000);
    const to = { x: p.x + 0.4, z: p.z };
    expect(s.say(0, { t: 'state', ...to, y: 0, yaw: 0, pitch: 0 } as never, T0 + 2100)).toEqual([]);
    expect(p.x).toBeCloseTo(to.x, 5);
  });
  it('탄약과 로켓은 내려도 그대로다', () => {
    const s = quiet('beach');
    const p = mount(s, 0, s.room.tanks![0]!);
    const had = [structuredClone(p.kit), p.rockets];
    s.say(0, { t: 'board', tank: null }, T0);
    expect([p.kit, p.rockets]).toEqual(had);
  });
  it('타지 않은 사람이 내린다고 해도 아무 일이 없다', () => expect(quiet('beach').say(0, { t: 'board', tank: null }, T0)).toEqual([]));
  it.each(['나가면', '끊기면'])('탄 사람이 %s 전차는 그 자리에 선다', (how) => {
    const s = quiet('beach', 4);
    const t = park(s.room.tanks![0]!, 0, 0);
    mount(s, 0, t);
    run(s.room, T0, 800, (now) => s.say(0, { t: 'drive', f: 1, r: 0 }, now));
    if (how === '나가면') removePlayer(s.room, s.p[0]!.id);
    else s.p[0]!.connected = false;
    run(s.room, T0 + 800, 200);
    const at = t.x;
    run(s.room, T0 + 1000, 1000);
    expect([t.rider, t.x]).toEqual([null, at]);
  });
});

describe('운전', () => {
  const drive = (op: 'beach' | 'air' | 'at', x: number, z: number, yaw: number, f: number, r: number, ms: number) => {
    const s = quiet(op);
    const t = park(s.room.tanks![0]!, x, z, yaw);
    const p = mount(s, 0, t);
    run(s.room, T0, ms, (now) => s.say(0, { t: 'drive', f, r }, now));
    return { s, t, p };
  };
  it('앞으로 가면 보는 쪽으로 나아가고 사람도 함께 간다', () => {
    const { t, p } = drive('beach', -10, 0, EASTWARD, 1, 0, 2000);
    expect(t.x).toBeGreaterThan(-4);
    expect(Math.abs(t.z)).toBeLessThan(0.01);
    expect([p.x, p.z]).toEqual([t.x, t.z]);
  });
  it('초속 6.2m를 넘지 않는다', () => {
    const { t, s } = drive('beach', -8, 0, EASTWARD, 1, 0, 2000);
    const x = t.x;
    run(s.room, T0 + 2000, 1000, (now) => s.say(0, { t: 'drive', f: 1, r: 0 }, now));
    expect(t.x - x).toBeGreaterThan(5.5);
    expect(t.x - x).toBeLessThanOrEqual(TANK.fwd + 0.01);
  });
  it('뒤로는 더 느리다', () => {
    const { t } = drive('beach', 10, 0, EASTWARD, -1, 0, 2000);
    expect(10 - t.x).toBeGreaterThan(3.5);
    expect(10 - t.x).toBeLessThan(TANK.back * 2);
  });
  it.each([[1, -1], [-1, 1]])('r %d는 %s쪽으로 1초에 1라디안쯤 돈다', (r, sign) => {
    const { t } = drive('beach', 10, 0, 0, 0, r, 1000);
    expect(t.yaw).toBeCloseTo(sign * TANK.turn, 1);
  });
  it('돌면서 나아가면 그 길도 휜다', () => {
    const { t } = drive('beach', 6, 0, EASTWARD, 1, 1, 1200);
    expect(t.z).toBeGreaterThan(0.5);
  });
  it('운전대 소식이 끊기면 멎는다', () => {
    const { t, s } = drive('beach', -8, 0, EASTWARD, 1, 0, 1000);
    run(s.room, T0 + 1000, 1500);
    const x = t.x;
    run(s.room, T0 + 2500, 1000);
    expect([t.x, t.v]).toEqual([x, 0]);
  });
  it('타지 않은 사람의 운전대는 듣지 않는다', () => {
    const s = quiet('beach');
    s.say(0, { t: 'drive', f: 1, r: 1 }, T0);
    run(s.room, T0, 500);
    expect(s.room.tanks!.map((t) => [t.x, t.v])).toEqual([[-27, 0], [23, 0]]);
  });
  it.each([['토치카', -14, 9.6], ['방파제', -0.8, 9]])('%s를 뚫지 못한다', (_, x, z) => {
    const s = quiet('beach');
    const t = park(s.room.tanks![0]!, x, z);
    expect(fits(OPS.beach, t, t, [])).toBe(true);
    mount(s, 0, t);
    run(s.room, T0, 4000, (now) => s.say(0, { t: 'drive', f: 1, r: 0 }, now));
    expect(t.x - x).toBeLessThan(3.5);
    expect(fits(OPS.beach, t, t, [])).toBe(true);
  });
  it.each([['beach', -29, 0, WESTWARD], ['air', -30, 0, WESTWARD], ['at', -32, 0, WESTWARD]] as const)('%s: 전장 밖으로 나가지 못한다', (op, x, z, yaw) => {
    const { t } = drive(op, x, z, yaw, 1, 0, 3000);
    expect(Math.abs(t.x) + TANK.halfL).toBeLessThanOrEqual(OPS[op].field.half + 0.01);
  });
  it('깊은 물에 들어가지 못한다', () => {
    const s = quiet('beach');
    const t = park(s.room.tanks![0]!, 18, 0);
    park(s.room.tanks![1]!, 0, 0);
    mount(s, 0, t);
    run(s.room, T0, 5000, (now) => s.say(0, { t: 'drive', f: 1, r: 0 }, now));
    expect(t.x).toBeGreaterThan(22);
    expect(t.x).toBeLessThanOrEqual(OPS.beach.deep!);
  });
  it('능선은 오른다', () => {
    const { t, p } = drive('air', 3, 0, EASTWARD, 1, 0, 2600);
    expect(t.x).toBeGreaterThan(14);
    expect(p.y).toBeCloseTo(floorAt(OPS.air.field, t.x, t.z), 5);
    expect(p.y).toBeCloseTo(1.6, 1);
  });
  it('대전차 도랑은 건너지 못하고, 메운 길로는 건넌다', () => {
    expect(drive('at', 15, 12, WESTWARD, 1, 0, 4000).t.x).toBeGreaterThan(10);
    expect(drive('at', 15, 0, WESTWARD, 1, 0, 4000).t.x).toBeLessThan(3);
  });
  it('다른 전차와 겹치지 않는다', () => {
    const s = quiet('beach');
    const [a, b] = s.room.tanks!;
    park(a!, 0, 0);
    park(b!, 12, 0, WESTWARD);
    mount(s, 0, a!);
    run(s.room, T0, 5000, (now) => s.say(0, { t: 'drive', f: 1, r: 0 }, now));
    expect(a!.x).toBeGreaterThan(5);
    expect(b!.x - a!.x).toBeGreaterThan(TANK.halfL * 2 - 0.5);
    expect(b!.x).toBe(12);
  });
  it('벽에 막혀도 뒤로는 빠져나온다', () => {
    const { s, t } = drive('beach', -0.8, 9, EASTWARD, 1, 0, 3000);
    const x = t.x;
    run(s.room, T0 + 3000, 1000, (now) => s.say(0, { t: 'drive', f: -1, r: 0 }, now));
    expect(t.x).toBeLessThan(x - 1);
  });
  it.each(OPS3)('%s: 승무원이 가는 길목에는 전차가 설 수 있다', (op) => {
    for (const t of OPS[op].tanks) for (const p of t.lane ?? []) expect([0, 1, 2, 3].some((k) => { const at = { x: p.x, z: p.z, yaw: (k * Math.PI) / 4 }; return fits(OPS[op], makeTank({ ...t, ...at }, 0, T0), at, []); }), `${p.x},${p.z}`).toBe(true);
  });
});

describe('포탑', () => {
  it('시점을 초당 1.4라디안까지 따라간다', () => {
    const s = quiet('beach');
    const t = park(s.room.tanks![0]!, 8, 0);
    const p = mount(s, 0, t);
    p.yaw = EASTWARD + 3;
    run(s.room, T0, 1000);
    expect(turned(t.tur, EASTWARD)).toBeCloseTo(TANK.turret, 2);
    run(s.room, T0 + 1000, 2000);
    expect(t.tur).toBeCloseTo(p.yaw - Math.PI * 2 * Math.round((p.yaw - t.tur) / (Math.PI * 2)), 5);
  });
  it('가까운 쪽으로 돈다', () => {
    const s = quiet('beach');
    const t = park(s.room.tanks![0]!, 8, 0, 3);
    mount(s, 0, t).yaw = -3;
    run(s.room, T0, 300);
    expect(turned(t.tur, -3)).toBeLessThan(0.01);
  });
  it('차체가 돌아도 포탑은 보던 쪽을 본다', () => {
    const s = quiet('beach');
    const t = park(s.room.tanks![0]!, 8, 0);
    mount(s, 0, t).yaw = EASTWARD;
    run(s.room, T0, 1000, (now) => s.say(0, { t: 'drive', f: 0, r: 1 }, now));
    expect(turned(t.yaw, EASTWARD)).toBeGreaterThan(0.9);
    expect(turned(t.tur, EASTWARD)).toBeLessThan(0.01);
  });
});

describe('주포', () => {
  /** 0번이 t0을 타고 (4, 0)에서 오른쪽을 본다 */
  const gunner = (n = 2) => {
    const s = quiet('beach', n);
    const t = park(s.room.tanks![0]!, 4, 0);
    const p = mount(s, 0, t);
    const foe = park(s.room.tanks![1]!, 20, 20);
    return { s, t, p, foe, fire: (at: { x: number; y?: number; z: number }, now = T0 + 50, h = 1) => s.say(0, { t: 'cannon', ...lay(t, p, at, h) }, now) };
  };
  it('적 전차를 바로 맞히면 160이 깎인다', () => {
    const { foe, fire, p } = gunner();
    park(foe, 18, 0);
    const out = fire(foe);
    expect(msgs(out, 'tankhit')).toEqual([{ t: 'tankhit', tank: 't1', dmg: 160, hp: 260, by: p.id }]);
    expect(msgs(out, 'shell')).toHaveLength(1);
    expect(msgs(out, 'boom')).toHaveLength(1);
  });
  it('4.5초 안에는 다시 쏘지 못한다', () => {
    const { foe, fire } = gunner();
    park(foe, 18, 0);
    fire(foe, T0 + 50);
    expect(fire(foe, T0 + 50 + TANK.gapMs - RULES.snapMs - 10)).toEqual([]);
    expect(msgs(fire(foe, T0 + 50 + TANK.gapMs), 'tankhit')).toHaveLength(1);
  });
  it('타지 않은 사람은 쏘지 못한다', () => {
    const s = quiet('beach');
    expect(s.say(0, { t: 'cannon', ...aimOf(s.p[0]!, s.p[1]!) }, T0)).toEqual([]);
  });
  it('사람을 바로 맞히면 쓰러지고 까닭은 주포다', () => {
    const { s, fire, p } = gunner();
    place(s.p[1]!, { x: 14, z: 0 }, T0);
    const out = fire(s.p[1]!);
    expect(msgs(out, 'down')).toEqual([{ t: 'down', id: s.p[1]!.id, by: p.id, w: 'cannon' }]);
    expect([p.kills, s.room.scores]).toEqual([1, [1, 0]]);
  });
  it('곁에 떨어지면 멀수록 덜 다친다', () => {
    const hurt = (z: number): number => {
      const { s, fire } = gunner();
      place(s.p[1]!, { x: 14, z }, T0);
      fire({ x: 14, z: 0 }, T0 + 50, 0);
      return 100 - s.p[1]!.hp;
    };
    const [near, far, out] = [hurt(1.5), hurt(3.5), hurt(7)];
    expect(near).toBeGreaterThan(far);
    expect(far).toBeGreaterThan(0);
    expect(near).toBeLessThanOrEqual(SHELL_BLAST.damage);
    expect(out).toBe(0);
  });
  it('벽 너머의 사람은 다치지 않는다', () => {
    const { s, fire } = gunner();
    // 방파제(x 4, 높이 1.1) 바로 뒤에 앉는다
    park(s.room.tanks![0]!, 12, 9.5, WESTWARD);
    place(s.p[1]!, { x: 3.1, z: 9.5 }, T0, true);
    const out = fire({ x: 4.6, z: 9.5 }, T0 + 50, 0.1);
    expect(msgs(out, 'boom')).toHaveLength(1);
    expect(s.p[1]!.hp).toBe(100);
  });
  it('벽에 막히면 벽에서 터진다', () => {
    const { s, t, fire } = gunner();
    park(t, 12, 9.5, WESTWARD);
    place(s.p[1]!, { x: -2, z: 9.5 }, T0);
    const [b] = msgs(fire({ x: 0, z: 9.5 }, T0 + 50, 0), 'boom');
    expect(b!.x).toBeGreaterThan(4.4);
    expect(b!.x).toBeLessThan(5);
  });
  it('우리 편과 나는 다치지 않는다', () => {
    const { s, fire } = gunner(4);
    place(s.p[2]!, { x: 12, z: 1 }, T0);
    const out = fire({ x: 12, z: 0 }, T0 + 50, 0);
    expect(msgs(out, 'hit')).toEqual([]);
    expect([s.p[0]!.hp, s.p[2]!.hp]).toEqual([100, 100]);
  });
  it('바로 맞은 전차 곁의 다른 전차도 조금 다친다', () => {
    const s = quiet('at');
    const [own, a, b] = s.room.tanks!;
    park(own!, -4, 0);
    park(a!, 26, 0);
    park(b!, 26, 4.5);
    const p = mount(s, 0, own!);
    const out = s.say(0, { t: 'cannon', ...lay(own!, p, { x: 26, y: 0, z: 0 }, 1.6) }, T0 + 50);
    const hits = msgs(out, 'tankhit');
    expect(hits.map((m) => m.tank)).toEqual(['t1', 't2']);
    expect(hits[0]!.dmg).toBe(160);
    expect(hits[1]!.dmg).toBeGreaterThan(0);
    expect(hits[1]!.dmg).toBeLessThan(75);
  });
  it('쏠 때마다 터진 번호가 다르다', () => {
    const { fire } = gunner();
    const a = msgs(fire({ x: 14, z: 0 }, T0 + 50), 'boom')[0]!.id;
    const b = msgs(fire({ x: 14, z: 0 }, T0 + 6000), 'boom')[0]!.id;
    expect(b).not.toBe(a);
  });
  it('포탑이 아직 보지 않는 쪽으로는 나가지 않는다', () => {
    const { s, t, foe } = gunner();
    park(foe, 4, 14);
    const out = s.say(0, { t: 'cannon', ...sight(t, TANK.eye, foe, 1) }, T0 + 50);
    expect(msgs(out, 'tankhit')).toEqual([]);
    expect(msgs(out, 'shell')[0]!.x).toBeGreaterThan(15);
  });
});

describe('부서짐과 재등장', () => {
  const wreck = () => {
    const s = quiet('beach');
    const [mine, foe] = s.room.tanks!;
    park(mine!, 4, 0);
    park(foe!, 18, 0);
    const p = mount(s, 0, mine!);
    const q = mount(s, 1, foe!);
    foe!.hp = 100;
    const out = s.say(0, { t: 'cannon', ...lay(mine!, p, foe!, 1) }, T0 + 50);
    return { s, p, q, foe: foe!, out };
  };
  it('체력이 다하면 부서지고 탄 사람도 쓰러진다', () => {
    const { p, q, foe, out } = wreck();
    expect(msgs(out, 'tankdown')).toEqual([{ t: 'tankdown', tank: 't1', by: p.id }]);
    expect(msgs(out, 'down')).toEqual([{ t: 'down', id: q.id, by: p.id, w: 'cannon' }]);
    expect([foe.alive, foe.rider, q.alive, 'tank' in q]).toEqual([false, null, false, false]);
  });
  it('부순 사람의 팀이 점수를 얻는다', () => {
    const { s, p } = wreck();
    expect(s.room.scores).toEqual([TANK.score + 1, 0]);
    expect([p.kills, p.score]).toEqual([1, TANK.score + 1]);
  });
  it('15초 뒤 제 스폰에서 새 전차로 돌아온다', () => {
    const { s, foe } = wreck();
    expect(msgs(run(s.room, T0, 14_900), 'tankrespawn')).toEqual([]);
    expect(msgs(run(s.room, T0 + 14_900, 400), 'tankrespawn')).toEqual([{ t: 'tankrespawn', tank: 't1', x: 23, z: 0, hp: TANK.hp }]);
    expect(foe).toMatchObject({ x: 23, z: 0, hp: TANK.hp, alive: true, rider: null });
  });
  it('부서진 전차는 움직이지도 더 다치지도 않는다', () => {
    const { s, p, foe } = wreck();
    const x = foe.x;
    const out = s.say(0, { t: 'cannon', ...lay(s.room.tanks![0]!, p, foe, 1) }, T0 + 6000);
    expect(msgs(out, 'tankhit')).toEqual([]);
    expect([foe.x, foe.hp]).toEqual([x, 0]);
  });
  it('스폰이 다른 전차로 막혔으면 기다린다', () => {
    const { s, foe } = wreck();
    park(s.room.tanks![0]!, 22, 1);
    run(s.room, T0, 17_000);
    expect(foe.alive).toBe(false);
    park(s.room.tanks![0]!, 0, 0);
    run(s.room, T0 + 17_000, 200);
    expect(foe.alive).toBe(true);
  });
  it('쓰러진 사람은 다시 나와 로켓을 채우고 걸어 다닌다', () => {
    const { s, q } = wreck();
    q.rockets = 0;
    run(s.room, T0, RULES.respawnMs + 200);
    expect([q.alive, q.rockets, 'tank' in q]).toEqual([true, 2, false]);
  });
  it('새 판이면 모두 처음으로 돌아간다', () => {
    const { s } = wreck();
    startRound(s.room, T0 + 1000);
    expect(s.room.tanks!.map((t) => [t.hp, t.alive, t.rider])).toEqual([[420, true, null], [420, true, null]]);
    expect(s.p.some((p) => 'tank' in p)).toBe(false);
  });
});

describe('차체의 겉', () => {
  const t = { x: 0, z: 0, yaw: EASTWARD };
  it('앞에서 쏘면 코끝에 닿는다', () => expect(rayTank({ x: 10, y: 1, z: 0 }, { x: -1, y: 0, z: 0 }, t, 0, 50)).toBeCloseTo(10 - TANK.halfL, 5));
  it('옆에서 쏘면 옆구리에 닿는다', () => expect(rayTank({ x: 0, y: 1, z: 10 }, { x: 0, y: 0, z: -1 }, t, 0, 50)).toBeCloseTo(10 - TANK.halfW, 5));
  it('위로 지나가면 빗나간다', () => expect(rayTank({ x: 10, y: 2.5, z: 0 }, { x: -1, y: 0, z: 0 }, t, 0, 50)).toBe(null));
  it('닿기 전에 끝나면 빗나간다', () => expect(rayTank({ x: 10, y: 1, z: 0 }, { x: -1, y: 0, z: 0 }, t, 0, 5)).toBe(null));
  it('겉까지의 거리는 안에서 0이다', () => {
    expect(hullGap(t, 0, { x: 1, y: 1, z: 0 })).toBe(0);
    expect(hullGap(t, 0, { x: TANK.halfL + 2, y: 1, z: 0 })).toBeCloseTo(2, 5);
  });
  it('겹친 사람은 가까운 옆으로 밀려난다', () => {
    const at = shoved(t, { x: 0, z: 1.2 }, 0.4)!;
    expect([at.x, at.z]).toEqual([expect.closeTo(0, 5), expect.closeTo(TANK.halfW + 0.4, 5)]);
    expect(shoved(t, { x: 0, z: 3 }, 0.4)).toBe(null);
  });
  it('전차가 밟는 땅은 사람이 밟는 땅과 같다', () => {
    for (const x of [7, 10, 13, 17, 21, 25]) expect(floorAt(OPS.air.field, x, 0)).toBeCloseTo(groundUnder(x, 0, 2, OPS.air.field.solids), 5);
  });
});

describe('승무원', () => {
  it('아무도 타지 않은 공격 전차는 기다렸다가 스스로 나아간다', () => {
    const s = front('beach');
    s.room.bots = [];
    for (const p of s.p) place(p, { x: -30, z: 28 }, T0);
    const t = s.room.tanks![1]!;
    run(s.room, T0, TANK.crewWaitMs);
    expect(t.x).toBeCloseTo(23, 1);
    run(s.room, T0 + TANK.crewWaitMs, 6000);
    expect(t.x).toBeLessThan(20);
  });
  it('사람이 한 번 타면 내린 뒤에도 혼자 가지 않는다', () => {
    const s = front('beach');
    s.room.bots = [];
    const t = s.room.tanks![1]!;
    mount(s, 1, t);
    s.say(1, { t: 'board', tank: null }, T0);
    run(s.room, T0, 20_000);
    expect([t.auto, t.x]).toEqual([false, 23]);
  });
  it('지키는 쪽 전차는 사람을 기다린다', () => {
    const s = front('beach');
    run(s.room, T0, 15_000);
    expect(s.room.tanks![0]).toMatchObject({ x: -27, z: 0, auto: false });
  });
});

it('끊긴 사람의 말은 전차에 닿지 않는다', () => {
  const s = quiet('beach');
  const who = { id: null, win: 0, n: 0 };
  expect(applyMessage(s.room, who as never, T0, { t: 'board', tank: 't0' }).every((o) => o.to === 'me')).toBe(true);
  expect(s.room.tanks![0]!.rider).toBe(null);
});
