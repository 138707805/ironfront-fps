// @ts-expect-error 이 저장소에는 node 형 정의가 없다
import { readFileSync } from 'node:fs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { NormandyField } from '../normandy/src/coopfield';
import { Mission } from '../normandy/src/core/mission';
import { beachNav, buildBeach, SITE } from '../normandy/src/core/normandy';
import { idleInput, Sim, type Soldier } from '../normandy/src/core/sim';
import type { Game } from '../normandy/src/game';
import type { Sound } from '../src/audio';
import { STAGES12 } from '../src/core/campaign12';
import { Fullscreen, fullscreen, type FullEnv } from '../src/fullscreen';
import { ARCS, CAMP, FLAG, isBlows, isWorld, type World } from '../src/mp/camp';
import { CampLink, pack, unpack } from '../src/mp/camplink';
import { ACT_NAMES, actName, ARC_NAMES } from '../src/mp/campnames';
import { MpClient, type Sock } from '../src/mp/client';
import { decode, encode, type ClientMsg, type ServerMsg } from '../src/mp/protocol';
import { applyMessage, buildSnap, disconnect, findPlayer, isLive, makeRoom, makeSession, quorum, RULES, tickRound, validateMsg, VERSION, type Out, type Room, type Session } from '../src/mp/roomcore';
import { MpSession } from '../src/mp/session';

const read = (p: string): string => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8') as string;

/* ---------- 방 하나와 그 안의 사람들. 서버는 진짜 규칙이고 선과 시계만 가짜다. ---------- */
interface Seat {
  c: MpClient;
  who: Session;
  sock: Sock;
  heard: ServerMsg[];
}
class Hall {
  t = 1000;
  readonly room: Room = makeRoom('ABCD', 1000);
  readonly seats: Seat[] = [];
  private jobs: { at: number; f: () => void }[] = [];
  /** 이 이름의 글을 모르는 옛 서버인 척한다 */
  deaf = new Set<string>();

  async sit(name: string, token?: string): Promise<Seat> {
    const seat = { who: makeSession(), heard: [] } as unknown as Seat;
    const keys = new Map<string, string>(token ? [['ABCD', token]] : []);
    seat.c = new MpClient({ event: (m) => seat.heard.push(m) }, {
      http: async () => ({ ok: true, code: 'ABCD', exists: true, players: [], max: 4 }),
      socket: () => (seat.sock = { readyState: 0, onopen: null, onmessage: null, onclose: null, onerror: null, send: (s) => this.take(seat, s), close: () => {} }),
      now: () => this.t,
      later: (f, ms) => this.jobs.push({ at: this.t + ms, f }),
      cancel: (id) => void (this.jobs[(id as number) - 1] = { at: Infinity, f: () => {} }),
      token: (code, v) => (v && keys.set(code, v), keys.get(code) ?? null),
    });
    this.seats.push(seat);
    expect(await seat.c.join('ABCD', name)).toBe(true);
    seat.sock.readyState = 1;
    seat.sock.onopen!();
    return seat;
  }
  take(from: Seat, raw: string): void {
    const m = validateMsg(raw);
    const known = m && !this.deaf.has(m.t);
    this.send(known ? applyMessage(this.room, from.who, this.t, m) : [{ to: 'me', msg: { t: 'error', code: 'bad_msg' } }], from);
  }
  send(out: Out[], from?: Seat): void {
    for (const { to, msg } of out) for (const s of this.seats) if (msg && s.sock.readyState === 1 && (to === 'all' || (to === 'me') === (s === from))) s.sock.onmessage!({ data: encode(msg) });
  }
  cut(s: Seat): void {
    s.sock.readyState = 3;
    this.send(disconnect(this.room, s.who.id!, this.t));
  }
  /** 100ms씩 서버를 돌린다 */
  run(ms: number, each: () => void = () => {}): void {
    for (const end = this.t + ms; this.t < end; ) {
      this.t += 100;
      for (const j of this.jobs) if (j.at <= this.t) (j.at = Infinity), j.f();
      if (isLive(this.room)) this.send([...tickRound(this.room, this.t), { to: 'all', msg: buildSnap(this.room, this.t) }]);
      each();
    }
  }
  /** 시작을 누르고 카운트다운을 넘긴다 */
  open(): void {
    expect(this.seats[0]!.c.start()).toBe(true);
    this.run(RULES.countdownMs + 100);
    expect(this.room.phase).toBe('playing');
  }
}
/** 사람 수만큼 앉히고 막을 고른 방 */
async function hall(n: number, arc: 'lastlight' | 'normandy' = 'lastlight', act = 2): Promise<Hall> {
  const h = new Hall();
  for (let i = 0; i < n; i++) await h.sit(['가람', '나래', '다온', '라온'][i]!);
  h.seats[0]!.c.map('yard');
  h.seats[0]!.c.camp(arc, act);
  return h;
}
const WORLD: World = { s: [[1, 1, 0, 2, 0, 100, FLAG.alive]], g: { q: [{ value: 0.5, owner: null }] } };
const mark = (act: number, stage = 1, prog = 10) => ({ act, stage, prog, name: '해안' });

