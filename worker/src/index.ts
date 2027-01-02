import {
  applyMessage, buildSnap, CLOSE, countRate, disconnect, findPlayer, isLive, isValidCode, makeCode, makeRoom, makeSession, MAX_PLAYERS, MODE, nextCheck, RULES, shouldExpire, sweep, tickRound, validateMsg, VERSION,
  type Out, type Room as RoomState, type Session,
} from '../../src/mp/roomcore';
import { encode } from '../../src/mp/protocol';

/* 런타임이 주는 것 가운데 쓰는 것만 적는다. 형식 패키지를 새로 들이지 않으려는 것이다. */
interface HibernatingSocket {
  send(text: string): void;
  close(code?: number, reason?: string): void;
  serializeAttachment(v: unknown): void;
  deserializeAttachment(): unknown;
}
interface Storage {
  get<T>(key: string): Promise<T | undefined>;
  put(key: string, value: unknown, options?: { allowUnconfirmed?: boolean }): Promise<void>;
  deleteAll(): Promise<void>;
  setAlarm(at: number): Promise<void>;
}
export interface Ctx {
  storage: Storage;
  acceptWebSocket(ws: HibernatingSocket, tags?: string[]): void;
  getWebSockets(): HibernatingSocket[];
  blockConcurrencyWhile<T>(f: () => Promise<T>): Promise<T>;
}
export interface Env {
  ROOMS: { idFromName(name: string): unknown; get(id: unknown): { fetch(req: Request | string, init?: RequestInit): Promise<Response> } };
}
declare const WebSocketPair: new () => { 0: unknown; 1: HibernatingSocket };

const HEADERS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type',
  'Access-Control-Max-Age': '86400',
  'Cache-Control': 'no-store',
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'no-referrer',
};
const json = (body: unknown, status = 200): Response => new Response(JSON.stringify(body), { status, headers: { ...HEADERS, 'Content-Type': 'application/json; charset=utf-8' } });
const miss = (status: number, error: string): Response => json({ ok: false, error }, status);
/** 코드가 겹치면 이만큼까지 다시 뽑는다 */
const TRIES = 8;

export default {
  async fetch(req: Request, env: Env): Promise<Response> {
    const url = new URL(req.url);
    const room = (code: string, path: string, init?: RequestInit): Promise<Response> => env.ROOMS.get(env.ROOMS.idFromName(code)).fetch(`${url.origin}${path}?code=${code}`, init);
    if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: HEADERS });
    if (req.method === 'POST' && url.pathname === '/rooms') {
      for (let i = 0; i < TRIES; i++) {
        const code = makeCode();
        if ((await room(code, '/init', { method: 'POST' })).ok) return json({ ok: true, code, mode: MODE, max: MAX_PLAYERS, ttlSec: RULES.idleMs / 1000 });
      }
      return miss(503, 'busy');
    }
    if (req.method !== 'GET') return miss(404, 'not_found');
    if (url.pathname === '/' || url.pathname === '/health') return json({ ok: true, service: 'ironfront-mp', v: VERSION });
    if (url.pathname === '/ws') {
      if (req.headers.get('Upgrade')?.toLowerCase() !== 'websocket') return miss(426, 'upgrade_required');
      const code = url.searchParams.get('code')?.toUpperCase();
      // 꼴이 틀린 코드로는 방(Durable Object)을 깨우지 않는다
      return isValidCode(code) ? env.ROOMS.get(env.ROOMS.idFromName(code)).fetch(req) : miss(400, 'bad_code');
    }
    const code = /^\/rooms\/([^/]+)$/.exec(url.pathname)?.[1]?.toUpperCase();
    if (code === undefined) return miss(404, 'not_found');
    return isValidCode(code) ? room(code, '/info') : miss(400, 'bad_code');
  },
};

/** 방에 변한 것이 없어도 이만큼마다는 적어 둔다. 그 사이에 쫓겨나도 잃는 것은 위치와 마지막 활동 시각뿐이다. */
const SAVE_MS = 30_000;
/** 저장해 두어야 할 변화 */
const KEEP = new Set(['welcome', 'joined', 'left', 'down', 'phase', 'end']);

/** 방 하나. 소켓은 휴면하는 동안에도 붙어 있고, 판이 도는 동안에만 100ms 시계가 깨어 있다. */
export class Room {
  private room: RoomState | null = null;
  private readonly sessions = new Map<HibernatingSocket, Session>();
  private timer: ReturnType<typeof setTimeout> | null = null;
  private nextAt = 0;
  private savedAt = 0;
  private alarmAt = 0;

