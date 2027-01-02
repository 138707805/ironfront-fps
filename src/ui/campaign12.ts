import { isSky } from '../core/campaign10';
import { canBrief12, continueLabel12, isFresh12, isGround, recordRows12, stageName12, stageScore12, stageStatus12, STAGES12, type Phase12, type Progress12, type Record12, type Stage12No } from '../core/campaign12';
import type { Final, StageStatus } from '../core/campaign6';
import { CAMPAIGN10, CAMPAIGN12, CAMPAIGN6, CRASHED, type Line } from '../story';
import type { SpecialId } from '../core/special';
import { LOCK, openedList, said } from './campaign';
import { CARRIER_OP } from '../core/modern';
import type { NavalId } from '../core/navalop';
import { modernOpList } from './modernop';
import { tacticList } from './special';
import { isTactic, type Tactic } from '../core/trenchops';
import { airDefOpList } from './airdefop';
import { navalOpList } from './navalop';
import { showTab, wireTabs } from './tabs';

const $ = <T extends HTMLElement>(id: string): T => document.getElementById(id) as T;
const num = (n: number): string => n.toLocaleString('ko-KR');
const clock = (sec: number): string => `${Math.floor(sec / 60)}분 ${String(Math.floor(sec % 60)).padStart(2, '0')}초`;
const STATUS: Record<StageStatus, string> = { cleared: '완료 ✓', next: '이어 하기', open: '출격 가능', locked: '잠김' };
const rows = (stage: Stage12No, r: Record12 | null): string => recordRows12(stage, r).map(([k, v]) => `<div><dt>${k}</dt><dd>${v}</dd></div>`).join('');

/** 막 고르기 시트의 열두 칸. beta: 모두 누를 수 있고, 기록 대신 막의 한 줄 설명을 적는다. */
export const stageList = (p: Progress12, beta = false): string => STAGES12.map((s) => {
  const status = stageStatus12(p, s.id);
  const locked = status === 'locked';
  const r = p.records[s.id]!;
  return `<li${beta ? ` data-testid="beta-chapter-${s.id}"` : ''}><button type="button" data-stage="${s.id}" data-status="${beta && locked ? 'beta' : status}" data-testid="campaign-stage-${s.id}"${canBrief12(p, s.id, beta) ? '' : ' disabled'}>
          <span class="no">${s.no}<em>${locked && !beta ? LOCK : ''}${beta && locked ? '베타 · 바로 출격' : STATUS[status]}</em></span>
          <b>${s.title}</b><small>${s.time} · ${s.place}</small>
          <span class="about">${beta ? s.blurb : locked ? s.lock : r ? `${recordRows12(s.id, r).slice(0, 3).map((x) => x.join(' ')).join(' · ')} · ${num(stageScore12(s.id, r))}점` : s.blurb}</span>
        </button></li>`;
}).join('');

/** 클래식 캠페인과 현대전 아크 */
export const CAMPAIGN_TABS = ['classic', 'modern'] as const;
export type CampaignTab = (typeof CAMPAIGN_TABS)[number];

export interface Campaign12Hooks {
  tap(): void;
  /** 옛 세 막의 기록도 비어 있는지 */
  fresh(): boolean;
  brief(stage: Stage12No): void;
  /** 특수작전이나 항모 출격을 바로 시작하고, 해전은 브리핑을 편다. tactic은 참호전에서 고른 전술이다. */
  op(id: SpecialId | NavalId | typeof CARRIER_OP, tactic?: Tactic): void;
  /** 베타 챕터 선택기를 켜고 끈다 */
  beta(): void;
  /** 시트의 이어 하기 */
  resume(): void;
  skip(): void;
  next(): void;
  retry(): void;
  again(): void;
  /** 막 완료·실패·엔딩 카드를 덮었다 */
  leave(): void;
}

