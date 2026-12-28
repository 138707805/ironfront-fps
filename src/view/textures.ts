import * as THREE from 'three';
import { CLIFF } from '../core/landmap';
import { grassiness, HALF_X, HALF_Z, PLAZA_R, ROADS, STREAM, YARD, type Rect } from '../core/layout';
import { clamp, mulberry32, noise2, smooth, type Rng } from '../core/math';

type Ctx = CanvasRenderingContext2D;

export function canvasTexture(w: number, h: number, draw: (c: Ctx) => void): THREE.CanvasTexture {
  const el = document.createElement('canvas');
  el.width = w;
  el.height = h;
  draw(el.getContext('2d')!);
  const t = new THREE.CanvasTexture(el);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 8;
  return t;
}

const mix = (a: number[], b: number[], t: number): number[] => a.map((v, i) => v + (b[i]! - v) * t);

/** 4분의 1 해상도로 칠한 땅 색을 부드럽게 확대해 깐다. S는 1m당 화소 수. */
function terrain(c: Ctx, S: number, rng: Rng, at: (x: number, z: number) => number[]): void {
  const [W, H] = [HALF_X * 2 * S, HALF_Z * 2 * S];
  const lw = W / 4;
  const lh = H / 4;
  const small = document.createElement('canvas');
  small.width = lw;
  small.height = lh;
  const sc = small.getContext('2d')!;
  const img = sc.createImageData(lw, lh);
  for (let j = 0; j < lh; j++) {
    for (let i = 0; i < lw; i++) {
      const col = at(i / (S / 4) - HALF_X, j / (S / 4) - HALF_Z);
      const v = 0.94 + rng() * 0.12;
      const k = (j * lw + i) * 4;
      img.data[k] = col[0]! * v;
      img.data[k + 1] = col[1]! * v;
      img.data[k + 2] = col[2]! * v;
      img.data[k + 3] = 255;
    }
  }
  sc.putImageData(img, 0, 0);
  c.drawImage(small, 0, 0, W, H);
}

