import { describe, expect, it } from 'vitest';
import { ACTS, clearAct, freshProgress, hearScene, JOURNAL, lockHint, SCENES, unlockAll } from '../src/core/campaign';
import { DIARIES, LOGS, NOVA, SQUADS } from '../src/story';

describe('일지 해금', () => {
  it('처음에는 모두 잠겨 있다', () => {
    expect(freshProgress().journal).toEqual([]);
    expect(JOURNAL).toHaveLength(LOGS.length + DIARIES.length);
  });
  it('장면에 묶인 일지는 그 장면을 들을 때 한 번 열린다', () => {
    const p = freshProgress();
    const log = LOGS.find((l) => l.on !== 'clear')!;
    expect(hearScene(p, log.on)).toContain(log.id);
    expect(hearScene(p, log.on)).toEqual([]);
    expect(p.scenes).toEqual([log.on]);
  });
  it('막을 끝내면 그 막의 일지만 모두 열린다', () => {
    const p = freshProgress();
    const opened = clearAct(p, 1);
    expect(opened.sort()).toEqual(JOURNAL.filter((j) => j.act === 1).map((j) => j.id).sort());
    expect(p.journal.every((id) => JOURNAL.find((j) => j.id === id)!.act === 1)).toBe(true);
  });
  it('세 막을 끝내면 빠짐없이 열린다', () => {
    const p = freshProgress();
    for (const a of ACTS) clearAct(p, a.no);
    expect(p.journal).toHaveLength(JOURNAL.length);
  });
  it('검증용 전체 해금은 장면까지 채우고 두 번째에는 새로 열 것이 없다', () => {
    const p = freshProgress();
    expect(unlockAll(p)).toHaveLength(JOURNAL.length);
    expect(p.scenes).toHaveLength(SCENES.length);
    expect(unlockAll(p)).toEqual([]);
  });
  it('잠긴 글에는 해금 조건이 적힌다', () => {
    for (const j of JOURNAL) expect(lockHint(j.act, j.on)).toMatch(new RegExp(`^제${j.act}막.*열림$`));
  });
});

describe('일지 글', () => {
  it('id가 겹치지 않고 장면 id를 바르게 가리킨다', () => {
    expect(new Set(JOURNAL.map((j) => j.id)).size).toBe(JOURNAL.length);
    for (const l of LOGS) if (l.on !== 'clear') expect(SCENES.find((s) => s.id === l.on)?.act, l.id).toBe(l.act);
  });
  it('분대원 여섯과 노바가 막마다 한 편씩 썼다', () => {
    const who = [NOVA, ...SQUADS.ally].map((m) => m.callsign);
    for (const by of who) expect(DIARIES.filter((d) => d.by === by).map((d) => d.act), by).toEqual([1, 2, 3]);
    expect(DIARIES.length).toBeGreaterThanOrEqual(12);
  });
  it('막마다 작전 일지가 있고 상륙작전의 기록이 가장 많다', () => {
    const n = ACTS.map((a) => LOGS.filter((l) => l.act === a.no).length);
    expect(Math.min(...n)).toBeGreaterThanOrEqual(1);
    expect(Math.max(...n)).toBe(n[0]);
  });
  it('빈 글이 없고 같은 글이 두 번 나오지 않는다', () => {
    const all = [...LOGS.flatMap((l) => [l.title, ...l.text]), ...DIARIES.map((d) => d.text)];
    expect(all.every((t) => t.trim().length > 3)).toBe(true);
    expect(new Set(all).size).toBe(all.length);
  });
});
