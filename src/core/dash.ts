/** W·A·S·D를 빠르게 두 번 눌러 달리기. 화면도 이벤트도 모르고, 누른 때와 뗀 때만 받는다. */

/** 두 번째 누름이 이 안에 들어와야 한다(밀리초) */
export const DASH_MS = 250;
export const DASH_KEYS = ['KeyW', 'KeyA', 'KeyS', 'KeyD'] as const;
const isDash = (code: string): boolean => (DASH_KEYS as readonly string[]).includes(code);

export class Dash {
  private last = '';
  private at = -Infinity;
  /** 지금 질주를 붙들고 있는 글쇠. 떼면 풀린다. */
  held: string | null = null;

  get on(): boolean {
    return !!this.held;
  }
  /** at: 누른 때(ms). 저절로 되풀이되는 누름은 부르는 쪽이 거른다. 질주에 들어가면 true. */
  press(code: string, at: number): boolean {
    if (!isDash(code)) return false;
    const twice = code === this.last && at - this.at <= DASH_MS;
    // 세 번째 누름이 다시 두 번째로 세어지지 않게 비운다
    this.last = twice ? '' : code;
    this.at = at;
    if (twice) this.held = code;
    return twice;
  }
  release(code: string): void {
    if (this.held === code) this.held = null;
  }
  clear(): void {
    this.last = '';
    this.at = -Infinity;
    this.held = null;
  }
}
