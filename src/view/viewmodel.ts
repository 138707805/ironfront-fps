import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import type { Sim } from '../core/sim';
import type { Environment } from '../core/environment';
import { scoped, type WeaponId } from '../core/weapons';
import { clamp, damp, lerp, smooth } from '../core/math';
import { WORK, type PlantMotion } from '../core/plantmotion';
import { SUN } from './atmosphere';
import { GeoBuilder } from './build';
import { canvasTexture, starFlash } from './textures';

const GUN = 0x2b2e34;
const GUN2 = 0x3b4048;
const DARK = 0x17181c;
const TAN = 0xa98658;
const TAN2 = 0x8c6d45;
const GLOVE = 0x2e2820;
const GLOVE2 = 0x3d362c;
const SLEEVE = 0x566a7e;
const SLEEVE2 = 0x44566a;
const ORANGE = 0xff8a2a;

export interface Rig {
  root: THREE.Group;
  mag: THREE.Object3D;
  /** 발사 시 뒤로 밀리는 노리쇠/펌프 */
  bolt: THREE.Object3D;
  left: THREE.Object3D;
  muzzle: THREE.Vector3;
  /** 조준선 높이: ADS 때 이 점이 화면 중앙에 온다 */
  sight: THREE.Vector3;
  hip: THREE.Vector3;
  adsZ: number;
  kick: number;
}
/** 재장전 동작의 기준이 되는 쉬는 자세 */
interface Rest {
  mag: THREE.Vector3;
  left: THREE.Vector3;
  bolt: number;
}

const WHITE = new THREE.Color(0xffffff);
/** 모서리가 깎인 듯 빛을 받는 부품 빌더 */
export const gb = (): GeoBuilder => new GeoBuilder(false, 0.4);
const mat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.8, metalness: 0 });
// 차가운 회색은 강철로 본다: 매끈하고 하늘을 비춘다. 따뜻한 색(나무·장갑)과 짙은 색(소매·폴리머)은 무광으로 남는다.
mat.onBeforeCompile = (s) => {
  s.fragmentShader = s.fragmentShader
    .replace('#include <roughnessmap_fragment>', /* glsl */ `#include <roughnessmap_fragment>
      float gHi = max(vColor.r, max(vColor.g, vColor.b));
      float gSteel = step(vColor.r * 0.98, vColor.b) * step(gHi - min(vColor.r, min(vColor.g, vColor.b)), gHi * 0.4);
      roughnessFactor = mix(0.82, 0.4, gSteel);`)
    .replace('#include <metalnessmap_fragment>', /* glsl */ `#include <metalnessmap_fragment>
      metalnessFactor = gSteel * mix(0.35, 0.9, smoothstep(0.05, 0.25, gHi));`);
};
export const mesh = (b: GeoBuilder, parent: THREE.Object3D): THREE.Mesh => {
  const m = new THREE.Mesh(b.build(), mat);
  parent.add(m);
  return m;
};

/** 총과 함께만 움직이는 오른손을 총몸 지오메트리에 합쳐 드로우콜을 줄인다. */
export function weld(root: THREE.Group, hand: THREE.Mesh): void {
  const body = root.children[0] as THREE.Mesh;
  hand.updateMatrix();
  body.geometry = mergeGeometries([body.geometry, hand.geometry.applyMatrix4(hand.matrix)]);
}

/** 손: 손등 + 물건을 감아쥔 손가락 4 + 엄지 + 손등 보호대. 원점은 손바닥. */
function hand(right: boolean): GeoBuilder {
  const s = right ? 1 : -1;
  const b = gb();
  b.ball(s * 0.028, 0, 0.008, 0.042, GLOVE, 8, 0.5, 0.95, 1.1);
  for (let i = 0; i < 4; i++) {
    const y = 0.027 - i * 0.019;
    const c = i % 2 ? GLOVE : GLOVE2;
    b.limb(s * 0.034, y, -0.028, s * -0.008, y, -0.047, 0.0105, 0.0098, c, 6).limb(s * -0.008, y, -0.047, s * -0.021, y, -0.014, 0.0098, 0.009, c, 6);
  }
  b.limb(s * 0.03, 0.034, 0.03, s * -0.012, 0.05, 0.004, 0.0125, 0.011, GLOVE2, 6);
  b.b(s * 0.047, 0.005, 0.008, 0.01, 0.04, 0.05, 0x4a463f);
  return b;
}

export function rifle(): Rig {
  const root = new THREE.Group();
  const b = gb();
  // 몸통, 총몸 상·하부
  b.b(0, 0, 0, 0.052, 0.06, 0.27, GUN).b(0, -0.043, 0.02, 0.046, 0.035, 0.2, GUN2);
  b.b(0, 0.034, -0.06, 0.03, 0.012, 0.42, DARK);
  for (let i = 0; i < 20; i++) b.b(0, 0.044, -0.255 + i * 0.021, 0.032, 0.009, 0.01, GUN2);
  // 총열 덮개와 방열구
  b.b(0, -0.002, -0.25, 0.05, 0.058, 0.25, TAN).b(0, -0.034, -0.25, 0.034, 0.012, 0.24, TAN2);
  for (let i = 0; i < 5; i++) for (const s of [-1, 1]) b.b(s * 0.0255, 0.006, -0.34 + i * 0.044, 0.003, 0.02, 0.026, DARK);
  b.b(0.0265, -0.012, -0.16, 0.003, 0.012, 0.05, ORANGE);
  b.tube(0, 0.004, -0.46, 0.0095, 0.2, DARK, 8).tube(0, 0.004, -0.4, 0.014, 0.05, GUN2, 8);
  b.tube(0, 0.004, -0.575, 0.0165, 0.06, GUN2, 8);
  for (const s of [-1, 1]) b.b(s * 0.0165, 0.004, -0.578, 0.004, 0.01, 0.03, DARK);
  // 접이식 가늠쇠
  b.b(0, 0.056, -0.355, 0.014, 0.022, 0.012, DARK);
  // 방아쇠울, 권총 손잡이
  b.b(0, -0.083, 0.03, 0.012, 0.005, 0.07, GUN).b(0, -0.07, -0.003, 0.012, 0.028, 0.005, GUN).b(0, -0.067, 0.032, 0.007, 0.024, 0.008, DARK, 0.3);
  b.b(0, -0.1, 0.088, 0.034, 0.1, 0.044, DARK, -0.35).b(0, -0.1, 0.09, 0.037, 0.06, 0.03, GUN2, -0.35);
  // 탄피 배출구, 조정간, 볼트 (오른쪽)
  b.b(0.0265, 0.008, 0.015, 0.002, 0.024, 0.07, DARK).b(0.028, -0.03, 0.075, 0.004, 0.008, 0.02, ORANGE).b(0.028, -0.022, 0.03, 0.004, 0.014, 0.014, GUN2);
  b.b(-0.028, -0.03, 0.075, 0.004, 0.008, 0.02, 0xd8d8d8);
  // 개머리판
  b.tube(0, -0.004, 0.19, 0.016, 0.13, DARK, 8).b(0, -0.018, 0.24, 0.036, 0.07, 0.1, TAN).b(0, -0.032, 0.292, 0.038, 0.115, 0.018, DARK).b(0, 0.02, 0.23, 0.04, 0.014, 0.09, TAN2);
  // 반사식 조준경: 마운트 + 틀
  b.b(0, 0.055, 0.0, 0.036, 0.016, 0.06, DARK);
  for (const s of [-1, 1]) b.b(s * 0.0225, 0.087, -0.008, 0.005, 0.052, 0.036, GUN);
  b.b(0, 0.1145, -0.008, 0.05, 0.005, 0.036, GUN).b(0, 0.0645, -0.008, 0.05, 0.005, 0.036, GUN).b(0.029, 0.075, 0.0, 0.008, 0.014, 0.016, GUN2);
  mesh(b, root);
  const glass = new THREE.Mesh(new THREE.PlaneGeometry(0.041, 0.046), new THREE.MeshBasicMaterial({ color: 0xffa04a, transparent: true, opacity: 0.09, depthWrite: false }));
  glass.position.set(0, 0.0895, -0.008);
  const dot = new THREE.Mesh(new THREE.PlaneGeometry(0.0125, 0.0125), new THREE.MeshBasicMaterial({ map: reticle(), transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, toneMapped: false }));
  dot.position.set(0, 0.0895, -0.009);
  root.add(glass, dot);

  const mag = mesh(gb().b(0, -0.03, 0, 0.03, 0.08, 0.055, DARK, 0.1).b(0, -0.092, -0.011, 0.03, 0.06, 0.055, DARK, 0.26).b(0, -0.144, -0.029, 0.03, 0.055, 0.055, DARK, 0.42).b(0, -0.17, -0.04, 0.036, 0.012, 0.062, ORANGE, 0.42), root);
  mag.position.set(0, -0.05, -0.055);
  const bolt = mesh(gb().b(0.034, 0.014, 0, 0.018, 0.008, 0.012, 0x8d9199).b(0.027, 0.012, 0.014, 0.004, 0.018, 0.05, 0x8d9199), root);
  bolt.position.set(0, 0, -0.01);
  const left = arm(false, 1.15, -0.55);
  left.position.set(-0.004, -0.045, -0.25);
  const r = arm(true, 0.75, 0.42);
  r.position.set(0.004, -0.095, 0.085);
  root.add(left);
  weld(root, r);
  return { root, mag, bolt, left, muzzle: new THREE.Vector3(0, 0.004, -0.62), sight: new THREE.Vector3(0, 0.0895, 0), hip: new THREE.Vector3(0.15, -0.165, -0.43), adsZ: -0.255, kick: 0.028 };
}

