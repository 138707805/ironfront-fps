import { describe, expect, it } from 'vitest';
import { damageAt } from '../src/core/weapons';
import { CAUSE_NAME, fullKit, GUN_IDS, gunOfKey, GUNS, isGun, leftOf, magOf, MAX_PACE, NADE, NADE_BLAST, nextGun, pull, reloadK, settle, startReload, swapTo, toss, tossOf, type GunId } from '../src/mp/loadout';
import { strikeDamage } from '../src/mp/referee';

const T0 = 50_000;
/** [이름, 간격, 탄창, 예비탄, 장전, 배율, 교체, 이동] */
const TABLE: Record<GunId, [string, number, number, number, number, number, number, number]> = {
  rifle: ['돌격소총', 110, 30, 120, 2.1, 1.4, 0.28, 1],
  smg: ['기관단총', 85, 30, 150, 1.6, 1.2, 0.24, 1.06],
  shotgun: ['산탄총', 800, 6, 30, 2.8, 1.15, 0.3, 0.98],
  dmr: ['정밀소총', 550, 7, 35, 2.4, 2.6, 0.3, 0.94],
  pistol: ['권총', 170, 12, 60, 1.2, 1.15, 0.18, 1.12],
};
const ALL = [...GUN_IDS];

describe('무기 다섯 자루의 표', () => {
  it('차례가 곧 숫자키다', () => expect(ALL).toEqual(['rifle', 'smg', 'shotgun', 'dmr', 'pistol']));
  it.each(ALL)('%s의 숫자가 표와 같다', (id) => {
    const g = GUNS[id];
    expect([g.name, g.gapMs, g.mag, g.reserve, g.reload, g.zoom, g.swap, g.pace]).toEqual(TABLE[id]);
    expect([g.key, g.label]).toEqual([id, g.name]);
  });
  it.each(ALL)('%s의 머리 배수가 1.5~2.5다', (id) => {
    expect(GUNS[id].headMult).toBeGreaterThanOrEqual(1.5);
    expect(GUNS[id].headMult).toBeLessThanOrEqual(2.5);
  });
  it.each(ALL)('%s는 멀수록 덜 아프고 사거리가 감쇠보다 길다', (id) => {
    const g = GUNS[id];
    expect(g.minDamage).toBeLessThan(g.damage);
    expect(damageAt(g, 0, 'body')).toBe(g.damage);
    expect(damageAt(g, g.falloffEnd, 'body')).toBeCloseTo(g.minDamage, 6);
    expect(g.range).toBeGreaterThanOrEqual(g.falloffEnd);
  });
  it.each(ALL)('%s는 조준하면 덜 흩어진다', (id) => expect(GUNS[id].spreadAds).toBeLessThan(GUNS[id].spreadHip));
  it.each(ALL)('%s의 교체와 한 줄 소개', (id) => {
    expect(GUNS[id].swap).toBeGreaterThanOrEqual(0.15);
    expect(GUNS[id].swap).toBeLessThanOrEqual(0.3);
    expect(GUNS[id].note.length).toBeGreaterThan(4);
  });
  it('자동은 돌격소총과 기관단총뿐이고, 스코프는 정밀소총뿐이다', () => {
    expect(ALL.filter((id) => GUNS[id].auto)).toEqual(['rifle', 'smg']);
    expect(ALL.filter((id) => GUNS[id].scope)).toEqual(['dmr']);
  });
  it('산탄만 아홉 알이다', () => expect(ALL.map((id) => GUNS[id].pellets)).toEqual([1, 1, 9, 1, 1]));
  it('권총이 가장 가볍고 정밀소총이 가장 무겁다', () => {
    const by = [...ALL].sort((a, b) => GUNS[a].pace - GUNS[b].pace);
    expect([by[0], by.at(-1), MAX_PACE]).toEqual(['dmr', 'pistol', GUNS.pistol.pace]);
  });
  it('기관단총은 반동이 가장 작고, 정밀소총의 배율이 가장 높다', () => {
    expect(Math.min(...ALL.map((id) => GUNS[id].recoilPitch))).toBe(GUNS.smg.recoilPitch);
    expect(Math.max(...ALL.map((id) => GUNS[id].zoom))).toBe(GUNS.dmr.zoom);
  });
  it('소리와 반동은 있던 네 갈래만 쓴다', () => expect(ALL.map((id) => GUNS[id].id)).toEqual(['rifle', 'smg', 'shotgun', 'dmr', 'smg']));
});