/** 해안 맵의 바닥: 물밑 모래 → 젖은 모래 → 마른 모래 → 다져진 진지 → 절벽 위 풀밭 */
export function coastTexture(): THREE.CanvasTexture {
  const S = 12;
  const rng = mulberry32(11);
  return canvasTexture(HALF_X * 2 * S, HALF_Z * 2 * S, (c) => {
    const [seabed, wet, dry, dry2, dirt, dirt2, grass, grass2] = [
      [92, 98, 82], [132, 106, 74], [190, 164, 120], [168, 140, 98], [140, 118, 88], [118, 98, 74], [104, 114, 62], [76, 94, 50],
    ];
    const step = (a: number, b: number, v: number): number => Math.min(1, Math.max(0, (v - a) / (b - a)));
    terrain(c, S, rng, (x, z) => {
      const n = noise2(x * 0.5, z * 0.5);
      const wob = (noise2(z * 0.13, 4) - 0.5) * 5 + (rng() - 0.5) * 0.7;
      const sand = mix(dry!, dry2!, n);
      const shore = mix(mix(seabed!, wet!, step(-60, -53, x + wob)), sand, step(-44.5, -41, x + wob));
      if (x < -5) return shore;
      const g = grassiness(x, z) + (rng() - 0.5) * 0.09 + (x > CLIFF.x ? 0.1 : -0.02);
      const land = mix(mix(dirt!, dirt2!, n), mix(grass!, grass2!, n), step(0.44, 0.52, g));
      return mix(sand, land, step(-5, 1, x + wob * 0.5));
    });
    c.setTransform(S, 0, 0, S, (HALF_X * 2 * S) / 2, (HALF_Z * 2 * S) / 2);
    const dot = (x: number, z: number, r: number, col: string, a: number): void => {
      const g = c.createRadialGradient(x, z, 0, x, z, r);
      g.addColorStop(0, `rgba(${col},${a})`);
      g.addColorStop(0.6, `rgba(${col},${a * 0.5})`);
      g.addColorStop(1, `rgba(${col},0)`);
      c.fillStyle = g;
      c.fillRect(x - r, z - r, r * 2, r * 2);
    };
    const speckle = (x0: number, x1: number, n: number, cols: string[], sz: number): void => {
      for (let i = 0; i < n; i++) {
        c.fillStyle = cols[Math.floor(rng() * cols.length)]!;
        const k = sz * (0.4 + rng());
        c.fillRect(x0 + rng() * (x1 - x0), (rng() * 2 - 1) * HALF_Z, k, k * (0.5 + rng()));
      }
    };
    // 물이 밀려왔던 자국과 떠밀려 온 해초·조개
    for (const [x, a] of [[-46.2, 0.2], [-44, 0.15], [-41.6, 0.1]] as const) {
      c.strokeStyle = `rgba(236,226,200,${a})`;
      c.lineWidth = 0.09;
      c.beginPath();
      for (let z = -HALF_Z; z <= HALF_Z; z += 0.7) c.lineTo(x + Math.sin(z * 0.33 + x) * 0.9 + noise2(z * 0.5, x) * 1.3, z);
      c.stroke();
    }
    speckle(-47, -40, 900, ['rgba(58,62,40,.4)', 'rgba(226,212,184,.45)', 'rgba(70,56,40,.35)'], 0.13);
    speckle(-41, -5, 900, ['rgba(120,98,66,.28)', 'rgba(235,214,170,.3)', 'rgba(96,82,64,.35)'], 0.4);
    speckle(-2, HALF_X, 1500, ['rgba(80,66,50,.35)', 'rgba(190,170,138,.28)', 'rgba(60,54,46,.3)'], 0.4);
    // 돌파구에서 절벽까지 다져진 길과 콘크리트 판
    const road = (pts: readonly (readonly [number, number])[], w: number): void => {
      for (const [k, col] of [[1.5, 'rgba(96,80,60,.4)'], [1, 'rgba(152,136,112,.75)']] as const) {
        c.strokeStyle = col;
        c.lineWidth = w * k;
        c.lineJoin = c.lineCap = 'round';
        c.beginPath();
        for (const [x, z] of pts) c.lineTo(x, z);
        c.stroke();
      }
    };
    road([[-9, 0], [24, 0]], 5);
    road([[18, 0], [29, -20], [36.5, -37]], 4);
    road([[18, 0], [29, 20], [36.5, 35]], 4);
    road([[41, 0], [58, 0], [72, 16]], 5);
    road([[37, -10], [48, -8], [62, -20]], 4);
    road([[37, 8.6], [48, 8], [58, 0]], 4);
    for (const [x, z, r] of [[12, 0, 9.4], [58, 0, 8.6]] as const) {
      c.save();
      c.beginPath();
      c.arc(x, z, r, 0, Math.PI * 2);
      c.clip();
      for (let i = -r; i < r; i += 2.4) {
        for (let j = -r; j < r; j += 2.4) {
          const v = 146 + rng() * 26;
          c.fillStyle = `rgba(${v},${v * 0.95},${v * 0.86},.85)`;
          c.fillRect(x + i, z + j, 2.34, 2.34);
        }
      }
      c.restore();
    }
    // 폭발 자국과 바퀴 자국
    for (let i = 0; i < 46; i++) {
      const [x, z, r] = [-46 + rng() * 118, (rng() * 2 - 1) * 50, 1 + rng() * 2.4];
      dot(x, z, r * 1.5, x < -5 ? '96,78,54' : '60,50,40', 0.5);
      dot(x, z, r, '26,20,18', 0.62);
    }
    c.strokeStyle = 'rgba(74,58,42,.34)';
    c.lineWidth = 0.32;
    for (let i = 0; i < 14; i++) {
      const z = (rng() * 2 - 1) * 34;
      const bend = (rng() - 0.5) * 9;
      for (const o of [0, 1.7]) {
        c.beginPath();
        c.moveTo(-49, z + o);
        c.quadraticCurveTo(-34, z + o, -20 + rng() * 2, z + o + bend);
        c.stroke();
      }
    }
    c.textAlign = 'center';
    c.textBaseline = 'middle';
    c.font = '900 4.6px "Arial Black", Arial, sans-serif';
    for (const [t, x, z] of [['B', 12, 4.8], ['C', 58, 5]] as const) {
      c.save();
      c.translate(x, z);
      c.rotate(-Math.PI / 2);
      c.fillStyle = 'rgba(240,236,222,.55)';
      c.fillText(t, 0, 0);
      c.restore();
    }
  });
}

