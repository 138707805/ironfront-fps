import * as THREE from 'three';
import { grassiness, HALF_X, HALF_Z, PLAZA_R, ROADS, STREAM, YARD } from '../core/layout';
import { mulberry32, noise2 } from '../core/math';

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

/** 맵 전체를 한 장에 그린 바닥: 모래·풀, 아스팔트 도로와 차선, 광장 타일, 야적장 콘크리트, 개울 바닥 */
export function groundTexture(): THREE.CanvasTexture {
  const S = 12;
  const W = HALF_X * 2 * S;
  const H = HALF_Z * 2 * S;
  const rng = mulberry32(7);
  return canvasTexture(W, H, (c) => {
    // 1) 저해상도 지형을 부드럽게 확대해 큰 얼룩을 만든다. 잔결은 표면 셰이더가 입힌다.
    const lw = W / 4;
    const lh = H / 4;
    const small = document.createElement('canvas');
    small.width = lw;
    small.height = lh;
    const sc = small.getContext('2d')!;
    const img = sc.createImageData(lw, lh);
    const sandA = [168, 142, 104];
    const sandB = [138, 112, 80];
    const grassA = [104, 116, 62];
    const grassB = [74, 94, 50];
    for (let j = 0; j < lh; j++) {
      for (let i = 0; i < lw; i++) {
        const x = i / (S / 4) - HALF_X;
        const z = j / (S / 4) - HALF_Z;
        const g = grassiness(x, z) + (rng() - 0.5) * 0.09;
        const n = noise2(x * 0.6, z * 0.6);
        const t = Math.min(1, Math.max(0, (g - 0.42) * 14));
        const col = mix(mix(sandA, sandB, n), mix(grassA, grassB, n), t);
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

/** 잎 카드 두 장: 왼쪽은 넓은 잎 가지, 오른쪽은 바늘잎 가지. 왼쪽 위 구석은 속을 메우는 데 쓰는 막힌 칸이다. */
export const foliage = (): THREE.CanvasTexture => {
  const t = canvasTexture(512, 256, (c) => {
    const rng = mulberry32(77);
    const leaf = (x: number, y: number, a: number, l: number, w: number, v: number): void => {
      c.save();
      c.translate(x, y);
      c.rotate(a);
      c.fillStyle = `rgb(${v},${v},${v})`;
      c.beginPath();
      c.moveTo(0, 0);
      c.quadraticCurveTo(l * 0.45, -w, l, 0);
      c.quadraticCurveTo(l * 0.45, w, 0, 0);
      c.fill();
      c.fillStyle = 'rgba(0,0,0,.22)';
      c.fillRect(0, -0.6, l * 0.9, 1.2);
      c.restore();
    };
    // 안쪽의 어두운 잎부터 바깥의 밝은 잎으로 덮어 간다
    for (let i = 0; i < 260; i++) {
      const k = i / 260;
      const a = rng() * 6.283;
      const r = Math.sqrt(rng()) * 100 * (0.55 + 0.45 * Math.abs(Math.sin(a * 2.5 + 1)));
      leaf(128 + Math.cos(a) * r, 130 + Math.sin(a) * r, a + (rng() - 0.5) * 2.2, 17 + rng() * 13, 5 + rng() * 4, 96 + k * 105 + rng() * 54);
    }
    for (let i = 0; i < 9; i++) {
      const y = 26 + i * 25;
      const len = 112 * (0.55 + 0.45 * Math.sin(((i + 1) / 10) * 3.14));
      c.strokeStyle = 'rgb(84,74,62)';
      c.lineWidth = 3;
      for (const s of [-1, 1]) {
        c.beginPath();
        c.moveTo(384, y - 8);
        c.lineTo(384 + s * len, y + 22);
        c.stroke();
        for (let k = 0; k < 26; k++) {
          const u = k / 26;
          for (const d of [-1, 1]) leaf(384 + s * len * u, y - 8 + 30 * u, (s > 0 ? 0.26 : Math.PI - 0.26) + d * (0.7 + rng() * 0.5), 17 + rng() * 9, 2.6, 110 + u * 90 + rng() * 50);
        }
      }
    }
    c.fillStyle = '#777';
    c.fillRect(0, 0, 14, 14);
  });
  t.wrapS = t.wrapT = THREE.ClampToEdgeWrapping;
  return t;
};

/**
 * 뭉게뭉게한 연기 네 가지를 2×2로 담은 무늬. 알파는 짙기, 색은 위에서 비친 빛의 밝기다.
 * 잡음으로 부풀린 공 여럿을 겹친 높이에서 기울기를 구해 음영을 굽는다.
 */
export const puffs = (): THREE.CanvasTexture => {
  const S = 128;
  const t = canvasTexture(S * 2, S * 2, (c) => {
    const img = c.createImageData(S * 2, S * 2);
    for (let n = 0; n < 4; n++) {
      const rng = mulberry32(200 + n);
      const balls = Array.from({ length: 15 }, (_, i) => {
        const a = rng() * 6.283;
        const r = i ? Math.sqrt(rng()) * 0.27 : 0;
        return [0.5 + Math.cos(a) * r, 0.5 + Math.sin(a) * r, 0.13 + rng() * 0.1] as const;
      });
      const h = new Float32Array(S * S);
      for (let j = 0; j < S; j++) {
        for (let i = 0; i < S; i++) {
          const [u, v] = [i / S, j / S];
          // 가장자리를 잡음으로 뜯는다
          const wx = u + (noise2(u * 9 + n * 7, v * 9) - 0.5) * 0.09 + (noise2(u * 26, v * 26 + n) - 0.5) * 0.035;
          const wy = v + (noise2(u * 9, v * 9 + n * 5 + 20) - 0.5) * 0.09 + (noise2(u * 26 + 40, v * 26 + n) - 0.5) * 0.035;
          let q = 0;
          for (const [x, y, r] of balls) q += Math.max(0, 1 - ((wx - x) ** 2 + (wy - y) ** 2) / (r * r)) ** 2 * r;
          h[j * S + i] = q;
        }
      }
      for (let j = 0; j < S; j++) {
        for (let i = 0; i < S; i++) {
          const at = (a: number, b: number): number => h[Math.min(S - 1, Math.max(0, b)) * S + Math.min(S - 1, Math.max(0, a))]!;
          const lit = 0.56 + (at(i, j + 2) - at(i, j - 2)) * 3.4 + (at(i + 2, j) - at(i - 2, j)) * 1.1;
          const edge = Math.min(1, Math.max(0, (0.5 - Math.hypot(i / S - 0.5, j / S - 0.5)) * 9));
          const k = ((j + (n >> 1) * S) * S * 2 + i + (n & 1) * S) * 4;
          img.data.fill(Math.min(1, Math.max(0.12, lit)) * 255, k, k + 3);
          // 알파가 0이면 캔버스가 색을 버리므로 아주 옅게 남긴다
          img.data[k + 3] = Math.max(1, (1 - Math.exp(-at(i, j) * 9)) * edge * 255);
        }
      }
    }
    c.putImageData(img, 0, 0);
  });
  t.colorSpace = THREE.NoColorSpace;
  t.anisotropy = 1;
  return t;
};
