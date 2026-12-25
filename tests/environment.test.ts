import { describe, expect, it } from 'vitest';
import { DEFAULT_ENV, ENV_IDS, ENVIRONMENTS, readEnv, type Rgb } from '../src/core/environment';

const lum = ([r, g, b]: Rgb): number => 0.2126 * r + 0.7152 * g + 0.0722 * b;

describe('환경 프리셋', () => {
  it('주간 흐림, 황혼, 야간 셋이고 기본은 황혼이다', () => {
    expect(ENV_IDS).toEqual(['overcast', 'dusk', 'night']);
    expect(DEFAULT_ENV).toBe('dusk');
    for (const id of ENV_IDS) expect(ENVIRONMENTS[id].id).toBe(id);
  });
  it('저장된 선택을 되살리고, 없거나 모르는 이름이면 황혼으로 돌아간다', () => {
    for (const id of ENV_IDS) expect(readEnv(id)).toBe(id);
    for (const raw of [null, '', 'noon', 'toString']) expect(readEnv(raw)).toBe('dusk');
  });
  it('황혼은 지난 버전의 빛과 안개를 그대로 쓴다', () => {
    const { sun, sky, ambient, fill, fog, lowFog, sunY, exposure, air } = ENVIRONMENTS.dusk;
    expect([sun.color, sun.power]).toEqual([0xffab60, 4.7]);
    expect([sky.top, sky.ground, sky.power]).toEqual([0xa2b2ff, 0xc08a5c, 1.85]);
    expect([ambient.color, ambient.power, fill.color, fill.power]).toEqual([0xffdcc6, 0.5, 0xc3b6ff, 0.75]);
    expect([fog, lowFog, sunY, exposure]).toEqual([0.0058, 0.0042, 0.27, 0.92]);
    expect(air.zenith).toEqual([0.13, 0.21, 0.5]);
  });
  it('비는 주간 흐림에만, 안개 덩이는 야간에만 있다', () => {
    expect(ENV_IDS.map((id) => ENVIRONMENTS[id].rain > 0)).toEqual([true, false, false]);
    expect(ENV_IDS.map((id) => ENVIRONMENTS[id].mist > 0)).toEqual([false, false, true]);
  });
  it('가로등과 거점의 점광원은 야간에만 켠다', () => {
    expect(ENV_IDS.filter((id) => ENVIRONMENTS[id].street > 0)).toEqual(['night']);
    expect(ENVIRONMENTS.night.stars).toBeGreaterThan(0);
  });
  it('하늘은 주간 흐림이 가장 밝고 야간이 가장 어두우며, 흐린 날의 그림자는 부드럽다', () => {
    const { overcast, dusk, night } = ENVIRONMENTS;
    expect(lum(overcast.air.zenith)).toBeGreaterThan(lum(dusk.air.zenith));
    expect(lum(dusk.air.zenith)).toBeGreaterThan(lum(night.air.zenith));
    expect(night.air.zenith[2]).toBeGreaterThan(night.air.zenith[0] * 3);
    expect(overcast.shadow.blur).toBeGreaterThan(dusk.shadow.blur);
    expect(overcast.shadow.depth).toBeLessThan(dusk.shadow.depth);
  });
});