/** 통합 캠페인의 화면: 막 고르기 시트, 전차에 오르는 컷신, 막 완료·실패·엔딩 카드 */
export class Campaign12Ui {
  private readonly select = $<HTMLDialogElement>('campaign-select');
  private readonly debrief = $<HTMLDialogElement>('campaign6-debrief');
  private readonly failed = $<HTMLDialogElement>('campaign6-failed');
  private readonly ending = $<HTMLDialogElement>('campaign6-ending');
  tab: CampaignTab = 'classic';

  constructor(private readonly progress: () => Progress12, private readonly beta: () => boolean, private readonly hooks: Campaign12Hooks) {
    const on = (id: string, f: () => void): void => $(id).addEventListener('click', () => {
      hooks.tap();
      f();
    });
    on('campaign-continue', () => hooks.resume());
    on('campaign-select-close', () => this.select.close());
    on('beta-chapters', () => hooks.beta());
    on('c6-skip', () => hooks.skip());
    on('campaign6-continue', () => hooks.next());
    on('campaign6-quit', () => this.debrief.close());
    on('campaign6-retry', () => hooks.retry());
    on('campaign6-failed-quit', () => this.failed.close());
    on('campaign6-ending-again', () => hooks.again());
    on('campaign6-ending-quit', () => this.ending.close());
    this.select.querySelector('.pages')!.addEventListener('click', (e) => {
      const b = (e.target as Element).closest<HTMLButtonElement>('button:is([data-stage],[data-op])');
      if (!b) return;
      hooks.tap();
      if (b.dataset.op) hooks.op(b.dataset.op as Parameters<typeof hooks.op>[0], isTactic(b.dataset.tactic) ? b.dataset.tactic : undefined);
      else hooks.brief(Number(b.dataset.stage) as Stage12No);
    });
    $('campaign-panel-modern').innerHTML = navalOpList() + modernOpList();
    $('campaign-panel-modern').insertAdjacentHTML('afterbegin', airDefOpList());
    // 참호 작전의 단추는 전면전을 바로 열고, 그 아래의 셋은 전술을 골라 연다
    $('campaign-panel-modern').querySelector('[data-op="special-op-trench"]')!.insertAdjacentHTML('afterend', tacticList());
    wireTabs(this.select, (tab) => this.selectTab(tab as CampaignTab));
    // Esc나 뒤로가기로 덮어도 타이틀로 나간다
    for (const d of [this.debrief, this.failed, this.ending]) d.addEventListener('close', () => hooks.leave());
    this.title();
  }

  /** 고르는 시트의 두 갈래. 고른 쪽은 시트를 다시 열어도 남는다. */
  selectTab(tab: CampaignTab): boolean {
    if (!CAMPAIGN_TABS.includes(tab)) return false;
    this.tab = tab;
    showTab(this.select, tab);
    return true;
  }

  /** 지금 떠 있는 카드 */
  get open(): 'select' | 'card' | 'failed' | 'ending' | null {
    return this.ending.open ? 'ending' : this.failed.open ? 'failed' : this.debrief.open ? 'card' : this.select.open ? 'select' : null;
  }
  close(): void {
    for (const d of [this.select, this.debrief, this.failed, this.ending]) d.close();
  }
  private show(d: HTMLDialogElement): void {
    if (!d.open) d.showModal();
    d.querySelector('.pages')!.scrollTop = 0;
  }

  /* ---------- 타이틀과 막 고르기 ---------- */
  title(): void {
    $('campaign-progress').textContent = continueLabel12(this.progress());
    this.fill();
  }
  openSelect(): void {
    this.fill();
    this.show(this.select);
  }
  private fill(): void {
    const p = this.progress();
    const { best } = p;
    $('campaign-continue').innerHTML = `${continueLabel12(p)} <kbd>Enter</kbd>`;
    $('campaign-reset').hidden = isFresh12(p) && this.hooks.fresh();
    $('beta-chapters').setAttribute('aria-pressed', String(this.beta()));
    $('campaign-panel-classic').innerHTML = `
      <p class="lead">${CAMPAIGN12.lead}${best.score ? ` <b data-testid="campaign-best">최고 ${num(best.score)}점 · ${clock(best.sec)}</b>` : ''}</p>
      <ol class="stages">${stageList(p, this.beta())}</ol>`;
  }

