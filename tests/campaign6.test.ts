import { describe, expect, it } from 'vitest';
import { clearAct, freshProgress, readProgress } from '../src/core/campaign';
import {
  clock, continueLabel, ENTRY, FIELDS, Flow6, freshProgress6, INTRO, INTRO_SEC, introView, isDone, isFresh6, isStage, isUnlocked, markCleared, nextScene6, PAR,
  readProgress6, record6, recordRows, settle6, STAGES6, stageName, stageScore, stageStatus, total6, totalSec, type Phase6, type Progress6, type StageNo,
} from '../src/core/campaign6';
import { Dialogue } from '../src/core/dialogue';
import { BARRICADES, buildFront, ENEMIES, GATE, groundY, START } from '../src/core/front';
import { TankBattle } from '../src/core/tank';
import { CAMPAIGN, CAMPAIGN6, NOVA, SQUADS, TIDE, type Line, type Scene } from '../src/story';

const ALL: readonly StageNo[] = [0, 1, 2, 3, 4, 5];
/** 막마다 있을 법한 기록 */
const RUN: Record<StageNo, Record<string, number>> = {
  0: { fired: 6, hits: 6, bunkers: 3, sec: 48 },
  1: { points: 2, kills: 14, deaths: 1, sec: 170 },
  2: { kills: 15, total: 15, accuracy: 0.31, streak: 6, sec: 96 },
  3: { barricades: 4, barricadeAll: 4, enemies: 9, enemyAll: 9, gate: 1, shots: 24, hits: 18, hp: 74, mates: 2, sec: 118 },
  4: { jammers: 3, point: 1, kills: 17, deaths: 2, sec: 265 },
  5: { uplink: 1, kills: 12, deaths: 0, sec: 180 },
};
const upTo = (n: number): Progress6 => ALL.slice(0, n).reduce((p, s) => markCleared(p, s, RUN[s]), freshProgress6());
const store = (p: Progress6): Progress6 => readProgress6(JSON.stringify(p));

describe('여섯 막의 정의', () => {
  it('서막부터 제5막까지 순서대로 이어진다', () => {
    expect(STAGES6.map((s) => [s.id, s.no, s.key])).toEqual([[0, '서막', 'naval'], [1, '제1막', 'assault'], [2, '제2막', 'aa'], [3, '제3막', 'tank'], [4, '제4막', 'city'], [5, '제5막', 'cliff']]);
    expect(STAGES6.map((s) => s.title)).toEqual(['함포 지원', '새벽 상륙', '대공포 방어', '전차 돌파', '꺼진 시계탑', '마지막 신호']);
  });
  it('기존 3막은 제1·4·5막에서 제목과 코드까지 그대로 쓴다', () => {
    expect(STAGES6.map((s) => s.act)).toEqual([null, 1, null, null, 2, 3]);
    for (const s of STAGES6) if (s.act) expect(s).toMatchObject((({ title, code, time, place }) => ({ title, code, time, place }))(CAMPAIGN.acts[s.act - 1]!));
  });
  it('시각은 뒤로 갈수록 늦고, 코드네임은 겹치지 않는다', () => {
    const times = STAGES6.map((s) => s.time.match(/\d\d:\d\d/)![0]);
    expect(times).toEqual([...times].sort());
    expect(new Set(STAGES6.map((s) => s.code)).size).toBe(6);
  });
  it('막마다 안내문이 있고, 서막 말고는 여는 조건이 있다', () => {
    for (const s of STAGES6) expect(s.blurb.length).toBeGreaterThan(10);
    expect(STAGES6[0]!.lock).toBe('');
    expect(STAGES6[3]!.lock).toBe('제2막을 끝내면 열림');
    expect(stageName(3)).toBe('제3막 전차 돌파');
  });
  it('막 번호가 아닌 값을 걸러낸다', () => {
    expect([0, 5, 6, -1, 1.5, '2', null, NaN].map(isStage)).toEqual([true, true, false, false, false, false, false, false]);
  });
});

