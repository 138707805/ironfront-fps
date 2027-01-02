import { actOf, ACTS, JOURNAL, lockHint, objectives, SCENES, type Objective, type Progress } from '../core/campaign';
import type { Dialogue } from '../core/dialogue';
import type { Report } from '../core/ending';
import type { Layout } from '../core/layout';
import { JAMMERS } from '../core/jammer';
import type { Team } from '../core/math';
import type { Sim } from '../core/sim';
import { isSky } from '../core/campaign10';
import { isGround, stageName12, STAGES12, type Stage12No } from '../core/campaign12';
import { CAMPAIGN, CAMPAIGN10, CAMPAIGN12, CAMPAIGN6, DIARIES, LOGS, NOVA, SQUADS, teamOf, type ActNo, type Line } from '../story';
import { briefMap, frontMap } from './briefmap';
import { Overlays } from './overlays';
import { showTab, wireTabs } from './tabs';
import { tap } from './tap';
import { TITLE_SHEETS } from './title';

const $ = <T extends HTMLElement>(id: string): T => document.getElementById(id) as T;
const badge = (by: string): string => `<b class="badge" data-team="${teamOf(by)}">${by}</b>`;
export const said = (lines: readonly Line[]): string => lines.map(([by, text]) => `<li>${badge(by)}${text}</li>`).join('');
const text = (el: Element, s: string): void => {
  if (el.textContent !== s) el.textContent = s;
};
const clock = (sec: number): string => `${Math.floor(sec / 60)}:${String(Math.floor(sec % 60)).padStart(2, '0')}`;
export const LOCK = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M7 10V7a5 5 0 0 1 10 0v3h2v11H5V10Zm2.500 0h5V7a2.500 2.500 0 0 0-5 0Z"/></svg>';
/** 새로 열린 일지의 이름들. 없으면 빈 글이다. */
export const openedList = (opened: readonly string[], id = 'debrief-journal'): string => {
  const names = LOGS.filter((l) => opened.includes(l.id)).map((l) => l.title);
  const diaries = DIARIES.filter((d) => opened.includes(d.id)).length;
  if (diaries) names.push(`분대 기록 ${diaries}편`);
  return names.length ? `<section data-testid="${id}"><h3>새로 열린 일지</h3><ul class="opened">${names.map((n) => `<li>${n}</li>`).join('')}</ul></section>` : '';
};
/** "처음부터"를 한 번 누른 뒤 다시 눌러 확정할 수 있는 시간(ms) */
const CONFIRM_MS = 4000;

export const JOURNAL_TABS = [{ id: 'log', label: '작전 일지' }, { id: 'radio', label: '무전 기록' }, { id: 'squad', label: '분대 기록' }] as const;
export type JournalTab = (typeof JOURNAL_TABS)[number]['id'];

export interface CampaignHooks {
  /** 단추를 누른 소리와 오디오 깨우기 */
  tap(): void;
  /** 막을 고르는 시트를 연다 */
  select(): void;
  /** opening: 상륙 연출을 보고 시작할지 */
  start(act: ActNo, opening: boolean): void;
  /** 통합 캠페인의 막으로 출격한다 */
  launch(stage: Stage12No, opening: boolean): void;
  /** 디브리프를 덮었다. next가 아니면 타이틀로 나간다. */
  leave(next: boolean): void;
  reset(): void;
  support(): void;
}

/** 캠페인의 화면: 브리핑 카드, 대화 자막, 목표, 송신, 디브리프, 일지. 글은 story.ts에서 온다. */
export class CampaignUi {
  /** 브리핑 카드에 펼친 막 */
  act: ActNo = 1;
  /** 통합 캠페인의 막을 펼쳤다면 그 번호 */
  private stage: Stage12No | null = null;
  tab: JournalTab = 'log';
  private readonly brief = $<HTMLDialogElement>('campaign-brief');
  private readonly debrief = $<HTMLDialogElement>('debrief');
  private readonly journal = $<HTMLDialogElement>('journal');
  private readonly overlays = new Overlays(['codex', 'loadout', ...TITLE_SHEETS, 'campaign-select', 'campaign-brief', 'debrief', 'mv-debrief', 'mv-failed', 'campaign6-debrief', 'campaign6-failed', 'campaign6-ending', 'journal', 'naval-brief', 'naval-result', 'airdef-brief', 'airdef-result', 'mp-lobby', 'mp-game', 'mp-pause', 'mp-result'].map((id) => $<HTMLDialogElement>(id)));
  private readonly talk = $('dialogue');
  private line: Line | null = null;
  private goals = '';
  private armed = 0;