  constructor(private readonly ctx: Ctx, _env: unknown) {
    void ctx.blockConcurrencyWhile(async () => {
      this.room = (await ctx.storage.get<RoomState>('room')) ?? null;
      if (!this.room) return;
      // 저장한 뒤로 나간 스냅샷보다 앞선 번호에서 잇는다. 그래야 받는 쪽이 옛것으로 여기지 않는다.
      this.room.seq += 1000;
      // 자는 사이에 끊긴 사람을 가려낸다
      const here = new Set(ctx.getWebSockets().map((ws) => this.session(ws).id));
      for (const p of this.room.players) if (p.connected && !here.has(p.id)) disconnect(this.room, p.id, Date.now());
    });
  }

  async fetch(req: Request): Promise<Response> {
    const url = new URL(req.url);
    const now = Date.now();
    if (this.room && shouldExpire(this.room, now)) await this.destroy();
    if (url.pathname === '/init') {
      if (this.room) return miss(409, 'taken');
      this.room = makeRoom(url.searchParams.get('code')!, now);
      await this.ctx.storage.put('room', this.room);
      this.savedAt = now;
      await this.arm();
      return json({ ok: true });
    }
    const { room } = this;
    if (url.pathname === '/info') {
      if (!room) return json({ ok: true, exists: false });
      this.emit(sweep(room, now));
      return json({ ok: true, code: room.code, exists: true, phase: room.phase, players: room.players.map(({ name, team, connected }) => ({ name, team, connected })), max: MAX_PLAYERS, mode: room.mode });
    }
    if (!room) return miss(404, 'not_found');
    const pair = new WebSocketPair();
    // 누구인지는 첫 메시지(join)에서 정해진다. 꼬리표는 그때까지의 임시 번호다.
    this.ctx.acceptWebSocket(pair[1], [crypto.randomUUID()]);
    pair[1].serializeAttachment({ id: null });
    return new Response(null, { status: 101, webSocket: pair[0] } as ResponseInit);
  }

  async webSocketMessage(ws: HibernatingSocket, message: string | ArrayBuffer): Promise<void> {
    const { room } = this;
    if (!room) return ws.close(CLOSE.gone, 'expired');
    const now = Date.now();
    const who = this.session(ws);
    const rate = countRate(who, now);
    if (rate === 'close') return this.drop(ws, CLOSE.rate, 'rate');
    if (rate === 'drop') return who.n === RULES.rateDrop + 1 ? this.say(ws, encode({ t: 'error', code: 'rate' })) : undefined;
    if (typeof message !== 'string' || new TextEncoder().encode(message).length > (message.startsWith('{"t":"world"') ? RULES.worldBytes : RULES.maxBytes)) return;
    const msg = validateMsg(message);
    if (!msg) return this.say(ws, encode({ t: 'error', code: 'bad_msg' }));
    const was = who.id;
    const out = applyMessage(room, who, now, msg);
    if (who.id !== was) {
      ws.serializeAttachment({ id: who.id });
      // 같은 열쇠로 다시 왔는데 옛 소켓이 아직 붙어 있으면 옛것을 뗀다
      if (who.id) for (const old of this.ctx.getWebSockets()) if (old !== ws && this.session(old).id === who.id) this.drop(old, CLOSE.replaced, 'replaced');
    }
    this.emit(out, ws);
    this.run();
    await this.save(now, out);
  }
  async webSocketClose(ws: HibernatingSocket, code: number, _reason: string, _wasClean: boolean): Promise<void> {
    // 1005·1006은 되돌려 보낼 수 없는 번호다
    this.shut(ws, code === 1000 || code >= 3000 ? code : 1000, '');
    await this.gone(ws);
  }
  async webSocketError(ws: HibernatingSocket, _err: unknown): Promise<void> {
    await this.gone(ws);
  }
  /** 방의 수명과 비워 둔 자리를 살핀다. 메시지마다 고쳐 잡지 않고, 울렸을 때 다음 때를 다시 잰다. */
  async alarm(): Promise<void> {
    this.alarmAt = 0;
    const now = Date.now();
    if (!this.room) return;
    if (shouldExpire(this.room, now)) return this.destroy();
    const out = sweep(this.room, now);
    this.emit(out);
    await this.save(now, out);
    await this.arm();
  }