  /* ---------- 컷신 ---------- */
  /** 화면 전체가 이 값 하나로 모습을 바꾼다 (style.css의 data-view) */
  phase(p: Phase12): void {
    const { dataset } = document.body;
    if (p === 'tank-intro' || p === 'tank') dataset.view = p;
    else if (dataset.view?.startsWith('tank')) delete dataset.view;
  }
  /** 새 줄이면 true */
  caption([by, line]: Line): boolean {
    const [who, body] = $('c6-cut').querySelector('.line')!.children;
    if (body!.textContent === line) return false;
    who!.textContent = by;
    body!.textContent = line;
    return true;
  }

  /* ---------- 카드 ---------- */
  openCard(stage: Stage12No, r: Record12, opened: readonly string[]): void {
    const { after = [], next = '' } = CAMPAIGN12.stages[stage]!;
    $('campaign6-debrief-title').textContent = stageName12(stage);
    this.debrief.querySelector('.pages')!.innerHTML = `
      <ul class="says" data-testid="campaign6-debrief-lines">${said(after)}</ul>
      <section class="record" data-testid="campaign6-debrief-record"><p class="total"><span>막 점수</span><b>${num(stageScore12(stage, r))}</b><small>체크포인트 저장됨</small></p><dl class="stats">${rows(stage, r)}</dl></section>
      ${openedList(opened, 'campaign6-debrief-journal')}
      <p class="next" data-testid="campaign6-debrief-teaser"><small>${stageName12((stage + 1) as Stage12No)}</small>${next}</p>`;
    this.show(this.debrief);
  }
  openFailed(stage: Stage12No, r: object): void {
    const base = isGround(stage) ? CAMPAIGN12.fails[stage] : isSky(stage) ? CAMPAIGN10.fails[stage] : { ...CAMPAIGN6.fail, again: '다시 전차로' };
    const { again } = base;
    const { title, text: plain } = 'friendlyFire' in r && r.friendlyFire ? CAMPAIGN10.friendlyFail : 'crashed' in r && r.crashed ? CRASHED : base;
    // 막이 까닭을 적어 보냈으면 그것을 읽어 준다
    const text = 'why' in r && typeof r.why === 'string' ? ([plain[0], r.why] as const) : plain;
    this.failed.querySelector('.kicker')!.textContent = `${STAGES12[stage]!.no} · ${STAGES12[stage]!.title}`;
    $('campaign6-failed-title').textContent = title;
    $('campaign6-retry').textContent = again;
    this.failed.querySelector('.pages')!.innerHTML = `<ul class="says">${said([text])}</ul><section class="record"><dl class="stats">${rows(stage, r as Record12)}</dl></section>`;
    this.show(this.failed);
  }
  openEnding(p: Progress12, f: Final, opened: readonly string[]): void {
    const { title, text, lines } = CAMPAIGN12.ending;
    $('campaign6-ending-title').textContent = title;
    this.ending.querySelector('.pages')!.innerHTML = `
      <p class="lead">${text}</p>
      <p class="total"><span>총점</span><b data-testid="campaign6-ending-score">${num(f.score)}</b><small data-testid="campaign6-ending-best">${f.best ? '최고 기록 갱신' : `최고 ${num(p.best.score)}`} · 전투 시간 ${clock(f.sec)}</small></p>
      <ol class="records">${STAGES12.map((s) => `<li data-testid="campaign6-record-${s.id}"${p.records[s.id] ? '' : ' data-empty'}><h4><span>${s.no}</span>${s.title}<em>${p.records[s.id] ? `✓ ${num(stageScore12(s.id, p.records[s.id]))}` : '기록 없음'}</em></h4><dl>${rows(s.id, p.records[s.id]!)}</dl></li>`).join('')}</ol>
      <h3>셋째 날 밤</h3><ul class="says" data-testid="campaign6-ending-lines">${said(lines)}</ul>
      ${openedList(opened, 'campaign6-ending-journal')}`;
    this.show(this.ending);
  }
}
