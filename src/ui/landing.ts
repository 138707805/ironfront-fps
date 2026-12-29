import type { LandingAct } from '../core/landingact';
import { QTE } from '../core/landingqte';
import { tap } from './tap';

const $ = (id: string): HTMLElement => document.getElementById(id)!;
const text = (el: Element, s: string): void => {
  if (el.textContent !== s) el.textContent = s;
};
const FB_SEC = 1.5;

/** 상륙 90초의 HUD: 카운트다운, 숙이기 경고와 결과, 기관실 출력과 박자 */
export class LandingUi {
  private readonly count = $('landing-count');
  private readonly warn = $('landing-duck-warn');
  private readonly fb = $('landing-duck-fb');
  private readonly qte = $('landing-qte');
  private readonly glare = $('landing-glare');
  private readonly duck = $('t-landing-duck');
  private fbT = 0;

  constructor(hooks: { pump(): void; duck(): void; skip(): void }) {
    $('landing-skip').addEventListener('click', hooks.skip);
    tap($('t-landing-pump'), hooks.pump);
    tap(this.duck, hooks.duck);
  }

  say(s: string, good: boolean): void {
    this.fb.textContent = s;
    this.fb.classList.toggle('bad', !good);
    this.fbT = FB_SEC;
  }
  update(act: LandingAct, dt: number, glare: number): void {
    const { countdown, landed, qte, duck } = act;
    this.fbT = Math.max(0, this.fbT - dt);
    this.fb.classList.toggle('show', this.fbT > 0);
    this.count.hidden = countdown === null && !landed;
    const [no, say] = this.count.children as unknown as [HTMLElement, HTMLElement];
    text(no, landed ? '' : String(countdown ?? ''));
    text(say, landed ? '돌격!' : '램프 5초! 숙여!');
    this.warn.hidden = !duck.warn;
    this.warn.classList.toggle('safe', duck.down);
    this.duck.setAttribute('aria-pressed', String(duck.down));
    this.qte.hidden = !qte.active;
    this.qte.classList.toggle('open', qte.window);
    this.qte.classList.toggle('low', qte.output < 0.3);
    const s = this.qte.style;
    s.setProperty('--out', String(qte.output));
    s.setProperty('--at', String(qte.tempo));
    s.setProperty('--from', String(1 - QTE.open / QTE.every));
    s.setProperty('--span', String(qte.span / QTE.every));
    text(this.qte.querySelector('b')!, `${Math.round(qte.output * 100)}%`);
    text(this.qte.querySelector('em')!, `속도 ×${qte.speed.toFixed(1)}`);
    text(this.qte.querySelector('span')!, qte.prompt);
    this.glare.style.opacity = String(glare);
    $('landing').dataset.act = String(act.act);
  }
}