/** 어깨에 멘 대전차 로켓 발사기. 앞의 탄두(mag)는 장전됐을 때만 보인다. */
function tube(): { root: THREE.Group; round: THREE.Mesh } {
  const root = new THREE.Group();
  const OLIVE = 0x5d6b4a;
  const b = gb();
  // 발사관, 앞뒤의 테, 나팔처럼 벌어진 뒤쪽 분출구
  b.tube(0, 0, 0, 0.052, 0.86, OLIVE, 16).tube(0, 0, -0.42, 0.06, 0.05, GUN2, 16).tube(0, 0, 0.36, 0.058, 0.05, GUN2, 16).tube(0, 0, 0.48, 0.056, 0.14, DARK, 16, 0.088);
  // 어깨 받침, 열을 막는 덮개, 식별 띠
  b.b(0, -0.066, 0.1, 0.06, 0.03, 0.2, DARK).b(0, -0.004, -0.2, 0.108, 0.06, 0.2, TAN2).b(0, 0.012, 0.22, 0.107, 0.04, 0.03, ORANGE);
  // 앞뒤 손잡이와 방아쇠
  b.b(0, -0.115, -0.02, 0.032, 0.11, 0.042, DARK, -0.2).b(0, -0.06, -0.06, 0.012, 0.03, 0.05, GUN).b(0, -0.11, -0.24, 0.03, 0.1, 0.036, DARK, 0.1);
  // 왼쪽에 얹은 조준경
  b.b(-0.075, 0.05, -0.1, 0.05, 0.02, 0.12, GUN).tube(-0.085, 0.076, -0.1, 0.019, 0.17, GUN, 12).tube(-0.085, 0.076, -0.2, 0.025, 0.04, GUN2, 12, 0.02);
  mesh(b, root);
  const right = arm(true, 0.75, 0.42);
  right.position.set(0.004, -0.12, -0.01);
  weld(root, right);
  const left = arm(false, 1.0, -0.6);
  left.position.set(-0.004, -0.115, -0.25);
  root.add(left);
  const round = mesh(gb().tube(0, 0, 0.02, 0.043, 0.12, TAN, 14).tube(0, 0, -0.09, 0.03, 0.1, TAN2, 14, 0.043).tube(0, 0, -0.15, 0.008, 0.03, GUN2, 8, 0.028), root);
  return { root, round };
}

/** 심지에 불을 붙인 소이탄 병. 불꽃은 따로 흔들린다. */
function bottle(): { root: THREE.Group; wick: THREE.Mesh } {
  const root = new THREE.Group();
  const b = gb();
  b.cyl({ x: 0, y: -0.03, z: 0, r0: 0.036, r1: 0.036, h: 0.15, c: 0x6a4a20, seg: 14 }).cyl({ x: 0, y: 0.065, z: 0, r0: 0.014, r1: 0.036, h: 0.04, c: 0x7a5a2a, seg: 14 }).cyl({ x: 0, y: 0.11, z: 0, r0: 0.013, r1: 0.014, h: 0.06, c: 0x7a5a2a, seg: 12 });
  b.b(0, -0.03, 0, 0.0745, 0.05, 0.0745, 0xc9bd9c).b(0.004, 0.155, 0, 0.02, 0.05, 0.016, 0xb8a888, 0.2, 0, 0.25);
  mesh(b, root);
  const right = arm(true, 0.75, 0.42);
  right.position.set(0.012, -0.03, 0.012);
  weld(root, right);
  const wick = new THREE.Mesh(new THREE.ConeGeometry(0.02, 0.085, 7), new THREE.MeshBasicMaterial({ color: new THREE.Color(1.9, 0.6, 0.08), transparent: true, opacity: 0.9, depthWrite: false }));
  wick.position.set(0.012, 0.215, 0);
  root.add(wick);
  return { root, wick };
}

/** 팔뚝+소매가 화면 아래로 빠지도록 기울인 손 */
export function arm(right: boolean, pitch: number, yaw: number): THREE.Mesh {
  const b = hand(right);
  const at = new THREE.Matrix4().makeRotationFromEuler(new THREE.Euler(pitch, yaw, 0, 'YXZ')).setPosition(right ? 0.03 : -0.03, -0.012, 0.03);
  const p = new THREE.Vector3();
  const q = new THREE.Vector3();
  // 팔 축(z)을 따라 z0에서 z1까지 이어지는 둥근 마디
  const part = (z0: number, z1: number, r0: number, r1: number, c: number): void => {
    p.set(0, 0, z0).applyMatrix4(at);
    q.set(0, 0, z1).applyMatrix4(at);
    b.limb(p.x, p.y, p.z, q.x, q.y, q.z, r0, r1, c, 10);
  };
  part(0.015, 0.08, 0.031, 0.036, GLOVE2);
  part(0.085, 0.4, 0.043, 0.056, SLEEVE);
  part(0.075, 0.1, 0.046, 0.047, SLEEVE2);
  part(0.17, 0.205, 0.0485, 0.05, 0x2f9dff);
  return new THREE.Mesh(b.build(), mat);
}

function reticle(): THREE.CanvasTexture {
  return canvasTexture(64, 64, (c) => {
    c.strokeStyle = 'rgba(255,60,30,.9)';
    c.lineWidth = 3;
    c.beginPath();
    c.arc(32, 32, 26, 0, 7);
    c.stroke();
    const g = c.createRadialGradient(32, 32, 0, 32, 32, 9);
    g.addColorStop(0, 'rgba(255,190,160,1)');
    g.addColorStop(0.5, 'rgba(255,50,20,1)');
    g.addColorStop(1, 'rgba(255,40,10,0)');
    c.fillStyle = g;
    c.fillRect(20, 20, 24, 24);
  });
}

