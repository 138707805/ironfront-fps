import { CARRIER_OP, type FailWhy } from '../core/modern';
import { opList } from './special';

const $ = <T extends HTMLElement>(id: string): T => document.getElementById(id) as T;

/** 현대전 탭: 맨 위의 항모 출격과 그 아래 특수작전 여덟 칸 */
export const modernOpList = (): string => `<section class="ops carrier" data-testid="modern-ops"><h3>현대전 · 항모 출격</h3><p>제트 전투기 한 판, 3~5분. 기록을 남기지 않습니다.</p><ol class="stages"><li><button type="button" data-op="${CARRIER_OP}" data-status="beta" data-testid="${CARRIER_OP}">
          <span class="no">현대전 아크<em>바로 출격</em></span>
          <b>항모 출격</b><small>새벽 · 먼바다, 항모 철벽</small>
          <span class="about">캐터펄트로 떠서 구름 위의 편대를 요격하고, 방공망을 뚫어 에이스와 발사함을 잡은 뒤 돌아옵니다.</span>
        </button></li></ol></section>${opList()}`;

type Stats = Readonly<Record<string, number>>;
const time = (v: number): string => `${Math.floor(v / 60)}분 ${String(Math.floor(v % 60)).padStart(2, '0')}초`;
const ROWS: readonly (readonly [name: string, say: (r: Stats) => string])[] = [
  ['격추', (r) => `${r.kills}기`],
  ['기총 격추', (r) => `${r.gunKills}기`],
  ['미사일 명중', (r) => `${r.missileHits}/${r.missilesFired}`],
  ['기총 명중률', (r) => `${Math.round(r.accuracy! * 100)}%`],
  ['플레어 기만', (r) => `${r.deceived}회`],
  ['미사일 회피', (r) => `${r.evaded}회`],
  ['피격', (r) => `${r.hitCount}회`],
  ['남은 내구', (r) => `${r.hull}%`],
  ['남은 연료', (r) => `${r.fuelLeft}%`],
  ['소요 시간', (r) => time(r.sec!)],
];
export const modernStats = (r: Stats): string => ROWS.map(([name, say]) => `<div><dt>${name}</dt><dd>${say(r)}</dd></div>`).join('');
export const WHY: Record<FailWhy, string> = { hull: '기체를 잃었습니다. 경보가 울리면 플레어부터 뿌리세요.', fuel: '연료가 떨어졌습니다. 부스트를 아껴 쓰세요.', time: '제한 시간을 넘겼습니다. 목표부터 노리세요.' };

export interface ModernHooks {
  tap(): void;
  retry(): void;
  leave(): void;
}
/** 항모 출격의 결과 카드 */
export class ModernSheet {
  private readonly el = $<HTMLDialogElement>('modern-result');

  constructor(hooks: ModernHooks) {
    $('modern-retry').addEventListener('click', () => {
      hooks.tap();
      hooks.retry();
    });
    $('modern-quit').addEventListener('click', () => {
      hooks.tap();
      this.el.close();
    });
    this.el.addEventListener('close', () => hooks.leave());
  }
  open(won: boolean, why: FailWhy | null, stats: string): void {
    $('modern-result-title').textContent = won ? '작전 성공' : '작전 실패';
    this.el.dataset.won = String(won);
    this.el.querySelector('.pages')!.innerHTML = `<p class="lead">${won ? '검은 갈매기와 발사함을 잡고 철벽으로 돌아왔습니다.' : WHY[why ?? 'hull']}</p><section class="record"><dl class="stats" data-testid="modern-stats">${stats}</dl></section>`;
    if (!this.el.open) this.el.showModal();
    $('modern-retry').focus();
  }
  close(): void {
    this.el.close();
  }
}