describe('단계의 전이', () => {
  const walk = (f: Flow6, ...to: Phase6[]): boolean[] => to.map((p) => f.go(p));
  it('서막에서 엔딩까지 한 줄로 이어진다', () => {
    const f = new Flow6();
    const path: Phase6[] = ['naval', 'assault', 'aa', 'card', 'tank-intro', 'tank', 'card', 'city', 'card', 'cliff', 'ending'];
    const stages = path.map((p) => (expect(f.go(p), p).toBe(true), f.stage));
    expect(stages).toEqual([0, 1, 2, 2, 3, 3, 3, 4, 4, 5, 5]);
  });
  it('막을 건너뛸 수 없다', () => {
    const f = new Flow6();
    expect(walk(f, 'naval', 'aa', 'tank', 'ending')).toEqual([true, false, false, false]);
    expect(f.phase).toBe('naval');
  });
  it('어느 막에서든 바로 시작할 수 있다. 전차는 컷신부터다.', () => {
    for (const s of ALL) {
      const f = new Flow6();
      expect(f.go(ENTRY[s]!)).toBe(true);
      expect([f.stage, f.active]).toEqual([s, true]);
    }
    expect(new Flow6().go('tank')).toBe(false);
    expect(new Flow6().go('ending')).toBe(false);
  });
  it('실패하면 그 막만 다시 할 수 있다', () => {
    const f = new Flow6();
    walk(f, 'tank-intro', 'tank', 'failed');
    expect(f.go('city')).toBe(false);
    expect(f.go('assault')).toBe(false);
    expect(f.go('tank')).toBe(true);
    expect(f.stage).toBe(3);
  });
  it('완료 카드 다음은 바로 뒤의 막뿐이다', () => {
    const f = new Flow6();
    walk(f, 'aa', 'card');
    expect([f.after, f.go('city'), f.go('cliff'), f.go('tank-intro')]).toEqual([3, false, false, true]);
    walk(f, 'tank', 'card');
    expect([f.go('cliff'), f.go('city')]).toEqual([false, true]);
  });
  it('단계를 옮기면 시계가 다시 0이고, 나가면 쉰다', () => {
    const f = new Flow6();
    f.go('naval');
    f.elapsed = 12;
    f.go('assault');
    expect(f.elapsed).toBe(0);
    f.reset();
    expect([f.phase, f.active]).toEqual(['idle', false]);
  });
});

describe('체크포인트', () => {
  it('처음에는 서막만 열려 있다', () => {
    const p = freshProgress6();
    expect(ALL.map((s) => isUnlocked(p, s))).toEqual([true, false, false, false, false, false]);
    expect([isFresh6(p), isDone(p)]).toEqual([true, false]);
  });
  it('막을 깨면 다음 막이 열리고 기록이 남는다', () => {
    const p = markCleared(freshProgress6(), 0, RUN[0]);
    expect([p.next, p.cleared, p.records[0]]).toEqual([1, [0], RUN[0]]);
    expect([isUnlocked(p, 1), isUnlocked(p, 2)]).toEqual([true, false]);
  });
  it('저장했다 읽어도 그대로다', () => {
    for (let n = 0; n <= 6; n++) expect(store(upTo(n))).toEqual(upTo(n));
  });
  it('앞 막을 다시 깨도 갈 곳은 되돌아가지 않고, 기록만 새로 쓴다', () => {
    const p = markCleared(upTo(4), 1, { ...RUN[1], kills: 30 });
    expect([p.next, p.cleared]).toEqual([4, [0, 1, 2, 3]]);
    expect(p.records[1]!.kills).toBe(30);
  });
  it('모두 끝내면 다음은 서막이고, 그 뒤의 재도전은 차례로 이어진다', () => {
    const p = upTo(6);
    expect([p.next, isDone(p)]).toEqual([0, true]);
    markCleared(p, 0, RUN[0]);
    expect(p.next).toBe(1);
    markCleared(p, 5, RUN[5]);
    expect([p.next, p.cleared]).toEqual([0, ALL]);
  });
  it.each([null, '', '{', 'null', '3', '"x"', '[]', '{"next":9}', '{"next":"3","cleared":"all","records":7,"best":null}'])('망가진 값 %s은 처음 상태가 된다', (raw) => {
    expect(readProgress6(raw)).toEqual(freshProgress6());
  });
  it('잠긴 막을 가리키는 저장은 열린 막으로 옮긴다', () => {
    expect(readProgress6('{"next":5,"cleared":[0,1]}').next).toBe(2);
    expect(readProgress6('{"next":3}').next).toBe(0);
  });
  it('끝낸 막은 번호순으로 한 번씩만 남고 모르는 번호는 버린다', () => {
    expect(readProgress6('{"cleared":[2,0,2,9,"1",1,-3]}').cleared).toEqual([0, 1, 2]);
  });
  it('기록과 최고 기록의 이상한 숫자는 0이 된다', () => {
    const p = readProgress6('{"cleared":[0],"records":[{"fired":-3,"hits":"많이","bunkers":3,"sec":1e99,"cheat":1},{"kills":5}],"best":{"score":-10,"sec":"빠름"}}');
    expect(p.records[0]).toEqual({ fired: 0, hits: 0, bunkers: 3, sec: 1e6 });
    // 끝내지 않은 막의 기록은 받지 않는다
    expect(p.records[1]).toBeNull();
    expect(p.best).toEqual({ score: 0, sec: 0 });
  });
  it('새 상태는 서로 나눠 쓰지 않는다', () => {
    markCleared(freshProgress6(), 0, RUN[0]);
    expect(freshProgress6().cleared).toEqual([]);
    expect(freshProgress6().records).toEqual([null, null, null, null, null, null]);
  });
});