  constructor(private readonly progress: () => Progress, hooks: CampaignHooks) {
    const on = (el: HTMLElement, f: () => void): void => el.addEventListener('click', () => {
      hooks.tap();
      f();
    });
    const go = (opening: boolean): void => (this.stage === null ? hooks.start(this.act, opening) : hooks.launch(this.stage, opening));
    on($('campaign-open'), () => hooks.select());
    on($('campaign-reset'), () => this.confirmReset(hooks));
    on($('campaign-brief-start'), () => go(true));
    on($('campaign-brief-skip'), () => go(false));
    on($('campaign-brief-close'), () => this.brief.close());
    on($('debrief-next'), () => hooks.leave(true));
    on($('debrief-quit'), () => this.debrief.close());
    tap($('uplink-btn'), () => {
      hooks.tap();
      hooks.support();
    });
    document.querySelectorAll<HTMLElement>('.js-journal').forEach((b) => on(b, () => this.openJournal()));
    on($('journal-close'), () => this.journal.close());
    // 안쪽은 자식 요소가 받으므로, dialog 자신이 눌렸다면 배경이다
    this.journal.addEventListener('click', (e) => {
      if (e.target === this.journal) this.journal.close();
    });
    // Esc나 뒤로가기로 덮어도 끝낸 막은 끝낸 막이다
    this.debrief.addEventListener('close', () => hooks.leave(false));
    this.brief.addEventListener('keydown', (e) => {
      if (e.code !== 'Enter' && e.code !== 'NumpadEnter') return;
      // 타이틀 단추를 누르던 Enter가 이어져 바로 출격하지 않게 한다
      if (e.repeat) e.preventDefault();
      else if (!(e.target as Element).closest('button')) {
        e.preventDefault();
        hooks.tap();
        go(true);
      }
    });
    this.journal.querySelector('.tabs')!.innerHTML = JOURNAL_TABS.map((t) => `<button type="button" role="tab" id="journal-tab-${t.id}" data-tab="${t.id}" data-testid="journal-tab-${t.id}" aria-controls="journal-${t.id}">${t.label}</button>`).join('');
    wireTabs(this.journal, (tab) => this.select(tab as JournalTab));
    this.title();
  }

  /** 다중 시점의 카드도 뒤로가기를 함께 쓴다. 연 뒤에 부른다. */
  guard(): void {
    this.overlays.sync();
  }
  /** 창을 모두 덮는다 */
  close(): void {
    for (const d of [$<HTMLDialogElement>('campaign-select'), this.brief, this.debrief, this.journal]) d.close();
  }
  private show(d: HTMLDialogElement): void {
    if (!d.open) d.showModal();
    d.querySelector('.pages')!.scrollTop = 0;
    this.overlays.sync();
  }

  /* ---------- 타이틀 ---------- */
  /** "처음부터"를 누르기 전의 모습으로. 진행 문구는 ui/campaign6이 채운다. */
  title(): void {
    this.disarm();
  }
  private disarm(): void {
    clearTimeout(this.armed);
    this.armed = 0;
    $('campaign-reset').textContent = '처음부터';
  }
  private confirmReset(hooks: CampaignHooks): void {
    if (this.armed) return hooks.reset();
    $('campaign-reset').textContent = '기록 지우기 확인';
    this.armed = window.setTimeout(() => this.disarm(), CONFIRM_MS);
  }