describe('막 고르기', () => {
  it('전역과 막은 실제 캠페인의 것이다', () => {
    expect(ARCS).toEqual({ lastlight: 12, normandy: 6 });
    expect(ACT_NAMES.lastlight).toEqual(STAGES12.map((s) => s.title));
    expect([ACT_NAMES.lastlight.length, ACT_NAMES.normandy.length]).toEqual([12, 6]);
    expect(ARC_NAMES.lastlight).toContain('최후의 불빛');
    expect(actName('normandy', 1)).toMatch(/^1단계 /);
  });
  it('방장이 고르면 모두에게 같은 전역과 막이 보이고, 모두 한편이 된다', async () => {
    const h = await hall(4, 'normandy', 3);
    for (const { c } of h.seats) expect(c.room!.camp).toMatchObject({ arc: 'normandy', act: 3, done: [] });
    expect(new Set(h.room.players.map((p) => p.team))).toEqual(new Set([0]));
    expect(h.seats[0]!.c.camp('lastlight', 9)).toBe(true);
    for (const { c } of h.seats) expect(c.room!.camp).toMatchObject({ arc: 'lastlight', act: 9 });
  });
  it('방장이 아니면 고를 수 없고, 없는 막은 받지 않는다', async () => {
    const h = await hall(2);
    h.seats[1]!.c.camp('normandy', 1);
    expect(h.room.camp).toMatchObject({ arc: 'lastlight', act: 2 });
    for (const bad of [{ arc: 'lastlight', act: 13 }, { arc: 'normandy', act: 7 }, { arc: 'normandy', act: 0 }, { arc: 'toString', act: 1 }, { arc: 'lastlight', act: 1.5 }]) expect(validateMsg(JSON.stringify({ t: 'camp', ...bad })), JSON.stringify(bad)).toBeNull();
  });
  it('맵이나 협동 작전을 고르면 캠페인이 풀리고, 다시 2대2가 된다', async () => {
    const h = await hall(4);
    h.seats[0]!.c.map('hangar' as never);
    h.seats[0]!.c.coop('coast');
    expect([h.room.camp, h.room.coop]).toEqual([undefined, 'coast']);
    h.seats[0]!.c.camp('lastlight', 1);
    expect([h.room.camp?.act, h.room.coop]).toEqual([1, undefined]);
    h.seats[0]!.c.camp('none');
    expect(h.room.camp).toBeUndefined();
    expect(h.room.players.map((p) => p.team).sort()).toEqual([0, 0, 1, 1]);
  });
  it('캠페인 방만 혼자서도 시작한다', async () => {
    const h = await hall(1);
    expect([quorum(h.room), quorum({})]).toEqual([1, 2]);
    h.open();
    h.run(1000);
    expect(h.room.phase).toBe('playing');
    const v = new Hall();
    const a = await v.sit('홀로');
    a.c.map('yard');
    a.c.start();
    expect(v.room.startAt).toBe(0);
  });
  it('서버의 판 번호가 올랐다', () => expect(VERSION).toBe('0.31.0'));
});

