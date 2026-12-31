import { afterEach, describe, expect, it, vi } from 'vitest';
import { mulberry32 } from '../src/core/math';
import { BACKOFF, browserEnv, GIVE_UP_MS, MISS_MAX, MpClient, PING_MS, STATE_MS, type Conn, type MpEnv, type Sock } from '../src/mp/client';
import { encode, type ClientMsg, type ServerMsg } from '../src/mp/protocol';
import { applyMessage, buildSnap, disconnect, findPlayer, makeRoom, makeSession, tickRound, validateMsg, type Room, type Session } from '../src/mp/roomcore';

/** 가짜 시계. later로 건 일을 시각 순서로 부른다. */
class Clock {
  t = 0;
  private n = 0;
  private jobs = new Map<number, { at: number; f: () => void }>();
  later = (f: () => void, ms: number): number => (this.jobs.set(++this.n, { at: this.t + ms, f }), this.n);
  cancel = (id: unknown): void => void this.jobs.delete(id as number);
  get pending(): number {
    return this.jobs.size;
  }
  run(ms: number): void {
    const end = this.t + ms;
    for (;;) {
      const next = [...this.jobs].filter(([, j]) => j.at <= end).sort((a, b) => a[1].at - b[1].at || a[0] - b[0])[0];
      if (!next) break;
      this.jobs.delete(next[0]);
      this.t = next[1].at;
      next[1].f();
    }
    this.t = end;
  }
}
class Wire implements Sock {
  readyState = 0;
  onopen: (() => void) | null = null;
  onmessage: ((e: { data: unknown }) => void) | null = null;
  onclose: ((e: { code: number }) => void) | null = null;
  onerror: (() => void) | null = null;
  readonly sent: ClientMsg[] = [];
  closed: number | undefined;
  constructor(readonly path: string) {}
  send(text: string): void {
    if (this.readyState !== 1) throw new Error('열리지 않은 소켓');
    this.sent.push(JSON.parse(text) as ClientMsg);
  }
  close(code?: number): void {
    this.readyState = 3;
    this.closed = code;
  }
  open(): void {
    this.readyState = 1;
    this.onopen?.();
  }
  say(m: ServerMsg): void {
    this.onmessage?.({ data: encode(m) });
  }
  drop(code = 1006): void {
    this.readyState = 3;
    this.onclose?.({ code });
  }
  of<K extends ClientMsg['t']>(t: K): Extract<ClientMsg, { t: K }>[] {
    return this.sent.filter((m) => m.t === t) as Extract<ClientMsg, { t: K }>[];
  }
}
interface Rig {
  c: MpClient;
  clock: Clock;
  wires: Wire[];
  wire: Wire;
  tokens: Map<string, string>;
  http: { path: string; method: string }[];
  answer: (path: string) => unknown;
  conns: Conn[];
  events: string[];
}
const flush = async (): Promise<void> => {
  for (let i = 0; i < 6; i++) await Promise.resolve();
};
function rig(): Rig {
  const clock = new Clock();
  const r = { clock, wires: [], tokens: new Map(), http: [], conns: [], events: [] } as unknown as Rig;
  r.answer = (path) => (path === '/rooms' ? { ok: true, code: 'WXYZ', mode: '2v2', max: 4, ttlSec: 120 } : { ok: true, code: 'ABCD', exists: true, phase: 'lobby', players: [{}], max: 4 });
  const env: MpEnv = {
    http: async (path, init) => {
      r.http.push({ path, method: init?.method ?? 'GET' });
      const a = r.answer(path);
      if (a instanceof Error) throw a;
      return a;
    },
    socket: (path) => {
      const w = new Wire(path);
      r.wires.push(w);
      return w;
    },
    now: () => clock.t,
    later: clock.later,
    cancel: clock.cancel,
    token: (code, v) => (v && r.tokens.set(code, v), r.tokens.get(code) ?? null),
  };
  r.c = new MpClient({ change: () => r.conns.at(-1) !== r.c?.conn && r.c && r.conns.push(r.c.conn), event: (m) => r.events.push(m.t) }, env);
  Object.defineProperty(r, 'wire', { get: () => r.wires.at(-1) });
  return r;
}
/** 진짜 규칙(roomcore)으로 답하는 방 */
class FakeRoom {
  readonly room: Room = makeRoom('ABCD', 0);
  readonly rng = mulberry32(1);
  readonly other: Session = makeSession();
  constructor(private readonly r: Rig) {
    applyMessage(this.room, this.other, 0, { t: 'join', name: '상대' }, this.rng);
  }
  /** 지금 소켓이 보낸 것 가운데 아직 처리하지 않은 것을 처리한다 */
  private seen = new Map<Wire, { n: number; who: Session }>();
  pump(): void {
    const w = this.r.wire;
    const s = this.seen.get(w) ?? { n: 0, who: makeSession() };
    this.seen.set(w, s);
    for (; s.n < w.sent.length; s.n++) for (const o of applyMessage(this.room, s.who, this.r.clock.t, validateMsg(JSON.stringify(w.sent[s.n]))!, this.rng)) if (o.msg && o.to !== 'others') w.say(o.msg);
  }
  say(msgs: { msg?: ServerMsg }[]): void {
    for (const o of msgs) if (o.msg) this.r.wire.say(o.msg);
  }
}
async function joined(): Promise<Rig & { server: FakeRoom }> {
  const r = rig();
  const server = new FakeRoom(r);
  const done = r.c.join('ABCD', '철벽');
  await flush();
  expect(await done).toBe(true);
  r.wire.open();
  server.pump();
  return Object.assign(r, { server });
}

