import { describe, expect, it } from 'vitest';
import { AIRDROP_TOTAL, AIRDROP } from '../src/core/airdrop';
import { BOMBER_TOTAL, BOMBER_WAVES } from '../src/core/bomber';
import { FORMATION } from '../src/core/mayday';
import { clearAct, freshProgress, readProgress } from '../src/core/campaign';
import {
  continueLabel10, ENTRY10, FIELDS10, Flow10, freshProgress10, fromProgress6, isDone10, isFresh10, isSky, isStage10, isUnlocked10, markCleared10, PAR10, readProgress10,
  record10, recordRows10, settle10, STAGES10, stageName10, stageScore10, stageStatus10, total10, totalSec10, type Phase10, type Progress10, type Stage10No,
} from '../src/core/campaign10';
import { freshProgress6, markCleared, readProgress6, STAGES6, stageScore, type StageNo } from '../src/core/campaign6';
import { DUEL_MATES, DUEL_TOTAL } from '../src/core/dogfight';
import { LIGHTS, SKIRMISH } from '../src/core/drop';
import { CAMPAIGN, CAMPAIGN10, CAMPAIGN6, NOVA, SQUADS, TIDE, type Line, type Scene } from '../src/story';

const ALL = STAGES10.map((s) => s.id);
/** 막마다 있을 법한 기록 */
const RUN: Record<Stage10No, Record<string, number>> = {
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
const upTo = (n: number): Progress10 => ALL.slice(0, n).reduce((p, s) => markCleared10(p, s, RUN[s]), freshProgress10());
const store = (p: Progress10): Progress10 => readProgress10(JSON.stringify(p));
/** 여섯 막 저장: 앞에서부터 n막을 끝낸 상태 */
const old = (n: number): string => JSON.stringify(([0, 1, 2, 3, 4, 5] as StageNo[]).slice(0, n).reduce((p, s) => markCleared(p, s, RUN[(s === 5 ? 9 : s) as Stage10No]), freshProgress6()));

describe('열 막의 정의', () => {
  it('서막부터 제9막까지 정해진 순서다', () => {
    expect(STAGES10.map((s) => s.key)).toEqual(['naval', 'assault', 'aa', 'tank', 'city', 'anti_airdrop', 'bomber_gunner', 'paratrooper_drop', 'dogfight', 'cliff']);
    expect(STAGES10.map((s) => s.no)).toEqual(['서막', '제1막', '제2막', '제3막', '제4막', '제5막', '제6막', '제7막', '제8막', '제9막']);
    expect(STAGES10.map((s) => s.title).slice(4)).toEqual(['꺼진 시계탑', '적 공수 저지', '폭격기 엄호 사수', '아군 공수 강하', '하늘의 결투', '마지막 신호']);
  });
  it('기존 여섯 막은 제목·코드·장소를 그대로 쓰고, 작전 일지는 1·4·9막에서 열린다', () => {
    for (const s of STAGES10) if (s.old !== null) expect(s).toMatchObject({ title: STAGES6[s.old]!.title, code: STAGES6[s.old]!.code, place: STAGES6[s.old]!.place, act: STAGES6[s.old]!.act });
    expect(STAGES10.flatMap((s) => (s.act ? [[s.id, s.act]] : []))).toEqual([[1, 1], [4, 2], [9, 3]]);
    expect(STAGES10.map((s) => s.old)).toEqual([0, 1, 2, 3, 4, null, null, null, null, 5]);
  });
  it('시각은 뒤로 갈수록 늦고, 코드네임은 겹치지 않는다', () => {
    const days = ['첫날', '둘째 날', '셋째 날'];
    const at = STAGES10.map((s) => {
      const [, day, h, m] = s.time.match(/^(.*) (\d\d):(\d\d)$/)!;
      return days.indexOf(day!) * 1440 + Number(h) * 60 + Number(m);
    });
    expect(at.every((t, i) => !i || t > at[i - 1]!)).toBe(true);
    expect(new Set(STAGES10.map((s) => s.code)).size).toBe(10);
  });
  it('서막 말고는 바로 앞 막이 여는 조건이다', () => {
    expect(STAGES10.map((s) => s.lock)).toEqual(['', ...STAGES10.slice(0, 9).map((s) => `${s.no}을 끝내면 열림`)]);
    expect(stageName10(5)).toBe('제5막 적 공수 저지');
  });
  it('막 번호가 아닌 값을 걸러내고, 새 막 넷을 가려낸다', () => {
    expect([0, 9, 10, -1, 2.5, '3', null, NaN].map(isStage10)).toEqual([true, true, false, false, false, false, false, false]);
    expect(ALL.filter(isSky)).toEqual([5, 6, 7, 8]);
  });
});

describe('단계의 전이', () => {
  it('서막에서 엔딩까지 한 줄로 이어진다', () => {
    const f = new Flow10();
    const path: Phase10[] = [
      'naval', 'assault', 'aa', 'card', 'tank-intro', 'tank', 'card', 'city', 'card', 'anti_airdrop', 'card', 'bomber_gunner', 'card', 'paratrooper_drop', 'card', 'dogfight', 'card', 'cliff', 'ending',
    ];
    expect(path.map((p) => (expect(f.go(p), p).toBe(true), f.stage))).toEqual([0, 1, 2, 2, 3, 3, 3, 4, 4, 5, 5, 6, 6, 7, 7, 8, 8, 9, 9]);
  });
  it('막을 건너뛸 수 없고, 카드 다음은 바로 뒤의 막이다', () => {
    const f = new Flow10();
    expect(['naval', 'aa', 'tank', 'ending'].map((p) => f.go(p as Phase10))).toEqual([true, false, false, false]);
    f.reset();
    f.go('anti_airdrop');
    f.go('card');
    expect(f.after).toBe(6);
    expect(['cliff', 'paratrooper_drop', 'anti_airdrop', 'bomber_gunner'].map((p) => f.go(p as Phase10))).toEqual([false, false, false, true]);
  });
  it('어느 막에서든 바로 시작할 수 있다. 전차는 컷신부터다.', () => {
    for (const s of ALL) {
      const f = new Flow10();
      expect(f.go(ENTRY10[s]!)).toBe(true);
      expect([f.stage, f.active]).toEqual([s, true]);
    }
    for (const p of ['tank', 'card', 'failed', 'ending'] as const) expect(new Flow10().go(p)).toBe(false);
  });
  it('실패하면 그 막만 다시 할 수 있다. 서막은 실패가 없다.', () => {
    for (const s of ALL.slice(1)) {
      const f = new Flow10();
      f.go(ENTRY10[s]!);
      if (s === 3) f.go('tank');
      expect(f.go('failed'), String(s)).toBe(true);
      for (const o of STAGES10) if (o.id !== s) expect(f.go(o.key)).toBe(false);
      expect(f.go(STAGES10[s]!.key)).toBe(true);
      expect(f.stage).toBe(s);
    }
    const f = new Flow10();
    f.go('naval');
    expect(f.go('failed')).toBe(false);
  });
  it('엔딩에서는 서막으로만 돌아가고, reset은 어디서든 나간다', () => {
    const f = new Flow10();
    f.go('cliff');
    f.go('ending');
    f.elapsed = 9;
    expect([f.go('cliff'), f.go('naval'), f.stage, f.elapsed]).toEqual([false, true, 0, 0]);
    f.reset();
    expect(f.active).toBe(false);
  });
});

describe('해금과 이어하기', () => {
  it('처음에는 서막만 열려 있다', () => {
    const p = freshProgress10();
    expect(ALL.filter((s) => isUnlocked10(p, s))).toEqual([0]);
    expect([isFresh10(p), continueLabel10(p), p.records.length]).toEqual([true, '서막부터', 10]);
  });
  it('막을 끝낼 때마다 다음 막이 하나씩 열린다', () => {
    for (let n = 1; n < 10; n++) {
      const p = upTo(n);
      expect(ALL.filter((s) => isUnlocked10(p, s))).toEqual(ALL.slice(0, n + 1));
      expect(continueLabel10(p)).toBe(`이어 하기 · ${stageName10(n as Stage10No)}`);
    }
  });
  it('모두 끝내면 처음부터 다시 할 수 있고, 다시 해도 기록만 바뀐다', () => {
    const p = upTo(10);
    expect([isDone10(p), p.next, continueLabel10(p)]).toEqual([true, 0, '완료 — 다시 하기']);
    markCleared10(p, 3, RUN[3]);
    expect([p.next, continueLabel10(p)]).toEqual([4, '이어 하기 · 제4막 꺼진 시계탑']);
  });
  it('앞 막을 다시 해도 갈 곳은 되돌아가지 않는다', () => {
    const p = upTo(7);
    markCleared10(p, 2, { kills: 15, sec: 80 });
    expect([p.next, p.cleared.length, p.records[2]!.sec]).toEqual([7, 7, 80]);
  });
  it('시트의 상태: 완료, 이어 하기, 잠김', () => {
    expect(ALL.map((s) => stageStatus10(upTo(6), s))).toEqual(['cleared', 'cleared', 'cleared', 'cleared', 'cleared', 'cleared', 'next', 'locked', 'locked', 'locked']);
    expect(ALL.map((s) => stageStatus10(upTo(10), s))).toEqual(ALL.map(() => 'cleared'));
  });
});

describe('저장', () => {
  it('저장했다 읽으면 그대로다', () => {
    for (const n of [0, 1, 5, 9, 10]) expect(store(upTo(n))).toEqual(upTo(n));
  });
  it('망가진 저장은 처음 상태가 된다', () => {
    for (const bad of ['', '{', 'null', '7', '"x"', '[]']) expect(readProgress10(bad), bad).toEqual(freshProgress10());
  });
  it('망가진 칸만 기본값으로 되돌린다', () => {
    const p = readProgress10(JSON.stringify({ next: 77, cleared: [0, 1, 'x', 99], records: [{ sec: 'x', hits: 3 }, 5, RUN[2]], best: { score: -4, sec: 90.7 } }));
    expect(p.cleared).toEqual([0, 1]);
    expect(p.next).toBe(2);
    expect(p.records[0]).toEqual({ fired: 0, hits: 3, bunkers: 0, sec: 0 });
    expect([p.records[1], p.records[2]]).toEqual([null, null]);
    expect(p.best).toEqual({ score: 0, sec: 90 });
  });
  it('잠긴 막을 가리키면 열린 막으로 옮긴다', () => {
    expect(readProgress10(JSON.stringify({ next: 8, cleared: [0] })).next).toBe(1);
    expect(readProgress10(JSON.stringify({ next: 3, cleared: [0, 1, 2, 3, 4] })).next).toBe(3);
  });
  it('막을 끝낸 순간의 저장만으로 다음 막에서 이어진다', () => {
    const p = store(markCleared10(upTo(5), 5, RUN[5]));
    expect([p.next, p.records[5]!.downed]).toEqual([6, 22]);
  });
});

describe('여섯 막 저장 이어받기', () => {
  it('새 저장이 비어 있을 때만 옛 저장을 읽는다', () => {
    expect(readProgress10(null, old(3)).cleared).toEqual([0, 1, 2]);
    expect(readProgress10(JSON.stringify(freshProgress10()), old(3)).cleared).toEqual([]);
    expect(readProgress10(null, null)).toEqual(freshProgress10());
    expect(readProgress10(null, '{깨짐')).toEqual(freshProgress10());
  });
  it('앞의 다섯 막은 기록까지 그대로다', () => {
    const p = fromProgress6(old(4));
    expect([p.cleared, p.next]).toEqual([[0, 1, 2, 3], 4]);
    expect(p.records.slice(0, 4)).toEqual([0, 1, 2, 3].map((s) => record10(s as Stage10No, RUN[s as Stage10No])));
  });
  it('옛 제4막까지 끝낸 저장은 새 제5막에서 이어진다', () => {
    const p = fromProgress6(old(5));
    expect([p.next, continueLabel10(p)]).toEqual([5, '이어 하기 · 제5막 적 공수 저지']);
    expect(isUnlocked10(p, 9)).toBe(false);
  });
  it('옛 마지막 신호는 제9막 완료로 옮겨지고, 새 막 넷은 비어 있다', () => {
    const p = fromProgress6(old(6));
    expect(p.cleared).toEqual([0, 1, 2, 3, 4, 9]);
    expect(p.records[9]).toEqual(record10(9, RUN[9]));
    expect(p.records.slice(5, 9)).toEqual([null, null, null, null]);
    expect([p.next, isUnlocked10(p, 9), isUnlocked10(p, 6), isDone10(p)]).toEqual([5, true, false, false]);
    expect(p.best).toEqual({ score: 0, sec: 0 });
  });
  it('이어받은 뒤 제8막까지 채우면 열 막이 모두 끝난다', () => {
    const p = ([5, 6, 7, 8] as const).reduce((q, s) => markCleared10(q, s, RUN[s]), fromProgress6(old(6)));
    expect([isDone10(p), p.next]).toEqual([true, 0]);
    expect(store(p)).toEqual(p);
  });
  it('옛 저장과 작전 일지 저장은 건드리지 않는다', () => {
    const raw = old(5);
    const before = readProgress6(raw);
    fromProgress6(raw);
    expect(readProgress6(raw)).toEqual(before);
    const j = freshProgress();
    clearAct(j, 1);
    expect(readProgress(JSON.stringify(j)).cleared).toEqual([1]);
  });
});

describe('기록과 점수', () => {
  it('막마다 정해진 칸만 남기고, 이상한 값은 0이다', () => {
    for (const s of ALL) expect(Object.keys(record10(s, { ...RUN[s], extra: 1 }))).toEqual([...FIELDS10[s]]);
    expect(record10(5, { downed: Infinity, landed: -2, line: '80', sec: 12.346 })).toEqual({ downed: 0, landed: 0, total: 0, line: 0, accuracy: 0, sec: 12.35 });
  });
  it('기존 여섯 막의 점수는 여섯 막 캠페인과 같다', () => {
    for (const s of STAGES10) if (s.old !== null) expect(stageScore10(s.id, RUN[s.id])).toBe(stageScore(s.old, RUN[s.id]!));
  });
  it('새 막은 잘할수록 점수가 높다', () => {
    const up = (s: Stage10No, k: string, v: number): number => stageScore10(s, { ...RUN[s], [k]: v }) - stageScore10(s, RUN[s]);
    expect(up(5, 'downed', 28)).toBe(240);
    expect(up(5, 'line', 100)).toBeGreaterThan(0);
    expect(up(6, 'formation', 100)).toBeGreaterThan(0);
    expect(up(7, 'error', 0)).toBe(54);
    expect(up(7, 'inside', 0)).toBe(-200);
    expect(up(8, 'hp', 20)).toBeLessThan(0);
    for (const s of [5, 6, 7, 8] as const) expect(up(s, 'sec', 20)).toBeGreaterThan(0);
  });
  it('점수는 0 아래로 내려가지 않고, 기준 시간은 막마다 있다', () => {
    expect(stageScore10(7, { error: 500, deaths: 9 })).toBe(0);
    expect(stageScore10(6, null)).toBe(0);
    expect(PAR10).toHaveLength(10);
  });
  it('총점은 열 막의 합이고, 모두 끝냈을 때만 시간 점수가 붙는다', () => {
    const nine = upTo(9).records;
    const all = upTo(10).records;
    const sum = (r: typeof all): number => ALL.reduce<number>((n, s) => n + stageScore10(s, r[s]), 0);
    expect(total10(nine)).toBe(sum(nine));
    expect(total10(all)).toBe(sum(all) + 3000 - totalSec10(all));
  });
  it('최고 기록은 열 막을 모두 끝냈을 때, 더 나을 때만 바뀐다', () => {
    const p = upTo(9);
    expect(settle10(p).best).toBe(false);
    expect(p.best).toEqual({ score: 0, sec: 0 });
    markCleared10(p, 9, RUN[9]);
    const f = settle10(p);
    expect([f.best, p.best.score, p.best.sec]).toEqual([true, f.score, f.sec]);
    markCleared10(p, 5, { ...RUN[5], downed: 3, sec: 300 });
    expect(settle10(p).best).toBe(false);
    expect(p.best).toEqual({ score: f.score, sec: f.sec });
  });
  it('기록 카드의 줄은 막마다 읽을 수 있는 글이다', () => {
    expect(recordRows10(5, RUN[5])).toEqual([['낙하 저지', '22/28'], ['착지', '6'], ['방어선', '81'], ['명중률', '34%'], ['시간', '2:10']]);
    expect(recordRows10(7, RUN[7])[0]).toEqual(['착지 오차', '5.4m']);
    expect(recordRows10(8, RUN[8])).toContainEqual(['아군 생존', '3/3']);
    expect(recordRows10(9, RUN[9])[0]).toEqual(['송신', '완료']);
    expect(recordRows10(6, null)).toEqual([['기록', '없음']]);
  });
});

describe('새로 쓴 글', () => {
  const strings = (v: unknown): string[] => (typeof v === 'string' ? [v] : v && typeof v === 'object' ? Object.values(v).flatMap(strings) : []);
  const names = new Set(['노바', '전차병', '기장', '승무원', '조종사', NOVA.callsign, ...SQUADS.ally.map((m) => m.callsign), ...SQUADS.enemy.map((m) => m.callsign)]);
  const scenes = CAMPAIGN10.scenes as readonly Scene[];
  const lines: Line[] = [
    ...scenes.flatMap((s) => s.lines), ...CAMPAIGN10.stages.flatMap((s) => s.after ?? []), ...Object.values(CAMPAIGN10.briefs).flatMap((b) => b.squad),
    ...Object.values(CAMPAIGN10.lines).flat(), ...Object.values(CAMPAIGN10.fails).map((f) => f.text), ...CAMPAIGN10.ending.lines,
  ];
  it('말하는 사람은 모두 명단에 있고, 한마디는 짧다', () => {
    expect(lines.length).toBeGreaterThan(110);
    for (const [by, text] of lines) {
      expect(names, by).toContain(by);
      expect(text.length, text).toBeLessThanOrEqual(36);
    }
  });
  it('장면 번호는 기존 캠페인들과 겹치지 않는다', () => {
    const ids = [...scenes, ...CAMPAIGN6.scenes, ...CAMPAIGN.acts.flatMap((a) => a.scenes), ...TIDE.scenes].map((s) => s.id);
    expect(new Set(ids).size).toBe(ids.length);
  });
  it('실존 전쟁·기종·작전 이름이 없다', () => {
    const banned = /콜 ?오브|노르망디|오마하|유타|셔먼|타이거|티거|판터|스핏파이어|메서슈미트|제로센|랭카스터|머스탱|슈투카|B-?17|B-?29|P-?51|독일|영국|미군|일본|소련|러시아|나치|연합군|추축|오버로드|마켓|베를린|서울|한국|위성|회사|직장/i;
    for (const s of strings([CAMPAIGN10, STAGES10])) expect(s).not.toMatch(banned);
  });
  it('엔딩 전까지는 막마다 완료 대화와 다음 막 예고가 있다', () => {
    expect(CAMPAIGN10.stages.map((s) => !!s.after && !!s.next)).toEqual([false, false, true, true, true, true, true, true, true, false]);
    expect(CAMPAIGN10.stages[4]!.next).toContain('공수병');
  });
  it('출격 카드의 병력 수가 실제 규칙과 같다', () => {
    const { 5: air, 6: gun, 7: drop, 8: duel } = CAMPAIGN10.briefs;
    expect(air.forces.enemy).toContain(`${AIRDROP_TOTAL}명`);
    expect(AIRDROP.waves).toHaveLength(5);
    expect(gun.forces).toEqual({ ally: `아군 편대 폭격기 ${FORMATION}대`, enemy: `적 요격기 여섯 파도 ${BOMBER_TOTAL}기` });
    expect(BOMBER_WAVES).toHaveLength(6);
    expect(drop.forces.enemy).toBe(`적 소대 ${SKIRMISH.foes}명 · 서치라이트 ${LIGHTS.length}기`);
    expect(duel.forces).toEqual({ ally: `아군 전투기 ${DUEL_MATES + 1}대`, enemy: `적 전투기 ${DUEL_TOTAL}기` });
    for (const b of Object.values(CAMPAIGN10.briefs)) expect([b.squad.length, b.goals.length > 1]).toEqual([6, true]);
  });
});
