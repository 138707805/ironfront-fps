import * as THREE from 'three';
import { FRONT, GATE, groundY, PROPS, roadZ, shape, SIZE, type PropKind } from '../core/front';
import { mulberry32, noise2, smooth } from '../core/math';
import { MAX_CRATERS } from '../core/naval';
import { damageStage, type Barricade, type Prop6, type TankBattle } from '../core/tank';
import { AIR, HAZE_GLSL } from './atmosphere';
import { addSurface, GeoBuilder, NOISE_GLSL } from './build';
import { craterGeo } from './naval';
import { canvasTexture } from './textures';
import { addLeaves, leafGeo, TEAM_COLOR } from './world';

const m4 = new THREE.Matrix4();
const pos = new THREE.Vector3();
const scl = new THREE.Vector3();
const quat = new THREE.Quaternion();
const tilt = new THREE.Quaternion();
const axis = new THREE.Vector3();
const euler = new THREE.Euler(0, 0, 0, 'YXZ');
const color = new THREE.Color();
const UP = new THREE.Vector3(0, 1, 0);
export const HIDE = new THREE.Matrix4().makeScale(0, 0, 0);

const put = (x: number, y: number, z: number, ry = 0, rx = 0, rz = 0, sx = 1, sy = sx, sz = sx): THREE.Matrix4 =>
  m4.compose(pos.set(x, y, z), quat.setFromEuler(euler.set(rx, ry, rz)), scl.set(sx, sy, sz));

/** 그림자를 드리우는 인스턴스 묶음 */
export function pool(group: THREE.Object3D, geo: THREE.BufferGeometry, mat: THREE.Material, n: number, cast = true): THREE.InstancedMesh {
  const m = new THREE.InstancedMesh(geo, mat, n);
  m.castShadow = cast;
  m.receiveShadow = true;
  m.frustumCulled = false;
  for (let i = 0; i < n; i++) m.setMatrixAt(i, HIDE);
  group.add(m);
  return m;
}

/* ---------- 땅 ---------- */
const [W, H] = [FRONT.x1 - FRONT.x0, FRONT.z1 - FRONT.z0];
/** 밭 한 뙈기의 색. 이랑이 있는 밭은 줄을 긋는다. */
const FIELDS = [[128, 122, 66], [158, 138, 82], [96, 108, 58], [142, 112, 74], [116, 124, 64]] as const;

