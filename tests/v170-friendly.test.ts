import { describe, expect, it } from 'vitest';
import { Bomber, BOMBER, crosses, FRIENDLY, MATES, scarOf, WING_LOSS, type BomberEvent } from '../src/core/bomber';
import { join } from '../src/core/drophit';
import { angleOf, anglesTo, sub } from '../src/core/flight';
import { Losses } from '../src/core/losses';
import { dirFromAngles, mulberry32 } from '../src/core/math';
import { CAMPAIGN10 } from '../src/story';

const fresh = (seed = 1): Bomber => new Bomber(mulberry32(seed));
const run = (b: Bomber, sec: number, each: () => void = () => {}): BomberEvent[] => {
  const log: BomberEvent[] = [];
  for (let t = 0; t < sec; t += 1 / 30) {
    each();
    b.step(1 / 30);
    log.push(...b.events.splice(0));
  }
  return log;
};
/** 그 동료를 겨눈 채 방아쇠를 당긴다 */
const shootAt = (b: Bomber, id: number) => (): void => {
  const to = anglesTo(BOMBER.eye, MATES[id]!);
  b.aim(to.yaw, to.pitch);
  Object.assign(b, b.want);
  b.trigger = !b.overheated;
};

describe('탄이 동료의 몸을 지나는지', () => {
  it.each(MATES.map((m, id) => [id, m] as const))('%i번 동료의 한가운데로 가는 탄은 맞는다', (_, m) => {
    expect(crosses(BOMBER.eye, { x: m.x * 2, y: m.y * 2 - BOMBER.eye.y, z: m.z * 2 - BOMBER.eye.z }, m)).toBe(true);
  });
  it('날개 끝까지 맞고, 그 밖은 비켜 간다', () => {
    const m = { x: 0, y: 0, z: 0 };
    const ray = (x: number, y: number, z: number): boolean => crosses({ x, y: y + 20, z }, { x, y: y - 20, z }, m);
    expect([ray(14, 0, -1.5), ray(-14, 0, -1.5), ray(0, 0, 13), ray(5, 0, 12)]).toEqual([true, true, true, true]);
    expect([ray(17, 0, 0), ray(8, 0, 8), ray(0, 0, 18), ray(0, 0, -20)]).toEqual([false, false, false, false]);
  });
  it('한 걸음에 몸을 통째로 뚫고 지나가도 놓치지 않는다', () => {
    expect(crosses({ x: 0, y: 0, z: 60 }, { x: 0, y: 0, z: -60 }, { x: 0, y: 0, z: 0 })).toBe(true);
    expect(crosses({ x: 0, y: 0, z: 60 }, { x: 0, y: 0, z: 40 }, { x: 0, y: 0, z: 0 })).toBe(false);
  });
});

describe('누적 손해', () => {
  it('멀쩡 → 연기 → 화재 → 추락의 차례다', () => {
    expect([0, FRIENDLY.smoke - 1, FRIENDLY.smoke, FRIENDLY.fire, FRIENDLY.max].map(scarOf)).toEqual(['', '', 'smoke', 'fire', 'down']);
  });
  it.each([0, 1, 2, 3])('%i번 동료를 쏘면 첫 발부터 알려지고, 연기와 화재를 거쳐 떨어진다', (id) => {
    const b = fresh();
    // 첫 파도가 오기 전, 하늘에는 동료뿐이다
    const log = run(b, 9, shootAt(b, id));
    const kinds = log.flatMap((e) => (e.t === 'friendlystage' ? [e.stage] : []));
    expect(log.find((e) => e.t === 'friendly')).toMatchObject({ id, damage: FRIENDLY.damage });
    expect(kinds).toEqual(['smoke', 'fire', 'down']);
    expect(b.friendly).toMatchObject({ downed: 1, failed: true });
    expect(b.friendly.damage[id]).toBe(FRIENDLY.max);
    expect([b.failed, b.done]).toEqual([true, false]);
  });
  it('기체마다 따로 센다', () => {
    const b = fresh();
    b.wound(1, 10);
    b.wound(3, 30);
    b.wound(1, 5);
    expect(b.friendly.damage).toEqual([0, 15, 0, 30]);
    expect(b.friendly.hits).toBe(3);
  });
  it('편대 내구도는 건드리지 않는다', () => {
    const b = fresh();
    b.wound(0, 70);
    expect(b.formation).toBe(BOMBER.formation);
  });
  it('떨어진 동료는 더 맞지 않고, 끝난 판도 더 바뀌지 않는다', () => {
    const b = fresh();
    expect(b.wound(2, FRIENDLY.max)).toBe(true);
    expect(b.gone.has(2)).toBe(true);
    expect([b.wound(2, 5), b.wound(0, 5), b.wound(9, 5)]).toEqual([false, false, false]);
    expect(b.friendly.hits).toBe(1);
  });
  it('추락은 실패 한 번으로 끝난다', () => {
    const b = fresh();
    b.wound(0, FRIENDLY.max);
    const log = run(b, 3);
    expect(log.filter((e) => e.t === 'fail')).toHaveLength(1);
    expect(b.firing).toBe(false);
  });
  it('적기에게 이미 떨어진 동료의 자리는 비어 있다', () => {
    const b = fresh();
    b.gone.add(0);
    run(b, 2, shootAt(b, 0));
    expect(b.friendly.hits).toBe(0);
  });
});

