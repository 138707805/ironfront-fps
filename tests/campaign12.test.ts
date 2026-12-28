import { describe, expect, it } from 'vitest';
import { ARMOR_TOTAL, WAVES } from '../src/core/antitank';
import { freshProgress10, markCleared10, readProgress10, record10, STAGES10, stageScore10, type Progress10, type Stage10No } from '../src/core/campaign10';
import {
  continueLabel12, cues12, ENTRY12, FIELDS12, Flow12, freshProgress12, fromProgress10, isDone12, isFresh12, isGround, isStage12, isUnlocked12, markCleared12, PAR12, readProgress12,
  record12, recordRows12, settle12, STAGES12, stageName12, stageScore12, stageStatus12, total12, totalSec12, type GroundNo, type Phase12, type Progress12, type Stage12No,
} from '../src/core/campaign12';
import { freshProgress6, markCleared, type StageNo } from '../src/core/campaign6';
import { CQB_TOTAL, SECTORS } from '../src/core/cqb';
import { Dialogue } from '../src/core/dialogue';
import { CAMPAIGN, CAMPAIGN10, CAMPAIGN12, CAMPAIGN6, NOVA, SQUADS, TIDE, type Line, type Scene } from '../src/story';

const ALL = STAGES12.map((s) => s.id);
/** 옛 열 막에 있을 법한 기록 */
const OLD: Record<Stage10No, Record<string, number>> = {
  0: { fired: 6, hits: 6, bunkers: 3, sec: 48 },
  1: { points: 2, kills: 14, deaths: 1, sec: 170 },
  2: { kills: 15, total: 15, accuracy: 0.31, streak: 6, sec: 96 },
  3: { barricades: 4, barricadeAll: 4, enemies: 9, enemyAll: 9, gate: 1, shots: 24, hits: 18, hp: 74, mates: 2, sec: 118 },
  4: { jammers: 3, point: 1, kills: 17, deaths: 2, sec: 265 },
  5: { downed: 22, landed: 6, total: 28, line: 81, accuracy: 0.34, sec: 130 },
  6: { kills: 24, total: 24, formation: 62, accuracy: 0.21, sec: 95 },
  7: { error: 5.4, inside: 1, kills: 5, deaths: 0, sec: 110 },
  8: { kills: 7, total: 8, hp: 66, allies: 3, accuracy: 0.24, sec: 88 },
  9: { uplink: 1, kills: 12, deaths: 0, sec: 180 },
};
const NEW: Record<GroundNo, Record<string, number>> = {
  9: { sectors: 4, kills: 22, accuracy: 0.42, smokes: 3, crossed: 1, retries: 1, sec: 310 },
  10: { kills: 6, total: 6, side: 4, rear: 3, bounced: 1, fired: 9, hp: 58, sec: 190 },
};
const RUN = ALL.map((s) => (isGround(s) ? NEW[s] : OLD[STAGES12[s]!.old!]));
const upTo = (n: number): Progress12 => ALL.slice(0, n).reduce((p, s) => markCleared12(p, s, RUN[s]), freshProgress12());
const store = (p: Progress12): Progress12 => readProgress12(JSON.stringify(p));
/** 열 막 저장: 앞에서부터 n막을 끝낸 상태 */
const ten = (n: number): Progress10 => STAGES10.slice(0, n).reduce((p, s) => markCleared10(p, s.id, OLD[s.id]), freshProgress10());
const old = (n: number): string => JSON.stringify(ten(n));
const six = (n: number): string => JSON.stringify(([0, 1, 2, 3, 4, 5] as StageNo[]).slice(0, n).reduce((p, s) => markCleared(p, s, OLD[(s === 5 ? 9 : s) as Stage10No]), freshProgress6()));

