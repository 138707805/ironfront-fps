import { describe, expect, it } from 'vitest';
import { ARMADA, FIELD, landingOf } from '../src/core/armada';
import { BEATS, Crisis, CRISIS, CRY, type CrisisEvent } from '../src/core/crisis';
import { Drop, DROP, WINGS } from '../src/core/drop';
import { PlaneHit, type HitEvent } from '../src/core/drophit';
import { HORDE, STICKS, SWARM, swarmAt } from '../src/core/horde';
import { mulberry32 } from '../src/core/math';

type Beat = { at: number; e: CrisisEvent | HitEvent | 'jump' };
/** 제7막 문 앞의 시간을 막과 똑같이 흘린다 */
function ride(sec: number, jumpAt = Infinity, dt = 1 / 60) {
  const drop = new Drop(mulberry32(3), CRISIS.drop);
  const hit = new PlaneHit();
  const crisis = new Crisis(hit);
  const log: Beat[] = [];
  let was = drop.phase;
  let peak = 0;
  for (let t = 0; t < sec; t += dt) {
    if (t >= jumpAt) drop.jump();
    drop.step(dt);
    for (const e of hit.step(dt, drop)) {
      log.push({ at: drop.time, e });
      if (e === 'bail') drop.jump(true);
    }
    for (const e of crisis.step(dt, drop.phase === 'plane')) log.push({ at: drop.time, e });
    drop.sag = crisis.lost;
    peak = Math.max(peak, crisis.shock);
    if (drop.phase !== was) log.push({ at: drop.time, e: 'jump' });
    was = drop.phase;
  }
  return { drop, hit, crisis, log, peak, when: (e: Beat['e']) => log.find((l) => l.e === e)?.at ?? -1 };
}
const gap = (a: { x: number; y: number; z: number }, b: { x: number; y: number; z: number }): number => Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z);

describe('기내 위급상황', () => {
  it('규칙의 기본 시간표는 그대로고 막이 켰을 때만 늦춘다', () => {
    expect([DROP.green, DROP.shove]).toEqual([5.6, 12]);
    const plain = new Drop(mulberry32(1));
    plain.step(DROP.green + 0.1);
    expect(plain.green).toBe(true);
    const held = new Drop(mulberry32(1), CRISIS.drop);
    held.step(DROP.green + 0.1);
    expect(held.green).toBe(false);
  });
  it('기내에서 보내는 시간이 8초에서 12초 사이다', () => {
    const { when } = ride(20);
    expect(when('jump')).toBeGreaterThanOrEqual(8);
    expect(when('jump')).toBeLessThanOrEqual(12);
    const quick = ride(20, 0);
    expect(quick.when('jump')).toBeGreaterThanOrEqual(8);
  });
  it('직격, 외침, 두 번째 포탄, 정전, 고도 경고, 초록 불, 강제 강하 순서로 온다', () => {
    const { log } = ride(20);
    const order = log.map((l) => l.e).filter((e) => e !== 'beep');
    expect(order).toEqual(['hit', 'cry', 'stall', 'burst', 'dark', 'low', 'burst', 'shout', 'bail', 'jump']);
  });
  it('외침은 정해진 한마디다', () => {
    expect(CRY).toBe('엔진 피격! 빨리 뛰어!');
  });
  it('걸음의 크기가 달라도 같은 일이 한 번씩만 일어난다', () => {
    for (const dt of [1 / 144, 1 / 30, 0.2]) {
      const n = ride(20, Infinity, dt).log.filter((l) => BEATS.some(([, e]) => e === l.e)).length;
      expect(n).toBe(BEATS.length);
    }
  });
  it('맞은 기체는 처지고, 초록 불까지 고도를 잃는다', () => {
    const { drop } = ride(8);
    expect(drop.phase).toBe('plane');
    expect(drop.alt).toBeLessThan(DROP.alt - 12);
    expect(drop.alt).toBeGreaterThan(DROP.alt - CRISIS.sag - 0.1);
  });
  it('폭발의 여운은 솟았다가 가라앉는다', () => {
    const r = ride(20);
    expect(r.peak).toBeCloseTo(1, 1);
    expect(r.crisis.shock).toBe(0);
  });
  it('뛰어내린 뒤에는 기내의 일이 더 벌어지지 않는다', () => {
    const hit = new PlaneHit();
    const c = new Crisis(hit);
    hit.step(2.3, { phase: 'plane', green: false });
    c.step(0.1, true);
    hit.step(3, { phase: 'fall', green: true });
    expect(c.step(0.1, false)).toEqual([]);
  });
  it('맞기 전에는 조용하다', () => {
    const c = new Crisis(new PlaneHit());
    expect([c.step(1, true), c.dark, c.lost, c.shock]).toEqual([[], false, 0, 0]);
  });
  it('초록 불 뒤 떠밀리기 전에 스스로 뛸 틈이 있다', () => {
    const { when } = ride(20);
    expect(when('bail') - when('shout')).toBeGreaterThan(2);
    expect(when('bail')).toBeLessThan(CRISIS.drop.shove);
  });
});