describe('들어가기', () => {
  it('처음에는 idle이고 보내지 않는다', () => {
    const { c, clock, wires } = rig();
    expect(c.conn).toBe('idle');
    expect([c.start(), c.fire({ x: 0, y: 0, z: 1 }), c.state({ x: 0, z: 0, yaw: 0, pitch: 0 })]).toEqual([false, false, false]);
    expect([wires.length, clock.pending]).toEqual([0, 0]);
  });
  it('방을 만들면 POST /rooms 뒤에 그 코드로 건다', async () => {
    const r = rig();
    const done = r.c.create('철벽');
    expect(r.c.conn).toBe('connecting');
    expect(await done).toBe('WXYZ');
    expect(r.http).toEqual([{ path: '/rooms', method: 'POST' }]);
    expect(r.wire.path).toBe('/ws?code=WXYZ');
    expect(r.wire.sent).toEqual([]);
    r.wire.open();
    expect(r.wire.sent).toEqual([{ t: 'join', name: '철벽' }]);
  });
  it('코드로 들어가면 방부터 확인하고 join을 첫 메시지로 보낸다', async () => {
    const r = await joined();
    expect(r.http[0]).toEqual({ path: '/rooms/ABCD', method: 'GET' });
    expect(r.wire.sent[0]).toEqual({ t: 'join', name: '철벽' });
    expect(r.c.conn).toBe('connected');
    expect(r.c.you).toMatchObject({ name: '철벽', team: 1, slot: 1 });
    expect(r.c.players.map((p) => p.name)).toEqual(['상대', '철벽']);
    expect(r.c.me!.team).toBe(1);
    expect(r.conns).toEqual(['connecting', 'connected']);
  });
  it.each<[string, (r: Rig) => void, string]>([
    ['없는 방', (r) => (r.answer = () => ({ ok: true, exists: false })), 'not_found'],
    ['가득 찬 방', (r) => (r.answer = () => ({ ok: true, exists: true, players: [1, 2, 3, 4], max: 4 })), 'full'],
    ['닿지 않는 서버', (r) => (r.answer = () => new Error('net')), 'offline'],
    ['엉뚱한 답', (r) => (r.answer = () => ({ hello: 1 })), 'offline'],
  ])('%s이면 소켓을 열지 않는다', async (_, set, reason) => {
    const r = rig();
    set(r);
    expect(await r.c.join('ABCD', '가')).toBe(false);
    expect([r.c.conn, r.c.reason, r.wires.length]).toEqual(['closed', reason, 0]);
  });
  it('꼴이 틀린 코드는 묻지도 않는다', async () => {
    const r = rig();
    expect(await r.c.join('AB0', '가')).toBe(false);
    expect([r.c.reason, r.http.length]).toEqual(['not_found', 0]);
  });
  it('방을 만들지 못하면 offline이다', async () => {
    const r = rig();
    r.answer = () => ({ ok: false, error: 'busy' });
    expect(await r.c.create('가')).toBeNull();
    expect([r.c.conn, r.c.reason]).toEqual(['closed', 'offline']);
  });
  it('가득 찬 방이라도 내 열쇠가 있으면 돌아간다', async () => {
    const r = rig();
    r.tokens.set('ABCD', 'a'.repeat(32));
    r.answer = () => ({ ok: true, exists: true, players: [1, 2, 3, 4], max: 4 });
    expect(await r.c.join('ABCD', '가')).toBe(true);
    r.wire.open();
    expect(r.wire.sent[0]).toEqual({ t: 'join', name: '가', token: 'a'.repeat(32) });
  });
  it('서버가 4001로 닫으면 가득 찬 것이고 다시 걸지 않는다', async () => {
    const r = rig();
    await r.c.join('ABCD', '가');
    r.wire.open();
    r.wire.say({ t: 'error', code: 'full' });
    r.wire.drop(4001);
    expect([r.c.conn, r.c.reason]).toEqual(['closed', 'full']);
    r.clock.run(60_000);
    expect(r.wires).toHaveLength(1);
  });
  it('처음부터 소켓이 열리지 않으면 offline이다', async () => {
    const r = rig();
    await r.c.join('ABCD', '가');
    r.wire.drop();
    expect([r.c.conn, r.c.reason]).toEqual(['closed', 'offline']);
  });
  it('늦게 온 앞의 답이 나중에 고른 방을 덮지 않는다', async () => {
    const r = rig();
    const first = r.c.create('가');
    const second = r.c.join('ABCD', '가');
    expect(await first).toBeNull();
    expect(await second).toBe(true);
    expect(r.wires.map((w) => w.path)).toEqual(['/ws?code=ABCD']);
  });
});

