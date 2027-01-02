import { ARC_IDS, ARCS, type ArcId } from './camp';
import { ACT_NAMES, actName, ARC_NAMES } from './campnames';
import type { MpClient, Reason } from './client';
import { COOP_IDS, COOP_NAMES, type CoopId } from './coop';
import { GUN_IDS, type GunId } from './loadout';
import { MAP_IDS, type MapId } from './maps2';
import { OP_IDS, type OpId } from './ops';
import { normalizeCode, shareLink, TEAM_NAMES } from './protocol';
import { defaultNick, hostOf, MAX_PLAYERS, quorum } from './roomcore';

const $ = <T extends HTMLElement>(id: string): T => document.getElementById(id) as T;
export const NOTICE: Record<Exclude<Reason, 'bad_msg'>, string> = {
  not_found: '방을 찾을 수 없습니다',
  full: '방이 가득 찼습니다',
  offline: '서버에 연결할 수 없습니다',
  lost: '연결이 끊겼습니다 — 다시 입장하세요',
  replaced: '다른 탭에서 이 자리로 다시 들어왔습니다',
  rate: '보낸 메시지가 너무 많아 연결이 끊겼습니다',
};
export const BUSY = '연결 중…';
/** 전역 탭과 막 단추의 이름 */
const ARC_TAB: Record<ArcId, string> = { lastlight: 'mp-coop-arc1', normandy: 'mp-coop-arc2-normandy' };
const ACT_BTN: Record<ArcId, string> = { lastlight: 'mp-coop-act', normandy: 'mp-coop-normandy' };
const COPIED_MS = 1600;
const LINK = { connected: '연결됨', reconnecting: '재접속 중' } as const;

export interface LobbyHooks {
  tap(): void;
  /** 창을 여닫은 뒤 뒤로가기 기록을 맞춘다 */
  guard(): void;
  create(): void;
  join(code: string): void;
  /** 방의 큰 단추: 시작, 돌아가기, 다시 하기 */
  go(): void;
  /** 방장이 맵을, 누구든 제 총을 고른다 */
  map(id: MapId): void;
  gear(id: GunId): void;
  op(id: OpId): void;
  coop(id: CoopId): void;
  /** 실제 캠페인의 막을 고른다. 방을 열기 전에도 듣는다. */
  camp(arc: ArcId, act: number): void;
  /** 방을 열기 전에 골라 둔 막 */
  want(): { arc: ArcId; act: number };
  /** 로비가 닫혔다. 방에 있었으면 나간다. */
  closed(): void;
}

/** 멀티플레이 창: 이름과 코드를 넣는 입구, 그리고 방 로비 */
export class MpLobby {
  readonly dialog = $<HTMLDialogElement>('mp-lobby');
  private readonly nick = $<HTMLInputElement>('mp-nick');
  private readonly code = $<HTMLInputElement>('mp-code-input');
  private readonly copy = $('mp-copy');
  private readonly start = $<HTMLButtonElement>('mp-start');
  private copied: ReturnType<typeof setTimeout> | undefined;
  private counting: ReturnType<typeof setInterval> | undefined;
  /** 옛 서버의 방이라 실제 캠페인을 고를 수 없는 까닭 */
  old = '';

  constructor(private readonly client: MpClient, private readonly hooks: LobbyHooks) {
    const on = (id: string, f: () => void): void => $(id).addEventListener('click', () => {
      hooks.tap();
      f();
    });
    on('mp-nick-reroll', () => (this.nick.value = defaultNick()));
    on('mp-create', () => hooks.create());
    on('mp-copy', () => void this.share());
    on('mp-start', () => hooks.go());
    for (const id of MAP_IDS) on(`mp-map-${id}`, () => hooks.map(id));
    for (const id of GUN_IDS) on(`mp-gun-${id}`, () => hooks.gear(id));
    for (const id of OP_IDS) on(`mp-op-${id}`, () => hooks.op(id));
    for (const id of COOP_IDS) on(`mp-coop-${id}`, () => hooks.coop(id));
    for (const arc of ARC_IDS) {
      const acts = ACT_NAMES[arc].map((name, i) => ({ id: `${ACT_BTN[arc]}-${i + 1}`, no: `${i + 1}${arc === 'lastlight' ? '막' : '단계'}`, name }));
      $(`mp-acts-${arc}`).innerHTML = acts.map(({ id, no, name }) => `<button id="${id}" class="btn mp-pick" data-testid="${id}" type="button" aria-pressed="false"><b>${no}</b><small>${name}</small></button>`).join('');
      acts.forEach(({ id }, i) => on(id, () => hooks.camp(arc, i + 1)));
      $(ARC_TAB[arc]).textContent = ARC_NAMES[arc];
      on(ARC_TAB[arc], () => hooks.camp(arc, 1));
    }
    for (const id of ['mp-leave', 'mp-close']) on(id, () => this.dialog.close());
    this.code.addEventListener('input', () => (this.code.value = normalizeCode(this.code.value)));
    $('mp-join-form').addEventListener('submit', (e) => {
      e.preventDefault();
      hooks.tap();
      hooks.join(this.code.value);
    });
    // 게임의 단축키(M 음소거 따위)가 글자를 가로채지 않게 한다
    for (const el of [this.nick, this.code]) el.addEventListener('keydown', (e) => e.stopPropagation());
    this.dialog.addEventListener('close', () => !this.dialog.open && hooks.closed());
  }

