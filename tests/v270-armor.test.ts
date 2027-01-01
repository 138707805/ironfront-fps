import { describe, expect, it } from 'vitest';
import { COOP, COOPS } from '../src/mp/coop';
import { NADE_BLAST } from '../src/mp/loadout';
import { ROCKET } from '../src/mp/ops';
import { buildSnap, winnerOf, type Player } from '../src/mp/roomcore';
import { TANK, type Tank } from '../src/mp/tank';
import { nadeBurst } from '../src/mp/war';
import { msgs, place, T0, type Seat } from './v250-room';
import { EASTWARD, gapOf, lay, mount, park, sight } from './v260-room';
import { CO3, clear, fell, pass, rout, sortie } from './v270-room';

const own = (s: Seat): Tank => s.room.tanks![0]!;
/** 병사를 치운 판. 승무원은 그대로다. */
function bare(id: 'coast' | 'town' | 'armor', n = 2): Seat {
  const s = sortie(id, n);
  for (const b of s.room.bots!) Object.assign(b, { alive: false, hp: 0, downAt: T0 });
  return s;
}
/** 적 전차 둘이 떠난 2단계 */
function second(n = 2): { s: Seat; now: number } {
  const s = sortie('armor', n);
  const { now } = clear(s, T0);
  return { s, now };
}
/** 지휘 전차가 나온 3단계 */
function last(n = 2): { s: Seat; now: number } {
  const { s, now } = second(n);
  return { s, now: clear(s, now).now };
}
const gun = (s: Seat, t: Tank, p: Player, foe: { x: number; z: number }, now: number) => {
  t.shotAt = now - TANK.gapMs;
  return s.say(0, { t: 'cannon', ...lay(t, p, foe, 1) }, now);
};

describe('우리 전차', () => {
  it.each(CO3)('%s: 처음에는 승무원이 모는 말짱한 전차 한 대다', (id) => {
    const s = sortie(id);
    expect(own(s)).toMatchObject({ id: 't0', team: 0, hp: TANK.hp, alive: true, auto: true, rider: null });
    expect(s.room.tanks!.filter((t) => !t.team)).toHaveLength(1);
  });
  it.each(CO3)('%s: 시작 자리에서 걸어가 타고 몬다', (id) => {
    const s = bare(id);
    const t = own(s);
    const p = mount(s, 0, t);
    expect([p.tank, t.rider, t.auto]).toEqual(['t0', p.id, false]);
    const { x } = t;
    pass(s.room, T0, 2000, { each: (now) => s.say(0, { t: 'drive', f: 1, r: 0 }, now) });
    expect(Math.abs(t.x - x)).toBeGreaterThan(5);
    expect([p.x, p.z]).toEqual([t.x, t.z]);
    expect(buildSnap(s.room, T0 + 2000).tanks![0]!.at(-1)).toBe(0);
  });
  it('동료가 탄 전차에는 타지 못하고, 내리면 다른 동료가 탄다', () => {
    const s = bare('town', 3);
    mount(s, 0, own(s));
    mount(s, 1, own(s));
    expect([s.p[1]!.tank, own(s).rider]).toEqual([undefined, s.p[0]!.id]);
    s.say(0, { t: 'board', tank: null }, T0 + 500);
    mount(s, 1, own(s), T0 + 600);
    expect(own(s).rider).toBe(s.p[1]!.id);
  });
  it('아무도 타지 않으면 승무원이 천천히 거점으로 간다', () => {
    const s = bare('town');
    const from = { x: own(s).x, z: own(s).z };
    pass(s.room, T0, TANK.crewWaitMs - 200);
    expect(gapOf(own(s), from)).toBeLessThan(0.1);
    pass(s.room, T0 + TANK.crewWaitMs - 200, 8000);
    expect(gapOf(own(s), from)).toBeGreaterThan(3);
    expect(own(s).v).toBeLessThanOrEqual(TANK.fwd * TANK.crewPace + 0.01);
  });
  it('승무원이 모는 전차만 있어도 거점이 찬다', () => {
    const s = bare('coast');
    park(own(s), COOPS.coast.stages[0].zone.x, 0);
    pass(s.room, T0, 1000);
    expect(s.room.hold).toBeCloseTo(1, 5);
  });
  it('탄 사람도 거점을 차지한다', () => {
    const s = bare('coast');
    mount(s, 0, park(own(s), COOPS.coast.stages[0].zone.x, 0));
    pass(s.room, T0, 1000);
    expect(s.room.hold).toBeCloseTo(1, 5);
  });
  it('부서지면 15초 뒤 시작 자리에 새 전차로 온다', () => {
    const s = bare('armor');
    const t = own(s);
    park(t, 0, 0);
    Object.assign(t, { alive: false, hp: 0, downAt: T0 });
    expect(msgs(pass(s.room, T0, TANK.respawnMs - 100), 'tankrespawn')).toEqual([]);
    const out = pass(s.room, T0 + TANK.respawnMs - 100, 200);
    expect(msgs(out, 'tankrespawn')).toEqual([{ t: 'tankrespawn', tank: 't0', x: -27, z: 0, hp: TANK.hp }]);
    expect(own(s)).toMatchObject({ alive: true, auto: true, x: -27 });
  });
  it('부서지면 탄 사람도 쓰러지고, 동료가 살릴 수 있다', () => {
    const { s, now } = second(3);
    const p = mount(s, 0, park(own(s), -12, 0), now);
    own(s).hp = 10;
    const foe = park(s.room.tanks![1]!, 0, 0, Math.PI / 2);
    foe.shotAt = now - TANK.crewGapMs;
    const out = pass(s.room, now, 1500, { hot: true });
    expect(msgs(out, 'tankdown').map((m) => m.tank)).toContain('t0');
    expect(msgs(out, 'down').map((m) => m.id)).toContain(p.id);
    expect([p.alive, p.tank]).toEqual([false, undefined]);
  });
  it('동료와 우리 병사는 주포에 다치지 않는다', () => {
    const s = sortie('coast');
    const t = park(own(s), 12, 0, Math.PI / 2);
    const p = mount(s, 0, t);
    const mate = s.room.bots!.find((b) => b.id === 'b0-1')!;
    place(s.p[1]!, { x: 6, z: 0 }, T0);
    Object.assign(mate, { x: 6, z: 1.4, y: 0 });
    const out = gun(s, t, p, { x: 6, z: 0 }, T0 + 200);
    expect(msgs(out, 'boom')).toHaveLength(1);
    expect([s.p[1]!.hp, mate.hp, msgs(out, 'hit')]).toEqual([100, 100, []]);
  });
});