export function dmr(): Rig {
  const root = new THREE.Group();
  const G = 0x59664a;
  const G2 = 0x465139;
  const b = gb();
  b.b(0, 0, 0, 0.05, 0.056, 0.32, GUN).b(0, -0.04, 0.0, 0.046, 0.034, 0.36, G);
  b.b(0, 0.032, -0.08, 0.028, 0.01, 0.5, DARK);
  for (let i = 0; i < 22; i++) b.b(0, 0.04, -0.32 + i * 0.022, 0.03, 0.008, 0.011, GUN2);
  b.b(0, -0.004, -0.29, 0.046, 0.05, 0.28, G).b(0, -0.032, -0.29, 0.036, 0.014, 0.27, G2);
  for (let i = 0; i < 6; i++) for (const s of [-1, 1]) b.b(s * 0.0235, 0.004, -0.4 + i * 0.042, 0.003, 0.012, 0.028, DARK);
  // 긴 총열과 소염기
  b.tube(0, 0.002, -0.56, 0.0105, 0.3, DARK, 8).tube(0, 0.002, -0.45, 0.015, 0.06, GUN2, 8).tube(0, 0.002, -0.735, 0.019, 0.075, GUN2, 6);
  for (const z of [-0.718, -0.75]) b.b(0, 0.002, z, 0.042, 0.014, 0.01, DARK);
  // 접은 양각대
  for (const s of [-1, 1]) b.b(s * 0.016, -0.047, -0.33, 0.01, 0.012, 0.2, DARK, 0, s * 0.03);
  // 조준경: 본체·대물·접안·조절 노브
  b.tube(0, 0.092, -0.02, 0.0165, 0.22, DARK, 12).tube(0, 0.092, -0.15, 0.026, 0.075, DARK, 12, 0.02).tube(0, 0.092, 0.105, 0.022, 0.06, DARK, 12);
  b.tube(0, 0.092, -0.188, 0.0272, 0.012, GUN2, 12).b(0, 0.117, -0.02, 0.018, 0.018, 0.02, GUN2).b(0.024, 0.092, -0.02, 0.018, 0.018, 0.02, GUN2);
  for (const z of [-0.075, 0.045]) b.b(0, 0.062, z, 0.026, 0.045, 0.022, GUN2).b(0, 0.092, z, 0.042, 0.02, 0.02, GUN2);
  // 손잡이, 방아쇠, 개머리판(볼판 포함)
  b.b(0, -0.078, 0.05, 0.012, 0.005, 0.07, GUN).b(0, -0.065, 0.016, 0.012, 0.026, 0.005, GUN).b(0, -0.063, 0.05, 0.007, 0.022, 0.008, DARK, 0.3);
  b.b(0, -0.098, 0.115, 0.034, 0.105, 0.046, G2, -0.4);
  b.b(0, -0.022, 0.24, 0.036, 0.06, 0.18, G).b(0, 0.018, 0.235, 0.038, 0.026, 0.12, G2).b(0, -0.034, 0.335, 0.04, 0.12, 0.02, DARK).b(0, -0.064, 0.27, 0.03, 0.03, 0.1, G);
  b.b(0.0262, 0.006, 0.05, 0.002, 0.024, 0.08, DARK).b(-0.0262, -0.014, 0.0, 0.003, 0.02, 0.06, ORANGE);
  mesh(b, root);
  const lens = new THREE.Mesh(new THREE.CircleGeometry(0.0225, 16), new THREE.MeshBasicMaterial({ color: 0x6f8fd6, toneMapped: false }));
  lens.position.set(0, 0.092, -0.1945);
  lens.rotation.y = Math.PI;
  const eye = new THREE.Mesh(new THREE.CircleGeometry(0.019, 16), new THREE.MeshBasicMaterial({ color: 0x24344f, toneMapped: false }));
  eye.position.set(0, 0.092, 0.1355);
  root.add(lens, eye);
  const mag = mesh(gb().b(0, -0.035, 0, 0.032, 0.085, 0.075, DARK).b(0, -0.08, 0, 0.037, 0.012, 0.082, GUN2), root);
  mag.position.set(0, -0.045, -0.06);
  const bolt = mesh(gb().b(0.04, 0.008, 0, 0.034, 0.009, 0.009, 0xa3a7ae).b(0.058, 0.006, 0, 0.014, 0.016, 0.016, 0xa3a7ae), root);
  bolt.position.set(0, 0, 0.05);
  const left = arm(false, 1.05, -0.5);
  left.position.set(-0.004, -0.05, -0.27);
  const r = arm(true, 0.75, 0.42);
  r.position.set(0.004, -0.094, 0.112);
  root.add(left);
  weld(root, r);
  return { root, mag, bolt, left, muzzle: new THREE.Vector3(0, 0.002, -0.79), sight: new THREE.Vector3(0, 0.092, 0), hip: new THREE.Vector3(0.155, -0.175, -0.46), adsZ: -0.2, kick: 0.06 };
}

export function shotgun(): Rig {
  const root = new THREE.Group();
  const W = 0xa0592c;
  const W2 = 0x7f4522;
  const b = gb();
  b.b(0, 0, 0.01, 0.05, 0.068, 0.24, GUN).b(0, 0.036, 0.01, 0.034, 0.008, 0.23, GUN2);
  b.tube(0, 0.018, -0.36, 0.0145, 0.52, DARK, 10).tube(0, -0.018, -0.31, 0.0135, 0.4, GUN2, 10);
  b.b(0, 0.0, -0.5, 0.03, 0.058, 0.02, GUN).tube(0, 0.018, -0.615, 0.018, 0.03, GUN2, 10);
  b.b(0, 0.036, -0.36, 0.008, 0.007, 0.5, GUN2);
  b.b(0, 0.0465, -0.6, 0.009, 0.015, 0.009, ORANGE).b(-0.012, 0.045, 0.1, 0.005, 0.014, 0.008, GUN2).b(0.012, 0.045, 0.1, 0.005, 0.014, 0.008, GUN2);
  b.b(0, -0.05, 0.075, 0.012, 0.005, 0.075, GUN).b(0, -0.042, 0.04, 0.012, 0.02, 0.005, GUN).b(0, -0.04, 0.078, 0.007, 0.022, 0.008, DARK, 0.3);
  // 목제 손잡이·개머리판
  b.b(0, -0.05, 0.17, 0.036, 0.055, 0.12, W, 0.5).b(0, -0.07, 0.27, 0.038, 0.085, 0.13, W, 0.12).b(0, -0.078, 0.345, 0.04, 0.118, 0.03, W2, 0.05).b(0, -0.08, 0.366, 0.042, 0.122, 0.014, DARK, 0.05);
  // 옆면 예비탄 (왼쪽), 배출구 (오른쪽)
  for (let i = 0; i < 5; i++) b.b(-0.033, 0.002, -0.05 + i * 0.03, 0.018, 0.045, 0.019, 0xc23a26).b(-0.033, -0.022, -0.05 + i * 0.03, 0.019, 0.012, 0.02, 0xe0b04a);
  b.b(0.0262, 0.008, -0.01, 0.002, 0.03, 0.085, DARK);
  mesh(b, root);
  // 재장전 때 손에 드는 산탄
  const mag = mesh(gb().b(0, 0, 0, 0.02, 0.02, 0.045, 0xc23a26).b(0, 0, 0.028, 0.021, 0.021, 0.014, 0xe0b04a), root);
  mag.position.set(0, -0.045, -0.03);
  const bolt = new THREE.Group();
  const fore = gb().b(0, -0.018, 0, 0.05, 0.048, 0.15, W);
  for (let i = 0; i < 6; i++) fore.b(0, -0.018, -0.06 + i * 0.024, 0.054, 0.052, 0.009, W2);
  mesh(fore, bolt);
  bolt.position.set(0, 0, -0.33);
  root.add(bolt);
  const left = arm(false, 1.1, -0.5);
  left.position.set(-0.004, -0.05, -0.33);
  const r = arm(true, 0.7, 0.42);
  r.position.set(0.004, -0.058, 0.15);
  root.add(left);
  weld(root, r);
  return { root, mag, bolt, left, muzzle: new THREE.Vector3(0, 0.018, -0.64), sight: new THREE.Vector3(0, 0.0535, 0), hip: new THREE.Vector3(0.15, -0.15, -0.44), adsZ: -0.34, kick: 0.085 };
}

