import * as THREE from 'three';
import { CLEAR, EVENING, type Environment } from '../../core/environment';
import { mulberry32 } from '../../core/math';
import { topAt } from '../../core/solids';
import { MAPS, type MapId, type Piece, type Shape, type Spot } from '../../mp/maps2';
import { ARENA, type Block } from '../../mp/match';
import { HALF, SPAWNS } from '../../mp/roomcore';
import { addSurface, GeoBuilder, shadowRange } from '../build';
import { bagGeo, crateGeo } from '../covers';
import { canvasTexture } from '../textures';

/** 마당 하나의 겉모습. 옛 마당과 새 맵 둘을 같은 솜씨로 짓는다. */
export interface Stage {
  half: number;
  light: Environment;
  /** 콘크리트 터인지, 흙 마당인지 */
  paved: boolean;
  solids: readonly (Block | Piece)[];
  spawns: readonly (readonly Spot[])[];
  /** 바닥 그림. 없으면 아스팔트나 흙바닥이다. */
  floor?: () => THREE.CanvasTexture;
  /** 오른쪽이 트여 있어 담에 걸 것도 그 너머로 보일 것도 없다 */
  open?: true;
}
/** 해가 조금 높은 저녁. 낮은 담벼락 안이라 그림자가 마당을 다 덮지 않게 한다. */
const DUSK: Environment = { ...EVENING, label: '참호 마당', sunY: 0.62, fog: 0.0022, lowFog: 0.001, ambient: { ...EVENING.ambient, power: 0.8 }, sky: { ...EVENING.sky, top: 0xb9c6f4, power: 2.2 }, sun: { color: 0xffcf9c, power: 3.7 } };
/** 교차로는 해가 높은 맑은 낮이다 */
const NOON: Environment = { ...CLEAR, label: '콘크리트 교차로', sunY: 1.05, fog: 0.0016, lowFog: 0, ambient: { ...CLEAR.ambient, power: 0.7 } };
export const stageOf = (map: MapId | null): Stage =>
  map ? { half: MAPS[map].half, light: map === 'cross' ? NOON : DUSK, paved: map === 'cross', solids: MAPS[map].solids, spawns: MAPS[map].spawns } : { half: HALF, light: DUSK, paved: false, solids: ARENA, spawns: SPAWNS };

export const TEAM_HEX = [0x4fb0ff, 0xff5b45] as const;
const [PLANK, PLANK2, POST, STONE, STONE2, EARTH, IRON] = [0x8a6540, 0x74532f, 0x4e3822, 0x8d877c, 0x6f6a61, 0x6a5136, 0x2b2f35];
const [CEMENT, CEMENT2, CEMENT3, AMBER] = [0xa9adae, 0x868c90, 0x636a70, 0xe0a63a];
const BAG = { w: 0.6, h: 0.235, d: 0.36 };
const dummy = new THREE.Object3D();
const DIR = { 'x+': [1, 0], 'x-': [-1, 0], 'z+': [0, 1], 'z-': [0, -1] } as const;

