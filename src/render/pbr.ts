import * as THREE from 'three';
import { clamp, mulberry32 } from '../core/math';
import { NOISE_GLSL } from '../view/build';
import { canvasTexture } from '../view/textures';

/** 겉면마다의 거칠기와 금속성. 단색 면에 쓰임새의 흔적을 남긴다. */
export const SKIN = {
  /** 미끄럼 방지를 바른 갑판 */
  deck: { rough: 0.88, metal: 0.18 },
  /** 갈려서 반들거리는 레일과 셔틀 */
  steel: { rough: 0.3, metal: 0.95 },
  /** 녹 */
  rust: { rough: 0.97, metal: 0.05 },
  /** 기체 도장. seam: 패널 이음매의 간격(m) */
  paint: { rough: 0.5, metal: 0.32, seam: 1.15 },
  /** 배의 몸체 */
  hull: { rough: 0.62, metal: 0.4, seam: 6 },
  /** 조종석 덮개 */
  glass: { rough: 0.05, metal: 0 },
} as const;
/** 쓸린 정도(0 새것, 1 다 닳음)에 따른 거칠기. 도장이 벗겨지면 쇠가 드러나 매끈해지고, 녹이 슬면 다시 거칠어진다. */
export const worn = (rough: number, wear: number, rust = 0): number => clamp(rough + (SKIN.steel.rough - rough) * clamp(wear, 0, 1) * 0.6 + (SKIN.rust.rough - rough) * clamp(rust, 0, 1), 0.04, 1);

/* ---------- 정점마다 다른 겉면 ---------- */
export type Skin = readonly [rough: number, metal: number, glow?: number];
/** 정점 색을 보고 겉면을 정한다. 표에 없는 색은 rest다. GeoBuilder가 면마다 명도를 조금씩 흔들므로 색조를 먼저 견준다. */
export function dress(g: THREE.BufferGeometry, table: Readonly<Record<number, Skin>>, rest: Skin = [SKIN.paint.rough, SKIN.paint.metal]): THREE.BufferGeometry {
  const c = g.getAttribute('color') as THREE.BufferAttribute;
  const keys = Object.entries(table).map(([hex, skin]) => [new THREE.Color(Number(hex)), skin] as const);
  const found = new Map<string, Skin>();
  const pick = (r: number, gr: number, b: number): Skin => {
    let [best, off] = [rest, 0.05];
    for (const [k, skin] of keys) {
      const gain = (r + gr + b) / (k.r + k.g + k.b || 1);
      if (gain < 0.8 || gain > 1.1) continue;
      const d = (Math.abs(r / gain - k.r) + Math.abs(gr / gain - k.g) + Math.abs(b / gain - k.b)) / (k.r + k.g + k.b) + Math.abs(gain - 0.97) * 0.1;
      if (d < off) [best, off] = [skin, d];
    }
    return best;
  };
  const a = new Float32Array(c.count * 3);
  for (let i = 0; i < c.count; i++) {
    const rgb = [c.getX(i), c.getY(i), c.getZ(i)] as const;
    const key = rgb.map((v) => v.toFixed(4)).join();
    if (!found.has(key)) found.set(key, pick(...rgb));
    const [rough, metal, glow = 0] = found.get(key)!;
    a.set([rough, metal, glow], i * 3);
  }
  g.setAttribute('aPbr', new THREE.BufferAttribute(a, 3));
  return g;
}

export interface Plating {
  /** 이음매의 간격(m)과 굵기(m) */
  seam?: number;
  line?: number;
  /** 얼룩의 짙기, 녹의 양 0..1 */
  grime?: number;
  rust?: number;
  /** 기수(-z)에서 뒤로 흐르는 자국이면 z, 아래로 흘러내리는 자국이면 y */
  flow?: 'z' | 'y';
}
/**
 * 물체 좌표에서 패널 이음매·때·닳은 자국을 그려 넣는다. 정점 수와 상관없이 또렷하고, 멀어지면 번지지 않고 사라진다.
 * 공용 세기(GFX_PBR)를 따라 옅어지므로 끄면 단색 도장으로 돌아간다.
 */
