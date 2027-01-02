import { CAMP, leadOf, type ArcId, type Blow, type Mark, type World } from './camp';
import { MP_HTTP, MP_WS } from './config';
import { COOP, COOPS, mvpOf, REVIVE, type CoopId } from './coop';
import { push, sample, type Frame, type Pose } from './interp';
import { GUN_IDS, type GunId } from './loadout';
import type { MapId } from './maps2';
import type { Tally } from './motion';
import { OPS, type OpId } from './ops';
import { decode, encode, isRoomInfo, type Aim, type CampSnap, type ClientMsg, type ErrorCode, type GoalInfo, type PlayerInfo, type RoomInfo, type ServerMsg, type TeamNo } from './protocol';
import { CLOSE, isValidCode, RULES } from './roomcore';
import type { Order } from './squad';
import { TANK } from './tank';

/** idle: 방 밖, lost: 되돌아가기를 포기함, closed: 서버나 내가 끝냄 */
export type Conn = 'idle' | 'connecting' | 'connected' | 'reconnecting' | 'lost' | 'closed';
/** 방에 들어가지 못하거나 쫓겨난 까닭. offline: 서버에 닿지 않는다. */
export type Reason = ErrorCode | 'offline' | 'lost' | 'replaced';

/** 끊긴 뒤 다시 거는 간격. 마지막 값을 되풀이하고, 모두 합쳐 GIVE_UP_MS까지만 한다. */
export const BACKOFF = [500, 1000, 2000, 4000] as const;
export const GIVE_UP_MS = 20_000;
export const STATE_MS = 100;
export const PING_MS = 2000;
/** 핑을 이만큼 잇달아 보내도 아무 소식이 없으면 선이 죽은 것이다. 시간으로 재면 타이머가 느려지는 뒤쪽 탭에서 멀쩡한 선을 끊는다. */
export const MISS_MAX = 3;
/** 거는 데 이보다 오래 걸리면 다시 건다 */
export const DIAL_MS = 6000;
const FETCH_MS = 8000;

/** 브라우저 WebSocket에서 쓰는 만큼 */
export interface Sock {
  readyState: number;
  onopen: (() => void) | null;
  onmessage: ((e: { data: unknown }) => void) | null;
  onclose: ((e: { code: number }) => void) | null;
  onerror: (() => void) | null;
  send(text: string): void;
  close(code?: number): void;
}
/** 바깥 세상. 시험에서는 가짜로 바꾼다. */
export interface MpEnv {
  http(path: string, init?: RequestInit): Promise<unknown>;
  socket(path: string): Sock;
  now(): number;
  later(f: () => void, ms: number): unknown;
  cancel(id: unknown): void;
  /** 재접속 열쇠를 탭에 적어 둔다. 새로 고쳐도 같은 자리로 돌아온다. */
  token(code: string, value?: string): string | null;
}
const tokens: MpEnv['token'] = (code, value) => {
  try {
    if (value) sessionStorage.setItem(`ironfront-mp-${code}`, value);
    return sessionStorage.getItem(`ironfront-mp-${code}`);
  } catch {
    return null;
  }
};
export const browserEnv = (): MpEnv => ({
  // 오류 응답도 JSON이라 상태를 가리지 않고 본문을 읽는다
  http: (path, init) => fetch(MP_HTTP + path, { ...init, signal: AbortSignal.timeout(FETCH_MS) }).then((r) => r.json()),
  socket: (path) => new WebSocket(MP_WS + path) as unknown as Sock,
  now: () => performance.now(),
  later: (f, ms) => setTimeout(f, ms),
  cancel: (id) => clearTimeout(id as number),
  token: tokens,
});