describe('열두 막의 정의', () => {
  it('서막부터 제11막까지 정해진 순서다', () => {
    expect(STAGES12.map((s) => s.key)).toEqual(['naval', 'assault', 'aa', 'tank', 'city', 'anti_airdrop', 'bomber_gunner', 'paratrooper_drop', 'dogfight', 'cqb', 'antitank', 'cliff']);
    expect(STAGES12.map((s) => s.no)).toEqual(['서막', ...Array.from({ length: 11 }, (_, i) => `제${i + 1}막`)]);
    expect(STAGES12.map((s) => s.title).slice(8)).toEqual(['하늘의 결투', '벙커 소탕', '장갑 저지', '마지막 신호']);
  });
  it('기존 열 막은 제목·코드·장소·시각을 그대로 쓴다', () => {
    expect(STAGES12.map((s) => s.old)).toEqual([0, 1, 2, 3, 4, 5, 6, 7, 8, null, null, 9]);
    for (const s of STAGES12) if (s.old !== null) expect(s).toMatchObject({ key: STAGES10[s.old]!.key, title: STAGES10[s.old]!.title, code: STAGES10[s.old]!.code, place: STAGES10[s.old]!.place, time: STAGES10[s.old]!.time });
  });
  it('작전 일지는 1·4·11막에서 열리고, 새 두 막은 일지를 건드리지 않는다', () => {
    expect(STAGES12.flatMap((s) => (s.act ? [[s.id, s.act]] : []))).toEqual([[1, 1], [4, 2], [11, 3]]);
  });
  it('시각은 뒤로 갈수록 늦고, 코드네임은 겹치지 않는다', () => {
    const at = STAGES12.map((s) => {
      const [, day, h, m] = s.time.match(/^(.*) (\d\d):(\d\d)$/)!;
      return ['첫날', '둘째 날', '셋째 날'].indexOf(day!) * 1440 + Number(h) * 60 + Number(m);
    });
    expect(at.every((t, i) => !i || t > at[i - 1]!)).toBe(true);
    expect(new Set(STAGES12.map((s) => s.code)).size).toBe(12);
  });
  it('막 번호가 아닌 값을 걸러내고, 여는 조건은 바로 앞 막이다', () => {
    expect([0, 11, 12, -1, 2.5, '3', null, NaN].map(isStage12)).toEqual([true, true, false, false, false, false, false, false]);
    expect(ALL.filter(isGround)).toEqual([9, 10]);
    expect(STAGES12.map((s) => s.lock)).toEqual(['', ...STAGES12.slice(0, 11).map((s) => `${s.no}을 끝내면 열림`)]);
    expect(stageName12(9)).toBe('제9막 벙커 소탕');
  });
});

describe('단계의 전이', () => {
  it('서막에서 엔딩까지 한 줄로 이어진다', () => {
    const f = new Flow12();
    const path: Phase12[] = [
      'naval', 'assault', 'aa', 'card', 'tank-intro', 'tank', 'card', 'city', 'card', 'anti_airdrop', 'card', 'bomber_gunner', 'card', 'paratrooper_drop', 'card', 'dogfight', 'card',
      'cqb', 'card', 'antitank', 'card', 'cliff', 'ending',
    ];
    expect(path.map((p) => (expect(f.go(p), p).toBe(true), f.stage))).toEqual([0, 1, 2, 2, 3, 3, 3, 4, 4, 5, 5, 6, 6, 7, 7, 8, 8, 9, 9, 10, 10, 11, 11]);
  });
  it('제8막 카드 다음은 절벽이 아니라 벙커다', () => {
    const f = new Flow12();
    f.go('dogfight');
    f.go('card');
    expect([f.after, f.go('cliff'), f.go('antitank'), f.go('cqb')]).toEqual([9, false, false, true]);
  });
  it('어느 막에서든 바로 시작할 수 있고, 실패하면 그 막만 다시 할 수 있다', () => {
    for (const s of ALL) {
      const f = new Flow12();
      expect([f.go(ENTRY12[s]!), f.stage, f.active]).toEqual([true, s, true]);
      if (s === 3) f.go('tank');
      expect(f.go('failed'), String(s)).toBe(s > 0);
      if (!s) continue;
      for (const o of STAGES12) if (o.id !== s) expect(f.go(o.key)).toBe(false);
      expect([f.go(STAGES12[s]!.key), f.stage]).toEqual([true, s]);
    }
  });
  it('엔딩에서는 서막으로만 돌아가고, reset은 어디서든 나간다', () => {
    const f = new Flow12();
    f.go('cliff');
    f.go('ending');
    f.elapsed = 9;
    expect([f.go('cliff'), f.go('naval'), f.stage, f.elapsed]).toEqual([false, true, 0, 0]);
    f.reset();
    expect(f.active).toBe(false);
  });
});

