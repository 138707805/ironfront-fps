import type { Sound } from '../audio';
import { MpClient, type Conn } from './client';
import { MpGame } from './game';
import { MpLobby, NOTICE } from './lobby';
import { linkCode, normalizeCode } from './protocol';
import { cleanNick, CODE_LEN } from './roomcore';

export interface MpHost {
  sound: Sound;
  mobile: boolean;
  /** 창을 여닫은 뒤 뒤로가기 기록을 맞춘다 */
  guard(): void;
  /** 멀티플레이 창이 열리거나 닫혔다. 혼자 하는 게임의 루프가 쉬고, 닫히면 하늘을 되돌린다. */
  show(on: boolean): void;
}

/** 방 서버와의 연결, 로비, 판을 하나로 묶는다 */
export class MpSession {
  /** 멀티플레이 창이 열려 있는지 */
  active = false;
  private readonly client: MpClient;
  private readonly lobby: MpLobby;
  private readonly game: MpGame;
  private was: Conn = 'idle';
  /** 저절로 연 판. 로비로 나온 사람을 다시 끌고 들어가지 않는다. */
  private round = 0;

  constructor(private readonly host: MpHost) {
    const { sound } = host;
    const client = (this.client = new MpClient({ change: () => this.change(), event: (m) => this.game.event(m) }));
    this.game = new MpGame(client, sound, host.mobile, host.guard, () => this.close());
    this.lobby = new MpLobby(client, {
      tap: () => sound.ui(),
      guard: host.guard,
      create: () => void this.create(),
      join: (code) => void this.join(code),
      go: () => {
        const phase = client.room?.phase;
        if (phase === 'playing') this.game.enter();
        else if (phase === 'ended') client.again();
        else client.start();
      },
      closed: () => this.close(),
    });
    document.getElementById('mp-open')!.addEventListener('click', () => {
      sound.ui();
      this.open();
    });
    addEventListener('online', () => client.wake());
    addEventListener('offline', () => client.offline());
    document.addEventListener('visibilitychange', () => !document.hidden && client.wake());
    addEventListener('hashchange', () => this.follow());
  }

  open(): void {
    if (!this.active) this.host.show((this.active = true));
    this.lobby.open();
  }
  /** 방에서 나가 타이틀로 돌아간다. 창의 close 소식으로 또 불려도 된다. */
  close(): void {
    if (!this.active) return;
    this.active = false;
    this.game.exit();
    if (this.lobby.dialog.open) this.lobby.dialog.close();
    this.client.leave();
    this.host.guard();
    this.host.show(false);
  }
  /** 방에서만 나간다. 창은 이름과 코드를 넣는 입구로 돌아간다. */
  leave(): void {
    this.game.exit();
    this.client.leave();
  }
  /** 주소가 #mp=ABCD면 그 방으로 바로 들어간다. 해시는 지워 뒤로가기와 새로고침에 남기지 않는다. */
  follow(): void {
    const { hash, pathname, search } = location;
    if (!/^#mp=/i.test(hash)) return;
    history.replaceState(history.state, '', pathname + search);
    const code = linkCode(hash);
    if (code) return void this.join(code);
    this.open();
    this.lobby.fill(hash.slice(4));
    this.lobby.say(NOTICE.not_found);
  }
  create(): Promise<string | null> {
    this.open();
    return this.client.create(cleanNick(this.lobby.name));
  }
  async join(raw: string): Promise<boolean> {
    const code = normalizeCode(raw);
    this.open();
    this.lobby.fill(code);
    if (code.length === CODE_LEN) return this.client.join(code, cleanNick(this.lobby.name));
    this.lobby.say('방 코드 네 글자를 넣어 주세요');
    return false;
  }

  private change(): void {
    const { client, game } = this;
    const { conn, room } = client;
    const was = this.was;
    this.was = conn;
    if (conn !== was) {
      // 새로 들어가는 방이면 도는 판에 바로 끼어든다
      if (conn === 'connecting') this.round = 0;
      if (conn === 'reconnecting') game.link(false);
      if (conn === 'connected' && was === 'reconnecting') game.link(true);
      if (conn === 'lost' || conn === 'closed') {
        if (game.open) game.exit();
        this.lobby.fill(client.code);
      }
    }
    if (conn === 'connected' && room!.phase === 'playing' && this.round !== room!.roundEnd) {
      this.round = room!.roundEnd;
      game.enter();
    }
    if (conn === 'connected' && room!.phase === 'lobby' && game.open) game.exit();
    if (this.active) this.lobby.render();
  }

  /** 지금 모습의 요약. 멀티플레이 창이 닫혀 있으면 null. */
  state() {
    const { client, game } = this;
    if (!this.active) return null;
    const { you, room } = client;
    return {
      phase: room?.phase ?? null,
      code: client.code,
      conn: client.conn,
      reason: client.reason,
      seq: client.seq,
      you: you && { ...you },
      players: client.players.map(({ buf: _, ...p }) => ({ ...p, ...(p.id === you?.id && game.open && { x: game.at.x, z: game.at.z }), ping: p.pingMs })),
      scores: room ? [...room.scores] : [0, 0],
      timeLeft: client.timeLeft,
      countdown: client.countdown,
      winner: room?.phase === 'ended' ? client.winner : null,
      pingMs: client.pingMs,
      ping: client.pingMs,
      /** 전투 화면이 열려 있는지 */
      battle: game.open,
    };
  }

  /* ---------- 자동 검증용 ---------- */
  readonly debug = {
    state: () => this.state(),
    setNick: (name: string): void => void (this.lobby.name = cleanNick(name)),
    teleport: (x: number, z: number): void => this.game.teleport(x, z),
    lookAt: (yaw: number, pitch = 0): void => this.game.lookAt(yaw, pitch),
    /** 보는 쪽으로 한 발. 맞힌 사람의 id나 null. */
    fire: (): string | null => this.game.shoot(),
    hit: (to: string, dmg?: number): boolean => this.client.hit(to, dmg),
    respawn: (): boolean => this.client.respawn(),
    start: (): boolean => this.client.start(),
    again: (): boolean => this.client.again(),
    /** 선을 일부러 끊는다. 곧 스스로 되돌아온다. */
    drop: (): void => this.client.offline(),
    /** 남이 화면에 그려지는 자리 (보간한 값) */
    pose: (id: string) => {
      const p = this.client.players.find((q) => q.id === id);
      return p ? this.client.pose(p) : null;
    },
    /** 내 자리와 시점 */
    at: () => this.game.at,
    /** 지난 프레임의 드로우콜과 삼각형 */
    stats: () => this.game.stats,
  };
}
