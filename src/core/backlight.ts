import type { Environment } from './environment';

/**
 * 제6막의 역광 보정. 낮은 해를 마주 보는 막이라 눈 쪽 면은 모두 그늘이다.
 * 제6막의 화면이 켜져 있는 동안에만 살아 있어 다른 막의 빛은 그대로다.
 */
export const BACKLIGHT = {
  /** 구름 바다가 되비추는 빛 */
  hemi: { sky: 0xd6e2f4, ground: 0xc9a988, power: 1.15 },
  /** 터렛을 따라 도는 보조광 둘. at은 눈에서 본 광원의 쪽: +y 위, +z 눈의 등 뒤. */
  front: { color: 0xfff0dc, power: 1.7, at: [0.25, 0.75, 1] },
  side: { color: 0xc4d6ff, power: 1, at: [-1, 0.35, 0.25] },
  /** 총과 터렛 뼈대: 검은 쇠 대신 회청색 건메탈 */
  gun: { iron: 0x343c42, edge: 0x59646b, bolt: 0x8d989e, emissive: 0x0d1013, roughness: 0.52, metalness: 0.2 },
  /** 기체의 그늘면이 스스로 띠는 옅은 빛 */
  hull: { bomber: 0x0e1114, raider: 0x17140f },
  /** 눈을 보는 그늘면의 휘도가 이 아래로 내려가면 실루엣으로 뭉개진다 (톤매핑 전 선형 값) */
  floor: 0.03,
} as const;

/** 상태에 싣는 보정 값: 켜졌는지, 더한 빛 셋의 세기, 그늘면의 휘도(총·총 모서리)와 그 바닥 */
export interface LightState {
  on: boolean;
  hemi: number;
  front: number;
  side: number;
  gun: number;
  edge: number;
  floor: number;
}
export const lightState = (on: boolean, e: Environment): LightState => {
  const { hemi, front, side, gun, floor } = BACKLIGHT;
  const face = (c: number): number => Math.round(shadeOf(c, [0, 0, 1], e, on, on ? gun.emissive : 0) * 1e4) / 1e4;
  return { on, hemi: on ? hemi.power : 0, front: on ? front.power : 0, side: on ? side.power : 0, gun: face(gun.iron), edge: face(gun.edge), floor };
};

const linear = (c: number): number => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
/** 0xrrggbb의 선형 휘도 0..1 */
export const lumaOf = (hex: number): number => [0.2126, 0.7152, 0.0722].reduce((s, k, i) => s + k * linear(((hex >> (16 - i * 8)) & 255) / 255), 0);

/**
 * 해를 등진 면이 눈에 돌려주는 휘도의 어림값. 난반사만 세고, 환경맵과 반짝임은 더해지기만 하므로 뺀다.
 * n: 면이 보는 쪽 (눈의 좌표: +y 위, +z 눈), fix: 보정을 켰는지
 */
export function shadeOf(albedo: number, n: readonly [number, number, number], e: Environment, fix: boolean, glow = 0): number {
  const [x, y, z] = n;
  const hemi = (sky: number, ground: number, power: number): number => power * (lumaOf(ground) + (lumaOf(sky) - lumaOf(ground)) * (y * 0.5 + 0.5));
  const from = ({ color, power, at: [a, b, c] }: { color: number; power: number; at: readonly [number, number, number] }): number =>
    (power * lumaOf(color) * Math.max(0, x * a + y * b + z * c)) / Math.hypot(a, b, c);
  let light = hemi(e.sky.top, e.sky.ground, e.sky.power) + lumaOf(e.ambient.color) * e.ambient.power;
  if (fix) light += hemi(BACKLIGHT.hemi.sky, BACKLIGHT.hemi.ground, BACKLIGHT.hemi.power) + from(BACKLIGHT.front) + from(BACKLIGHT.side);
  return (lumaOf(albedo) * light) / Math.PI + lumaOf(glow);
}
