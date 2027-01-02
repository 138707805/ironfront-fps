/**
 * 전체 화면 단추. 되는 브라우저에서는 진짜 전체 화면을 여닫고, 막힌 곳(iOS Safari 따위)에서는 화면을 고정해 흉내만 낸다.
 * 거절돼도 던지지 않고 콘솔에도 아무 말을 남기지 않는다.
 */
type Ask = () => Promise<void> | void | undefined;
export interface FullEnv {
  full(): boolean;
  readonly enter?: Ask | undefined;
  readonly leave?: Ask | undefined;
  /** 방금 손으로 누른 때인지. 모르면 그렇다고 친다. */
  touched(): boolean;
  /** 흉내를 켜고 끈다 */
  mimic(on: boolean): void;
  /** 밖에서(Esc, 시스템 단추) 바뀌었을 때 알려 준다 */
  watch(f: () => void): void;
}
interface Webkit {
  webkitFullscreenElement?: Element | null;
  webkitFullscreenEnabled?: boolean;
  webkitRequestFullscreen?: Ask;
  webkitExitFullscreen?: Ask;
}
/** 부를 때마다 문서를 다시 본다: 시험이나 낡은 브라우저처럼 칸이 비어 있어도 멈추지 않는다 */
const doc = (): Partial<Document> & Webkit => document;
const root = (): (HTMLElement & Webkit) | undefined => document.documentElement;
const browser: FullEnv = {
  full: () => !!(doc().fullscreenElement ?? doc().webkitFullscreenElement),
  get enter() {
    if (!(doc().fullscreenEnabled ?? doc().webkitFullscreenEnabled ?? true)) return undefined;
    return (root()?.requestFullscreen ?? root()?.webkitRequestFullscreen)?.bind(root()!);
  },
  get leave() {
    return (doc().exitFullscreen ?? doc().webkitExitFullscreen)?.bind(document);
  },
  touched: () => navigator.userActivation?.isActive ?? true,
  mimic: (on) => void root()?.classList.toggle('full-mimic', on),
  watch: (f) => ['fullscreenchange', 'webkitfullscreenchange'].forEach((n) => document.addEventListener(n, f)),
};

export class Fullscreen {
  private mimicking = false;
  /** 전투를 열며 우리가 켠 것인지. 사람이 단추로 켠 것은 닫지 않는다. */
  private ours = false;
  private readonly seen = new Set<(on: boolean) => void>();

  constructor(private readonly env: FullEnv) {}
  get supported(): boolean {
    return !!this.env.enter;
  }
  get active(): boolean {
    return this.env.full() || this.mimicking;
  }
  state(): { supported: boolean; active: boolean } {
    return { supported: this.supported, active: this.active };
  }
  /** 단추를 눌렀다. 진짜가 안 되면 흉내로 바꾼다. 켜져 있으면 true. */
  async toggle(): Promise<boolean> {
    this.ours = false;
    if (this.env.full()) await this.ask(this.env.leave);
    else if (this.mimicking) this.fake(false);
    else if (!(await this.ask(this.env.enter))) this.fake(true);
    this.tell();
    return this.active;
  }
  /** 전투가 시작됐다: 허락될 만한 때에만 조용히 시도한다. 안 되면 그대로 둔다. */
  async attempt(): Promise<void> {
    if (this.active || !this.env.touched()) return;
    if (await this.ask(this.env.enter)) this.ours = true;
    this.tell();
  }
  /** 멀티플레이에서 나왔다 */
  async release(): Promise<void> {
    if (this.ours && this.env.full()) await this.ask(this.env.leave);
    this.ours = false;
    if (this.mimicking) this.fake(false);
    this.tell();
  }
  /** 단추 하나를 잇는다. 눌린 모양은 밖에서 바뀌어도 따라간다. */
  bind(b: HTMLElement, tap: () => void = () => {}): void {
    b.addEventListener('click', () => {
      tap();
      void this.toggle();
    });
    if (!this.seen.size) this.env.watch(() => this.tell());
    this.seen.add((on) => {
      b.setAttribute('aria-pressed', String(on));
      b.setAttribute('aria-label', on ? '전체 화면 끄기' : '전체 화면');
    });
    this.tell();
  }
  private fake(on: boolean): void {
    this.env.mimic((this.mimicking = on));
  }
  private tell(): void {
    // 진짜가 켜지면 흉내는 필요 없다
    if (this.mimicking && this.env.full()) this.fake(false);
    for (const f of this.seen) f(this.active);
  }
  /** 되었으면 true. 옛 webkit은 약속을 돌려주지 않는다. */
  private async ask(f: Ask | undefined): Promise<boolean> {
    if (!f) return false;
    try {
      await f();
      return true;
    } catch {
      return false;
    }
  }
}
export const fullscreen = new Fullscreen(browser);