/** 위에서 내려다본 전선 한 장: 모래 → 밭과 길 → 바위 능선 → 관문의 콘크리트 */
function frontTexture(S: number): THREE.CanvasTexture {
  const rng = mulberry32(83);
  return canvasTexture(W * S, H * S, (c) => {
    const small = document.createElement('canvas');
    const q = 2;
    small.width = W * q;
    small.height = H * q;
    const sc = small.getContext('2d')!;
    const img = sc.createImageData(small.width, small.height);
    const mix = (a: readonly number[], b: readonly number[], t: number): number[] => a.map((v, i) => v + (b[i]! - v) * t);
    for (let j = 0; j < small.height; j++) {
      for (let i = 0; i < small.width; i++) {
        const [x, z] = [i / q + FRONT.x0, j / q + FRONT.z0];
        const n = noise2(x * 0.4, z * 0.4);
        const wob = (noise2(z * 0.13, 4) - 0.5) * 5;
        const sand = mix(mix([132, 106, 74], [186, 160, 116], smooth(-47, -41, x + wob)), [160, 134, 94], n * 0.8);
        const grass = mix([112, 116, 62], [84, 96, 50], n);
        const slope = Math.hypot(groundY(x + 1, z) - groundY(x - 1, z), groundY(x, z + 1) - groundY(x, z - 1)) / 2;
        let land = mix(grass, [134, 116, 86], smooth(0.5, 0.62, noise2(x * 0.07 + 9, z * 0.07)));
        land = mix(land, [122, 112, 98], smooth(0.34, 0.7, slope + (n - 0.5) * 0.2));
        const col = mix(sand, land, smooth(2, 18, x + wob * 1.4 + n * 6));
        const v = 0.93 + rng() * 0.14;
        const k = (j * small.width + i) * 4;
        for (let u = 0; u < 3; u++) img.data[k + u] = col[u]! * v;
        img.data[k + 3] = 255;
      }
    }
    sc.putImageData(img, 0, 0);
    c.drawImage(small, 0, 0, W * S, H * S);
    // 이후 좌표계는 미터
    c.setTransform(S, 0, 0, S, -FRONT.x0 * S, -FRONT.z0 * S);
    // 밭
    for (let i = 0; i < 26; i++) {
      const x = 18 + (i % 13) * 15.5 + rng() * 3;
      const s = i < 13 ? -1 : 1;
      if (x > 98 && x < 138) continue;
      const z = roadZ(x) + s * (24 + rng() * 9);
      const [w, d] = [11 + rng() * 5, 14 + rng() * 10];
      const [r, g, b] = FIELDS[Math.floor(rng() * FIELDS.length)]!;
      c.save();
      c.translate(x, z);
      c.rotate((rng() - 0.5) * 0.24);
      c.globalAlpha = 0.62;
      c.fillStyle = `rgb(${r},${g},${b})`;
      c.fillRect(-w / 2, -d / 2, w, d);
      c.globalAlpha = 0.3;
      c.fillStyle = '#4a3a26';
      for (let f = -d / 2 + 0.6; f < d / 2; f += 1.25) c.fillRect(-w / 2, f, w, 0.42);
      c.restore();
    }
    const line = (w: number, col: string, off = 0): void => {
      c.strokeStyle = col;
      c.lineWidth = w;
      c.lineJoin = c.lineCap = 'round';
      c.beginPath();
      for (let x = -44; x <= FRONT.x1; x += 2) c.lineTo(x, roadZ(x) + off + (noise2(x * 0.12, off + 5) - 0.5) * 0.9);
      c.stroke();
    };
    line(11.5, 'rgba(120,98,68,.34)');
    line(8.4, 'rgba(150,128,96,.66)');
    line(1.5, 'rgba(98,80,56,.46)', -1.9);
    line(1.5, 'rgba(98,80,56,.46)', 1.9);
    line(1.4, 'rgba(120,124,70,.32)');
    // 관문 앞뒤의 콘크리트 판
    for (let x = 214; x < 256; x += 3.2) {
      for (let z = -11; z < 11; z += 3.2) {
        const v = 138 + rng() * 26;
        c.fillStyle = `rgba(${v},${v * 0.96},${v * 0.88},.8)`;
        c.fillRect(x, z, 3.1, 3.1);
      }
    }
    // 궤도 자국, 폭발 자국, 자갈
    c.strokeStyle = 'rgba(66,52,38,.32)';
    c.lineWidth = 0.62;
    for (let i = 0; i < 20; i++) {
      const [x, z, b] = [-48 + rng() * 230, (rng() * 2 - 1) * 26, (rng() - 0.5) * 24];
      for (const o of [0, 2.5]) {
        c.beginPath();
        c.moveTo(x, roadZ(x) + z + o);
        c.quadraticCurveTo(x + 22, roadZ(x) + z + b * 0.2 + o, x + 48, roadZ(x + 48) + z + b + o);
        c.stroke();
      }
    }
    for (let i = 0; i < 110; i++) {
      const [x, z, r] = [-44 + rng() * 300, (rng() * 2 - 1) * 58, 1.4 + rng() * 3.4];
      const g = c.createRadialGradient(x, z, 0, x, z, r);
      g.addColorStop(0, 'rgba(24,18,14,.72)');
      g.addColorStop(0.55, 'rgba(54,42,32,.36)');
      g.addColorStop(1, 'rgba(60,48,36,0)');
      c.fillStyle = g;
      c.fillRect(x - r, z - r, r * 2, r * 2);
    }
    for (let i = 0; i < 5200; i++) {
      c.fillStyle = ['rgba(84,70,52,.34)', 'rgba(214,196,158,.26)', 'rgba(58,50,40,.3)'][i % 3]!;
      const k = 0.16 + rng() * 0.5;
      c.fillRect(FRONT.x0 + rng() * W, FRONT.z0 + rng() * H, k, k * (0.5 + rng()));
    }
  });
}
/** 높이표를 그대로 옮긴 땅. 테두리는 치마처럼 내려 먼 산과의 틈을 가린다. */
function groundGeo(): THREE.BufferGeometry {
  const { x0, x1, z0, z1, cell } = FRONT;
  const [nx, nz] = [W / cell + 3, H / cell + 3];
  const p = new Float32Array(nx * nz * 3);
  const uv = new Float32Array(nx * nz * 2);
  const idx: number[] = [];
  for (let i = 0; i < nx; i++) {
    for (let j = 0; j < nz; j++) {
      const x = Math.min(x1, Math.max(x0, x0 + (i - 1) * cell));
      const z = Math.min(z1, Math.max(z0, z0 + (j - 1) * cell));
      const edge = i === 0 || j === 0 || i === nx - 1 || j === nz - 1;
      const k = i * nz + j;
      p.set([x, groundY(x, z) - (edge ? 7 : 0), z], k * 3);
      uv.set([(x - x0) / W, 1 - (z - z0) / H], k * 2);
      if (i && j) idx.push(k - nz - 1, k - nz, k, k - nz - 1, k, k - 1);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(p, 3));
  g.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  g.setIndex(idx);
  g.computeVertexNormals();
  return g;
}
/** 전선 밖의 산과 곶. 성긴 격자 한 장이다. */
function farGeo(): THREE.BufferGeometry {
  const step = 19;
  const p: number[] = [];
  const c: number[] = [];
  const [low, mid, high] = [new THREE.Color(0x8f8450), new THREE.Color(0x66713f), new THREE.Color(0x7a6c70)];
  const inside = (x: number, z: number): boolean => x >= FRONT.x0 && x < FRONT.x1 && z >= FRONT.z0 && z < FRONT.z1;
  for (let x = FRONT.x0; x < 590; x += step) {
    for (let z = FRONT.z0 - step * 14; z < FRONT.z1 + step * 14; z += step) {
      if (inside(x + 1, z + 1) && inside(x + step - 1, z + step - 1)) continue;
      const at = (a: number, b: number): number[] => [a, shape(a, b) - 0.4, b];
      const [a, b, d, e] = [at(x, z), at(x, z + step), at(x + step, z + step), at(x + step, z)];
      for (const tri of [[a, b, d], [a, d, e]] as const) {
        const y = (tri[0][1]! + tri[1][1]! + tri[2][1]!) / 3;
        color.copy(low).lerp(mid, smooth(1, 10, y)).lerp(high, smooth(24, 58, y)).multiplyScalar(0.86 + noise2(x * 1.7, z * 1.3) * 0.26);
        for (const v of tri) {
          p.push(...v);
          c.push(color.r, color.g, color.b);
        }
      }
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(p, 3));
  g.setAttribute('color', new THREE.Float32BufferAttribute(c, 3));
  g.computeVertexNormals();
  return g;
}

/* ---------- 부서지는 것들의 모양: 원점은 바닥 가운데, 긴 쪽이 z ---------- */
const STONE = [0x9a907c, 0x877d6b, 0xa79c86] as const;
function wallGeo(): THREE.BufferGeometry {
  const b = new GeoBuilder(true);
  for (let row = 0; row < 3; row++) {
    for (let i = 0; i < 5; i++) {
      const z = -1.6 + i * 0.8 + (row % 2) * 0.24 - 0.1;
      b.b(Math.sin(i * 7 + row) * 0.03, 0.18 + row * 0.34, z, 0.54 - row * 0.04, 0.35, 0.8, STONE[(i + row) % 3]!, 0, Math.sin(i * 3 + row) * 0.05);
    }
  }
  return b.b(0, 1.1, 0, 0.62, 0.1, 4.05, 0x7a705f).build();
}
function rubbleGeo(): THREE.BufferGeometry {
  const b = new GeoBuilder(true);
  const rng = mulberry32(5);
  for (let i = 0; i < 15; i++) {
    const s = 0.2 + rng() * 0.34;
    b.b((rng() - 0.5) * 1.8, s * 0.34, (rng() - 0.5) * 4.3, s * 1.3, s, s * 1.1, STONE[i % 3]!, rng(), rng() * 3, rng());
  }
  return b.build();
}
function bagGeo(): THREE.BufferGeometry {
  const b = new GeoBuilder(true);
  for (let row = 0; row < 3; row++) {
    for (let i = 0; i < 4 - (row > 1 ? 1 : 0); i++) {
      const z = -1.28 + i * 0.86 + (row % 2) * 0.36;
      for (const x of row ? [0] : [-0.2, 0.2]) b.ball(x, 0.18 + row * 0.31, z, 0.46, (i + row) % 2 ? 0xb39a6c : 0x9d855a, 5, 0.72, 0.42, 1);
    }
  }
  return b.build();
}
function fenceGeo(): THREE.BufferGeometry {
  const b = new GeoBuilder(true);
  for (const z of [-1.9, 0, 1.9]) b.b(0, 0.55, z, 0.13, 1.1, 0.13, 0x6a5038);
  for (const y of [0.42, 0.86]) b.b(0.07, y, 0, 0.06, 0.13, 4.1, 0x7d6246, 0.02);
  return b.build();
}
const barrelGeo = (): THREE.BufferGeometry =>
  new GeoBuilder(true).cyl({ x: 0, y: 0.48, z: 0, r0: 0.33, r1: 0.33, h: 0.96, c: 0xb4452c, seg: 10 }).cyl({ x: 0, y: 0.5, z: 0, r0: 0.35, r1: 0.35, h: 0.08, c: 0x8a3422, seg: 10 }).build();
/** 철골 셋을 엇갈려 용접한 장애물 */
function hedgehogGeo(k = 1): THREE.BufferGeometry {
  const b = new GeoBuilder();
  for (const [rx, ry, rz] of [[0.9, 0, 0], [0.9, 2.1, 0], [0.9, 4.2, 0]] as const) {
    b.b(0, 0.72 * k, 0, 0.07, 0.24, 2.1 * k, 0x5c4a40, rx, ry, rz).b(0, 0.72 * k, 0, 0.24, 0.07, 2.1 * k, 0x6b5648, rx, ry, rz);
  }
  return b.b(0, 0.72 * k, 0, 0.36, 0.36, 0.36, 0x4a3b34).build();
}
/** 농가 한 채: 벽, 창, 박공지붕, 굴뚝 */
function houseGeo(): THREE.BufferGeometry {
  const b = new GeoBuilder(true);
  const [w, d] = [7.6, 9.6];
  b.box({ x: 0, y: 1.5, z: 0, w, h: 4.6, d, c: 0xc2ad8c, brick: true }).b(0, 0.1, 0, w + 0.3, 0.9, d + 0.3, 0x7f7565);
  for (const s of [-1, 1]) {
    b.b(s * 2.05, 4.75, 0, 5, 0.22, d + 0.9, 0x9a4f38, 0, 0, -s * 0.62);
    for (const z of [-3, 0, 3]) b.b(s * (w / 2 + 0.03), 2.3, z, 0.1, 1.2, 0.95, 0x2a2f34).b(s * (w / 2 + 0.06), 1.62, z, 0.16, 0.12, 1.2, 0xe0d4ba).b(s * (w / 2 + 0.08), 2.3, z + 0.72, 0.08, 1.2, 0.42, 0x4d6a66);
    // 박공벽
    for (let i = 0; i < 4; i++) b.b(0, 4 + i * 0.62, s * (d / 2 - 0.15), 6.4 - i * 1.6, 0.64, 0.3, 0xb8a382);
  }
  b.b(1.2, 1.4, -d / 2 - 0.04, 1.2, 2.2, 0.12, 0x5a4030).b(-1.6, 2.3, -d / 2 - 0.04, 1, 1.1, 0.1, 0x2a2f34).b(-1.6, 6, 2.6, 0.8, 2.4, 0.8, 0x8a6a56);
  return b.build();
}
/** 포탄을 맞고 주저앉은 집 */
function ruinGeo(): THREE.BufferGeometry {
  const b = new GeoBuilder(true);
  const rng = mulberry32(21);
  const [WALL, DARK] = [0xa89474, 0x4a3c34];
  b.b(0, 0.05, 0, 7.8, 0.5, 9.8, 0x6d6355);
  for (const [x, z, h] of [[-3.65, -3.6, 3.4], [-3.65, -1.4, 1.7], [3.65, 3.4, 2.6], [3.65, 1.2, 1.2], [3.65, -3.9, 0.9], [-3.65, 3.8, 1.3]] as const) b.box({ x, y: h / 2, z, w: 0.36, h, d: 2.2, c: WALL, brick: true });
  for (const [x, z, h] of [[-2.6, -4.65, 3], [2.4, 4.65, 2.1], [-1.4, 4.65, 0.8], [2.6, -4.65, 0.9]] as const) b.box({ x, y: h / 2, z, w: 2.2, h, d: 0.36, c: WALL, brick: true });
  b.b(-0.6, 1.1, 0.4, 0.3, 0.3, 7, DARK, 0.3, 0.5).b(0.9, 0.9, -1, 0.3, 0.3, 6, DARK, -0.22, -0.7).b(0.6, 1.2, 1.4, 4.4, 0.16, 4.6, 0x74402f, 0.34, 0.4, 0.3);
  for (let i = 0; i < 30; i++) {
    const s = 0.3 + rng() * 0.7;
    b.b((rng() - 0.5) * 8.4, s * 0.35 + 0.2, (rng() - 0.5) * 10.4, s * 1.2, s, s, [WALL, 0x8a7a62, 0x74402f][i % 3]!, rng(), rng() * 3, rng());
  }
  return b.build();
}

/* ---------- 바리케이드 ---------- */
/** 콘크리트 쐐기와 철근 */
function blockGeo(): THREE.BufferGeometry {
  const b = new GeoBuilder(true);
  b.geo(new THREE.CylinderGeometry(0.62, 1.16, 1.9, 4, 1).rotateY(Math.PI / 4), new THREE.Matrix4().makeTranslation(0, 0.95, 0), 0xa09a8e);
  for (const [x, z] of [[0.2, 0.2], [-0.2, 0.1], [0, -0.25]] as const) b.b(x, 2.1, z, 0.05, 0.6, 0.05, 0x6b4432, z, 0, x);
  return b.b(0, 1.45, 0.02, 1.3, 0.24, 1.32, 0xd0a23a).build();
}
/** 철골 십자와 가로로 늘어진 철조망 */
function crossGeo(): THREE.BufferGeometry {
  const b = new GeoBuilder();
  for (const s of [-1, 1]) b.b(0, 1.15, 0, 0.26, 0.26, 3.1, 0x6e5546, s * 0.8).b(0.5, 0.9, 0, 0.2, 0.2, 2.5, 0x5a463b, s * 0.62, 0.5);
  for (let i = 0; i < 10; i++) {
    const a = i * 1.35;
    b.b(-0.62 + Math.cos(a) * 0.24, 1.05 + Math.sin(a) * 0.32, -1 + i * 0.22, 0.03, 0.62, 0.03, 0x8a7f74, a, a * 0.4, 0.5);
  }
  return b.build();
}
const MODULES = 9;

/** 연기 기둥 하나를 이루는 덩어리 수와 기둥의 최대 수 */
const PUFFS = 9;
const COLUMNS = 24;
/** 피어오르는 검은 연기. 위치·크기만 주면 나머지는 정점 셰이더가 움직인다. */
function smokeMesh(time: { value: number }): THREE.InstancedMesh {
  const n = PUFFS * COLUMNS;
  const geo = new THREE.PlaneGeometry(1, 1);
  geo.setAttribute('aBase', new THREE.InstancedBufferAttribute(new Float32Array(n * 4), 4));
  geo.setAttribute('aSeed', new THREE.InstancedBufferAttribute(Float32Array.from({ length: n }, (_, i) => (i % PUFFS) / PUFFS + ((i * 0.377) % 1) * 0.04), 1));
  const m = new THREE.InstancedMesh(geo, new THREE.ShaderMaterial({
    transparent: true, depthWrite: false, uniforms: { uTime: time, uAir: AIR },
    vertexShader: /* glsl */ `
      attribute vec4 aBase; attribute float aSeed; uniform float uTime;
      varying vec2 vUv; varying vec3 vP; varying vec2 vAge;
      void main() {
        float age = fract(uTime * 0.045 + aSeed);
        float s = aBase.w;
        vec3 c = aBase.xyz + vec3(age * age * 15.0 + sin(aSeed * 40.0 + age * 5.0) * 1.1, age * 27.0, sin(aSeed * 23.0 + age * 3.0) * 1.6 + age * 5.0) * s;
        float r = (1.5 + age * 8.5) * s;
        float a = aSeed * 17.0 + age * 1.2;
        vec2 q = mat2(cos(a), -sin(a), sin(a), cos(a)) * position.xy;
        vec4 view = viewMatrix * vec4(c, 1.0);
        view.xy += q * r;
        vUv = uv - 0.5; vAge = vec2(age, aSeed);
        vP = c;
        gl_Position = s > 0.0 ? projectionMatrix * view : vec4(2.0, 2.0, 2.0, 1.0);
      }`,
    fragmentShader: /* glsl */ `
      ${HAZE_GLSL}
      ${NOISE_GLSL}
      varying vec2 vUv, vAge; varying vec3 vP;
      void main() {
        float d = length(vUv) * 2.0;
        float n = sNoise(vUv * 5.0 + vAge.y * 31.0) * 0.65 + sNoise(vUv * 12.0 + vAge.y * 17.0) * 0.35;
        float a = smoothstep(1.0, 0.25, d + (n - 0.5) * 0.9) * smoothstep(0.0, 0.07, vAge.x) * (1.0 - smoothstep(0.45, 1.0, vAge.x));
        vec3 c = mix(vec3(0.028, 0.025, 0.026), vec3(0.16, 0.145, 0.14), vAge.x * 0.8 + n * 0.3) + vec3(0.5, 0.16, 0.03) * smoothstep(0.09, 0.0, vAge.x) * n;
        vec3 ray = vP - cameraPosition;
        gl_FragColor = vec4(mix(c, hazeColor(normalize(ray)), hazeAmount(ray)), a * 0.72);
      }`,
  }), n);
  m.frustumCulled = false;
  m.renderOrder = 3;
  return m;
}

/** 전차 전선의 땅과 건물, 부서지는 것, 바리케이드, 구덩이, 연기 기둥 */
export class FrontView {
  readonly group = new THREE.Group();
  private readonly pools: Partial<Record<PropKind, THREE.InstancedMesh>> = {};
  private readonly slot: number[] = [];
  private readonly trees: Record<'pine' | 'broad', THREE.InstancedMesh>;
  private readonly rubble: THREE.InstancedMesh;
  private readonly ruins: THREE.InstancedMesh;
  private readonly blocks: THREE.InstancedMesh;
  private readonly crosses: THREE.InstancedMesh;
  private readonly pits: THREE.InstancedMesh;
  private readonly smoke: THREE.InstancedMesh;
  private readonly flags: THREE.InstancedMesh;
  private readonly ring: THREE.Mesh<THREE.BufferGeometry, THREE.MeshBasicMaterial>;
  private pitCount = -1;
  private shown: TankBattle | null = null;
  /** 아직 움직이고 있는 조각들: 넘어지는 나무·울타리, 터진 바리케이드 */
  private live = new Set<Prop6>();
  private stages: string[] = [];

  constructor(battle: TankBattle, time: { value: number }, mobile: boolean) {
    const { group } = this;
    const { front, props } = battle;
    const gmat = new THREE.MeshStandardMaterial({ map: frontTexture(mobile ? 4 : 7), roughness: 0.95, metalness: 0 });
    addSurface(gmat, true, !mobile);
    const ground = new THREE.Mesh(groundGeo(), gmat);
    ground.receiveShadow = true;
    const far = new THREE.Mesh(farGeo(), new THREE.MeshLambertMaterial({ vertexColors: true }));
    group.add(ground, far);

    // 관문·방벽·바위·먼 시가지는 통째로 한 덩어리다
    const solidMat = new THREE.MeshLambertMaterial({ vertexColors: true });
    addSurface(solidMat, false, !mobile);
    const [still, lit] = [new GeoBuilder(), new GeoBuilder()];
    for (const b of front.boxes) (b.glow ? lit : still).box(b, b.glow ? 1.5 : 1);
    for (const c of front.cyls) still.cyl(c);
    const mass = new THREE.Mesh(still.build(), solidMat);
    mass.castShadow = mass.receiveShadow = true;
    group.add(mass, new THREE.Mesh(lit.build(), new THREE.MeshBasicMaterial({ vertexColors: true })));

    const mat = new THREE.MeshLambertMaterial({ vertexColors: true });
    const count = (k: PropKind): number => props.filter((p) => p.kind === k).length;
    const geos: Partial<Record<PropKind, THREE.BufferGeometry>> = { wall: wallGeo(), sandbag: bagGeo(), fence: fenceGeo(), barrel: barrelGeo(), hedgehog: hedgehogGeo(), house: houseGeo() };
    for (const [k, g] of Object.entries(geos) as [PropKind, THREE.BufferGeometry][]) this.pools[k] = pool(group, g, k === 'house' ? solidMat : mat, count(k));
    this.rubble = pool(group, rubbleGeo(), mat, count('wall') + count('hedgehog'), false);
    this.ruins = pool(group, ruinGeo(), solidMat, count('house'));
    const seen: Partial<Record<PropKind, number>> = {};
    for (const p of props) this.slot.push((seen[p.kind] = (seen[p.kind] ?? -1) + 1));

    // 나무는 맵 안과 먼 산의 것을 두 종류의 덩어리로 함께 그린다
    const leaf = new THREE.MeshLambertMaterial({ vertexColors: true });
    addLeaves(leaf);
    const inner = count('tree');
    const outer = mobile ? 70 : 170;
    this.trees = { pine: pool(group, leafGeo(true, true), leaf, inner + outer), broad: pool(group, leafGeo(false, true), leaf, inner + outer) };
    const rng = mulberry32(44);
    for (let i = 0; i < outer; i++) {
      const s = rng() < 0.5 ? -1 : 1;
      const [x, z] = i % 5 ? [16 + rng() * 250, s * (78 + rng() ** 2 * 110)] : [270 + rng() * 150, (rng() - 0.5) * 240];
      const kind = rng() < 0.6 ? 'pine' : 'broad';
      const k = 1.2 + rng() * 1.1;
      this.trees[kind].setMatrixAt(inner + i, put(x, shape(x, z) - 0.8, z, rng() * 6, 0, 0, k, k * (1 + rng() * 0.4), k));
      this.trees[kind].setColorAt(inner + i, this.leafColor(kind, rng()));
    }

    this.blocks = pool(group, blockGeo(), mat, battle.barricades.length * MODULES);
    this.crosses = pool(group, crossGeo(), mat, battle.barricades.length * MODULES);
    this.pits = pool(group, craterGeo(), new THREE.MeshLambertMaterial({ vertexColors: true }), MAX_CRATERS, false);
    this.pits.count = 0;
    this.smoke = smokeMesh(time);

    const cloth = new THREE.PlaneGeometry(4.2, 2.4, 10, 4).translate(2.1, 0, 0);
    const flagMat = new THREE.MeshLambertMaterial({ side: THREE.DoubleSide });
    flagMat.onBeforeCompile = (s) => {
      s.uniforms.uTime = time;
      s.vertexShader = s.vertexShader.replace('#include <common>', '#include <common>\nuniform float uTime;').replace('#include <begin_vertex>', /* glsl */ `#include <begin_vertex>
        float wx = position.x / 4.2;
        transformed.z += sin(uTime * 6.0 - position.x * 2.1 + instanceMatrix[3].z) * 0.42 * wx;
        transformed.y -= wx * wx * 0.3;`);
    };
    this.flags = pool(group, cloth, flagMat, front.flags.length);
    front.flags.forEach((f, i) => this.flags.setMatrixAt(i, put(f.x, f.y, f.z, -0.6)));

    this.ring = new THREE.Mesh(new THREE.CylinderGeometry(GATE.r, GATE.r, 2.6, 56, 1, true), new THREE.MeshBasicMaterial({ color: 0x3c9dff, transparent: true, opacity: 0.3, side: THREE.DoubleSide, depthWrite: false, blending: THREE.AdditiveBlending, fog: false }));
    this.ring.position.set(GATE.x, groundY(GATE.x, GATE.z) + 1.3, GATE.z);
    group.add(this.smoke, this.ring);
  }
  private leafColor(kind: 'pine' | 'broad', u: number): THREE.Color {
    return kind === 'pine' ? color.setHSL(0.09 + u * 0.06, 0.28, 0.76 + u * 0.14) : u > 0.7 ? color.setHSL(0.07 + u * 0.03, 0.6, 0.42) : color.setHSL(0.2 + u * 0.08, 0.42, 0.34);
  }

  /** 새 전투를 펼친다: 모두 성한 모습으로 되돌린다 */
  show(b: TankBattle): void {
    this.shown = b;
    this.live.clear();
    this.stages = [];
    this.pitCount = -1;
    for (const m of [this.rubble, this.ruins]) for (let i = 0; i < m.count; i++) m.setMatrixAt(i, HIDE);
    for (const p of b.props) this.prop(p, 0);
    for (const m of [...Object.values(this.pools), this.trees.pine, this.trees.broad]) {
      m.instanceMatrix.needsUpdate = true;
      if (m.instanceColor) m.instanceColor.needsUpdate = true;
    }
    this.rubble.instanceMatrix.needsUpdate = this.ruins.instanceMatrix.needsUpdate = true;
  }
  /** 부서지기 시작한 것 */
  broke(p: Prop6): void {
    this.live.add(p);
  }

  /** age: 부서진 뒤의 시간(초) */
  private prop(p: Prop6, age: number): void {
    const i = this.slot[p.id]!;
    const { x, y, z, seed, kind } = p;
    const ry = p.turn * (Math.PI / 2) + (kind === 'house' ? (seed > 0.5 ? Math.PI : 0) : (seed - 0.5) * 0.12);
    if (kind === 'tree') {
      const type = seed < 0.45 ? 'pine' : 'broad';
      const s = 0.95 + ((seed * 7) % 1) * 0.55;
      const m = this.trees[type];
      quat.setFromEuler(euler.set(0, seed * 6, 0));
      if (p.broken) this.topple(p.fall, Math.min(1.45, age * age * 2.6 + age * 0.5));
      m.setMatrixAt(i, m4.compose(pos.set(x, y - 0.15, z), quat, scl.set(s, s * (0.95 + ((seed * 13) % 1) * 0.3), s)));
      m.setColorAt(i, this.leafColor(type, (seed * 3) % 1));
      return;
    }
    const m = this.pools[kind]!;
    if (!p.broken) {
      const k = kind === 'hedgehog' || kind === 'barrel' ? 0.92 + seed * 0.2 : 1;
      m.setMatrixAt(i, put(x, y, z, kind === 'hedgehog' ? seed * 6 : ry, 0, 0, k));
      return;
    }
    if (kind === 'fence') {
      quat.setFromEuler(euler.set(0, ry, 0));
      this.topple(p.fall, Math.min(1.5, age * 7));
      m.setMatrixAt(i, m4.compose(pos.set(x, y + 0.05, z), quat, scl.set(1, 1, 1)));
    } else if (kind === 'sandbag') m.setMatrixAt(i, put(x, y - 0.12, z, ry + 0.2, 0, 0, 1.35, 0.42, 1.08));
    else m.setMatrixAt(i, HIDE);
    if (kind === 'wall') this.rubble.setMatrixAt(i, put(x, y, z, ry + (seed > 0.5 ? Math.PI : 0)));
    else if (kind === 'hedgehog') this.rubble.setMatrixAt(this.pools.wall!.count + i, put(x, y, z, seed * 6, 0, 0, 0.7, 0.8, 0.4));
    else if (kind === 'house') this.ruins.setMatrixAt(i, put(x, y, z, ry));
  }
  /** quat에 yaw 쪽으로 넘어지는 회전을 얹는다 */
  private topple(yaw: number, a: number): void {
    quat.premultiply(tilt.setFromAxisAngle(axis.set(-Math.cos(yaw), 0, Math.sin(yaw)), a));
  }

  /** 바리케이드의 조각들. 단계마다 기울고 주저앉다가, 무너지면 사방으로 튄다. */
  private barricade(b: Barricade, n: number, time: number): void {
    const stage = damageStage(b.hp);
    const age = stage === 3 ? time - b.brokeAt : 0;
    const shake = Math.max(0, 1 - (time - b.hurtAt) * 5) * 0.08;
    const pitch = b.len / MODULES;
    for (let i = 0; i < MODULES; i++) {
      const r = (k: number): number => { const v = Math.sin((n * 31 + i * 7 + k) * 12.9898) * 43758.5453; return v - Math.floor(v); };
      const z0 = b.z - b.len / 2 + (i + 0.5) * pitch;
      const x0 = b.x + (i % 2 ? 0.35 : -0.35);
      const hurt = stage > 0 && r(1) < stage * 0.34 ? stage : 0;
      let [x, y, z, rx, rz] = [x0 + Math.sin(time * 70 + i) * shake, 0, z0, hurt ? (r(2) - 0.5) * 0.7 * hurt : 0, hurt ? (r(3) - 0.5) * 0.7 * hurt : 0];
      let sink = hurt * 0.12;
      if (stage === 3) {
        const t = Math.min(age, 0.55 + r(4) * 0.7);
        const [vx, vz, vy] = [3 + r(5) * 10, (r(6) - 0.5) * 15, 5 + r(7) * 7];
        x = x0 + vx * t;
        z = z0 + vz * t + Math.sign(z0 - b.z || 1) * t * 3;
        y = Math.max(0, vy * t - 9 * t * t);
        rx = t * (2 + r(8) * 5);
        rz = t * (r(9) - 0.5) * 8;
        sink = smooth(0.3, 1.1, age) * 0.75;
      }
      const base = groundY(x, z) + y - sink;
      const k = n * MODULES + i;
      this.blocks.setMatrixAt(k, put(x, base, z, r(10) * 0.5, rx, rz, 0.9));
      this.crosses.setMatrixAt(k, put(x + (stage === 3 ? r(11) * 2 : 0), base + (stage === 3 ? 0.2 : 0), z + pitch * 0.5 * (stage === 3 ? -1 : 1), stage === 3 ? r(12) * 3 : (r(12) - 0.5) * 0.3, rx * 0.8, rz * 0.6, 0.92));
      const soot = 1 - stage * 0.2;
      this.blocks.setColorAt(k, color.setScalar(soot));
      this.crosses.setColorAt(k, color);
    }
  }

  update(b: TankBattle, wall: number): void {
    if (b !== this.shown) this.show(b);
    for (const p of this.live) {
      const age = b.time - p.brokeAt;
      this.prop(p, age);
      const m = p.kind === 'tree' ? this.trees[p.seed < 0.45 ? 'pine' : 'broad'] : this.pools[p.kind]!;
      m.instanceMatrix.needsUpdate = this.rubble.instanceMatrix.needsUpdate = this.ruins.instanceMatrix.needsUpdate = true;
      if (age > 1.2) this.live.delete(p);
    }
    // 바리케이드는 맞은 직후와 무너지는 동안에만 다시 놓는다
    b.barricades.forEach((w, i) => {
      const key = `${damageStage(w.hp)}${b.time - w.hurtAt < 0.3 || b.time - w.brokeAt < 1.5 ? b.time : ''}`;
      if (this.stages[i] === key) return;
      this.stages[i] = key;
      this.barricade(w, i, b.time);
      for (const m of [this.blocks, this.crosses]) m.instanceMatrix.needsUpdate = m.instanceColor!.needsUpdate = true;
    });
    const made = b.scars.length ? b.scars.at(-1)!.x + b.scars.length : 0;
    if (made !== this.pitCount) {
      this.pitCount = made;
      this.pits.count = b.scars.length;
      b.scars.forEach((s, i) => {
        axis.set(groundY(s.x - 1, s.z) - groundY(s.x + 1, s.z), 2, groundY(s.x, s.z - 1) - groundY(s.x, s.z + 1)).normalize();
        this.pits.setMatrixAt(i, m4.compose(pos.set(s.x, groundY(s.x, s.z) + 0.07, s.z), quat.setFromUnitVectors(UP, axis), scl.set(s.r, s.r * 0.7, s.r)));
        this.pits.setColorAt(i, color.setHex(s.sand ? 0xa08659 : 0x665242));
      });
      this.pits.instanceMatrix.needsUpdate = true;
      if (this.pits.instanceColor) this.pits.instanceColor.needsUpdate = true;
    }
    this.columns(b);
    b.front.flags.forEach((f, i) => this.flags.setColorAt(i, color.setHex(TEAM_COLOR[b.gate.secured ? 'ally' : f.team])));
    this.flags.instanceColor!.needsUpdate = true;
    this.ring.visible = b.gateOpen;
    this.ring.material.opacity = (b.gate.inside ? 0.4 : 0.24) + Math.sin(wall * 4) * 0.07;
  }
  private columns(b: TankBattle): void {
    const base = this.smoke.geometry.getAttribute('aBase') as THREE.InstancedBufferAttribute;
    const wrecks = [...b.enemies, ...b.mates, b.me].filter((v) => !v.alive).map((v) => ({ x: v.x, y: v.y + 1.4, z: v.z, s: 0.62 * smooth(0, 5, b.time - v.diedAt) }));
    const houses = b.props.filter((p) => p.kind === 'house' && p.broken).slice(-4).map((p) => ({ x: p.x, y: p.y + 1, z: p.z, s: 0.5 * smooth(0, 5, b.time - p.brokeAt) }));
    const all = [...b.front.smokes, ...wrecks, ...houses].slice(0, COLUMNS);
    all.forEach((c, i) => {
      for (let k = 0; k < PUFFS; k++) base.setXYZW(i * PUFFS + k, c.x, c.y, c.z, c.s);
    });
    this.smoke.count = all.length * PUFFS;
    base.needsUpdate = true;
  }
}
/** 화면에 부서지는 조각을 튀길 때의 색과 크기 */
export const chipOf = (k: PropKind): { color: number; size: number } =>
  ({ color: { wall: 0x9a907c, sandbag: 0xb39a6c, fence: 0x7d6246, barrel: 0xb4452c, hedgehog: 0x6b5648, house: 0xa89474, tree: 0x65462f }[k], size: SIZE[k][1] > 4 || PROPS[k].hp > 100 ? 0.34 : 0.17 });