describe('10Hz 송신', () => {
  const pose = { x: 1, z: 2, yaw: 0.5, pitch: 0 };
  it.each([60, 144, 30])('화면이 초당 %d번 불러도 초당 열 번이다', async (hz) => {
    const { c, clock, wire } = await joined();
    for (let i = 0; i < hz * 5; i++) {
      clock.run(1000 / hz);
      c.state(pose);
    }
    expect(wire.of('state').length).toBeGreaterThanOrEqual(48);
    expect(wire.of('state').length).toBeLessThanOrEqual(51);
  });
  it('100ms 안에 또 부르면 보내지 않는다', async () => {
    const { c, clock } = await joined();
    expect(c.state(pose)).toBe(true);
    clock.run(STATE_MS - 1);
    expect(c.state(pose)).toBe(false);
    clock.run(1);
    expect(c.state(pose)).toBe(true);
  });
  it('오래 쉬었다고 몰아 보내지 않는다', async () => {
    const { c, clock, wire } = await joined();
    c.state(pose);
    clock.run(5000);
    for (let i = 0; i < 10; i++) c.state(pose);
    expect(wire.of('state')).toHaveLength(2);
  });
  it('자세만 싣는다', async () => {
    const { c, wire } = await joined();
    c.state({ ...pose, hp: 5 } as never);
    expect(wire.of('state')[0]).toEqual({ t: 'state', ...pose });
  });
  it('끊긴 동안에는 보내지 않는다', async () => {
    const { c, wire } = await joined();
    wire.drop();
    expect([c.state(pose), c.hit('x'), c.fire({ x: 0, y: 0, z: 1 }), c.respawn(), c.start(), c.again()]).toEqual(Array(6).fill(false));
  });
  it('사격과 명중은 정한 꼴로 나간다', async () => {
    const { c, wire } = await joined();
    c.fire({ x: 0, y: 0, z: -1 });
    c.hit('abc');
    c.hit('abc', 20);
    expect(wire.sent.slice(-3)).toEqual([{ t: 'fire', dx: 0, dy: 0, dz: -1 }, { t: 'hit', to: 'abc', dmg: 34 }, { t: 'hit', to: 'abc', dmg: 20 }]);
  });
});

