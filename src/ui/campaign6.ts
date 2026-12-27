import { continueLabel, isFresh6, isUnlocked, recordRows, stageName, stageScore, stageStatus, STAGES6, type Final, type Phase6, type Progress6, type Record6, type StageNo, type StageStatus } from '../core/campaign6';
import { CAMPAIGN6, type Line } from '../story';
import { LOCK, openedList, said } from './campaign';

const $ = <T extends HTMLElement>(id: string): T => document.getElementById(id) as T;
const num = (n: number): string => n.toLocaleString('ko-KR');
const clock = (sec: number): string => `${Math.floor(sec / 60)}분 ${String(Math.floor(sec % 60)).padStart(2, '0')}초`;
const STATUS: Record<StageStatus, string> = { cleared: '완료 ✓', next: '이어 하기', open: '출격 가능', locked: '잠김' };
const rows = (stage: StageNo, r: Record6 | null): string => recordRows(stage, r).map(([k, v]) => `<div><dt>${k}</dt><dd>${v}</dd></div>`).join('');

export interface Campaign6Hooks {
  tap(): void;
  /** 옛 세 막의 기록도 비어 있는지 */
  fresh(): boolean;
  brief(stage: StageNo): void;
  /** 시트의 이어 하기 */
  resume(): void;
  skip(): void;
  next(): void;
  retry(): void;
  again(): void;
  /** 막 완료·실패·엔딩 카드를 덮었다 */
  leave(): void;
}

/** 통합 캠페인의 화면: 막 고르기 시트, 전차에 오르는 컷신, 막 완료·전차 격파·엔딩 카드 */
export class Campaign6Ui {
  private readonly select = $<HTMLDialogElement>('campaign-select');
  private readonly debrief = $<HTMLDialogElement>('campaign6-debrief');
  private readonly failed = $<HTMLDialogElement>('campaign6-failed');
  private readonly ending = $<HTMLDialogElement>('campaign6-ending');

  constructor(private readonly progress: () => Progress6, private readonly hooks: Campaign6Hooks) {
    const on = (id: string, f: () => void): void => $(id).addEventListener('click', () => {
      hooks.tap();
      f();
    });
    on('campaign-continue', () => hooks.resume());
    on('campaign-select-close', () => this.select.close());
    on('c6-skip', () => hooks.skip());
    on('campaign6-continue', () => hooks.next());
    on('campaign6-quit', () => this.debrief.close());
    on('campaign6-retry', () => hooks.retry());
    on('campaign6-failed-quit', () => this.failed.close());
    on('campaign6-ending-again', () => hooks.again());
    on('campaign6-ending-quit', () => this.ending.close());
    this.select.querySelector('.pages')!.addEventListener('click', (e) => {
      const b = (e.target as Element).closest<HTMLButtonElement>('button[data-stage]');
      if (!b) return;
      hooks.tap();
      hooks.brief(Number(b.dataset.stage) as StageNo);
    });
    // Esc나 뒤로가기로 덮어도 타이틀로 나간다
    for (const d of [this.debrief, this.failed, this.ending]) d.addEventListener('close', () => hooks.leave());
    this.title();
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
    $('campaign-progress').textContent = continueLabel(this.progress());
    this.fill();
  }
  openSelect(): void {
    this.fill();
    this.show(this.select);
  }
  private fill(): void {
    const p = this.progress();
    const { best } = p;
    $('campaign-continue').innerHTML = `${continueLabel(p)} <kbd>Enter</kbd>`;
    $('campaign-reset').hidden = isFresh6(p) && this.hooks.fresh();
    this.select.querySelector('.pages')!.innerHTML = `
      <p class="lead">${CAMPAIGN6.lead}${best.score ? ` <b data-testid="campaign-best">최고 ${num(best.score)}점 · ${clock(best.sec)}</b>` : ''}</p>
      <ol class="stages">${STAGES6.map((s) => {
        const status = stageStatus(p, s.id);
        const r = p.records[s.id]!;
        return `<li><button type="button" data-stage="${s.id}" data-status="${status}" data-testid="campaign-stage-${s.id}"${isUnlocked(p, s.id) ? '' : ' disabled'}>
          <span class="no">${s.no}<em>${status === 'locked' ? LOCK : ''}${STATUS[status]}</em></span>
          <b>${s.title}</b><small>${s.time} · ${s.place}</small>
          <span class="about">${status === 'locked' ? s.lock : r ? `${recordRows(s.id, r).slice(0, 3).map((x) => x.join(' ')).join(' · ')} · ${num(stageScore(s.id, r))}점` : s.blurb}</span>
        </button></li>`;
      }).join('')}</ol>`;
  }

  /* ---------- 컷신 ---------- */
  /** 화면 전체가 이 값 하나로 모습을 바꾼다 (style.css의 data-view) */
  phase(p: Phase6): void {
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
  openCard(stage: StageNo, r: Record6, opened: readonly string[]): void {
    const { after = [], next = '' } = CAMPAIGN6.stages[stage]!;
    $('campaign6-debrief-title').textContent = stageName(stage);
    this.debrief.querySelector('.pages')!.innerHTML = `
      <ul class="says" data-testid="campaign6-debrief-lines">${said(after)}</ul>
      <section class="record" data-testid="campaign6-debrief-record"><p class="total"><span>막 점수</span><b>${num(stageScore(stage, r))}</b><small>체크포인트 저장됨</small></p><dl class="stats">${rows(stage, r)}</dl></section>
      ${openedList(opened, 'campaign6-debrief-journal')}
      <p class="next" data-testid="campaign6-debrief-teaser"><small>${stageName((stage + 1) as StageNo)}</small>${next}</p>`;
    this.show(this.debrief);
  }
  openFailed(r: Record6): void {
    const { title, text } = CAMPAIGN6.fail;
    $('campaign6-failed-title').textContent = title;
    this.failed.querySelector('.pages')!.innerHTML = `<ul class="says">${said([text])}</ul><section class="record"><dl class="stats">${rows(3, r)}</dl></section>`;
    this.show(this.failed);
  }
  openEnding(p: Progress6, f: Final, opened: readonly string[]): void {
    const { title, text, lines } = CAMPAIGN6.ending;
    $('campaign6-ending-title').textContent = title;
    this.ending.querySelector('.pages')!.innerHTML = `
      <p class="lead">${text}</p>
      <p class="total"><span>총점</span><b data-testid="campaign6-ending-score">${num(f.score)}</b><small data-testid="campaign6-ending-best">${f.best ? '최고 기록 갱신' : `최고 ${num(p.best.score)}`} · 전투 시간 ${clock(f.sec)}</small></p>
      <ol class="records">${STAGES6.map((s) => `<li data-testid="campaign6-record-${s.id}"${p.records[s.id] ? '' : ' data-empty'}><h4><span>${s.no}</span>${s.title}<em>${p.records[s.id] ? `✓ ${num(stageScore(s.id, p.records[s.id]))}` : '기록 없음'}</em></h4><dl>${rows(s.id, p.records[s.id]!)}</dl></li>`).join('')}</ol>
      <h3>그날 밤</h3><ul class="says" data-testid="campaign6-ending-lines">${said(lines)}</ul>
      ${openedList(opened, 'campaign6-ending-journal')}`;
    this.show(this.ending);
  }
}