describe('고르기', () => {
  it.each([['Digit1', 'rifle'], ['Digit2', 'smg'], ['Digit3', 'shotgun'], ['Digit4', 'dmr'], ['Digit5', 'pistol'], ['Digit6', null], ['Digit0', null], ['Numpad1', null], ['KeyR', null]])('%s → %s', (code, id) => expect(gunOfKey(code)).toBe(id));
  it('다음 총으로 한 바퀴 돈다', () => {
    let id: GunId = 'rifle';
    const seen = ALL.map(() => (id = nextGun(id)));
    expect(seen).toEqual(['smg', 'shotgun', 'dmr', 'pistol', 'rifle']);
  });
  it.each([['rifle', true], ['nade', false], ['', false], ['constructor', false], [1, false], [null, false], [undefined, false]])('isGun(%j) = %s', (v, ok) => expect(isGun(v)).toBe(ok));
  it('무엇에 맞았는지 이름으로 부른다', () => expect([...ALL, 'nade' as const].map(CAUSE_NAME)).toEqual(['돌격소총', '기관단총', '산탄총', '정밀소총', '권총', '수류탄']));
});

describe('탄창과 연사', () => {
  it.each(ALL)('%s: 간격보다 빨리 나가지 않는다', (id) => {
    const k = fullKit(id);
    let shots = 0;
    for (let t = 0; t < 3000; t++) if (pull(k, T0 + t) === 'fire') shots++;
    expect(shots).toBe(Math.min(GUNS[id].mag, Math.ceil(3000 / GUNS[id].gapMs)));
  });
  it.each(ALL)('%s: 통신이 몰려 와도 길게 보면 표의 연사를 넘지 못한다', (id) => {
    const k = fullKit(id);
    k.mags = k.mags.map(() => 999);
    let shots = 0;
    for (let t = 0; t < 10_000; t += 5) if (pull(k, T0 + t, 200) === 'fire') shots++;
    expect(shots).toBeLessThanOrEqual(Math.ceil((10_000 + 200) / GUNS[id].gapMs) + 1);
  });
  it.each(ALL)('%s: 빈 탄창은 저절로 차지 않는다', (id) => {
    const k = fullKit(id);
    k.mags[ALL.indexOf(id)] = 1;
    expect(pull(k, T0)).toBe('fire');
    expect(pull(k, T0 + 5000)).toBe('dry');
    expect(pull(k, T0 + 60_000)).toBe('dry');
    expect([magOf(k), leftOf(k), k.reloadAt]).toEqual([0, GUNS[id].reserve, 0]);
  });
  it.each(ALL)('%s: 장전이 끝나야 쏘고, 쓴 만큼만 예비탄에서 빠진다', (id) => {
    const k = fullKit(id);
    const g = GUNS[id];
    pull(k, T0);
    expect(startReload(k, T0 + 1000)).toBe(true);
    expect(pull(k, T0 + 1000 + g.reload * 1000 - 1)).toBe('wait');
    expect(pull(k, T0 + 1000 + g.reload * 1000)).toBe('fire');
    expect([magOf(k), leftOf(k)]).toEqual([g.mag - 1, g.reserve - 1]);
  });
  it('가득 찼거나 예비탄이 없거나 장전 중이면 장전하지 않는다', () => {
    const k = fullKit();
    expect(startReload(k, T0)).toBe(false);
    pull(k, T0);
    expect([startReload(k, T0), startReload(k, T0 + 1)]).toEqual([true, false]);
    const dry = fullKit();
    pull(dry, T0);
    dry.left[0] = 0;
    expect(startReload(dry, T0 + 500)).toBe(false);
  });
  it('예비탄이 모자라면 있는 만큼만 찬다', () => {
    const k = fullKit();
    [k.mags[0], k.left[0]] = [3, 10];
    startReload(k, T0);
    expect(settle(k, T0 + 2100)).toBe(true);
    expect([magOf(k), leftOf(k)]).toEqual([13, 0]);
  });
  it('장전이 된 정도가 0에서 1로 오른다', () => {
    const k = fullKit();
    expect(reloadK(k, T0)).toBeNull();
    pull(k, T0);
    startReload(k, T0);
    expect([0, 1050, 2100, 9000].map((t) => +reloadK(k, T0 + t)!.toFixed(3))).toEqual([0, 0.5, 1, 1]);
  });
});

