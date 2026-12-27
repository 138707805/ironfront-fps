/** 휴대폰의 뒤로가기로 창만 닫는다. 창이 열려 있는 동안에만 방문 기록을 한 칸 더 두고, 닫히면 그 칸을 되돌린다. */
export class Overlays {
  private guarded = !!history.state?.overlay;
  /** 우리가 부른 back()의 popstate를 기다리는 중 */
  private leaving = false;

  constructor(private readonly list: readonly HTMLDialogElement[]) {
    for (const d of list) d.addEventListener('close', () => this.sync());
    addEventListener('popstate', () => {
      const pressed = !this.leaving;
      this.leaving = false;
      this.guarded = !!history.state?.overlay;
      if (pressed && !this.guarded) this.list.filter((d) => d.open).at(-1)?.close();
      this.sync();
    });
    // 창을 연 채 새로고침했다면 남은 칸을 지운다
    this.sync();
  }
  /** 창을 연 뒤에 부른다 */
  sync(): void {
    const open = this.list.some((d) => d.open);
    if (this.leaving || open === this.guarded) return;
    if (open) {
      history.pushState({ overlay: true }, '');
      this.guarded = true;
    } else {
      this.leaving = true;
      history.back();
    }
  }
}
