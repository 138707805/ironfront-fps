import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { CUAS } from '../../core/cuas';
import { mineProgress } from '../../core/atmine';
import { mulberry32, type Vec3 } from '../../core/math';
import { GUNNER, TANK, tankAt, turretAt } from '../../core/trench';
import { GUARD_TANK, MOUTHS, NET_HALF, NET_Y, type TrenchDefense } from '../../core/trenchcuas';
import { FLANK } from '../../core/trenchops';
import { RUSH } from '../../core/trenchrush';
import type { TrenchWar } from '../../core/trenchwar';
import { HeavyGun } from '../../core/trenchguns';
import { DEPTH, HMG_POSTS } from '../../core/trenchmap';
import type { Tool } from '../../missions/trench';
import { GeoBuilder } from '../build';
import { HIDE, pool } from '../front';
import { craterGeo } from '../naval';
import { place } from '../ordnance';
import { Discs, Fleet, type Pose } from '../planes';
import { hullGeo, OURS, trackGeo, trackMaterial, turretGeo } from '../tank';
import { canvasTexture } from '../textures';

const DRONES = 16;
const REST = { x: 0, y: 0, z: 0, rx: 0, rz: 0 };
/** 손에 든 것의 자리와 크기 */
const HELD = { tube: [0.2, -0.13, -0.3, 0.62], bomb: [0.24, -0.2, -0.5, 0.8], gun: [0.17, -0.17, -0.52, 0.44] } as const;
/** 불타는 전차, 철망을 씌운 아군 전차, 뒤에서 쏘는 아군 둘, 돌파해 오는 적 넷 */
const [ALLY_AT, FOE_AT, TANKS] = [2, 4, 8];
const [PITS, SHELLS, NESTS, GUNS] = [48, 20, 3, 2];
/** 날아가는 대전차탄과 적 수류탄의 그릴 수 */
const [ROUNDS, FRAGS] = [10, 8];
/** 묻은 지뢰와 붙인 폭약의 그릴 수 */
const [MINES, CHARGES] = [8, 3];
/** 편을 가르는 빛깔: 아군은 청록, 적은 붉은 갈색. 한 벌의 차체에 곱한다. */
const TINT = { ally: [0.78, 1.2, 0.95], enemy: [1.5, 0.84, 0.55] } as const;
const SIGN = { ally: 0x3fe0c8, enemy: 0xff4a30 } as const;
/** 기관총의 회전축과 눈 사이를 벌려 총이 화면 아래에 걸치게 한다 */
const PIVOT = { y: DEPTH + 0.26, z: -1.5 } as const;
/** 중기관총의 도는 머리: 물통 두른 총열, 방패, 탄띠와 탄통, 두 손잡이. 원점은 회전축, 총구가 -z다. */
function heavyGeo(): THREE.BufferGeometry {
  const b = new GeoBuilder(false, 0.2);
  b.tube(0, 0.03, -0.55, 0.062, 0.72, 0x46524a, 12).tube(0, 0.03, -1, 0.022, 0.26, 0x15181b, 8).tube(0, 0.03, -1.12, 0.036, 0.08, 0x15181b, 8);
  b.b(0, 0, 0.06, 0.13, 0.17, 0.52, 0x3a423c).b(0, 0.1, 0.02, 0.09, 0.03, 0.36, 0x2a302c).b(0, 0.14, -0.14, 0.012, 0.06, 0.012, 0xffc46a).b(0, 0.14, -0.86, 0.012, 0.07, 0.012, 0xffc46a);
  for (const s of [-1, 1]) b.b(s * 0.06, -0.01, 0.37, 0.028, 0.15, 0.04, 0x6d5136).b(s * 0.24, -0.02, -0.22, 0.3, 0.36, 0.025, 0x55604f, 0, s * -0.18);
  b.b(0.21, -0.1, 0.06, 0.18, 0.2, 0.3, 0x5c5136);
  for (let i = 0; i < 5; i++) b.b(0.08 + i * 0.022, 0.03 - i * 0.012, 0.04, 0.016, 0.05, 0.09, i % 2 ? 0xc79a3c : 0xe0b650);
  return b.build();
}
/** 총을 받치는 세 다리. 흉벽의 모래주머니에 선다. */
function tripodGeo(): THREE.BufferGeometry {
  const b = new GeoBuilder(true, 0.2);
  for (const { x } of HMG_POSTS) {
    b.cyl({ x, y: PIVOT.y - 0.14, z: PIVOT.z, r0: 0.06, r1: 0.05, h: 0.14, c: 0x2a302c, seg: 8 });
    for (const [i, j] of [[-0.42, -0.35], [0.42, -0.35], [0, 0.42]] as const) b.limb(x, PIVOT.y - 0.08, PIVOT.z, x + i, DEPTH - 0.1, PIVOT.z + j, 0.03, 0.025, 0x3a423c, 5, 0);
    // 곁에 쌓아 둔 탄통
    for (const k of [0, 1]) b.b(x + 0.95, 0.62 + k * 0.24, -0.98, 0.42, 0.22, 0.24, k ? 0x6a6140 : 0x5c5136, 0, k * 0.2);
  }
  return b.build();
}
/** 어깨에 메는 발사관. 무반동총은 더 굵고 길며 조준경이 크다. */
function tubeGeo(big: boolean): THREE.BufferGeometry {
  const b = new GeoBuilder(false, 0.2);
  const [r, len] = big ? [0.07, 1.5] : [0.052, 1.15];
  b.tube(0, 0, -0.1, r, len, big ? 0x4c5a49 : 0x59664a, 14).tube(0, 0, -0.1 - len / 2, r * 1.25, 0.08, 0x23282d, 14).tube(0, 0, -0.14 - len / 2, r * 0.82, 0.02, 0x0c0e10, 14);
  b.tube(0, 0, -0.1 + len / 2, r * 1.5, 0.16, 0x23282d, 14, r).b(0, -0.13, -0.12, 0.04, 0.17, 0.06, 0x23282d).b(0, -0.12, 0.1, 0.04, 0.15, 0.06, 0x6d5136);
  b.b(-r - 0.03, 0.06, -0.06, 0.05, 0.07, big ? 0.24 : 0.12, 0x23282d).tube(-r - 0.03, 0.06, big ? -0.19 : -0.13, 0.02, 0.02, 0x9fd8ff, 8);
  if (!big) b.tube(0, 0, -0.2 - len / 2, 0.06, 0.2, 0x6a7344, 12, 0.02);
  return b.build();
}
/** 대전차 수류탄: 굵은 머리와 나무 자루 */
function bombGeo(): THREE.BufferGeometry {
  const b = new GeoBuilder(false, 0.2);
  return b.tube(0, 0, -0.16, 0.06, 0.18, 0x55604f, 12).tube(0, 0, -0.27, 0.06, 0.05, 0x3a423c, 12, 0.03).tube(0, 0, 0.1, 0.02, 0.36, 0x7a5a38, 8).tube(0, 0, -0.06, 0.063, 0.02, 0xe0b23e, 12).build();
}
/** 날아가는 탄두: 뾰족한 머리와 꼬리 날개 */
function warheadGeo(): THREE.BufferGeometry {
  const b = new GeoBuilder(false, 0);
  b.tube(0, 0, -0.1, 0.07, 0.34, 0x6a7344, 10).tube(0, 0, -0.36, 0.07, 0.2, 0x8a935a, 10, 0.01).tube(0, 0, 0.2, 0.03, 0.3, 0x23282d, 8);
  return b.b(0, 0, 0.34, 0.26, 0.015, 0.1, 0x3a423c).b(0, 0, 0.34, 0.015, 0.26, 0.1, 0x3a423c).build();
}
/** 포탑에 다는 식별 표식. 아군은 흰 테를 두른 청록 띠와 깃발, 적은 붉은 마름모판. 원점은 포탑의 축. */
function badgeGeo(ally: boolean): THREE.BufferGeometry {
  const b = new GeoBuilder(false, 0);
  const c = ally ? SIGN.ally : SIGN.enemy;
  for (const s of [-1, 1]) {
    if (ally) b.b(s * 1.03, 0.36, 0.1, 0.05, 0.34, 1.5, 0xf2f6ee, 0, s * 0.05).b(s * 1.06, 0.36, 0.1, 0.05, 0.2, 1.5, c, 0, s * 0.05);
    else b.b(s * 1.06, 0.38, 0.1, 0.05, 0.5, 0.5, 0x16110e, 0.785, 0).b(s * 1.09, 0.38, 0.1, 0.05, 0.36, 0.36, c, 0.785, 0);
  }
  if (!ally) return b.build();
  return b.cyl({ x: 0.55, y: 0.7, z: 0.85, r0: 0.02, r1: 0.016, h: 2.1, c: 0xd9dde0, seg: 6 }).b(0.55, 2.5, 1.3, 0.025, 0.5, 0.86, c).b(0.55, 2.5, 1.3, 0.03, 0.14, 0.87, 0xf2f6ee).build();
}
/** 전차 위에 뜨는 표식: 아군은 내려보는 세모, 적은 마름모 */
function signGeo(ally: boolean): THREE.BufferGeometry {
  const pts = ally ? [[-0.5, 0.42], [0.5, 0.42], [0, -0.42]] : [[0, 0.56], [-0.42, 0], [0, -0.56], [0.42, 0]];
  return new THREE.ShapeGeometry(new THREE.Shape(pts.map(([x, y]) => new THREE.Vector2(x!, y!))));
}
/** 유선 드론의 케이블: 한 가닥의 마디 수와 그릴 가닥 수 */
const [CORD, CORDS] = [8, 6];
/** 전파총: 넓적한 상자 몸통과 앞으로 뻗은 안테나 살. 원점은 손, 총구가 -z다. */
function jammerGeo(): THREE.BufferGeometry {
  const b = new GeoBuilder(false, 0.2);
  b.b(0, 0, 0.05, 0.14, 0.2, 0.62, 0x3c444c).b(0, -0.16, 0.12, 0.07, 0.2, 0.1, 0x23282d).b(0, 0.13, 0.1, 0.07, 0.07, 0.26, 0x596470).b(0, 0, -0.5, 0.05, 0.05, 0.62, 0x23282d);
  for (let i = 0; i < 5; i++) b.b(0, 0, -0.34 - i * 0.12, 0.46 - i * 0.055, 0.03, 0.03, 0x9aa4ad).b(0, 0, -0.34 - i * 0.12, 0.03, 0.3 - i * 0.04, 0.03, 0x9aa4ad);
  return b.b(0.075, 0.03, 0.2, 0.012, 0.05, 0.1, 0x4cd8ff).build();
}
/** 「파수꾼」: 굵은 총열 둘과 탄띠 */
function scatterGeo(): THREE.BufferGeometry {
  const b = new GeoBuilder(false, 0.2);
  for (const s of [-1, 1]) b.tube(s * 0.028, 0.02, -0.42, 0.026, 0.78, 0x2a2f33, 8);
  b.b(0, 0, 0.06, 0.09, 0.11, 0.34, 0x4a5258).b(0, -0.045, -0.3, 0.085, 0.06, 0.26, 0x6d5136).b(0, -0.06, 0.36, 0.06, 0.13, 0.34, 0x6d5136, -0.12);
  for (let i = 0; i < 4; i++) b.b(0.056, 0.01, -0.02 + i * 0.06, 0.03, 0.09, 0.04, 0xc2452f);
  return b.b(0, 0.055, -0.78, 0.012, 0.03, 0.012, 0xffc46a).build();
}
/** 「그물포」: 아가리가 넓은 통 */
function netgunGeo(): THREE.BufferGeometry {
  const b = new GeoBuilder(false, 0.2);
  b.tube(0, 0.01, -0.3, 0.075, 0.5, 0x51606b, 12).tube(0, 0.01, -0.56, 0.1, 0.08, 0xe0b23e, 12).tube(0, 0.01, -0.601, 0.078, 0.02, 0x15181b, 12);
  return b.b(0, -0.02, 0.1, 0.08, 0.12, 0.36, 0x333a40).b(0, -0.14, 0.06, 0.05, 0.17, 0.08, 0x23282d).b(0, -0.05, 0.36, 0.06, 0.12, 0.2, 0x333a40).b(0, 0.11, -0.12, 0.03, 0.05, 0.12, 0x23282d).build();
}
/** 내 공격 드론: 각진 뼈대와 네 로터, 앞의 카메라와 뒤로 선 안테나, 배에 매단 탄두 */
function strikerGeo(): THREE.BufferGeometry {
  const b = new GeoBuilder(false, 0.2);
  b.b(0, 0, 0, 0.16, 0.07, 0.46, 0x2c3a46).b(0, 0.06, 0.04, 0.12, 0.06, 0.24, 0x3c9dff).b(0, 0.02, -0.27, 0.1, 0.09, 0.08, 0x15191d).tube(0, 0.03, -0.32, 0.032, 0.04, 0x9fd8ff, 8);
  b.tube(0, -0.08, -0.06, 0.05, 0.42, 0x8a5a2a, 8, 0.025).b(0.04, 0.16, 0.2, 0.012, 0.22, 0.012, 0x15191d, 0.3).b(-0.04, 0.16, 0.2, 0.012, 0.22, 0.012, 0x15191d, 0.3).b(0, 0.27, 0.235, 0.11, 0.02, 0.03, 0xe0b23e);
  for (const [x, z] of [[-1, -1], [1, -1], [-1, 1], [1, 1]] as const) {
    b.b(x * 0.17, 0, z * 0.17, 0.045, 0.025, 0.5, 0x1f252b, 0, x * z > 0 ? 0.785 : -0.785);
    b.cyl({ x: x * 0.33, y: 0.04, z: z * 0.33, r0: 0.035, r1: 0.04, h: 0.08, c: z < 0 ? 0x3c9dff : 0xd9dde0, seg: 8 });
  }
  return b.build();
}
/** 요격 드론 「송곳」: 뾰족한 코와 네 날개 */
function awlGeo(): THREE.BufferGeometry {
  const b = new GeoBuilder(false, 0.2);
  b.tube(0, 0, 0, 0.09, 0.6, 0xd9dde0, 8).tube(0, 0, -0.42, 0.09, 0.26, 0x3c9dff, 8, 0.01).tube(0, 0, 0.36, 0.06, 0.12, 0xff9a3c, 8);
  for (const a of [0.785, 2.356]) b.b(0, 0, 0.18, 0.62, 0.02, 0.2, 0x51606b, 0, 0, a);
  return b.build();
}
/** 진지의 고정 장비: 거점 재머 「고요」의 철탑, 소형 레이더의 기둥, 그물의 말뚝, 방어포의 받침 */
function siteGeo(): THREE.BufferGeometry {
  const b = new GeoBuilder(true, 0.2);
  const { site, cdef } = CUAS;
  const [x, z] = [site.x, site.z];
  b.b(x, DEPTH + 0.35, z, 1.5, 0.7, 1.1, 0x4c5a49).b(x, DEPTH + 0.72, z, 1.3, 0.06, 0.9, 0x2f3a30);
  for (const [i, j] of [[-1, -1], [1, -1], [-1, 1], [1, 1]] as const) b.limb(x + i * 0.45, DEPTH + 0.7, z + j * 0.35, x + i * 0.1, DEPTH + 4, z + j * 0.1, 0.035, 0.025, 0x59636a, 5, 0);
  for (let i = 0; i < 4; i++) {
    const a = i * 1.571 + 0.4;
    b.b(x + Math.sin(a) * 0.26, DEPTH + 3.6, z + Math.cos(a) * 0.26, 0.34, 1.15, 0.07, 0xb9c2c4, 0, a);
  }
  b.cyl({ x, y: DEPTH + 4, z, r0: 0.04, r1: 0.02, h: 1.1, c: 0x23282d, seg: 6 });
  // 방어포의 받침과 탄통
  b.cyl({ x: cdef.x, y: DEPTH, z: cdef.z, r0: 0.62, r1: 0.42, h: 1.15, c: 0x4c5a49, seg: 12 }).b(cdef.x + 0.75, DEPTH + 0.24, cdef.z + 0.2, 0.5, 0.48, 0.7, 0x5c5136);
  // 레이더의 기둥은 방어포 곁에 선다
  b.cyl({ x: cdef.x - 2.2, y: DEPTH, z: cdef.z + 0.8, r0: 0.09, r1: 0.06, h: 2.2, c: 0x59636a, seg: 8 }).b(cdef.x - 2.2, DEPTH + 0.2, cdef.z + 0.8, 0.8, 0.4, 0.6, 0x3a4239);
  for (const m of MOUTHS) {
    if (!m.net) continue;
    for (const [i, j] of [[-1, -1], [1, -1], [-1, 1], [1, 1]] as const) b.limb(m.x + i * NET_HALF, 0, m.z + j * NET_HALF, m.x + i * NET_HALF, NET_Y + 0.45, m.z + j * NET_HALF, 0.05, 0.04, 0x6d5136, 5, 1);
  }
  return b.build();
}
/** 방어포 「문지기」의 도는 머리: 총열 넷과 눈 */
function keeperGeo(): THREE.BufferGeometry {
  const b = new GeoBuilder(false, 0.2);
  b.b(0, 0, 0.1, 0.62, 0.42, 0.7, 0x55697a).b(0.42, 0.02, 0, 0.2, 0.34, 0.42, 0x3d4d5b).b(-0.4, 0.14, -0.1, 0.16, 0.2, 0.3, 0x23282d).tube(-0.4, 0.14, -0.27, 0.07, 0.05, 0xff6a3c, 10);
  for (const [x, y] of [[-0.07, -0.07], [0.07, -0.07], [-0.07, 0.07], [0.07, 0.07]] as const) b.tube(x, y, -0.72, 0.032, 1, 0x25282b, 6);
  return b.tube(0, 0, -0.95, 0.13, 0.06, 0x25282b, 10).build();
}
/** 레이더의 도는 판 */
const dishGeo = (): THREE.BufferGeometry => new GeoBuilder(false, 0.2).b(0, 0, 0, 0.9, 0.34, 0.08, 0xb9c2c4).b(0, 0, 0.07, 0.3, 0.2, 0.1, 0x3a4239).build();
/** 전차 위의 철망: 기둥과 살. 원점은 차체의 바닥. */
function cageGeo(): THREE.BufferGeometry {
  const b = new GeoBuilder(false, 0);
  const [w, l, y] = [1.75, 2.5, 3.15];
  for (const i of [-1, 1]) for (const j of [-1, 1]) b.b(i * w, 2.15, j * l, 0.07, 2, 0.07, 0x3a4248);
  for (let k = 0; k <= 10; k++) b.b(-w + (k * w) / 5, y, 0, 0.045, 0.05, l * 2, 0x6a747b);
  for (let k = 0; k <= 7; k++) b.b(0, y + 0.04, -l + (k * l * 2) / 7, w * 2, 0.05, 0.045, 0x6a747b);
  for (let k = 0; k < 4; k++) for (const j of [-1, 1]) b.b(0, 1.55 + k * 0.4, j * l, w * 2, 0.045, 0.045, 0x59636a).b(j * w, 1.55 + k * 0.4, 0, 0.045, 0.045, l * 2, 0x59636a);
  return b.build();
}
/** 적 기관총좌: 반원으로 쌓은 모래주머니와 삼각대의 총 */
function nestGeo(): THREE.BufferGeometry {
  const b = new GeoBuilder(true, 0.3);
  const rnd = mulberry32(0x51a9);
  for (let row = 0; row < 3; row++) {
    for (let i = 0; i < 9 - row; i++) {
      const a = -1.35 + (i + row * 0.5) * 0.337;
      const c = [0x8a7a58, 0x7d6d4e, 0x968562][Math.floor(rnd() * 3)]!;
      b.b(Math.sin(a) * 1.75, 0.15 + row * 0.27, Math.cos(a) * 1.75, 0.62, 0.27, 0.36, c, 0, a);
    }
  }
  b.b(0, 0.92, 0.95, 0.1, 0.12, 0.9, 0x25282b).tube(0, 0.93, 1.75, 0.03, 0.8, 0x25282b, 6).b(0.16, 0.9, 0.9, 0.2, 0.2, 0.26, 0x4c5a49);
  for (const a of [-0.7, 0.7, 3.14]) b.limb(0, 0.9, 1, Math.sin(a) * 0.6, 0, 1 + Math.cos(a) * 0.6, 0.03, 0.03, 0x3a4248, 5, 0);
  return b.build();
}
/** 적 포진지: 흙둑 안의 곡사포. 포신은 남쪽(+z) 하늘을 본다. */
function howitzerGeo(): THREE.BufferGeometry {
  const b = new GeoBuilder(true, 0.3);
  for (let i = 0; i < 11; i++) {
    const a = 0.9 + i * 0.45;
    b.b(Math.sin(a) * 2.9, 0.35, Math.cos(a) * 2.9, 1.5, 0.8, 0.8, i % 2 ? 0x5d4f38 : 0x6a5a40, 0, a);
  }
  b.b(0, 0.75, 0.3, 1.9, 0.12, 0.9, 0x4a4f3c).b(0, 1.25, 0.75, 1.8, 1.05, 0.08, 0x5a5f48, -0.2);
  for (const s of [-1, 1]) b.tube(s * 0.95, 0.55, 0.2, 0.55, 0.16, 0x23262a, 10).limb(s * 0.25, 0.6, 0, s * 1.1, 0.1, -2.4, 0.09, 0.07, 0x4a4f3c, 6, 0);
  b.limb(0, 1.05, 0.1, 0, 2.9, 3.1, 0.13, 0.09, 0x3d4236, 8, 0).limb(0, 2.75, 2.92, 0, 3.02, 3.24, 0.16, 0.15, 0x2a2d28, 8, 0);
  return b.b(1.9, 0.3, -0.9, 0.9, 0.5, 0.6, 0x6d5136).b(-1.7, 0.25, -1.1, 0.5, 0.4, 0.8, 0x7a6a3c).build();
}
/** 대전차 지뢰: 넓적한 원반과 누름판 */
const mineGeo = (): THREE.BufferGeometry => new GeoBuilder(false, 0.2).cyl({ x: 0, y: 0.01, z: 0, r0: 0.36, r1: 0.32, h: 0.1, c: 0x5a6242, seg: 14 }).cyl({ x: 0, y: 0.11, z: 0, r0: 0.17, r1: 0.14, h: 0.05, c: 0x2f352a, seg: 12 }).b(0.3, 0.1, 0, 0.1, 0.05, 0.05, 0xd9a441).build();
/** 붙인 폭약: 묶은 막대와 붉은 등 */
const chargeGeo = (): THREE.BufferGeometry => new GeoBuilder(false, 0.2).b(0, 0.1, 0, 0.42, 0.2, 0.26, 0xa88b52).b(0, 0.1, 0, 0.1, 0.22, 0.28, 0x23282d).b(0, 0.24, 0, 0.08, 0.08, 0.08, 0xff3a22).build();
/** 적 뒤의 세 목표: 탄약을 쌓은 포진지, 안테나가 선 지휘 천막, 상자와 드럼통의 보급고. 원점은 바닥 가운데. */
function targetGeo(id: string): THREE.BufferGeometry {
  const b = new GeoBuilder(true, 0.3);
  if (id === 'battery') {
    for (let i = 0; i < 9; i++) b.tube(-1.5 + (i % 3) * 0.34, 0.2 + Math.floor(i / 3) * 0.3, 0.1, 0.13, 1.5, i % 2 ? 0xb8863a : 0x7c6a3c, 8);
    b.b(0.9, 0.5, 0, 1.7, 1, 1.9, 0x5c5136).b(0.9, 1.12, 0, 1.5, 0.24, 1.6, 0x6d6140).b(0.9, 1.45, 0, 0.9, 0.42, 0.9, 0x4c5a49).b(0.9, 0.62, 0.97, 1.2, 0.2, 0.03, 0xff6a3c);
  } else if (id === 'hq') {
    b.b(0, 0.75, 0, 3.8, 1.5, 2.6, 0x56604a).b(0, 1.66, -0.68, 4, 0.1, 1.6, 0x454f3c, 0, 0, 0).b(0, 1.66, 0.68, 4, 0.1, 1.6, 0x4d5843).b(0, 0.7, 1.32, 1, 1.4, 0.05, 0x171a16);
    b.cyl({ x: -1.5, y: 1.6, z: -0.6, r0: 0.05, r1: 0.02, h: 3, c: 0x2a2f33, seg: 6 }).b(-1.5, 3.9, -0.6, 0.9, 0.03, 0.03, 0x9aa4ad).b(-1.5, 4.3, -0.6, 0.6, 0.03, 0.03, 0x9aa4ad).b(1.2, 1.1, 1.33, 0.7, 0.5, 0.04, 0xffb45a);
  } else {
    for (const [x, z, h] of [[-1.3, -0.6, 2], [-1.3, 0.6, 1], [0, 0, 2], [1.25, -0.5, 1]] as const) for (let k = 0; k < h; k++) b.b(x, 0.45 + k * 0.9, z, 1.15, 0.86, 1.05, k ? 0x8a6a42 : 0x77592f).b(x, 0.45 + k * 0.9, z, 1.18, 0.1, 1.08, 0x3a3226);
    for (const [x, z] of [[0.9, 0.85], [1.6, 0.8]] as const) b.cyl({ x, y: 0, z, r0: 0.32, r1: 0.32, h: 0.95, c: 0x8c2f22, seg: 12 });
  }
  return b.build();
}
/** 우회로를 가려 주는 흙둑 */
function bermGeo(): THREE.BufferGeometry {
  const b = new GeoBuilder(true, 0.35);
  const rnd = mulberry32(0x2e7a);
  const { bermTop: h } = FLANK;
  for (const [x0, x1, z0, z1] of FLANK.berms) {
    const [cx, cz, w, d] = [(x0 + x1) / 2, (z0 + z1) / 2, x1 - x0, z1 - z0];
    b.b(cx, DEPTH + h * 0.3, cz, w + 0.9, h * 0.6, d + 0.9, 0x54452f).b(cx, DEPTH + h / 2, cz, w, h, d, 0x64533a);
    const n = Math.round(Math.max(w, d) / 0.7);
    for (let i = 0; i < n; i++) {
      const k = (i + 0.5) / n;
      b.b(w > d ? x0 + w * k : cx, DEPTH + h - 0.06, w > d ? cz : z0 + d * k, 0.62, 0.2, 0.44, rnd() < 0.5 ? 0x8a7a58 : 0x7d6d4e, w > d ? rnd() * 0.2 : 1.57 + rnd() * 0.2);
    }
  }
  return b.build();
}
/** 떨어지는 포탄: 꼬리가 긴 불빛 */
const shellGeo = (): THREE.BufferGeometry => new THREE.ConeGeometry(0.13, 5, 6, 1).translate(0, 2.5, 0);

