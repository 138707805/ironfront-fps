// @ts-expect-error node의 형식 정의는 이 저장소에 없다. 파일을 읽는 데만 쓴다.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { freshProgress12, readProgress12, STAGES12 } from '../src/core/campaign12';
import { CARRIER_OP } from '../src/core/modern';
import { isOp, OPS } from '../src/core/special';
import { CAMPAIGN_TABS, stageList } from '../src/ui/campaign12';
import { modernOpList, modernStats, WHY } from '../src/ui/modernop';
import { opList } from '../src/ui/special';
import { showTab, wireTabs } from '../src/ui/tabs';

const read = (f: string): string => readFileSync(f, 'utf8');
const html = read('index.html');
const css = read('src/style.css');
const sheet = html.slice(html.indexOf('<dialog id="campaign-select"'), html.indexOf('</dialog>', html.indexOf('<dialog id="campaign-select"')));
const ids = (s: string): string[] => [...s.matchAll(/data-testid="([^"]+)"/g)].map((m) => m[1]!);
const EIGHT = ['special-op-airstrike-1', 'special-op-airstrike-2', 'special-op-airstrike-3', 'special-op-defense', 'special-op-trench', 'special-op-ct', 'special-op-stealth', 'special-op-tel'];

/** 탭 단추와 패널 넷만 있는 가짜 시트 */
class El {
  attrs: Record<string, string> = {};
  tabIndex = 0;
  hidden = false;
  focused = 0;
  private readonly on: Record<string, ((e: { code?: string }) => void)[]> = {};
  constructor(readonly dataset: { tab: string }) {}
  setAttribute(k: string, v: string): void {
    this.attrs[k] = v;
  }
  addEventListener(t: string, f: (e: { code?: string }) => void): void {
    (this.on[t] ??= []).push(f);
  }
  fire(t: string, e: { code?: string } = {}): void {
    for (const f of this.on[t] ?? []) f(e);
  }
  focus(): void {
    this.focused++;
  }
}
function fake() {
  const tabs = CAMPAIGN_TABS.map((tab) => new El({ tab }));
  const panels = CAMPAIGN_TABS.map((tab) => new El({ tab }));
  const pages = { scrollTop: 300 };
  const root = { querySelectorAll: (q: string) => (q === '[role="tab"]' ? tabs : panels), querySelector: () => pages } as unknown as HTMLElement;
  return { tabs, panels, pages, root };
}

