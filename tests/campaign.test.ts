import { describe, expect, it } from 'vitest';
import { ACTS, clearAct, freshProgress, hearScene, isFresh, objectives, progressLabel, readProgress } from '../src/core/campaign';
import { Dialogue } from '../src/core/dialogue';
import { makeReport } from '../src/core/ending';
import { JAMMERS } from '../src/core/jammer';
import { nextScene } from '../src/core/campaign';
import { BattleRecord } from '../src/core/ending';
import { idleInput, makeNav, OUTRO, Sim } from '../src/core/sim';
import { CAMPAIGN, type ActNo } from '../src/story';
import { coast, coastNav } from './coast';
import { layout, of, run } from './helpers';

const cityNav = makeNav(layout, JAMMERS.map((j) => j.solid));
/** 봇을 치운 캠페인의 한 막 */
const act = (no: ActNo): Sim => {
  const s = no === 2 ? new Sim(layout, cityNav, 1, false, undefined, 2) : new Sim(coast, coastNav, 1, false, undefined, no);
  for (const b of s.soldiers) if (b.brain) Object.assign(b, { alive: false, respawnT: Infinity });
  for (const b of s.pillboxes) b.active = false;
  return s;
};
const takeB = (s: Sim): void => void Object.assign(s.points[1]!, { owner: 'ally', value: 1 });
const breakAll = (s: Sim): void => s.jammers.forEach((j) => s.damageJammer(j, j.hp, s.player, j.def));

describe('제1막 — 전선 2단계에서 끝난다', () => {
  it('A만 점령해서는 끝나지 않는다', () => {
    const s = act(1);
    s.captureStage(1);
    run(s, 1);
    expect(s.goalMet).toBe(false);
    expect(s.winner).toBeNull();
  });
  it('B까지 점령하면 마지막 무전을 듣고 승리한다', () => {
    const s = act(1);
    s.captureStage(2);
    expect(s.goalMet).toBe(true);
    run(s, OUTRO - 0.5);
    expect(s.winner).toBeNull();
    expect(of(run(s, 1), 'end')).toMatchObject([{ winner: 'ally' }]);
    expect(s.front!.done).toBe(false);
  });
  it('자유 해안 모드는 그대로 3단계를 모두 점령해야 이긴다', () => {
    const s = new Sim(coast, coastNav, 1);
    s.captureStage(2);
    s.step(1 / 60, idleInput());
    expect([s.winner, s.goalMet, s.outro]).toEqual([null, false, 0]);
    s.captureStage(3);
    s.step(1 / 60, idleInput());
    expect(s.winner).toBe('ally');
  });
  it('목표를 이룬 뒤에는 플레이어가 다치지 않는다', () => {
    const s = act(1);
    s.captureStage(2);
    run(s, 0.2);
    s.player.spawnAt = -99;
    s.damage(s.player, 9999, s.soldiers.find((b) => b.team === 'enemy')!, false, 'rifle');
    expect(s.player.hp).toBe(100);
  });
  it('아군 티켓이 떨어지면 진다', () => {
    const s = act(1);
    s.tickets.ally = 0;
    s.step(1 / 60, idleInput());
    expect(s.winner).toBe('enemy');
  });
});

describe('제2막 — 시계탑 B와 중계기 3기', () => {
  it('B만 잡아서는 끝나지 않는다', () => {
    const s = act(2);
    takeB(s);
    run(s, 1);
    expect(s.goalMet).toBe(false);
  });
  it('중계기만 부숴서는 끝나지 않는다', () => {
    const s = act(2);
    breakAll(s);
    run(s, 1);
    expect(s.goalMet).toBe(false);
  });
  it('둘 다 이루면 승리한다', () => {
    const s = act(2);
    breakAll(s);
    takeB(s);
    run(s, OUTRO + 0.1);
    expect(s.winner).toBe('ally');
  });
  it('적 티켓이 바닥나도 목표가 남았으면 끝나지 않는다', () => {
    const s = act(2);
    s.tickets.enemy = 0;
    run(s, 0.5);
    expect(s.winner).toBeNull();
  });
});

describe('제3막 — 절벽 C와 지원 요청', () => {
  it('해변과 방벽을 잡은 채 시작한다', () => {
    const s = act(3);
    expect(s.front!.stage).toBe(3);
    expect(s.points.map((p) => p.owner).slice(0, 2)).toEqual(['ally', 'ally']);
  });
  it('C를 점령해도 지원을 요청하기 전에는 끝나지 않는다', () => {
    const s = act(3);
    s.captureStage(3);
    run(s, 2);
    expect([s.winner, s.goalMet, s.uplink.visible]).toEqual([null, false, true]);
  });
  it('송신이 끝나면 승리한다', () => {
    const s = act(3);
    s.captureStage(3);
    expect(s.startUplink()).toBe(true);
    run(s, 6.1 + OUTRO);
    expect(s.winner).toBe('ally');
  });
});