/** 움직이지 않는 것 전부: 담, 벽, 단, 발판, 깃발. 지오메트리 하나로 합친다. */
function yardGeo({ half, paved, solids, spawns, open }: Stage): THREE.BufferGeometry {
  const rng = mulberry32(0x3a7);
  const b = new GeoBuilder(true);
  const [main, trim] = paved ? [CEMENT, CEMENT2] : [STONE, STONE2];
  const each = (prop: Shape | 'bunker', f: (s: Block | Piece, w: number, h: number, d: number, x: number, y: number, z: number) => void): void =>
    solids.forEach((s) => s.prop === prop && f(s, s.x1 - s.x0, s.y1 - s.y0, s.z1 - s.z0, (s.x0 + s.x1) / 2, (s.y0 + s.y1) / 2, (s.z0 + s.z1) / 2));
  each('edge', (s, w, h, d, x, _, z) => {
    const along = w > d;
    b.b(x, (h - 0.2) / 2, z, w, h - 0.2, d, main).b(x, h - 0.1, z, w + (along ? 0 : 0.16), 0.2, d + (along ? 0.16 : 0), trim);
    for (let i = 0.75; i < Math.max(w, d); i += 3.6) b.b(along ? s.x0 + i : x, (h + 0.1) / 2, along ? z : s.z0 + i, along ? 0.5 : w + 0.24, h + 0.1, along ? d + 0.24 : 0.5, trim);
  });
  each('trench', (s, w, _h, d, x, _, z) => {
    const along = w > d;
    const long = Math.max(w, d);
    b.b(x, 1.05, z, w - 0.16, 2.1, d - 0.16, EARTH);
    // 널빤지를 켜켜이 대고 기둥을 세운다
    for (let y = 0.2; y < 2.1; y += 0.42) b.b(x, y, z, w - (along ? 0.06 : 0.02), 0.37, d - (along ? 0.02 : 0.06), rng() < 0.5 ? PLANK : PLANK2);
    for (let i = 0.12; i < long + 0.1; i += (long - 0.24) / Math.max(1, Math.round(long / 1.7))) b.b(along ? s.x0 + i : x, 1.1, along ? z : s.z0 + i, along ? 0.16 : w + 0.1, 2.2, along ? d + 0.1 : 0.16, POST);
  });
  each('bags', (s, w, h, d, x, _, z) => b.b(x, s.y0 + h / 2 - 0.06, z, w - 0.3, h - 0.2, d - 0.3, 0x6d5a38));
  each('bunker', (_s, w, _h, d, x, _, z) => {
    b.b(x, 0.95, z, w, 1.9, d, STONE).b(x, 2.08, z, w + 0.24, 0.44, d + 0.24, STONE2);
    // 총안과 철문
    for (const k of [-1, 1]) b.b(x + k * (w / 2), 1.35, z, 0.05, 0.26, d - 1.1, 0x14161a).b(x, 1.35, z + k * (d / 2), w - 1.4, 0.26, 0.05, 0x14161a).b(x + k * 1.2, 3.4, z + k * 0.7, 0.06, 2.3, 0.06, IRON);
    b.b(x, 4.45, z, 2.6, 0.04, 0.04, IRON, 0, 0.5);
  });
  // 벽: 거푸집 자국과 윗단
  each('wall', (s, w, h, d, x, y, z) => {
    const along = w > d;
    const long = Math.max(w, d);
    b.b(x, y, z, w, h, d, main);
    if (h > 1.4) b.b(x, s.y1 - 0.09, z, w + 0.05, 0.18, d + 0.05, trim);
    for (let i = 1.3; i < long - 0.5; i += 1.3) b.b(along ? s.x0 + i : x, y, along ? z : s.z0 + i, along ? 0.04 : w + 0.02, h - 0.1, along ? d + 0.02 : 0.04, trim);
  });
  each('pillar', (s, w, h, d, x, y, z) => b.b(x, y, z, w, h, d, trim).b(x, s.y0 + 0.5, z, w + 0.03, 0.22, d + 0.03, AMBER).b(x, s.y1 - 0.1, z, w + 0.16, 0.2, d + 0.16, CEMENT3));
  // 바닥판: 옆에 철근이 비어져 나온다
  each('slab', (s, w, h, d, x, y, z) => {
    b.b(x, y, z, w, h, d, main).b(x, y, z, w + 0.06, h * 0.45, d + 0.06, trim);
    for (let i = 0; i < 7; i++) b.b(s.x0 + rng() * w, y, rng() < 0.5 ? s.z0 - 0.14 : s.z1 + 0.14, 0.035, 0.035, 0.32, 0x7a4a34);
  });
  // 밟고 오를 수 있는 것은 윗단에 띠를 두른다
  each('block', (s, w, h, d, x, y, z) => {
    b.b(x, y, z, w - 0.06, h, d - 0.06, main).b(x, s.y1 - 0.08, z, w, 0.16, d, trim).b(x, s.y0 + 0.09, z, w, 0.18, d, CEMENT3);
    for (const k of [-1, 1]) b.b(x + k * (w / 2 - 0.02), s.y1 - 0.24, z, 0.05, 0.09, d - 0.4, AMBER);
  });
  each('barrier', (s, w, h, d, x, y, z) => {
    const along = w > d;
    b.b(x, y, z, along ? w : w * 0.7, h, along ? d * 0.7 : d, main);
    if (s.y0 > 0) return;
    b.b(x, 0.16, z, w, 0.32, d, trim);
    for (let i = 0.3; i < Math.max(w, d) - 0.1; i += 0.7) b.b(along ? s.x0 + i : x, h - 0.12, along ? z : s.z0 + i, along ? 0.34 : w * 0.7 + 0.03, 0.14, along ? d * 0.7 + 0.03 : 0.34, AMBER);
  });
  each('deck', (s, w, h, d, x, y, z) => {
    for (let i = 0.2; i < w; i += 0.4) b.b(s.x0 + i, s.y1 - 0.05, z, 0.37, 0.1, d, rng() < 0.5 ? PLANK : PLANK2);
    for (const k of [-1, 0, 1]) b.b(x, y - 0.04, z + k * (d / 2 - 0.1), w, h - 0.08, 0.14, POST);
  });
  each('post', (_s, w, h, d, x, y, z) => b.b(x, y, z, w, h, d, POST));
  // 비탈: 속을 채우고 널빤지를 얹는다
  each('ramp', (s, w, h, d, x, y, z) => {
    const [dx, dz] = DIR[(s as Piece).ramp!];
    const run = dx ? w : d;
    const wide = dx ? d : w;
    const slope = Math.atan2(h, run);
    const n = Math.round(run / 0.42);
    for (let i = 0; i < n; i++) {
      const k = (i + 0.5) / n;
      const [px, pz] = dx ? [s.x0 + k * w, z] : [x, s.z0 + k * d];
      const top = topAt(s, px, pz);
      b.b(px, (top - 0.1) / 2, pz, dx ? run / n : wide - 0.1, Math.max(0.02, top - 0.1), dx ? wide - 0.1 : run / n, EARTH);
      b.b(px, top + 0.015, pz, dx ? 0.08 : wide, 0.05, dx ? wide : 0.08, POST, dz * -slope, 0, dx * slope);
    }
    b.b(x, y - 0.05, z, dx ? Math.hypot(run, h) : wide, 0.1, dx ? wide : Math.hypot(run, h), PLANK, dz * -slope, 0, dx * slope);
  });
  each('stair', (s, w, h, d, x, _y, z) => {
    const [dx] = DIR[(s as Piece).ramp!];
    const run = dx ? w : d;
    const n = Math.round(h / 0.2);
    for (let i = 0; i < n; i++) {
      const k = (i + 0.5) / n;
      const [px, pz] = dx ? [s.x0 + k * w, z] : [x, s.z0 + k * d];
      const top = topAt(s, px, pz);
      b.b(px, top / 2, pz, dx ? run / n : w, top, dx ? d : run / n, main).b(px, top - 0.02, pz, dx ? run / n + 0.03 : w + 0.03, 0.05, dx ? d + 0.03 : run / n + 0.03, trim);
    }
  });
  // 진영마다 담에 건 깃발과 바닥의 발판. 어느 쪽이 우리 자리인지 한눈에 보인다.
  for (const t of [0, 1] as const) {
    const side = t ? 1 : -1;
    if (!t || !open) for (const z of [-6, 0, 6]) b.b(side * (half - 0.05), 1.95, z, 0.05, 1.5, 1, TEAM_HEX[t]).b(side * (half - 0.09), 1.95, z, 0.05, 0.22, 1, 0xf2ead8);
    for (const p of spawns[t]!) for (let i = -3; i <= 3; i++) b.b(p.x + i * 0.32, 0.03, p.z, 0.26, 0.05, 1.7, i % 2 ? PLANK : PLANK2, 0, rng() * 0.06 - 0.03);
  }
  for (let i = 0; i < half * 1.45; i++) {
    const [x, z] = [(rng() * 2 - 1) * (half - 2), (rng() * 2 - 1) * (half - 2)];
    b.b(x, 0.02, z, 0.3 + rng() * 0.9, 0.05, 0.18, paved ? (rng() < 0.5 ? CEMENT2 : CEMENT3) : rng() < 0.5 ? PLANK2 : EARTH, 0, rng() * 3);
  }
  // 담 너머로 보이는 것: 흙 마당에는 무너진 굴뚝과 망루, 교차로에는 짓다 만 건물
  const far = half / 18;
  for (const [x, z, h] of [[-26, -30, 11], [31, -24, 8], [24, 33, 12], [-34, 22, 9]] as const) {
    if (open && x > 0) continue;
    const [X, Z] = [x * far, z * far];
    if (!paved) b.b(X, h / 2, Z, 2.4, h, 2.4, STONE2).b(X + 0.4, h + 0.5, Z, 1.3, 1.4, 2.2, STONE).b(X + 3.4, h * 0.3, Z + 1, 5.2, h * 0.6, 4, STONE2);
    else for (let y = 0; y < h * 1.7; y += 3.4) {
      b.b(X, y + 3.3, Z, 13, 0.35, 11, CEMENT2);
      for (const i of [-1, 0, 1]) for (const k of [-1, 1]) b.b(X + i * 6, y + 1.6, Z + k * 5, 0.6, 3.2, 0.6, CEMENT3);
      b.b(X - 2, y + 1.6, Z, 6, 3.2, 9, CEMENT);
    }
  }
  return b.build();
}
/** 모래주머니의 자리: 반 개씩 어긋나게 쌓는다 */
function bagSpots({ solids }: Stage): THREE.Matrix4[] {
  const rng = mulberry32(0x5b1);
  const out: THREE.Matrix4[] = [];
  const lay = ({ x0, z0, x1, z1 }: Block | Piece, y0: number, h: number, rows: number, depth: number): void => {
    const along = x1 - x0 > z1 - z0;
    const long = along ? x1 - x0 : z1 - z0;
    const wide = along ? z1 - z0 : x1 - x0;
    const n = Math.floor(long / BAG.w);
    for (let r = 0; r < rows; r++) for (let q = 0; q < depth; q++) for (let i = 0; i < n - (r % 2); i++) {
      const a = (long - n * BAG.w) / 2 + BAG.w * (i + 0.5 + (r % 2) / 2);
      const c = depth > 1 ? BAG.d / 2 + q * (wide - BAG.d) / (depth - 1) : wide / 2;
      dummy.position.set(along ? x0 + a : x0 + c, y0 + h * (r + 0.5), along ? z0 + c : z0 + a);
      dummy.rotation.set(0, (along ? 0 : Math.PI / 2) + (rng() - 0.5) * 0.24, 0);
      dummy.scale.setScalar(0.96 + rng() * 0.12);
      dummy.updateMatrix();
      out.push(dummy.matrix.clone());
    }
  };
  for (const s of solids) {
    const rows = Math.ceil((s.y1 - s.y0) / BAG.h - 0.1);
    if (s.prop === 'bags') lay(s, s.y0, Math.min(BAG.h, (s.y1 - s.y0) / rows), rows, 2);
    if (s.prop === 'trench') lay(s, 2.12, BAG.h, 1, 1);
  }
  return out;
}
/** 짓밟힌 흙바닥. 스폰에서 벙커로 난 길이 밝다. */
const mud = (): THREE.CanvasTexture => canvasTexture(512, 512, (c) => {
  const rng = mulberry32(0x91c);
  c.fillStyle = '#86694a';
  c.fillRect(0, 0, 512, 512);
  for (let i = 0; i < 420; i++) {
    c.fillStyle = `rgba(${rng() < 0.5 ? '58,42,28' : '176,146,104'},${0.05 + rng() * 0.1})`;
    c.beginPath();
    c.ellipse(rng() * 512, rng() * 512, 6 + rng() * 46, 4 + rng() * 20, rng() * 3, 0, 7);
    c.fill();
  }
  c.strokeStyle = 'rgba(190,160,118,.16)';
  c.lineWidth = 34;
  for (const s of [-1, 1]) for (const k of [-1, 1]) {
    c.beginPath();
    c.moveTo(256 + s * 220, 256 + k * 56);
    c.quadraticCurveTo(256 + s * 120, 256 + k * 190, 256, 256 + k * 90);
    c.stroke();
  }
});
/** 네 갈래 아스팔트 길과 보도. 횡단보도가 가운데를 가리킨다. */
const asphalt = (): THREE.CanvasTexture => canvasTexture(1024, 1024, (c) => {
  const rng = mulberry32(0x2f7);
  const road = 230;
  c.fillStyle = '#8b8d8b';
  c.fillRect(0, 0, 1024, 1024);
  c.strokeStyle = 'rgba(60,64,68,.35)';
  c.lineWidth = 2;
  for (let i = 0; i <= 1024; i += 64) for (const [x0, y0, x1, y1] of [[i, 0, i, 1024], [0, i, 1024, i]] as const) {
    c.beginPath();
    c.moveTo(x0, y0);
    c.lineTo(x1, y1);
    c.stroke();
  }
  c.fillStyle = '#4b5055';
  c.fillRect(0, 512 - road / 2, 1024, road);
  c.fillRect(512 - road / 2, 0, road, 1024);
  c.fillStyle = 'rgba(236,232,218,.75)';
  for (let i = 40; i < 1024; i += 74) if (Math.abs(i - 512) > 190) {
    c.fillRect(i, 509, 38, 6);
    c.fillRect(509, i, 6, 38);
  }
  for (const s of [-1, 1]) for (let i = -96; i <= 96; i += 32) {
    c.fillRect(512 + s * 158 - 24, 512 + i - 8, 48, 16);
    c.fillRect(512 + i - 8, 512 + s * 158 - 24, 16, 48);
  }
  for (let i = 0; i < 520; i++) {
    c.fillStyle = `rgba(${rng() < 0.6 ? '34,37,41' : '196,196,188'},${0.03 + rng() * 0.08})`;
    c.beginPath();
    c.ellipse(rng() * 1024, rng() * 1024, 6 + rng() * 60, 4 + rng() * 24, rng() * 3, 0, 7);
    c.fill();
  }
});