describe('해금과 이어하기', () => {
  it('막을 끝낼 때마다 다음 막이 하나씩 열리고 라벨이 따라온다', () => {
    expect([isFresh12(freshProgress12()), continueLabel12(freshProgress12()), freshProgress12().records.length]).toEqual([true, '서막부터', 12]);
    for (let n = 1; n < 12; n++) {
      const p = upTo(n);
      expect(ALL.filter((s) => isUnlocked12(p, s))).toEqual(ALL.slice(0, n + 1));
      expect(continueLabel12(p)).toBe(`이어 하기 · ${stageName12(n as Stage12No)}`);
    }
    expect(continueLabel12(upTo(9))).toBe('이어 하기 · 제9막 벙커 소탕');
  });
  it('모두 끝내면 처음부터 다시 할 수 있고, 다시 해도 기록만 바뀐다', () => {
    const p = upTo(12);
    expect([isDone12(p), p.next, continueLabel12(p)]).toEqual([true, 0, '완료 — 다시 하기']);
    markCleared12(p, 9, RUN[9]);
    expect([p.next, p.cleared.length]).toEqual([10, 12]);
  });
  it('앞 막을 다시 해도 갈 곳은 되돌아가지 않는다', () => {
    const p = markCleared12(upTo(10), 2, { kills: 15, sec: 80 });
    expect([p.next, p.cleared.length, p.records[2]!.sec]).toEqual([10, 10, 80]);
  });
  it('시트의 상태: 완료, 이어 하기, 잠김', () => {
    expect(ALL.map((s) => stageStatus12(upTo(9), s))).toEqual([...Array(9).fill('cleared'), 'next', 'locked', 'locked']);
    expect(new Set(ALL.map((s) => stageStatus12(upTo(12), s)))).toEqual(new Set(['cleared']));
  });
});

describe('저장', () => {
  it('저장했다 읽으면 그대로고, 끝낸 순간의 저장만으로 다음 막에서 이어진다', () => {
    for (const n of [0, 1, 5, 9, 10, 11, 12]) expect(store(upTo(n))).toEqual(upTo(n));
    const p = store(markCleared12(upTo(9), 9, RUN[9]));
    expect([p.next, p.records[9]!.kills]).toEqual([10, 22]);
  });
  it('망가진 저장은 처음 상태가 되고, 옛 저장으로 덮이지 않는다', () => {
    for (const bad of ['', '{', 'null', '7', '"x"', '[]']) expect(readProgress12(bad, old(5)), bad).toEqual(freshProgress12());
  });
  it('망가진 칸만 기본값으로 되돌린다', () => {
    const p = readProgress12(JSON.stringify({ next: 77, cleared: [0, 1, 'x', 99], records: [{ sec: 'x', hits: 3 }, 5, RUN[2]], best: { score: -4, sec: 90.7 } }));
    expect([p.cleared, p.next, p.records.length, p.best]).toEqual([[0, 1], 2, 12, { score: 0, sec: 90 }]);
    expect(p.records.slice(0, 3)).toEqual([{ fired: 0, hits: 3, bunkers: 0, sec: 0 }, null, null]);
  });
  it('잠긴 막을 가리키면 열린 막으로 옮긴다', () => {
    expect(readProgress12(JSON.stringify({ next: 11, cleared: [0] })).next).toBe(1);
    expect(readProgress12(JSON.stringify({ next: 3, cleared: [0, 1, 2, 3, 4] })).next).toBe(3);
  });
});

describe('열 막 저장 이어받기', () => {
  it('새 저장이 비어 있을 때만 옛 저장을 읽는다', () => {
    expect(readProgress12(null, old(3)).cleared).toEqual([0, 1, 2]);
    expect(readProgress12(JSON.stringify(freshProgress12()), old(3)).cleared).toEqual([]);
    expect(readProgress12(null, null)).toEqual(freshProgress12());
    expect(readProgress12(null, '{깨짐', '{깨짐')).toEqual(freshProgress12());
  });
  it('0~8막은 기록까지 그대로고, 제8막까지 끝냈으면 벙커에서 이어진다', () => {
    const p = fromProgress10(old(9));
    expect([p.cleared, p.next, continueLabel12(p)]).toEqual([[0, 1, 2, 3, 4, 5, 6, 7, 8], 9, '이어 하기 · 제9막 벙커 소탕']);
    expect(p.records.slice(0, 9)).toEqual(ten(9).records.slice(0, 9));
    expect([isUnlocked12(p, 10), isUnlocked12(p, 11)]).toEqual([false, false]);
  });
  it('옛 제9막 완료는 제11막 완료로 옮겨지고, 새 두 막은 비어 있다', () => {
    const p = fromProgress10(old(10));
    expect(p.cleared).toEqual([0, 1, 2, 3, 4, 5, 6, 7, 8, 11]);
    expect(p.records[11]).toEqual(record10(9, OLD[9]));
    expect([p.records[9], p.records[10]]).toEqual([null, null]);
    expect([p.next, isUnlocked12(p, 11), isUnlocked12(p, 10), isDone12(p)]).toEqual([9, true, false, false]);
    expect(p.best).toEqual({ score: 0, sec: 0 });
  });
  it('이어받은 뒤 새 두 막을 채우면 열두 막이 모두 끝난다', () => {
    const p = ([9, 10] as const).reduce((q, s) => markCleared12(q, s, RUN[s]), fromProgress10(old(10)));
    expect([isDone12(p), p.next]).toEqual([true, 0]);
    expect(store(p)).toEqual(p);
  });
  it('열 막 저장도 없으면 여섯 막 저장에서 이어받는다', () => {
    const p = readProgress12(null, null, six(6));
    expect([p.cleared, p.next]).toEqual([[0, 1, 2, 3, 4, 11], 5]);
    expect(p.records[11]).toEqual(record10(9, OLD[9]));
  });
  it('이어받아도 옛 저장은 읽기만 하고, 새 저장은 옛 모양과 섞이지 않는다', () => {
    const raw = old(10);
    const p = readProgress12(null, raw);
    markCleared12(p, 9, RUN[9]);
    expect(readProgress10(raw)).toEqual(ten(10));
    expect(readProgress10(raw).records).toHaveLength(10);
    // 열두 막 저장의 9번(벙커)이 옛 마지막 신호로 읽히지 않는다
    expect(store(p).records[9]).toEqual(record12(9, RUN[9]));
    expect(FIELDS12[9]).not.toContain('uplink');
  });
});

