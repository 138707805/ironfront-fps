import { OPS, type SpecialId, type SpecialOp } from '../core/special';
import { TACTIC_ABOUT, TACTIC_NAME, TACTICS } from '../core/trenchops';

const $ = <T extends HTMLElement>(id: string): T => document.getElementById(id) as T;

/** 참호 작전 아래의 세 전술. 위의 단추는 전면전을 바로 연다. */
const TRENCH_ID: SpecialId = 'special-op-trench';
export const tacticList = (): string => `<div class="tactics" role="group" aria-label="참호 전술 고르기">${TACTICS.map((t) => `<button type="button" class="tactic" data-tactic="${t}" data-op="${TRENCH_ID}" data-testid="trench-tactic-${t}"><b>${TACTIC_NAME[t]}</b><span>${TACTIC_ABOUT[t]}</span></button>`).join('')}</div>`;
/** 막 고르기 시트 아래의 특수작전 여덟 칸 */
export const opList = (): string => `<section class="ops" data-testid="special-ops"><h3>특수작전 (베타)</h3><p>기록을 남기지 않습니다. 누르면 바로 시작합니다.</p><ol class="stages">${OPS.map((o) => `<li><button type="button" data-op="${o.id}" data-status="beta" data-testid="${o.id}">
          <span class="no">${o.no}<em>바로 출격</em></span>
          <b>${o.title}</b><small>${o.time}</small>
          <span class="about">${o.about}</span>
        </button></li>`).join('')}</ol></section>`;

const time = (v: number): string => `${Math.floor(v / 60)}분 ${String(Math.floor(v % 60)).padStart(2, '0')}초`;
const LABEL: Record<string, readonly [name: string, say?: (v: number) => string]> = {
  sec: ['시간', time], destroyed: ['표적 격파'], chains: ['연쇄 폭발'], impacts: ['탄착'], fired: ['발사'], hits: ['명중'], intercepted: ['요격당함'], byShield: ['철우산 요격'], evaded: ['요격 회피'], waves: ['막은 파도', (v) => `${v}/3`], downed: ['격추'], bySam: ['요격탄 명중'], leaked: ['놓친 표적'], hp: ['남은 체력'], base: ['진지 내구'],
  seen: ['확인한 반응', (v) => `${v}/4`], byPlayer: ['직접 격추'], struck: ['피격'], posts: ['드론 전과'], sectors: ['확보 구역'], kills: ['제압'], accuracy: ['명중률', (v) => `${Math.round(v * 100)}%`], smokes: ['연막'], retries: ['재시도'], peak: ['최고 경계', (v) => `${v}%`], alarm: ['발각', (v) => (v ? '있음' : '없음')], takedowns: ['조용한 제압'], left: ['발사까지 남은 시간', time], line: ['참호선', (v) => `${v}%`], phases: ['막은 국면', (v) => `${v}/5`], armor: ['전차 격파'], infantry: ['보병 제압'], calls: ['포격 요청'], sorties: ['쓴 출격'], landing: ['착지 오차', (v) => `${v}m`],
  score: ['점수'], pull: ['최고 양동', (v) => `${v}%`], collapsed: ['양동', (v) => (v ? '중간에 꺼짐' : '끝까지 유지')], held: ['틈 확보', (v) => `${v}초`], revived: ['일으킨 아군'], lost: ['쓰러진 아군'], targets: ['파괴한 목표', (v) => `${v}/3`], alarms: ['발각', (v) => `${v}회`], stealth: ['은밀 보너스', (v) => (v ? '있음' : '없음')], veils: ['연막 요청'],
};
/** 결과 카드의 표. 적어 둘 이름이 없는 값은 건너뛴다. */
export function statRows(r: Record<string, number | boolean>): string {
  return Object.entries(r).flatMap(([k, v]) => {
    const row = LABEL[k];
    if (!row) return [];
    const n = Number(v);
    const total = k === 'destroyed' && r.total ? `${n}/${Number(r.total)}` : null;
    return [`<div><dt>${row[0]}</dt><dd>${total ?? row[1]?.(n) ?? n}</dd></div>`];
  }).join('');
}

export interface SheetHooks {
  tap(): void;
  retry(): void;
  next(): void;
  leave(): void;
}
/** 특수작전의 결과 카드 */
export class SpecialSheet {
  private readonly el = $<HTMLDialogElement>('special-result');

  constructor(hooks: SheetHooks) {
    const on = (id: string, f: () => void): void => $(id).addEventListener('click', () => {
      hooks.tap();
      f();
    });
    on('special-retry', () => hooks.retry());
    on('special-next', () => hooks.next());
    on('special-quit', () => this.el.close());
    this.el.addEventListener('close', () => hooks.leave());
  }
  open(op: SpecialOp, won: boolean, stats: string, next: SpecialId | null, why = ''): void {
    this.el.querySelector('.kicker')!.textContent = `특수작전 · ${op.no}`;
    $('special-result-title').textContent = won ? '작전 성공' : '작전 실패';
    this.el.dataset.won = String(won);
    // 산악 작전은 퇴출까지 마쳐야 성공이다
    const exit = this.el.querySelector<HTMLElement>('[data-testid="mountain-result"]')!;
    exit.hidden = op.id !== 'special-op-stealth' && op.id !== 'special-op-tel';
    exit.textContent = exit.hidden ? '' : won ? '작전 성공 · 헬기 퇴출 완료' : '작전 실패 · 퇴출하지 못했습니다';
    const go = won && !!next;
    $('special-next').hidden = !go;
    $('special-retry').classList.toggle('main', !go);
    this.el.querySelector('.pages')!.innerHTML = `<p class="lead">${op.title} — ${why || (won ? op.goal : '다시 시도하세요.')}</p><section class="record"><dl class="stats" data-testid="special-stats">${stats}</dl></section>`;
    if (!this.el.open) this.el.showModal();
    $(go ? 'special-next' : 'special-retry').focus();
  }
  close(): void {
    this.el.close();
  }
}