  get name(): string {
    return this.nick.value;
  }
  set name(v: string) {
    this.nick.value = v;
  }
  open(): void {
    // 첫 열림에 호출명을 하나 뽑는다. 그 뒤로는 고친 이름을 지킨다.
    this.name ||= defaultNick();
    if (!this.dialog.open) this.dialog.showModal();
    this.hooks.guard();
    this.render();
  }
  fill(code: string): void {
    this.code.value = normalizeCode(code);
  }

  private async share(): Promise<void> {
    const link = $('mp-link');
    let text = '복사됨';
    try {
      await navigator.clipboard.writeText(link.textContent!);
    } catch {
      // 클립보드를 쓸 수 없다: 보이는 링크를 골라 두어 바로 길게 눌러 복사하게 한다
      getSelection()?.selectAllChildren(link);
      text = '아래 링크를 복사하세요';
    }
    clearTimeout(this.copied);
    this.copy.textContent = text;
    this.copied = setTimeout(() => (this.copy.textContent = '링크 복사'), COPIED_MS);
  }

  /** 연결과 방의 모습대로 다시 그린다 */
  render(): void {
    const { client } = this;
    const { room, conn, reason } = client;
    const inRoom = !!room && !!client.you && (conn === 'connected' || conn === 'reconnecting');
    const busy = conn === 'connecting';
    $('mp-entry').hidden = inRoom;
    $('mp-room').hidden = $('mp-foot').hidden = !inRoom;
    for (const id of ['mp-create', 'mp-join']) $<HTMLButtonElement>(id).disabled = busy;
    const notice = $('mp-notice');
    notice.textContent = busy ? BUSY : conn === 'reconnecting' ? '재접속 중…' : reason && reason !== 'bad_msg' ? NOTICE[reason] : this.old;
    notice.dataset.bad = String(!busy && !!reason);
    this.camp(inRoom);
    if (inRoom) this.room();
    else this.count(0);
  }
  /** 실제 캠페인: 방에서는 방장만, 방을 열기 전에는 누구나 고른다 */
  private camp(inRoom: boolean): void {
    const { room, me, players, conn, countdown } = this.client;
    const camp = inRoom ? room!.camp : undefined;
    const mine = !inRoom || (hostOf(players) === me && room!.phase === 'lobby' && !countdown && conn === 'connected');
    const pick = camp ?? this.hooks.want();
    const on = !inRoom || !!camp;
    $('mp-camp').hidden = !camp && (!!this.old || this.dialog.dataset.focus === 'battle' || (inRoom && (!room!.map || hostOf(players) !== me)));
    this.dialog.dataset.camp = camp ? 'on' : '';
    for (const arc of ARC_IDS) {
      const tab = $<HTMLButtonElement>(ARC_TAB[arc]);
      tab.setAttribute('aria-selected', String(pick.arc === arc));
      tab.disabled = !mine;
      $(`mp-acts-${arc}`).hidden = pick.arc !== arc;
      for (let act = 1; act <= ARCS[arc]; act++) {
        const b = $<HTMLButtonElement>(`${ACT_BTN[arc]}-${act}`);
        b.setAttribute('aria-pressed', String(on && pick.arc === arc && pick.act === act));
        b.disabled = !mine;
        b.dataset.done = String(!!camp?.done.includes(act) && camp.arc === arc);
      }
    }
    $('mp-camp-note').textContent = on ? `${ARC_NAMES[pick.arc]} · ${actName(pick.arc, pick.act)}` : '막을 고르면 실제 캠페인을 함께 깹니다';
  }
  private room(): void {
    const { client } = this;
    const { players, you } = client;
    const room = client.room!;
    const allied = !!room.coop || !!room.camp;
    $('mp-code').textContent = room.code;
    $('mp-link').textContent = shareLink(room.code, location);
    // 협동 작전에서는 네 자리가 모두 한편이다
    $('mp-room').dataset.coop = room.coop ?? (room.camp ? 'camp' : '');
    for (let slot = 0; slot < MAX_PLAYERS; slot++) {
      const el = $(`mp-player-${slot}`);
      const p = players.find((q) => q.slot === slot);
      const [name, state, ping] = [...el.children] as HTMLElement[];
      const mine = !!p && p.id === you?.id;
      const link = mine && client.conn !== 'connected' ? LINK.reconnecting : p?.connected ? LINK.connected : LINK.reconnecting;
      el.dataset.on = String(!!p);
      el.dataset.me = String(mine);
      el.dataset.link = p ? (link === LINK.connected ? 'on' : 'off') : '';
      name!.textContent = p ? `${p.name}${mine ? ' (나)' : ''}` : '빈자리';
      state!.textContent = p ? link : '';
      ping!.textContent = p?.connected && p.pingMs ? `${p.pingMs}ms` : '';
      el.setAttribute('aria-label', p ? `${TEAM_NAMES[p.team]} ${p.name}` : `${TEAM_NAMES[slot % 2 && !allied ? 1 : 0]} 빈자리`);
    }
    const here = players.filter((p) => p.connected).length;
    const ready = here >= quorum(room);
    const counting = room.phase === 'lobby' && client.countdown > 0;
    this.start.textContent = room.phase === 'playing' ? '전투로 돌아가기' : room.phase === 'ended' ? '다시 하기' : '전투 시작';
    this.start.disabled = client.conn !== 'connected' || (room.phase === 'lobby' && (!ready || counting));
    $('mp-hint').textContent = room.phase === 'playing' ? '전투가 벌어지고 있습니다' : room.phase === 'ended' ? '판이 끝났습니다. 다시 하기를 누르면 모두 로비로 돌아옵니다' : room.camp && here < 2 ? '혼자 출발하면 AI 전우와 싸웁니다. 친구는 벌어진 전투에도 이 코드로 들어옵니다' : ready ? '누구든 전투 시작을 누르면 3초 뒤에 시작합니다' : '한 명이 더 들어오면 시작할 수 있습니다. 코드나 링크를 보내 주세요';
    this.setup(counting);
    this.count(counting ? client.countdown : 0);
  }
  /** 맵과 무기. 옛 서버의 방에는 맵이 없으니 칸을 감춘다. */
  private setup(counting: boolean): void {
    const { players, me, room, conn } = this.client;
    $('mp-setup').hidden = !room!.map;
    const host = hostOf(players);
    const pick = (id: string, on: boolean): void => {
      const b = $<HTMLButtonElement>(id);
      b.setAttribute('aria-pressed', String(on));
      b.disabled = !me || host !== me || counting || room!.phase !== 'lobby' || conn !== 'connected';
    };
    for (const id of MAP_IDS) pick(`mp-map-${id}`, !room!.op && !room!.coop && !room!.camp && room!.map === id);
    for (const id of OP_IDS) pick(`mp-op-${id}`, room!.op === id);
    for (const id of COOP_IDS) pick(`mp-coop-${id}`, room!.coop === id);
    $('mp-coop-note').textContent = !host ? '' : host === me ? '내가 방장입니다. 고르면 2~4명이 같은 편으로 작전을 합니다' : `방장 ${host.name}님이 협동 작전을 고릅니다`;
    $('mp-op-note').textContent = !host ? '' : host === me ? '내가 방장입니다. 고르면 전차와 AI 분대가 함께 싸웁니다' : `방장 ${host.name}님이 전술 모드를 고릅니다`;
    $('mp-map-note').textContent = !host ? '' : room!.camp ? `${ARC_NAMES[room!.camp.arc]} · ${actName(room!.camp.arc, room!.camp.act)}` : room!.coop ? `협동 작전 · ${COOP_NAMES[room!.coop]}` : host === me ? '내가 방장입니다. 맵을 고를 수 있습니다' : `방장 ${host.name}님이 맵을 고릅니다`;
    for (const id of GUN_IDS) $(`mp-gun-${id}`).setAttribute('aria-pressed', String(me?.w === id));
  }
  /** 3-2-1. 세는 동안에만 시계를 돌린다. */
  private count(left: number): void {
    const el = $('mp-countdown');
    const text = left > 0 ? String(Math.ceil(left)) : '';
    if (text && text !== el.textContent) this.hooks.tap();
    el.textContent = text;
    el.hidden = !text;
    if (text) this.counting ??= setInterval(() => this.count(this.client.countdown), 100);
    else if (this.counting !== undefined) {
      clearInterval(this.counting);
      this.counting = undefined;
    }
  }
  /** 입구에 띄울 까닭을 적는다 */
  say(text: string): void {
    const notice = $('mp-notice');
    notice.textContent = text;
    notice.dataset.bad = 'true';
  }
}
