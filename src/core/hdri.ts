import type { Air, EnvId, Environment, Rgb } from './environment';
import { clamp } from './math';

/** 함께 싣는 노을 HDRI 한 장. 원본의 이름·작성자·라이선스는 public/hdri/CREDITS.md에 있다. */
export const HDRI = {
  /** 문서 기준 상대 경로. 같은 출처에서만 읽는다. */
  url: 'hdri/dusk_1k.hdr',
  license: 'CC0-1.0',
  width: 1024,
  height: 512,
  /** 그림 속 해의 가로 자리(u) */
  sunU: 0.5996,
  /** 해 왼쪽으로 이만큼(라디안)은 건물과 사람이 없다. 이 폭을 접어 하늘 전체를 두른다. */
  clean: 1.8,
  /** 해 원반이 세로로 늘어나지 않게 비켜 가는 각 */
  skip: 0.045,
  /** 수평선의 실루엣을 피해 읽기 시작하는 높이(라디안)와, 노을 띠를 넓히는 굽힘 */
  floor: 0.036,
  bend: 1.25,
  /** 해 원반이 반사와 확산광을 태우지 않게 자르는 밝기 */
  clip: 12,
} as const;

export type HdriStatus = 'loading' | 'ready' | 'failed';
export type SkySource = 'hdri' | 'procedural';
/** 하늘과 환경광의 출처. 아직 읽는 중이거나 실패했거나 껐으면 절차적 하늘이다. */
export const sourceOf = (status: HdriStatus, on: boolean): SkySource => (on && status === 'ready' ? 'hdri' : 'procedural');
/** 노을 사진을 하늘 그림으로 까는 프리셋. 흐림과 밤은 절차적 하늘에 빛만 받는다. */
export const paintsSky = (id: EnvId): boolean => id === 'dusk';

/**
 * 해에서 az(라디안, 0..π)만큼 돌아선 높이 el의 하늘이 HDRI의 어디인지.
 * 깨끗한 왼쪽 절반만 접어 쓰므로 좌우가 같고 이음매가 없다. atmosphere의 셰이더와 같은 식이다.
 */
export function skyUv(az: number, el: number): { u: number; v: number } {
  const top = Math.PI / 2;
  // 해 바로 위에서 접히는 금이 보이지 않게 둥글린다
  const a = Math.sqrt(az * az + 0.01) - 0.1;
  return {
    u: HDRI.sunU - (HDRI.skip + (a * HDRI.clean) / Math.PI) / (Math.PI * 2),
    v: 0.5 + (HDRI.floor + (top - HDRI.floor) * Math.pow(clamp(el, 0, top) / top, HDRI.bend)) / Math.PI,
  };
}

/** HDR 값을 화면(sRGB) 색으로 눌러 담는 노출과 채도 */
export const SKY_TONE = { exposure: 0.4, saturation: 1.5, gamma: 0.52 } as const;
export function toneSky([r, g, b]: Rgb): Rgb {
  const c = [r, g, b].map((x) => Math.pow(1 - Math.exp(-Math.max(x, 0) * SKY_TONE.exposure), SKY_TONE.gamma)) as [number, number, number];
  const l = c[0] * 0.299 + c[1] * 0.587 + c[2] * 0.114;
  return c.map((x) => clamp(l + (x - l) * SKY_TONE.saturation, 0, 1)) as unknown as Rgb;
}
/** 안개와 지평선이 HDRI와 이어지도록, 수평선의 세 방향에서 읽은 색으로 바꿔 끼울 하늘색 */
export const horizonAir = (at: (az: number, el: number) => Rgb): Pick<Air, 'hazeW' | 'haze' | 'hazeE'> => ({
  hazeE: toneSky(at(0, 0.05)), haze: toneSky(at(1.05, 0.05)), hazeW: toneSky(at(Math.PI, 0.05)),
});

export interface Ibl {
  /** 장면에 곱하는 환경맵의 세기 */
  power: number;
  /** 환경맵이 대신하는 만큼 반구광과 환경광을 줄이는 배율 */
  ambient: number;
  /** HDRI의 빛깔을 남기는 정도. 0이면 밝기만 받는다. */
  warmth: number;
  tint: Rgb;
}
/** 노을은 사진 그대로, 흐린 낮은 잿빛으로, 밤은 옅은 남색으로 눌러 받는다 */
export const IBL: Record<EnvId, Ibl> = {
  dusk: { power: 0.42, ambient: 0.62, warmth: 1, tint: [1.06, 1, 0.94] },
  overcast: { power: 0.4, ambient: 0.75, warmth: 0.12, tint: [0.96, 1, 1.06] },
  night: { power: 0.16, ambient: 0.85, warmth: 0.1, tint: [0.5, 0.68, 1.25] },
};
/** 지붕 아래에서는 하늘빛이 거의 들지 않는다 */
export const iblOf = (e: Environment): Ibl => (e.roofed ? { ...IBL[e.id], power: IBL[e.id].power * 0.2, ambient: 1 } : IBL[e.id]);