describe('기존 저장과의 분리', () => {
  it('통합 캠페인의 저장을 기존 캠페인이 읽어도, 그 반대도 처음 상태다', () => {
    expect(readProgress(JSON.stringify(freshProgress6()))).toEqual(freshProgress());
    const old = freshProgress();
    clearAct(old, 1);
    clearAct(old, 2);
    expect(readProgress6(JSON.stringify(old)).next).toBeLessThan(3);
    expect(readProgress6(JSON.stringify({ best: 4200, clears: 3 }))).toEqual(freshProgress6());
  });
  it('막을 깨도 기존 캠페인의 진행은 건드리지 않는다', () => {
    const old = freshProgress();
    upTo(6);
    expect(old).toEqual(freshProgress());
  });
});

describe('이어 하기 문구와 막의 상태', () => {
  it('진행에 따라 바뀐다', () => {
    expect([...ALL, 6].map((n) => continueLabel(upTo(n)))).toEqual([
      '서막부터', '이어 하기 · 제1막 새벽 상륙', '이어 하기 · 제2막 대공포 방어', '이어 하기 · 제3막 전차 돌파',
      '이어 하기 · 제4막 꺼진 시계탑', '이어 하기 · 제5막 마지막 신호', '완료 — 다시 하기',
    ]);
  });
  it('시트의 여섯 카드는 완료 · 이어 하기 · 잠김으로 나뉜다', () => {
    const all = (p: Progress6) => ALL.map((s) => stageStatus(p, s));
    expect(all(freshProgress6())).toEqual(['next', 'locked', 'locked', 'locked', 'locked', 'locked']);
    expect(all(upTo(3))).toEqual(['cleared', 'cleared', 'cleared', 'next', 'locked', 'locked']);
    expect(all(upTo(6))).toEqual(Array(6).fill('cleared'));
  });
});

describe('막별 기록', () => {
  it('막마다 제 칸만 남긴다', () => {
    for (const s of ALL) expect(Object.keys(record6(s, { ...RUN[s], extra: 1 }))).toEqual([...FIELDS[s]]);
    expect(record6(3, null).hp).toBe(0);
    expect(record6(2, { accuracy: 0.31456 }).accuracy).toBe(0.31);
  });
  it('기록 카드에 핵심 수치가 적힌다', () => {
    const text = (s: StageNo): string => recordRows(s, RUN[s]).map((r) => r.join(' ')).join(' · ');
    expect(text(0)).toBe('토치카 3/3 · 명중/발사 6/6 · 시간 0:48');
    expect(text(1)).toContain('A · B 점령 2/2');
    expect(text(2)).toContain('격추 15/15 · 명중률 31% · 최고 연속 6');
    expect(text(3)).toBe('바리케이드 4/4 · 적 차량·진지 9/9 · 관문 확보 · 명중/발사 18/24 · 내구도 74 · 시간 1:58');
    expect(text(4)).toContain('중계기 3/3 · 시계탑 B 점령');
    expect(text(5)).toContain('송신 완료');
    expect(recordRows(3, null)).toEqual([['기록', '없음']]);
  });
  it('시간은 분과 초로 적는다', () => {
    expect([0, 9.9, 60, 754].map(clock)).toEqual(['0:00', '0:09', '1:00', '12:34']);
  });
  it('전차의 기록이 그대로 저장 칸에 들어간다', () => {
    const b = new TankBattle(1);
    b.complete();
    const r = record6(3, { ...b.record });
    expect(r).toMatchObject({ barricades: BARRICADES.length, barricadeAll: BARRICADES.length, enemies: ENEMIES.length, enemyAll: ENEMIES.length, gate: 1, hp: 100, mates: 2 });
  });
});

