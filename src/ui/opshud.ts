import { SHIELD, type Shield } from '../core/shield';
import { bar, text } from './missions';

/** 새 작전들의 HUD 조각. 틀(index.html)에 적어 둔 칸을 채우기만 한다. */
const q = (id: string): HTMLElement => document.querySelector<HTMLElement>(`[data-testid="${id}"]`)!;
const press = (el: HTMLElement, on: boolean): void => {
  if (el.getAttribute('aria-pressed') !== String(on)) el.setAttribute('aria-pressed', String(on));
};

/** 「낙탄 예상 3.2초 · 12m」 */
export const impactText = ({ eta, dist }: { eta: number; dist: number }): string => `낙탄 예상 ${eta.toFixed(1)}초 · ${Math.round(dist)}m`;
/** 지금 철우산으로 할 일 한 줄 */
export function shieldHint(s: Shield, touch: boolean): string {
  if (!s.ammo) return '재장전 중 — 엄폐하세요';
  if (s.up.length >= SHIELD.tubes) return '교전 중';
  if (s.next) return s.auto ? '자동 교전 중' : touch ? '철우산 단추로 요격' : 'R 눌러 요격';
  return touch ? '포탄을 기다리는 중' : 'R 발사 · T 자동 전환';
}

/** 「철우산」의 칸: 레이더 화면, 낙탄 예상 목록, 남은 요격 미사일 */
export class ShieldUi {
  private readonly radar = q('defense-radar');
  private readonly blips = [...this.radar.querySelectorAll('.blip')];
  private readonly rows = [...q('defense-impact').children] as HTMLElement[];
  private readonly shield = q('defense-shield');
  private readonly ammo = q('defense-shield-ammo');
  private readonly auto = q('defense-shield-auto');
  private readonly hint = q('defense-shield-hint');
  private readonly keys = [q('touch-defense-shield'), q('touch-defense-auto')] as const;

  update(s: Shield, touch: boolean): void {
    const { incoming, up } = s;
    this.radar.classList.toggle('hot', incoming.length > 0);
    this.blips.forEach((el, i) => {
      const at = incoming[i];
      el.toggleAttribute('hidden', !at);
      // 가운데가 진지다. 가까이 떨어질수록 붉은 점이 가운데로 온다.
      if (at) el.setAttribute('transform', `translate(${(at.x * 0.62).toFixed(1)} ${(at.z * 0.62).toFixed(1)})`);
    });
    this.rows.forEach((el, i) => {
      const at = incoming[i];
      el.classList.toggle('show', !!at);
      text(el, at ? impactText(at) : '');
      el.classList.toggle('close', !!at && at.dist < 17);
      el.classList.toggle('held', !!at && up.some((m) => m.target === at.id));
    });
    text(this.ammo, `${s.ammo}/${SHIELD.max}`);
    bar(this.shield, s.ammo / SHIELD.max);
    text(this.auto, s.auto ? '자동' : '수동');
    this.auto.dataset.on = String(s.auto);
    text(this.hint, shieldHint(s, touch));
    this.keys[0].classList.toggle('ready', s.ready && !!s.next);
    press(this.keys[1], s.auto);
  }
}

export type GuideNo = 1 | 2 | 3;
/** 「발사 12 · 요격 3 · 명중 7」 */
export const counterText = ({ fired, intercepted, hits }: { fired: number; intercepted: number; hits: number }): string => `발사 ${fired} · 요격 ${intercepted} · 명중 ${hits}`;
/** 공습의 실시간 집계와 세 걸음 안내 */
export class StrikeUi {
  private readonly counter = q('strike-counter');
  private readonly guide = [...q('strike-guide').children] as HTMLElement[];
  private readonly keys = [q('touch-strike-fire'), q('touch-swarm-fire')] as const;
  update(c: Parameters<typeof counterText>[0], now: GuideNo, ready: boolean): void {
    text(this.counter, counterText(c));
    this.guide.forEach((li, i) => (li.className = i + 1 === now ? 'on' : i + 1 < now ? 'done' : ''));
    for (const el of this.keys) el.classList.toggle('ready', ready);
  }
}