describe('적 전차 둘', () => {
  it('1단계에는 진영에서 움직이지 않는다', () => {
    const s = sortie('armor');
    pass(s.room, T0, 20_000);
    expect(s.room.tanks!.slice(1).map((t) => [t.id, t.x, t.z, t.auto])).toEqual([['t1', 26, -12, false], ['t2', 26, 12, false]]);
    expect(s.room.tanks).toHaveLength(3);
  });
  it('2단계가 시작되고 3초 뒤 떠난다', () => {
    const { s, now } = second();
    expect(s.room.tanks!.slice(1).every((t) => t.auto)).toBe(true);
    pass(s.room, now, 2800);
    expect(s.room.tanks!.slice(1).map((t) => t.x)).toEqual([26, 26]);
    pass(s.room, now + 2800, 6000);
    for (const t of s.room.tanks!.slice(1)) expect(t.x).toBeLessThan(24);
  });
  it('정한 길로 방어선까지 온다', () => {
    const { s, now } = second();
    for (const b of s.room.bots!) Object.assign(b, { alive: false });
    for (const p of s.p) place(p, { x: -29, z: 0 }, now);
    Object.assign(own(s), { alive: false, downAt: 9e15 });
    pass(s.room, now, 32_000);
    for (const t of s.room.tanks!.slice(1)) expect(t.x, t.id).toBeLessThan(0);
  });
  it('두 대를 모두 부수면 넘어가고, 그 사이 절반이 찬다', () => {
    const { s, now } = second();
    const [, a, b] = s.room.tanks! as [Tank, Tank, Tank];
    Object.assign(a, { alive: false, hp: 0, downAt: now });
    pass(s.room, now, 100);
    expect([s.room.stage, buildSnap(s.room, now).obj!.prog]).toEqual([1, 50]);
    Object.assign(b, { alive: false, hp: 0, downAt: now });
    expect(msgs(pass(s.room, now + 100, 100), 'coopstage')).toEqual([{ t: 'coopstage', stage: 2, name: '지휘 전차 격파', total: 3 }]);
  });
  it('부서진 적 전차는 다시 오지 않는다', () => {
    const { s, now } = second();
    Object.assign(s.room.tanks![1]!, { alive: false, hp: 0, downAt: now });
    expect(msgs(pass(s.room, now, TANK.respawnMs + 10_000), 'tankrespawn').filter((m) => m.tank !== 't0')).toEqual([]);
    expect(s.room.tanks![1]!.alive).toBe(false);
  });
  it('일찍 부순 전차도 2단계에서 셈에 든다', () => {
    const s = sortie('armor');
    Object.assign(s.room.tanks![1]!, { alive: false, hp: 0, downAt: T0 });
    const { zone } = COOPS.armor.stages[0];
    for (const b of s.room.bots!) if (b.team) Object.assign(b, { alive: false });
    place(s.p[0]!, { x: zone.x, z: zone.z + 1 }, T0);
    pass(s.room, T0, 10_300);
    expect([s.room.stage, s.room.tanks![1]!.alive, buildSnap(s.room, T0).obj!.prog]).toEqual([1, false, 50]);
  });
  it('적 전차에는 타지 못한다', () => {
    const { s, now } = second();
    const p = mount(s, 0, park(s.room.tanks![1]!, 0, 0), now);
    expect([p.tank, s.room.tanks![1]!.rider]).toEqual([undefined, null]);
  });
  it('적 승무원은 우리 전차를 쏜다', () => {
    const { s, now } = second();
    s.room.bots = s.room.bots!.filter((b) => b.team);
    park(s.room.tanks![1]!, 0, 0, Math.PI / 2);
    park(own(s), -14, 0);
    for (const t of s.room.tanks!) t.shotAt = now;
    s.p.forEach((p, i) => place(p, COOPS.armor.spawns[i]!, now));
    const out = pass(s.room, now, 16_000, { hot: true });
    expect(msgs(out, 'shell').some((m) => m.tank === 't1')).toBe(true);
    expect(msgs(out, 'tankhit').some((m) => m.tank === 't0')).toBe(true);
  });
});

