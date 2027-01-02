import { clashes, isPortrait, TIP, tipShows, type Box } from '../core/hudsafe';
import { tap } from './tap';

const boxOf = (el: Element): Box => {
  const { left: x, top: y, width: w, height: h } = el.getBoundingClientRect();
  return { x, y, w, h };
};
/** 표식이 피할 것들의 자리. 크기는 드물게 바뀌므로 every밀리초(보통 150)에 한 번만 잰다. 느린 기기에서도 네 프레임에 한 번을 넘기지 않는다. */
export class Solids {
  /** 지금까지 그린 프레임 수. 게임이 올린다. */
  static beat = 0;
  private at = -1e9;
  private next = 0;
  private boxes: Box[] = [];
  constructor(private readonly list: () => (Element | null)[], public every = 150) {}
  /** 다음에 물으면 다시 잰다 */
  stale(): void {
    this.at = -1e9;
    this.next = 0;
  }
  get(): Box[] {
    if (Solids.beat >= this.next && performance.now() - this.at > this.every) {
      this.at = performance.now();
      this.next = Solids.beat + 4;
      this.boxes = this.list().flatMap((el) => (el ? [boxOf(el)] : [])).filter((b) => b.w > 0);
    }
    return this.boxes;
  }
}

/** 세워 든 휴대폰에 잠깐 뜨는 권유. 판을 막지 않고, 닫으면 다시 뜨지 않는다. */
export class RotateTip {
  private readonly el = document.getElementById('rotate-tip')!;
  private left: number = TIP.sec;
  constructor(private closed: boolean, closing: () => void) {
    this.el.querySelector('span')!.textContent = TIP.text;
    tap(this.el.querySelector('button')!, () => {
      this.closed = true;
      closing();
    });
  }
  get on(): boolean {
    return !this.el.hidden;
  }
  update(dt: number, playing: boolean): void {
    const { body } = document;
    const view = body.dataset.view;
    // 다른 막으로 가면 다시 센다
    if (!view) this.left = TIP.sec;
    const show = tipShows({ touch: body.classList.contains('touch'), w: innerWidth, h: innerHeight, view, playing, closed: this.closed, left: this.left, sub: body.dataset.sub });
    if (show) this.left -= dt;
    if (this.el.hidden === show) this.el.hidden = !show;
  }
}

/* ---------- 자동 검증용 ---------- */
/** 지금 화면에 떠 있는 하늘 임무 HUD의 칸들. 조준선과 표적 괄호의 테두리는 화면 위에 겹쳐 쓰라고 있는 것이라 뺀다. */
const PARTS = '[data-mountain] #special-hud > .aim, #halo-dial, #landing-cover, #landing-qte, #landing-call, #landing-count, #landing-duck-warn, #landop, #landfall-skip, #landfall .dawn > p, #mount-offzone, .sky-hud > :is(.card, .warn, .msg, .hint, .goal-line, .result, #ct-blackout, #drop-light, #drop-count, #bomber-sight, #bomber-heat, #modern-lock, #modern-radio, #navalop-radio, #airdef-radio), #drone-hud, #killfeed, #breach-prompt, #door-hp, #breach-window, #cqb-doors, #key-guide, #trench-sides, #timing-tip, #vault-tip, .sky-hud > .lock-on.show > b, #dialogue.show, #hud .sys, #banner.show, #rotate-tip, #touch > :not(#look), #mp-game[open] :is(#mp-hud > .part, #mp-touch > :not(#mp-look)), #camp-hud:not([hidden]) > .part';
export const hudLayout = () => {
  const portrait = isPortrait(innerWidth, innerHeight);
  const { view, sub } = document.body.dataset;
  // 자막이 위로 비키는 것은 제7막을 세워 들었을 때뿐이다 (style.css)
  return { portrait, sub: portrait && view === 'drop' ? sub ?? 'bottom' : 'bottom', tip: !document.getElementById('rotate-tip')!.hidden };
};
export function hudReport() {
  const boxes = [...document.querySelectorAll<HTMLElement>(PARTS)].flatMap((el) => {
    const css = getComputedStyle(el);
    const b = boxOf(el);
    if (!b.w || !b.h || css.visibility === 'hidden' || +css.opacity < 0.05 || (!el.textContent!.trim() && !el.closest('#touch, #mp-touch') && !el.matches('.sys, .icon-btn'))) return [];
    return [{ id: [el.dataset.testid, el.id, el.matches('b') && el.parentElement!.id, el.className].find(Boolean) as string, ...b }];
  });
  return { ...hudLayout(), overlaps: clashes(boxes), boxes };
}