describe('바꿔 들기', () => {
  it.each(ALL.filter((id) => id !== 'rifle'))('%s: 교체가 끝나야 쏜다', (id) => {
    const k = fullKit();
    expect(swapTo(k, id, T0)).toBe(true);
    expect(pull(k, T0 + GUNS[id].swap * 1000 - 1)).toBe('wait');
    expect(pull(k, T0 + GUNS[id].swap * 1000)).toBe('fire');
  });
  it('같은 총으로는 바꾸지 않는다', () => expect(swapTo(fullKit('dmr'), 'dmr', T0)).toBe(false));
  it('총마다 탄창을 따로 기억한다', () => {
    const k = fullKit();
    pull(k, T0);
    swapTo(k, 'pistol', T0 + 100);
    pull(k, T0 + 1000);
    swapTo(k, 'rifle', T0 + 2000);
    expect([magOf(k), k.mags[4]]).toEqual([29, 11]);
  });
  it('바꿔 들면 하던 장전은 없던 일이 된다', () => {
    const k = fullKit();
    pull(k, T0);
    startReload(k, T0 + 200);
    swapTo(k, 'smg', T0 + 300);
    swapTo(k, 'rifle', T0 + 5000);
    expect([magOf(k), k.reloadAt]).toEqual([29, 0]);
  });
  it('다 된 장전은 바꿔 들어도 남는다', () => {
    const k = fullKit();
    pull(k, T0);
    startReload(k, T0);
    swapTo(k, 'smg', T0 + 2200);
    expect([k.mags[0], k.left[0]]).toEqual([30, 119]);
  });
});

describe('피해', () => {
  it.each([['rifle', 4], ['smg', 6], ['dmr', 2], ['pistol', 5]] as const)('%s는 가까이서 몸 %d발에 쓰러뜨린다', (id, n) => expect(Math.ceil(100 / strikeDamage(GUNS[id], 3, 0, 1))).toBe(n));
  it('정밀소총은 어디서든 머리 한 발이다', () => {
    for (const d of [2, 40, 100]) expect(strikeDamage(GUNS.dmr, d, 1, 0)).toBe(100);
  });
  it('산탄은 코앞에서 여덟 알이면 쓰러뜨리고, 멀면 거의 아프지 않다', () => {
    expect(strikeDamage(GUNS.shotgun, 3, 0, 8)).toBe(100);
    expect(strikeDamage(GUNS.shotgun, 25, 0, 9)).toBe(27);
  });
  it.each(ALL)('%s의 한 번은 100을 넘지 않는다', (id) => expect(strikeDamage(GUNS[id], 0, GUNS[id].pellets, 0)).toBeLessThanOrEqual(100));
  it('머리는 배수만큼 더 아프다', () => expect(strikeDamage(GUNS.rifle, 5, 1, 0)).toBe(Math.round(26 * 1.7)));
});

describe('수류탄', () => {
  it('두 개, 2.6초, 5.5m', () => expect([NADE.count, NADE.fuse, NADE_BLAST.radius]).toEqual([2, 2.6, 5.5]));
  it('두 개를 던지면 더 없다', () => {
    const k = fullKit();
    expect([toss(k, T0), toss(k, T0 + 100), toss(k, T0 + 800), toss(k, T0 + 9000)]).toEqual([true, false, true, false]);
    expect(k.nades).toBe(0);
  });
  it('보는 쪽으로, 조금 위로 날아간다', () => {
    const g = tossOf({ x: 1, y: 1.6, z: 2 }, { x: 0, y: 0, z: -1 });
    expect([g.x, g.z, g.vx]).toEqual([1, 2, 0]);
    expect(g.vz).toBeLessThan(-15);
    expect(g.vy).toBeGreaterThan(2);
    expect(Math.hypot(g.vx, g.vy, g.vz)).toBeCloseTo(17, 6);
  });
});