export interface MpPlayer extends PlayerInfo {
  /** 보간용으로 쌓아 둔 스냅샷 */
  buf: Frame[];
  /** 협동 작전에서 쓰러지는 것을 본 때 */
  fellAt?: number;
}
/** 끝난 협동 작전의 요약. kills는 아군 병사의 것까지 더한 팀의 수다. */
export interface CoopReport {
  time: number;
  kills: number;
  tanks: number;
  revives: number;
  mvp: { id: string; name: string } | null;
}
/** 전술 모드의 AI 병사와 전차. 자리는 사람과 같은 솜씨로 보간한다. 전차의 pitch에는 포탑의 각을 담는다. */
export interface MpBot extends Pose {
  id: string;
  team: TeamNo;
  hp: number;
  /** 0 쓰러짐, 1 살아 있음, 2 낙하산 */
  state: 0 | 1 | 2;
  buf: Frame[];
}
export interface MpTank extends Pose {
  id: string;
  team: TeamNo;
  hp: number;
  alive: boolean;
  /** 탄 사람의 id */
  rider: string | null;
  buf: Frame[];
}
export interface MpHooks {
  /** 연결 상태나 방의 모습이 바뀌었다 */
  change?(): void;
  /** 판에서 벌어진 일. 상태에 적용한 뒤에 부른다. */
  event?(m: ServerMsg): void;
}

/** 방 서버와의 연결 하나. 방의 모습을 들고 있고, 끊기면 같은 열쇠로 되돌아간다. */
export class MpClient {
  conn: Conn = 'idle';
  /** closed·lost가 된 까닭, 또는 들어가지 못한 까닭 */
  reason: Reason | null = null;
  code = '';
  name = '';
  you: { id: string; name: string; team: TeamNo; slot: number } | null = null;
  room: RoomInfo | null = null;
  players: MpPlayer[] = [];
  winner: TeamNo | null = null;
  /** 아래 셋은 전술 모드에서만 찬다 */
  bots: MpBot[] = [];
  tanks: MpTank[] = [];
  goal: (GoalInfo & { ids: string[] }) | null = null;
  /** 실제 캠페인 방의 국면. 판이 돌 때만 찬다. */
  run: CampSnap | null = null;
  /** 끝난 협동 작전의 요약. 다음 판이 시작되면 비운다. */
  report: CoopReport | null = null;
  pingMs = 0;
  seq = 0;
  private sock: Sock | null = null;
  private token: string | null = null;
  /** 서버 시각에서 내 시각을 뺀 것 */
  private offset = 0;
  private heard = true;
  private misses = 0;
  /** 새로 들어갈 때마다 오른다. 앞서 시작한 일이 늦게 끝나도 끼어들지 못한다. */
  private turn = 0;
  private stateAt = -Infinity;
  /** 처음 끊긴 때. 붙어 있으면 null. */
  private downAt: number | null = null;
  private tries = 0;
  private timer: unknown = null;
  private pinger: unknown = null;

  constructor(private readonly hooks: MpHooks = {}, private readonly env: MpEnv = browserEnv()) {}

  get me(): MpPlayer | undefined {
    return this.players.find((p) => p.id === this.you?.id);
  }
  /** 실제 캠페인의 전장을 내가 쥐었는지 */
  get leading(): boolean {
    return !!this.you && leadOf(this.players, this.room?.camp)?.id === this.you.id;
  }
  /** 판이 끝날 때까지 남은 초 */
  get timeLeft(): number {
    const { room } = this;
    return room?.phase === 'playing' ? Math.max(0, (room.roundEnd - this.env.now() - this.offset) / 1000) : (room?.roundSec ?? RULES.roundSec);
  }
  /** 시작까지 남은 초. 세고 있지 않으면 0. */
  get countdown(): number {
    return this.startAt ? Math.max(0, (this.startAt - this.env.now()) / 1000) : 0;
  }
  private startAt = 0;