describe('기록과 점수', () => {
  it('막마다 정해진 칸만 남기고, 이상한 값은 0이다', () => {
    for (const s of ALL) expect(Object.keys(record12(s, { ...RUN[s], extra: 1 }))).toEqual([...FIELDS12[s]!]);
    expect(record12(10, { kills: Infinity, side: -2, rear: '3', sec: 12.346 })).toEqual({ kills: 0, total: 0, side: 0, rear: 0, bounced: 0, fired: 0, hp: 0, sec: 12.35 });
  });
  it('기존 열 막의 점수와 기준 시간은 열 막 캠페인과 같다', () => {
    for (const s of STAGES12) if (s.old !== null) expect(stageScore12(s.id, RUN[s.id])).toBe(stageScore10(s.old, OLD[s.old]));
    expect(PAR12).toHaveLength(12);
    expect([PAR12[9], PAR12[10]]).toEqual([420, 300]);
  });
  it('새 막은 잘할수록 점수가 높고 0 아래로는 내려가지 않는다', () => {
    const up = (s: GroundNo, k: string, v: number): number => stageScore12(s, { ...RUN[s], [k]: v }) - stageScore12(s, RUN[s]);
    expect(up(9, 'crossed', 0)).toBe(-200);
    expect(up(9, 'retries', 3)).toBe(-120);
    expect(up(9, 'accuracy', 0.6)).toBeGreaterThan(0);
    expect(up(10, 'rear', 4)).toBe(90);
    expect(up(10, 'bounced', 5)).toBe(-100);
    for (const s of [9, 10] as const) expect(up(s, 'sec', 60)).toBeGreaterThan(0);
    expect([stageScore12(10, { bounced: 99 }), stageScore12(9, null)]).toEqual([0, 0]);
  });
  it('총점은 열두 막의 합이고, 모두 끝냈을 때만 한 시간에서 남은 만큼 더한다', () => {
    const [part, all] = [upTo(11).records, upTo(12).records];
    const sum = (r: typeof all): number => ALL.reduce<number>((n, s) => n + stageScore12(s, r[s]), 0);
    expect(total12(part)).toBe(sum(part));
    expect(total12(all)).toBe(sum(all) + 3600 - totalSec12(all));
  });
  it('최고 기록은 열두 막을 모두 끝냈을 때, 더 나을 때만 바뀐다', () => {
    const p = upTo(11);
    expect([settle12(p).best, p.best]).toEqual([false, { score: 0, sec: 0 }]);
    markCleared12(p, 11, RUN[11]);
    const f = settle12(p);
    expect([f.best, p.best]).toEqual([true, { score: f.score, sec: f.sec }]);
    markCleared12(p, 9, { ...RUN[9], accuracy: 0.1, sec: 900 });
    expect(settle12(p).best).toBe(false);
    expect(p.best).toEqual({ score: f.score, sec: f.sec });
  });
  it('기록 카드 열두 장은 모두 읽을 수 있는 줄이다', () => {
    expect(recordRows12(9, RUN[9]!)).toEqual([['확보 구역', '4/4'], ['처치', '22'], ['명중률', '42%'], ['연막', '3 · 통로 돌파'], ['시간', '5:10']]);
    expect(recordRows12(10, RUN[10]!)).toEqual([['격파', '6/6'], ['측면·후면', '4·3'], ['도탄', '1'], ['체력', '58'], ['시간', '3:10']]);
    expect(recordRows12(11, RUN[11]!)[0]).toEqual(['송신', '완료']);
    expect(recordRows12(9, null)).toEqual([['기록', '없음']]);
    for (const s of ALL) for (const [k, v] of recordRows12(s, RUN[s]!)) expect(`${k}${v}`).not.toMatch(/undefined|NaN/);
  });
});