/** VP-9: 짧은 총열, 앞쪽 탄창, 접이식 골조 개머리판. 가늠자 구멍 속에 가늠쇠가 정확히 겹친다. */
export function smg(): Rig {
  const root = new THREE.Group();
  const P = 0x3d5a66;
  const P2 = 0x2e4650;
  const b = gb();
  // 총몸, 덮개, 통풍구
  b.b(0, 0.006, -0.01, 0.05, 0.062, 0.3, P).b(0, -0.034, 0.02, 0.044, 0.024, 0.22, P2).b(0, 0.04, -0.01, 0.034, 0.01, 0.29, GUN2);
  for (let i = 0; i < 9; i++) b.b(0, 0.0465, -0.13 + i * 0.026, 0.028, 0.005, 0.011, DARK);
  b.b(0, 0.0, -0.215, 0.044, 0.05, 0.12, P2);
  for (let i = 0; i < 4; i++) for (const s of [-1, 1]) b.b(s * 0.0225, 0.004, -0.255 + i * 0.027, 0.003, 0.026, 0.012, DARK, 0.35);
  // 총열과 소음기형 소염기
  b.tube(0, 0.006, -0.3, 0.0105, 0.07, DARK, 8).tube(0, 0.006, -0.345, 0.0175, 0.06, GUN, 8);
  for (const s of [-1, 1]) b.b(s * 0.0175, 0.006, -0.35, 0.004, 0.008, 0.03, DARK);
  // 전방 손잡이
  b.b(0, -0.052, -0.215, 0.026, 0.055, 0.032, DARK, 0.2);
  // 가늠쇠: 기둥 + 보호 귀
  b.b(0, 0.052, -0.245, 0.024, 0.018, 0.018, GUN).b(0, 0.0735, -0.245, 0.0032, 0.0285, 0.004, 0xfff0d0);
  for (const s of [-1, 1]) b.b(s * 0.0135, 0.076, -0.245, 0.0035, 0.034, 0.014, GUN);
  // 가늠자: 속이 빈 고리
  b.b(0, 0.055, 0.105, 0.026, 0.014, 0.018, GUN);
  for (let i = 0; i < 10; i++) {
    const t = (i / 10) * Math.PI * 2;
    b.b(Math.sin(t) * 0.0165, 0.088 + Math.cos(t) * 0.0165, 0.105, 0.0112, 0.0042, 0.01, GUN2, 0, 0, -t);
  }
  // 탄창 삽입구, 방아쇠울, 권총 손잡이
  b.b(0, -0.055, -0.075, 0.036, 0.05, 0.056, P2).b(0, -0.079, 0.035, 0.011, 0.005, 0.066, GUN).b(0, -0.066, 0.004, 0.011, 0.026, 0.005, GUN).b(0, -0.063, 0.038, 0.007, 0.022, 0.008, ORANGE, 0.3);
  b.b(0, -0.096, 0.088, 0.033, 0.1, 0.043, DARK, -0.3).b(0, -0.096, 0.09, 0.036, 0.06, 0.028, GUN2, -0.3);
  // 배출구, 조정간
  b.b(0.0256, 0.012, 0.01, 0.002, 0.024, 0.06, DARK).b(0.027, -0.026, 0.07, 0.004, 0.008, 0.02, ORANGE).b(-0.027, -0.026, 0.07, 0.004, 0.008, 0.02, 0xd8d8d8);
  // 접이식 골조 개머리판: 경첩 + 두 줄 지지대 + 어깨받이
  b.b(0, 0.0, 0.15, 0.044, 0.05, 0.022, GUN).b(0.02, -0.004, 0.166, 0.01, 0.056, 0.014, ORANGE);
  for (const y of [0.014, -0.028]) b.b(0, y, 0.225, 0.011, 0.011, 0.14, GUN2);
  b.b(0, -0.01, 0.298, 0.028, 0.104, 0.014, DARK).b(0, -0.007, 0.245, 0.009, 0.034, 0.009, GUN2);
  mesh(b, root);
  // 긴 막대 탄창 + 잔탄 창
  const m = gb().b(0, -0.05, 0, 0.026, 0.13, 0.04, DARK, 0.08).b(0, -0.122, -0.006, 0.031, 0.012, 0.047, ORANGE, 0.08);
  for (let i = 0; i < 4; i++) for (const s of [-1, 1]) m.b(s * 0.0132, -0.03 - i * 0.02, -0.001, 0.002, 0.008, 0.014, 0xe0b04a, 0.08);
  const mag = mesh(m, root);
  mag.position.set(0, -0.06, -0.075);
  const bolt = mesh(gb().b(-0.032, 0.022, 0, 0.02, 0.009, 0.012, 0xa3a7ae).b(-0.043, 0.022, 0, 0.009, 0.015, 0.018, 0xa3a7ae), root);
  bolt.position.set(0, 0, -0.1);
  const left = arm(false, 1.1, -0.55);
  left.position.set(-0.004, -0.062, -0.205);
  const r = arm(true, 0.75, 0.42);
  r.position.set(0.004, -0.092, 0.084);
  root.add(left);
  weld(root, r);
  return { root, mag, bolt, left, muzzle: new THREE.Vector3(0, 0.006, -0.39), sight: new THREE.Vector3(0, 0.088, 0), hip: new THREE.Vector3(0.145, -0.16, -0.4), adsZ: -0.3, kick: 0.017 };
}

