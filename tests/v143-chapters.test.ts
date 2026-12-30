// @ts-expect-error node의 형식 정의는 이 저장소에 없다. 파일을 읽는 데만 쓴다.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { LastLight } from '../src/campaign12';
import { canBrief12, freshProgress12, isUnlocked12, markCleared12, readProgress12, STAGES12, type Progress12, type Stage12No } from '../src/core/campaign12';
import { stageList } from '../src/ui/campaign12';

const read = (f: string): string => readFileSync(f, 'utf8');
const html = read('index.html');
const css = read('src/style.css');
const ALL = STAGES12.map((s) => s.id);
const done = (n: number): Progress12 => ALL.slice(0, n).reduce((p, s) => markCleared12(p, s, { sec: 60 }), freshProgress12());
const items = (s: string): string[] => s.split('</li>').filter(Boolean);

/** 화면 없이 진행만 가진 캠페인. brief는 게임에 어느 막을 펴라고 했는지만 남긴다. */
function campaign(progress = freshProgress12()) {
  const opened: number[] = [];
  const saved: string[] = [];
  let titles = 0;
  const l = Object.create(LastLight.prototype) as LastLight;
  Object.assign(l, { progress, beta: false, ui: { title: () => titles++ }, game: { openStage: (n: number) => opened.push(n) }, warm: () => undefined, save: (s: string) => saved.push(s) });
  return { l, opened, saved, titles: () => titles };
}

describe('베타 챕터 선택기: 여는 규칙', () => {
  it('꺼져 있으면 첫 막만 브리핑을 연다', () => {
    const { l, opened } = campaign();
    expect(ALL.map((n) => l.brief(n))).toEqual(ALL.map((n) => n === 0));
    expect(opened).toEqual([0]);
  });
  it('켜면 열두 막 모두 브리핑을 연다', () => {
    const { l, opened } = campaign();
    l.openAll(true);
    expect(ALL.every((n) => l.brief(n))).toBe(true);
    expect(opened).toEqual(ALL);
  });
  it('끄면 원래 잠금으로 돌아간다', () => {
    const { l } = campaign();
    l.openAll(true);
    l.openAll(false);
    expect(l.brief(7)).toBe(false);
    expect(l.brief(0)).toBe(true);
  });
  it('상태는 켜졌는지와 누를 수 있는 막을 함께 말한다', () => {
    const { l } = campaign(done(2));
    expect(l.betaState()).toEqual({ open: false, unlocked: [0, 1, 2] });
    l.openAll(true);
    expect(l.betaState()).toEqual({ open: true, unlocked: ALL });
  });
  it('켜고 끌 때마다 시트를 다시 그린다', () => {
    const c = campaign();
    c.l.openAll(true);
    c.l.openAll(false);
    expect(c.titles()).toBe(2);
  });
  it('없는 막은 켜도 열리지 않는다', () => {
    const { l, opened } = campaign();
    l.openAll(true);
    for (const n of [-1, 12, 1.5, NaN]) expect(l.brief(n)).toBe(false);
    expect(opened).toEqual([]);
  });
  it('기본은 꺼짐이고 저장을 건드리지 않는다', () => {
    const { l, saved } = campaign();
    expect(l.beta).toBe(false);
    l.openAll(true);
    l.brief(9);
    expect(saved).toEqual([]);
    expect(JSON.stringify(l.progress)).toBe(JSON.stringify(freshProgress12()));
  });
});

describe('순차 진행은 그대로다', () => {
  it('canBrief12의 기본값은 예전 규칙이다', () => {
    for (const p of [freshProgress12(), done(3), done(11), done(12)]) for (const n of ALL) expect(canBrief12(p, n)).toBe(isUnlocked12(p, n));
  });
  it('isUnlocked12는 앞의 막을 끝내야 다음 막을 연다', () => {
    for (let n = 0; n < 12; n++) expect(ALL.filter((s) => isUnlocked12(done(n), s))).toEqual(ALL.slice(0, n + 1));
  });
  it('저장 글에는 베타의 흔적이 없고 그대로 다시 읽힌다', () => {
    const p = done(4);
    const raw = JSON.stringify(p);
    expect(raw).not.toMatch(/beta/);
    expect(readProgress12(raw)).toEqual(p);
  });
  it('베타로 연 막을 끝내도 기존 기록 규칙을 쓴다: 앞의 막은 끝난 것으로 치지 않는다', () => {
    const p = markCleared12(freshProgress12(), 7 as Stage12No, { sec: 80 });
    expect(p.cleared).toEqual([7]);
    expect(isUnlocked12(p, 6)).toBe(false);
  });
});

describe('막 고르기 시트', () => {
  it('꺼져 있으면 잠긴 막은 누를 수 없고 잠긴 까닭을 적는다', () => {
    const li = items(stageList(freshProgress12()));
    expect(li).toHaveLength(12);
    expect(li.filter((s) => s.includes(' disabled'))).toHaveLength(11);
    expect(li[7]).toContain('잠김');
    expect(li[7]).toContain(STAGES12[7]!.lock);
    expect(li.join('')).not.toMatch(/beta/);
  });
  it('켜면 열두 칸 모두 누를 수 있다', () => {
    const list = stageList(freshProgress12(), true);
    expect(list).not.toContain('disabled');
    expect(list).not.toContain('잠김');
  });
  it.each(ALL)('켜면 %i번 칸에 번호, 제목, 시간과 장소, 한 줄 설명이 있다', (n) => {
    const s = STAGES12[n]!;
    const li = items(stageList(freshProgress12(), true))[n]!;
    for (const part of [s.no, s.title, s.time, s.place, s.blurb, `data-testid="beta-chapter-${n}"`, `data-testid="campaign-stage-${n}"`]) expect(li).toContain(part);
  });
  it('잠겨 있던 막에만 「베타 · 바로 출격」을 붙인다', () => {
    const li = items(stageList(done(2), true));
    expect(li.map((s) => s.includes('베타 · 바로 출격'))).toEqual(ALL.map((n) => n > 2));
    expect(li[0]).toContain('완료');
    expect(li[2]).toContain('이어 하기');
  });
  it('켰다 꺼도 원래 목록과 한 글자도 다르지 않다', () => {
    const p = done(3);
    const before = stageList(p);
    stageList(p, true);
    expect(stageList(p, false)).toBe(before);
  });
});

describe('토글 단추', () => {
  const sheet = html.slice(html.indexOf('id="campaign-select"'), html.indexOf('</dialog>', html.indexOf('id="campaign-select"')));
  it('막 고르기 시트의 머리에 하나, 꺼진 채로 있다', () => {
    expect(html.split('data-testid="beta-chapters-toggle"')).toHaveLength(2);
    const btn = sheet.match(/<button[^>]*id="beta-chapters"[^>]*>/)![0];
    expect(btn).toContain('aria-pressed="false"');
    expect(sheet).toContain('베타 테스트 · 모든 막 열기');
    expect(sheet.indexOf('beta-chapters')).toBeLessThan(sheet.indexOf('</header>'));
  });
  it('손가락으로 누를 만큼 크다', () => {
    expect(css).toMatch(/\n#beta-chapters \{[^}]*min-height: 44px/);
  });
});