describe('핑', () => {
  it('2초마다 재고 왕복 시간을 ms로 적는다', async () => {
    const r = await joined();
    expect(r.wire.of('ping')).toHaveLength(1);
    r.clock.run(37);
    r.wire.say({ t: 'pong', c: 0, pings: [[r.c.you!.id, 0], [r.server.other.id!, 88]] });
    expect(r.c.pingMs).toBe(37);
    expect(r.c.players.map((p) => p.pingMs)).toEqual([88, 37]);
    r.clock.run(PING_MS);
    expect(r.wire.of('ping')).toHaveLength(2);
    expect(r.wire.of('ping')[1]).toMatchObject({ ms: 37 });
  });
  it('답이 세 번 없으면 선이 죽은 것으로 본다', async () => {
    const r = await joined();
    r.clock.run(PING_MS * (MISS_MAX - 1));
    expect(r.c.conn).toBe('connected');
    r.clock.run(PING_MS * 2);
    expect(r.c.conn).toBe('reconnecting');
    expect(r.wires[0]!.closed).toBe(1000);
  });
  it('아무 소식이라도 오면 살아 있는 것이다', async () => {
    const r = await joined();
    for (let i = 0; i < 20; i++) {
      r.clock.run(PING_MS);
      r.wire.say({ t: 'snap', seq: i + 1, ts: 0, players: [] });
    }
    expect(r.c.conn).toBe('connected');
  });
});

describe('재접속', () => {
  it('0.5·1·2·4초로 늘려 가며 걸고 20초 안에 그만둔다', async () => {
    const r = await joined();
    const t0 = r.clock.t;
    const at: number[] = [];
    r.wire.drop();
    expect(r.c.conn).toBe('reconnecting');
    while (r.c.conn === 'reconnecting') {
      const n = r.wires.length;
      r.clock.run(10);
      if (r.wires.length > n) {
        at.push(r.clock.t - t0);
        r.wire.drop();
      }
    }
    expect(BACKOFF).toEqual([500, 1000, 2000, 4000]);
    expect(at).toEqual([500, 1500, 3500, 7500, 11_500, 15_500, 19_500]);
    expect([r.c.conn, r.c.reason]).toEqual(['lost', 'lost']);
    expect(r.clock.t - t0).toBeLessThanOrEqual(GIVE_UP_MS);
    r.clock.run(60_000);
    expect(r.wires).toHaveLength(8);
  });
  it('같은 열쇠로 돌아가 자리와 점수를 되찾는다', async () => {
    const r = await joined();
    const { id } = r.c.you!;
    const { token } = findPlayer(r.server.room, id)!;
    findPlayer(r.server.room, id)!.score = 7;
    expect(r.tokens.get('ABCD')).toBe(token);
    disconnect(r.server.room, id, r.clock.t);
    r.wire.drop();
    r.clock.run(500);
    r.wire.open();
    expect(r.wire.sent[0]).toEqual({ t: 'join', name: '철벽', token });
    r.server.pump();
    expect([r.c.conn, r.c.you!.id, r.c.me!.score]).toEqual(['connected', id, 7]);
    expect(r.server.room.players).toHaveLength(2);
    expect(r.conns).toEqual(['connecting', 'connected', 'reconnecting', 'connected']);
  });
  it('한 번 돌아오면 간격과 20초를 처음부터 센다', async () => {
    const r = await joined();
    for (let i = 0; i < 6; i++) {
      r.wire.drop();
      r.clock.run(500);
      expect(r.wires).toHaveLength(i + 2);
      r.wire.open();
      r.server.pump();
      r.clock.run(6000 / 4);
      expect(r.c.conn).toBe('connected');
    }
  });
  it('그 사이에 방이 지워졌으면 바로 포기한다', async () => {
    const r = await joined();
    r.answer = () => ({ ok: true, exists: false });
    r.wire.drop();
    r.clock.run(500);
    r.wire.drop();
    await flush();
    expect([r.c.conn, r.c.reason]).toEqual(['lost', 'lost']);
  });
  it.each([[4000, 'replaced'], [4008, 'rate'], [4001, 'full']])('%d로 닫히면 되돌아가지 않는다', async (code, reason) => {
    const r = await joined();
    r.wire.drop(code);
    expect([r.c.conn, r.c.reason]).toEqual(['closed', reason]);
    r.clock.run(30_000);
    expect(r.wires).toHaveLength(1);
  });
  it('걸리지 않는 소켓은 6초에 버리고 다시 건다', async () => {
    const r = await joined();
    r.wire.drop();
    r.clock.run(500);
    r.clock.run(6000);
    expect(r.wires[1]!.closed).toBe(1000);
    r.clock.run(1000);
    expect(r.wires).toHaveLength(3);
  });
  it('버린 소켓의 뒤늦은 소식은 듣지 않는다', async () => {
    const r = await joined();
    const old = r.wire;
    r.c.offline();
    r.clock.run(500);
    r.wire.open();
    r.server.pump();
    old.drop();
    expect([r.c.conn, r.wires.length]).toEqual(['connected', 2]);
  });
  it('offline은 바로 재접속으로, wake는 기다리지 않고 건다', async () => {
    const r = await joined();
    r.c.offline();
    expect(r.c.conn).toBe('reconnecting');
    r.clock.run(500);
    r.wire.drop();
    r.clock.run(100);
    const n = r.wires.length;
    r.c.wake();
    expect(r.wires).toHaveLength(n + 1);
    r.wire.open();
    r.server.pump();
    expect(r.c.conn).toBe('connected');
    r.c.wake();
    expect(r.wires).toHaveLength(n + 1);
  });
});