/** 두 손으로 하는 일의 도구: 폭약 가방과 선과 등, 시한 교란기, 해킹 단말과 케이블, 기계 장치의 덮개·레버·신관, 지도 */
function kit() {
  const root = new THREE.Group();
  const b = gb();
  b.b(0, 0, 0, 0.32, 0.08, 0.2, 0x5d6b4a).b(0, 0.043, 0, 0.3, 0.01, 0.18, 0x4d5a3d);
  for (const s of [-0.1, 0, 0.1]) b.b(s, 0.055, -0.035, 0.085, 0.03, 0.09, 0xc9a878).b(s, 0.071, -0.035, 0.089, 0.004, 0.018, DARK);
  b.b(0, 0.055, 0.055, 0.13, 0.035, 0.06, GUN2).b(0, 0.0735, 0.05, 0.07, 0.003, 0.028, 0x16301f);
  for (const s of [-1, 1]) b.b(s * 0.13, 0.03, 0.1, 0.025, 0.09, 0.012, TAN2);
  const bag = mesh(b, root);
  // 무력화할 때 앞에 놓인 열린 배전함. 단추 셋과 손잡이가 보인다
  const box = mesh(gb().b(0, 0, 0, 0.27, 0.06, 0.2, GUN).b(0, 0.032, 0, 0.24, 0.012, 0.17, DARK).b(-0.08, 0.045, -0.04, 0.05, 0.02, 0.05, ORANGE).b(0, 0.045, -0.04, 0.05, 0.02, 0.05, 0xd8d8d8).b(0.08, 0.045, -0.04, 0.05, 0.02, 0.05, ORANGE).b(0, 0.055, 0.055, 0.13, 0.03, 0.05, GUN2), root);
  box.position.set(0, 0.05, 0.01);
  box.rotation.set(1.05, 0, 0);
  box.scale.setScalar(0.85);
  const wires = [0xd0382a, 0xe0b04a, 0x3f7fd0].map((c, i) => mesh(gb().limb((i - 1) * 0.09, 0.075, -0.05, (i - 1) * 0.05, 0.098, 0, 0.0045, 0.0045, c, 6).limb((i - 1) * 0.05, 0.098, 0, (i - 1) * 0.035, 0.076, 0.05, 0.0045, 0.0045, c, 6), root));
  const led = new THREE.Mesh(new THREE.SphereGeometry(0.0085, 10, 8), new THREE.MeshBasicMaterial({ color: 0xff3a22, toneMapped: false }));
  led.position.set(0.05, 0.08, 0.07);
  // 지도: 접힌 종이와 덮개, 금빛 선 몇 줄
  const paper = mesh(gb().b(0, 0, 0, 0.3, 0.006, 0.2, 0xd9cfa8).b(0, 0.006, 0.03, 0.24, 0.002, 0.018, 0x6b5a44).b(0, 0.006, -0.03, 0.17, 0.002, 0.014, 0x6b5a44).b(0.03, 0.006, 0.055, 0.02, 0.002, 0.075, 0x6b5a44).b(0, -0.006, 0.1, 0.305, 0.004, 0.02, 0x39424a), root);
  paper.position.set(0, 0.05, -0.02);
  const [left, right] = [arm(false, 0.5, -0.42), arm(true, 0.5, 0.42)];
  // 니퍼: 오른손에 쥔 절단 공구. 손의 앞쪽으로 날과 붉은 손잡이가 빠진다
  const cutter = mesh(gb().limb(0, 0.004, -0.02, 0.006, 0.03, -0.085, 0.006, 0.004, 0x9aa2ab, 6).limb(0, -0.004, -0.02, 0.002, -0.03, -0.085, 0.006, 0.004, 0x9aa2ab, 6).b(-0.005, 0.03, 0.035, 0.012, 0.03, 0.095, 0xd0602a).b(0.012, -0.03, 0.035, 0.012, 0.03, 0.095, 0xd0602a), right);
  cutter.position.set(0, 0, -0.03);
  cutter.rotation.set(0.2, 0.15, 0);
  // 대공 진지의 조작함에 붙은 것들: 뒤로 젖히는 덮개, 돌리는 레버, 뽑아내는 신관
  const lid = mesh(gb().b(0, 0.008, 0.1, 0.28, 0.014, 0.21, GUN2).b(0, 0.02, 0.185, 0.07, 0.014, 0.014, 0xc8ccd0), box);
  lid.position.set(0, 0.07, -0.1);
  const lever = mesh(gb().limb(0, 0, 0, 0, 0.085, 0, 0.007, 0.006, 0x9aa2ab, 6).ball(0, 0.092, 0, 0.016, 0xd0382a, 8), box);
  lever.position.set(0.085, 0.05, 0.03);
  const fuze = mesh(gb().cyl({ x: 0, y: 0, z: 0, r0: 0.014, r1: 0.014, h: 0.06, c: 0xb8860b, seg: 10 }).cyl({ x: 0, y: 0.036, z: 0, r0: 0.019, r1: 0.019, h: 0.012, c: 0xd0382a, seg: 10 }), box);
  // 시한 교란기: 안테나 둘이 선 상자, 돌리는 다이얼, 켜지는 눈금 네 칸
  const jam = mesh(gb().b(0, 0, 0, 0.23, 0.08, 0.16, 0x39424a).b(0, 0.043, -0.02, 0.17, 0.008, 0.07, 0x10161a).limb(-0.09, 0.04, -0.06, -0.12, 0.2, -0.09, 0.005, 0.003, DARK, 6).limb(0.09, 0.04, -0.06, 0.12, 0.2, -0.09, 0.005, 0.003, DARK, 6).b(-0.06, 0.045, 0.05, 0.05, 0.012, 0.03, ORANGE), root);
  const dial = mesh(gb().cyl({ x: 0, y: 0, z: 0, r0: 0.024, r1: 0.021, h: 0.026, c: 0xc8ccd0, seg: 14 }).b(0, 0.015, -0.012, 0.005, 0.005, 0.02, 0xd0382a), jam);
  dial.position.set(0.06, 0.053, 0.048);
  const glowBar = (c: number, w: number, d: number): THREE.Mesh => new THREE.Mesh(new THREE.BoxGeometry(w, 0.002, d).translate(w / 2, 0, 0), new THREE.MeshBasicMaterial({ color: c, toneMapped: false }));
  const ticks = [0, 1, 2, 3].map((i) => {
    const m = glowBar(0xff5a2a, 0.03, 0.045);
    m.position.set(-0.075 + i * 0.039, 0.049, -0.02);
    jam.add(m);
    return m;
  });
  // 해킹 단말: 글줄이 차오르는 화면, 장비의 포트까지 늘어나는 케이블
  const pad = mesh(gb().b(0, 0, 0, 0.27, 0.014, 0.19, 0x23292e).b(0, 0.008, -0.004, 0.245, 0.003, 0.155, 0x07120d).b(0, 0.009, 0.084, 0.05, 0.003, 0.008, 0x5b636c), root);
  const rows = [0.17, 0.11, 0.2, 0.14, 0.19, 0.08].map((w, i) => {
    const m = glowBar(0x46e07c, w, 0.009);
    m.position.set(-0.112, 0.011, -0.068 + i * 0.023);
    pad.add(m);
    return m;
  });
  const port = mesh(gb().b(0, 0, 0, 0.2, 0.15, 0.03, 0x565f45).b(0, 0, 0.017, 0.16, 0.11, 0.006, 0x23282b).b(0.03, 0.01, 0.022, 0.03, 0.02, 0.008, 0x9aa2ab).b(-0.03, 0.01, 0.022, 0.03, 0.02, 0.008, 0x9aa2ab).b(0, -0.03, 0.022, 0.1, 0.012, 0.006, ORANGE), root);
  port.position.set(0.05, 0.1, -0.3);
  const cable = mesh(gb().limb(0, 0, 0, 0.03, -0.03, -0.1, 0.005, 0.005, 0x15181a, 6).limb(0.03, -0.03, -0.1, -0.03, 0.05, -0.2, 0.005, 0.005, 0x15181a, 6).b(-0.03, 0.053, -0.21, 0.026, 0.016, 0.036, 0xc8ccd0), root);
  cable.position.set(0.115, 0.06, -0.06);
  root.add(led, left, right);
  return { root, bag, box, wires, led, paper, cutter, lid, lever, fuze, jam, dial, ticks, pad, rows, port, cable, left, right };
}

const tmp = new THREE.Vector3();

/** 1인칭 무기: 별도 씬·카메라로 그려 벽에 박히지 않고, 조명 방향은 월드와 일치한다. */
export class ViewModel {
  readonly scene = new THREE.Scene();
  readonly camera = new THREE.PerspectiveCamera(56, 1, 0.01, 10);
  private readonly rigs: Record<WeaponId, Rig> = { rifle: rifle(), dmr: dmr(), shotgun: shotgun(), smg: smg() };
  private readonly rest = Object.fromEntries(Object.entries(this.rigs).map(([k, r]) => [k, { mag: r.mag.position.clone(), left: r.left.position.clone(), bolt: r.bolt.position.z }])) as Record<WeaponId, Rest>;
  private readonly pivot = new THREE.Group();
  private readonly flash = new THREE.Sprite(new THREE.SpriteMaterial({ map: starFlash(), blending: THREE.AdditiveBlending, depthWrite: false, transparent: true, toneMapped: false }));
  private readonly light = new THREE.PointLight(0xffb060, 0, 3, 1.5);
  private kickZ = 0;
  private kickR = 0;
  private flashT = 0;
  private pump = 0;
  private sway = new THREE.Vector2();
  private bobT = 0;
  private run = 0;
  private land = 0;
  private slide = 0;
  private toss = 0;
  private lift = 0;

  /** 총 대신 드는 로켓 발사기. 규칙이 채우고, 없으면 총을 든다. */
  launcher: { loaded: boolean; /** 재장전이 된 정도 0..1 */ reload: number } | null = null;
  private readonly tube = tube();
  /** 총 대신 쥔 소이탄 병. 붙이는 동안의 진행 0..1, 빈손이면 -1, 없으면 총을 든다. */
  flask: number | null = null;
  private readonly bottle = bottle();
  /** 총을 내려놓고 두 손으로 하는 일의 몸짓: 폭탄 설치, 시설 무력화, 지도 확보. 없으면 총을 든다. */
  plant: { motion: PlantMotion } | null = null;
  private readonly kit = kit();

  private readonly sun = new THREE.DirectionalLight();
  private readonly hemi = new THREE.HemisphereLight();
  private readonly ambient = new THREE.AmbientLight();
  /** 총구에 끼우는 소음기와, 가늠쇠 자리에 얹는 조준경 */
  private readonly can = new THREE.Mesh(gb().tube(0, 0, -0.075, 0.0185, 0.15, DARK, 12).tube(0, 0, -0.152, 0.0125, 0.006, GUN2, 12).build(), mat);
  private readonly optic = new THREE.Mesh(
    gb().tube(0, 0, -0.03, 0.019, 0.15, DARK, 12).tube(0, 0, -0.115, 0.0265, 0.045, GUN, 12, 0.019).tube(0, 0, 0.055, 0.024, 0.035, GUN, 12).b(0, 0.022, -0.03, 0.014, 0.012, 0.02, GUN2).b(0.022, 0, -0.03, 0.012, 0.014, 0.02, GUN2).b(0, -0.024, -0.03, 0.02, 0.022, 0.06, DARK).build(),
    mat,
  );

  constructor() {
    // 하늘색은 화면 기준 값이라 그대로 빛으로 쓰면 너무 밝다
    this.scene.environmentIntensity = 0.45;
    this.scene.add(this.sun, this.sun.target, this.hemi, this.ambient);
    this.scene.add(this.camera);
    this.camera.add(this.pivot);
    for (const r of Object.values(this.rigs)) {
      r.root.visible = false;
      this.pivot.add(r.root);
    }
    this.tube.root.visible = false;
    this.bottle.root.visible = false;
    this.kit.root.visible = false;
    this.pivot.add(this.tube.root, this.bottle.root, this.kit.root);
    this.flash.visible = false;
    this.pivot.add(this.flash, this.light);
  }

