import { describe, expect, it } from 'vitest';
import { ACTS, objectives } from '../src/core/campaign';
import { CAMPAIGN, DAWN, NOVA, SQUADS } from '../src/story';
import { briefMap } from '../src/ui/briefmap';
import { coast } from './coast';
import { layout } from './helpers';

const map = (no: 1 | 2 | 3): string => briefMap(no === 2 ? layout : coast, no);
const count = (s: string, re: RegExp): number => (s.match(re) ?? []).length;

describe('브리핑 카드의 글', () => {
  it('작전명, 막 제목, 코드네임, 시각, 장소가 모두 있다', () => {
    expect(CAMPAIGN.name).toBe('최후의 불빛');
    expect(CAMPAIGN.code).toBe('OPERATION LAST LIGHT');
    for (const a of ACTS) for (const v of [a.title, a.code, a.time, a.place, a.story, a.stakes, a.now, a.order, a.forces.ally, a.forces.enemy]) expect(v.trim(), a.id).toBeTruthy();
    expect(new Set(ACTS.map((a) => a.code)).size).toBe(3);
  });
  it('막은 해안, 시가전, 해안 순서로 이어진다', () => {
    expect(ACTS.map((a) => a.mode)).toEqual(['landing', 'city', 'landing']);
    expect(ACTS.map((a) => a.no)).toEqual([1, 2, 3]);
  });
  it('분대원 여섯이 막마다 한 줄씩 말한다', () => {
    for (const a of ACTS) expect(a.squad.map(([by]) => by).sort()).toEqual(SQUADS.ally.map((m) => m.callsign).sort());
  });
  it('디브리프는 2~3줄이고 다음 이야기를 예고한다', () => {
    const known = [NOVA, ...SQUADS.ally].map((m) => m.callsign);
    for (const { debrief: d } of ACTS) {
      expect(d.lines.length).toBeGreaterThanOrEqual(2);
      expect(d.lines.length).toBeLessThanOrEqual(3);
      expect(d.lines.every(([by, t]) => known.includes(by) && t)).toBe(true);
      expect(d.next).toBeTruthy();
    }
    expect(CAMPAIGN.finale.next.title && CAMPAIGN.finale.next.text && CAMPAIGN.finale.review).toBeTruthy();
  });
  it('상륙정 안의 무전은 세 줄이고, 해변을 놓치면 무엇을 잃는지 말한다', () => {
    expect(DAWN.opening).toHaveLength(3);
    expect(DAWN.opening.some(([, t]) => t.includes('해변을 놓치면'))).toBe(true);
    expect(ACTS[0]!.stakes).toContain('해변을 놓치면');
  });
});

describe('전술 지도', () => {
  it.each([1, 2, 3] as const)('제%i막: 거점 셋, 화살표, 적 표식, 나침반이 있다', (no) => {
    const svg = map(no);
    for (const id of 'ABC') expect(svg).toContain(`>${id}</text>`);
    expect(count(svg, /class="route"/g)).toBeGreaterThanOrEqual(1);
    expect(count(svg, /class="foe"/g)).toBeGreaterThanOrEqual(3);
    expect(svg).toContain('class="compass"');
    expect(svg).toContain(`aria-label="제${no}막 전술 지도"`);
  });
  it('이번 막의 목표 거점에만 동그라미를 친다', () => {
    expect([1, 2, 3].map((no) => count(map(no as 1 | 2 | 3), /class="goal on"/g))).toEqual([2, 1, 1]);
  });
  it('중계기는 2막에만, 토치카는 1막에만 그린다', () => {
    expect([1, 2, 3].map((no) => count(map(no as 1 | 2 | 3), /class="relay"/g))).toEqual([0, 3, 0]);
    expect([1, 2, 3].map((no) => count(map(no as 1 | 2 | 3), /class="gun"/g))).toEqual([3, 0, 0]);
  });
  it('외부 그림을 부르지 않고 깨진 숫자가 없다', () => {
    for (const no of [1, 2, 3] as const) expect(map(no)).not.toMatch(/https?:|<image|NaN|undefined/);
  });
  it('체크리스트의 이름이 막마다 겹치지 않는다', () => {
    for (const a of ACTS) {
      const names = objectives(a.no, null).map((o) => o.label);
      expect(new Set(names).size).toBe(names.length);
    }
  });
});
