import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { BACKLIGHT, lightState, lumaOf, shadeOf } from '../src/core/backlight';
import { DAWNLIGHT, ENVIRONMENTS } from '../src/core/environment';
import { type Discs, Fleet, rivet } from '../src/view/planes';

const { gun, floor, hull } = BACKLIGHT;
/** v0.14.2까지의 총 색 */
const OLD = { iron: 0x2c3133, edge: 0x4b5356 };
/** 눈이 보는 면들: 정면, 윗면, 옆면, 비스듬한 면. 해는 모두 등지고 있다. */
const FACES = { 정면: [0, 0, 1], 윗면: [0, 1, 0], 왼쪽: [-1, 0, 0], 오른쪽: [1, 0, 0], 비스듬히: [0, -0.6, 0.8] } as const;

describe('역광 보정: 휘도', () => {
  it('선형 휘도는 검정 0, 하양 1이다', () => {
    expect(lumaOf(0)).toBe(0);
    expect(lumaOf(0xffffff)).toBeCloseTo(1);
    expect(lumaOf(0x808080)).toBeCloseTo(0.2159, 3);
  });
  it('예전 총은 눈 쪽 면이 쇠도 모서리도 바닥 휘도 아래였다', () => {
    for (const c of [OLD.iron, OLD.edge]) expect(shadeOf(c, FACES.정면, DAWNLIGHT, false)).toBeLessThan(floor);
  });
  it.each(Object.entries(FACES))('총과 터렛의 면이 바닥 휘도를 넘는다: %s', (_, n) => {
    for (const c of [gun.iron, gun.edge, gun.bolt]) expect(shadeOf(c, n, DAWNLIGHT, true, gun.emissive)).toBeGreaterThan(floor);
  });
  it('정면은 예전보다 세 배 넘게 밝다', () => {
    expect(shadeOf(gun.iron, FACES.정면, DAWNLIGHT, true) / shadeOf(OLD.iron, FACES.정면, DAWNLIGHT, false)).toBeGreaterThan(3);
  });
  it('쇠, 모서리, 볼트가 서로 구분된다', () => {
    const [a, b, c] = [gun.iron, gun.edge, gun.bolt].map((h) => shadeOf(h, FACES.정면, DAWNLIGHT, true, gun.emissive)) as [number, number, number];
    expect(b / a).toBeGreaterThan(1.5);
    expect(c / b).toBeGreaterThan(1.5);
  });
  it.each([['아군 폭격기의 바탕', 0x59705c, hull.bomber], ['아군 폭격기의 어두운 위장', 0x3c4a35, hull.bomber], ['적기의 바탕', 0x6b5a45, hull.raider], ['적기의 어두운 위장', 0x4a4436, hull.raider]])('%s도 바닥 휘도를 넘는다', (_, c, glow) => {
    for (const n of Object.values(FACES)) expect(shadeOf(c, n, DAWNLIGHT, true, glow)).toBeGreaterThan(floor);
  });
  it('하얗게 날아가지는 않는다', () => {
    for (const c of [gun.iron, gun.edge]) expect(shadeOf(c, [0.25, 0.75, 1], DAWNLIGHT, true, gun.emissive)).toBeLessThan(0.5);
  });
});

/** 프로펠러 원판은 그릴 때만 쓴다. 재질만 보는 여기서는 캔버스가 필요 없다. */
const discs = null as unknown as Discs;

describe('역광 보정: 상태', () => {
  it('켜지면 더한 빛 셋의 세기와 바닥을 넘는 휘도를 말한다', () => {
    const s = lightState(true, DAWNLIGHT);
    expect(s).toMatchObject({ on: true, hemi: BACKLIGHT.hemi.power, front: BACKLIGHT.front.power, side: BACKLIGHT.side.power, floor });
    expect(s.gun).toBeGreaterThan(floor);
    expect(s.edge).toBeGreaterThan(s.gun);
  });
  it('꺼지면 더한 빛이 없다', () => {
    const s = lightState(false, DAWNLIGHT);
    expect(s).toMatchObject({ on: false, hemi: 0, front: 0, side: 0 });
    expect(s.gun).toBeLessThan(floor);
  });
});

describe('다른 막에는 번지지 않는다', () => {
  it('제6막의 하늘은 손대지 않았다', () => {
    expect(DAWNLIGHT).toMatchObject({ exposure: ENVIRONMENTS.dusk.exposure, sun: ENVIRONMENTS.dusk.sun, sky: ENVIRONMENTS.dusk.sky });
  });
  it('기체 재질은 막이 청할 때만 바뀐다', () => {
    const plain = new Fleet('bomber', 1, discs).mesh.material as THREE.MeshStandardMaterial;
    const lit = new Fleet('bomber', 1, discs, (m) => rivet(m)).mesh.material as THREE.MeshStandardMaterial;
    expect(plain.emissive.getHex()).toBe(0);
    expect(plain.customProgramCacheKey()).not.toBe(lit.customProgramCacheKey());
  });
  it('리벳은 원래 셰이더 위에 덧그린다', () => {
    for (const kind of ['bomber', 'raider'] as const) {
      const m = new Fleet(kind, 1, discs, rivet).mesh.material as THREE.Material;
      const lib = kind === 'bomber' ? THREE.ShaderLib.standard : THREE.ShaderLib.lambert;
      const s = { uniforms: {}, vertexShader: lib.vertexShader, fragmentShader: lib.fragmentShader } as THREE.WebGLProgramParametersWithUniforms;
      m.onBeforeCompile(s, null as unknown as THREE.WebGLRenderer);
      expect(s.vertexShader).toContain('vPlate = position');
      expect(s.fragmentShader).toContain('studs(vec2(girth, vPlate.z)');
      expect(s.fragmentShader.includes('uBelly')).toBe(kind === 'bomber');
    }
  });
});