/** 마당의 모든 것. 바닥, 붙박이, 모래주머니, 상자로 드로우콜 네 번이다. */
export function buildStage(st: Stage, mobile: boolean): THREE.Mesh[] {
  const wood = new THREE.MeshLambertMaterial({ vertexColors: true });
  addSurface(wood, false, !mobile);
  const floor = new THREE.MeshStandardMaterial({ map: (st.floor ?? (st.paved ? asphalt : mud))(), roughness: 0.95 });
  addSurface(floor, true, !mobile);
  const ground = new THREE.Mesh(new THREE.PlaneGeometry(st.half * 2 + 2, st.half * 2 + 2).rotateX(-Math.PI / 2), floor);
  const yard = new THREE.Mesh(yardGeo(st), wood);
  yard.castShadow = true;
  const spots = bagSpots(st);
  const bag = bagGeo();
  const bags = new THREE.InstancedMesh(bag.geo, new THREE.MeshLambertMaterial({ vertexColors: true }), spots.length);
  spots.forEach((m, i) => bags.setMatrixAt(i, m));
  shadowRange(bags, bag.main, bag.shadow, bag.main);
  const boxes = st.solids.filter((b) => b.prop === 'crate');
  const crates = new THREE.InstancedMesh(crateGeo(), wood, boxes.length);
  boxes.forEach((b, i) => {
    dummy.position.set((b.x0 + b.x1) / 2, 0, (b.z0 + b.z1) / 2);
    dummy.rotation.set(0, (i % 4) * (Math.PI / 2), 0);
    dummy.scale.set((b.x1 - b.x0) / 1.02, b.y1 / 1.02, (b.x1 - b.x0) / 1.02);
    dummy.updateMatrix();
    crates.setMatrixAt(i, dummy.matrix);
  });
  bags.castShadow = crates.castShadow = true;
  const all = [ground, yard, ...(spots.length ? [bags] : []), crates];
  for (const m of all) m.receiveShadow = true;
  return all;
}
