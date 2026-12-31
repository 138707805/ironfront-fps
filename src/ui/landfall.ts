import { STEPS, type Beachhead } from '../core/beachhead';
import type { Screen } from '../core/shellshock';
import type { Line } from '../story';
import { bar, text } from './missions';
import { arrowTo } from './opshud';

const $ = (id: string): HTMLElement => document.getElementById(id)!;
const COVER = { hot: '노출! 숨어라', safe: '엄폐', open: '이동 중' } as const;
/** 「↗ 방파제 블록 12m」 */
export const wayTo = (name: string, dx: number, dz: number, yaw: number): string => `${arrowTo(dx, dz, yaw)} ${name} ${Math.max(1, Math.round(Math.hypot(dx, dz)))}m`;

/** 접안 시네마틱의 화면 층(자막·렌즈·섬광·건너뛰기)과, 해변 돌파의 목표 칸. 누를 것은 건너뛰기 하나뿐이다. */
export class LandfallUi {
  private readonly layer = $('landfall');
  private readonly lens = $('landfall-lens');
  private readonly flash = $('landfall-flash');
  private readonly dark = $('landfall-dark');
  private readonly panel = $('landop');
  private readonly cells = (['step', 'goal', 'next', 'foes', 'hold', 'cover'] as const).map((k) => $(`landop-${k}`));

  constructor(skip: () => void) {
    $('landfall-skip').addEventListener('click', skip);
  }
  /** 자막 한 줄. 줄이 바뀌었으면 true. */
  caption([by, line]: Line): boolean {
    const [who, body] = this.layer.querySelector('.line')!.children;
    if (body!.textContent === line) return false;
    text(who!, by);
    text(body!, line);
    return true;
  }
  /** 렌즈의 물방울과 흙먼지, 섬광과 어둠. null이면 층을 걷는다. */
  screen(s: Screen | null, scene = ''): void {
    if (this.layer.hidden === !!s) this.layer.hidden = !s;
    if (!s) return;
    this.layer.dataset.scene = scene;
    this.lens.style.setProperty('--drops', s.drops.toFixed(3));
    this.lens.style.setProperty('--dust', s.dust.toFixed(3));
    this.flash.style.opacity = s.flash.toFixed(3);
    this.dark.style.opacity = s.dark.toFixed(3);
  }
  /** 지금 단계, 가야 할 곳과 다음 엄폐물의 쪽과 거리, 남은 적, 엄폐 상태 */
  op(m: Beachhead | null, state: ReturnType<Beachhead['state']> | null, goal: ReturnType<Beachhead['goal']> | null, me: { x: number; z: number }, yaw: number): void {
    const on = !!m && !!state && !!goal;
    // 배너와 안내 띠의 자리는 시네마틱 동안 미리 비켜 두어, 넘겨받는 순간에 겹치지 않는다
    document.body.classList.toggle('landop', !!m);
    if (this.panel.hidden === on) this.panel.hidden = !on;
    if (!on) return;
    const { next, cover, gate, need, suppression } = state;
    const lock = state.id === 'seawall' || state.id === 'bunker';
    [
      `${state.step}/${STEPS.length} ${state.name}`,
      wayTo(goal.name, goal.x - me.x, goal.z - me.z, yaw),
      next ? wayTo(next.name, next.x - me.x, next.z - me.z, yaw) : '앞이 트였다',
      `적 ${state.foes}`,
      lock ? (gate ? '돌파구 열림' : `제압 ${Math.floor(suppression)}/${need}`) : '',
      COVER[cover],
    ].forEach((v, i) => text(this.cells[i]!, v));
    bar(this.panel, gate || !lock ? 1 : suppression / need);
    this.panel.dataset.cover = cover;
  }
}