describe('점수와 총평', () => {
  it('기록이 없는 막은 0점이고, 잘할수록 높다', () => {
    for (const s of ALL) {
      expect(stageScore(s, null)).toBe(0);
      expect(stageScore(s, RUN[s]), `${s}`).toBeGreaterThan(400);
      expect(stageScore(s, { ...RUN[s], sec: PAR[s]! + 500 }), `${s}`).toBeLessThan(stageScore(s, RUN[s]));
    }
    expect(stageScore(3, { ...RUN[3], hp: 20 })).toBeLessThan(stageScore(3, RUN[3]));
    expect(stageScore(1, { ...RUN[1], deaths: 6 })).toBeLessThan(stageScore(1, RUN[1]));
  });
  it('총점은 여섯 막의 합이고, 모두 끝냈을 때만 시간 점수가 붙는다', () => {
    const recs = ALL.map((s) => RUN[s]);
    const sum = ALL.reduce<number>((n, s) => n + stageScore(s, RUN[s]), 0);
    expect(totalSec(recs)).toBe(877);
    expect(total6(recs)).toBe(sum + 1800 - 877);
    expect(total6([...recs.slice(0, 5), null])).toBe(sum - stageScore(5, RUN[5]));
    expect(total6([])).toBe(0);
  });
  it('아무리 늦고 나빠도 음수가 되지 않는다', () => {
    expect(stageScore(4, { deaths: 99, sec: 99999 })).toBe(0);
    expect(total6(ALL.map(() => ({ sec: 99999, deaths: 50 })))).toBe(0);
  });
  it('최고 기록은 더 좋을 때만 바뀐다', () => {
    const p = upTo(6);
    const first = settle6(p);
    expect(first).toEqual({ score: total6(p.records), sec: 877, best: true });
    expect(p.best).toEqual({ score: first.score, sec: 877 });
    markCleared(p, 0, { ...RUN[0], hits: 1, sec: 400 });
    expect(settle6(p).best).toBe(false);
    expect(p.best).toEqual({ score: first.score, sec: 877 });
    markCleared(p, 0, { ...RUN[0], sec: 20 });
    expect(settle6(p).best).toBe(true);
    expect(p.best.sec).toBe(849);
  });
});

describe('전차에 오르는 컷신', () => {
  it('네 구도를 19초 동안 이어 보여 준다', () => {
    expect(INTRO).toHaveLength(4);
    expect(INTRO_SEC).toBeCloseTo(19);
    expect(introView(-1)).toEqual([...INTRO[0]!.from]);
    expect(introView(99)).toEqual([...INTRO.at(-1)!.to]);
  });
  it('카메라는 늘 땅 위에 있고, 물가에서 관문까지 훑는다', () => {
    for (let t = 0; t <= INTRO_SEC; t += 0.25) {
      const [x, y, z] = introView(t);
      expect(y, `${t}s`).toBeGreaterThan(groundY(x, z) + 0.8);
    }
    expect(introView(0)[3]).toBeLessThan(START.x + 5);
    expect(introView(INTRO_SEC)[3]).toBeGreaterThan(GATE.x - 15);
  });
});

describe('전차 전선의 무전 순서', () => {
  const front = buildFront();
  const at = (x: number, f: (b: TankBattle) => void = () => {}): string | undefined => {
    const b = new TankBattle(1, front);
    b.me.x = x;
    f(b);
    return nextScene6(b, new Dialogue())?.id;
  };
  it('지나는 자리마다 제 이야기가 나온다', () => {
    expect(at(START.x)).toBe('c6-start');
    expect(at(-10, (b) => b.destroyBarricade(1))).toBe('c6-beach');
    expect([20, 60, 95, 130, 170].map((x) => at(x))).toEqual(['c6-breach', 'c6-village', 'c6-ridge', 'c6-pass', 'c6-reserve']);
  });
  it('급한 일이 자리의 이야기보다 먼저다', () => {
    expect(at(60, (b) => b.damage(80))).toBe('c6-low');
    expect(at(60, (b) => (b.mates[0]!.alive = false))).toBe('c6-mate');
    expect(at(200, (b) => b.destroyBarricade(4))).toBe('c6-gate');
    expect(at(200, (b) => (b.destroyBarricade(4), b.destroyEnemy(9)))).toBe('c6-open');
    expect(at(200, (b) => b.complete())).toBe('c6-secured');
  });
  it('한 번 나온 장면은 다시 나오지 않는다', () => {
    const b = new TankBattle(1, front);
    const d = new Dialogue();
    d.play(nextScene6(b, d)!, 0);
    d.stop(0);
    b.time = 60;
    expect(nextScene6(b, d)).toBeNull();
  });
});

