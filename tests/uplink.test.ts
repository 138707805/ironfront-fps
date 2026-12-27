import { describe, expect, it } from 'vitest';
import { Sim } from '../src/core/sim';
import { Uplink, UPLINK_SEC } from '../src/core/uplink';
import { coast, coastNav } from './coast';
import { of, run } from './helpers';

const act3 = (): Sim => {
  const s = new Sim(coast, coastNav, 1, false, undefined, 3);
  for (const b of s.soldiers) if (b.brain) Object.assign(b, { alive: false, respawnT: Infinity });
  return s;
};

describe('지원 요청 송신', () => {
  it('열리기 전에는 시작할 수 없다', () => {
    const u = new Uplink();
    expect(u.start()).toBe(false);
    u.open();
    expect(u.state()).toEqual({ visible: true, active: false, progress: 0, duration: 6, done: false });
    expect(u.start()).toBe(true);
  });
  it('6초 동안 차오르고 끝나는 걸음에만 true를 준다', () => {
    const u = new Uplink();
    u.open();
    u.start();
    expect(u.step(UPLINK_SEC / 2)).toBe(false);
    expect(u.progress).toBeCloseTo(0.5);
    expect(u.step(UPLINK_SEC)).toBe(true);
    expect(u.state()).toMatchObject({ active: false, progress: 1, done: true });
    expect(u.step(1)).toBe(false);
  });
  it('도는 동안이나 끝난 뒤에 다시 눌러도 처음으로 돌아가지 않는다', () => {
    const u = new Uplink();
    u.open();
    u.start();
    u.step(2);
    expect(u.start()).toBe(false);
    expect(u.elapsed).toBe(2);
    u.step(9);
    expect(u.start()).toBe(false);
  });
  it('시작하지 않으면 시간이 흘러도 차지 않는다', () => {
    const u = new Uplink();
    u.open();
    u.step(100);
    expect(u.progress).toBe(0);
  });
  it('C를 점령해야 송신기가 열리고, 다른 막에서는 열리지 않는다', () => {
    const s = act3();
    expect(s.startUplink()).toBe(false);
    s.captureStage(3);
    expect(s.uplink.visible).toBe(true);
    const free = new Sim(coast, coastNav, 1);
    free.captureStage(3);
    expect([free.uplink.visible, free.startUplink()]).toEqual([false, false]);
  });
  it('시작과 끝을 한 번씩 알린다', () => {
    const s = act3();
    s.captureStage(3);
    s.startUplink();
    expect(s.startUplink()).toBe(false);
    expect(of(run(s, UPLINK_SEC + 0.5), 'uplink').map((e) => e.done)).toEqual([false, true]);
  });
  it('송신하는 동안 증원이 끊긴 적도 다시 몰려온다', () => {
    const s = new Sim(coast, coastNav, 1, false, undefined, 3);
    s.captureStage(3);
    s.tickets.enemy = 0;
    for (const b of s.soldiers) if (b.team === 'enemy') Object.assign(b, { alive: false, respawnT: 9 });
    s.startUplink();
    run(s, 0.1);
    expect(s.soldiers.filter((b) => b.team === 'enemy' && b.alive && !b.garrison)).toHaveLength(8);
  });
  it('점령한 관측소는 송신 중에 되빼앗기지 않는다', () => {
    const s = act3();
    s.captureStage(3);
    s.startUplink();
    const foe = s.soldiers.find((b) => b.team === 'enemy')!;
    const c = s.points[2]!;
    Object.assign(foe, { x: c.x, y: c.y, z: c.z, alive: true });
    s.frozen = true;
    run(s, 4);
    expect(c.owner).toBe('ally');
  });
});