/** 풀밭에 그려 넣는 것. tracks는 굽은 길의 점들이다. */
export interface Land {
  plots: readonly (Rect & { kind: number })[];
  lanes: readonly Rect[];
  river?: Rect;
  tracks?: readonly (readonly (readonly [x: number, z: number])[])[];
}
/** 들판의 바닥: 풀밭, 이랑이 보이는 밭, 흙길, 강바닥 */
export function fieldTexture({ plots, lanes, river, tracks = [] }: Land): THREE.CanvasTexture {
  const S = 12;
  const rng = mulberry32(23);
  return canvasTexture(HALF_X * 2 * S, HALF_Z * 2 * S, (c) => {
    terrain(c, S, rng, (x, z) => {
      const n = noise2(x * 0.4, z * 0.4);
      const dry = noise2(x * 0.09 + 7, z * 0.09);
      return mix(mix([104, 118, 60], [76, 98, 50], n), [152, 138, 84], Math.min(1, Math.max(0, (dry - 0.46) * 5)) * 0.7);
    });
    c.setTransform(S, 0, 0, S, HALF_X * S, HALF_Z * S);
    // 밭: 바탕을 깔고 이랑을 따라 결을 긋는다
    for (const p of plots) {
      const [base, dark, light] = [['#b79a4e', 'rgba(122,92,38,.5)', 'rgba(232,206,126,.45)'], ['#7d6144', 'rgba(52,36,24,.5)', 'rgba(160,128,92,.4)'], ['#67803f', 'rgba(46,70,30,.35)', 'rgba(150,172,86,.3)']][p.kind]!;
      const [w, h] = [p.x1 - p.x0, p.z1 - p.z0];
      c.fillStyle = base!;
      c.fillRect(p.x0, p.z0, w, h);
      for (let z = p.z0 + 0.3; z < p.z1; z += 0.62) {
        for (const [o, col] of [[0, dark!], [0.26, light!]] as const) {
          c.strokeStyle = col;
          c.lineWidth = 0.2;
          c.beginPath();
          for (let x = p.x0; x <= p.x1; x += 1.5) c.lineTo(x, z + o + (noise2(x * 0.3, z) - 0.5) * 0.24);
          c.stroke();
        }
      }
      c.strokeStyle = 'rgba(70,62,36,.5)';
      c.lineWidth = 0.7;
      c.strokeRect(p.x0, p.z0, w, h);
    }
    const speckle = (x0: number, z0: number, x1: number, z1: number, n: number, cols: string[], sz: number): void => {
      for (let i = 0; i < n; i++) {
        c.fillStyle = cols[Math.floor(rng() * cols.length)]!;
        const k = sz * (0.4 + rng());
        c.fillRect(x0 + rng() * (x1 - x0), z0 + rng() * (z1 - z0), k, k * (0.5 + rng()));
      }
    };
    // 강: 젖은 흙 → 자갈 → 바닥
    for (const [grow, col] of river ? ([[2.4, '#8a734e'], [1.2, '#6c6048'], [0, '#3e5a5c']] as const) : []) {
      c.fillStyle = col;
      c.beginPath();
      for (let z = -HALF_Z; z <= HALF_Z; z++) c.lineTo(river!.x0 - grow + Math.sin(z * 0.3) * 0.7 + noise2(z * 0.4, 1), z);
      for (let z = HALF_Z; z >= -HALF_Z; z--) c.lineTo(river!.x1 + grow + Math.sin(z * 0.27 + 2) * 0.7 - noise2(z * 0.4, 5), z);
      c.fill();
    }
    if (river) speckle(river.x0 - 2, -HALF_Z, river.x1 + 2, HALF_Z, 800, ['#8b8374', '#5c5548', '#a39a86', '#4c5a55'], 0.36);
    // 흙길과 두 줄 바퀴 자국
    for (const [grow, col] of [[0.8, 'rgba(118,98,66,.5)'], [0, 'rgba(158,134,96,.85)']] as const) {
      c.fillStyle = col;
      for (const r of lanes) c.fillRect(r.x0 - grow, r.z0 - grow, r.x1 - r.x0 + grow * 2, r.z1 - r.z0 + grow * 2);
    }
    // 굽은 큰길: 갓길 → 다진 흙 → 바퀴 자국 네 줄
    for (const [w, col, side] of [[10, 'rgba(112,94,64,.6)', 0], [7.6, '#9a835c', 0], [0.5, 'rgba(84,64,42,.6)', -2.7], [0.5, 'rgba(84,64,42,.6)', -0.7], [0.5, 'rgba(84,64,42,.6)', 0.7], [0.5, 'rgba(84,64,42,.6)', 2.7]] as const) {
      for (const t of tracks) {
        c.strokeStyle = col;
        c.lineWidth = w;
        c.beginPath();
        for (let i = 1; i < t.length; i += 2) {
          const [[px, pz], [x, z]] = [t[i - 1]!, t[i]!];
          const l = Math.hypot(x - px, z - pz) || 1;
          c.lineTo(x - ((z - pz) / l) * side, z + ((x - px) / l) * side);
        }
        c.stroke();
      }
    }
    for (const r of lanes) {
      const wide = r.x1 - r.x0 > r.z1 - r.z0;
      const mid = wide ? (r.z0 + r.z1) / 2 : (r.x0 + r.x1) / 2;
      const [a, b] = wide ? [r.x0, r.x1] : [r.z0, r.z1];
      c.strokeStyle = 'rgba(96,74,48,.55)';
      c.lineWidth = 0.42;
      for (const s of [-0.85, 0.85]) {
        c.beginPath();
        for (let l = a; l <= b; l += 1.5) {
          const o = mid + s + (noise2(l * 0.2, s) - 0.5) * 0.6;
          if (wide) c.lineTo(l, o);
          else c.lineTo(o, l);
        }
        c.stroke();
      }
      speckle(r.x0, r.z0, r.x1, r.z1, 500, ['rgba(90,72,50,.35)', 'rgba(206,184,144,.35)'], 0.3);
    }
    speckle(-HALF_X, -HALF_Z, HALF_X, HALF_Z, 2600, ['rgba(60,72,34,.35)', 'rgba(190,180,104,.3)', 'rgba(224,214,170,.35)'], 0.3);
    // 포탄 구덩이
    for (let i = 0; i < 22; i++) {
      const [x, z, r] = [-34 + rng() * 46, (rng() * 2 - 1) * 46, 1 + rng() * 1.8];
      const g = c.createRadialGradient(x, z, 0, x, z, r);
      g.addColorStop(0, 'rgba(30,22,16,.75)');
      g.addColorStop(0.6, 'rgba(64,46,30,.45)');
      g.addColorStop(1, 'rgba(64,46,30,0)');
      c.fillStyle = g;
      c.fillRect(x - r, z - r, r * 2, r * 2);
    }
  });
}