  /** 방을 만들고 그 방에 들어간다. 만들지 못하면 null. */
  async create(name: string): Promise<string | null> {
    const turn = this.begin(name);
    const r = (await this.env.http('/rooms', { method: 'POST' }).catch(() => null)) as { ok?: boolean; code?: unknown } | null;
    if (this.turn !== turn) return null;
    if (!r?.ok || !isValidCode(r.code)) return this.end('closed', 'offline'), null;
    this.code = r.code;
    this.dial();
    return r.code;
  }
  /** 있는 방인지 물어보고 들어간다. 못 들어가면 false고 까닭은 reason에 있다. */
  async join(code: string, name: string): Promise<boolean> {
    const turn = this.begin(name);
    if (!isValidCode(code)) return this.end('closed', 'not_found'), false;
    this.code = code;
    const token = this.env.token(code);
    const r = await this.info();
    if (this.turn !== turn) return false;
    const why = !r ? 'offline' : !r.exists ? 'not_found' : r.players!.length >= r.max! && !token ? 'full' : null;
    if (why) return this.end('closed', why), false;
    this.token = token;
    this.dial();
    return true;
  }
  private async info(): Promise<{ exists: boolean; players?: unknown[]; max?: number } | null> {
    const r = await this.env.http(`/rooms/${this.code}`).catch(() => null);
    return isRoomInfo(r) ? r : null;
  }
  private begin(name: string): number {
    this.hangUp();
    Object.assign(this, { conn: 'connecting', reason: null, code: '', name, you: null, room: null, players: [], winner: null, pingMs: 0, seq: 0, token: null, tries: 0, startAt: 0, bots: [], tanks: [], goal: null, run: null, report: null });
    this.downAt = null;
    const turn = ++this.turn;
    this.hooks.change?.();
    return turn;
  }

  /* ---------- 연결 ---------- */
  private dial(): void {
    this.arm(() => {
      this.cut();
      this.dropped(false);
    }, DIAL_MS);
    let s: Sock;
    try {
      s = this.env.socket(`/ws?code=${this.code}`);
    } catch {
      return this.dropped(false);
    }
    this.sock = s;
    let opened = false;
    s.onopen = () => {
      opened = true;
      this.send({ t: 'join', name: this.name, ...(this.token && { token: this.token }) });
    };
    s.onmessage = (e) => {
      const m = decode(e.data);
      this.heard = true;
      if (m) this.receive(m);
    };
    s.onclose = (e) => {
      if (this.sock !== s) return;
      this.sock = null;
      if (e.code === CLOSE.full) return this.end('closed', 'full');
      if (e.code === CLOSE.rate) return this.end('closed', 'rate');
      if (e.code === CLOSE.replaced) return this.end('closed', 'replaced');
      this.dropped(opened);
    };
    s.onerror = null;
  }
  /** 선이 끊겼다. 들어가 본 적이 있으면 되돌아가고, 처음부터 닿지 않았으면 그만둔다. */
  private dropped(opened: boolean): void {
    const now = this.env.now();
    this.stopPing();
    if (!this.you) return this.end('closed', 'offline');
    this.downAt ??= now;
    this.conn = 'reconnecting';
    this.hooks.change?.();
    if (this.conn !== 'reconnecting') return;
    // 자는 사이에 방이 지워졌으면 더 두드리지 않는다
    if (!opened) void this.info().then((r) => r?.exists === false && this.conn === 'reconnecting' && this.end('lost', 'lost'));
    const wait = BACKOFF[Math.min(this.tries++, BACKOFF.length - 1)]!;
    if (now + wait - this.downAt > GIVE_UP_MS) return this.end('lost', 'lost');
    this.arm(() => this.dial(), wait);
  }
  private arm(f: () => void, ms: number): void {
    this.disarm();
    this.timer = this.env.later(f, ms);
  }
  private disarm(): void {
    if (this.timer !== null) this.env.cancel(this.timer);
    this.timer = null;
  }
  /** 화면이 다시 보이거나 통신이 돌아왔다: 기다리지 않고 바로 건다 */
  wake(): void {
    if (this.conn !== 'reconnecting') return;
    this.hangUp();
    this.downAt = this.env.now();
    this.tries = 0;
    this.dial();
  }
  /** 통신이 끊겼다는 것을 브라우저가 먼저 알았다 */
  offline(): void {
    if (this.conn !== 'connected') return;
    this.cut();
    this.dropped(true);
  }
  /** 소켓을 버린다. 뒤늦게 오는 닫힘은 듣지 않는다. */
  private cut(): void {
    const s = this.sock;
    this.sock = null;
    try {
      s?.close(1000);
    } catch {
      // 아직 열리지 않은 소켓이다
    }
  }
  private hangUp(): void {
    this.cut();
    this.stopPing();
    this.disarm();
  }
  private end(conn: Conn, reason: Reason | null): void {
    this.hangUp();
    this.conn = conn;
    this.reason = reason;
    this.hooks.change?.();
  }
  /** 방에서 나간다. 자리도 열쇠도 버린다. */
  leave(): void {
    if (this.conn === 'idle') return;
    this.send({ t: 'leave' });
    this.turn++;
    Object.assign(this, { code: '', you: null, room: null, players: [], startAt: 0, bots: [], tanks: [], goal: null, run: null, report: null });
    this.end('idle', null);
  }

