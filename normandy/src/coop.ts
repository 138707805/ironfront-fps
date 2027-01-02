import { fullscreen } from '../../src/fullscreen';
import { ARCS, CAMP, isAct, openerOf } from '../../src/mp/camp';
import { CampHud } from '../../src/mp/camphud';
import { CampLink, soloInfo } from '../../src/mp/camplink';
import { MpClient, type Conn } from '../../src/mp/client';
import { linkCode } from '../../src/mp/protocol';
import { hostOf } from '../../src/mp/roomcore';
import { NormandyField } from './coopfield';
import type { Game } from './game';

/** 이보다 오래 돈 단계에 들어가면 뒤늦게 온 것이다(초) */
const LATE_SEC = 8;

/** 본편 로비에서 넘어온 방. 방 고르기와 로비는 본편에 있고, 여기서는 싸우는 동안만 잇는다. */
export class Coop {
  readonly field: NormandyField;
  readonly link: CampLink;
  private readonly client: MpClient;
  private readonly hud: CampHud;
  private round = 0;
  private tries = 0;
  private was: Conn = 'idle';
  private solo = false;

  constructor(private readonly game: Game, private readonly loading: HTMLElement, tap: () => void) {
    this.field = new NormandyField(game);
    this.client = new MpClient({ change: () => this.change(), event: (m) => this.link.hear(m) });
    this.link = this.field.link = new CampLink(this.client, this.field);
    this.hud = new CampHud(this.client, this.link, () => void this.link.revive(), tap);
    addEventListener('online', () => this.client.wake());
    addEventListener('offline', () => this.client.offline());
    document.addEventListener('visibilitychange', () => !document.hidden && this.client.wake());
    addEventListener('hashchange', () => this.follow());
  }
  /** 방에 붙어 함께 싸우는 중인지 */
  get joined(): boolean {
    return this.client.conn !== 'idle';
  }
  /** #mp=ABCD면 그 방의 내 자리로, #coop=3이면 혼자 3단계부터. 방의 주소는 새로 고쳐도 돌아오도록 남겨 둔다. */
  follow(): void {
    const { hash } = location;
    const act = Number(/^#coop=(\d)$/.exec(hash)?.[1]);
    if (isAct('normandy', act)) {
      this.tidy();
      this.start(act);
    }
    const code = linkCode(hash);
    if (!code || code === this.client.code) return;
    this.wait('전우와 합류하는 중');
    void this.client.join(code, '');
  }
  /** 방 없이 바로 시작한다. AI 분대와 함께 싸운다. */
  start(act: number): boolean {
    if (!isAct('normandy', act)) return false;
    this.close();
    this.solo = true;
    this.game.startMission(act - 1);
    return true;
  }
  private tidy(): void {
    history.replaceState(history.state, '', location.pathname + location.search);
  }
  private wait(text: string): void {
    this.loading.textContent = text;
    this.loading.hidden = !text;
  }
  /** 방에서 나간다 */
  close(): void {
    this.solo = false;
    if (!this.joined) return;
    this.link.leave();
    this.hud.hide();
    this.client.leave();
    this.round = 0;
    this.tidy();
    void fullscreen.release();
  }
  private change(): void {
    const { client, link } = this;
    const { conn, room } = client;
    const was = this.was;
    this.was = conn;
    if ((conn === 'lost' || conn === 'closed') && conn !== was) {
      // 막 열린 페이지는 그림을 굽느라 첫 연결을 놓치기 쉽다: 몇 번 더 걸어 본다
      if (!this.round && (client.reason === 'offline' || client.reason === 'lost') && this.tries++ < 3) return void client.join(client.code, '');
      this.wait('');
      this.close();
      if (this.game.phase !== 'title') this.game.toTitle();
      return this.hud.say('방과 연결이 끊겼습니다 — 본편에서 다시 입장하세요');
    }
    if (conn !== 'connected' || !room) return;
    // 로비와 결과 창, 다른 전역은 본편에 있다
    if (room.camp?.arc !== 'normandy' || room.phase === 'lobby' || (room.phase !== 'playing' && !this.round)) return location.replace(`../#mp=${client.code}`);
    if (room.phase !== 'playing' || this.round === room.roundEnd) return;
    this.round = room.roundEnd;
    this.tries = 0;
    this.wait('');
    link.enter(room.camp.act, CAMP.timeSec - client.timeLeft > LATE_SEC);
    void fullscreen.attempt();
  }
  settle(win: boolean): boolean {
    return !this.joined || this.link.settle(win);
  }
  /** 끝난 창의 단추. 다음은 방이 정한다. 함께 깨는 중이 아니면 false. */
  proceed(): boolean {
    if (!this.joined) return false;
    const { client } = this;
    if (this.link.opener) client.next();
    else this.hud.say(`${openerOf(client.players, client.room?.camp)?.name ?? '방장'}님이 다음을 엽니다`);
    return true;
  }
  draw(): void {
    if (this.joined) this.hud.update(this.field.camera);
  }
  /** 본편의 getState().mp와 같은 칸. 함께 깨는 중도 바로 연 단계도 아니면 null. */
  state() {
    const { client, field } = this;
    const camp = this.joined ? this.link.info : this.solo && field.act ? soloInfo('normandy', field) : null;
    if (!camp) return null;
    const { room } = client;
    return {
      mode: 'campaign' as const, arc: camp.arc, arcName: camp.arcName, act: camp.act, actName: camp.actName, role: camp.role, count: camp.count,
      cleared: camp.done, fallen: camp.fallen, solo: !this.joined,
      phase: room?.phase ?? null, code: client.code, conn: client.conn, reason: client.reason, you: client.you && { ...client.you },
      players: client.players.map(({ buf: _, ...p }) => ({ ...p, ping: p.pingMs })), host: hostOf(client.players)?.id ?? null,
      timeLeft: client.timeLeft, winner: room?.phase === 'ended' ? client.winner : null, ping: client.pingMs, battle: field.live,
      stage: camp.stage, stageName: camp.stageName, stageCount: ARCS.normandy, progress: camp.progress, revives: camp.revives, down: camp.down, allyDown: camp.allyDown,
    };
  }
  /** 자동 검증용 */
  readonly debug = {
    state: () => this.state(),
    drop: (): void => this.client.offline(),
    revive: (): string | null => this.link.revive(),
    next: (): boolean => this.client.room?.phase === 'ended' && this.client.next(),
    down: (): boolean => this.joined && this.link.topple(),
    party: () => this.link.party.map(({ p, at }) => ({ id: p.id, name: p.name, alive: p.alive, at })),
    pose: (id: string) => {
      const p = this.client.players.find((q) => q.id === id);
      return p ? this.client.pose(p) : null;
    },
  };
}