/** 맵 전체를 한 장에 그린 바닥: 모래·풀, 아스팔트 도로와 차선, 광장 타일, 야적장 콘크리트, 개울 바닥 */
export function groundTexture(): THREE.CanvasTexture {
  const S = 12;
  const W = HALF_X * 2 * S;
  const H = HALF_Z * 2 * S;
  const rng = mulberry32(7);
  return canvasTexture(W, H, (c) => {
    // 1) 저해상도 지형을 부드럽게 확대해 큰 얼룩을 만든다. 잔결은 표면 셰이더가 입힌다.
    const sandA = [168, 142, 104];
    const sandB = [138, 112, 80];
    const grassA = [104, 116, 62];
    const grassB = [74, 94, 50];
    terrain(c, S, rng, (x, z) => {
      const g = grassiness(x, z) + (rng() - 0.5) * 0.09;
      const n = noise2(x * 0.6, z * 0.6);
      const t = Math.min(1, Math.max(0, (g - 0.42) * 14));
      return mix(mix(sandA, sandB, n), mix(grassA, grassB, n), t);
    });

    // 이후 좌표계는 미터
    c.setTransform(S, 0, 0, S, W / 2, H / 2);
    const speckle = (x0: number, z0: number, x1: number, z1: number, n: number, cols: string[], sz = 0.35): void => {
      for (let i = 0; i < n; i++) {
        c.fillStyle = cols[Math.floor(rng() * cols.length)]!;
        const s = sz * (0.4 + rng());
        c.fillRect(x0 + rng() * (x1 - x0), z0 + rng() * (z1 - z0), s, s * (0.5 + rng()));
      }
    };

    // 2) 개울: 젖은 모래 → 자갈 → 바닥
    const wob = (z: number, k: number): number => Math.sin(z * 0.35 + k) * 0.8 + noise2(z * 0.4, k) * 1.2;
    for (const [grow, col] of [[2.6, '#8f7350'], [1.5, '#6f6048'], [0, '#3e5a5c']] as const) {
      c.fillStyle = col;
      c.beginPath();
      for (let z = STREAM.z0; z <= STREAM.z1; z++) c.lineTo(STREAM.x0 - grow + wob(z, 1), z);
      for (let z = STREAM.z1; z >= STREAM.z0; z--) c.lineTo(STREAM.x1 + grow + wob(z, 5), z);
      c.fill();
    }
    speckle(STREAM.x0 - 2, STREAM.z0, STREAM.x1 + 2, HALF_Z, 700, ['#8b8374', '#5c5548', '#a39a86', '#4c5a55'], 0.4);

    // 3) 도로
    for (const r of ROADS) {
      const [w, h] = [r.x1 - r.x0, r.z1 - r.z0];
      c.fillStyle = 'rgba(110,88,60,.55)';
      c.fillRect(r.x0 - 1.1, r.z0 - 1.1, w + 2.2, h + 2.2);
    }
    for (const r of ROADS) {
      c.fillStyle = '#56544f';
      c.fillRect(r.x0, r.z0, r.x1 - r.x0, r.z1 - r.z0);
    }
    for (const r of ROADS) {
      const area = (r.x1 - r.x0) * (r.z1 - r.z0);
      speckle(r.x0, r.z0, r.x1 - 0.4, r.z1 - 0.4, area * 3.2, ['rgba(255,240,220,.07)', 'rgba(20,18,20,.13)', 'rgba(120,100,80,.12)'], 0.5);
      // 아스팔트 보수 자국과 균열
      for (let i = 0; i < area / 70; i++) {
        c.fillStyle = 'rgba(52,49,50,.5)';
        c.fillRect(r.x0 + rng() * (r.x1 - r.x0 - 3), r.z0 + rng() * (r.z1 - r.z0 - 2), 1 + rng() * 2, 0.6 + rng() * 1.4);
        c.strokeStyle = 'rgba(25,22,24,.6)';
        c.lineWidth = 0.09;
        c.beginPath();
        let x = r.x0 + rng() * (r.x1 - r.x0);
        let z = r.z0 + rng() * (r.z1 - r.z0);
        c.moveTo(x, z);
        for (let k = 0; k < 6; k++) c.lineTo((x += (rng() - 0.5) * 1.8), (z += (rng() - 0.5) * 1.8));
        c.stroke();
      }
      // 가장자리 실선 + 중앙 점선
      const horiz = r.x1 - r.x0 > r.z1 - r.z0;
      const mid = horiz ? (r.z0 + r.z1) / 2 : (r.x0 + r.x1) / 2;
      const [a, b] = horiz ? [r.x0, r.x1] : [r.z0, r.z1];
      const put = (l: number, s: number, len: number, wid: number): void =>
        horiz ? c.fillRect(l, s, len, wid) : c.fillRect(s, l, wid, len);
      const e0 = horiz ? r.z0 : r.x0;
      const e1 = horiz ? r.z1 : r.x1;
      c.fillStyle = 'rgba(233,226,208,.72)';
      for (let l = a; l < b; l += 1) {
        if (rng() < 0.1) continue;
        put(l, e0 + 0.35, 1, 0.16);
        put(l, e1 - 0.5, 1, 0.16);
      }
      c.fillStyle = 'rgba(240,184,62,.85)';
      for (let l = a + 1; l < b - 2; l += 4.5) put(l, mid - 0.09, 2.4, 0.19);
    }

    // 4) A 야적장: 콘크리트 판, 줄눈, 노란 위험 표시
    const yw = YARD.x1 - YARD.x0;
    const yh = YARD.z1 - YARD.z0;
    c.fillStyle = '#9a9082';
    c.fillRect(YARD.x0, YARD.z0, yw, yh);
    for (let x = YARD.x0; x < YARD.x1; x += 3.5) {
      for (let z = YARD.z0; z < YARD.z1; z += 3.5) {
        c.fillStyle = `rgba(${rng() < 0.5 ? '40,34,30' : '255,240,215'},${0.03 + rng() * 0.07})`;
        c.fillRect(x, z, 3.5, 3.5);
        c.fillStyle = 'rgba(50,42,36,.5)';
        c.fillRect(x, z, 3.5, 0.08);
        c.fillRect(x, z, 0.08, 3.5);
      }
    }
    speckle(YARD.x0, YARD.z0, YARD.x1 - 0.5, YARD.z1 - 0.5, 2600, ['rgba(60,50,40,.13)', 'rgba(255,245,225,.1)', 'rgba(150,84,40,.12)'], 0.5);
    c.save();
    c.beginPath();
    c.rect(YARD.x0, YARD.z1 - 1.2, yw, 0.9);
    c.rect(YARD.x1 - 1.2, YARD.z0, 0.9, yh);
    c.clip();
    c.fillStyle = '#d9a52b';
    c.fillRect(YARD.x0, YARD.z0, yw, yh);
    c.strokeStyle = '#2d2a28';
    c.lineWidth = 0.6;
    c.beginPath();
    for (let k = -120; k < 60; k += 1.7) {
      c.moveTo(YARD.x0 + k, YARD.z1);
      c.lineTo(YARD.x0 + k + yh, YARD.z0);
    }
    c.stroke();
    c.restore();

    // 5) B 광장: 동심원 석재 타일
    for (let r = PLAZA_R; r > 0; r -= 1.4) {
      const ring = Math.round(r / 1.4);
      const n = Math.max(6, Math.round((r * Math.PI * 2) / 1.7));
      for (let i = 0; i < n; i++) {
        const a0 = (i / n) * Math.PI * 2 + ring * 0.13;
        const v = 0.88 + rng() * 0.2;
        const base = ring % 4 === 0 ? [168, 106, 76] : ring % 2 ? [201, 178, 142] : [186, 162, 128];
        c.fillStyle = `rgb(${base.map((q) => Math.min(255, q * v) | 0).join(',')})`;
        c.beginPath();
        c.arc(0, 0, r, a0, a0 + (Math.PI * 2) / n + 0.01);
        c.arc(0, 0, Math.max(0, r - 1.4), a0 + (Math.PI * 2) / n + 0.01, a0, true);
        c.fill();
        c.strokeStyle = 'rgba(70,52,38,.35)';
        c.lineWidth = 0.07;
        c.stroke();
      }
    }
    // 횡단보도
    c.fillStyle = 'rgba(236,230,214,.8)';
    for (const x of [-20.5, 18]) for (let z = -4.4; z < 4; z += 1.25) c.fillRect(x, z, 2.6, 0.65);

    // 6) 거점 글자
    c.textAlign = 'center';
    c.textBaseline = 'middle';
    const letter = (t: string, x: number, z: number, px: number, col: string, rot = 0): void => {
      c.save();
      c.translate(x, z);
      c.rotate(rot);
      c.font = `900 ${px}px "Arial Black", Arial, sans-serif`;
      c.fillStyle = col;
      c.fillText(t, 0, 0);
      c.restore();
    };
    letter('A', -36, -25.4, 5, 'rgba(240,236,222,.75)');
    letter('A', -36, -13, 4.4, 'rgba(240,236,222,.6)');
    letter('C', 5, 36.2, 4.6, 'rgba(240,236,222,.6)', Math.PI / 2);
    letter('B', -25.5, 0, 4.2, 'rgba(240,236,222,.6)', Math.PI / 2);
    letter('B', 25.5, 0, 4.2, 'rgba(240,236,222,.6)', -Math.PI / 2);

    // 7) 폭발 그을음, 기름, 바퀴 자국
    for (let i = 0; i < 34; i++) {
      const x = (rng() * 2 - 1) * 70;
      const z = (rng() * 2 - 1) * 48;
      const r = 1 + rng() * 2.6;
      const g = c.createRadialGradient(x, z, 0, x, z, r);
      g.addColorStop(0, 'rgba(24,18,16,.7)');
      g.addColorStop(0.55, 'rgba(34,26,20,.35)');
      g.addColorStop(1, 'rgba(34,26,20,0)');
      c.fillStyle = g;
      c.fillRect(x - r, z - r, r * 2, r * 2);
    }
    c.strokeStyle = 'rgba(28,24,24,.28)';
    c.lineWidth = 0.28;
    for (let i = 0; i < 16; i++) {
      const z = (rng() * 2 - 1) * 3.6;
      const x = (rng() * 2 - 1) * 66;
      const bend = (rng() - 0.5) * 5;
      for (const o of [0, 1.5]) {
        c.beginPath();
        c.moveTo(x, z + o);
        c.quadraticCurveTo(x + 7, z + o, x + 14, z + o + bend);
        c.stroke();
      }
    }
  });
}