describe('나가기', () => {
  it('leave를 보내고 타이머를 남기지 않는다', async () => {
    const r = await joined();
    r.c.leave();
    expect(r.wire.sent.at(-1)).toEqual({ t: 'leave' });
    expect([r.c.conn, r.c.you, r.c.room, r.c.players.length, r.clock.pending]).toEqual(['idle', null, null, 0, 0]);
  });
  it('재접속을 기다리는 중에 나가면 다시 걸지 않는다', async () => {
    const r = await joined();
    r.wire.drop();
    r.c.leave();
    r.clock.run(30_000);
    expect([r.wires.length, r.c.conn]).toEqual([1, 'idle']);
  });
  it('두 번 나가도 된다', () => {
    const { c, conns } = rig();
    c.leave();
    c.leave();
    expect([c.conn, conns.length]).toEqual(['idle', 0]);
  });
});

describe('방의 모습', () => {
  async function battle() {
    const r = await joined();
    r.c.start();
    r.server.pump();
    expect(r.c.countdown).toBeCloseTo(3);
    r.clock.run(3000);
    r.server.say(tickRound(r.server.room, r.clock.t));
    return r;
  }
  it('카운트다운이 끝나면 판이 열리고 시간이 준다', async () => {
    const r = await battle();
    expect([r.c.room!.phase, r.c.countdown, r.c.timeLeft]).toEqual(['playing', 0, 180]);
    r.clock.run(1500);
    expect(r.c.timeLeft).toBeCloseTo(178.5);
  });
  it('스냅샷은 번호가 오를 때만 듣고, 그릴 때는 보간한다', async () => {
    const r = await battle();
    const him = findPlayer(r.server.room, r.server.other.id)!;
    const p = r.c.players.find((q) => q.id === him.id)!;
    him.x = -10;
    r.wire.say(buildSnap(r.server.room, 0));
    r.clock.run(100);
    him.x = -8;
    const snap = buildSnap(r.server.room, 0);
    r.wire.say(snap);
    r.clock.run(50);
    expect(r.c.pose(p).x).toBeCloseTo(-9);
    r.wire.say({ ...snap, players: [[him.id, 99, 0, 0, 0, 1, 0, 9]] });
    expect([p.x, p.hp, p.alive]).toEqual([-8, 100, true]);
  });
  it('다운은 점수와 킬을 올리고, 부활하면 스폰으로 바로 옮긴다', async () => {
    const r = await battle();
    const him = r.server.other.id!;
    for (const hp of [66, 32, 0]) r.wire.say({ t: 'hit', by: r.c.you!.id, to: him, dmg: 34, hp });
    r.wire.say({ t: 'down', id: him, by: r.c.you!.id });
    const p = r.c.players.find((q) => q.id === him)!;
    expect([p.alive, p.hp, p.deaths, r.c.me!.kills, r.c.room!.scores]).toEqual([false, 0, 1, 1, [0, 1]]);
    r.wire.say({ t: 'snap', seq: r.c.seq + 1, ts: 0, players: [[him, 3, 3, 0, 0, 0, 0, 0]] });
    r.wire.say({ t: 'respawn', id: him, x: -15, z: -4 });
    expect([p.alive, p.hp, r.c.pose(p).x]).toEqual([true, 100, -15]);
    expect(r.events).toEqual(expect.arrayContaining(['hit', 'down', 'respawn', 'snap']));
  });
  it('끝나면 이긴 팀을, 다시 로비면 0점을 보인다', async () => {
    const r = await battle();
    r.c.me!.kills = 3;
    r.wire.say({ t: 'end', scores: [2, 5], winner: 1 });
    expect([r.c.room!.phase, r.c.room!.scores, r.c.winner]).toEqual(['ended', [2, 5], 1]);
    r.wire.say({ t: 'phase', phase: 'lobby', scores: [0, 0], countdown: 0, roundEnd: 0, ts: r.clock.t });
    expect([r.c.room!.phase, r.c.me!.kills]).toEqual(['lobby', 0]);
  });
  it('joined는 있던 사람을 고치고, left는 뺀다', async () => {
    const r = await joined();
    const him = r.c.players[0]!;
    const { buf: _, ...info } = him;
    r.wire.say({ t: 'joined', player: { ...info, connected: false } });
    expect([r.c.players.length, him.connected]).toEqual([2, false]);
    r.wire.say({ t: 'joined', player: { ...info, id: r.c.you!.id, team: 0, slot: 2 } });
    expect(r.c.you).toMatchObject({ team: 0, slot: 2 });
    r.wire.say({ t: 'left', id: him.id });
    expect(r.c.players).toHaveLength(1);
  });
  it('모르는 글과 모르는 사람은 지나친다', async () => {
    const r = await joined();
    r.wire.onmessage!({ data: '{{' });
    r.wire.onmessage!({ data: '{"t":"later"}' });
    r.wire.say({ t: 'hit', by: 'x', to: 'y', dmg: 34, hp: 0 });
    r.wire.say({ t: 'snap', seq: 99, ts: 0, players: [['ghost', 0, 0, 0, 0, 1, 1, 0]] });
    expect([r.c.conn, r.c.players.length]).toEqual(['connected', 2]);
  });
});