export function plated<T extends THREE.MeshStandardMaterial | THREE.MeshLambertMaterial>(m: T, { seam = SKIN.paint.seam, line = 0.012, grime = 0.22, rust = 0, flow = 'z' }: Plating = {}): T {
  m.onBeforeCompile = (s) => {
    s.vertexShader = s.vertexShader
      .replace('#include <common>', '#include <common>\nattribute vec3 aPbr; varying vec3 vPbr, vPlateP, vPlateN;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvPbr = aPbr; vPlateP = position; vPlateN = normal;');
    s.fragmentShader = s.fragmentShader
      .replace('#include <common>', /* glsl */ `#include <common>
        varying vec3 vPbr, vPlateP, vPlateN;
        float plateSeam, plateWear, plateRust, plateK;
        ${NOISE_GLSL}
        float plateLine(float v, float gap) {
          float w = fwidth(v);
          float d = abs(fract(v / gap + 0.5) - 0.5) * gap;
          return (1.0 - smoothstep(${line.toFixed(4)}, ${line.toFixed(4)} + w * 1.2, d)) * min(1.0, ${(line * 2.4).toFixed(4)} / w) * (1.0 - smoothstep(${(line * 6).toFixed(4)}, ${(line * 26).toFixed(4)}, w));
        }`)
      .replace('#include <color_fragment>', /* glsl */ `#include <color_fragment>
        #ifdef USE_FOG
          plateK = GFX_PBR;
        #else
          plateK = 1.0;
        #endif
        {
          vec3 n = abs(vPlateN);
          vec2 q = n.y > max(n.x, n.z) ? vPlateP.xz : (n.x > n.z ? vPlateP.zy : vPlateP.xy);
          // 이웃한 줄끼리 어긋나게 이어 붙인다
          float row = floor(q.y / ${seam.toFixed(2)} + 0.5);
          plateSeam = max(plateLine(q.y, ${seam.toFixed(2)}), plateLine(q.x + row * ${(seam * 0.61).toFixed(3)}, ${(seam * 1.7).toFixed(2)}));
          float px = max(fwidth(q.x), fwidth(q.y));
          float near = 1.0 - smoothstep(${(seam * 0.05).toFixed(3)}, ${(seam * 0.4).toFixed(3)}, px);
          float panel = sHash(vec2(row, floor((q.x + row * ${(seam * 0.61).toFixed(3)}) / ${(seam * 1.7).toFixed(2)} + 0.5)) + 3.0);
          float big = sNoise(q * ${(0.42 / seam).toFixed(3)} + 5.0);
          float run = ${flow === 'z' ? `sNoise(vec2((vPlateP.x + vPlateP.y) * ${(4.6 / seam).toFixed(2)}, vPlateP.z * ${(0.62 / seam).toFixed(2)}))` : `sNoise(vec2((vPlateP.x + vPlateP.z) * ${(3.4 / seam).toFixed(2)}, vPlateP.y * ${(0.5 / seam).toFixed(2)}))`};
          plateWear = clamp((run - 0.45) * 0.9 + (panel - 0.5) * 0.35 * near, 0.0, 1.0);
          plateRust = ${rust.toFixed(2)} * smoothstep(0.52, 0.8, big * 0.55 + run * 0.45 + plateSeam * 0.12);
          vec3 c = diffuseColor.rgb * (1.0 + ((big - 0.5) * 0.9 + (run - 0.5) * 0.8 + (panel - 0.5) * 0.35 * near) * ${grime.toFixed(2)});
          c = mix(c, vec3(0.23, 0.09, 0.035), plateRust);
          c = mix(c, c * 0.42, plateSeam * 0.8);
          diffuseColor.rgb = mix(diffuseColor.rgb, c, min(plateK, 1.0));
        }`)
      .replace('#include <roughnessmap_fragment>', /* glsl */ `
        float roughnessFactor = vPbr.x > 0.0 ? vPbr.x : roughness;
        roughnessFactor = clamp(roughnessFactor + (plateRust * 0.4 + plateSeam * 0.25 - plateWear * 0.3 * step(0.2, roughnessFactor)) * plateK, 0.04, 1.0);`)
      .replace('#include <metalnessmap_fragment>', /* glsl */ `
        float metalnessFactor = vPbr.x > 0.0 ? vPbr.y : metalness;
        metalnessFactor = clamp(metalnessFactor + (plateWear * 0.35 - plateRust * 0.6) * plateK, 0.0, 1.0) * min(plateK * 1.5, 1.0);`)
      .replace('#include <emissivemap_fragment>', '#include <emissivemap_fragment>\ntotalEmissiveRadiance += vColor.rgb * vPbr.z * 3.0;');
  };
  m.customProgramCacheKey = () => `plated:${seam}:${line}:${grime}:${rust}:${flow}`;
  return m;
}
/** 기체 도장 */
export const paintMaterial = (o: Plating = {}): THREE.MeshStandardMaterial => plated(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: SKIN.paint.rough, metalness: SKIN.paint.metal }), o);
/** 바닷물에 흘러내린 자국과 녹이 있는 배의 겉면 */
export const hullMaterial = (o: Plating = {}): THREE.MeshStandardMaterial => plated(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: SKIN.hull.rough, metalness: SKIN.hull.metal }), { seam: SKIN.hull.seam, line: 0.05, grime: 0.34, rust: 0.4, flow: 'y', ...o });
/** 하늘이 비치는 조종석 유리. 화면을 한 번 더 그리는 투과 대신 옅게 비치는 색과 겉칠만 쓴다. */
export const glassMaterial = (tint = 0x1a2c34): THREE.MeshPhysicalMaterial => new THREE.MeshPhysicalMaterial({ color: tint, roughness: SKIN.glass.rough, metalness: SKIN.glass.metal, clearcoat: 1, clearcoatRoughness: 0.03, envMapIntensity: 1.5, transparent: true, opacity: 0.74, side: THREE.DoubleSide });