describe('탭 막대', () => {
  it('시트 안에 탭 둘이 약속한 이름표와 문구로 있다', () => {
    expect(sheet).toContain('role="tablist" data-testid="campaign-tabs"');
    expect(sheet).toMatch(/data-testid="campaign-tab-classic"[^>]*role="tab"[^>]*>클래식 캠페인 \(12막\)</);
    expect(sheet).toMatch(/data-testid="campaign-tab-modern"[^>]*role="tab"[^>]*>현대전 아크 \(특수작전·항모\)</);
  });
  it('처음에는 클래식이 골라져 있고 현대전 패널은 숨어 있다', () => {
    expect(sheet).toMatch(/campaign-tab-classic"[^>]*aria-selected="true"/);
    expect(sheet).toMatch(/campaign-tab-modern"[^>]*aria-selected="false"/);
    expect(sheet).toMatch(/<section id="campaign-panel-modern"[^>]* hidden>/);
    expect(sheet).not.toMatch(/<section id="campaign-panel-classic"[^>]* hidden>/);
    expect(CAMPAIGN_TABS[0]).toBe('classic');
  });
  it('탭과 패널이 서로를 가리킨다', () => {
    for (const t of CAMPAIGN_TABS) {
      expect(sheet).toMatch(new RegExp(`id="campaign-tab-${t}"[^>]*aria-controls="campaign-panel-${t}"`));
      expect(sheet).toMatch(new RegExp(`id="campaign-panel-${t}"[^>]*role="tabpanel"[^>]*aria-labelledby="campaign-tab-${t}"`));
    }
  });
  it('이름표는 문서에 하나씩만 있다', () => {
    for (const id of ['campaign-tabs', 'campaign-tab-classic', 'campaign-tab-modern', 'campaign-panel-classic', 'campaign-panel-modern']) expect(ids(html).filter((x) => x === id), id).toHaveLength(1);
  });
  it('베타 토글은 머리글 안에 그대로 있고 탭 막대는 머리글 밖이다', () => {
    const head = sheet.slice(0, sheet.indexOf('</header>'));
    expect(head).toContain('beta-chapters-toggle');
    expect(head).not.toContain('campaign-tabs');
  });
  it('탭은 44px 이상이고 시트는 머리글·탭·목록·단추의 네 줄이다', () => {
    expect(css).toMatch(/\n\.tabs button \{[^}]*min-height: 4[4-9]px/);
    expect(css).toContain('#campaign-select[open] {\n  grid-template-rows: auto auto minmax(0, 1fr) auto;');
  });
});

describe('탭 전환', () => {
  it('고른 쪽만 보이고 나머지는 숨는다', () => {
    const { root, tabs, panels } = fake();
    showTab(root, 'modern');
    expect(panels.map((p) => p.hidden)).toEqual([true, false]);
    expect(tabs.map((t) => t.attrs['aria-selected'])).toEqual(['false', 'true']);
    showTab(root, 'classic');
    expect(panels.map((p) => p.hidden)).toEqual([false, true]);
  });
  it('고른 탭만 Tab 키로 들르고 목록은 맨 위로 돌아간다', () => {
    const { root, tabs, pages } = fake();
    showTab(root, 'modern');
    expect(tabs.map((t) => t.tabIndex)).toEqual([-1, 0]);
    expect(pages.scrollTop).toBe(0);
  });
  it('누르거나 좌우 화살표로 옮긴다', () => {
    const { root, tabs } = fake();
    const got: string[] = [];
    wireTabs(root, (t) => got.push(t));
    tabs[1]!.fire('click');
    tabs[1]!.fire('keydown', { code: 'ArrowLeft' });
    tabs[0]!.fire('keydown', { code: 'ArrowLeft' });
    tabs[0]!.fire('keydown', { code: 'KeyQ' });
    expect(got).toEqual(['modern', 'classic', 'modern']);
    expect(tabs[0]!.focused).toBe(1);
  });
});

describe('패널의 내용', () => {
  const list = modernOpList();
  it('클래식은 열두 막 그대로다', () => {
    const l = stageList(freshProgress12(), true);
    expect(l.match(/<button /g)).toHaveLength(12);
    expect(STAGES12).toHaveLength(12);
    expect(l).not.toContain('special-op');
  });
  it('현대전은 맨 위의 항모 출격과 특수작전 여덟, 모두 아홉이다', () => {
    const got = ids(list).filter((x) => x.startsWith('special-op-'));
    expect(got).toEqual([CARRIER_OP, ...EIGHT]);
    expect(list.match(/<button /g)).toHaveLength(9);
  });
  it('항모 출격 칸은 약속한 속성을 달고 있다', () => {
    expect(CARRIER_OP).toBe('special-op-carrier');
    expect(list).toContain('data-op="special-op-carrier" data-status="beta" data-testid="special-op-carrier"');
    expect(list).toContain('현대전 · 항모 출격');
    expect(list).not.toMatch(/disabled|locked/);
  });
  it('특수작전 목록은 그대로 뒤에 붙는다', () => {
    expect(list.endsWith(opList())).toBe(true);
    expect(list).toContain('data-testid="special-ops"');
    expect(list).toContain('특수작전 (베타)');
  });
  it('opList와 OPS는 여전히 여덟이고 항모 출격은 끼지 않는다', () => {
    expect(OPS.map((o) => o.id)).toEqual(EIGHT);
    expect(ids(opList()).filter((x) => x.startsWith('special-op-'))).toEqual(EIGHT);
    expect(isOp(CARRIER_OP)).toBe(false);
  });
  it('저장 형식에 현대전의 자리가 없다', () => {
    expect(JSON.stringify(freshProgress12())).not.toMatch(/modern|carrier/);
    expect(readProgress12(JSON.stringify({ ...freshProgress12(), modern: 1 }))).toEqual(freshProgress12());
  });
});

describe('결과 카드', () => {
  const r = { kills: 5, gunKills: 2, missileHits: 3, missilesFired: 4, accuracy: 0.256, deceived: 2, evaded: 1, hitCount: 3, hull: 61, fuelLeft: 24, sec: 245 };
  const rows = modernStats(r);
  it('격추·미사일 명중·플레어 기만·피격·소요 시간을 적는다', () => {
    for (const s of ['<dt>격추</dt><dd>5기</dd>', '<dt>미사일 명중</dt><dd>3/4</dd>', '<dt>플레어 기만</dt><dd>2회</dd>', '<dt>피격</dt><dd>3회</dd>', '<dt>소요 시간</dt><dd>4분 05초</dd>', '<dd>26%</dd>']) expect(rows).toContain(s);
  });
  it('빈칸과 숫자 아닌 값이 없다', () => {
    expect(rows).not.toMatch(/undefined|NaN/);
  });
  it('진 까닭마다 다음에 할 일을 적는다', () => {
    for (const w of ['hull', 'fuel', 'time'] as const) expect(WHY[w].split('. ')).toHaveLength(2);
  });
  it('다시 하기와 타이틀로 단추가 있다', () => {
    const card = html.slice(html.indexOf('<dialog id="modern-result"'));
    expect(card).toMatch(/data-testid="modern-quit"[^>]*>타이틀로</);
    expect(card).toMatch(/data-testid="modern-retry"[^>]*>다시 하기</);
  });
});