  /* ---------- 브리핑 카드 ---------- */
  get briefOpen(): boolean {
    return this.brief.open;
  }
  /** stage: 통합 캠페인의 막으로 펼칠 때의 번호. 새로 생긴 막은 글이 따로 있다. */
  openBrief(act: ActNo, layout: Layout, stage: Stage12No | null = null): void {
    this.act = act;
    this.stage = stage;
    const own = stage === 0 || stage === 2 || stage === 3 ? CAMPAIGN6.briefs[stage] : stage !== null && isSky(stage) ? CAMPAIGN10.briefs[stage] : stage !== null && isGround(stage) ? CAMPAIGN12.briefs[stage] : null;
    const a = own ?? actOf(act);
    const goals = own ? own.goals.map((g) => ({ label: g.replace('*', ''), optional: g.endsWith('*') })) : objectives(act, null);
    const el = this.brief;
    const { name, code } = stage === null ? CAMPAIGN : CAMPAIGN12;
    el.querySelector('.kicker')!.textContent = `${name} · ${code}`;
    $('campaign-brief-title').textContent = stage === null ? `제${act}막 ${a.title}` : stageName12(stage);
    el.querySelector('.facts')!.innerHTML = [['코드네임', a.code], ['시각', stage === null ? a.time : STAGES12[stage]!.time], ['장소', a.place]].map(([k, v]) => `<div><dt>${k}</dt><dd>${v}</dd></div>`).join('');
    el.querySelector('.pages')!.innerHTML = `
      <div class="plan"><div class="brief-map" data-testid="brief-map">${stage === 3 ? frontMap() : briefMap(layout, act, stage)}</div>
        <dl class="forces"><div><dt>아군</dt><dd>${a.forces.ally}</dd></div><div data-team="enemy"><dt>적</dt><dd>${a.forces.enemy}</dd></div></dl></div>
      <div class="orders">
        <p>${a.story}</p><p class="stakes" data-testid="campaign-brief-stakes">${a.stakes}</p><p class="now">${a.now}</p>
        <h3>목표</h3>
        <ul class="checks" data-testid="campaign-brief-objectives">${goals.map((o) => `<li><i></i>${o.label}${o.optional ? '<small>선택</small>' : ''}</li>`).join('')}</ul>
        <p class="order" data-testid="campaign-brief-order">${badge(NOVA.callsign)}${a.order}</p>
        <ul class="says">${said(a.squad)}</ul>
      </div>`;
    // 건너뛸 연출이 없는 막에서는 단추를 감춘다
    $('campaign-brief-skip').hidden = stage !== null && ![1, 2, 3].includes(stage);
    this.show(el);
  }
  closeBrief(): void {
    this.brief.close();
  }

  /* ---------- 전투 중 ---------- */
  /** 새 판을 시작한다 */
  reset(): void {
    this.line = null;
    this.goals = '';
    this.talk.classList.remove('show');
  }
  /** 자막과 표시등. 새 줄이 떴으면 true. toast: 지금 떠 있는 상황 무전의 진영 */
  speak(d: Dialogue, toast: Team | null): boolean {
    const { line, scene } = d;
    const on = scene ? d.team : toast;
    const lamp = $('lamp');
    lamp.classList.toggle('on', !!on);
    lamp.dataset.team = on ?? '';
    if (line === this.line) return false;
    this.line = line;
    this.talk.classList.toggle('show', !!line);
    if (!line) return false;
    const [who, body, dots] = this.talk.children as unknown as [HTMLElement, HTMLElement, HTMLElement];
    who.textContent = line[0];
    who.dataset.team = d.team;
    body.textContent = line[1];
    const at = scene!.lines.indexOf(line);
    dots.innerHTML = scene!.lines.map((_, i) => `<i class="${i <= at ? 'on' : ''}"></i>`).join('');
    return true;
  }
  /** chapter: 목표 줄의 머리말. 비우면 막 번호다. */
  update(sim: Sim, chapter = `제${sim.act}막`): void {
    if (!sim.act) return;
    this.objectives(chapter, objectives(sim.act, sim));
    const jam = $('jam');
    jam.hidden = !sim.jam;
    text(jam, `전파 방해 ${sim.jammers.filter((j) => j.alive).length}/${JAMMERS.length}`);
    const { visible, active, done, progress } = sim.uplink;
    $('uplink-btn').hidden = !visible || active || done;
    const up = $('uplink');
    up.hidden = !active && !done;
    text(up.querySelector('p')!, done ? '지원 요청 송신 완료' : `지원 요청 송신 중 ${Math.round(progress * 100)}%`);
    up.querySelector<HTMLElement>('.bar i')!.style.transform = `scaleX(${progress.toFixed(3)})`;
  }
  private objectives(chapter: string, list: Objective[]): void {
    const el = $('objectives');
    const key = list.map((o) => `${o.short}${o.done}${o.progress.toFixed(2)}`).join('|');
    if (key === this.goals) return;
    this.goals = key;
    const next = list.find((o) => !o.done && !o.optional);
    text(el.querySelector('p')!, `${chapter} · ${next?.label ?? '목표 달성'}`);
    el.querySelector('ol')!.innerHTML = list.map((o) => `<li data-id="${o.id}" data-status="${o.done ? 'captured' : o === next ? 'open' : 'locked'}"><i style="transform:scaleX(${o.progress.toFixed(2)})"></i><b>${o.short}</b><small>${o.done ? '✓' : o.optional ? '선택' : ''}</small></li>`).join('');
  }