describe('새로 쓴 글', () => {
  const strings = (v: unknown): string[] => (typeof v === 'string' ? [v] : v && typeof v === 'object' ? Object.values(v).flatMap(strings) : []);
  const names = new Set(['노바', '전차병', NOVA.callsign, ...SQUADS.ally.map((m) => m.callsign), ...SQUADS.enemy.map((m) => m.callsign)]);
  const scenes = CAMPAIGN6.scenes as readonly Scene[];
  const lines: Line[] = [
    ...scenes.flatMap((s) => s.lines), ...CAMPAIGN6.cut, ...CAMPAIGN6.stages.flatMap((s) => s.after ?? []), ...Object.values(CAMPAIGN6.briefs).flatMap((b) => b.squad),
    ...CAMPAIGN6.lines.kill, ...CAMPAIGN6.lines.assist, ...CAMPAIGN6.lines.bounce, ...CAMPAIGN6.lines.hurt, CAMPAIGN6.lines.supply, CAMPAIGN6.lines.dry, CAMPAIGN6.fail.text, ...CAMPAIGN6.ending.lines,
  ];
  it('말하는 사람은 모두 명단에 있고, 한마디는 짧다', () => {
    expect(lines.length).toBeGreaterThan(80);
    for (const [by, text] of lines) {
      expect(names, by).toContain(by);
      expect(text.length, text).toBeLessThanOrEqual(36);
    }
  });
  it('장면 번호는 기존 캠페인·다중 시점과 겹치지 않는다', () => {
    const ids = [...scenes, ...CAMPAIGN.acts.flatMap((a) => a.scenes), ...TIDE.scenes].map((s) => s.id);
    expect(new Set(ids).size).toBe(ids.length);
  });
  it('실존 전쟁·전차·작전 이름이 없다', () => {
    const banned = /콜 ?오브|노르망디|오마하|유타|셔먼|타이거|티거|판터|팬저|아브람스|레오파르트|T-?34|독일|미군|소련|러시아|나치|연합군|오버로드|스탈린|베를린|서울|한국/i;
    for (const s of strings([CAMPAIGN6, STAGES6])) expect(s).not.toMatch(banned);
  });
  it('영문 표기는 작전 이름과 표지뿐이다', () => {
    const known = new Set(['OPERATION', 'LAST', 'LIGHT', 'A', 'B', 'C', 'P', 'm', 'c']);
    for (const s of strings([CAMPAIGN6.name, CAMPAIGN6.code, CAMPAIGN6.lead, CAMPAIGN6.stages, CAMPAIGN6.briefs, lines, CAMPAIGN6.ending])) for (const w of s.match(/[A-Za-z]+/g) ?? []) expect(known, s).toContain(w);
  });
  it('출격 카드의 병력 수가 실제 전장과 같다', () => {
    const { forces, goals } = CAMPAIGN6.briefs[3];
    const n = (k: string): number => ENEMIES.filter((e) => e.kind === k).length;
    expect(forces.enemy).toBe(`적 경전차 ${n('light')}대 · 적 장갑차 ${n('car')}대 · 적 대전차 진지 ${n('gun')}곳 · 바리케이드 ${BARRICADES.length}곳`);
    expect(goals[0]).toContain(`${BARRICADES.length}곳`);
    expect(goals[1]).toContain(`${ENEMIES.length}곳`);
  });
  it('카드가 뜨는 막에만 완료 대화와 다음 막 예고가 있다', () => {
    expect(CAMPAIGN6.stages.map((s) => !!s.after && !!s.next)).toEqual([false, false, true, true, true, false]);
  });
});