  /** 1인칭 무기는 밝기를 조금 띄운 같은 빛으로 비춘다. 어두운 밤에도 총이 읽혀야 한다. */
  setEnvironment(e: Environment): void {
    this.sun.position.copy(SUN);
    const pale = (c: THREE.Color, hex: number): THREE.Color => c.setHex(hex).lerp(WHITE, 0.18);
    pale(this.sun.color, e.sun.color);
    this.sun.intensity = e.sun.power * 0.72;
    pale(this.hemi.color, e.sky.top);
    pale(this.hemi.groundColor, e.sky.ground);
    this.hemi.intensity = e.sky.power * 1.1;
    pale(this.ambient.color, e.ambient.color);
    this.ambient.intensity = e.ambient.power * 1.4;
  }

  fired(id: WeaponId): void {
    this.kickZ = Math.min(0.12, this.kickZ + this.rigs[id].kick);
    this.kickR = Math.min(0.32, this.kickR + this.rigs[id].kick * 1.5);
    this.flashT = 0.045;
    this.flash.material.rotation = Math.random() * 6.28;
    this.pump = 1;
  }
  /** 로켓이 나가며 어깨가 밀린다 */
  blasted(): void {
    this.kickZ = 0.16;
    this.kickR = 0.2;
    this.flashT = 0.07;
    this.flash.material.rotation = Math.random() * 6.28;
  }
  landed(speed: number): void {
    this.land = Math.min(0.09, speed * 0.009);
  }
  threw(): void {
    this.toss = 1;
  }

  /** 총구의 월드 좌표 근사 (예광탄·탄피 시작점) */
  muzzleWorld(cam: THREE.PerspectiveCamera, ads: number, id: WeaponId, out: THREE.Vector3): THREE.Vector3 {
    const h = this.rigs[id].hip;
    return out.set(lerp(h.x * 1.6, 0, ads), lerp(h.y * 1.3, -0.07, ads), -1.05).applyQuaternion(cam.quaternion).add(cam.position);
  }

  update(sim: Sim, dt: number, cam: THREE.PerspectiveCamera, look: { x: number; y: number }, sprint: boolean): void {
    const pl = sim.player;
    const g = pl.loadout;
    const id = g.def.id;
    const rig = this.rigs[id];
    const rest = this.rest[id];
    for (const [k, r] of Object.entries(this.rigs)) r.root.visible = k === id;
    this.pivot.visible = pl.alive && !scoped(pl);
    const { fitted } = g.slot;
    this.can.visible = fitted === 'suppressor';
    if (this.can.visible) {
      rig.root.add(this.can);
      this.can.position.copy(rig.muzzle);
    }
    // 지정사수총에는 이미 조준경이 있어 더 얹지 않는다
    this.optic.visible = fitted === 'scope' && id !== 'dmr';
    if (this.optic.visible) {
      rig.root.add(this.optic);
      this.optic.position.set(rig.sight.x, rig.sight.y + 0.004, 0);
    }
    rig.mag.scale.y = fitted === 'extended' ? 1.4 : 1;

    const ads = smooth(0, 1, pl.ads);
    const speed = Math.hypot(pl.vx, pl.vz);
    const move = pl.grounded ? clamp(speed / 5, 0, 1.4) : 0;
    this.run += ((sprint && speed > 5.5 && pl.slideT <= 0 && g.reloadT <= 0 ? 1 : 0) - this.run) * damp(9, dt);
    this.slide += ((pl.slideT > 0 ? 1 : 0) - this.slide) * damp(12, dt);
    this.bobT += dt * (3 + speed * 1.45);
    this.sway.x += (clamp(look.x * 0.9, -0.06, 0.06) - this.sway.x) * damp(9, dt);
    this.sway.y += (clamp(look.y * 0.9, -0.05, 0.05) - this.sway.y) * damp(9, dt);
    this.kickZ *= Math.exp(-dt * 13);
    this.kickR *= Math.exp(-dt * 11);
    this.land *= Math.exp(-dt * 7);
    this.toss = Math.max(0, this.toss - dt * 2.6);
    this.tube.root.visible = !!this.launcher;
    this.bottle.root.visible = this.flask !== null && this.flask >= 0;
    this.kit.root.visible = !!this.plant;
    if (this.plant) {
      rig.root.visible = false;
      // 손을 떼면 총을 다시 들어 올린다
      this.lift = 1;
      return this.lay(pl, this.plant, cam);
    }
    if (this.flask !== null) {
      rig.root.visible = false;
      return this.grip(pl, this.flask, move, dt, cam);
    }
    if (this.launcher) {
      rig.root.visible = false;
      return this.shoulder(pl, this.launcher, ads, move, dt, cam);
    }

    // 재장전: 총을 눕히고 → 탄창 분리 → 새 탄창 → 노리쇠
    const rt = g.reloadT > 0 ? 1 - g.reloadT / g.def.reload : 1;
    const tilt = g.reloadT > 0 ? smooth(0, 0.16, rt) * (1 - smooth(0.82, 1, rt)) : 0;
    const out = g.reloadT > 0 ? smooth(0.14, 0.34, rt) * (1 - smooth(0.42, 0.66, rt)) : 0;
    const rack = g.reloadT > 0 ? smooth(0.7, 0.78, rt) * (1 - smooth(0.8, 0.88, rt)) : 0;
    const swap = g.switchT > 0 ? Math.sin((g.switchT / g.def.swap) * Math.PI * 0.5) : 0;
    this.lift += (Math.max(swap, this.toss > 0.35 ? 1 : 0) - this.lift) * damp(22, dt);

    const free = 1 - ads * 0.93;
    const bx = Math.sin(this.bobT) * 0.011 * move * free * (1 + this.run * 1.7);
    const by = -Math.abs(Math.cos(this.bobT)) * 0.012 * move * free * (1 + this.run * 1.5);
    const idle = Math.sin(this.bobT * 0.5) * 0.0018 * free;

    const root = rig.root;
    root.position.set(
      lerp(rig.hip.x, -rig.sight.x, ads) + bx - this.sway.x * 0.45 * free - this.run * 0.045 - tilt * 0.03,
      lerp(rig.hip.y, -rig.sight.y, ads) + by + idle + this.sway.y * 0.4 * free - this.land - this.lift * 0.3 - this.run * 0.03 + tilt * 0.035 - this.slide * 0.01,
      lerp(rig.hip.z, rig.adsZ, ads) + this.kickZ * lerp(1, 0.55, ads) + this.run * 0.05,
    );
    root.rotation.set(
      this.kickR * lerp(1, 0.18, ads) + this.sway.y * 0.8 * free + tilt * 0.42 - this.lift * 0.9 - this.run * 0.22 + Math.cos(this.bobT) * 0.012 * move * free,
      lerp(0.045, 0, ads) + this.sway.x * 1.1 * free + this.run * 0.72 + Math.sin(this.bobT) * 0.05 * this.run,
      -tilt * 0.62 + this.slide * 0.34 * free + this.sway.x * 0.9 * free + this.run * 0.14,
    );

    this.pump = Math.max(0, this.pump - dt * (id === 'shotgun' ? 2.1 : 11));
    const cycle = id === 'shotgun' ? Math.sin(clamp((0.75 - this.pump) / 0.75, 0, 1) * Math.PI) * (this.pump > 0 ? 1 : 0) : this.pump;
    const pull = Math.max(cycle, rack);
    const isPump = id === 'shotgun';
    rig.bolt.position.z = rest.bolt + pull * (isPump ? 0.1 : 0.05);
    if (isPump) {
      // 산탄을 한 발씩 밀어 넣는 동작
      const load = g.reloadT > 0 && rt > 0.15 && rt < 0.72 ? (rt * 7) % 1 : 0;
      rig.mag.visible = load > 0;
      rig.mag.position.set(0, -0.12 + load * 0.085, -0.02 - load * 0.03);
      rig.left.position.set(-0.004 - (load ? 0.012 : 0), load ? -0.15 + load * 0.08 : -0.05, load ? -0.03 : -0.33 + pull * 0.1);
    } else {
      rig.mag.position.y = rest.mag.y - out * 0.34;
      rig.mag.rotation.x = out * 0.5;
      const { x: lx, y: ly, z: lz } = rest.left;
      const grab = g.reloadT > 0 ? smooth(0.05, 0.16, rt) * (1 - smooth(0.66, 0.76, rt)) : 0;
      rig.left.position.set(lerp(lx, -0.012, grab) + rack * 0.02, lerp(ly, rest.mag.y - 0.1 - out * 0.34, grab), lerp(lz, -0.05, grab) + rack * 0.18);
    }

    this.flashT -= dt;
    const on = this.flashT > 0;
    this.flash.visible = on && pl.ads < 0.98 && !this.can.visible;
    this.light.intensity = on ? (this.can.visible ? 0.5 : 2.4) : 0;
    if (on) {
      tmp.copy(rig.muzzle).applyEuler(root.rotation).add(root.position);
      this.flash.position.copy(tmp);
      this.light.position.copy(tmp).z += 0.1;
      this.flash.scale.setScalar((isPump ? 0.42 : id === 'smg' ? 0.21 : 0.28) * lerp(1, 0.6, ads));
    }
    this.camera.quaternion.copy(cam.quaternion);
  }