  /* ---------- 보내기 ---------- */
  private send(m: ClientMsg): boolean {
    // 1: 열림. 닫히는 중인 소켓에 쓰면 예외가 난다.
    if (this.sock?.readyState !== 1) return false;
    this.sock.send(encode(m));
    return true;
  }
  /** 내 자세. 화면이 60번을 불러도 초당 열 번만 나간다. */
  state(p: Pick<Pose, 'x' | 'z' | 'yaw' | 'pitch'> & { y?: number; c?: boolean; a?: boolean; s?: boolean; life?: number; v?: boolean }): boolean {
    const now = this.env.now();
    if (this.conn !== 'connected' || now - this.stateAt < STATE_MS) return false;
    // 화면 박자에 밀린 만큼 다음을 당긴다. 그래야 평균이 10Hz다.
    this.stateAt = now - this.stateAt < STATE_MS * 1.5 ? this.stateAt + STATE_MS : now;
    return this.send({ t: 'state', x: p.x, z: p.z, yaw: p.yaw, pitch: p.pitch, ...(p.y !== undefined && { y: p.y }), ...(p.c && { c: true }), ...(p.a && { a: true }), ...(p.s && { s: true }), ...(p.life !== undefined && { life: p.life }), ...(p.v && { v: true }) });
  }
  fire(d: { x: number; y: number; z: number }): boolean {
    return this.conn === 'connected' && this.send({ t: 'fire', dx: d.x, dy: d.y, dz: d.z });
  }
  hit(to: string, dmg: number = RULES.dmg): boolean {
    return this.conn === 'connected' && this.send({ t: 'hit', to, dmg });
  }
  respawn(): boolean {
    return this.conn === 'connected' && this.send({ t: 'respawn' });
  }
  start(): boolean {
    return this.conn === 'connected' && this.send({ t: 'start' });
  }
  again(): boolean {
    return this.conn === 'connected' && this.send({ t: 'again' });
  }
  /** 아래는 맵을 고른 방의 것이다 */
  map(map: MapId): boolean {
    return this.conn === 'connected' && this.send({ t: 'map', map });
  }
  gear(w: GunId): boolean {
    return this.conn === 'connected' && this.send({ t: 'gear', w });
  }
  strike(aim: Aim, hits: Tally[]): boolean {
    return this.conn === 'connected' && this.send({ t: 'strike', ...aim, hits });
  }
  reload(): boolean {
    return this.conn === 'connected' && this.send({ t: 'reload' });
  }
  toss(aim: Aim): boolean {
    return this.conn === 'connected' && this.send({ t: 'throw', ...aim });
  }
  /** 아래는 전술 모드의 것이다 */
  op(op: OpId | 'none'): boolean {
    return this.conn === 'connected' && this.send({ t: 'op', op });
  }
  order(order: Order): boolean {
    return this.conn === 'connected' && this.send({ t: 'order', order });
  }
  board(tank: string | null): boolean {
    return this.conn === 'connected' && this.send({ t: 'board', tank });
  }
  drive(f: number, r: number): boolean {
    return this.conn === 'connected' && this.send({ t: 'drive', f, r });
  }
  cannon(aim: Aim): boolean {
    return this.conn === 'connected' && this.send({ t: 'cannon', ...aim });
  }
  rocket(aim: Aim): boolean {
    return this.conn === 'connected' && this.send({ t: 'rocket', ...aim });
  }
  /** 아래는 협동 캠페인의 것이다 */
  coop(coop: CoopId | 'none'): boolean {
    return this.conn === 'connected' && this.send({ t: 'coop', coop });
  }
  revive(to: string): boolean {
    return this.conn === 'connected' && this.send({ t: 'revive', to });
  }
  next(): boolean {
    return this.conn === 'connected' && this.send({ t: 'next' });
  }
  /** 아래는 실제 캠페인 방의 것이다 */
  camp(arc: ArcId | 'none', act = 0): boolean {
    return this.conn === 'connected' && this.send({ t: 'camp', arc, act });
  }
  world(mark: Mark, w: World): boolean {
    return this.conn === 'connected' && this.send({ t: 'world', ...mark, w });
  }
  foe(hits: Blow[]): boolean {
    return this.conn === 'connected' && this.send({ t: 'foe', hits });
  }
  fell(): boolean {
    return this.conn === 'connected' && this.send({ t: 'fell' });
  }
  verdict(win: boolean): boolean {
    return this.conn === 'connected' && this.send({ t: 'verdict', win });
  }
  private ping = (): void => {
    this.misses = this.heard ? 0 : this.misses + 1;
    if (this.misses >= MISS_MAX) {
      this.cut();
      return this.dropped(true);
    }
    this.heard = false;
    this.send({ t: 'ping', c: this.env.now(), ...(this.pingMs && { ms: this.pingMs }) });
    this.pinger = this.env.later(this.ping, PING_MS);
  };
  private stopPing(): void {
    if (this.pinger !== null) this.env.cancel(this.pinger);
    this.pinger = null;
  }

