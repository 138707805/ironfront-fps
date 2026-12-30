import { SHIELD, type Shield } from '../core/shield';
import type { Blackout } from '../core/blackout';
import { wrapAngle, yawTo } from '../core/math';
import type { HeloState, MountainOp, MountPhase } from '../core/mountain';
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

export const PHASE_NAME: Record<MountPhase, string> = { drop: '고공침투', infil: '산악 침투', exfil: '퇴출', done: '작전 성공', failed: '작전 실패' };
/** 헬기가 지금 하는 일. 부르기 전에는 남은 시간을 대신 보인다. */
const HELO_NAME: Record<Exclude<HeloState, 'none'>, string> = { inbound: '헬기 접근 중', hover: '헬기 호버링', landing: '헬기 착륙 중', ready: '탑승하세요', lift: '이륙', away: '안개 속으로 이탈' };
const ARROWS = '↑↗→↘↓↙←↖';
/** 보는 쪽을 기준으로 그 자리가 어디인지. yaw 0은 -z를 본다. */
export const arrowTo = (dx: number, dz: number, yaw: number): string => ARROWS[(Math.round(-wrapAngle(yawTo(dx, dz) - yaw) / (Math.PI / 4)) + 8) % 8]!;
export const altText = (m: MountainOp, y: number): string => (m.phase === 'drop' ? `고도 ${Math.round(m.alt)}m ↓${Math.round(m.descent)}` : m.aboard ? `고도 ${Math.round(m.alt)}m` : `표고 ${Math.round(y)}m`);
/** 내려앉을 자리나 퇴출 지점의 방향과 거리. 임무 중에는 비운다. */
export const lzText = (m: MountainOp, me: { x: number; z: number }, yaw: number): string =>
  (m.phase === 'drop' || (m.phase === 'exfil' && !m.aboard) ? `${m.phase === 'drop' ? '착지 지점' : '퇴출 지점'} ${arrowTo(m.lz.x - me.x, m.lz.z - me.z, yaw)} ${Math.round(m.lzDist(me))}m` : '');
export const exfilText = (m: MountainOp): string => (m.phase !== 'exfil' ? '' : m.helo === 'none' ? `남은 시간 ${Math.floor(Math.max(0, m.left) / 60)}:${String(Math.floor(Math.max(0, m.left) % 60)).padStart(2, '0')}` : HELO_NAME[m.helo]);
/** 산악 작전의 칸: 단계, 고도, 할 일, 지점의 방향과 거리, 헬기, 무전 */
export class MountainUi {
  private readonly box = q('mountain-hud');
  private readonly cells = (['phase', 'alt', 'objective', 'lz', 'exfil', 'radio'] as const).map((k) => q(`mountain-${k}`));
  private readonly brake = q('touch-mountain-brake');
  private readonly board = q('touch-mountain-board');

  /** count: 임무에서 헤아리는 것(보초·발사까지), radio: 지금 들리는 무전. 잦아들면 비운다. */
  update(m: MountainOp, me: { x: number; y: number; z: number }, yaw: number, count: string, objective: string, radio: string): void {
    this.box.hidden = false;
    [m.phase === 'infil' && count ? `${PHASE_NAME.infil} · ${count}` : PHASE_NAME[m.phase], altText(m, me.y), objective, lzText(m, me, yaw), exfilText(m), radio].forEach((v, i) => {
      text(this.cells[i]!, v);
      this.cells[i]!.hidden = !v;
    });
    this.brake.classList.toggle('ready', m.phase === 'drop' && m.alt < 70);
    this.board.classList.add('ready');
  }
  hide(): void {
    this.box.hidden = true;
  }
}