  /** 두 손으로 하는 일의 몸짓. 갈래마다 다르다: 폭탄은 무릎 꿇고 가방·선·등, 동력은 시한 교란기, 전자 장비는 단말 해킹, 기계 장치는 덮개·레버·신관, 지도는 집어 접는다 */
  private lay(pl: Sim['player'], { motion: { kind, phase, t, led } }: NonNullable<ViewModel['plant']>, cam: THREE.PerspectiveCamera): void {
    const { root, bag, box, wires, led: lamp, paper, cutter, lid, lever, fuze, jam, dial, ticks, pad, rows, port, cable, left, right } = this.kit;
    const order = WORK[kind].order;
    const at = order.indexOf(phase as (typeof order)[number]);
    this.pivot.visible = pl.alive;
    this.flash.visible = false;
    this.light.intensity = 0;
    bag.visible = kind === 'bomb';
    box.visible = kind === 'tamper';
    paper.visible = kind === 'take';
    cutter.visible = kind === 'tamper';
    jam.visible = kind === 'rig';
    pad.visible = port.visible = kind === 'hack';
    cable.visible = false;
    wires.forEach((w) => {
      w.visible = kind === 'bomb';
      w.position.y = kind === 'rig' ? 0.055 : 0;
    });
    lamp.visible = false;
    lamp.position.set(0.05, kind === 'rig' ? 0.13 : 0.08, 0.07);
    if (kind === 'bomb') {
      // 무릎을 꿇고 가방을 내려놓고, 선을 하나씩 잇고, 시계를 눌러 등을 확인한다
      const [up, down] = [at > 0 ? 1 : smooth(0, 1, t), at > 1 ? 1 : at === 1 ? smooth(0.1, 0.85, t) : 0];
      root.position.set(this.sway.x * -0.3, -0.62 + up * 0.44 - down * 0.05 + this.sway.y * 0.2, -0.5 - down * 0.1);
      root.rotation.set(0.62 + (1 - down) * 0.2, 0, Math.sin(t * Math.PI) * (at === 1 ? 0.06 : 0));
      // 가방을 내려놓을 때는 두 손이 옆을 쥐고, 이을 때는 오른손이 단자를 오가며, 끝에는 시계를 누른다
      const work = at === 2 ? 1 : 0;
      const press = at === 3 ? Math.sin(clamp(t * 1.8, 0, 1) * Math.PI) : 0;
      const wire = Math.min(2, Math.floor(t * 3));
      const reach = Math.sin(((t * 3) % 1) * Math.PI);
      left.position.set(-0.17 + work * 0.03, 0.03 + work * (0.03 + 0.012 * reach), 0.03 + work * 0.03);
      left.rotation.set(-0.25, 0.1 + work * 0.35, 0.3);
      right.position.set(lerp(lerp(0.17, 0.04 + (wire - 1) * 0.07, work), 0.06, press), 0.03 + work * (0.1 - reach * 0.035) + press * 0.09, lerp(0.03 + work * (0.05 - reach * 0.06), 0.1, press));
      right.rotation.set(-0.25 - work * 0.2, -0.1 - work * 0.25, -0.3 + work * 0.2);
      wires.forEach((w, i) => {
        const k = at > 2 ? 1 : at === 2 ? clamp(t * 3 - i, 0, 1) : 0;
        w.visible = k > 0.02;
        w.scale.set(1, k, 1);
      });
      lamp.material.color.setHex(at === 3 ? (led ? 0x5dff7a : 0x123018) : 0xff3a22);
      lamp.visible = at >= 2;
      this.light.intensity = at === 3 && led ? 0.5 : 0;
      this.light.position.set(0.05, -0.1, -0.5);
    } else if (kind === 'rig') {
      // 무릎을 꿇고 교란기를 동력함에 밀어 붙이고, 선 둘을 잇고, 다이얼을 돌려 시간을 맞춘 뒤 손을 빼며 물러난다
      const [up, down] = [at > 0 ? 1 : smooth(0, 1, t), at > 1 ? 1 : at === 1 ? smooth(0.1, 0.8, t) : 0];
      const back = at === 3 ? smooth(0.82, 1, t) : 0;
      root.position.set(this.sway.x * -0.3, -0.6 + up * 0.42 + this.sway.y * 0.2, -0.46 - down * 0.12);
      root.rotation.set(0.72 - down * 0.14, 0, at === 1 ? Math.sin(t * Math.PI * 3) * 0.025 : 0);
      jam.position.set(0, 0.07, -0.02 - back * 0.04);
      const work = at === 2 ? 1 : 0;
      const turn = at === 3 ? 1 : 0;
      const reach = Math.sin(((t * 2) % 1) * Math.PI);
      const spin = turn * Math.sin(t * Math.PI * 7) * 0.5;
      left.position.set(-0.17, 0.05, 0.03 + back * 0.16);
      left.rotation.set(-0.25, 0.12, 0.3);
      right.position.set(lerp(0.17, t < 0.5 ? -0.02 : 0.05, work) - turn * 0.085, 0.05 + work * (0.11 - reach * 0.03) + turn * 0.07, 0.03 + work * (0.05 - reach * 0.05) + turn * 0.07 + back * 0.16);
      right.rotation.set(-0.25 - work * 0.2, -0.12 - work * 0.2, -0.3 + spin);
      wires.forEach((w, i) => {
        const k = i > 1 ? 0 : at > 2 ? 1 : at === 2 ? clamp(t * 2 - i, 0, 1) : 0;
        w.visible = k > 0.02;
        w.scale.set(1, k, 1);
      });
      dial.rotation.y = -turn * t * 7;
      ticks.forEach((m, i) => (m.visible = at === 3 && t > i * 0.2));
      lamp.material.color.setHex(led ? 0xff5a2a : 0x3a1408);
      lamp.visible = at === 3;
      this.light.intensity = led ? 0.4 : 0;
      this.light.position.set(0, -0.1, -0.5);
    } else if (kind === 'hack') {
      // 서서 단말을 꺼내 들고, 오른손으로 케이블을 장비의 포트에 꽂고, 화면을 두드린 뒤 접속 등을 확인한다
      const up = at > 0 ? 1 : smooth(0, 1, t);
      const plug = at === 1 ? Math.sin(clamp(t * 1.15, 0, 1) * Math.PI) : 0;
      const tap = at === 2 ? Math.abs(Math.sin(t * Math.PI * 11)) : 0;
      const ok = at === 3 ? Math.sin(clamp(t * 2, 0, 1) * Math.PI) : 0;
      const code = at > 2 ? 1 : at === 2 ? t : 0;
      root.position.set(this.sway.x * -0.3, -0.56 + up * 0.4 + this.sway.y * 0.2, -0.5);
      root.rotation.set(0.95, 0, 0);
      pad.position.set(-0.03, 0.06, 0);
      left.position.set(-0.18, 0.04, 0.05);
      left.rotation.set(-0.25, 0.15, 0.45);
      const busy = at === 2 ? 1 : 0;
      right.position.set(0.17 - plug * 0.07 - busy * (0.13 + Math.sin(t * 23) * 0.05) - ok * 0.14, 0.05 + plug * 0.05 + busy * (0.06 - tap * 0.025) + ok * 0.04, 0.05 - plug * 0.22 + busy * (0.04 + Math.sin(t * 9) * 0.03) + ok * 0.05);
      right.rotation.set(-0.25 - busy * 0.15, -0.12 - plug * 0.1, -0.3 + busy * 0.15);
      // 꽂으러 가는 동안 선이 손을 따라 늘어난다
      const k = at > 1 ? 1 : at === 1 ? smooth(0.1, 0.5, t) : 0;
      cable.visible = k > 0.02;
      cable.scale.setScalar(Math.max(0.02, k));
      rows.forEach((m, i) => {
        const grow = clamp(code * rows.length - i, 0, 1);
        m.visible = at > 0 && (grow > 0.02 || i === 0);
        m.scale.x = Math.max(0.06, grow);
      });
      lamp.material.color.setHex(at === 3 ? (led ? 0x5dff7a : 0x123018) : 0xffb02a);
      lamp.visible = at >= 2;
      this.light.intensity = up * 0.35;
      this.light.position.set(-0.02, -0.05, -0.42);
    } else if (kind === 'tamper') {
      // 허리만 굽히고 선다: 왼손으로 덮개를 젖히고, 오른손으로 레버를 돌리고, 집게로 신관을 뽑고, 차단기를 눌러 내린다
      const open = at > 0 ? 1 : smooth(0.25, 1, t);
      const turn = at > 1 ? 1 : at === 1 ? smooth(0.15, 0.85, t) : 0;
      const tug = at > 2 ? 1 : at === 2 ? smooth(0.3, 0.95, t) : 0;
      const push = at === 3 ? Math.sin(clamp(t * 1.6, 0, 1) * Math.PI) : 0;
      const [on, pull] = [at === 1 ? 1 : 0, at === 2 ? 1 : 0];
      root.position.set(this.sway.x * -0.3, -0.58 + (at > 0 ? 1 : smooth(0, 0.5, t)) * 0.36 + this.sway.y * 0.2, -0.58);
      root.rotation.set(0.46, 0, on * Math.sin(t * Math.PI) * 0.05);
      box.position.set(0, 0.05, 0.01);
      lid.rotation.x = -open * 2;
      lever.rotation.z = lerp(0.75, -0.95, turn);
      fuze.position.set(-0.045, 0.06 + tug * 0.16, 0.03 + tug * 0.03);
      fuze.visible = at < 3;
      cutter.visible = at === 2;
      left.position.set(-0.19 + (1 - open) * 0.1, 0.05 + Math.sin(open * Math.PI) * 0.09, 0.06 - Math.sin(open * Math.PI) * 0.03);
      left.rotation.set(-0.25, 0.12 + (1 - open) * 0.2, 0.3);
      right.position.set(0.2 - on * lerp(0.17, 0.03, turn) - pull * (0.22 - tug * 0.04) - push * 0.13, 0.06 + on * (0.05 + Math.sin(turn * Math.PI) * 0.03) + pull * (0.05 + tug * 0.08) + push * 0.05, 0.07 + on * 0.06 + pull * (0.05 + tug * 0.06) + push * 0.05);
      right.rotation.set(-0.3, -0.15, -0.35 + on * lerp(0.5, -0.5, turn) - pull * 0.1);
      // 동력이 끊길 때까지 붉은 등이 켜져 있다
      lamp.material.color.setHex(0xff3a22);
      lamp.visible = at < 3 || t < 0.45;
    } else {
      // 지도를 집어 들어 펴고, 접어 품에 넣는다
      const up = at > 0 ? 1 : smooth(0, 1, t);
      const down = at > 2 ? 1 : at === 2 ? smooth(0.1, 0.85, t) : 0;
      root.position.set(this.sway.x * -0.3, -0.46 + up * 0.3 - down * 0.12 + this.sway.y * 0.2, -0.52 + down * 0.11);
      root.rotation.set(0.36 - down * 0.12, 0, Math.sin(t * Math.PI) * (at === 1 ? 0.05 : 0));
      const hold = at === 0 ? smooth(0.4, 1, t) : 1;
      const fold = at === 2 ? smooth(0, 1, t) : at > 2 ? 1 : 0;
      const stow = at === 3 ? smooth(0, 1, t) : 0;
      const lift = at === 1 ? smooth(0, 1, t) * 0.1 : at > 1 ? 0.1 : 0;
      left.position.set(-0.16 + hold * 0.08 + fold * 0.06 + stow * 0.05, 0.03 + lift - stow * 0.04, 0.03 - hold * 0.04 + stow * 0.1);
      right.position.set(0.16 - hold * 0.08 - fold * 0.06 - stow * 0.05, 0.03 + lift - stow * 0.04, 0.03 - hold * 0.04 + stow * 0.1);
      left.rotation.set(-0.25, 0.1 + fold * 0.3, 0.3);
      right.rotation.set(-0.25, -0.1 - fold * 0.3, -0.3);
      paper.position.set(0, 0.08 + lift - stow * 0.04, -hold * 0.03 + stow * 0.08);
      paper.rotation.set(0.1 - fold * 0.15, 0, 0);
      paper.scale.set(1 - fold * 0.55, 1, 1 - stow * 0.4);
    }
    this.camera.quaternion.copy(cam.quaternion);
  }
  /** 병을 쥔 자세. 던지면 내려가고, 붙이는 동안 앞으로 뻗는다. */
  private grip(pl: Sim['player'], k: number, move: number, dt: number, cam: THREE.PerspectiveCamera): void {
    const { root, wick } = this.bottle;
    this.lift += ((this.toss > 0.35 ? 1 : 0) - this.lift) * damp(22, dt);
    this.pivot.visible = pl.alive;
    const bob = Math.sin(this.bobT) * 0.011 * move;
    const out = smooth(0, 0.3, k);
    root.position.set(0.17 + bob - this.sway.x * 0.4 - out * 0.12, -0.17 - Math.abs(Math.cos(this.bobT)) * 0.011 * move + this.sway.y * 0.3 - this.land - this.lift * 0.34 + out * 0.05, -0.42 - out * 0.16);
    root.rotation.set(0.08 - out * 0.5, 0.1 + this.sway.x, -0.14 - this.run * 0.2 + out * 0.3);
    wick.scale.set(1, 1 + Math.sin(this.bobT * 5 + pl.x) * 0.18, 1);
    this.flash.visible = false;
    this.light.intensity = 0.9 + Math.sin(this.bobT * 7) * 0.15;
    this.light.position.set(0.17, 0.05, -0.4);
    this.camera.quaternion.copy(cam.quaternion);
  }
  /** 발사기를 멘 자세. 재장전하면 앞을 내려 새 로켓을 밀어 넣고, 조준경을 들여다보면 화면에서 치운다. */
  private shoulder(pl: Sim['player'], l: NonNullable<ViewModel['launcher']>, ads: number, move: number, dt: number, cam: THREE.PerspectiveCamera): void {
    const { root, round } = this.tube;
    const k = l.reload;
    const dip = k > 0 ? smooth(0, 0.18, k) * (1 - smooth(0.84, 1, k)) : 0;
    this.lift += ((this.toss > 0.35 ? 1 : 0) - this.lift) * damp(22, dt);
    this.pivot.visible = pl.alive && ads < 0.7;
    const bob = Math.sin(this.bobT) * 0.01 * move;
    root.position.set(0.235 + bob - this.sway.x * 0.4 - this.run * 0.03 - dip * 0.05, -0.175 - Math.abs(Math.cos(this.bobT)) * 0.01 * move + this.sway.y * 0.3 - this.land - this.lift * 0.32 - dip * 0.06 - ads * 0.2, -0.5 + this.kickZ);
    root.rotation.set(0.03 + this.kickR + this.sway.y * 0.7 - this.lift * 0.8 - this.run * 0.2 - dip * 0.5, 0.05 + this.sway.x + this.run * 0.4 + dip * 0.42, -this.run * 0.1 + dip * 0.25);
    round.visible = l.loaded || k > 0.32;
    round.position.z = -0.47 - (l.loaded ? 0 : (1 - smooth(0.34, 0.8, k)) * 0.3);
    this.flashT -= dt;
    const on = this.flashT > 0;
    this.flash.visible = on;
    this.light.intensity = on ? 3.4 : 0;
    if (on) {
      this.flash.position.set(0.17, -0.1, -1);
      this.light.position.set(0.17, -0.1, -0.8);
      this.flash.scale.setScalar(0.6);
    }
    this.camera.quaternion.copy(cam.quaternion);
  }
}