describe('적 전차를 부수는 길', () => {
  it('주포를 바로 맞히면 160이 깎이고 세 발이면 부서진다', () => {
    const { s, now } = second();
    const p = mount(s, 0, park(own(s), -12, 0), now);
    const foe = park(s.room.tanks![1]!, 0, 0);
    const left: number[] = [];
    for (let i = 0; i < 3; i++) {
      gun(s, own(s), p, foe, now + 200 + i * 5000);
      left.push(foe.hp);
    }
    expect([left, foe.alive]).toEqual([[260, 100, 0], false]);
    expect([p.wrecks, p.score, s.room.scores[0]]).toEqual([1, TANK.score, TANK.score]);
  });
  it('로켓은 180이 깎이고 두 발뿐이다', () => {
    const { s, now } = second();
    const foe = park(s.room.tanks![1]!, 0, 0);
    const p = s.p[1]!;
    place(p, { x: -11, z: 0 }, now);
    for (let i = 0; i < 3; i++) s.say(1, { t: 'rocket', ...sight(p, 1.6, foe, 1) }, now + 100 + i * ROCKET.gapMs);
    expect([foe.hp, p.rockets]).toEqual([TANK.hp - 2 * ROCKET.tank, 0]);
    expect(buildSnap(s.room, now).obj!.rk).toEqual([2, 0]);
  });
  it('수류탄은 120을 준다', () => {
    const { s, now } = second();
    const foe = park(s.room.tanks![1]!, 0, 0);
    const out = nadeBurst(s.room, s.p[0]!, { x: -3, y: 0.2, z: 0 }, NADE_BLAST, now);
    expect(msgs(out, 'tankhit')).toEqual([expect.objectContaining({ tank: 't1', dmg: 120, by: s.p[0]!.id })]);
    expect(foe.hp).toBe(TANK.hp - COOPS.armor.stages[1].nade);
  });
  it('우리 승무원의 주포는 30%만 깎는다', () => {
    const { s, now } = second();
    const foe = Object.assign(park(s.room.tanks![1]!, 2, 0), { auto: false });
    Object.assign(park(own(s), -8, 0), { shotAt: now - TANK.crewGapMs });
    s.room.tanks![2]!.auto = false;
    const out = pass(s.room, now, 400, { hot: true, each: () => void (foe.shotAt = 9e15) });
    expect(msgs(out, 'tankhit').filter((m) => m.by === 't0').map((m) => m.dmg)).toEqual([TANK.shell * COOP.aid]);
  });
  it('전차를 부순 수는 부순 사람에게만 오른다', () => {
    const { s, now } = second(3);
    const foe = Object.assign(park(s.room.tanks![1]!, 0, 0), { hp: 50 });
    place(s.p[1]!, { x: -11, z: 0 }, now);
    s.say(1, { t: 'rocket', ...sight(s.p[1]!, 1.6, foe, 1) }, now + 100);
    expect(s.p.map((p) => p.wrecks)).toEqual([0, 1, 0]);
  });
});