  /* ---------- 디브리프 ---------- */
  get debriefOpen(): boolean {
    return this.debrief.open;
  }
  openDebrief(act: ActNo, r: Report, sec: number, opened: readonly string[]): void {
    const a = actOf(act);
    $('debrief-title').textContent = `제${act}막 ${a.title}`;
    this.debrief.querySelector('.pages')!.innerHTML = `
      <ul class="says" data-testid="debrief-lines">${said(a.debrief.lines)}</ul>
      <section class="record" data-testid="debrief-record"><h4>전투 기록</h4><dl class="stats">${[['작전 시간', clock(sec)], ...r.stats].map(([k, v]) => `<div><dt>${k}</dt><dd>${v}</dd></div>`).join('')}</dl></section>
      ${openedList(opened)}
      <p class="next" data-testid="debrief-teaser"><small>${act === 3 ? '최종 보고' : '다음 막'}</small>${a.debrief.next}</p>`;
    $('debrief-next').textContent = act === 3 ? '작전 완료' : '다음 막으로';
    this.show(this.debrief);
  }

  /* ---------- 작전 일지 ---------- */
  get journalOpen(): boolean {
    return this.journal.open;
  }
  openJournal(tab: JournalTab = this.tab): void {
    const { scenes, journal } = this.progress();
    const locked = (why: string): string => `<p class="locked">${LOCK}<b>잠김</b>${why}</p>`;
    const acts = (body: (no: ActNo) => string): string => ACTS.map((a) => `<section><h3>제${a.no}막 ${a.title} <small>${a.code}</small></h3>${body(a.no)}</section>`).join('');
    const pages: Record<JournalTab, string> = {
      log: acts((no) => `<ul class="notes">${LOGS.filter((l) => l.act === no).map((l) => (journal.includes(l.id)
        ? `<li data-id="${l.id}"><h4>${l.title}<small>${l.time}</small></h4>${l.text.map((t) => `<p>${t}</p>`).join('')}</li>`
        : `<li data-id="${l.id}" data-locked>${locked(lockHint(no, l.on))}</li>`)).join('')}</ul>`),
      radio: acts((no) => {
        const all = SCENES.filter((s) => s.act === no);
        const heard = all.filter((s) => scenes.includes(s.id));
        return `<ul class="notes">${heard.map((s) => `<li data-id="${s.id}"><h4>${s.title}</h4><ul class="says">${said(s.lines)}</ul></li>`).join('')}${heard.length < all.length ? `<li data-locked>${locked(`아직 듣지 못한 무전 ${all.length - heard.length}개. 제${no}막 전투 중에 들린다.`)}</li>` : ''}</ul>`;
      }),
      squad: [NOVA, ...SQUADS.ally].map((m) => `<section><h3>${m.callsign} <small>${m.role}</small></h3><ul class="notes">${DIARIES.filter((d) => d.by === m.callsign).map((d) => (journal.includes(d.id)
        ? `<li data-id="${d.id}"><h4>제${d.act}막<small>${actOf(d.act).title}</small></h4><p>${d.text}</p></li>`
        : `<li data-id="${d.id}" data-locked>${locked(lockHint(d.act, 'clear'))}</li>`)).join('')}</ul></section>`).join(''),
    };
    $('journal-count').textContent = `${journal.length}/${JOURNAL.length}`;
    this.journal.querySelector('.pages')!.innerHTML = JOURNAL_TABS.map((t) => `<div role="tabpanel" class="${t.id}" id="journal-${t.id}" data-tab="${t.id}" data-testid="journal-${t.id}" aria-labelledby="journal-tab-${t.id}">${pages[t.id]}</div>`).join('');
    this.select(tab);
    this.show(this.journal);
  }
  private select(tab: JournalTab): void {
    this.tab = tab;
    showTab(this.journal, tab);
  }
}
