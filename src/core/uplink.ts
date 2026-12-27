/** 지원 요청이 다 나갈 때까지 (초) */
export const UPLINK_SEC = 6;

/** 절벽 관측소의 송신기. 관측소를 잡아야 열리고, 한 번 누르면 끝까지 돈다. */
export class Uplink {
  visible = false;
  active = false;
  done = false;
  elapsed = 0;

  /** 송신기를 쓸 수 있게 한다 */
  open(): void {
    if (!this.done) this.visible = true;
  }
  start(): boolean {
    if (!this.visible || this.active || this.done) return false;
    this.active = true;
    return true;
  }
  /** 이번 걸음에 송신이 끝났으면 true */
  step(dt: number): boolean {
    if (!this.active) return false;
    this.elapsed = Math.min(UPLINK_SEC, this.elapsed + dt);
    if (this.elapsed < UPLINK_SEC) return false;
    this.active = false;
    this.done = true;
    return true;
  }
  get progress(): number {
    return this.elapsed / UPLINK_SEC;
  }
  state(): { visible: boolean; active: boolean; progress: number; duration: number; done: boolean } {
    return { visible: this.visible, active: this.active, progress: this.progress, duration: UPLINK_SEC, done: this.done };
  }
}
