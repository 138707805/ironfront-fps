/** 타이틀의 네 단추와 그 아래 화면들. 창은 모두 dialog라 Esc와 뒤로가기(Overlays)가 그대로 듣는다. */
const $ = <T extends HTMLElement>(id: string): T => document.getElementById(id) as T;

/** 타이틀 아래에 펼치는 창 */
export const TITLE_SHEETS = ['single-campaign', 'single-battle', 'keys-help'] as const;
export type TitleSheet = (typeof TITLE_SHEETS)[number];
export type TitleView = 'main' | 'single-campaign' | 'single-battle';
/** 멀티 로비에서 먼저 보여 줄 것: 협동 작전 또는 팀전 */
export type LobbyFocus = 'coop' | 'battle';
const LOBBY: Record<LobbyFocus | 'all', readonly [kicker: string, title: string]> = {
  all: ['2대2 · 참호 마당', '멀티플레이 — 방 코드'],
  battle: ['2대2 팀전', '멀티 대전 — 방 코드'],
  coop: ['2~4인 협동 작전', '멀티 캠페인 — 방 코드'],
};
/** 새 방의 방장에게 첫 협동 작전을 골라 줄지 살피는 간격(ms) */
const POLL_MS = 300;

export interface TitleHooks {
  tap(): void;
  /** 창을 연 뒤 뒤로가기 기록을 맞춘다 */
  guard(): void;
  /** 멀티 로비를 연다 */
  lobby(): void;
  /** 내가 방장이고 아직 협동 작전이 없으면 첫 작전을 고른다. 골랐으면 true. */
  coop(): boolean;
}

export class TitleUi {
  private poll: ReturnType<typeof setInterval> | undefined;

  constructor(private readonly hooks: TitleHooks) {
    const on = (id: string, f: () => void): void => $(id).addEventListener('click', () => {
      hooks.tap();
      f();
    });
    on('btn-single-campaign', () => this.open('single-campaign'));
    on('btn-single-battle', () => this.open('single-battle'));
    on('keys-open', () => this.open('keys-help'));
    on('single-campaign-back', () => this.sheet('single-campaign').close());
    on('single-battle-back', () => this.sheet('single-battle').close());
    on('keys-close', () => this.sheet('keys-help').close());
    on('btn-multi-campaign', () => {
      this.focus('coop');
      hooks.lobby();
    });
    // 로비를 여는 일은 mp/session이 이 단추에 이미 걸어 두었다. 여기서는 무엇을 먼저 보일지만 정한다.
    $('mp-open').addEventListener('click', () => this.focus('battle'));
    $('mp-lobby').addEventListener('close', () => this.focus(null));
    for (const id of TITLE_SHEETS) this.sheet(id).addEventListener('click', (e) => {
      if (e.target === this.sheet(id)) this.sheet(id).close();
    });
  }

  private sheet(id: TitleSheet): HTMLDialogElement {
    return $<HTMLDialogElement>(id);
  }
  open(id: TitleSheet): void {
    const d = this.sheet(id);
    if (!d.open) d.showModal();
    d.querySelector('.pages')!.scrollTop = 0;
    this.hooks.guard();
  }
  close(): void {
    for (const id of TITLE_SHEETS) this.sheet(id).close();
  }
  focus(f: LobbyFocus | null): void {
    const el = $('mp-lobby');
    el.dataset.focus = f ?? '';
    const [kicker, title] = LOBBY[f ?? 'all'];
    el.querySelector('.kicker')!.textContent = kicker;
    $('mp-title').textContent = title;
    clearInterval(this.poll);
    if (f === 'coop') this.poll = setInterval(() => this.hooks.coop() && clearInterval(this.poll), POLL_MS);
  }

  state() {
    const view: TitleView = this.sheet('single-campaign').open ? 'single-campaign' : this.sheet('single-battle').open ? 'single-battle' : 'main';
    return {
      view,
      buttons: [...document.querySelectorAll<HTMLElement>('#title-menu button')].map((b) => ({ id: b.dataset.testid!, label: b.querySelector('span')!.textContent! })),
      keysOpen: this.sheet('keys-help').open,
      lobby: ($('mp-lobby').dataset.focus || null) as LobbyFocus | null,
    };
  }
}
