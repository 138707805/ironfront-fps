import type { LandingAct } from '../core/landingact';
import { QTE } from '../core/landingqte';
import { RUSH, type LandingRush } from '../core/landingrush';
import { arrowTo } from './opshud';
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
  private readonly call = $('landing-call');
  private readonly hull = $('landing-hull');
  private readonly shelter = $('landing-cover');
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
  /** 램프 앞의 탄막: 숨을 장애물의 쪽과 거리. 숨었으면 남은 시간. */
  cover(to: { dx: number; dz: number; yaw: number; left: number } | null, hidden: boolean): void {
    this.shelter.hidden = !to;
    this.shelter.classList.toggle('safe', hidden);
    if (to) text(this.shelter, hidden ? `엄폐! 탄막이 지나간다 ${Math.ceil(to.left)}` : `정면 기관총! ${arrowTo(to.dx, to.dz, to.yaw)} 철재 장애물 ${Math.max(1, Math.round(Math.hypot(to.dx, to.dz)))}m`);
  }
  update(act: LandingAct, dt: number, glare: number, rush: LandingRush, kmh: number): void {
    const { countdown, landed, qte, duck } = act;
    this.fbT = Math.max(0, this.fbT - dt);
    this.fb.classList.toggle('show', this.fbT > 0);
    const { eta } = rush;
    const calling = act.active && !landed && rush.callAge < RUSH.callFor;
    this.call.hidden = !calling;
    if (calling) text(this.call, rush.call);
    // 화면의 숫자는 램프까지 남은 실제 초다. 대본의 다섯 박자(countdown)는 상태로만 남는다.
    this.count.hidden = !landed && (countdown === null || eta > 10 || calling);
    const [no, say] = this.count.children as unknown as [HTMLElement, HTMLElement];
    text(no, landed ? '' : String(Math.ceil(eta)));
    text(say, landed ? '돌격!' : eta > 5 ? '램프까지' : '숙여!');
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
    text(this.qte.querySelector('em')!, `${Math.round(kmh)}km/h`);
    const { hull, flood, breach } = rush;
    this.hull.classList.toggle('torn', breach > 0);
    this.hull.style.setProperty('--hull', String(hull / RUSH.hull.max));
    this.hull.style.setProperty('--flood', String(flood));
    text(this.hull.querySelector('b')!, `${Math.round(hull)}%`);
    text(this.hull.querySelector('em')!, breach ? `파손 · 틈막이 ${RUSH.patch.need - breach}/${RUSH.patch.need}` : `침수 ${Math.round(flood * 100)}%`);
    text(this.qte.querySelector('span')!, qte.prompt);
    this.glare.style.opacity = String(glare);
    $('landing').dataset.act = String(act.act);
  }
}