/** 그물: 네 귀에 매달려 가운데가 처진다 */
function netGeo(): THREE.BufferGeometry {
  const g = new THREE.PlaneGeometry(NET_HALF * 2, NET_HALF * 2, 8, 8).rotateX(-Math.PI / 2);
  const p = g.getAttribute('position') as THREE.BufferAttribute;
  for (let i = 0; i < p.count; i++) {
    const [u, v] = [p.getX(i) / NET_HALF, p.getZ(i) / NET_HALF];
    // 귀는 말뚝 끝에 걸리고 변과 가운데가 아래로 처진다
    p.setY(i, 0.45 * Math.max(Math.abs(u), Math.abs(v)) ** 2 * (0.35 + 0.65 * Math.min(Math.abs(u), Math.abs(v))));
  }
  g.computeVertexNormals();
  return g;
}
const mesh = (): THREE.CanvasTexture => {
  const t = canvasTexture(128, 128, (c) => {
    c.strokeStyle = '#c8cbb0';
    c.lineWidth = 7;
    c.beginPath();
    for (let i = 0; i <= 128; i += 32) c.moveTo(i, 0), c.lineTo(i, 128), c.moveTo(0, i), c.lineTo(128, i);
    c.stroke();
  });
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.repeat.set(5, 5);
  return t;
};
/** 부채꼴로 퍼지는 전파. 축을 따라 물결이 나아간다. */
const waveMaterial = (time: { value: number }): THREE.ShaderMaterial => new THREE.ShaderMaterial({
  transparent: true, depthWrite: false, side: THREE.DoubleSide, blending: THREE.AdditiveBlending, uniforms: { uTime: time },
  vertexShader: 'varying float vL; varying vec3 vN, vE; void main() { vL = -position.z; vN = normalize(normalMatrix * normal); vec4 p = modelViewMatrix * vec4(position, 1.0); vE = p.xyz; gl_Position = projectionMatrix * p; }',
  fragmentShader: /* glsl */ `
    uniform float uTime; varying float vL; varying vec3 vN, vE;
    void main() {
      float ring = smoothstep(0.55, 1.0, sin(vL * 62.0 - uTime * 30.0) * 0.5 + 0.5);
      float jag = 0.7 + 0.3 * sin(vL * 210.0 + uTime * 71.0);
      float rim = 1.0 - abs(dot(normalize(vN), normalize(vE)));
      float a = (0.1 + ring * 0.7 * jag) * (0.35 + rim * 0.65) * smoothstep(0.0, 0.06, vL) * (1.0 - vL * 0.55);
      gl_FragColor = vec4(vec3(0.25, 0.85, 1.0) * a, 1.0);
    }`,
});