  /* ---------- 받기 ---------- */
  /** 남의 지금 자세. 보간할 것이 없으면 마지막으로 안 자리다. */
  pose(p: Pick<MpPlayer, 'buf' | 'x' | 'z' | 'yaw' | 'pitch' | 'y'> & { c?: boolean | number; a?: boolean | number }): Pose {
    return sample(p.buf, this.env.now()) ?? { x: p.x, z: p.z, yaw: p.yaw, pitch: p.pitch, ...(p.y !== undefined && { y: p.y, c: +!!p.c, a: +!!p.a }) };
  }
  private receive(m: ServerMsg): void {
    const { players, room } = this;
    const who = (id: string): MpPlayer | undefined => players.find((p) => p.id === id);
    let changed = true;
    switch (m.t) {
      case 'welcome': {
        const { token, ...you } = m.you;
        this.token = token;
        this.env.token(this.code, token);
        this.you = you;
        this.name = you.name;
        this.setRoom(m.room);
        this.players = m.players.map((p) => ({ ...p, buf: [] }));
        this.seq = m.seq;
        this.downAt = null;
        this.tries = 0;
        this.conn = 'connected';
        this.disarm();
        this.stopPing();
        this.ping();
        break;
      }
      case 'joined': {
        const p = who(m.player.id);
        if (p) Object.assign(p, m.player);
        else players.push({ ...m.player, buf: [] });
        if (this.you?.id === m.player.id) Object.assign(this.you, { team: m.player.team, slot: m.player.slot });
        break;
      }
      case 'left':
        this.players = players.filter((p) => p.id !== m.id);
        break;
      case 'snap':
        changed = false;
        if (m.seq <= this.seq) break;
        this.seq = m.seq;
        m.players.forEach(([id, x, z, yaw, pitch, hp, alive, kills], i) => {
          const p = who(id);
          if (!p) return;
          const [y, flags = 0, gun = 0] = m.more?.[i] ?? [];
          Object.assign(p, { x, z, yaw, pitch, hp, kills, alive: alive === 1 }, y !== undefined && { y, c: !!(flags & 1), a: !!(flags & 2), s: !!(flags & 4), v: !!(flags & 8), w: GUN_IDS[gun] });
          push(p.buf, { seq: m.seq, at: this.env.now(), x, z, yaw, pitch, ...(y !== undefined && { y, c: flags & 1, a: (flags >> 1) & 1 }) });
        });
        if (m.obj) this.war(m, m.obj);
        if (m.camp) this.run = m.camp;
        break;
      case 'hit': {
        const p = who(m.to);
        if (p) p.hp = m.hp;
        break;
      }
      case 'down': {
        const [p, by] = [who(m.id), who(m.by)];
        if (p) Object.assign(p, { alive: false, hp: 0, deaths: p.deaths + 1 }, (room!.coop ?? room!.camp) && { fellAt: this.env.now() });
        if (by) {
          by.kills++;
          by.score++;
          room!.scores[by.team]++;
        }
        break;
      }
      case 'respawn': {
        const p = who(m.id);
        // 쓰러진 자리에서 스폰까지 미끄러져 보이지 않게 쌓아 둔 것을 비운다
        if (p) Object.assign(p, { x: m.x, z: m.z, hp: RULES.hp, alive: true, buf: [], ...(p.y !== undefined && { y: 0, c: false, a: false, s: false }) });
        break;
      }
      case 'phase':
        // 맵이 정해지면 서버는 고르지 않은 사람에게 돌격소총을 쥐여 준다
        if (m.map) for (const p of this.players) p.w ??= 'rifle';
        // 모드는 풀릴 수도 있어 늘 소식대로 맞춘다
        if (room!.op) delete room!.op;
        if (room!.coop || m.coop) {
          room!.roundSec = m.coop ? COOP.timeSec : RULES.roundSec;
          delete room!.coop;
          this.report = null;
        }
        if (room!.camp || m.camp) {
          room!.roundSec = m.camp ? CAMP.timeSec : RULES.roundSec;
          delete room!.camp;
        }
        this.setRoom({ ...room!, phase: m.phase, scores: m.scores, countdown: m.countdown, roundEnd: m.roundEnd, ts: m.ts, ...(m.map && { map: m.map }), ...(m.op && { op: m.op }), ...(m.coop && { coop: m.coop }), ...(m.camp && { camp: m.camp }) });
        if (m.phase !== 'playing') [this.bots, this.tanks, this.goal, this.run] = [[], [], null, null];
        // 새 판이거나 다시 로비다
        if (m.scores[0] + m.scores[1] === 0) for (const p of players) Object.assign(p, { kills: 0, deaths: 0, score: 0, hp: RULES.hp, alive: true }, m.coop && { revives: 0, wrecks: 0 });
        break;
      case 'end':
        if (room!.coop) {
          this.report = this.tally;
          if (this.goal && m.winner === 0) this.goal.prog = 100;
        }
        Object.assign(room!, { phase: 'ended', scores: m.scores });
        this.winner = m.winner;
        break;
      case 'pong':
        this.pingMs = Math.max(1, Math.round(this.env.now() - m.c));
        for (const [id, ms] of m.pings) Object.assign(who(id) ?? {}, { pingMs: ms });
        if (this.me) this.me.pingMs = this.pingMs;
        break;
      case 'error':
        if (m.code === 'full') this.reason = 'full';
        break;
      case 'revived': {
        const [p, by] = [who(m.id), who(m.by)];
        if (p) Object.assign(p, { x: m.x, z: m.z, hp: m.hp, alive: true, buf: [], c: false, a: false, s: false });
        if (by) Object.assign(by, { revives: (by.revives ?? 0) + 1, score: by.score + 1 });
        if (this.goal) this.goal.revives = (this.goal.revives ?? 0) + 1;
        if (this.run && by) this.run.revives++;
        break;
      }
      case 'coopstage':
        if (this.goal) Object.assign(this.goal, { stage: m.stage, name: m.name, prog: 0 });
        // 새로 선 적이 쓰러진 적의 번호를 이어받는다. 그 자리에서 미끄러져 오지 않게 비운다.
        this.bots = this.bots.filter((b) => !b.team && b.state);
        break;
      default:
        changed = false;
        if (room?.coop) this.toll(m);
    }
    this.hooks.event?.(m);
    if (changed) this.hooks.change?.();
  }
  /** 협동 작전의 처치와 격파. 마지막 한 방 뒤에는 스냅샷이 오지 않아 소식으로도 센다. */
  private toll(m: ServerMsg): void {
    if (m.t !== 'botdown' && m.t !== 'tankdown') return;
    const by = this.players.find((p) => p.id === m.by);
    if (m.t === 'tankdown') {
      const t = this.tanks.find((q) => q.id === m.tank);
      if (t) Object.assign(t, { alive: false, hp: 0, rider: null });
      if (!t?.team) return;
      this.room!.scores[0] += TANK.score;
      if (by) Object.assign(by, { wrecks: (by.wrecks ?? 0) + 1, score: by.score + TANK.score });
      return;
    }
    const b = this.bots.find((q) => q.id === m.id);
    if (b) Object.assign(b, { state: 0, hp: 0 });
    if (m.id[1] !== '1') return;
    this.room!.scores[0]++;
    if (by) Object.assign(by, { kills: by.kills + 1, score: by.score + 1 });
  }
  /** 협동 작전의 지금까지의 셈. 점수에는 처치 하나에 1점, 적 전차 한 대에 TANK.score가 쌓여 있다. 다른 방이면 null. */
  get tally(): CoopReport | null {
    const { room } = this;
    if (this.report || !room?.coop) return this.report;
    const tanks = this.tanks.filter((t) => t.team && !t.alive).length;
    const mvp = mvpOf(this.players);
    return { time: Math.round(COOP.timeSec - this.timeLeft), kills: room.scores[0] - tanks * TANK.score, tanks, revives: this.goal?.revives ?? 0, mvp: mvp && { id: mvp.id, name: mvp.name } };
  }
  /** 쓰러진 사람을 살릴 수 있는 시간이 남은 초. 서 있거나 탈락했으면 0. 쓰러지는 것을 보지 못했으면 서버가 탈락을 알릴 때까지 꽉 찬 것으로 본다. */
  graceOf(p: MpPlayer): number {
    const { room, goal, run } = this;
    if (!p.alive && room?.camp && room.phase === 'playing') return run?.gone.includes(p.id) ? 0 : Math.max(0, (CAMP.graceMs - (p.fellAt === undefined ? 0 : this.env.now() - p.fellAt)) / 1000);
    if (p.alive || !room?.coop || room.phase !== 'playing' || goal?.gone?.includes(goal.ids.indexOf(p.id))) return 0;
    return Math.max(0, (REVIVE.graceMs - (p.fellAt === undefined ? 0 : this.env.now() - p.fellAt)) / 1000);
  }
  /** 전술 모드의 스냅샷. 다시 나온 것은 쓰러진 자리에서 미끄러져 오지 않는다. */
  private war({ seq, players, bots = [], tanks = [] }: Extract<ServerMsg, { t: 'snap' }>, obj: GoalInfo): void {
    const at = this.env.now();
    const ids = players.map(([id]) => id);
    this.bots = bots.map(([id, x, z, yaw, hp, state, y]) => {
      const was = this.bots.find((b) => b.id === id);
      const buf = was && (was.state || !state) ? was.buf : [];
      push(buf, { seq, at, x, z, yaw, pitch: 0, y, c: 0, a: 0 });
      return { id, team: +id[1]! as TeamNo, x, y, z, yaw, pitch: 0, c: 0, a: 0, hp, state, buf };
    });
    const { op, coop } = this.room!;
    const hulls = coop ? COOPS[coop].tanks : OPS[op!].tanks;
    this.tanks = tanks.map(([id, x, z, yaw, tur, hp, alive, rider]) => {
      const was = this.tanks.find((t) => t.id === id);
      const buf = was && (was.alive || !alive) ? was.buf : [];
      push(buf, { seq, at, x, z, yaw, pitch: tur });
      return { id, team: hulls[+id.slice(1)]!.team, x, z, yaw, pitch: tur, hp, alive: alive === 1, rider: ids[rider] ?? null, buf };
    });
    this.goal = { ...obj, ids };
    this.room!.scores = [...obj.sc];
  }
  private setRoom(room: RoomInfo): void {
    const now = this.env.now();
    this.room = room;
    this.offset = room.ts - now;
    this.startAt = room.countdown > 0 ? now + room.countdown * 1000 : 0;
  }
}
