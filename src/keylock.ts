/**
 * Ctrl+W로 탭이 닫히는 것을 막는 마지막 겹: 전체화면과 Keyboard Lock.
 * 자판 잠금은 전체화면일 때만 듣고, 없는 브라우저가 더 많다. 되는 데까지만 하고 안 되면 조용히 지나간다.
 */

/** 전투 중에 브라우저보다 먼저 받을 글쇠 */
export const LOCK_KEYS = ['KeyW', 'KeyA', 'KeyS', 'KeyD', 'KeyQ', 'KeyE', 'KeyR', 'KeyT', 'KeyF', 'KeyC', 'KeyN', 'ControlLeft', 'ControlRight'] as const;
export const FULL_KEY = 'ironfront.fullscreen';

interface Keyboard {
  lock?(keys?: readonly string[]): Promise<void>;
  unlock?(): void;
}
export interface LockEnv {
  keyboard?: Keyboard;
  /** 지금 전체화면인지 */
  full(): boolean;
  enter?(): Promise<void> | undefined;
  leave?(): Promise<void> | undefined;
}
const browser = (): LockEnv => ({
  keyboard: (navigator as Navigator & { keyboard?: Keyboard }).keyboard,
  full: () => !!document.fullscreenElement,
  enter: document.documentElement.requestFullscreen?.bind(document.documentElement),
  leave: document.exitFullscreen?.bind(document),
});

export class KeyLock {
  /** 우리가 연 전체화면인지. 사용자가 연 것은 닫지 않는다. */
  private ours = false;
  state: 'off' | 'on' | 'unsupported' = 'off';

  constructor(public wanted = true, private readonly env: LockEnv = browser()) {}

  get supported(): boolean {
    return typeof this.env.keyboard?.lock === 'function';
  }
  /** 전투로 들어간다. 손으로 누른 때에만 허락되고, 거절돼도 게임은 그대로 이어진다. */
  async hold(): Promise<boolean> {
    if (!this.supported) this.state = 'unsupported';
    if (!this.supported || !this.wanted) return false;
    if (this.state === 'on' && this.env.full()) return true;
    try {
      if (!this.env.full()) {
        if (!this.env.enter) return false;
        await this.env.enter();
        this.ours = true;
      }
      await this.env.keyboard!.lock!(LOCK_KEYS);
      this.state = 'on';
      return true;
    } catch {
      return false;
    }
  }
  /** 타이틀로 돌아가거나 껐다 */
  async free(): Promise<void> {
    if (this.state === 'on') this.state = 'off';
    try {
      this.env.keyboard?.unlock?.();
      if (this.ours && this.env.full()) await this.env.leave?.();
    } catch {
      /* 이미 닫혔다 */
    }
    this.ours = false;
  }
}