describe('하늘을 메우는 편대', () => {
  it('이전 편대에 더해 백 대가 넘게 늘었다', () => {
    expect(SWARM).toHaveLength(HORDE.vics * 3);
    expect(SWARM.length + ARMADA.length + WINGS.length + 1).toBeGreaterThan(200);
  });
  it('앞뒤와 좌우, 머리 위와 발밑에 모두 있다', () => {
    const near = (f: (s: (typeof SWARM)[number]) => boolean): number => SWARM.filter(f).length;
    expect(near((s) => s.x > 200)).toBeGreaterThan(30);
    expect(near((s) => s.x < -200)).toBeGreaterThan(30);
    expect(near((s) => s.z > 200)).toBeGreaterThan(20);
    expect(near((s) => s.z < -200)).toBeGreaterThan(20);
    expect(near((s) => s.y > 60 && Math.abs(s.z) < 360)).toBeGreaterThan(20);
    expect(near((s) => s.y < -20)).toBeGreaterThan(10);
  });
  it('땅에 닿을 만큼 낮은 기체는 없다', () => {
    expect(DROP.alt + Math.min(...SWARM.map((s) => s.y))).toBeGreaterThan(140);
  });
  it('내 기체와 기존 편대에 부딪히지 않는다', () => {
    const old = [{ x: 0, y: 0, z: 0 }, ...WINGS, ...ARMADA];
    for (const s of SWARM) for (const o of old) expect(gap(s, o)).toBeGreaterThan(HORDE.room);
  });
  it('편대끼리도 날개가 닿지 않는다', () => {
    SWARM.forEach((a, i) => SWARM.slice(i + 1).forEach((b) => expect(gap(a, b)).toBeGreaterThan(29)));
  });
  it('기체가 나아가도 하늘은 비지 않는다', () => {
    for (const planeX of [0, 400, 1300, 5200]) {
      const at = SWARM.map((s) => swarmAt(s, planeX, 0, 3));
      expect(Math.max(...at.map((p) => Math.abs(p.x)))).toBeLessThanOrEqual(HORDE.span);
      expect(at.filter((p) => Math.abs(p.x) < 500).length).toBeGreaterThan(30);
    }
  });
  it('같은 때에는 언제나 같은 자리다', () => {
    expect(SWARM.map((s) => swarmAt(s, 40, 10, 7))).toEqual(SWARM.map((s) => swarmAt(s, 40, 10, 7)));
  });
  it('낙하산은 한 줄씩 늘어지고 싸움터에는 내려앉지 않는다', () => {
    expect(STICKS.length).toBeGreaterThanOrEqual(HORDE.chutes);
    for (const d of STICKS) for (const p of [d, landingOf(d)]) expect(Math.abs(p.x) >= FIELD.clear.x || Math.abs(p.z) >= FIELD.clear.z).toBe(true);
    const [a, b] = [STICKS[0]!, STICKS[1]!];
    expect(Math.hypot(a.x - b.x, a.z - b.z)).toBeLessThan(26);
  });
});
