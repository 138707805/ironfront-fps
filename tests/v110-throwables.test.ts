import { describe, expect, it } from 'vitest';
import { AntitankMission, buildCrossroads } from '../src/core/antitank';
import { FLASH } from '../src/core/flash';
import { FIRE } from '../src/core/incendiary';
import { idleInput, makeNav, MAX_GRENADES, Sim } from '../src/core/sim';
import { SMOKE } from '../src/core/smoke';
import { cycleThrowable, isThrowable, throwableAt, THROWABLES, THROWABLE_ORDER, type ThrowableId } from '../src/core/throwables';
import { SMOKE_KEY } from '../src/input';
import { orderOfKey } from '../src/core/squad';
import { slotOfKey } from '../src/core/weapons';
import { of, place, quiet, run } from './helpers';

const field = buildCrossroads();
const fieldNav = makeNav(field);
/** 총을 들지 않는 대전차전 */
const armor = (): { s: Sim; m: AntitankMission } => {
  const m = new AntitankMission();
  const s = new Sim(field, fieldNav, 5, false, undefined, 0, m);
  m.setup(s);
  return { s, m };
};
const solo = (id: ThrowableId): Sim => {
  const s = quiet();
  place(s.player, 0, 0);
  s.throwable = id;
  return s;
};

describe('투척무기 목록', () => {
  it('수류탄 → 연막탄 → 섬광탄 → 소이탄 → 수류탄으로 돈다', () => {
    const seen: ThrowableId[] = ['grenade'];
    for (let i = 0; i < 4; i++) seen.push(cycleThrowable(seen.at(-1)!, 1));
    expect(seen).toEqual(['grenade', 'smoke', 'flash', 'incendiary', 'grenade']);
  });
  it('휠을 반대로 돌리면 거꾸로 돈다', () => {
    expect(cycleThrowable('grenade', -1)).toBe('incendiary');
    expect(cycleThrowable('flash', -1)).toBe('smoke');
  });
  it('휠을 세게 돌려도 한 칸씩만 넘어간다', () => {
    expect(cycleThrowable('grenade', 120)).toBe('smoke');
    expect(cycleThrowable('grenade', 0)).toBe('grenade');
  });
  it('번호로 짚고, 범위를 벗어나도 돌아서 짚는다', () => {
    expect([0, 1, 2, 3].map(throwableAt)).toEqual([...THROWABLE_ORDER]);
    expect(throwableAt(4)).toBe('grenade');
    expect(throwableAt(-1)).toBe('incendiary');
  });
  it('이름과 처음 들고 나가는 수가 정해져 있다', () => {
    expect(THROWABLE_ORDER.map((id) => THROWABLES[id].label)).toEqual(['수류탄', '연막탄', '섬광탄', '소이탄']);
    expect(THROWABLE_ORDER.map((id) => THROWABLES[id].count)).toEqual([MAX_GRENADES, SMOKE.count, 2, 2]);
    expect(THROWABLES.flash.cooldown).toBe(FLASH.cooldown);
  });
  it('모르는 이름은 투척무기가 아니다', () => {
    expect(isThrowable('flash')).toBe(true);
    expect(['toString', '', null, 3].some(isThrowable)).toBe(false);
  });
});

describe('키', () => {
  it('5번은 선택 키이고, 총이나 분대 명령의 번호와 겹치지 않는다', () => {
    expect(SMOKE_KEY).toBe('Digit5');
    expect(slotOfKey(SMOKE_KEY)).toBe(-1);
    for (const k of ['Digit6', 'Digit7', 'KeyG', 'KeyQ']) expect([slotOfKey(k), orderOfKey(k)], k).toEqual([-1, undefined]);
  });
  it('가만히 있는 입력에는 투척이 없다', () => {
    expect(idleInput().throw).toBe(false);
  });
});

