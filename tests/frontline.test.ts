import { describe, expect, it } from 'vitest';
import { blankPoints, Frontline, STAGES, type Bases } from '../src/core/frontline';
import { BattleRecord, makeReport } from '../src/core/ending';
import { idleInput, Sim, SPAWN_IDS } from '../src/core/sim';
import { coast, coastNav, quietCoast } from './coast';
import { layout, nav, of, place, run } from './helpers';

const at = (x: number) => ({ x, y: 0, z: 0 });
const LINES: Bases[] = [0, 10, 20].map((x) => ({ ally: at(x), enemy: at(x + 15) }));
const line = () => new Frontline(blankPoints(), LINES);
const take = (f: Frontline): boolean => {
  Object.assign(f.open, { owner: 'ally', value: 1 });
  return f.advance();
};
const status = (f: Frontline) => f.stages().map((s) => s.status);
const allies = (s: Sim) => s.soldiers.filter((b) => b.brain && b.team === 'ally');

describe('전선 3단계', () => {
  it('해변, 돌파구, 절벽이 A, B, C에 차례로 놓이고 모두 적의 것으로 시작한다', () => {
    expect(STAGES.map((s) => [s.point, s.id, s.label])).toEqual([
      ['A', 'beach', '해변 교두보 확보'], ['B', 'breach', '방벽 돌파구 장악'], ['C', 'cliff', '절벽 관측소 점령'],
    ]);
    const f = line();
    expect(f.stage).toBe(1);
    expect(f.points.every((p) => p.owner === 'enemy' && p.value === -1)).toBe(true);
    expect(status(f)).toEqual(['open', 'locked', 'locked']);
  });
  it('열린 거점을 점령해야만 다음 단계로 간다', () => {
    const f = line();
    expect(f.advance()).toBe(false);
    f.open.owner = 'neutral';
    expect(f.advance()).toBe(false);
    f.points[1]!.owner = 'ally';
    expect(f.advance()).toBe(false);
    expect(f.stage).toBe(1);
    expect(take(f)).toBe(true);
    expect(f.stage).toBe(2);
    expect(f.open.id).toBe('B');
  });
  it('앞 단계를 넘기 전의 거점은 잠겨 있다', () => {
    const f = line();
    expect(['A', 'B', 'C'].map((id) => f.locked(id as 'A'))).toEqual([false, true, true]);
    take(f);
    expect(['A', 'B', 'C'].map((id) => f.locked(id as 'A'))).toEqual([false, false, true]);
  });
  it('단계마다 양 팀의 스폰이 다음 줄로 옮겨 간다', () => {
    const f = line();
    for (const bases of LINES) {
      expect(f.bases).toBe(bases);
      take(f);
    }
  });
  it('마지막 거점까지 점령하면 끝나고, 더 나아가지 않는다', () => {
    const f = line();
    take(f);
    take(f);
    expect(f.done).toBe(false);
    expect(take(f)).toBe(true);
    expect(f.done).toBe(true);
    expect(f.advance()).toBe(false);
    expect(f.stage).toBe(3);
    expect(status(f)).toEqual(['captured', 'captured', 'captured']);
  });
  it('교전 중인 단계와 점령 진행도를 알려 준다', () => {
    const f = line();
    Object.assign(f.open, { owner: 'neutral', value: 0, contested: true });
    expect(f.stages()[0]).toEqual({ point: 'A', id: 'beach', label: '해변 교두보 확보', status: 'contested', progress: 0.5, owner: 'neutral' });
    expect(f.stages()[1]).toMatchObject({ status: 'locked', progress: 0 });
  });
});