export const softDot = (): THREE.CanvasTexture =>
  canvasTexture(64, 64, (c) => {
    const g = c.createRadialGradient(32, 32, 0, 32, 32, 32);
    g.addColorStop(0, 'rgba(255,255,255,1)');
    g.addColorStop(0.25, 'rgba(255,255,255,.55)');
    g.addColorStop(1, 'rgba(255,255,255,0)');
    c.fillStyle = g;
    c.fillRect(0, 0, 64, 64);
  });

/**
 * 입자 그림 네 칸(2×2): 부드러운 점 하나와 뭉게뭉게 부푼 연기 셋.
 * rg에는 덩어리의 기울기를 담아 셰이더가 햇빛을 입히고, a는 짙은 정도다.
 */
export function puffAtlas(): THREE.DataTexture {
  const T = 128;
  const data = new Uint8Array(T * T * 16);
  const rng = mulberry32(11);
  for (let tile = 0; tile < 4; tile++) {
    // 가운데 큰 덩이 하나와 둘레의 작은 덩이들
    const lumps = Array.from({ length: 15 }, (_, i) => {
      const [a, d] = [rng() * 6.283, i ? 0.22 + rng() * 0.32 : 0];
      return [Math.cos(a) * d, Math.sin(a) * d, i ? 0.17 + rng() * 0.17 : 0.42] as const;
    });
    // 덩이마다 완만하게 솟아 서로 녹아들고, 잔주름은 노이즈가 만든다
    const height = (x: number, y: number): number => {
      const [wx, wy] = [x + (noise2(x * 5 + tile * 31, y * 5) - 0.5) * 0.22, y + (noise2(x * 5, y * 5 + tile * 23) - 0.5) * 0.22];
      let h = 0;
      for (const [cx, cy, r] of lumps) h += (Math.max(0, 1 - ((wx - cx) ** 2 + (wy - cy) ** 2) / (r * r)) ** 1.5 * r) ** 3;
      return Math.cbrt(h) * (0.72 + 0.56 * noise2(x * 11 + tile * 31, y * 11)) * 1.15;
    };
    for (let j = 0; j < T; j++) {
      for (let i = 0; i < T; i++) {
        const [x, y] = [(i + 0.5) / T * 2 - 1, (j + 0.5) / T * 2 - 1];
        const r = Math.hypot(x, y);
        const at = ((tile >> 1) * T + j) * T * 2 * 4 + ((tile & 1) * T + i) * 4;
        if (!tile) {
          data.set([128, 128, 0, 255 * Math.max(0, r < 0.25 ? 1 - r * 1.8 : (0.55 * (1 - r)) / 0.75)], at);
          continue;
        }
        const h = height(x, y);
        const grain = 0.6 + 0.8 * noise2(x * 6 + tile * 17, y * 6 + 5) * noise2(x * 15, y * 15 + tile * 9) * 2;
        const slope = (k: number): number => clamp(128 + k * 800, 0, 255);
        data.set([slope(h - height(x + 0.05, y)), slope(h - height(x, y + 0.05)), 0, 255 * clamp(h * 2.5 * grain, 0, 1) * (1 - smooth(0.72, 0.96, r))], at);
      }
    }
  }
  const tex = new THREE.DataTexture(data, T * 2, T * 2);
  tex.magFilter = THREE.LinearFilter;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.generateMipmaps = tex.needsUpdate = true;
  return tex;
}