/* ---------- 갑판 ---------- */
/** 갑판의 크기(m). x는 좌현에서 우현, z는 뱃머리(-)에서 배꼬리(+). */
export const DECK = { x: 36, z: 140 } as const;
/** 착함 활주로: 배꼬리에서 왼쪽 앞으로 비스듬히 */
export const STRIP = { from: { x: 7, z: 139 }, to: { x: -23, z: -46 }, half: 11 } as const;
/** 캐터펄트 레일 둘. 앞의 것이 우리 자리다. */
export const RAILS = [{ x: 9, z0: -30, z1: -137 }, { x: -8, z0: -52, z1: -137 }] as const;
export interface Mark {
  x: number;
  z: number;
  a: number;
  b: number;
  k: number;
}
/** 철판 줄눈과 녹, 타이어 자국의 자리. 씨앗이 같으면 같은 갑판이다. */
export function deckPlan(seed = 52): { seamX: number[]; seamZ: number[]; rust: Mark[]; tire: Mark[]; tint: number[] } {
  const rng = mulberry32(seed);
  const seams = (half: number, step: number): number[] => Array.from({ length: Math.floor((half * 2) / step) - 1 }, (_, i) => -half + (i + 1) * step + (rng() - 0.5) * 0.4);
  const seamX = seams(DECK.x, 6);
  const seamZ = seams(DECK.z, 10);
  const pick = <T>(l: readonly T[]): T => l[Math.floor(rng() * l.length)]!;
  // 녹은 줄눈을 따라 슨다
  const rust = Array.from({ length: 90 }, () => (rng() < 0.5
    ? { x: pick(seamX), z: (rng() * 2 - 1) * DECK.z, a: 0.3 + rng() * 0.9, b: 1 + rng() * 4.5, k: 0.25 + rng() * 0.5 }
    : { x: (rng() * 2 - 1) * DECK.x, z: pick(seamZ), a: 1 + rng() * 4, b: 0.3 + rng() * 0.8, k: 0.25 + rng() * 0.5 }));
  // 바퀴가 처음 닿는 자리에 고무가 겹겹이 탄다
  const tire = Array.from({ length: 70 }, () => {
    const t = 0.18 + rng() * rng() * 0.6;
    return { x: STRIP.from.x + (STRIP.to.x - STRIP.from.x) * t + (rng() - 0.5) * 11, z: STRIP.from.z + (STRIP.to.z - STRIP.from.z) * t, a: 0.35, b: 9 + rng() * 26, k: 0.1 + rng() * 0.22 };
  });
  return { seamX, seamZ, rust, tire, tint: Array.from({ length: (seamX.length + 1) * (seamZ.length + 1) }, () => rng()) };
}

