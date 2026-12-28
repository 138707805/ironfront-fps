import { FLASH } from './flash';
import { FIRE } from './incendiary';
import { SMOKE } from './smoke';

export type ThrowableId = 'grenade' | 'smoke' | 'flash' | 'incendiary';
export const THROWABLE_ORDER: readonly ThrowableId[] = ['grenade', 'smoke', 'flash', 'incendiary'];
/** 이름, 처음 들고 나가는 수, 다음에 던질 수 있을 때까지(초) */
export const THROWABLES: Record<ThrowableId, { label: string; count: number; cooldown: number }> = {
  grenade: { label: '수류탄', count: 2, cooldown: 0 },
  smoke: { label: '연막탄', count: SMOKE.count, cooldown: SMOKE.cooldown },
  flash: { label: '섬광탄', count: FLASH.count, cooldown: FLASH.cooldown },
  incendiary: { label: '소이탄', count: FIRE.count, cooldown: FIRE.cooldown },
};
export const isThrowable = (id: unknown): id is ThrowableId => THROWABLE_ORDER.includes(id as ThrowableId);

/** 몇 번째든 네 가지를 돌아 짚는다. 음수면 뒤에서부터. */
export const throwableAt = (i: number): ThrowableId => THROWABLE_ORDER[((Math.trunc(i) % 4) + 4) % 4]!;
export const cycleThrowable = (cur: ThrowableId, dir: number): ThrowableId => throwableAt(THROWABLE_ORDER.indexOf(cur) + Math.sign(dir));

/** 선택 휠을 건드리지 않으면 저절로 닫히기까지(초) */
export const WHEEL_SEC = 2;
/** 터치 전환 단추를 이만큼 누르고 있으면 휠이 열린다(초) */
export const HOLD_SEC = 0.45;