describe('지휘 전차', () => {
  it('3단계에 체력 600으로 나온다', () => {
    const { s, now } = last();
    expect(s.room.tanks!.map((t) => t.id)).toEqual(['t0', 't1', 't2', 't3']);
    expect(s.room.tanks![3]).toMatchObject({ team: 1, hp: COOP.bossHp, alive: true, auto: true, x: 28.6, z: 0 });
    expect(buildSnap(s.room, now).obj).toMatchObject({ stage: 2, name: '지휘 전차 격파', prog: 0 });
  });
  it('둔덕 위로 올라선다', () => {
    const { s, now } = last();
    pass(s.room, now, 24_000);
    expect(Math.abs(s.room.tanks![3]!.x - 18)).toBeLessThan(1.6);
  });
  it('깎인 만큼 막대가 차고, 부서지면 호위가 남았어도 이긴다', () => {
    const { s, now } = last();
    const boss = s.room.tanks![3]!;
    boss.hp = 150;
    expect(buildSnap(s.room, now).obj!.prog).toBe(75);
    park(boss, 0, 0);
    place(s.p[0]!, { x: -11, z: 0 }, now);
    s.say(0, { t: 'rocket', ...sight(s.p[0]!, 1.6, boss, 1) }, now + 50);
    expect(s.p[0]!.wrecks).toBe(1);
    const out = pass(s.room, now + 50, 100);
    expect([msgs(out, 'end')[0]!.winner, s.room.bots!.filter((b) => b.team && b.alive).length]).toEqual([0, 3]);
  });
  it('부순 적 전차 셋의 점수는 아홉이다', () => {
    const { s, now } = last();
    expect(now).toBeGreaterThan(T0);
    s.room.scores = [0, 0];
    const boss = Object.assign(park(s.room.tanks![3]!, 0, 0), { hp: 1 });
    place(s.p[0]!, { x: -11, z: 0 }, now);
    s.say(0, { t: 'rocket', ...sight(s.p[0]!, 1.6, boss, 1) }, now + 50);
    expect(s.room.scores).toEqual([3, 0]);
  });
  it('다시 하면 지휘 전차는 사라지고 적 전차는 처음 자리로 돌아간다', () => {
    const { s, now } = last();
    for (const p of s.p) fell(s.room, p, now);
    pass(s.room, now, 100);
    s.say(0, { t: 'again' }, now + 200);
    expect(s.room.tanks!.map((t) => [t.id, t.hp, t.alive, t.auto, t.x])).toEqual([['t0', 420, true, true, -27], ['t1', 420, true, false, 26], ['t2', 420, true, false, 26]]);
  });
  it('세 단계를 다 깨면 우리가 이긴다', () => {
    const { s, now } = last();
    rout(s.room, now);
    pass(s.room, now, 100);
    expect([s.room.phase, winnerOf(s.room.scores)]).toEqual(['ended', 0]);
  });
});

describe('해안과 도심의 전차', () => {
  it.each(['coast', 'town'] as const)('%s에는 적 전차가 끝까지 없다', (id) => {
    const s = sortie(id);
    let now = T0;
    for (let i = 0; i < 2; i++) now = clear(s, now).now;
    expect(s.room.tanks).toHaveLength(1);
    expect(buildSnap(s.room, now).tanks).toHaveLength(1);
  });
  it('해안의 전차는 먼바다로 나가지 못한다', () => {
    const s = bare('coast');
    mount(s, 0, park(own(s), 21, 0, EASTWARD));
    pass(s.room, T0, 4000, { each: (now) => s.say(0, { t: 'drive', f: 1, r: 0 }, now) });
    expect(own(s).x).toBeLessThanOrEqual(25);
  });
});