describe('검증용 completeAct와 목표 목록', () => {
  it.each([1, 2, 3] as const)('제%i막을 바로 끝낸다', (no) => {
    const s = act(no);
    expect(objectives(no, s).some((o) => !o.optional && o.done)).toBe(false);
    s.completeAct();
    s.step(1 / 60, idleInput());
    expect(s.winner).toBe('ally');
    expect(objectives(no, s).filter((o) => !o.optional).every((o) => o.done && o.progress === 1)).toBe(true);
  });
  it('시작 전의 목표는 모두 비어 있고 막마다 필수 목표가 둘이다', () => {
    for (const a of ACTS) {
      const list = objectives(a.no, null);
      expect(list.filter((o) => !o.optional)).toHaveLength(2);
      expect(list.every((o) => !o.done && o.progress === 0 && o.label && o.short)).toBe(true);
    }
  });
});

describe('진행 저장과 이어하기', () => {
  it('막을 끝내면 다음 막으로 넘어가고, 마지막 막 뒤에는 처음으로 돌아온다', () => {
    const p = freshProgress();
    expect(progressLabel(p)).toBe('제1막부터');
    clearAct(p, 1);
    expect([p.act, p.cleared]).toEqual([2, [1]]);
    expect(progressLabel(p)).toBe('이어하기 · 제2막');
    clearAct(p, 2);
    clearAct(p, 3);
    expect([p.act, p.cleared]).toEqual([1, [1, 2, 3]]);
    expect(progressLabel(p)).toBe('완료 — 다시 보기');
  });
  it('같은 막을 다시 끝내도 기록이 겹치지 않는다', () => {
    const p = freshProgress();
    clearAct(p, 1);
    expect(clearAct(p, 1)).toEqual([]);
    expect(p.cleared).toEqual([1]);
  });
  it('저장했다 읽으면 그대로다', () => {
    const p = freshProgress();
    hearScene(p, 'a1-start');
    clearAct(p, 1);
    expect(readProgress(JSON.stringify(p))).toEqual(p);
  });
  it.each([null, '', '{', 'null', '[]', '7', '"x"', '{"act":9,"cleared":"1","scenes":{},"journal":null}'])('망가진 값 %s 은 처음부터다', (raw) => {
    expect(readProgress(raw)).toEqual(freshProgress());
  });
  it('모르는 id와 겹친 값은 버리고 나머지는 살린다', () => {
    const p = readProgress(JSON.stringify({ act: 3, cleared: [2, 1, 1, 8], scenes: ['a1-start', 'nope', 'a1-start'], journal: ['x', 'log-1'] }));
    expect(p).toEqual({ act: 3, cleared: [1, 2], scenes: ['a1-start'], journal: ['log-1'] });
  });
  it('처음 상태에서만 초기화 단추가 필요 없다', () => {
    const p = freshProgress();
    expect(isFresh(p)).toBe(true);
    hearScene(p, 'a1-start');
    expect(isFresh(p)).toBe(false);
  });
});

describe('결과 보고', () => {
  const report = (s: Sim, win: boolean) => makeReport(win, s, new BattleRecord());
  it('3막을 이기면 총평과 다음 작전 예고가 붙는다', () => {
    const r = report(act(3), true);
    expect(r.headline).toBe(CAMPAIGN.finale.headline);
    expect(r.finale?.next.title).toBeTruthy();
    expect(r.stats).toHaveLength(9);
  });
  it('지면 그 막의 실패 글이 나오고 예고는 없다', () => {
    for (const no of [1, 2, 3] as const) {
      const r = report(act(no), false);
      expect(r.headline).toBe(CAMPAIGN.acts[no - 1]!.fail.headline);
      expect(r.finale).toBeUndefined();
    }
  });
});

describe('장면이 나오는 때', () => {
  it('막마다 시작 장면이 가장 먼저 나온다', () => {
    for (const no of [1, 2, 3] as const) expect(nextScene(no, act(no), new Dialogue())?.id).toBe(`a${no}-start`);
  });
  it('중계기를 하나 부술 때마다 그 장면이 하던 말을 끊고 나온다', () => {
    const s = act(2);
    const d = new Dialogue();
    d.play(nextScene(2, s, d)!, 0);
    for (const n of [1, 2, 3]) {
      const j = s.jammers.find((q) => q.alive)!;
      s.damageJammer(j, j.hp, s.player, j.def);
      d.stop(n * 10);
      s.time = n * 10 + 5;
      expect(nextScene(2, s, d)?.id).toBe(`a2-jam${n}`);
      d.play(nextScene(2, s, d)!, s.time);
    }
  });
  it('목표를 이루면 막을 닫는 장면이 나온다', () => {
    for (const no of [1, 2, 3] as const) {
      const s = act(no);
      const d = new Dialogue();
      for (const sc of CAMPAIGN.acts[no - 1]!.scenes) if (sc.id !== `a${no}-end`) d.played.push(sc.id);
      expect(nextScene(no, s, d)).toBeNull();
      s.completeAct();
      expect(nextScene(no, s, d)?.id).toBe(`a${no}-end`);
    }
  });
});