describe('브라우저 쪽', () => {
  afterEach(() => vi.unstubAllGlobals());
  it('요청과 소켓은 우리 서버로만 간다', async () => {
    const seen: string[] = [];
    vi.stubGlobal('fetch', async (u: string) => (seen.push(u), { json: async () => ({ ok: true }) }));
    vi.stubGlobal('WebSocket', class { constructor(u: string) { seen.push(u); } });
    const env = browserEnv();
    await env.http('/rooms', { method: 'POST' });
    env.socket('/ws?code=ABCD');
    expect(seen.map((u) => new URL(u).host)).toEqual(Array(2).fill('ironfront-mp.orbital-watch-push.workers.dev'));
  });
  it('열쇠는 탭에만 적고, 막혀 있으면 없는 셈 친다', () => {
    const store = new Map<string, string>();
    vi.stubGlobal('sessionStorage', { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => store.set(k, v) });
    const { token } = browserEnv();
    expect([token('ABCD'), token('ABCD', 'k'), token('ABCD'), token('WXYZ')]).toEqual([null, 'k', 'k', null]);
    vi.stubGlobal('sessionStorage', { getItem: () => { throw new Error('막힘'); }, setItem: () => { throw new Error('막힘'); } });
    expect(token('ABCD', 'k')).toBeNull();
  });
});