/** 화면을 그리는 데 드는, 규칙 밖의 것 */
export interface TrenchLook {
  camera: THREE.PerspectiveCamera;
  tool: Tool | null;
  /** 방금 쏜 반동 0..1 */
  kick: number;
  piloting: boolean;
  /** 포격을 부르려 겨눈 자리 */
  mark: Vec3 | null;
  /** 보는 쪽. 잡은 기관총이 따라 돈다. */
  aim: { yaw: number; pitch: number };
}

/** 참호전의 드론과 전파총, 전차, 방어망. 병사는 보병 화면(TroopView)의 단역으로 선다. */
export class TrenchView {
  readonly group = new THREE.Group();
  private readonly drones = new Fleet('quad', DRONES, new Discs(1));
  private readonly awls: THREE.InstancedMesh;
  private readonly nets: THREE.InstancedMesh;
  private readonly balls: THREE.InstancedMesh;
  private readonly nests: THREE.InstancedMesh;
  private readonly cage: THREE.Mesh;
  private readonly keeper: THREE.Mesh;
  private readonly dish: THREE.Mesh;
  private readonly striker: THREE.Mesh;
  private readonly blades = new Discs(4);
  private readonly cords: THREE.LineSegments<THREE.BufferGeometry, THREE.LineBasicMaterial>;
  private readonly tools: Record<Exclude<Tool, 'hmg'>, THREE.Mesh>;
  private readonly beam: THREE.Mesh;
  private readonly gun = new THREE.Mesh(jammerGeo(), new THREE.MeshLambertMaterial({ vertexColors: true }));
  private readonly time = { value: 0 };
  private readonly wave = new THREE.Mesh(new THREE.ConeGeometry(0.17, 1, 28, 1, true).translate(0, -0.5, 0).rotateX(Math.PI / 2), waveMaterial(this.time));
  private readonly hull: THREE.InstancedMesh;
  private readonly turret: THREE.InstancedMesh;
  private readonly tracks: THREE.InstancedMesh;
  private readonly rolls = new THREE.InstancedBufferAttribute(new Float32Array(TANKS * 2), 1);
  private readonly pits: THREE.InstancedMesh;
  private readonly guns: THREE.InstancedMesh;
  private readonly shells: THREE.InstancedMesh;
  private readonly mark: THREE.Mesh;
  private readonly heavy: THREE.InstancedMesh;
  private readonly rounds: THREE.InstancedMesh;
  private readonly frags: THREE.InstancedMesh;
  /** 포탑의 식별 표식과 머리 위의 표식 */
  private readonly badges: Record<'ally' | 'enemy', THREE.InstancedMesh>;
  private readonly signs: Record<'ally' | 'enemy', THREE.InstancedMesh>;
  /** 적 전차를 두르는 붉은 윤곽: 차체와 포탑을 조금 부풀려 안쪽 면만 그린다 */
  private readonly rims: readonly [hull: THREE.InstancedMesh, turret: THREE.InstancedMesh];
  private readonly char = new THREE.Color();
  private readonly to = new THREE.Vector3();
  private readonly m = new THREE.Matrix4();
  private readonly turn = new THREE.Matrix4();
  private readonly top = new THREE.Matrix4();
  private readonly spin = new THREE.Matrix4();
  private readonly bend = new THREE.Euler();
  private readonly size = new THREE.Vector3();
  private readonly pose: Pose = { x: 0, y: 0, z: 0, yaw: 0, pitch: 0, bank: 0 };
  private readonly mines: THREE.InstancedMesh;
  private readonly charges: THREE.InstancedMesh;
  /** 후방기습에서만 서는 것 */
  private readonly rear = new THREE.Group();
  private readonly posts: readonly THREE.Mesh<THREE.BufferGeometry, THREE.MeshLambertMaterial>[];
  private readonly all: readonly THREE.InstancedMesh[];

