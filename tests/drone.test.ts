import { describe, expect, it } from 'vitest';
import { Drone, DRONE_FULL, DRONE_TIME, GAIN } from '../src/core/drone';
import { Radio } from '../src/core/radio';
import { Sim } from '../src/core/sim';
import { layout, nav, of, place, quiet, run } from './helpers';

const foes = (s: Sim) => s.soldiers.filter((b) => b.team === 'enemy');
const kill = (s: Sim, i = 0): void => {
  place(foes(s)[i]!, 60, 30);
  s.damage(foes(s)[i]!, 9999, s.player, false, 'rifle');
};

describe('정찰 드론', () => {
  it('게이지는 3에서 가득 차고 더 넘치지 않는다', () => {
    const d = new Drone();
    d.gain(GAIN.kill);
    expect([d.charge, d.ready]).toEqual([1, false]);
    d.gain(GAIN.point);
    expect([d.charge, d.ready]).toEqual([DRONE_FULL, true]);
    d.gain(5);
    expect(d.charge).toBe(3);
  });
  it('가득 차기 전에는 뜨지 않는다', () => {
    const s = quiet();
    s.drone.gain(2);
    expect(s.launchDrone()).toBe(false);
    expect(s.drone.active).toBe(false);
    expect(of(s.events, 'drone')).toHaveLength(0);
  });
  it('띄우면 게이지를 비우고, 떠 있는 동안 다시 띄울 수 없다', () => {
    const s = quiet();
    s.drone.gain(3);
    expect(s.launchDrone()).toBe(true);
    expect([s.drone.charge, s.drone.remaining, s.drone.active]).toEqual([0, DRONE_TIME, true]);
    s.drone.gain(3);
    expect(s.drone.ready).toBe(false);
    expect(s.launchDrone()).toBe(false);
  });
  it('8초 뒤에 스스로 끝나고, 호출과 종료를 한 번씩 알린다', () => {
    expect(DRONE_TIME).toBe(8);
    const s = quiet();
    s.drone.gain(3);
    s.launchDrone();
    const ev = [...s.events.splice(0), ...run(s, 7.9)];
    expect(s.drone.active).toBe(true);
    ev.push(...run(s, 0.2));
    expect([s.drone.active, s.drone.remaining]).toEqual([false, 0]);
    expect(of(ev, 'drone').map((e) => e.on)).toEqual([true, false]);
  });
  it('활성 중에는 벽 뒤를 포함해 살아 있는 적 전원을 비춘다', () => {
    const s = new Sim(layout, nav, 1);
    expect(s.drone.scans(s.soldiers)).toEqual([]);
    s.drone.gain(3);
    s.launchDrone();
    expect(s.drone.scans(s.soldiers)).toHaveLength(8);
    kill(s);
    const seen = s.drone.scans(s.soldiers);
    expect(seen).toHaveLength(7);
    expect(seen.every((e) => e.team === 'enemy' && e.alive)).toBe(true);
    Object.assign(seen[0]!, { x: 12, z: -7 });
    expect(s.drone.scans(s.soldiers)[0]).toMatchObject({ x: 12, z: -7 });
  });
  it('처치는 1, 아군 거점 안의 적을 처치한 방어는 2를 채운다', () => {
    const s = quiet();
    kill(s);
    expect(s.drone.charge).toBe(1);
    const b = s.points[1]!;
    b.owner = 'ally';
    place(foes(s)[1]!, b.x, b.z);
    s.damage(foes(s)[1]!, 9999, s.player, false, 'rifle');
    expect(s.drone.charge).toBe(3);
  });
  it('플레이어가 들어가 있던 거점을 점령하면 2를 채운다', () => {
    const s = quiet();
    place(s.player, s.points[1]!.x + 5, s.points[1]!.z + 5);
    run(s, 30);
    expect(s.points[1]!.owner).toBe('ally');
    expect(s.drone.charge).toBe(GAIN.point);
  });
  it('동료의 처치로는 차지 않는다', () => {
    const s = quiet();
    const mate = s.soldiers.find((b) => b.brain && b.team === 'ally')!;
    place(foes(s)[0]!, 60, 30);
    s.damage(foes(s)[0]!, 9999, mate, false, 'rifle');
    expect(s.drone.charge).toBe(0);
  });
  it('호출과 종료에 무전이 한 줄씩 나간다', () => {
    const s = quiet();
    const r = new Radio();
    s.drone.gain(3);
    s.launchDrone();
    const heard: string[] = [];
    for (const e of [...s.events.splice(0), ...run(s, 8.1)]) {
      r.hear(e, s);
      const t = r.update(s.time);
      if (t) heard.push(t.kind);
    }
    for (let t = s.time; t < s.time + 4; t += 0.1) {
      const q = r.update(t);
      if (q) heard.push(q.kind);
    }
    expect(heard).toEqual(['droneUp', 'droneDown']);
  });
});