describe('고른 것 던지기', () => {
  it('처음에는 수류탄을 들고 있다', () => {
    const s = quiet();
    expect(s.throwable).toBe('grenade');
    expect(s.throwCounts).toEqual({ grenade: 2, smoke: SMOKE.count, flash: 2, incendiary: 2 });
  });
  for (const id of THROWABLE_ORDER) {
    it(`throw 펄스는 ${THROWABLES[id].label}을 하나 던지고 다른 것은 건드리지 않는다`, () => {
      const s = solo(id);
      const before = s.throwCounts;
      s.step(1 / 60, { ...idleInput(), throw: true });
      expect(s.throwCounts).toEqual({ ...before, [id]: before[id] - 1 });
      expect([s.grenades.length, s.smoke.cans.length, s.flash.cans.length, s.fire.cans.length]).toEqual(THROWABLE_ORDER.map((o) => (o === id ? 1 : 0)));
    });
  }
  it('펄스는 한 틱에 한 번만 듣고 꺼진다', () => {
    const s = solo('grenade');
    const i = { ...idleInput(), throw: true };
    s.step(1 / 60, i);
    expect(i.throw).toBe(false);
    s.step(1 / 60, i);
    expect(s.grenadeCount).toBe(1);
  });
  it('다 떨어지면 false이고 아무것도 날아가지 않는다', () => {
    for (const id of THROWABLE_ORDER) {
      const s = solo(id);
      Object.assign(s, { grenadeCount: 0, smokeCount: 0, flashCount: 0, incendiaryCount: 0 });
      expect(s.throwSelected(), id).toBe(false);
      expect(s.grenades.length + s.smoke.cans.length + s.flash.cans.length + s.fire.cans.length, id).toBe(0);
    }
  });
  it('섬광탄과 소이탄은 1초 안에 다시 던지지 못한다', () => {
    for (const id of ['flash', 'incendiary'] as const) {
      const s = solo(id);
      expect(s.throwSelected()).toBe(true);
      expect(s.cooldownOf(id)).toBeCloseTo(1);
      expect(s.throwSelected()).toBe(false);
      run(s, 1.05);
      expect(s.cooldownOf(id)).toBe(0);
      expect(s.throwSelected()).toBe(true);
    }
  });
  it('쓰러져 있으면 던지지 못한다', () => {
    for (const id of THROWABLE_ORDER) {
      const s = solo(id);
      s.player.alive = false;
      expect(s.throwSelected(), id).toBe(false);
    }
  });
  it('던진 사건에 무엇을 던졌는지 남는다', () => {
    const throws = (id: ThrowableId) => {
      const s = solo(id);
      return run(s, 1 / 60, { throw: true });
    };
    expect(of(throws('grenade'), 'throw').map((e) => e.id)).toEqual(['grenade']);
    expect(of(throws('smoke'), 'smoke').map((e) => e.pop)).toEqual([false]);
    expect(of(throws('flash'), 'flash').map((e) => e.ev)).toEqual(['throw']);
    expect(of(throws('incendiary'), 'fire').map((e) => e.ev)).toEqual(['ignite']);
  });
});

describe('예전 방식과 보급', () => {
  it('예전 수류탄·연막 펄스는 무엇을 골랐든 그대로 듣는다', () => {
    const s = solo('incendiary');
    s.step(1 / 60, { ...idleInput(), grenade: true, smoke: true });
    expect(s.throwCounts).toEqual({ grenade: 1, smoke: SMOKE.count - 1, flash: 2, incendiary: 2 });
  });
  it('총을 들지 않는 대전차전에서도 throw 펄스로 소이탄이 나간다', () => {
    const { s } = armor();
    s.throwable = 'incendiary';
    expect(s.unarmed).toBe(true);
    s.step(1 / 30, { ...idleInput(), throw: true });
    expect([s.incendiaryCount, s.fire.cans.length]).toEqual([FIRE.count - 1, 1]);
  });
  it('대전차전에서 수류탄도 throw로는 나가고, 예전 grenade 펄스로는 나가지 않는다', () => {
    const { s } = armor();
    s.step(1 / 30, { ...idleInput(), grenade: true });
    expect(s.grenadeCount).toBe(MAX_GRENADES);
    s.step(1 / 30, { ...idleInput(), throw: true });
    expect(s.grenadeCount).toBe(MAX_GRENADES - 1);
  });
  it('본부 곁에서는 섬광탄과 소이탄도 하나씩 채워지고, 처음 수를 넘지 않는다', () => {
    const s = quiet();
    Object.assign(s, { flashCount: 0, incendiaryCount: 0 });
    place(s.player, s.bases.ally.x, s.bases.ally.z, s.bases.ally.y);
    run(s, 3.2);
    expect([s.flashCount, s.incendiaryCount]).toEqual([1, 1]);
    run(s, 9);
    expect([s.flashCount, s.incendiaryCount]).toEqual([2, 2]);
  });
  it('다시 배치되면 네 가지가 모두 찬다', () => {
    const s = quiet();
    Object.assign(s, { grenadeCount: 0, smokeCount: 0, flashCount: 0, incendiaryCount: 0 });
    s.restock();
    expect(THROWABLE_ORDER.map((id) => s.throwCounts[id])).toEqual(THROWABLE_ORDER.map((id) => THROWABLES[id].count));
  });
  it('대전차전에서 파도 하나를 막으면 섬광탄과 소이탄이 찬다', () => {
    const { s, m } = armor();
    Object.assign(s, { flashCount: 0, incendiaryCount: 0 });
    m.kill(s, 1);
    expect(s.flashCount).toBe(0);
    m.kill(s, 1);
    expect([s.flashCount, s.incendiaryCount]).toEqual([2, 2]);
  });
});
