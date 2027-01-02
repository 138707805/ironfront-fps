import type { Camera } from 'three';
import type { Sound } from '../audio';
import { fullscreen } from '../fullscreen';
import { ARCS, CAMP, isAct, isArc, openerOf, type ArcId, type Camp } from './camp';
import { CampHud } from './camphud';
import { CampLink, soloInfo, type Field } from './camplink';
import { actName, ARC_NAMES } from './campnames';
import { MpClient, type Conn } from './client';
import { COOP_IDS, COOP_NAMES, isCoop, STAGES, type CoopId } from './coop';
import { MpGame } from './game';
import { isGun, type GunId } from './loadout';
import { MpLobby, NOTICE } from './lobby';
import { isMap, MAPS, type MapId } from './maps2';
import { isOp, OPS, OP_NAMES, type OpId } from './ops';
import { linkCode, normalizeCode, type ServerMsg } from './protocol';
import { cleanNick, CODE_LEN, hostOf } from './roomcore';
import { ORDERS, type Order } from './squad';

export interface MpHost {
  sound: Sound;
  mobile: boolean;
  /** 창을 여닫은 뒤 뒤로가기 기록을 맞춘다 */
  guard(): void;
  /** 멀티플레이 창이 열리거나 닫혔다. 혼자 하는 게임의 루프가 쉬고, 닫히면 하늘을 되돌린다. */
  show(on: boolean): void;
  /** 실제 캠페인의 전장. 방이 캠페인을 고르면 이 막들이 그대로 열린다. */
  field?: Field & { link: CampLink; readonly camera: Camera };
  /** 전장에서 타이틀로 돌아온다 */
  title?(): void;
}
/** 이보다 오래 돈 막에 들어가면 상륙과 컷신을 건너뛴다(초) */
const LATE_SEC = 8;
const OLD_SERVER = '이 서버는 아직 실제 캠페인 협동을 모릅니다. 협동 작전으로 바꿨습니다';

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
  /** 이 연결에서 방에 이미 알린 맵과 무기와 캠페인 */
  private told = { map: false, gun: '', camp: false };
  /** 함께 깰 막. 방을 열기 전에 골라도 기억했다가, eager면 새 방에 알린다. */
  want: { arc: ArcId; act: number } = { arc: 'lastlight', act: 1 };
  private eager = false;
  /** 방 없이 바로 연 막 */
  solo: ArcId | null = null;
  /** 실제 캠페인의 전장이 화면에 있는지. 그동안에는 혼자 하는 게임의 루프가 돈다. */
  field = false;
  readonly link: CampLink;
  private readonly hud: CampHud | null = null;

  constructor(private readonly host: MpHost) {
    const { sound } = host;
    const client = (this.client = new MpClient({ change: () => this.change(), event: (m) => this.event(m) }));
    this.game = new MpGame(client, sound, host.mobile, host.guard, () => this.close());
    // 전장이 없는 곳에서는 켜질 일이 없다 (deploy만 켠다)
    this.link = new CampLink(client, host.field!);
    if (host.field) {
      host.field.link = this.link;
      this.hud = new CampHud(client, this.link, () => void this.revive(), () => sound.ui());
    }
    // 커서를 잡고 싸우는 PC에서는 전투 중 단추를 누를 수 없으니 일시정지에도 하나 둔다
    for (const id of ['mp-fullscreen', 'mp-fullscreen-pause']) fullscreen.bind(document.getElementById(id)!, () => sound.ui());
    this.lobby = new MpLobby(client, {
      tap: () => sound.ui(),
      guard: host.guard,
      create: () => void this.create(),
      join: (code) => void this.join(code),
      go: () => {
        const phase = client.room?.phase;
        if (phase === 'playing') {
          this.round = 0;
          this.change();
        }
        else if (phase === 'ended') client.again();
        else client.start();
      },
      map: (id) => void this.setMap(id),
      gear: (id) => void this.gear(id),
      op: (id) => void client.op(id),
      coop: (id) => void client.coop(id),
      camp: (arc, act) => void this.setCamp(arc, act),
      want: () => this.want,
      // 전장으로 나가며 닫은 것은 나간 것이 아니다
      closed: () => void (this.field || this.close()),
    });
    document.getElementById('mp-open')!.addEventListener('click', () => {
      sound.ui();
      this.eager = false;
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
    this.active = this.eager = false;
    this.withdraw();
    this.game.exit();
    void fullscreen.release();
    if (this.lobby.dialog.open) this.lobby.dialog.close();
    this.client.leave();
    this.host.guard();
    this.host.show(false);
  }
  /** 방에서만 나간다. 창은 이름과 코드를 넣는 입구로 돌아간다. */
  leave(): void {
    this.game.exit();
    this.client.leave();
    if (this.withdraw()) this.lobby.open();
  }

  /* ---------- 실제 캠페인 ---------- */
  /** 방이 시작한 막을 연다. 제2전역은 제 페이지에 있으니 코드를 들고 옮겨 간다 (같은 탭의 열쇠로 같은 자리를 잇는다). */
  private deploy({ arc, act }: Camp): void {
    if (arc !== 'lastlight') return location.assign(`normandy/#mp=${this.client.code}`);
    this.field = true;
    if (this.lobby.dialog.open) this.lobby.dialog.close();
    this.host.guard();
    this.link.enter(act, CAMP.timeSec - this.client.timeLeft > LATE_SEC);
  }
  /** 전장을 접는다. 접을 것이 있었으면 true. */
  private withdraw(): boolean {
    if (!this.field) return false;
    this.field = false;
    this.link.leave();
    this.hud!.hide();
    this.host.title?.();
    return true;
  }
  /** 내 전장의 승패. 카드를 띄워도 되면 true. */
  settle(win: boolean): boolean {
    return !this.field || this.link.settle(win);
  }
  /** 카드의 단추: 다음 막도 다시 하기도 방이 정한다. 함께 깨는 중이 아니면 false. */
  proceed(): boolean {
    if (!this.field) return false;
    const { client } = this;
    if (this.link.opener) client.next();
    else this.hud!.say(`${openerOf(client.players, client.room?.camp)?.name ?? '방장'}님이 다음을 엽니다`);
    return true;
  }
  /** 멀티 캠페인으로 연 로비: 새 방을 열면 고른 막을 알린다 */
  offer(): boolean {
    this.eager = true;
    this.tell();
    return true;
  }
  /** 함께 깰 막을 고른다. 방에 있으면 방장이 로비에서만 바꾼다. */
  setCamp(arc: ArcId, act: number): boolean {
    if (!isArc(arc) || !isAct(arc, act)) return false;
    const { client } = this;
    if (client.room && !client.camp(arc, act)) return false;
    Object.assign(this, { want: { arc, act }, eager: true });
    if (client.room) this.told.camp = true;
    if (this.active) this.lobby.render();
    return true;
  }
  /** 방 없이 바로 시작한다. AI 전우와 함께 싸운다. */
  startSolo(arc: ArcId, act: number, run: (act: number) => boolean): boolean {
    if (!isArc(arc) || !isAct(arc, act)) return false;
    this.close();
    if (!run(act)) return false;
    this.solo = arc;
    return true;
  }
  revive(): string | null {
    return this.field ? this.link.revive() : this.game.revive();
  }
  /** 그린 뒤: 동료의 이름표와 쓰러진 사람의 칸 */
  draw(): void {
    if (this.field) this.hud!.update(this.host.field!.camera);
  }
  private event(m: ServerMsg): void {
    if (m.t === 'error' && m.code === 'bad_msg' && this.told.camp && !this.client.room?.camp && !this.lobby.old) {
      this.lobby.old = OLD_SERVER;
      this.client.coop(COOP_IDS[0]!);
    }
    if (this.client.room?.camp) this.link.hear(m);
    else this.game.event(m);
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
    if (client.conn !== 'connected' || !room || !me) return void (this.told = { map: false, gun: '', camp: false });
    const choosing = room.phase === 'lobby' && !client.countdown && hostOf(client.players) === me;
    if (!room.map) {
      if (told.map || !choosing) return;
      told.map = client.map(this.map);
    } else if (this.eager && choosing && !told.camp && !room.camp && !room.coop && !room.op) told.camp = client.camp(this.want.arc, this.want.act);
    else if (me.w !== game.gun && told.gun !== game.gun && client.gear(game.gun)) told.gun = game.gun;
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
      if (conn === 'connecting') this.lobby.old = '';
      if (conn === 'lost' || conn === 'closed') {
        if (game.open) game.exit();
        if (this.withdraw()) this.lobby.open();
        this.lobby.fill(client.code);
      }
    }
    if (conn === 'connected' && room!.phase === 'playing' && this.round !== room!.roundEnd) {
      this.round = room!.roundEnd;
      if (room!.camp) this.deploy(room!.camp);
      else game.enter();
      // 자판 잠금(keylock)이 먼저 물었으면 이 자리는 조용히 지나간다
      void fullscreen.attempt();
    }
    if (conn === 'connected' && room!.phase === 'lobby') {
      if (game.open) game.exit();
      if (this.withdraw()) this.lobby.open();
    }
    this.tell();
    if (this.active) this.lobby.render();
  }

  /** 지금 모습의 요약. 멀티플레이 창이 닫혀 있고 바로 연 막도 없으면 null. */
  state() {
    const { client, game, link } = this;
    const camp = this.active ? link.info : this.solo && this.host.field?.act ? soloInfo(this.solo, this.host.field) : null;
    if (!this.active && !camp) return null;
    const { you, room } = client;
    return {
      /** 무엇을 함께 하는 방인지. campaign이면 아래의 전역과 막이 찬다. */
      mode: camp ? ('campaign' as const) : room?.coop ? ('coop' as const) : room?.op ? ('op' as const) : ('versus' as const),
      arc: camp?.arc ?? null,
      arcName: camp?.arcName ?? null,
      act: camp?.act ?? null,
      actName: camp?.actName ?? null,
      role: camp?.role ?? null,
      count: camp?.count ?? client.players.filter((p) => p.connected).length,
      cleared: camp?.done ?? [],
      fallen: camp?.fallen ?? [],
      solo: !this.active,
      /** 로비에서 고른 캠페인. 방을 열기 전에도 있다. */
      pick: { ...this.want, arcName: ARC_NAMES[this.want.arc], actName: actName(this.want.arc, this.want.act) },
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
      battle: game.open || this.field || !this.active,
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
      stage: camp ? camp.stage : room?.coop && client.goal ? (client.goal.stage ?? 0) + 1 : null,
      stageName: camp ? camp.stageName : (room?.coop && client.goal?.name) || null,
      stageCount: camp ? ARCS[camp.arc] : room?.coop ? STAGES : null,
      progress: camp ? camp.progress : room?.coop && client.goal ? (client.goal.prog ?? 0) : null,
      revives: camp?.revives ?? client.goal?.revives ?? 0,
      /** 쓰러진 나와 가장 가까운 쓰러진 동료의 남은 시간(초). 끝난 작전의 요약. */
      down: camp ? camp.down : room?.coop && room.phase === 'playing' && client.me?.alive === false ? { left: client.graceOf(client.me) } : null,
      allyDown: camp ? camp.allyDown : game.ally,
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
    revive: (): string | null => this.revive(),
    /** 결과 창에서 다음 작전이나 다음 막으로 */
    next: (): boolean => !!(this.client.room?.coop ?? this.client.room?.camp) && this.client.room!.phase === 'ended' && this.client.next(),
    /** 실제 캠페인을 고른다. 방을 열기 전이면 기억해 둔다. */
    camp: (arc: ArcId, act: number): boolean => this.setCamp(arc, act),
    /** 실제 캠페인에서 나를 쓰러뜨린다 */
    down: (): boolean => this.field && this.link.topple(),
    /** 내 전장에 동료의 몸으로 서 있는 자리들 */
    party: () => this.link.party.map(({ p, at }) => ({ id: p.id, name: p.name, alive: p.alive, at })),
    /** 지금까지의 작전. 협동 방이 아니면 null. */
    coopStats: () => {
      const [s, sum] = [this.state(), this.client.tally];
      if (!s?.coop || !sum) return null;
      const { stage, stageName, progress, down, allyDown } = s;
      return { stage, stageName, progress, down, allyDown, ...sum, names: s.players.map((p) => p.name) };
    },
  };
}
