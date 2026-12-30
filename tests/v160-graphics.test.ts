import * as THREE from 'three';
import { afterEach, describe, expect, it } from 'vitest';
import { LOOKS } from '../src/core/grading';
import { mulberry32 } from '../src/core/math';
import { BOAT, DECK_LAYER, ISLE, SKY } from '../src/core/modern';
import { CLOUD_LIGHT, deckAt, densityAt, fold, scatter, veilOf } from '../src/render/clouds';
import { ERODE, fbm, isleField, isleHeight, noiseD, rain, ridged, roughness, slump, washed } from '../src/render/erosion';
import { CLASSIC, gfxDefines, graphics, MAX_LEVEL, SHARES, TAIL, TECHS } from '../src/render/graphics';
import { CREST, foamAt, fresnel, SEA, WAVE_GLSL, waveAt, waveNormal } from '../src/render/ocean';
import { DECK, deckPlan, dress, glassMaterial, hullMaterial, paintMaterial, RAILS, SKIN, STRIP, worn } from '../src/render/pbr';
import { aces, BLUR, gradeBy, MODERN_LOOK, MOTION_GLSL, PLAIN, smearOf, smearSize, STILL, tonesOf } from '../src/render/postfx';
import { airDensity, fogAt, horizonLift, meanDensity, mie, rayleigh, SCATTER, SCATTER_GLSL } from '../src/render/scattering';

/** 고르게 뿌린 n개의 점 */
const spots = (n: number, span: number): [number, number][] => Array.from({ length: n }, (_, i) => [((i * 0.618) % 1) * span - span / 2, ((i * 0.381) % 1) * span - span / 2]);
const spread = (v: number[]): number => {
  const m = v.reduce((a, b) => a + b, 0) / v.length;
  return Math.sqrt(v.reduce((s, x) => s + (x - m) ** 2, 0) / v.length);
};

describe('침식 노이즈', () => {
  it('같은 씨앗이면 같은 땅, 다른 씨앗이면 다른 땅이다', () => {
    expect([...isleField(ISLE, 24, 4000)]).toEqual([...isleField(ISLE, 24, 4000)]);
    expect([...isleField({ ...ISLE, seed: 7 }, 24, 4000)]).not.toEqual([...isleField(ISLE, 24, 4000)]);
    expect(fbm(1.3, 2.7, 5)).toBe(fbm(1.3, 2.7, 5));
  });
  it.each([['fbm', fbm], ['ridged', ridged], ['washed', washed]] as const)('%s는 0과 1 사이에 머물고 고르게 흩어진다', (_, f) => {
    const v = spots(400, 60).map(([x, y]) => f(x, y));
    expect(Math.min(...v)).toBeGreaterThanOrEqual(0);
    expect(Math.max(...v)).toBeLessThanOrEqual(1);
    expect(spread(v)).toBeGreaterThan(0.04);
  });
  it('기울기는 값의 실제 변화와 맞는다', () => {
    const h = 1e-4;
    for (const [x, y] of spots(30, 20)) {
      const [, dx, dy] = noiseD(x, y, 3);
      expect(dx).toBeCloseTo((noiseD(x + h, y, 3)[0] - noiseD(x - h, y, 3)[0]) / (2 * h), 2);
      expect(dy).toBeCloseTo((noiseD(x, y + h, 3)[0] - noiseD(x, y - h, 3)[0]) / (2 * h), 2);
    }
  });
  it('능선이 매끈한 원뿔보다 훨씬 거칠다', () => {
    const n = 48;
    const cone = new Float32Array(n * n).map((_, i) => Math.max(0, 1 - Math.hypot((i % n) / (n / 2) - 1, Math.floor(i / n) / (n / 2) - 1)) * ISLE.h);
    expect(roughness(isleField(ISLE, n, ISLE.r * 2.4), n)).toBeGreaterThan(roughness(cone, n) * 2);
  });
  it('섬은 가운데가 솟고 바깥은 물 밑이다', () => {
    const v = spots(300, ISLE.r).map(([x, z]) => isleHeight(ISLE, ISLE.x + x, ISLE.z + z));
    expect(Math.max(...v)).toBeGreaterThan(ISLE.h * 0.4);
    expect(Math.max(...v)).toBeLessThan(ISLE.h * 1.3);
    expect(isleHeight(ISLE, ISLE.x + ISLE.r * 2.2, ISLE.z)).toBeLessThan(-20);
  });
  it('절벽 쪽 해안이 반대쪽보다 가파르다', () => {
    // 물가에서 뭍으로 200m 들어간 곳의 높이
    const rise = (a: number): number => {
      let r = ISLE.r * 1.6;
      const h = (q: number): number => isleHeight(ISLE, ISLE.x + Math.cos(a) * q, ISLE.z + Math.sin(a) * q);
      while (h(r) < 0.3 && r > 0) r -= 10;
      return h(r - 200);
    };
    const mean = (a: number): number => [-0.3, -0.15, 0, 0.15, 0.3].reduce((s, d) => s + rise(a + d), 0) / 5;
    expect(mean(ISLE.cliff)).toBeGreaterThan(mean(ISLE.cliff + Math.PI) * 1.5);
  });
  it('여울과 암초가 물가에 있다', () => {
    const ring = Array.from({ length: 720 }, (_, i) => isleHeight(ISLE, ISLE.x + Math.cos(i / 114.6) * ISLE.r * 1.06, ISLE.z + Math.sin(i / 114.6) * ISLE.r * 1.06));
    expect(ring.some((h) => h < 0 && h > -8)).toBe(true);
    expect(ring.some((h) => h > 0)).toBe(true);
  });
  it('흘러내림은 전체의 양을 지키며 가파른 곳을 눕힌다', () => {
    const n = 20;
    const f = new Float32Array(n * n);
    f[10 * n + 10] = 100;
    const steep = (): number => Math.max(...[1, -1, n, -n].map((d) => f[10 * n + 10]! - f[10 * n + 10 + d]!));
    const was = steep();
    slump(f, n, 2, 20);
    expect(steep()).toBeLessThan(was * 0.3);
    expect(f.reduce((a, b) => a + b, 0)).toBeCloseTo(100, 2);
  });
  it('빗물은 땅을 바꾸되 결과가 언제나 같고 높이가 튀지 않는다', () => {
    const n = 40;
    const base = isleField(ISLE, n, ISLE.r * 2);
    const [a, b] = [rain(base.slice(), n, 400), rain(base.slice(), n, 400)];
    expect([...a]).toEqual([...b]);
    expect([...a]).not.toEqual([...base]);
    expect(Math.max(...a)).toBeLessThan(Math.max(...base) + 20);
    expect(a.every(Number.isFinite)).toBe(true);
  });
  it('씨앗과 겹 수가 정해져 있다', () => {
    expect(ERODE).toMatchObject({ seed: 1604, octaves: 6 });
  });
});