export const starFlash = (): THREE.CanvasTexture =>
  canvasTexture(128, 128, (c) => {
    c.translate(64, 64);
    const rng = mulberry32(3);
    for (let i = 0; i < 9; i++) {
      c.rotate((Math.PI * 2) / 9 + (rng() - 0.5) * 0.3);
      const l = 32 + rng() * 30;
      const w = 5 + rng() * 6;
      const g = c.createLinearGradient(0, 0, l, 0);
      g.addColorStop(0, 'rgba(255,240,190,.95)');
      g.addColorStop(0.5, 'rgba(255,176,70,.7)');
      g.addColorStop(1, 'rgba(255,90,20,0)');
      c.fillStyle = g;
      c.beginPath();
      c.moveTo(0, -w);
      c.lineTo(l, 0);
      c.lineTo(0, w);
      c.fill();
    }
    const g = c.createRadialGradient(0, 0, 0, 0, 0, 26);
    g.addColorStop(0, 'rgba(255,255,240,1)');
    g.addColorStop(0.5, 'rgba(255,214,120,.8)');
    g.addColorStop(1, 'rgba(255,140,40,0)');
    c.fillStyle = g;
    c.fillRect(-26, -26, 52, 52);
  });

export const bulletHole = (): THREE.CanvasTexture =>
  canvasTexture(64, 64, (c) => {
    const rng = mulberry32(5);
    c.translate(32, 32);
    const g = c.createRadialGradient(0, 0, 3, 0, 0, 26);
    g.addColorStop(0, 'rgba(20,16,14,.75)');
    g.addColorStop(1, 'rgba(40,32,26,0)');
    c.fillStyle = g;
    c.fillRect(-32, -32, 64, 64);
    c.fillStyle = 'rgba(205,190,168,.75)';
    for (let i = 0; i < 9; i++) {
      c.rotate(0.7);
      const l = 10 + rng() * 8;
      c.beginPath();
      c.moveTo(5, -3);
      c.lineTo(l, 0);
      c.lineTo(5, 3);
      c.fill();
    }
    c.fillStyle = '#0c0a0a';
    c.beginPath();
    for (let i = 0; i < 8; i++) c.lineTo(Math.cos(i * 0.785) * (6 + rng() * 3), Math.sin(i * 0.785) * (6 + rng() * 3));
    c.fill();
  });

