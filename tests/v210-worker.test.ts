import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MP_HTTP } from '../src/mp/config';
import type { ServerMsg } from '../src/mp/protocol';
import { CODE_ALPHABET, isValidCode, RULES, type Room as RoomState } from '../src/mp/roomcore';
import worker, { Room, type Ctx, type Env } from '../worker/src/index';

const T0 = 1_800_000_000_000;
/** 휴면 소켓. 붙여 둔 쪽지는 방 객체가 새로 만들어져도 남는다. */
class Sock {
  sent: ServerMsg[] = [];
  closed: { code: number; reason: string } | null = null;
  note = 'null';
  constructor(private readonly house: House) {}
  send(text: string): void {
    if (this.closed) throw new Error('닫힌 소켓');
    this.sent.push(JSON.parse(text) as ServerMsg);
  }
  close(code = 1005, reason = ''): void {
    if (this.closed) return;
    this.closed = { code, reason };
    this.house.sockets = this.house.sockets.filter((s) => s !== this);
  }
  serializeAttachment(v: unknown): void {
    this.note = JSON.stringify(v);
  }
  deserializeAttachment(): unknown {
    return JSON.parse(this.note);
  }
  of<K extends ServerMsg['t']>(t: K): Extract<ServerMsg, { t: K }>[] {
    return this.sent.filter((m) => m.t === t) as Extract<ServerMsg, { t: K }>[];
  }
}
/** 방 하나의 바깥: 저장소, 알람, 붙어 있는 소켓. 방 객체보다 오래 산다. */
class House {
  store = new Map<string, string>();
  sockets: Sock[] = [];
  tags: string[][] = [];
  alarm: number | null = null;
  alarms = 0;
  puts = 0;
  room!: Room;
  constructor() {
    this.wake();
  }
  /** 휴면에서 깨어남: 메모리는 비고 저장소와 소켓만 남는다 */
  wake(): void {
    const ctx: Ctx = {
      storage: {
        get: async <T>(k: string) => (this.store.has(k) ? (JSON.parse(this.store.get(k)!) as T) : undefined),
        put: async (k, v) => (this.puts++, void this.store.set(k, JSON.stringify(v))),
        deleteAll: async () => ((this.alarm = null), this.store.clear()),
        setAlarm: async (at) => (this.alarms++, void (this.alarm = at)),
      },
      acceptWebSocket: (ws, tags) => (this.tags.push(tags ?? []), void this.sockets.push(ws as unknown as Sock)),
      getWebSockets: () => [...this.sockets],
      blockConcurrencyWhile: (f) => f(),
    };
    this.room = new Room(ctx, null);
  }
  get state(): RoomState {
    return JSON.parse(this.store.get('room')!) as RoomState;
  }
}
class FakeResponse {
  constructor(readonly body: string | null, readonly init: { status?: number; headers?: Record<string, string>; webSocket?: unknown } = {}) {}
  get status(): number {
    return this.init.status ?? 200;
  }
  get ok(): boolean {
    return this.status >= 200 && this.status < 300;
  }
  get headers(): Headers {
    return new Headers(this.init.headers);
  }
  async json(): Promise<unknown> {
    return JSON.parse(this.body!);
  }
}
let houses: Map<string, House>;
let made: Sock[];
let env: Env;
let nextHouse: House | null;
const settle = async (): Promise<void> => {
  for (let i = 0; i < 12; i++) await Promise.resolve();
};
beforeEach(() => {
  vi.useFakeTimers({ now: T0 });
  houses = new Map();
  made = [];
  nextHouse = null;
  env = {
    ROOMS: {
      idFromName: (n) => n,
      get: (id) => ({
        fetch: async (req, init) => {
          if (!houses.has(id as string)) houses.set(id as string, new House());
          const h = houses.get(id as string)!;
          nextHouse = h;
          await settle();
          return h.room.fetch(typeof req === 'string' ? new Request(req, init) : req);
        },
      }),
    },
  };
  vi.stubGlobal('Response', FakeResponse);
  vi.stubGlobal('WebSocketPair', class {
    0 = {};
    1 = new Sock(nextHouse!);
    constructor() {
      made.push(this[1]);
    }
  });
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

const HOST = MP_HTTP;
const hit = async (path: string, init?: RequestInit): Promise<{ status: number; body: any; headers: Headers }> => {
  const r = await worker.fetch(new Request(HOST + path, init), env);
  return { status: r.status, body: await r.json().catch(() => null), headers: r.headers };
};
const create = async (): Promise<string> => (await hit('/rooms', { method: 'POST' })).body.code;
const upgrade = (code: string) => worker.fetch(new Request(`${HOST}/ws?code=${code}`, { headers: { Upgrade: 'websocket' } }), env);
async function sit(code: string, name = '', token?: string): Promise<Sock> {
  expect((await upgrade(code)).status).toBe(101);
  const s = made.at(-1)!;
  await say(code, s, { t: 'join', name, token });
  return s;
}
async function say(code: string, s: Sock, m: object | string): Promise<void> {
  await houses.get(code)!.room.webSocketMessage(s, typeof m === 'string' ? m : JSON.stringify(m));
}
async function lose(code: string, s: Sock, code_ = 1006): Promise<void> {
  const h = houses.get(code)!;
  h.sockets = h.sockets.filter((q) => q !== s);
  await h.room.webSocketClose(s, code_, '', false);
}
const you = (s: Sock) => s.of('welcome')[0]!.you;
/** 시간을 보내며 모두 2초마다 핑을 보낸다 */
async function pass(code: string, ms: number, alive: Sock[] = []): Promise<void> {
  for (let left = ms; left > 0; left -= 1000) {
    await vi.advanceTimersByTimeAsync(Math.min(1000, left));
    for (const s of alive) if (!s.closed) await say(code, s, { t: 'ping', c: 0 });
  }
}
async function battle(n = 2): Promise<{ code: string; s: Sock[]; h: House }> {
  const code = await create();
  const s: Sock[] = [];
  for (let i = 0; i < n; i++) s.push(await sit(code, `호출-${i}`));
  await say(code, s[0]!, { t: 'start' });
  await vi.advanceTimersByTimeAsync(RULES.countdownMs + 50);
  return { code, s, h: houses.get(code)! };
}

describe('HTTP', () => {
  it.each(['/', '/health'])('GET %s는 살아 있음을 알린다', async (p) => {
    const r = await hit(p);
    expect([r.status, r.body]).toEqual([200, { ok: true, service: 'ironfront-mp', v: '0.21.0' }]);
    expect(r.headers.get('Access-Control-Allow-Origin')).toBe('*');
    expect(r.headers.get('Content-Type')).toContain('application/json');
  });
  it('OPTIONS는 어느 길이든 허락한다', async () => {
    const r = await worker.fetch(new Request(`${HOST}/rooms`, { method: 'OPTIONS' }), env);
    expect(r.status).toBe(204);
    expect(r.headers.get('Access-Control-Allow-Origin')).toBe('*');
    expect(r.headers.get('Access-Control-Allow-Methods')).toContain('POST');
  });
  it('POST /rooms는 방을 만든다', async () => {
    const r = await hit('/rooms', { method: 'POST' });
    expect(r.body).toEqual({ ok: true, code: r.body.code, mode: '2v2', max: 4, ttlSec: 120 });
    expect(isValidCode(r.body.code)).toBe(true);
    expect(houses.get(r.body.code)!.state).toMatchObject({ code: r.body.code, phase: 'lobby', players: [] });
  });
  it('코드가 겹치면 새로 뽑고, 여덟 번 모두 겹치면 503이다', async () => {
    let n = 0;
    // 앞의 네 글자는 늘 A, 그다음부터 B
    vi.stubGlobal('crypto', { getRandomValues: (a: Uint32Array) => ((a[0] = n++ < 8 ? 0 : 2 ** 27), a), randomUUID: () => 'id' });
    expect(await create()).toBe('AAAA');
    expect(await create()).toBe(CODE_ALPHABET[1]!.repeat(4));
    vi.stubGlobal('crypto', { getRandomValues: (a: Uint32Array) => ((a[0] = 0), (n += 1), a), randomUUID: () => 'id' });
    n = 0;
    const r = await hit('/rooms', { method: 'POST' });
    expect([r.status, r.body.ok, n]).toEqual([503, false, 32]);
  });
  it('GET /rooms/:code는 사람들의 이름·팀·연결만 보인다', async () => {
    const code = await create();
    await sit(code, '철벽');
    const r = await hit(`/rooms/${code.toLowerCase()}`);
    expect(r.body).toEqual({ ok: true, code, exists: true, phase: 'lobby', players: [{ name: '철벽', team: 0, connected: true }], max: 4, mode: '2v2' });
  });
  it('없는 방은 exists:false다', async () => expect((await hit('/rooms/ZZZZ')).body).toEqual({ ok: true, exists: false }));
  it.each([['/rooms/AB0D', 'GET', 400], ['/rooms/ABCDE', 'GET', 400], ['/nope', 'GET', 404], ['/rooms', 'GET', 404], ['/rooms/ABCD/x', 'GET', 404], ['/', 'POST', 404], ['/rooms', 'DELETE', 404]])('%s %s → %d', async (p, method, status) => {
    const r = await hit(p, { method });
    expect([r.status, r.body.ok]).toEqual([status, false]);
    expect(houses.size).toBe(0);
  });
  it('/ws는 업그레이드가 아니면 426, 꼴이 틀리면 400, 없는 방이면 404다', async () => {
    expect((await hit('/ws?code=ABCD')).status).toBe(426);
    for (const c of ['', 'AB', 'ab0d', 'ABCDE']) expect((await upgrade(c)).status).toBe(400);
    expect(houses.size).toBe(0);
    expect((await upgrade('ABCD')).status).toBe(404);
  });
});

describe('소켓과 방', () => {
  it('휴면 API로 받고, 누구인지는 쪽지로 남긴다', async () => {
    const code = await create();
    const s = await sit(code, '철벽');
    expect(houses.get(code)!.tags[0]).toHaveLength(1);
    expect(s.deserializeAttachment()).toEqual({ id: you(s).id });
  });
  it('넷까지 앉고 다섯째는 4001이다', async () => {
    const code = await create();
    const four = [await sit(code), await sit(code), await sit(code), await sit(code)];
    expect(four.map((s) => you(s).slot)).toEqual([0, 1, 2, 3]);
    const five = await sit(code);
    expect(five.sent).toEqual([{ t: 'error', code: 'full' }]);
    expect(five.closed).toEqual({ code: 4001, reason: 'full' });
    expect(four[0]!.of('joined')).toHaveLength(3);
  });
  it('들어오기 전의 소켓에는 방송이 가지 않는다', async () => {
    const code = await create();
    await upgrade(code);
    const quiet = made.at(-1)!;
    await sit(code);
    expect(quiet.sent).toEqual([]);
  });
  it('틀린 글은 bad_msg, 1KB를 넘거나 글이 아닌 것은 무시한다', async () => {
    const code = await create();
    const s = await sit(code);
    await say(code, s, '{{');
    expect(s.of('error')).toEqual([{ t: 'error', code: 'bad_msg' }]);
    await say(code, s, `{"t":"ping","c":1,"x":"${'가'.repeat(400)}"}`);
    await houses.get(code)!.room.webSocketMessage(s, new ArrayBuffer(8));
    expect(s.sent).toHaveLength(2);
  });
  it('1초에 40개를 넘으면 한 번만 알리고 무시, 80개를 넘으면 4008이다', async () => {
    const code = await create();
    const s = await sit(code);
    for (let i = 0; i < 70; i++) await say(code, s, { t: 'ping', c: i });
    expect(s.of('pong')).toHaveLength(39);
    expect(s.of('error')).toEqual([{ t: 'error', code: 'rate' }]);
    for (let i = 0; i < 20; i++) if (!s.closed) await say(code, s, { t: 'ping', c: i });
    expect(s.closed).toEqual({ code: 4008, reason: 'rate' });
    expect(houses.get(code)!.state.players[0]!.connected).toBe(false);
  });
  it('끊기면 자리를 남기고, 같은 열쇠면 그 자리다', async () => {
    const { code, s } = await battle();
    const { id, token } = you(s[0]!);
    await lose(code, s[0]!);
    expect(s[1]!.of('joined').at(-1)!.player).toMatchObject({ id, connected: false });
    const back = await sit(code, '딴이름', token);
    expect(you(back)).toMatchObject({ id, name: '호출-0', team: 0 });
    expect(back.of('welcome')[0]!.room.phase).toBe('playing');
    expect(s[1]!.of('joined').at(-1)!.player.connected).toBe(true);
  });
  it('옛 소켓이 붙어 있는데 또 오면 옛것을 4000으로 뗀다', async () => {
    const code = await create();
    const a = await sit(code, '철벽');
    const b = await sit(code, '', you(a).token);
    expect(a.closed).toEqual({ code: 4000, reason: 'replaced' });
    await houses.get(code)!.room.webSocketClose(a, 4000, '', true);
    expect([you(b).id, houses.get(code)!.state.players[0]!.connected]).toEqual([you(a).id, true]);
  });
  it('나가면 자리가 바로 빈다', async () => {
    const code = await create();
    const [a, b] = [await sit(code), await sit(code)];
    await say(code, b, { t: 'leave' });
    expect(b.closed).toEqual({ code: 1000, reason: 'leave' });
    expect(a.of('left')).toEqual([{ t: 'left', id: you(b).id }]);
    expect((await hit(`/rooms/${code}`)).body.players).toHaveLength(1);
  });
  it('소켓 오류도 끊긴 것이다', async () => {
    const code = await create();
    const [a, b] = [await sit(code), await sit(code)];
    await houses.get(code)!.room.webSocketError(b, new Error('x'));
    expect(a.of('joined').at(-1)!.player.connected).toBe(false);
  });
});

describe('10Hz 시계', () => {
  it('로비에서는 돌지 않는다', async () => {
    const code = await create();
    const [a] = [await sit(code), await sit(code)];
    expect(vi.getTimerCount()).toBe(0);
    await vi.advanceTimersByTimeAsync(5000);
    expect(a.of('snap')).toEqual([]);
  });
  it('3초를 세고 초당 열 장을 모두에게 보낸다', async () => {
    const { code, s } = await battle();
    expect(s[1]!.of('phase').map((m) => [m.phase, m.countdown])).toEqual([['lobby', 3], ['playing', 0]]);
    const n = s[0]!.of('snap').length;
    await pass(code, 5000, s);
    expect(s[0]!.of('snap').length - n).toBe(50);
    expect(s[1]!.of('snap').length).toBe(s[0]!.of('snap').length);
    const seq = s[0]!.of('snap').map((m) => m.seq);
    expect(seq).toEqual(seq.map((_, i) => seq[0]! + i));
  });
  it('이겨도 시간이 다 돼도 시계가 멎는다', async () => {
    const { code, s } = await battle();
    await pass(code, 181_000, s);
    expect(s[0]!.of('end')).toEqual([{ t: 'end', scores: [0, 0], winner: null }]);
    expect(vi.getTimerCount()).toBe(0);
    const n = s[0]!.of('snap').length;
    await vi.advanceTimersByTimeAsync(2000);
    expect(s[0]!.of('snap').length).toBe(n);
  });
  it('세 발에 쓰러지고 3초 뒤에 일어난다', async () => {
    const { code, s, h } = await battle();
    for (let i = 0; i < 3; i++) {
      await vi.advanceTimersByTimeAsync(200);
      await say(code, s[0]!, { t: 'hit', to: you(s[1]!).id, dmg: 34 });
    }
    expect(s[1]!.of('hit').map((m) => m.hp)).toEqual([66, 32, 0]);
    expect(s[1]!.of('down')).toEqual([{ t: 'down', id: you(s[1]!).id, by: you(s[0]!).id }]);
    expect(h.state.scores).toEqual([1, 0]);
    const n = s[1]!.of('respawn').length;
    await vi.advanceTimersByTimeAsync(2800);
    expect(s[1]!.of('respawn')).toHaveLength(n);
    await vi.advanceTimersByTimeAsync(400);
    expect(s[1]!.of('respawn')).toHaveLength(n + 1);
  });
  it('판 중에 10초 말이 없는 소켓은 끊긴 것으로 본다', async () => {
    const { code, s } = await battle();
    await pass(code, 11_000, [s[0]!]);
    expect([s[0]!.closed, s[1]!.closed]).toEqual([null, { code: 4002, reason: 'silent' }]);
    expect(s[0]!.of('joined').at(-1)!.player.connected).toBe(false);
  });
  it('자리 소식마다 저장하지는 않는다', async () => {
    const { code, s, h } = await battle();
    const n = h.puts;
    for (let i = 0; i < 100; i++) {
      await vi.advanceTimersByTimeAsync(100);
      for (const q of s) await say(code, q, { t: 'state', x: -9, z: 0, yaw: 0, pitch: 0 });
    }
    expect(h.puts - n).toBeLessThanOrEqual(1);
  });
});

describe('휴면과 수명', () => {
  it('깨어나면 저장한 방과 쪽지로 이어 간다', async () => {
    const { code, s, h } = await battle();
    const seq = s[0]!.of('snap').at(-1)!.seq;
    vi.clearAllTimers();
    h.wake();
    await settle();
    await say(code, s[0]!, { t: 'state', x: -9, z: 0, yaw: 0, pitch: 0 });
    await vi.advanceTimersByTimeAsync(150);
    const snap = s[1]!.of('snap').at(-1)!;
    expect(snap.seq).toBeGreaterThan(seq);
    expect(snap.players.find((r) => r[0] === you(s[0]!).id)!.slice(1, 3)).toEqual([-9, 0]);
  });
  it('자는 사이에 끊긴 사람은 끊긴 것으로 적는다', async () => {
    const { code, s, h } = await battle();
    h.sockets = [s[0]!];
    vi.clearAllTimers();
    h.wake();
    await settle();
    expect((await hit(`/rooms/${code}`)).body.players.map((p: { connected: boolean }) => p.connected)).toEqual([true, false]);
  });
  it('알람은 메시지마다 다시 잡지 않는다', async () => {
    const code = await create();
    const h = houses.get(code)!;
    expect([h.alarm, h.alarms]).toEqual([T0 + 120_000, 1]);
    const [a, b] = [await sit(code), await sit(code)];
    for (let i = 0; i < 30; i++) await say(code, a, { t: 'ping', c: i });
    expect(h.alarms).toBe(1);
    await vi.advanceTimersByTimeAsync(1000);
    await lose(code, b);
    expect([h.alarm, h.alarms]).toEqual([T0 + 1000 + 45_000, 2]);
  });
  it('알람이 울렸는데 아직 살아 있으면 다음 때를 다시 잡는다', async () => {
    const code = await create();
    const h = houses.get(code)!;
    const a = await sit(code);
    await vi.advanceTimersByTimeAsync(100_000);
    await say(code, a, { t: 'ping', c: 1 });
    await vi.advanceTimersByTimeAsync(20_000);
    await h.room.alarm();
    expect(h.alarm).toBe(T0 + 220_000);
    expect(a.closed).toBeNull();
  });
  it('45초가 지난 빈자리를 알람이 치운다', async () => {
    const code = await create();
    const [a, b] = [await sit(code), await sit(code)];
    await lose(code, b);
    await vi.advanceTimersByTimeAsync(45_000);
    await houses.get(code)!.room.alarm();
    expect(a.of('left')).toHaveLength(1);
  });
  it('조용한 방은 지우고 소켓을 1001로 닫아 코드를 돌려준다', async () => {
    const code = await create();
    const a = await sit(code);
    const h = houses.get(code)!;
    await vi.advanceTimersByTimeAsync(120_000);
    await h.room.alarm();
    expect(a.closed).toEqual({ code: 1001, reason: 'expired' });
    expect([h.store.size, h.alarm]).toEqual([0, null]);
    expect((await hit(`/rooms/${code}`)).body).toEqual({ ok: true, exists: false });
    expect((await h.room.fetch(new Request(`${HOST}/init?code=${code}`))).ok).toBe(true);
  });
  it('알람이 늦어도 지난 방에는 들어가지 못한다', async () => {
    const code = await create();
    await vi.advanceTimersByTimeAsync(121_000);
    expect((await hit(`/rooms/${code}`)).body.exists).toBe(false);
    expect((await upgrade(code)).status).toBe(404);
  });
  it('두 시간이 지나면 판 중이라도 지운다', async () => {
    const code = await create();
    const a = await sit(code);
    const h = houses.get(code)!;
    await vi.advanceTimersByTimeAsync(RULES.lifeMs - 1000);
    await say(code, a, { t: 'ping', c: 1 });
    await h.room.alarm();
    expect(h.alarm).toBe(T0 + RULES.lifeMs);
    await vi.advanceTimersByTimeAsync(1000);
    await h.room.alarm();
    expect(a.closed!.code).toBe(1001);
  });
});
