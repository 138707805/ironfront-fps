import { SHIELD, type Shield } from '../core/shield';
import type { Blackout } from '../core/blackout';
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

/** 야간투시경 칸의 글자 */
export const nvgText = (g: Blackout, touch: boolean): string => (!g.available ? 'NVG 잠김' : `NVG ${g.on ? '켜짐' : '꺼짐'}${touch ? '' : ' · N'}`);
/** 대테러 작전의 정전 배너와 야간투시경: 상태 칸, 단추, 화면을 덮는 둥근 렌즈 */
export class NvgUi {
  private readonly banner = q('ct-blackout');
  private readonly status = q('ct-nvg');
  private readonly lens = q('ct-nvg-overlay');
  private readonly key = q('touch-nvg') as HTMLButtonElement;

  /** raw: 후처리가 꺼져 있으면 렌즈가 색까지 맡는다 */
  update(g: Blackout, touch: boolean, post: boolean): void {
    const alarm = g.out && !g.on && g.sec < 14;
    this.banner.hidden = !alarm;
    text(this.banner, alarm ? '정전 — NVG 전환' : '');
    this.status.hidden = false;
    this.status.dataset.nvg = g.on ? 'on' : g.available ? 'off' : 'locked';
    text(this.status, nvgText(g, touch));
    this.lens.hidden = !g.on;
    this.lens.classList.toggle('raw', !post);
    this.key.disabled = !g.available;
    this.key.classList.toggle('ready', g.available && !g.on);
    press(this.key, g.on);
  }
  /** 아직 잠겨 있다는 표시로 칸을 흔든다 */
  refuse(): void {
    this.status.classList.remove('no');
    void this.status.offsetWidth;
    this.status.classList.add('no');
  }
  hide(): void {
    this.banner.hidden = this.status.hidden = this.lens.hidden = true;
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
