import { clamp } from '../core/math';
import { CLOUD_LIGHT } from './clouds';
import { ERODE } from './erosion';
import { SEA } from './ocean';
import { SKIN } from './pbr';
import { BLUR, TONE } from './postfx';
import { SCATTER } from './scattering';

/** 여섯 가지 그래픽 기술의 이름. 구름은 빛을 받는 모양(clouds)과 뚫고 지나가는 느낌(volumetric)으로 나눈다. */
export const TECHS = ['wave', 'pbr', 'atmosphere', 'clouds', 'volumetric', 'motionBlur', 'grading', 'erosion'] as const;
export type Tech = (typeof TECHS)[number];
/** 클래식 캠페인이 함께 쓰는 갈래와, 거기서 거는 세기 */
export const SHARES = { classicSea: ['wave'], classicSky: ['atmosphere', 'erosion'], classicClouds: ['clouds', 'volumetric'] } as const satisfies Record<string, readonly Tech[]>;
export type Share = keyof typeof SHARES;
/** 옛 막의 색감을 지키려고 클래식에서는 덜 건다 */
export const CLASSIC: Record<Tech, number> = { wave: 0.7, pbr: 0.8, atmosphere: 0.6, clouds: 0.75, volumetric: 0.7, motionBlur: 0.7, grading: 1, erosion: 0.6 };
/** 세기의 위 끝. 1이 만든 그대로다. */
export const MAX_LEVEL = 1.5;

export type GraphicsPatch = Partial<Record<Tech, boolean | number>> & { shared?: Partial<Record<Share, boolean>> };

/** 재질들이 함께 보는 유니폼 배열의 꼬리. 대기 모듈이 제 배열을 묶어 준다. */
let tail: { array: Float32Array; from: number } | null = null;
/** uAir에서 이 모듈이 쓰는 vec3의 수 */
export const TAIL = 3;

class Graphics {
  readonly level: Record<Tech, number> = Object.fromEntries(TECHS.map((t) => [t, 1])) as Record<Tech, number>;
  readonly shared: Record<Share, boolean> = { classicSea: true, classicSky: true, classicClouds: true };
  /** 지금 그리는 것이 현대전 장면인지 */
  modern = false;

  /** 지금 장면에 실제로 걸리는 세기 */
  of(t: Tech): number {
    if (this.modern) return this.level[t];
    const share = (Object.keys(SHARES) as Share[]).find((s) => (SHARES[s] as readonly Tech[]).includes(t));
    return share && !this.shared[share] ? 0 : this.level[t] * CLASSIC[t];
  }
  bind(array: Float32Array, from: number): void {
    tail = { array, from };
    this.refresh();
  }
  /** 현대전 장면에 들고 날 때 */
  stage(modern: boolean): void {
    this.modern = modern;
    this.refresh();
  }
  /** 모르는 이름과 숫자가 아닌 값은 건너뛴다 */
  set(patch: GraphicsPatch): void {
    for (const t of TECHS) {
      const v = patch[t];
      if (typeof v === 'boolean') this.level[t] = v ? 1 : 0;
      else if (typeof v === 'number' && Number.isFinite(v)) this.level[t] = clamp(v, 0, MAX_LEVEL);
    }
    for (const s of Object.keys(SHARES) as Share[]) if (typeof patch.shared?.[s] === 'boolean') this.shared[s] = patch.shared[s];
    this.refresh();
  }
  private refresh(): void {
    tail?.array.set(TECHS.map((t) => this.of(t)), tail.from);
  }
  /** 자동 검증용 상태: 켜짐과 걸린 세기, 모듈마다의 값 */
  state() {
    const on = (t: Tech) => ({ on: this.level[t] > 0, level: this.level[t], applied: Math.round(this.of(t) * 1000) / 1000 });
    return {
      scene: this.modern ? 'modern' as const : 'classic' as const,
      wave: { ...on('wave'), waves: SEA.waves.length, height: SEA.waves.reduce((s, w) => s + w.amp, 0), foam: SEA.foam },
      pbr: { ...on('pbr'), surfaces: Object.keys(SKIN).length, seam: SKIN.paint.seam },
      atmosphere: { ...on('atmosphere'), scaleHeight: SCATTER.height, g: SCATTER.g },
      clouds: { ...on('clouds'), silver: CLOUD_LIGHT.silver },
      volumetric: { ...on('volumetric'), veil: CLOUD_LIGHT.veil },
      motionBlur: { ...on('motionBlur'), max: BLUR.max, taps: BLUR.taps },
      grading: { ...on('grading'), curve: TONE.curve },
      erosion: { ...on('erosion'), octaves: ERODE.octaves, seed: ERODE.seed },
      shared: { ...this.shared },
    };
  }
}
export const graphics = new Graphics();

/** 셰이더 안의 이름 → uAir의 칸. at: 이 모듈이 받은 첫 vec3의 번호 */
export const gfxDefines = (at: number): string => TECHS.map((t, i) => `#define GFX_${t.replace(/[A-Z]/g, (c) => `_${c}`).toUpperCase()} uAir[${at + Math.floor(i / 3)}].${'xyz'[i % 3]}`).join('\n');
