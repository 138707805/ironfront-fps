/**
 * 안드로이드·PWA·브라우저의 뒤로가기로 게임이 곧바로 닫히지 않게 지키는 자리.
 * history에 자리를 하나 잡아 두고(pushState), 뒤로가기가 오면(popstate) 그 자리를 다시 채운다.
 * 하는 중인 판에서는 일시정지(한 번 더 누르면 나가기 확인)를 띄우고, 메인 화면에서는 두 번 눌러야 나간다.
 * 창이 열고 닫는 칸(ui/overlays.ts)은 가드 위에 쌓인다. 그 칸이 걷히는 popstate는 가드의 일이 아니다.
 */
export type BackKind = 'play' | 'paused' | 'confirm' | 'briefing' | 'mp-battle' | 'mp-paused' | 'mp-lobby' | 'menu';
export type BackResult = 'pause' | 'confirm' | 'close-confirm' | 'leave-briefing' | 'mp-pause' | 'mp-quit' | 'toast' | 'exit';
/** 메인 화면에서 두 번째 뒤로가기를 받아 주는 시간(ms) */
export const BACK_MS = 2000;
export const BACK_TOAST = '한 번 더 누르면 게임을 닫습니다';

/** 뒤로가기를 한 번 받았을 때 할 일. 순수 함수라 시험에서 그대로 부른다. */
export function backResult(kind: BackKind, lastToastAt: number, now: number, windowMs = BACK_MS): BackResult {
  switch (kind) {
    case 'play':
      return 'pause';
    case 'paused':
      return 'confirm';
    case 'confirm':
      return 'close-confirm';
    case 'briefing':
      return 'leave-briefing';
    case 'mp-battle':
      return 'mp-pause';
    case 'mp-paused':
      return 'mp-quit';
    case 'mp-lobby':
    case 'menu':
      return now - lastToastAt <= windowMs ? 'exit' : 'toast';
  }
}

export interface BackEnv {
  history: Pick<History, 'pushState' | 'back' | 'state'>;
  target: Pick<EventTarget, 'addEventListener' | 'removeEventListener'>;
  now: () => number;
}
export interface BackHooks {
  /** 지금 화면의 종류 */
  kind: () => BackKind;
  onPause: () => void;
  onConfirm: () => void;
  onCloseConfirm: () => void;
  onLeaveBriefing: () => void;
  onMpPause: () => void;
  onMpQuit: () => void;
  /** 문구를 띄운다. null이면 감춘다 */
  onToast: (msg: string | null) => void;
}
const GUARD = '__ironfrontBack';

export class BackGuard {
  private lastToast = -Infinity;
  private leaving = false;
  private timer: ReturnType<typeof setTimeout> | null = null;
  private installed = false;
  private readonly env: BackEnv;
  private readonly hook = (): void => this.onPop();

  constructor(private readonly hooks: BackHooks, env?: Partial<BackEnv>) {
    this.env = {
      history: env?.history ?? window.history,
      target: env?.target ?? window,
      now: env?.now ?? (() => Date.now()),
    };
  }
  /** history에 가드 자리를 잡고 popstate를 듣는다. 자리가 이미 있으면 또 쌓지 않으므로 여러 번 불러도 된다. */
  install(): void {
    if (!this.armed) this.arm();
    if (this.installed) return;
    this.installed = true;
    this.env.target.addEventListener('popstate', this.hook);
  }
  dispose(): void {
    if (!this.installed) return;
    this.installed = false;
    this.env.target.removeEventListener('popstate', this.hook);
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
  }
  /** 사용자가 종료를 확인했다: 가드 자리를 벗어나 한 번 더 물러나 앱을 떠난다 */
  exit(): void {
    this.leaving = true;
    this.env.history.back();
  }
  /** 지금 history 자리에 우리 가드가 서 있는지 */
  get armed(): boolean {
    return !!this.env.history.state && typeof this.env.history.state === 'object' && GUARD in (this.env.history.state as object);
  }
  private arm(): void {
    const was = this.env.history.state && typeof this.env.history.state === 'object' ? (this.env.history.state as Record<string, unknown>) : {};
    // 큰 객체(이미지·함수)가 없도록 가드 표시 하나만 얹는다
    this.env.history.pushState({ ...was, [GUARD]: true }, '');
  }
  private onPop(): void {
    if (this.leaving) {
      // 확인을 받았으니 이번 뒤로가기는 막지 않는다
      this.leaving = false;
      this.env.history.back();
      return;
    }
    // 가드가 그대로 서 있다: 위에 쌓인 창의 칸이 걷힌 것이지, 사용자가 게임 밖으로 물러난 것이 아니다
    if (this.armed) return;
    const now = this.env.now();
    const res = backResult(this.hooks.kind(), this.lastToast, now);
    if (res === 'exit') {
      // 메인 화면에서 두 번째 뒤로가기: 그대로 물러나게 둔다
      this.env.history.back();
      return;
    }
    // 브라우저가 가드 자리 밖으로 나간 것을 되돌려 앱 안에 머문다
    this.arm();
    switch (res) {
      case 'pause':
        return this.hooks.onPause();
      case 'confirm':
        return this.hooks.onConfirm();
      case 'close-confirm':
        return this.hooks.onCloseConfirm();
      case 'leave-briefing':
        return this.hooks.onLeaveBriefing();
      case 'mp-pause':
        return this.hooks.onMpPause();
      case 'mp-quit':
        return this.hooks.onMpQuit();
      case 'toast':
        this.lastToast = now;
        this.hooks.onToast(BACK_TOAST);
        if (this.timer) clearTimeout(this.timer);
        this.timer = setTimeout(() => {
          this.timer = null;
          this.hooks.onToast(null);
        }, BACK_MS);
        return;
    }
  }
}
