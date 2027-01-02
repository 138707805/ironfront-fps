import type { Line } from '../story';
import { text } from './missions';

const $ = (id: string): HTMLElement => document.getElementById(id)!;
/** 헬기 레펠 강하의 화면 층: 작전명·자막·남은 높이와 건너뛰기. 누를 것은 건너뛰기 하나뿐이다. */
export class RopeUi {
  private readonly layer = $('rope');
  private readonly alt = $('rope-alt');

  constructor(skip: () => void) {
    $('rope-skip').addEventListener('click', skip);
  }
  /** 자막 한 줄. 줄이 바뀌었으면 true. */
  caption([by, line]: Line): boolean {
    const [who, body] = this.layer.querySelector('.line')!.children;
    if (body!.textContent === line) return false;
    text(who!, by);
    text(body!, line);
    return true;
  }
  /** 층을 켜고 끈다. scene은 지금 장면 이름(approach·hover·rope·descend·land·ready) */
  screen(on: boolean, scene = ''): void {
    if (this.layer.hidden === on) this.layer.hidden = !on;
    if (!on) return;
    this.layer.dataset.scene = scene;
  }
  /** 로프 위 남은 높이(m). 내려가는 동안 숫자가 줄어든다. 다 내리면 비운다 */
  height(h: number | null): void {
    const s = h === null || h < 0.4 ? '' : `로프 ${Math.max(1, Math.round(h))}m`;
    if (this.alt.textContent !== s) this.alt.textContent = s;
    this.alt.classList.toggle('show', s !== '');
  }
}
