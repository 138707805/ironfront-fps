// @ts-expect-error node의 형식 정의는 이 저장소에 없다. 파일을 읽는 데만 쓴다.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { freshProgress12, readProgress12, STAGES12 } from '../src/core/campaign12';
import { ENVIRONMENTS, MOONLIT } from '../src/core/environment';
import { isOp, nextOp, opOf, OPS } from '../src/core/special';
import { stageList } from '../src/ui/campaign12';
import { opList, statRows } from '../src/ui/special';

const read = (f: string): string => readFileSync(f, 'utf8');
const html = read('index.html');
const IDS = ['special-op-airstrike-1', 'special-op-airstrike-2', 'special-op-airstrike-3', 'special-op-defense', 'special-op-trench', 'special-op-ct', 'special-op-stealth', 'special-op-tel'];

describe('특수작전 (베타) 목록', () => {
  it('약속한 여덟 작전이 약속한 이름표로 차례대로 있다', () => {
    expect(OPS.map((o) => o.id)).toEqual(IDS);
    const list = opList();
    expect([...list.matchAll(/data-testid="(special-op-[^"]+)"/g)].map((m) => m[1])).toEqual(IDS);
    expect(list).toContain('특수작전 (베타)');
  });
  it('눌러서 시작하는 단추이고, 잠긴 칸이 없다', () => {
    const list = opList();
    expect(list.match(/<button type="button" data-op=/g)).toHaveLength(8);
    expect(list).not.toMatch(/disabled|locked/);
  });
  it('작전마다 제목·때와 곳·할 일·목표가 있고 문구는 짧다', () => {
    for (const o of OPS) for (const text of [o.no, o.title, o.time, o.about, o.goal]) {
      expect(text.length, o.id).toBeGreaterThan(1);
      expect(text.length, o.id).toBeLessThan(42);
    }
  });
  it('공습은 1 → 2 → 3으로 이어지고 다른 작전은 한 판으로 끝난다', () => {
    expect(IDS.map((id) => nextOp(id as (typeof OPS)[number]['id']))).toEqual([IDS[1], IDS[2], null, null, null, null, null, null]);
    expect(OPS.slice(0, 3).map((o) => o.stage)).toEqual([1, 2, 3]);
  });
  it('모르는 이름은 작전이 아니다', () => {
    expect(IDS.every(isOp)).toBe(true);
    for (const v of ['special-op-airstrike-4', 'airstrike-1', '', null, 3]) expect(isOp(v)).toBe(false);
    expect(opOf('special-op-tel').title).toBe('이동식 발사대');
  });
});

describe('캠페인은 그대로다', () => {
  it('막 고르기 목록은 여전히 열두 칸이고 특수작전이 섞이지 않는다', () => {
    const list = stageList(freshProgress12(), true);
    expect(STAGES12).toHaveLength(12);
    expect(list).not.toContain('special-op');
    for (const s of STAGES12) expect(list).toContain(`beta-chapter-${s.id}`);
  });
  it('진행 저장에 특수작전의 자리가 없다', () => {
    expect(JSON.stringify(freshProgress12())).not.toContain('special');
    expect(readProgress12(JSON.stringify({ ...freshProgress12(), special: 1 }))).toEqual(freshProgress12());
  });
});

describe('결과 카드', () => {
  it('아는 값만 표에 적고 표적은 전체 수와 함께 적는다', () => {
    const rows = statRows({ destroyed: 2, total: 3, sec: 65, alarm: true, zzz: 9 });
    expect(rows).toContain('<dt>표적 격파</dt><dd>2/3</dd>');
    expect(rows).toContain('<dd>1분 05초</dd>');
    expect(rows).toContain('<dt>발각</dt><dd>있음</dd>');
    expect(rows).not.toContain('zzz');
    expect(rows.match(/<div>/g)).toHaveLength(3);
  });
  it('화면에 카드와 세 단추, 특수작전 HUD가 있다', () => {
    for (const id of ['special-result', 'special-retry', 'special-next', 'special-quit', 'special-hud', 't-special-fire', 't-special-zoom', 't-special-a', 't-special-b']) expect(html, id).toContain(`id="${id}"`);
  });
});

describe('공수 강하: 하늘에서 본 강', () => {
  const light = ([r, g, b]: readonly number[]): number => 0.2126 * r! + 0.7152 * g! + 0.0722 * b!;
  it('달밤의 물은 땅을 밝힌 만큼 밝아 검은 띠로 보이지 않는다', () => {
    const [night, moon] = [ENVIRONMENTS.night.air, MOONLIT.air];
    expect(light(moon.waterDeep) / light(night.waterDeep)).toBeGreaterThan(2.5);
    expect(light(moon.waterSky) / light(night.waterSky)).toBeGreaterThan(2.5);
    // 강은 여전히 밤의 푸른 물이다
    expect(moon.waterDeep[2]).toBeGreaterThan(moon.waterDeep[1]);
    expect(light(moon.waterDeep)).toBeLessThan(0.25);
  });
  it('다른 밤 맵의 물빛은 바뀌지 않았다', () => {
    expect(ENVIRONMENTS.night.air.waterDeep).toEqual([0.02, 0.06, 0.1]);
    expect(ENVIRONMENTS.night.air.waterSky).toEqual([0.05, 0.08, 0.19]);
  });
});