describe('전장 소식', () => {
  it('앞장선 사람의 것만 나머지에게 그대로 간다', async () => {
    const h = await hall(3);
    h.open();
    const [a, b, c] = h.seats as [Seat, Seat, Seat];
    expect([a.c.leading, b.c.leading]).toEqual([true, false]);
    a.c.world(mark(2), WORLD);
    for (const s of [b, c]) expect(s.heard.filter((m) => m.t === 'world')).toEqual([{ t: 'world', ...mark(2), w: WORLD, by: a.who.id }]);
    expect(a.heard.some((m) => m.t === 'world')).toBe(false);
    b.c.world(mark(2, 3, 99), WORLD);
    expect([h.room.run!.stage, h.room.run!.prog]).toEqual([1, 10]);
    expect(c.heard.filter((m) => m.t === 'world')).toHaveLength(1);
  });
  it('국면과 진행도가 스냅샷으로 모두에게 간다. 국면은 물러나지 않는다.', async () => {
    const h = await hall(2);
    h.open();
    const [a, b] = h.seats as [Seat, Seat];
    a.c.world(mark(2, 3, 40), WORLD);
    a.c.world(mark(2, 2, 55), WORLD);
    h.run(200);
    expect(b.c.run).toMatchObject({ stage: 3, prog: 55, name: '해안', revives: 0 });
  });
  it('꼴이 어긋나거나 너무 큰 소식은 버린다', () => {
    const row = [1, 0, 0, 0, 0, 100, 1];
    for (const w of [{}, { s: [row] }, { g: { k: [{ a: 1, b: null, c: { d: true } }] } }, { h: [['x', 5, 0, 0]] }]) expect(isWorld(w), JSON.stringify(w)).toBe(true);
    for (const w of [null, [], { s: [[1, 2]] }, { s: [[...row.slice(1), 'x']] }, { s: Array.from({ length: CAMP.rows + 1 }, () => row) }, { g: { 'a b': [] } }, { g: { k: [{ a: [1] }] } }, { g: { k: [{ a: { b: { c: 1 } } }] } }, { g: { k: [{ a: 'x'.repeat(41) }] } }, { h: [['x', 5]] }]) expect(isWorld(w), JSON.stringify(w)?.slice(0, 80)).toBe(false);
    expect([isBlows([['s', 1, 30]]), isBlows([]), isBlows([['s', 1, -1]]), isBlows([['s', 1, 1e9]]), isBlows([['s', 1.5, 1]])]).toEqual([true, false, false, false, false]);
    // 크기는 글을 읽기 전에 문 앞에서 잰다. 전장 소식만 크고 나머지는 예전처럼 짧아야 한다.
    expect(read('worker/src/index.ts')).toContain(`(message.startsWith('{"t":"world"') ? RULES.worldBytes : RULES.maxBytes)) return;`);
    expect([RULES.worldBytes, RULES.maxBytes]).toEqual([CAMP.worldBytes, 1024]);
    expect(encode({ t: 'world', ...mark(1), w: WORLD })).toMatch(/^\{"t":"world"/);
  });
  it('받은 이름으로 새 칸이나 원형을 건드리지 못한다', () => {
    const o = { hp: 5, name: '문', at: { x: 1 }, diedAt: 3, list: [1] };
    expect(pack(o)).toEqual({ hp: 5, name: '문', at: { x: 1 } });
    unpack(o, JSON.parse('{"hp":7,"evil":1,"name":3,"at":{"x":2,"y":9},"list":4,"__proto__":{"bad":1}}'));
    expect(o).toEqual({ hp: 7, name: '문', at: { x: 2 }, diedAt: 3, list: [1] });
    expect(({} as Record<string, unknown>).bad).toBeUndefined();
  });
  it('앞장선 사람이 나가거나 조용하면 다음 사람이 전장을 잇고, 돌아와도 그대로다', async () => {
    const h = await hall(3);
    h.open();
    const [a, b, c] = h.seats as [Seat, Seat, Seat];
    h.run(CAMP.loadMs, () => a.c.world(mark(2), WORLD));
    h.run(CAMP.hushMs - 500);
    expect(a.c.leading).toBe(true);
    h.run(1000);
    expect([a.c.leading, b.c.leading, c.c.leading]).toEqual([false, true, false]);
    a.c.world(mark(2, 5), WORLD);
    expect(h.room.run!.stage).toBe(1);
    h.cut(b);
    h.run(CAMP.hushMs + 500, () => c.c.world(mark(2), WORLD));
    expect([h.room.phase, findPlayer(h.room, h.room.camp!.lead!)!.name]).toEqual(['playing', '가람']);
  });
});

describe('쓰러지고 살리기', () => {
  const near = (h: Hall, x = 2): void => h.seats.forEach((s, i) => void s.c.state({ x: 10 + i * x, y: 1, z: 5, yaw: 0, pitch: 0, life: 100 }));
  it('곁의 동료만, 늦기 전에만 살린다', async () => {
    const h = await hall(2);
    h.open();
    const [a, b] = h.seats as [Seat, Seat];
    a.c.world(mark(2), WORLD);
    near(h, 20);
    b.c.fell();
    h.run(200);
    expect([findPlayer(h.room, b.who.id)!.alive, a.c.players[1]!.alive]).toEqual([false, false]);
    a.c.revive(b.who.id!);
    expect(findPlayer(h.room, b.who.id)!.alive).toBe(false);
    h.run(200);
    near(h);
    a.c.revive(b.who.id!);
    expect(findPlayer(h.room, b.who.id)).toMatchObject({ alive: true, hp: CAMP.hp });
    expect(h.room.run!.revives).toBe(1);
    expect(b.heard.some((m) => m.t === 'revived' && m.id === b.who.id && m.by === a.who.id)).toBe(true);
    b.c.fell();
    h.run(CAMP.graceMs + 200, () => a.c.world(mark(2), WORLD));
    near(h);
    a.c.revive(b.who.id!);
    expect(findPlayer(h.room, b.who.id)!.alive).toBe(false);
    expect(a.c.run!.gone).toEqual([b.who.id]);
  });
  it('국면이 넘어가면 쓰러진 사람도 돌아온다', async () => {
    const h = await hall(2);
    h.open();
    h.seats[0]!.c.world(mark(2, 1), WORLD);
    h.seats[1]!.c.fell();
    h.seats[0]!.c.world(mark(2, 2), WORLD);
    expect(findPlayer(h.room, h.seats[1]!.who.id)!.alive).toBe(true);
  });
  it('모두 쓰러지면 진다. 끊긴 사람은 세지 않는다.', async () => {
    const h = await hall(3);
    h.open();
    h.cut(h.seats[2]!);
    h.seats[0]!.c.fell();
    h.run(200);
    expect(h.room.phase).toBe('playing');
    h.seats[1]!.c.fell();
    h.run(200);
    expect([h.room.phase, h.room.run!.won, h.seats[0]!.c.winner]).toEqual(['ended', false, 1]);
  });
  it('시간이 다 되면 진다', async () => {
    const h = await hall(1);
    h.open();
    h.room.roundEnd = h.t + 300;
    h.run(500, () => h.seats[0]!.c.world(mark(2), WORLD));
    expect([h.room.phase, h.room.run!.won]).toEqual(['ended', false]);
  });
});

describe('막의 끝과 다음', () => {
  it('앞장선 사람의 승패만 듣고, 이기면 다음 막으로 지면 같은 막으로 간다', async () => {
    const h = await hall(2, 'lastlight', 4);
    h.open();
    const [a, b] = h.seats as [Seat, Seat];
    b.c.verdict(true);
    expect(h.room.phase).toBe('playing');
    a.c.verdict(false);
    expect([h.room.phase, b.c.winner]).toEqual(['ended', 1]);
    b.c.next();
    expect(h.room.phase).toBe('ended');
    a.c.next();
    expect([h.room.phase, h.room.camp!.act, h.room.camp!.done]).toEqual(['playing', 4, []]);
    a.c.verdict(true);
    a.c.next();
    for (const { c } of h.seats) expect(c.room!.camp).toMatchObject({ act: 5, done: [4] });
  });
  it('카드 없이 이어지는 막은 소식 하나로 넘어가고 모두의 진행도에 남는다', async () => {
    const h = await hall(2, 'normandy', 1);
    h.open();
    h.seats[0]!.c.world(mark(1, 4, 90), WORLD);
    h.seats[0]!.c.world(mark(2, 1, 0), WORLD);
    expect([h.room.run!.stage, h.room.run!.prog]).toEqual([1, 0]);
    expect(h.seats[1]!.c.room!.camp).toMatchObject({ act: 2, done: [1] });
    h.seats[0]!.c.world(mark(4), WORLD);
    expect(h.room.camp!.act).toBe(2);
  });
  it('마지막 막까지 이기면 로비로 돌아간다', async () => {
    const h = await hall(1, 'normandy', 6);
    h.open();
    h.seats[0]!.c.verdict(true);
    h.seats[0]!.c.next();
    expect(h.room.phase).toBe('lobby');
  });
  it('도는 판에 늦게 들어와도 지금 막과 국면을 안다', async () => {
    const h = await hall(2, 'lastlight', 7);
    h.open();
    h.seats[0]!.c.world(mark(7, 2, 33), WORLD);
    const late = await h.sit('늦둥이');
    h.run(200);
    expect(late.c.room).toMatchObject({ phase: 'playing', camp: { arc: 'lastlight', act: 7 } });
    expect(late.c.run).toMatchObject({ stage: 2, prog: 33 });
    // 전장을 아직 열지 못했으니 자리는 비어 있다
    expect([late.c.me!.x, late.c.me!.z]).toEqual([0, 0]);
  });
});

/* ---------- 진짜 전장 둘을 진짜 방으로 잇는다 (제2전역은 화면 없이 돈다) ---------- */
const map = buildBeach();
const nav = beachNav(map);
class Stage {
  phase = 'title';
  sim = this.make(0);
  readonly camera = {};
  readonly input = { state: idleInput() };
  readonly ended: boolean[] = [];
  private round = 0;
  readonly field = new NormandyField(this as unknown as Game);
  readonly link: CampLink;
  constructor(readonly h: Hall, readonly seat: Seat) {
    this.link = this.field.link = new CampLink(seat.c, this.field, () => h.t);
  }
  private make(from: number): Sim {
    return new Sim(map, nav, 7, false, undefined, (s) => new Mission(s, map, from));
  }
  startMission(from: number): void {
    this.sim = this.make(from);
    this.phase = 'playing';
  }
  resume(): void {}
  placePlayer(): void {}
  finish(win = true): void {
    if (!this.link.settle(win)) return;
    this.phase = 'ended';
    this.ended.push(win);
  }
  step(dt: number): void {
    this.seat.heard.splice(0).forEach((m) => this.link.hear(m));
    const { camp, phase, roundEnd } = this.seat.c.room!;
    if (camp && phase === 'playing' && this.round !== roundEnd) {
      this.round = roundEnd;
      this.link.enter(camp.act, false);
    }
    for (let i = 0; i < 3; i++) {
      this.link.before(dt / 3);
      this.sim.step(dt / 3, this.input.state);
      this.link.after(dt / 3);
      if (this.sim.events.splice(0).some((e) => (e as { t: string }).t === 'done')) this.finish();
    }
  }
  /** 임무의 감춰진 칸까지 본다 */
  get m(): any {
    return this.sim.mission;
  }
  foes(): Soldier[] {
    return this.sim.soldiers.filter((s) => s.team === 'enemy' && s.alive);
  }
  put(p: { x: number; y: number; z: number }): void {
    Object.assign(this.sim.player, { x: p.x, y: p.y, z: p.z, vx: 0, vy: 0, vz: 0 });
  }
}
async function duo(act: number, n = 2): Promise<{ h: Hall; all: Stage[]; go: (ms: number) => void }> {
  const h = await hall(n, 'normandy', act);
  h.open();
  const stages = h.seats.map((s) => new Stage(h, s));
  // 이 시험은 총싸움이 아니라 잇는 일을 본다: 아무도 맞아 쓰러지지 않게 한다
  const go = (ms: number): void => h.run(ms, () => stages.filter((s) => s.seat.sock.readyState === 1).forEach((s) => {
    s.sim.player.spawnAt = s.sim.time;
    s.step(0.1);
  }));
  go(500);
  return { h, all: stages, go };
}

describe('두 사람이 같은 실제 전장에 선다', () => {
  it('같은 단계가 열리고, 적은 앞장선 사람의 것과 번호와 자리가 같다', async () => {
    const { all: [a, b], go } = await duo(4);
    go(2000);
    expect([a!.m.stage, b!.m.stage, b!.sim.frozen]).toEqual([3, 3, true]);
    expect(a!.foes().length).toBeGreaterThan(3);
    expect(b!.foes().map((s) => s.id).sort()).toEqual(a!.foes().map((s) => s.id).sort());
    for (const s of a!.foes()) {
      const q = b!.foes().find((o) => o.id === s.id)!;
      expect(Math.hypot(q.x - s.x, q.z - s.z), s.name).toBeLessThan(2);
      expect([q.name, q.loadout.def.id]).toEqual([s.name, s.loadout.def.id]);
    }
    expect(b!.m.goal).toBe(a!.m.goal);
  });
  it('서로의 몸이 아군 병사로 서고 움직임이 보인다', async () => {
    const { all: [a, b], go } = await duo(4);
    b!.put({ x: -18, y: 3.5, z: 4 });
    go(600);
    const him = a!.sim.soldiers.find((s) => s.id >= 900)!;
    expect([him.name, him.team, Math.round(him.x), Math.round(him.z)]).toEqual(['나래', 'ally', Math.round(b!.sim.player.x), Math.round(b!.sim.player.z)]);
    expect(b!.link.party.map(({ p, at }) => [p.name, !!at])).toEqual([['가람', true]]);
  });
  it('따라간 사람이 쏜 적은 앞장선 사람의 전장에서 쓰러진다', async () => {
    const { all: [a, b], go } = await duo(4);
    go(1000);
    const foe = b!.foes()[0]!;
    b!.sim.damage(foe, 9999, b!.sim.player, false, 'garand');
    expect(a!.foes().some((s) => s.id === foe.id)).toBe(true);
    go(500);
    expect([a!.foes().some((s) => s.id === foe.id), b!.foes().some((s) => s.id === foe.id)]).toEqual([false, false]);
    expect(b!.sim.player.kills).toBe(1);
  });
  it('걸음 밖에서 준 피해도 한 번만 앞장선 사람에게 간다', async () => {
    const { all: [a, b], go } = await duo(4);
    const crates = [a!, b!].map((s) => {
      const crate = { hp: 100 };
      Object.defineProperty(s.field, 'groups', { get: () => ({ z: { list: () => [crate], keys: ['hp'], hurt: (o: typeof crate, d: number) => void (o.hp -= d) } }) });
      return crate;
    });
    go(500);
    crates[1]!.hp -= 30;
    go(1000);
    expect(crates.map((c) => Math.round(c.hp))).toEqual([70, 70]);
  });
  it('따라간 사람의 전장은 스스로 적을 부르거나 국면을 넘기지 않는다', async () => {
    const { all: [a, b], go } = await duo(4);
    const calls = a!.sim.soldiers.length;
    b!.m.next();
    b!.m.wave(6, 0);
    go(300);
    expect([a!.m.stage, b!.m.stage]).toEqual([3, 3]);
    expect(Math.abs(b!.sim.soldiers.length - calls)).toBeLessThan(4);
  });
  it('따라간 사람이 눌러도 일이 되고, 단계가 함께 넘어간다', async () => {
    const { h, all: [a, b], go } = await duo(3);
    b!.put({ ...SITE.charge, y: SITE.charge.y + 0.1 });
    b!.input.state.use = true;
    go(4000);
    b!.input.state.use = false;
    expect(a!.m.carrying).toBe(true);
    go(500);
    expect([b!.m.carrying, b!.m.goal]).toEqual([true, a!.m.goal]);
    a!.m.next();
    go(800);
    expect([a!.m.stage, b!.m.stage, h.room.camp!.act, h.room.camp!.done]).toEqual([3, 3, 4, [3]]);
    expect([a!.field.mark.stage, h.room.run!.stage]).toEqual([1, 1]);
  });
  it('체력이 다하면 쓰러지고, 곁의 동료가 살리면 일어선다', async () => {
    const { all: [a, b], go } = await duo(4);
    a!.put({ x: -19, y: 3.5, z: 1 });
    b!.put({ x: -19, y: 3.5, z: 2.5 });
    go(500);
    expect(b!.link.topple()).toBe(true);
    go(500);
    expect([b!.sim.player.alive, b!.link.felled, b!.sim.player.hp]).toEqual([true, true, 1]);
    expect(b!.link.info!.down!.left).toBeGreaterThan(20);
    expect(a!.link.info!.allyDown).toMatchObject({ name: '나래', can: true });
    expect(a!.link.revive()).toBe(b!.seat.who.id);
    go(300);
    expect([b!.link.felled, a!.link.info!.revives]).toEqual([false, 1]);
    expect(b!.sim.player.hp).toBeGreaterThanOrEqual(CAMP.hp);
  });
  it('둘 다 쓰러지면 둘 다 진 창을 보고, 다시 열면 같은 단계다', async () => {
    const { h, all: [a, b], go } = await duo(4);
    a!.link.topple();
    b!.link.topple();
    go(500);
    expect([a!.ended, b!.ended]).toEqual([[false], [false]]);
    expect([a!.link.opener, b!.link.opener]).toEqual([true, false]);
    a!.seat.c.next();
    go(500);
    expect([a!.phase, b!.phase, a!.m.stage, b!.m.stage, h.room.phase]).toEqual(['playing', 'playing', 3, 3, 'playing']);
    expect(b!.link.felled).toBe(false);
  });
  it('앞장선 사람이 이기면 둘 다 이긴 창을 본다. 따라간 사람 혼자서는 끝내지 못한다.', async () => {
    const { h, all: [a, b], go } = await duo(6);
    b!.finish();
    expect(b!.phase).toBe('playing');
    a!.finish();
    go(300);
    expect([a!.ended, b!.ended, h.room.camp!.done]).toEqual([[true], [true], [6]]);
  });
  it('앞장선 사람이 나가면 남은 사람의 전장이 이어진다', async () => {
    const { h, all: [a, b], go } = await duo(4);
    go(1500);
    h.cut(a!.seat);
    go(CAMP.loadMs + 2000);
    expect([b!.link.lead, b!.sim.frozen, b!.link.company]).toEqual([true, false, false]);
    const at = b!.m.t;
    const was = b!.foes().map((s) => ({ s, x: s.x, z: s.z }));
    go(4000);
    expect(b!.m.t).toBeGreaterThan(at + 3);
    expect(was.some(({ s, x, z }) => !s.alive || Math.hypot(s.x - x, s.z - z) > 0.3)).toBe(true);
    b!.m.next();
    go(300);
    expect([b!.m.stage, h.room.camp!.act]).toEqual([4, 5]);
  });
  it('네 사람이 함께 서도 서로 다른 몸이다', async () => {
    const { all } = await duo(2, 4);
    for (const s of all) expect(new Set(s.sim.soldiers.filter((q) => q.id >= 900).map((q) => q.name)).size).toBe(3);
  });
});

describe('두 전장이 기대는 규칙의 이름', () => {
  it('제2전역의 임무에 그 함수들이 있다', () => {
    const { m } = new Stage(new Hall(), { c: new MpClient({}, {} as never) } as Seat);
    for (const k of ['next', 'enter', 'emit', 'say', 'aim', 'hold', 'near', 'reinforce', 'wave', 'foe', 'run', 'crewStep', 'hop', 'follow', 'ride', 'beach', 'stand', 'minefield', 'barrage', 'cut', 'step']) expect(typeof m[k], k).toBe('function');
    for (const k of ['cues', 'runners', 'shells', 'riders', 'heroes', 'crews', 'taken', 'smokes', 'marks', 'step_', 'stepT', 'shellT', 'timer', 'fuse', 'carrying', 'open', 'wrecked', 'overAt']) expect(k in m, k).toBe(true);
  });
  // 본편의 막은 화면 없이 설 수 없으니 이름이 그 파일에 그대로 있는지만 본다
  it.each([
    ['src/core/sim.ts', ['judge', 'startUplink', 'addBot', 'captureStage']],
    ['src/core/aa.ts', ['launch']], ['src/core/airdrop.ts', ['release']],
    ['src/core/bomber.ts', ['launch', 'wound', 'damageFormation', 'hurt', 'drop', 'approach']],
    ['src/core/drop.ts', ['doom', 'hurt', 'jump']],
    ['src/core/dogfight.ts', ['launch', 'damage', 'hurt', 'pilot', 'make']],
    ['src/core/tank.ts', ['damage', 'strike', 'batter', 'stepMate', 'hurtMate', 'stepFeet', 'wound', 'stepGate']],
    ['src/core/breach.ts+src/core/cqb.ts', ['secure', 'hunt', 'gun', 'listen', 'move', 'breach']],
    ['src/core/atslat.ts+src/core/antitank.ts', ['flow', 'plate', 'hurt', 'scorch']],
  ] as const)('%s', (file, names) => {
    const src = file.split('+').map(read).join('\n');
    for (const n of names) expect(src, n).toMatch(new RegExp(`^ {2}(private |override |protected |readonly )*${n}(<[^>]*>)?\\(`, 'm'));
  });
});

/* ---------- 로비와 옛 서버 ---------- */
class El {
  value = '';
  textContent = '';
  innerHTML = '';
  hidden = false;
  open = false;
  disabled = false;
  dataset: Record<string, string> = {};
  attrs: Record<string, string> = {};
  style = { setProperty: () => {} };
  classList = { toggle: () => false, add: () => {}, remove: () => {}, contains: () => false };
  private on = new Map<string, ((e: unknown) => void)[]>();
  private kids: El[] | undefined;
  get children(): El[] {
    return (this.kids ??= [new El(), new El(), new El()]);
  }
  addEventListener(t: string, f: (e: unknown) => void): void {
    this.on.set(t, [...(this.on.get(t) ?? []), f]);
  }
  fire(t: string): void {
    for (const f of this.on.get(t) ?? []) f({ preventDefault: () => {}, stopPropagation: () => {} });
  }
  setAttribute(k: string, v: string): void {
    this.attrs[k] = v;
  }
  getAttribute(k: string): string | null {
    return this.attrs[k] ?? null;
  }
  removeAttribute(k: string): void {
    delete this.attrs[k];
  }
  querySelector(): El {
    return new El();
  }
  querySelectorAll(): El[] {
    return [];
  }
  append(): void {}
  replaceChildren(): void {}
  showModal(): void {
    this.open = true;
  }
  close(): void {
    this.open = false;
    this.fire('close');
  }
  focus(): void {}
}
describe('로비', () => {
  let els: Map<string, El>;
  let mp: MpSession;
  let h: Hall;
  let sock: Sock;
  let sent: string[];
  const $ = (id: string): El => els.get(id) ?? (els.set(id, new El()), els.get(id)!);
  const settle = async (): Promise<void> => {
    for (let i = 0; i < 12; i++) await Promise.resolve();
  };
  beforeEach(() => {
    vi.useFakeTimers();
    els = new Map();
    h = new Hall();
    sent = [];
    vi.stubGlobal('document', { getElementById: $, addEventListener: () => {}, createElement: () => new El(), body: new El(), hidden: false, pointerLockElement: null });
    vi.stubGlobal('addEventListener', () => {});
    vi.stubGlobal('location', { hash: '', pathname: '/', search: '', origin: 'http://x' });
    vi.stubGlobal('history', { state: null, replaceState: () => {} });
    vi.stubGlobal('fetch', async () => ({ json: async () => ({ ok: true, code: 'ABCD', exists: true, players: [], max: 4 }) }));
    vi.stubGlobal('navigator', {});
    vi.stubGlobal('WebSocket', class {
      readyState = 0;
      onopen = null;
      onmessage = null;
      onclose = null;
      constructor(readonly url: string) {
        sock = this as unknown as Sock;
        h.seats[0] = { who: makeSession(), heard: [], sock } as unknown as Seat;
      }
      send(t: string): void {
        sent.push(t);
      }
      close(): void {}
    });
    mp = new MpSession({ sound: { ui: () => {}, hush: () => {} } as unknown as Sound, mobile: false, guard: () => {}, show: () => {} });
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });
  /** 보낸 글이 다 떨어질 때까지 서버가 답한다 */
  const serve = (): void => {
    for (let t = sent.shift(); t; t = sent.shift()) h.take(h.seats[0]!, t);
  };
  const create = async (): Promise<void> => {
    const code = mp.create();
    await settle();
    expect(await code).toBe('ABCD');
    sock.readyState = 1;
    sock.onopen!();
    serve();
  };
  it('전역 탭 둘과 막 단추 열여덟 개가 있다', () => {
    const ids = [...($('mp-acts-lastlight').innerHTML + $('mp-acts-normandy').innerHTML).matchAll(/data-testid="([^"]+)"/g)].map((m) => m[1]);
    expect(ids).toEqual([...Array.from({ length: 12 }, (_, i) => `mp-coop-act-${i + 1}`), ...Array.from({ length: 6 }, (_, i) => `mp-coop-normandy-${i + 1}`)]);
    const html = read('index.html');
    for (const id of ['mp-coop-arc1', 'mp-coop-arc2-normandy', 'mp-fullscreen', 'mp-fullscreen-battle', 'mp-create', 'mp-code-input', 'mp-join', 'mp-code', 'mp-start', 'mp-map-note']) expect(html.split(`data-testid="${id}"`), id).toHaveLength(2);
  });
  it('방을 열기 전에 고른 막이 새 방에 그대로 들어가고 안내에 적힌다', async () => {
    mp.open();
    mp.offer();
    $('mp-coop-normandy-4').fire('click');
    expect(mp.state()!.pick).toMatchObject({ arc: 'normandy', act: 4 });
    await create();
    expect(h.room.camp).toMatchObject({ arc: 'normandy', act: 4 });
    expect(mp.state()).toMatchObject({ mode: 'campaign', arc: 'normandy', act: 4, actName: actName('normandy', 4), role: 'host', count: 1, cleared: [], stageCount: 6, phase: 'lobby', down: null, revives: 0 });
    expect($('mp-map-note').textContent).toContain(actName('normandy', 4));
    expect($('mp-start').disabled).toBe(false);
    $('mp-coop-act-11').fire('click');
    serve();
    expect(h.room.camp).toMatchObject({ arc: 'lastlight', act: 11 });
  });
  it('캠페인을 모르는 옛 서버에서는 까닭을 말하고 협동 작전으로 바꾼다', async () => {
    h.deaf.add('camp');
    mp.open();
    mp.offer();
    await create();
    expect([h.room.camp, h.room.coop]).toEqual([undefined, 'coast']);
    expect(mp.state()).toMatchObject({ mode: 'coop', arc: null, conn: 'connected' });
    expect($('mp-notice').textContent).toContain('이 서버는 아직');
  });
  it('2대2로 연 방에는 캠페인을 밀어 넣지 않는다', async () => {
    mp.open();
    await create();
    expect([h.room.camp, h.room.map, mp.state()!.mode]).toEqual([undefined, 'yard', 'versus']);
  });
  it('방 없이 바로 시작하면 혼자이고 앞장선 사람이다', () => {
    const ran: number[] = [];
    expect(mp.startSolo('lastlight', 13, () => true)).toBe(false);
    expect(mp.startSolo('lastlight', 7, (act) => ran.push(act) > 0)).toBe(true);
    expect([ran, mp.solo]).toEqual([[7], 'lastlight']);
  });
  it('두 페이지 모두 검증용 시작과 전체 화면 상태를 내놓는다', () => {
    for (const f of ['src/game.ts', 'normandy/src/game.ts']) {
      expect(read(f), f).toMatch(/^ {4}coopSoloStart: \(/m);
      expect(read(f), f).toMatch(/^ {6}fullscreen: fullscreen\.state\(\)/m);
      expect(read(f), f).toMatch(/^ {6}mp: this\.(mp|coop)\.state\(\)/m);
    }
  });
});

describe('이름표', () => {
  it('제1전역의 막 수가 실제와 같다', () => {
    const html = read('index.html');
    expect(html).toContain(`제1전역: 최후의 불빛 (1~${STAGES12.length}막)`);
    expect(html).not.toContain('(1~10막)');
  });
});

describe('전체 화면', () => {
  /** how: 진짜로 되는지, 거절하는지, 아예 없는지 */
  const screen = (how: 'real' | 'refuse' | 'none', touched = true) => {
    const s = { on: false, fake: false, asked: 0, poke: () => {} };
    const env: FullEnv = {
      full: () => s.on,
      enter: how === 'none' ? undefined : async () => {
        s.asked++;
        if (how === 'refuse') throw new TypeError('막혔다');
        s.on = true;
      },
      leave: async () => void (s.on = false),
      touched: () => touched,
      mimic: (v) => void (s.fake = v),
      watch: (f) => void (s.poke = f),
    };
    return { s, f: new Fullscreen(env) };
  };
  it('되는 곳에서는 진짜로 여닫는다', async () => {
    const { s, f } = screen('real');
    expect(f.state()).toEqual({ supported: true, active: false });
    expect([await f.toggle(), s.on, f.active]).toEqual([true, true, true]);
    expect([await f.toggle(), s.on, s.fake]).toEqual([false, false, false]);
  });
  it.each(['refuse', 'none'] as const)('막힌 곳(%s)에서는 던지지 않고 흉내로 여닫는다', async (how) => {
    const { s, f } = screen(how);
    expect(f.supported).toBe(how === 'refuse');
    expect([await f.toggle(), s.on, s.fake]).toEqual([true, false, true]);
    expect([await f.toggle(), s.fake]).toEqual([false, false]);
  });
  it('전투가 시작될 때는 조용히 시도만 하고, 안 되면 흉내도 내지 않는다', async () => {
    const no = screen('refuse');
    await no.f.attempt();
    expect([no.s.asked, no.f.active]).toEqual([1, false]);
    const cold = screen('real', false);
    await cold.f.attempt();
    expect(cold.s.asked).toBe(0);
  });
  it('전투가 켠 것만 나갈 때 끄고, 손으로 켠 것은 둔다', async () => {
    const a = screen('real');
    await a.f.attempt();
    await a.f.release();
    expect(a.s.on).toBe(false);
    await a.f.toggle();
    await a.f.release();
    expect(a.s.on).toBe(true);
  });
  it('단추의 모양은 Esc로 나가도 따라간다', async () => {
    const { s, f } = screen('real');
    const b = new El();
    f.bind(b as unknown as HTMLElement);
    b.fire('click');
    for (let i = 0; i < 4; i++) await Promise.resolve();
    expect(b.attrs).toEqual({ 'aria-pressed': 'true', 'aria-label': '전체 화면 끄기' });
    s.on = false;
    s.poke();
    expect(b.attrs['aria-pressed']).toBe('false');
  });
  it('웹킷 이름만 있는 브라우저도 알아본다', async () => {
    const d = { documentElement: { classList: { toggle: vi.fn() }, webkitRequestFullscreen: vi.fn(() => void Object.assign(d, { webkitFullscreenElement: {} })) }, addEventListener: () => {} };
    vi.stubGlobal('document', d);
    vi.stubGlobal('navigator', {});
    expect(fullscreen.state()).toEqual({ supported: true, active: false });
    expect(await fullscreen.toggle()).toBe(true);
    vi.unstubAllGlobals();
  });
});

describe('글의 꼴', () => {
  it('새 글이 갔다 와도 그대로다', () => {
    for (const m of [{ t: 'camp', arc: 'lastlight', act: 3 }, { t: 'foe', hits: [['s', 3, 40]] }, { t: 'verdict', win: true }, { t: 'fell' }, { t: 'world', ...mark(2), w: WORLD }] as ClientMsg[]) expect(validateMsg(encode(m))).toEqual(m);
    expect(decode(encode({ t: 'world', ...mark(2), w: WORLD, by: 'x' }))).toMatchObject({ t: 'world', by: 'x' });
  });
});
