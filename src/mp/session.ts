import type { Sound } from '../audio';
import { MpClient, type Conn } from './client';
import { COOP_NAMES, isCoop, STAGES, type CoopId } from './coop';
import { MpGame } from './game';
import { isGun, type GunId } from './loadout';
import { MpLobby, NOTICE } from './lobby';
import { isMap, MAPS, type MapId } from './maps2';
import { isOp, OPS, OP_NAMES, type OpId } from './ops';
import { linkCode, normalizeCode } from './protocol';
import { cleanNick, CODE_LEN, hostOf } from './roomcore';
import { ORDERS, type Order } from './squad';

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
  /** 방을 열 때 쓸 맵. 고르면 다음 방에서도 이 맵이다. */
  private map: MapId = 'yard';
  /** 이 연결에서 방에 이미 알린 맵과 무기 */
  private told = { map: false, gun: '' };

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
      map: (id) => void this.setMap(id),
      gear: (id) => void this.gear(id),
      op: (id) => void client.op(id),
      coop: (id) => void client.coop(id),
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

  /** 방장이 로비에서 맵을 바꾼다. 보냈으면 true. */
  setMap(id: MapId): boolean {
    if (!isMap(id)) return false;
    this.map = id;
    // 맵을 고르면 전술 모드와 협동 작전은 풀린다. 협동 작전은 map 소식 하나로 서버가 끈다. 고르던 맵 그대로여도 모드만은 풀어야 한다.
    if (this.client.room?.op && this.client.op('none') && this.client.room.map === id) return true;
    return this.client.map(id);
  }
  gear(id: GunId): boolean {
    return isGun(id) && this.game.equip(id);
  }
  /** 새 방의 방장이면 맵을, 누구든 고른 총을 방에 알린다. 옛 서버는 답하지 않으니 한 번만 말한다. */
  private tell(): void {
    const { client, game, told } = this;
    const { room, me } = client;
    if (client.conn !== 'connected' || !room || !me) return void (this.told = { map: false, gun: '' });
    if (!room.map) {
      if (told.map || room.phase !== 'lobby' || client.countdown || hostOf(client.players) !== me) return;
      told.map = client.map(this.map);
    } else if (me.w !== game.gun && told.gun !== game.gun && client.gear(game.gun)) told.gun = game.gun;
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
    this.tell();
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
      /** 고른 맵. 옛 서버의 방이면 null. */
      map: room?.map ?? null,
      mapName: room?.map ? MAPS[room.map].name : null,
      /** 맵을 고르는 사람의 id */
      host: hostOf(client.players)?.id ?? null,
      /** 든 총·탄창·예비탄·장전·수류탄과, 높이·앉기·조준·질주 */
      loadout: game.kit?.loadout ?? null,
      motion: game.kit?.motion ?? null,
      /** 쓰러지지 않고 이어 온 처치 수 */
      streak: game.kills,
      /** 전술 모드: 고른 모드와 이름, 우리 편의 목표. 맵 방이면 null. */
      op: room?.op ?? null,
      opName: room?.op ? OP_NAMES[room.op] : null,
      goal: room?.op && you ? OPS[room.op].goal[+(you.team === OPS[room.op].attack)]! : null,
      /** 지금 명령, 탄 전차와 탈 수 있는 전차의 id, 남은 로켓, 살아 있는 AI의 수 */
      order: game.front?.order ?? null,
      tank: game.front?.tank ?? null,
      nearTank: game.front?.nearTank ?? null,
      rockets: game.front?.rockets ?? 0,
      bots: game.front?.bots ?? { ally: 0, foe: 0 },
      /** 협동 작전: 고른 작전과 지금 단계(1부터), 단계가 찬 정도, 살려 낸 횟수 */
      coop: room?.coop ?? null,
      coopName: room?.coop ? COOP_NAMES[room.coop] : null,
      stage: room?.coop && client.goal ? (client.goal.stage ?? 0) + 1 : null,
      stageName: (room?.coop && client.goal?.name) || null,
      stageCount: room?.coop ? STAGES : null,
      progress: room?.coop && client.goal ? (client.goal.prog ?? 0) : null,
      revives: client.goal?.revives ?? 0,
      /** 쓰러진 나와 가장 가까운 쓰러진 동료의 남은 시간(초). 끝난 작전의 요약. */
      down: room?.coop && room.phase === 'playing' && client.me?.alive === false ? { left: client.graceOf(client.me) } : null,
      allyDown: game.ally,
      coopStats: client.report,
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
    /** 아래는 맵을 고른 방의 것이다. 방장이 로비에서 맵을 바꾼다. */
    setMap: (id: MapId): boolean => this.setMap(id),
    gear: (id: GunId): boolean => this.gear(id),
    ads: (on = true): void => this.game.aimDown(on),
    jump: (): void => this.game.jump(),
    crouch: (on = true): void => this.game.crouch(on),
    sprint: (on = true): void => this.game.dash(on),
    /** 스틱을 민 것처럼 걷는다. (0, 0)이면 선다. */
    walk: (mx: number, mz: number): void => this.game.push(mx, mz),
    reload: (): boolean => this.game.reload(),
    toss: (): boolean => this.game.toss(),
    aimAt: (id: string, head = false): boolean => this.game.aimAt(id, head),
    /** 날아가는 수류탄 */
    nades: () => this.game.lobs,
    /** 아래는 전술 모드의 것이다. 방장이 로비에서 모드를 고른다. */
    op: (id: OpId | 'none'): boolean => (id === 'none' || isOp(id)) && this.client.op(id),
    order: (name: Order): boolean => ORDERS.includes(name) && this.game.order(name),
    /** 가까운 우리 전차에 타거나 내린다. 그 전차의 id나 null. */
    board: (): string | null => this.game.board(),
    /** 스틱을 민 것처럼 몬다. f는 앞뒤, t는 오른쪽 선회. */
    drive: (f: number, t = 0): void => this.game.push(t, f),
    cannon: (): boolean => this.game.cannon(),
    rocket: (): boolean => this.game.rocket(),
    tanks: () => this.client.tanks.map(({ buf: _, pitch: tur, ...t }) => ({ ...t, tur })),
    /** 내가 탄 전차 */
    tank: () => this.debug.tanks().find((t) => t.alive && t.rider !== null && t.rider === this.client.you?.id) ?? null,
    bots: () => this.client.bots.map(({ buf: _, pitch: _p, c: _c, a: _a, ...b }) => b),
    /** 아래는 협동 캠페인의 것이다. 방장이 로비에서 작전을 고른다. */
    coop: (id: CoopId | 'none'): boolean => (id === 'none' || isCoop(id)) && hostOf(this.client.players) === this.client.me && this.client.coop(id),
    /** 곁에 쓰러진 동료를 살린다. 그 사람의 id나 null. */
    revive: (): string | null => this.game.revive(),
    /** 결과 창에서 다음 작전으로 */
    next: (): boolean => !!this.client.room?.coop && this.client.room.phase === 'ended' && this.client.next(),
    /** 지금까지의 작전. 협동 방이 아니면 null. */
    coopStats: () => {
      const [s, sum] = [this.state(), this.client.tally];
      if (!s?.coop || !sum) return null;
      const { stage, stageName, progress, down, allyDown } = s;
      return { stage, stageName, progress, down, allyDown, ...sum, names: s.players.map((p) => p.name) };
    },
  };
}
