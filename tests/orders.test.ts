import { describe, expect, it } from 'vitest';
import { Radio } from '../src/core/radio';
import { idleInput, Sim } from '../src/core/sim';
import { FOLLOW_RANGE, memberState, orderOfKey, ORDERS, orderText, squadOf, targetPoint, type Order } from '../src/core/squad';
import { SQUADS } from '../src/story';
import { layout, nav, of, place, quiet, run } from './helpers';

/** 적을 치워 아군 분대의 움직임만 보는 매치. 플레이어는 무적이고 가만히 서 있다. */
const drill = (seed = 5): Sim => {
  const s = new Sim(layout, nav, seed);
  for (const e of s.soldiers) if (e.team === 'enemy') Object.assign(e, { alive: false, respawnT: Infinity });
  return s;
};
const squad = (s: Sim) => s.soldiers.filter((b) => b.brain && b.team === 'ally');
const point = (s: Sim, id: string) => s.points.find((p) => p.id === id)!;
const inside = (s: Sim, id: string): number => squad(s).filter((b) => Math.hypot(b.x - point(s, id).x, b.z - point(s, id).z) <= point(s, id).r).length;

describe('분대 명령', () => {
  it('숫자키 1~5가 집결, A·B·C 공격, 방어 순서로 이어진다', () => {
    expect([1, 2, 3, 4, 5].map((n) => orderOfKey(`Digit${n}`)?.id)).toEqual(['follow', 'attack-a', 'attack-b', 'attack-c', 'defend']);
    for (const code of ['Digit0', 'Digit6', 'KeyG', 'Numpad1']) expect(orderOfKey(code)).toBeUndefined();
  });
  it('명령마다 읽을 이름이 있고, 거점 명령에는 거점이 함께 나온다', () => {
    const text = (type: Order['type'], p: Order['point']): string => orderText({ type, point: p, since: 0 });
    expect([text('follow', null), text('attack', 'B'), text('defend', 'A')]).toEqual(['집결', 'B 공격', 'A 방어']);
    expect(new Set(ORDERS.map((o) => o.label)).size).toBe(5);
  });
  it('매치를 시작할 때는 명령이 없고 분대원 여섯이 스스로 움직인다', () => {
    const s = drill();
    expect(s.order).toBeNull();
    expect(squadOf(s).map((m) => m.callsign)).toEqual(SQUADS.ally.map((m) => m.callsign));
    expect(squadOf(s).every((m) => m.alive && m.state === 'free')).toBe(true);
  });
  it('새 명령이 이전 명령을 대신하고, 내린 시각과 함께 알려진다', () => {
    const s = drill();
    s.command('attack', 'C');
    run(s, 1);
    s.command('follow');
    expect(s.order).toEqual({ type: 'follow', point: null, since: s.time });
    expect(s.order!.since).toBeCloseTo(1, 1);
    expect(of(s.events, 'order').map((e) => e.order.type)).toEqual(['follow']);
  });
  it('거점을 비운 방어는 마지막 명령 거점을, 없으면 가까운 아군·중립 거점을 지킨다', () => {
    const s = drill();
    place(s.player, point(s, 'B').x, point(s, 'B').z);
    point(s, 'B').owner = 'enemy';
    expect(targetPoint('defend', undefined, null, s.points, s.player)).not.toBe('B');
    expect(targetPoint('defend', undefined, 'B', s.points, s.player)).toBe('B');
    s.command('attack', 'C');
    expect(s.command('defend').point).toBe('C');
    expect(s.command('defend', 'A').point).toBe('A');
  });
  it('거점을 비운 공격은 아직 아군 것이 아닌 가까운 거점을 고른다', () => {
    const s = drill();
    place(s.player, point(s, 'A').x, point(s, 'A').z);
    expect(s.command('attack').point).toBe('A');
    point(s, 'A').owner = 'ally';
    expect(s.command('attack').point).not.toBe('A');
  });
  it.each(['A', 'B', 'C'] as const)('%s 공격을 받으면 분대가 그 거점으로 가서 점령한다', (id) => {
    const s = drill();
    s.command('attack', id);
    for (let t = 0; t < 60 && point(s, id).owner !== 'ally'; t++) run(s, 1);
    expect(point(s, id).owner).toBe('ally');
    run(s, 8);
    expect(inside(s, id)).toBeGreaterThanOrEqual(4);
    expect(squadOf(s).filter((m) => m.state === 'hold').length).toBeGreaterThanOrEqual(4);
  });
  it('방어하는 동안에는 다른 거점이 비어 있어도 자리를 지킨다', () => {
    const s = drill();
    s.command('defend', 'A');
    run(s, 40);
    expect(point(s, 'A').owner).toBe('ally');
    let least = 6;
    for (let t = 0; t < 20; t++) {
      run(s, 1);
      least = Math.min(least, inside(s, 'A'));
    }
    expect(least).toBeGreaterThanOrEqual(4);
    expect([point(s, 'B').owner, point(s, 'C').owner]).toEqual(['neutral', 'neutral']);
  });
  it('집결을 받으면 플레이어가 옮겨 가도 곁으로 따라온다', () => {
    const s = drill();
    s.command('follow');
    const gather = (): number => squad(s).filter((b) => Math.hypot(b.x - s.player.x, b.z - s.player.z) <= FOLLOW_RANGE + 3).length;
    for (const [x, z] of [[-30, 0], [10, 14]] as const) {
      place(s.player, x, z);
      run(s, 25);
      expect(gather()).toBeGreaterThanOrEqual(5);
    }
    expect(squadOf(s).some((m) => m.state === 'follow')).toBe(true);
  });
  it('명령은 적 분대의 판단에 영향을 주지 않는다', () => {
    const s = new Sim(layout, nav, 3);
    s.command('attack', 'A');
    const foe = s.soldiers.find((b) => b.team === 'enemy')!;
    expect(memberState(s, foe)).toBe('free');
  });
  it('쓰러진 분대원은 쓰러짐으로 표시되고, 부활하면 명령을 이어받는다', () => {
    const s = drill();
    s.command('attack', 'C');
    const [first] = squad(s);
    s.damage(first!, 9999, s.soldiers.find((b) => b.team === 'enemy')!, false, 'rifle');
    expect(squadOf(s)[0]).toEqual({ callsign: first!.name, alive: false, state: 'down' });
    first!.respawnT = 0;
    run(s, 0.1);
    expect(squadOf(s)[0]!.state).toBe('move');
  });
  it('명령을 내리면 종류에 맞는 분대 무전이 바로 뜬다', () => {
    for (const [type, kind] of [['follow', 'orderFollow'], ['attack', 'orderAttack'], ['defend', 'orderDefend']] as const) {
      const s = drill();
      const r = new Radio();
      s.command(type, 'B');
      s.step(1 / 60, idleInput());
      for (const e of s.events) r.hear(e, s);
      expect(r.update(s.time)?.kind).toBe(kind);
    }
  });
  it('명령을 연달아 바꾸면 기다리던 옛 응답 대신 마지막 응답만 남는다', () => {
    const s = quiet();
    const r = new Radio();
    s.command('attack', 'A');
    s.command('defend', 'A');
    for (const e of s.events) r.hear(e, s);
    expect(r.queue.map((q) => q.kind)).toEqual(['orderDefend']);
  });
});
