import { describe, expect, it } from 'vitest';
import { BattleRecord, makeReport } from '../src/core/ending';
import { yawTo } from '../src/core/math';
import type { Sim } from '../src/core/sim';
import { ENDINGS } from '../src/story';
import { find, flat, place, quiet, run } from './helpers';

const tally = (s: Sim, sec: number, over = {}, rec = new BattleRecord()): BattleRecord => {
  for (const e of run(s, sec, over)) rec.add(e, s);
  return rec;
};
const foe = (s: Sim, i = 0) => s.soldiers.filter((b) => b.team === 'enemy')[i]!;
const drain = (s: Sim, rec: BattleRecord): void => {
  for (const e of s.events.splice(0)) rec.add(e, s);
};

describe('전투 기록', () => {
  it('맞힌 발사와 빗나간 발사로 명중률을 낸다', () => {
    const s = quiet();
    s.frozen = true;
    place(s.player, -10, 2);
    place(foe(s), 2, 2, 0.35);
    foe(s).hp = 1e6;
    const rec = tally(s, 0.5, { yaw: yawTo(1, 0), pitch: -0.03, fire: true, ads: true });
    const { shots } = rec;
    expect(shots).toBeGreaterThan(2);
    expect(rec).toMatchObject({ landed: shots, accuracy: 100 });
    tally(s, 0.5, { yaw: yawTo(1, 0), pitch: 1.2, fire: true, ads: true }, rec);
    expect(rec.shots).toBeGreaterThan(shots);
    expect(rec.accuracy).toBe(Math.round((shots / rec.shots) * 100));
  });
  it('산탄은 여러 펠릿이 맞아도 한 발로 센다', () => {
    const s = quiet();
    s.frozen = true;
    place(s.player, -4, 2);
    place(foe(s), 1, 2, 0.35);
    s.player.loadout.switchTo(2);
    run(s, 0.6, { yaw: yawTo(1, 0) });
    expect(tally(s, 0.02, { yaw: yawTo(1, 0), fire: true })).toMatchObject({ shots: 1, landed: 1 });
  });
  it('봇의 사격과 파괴는 세지 않고, 연쇄로 부서진 것은 일으킨 사람의 몫이다', () => {
    const s = quiet();
    const rec = new BattleRecord();
    place(s.player, 70, -50);
    const crate = find(s, 'crate');
    s.damageCover(crate, 999, foe(s), { x: 0, y: 0, z: 0 });
    drain(s, rec);
    expect(rec.covers).toBe(0);
    const before = s.covers.filter((c) => c.broken).length;
    const a = find(s, 'barrel', (c) => s.covers.some((o) => o !== c && o.def.kind === 'barrel' && flat(o, c) < 1.5));
    s.damageCover(a, 999, s.player, { x: 0, y: 0, z: 0 });
    drain(s, rec);
    tally(s, 1, {}, rec);
    expect(rec.covers).toBeGreaterThanOrEqual(2);
    expect(rec.covers).toBe(s.covers.filter((c) => c.broken).length - before);
  });
  it('아군 거점 안의 적을 쓰러뜨려야 방어로 친다', () => {
    const s = quiet();
    const rec = new BattleRecord();
    const kill = (x: number, z: number): void => {
      place(foe(s), x, z);
      s.damage(foe(s), 9999, s.player, true, 'rifle');
      drain(s, rec);
    };
    kill(0, 5);
    expect(rec).toMatchObject({ defends: 0, headshots: 1, bestStreak: 1 });
    s.points[1]!.owner = 'ally';
    kill(0, 5);
    kill(40, 0);
    expect(rec).toMatchObject({ defends: 1, headshots: 3, bestStreak: 3 });
  });
});

describe('작전 엔딩 리포트', () => {
  it('승리와 패배에 맞는 헤드라인과 노바의 에필로그를 붙인다', () => {
    const s = quiet();
    for (const win of [true, false]) {
      const { headline, epilogue } = ENDINGS[win ? 'win' : 'lose'];
      expect(makeReport(win, s, new BattleRecord())).toMatchObject({ win, headline, epilogue: { by: '노바', text: epilogue } });
    }
  });
  it('아무것도 하지 않은 라운드는 0을 그대로 보여 준다', () => {
    const stats = Object.fromEntries(makeReport(false, quiet(), new BattleRecord()).stats);
    expect(stats).toEqual({
      처치: '0', 사망: '0', 명중률: '0%', '거점 점령': '0', '거점 방어': '0', '파괴한 엄폐물': '0', 헤드샷: '0', '최고 연속 처치': '0', '남은 티켓': '200 : 200',
    });
  });
  it('실제 라운드 값을 담고 기존 통계 네 가지를 유지한다', () => {
    const s = quiet();
    Object.assign(s.player, { kills: 7, deaths: 2 });
    Object.assign(s.tickets, { ally: 41.2, enemy: 0 });
    s.captures = 3;
    const rec = Object.assign(new BattleRecord(), { shots: 8, landed: 3, covers: 5, defends: 4, headshots: 2, bestStreak: 3 });
    expect(Object.fromEntries(makeReport(true, s, rec).stats)).toMatchObject({
      처치: '7', 사망: '2', '거점 점령': '3', '남은 티켓': '42 : 0', 명중률: '38%', '파괴한 엄폐물': '5', '거점 방어': '4', 헤드샷: '2', '최고 연속 처치': '3',
    });
  });
});