export const scorch = (): THREE.CanvasTexture =>
  canvasTexture(128, 128, (c) => {
    const rng = mulberry32(11);
    c.translate(64, 64);
    const g = c.createRadialGradient(0, 0, 4, 0, 0, 60);
    g.addColorStop(0, 'rgba(12,8,8,.92)');
    g.addColorStop(0.5, 'rgba(26,18,14,.6)');
    g.addColorStop(1, 'rgba(26,18,14,0)');
    c.fillStyle = g;
    c.fillRect(-64, -64, 128, 128);
    c.fillStyle = 'rgba(14,10,9,.5)';
    for (let i = 0; i < 22; i++) {
      c.rotate(0.31 + rng() * 0.1);
      c.beginPath();
      c.moveTo(12, -4);
      c.lineTo(34 + rng() * 28, 0);
      c.lineTo(12, 4);
      c.fill();
    }
  });

/** 깃발 모음: 가로로 늘어놓은 흰 바탕 + 글자(빈 글자는 화살표). 재질 색을 곱해 팀 색으로 물들인다. */
export const flagAtlas = (letters: readonly string[]): THREE.CanvasTexture =>
  canvasTexture(256 * letters.length, 160, (c) => letters.forEach((letter, k) => {
    c.setTransform(1, 0, 0, 1, 256 * k, 0);
    c.fillStyle = '#fff';
    c.fillRect(0, 0, 256, 160);
    c.fillStyle = 'rgba(0,0,0,.18)';
    c.fillRect(0, 0, 256, 16);
    c.fillRect(0, 144, 256, 16);
    c.fillStyle = 'rgba(14,16,24,.82)';
    if (letter) {
      c.font = '900 118px "Arial Black", Arial, sans-serif';
      c.textAlign = 'center';
      c.textBaseline = 'middle';
      c.fillText(letter, 128, 88);
    } else {
      for (let i = 0; i < 3; i++) {
        c.beginPath();
        c.moveTo(70 + i * 38, 34);
        c.lineTo(104 + i * 38, 80);
        c.lineTo(70 + i * 38, 126);
        c.lineTo(88 + i * 38, 126);
        c.lineTo(122 + i * 38, 80);
        c.lineTo(88 + i * 38, 34);
        c.fill();
      }
    }
  }));