  /** 소켓이 누구의 것인지. 휴면에서 깨어나면 붙여 둔 쪽지에서 되살린다. */
  private session(ws: HibernatingSocket): Session {
    let s = this.sessions.get(ws);
    if (!s) this.sessions.set(ws, (s = makeSession((ws.deserializeAttachment() as { id: string | null } | null)?.id ?? null)));
    return s;
  }
  private say(ws: HibernatingSocket, text: string): void {
    try {
      ws.send(text);
    } catch {
      // 막 닫힌 소켓이다. 곧 webSocketClose가 온다.
    }
  }
  private shut(ws: HibernatingSocket, code: number, reason: string): void {
    try {
      ws.close(code, reason);
    } catch {
      // 이미 닫혔다
    }
  }
  /** 소켓을 사람에게서 떼고 닫는다. 뒤늦게 오는 닫힘 소식이 그 사람을 끊긴 것으로 만들지 않는다. */
  private drop(ws: HibernatingSocket, code: number, reason: string): void {
    const who = this.session(ws);
    const { id } = who;
    who.id = null;
    ws.serializeAttachment({ id: null });
    this.shut(ws, code, reason);
    if (id && code !== CLOSE.replaced) this.leftSocket(id);
  }
  private emit(out: readonly Out[], me?: HibernatingSocket): void {
    for (const o of out) {
      if (o.msg) {
        const text = encode(o.msg);
        if (o.to === 'me') {
          if (me) this.say(me, text);
        } else for (const ws of this.ctx.getWebSockets()) if ((o.to === 'all' || ws !== me) && this.session(ws).id) this.say(ws, text);
      }
      if (o.close && me) this.shut(me, o.close.code, o.close.reason);
    }
  }
  private leftSocket(id: string): void {
    if (!this.room) return;
    const now = Date.now();
    const out = disconnect(this.room, id, now);
    this.emit(out);
    void this.save(now, out);
    void this.arm();
  }
  private async gone(ws: HibernatingSocket): Promise<void> {
    const { id } = this.session(ws);
    this.sessions.delete(ws);
    if (id) this.leftSocket(id);
  }

  /** 100ms 시계. 늦게 울린 만큼 다음을 당겨서 초당 열 번을 지킨다. */
  private run(): void {
    if (this.timer !== null || !this.room || !isLive(this.room)) return;
    const now = Date.now();
    this.nextAt = Math.max(this.nextAt + RULES.snapMs, now);
    this.timer = setTimeout(() => {
      this.timer = null;
      this.tick();
    }, this.nextAt - now);
  }
  private tick(): void {
    const { room } = this;
    if (!room) return;
    const now = Date.now();
    for (const ws of this.ctx.getWebSockets()) if (now - (findPlayer(room, this.session(ws).id)?.lastSeen ?? now) > RULES.silentMs) this.drop(ws, CLOSE.silent, 'silent');
    const out = tickRound(room, now);
    this.emit(out);
    if (room.phase === 'playing') this.emit([{ to: 'all', msg: buildSnap(room, now) }]);
    void this.save(now, out);
    this.run();
  }

  private async save(now: number, out: readonly Out[]): Promise<void> {
    if (!this.room || (now - this.savedAt < SAVE_MS && !out.some((o) => o.msg && KEEP.has(o.msg.t)))) return;
    this.savedAt = now;
    // 방송이 저장을 기다리지 않게 한다. 저장이 틀어져도 잃는 것은 판 하나의 점수다.
    await this.ctx.storage.put('room', this.room, { allowUnconfirmed: true });
  }
  /** 지금 잡힌 때보다 일찍 볼 일이 생겼을 때만 알람을 고친다 */
  private async arm(): Promise<void> {
    if (!this.room) return;
    const at = nextCheck(this.room);
    if (this.alarmAt && this.alarmAt <= at) return;
    this.alarmAt = at;
    await this.ctx.storage.setAlarm(at);
  }
  /** 방을 지우고 코드를 돌려준다 */
  private async destroy(): Promise<void> {
    this.room = null;
    this.alarmAt = 0;
    if (this.timer !== null) clearTimeout(this.timer);
    this.timer = null;
    for (const ws of this.ctx.getWebSockets()) {
      this.sessions.delete(ws);
      this.shut(ws, CLOSE.gone, 'expired');
    }
    await this.ctx.storage.deleteAll();
  }
}