describe('새로 쓴 글', () => {
  const strings = (v: unknown): string[] => (typeof v === 'string' ? [v] : v && typeof v === 'object' ? Object.values(v).flatMap(strings) : []);
  const names = new Set(['노바', '조종사', NOVA.callsign, ...SQUADS.ally.map((m) => m.callsign), ...SQUADS.enemy.map((m) => m.callsign)]);
  const scenes = CAMPAIGN12.scenes as readonly Scene[];
  it('말하는 사람은 모두 명단에 있고, 한마디는 짧다', () => {
    const lines: Line[] = [
      ...scenes.flatMap((s) => s.lines), ...CAMPAIGN12.stages.slice(8).flatMap((s) => s.after ?? []), ...Object.values(CAMPAIGN12.briefs).flatMap((b) => b.squad),
      ...Object.values(CAMPAIGN12.lines).flat(), ...Object.values(CAMPAIGN12.fails).map((f) => f.text), ...CAMPAIGN12.ending.lines,
    ];
    expect(lines.length).toBeGreaterThan(60);
    for (const [by, text] of lines) {
      expect(names, by).toContain(by);
      expect(text.length, text).toBeLessThanOrEqual(36);
    }
  });
  it('장면 번호는 기존 캠페인들과 겹치지 않고, 급한 장면부터 고른다', () => {
    const ids = [...scenes, ...CAMPAIGN10.scenes, ...CAMPAIGN6.scenes, ...CAMPAIGN.acts.flatMap((a) => a.scenes), ...TIDE.scenes].map((s) => s.id);
    expect(new Set(ids).size).toBe(ids.length);
    const pick = cues12<{ time: number; low: boolean }>({ 'c12-cqb-low': (m) => m.low, 'c12-cqb-start': () => true });
    expect(pick({ time: 1, low: true }, new Dialogue())!.id).toBe('c12-cqb-low');
    expect(pick({ time: 1, low: false }, new Dialogue())!.id).toBe('c12-cqb-start');
  });
  it('실존 전쟁·무기·기종·작전 이름과 군·직장·위성 문구가 없다', () => {
    const banned = /콜 ?오브|노르망디|오마하|셔먼|타이거|티거|판터|판처|바주카|재블린|제이벨린|RPG|TOW|AK-?47|\bAK\b|\bM4\b|독일|영국|미군|일본|소련|러시아|나치|연합군|추축|세계대전|베를린|서울|한국|위성|회사|직장|육군|공군|해군|국방/i;
    for (const s of strings([CAMPAIGN12, STAGES12])) expect(s).not.toMatch(banned);
  });
  it('막마다 완료 대화와 다음 막 예고가 있고, 8·9·10막은 새 막을 예고한다', () => {
    expect(CAMPAIGN12.stages.map((s) => !!s.after && !!s.next)).toEqual([false, false, true, true, true, true, true, true, true, true, true, false]);
    expect([CAMPAIGN12.stages[8]!.next, CAMPAIGN12.stages[9]!.next, CAMPAIGN12.stages[10]!.next].map((s, i) => s!.includes(['벙커', '교차로', '송신기'][i]!))).toEqual([true, true, true]);
  });
  it('브리핑 카드의 병력 수가 실제 규칙과 같다', () => {
    const { 9: cqb, 10: atk } = CAMPAIGN12.briefs;
    const count = (kind: string): number => WAVES.flat().filter(([k]) => k === kind).length;
    expect(cqb.forces.enemy).toContain(`${CQB_TOTAL}명`);
    expect(SECTORS).toHaveLength(4);
    expect(atk.forces.enemy).toBe(`적 장갑차 ${count('car')}대 · 전차 ${count('tank')}대`);
    expect(count('car') + count('tank')).toBe(ARMOR_TOTAL);
    expect(WAVES).toHaveLength(3);
    for (const b of [cqb, atk]) expect([b.squad.length, b.goals.length > 1]).toEqual([6, true]);
  });
  it('엔딩의 후일담은 노바와 분대 여섯이 모두 말한다', () => {
    expect(new Set(CAMPAIGN12.ending.lines.map(([by]) => by))).toEqual(new Set(['노바', '매', '여우', '곰', '늑대', '수달', '까치']));
  });
});
