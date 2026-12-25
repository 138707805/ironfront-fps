import { describe, expect, it } from 'vitest';
import { BattleRecord } from '../src/core/ending';
import { CLOSE_RANGE, closeShake, HITSTOP, Hitstop, streakLabel, WIN_STREAK, winLabel } from '../src/core/feedback';
import { Radio } from '../src/core/radio';
import { makeScoreboard } from '../src/core/scoreboard';
import { Sim } from '../src/core/sim';
import { layout, nav, of, place, quiet } from './helpers';

const foes = (s: Sim) => s.soldiers.filter((b) => b.team === 'enemy');
/** 플레이어가 i번째 적을 다시 세워 쓰러뜨린다 */
const kill = (s: Sim, i = 0, head = false): void => {
  place(foes(s)[i]!, 60, 30);
  s.damage(foes(s)[i]!, 9999, s.player, head, 'rifle');
};
const fall = (s: Sim): void => s.damage(s.player, 9999, foes(s)[0]!, false, 'rifle');

describe('연승', () => {
  it('쓰러지지 않고 다섯을 처치하면 연승이 되고, 다섯마다 알린다', () => {
    const s = quiet();
    for (let i = 0; i < 4; i++) kill(s, i);
    expect([s.run, winLabel(s.run), of(s.events, 'winstreak').length]).toEqual([4, '', 0]);
    kill(s, 4);
    expect([s.run, winLabel(s.run)]).toEqual([WIN_STREAK, '연승']);
    for (let i = 0; i < 6; i++) kill(s, i);
    expect(of(s.events, 'winstreak').map((e) => e.run)).toEqual([5, 10]);
  });
  it('4초 제한이 있는 연속 처치와 달리 시간이 지나도 이어진다', () => {
    const s = quiet();
    for (let i = 0; i < 5; i++) {
      kill(s, i);
      s.time += 10;
    }
    expect(s.run).toBe(5);
    expect(s.streak.at(s.time)).toBe(0);
    expect([2, 3, 4, 5].map(streakLabel)).toEqual(['더블킬', '트리플킬', '멀티킬', '에이스']);
  });
  it('쓰러지면 처음부터 다시 센다', () => {
    const s = quiet();
    for (let i = 0; i < 5; i++) kill(s, i);
    fall(s);
    expect([s.run, winLabel(s.run)]).toEqual([0, '']);
  });
  it('연승에 닿으면 무전이 한 줄 나간다', () => {
    const s = quiet();
    const r = new Radio();
    for (let i = 0; i < 5; i++) {
      kill(s, i);
      s.time += 6;
    }
    for (const e of of(s.events, 'winstreak')) r.hear(e, s);
    expect(r.update(s.time)?.kind).toBe('winstreak');
  });
});

describe('점수판', () => {
  it('두 팀 전원이 처치 많은 순서로 서고, 내 줄이 표시된다', () => {
    const s = new Sim(layout, nav, 2);
    kill(s, 0);
    kill(s, 1);
    const b = makeScoreboard(s, new BattleRecord());
    expect([b.ally.length, b.enemy.length]).toEqual([7, 8]);
    expect(b.ally[0]).toEqual({ name: '나', kills: 2, deaths: 0, alive: true, me: true });
    expect([...b.ally, ...b.enemy].filter((r) => r.me)).toHaveLength(1);
    expect(b.enemy.filter((r) => !r.alive && r.deaths === 1)).toHaveLength(2);
  });
  it('처치가 같으면 덜 쓰러진 쪽이 위에 온다', () => {
    const s = quiet();
    const [a, b] = foes(s);
    Object.assign(a!, { kills: 3, deaths: 4 });
    Object.assign(b!, { kills: 3, deaths: 1 });
    expect(makeScoreboard(s, new BattleRecord()).enemy.slice(0, 2).map((r) => r.name)).toEqual([b!.name, a!.name]);
  });
  it('거점 현황과 티켓, 내 전투 기록을 함께 담는다', () => {
    const s = quiet();
    const rec = new BattleRecord();
    s.points[1]!.owner = 'ally';
    s.points[1]!.value = 1;
    kill(s, 0, true);
    fall(s);
    for (const e of s.events) rec.add(e, s);
    const b = makeScoreboard(s, rec);
    expect(b.points.map((p) => p.owner)).toEqual(['neutral', 'ally', 'neutral']);
    expect(b.tickets).toEqual({ ally: 199, enemy: 199 });
    expect(b.mine).toEqual({ kills: 1, deaths: 1, accuracy: 0, headshots: 1, captures: 0, defends: 0, bestStreak: 1 });
  });
  it('분대원 여섯의 생존과 상태가 나온다', () => {
    const { squad } = makeScoreboard(quiet(), new BattleRecord());
    expect(squad).toHaveLength(6);
    expect(squad.every((m) => !m.alive && m.state === 'down')).toBe(true);
  });
});

describe('타격감', () => {
  it('명중은 30ms, 처치는 50ms 동안 시간이 거의 멎는다', () => {
    expect([HITSTOP.hit, HITSTOP.kill]).toEqual([30, 50]);
    for (const kill of [false, true]) {
      const h = new Hitstop();
      h.add(kill);
      const real = 0.1;
      const stop = (kill ? 50 : 30) / 1000;
      expect(h.step(real)).toBeCloseTo(real - stop * 0.9, 5);
      expect([h.left, h.last]).toEqual([0, stop * 1000]);
      expect(h.step(real)).toBeCloseTo(real, 5);
    }
  });
  it('연사로 계속 맞혀도 느려지는 시간은 전체의 15%를 넘지 않는다', () => {
    const h = new Hitstop();
    let game = 0;
    for (let i = 0; i < 300; i++) {
      if (i % 5 === 0) h.add(false);
      game += h.step(1 / 60);
    }
    expect(game).toBeGreaterThan(5 * 0.85);
    expect(game).toBeLessThan(5);
  });
  it('8m 안에서 맞힐 때만 화면이 흔들리고, 가까울수록 크다', () => {
    expect(CLOSE_RANGE).toBe(8);
    expect(closeShake(8.1)).toBe(0);
    expect(closeShake(7)).toBeGreaterThan(0);
    expect(closeShake(1)).toBeGreaterThan(closeShake(7));
    expect(closeShake(0)).toBeLessThanOrEqual(1);
  });
});
