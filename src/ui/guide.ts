import { guideOf, GUIDES, TipClock, TIPS, type GuideId } from '../core/guide';

const $ = (id: string): HTMLElement => document.getElementById(id)!;

/** 화면 아래 한 줄 키 안내, 일시정지 창의 같은 줄, 자리마다 한 번 뜨는 팁 */
export class GuideUi {
  private readonly line = $('key-guide');
  private readonly paused = $('pause-key-guide');
  private readonly tip = $('timing-tip');
  private readonly banner = $('banner');
  /** 이것들이 떠 있는 동안에는 팁이 기다린다 */
  private readonly urgent = ['special-warn', 'trench-incoming', 'breach-prompt', 'breach-window'].map($);
  /** 요소가 실제로 떠 있는지: 경고 둘은 show 클래스로, 나머지 둘은 hidden 속성으로 숨긴다 */
  private static up(el: HTMLElement): boolean {
    return el.classList.contains('warn') ? el.classList.contains('show') : !el.hidden;
  }
  /** 배너가 아직 보이는지. 흐려지는 데 몇 분의 일 초가 걸리므로 여섯 번에 한 번만 읽는다. */
  private reads = 0;
  private seenBanner = false;
  private faint(): boolean {
    if (this.reads++ % 6 === 0) this.seenBanner = +getComputedStyle(this.banner).opacity > 0.05;
    return this.seenBanner;
  }
  id: GuideId | null = null;
  /** 지금 떠 있는 팁 */
  private showing: GuideId | null = null;

  constructor(private readonly clock: TipClock) {}

  /** live: 손으로 움직이는 중(장면이 흐르거나 멈춘 동안이 아님) */
  update(dt: number, live: boolean, afloat: boolean): void {
    const { classList, dataset } = document.body;
    const { sky, view, sub, mountain, halo, ct } = dataset;
    // 멈춘 동안에도 어느 자리인지는 알아야 일시정지 창에 적는다
    const id = guideOf({ afloat, sky, view, sub, mountain, halo }, !!ct);
    if (id !== this.id) {
      this.id = id;
      this.line.textContent = id ? GUIDES[id] : '';
      // 줄이 넘어가도 글쇠와 하는 일은 떨어지지 않게 한다
      this.paused.textContent = this.line.textContent.split(' · ').map((q) => q.replaceAll(' ', '\u00a0')).join(' · ');
      this.paused.hidden = !id;
    }
    this.line.hidden = !live || !id;
    // 배너의 흐린 정도를 읽으면 화면을 통째로 다시 재므로, 띄울 팁이 남았을 때만 읽는다
    const due = this.clock.id !== null || (!!id && !this.clock.seen.has(id));
    const busy = !due || !live || classList.contains('dead') || this.urgent.some(GuideUi.up) || this.faint();
    const on = this.clock.step(dt, live ? id : this.clock.id, busy);
    if (on && this.showing !== this.clock.id) {
      // 배너가 비워 둔 자리를 물려받는다. 그 자리는 어느 막에서도 다른 것과 겹치지 않는다.
      const { top, height } = this.banner.getBoundingClientRect();
      this.tip.style.top = `${Math.round(top + height / 2)}px`;
      this.tip.textContent = TIPS[this.clock.id!]![classList.contains('touch') ? 'touch' : 'pc'];
    }
    this.showing = on ? this.clock.id : null;
    this.tip.hidden = !on;
  }
  state() {
    return { id: this.id, keys: this.id && GUIDES[this.id], shown: !this.line.hidden, tip: this.tip.hidden ? null : this.tip.textContent, seen: [...this.clock.seen] };
  }
}