describe('해안 매치', () => {
  it('시가전에는 전선도 토치카도 없다', () => {
    const s = new Sim(layout, nav, 1);
    expect(s.front).toBeNull();
    expect(s.pillboxes).toEqual([]);
    expect(s.live).toEqual(s.points);
  });
  it('플레이어가 A에 서 있으면 기존 점령 규칙으로 1단계를 넘는다', () => {
    const s = quietCoast();
    s.pillboxes.forEach((b) => (b.active = false));
    place(s.player, s.points[0]!.x, s.points[0]!.z);
    const ev = run(s, 25);
    expect(of(ev, 'point').map((e) => e.ev.kind)).toEqual(['lost', 'captured']);
    expect(of(ev, 'stage')).toEqual([{ t: 'stage', stage: 2, done: false }]);
    expect(s.points[0]!.owner).toBe('ally');
  });
  it('잠긴 거점에는 아무리 서 있어도 점령되지 않는다', () => {
    const s = quietCoast();
    s.pillboxes.forEach((b) => (b.active = false));
    place(s.player, s.points[1]!.x, s.points[1]!.z);
    expect(of(run(s, 15), 'point')).toEqual([]);
    expect(s.points[1]).toMatchObject({ owner: 'enemy', value: -1 });
  });
  it('점령한 단계는 적이 되돌아와도 빼앗기지 않는다', () => {
    const s = quietCoast();
    s.captureStage();
    const foe = s.soldiers.find((b) => b.team === 'enemy')!;
    place(foe, s.points[0]!.x, s.points[0]!.z);
    foe.brain = null;
    run(s, 10);
    expect(s.points[0]).toMatchObject({ owner: 'ally', value: 1 });
    expect(s.front!.stage).toBe(2);
  });
  it('전선이 나아가면 아군과 적이 모두 새 줄에서 부활한다', () => {
    const s = new Sim(coast, coastNav, 3);
    for (const stage of [1, 2, 3]) {
      expect(s.front!.stage).toBe(stage);
      for (const b of s.soldiers) {
        s.spawn(b);
        const home = s.bases[b.team];
        expect(Math.hypot(b.x - home.x, b.z - home.z)).toBeLessThan(14);
        expect(Math.abs(b.y - home.y)).toBeLessThan(1);
      }
      if (stage < 3) s.captureStage();
    }
    expect(s.bases.ally.x).toBeGreaterThan(-43);
  });
  it('배치 선택은 점령한 단계까지만 열린다', () => {
    const s = quietCoast();
    s.player.alive = false;
    const open = () => s.spawnOptions().filter((o) => o.selectable).map((o) => o.id);
    expect(s.spawnOptions().map((o) => o.id)).toEqual(SPAWN_IDS);
    expect(open()).toEqual(['hq']);
    expect(s.pickSpawn('a')).toBe(false);
    expect(s.spawnOptions().map((o) => o.reason)).toEqual(['', '적 점령 중', '앞 단계 먼저', '앞 단계 먼저']);
    s.captureStage();
    expect(open()).toEqual(['hq', 'a']);
    expect(s.pickSpawn('a')).toBe(true);
    s.captureStage();
    expect(open()).toEqual(['hq', 'a', 'b']);
  });
  it('마지막 단계를 점령하면 바로 승리하고 해안 엔딩이 나온다', () => {
    const s = quietCoast();
    s.captureStage(3);
    expect(s.front!.done).toBe(true);
    s.step(1 / 60, idleInput());
    expect(s.winner).toBe('ally');
    expect(makeReport(true, s, new BattleRecord()).headline).toBe('절벽 관측소 점령, 바닷길 개방');
  });
  it('공격 명령은 언제나 열린 거점을 가리키고, 전선을 따라 옮겨 간다', () => {
    const s = new Sim(coast, coastNav, 5);
    expect(s.command('attack', 'C').point).toBe('A');
    s.captureStage();
    expect(s.order).toMatchObject({ type: 'attack', point: 'B' });
    expect(s.command('attack').point).toBe('B');
  });
  it('따라오기 명령을 받은 분대는 플레이어 곁으로 모인다', () => {
    const s = quietCoast();
    s.captureStage();
    const mates = allies(s);
    mates.forEach((b) => s.spawn(b));
    place(s.player, 2, 0);
    s.pillboxes.forEach((b) => (b.active = false));
    s.command('follow');
    run(s, 14);
    const near = mates.filter((b) => Math.hypot(b.x - s.player.x, b.z - s.player.z) < 14);
    expect(near.length).toBeGreaterThanOrEqual(4);
  });
  it('봇들은 스스로 해변을 두고 싸우고 티켓은 전사로만 줄어든다', () => {
    const s = new Sim(coast, coastNav, 2);
    let kills = 0;
    for (let i = 0; i < 60 * 30; i++) {
      s.step(1 / 30, idleInput());
      kills += of(s.events, 'kill').length;
      s.events.length = 0;
    }
    expect(kills).toBeGreaterThan(5);
    expect(400 - s.tickets.ally - s.tickets.enemy).toBeCloseTo(kills);
  });
});