  constructor() {
    const mat = new THREE.MeshLambertMaterial({ vertexColors: true });
    this.hull = pool(this.group, hullGeo(OURS, 2.9, 5.9, 1.3), mat, TANKS);
    this.turret = pool(this.group, turretGeo(OURS, 0.82, 2.5), mat, TANKS);
    const track = trackGeo();
    track.setAttribute('aRoll', this.rolls);
    this.tracks = pool(this.group, track, trackMaterial(), TANKS * 2, false);
    this.gun.castShadow = true;
    this.wave.renderOrder = 5;
    this.wave.frustumCulled = false;
    this.group.add(this.drones.mesh, this.gun, this.wave);

    const add = (geo: THREE.BufferGeometry, material: THREE.Material = mat): THREE.Mesh => {
      const o = new THREE.Mesh(geo, material);
      o.castShadow = true;
      o.frustumCulled = false;
      this.group.add(o);
      return o;
    };
    add(mergeGeometries([siteGeo(), tripodGeo()])!);
    this.nests = pool(this.group, nestGeo(), mat, NESTS);
    this.guns = pool(this.group, howitzerGeo(), mat, GUNS);
    this.pits = pool(this.group, craterGeo(), mat, PITS, false);
    this.shells = pool(this.group, shellGeo(), new THREE.MeshBasicMaterial({ color: 0xffc070, transparent: true, opacity: 0.8 }), SHELLS, false);
    this.mark = add(new THREE.RingGeometry(0.86, 1, 40).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ color: 0xff7a3c, transparent: true, opacity: 0.85, depthTest: false, forceSinglePass: true, side: THREE.DoubleSide }));
    this.mark.castShadow = false;
    this.mark.renderOrder = 6;
    this.awls = pool(this.group, awlGeo(), mat, CUAS.interceptor.count, false);
    const web = mesh();
    this.nets = pool(this.group, netGeo(), new THREE.MeshLambertMaterial({ map: web, alphaTest: 0.4, side: THREE.DoubleSide, emissive: 0x23251c }), MOUTHS.length);
    this.balls = pool(this.group, new THREE.IcosahedronGeometry(0.5, 1), new THREE.MeshBasicMaterial({ color: 0xe8ead2, wireframe: true }), CUAS.netgun.charges, false);
    this.heavy = pool(this.group, heavyGeo(), mat, HMG_POSTS.length, false);
    this.rounds = pool(this.group, warheadGeo(), mat, ROUNDS, false);
    this.frags = pool(this.group, new THREE.IcosahedronGeometry(0.09, 0), new THREE.MeshLambertMaterial({ color: 0x3a423c }), FRAGS, false);
    const flat = new THREE.MeshLambertMaterial({ vertexColors: true, emissive: 0x333333 });
    const sign = (ally: boolean): THREE.InstancedMesh => {
      const o = pool(this.group, signGeo(ally), new THREE.MeshBasicMaterial({ color: ally ? SIGN.ally : SIGN.enemy, side: THREE.DoubleSide, fog: false, toneMapped: false, depthTest: false, transparent: true, forceSinglePass: true, opacity: 0.92 }), FOE_AT, false);
      o.receiveShadow = false;
      o.renderOrder = 7;
      return o;
    };
    this.badges = { ally: pool(this.group, badgeGeo(true), flat, FOE_AT, false), enemy: pool(this.group, badgeGeo(false), flat, TANKS - FOE_AT, false) };
    this.signs = { ally: sign(true), enemy: sign(false) };
    const rim = new THREE.MeshBasicMaterial({ color: 0xff3018, side: THREE.BackSide, fog: false, toneMapped: false });
    this.rims = [pool(this.group, hullGeo(OURS, 2.9, 5.9, 1.3), rim, TANKS - FOE_AT, false), pool(this.group, turretGeo(OURS, 0.82, 2.5), rim, TANKS - FOE_AT, false)];
    this.cage = add(cageGeo());
    this.keeper = add(keeperGeo());
    this.dish = add(dishGeo());
    this.striker = add(strikerGeo());
    // 작은 장비의 그림자는 눈에 띄지 않는다
    for (const o of [this.cage, this.keeper, this.dish]) o.castShadow = false;
    const cord = new THREE.BufferGeometry();
    cord.setAttribute('position', new THREE.BufferAttribute(new Float32Array(CORDS * CORD * 6), 3).setUsage(THREE.DynamicDrawUsage));
    this.cords = new THREE.LineSegments(cord, new THREE.LineBasicMaterial({ color: 0xffd27a, transparent: true, opacity: 0.75 }));
    this.cords.frustumCulled = false;
    this.beam = new THREE.Mesh(this.wave.geometry, this.wave.material);
    this.beam.frustumCulled = false;
    this.beam.renderOrder = 5;
    this.tools = { jammer: add(jammerGeo()), shotgun: add(scatterGeo()), netgun: add(netgunGeo()), rocket: add(tubeGeo(false)), recoilless: add(tubeGeo(true)), grenade: add(bombGeo()) };
    for (const o of Object.values(this.tools)) o.castShadow = false;
    this.mines = pool(this.group, mineGeo(), mat, MINES, false);
    this.charges = pool(this.group, chargeGeo(), flat, CHARGES, false);
    this.posts = FLANK.targets.map((t) => {
      const o = new THREE.Mesh(targetGeo(t.id), new THREE.MeshLambertMaterial({ vertexColors: true }));
      o.castShadow = o.receiveShadow = true;
      o.position.set(t.x, DEPTH, t.z);
      return o;
    });
    const berm = new THREE.Mesh(bermGeo(), mat);
    berm.castShadow = berm.receiveShadow = true;
    this.rear.add(berm, ...this.posts);
    this.rear.visible = false;
    this.group.add(this.cords, this.beam, this.blades.mesh, this.rear);
    this.all = [this.hull, this.turret, this.tracks, this.awls, this.nets, this.balls, this.nests, this.pits, this.guns, this.shells, this.heavy, this.rounds, this.frags, this.mines, this.charges, ...this.rims, ...Object.values(this.badges), ...Object.values(this.signs)];
  }
  /** 앞의 n개만 그린다. 비었으면 그리기 호출도 없다. */
  private fill(m: THREE.InstancedMesh, n: number): void {
    m.count = n;
    m.visible = n > 0;
  }
  /** 전차 한 대의 차체와 무한궤도, 포탑. broke면 왼쪽 궤도가 벗겨져 뒤에 깔린다. */
  private tank(i: number, hull: THREE.Matrix4, turret: THREE.Matrix4, color: THREE.Color, roll: number, broke = false): void {
    this.m.copy(hull);
    this.hull.setMatrixAt(i, hull);
    this.turret.setMatrixAt(i, turret);
    this.hull.setColorAt(i, color);
    this.turret.setColorAt(i, color);
    for (let k = 0; k < 2; k++) {
      const lost = broke && k === 0;
      this.tracks.setMatrixAt(i * 2 + k, this.turn.copy(this.m).multiply(place((k ? 1 : -1) * (lost ? 1.5 : 1.16), lost ? 0.03 : 0, lost ? 3.1 : 0, lost ? 0.22 : 0, 1, 0, 0, lost ? 0.1 : 1)));
      this.tracks.setColorAt(i * 2 + k, color);
      this.rolls.setX(i * 2 + k, roll);
    }
  }
  /** 방어망과 다가오는 드론의 케이블, 내 드론, 손에 든 장비 */
  private defense(m: TrenchDefense, look: TrenchLook, time: number): void {
    const { cuas: c, fpv: q } = m;
    for (let i = 0; i < MOUTHS.length; i++) this.nets.setMatrixAt(i, m.nets[i] ? place(MOUTHS[i]!.x, NET_Y, MOUTHS[i]!.z) : HIDE);
    this.fill(this.awls, Math.min(CUAS.interceptor.count, c.interceptors.live.length));
    for (let i = 0; i < this.awls.count; i++) {
      const d = c.interceptors.live[i]!;
      this.awls.setMatrixAt(i, place(d.x, d.y, d.z, Math.atan2(-d.dir.x, -d.dir.z), 1.4, Math.asin(Math.max(-1, Math.min(1, d.dir.y))), time * 9));
    }
    this.fill(this.balls, Math.min(CUAS.netgun.charges, c.netgun.shots.length));
    for (let i = 0; i < this.balls.count; i++) {
      const s = c.netgun.shots[i]!;
      // 날아가며 펼쳐진다
      this.balls.setMatrixAt(i, place(s.x, s.y, s.z, time * 5, 0.5 + Math.min(1, s.flown / 9) * 2.2, time * 7, 0, 0.4 + Math.min(1, s.flown / 9)));
    }
    const { cdef } = CUAS;
    this.keeper.position.set(cdef.x, cdef.y, cdef.z);
    this.keeper.rotation.set(c.cdef.pitch, c.cdef.yaw, 0, 'YXZ');
    this.dish.position.set(cdef.x - 2.2, DEPTH + 2.35, cdef.z + 0.8);
    this.dish.rotation.y = time * 2.6;

    // 케이블은 나온 곳에서 드론까지 늘어진다
    const at = this.cords.geometry.getAttribute('position') as THREE.BufferAttribute;
    let n = 0;
    for (const d of m.raid) {
      if (d.kind !== 'fiber' || d.mode === 'fall' || n >= CORDS * CORD * 2) continue;
      const slack = Math.min(5, Math.hypot(d.x - d.home.x, d.z - d.home.z) * 0.08);
      // 마디마다 앞뒤 두 점
      for (let k = 0; k < CORD * 2; k++) {
        const f = ((k + 1) >> 1) / CORD;
        at.setXYZ(n++, d.home.x + (d.x - d.home.x) * f, Math.max(DEPTH + 0.6 * (1 - f ** 9), d.home.y + (d.y - d.home.y) * f - Math.sin(f * Math.PI) * slack), d.home.z + (d.z - d.home.z) * f);
      }
    }
    at.needsUpdate = true;
    this.cords.geometry.setDrawRange(0, n);
    this.cords.visible = n > 0;

    // 적의 진지
    let nests = 0;
    for (const f of q.foes) {
      if (f.kind !== 'nest' || nests >= NESTS) continue;
      const down = f.hp <= 0;
      this.nests.setMatrixAt(nests, place(f.x, f.y - (down ? 0.1 : 0), f.z, 0, 1, 0, down ? 0.12 : 0, down ? 0.45 : 1));
      this.nests.setColorAt(nests++, this.char.setHex(down ? 0x3a322b : 0xffffff));
    }
    this.fill(this.nests, nests);

    // 내 공격 드론. 그 눈으로 볼 때는 앞의 두 로터만 화면 귀퉁이에 걸린다.
    const { camera } = look;
    const inside = look.piloting && q.state !== 'boom';
    this.striker.visible = q.watching && q.state !== 'boom' && !inside;
    this.blades.begin();
    if (this.striker.visible) {
      this.striker.position.set(q.x, q.y, q.z);
      this.striker.rotation.set(-0.2, q.yaw, Math.sin(time * 3) * 0.05, 'YXZ');
      this.striker.updateMatrix();
      for (let i = 0; i < 4; i++) this.blade(this.striker.matrix, i & 1 ? 0.33 : -0.33, 0.13, i & 2 ? 0.33 : -0.33, 0.25, time);
    } else if (inside) {
      const h = Math.tan((camera.fov * Math.PI) / 360) * 0.7;
      const w = h * camera.aspect;
      for (let s = -1; s < 2; s += 2) this.blade(camera.matrixWorld, s * w * 0.98, h * 0.98, -0.7, 0.34, q.state === 'crash' ? time * 0.2 : time);
    }
    this.blades.end();

    // 손에 든 것
    for (const k in this.tools) {
      const o = this.tools[k as keyof typeof this.tools];
      o.visible = look.tool === k;
      if (!o.visible) continue;
      const bob = Math.sin(time * 1.7) * 0.004;
      const [x, y, z, s] = k === 'rocket' || k === 'recoilless' ? HELD.tube : k === 'grenade' ? HELD.bomb : HELD.gun;
      this.turn.makeRotationFromEuler(this.bend.set(look.kick * 0.16 + (k === 'grenade' ? 0.7 : 0), 0.05, 0, 'XYZ')).setPosition(x, y + bob, z + look.kick * 0.07).premultiply(camera.matrixWorld);
      this.turn.decompose(o.position, o.quaternion, o.scale);
      o.scale.setScalar(s);
    }
    this.beam.visible = c.gun.on && look.tool === 'jammer';
    if (this.beam.visible) {
      const far = c.gun.target !== null ? 40 : 22;
      this.turn.makeTranslation(0.2, -0.18, -0.9).premultiply(camera.matrixWorld).decompose(this.beam.position, this.beam.quaternion, this.beam.scale);
      this.beam.scale.set(far * 0.8, far * 0.8, far);
    }
  }
  private blade(base: THREE.Matrix4, x: number, y: number, z: number, r: number, time: number): void {
    const { mesh: discs } = this.blades;
    this.m.makeRotationX(-Math.PI / 2).multiply(this.turn.makeRotationZ(time * 37 + x)).scale(this.to.setScalar(r)).setPosition(x, y, z).premultiply(base);
    discs.setMatrixAt(discs.count++, this.m);
  }

  /** 포병: 구덩이와 떨어지는 포탄, 적 포진지, 겨눈 자리 */
  private barrage(m: TrenchWar, mark: Vec3 | null, time: number): void {
    this.fill(this.pits, Math.min(PITS, m.craters.length));
    for (let i = 0; i < this.pits.count; i++) {
      const c = m.craters[i]!;
      // 테두리는 낮게 눕힌다. 총알이 지나는 흙더미가 시야를 막으면 안 된다.
      this.pits.setMatrixAt(i, place(c.x, c.y + 0.02, c.z, c.x * 7, c.r, 0, 0, Math.min(1, c.r * 0.4)));
      this.pits.setColorAt(i, this.char.setHex(0x8a7352));
    }
    let n = 0;
    for (const s of m.shells) {
      if (s.eta > 0.7 || n >= SHELLS) continue;
      // 적탄은 북쪽, 아군탄은 남쪽에서 비스듬히 떨어진다
      const lean = s.foe ? -1 : 1;
      this.shells.setMatrixAt(n++, place(s.x, DEPTH + s.eta * 110, s.z + lean * s.eta * 55, 0, 1, lean * 0.46));
    }
    this.fill(this.shells, n);
    let guns = 0;
    for (const f of m.fpv.foes) {
      if (f.kind !== 'battery' || guns >= GUNS) continue;
      this.guns.setMatrixAt(guns, place(f.x, f.y - (f.hp > 0 ? 0 : 0.15), f.z, 0.1 - guns * 0.25, 1, f.hp > 0 ? 0 : 0.16));
      this.guns.setColorAt(guns++, this.char.setHex(f.hp > 0 ? 0xffffff : 0x3a322b));
    }
    this.fill(this.guns, guns);
    const at = mark ?? m.battery.called?.at ?? null;
    this.mark.visible = !!at;
    if (at) {
      this.mark.position.set(at.x, DEPTH + 0.25, at.z);
      this.mark.scale.setScalar(6.5 + Math.sin(time * 6) * 0.5);
    }
  }

  /** 기관총과 날아가는 대전차탄, 적의 수류탄 */
  private arms(m: TrenchWar, look: TrenchLook, time: number): void {
    const { hmg: g } = m;
    for (let i = 0; i < HMG_POSTS.length; i++) {
      const on = g.post === i;
      const s = on ? HeavyGun.clampAim(look.aim.yaw, look.aim.pitch) : null;
      const shake = on ? look.kick * 0.006 * Math.sin(time * 190) : 0;
      this.turn.makeRotationFromEuler(this.bend.set((s?.pitch ?? -0.05) + shake, s?.yaw ?? 0, 0, 'YXZ')).setPosition(HMG_POSTS[i]!.x, PIVOT.y, PIVOT.z + (on ? look.kick * 0.03 : 0));
      this.heavy.setMatrixAt(i, this.turn);
      // 달아오를수록 붉어진다. 잠기면 더 붉다.
      const hot = on ? g.heat / 100 : 0;
      this.heavy.setColorAt(i, this.char.setRGB(1 + hot * hot * 2.2, 1 - hot * 0.25, 1 - hot * 0.5));
    }
    this.fill(this.rounds, Math.min(ROUNDS, m.at.rounds.length));
    for (let i = 0; i < this.rounds.count; i++) {
      const r = m.at.rounds[i]!;
      this.rounds.setMatrixAt(i, place(r.x, r.y, r.z, Math.atan2(-r.vx, -r.vz), 1.4, Math.atan2(r.vy, Math.hypot(r.vx, r.vz)) + (r.kind === 'grenade' ? r.age * 9 : 0), r.age * 12));
    }
    this.fill(this.frags, Math.min(FRAGS, m.frags.length));
    for (let i = 0; i < this.frags.count; i++) {
      const f = m.frags[i]!;
      const k = 1 - f.t / RUSH.frag.sec;
      this.frags.setMatrixAt(i, place(f.from.x + (f.to.x - f.from.x) * k, f.from.y + (f.to.y - f.from.y) * k + Math.sin(k * Math.PI) * 2.4, f.from.z + (f.to.z - f.from.z) * k, time * 9));
    }
    const { mines } = m.mines;
    this.fill(this.mines, Math.min(MINES, mines.length));
    for (let i = 0; i < this.mines.count; i++) this.mines.setMatrixAt(i, place(mines[i]!.x, mines[i]!.y + 0.12 * (1 - mineProgress(mines[i]!)), mines[i]!.z, i));
  }
  /** 후방기습의 세 목표와 흙둑, 붙인 폭약 */
  private behind(m: TrenchWar, time: number): void {
    const op = m.op?.kind === 'flank' ? m.op : null;
    this.rear.visible = !!op;
    this.fill(this.charges, op ? Math.min(CHARGES, op.charges.length) : 0);
    if (!op) return;
    for (let i = 0; i < this.posts.length; i++) {
      const o = this.posts[i]!;
      const down = op.targets[i]!.hp <= 0;
      o.material.color.setHex(down ? 0x2c2724 : 0xffffff);
      o.scale.y = down ? 0.35 : 1;
    }
    for (let i = 0; i < this.charges.count; i++) {
      const c = op.charges[i]!;
      // 터질 때가 가까우면 부풀며 떤다
      this.charges.setMatrixAt(i, place(c.at.x, c.at.y, c.at.z, 0, 1 + Math.max(0, Math.sin(time * (8 + (FLANK.charge.fuse - c.t) * 3))) * 0.16));
    }
  }
  /** 전차의 식별 표식. 멀수록 크게 떠서 어느 거리에서도 편이 보인다. */
  private sign(side: 'ally' | 'enemy', i: number, at: THREE.Matrix4 | null, x: number, z: number, camera: THREE.Camera): void {
    this.badges[side].setMatrixAt(i, at ?? HIDE);
    const far = at ? camera.position.distanceTo(this.to.set(x, DEPTH + 4.4, z)) : 0;
    this.signs[side].setMatrixAt(i, at ? this.m.compose(this.to.set(x, DEPTH + 4.1 + far * 0.018, z), camera.quaternion, this.size.setScalar(Math.max(0.55, Math.min(3, far / 26)))) : HIDE);
  }

  private hover(d: Vec3 & { vx: number; vy: number; vz: number; id: number; wobble: number; mode: string }, time: number): void {
    // 비틀거리면 몸통째 흔들리고, 떨어질 때는 뱅뱅 돈다
    const { pose: p } = this;
    const w = d.wobble;
    p.x = d.x;
    p.y = d.y;
    p.z = d.z;
    p.pitch = -0.18 + Math.sin(time * 19) * w * 0.7;
    p.bank = Math.sin(time * 14 + d.id) * (0.08 + w * 1.1);
    p.yaw = Math.atan2(-d.vx, -d.vz) + (d.mode === 'fall' ? time * 13 : Math.sin(time * 11) * w);
    this.drones.put(p, null, 1.5);
  }
  /** hand: 전파총을 든 손의 자리 */
  update(m: TrenchWar, hand: Vec3 | null, target: Vec3 | null, time: number, look: TrenchLook): void {
    this.time.value = time;
    this.defense(m, look, time);
    this.barrage(m, look.mark, time);
    this.arms(m, look, time);
    this.behind(m, time);
    this.drones.begin();
    for (const d of m.active) this.hover(d, time);
    for (const d of m.raid) this.hover(d, time);
    this.drones.end();

    this.gun.visible = !!hand;
    this.wave.visible = false;
    if (hand) {
      this.gun.position.set(hand.x, hand.y, hand.z);
      const to = target ?? { x: GUNNER.x + 2, y: hand.y + 4, z: hand.z - 9 };
      this.gun.lookAt(this.to.set(2 * hand.x - to.x, 2 * hand.y - to.y, 2 * hand.z - to.z));
      this.wave.visible = m.jamming && !!target;
      if (this.wave.visible) {
        this.wave.position.copy(this.gun.position);
        this.wave.quaternion.copy(this.gun.quaternion);
        this.wave.scale.setScalar(Math.hypot(to.x - hand.x, to.y - hand.y, to.z - hand.z) * 1.12);
      }
    }

    const scene = m.scenes.get('tank');
    const { x, z, speed } = tankAt(scene?.t ?? 0);
    const roll = TANK.from - x;
    // 유폭한 뒤에는 그을린 차체가 주저앉는다
    const burnt = m.cooked > 0;
    this.char.setHex(burnt ? 0x2c2724 : m.burning > 0 ? 0x8a7d74 : 0xffffff);
    if (!scene) this.tank(0, HIDE, HIDE, this.char, 0);
    else this.tank(0, place(x, DEPTH - (burnt ? 0.12 : 0) + (speed ? Math.sin(time * 21) * 0.012 : 0), z, Math.PI / 2, 1, 0, burnt ? 0.05 : 0), this.seat(turretAt(m.cooked), x, z, Math.PI / 2 + 0.35), this.char, roll);
    // 철망을 씌운 전차. 장갑이 깎일수록 그을린다.
    const { hp, cage } = m.tank;
    const g = GUARD_TANK;
    if (hp <= 0) this.char.setHex(0x2c2724);
    else this.char.setRGB(...TINT.ally).multiplyScalar(0.55 + (0.45 * hp) / 100);
    const { camera } = look;
    const head = this.seat(REST, g.x, g.z, g.yaw + 0.2);
    this.tank(1, place(g.x, DEPTH, g.z, g.yaw), head, this.char, 0);
    this.sign('ally', 1, hp > 0 ? head : null, g.x, g.z, camera);
    // 장면 속의 전차도 아군이다
    this.sign('ally', 0, scene && m.cooked < 0 ? this.seat(REST, x, z, Math.PI / 2 + 0.35) : null, x, z, camera);
    this.cage.visible = cage > 0;
    this.cage.position.set(g.x, DEPTH, g.z);
    this.cage.rotation.y = g.yaw;
    for (let i = 0; i < ALLY_AT; i++) {
      const a = m.allies[i];
      const lost = !!a && a.hp <= 0;
      if (lost) this.char.setHex(0x2c2724);
      else this.char.setRGB(...TINT.ally);
      if (!a) {
        this.tank(ALLY_AT + i, HIDE, HIDE, this.char, 0);
        this.sign('ally', ALLY_AT + i, null, 0, 0, camera);
        continue;
      }
      const top = this.seat(REST, a.x, a.z, a.yaw, Math.max(0, 0.35 - (m.time - a.shotAt)));
      this.tank(ALLY_AT + i, place(a.x, DEPTH, a.z, 0, 1, 0, lost ? 0.06 : 0), top, this.char, 0);
      this.sign('ally', ALLY_AT + i, lost ? null : top, a.x, a.z, camera);
    }
    // 자리보다 많으면 살아 있는 전차부터 그린다
    const list = m.tanks.length > TANKS - FOE_AT ? [...m.armor, ...m.tanks.filter((t) => t.foe.hp <= 0).reverse()] : m.tanks;
    for (let i = 0; i < TANKS - FOE_AT; i++) {
      const t = list[i];
      if (!t) {
        this.tank(FOE_AT + i, HIDE, HIDE, this.char, 0);
        this.sign('enemy', i, null, 0, 0, camera);
        this.rims[0].setMatrixAt(i, HIDE);
        this.rims[1].setMatrixAt(i, HIDE);
        continue;
      }
      const { foe } = t;
      const dead = foe.hp <= 0;
      if (dead) this.char.setHex(0x2c2724);
      else this.char.setRGB(...TINT.enemy);
      const rock = dead || t.breached || t.mobilityKill ? 0 : Math.sin(time * 19 + i) * 0.014;
      const top = this.seat(REST, foe.x, foe.z, t.turret);
      this.tank(FOE_AT + i, place(foe.x, DEPTH - (dead ? 0.14 : 0) + rock, foe.z, Math.PI, 1, 0, dead || t.mobilityKill ? 0.06 : 0), top, this.char, foe.z, t.mobilityKill);
      this.sign('enemy', i, dead ? null : top, foe.x, foe.z, camera);
      // 멀수록 두껍게 둘러 윤곽이 가늘어지지 않게 한다
      const k = 1.03 + Math.min(0.09, camera.position.distanceTo(this.to.set(foe.x, DEPTH, foe.z)) * 0.0011);
      this.rims[0].setMatrixAt(i, dead ? HIDE : place(foe.x, DEPTH - (k - 1), foe.z, Math.PI, k));
      this.rims[1].setMatrixAt(i, dead ? HIDE : this.turn.copy(top).scale(this.to.setScalar(k + 0.02)));
    }
    this.rolls.needsUpdate = true;
    // 전차가 하나도 없는 전술에서는 윤곽과 표식도 부르지 않는다
    this.badges.enemy.visible = this.signs.enemy.visible = this.rims[0].visible = this.rims[1].visible = m.tanks.length > 0;
    for (const o of this.all) {
      if (!o.visible) continue;
      o.instanceMatrix.needsUpdate = true;
      if (o.instanceColor) o.instanceColor.needsUpdate = true;
    }
  }
  /** 포탑의 자리. 유폭하면 날아가고, 쏜 직후에는 back만큼 밀린다. 돌려준 행렬은 다음 호출에 덮인다. */
  private seat(fly: typeof REST, x: number, z: number, yaw: number, back = 0): THREE.Matrix4 {
    return this.top.makeTranslation(x + fly.x, DEPTH + 1.54 + fly.y, z + fly.z + back).multiply(this.spin.makeRotationFromEuler(this.bend.set(fly.rx, yaw, fly.rz, 'XYZ')));
  }
}