describe('파도', () => {
  it('높이는 파고의 합을 넘지 않고 실제로 출렁인다', () => {
    const v = spots(500, 900).map(([x, z]) => waveAt(x, z, 3).y);
    expect(Math.max(...v.map(Math.abs))).toBeLessThanOrEqual(CREST);
    expect(spread(v)).toBeGreaterThan(0.4);
  });
  it('기울기는 높이의 미분과 맞는다', () => {
    const h = 1e-3;
    for (const [x, z] of spots(40, 400)) {
      const w = waveAt(x, z, 1.7);
      expect(w.dx).toBeCloseTo((waveAt(x + h, z, 1.7).y - waveAt(x - h, z, 1.7).y) / (2 * h), 4);
      expect(w.dz).toBeCloseTo((waveAt(x, z + h, 1.7).y - waveAt(x, z - h, 1.7).y) / (2 * h), 4);
    }
  });
  it('법선은 길이가 1이고 위를 본다', () => {
    for (const [x, z] of spots(60, 500)) {
      const n = waveNormal(x, z, 5);
      expect(Math.hypot(...n)).toBeCloseTo(1, 6);
      expect(n[1]).toBeGreaterThan(0.95);
    }
  });
  it('시간이 가면 움직이고, 세기 0이면 평평하다', () => {
    expect(waveAt(10, 20, 0).y).not.toBeCloseTo(waveAt(10, 20, 1).y, 3);
    expect(Math.abs(waveAt(10, 20, 1, 0).y)).toBe(0);
    expect(waveNormal(10, 20, 1, 0)[1]).toBe(1);
    expect(waveAt(3, 4, 5, 2).y).toBeCloseTo(waveAt(3, 4, 5).y * 2, 6);
  });
  it('비스듬히 볼수록 하늘을 많이 비춘다', () => {
    const f = [1, 0.7, 0.4, 0.2, 0].map((c) => fresnel(c));
    for (let i = 1; i < f.length; i++) expect(f[i]!).toBeGreaterThan(f[i - 1]!);
    expect(f[0]).toBeCloseTo(0.02);
    expect(f.at(-1)).toBeCloseTo(1);
  });
  it('거품은 물마루에만 인다', () => {
    expect(foamAt(0)).toBe(0);
    expect(foamAt(CREST)).toBe(1);
    expect(foamAt(CREST * 0.7)).toBeGreaterThan(foamAt(CREST * 0.55));
  });
  it('셰이더는 같은 파도표로 만든다', () => {
    expect(WAVE_GLSL.match(/o \+= vec3\(/g)).toHaveLength(SEA.waves.length);
    for (const w of SEA.waves) {
      const k = (Math.PI * 2) / w.len;
      expect(WAVE_GLSL).toContain((Math.cos(w.dir) * k).toFixed(5));
      expect(WAVE_GLSL).toContain(Math.sqrt(SEA.gravity * k).toFixed(5));
    }
  });
});

describe('대기 산란', () => {
  it('오를수록 공기가 옅어진다', () => {
    const d = [0, 200, 800, 2000, 5000].map(airDensity);
    for (let i = 1; i < d.length; i++) expect(d[i]!).toBeLessThan(d[i - 1]!);
    expect(d[0]).toBe(1);
    expect(airDensity(-50)).toBe(1);
  });
  it('길의 평균 밀도는 두 끝 사이에 있고 방향을 가리지 않는다', () => {
    for (const [a, b] of [[0, 1500], [300, 310], [2000, 100]] as const) {
      const m = meanDensity(a, b);
      expect(m).toBeGreaterThanOrEqual(Math.min(airDensity(a), airDensity(b)) - 1e-9);
      expect(m).toBeLessThanOrEqual(Math.max(airDensity(a), airDensity(b)) + 1e-9);
      expect(m).toBeCloseTo(meanDensity(b, a), 9);
    }
    expect(meanDensity(500, 500)).toBeCloseTo(airDensity(500), 6);
  });
  it('안개는 멀수록 짙어지고, 같은 거리라도 높을수록 옅다', () => {
    const far = [100, 500, 2000, 6000].map((d) => fogAt(d, 0, 0, 0.0005));
    for (let i = 1; i < 4; i++) expect(far[i]!).toBeGreaterThan(far[i - 1]!);
    const up = [0, 300, 900, 2000].map((y) => fogAt(3000, y, y, 0.0005));
    for (let i = 1; i < 4; i++) expect(up[i]!).toBeLessThan(up[i - 1]!);
    expect(fogAt(1e6, 0, 0, 0.001)).toBeLessThanOrEqual(1);
  });
  it('세기 0이면 높이를 가리지 않는 예전 안개다', () => {
    expect(fogAt(1200, 1500, 1500, 0.0007, 0)).toBeCloseTo(1 - Math.exp(-((1200 * 0.0007) ** 2)), 9);
    expect(fogAt(1200, 0, 0, 0.0007, 1)).toBeCloseTo(fogAt(1200, 0, 0, 0.0007, 0), 9);
  });
  it('지평선은 오르는 만큼 깊어진다', () => {
    expect(horizonLift(0)).toBe(0);
    expect(horizonLift(600)).toBeLessThan(horizonLift(1800));
    expect(horizonLift(1e5)).toBeLessThanOrEqual(1);
  });
  it('해 쪽이 밝고(Mie), 공기 산란은 앞뒤가 같다(Rayleigh)', () => {
    expect(mie(1)).toBeCloseTo(1);
    expect(mie(0.9)).toBeLessThan(1);
    expect(mie(-1)).toBeLessThan(0.05);
    expect(rayleigh(0.6)).toBeCloseTo(rayleigh(-0.6));
    expect(rayleigh(1)).toBeGreaterThan(rayleigh(0));
  });
  it('셰이더에 같은 숫자가 들어 있다', () => {
    expect(SCATTER_GLSL).toContain(SCATTER.height.toFixed(1));
    expect(SCATTER_GLSL).toContain(SCATTER.lift.toFixed(1));
  });
});

describe('구름', () => {
  const p = scatter(mulberry32(SKY.seed), SKY.count, SKY.span, SKY.y, SKY.size);
  it('덩이마다 송이가 다섯에서 여덟이고 씨앗이 같으면 같은 하늘이다', () => {
    expect(p.banks).toHaveLength(SKY.count);
    const per = p.puff.length / 4 / SKY.count;
    expect(per).toBeGreaterThanOrEqual(5);
    expect(per).toBeLessThanOrEqual(8);
    expect(p.center.length / 3).toBe(p.puff.length / 4);
    expect(scatter(mulberry32(SKY.seed), SKY.count, SKY.span, SKY.y, SKY.size).puff).toEqual(p.puff);
  });
  it('덩이 가운데는 속이고 멀리 벗어나면 아니다', () => {
    const b = p.banks[0]!;
    expect(densityAt([b], SKY.span, { x: b.x, y: b.y + b.s * 0.12, z: b.z })).toBe(1);
    expect(densityAt([b], SKY.span, { x: b.x + b.s * 1.2, y: b.y, z: b.z })).toBe(0);
    expect(densityAt([b], SKY.span, { x: b.x, y: b.y + b.s, z: b.z })).toBe(0);
  });
  it('가장자리로 갈수록 옅어진다', () => {
    const b = p.banks[3]!;
    const d = [0, 0.5, 0.7, 0.9, 1].map((k) => densityAt([b], SKY.span, { x: b.x + b.s * k, y: b.y + b.s * 0.12, z: b.z }));
    for (let i = 1; i < d.length; i++) expect(d[i]!).toBeLessThanOrEqual(d[i - 1]!);
    expect(d[0]).toBeGreaterThan(d[4]!);
  });
  it('하늘은 되풀이되고 바람에 밀린다', () => {
    const b = p.banks[5]!;
    const q = { x: b.x, y: b.y + b.s * 0.12, z: b.z };
    expect(densityAt([b], SKY.span, { ...q, x: q.x + SKY.span * 3 })).toBeCloseTo(1, 6);
    expect(densityAt([b], SKY.span, { ...q, x: q.x + 90 }, { x: 90, y: 0, z: 0 })).toBeCloseTo(1, 6);
    expect(fold(SKY.span * 0.75, SKY.span)).toBeCloseTo(-SKY.span / 4);
  });
  it('구름층은 가운데가 짙고 위아래로 옅어진다', () => {
    const mid = (DECK_LAYER.base + DECK_LAYER.top) / 2;
    expect(deckAt(DECK_LAYER, mid)).toBe(1);
    expect(deckAt(DECK_LAYER, 100)).toBe(0);
    expect(deckAt(DECK_LAYER, DECK_LAYER.top + 100)).toBe(0);
    expect(deckAt(DECK_LAYER, DECK_LAYER.base)).toBeLessThan(deckAt(DECK_LAYER, DECK_LAYER.base + 40));
  });
  it('속에 들면 김이 끼고 안개가 짙어졌다가 벗어나면 맑아진다', () => {
    const [out, half, full] = [0, 0.5, 1].map((d) => veilOf(d, 0.6, 0.0003));
    expect(out).toEqual({ mist: 0, streak: 0, fog: 0.0003 });
    expect(half!.mist).toBeGreaterThan(0);
    expect(full!.mist).toBeGreaterThan(half!.mist);
    expect(full!.fog).toBe(CLOUD_LIGHT.fog);
    expect(1 / full!.fog).toBeLessThan(150);
  });
  it('빠를수록 물방울이 거세고, 기술을 끄면 아무 일도 없다', () => {
    expect(veilOf(1, 1, 0).streak).toBeGreaterThan(veilOf(1, 0, 0).streak);
    expect(veilOf(1, 1, 0.0003, 0)).toEqual({ mist: 0, streak: 0, fog: 0.0003 });
  });
});

describe('모션 블러', () => {
  it('순항에서는 거의 없고 부스트·급강하·선회에서 커진다', () => {
    const cruise = smearSize(smearOf({ speed: 0.4 }));
    expect(cruise).toBeLessThan(0.1);
    for (const r of [{ speed: 0.4, boost: true }, { speed: 0.4, dive: 1 }, { speed: 0.4, yaw: 0.9 }]) expect(smearSize(smearOf(r))).toBeGreaterThan(cruise + 0.1);
  });
  it('빠르기를 따라 늘고 1을 넘지 않는다', () => {
    const v = [0, 0.3, 0.6, 1].map((speed) => smearOf({ speed }).radial);
    for (let i = 1; i < 4; i++) expect(v[i]!).toBeGreaterThan(v[i - 1]!);
    expect(smearSize(smearOf({ speed: 9, boost: true, dive: 9, yaw: 9, pitch: 9 }, 3))).toBeLessThanOrEqual(1);
  });
  it('도는 쪽으로 쓸리고, 세기 0이면 멈춘 화면이다', () => {
    expect(smearOf({ speed: 0, yaw: 0.5 }).x).toBeGreaterThan(0);
    expect(smearOf({ speed: 0, yaw: -0.5 }).x).toBeLessThan(0);
    const s = smearOf({ speed: 1, boost: true, yaw: 1 }, 0);
    expect(smearSize(s)).toBe(smearSize(STILL));
  });
  it('휴대폰은 덜 읽고, 가운데는 또렷하게 남긴다', () => {
    expect(BLUR.tapsLite).toBeLessThan(BLUR.taps);
    expect(MOTION_GLSL).toContain(`smoothstep(${BLUR.clear.toFixed(3)}`);
    expect(MOTION_GLSL).toContain('uniform vec3 uSmear');
  });
});

describe('색보정', () => {
  it('ACES 곡선은 어두운 곳에서 0, 밝은 곳에서 1에 다가가며 늘 오른다', () => {
    const v = [0, 0.05, 0.2, 0.6, 1.5, 6].map(aces);
    expect(v[0]).toBeCloseTo(0, 2);
    for (let i = 1; i < v.length; i++) expect(v[i]!).toBeGreaterThan(v[i - 1]!);
    expect(v.at(-1)!).toBeLessThanOrEqual(1);
  });
  it('세기 1이면 원래 톤 그대로, 0이면 아무 효과가 없다', () => {
    for (const l of Object.values(LOOKS)) expect(gradeBy(l, 1)).toBe(l);
    const off = gradeBy(MODERN_LOOK, 0);
    for (const k of ['bloom', 'saturation', 'contrast', 'grain', 'vignette', 'split', 'rays'] as const) expect(off[k], k).toBe(PLAIN[k]);
  });
  it('반만 걸면 가운데 값이다', () => {
    expect(gradeBy(MODERN_LOOK, 0.5).contrast).toBeCloseTo((1 + MODERN_LOOK.contrast) / 2);
    expect(gradeBy(MODERN_LOOK, 0.5).vignette).toBeCloseTo(MODERN_LOOK.vignette / 2);
  });
  it('현대전은 그늘이 푸르고 햇살이 누렇게 갈린다', () => {
    const { shadow, light } = tonesOf(MODERN_LOOK);
    expect(shadow[2]).toBeGreaterThan(shadow[0]);
    expect(light[0]).toBeGreaterThan(light[2]);
  });
});

describe('겉면(PBR)', () => {
  it('갑판은 거칠고 레일은 쇠답게 반들거리고 유리는 매끈하다', () => {
    expect(SKIN.deck.rough).toBeGreaterThan(SKIN.steel.rough);
    expect(SKIN.steel.metal).toBeGreaterThan(0.9);
    expect(SKIN.glass.rough).toBeLessThan(0.1);
  });
  it('닳으면 매끈해지고 녹슬면 거칠어진다', () => {
    expect(worn(0.6, 1)).toBeLessThan(0.6);
    expect(worn(0.6, 0, 1)).toBeGreaterThan(0.6);
    expect(worn(0.6, 0)).toBe(0.6);
  });
  it('도장과 선체는 표준 재질, 덮개는 물리 재질이다', () => {
    for (const m of [paintMaterial(), hullMaterial()]) {
      expect(m).toBeInstanceOf(THREE.MeshStandardMaterial);
      expect(m.metalness).toBeGreaterThan(0.2);
    }
    const g = glassMaterial();
    expect(g).toBeInstanceOf(THREE.MeshPhysicalMaterial);
    expect(g.clearcoat).toBe(1);
    expect(g.transparent).toBe(true);
  });
  it('정점 색마다 정한 겉면을 찾아 입히고, 모르는 색은 도장이다', () => {
    const g = new THREE.BufferGeometry();
    const c = [0x8a929c, 0xff0000].flatMap((h) => new THREE.Color(h).toArray());
    g.setAttribute('color', new THREE.Float32BufferAttribute(c, 3));
    dress(g, { 0x8a929c: [0.2, 0.9] });
    const a = g.getAttribute('aPbr');
    expect([a.getX(0), a.getY(0)].map((v) => +v.toFixed(3))).toEqual([0.2, 0.9]);
    expect(a.getX(1)).toBeCloseTo(SKIN.paint.rough);
  });
  it('갑판의 도면은 늘 같고, 이음매·녹·타이어 자국이 갑판 안에 있다', () => {
    const p = deckPlan();
    expect(p).toEqual(deckPlan());
    expect(deckPlan(9)).not.toEqual(p);
    for (const x of p.seamX) expect(Math.abs(x)).toBeLessThan(DECK.x);
    for (const z of p.seamZ) expect(Math.abs(z)).toBeLessThan(DECK.z);
    expect(p.rust.length).toBeGreaterThan(50);
    expect(p.tire.length).toBeGreaterThan(50);
    expect(p.tint).toHaveLength((p.seamX.length + 1) * (p.seamZ.length + 1));
  });
  it('레일과 활주로가 규칙의 자리와 맞는다', () => {
    expect(RAILS[0].x).toBe(BOAT.rail);
    expect(RAILS[0].z1).toBeGreaterThan(BOAT.bow);
    expect(STRIP.from.z).toBeLessThan(BOAT.stern);
    expect(DECK.z).toBe(BOAT.stern);
  });
});

describe('세기 조절', () => {
  afterEach(() => {
    graphics.stage(false);
    graphics.set({ ...Object.fromEntries(TECHS.map((t) => [t, 1])), shared: { classicSea: true, classicSky: true, classicClouds: true } });
  });
  it('여덟 값과 클래식 공유 셋이 모두 켜진 채 시작한다', () => {
    const s = graphics.state();
    expect(TECHS).toEqual(['wave', 'pbr', 'atmosphere', 'clouds', 'volumetric', 'motionBlur', 'grading', 'erosion']);
    for (const t of TECHS) expect(s[t]).toMatchObject({ on: true, level: 1 });
    expect(s.shared).toEqual({ classicSea: true, classicSky: true, classicClouds: true });
  });
  it('클래식에서는 덜 걸고 현대전에서는 다 건다', () => {
    expect(graphics.of('wave')).toBe(CLASSIC.wave);
    graphics.stage(true);
    expect(TECHS.every((t) => graphics.of(t) === 1)).toBe(true);
    expect(graphics.state().scene).toBe('modern');
  });
  it('클래식의 색보정은 원래 세기 그대로다', () => {
    expect(CLASSIC.grading).toBe(1);
    expect(gradeBy(LOOKS.dusk, graphics.of('grading'))).toBe(LOOKS.dusk);
  });
  it('참·거짓과 숫자를 받고 범위를 넘으면 자른다', () => {
    graphics.set({ wave: false, clouds: 0.4, pbr: 99, erosion: -3 });
    expect([graphics.level.wave, graphics.level.clouds, graphics.level.pbr, graphics.level.erosion]).toEqual([0, 0.4, MAX_LEVEL, 0]);
    graphics.set({ wave: true });
    expect(graphics.level.wave).toBe(1);
  });
  it('숫자가 아닌 값과 모르는 이름은 건너뛴다', () => {
    graphics.set({ wave: NaN, nope: 3 } as never);
    expect(graphics.level.wave).toBe(1);
    expect(graphics.state()).not.toHaveProperty('nope');
  });
  it('클래식 공유를 끄면 그 갈래만 0이 되고 현대전은 그대로다', () => {
    graphics.set({ shared: { classicSea: false } });
    expect(graphics.of('wave')).toBe(0);
    expect(graphics.of('clouds')).toBeGreaterThan(0);
    graphics.stage(true);
    expect(graphics.of('wave')).toBe(1);
  });
  it('재질들이 함께 보는 배열에 바로 적힌다', () => {
    const a = new Float32Array(30);
    graphics.bind(a, 6);
    graphics.set({ wave: 0.5 });
    expect(a[6]).toBeCloseTo(0.5 * CLASSIC.wave);
    graphics.stage(true);
    expect(a[6]).toBeCloseTo(0.5);
    expect(TAIL * 3).toBeGreaterThanOrEqual(TECHS.length);
  });
  it('셰이더의 이름이 같은 칸을 가리킨다', () => {
    const d = gfxDefines(12);
    expect(d).toContain('#define GFX_WAVE uAir[12].x');
    expect(d).toContain('#define GFX_MOTION_BLUR uAir[13].z');
    expect(d).toContain('#define GFX_EROSION uAir[14].y');
  });
  it('공유하는 갈래는 바다·하늘·구름이다', () => {
    expect(SHARES).toEqual({ classicSea: ['wave'], classicSky: ['atmosphere', 'erosion'], classicClouds: ['clouds', 'volumetric'] });
  });
});