describe('동료를 쏘지 않으면 예전과 같다', () => {
  it('쏘지 않으면 손해가 없다', () => {
    const b = fresh(4);
    run(b, 12);
    expect(b.friendly).toEqual({ damage: [0, 0, 0, 0], hits: 0, downed: 0, failed: false });
  });
  it('빈 하늘로 쏘면 아무도 맞지 않는다', () => {
    const b = fresh(5);
    run(b, 3, () => {
      b.aim(0, 1.2);
      b.trigger = true;
    });
    expect(b.shotsFired).toBeGreaterThan(10);
    expect(b.friendly.hits).toBe(0);
  });
  it.each([1, 2, 3, 4, 5, 6])('총구가 동료를 향할 때 손을 떼는 사수는 끝까지 간다 (시드 %i)', (seed) => {
    const b = fresh(seed);
    run(b, 240, () => {
      const f = b.focus;
      const lead = f && b.lead(f);
      if (lead) {
        const to = anglesTo(BOMBER.eye, lead);
        b.aim(to.yaw, to.pitch);
      }
      const d = dirFromAngles(b.yaw, b.pitch);
      // 동료가 가리면 기다린다
      b.trigger = !!lead && lead.t < BOMBER.life && !b.overheated && !MATES.some((m) => angleOf(sub(m, BOMBER.eye), d) < 0.45);
    });
    expect(b.friendly.failed).toBe(false);
    expect(b.kills).toBeGreaterThan(8);
  });
  it('같은 씨앗이면 오사도 같다', () => {
    const play = (): number[] => {
      const b = fresh(7);
      run(b, 1.2, shootAt(b, 1));
      return [...b.friendly.damage, b.friendly.hits, b.shotsFired];
    };
    expect(play()).toEqual(play());
  });
});

describe('추락 연출과 문구', () => {
  it('정해진 적 격추와 내가 떨어뜨린 추락을 화면은 하나로 읽는다', () => {
    const felled = new Losses(MATES.map((_, id) => ({ id, at: Infinity, side: 1 as const, burn: 0.7, depth: 62 })));
    const fates = join(new Losses(WING_LOSS), felled);
    felled.step(30);
    expect(MATES.some((_, id) => felled.hit(id))).toBe(false);
    felled.strike(3);
    const log = Array.from({ length: 180 }, () => felled.step(1 / 30)).flat();
    expect(log.map((e) => e.t)).toEqual(['hit', 'fall', 'blast']);
    expect([fates.hit(3), fates.down(3), fates.hit(0)]).toEqual([true, true, false]);
    expect(fates.tumble(3)!.y).toBeLessThan(-55);
  });
  it('무전과 실패 문구가 준비되어 있다', () => {
    expect(CAMPAIGN10.friendly.hit).toEqual(['기장', '아군기를 쏘고 있어! 사격 중지!']);
    expect(CAMPAIGN10.friendlyFail.title).toBe('아군 오사로 호위 실패');
    expect(Object.keys(CAMPAIGN10.friendly)).toEqual(['hit', 'smoke', 'fire', 'down']);
  });
});
