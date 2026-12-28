// @ts-expect-error node의 형식 정의는 이 저장소에 없다. 파일을 읽는 데만 쓴다.
import { existsSync, readFileSync, statSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { ENVIRONMENTS, type EnvId, type Rgb } from '../src/core/environment';
import { gradingState, LOOKS, splitTone } from '../src/core/grading';
import { HDRI, horizonAir, IBL, iblOf, paintsSky, skyUv, sourceOf, toneSky } from '../src/core/hdri';

const IDS = Object.keys(LOOKS) as EnvId[];
const rgb = (hex: number): readonly [number, number, number] => [(hex >> 16) & 255, (hex >> 8) & 255, hex & 255];
const FILE = `public/${HDRI.url}`;

describe('HDRI 매니페스트', () => {
  it('바깥 주소가 아니라 함께 실은 파일을 가리킨다', () => {
    expect(HDRI.url).not.toMatch(/^(https?:)?\/\//);
    expect(HDRI.url.startsWith('/')).toBe(false);
    expect(existsSync(FILE)).toBe(true);
  });
  it('1K 이하의 Radiance HDR이고 2MB를 넘지 않는다', () => {
    const head: string = readFileSync(FILE).subarray(0, 512).toString('latin1');
    expect(head.startsWith('#?')).toBe(true);
    expect(head).toContain(`-Y ${HDRI.height} +X ${HDRI.width}`);
    expect(HDRI.width).toBeLessThanOrEqual(1024);
    expect(statSync(FILE).size).toBeLessThan(2 * 1024 * 1024);
  });
  it('출처와 CC0 표기가 파일 옆에 있다', () => {
    const text = readFileSync('public/hdri/CREDITS.md', 'utf8');
    expect(HDRI.license).toBe('CC0-1.0');
    expect(text).toMatch(/CC0/);
    expect(text).toMatch(/Poly Haven/i);
    expect(text).toContain('dusk_1k.hdr');
  });
  it('소스 어디에서도 외부 HDRI 주소를 부르지 않는다', () => {
    for (const f of ['src/view/hdri.ts', 'src/core/hdri.ts', 'src/view/world.ts', 'index.html']) expect(readFileSync(f, 'utf8')).not.toMatch(/https?:\/\/[^\s'"]*(polyhaven|\.hdr)/);
  });
});

describe('하늘의 출처와 폴백', () => {
  it('다 읽었고 켜져 있을 때만 HDRI다', () => {
    expect(sourceOf('ready', true)).toBe('hdri');
  });
  it('읽는 중이거나, 실패했거나, 끄면 절차적 하늘이다', () => {
    expect([sourceOf('loading', true), sourceOf('failed', true), sourceOf('ready', false), sourceOf('failed', false)]).toEqual(Array(4).fill('procedural'));
  });
  it('노을 프리셋만 사진을 하늘로 깔고 나머지는 빛만 받는다', () => {
    expect(IDS.filter(paintsSky)).toEqual(['dusk']);
  });
  it('하늘 좌표는 그림 안에 있고, 해에서 멀수록 왼쪽으로 간다', () => {
    let was = 1;
    for (let az = 0; az <= Math.PI; az += 0.1) {
      const { u, v } = skyUv(az, 0.3);
      expect(u).toBeGreaterThan(0);
      expect(u).toBeLessThan(was);
      expect(v).toBeGreaterThan(0.5);
      expect(v).toBeLessThanOrEqual(1);
      was = u;
    }
  });
  it('높이 볼수록 그림의 위쪽을 읽고, 땅 아래를 봐도 수평선에서 멈춘다', () => {
    expect(skyUv(1, 1.2).v).toBeGreaterThan(skyUv(1, 0.2).v);
    expect(skyUv(1, -1).v).toBe(skyUv(1, 0).v);
    expect(skyUv(0, Math.PI / 2).v).toBeCloseTo(1, 6);
  });
  it('아무리 밝은 값도 화면 색 안에 담긴다', () => {
    for (const c of [[0, 0, 0], [0.2, 0.1, 0.05], [900, 400, 60], [-1, 2, 0]] as Rgb[]) for (const x of toneSky(c)) {
      expect(x).toBeGreaterThanOrEqual(0);
      expect(x).toBeLessThanOrEqual(1);
    }
  });
  it('안개 색은 해 쪽·옆·반대쪽에서 따로 읽는다', () => {
    const air = horizonAir((az) => (az < 0.5 ? [4, 2, 0.5] : az < 2 ? [1, 0.8, 0.7] : [0.2, 0.3, 0.6]));
    expect(air.hazeE[0]).toBeGreaterThan(air.haze[0]);
    expect(air.haze[0]).toBeGreaterThan(air.hazeW[0]);
    expect(air.hazeW[2]).toBeGreaterThan(air.hazeW[0]);
  });
});

describe('환경광(IBL)', () => {
  it('세 프리셋 모두 세기가 있고, 밤이 가장 어둡다', () => {
    for (const id of IDS) expect(IBL[id].power).toBeGreaterThan(0);
    expect(IBL.night.power).toBeLessThan(Math.min(IBL.dusk.power, IBL.overcast.power));
  });
  it('노을은 사진의 빛깔을 살리고, 흐림과 밤은 밝기만 받는다', () => {
    expect(IBL.dusk.warmth).toBe(1);
    expect(IBL.overcast.warmth).toBeLessThan(0.2);
    expect(IBL.night.warmth).toBeLessThan(0.2);
    expect(IBL.night.tint[2]).toBeGreaterThan(IBL.night.tint[0]);
  });
  it('환경맵을 더한 만큼 반구광을 줄여 장면이 뜨지 않는다', () => {
    for (const id of IDS) expect(IBL[id].ambient).toBeLessThan(1);
  });
  it('지붕 아래에서는 하늘빛이 거의 들지 않는다', () => {
    const inside = iblOf({ ...ENVIRONMENTS.dusk, roofed: true });
    expect(inside.power).toBeCloseTo(IBL.dusk.power * 0.2, 6);
    expect(inside.ambient).toBe(1);
    expect(iblOf(ENVIRONMENTS.dusk)).toEqual(IBL.dusk);
  });
});

describe('컬러 그레이딩 프리셋', () => {
  it.each(IDS)('%s: 블룸·그레인·비네트가 모두 걸린다', (id) => {
    const k = LOOKS[id];
    expect(k.bloom).toBeGreaterThan(0);
    expect(k.grain).toBeGreaterThan(0);
    expect(k.vignette).toBeGreaterThanOrEqual(0.4);
    expect(k.vignette).toBeLessThan(0.7);
  });
  it.each(IDS)('%s: 어두운 곳은 청록, 밝은 곳은 호박색으로 끌린다', (id) => {
    const [dr, , db] = rgb(LOOKS[id].splitShadow);
    const [lr, lg, lb] = rgb(LOOKS[id].splitLight);
    expect(db).toBeGreaterThan(dr + 60);
    expect(lr).toBeGreaterThan(lg);
    expect(lg).toBeGreaterThan(lb);
  });
  it.each(IDS)('%s: 그레인은 눈에 거슬리지 않을 만큼만 얹는다', (id) => {
    expect(LOOKS[id].grain).toBeLessThan(0.06);
  });
  it('색을 옮겨도 회색의 밝기는 그대로다', () => {
    for (const id of IDS) for (const hex of [LOOKS[id].splitShadow, LOOKS[id].splitLight]) {
      const [r, g, b] = splitTone(hex, LOOKS[id].split);
      expect(r * 0.299 + g * 0.587 + b * 0.114).toBeCloseTo(1, 6);
    }
  });
  it('세기가 0이면 아무 색도 곱하지 않는다', () => {
    expect(splitTone(0x3c749c, 0)).toEqual([1, 1, 1]);
  });
  it('켜면 프리셋 값을, 끄면 효과가 없는 값을 알린다', () => {
    const on = gradingState(LOOKS.dusk, true);
    expect(on).toMatchObject({ enabled: true, bloom: LOOKS.dusk.bloom, vignette: LOOKS.dusk.vignette, grain: LOOKS.dusk.grain });
    expect(on.splitShadow).toMatch(/^#[0-9a-f]{6}$/);
    expect(gradingState(LOOKS.dusk, false)).toEqual({ enabled: false, bloom: 0, splitShadow: '#ffffff', splitLight: '#ffffff', vignette: 0, grain: 0 });
  });
});