type Ctx = CanvasRenderingContext2D;
/** 갑판의 색, 거칠기·금속성, 요철을 같은 도면에서 그린다 */
export function deckMaterial(mobile: boolean): THREE.MeshStandardMaterial {
  const plan = deckPlan();
  const [W, H] = mobile ? [512, 1024] : [1024, 2048];
  const [kx, kz] = [W / (DECK.x * 2), H / (DECK.z * 2)];
  const layer = (data: boolean, draw: (c: Ctx) => void): THREE.CanvasTexture => {
    const t = canvasTexture(W, H, (c) => {
      c.scale(kx, kz);
      c.translate(DECK.x, DECK.z);
      draw(c);
    });
    if (data) t.colorSpace = THREE.NoColorSpace;
    return t;
  };
  const plates = (c: Ctx, color: (k: number) => string): void => {
    const xs = [-DECK.x, ...plan.seamX, DECK.x];
    const zs = [-DECK.z, ...plan.seamZ, DECK.z];
    let i = 0;
    for (let a = 0; a < xs.length - 1; a++) {
      for (let b = 0; b < zs.length - 1; b++) {
        c.fillStyle = color(plan.tint[i++]!);
        c.fillRect(xs[a]!, zs[b]!, xs[a + 1]! - xs[a]! + 0.1, zs[b + 1]! - zs[b]! + 0.1);
      }
    }
  };
  const grid = (c: Ctx, style: string, w: number): void => {
    c.strokeStyle = style;
    c.lineWidth = w;
    c.beginPath();
    for (const x of plan.seamX) c.moveTo(x, -DECK.z), c.lineTo(x, DECK.z);
    for (const z of plan.seamZ) c.moveTo(-DECK.x, z), c.lineTo(DECK.x, z);
    c.stroke();
  };
  /** 기체를 묶는 고리의 구멍 */
  const studs = (c: Ctx, style: string): void => {
    c.fillStyle = style;
    for (let x = -DECK.x + 1.5; x < DECK.x; x += 3) for (let z = -DECK.z + 1.5; z < DECK.z; z += 3) c.fillRect(x - 0.13, z - 0.13, 0.26, 0.26);
  };
  const spots = (c: Ctx, list: readonly Mark[], rgb: string, k = 1): void => {
    for (const m of list) {
      c.save();
      c.translate(m.x, m.z);
      c.scale(m.a, m.b);
      const g = c.createRadialGradient(0, 0, 0, 0, 0, 1);
      g.addColorStop(0, `rgba(${rgb},${m.k * k})`);
      g.addColorStop(1, `rgba(${rgb},0)`);
      c.fillStyle = g;
      c.fillRect(-1, -1, 2, 2);
      c.restore();
    }
  };
  /** 착함 활주로를 따라 놓은 좌표계 */
  const strip = (c: Ctx, draw: (length: number) => void): void => {
    const { from, to } = STRIP;
    c.save();
    c.translate(from.x, from.z);
    c.rotate(Math.atan2(to.x - from.x, -(to.z - from.z)));
    draw(Math.hypot(to.x - from.x, to.z - from.z));
    c.restore();
  };
  const paint = (c: Ctx, white: string, yellow: string, red: string): void => {
    strip(c, (l) => {
      c.fillStyle = white;
      for (const s of [-1, 1]) c.fillRect(s * STRIP.half - 0.25, -l, 0.5, l);
      // 가운데 토막줄과 배꼬리의 문턱
      for (let z = 6; z < l - 6; z += 12) c.fillRect(-0.22, -z - 7, 0.44, 7);
      for (let i = -4; i <= 4; i++) c.fillRect(i * 2.2 - 0.6, -7, 1.2, 5);
    });
    for (const r of RAILS) {
      c.fillStyle = yellow;
      c.fillRect(r.x - 4.4, r.z1, 0.24, r.z0 - r.z1);
      c.fillRect(r.x + 4.16, r.z1, 0.24, r.z0 - r.z1);
      c.fillStyle = white;
      c.fillRect(r.x - 4.4, r.z0, 8.8, 0.5);
    }
    // 섬(함교) 둘레의 넘지 말 선
    c.strokeStyle = red;
    c.lineWidth = 0.4;
    c.setLineDash([3, 2]);
    c.strokeRect(17.5, 2, 17.5, 62);
    c.setLineDash([]);
    c.fillStyle = white;
    c.font = 'bold 15px sans-serif';
    c.textAlign = 'center';
    c.save();
    c.translate(-2, -112);
    c.fillText('27', 0, 0);
    c.restore();
  };
  const map = layer(false, (c) => {
    plates(c, (k) => `rgb(${52 + k * 30},${54 + k * 29},${56 + k * 27})`);
    spots(c, plan.rust, '142,72,34', 1.5);
    grid(c, 'rgba(18,17,16,.8)', 0.1);
    studs(c, 'rgba(16,16,16,.7)');
    paint(c, 'rgba(214,214,204,.82)', 'rgba(214,168,54,.85)', 'rgba(190,54,40,.85)');
    spots(c, plan.tire, '14,14,15', 1.6);
  });
  // 초록: 거칠기, 파랑: 금속성 (glTF와 같은 자리)
  const orm = layer(true, (c) => {
    plates(c, (k) => `rgb(0,${Math.round((SKIN.deck.rough - k * 0.12) * 255)},${Math.round((SKIN.deck.metal + k * 0.1) * 255)})`);
    grid(c, `rgb(0,${Math.round(SKIN.steel.rough * 380)},200)`, 0.16);
    spots(c, plan.rust, '0,250,12');
    paint(c, 'rgba(0,120,30,.8)', 'rgba(0,120,30,.8)', 'rgba(0,120,30,.8)');
    spots(c, plan.tire, '0,96,20', 1.6);
  });
  const bump = layer(true, (c) => {
    plates(c, (k) => `rgb(${150 + k * 20},0,0)`);
    grid(c, 'rgb(40,0,0)', 0.14);
    spots(c, plan.rust, '110,0,0');
    studs(c, 'rgb(20,0,0)');
  });
  return new THREE.MeshStandardMaterial({ map, roughnessMap: orm, metalnessMap: orm, bumpMap: bump, bumpScale: 1.4, roughness: 1, metalness: 1 });
}
