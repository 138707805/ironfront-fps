import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import type { Sim } from '../core/sim';
import type { Environment } from '../core/environment';
import { scoped, type WeaponId } from '../core/weapons';
import { clamp, damp, lerp, smooth } from '../core/math';
import { SUN } from './atmosphere';
import { GeoBuilder } from './build';
import { BEND_GLSL, DETAIL_GLSL, detailUniforms } from './detail';
import { canvasTexture, starFlash } from './textures';

const GUN = 0x2b2e34;
const GUN2 = 0x3b4048;
const DARK = 0x17181c;
const TAN = 0x8b7a5e;
const TAN2 = 0x6f6149;
export const GLOVE = 0x2e2820;
export const GLOVE2 = 0x3d362c;
export const SLEEVE = 0x3f4c5a;
export const SLEEVE2 = 0x313c48;
const ORANGE = 0xff8a2a;
export const STEEL = 0x8d9199;
/** 세로로 세운 막대의 회전 (bar의 +z 끝이 아래로 간다) */
export const V = Math.PI / 2;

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
  /** 클립을 위에서 눌러 넣는 총 */
  clip?: boolean;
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
// 거기에 손때 얼룩과 잔 흠집을 얹고, 둥글게 꺾이는 모서리는 칠이 벗겨져 밝게 닳은 것처럼 보이게 한다.
mat.onBeforeCompile = (s) => {
  detailUniforms(s.uniforms);
  s.vertexShader = s.vertexShader.replace('#include <common>', '#include <common>\nvarying vec3 vObj;').replace('#include <begin_vertex>', '#include <begin_vertex>\nvObj = position;');
  s.fragmentShader = s.fragmentShader
    .replace('#include <common>', `#include <common>\nvarying vec3 vObj;${DETAIL_GLSL}${BEND_GLSL}`)
    .replace('#include <color_fragment>', /* glsl */ `#include <color_fragment>
      float gHi = max(vColor.r, max(vColor.g, vColor.b));
      float gSteel = step(vColor.r * 0.98, vColor.b) * step(gHi - min(vColor.r, min(vColor.g, vColor.b)), gHi * 0.4);
      float gBlot = sNoise(vObj.zy * 34.0 + vObj.x * 51.0);
      float gGrit = sNoise(vObj.xy * 410.0 + vObj.z * 290.0);
      float gEdge = smoothstep(0.035, 0.14, length(fwidth(vNormal))) * (0.35 + gBlot * 0.65);
      diffuseColor.rgb *= 0.9 + (gBlot - 0.5) * mix(0.1, 0.3, gSteel) + (gGrit - 0.5) * 0.1;
      diffuseColor.rgb = mix(diffuseColor.rgb, mix(diffuseColor.rgb * 1.5 + 0.015, vec3(0.3, 0.31, 0.33), gSteel), gEdge * (0.2 + gSteel * 0.5));
      // 붉은 갈색은 나무, 옅은 살구색은 맨살, 나머지 무광은 천이다
      float gWood = step(vColor.g * 2.0, vColor.r) * step(vColor.b * 2.2, vColor.g);
      float gSkin = (1.0 - gWood) * step(0.2, vColor.r) * step(vColor.g * 1.5, vColor.r);
      float gCloth = (1.0 - gSteel) * (1.0 - gWood) * (1.0 - gSkin);
      float gGrain = sNoise(vec2(vObj.y * 150.0 + sNoise(vObj.zy * vec2(9.0, 30.0)) * 5.0 + vObj.x * 60.0, vObj.z * 7.0));
      diffuseColor.rgb *= 1.0 + gWood * ((gGrain - 0.5) * 0.75 + (gBlot - 0.5) * 0.3);
      diffuseColor.rgb = mix(diffuseColor.rgb, diffuseColor.rgb * vec3(1.06, 0.86, 0.8), gSkin * smoothstep(0.45, 0.8, sCloud(vObj.xy * 3.1 + vObj.z * 2.3)) * 0.7);
      float gWeave = sin(vObj.x * 1900.0 + vObj.y * 700.0) * sin(vObj.z * 1900.0) * (1.0 - smoothstep(0.0004, 0.0014, length(fwidth(vObj))));
      diffuseColor.rgb *= 1.0 + gCloth * gWeave * 0.13;
      float gH = gCloth * (sCloud(vObj.zy * 3.0 + vObj.x * 2.0) * 0.9 + gWeave * 0.03) + gWood * gGrain * 0.07 + gSkin * (gGrit * 0.05 + sCloud(vObj.zx * 7.0) * 0.12) + gSteel * gGrit * 0.02;`)
    .replace('#include <normal_fragment_maps>', '#include <normal_fragment_maps>\nnormal = sBend(normal, -vViewPosition, gH, 0.012);')
    .replace('#include <roughnessmap_fragment>', /* glsl */ `#include <roughnessmap_fragment>
      roughnessFactor = mix(0.86 - gWood * 0.34 - gSkin * 0.26, 0.42, gSteel) + (gBlot - 0.5) * mix(0.08, 0.3, gSteel) - gGrit * 0.06 - gEdge * gSteel * 0.12;`)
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
  b.ball(s * 0.028, 0, 0.008, 0.042, GLOVE, 16, 0.5, 0.95, 1.1);
  for (let i = 0; i < 4; i++) {
    const y = 0.029 - i * 0.0192;
    const c = i % 2 ? GLOVE : GLOVE2;
    // 가운뎃손가락이 가장 길고 새끼손가락이 가늘다. 마디마다 조금씩 가늘어진다.
    const [r, l] = [[0.0104, 0.94], [0.0108, 1.04], [0.0104, 1], [0.0092, 0.86]][i]!;
    b.limb(s * 0.036, y, -0.024, s * 0.016, y, -0.045 * l!, r! * 1.06, r!, c, 10);
    b.limb(s * 0.016, y, -0.045 * l!, s * -0.009, y - 0.001, -0.048 * l!, r!, r! * 0.94, c, 10, 2);
    b.limb(s * -0.009, y - 0.001, -0.048 * l!, s * -0.021, y - 0.002, -0.018, r! * 0.94, r! * 0.8, c, 10);
    b.ball(s * 0.038, y, -0.022, r! * 1.12, GLOVE2, 8);
  }
  b.limb(s * 0.034, 0.02, 0.034, s * 0.016, 0.043, 0.02, 0.0155, 0.0125, GLOVE2, 10).limb(s * 0.016, 0.043, 0.02, s * -0.013, 0.05, 0.002, 0.0125, 0.0102, GLOVE2, 10);
  b.ball(s * 0.044, 0.004, 0.006, 0.03, 0x4a463f, 10, 0.3, 0.75, 0.9);
  return b;
}

function rifle(): Rig {
  const root = new THREE.Group();
  const b = gb();
  // 몸통, 총몸 상·하부
  b.bar(0, 0.002, 0, 0.05, 0.058, 0.27, GUN, 0.016).bar(0, -0.043, 0.02, 0.044, 0.036, 0.2, GUN2, 0.008);
  // 탄창 삽입구, 장전 손잡이, 몸통 고정 핀
  b.bar(0, -0.058, -0.055, 0.04, 0.03, 0.07, GUN2, 0.006).bar(0, 0.021, 0.139, 0.058, 0.01, 0.016, GUN2, 0.003);
  for (const z of [-0.068, 0.108]) b.cyl({ x: -0.0222, y: -0.036, z, r0: 0.0042, r1: 0.0042, h: 0.003, c: STEEL, seg: 8, rz: V }, 1, true);
  // 위쪽 레일: 받침 + 잔 톱니
  b.b(0, 0.034, -0.06, 0.026, 0.01, 0.42, DARK);
  for (let i = 0; i < 40; i++) b.b(0, 0.043, -0.2655 + i * 0.0105, 0.03, 0.008, 0.0055, GUN);
  // 총열 덮개와 방열구
  b.bar(0, -0.002, -0.25, 0.048, 0.056, 0.25, TAN, 0.015).bar(0, -0.03, -0.25, 0.03, 0.012, 0.24, TAN2, 0.004);
  for (let i = 0; i < 5; i++) for (const s of [-1, 1]) b.b(s * 0.0236, 0.001, -0.34 + i * 0.044, 0.002, 0.012, 0.028, DARK);
  b.tube(0, 0.004, -0.46, 0.0095, 0.2, DARK, 12).tube(0, 0.004, -0.4, 0.014, 0.05, GUN2, 12);
  b.tube(0, 0.004, -0.575, 0.0165, 0.06, GUN2, 12, 0.0145);
  for (const s of [-1, 1]) b.b(s * 0.0155, 0.004, -0.578, 0.004, 0.009, 0.03, DARK);
  // 접어 둔 가늠쇠
  b.bar(0, 0.0525, -0.245, 0.016, 0.011, 0.04, DARK, 0.003);
  // 방아쇠울, 권총 손잡이
  b.b(0, -0.083, 0.03, 0.012, 0.005, 0.07, GUN).b(0, -0.07, -0.003, 0.012, 0.028, 0.005, GUN).b(0, -0.067, 0.032, 0.007, 0.024, 0.008, DARK, 0.3);
  b.bar(0, -0.1, 0.088, 0.034, 0.044, 0.1, DARK, 0.013, V - 0.35, 0, 1.08).bar(0, -0.1, 0.09, 0.037, 0.03, 0.06, GUN2, 0.012, V - 0.35);
  // 탄피 배출구, 조정간, 볼트 (오른쪽)
  b.b(0.0256, 0.008, 0.015, 0.002, 0.022, 0.07, DARK).b(0.0235, -0.03, 0.075, 0.004, 0.008, 0.02, STEEL).b(0.0235, -0.036, 0.03, 0.004, 0.014, 0.014, GUN);
  b.b(-0.0235, -0.03, 0.075, 0.004, 0.008, 0.02, STEEL);
  // 개머리판: 완충관, 뒤로 갈수록 굵어지는 몸통, 어깨받이, 볼받침
  b.tube(0, -0.004, 0.19, 0.016, 0.13, DARK, 12).bar(0, -0.02, 0.24, 0.034, 0.066, 0.1, TAN, 0.012, 0, 0, 1.2).bar(0, -0.03, 0.293, 0.04, 0.11, 0.018, DARK, 0.01).bar(0, 0.017, 0.23, 0.034, 0.016, 0.09, TAN2, 0.007);
  // 반사식 조준경: 마운트 + 속이 빈 틀
  b.bar(0, 0.055, 0.0, 0.036, 0.016, 0.06, DARK, 0.004).bar(0, 0.0895, -0.008, 0.05, 0.055, 0.036, GUN, 0.01, 0, 0.005);
  b.cyl({ x: 0.029, y: 0.072, z: 0, r0: 0.007, r1: 0.007, h: 0.009, c: GUN2, seg: 10, rz: V }, 1, true);
  mesh(b, root);
  const glass = new THREE.Mesh(new THREE.PlaneGeometry(0.041, 0.046), new THREE.MeshBasicMaterial({ color: 0xffa04a, transparent: true, opacity: 0.09, depthWrite: false }));
  glass.position.set(0, 0.0895, -0.008);
  const dot = new THREE.Mesh(new THREE.PlaneGeometry(0.0125, 0.0125), new THREE.MeshBasicMaterial({ map: reticle(), transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, toneMapped: false }));
  dot.position.set(0, 0.0895, -0.009);
  root.add(glass, dot);

  // 휜 탄창: 세 마디 + 바닥판
  const mag = mesh(gb().bar(0, -0.03, 0, 0.03, 0.055, 0.08, DARK, 0.007, V + 0.1).bar(0, -0.092, -0.011, 0.03, 0.055, 0.06, DARK, 0.007, V + 0.26).bar(0, -0.144, -0.029, 0.03, 0.055, 0.055, DARK, 0.007, V + 0.42).bar(0, -0.17, -0.04, 0.034, 0.06, 0.012, GUN2, 0.008, V + 0.42), root);
  mag.position.set(0, -0.05, -0.055);
  const bolt = mesh(gb().b(0.034, 0.014, 0, 0.018, 0.008, 0.012, STEEL).b(0.027, 0.012, 0.014, 0.004, 0.018, 0.05, STEEL), root);
  bolt.position.set(0, 0, -0.01);
  const left = arm(false, 1.15, -0.55);
  left.position.set(-0.004, -0.045, -0.25);
  const r = arm(true, 0.75, 0.42);
  r.position.set(0.004, -0.095, 0.085);
  root.add(left);
  weld(root, r);
  return { root, mag, bolt, left, muzzle: new THREE.Vector3(0, 0.004, -0.62), sight: new THREE.Vector3(0, 0.0895, 0), hip: new THREE.Vector3(0.15, -0.165, -0.43), adsZ: -0.255, kick: 0.028 };
}

/** 팔뚝+소매가 화면 아래로 빠지도록 기울인 손 */
export function arm(right: boolean, pitch: number, yaw: number): THREE.Mesh {
  const b = hand(right);
  const at = new THREE.Matrix4().makeRotationFromEuler(new THREE.Euler(pitch, yaw, 0, 'YXZ')).setPosition(right ? 0.03 : -0.03, -0.012, 0.03);
  const p = new THREE.Vector3();
  const q = new THREE.Vector3();
  // 팔 축(z)을 따라 z0에서 z1까지 이어지는 둥근 마디
  const part = (z0: number, z1: number, r0: number, r1: number, c: number, caps = 3): void => {
    p.set(0, 0, z0).applyMatrix4(at);
    q.set(0, 0, z1).applyMatrix4(at);
    b.limb(p.x, p.y, p.z, q.x, q.y, q.z, r0, r1, c, 12, caps);
  };
  part(0.015, 0.08, 0.031, 0.036, GLOVE2);
  // 소매: 팔꿈치 쪽으로 갈수록 주름이 깊게 잡힌다
  const g = new THREE.CylinderGeometry(1, 1, 1, 20, 22, true);
  const gp = g.getAttribute('position');
  for (let i = 0; i < gp.count; i++) {
    const t = gp.getY(i) + 0.5;
    const a = Math.atan2(gp.getZ(i), gp.getX(i));
    const fold = Math.sin(t * 34 + Math.sin(a * 2 + t * 7) * 1.7) * 0.0022 + Math.sin(t * 13 - a * 3) * 0.0016;
    const r = lerp(0.042, 0.057, t) + fold * (0.4 + t);
    gp.setXYZ(i, Math.cos(a) * r, 0.082 + t * 0.34, Math.sin(a) * r);
  }
  g.computeVertexNormals();
  b.geo(g, at.clone().multiply(new THREE.Matrix4().makeRotationX(Math.PI / 2)), SLEEVE, 1, true);
  // 소매는 끝단의 둥근 마구리가 막고, 완장은 끝을 막지 않는다 (막으면 구가 소매를 뚫고 나온다)
  part(0.075, 0.1, 0.046, 0.047, SLEEVE2, 1);
  part(0.17, 0.205, 0.0485, 0.05, 0x2f9dff, 0);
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

function dmr(): Rig {
  const root = new THREE.Group();
  const G = 0x59664a;
  const G2 = 0x465139;
  const b = gb();
  b.bar(0, 0, 0, 0.05, 0.056, 0.32, GUN, 0.015).bar(0, -0.04, 0.0, 0.044, 0.034, 0.36, G, 0.01);
  b.b(0, 0.032, -0.08, 0.024, 0.01, 0.5, DARK);
  for (let i = 0; i < 44; i++) b.b(0, 0.04, -0.3225 + i * 0.011, 0.028, 0.008, 0.0058, GUN);
  b.bar(0, -0.004, -0.29, 0.046, 0.05, 0.28, G, 0.015).bar(0, -0.03, -0.29, 0.032, 0.014, 0.27, G2, 0.005);
  for (let i = 0; i < 6; i++) for (const s of [-1, 1]) b.b(s * 0.0226, 0.0, -0.4 + i * 0.042, 0.002, 0.011, 0.028, DARK);
  // 긴 총열과 소염기
  b.tube(0, 0.002, -0.56, 0.0105, 0.3, DARK, 12).tube(0, 0.002, -0.45, 0.015, 0.06, GUN2, 12).tube(0, 0.002, -0.735, 0.019, 0.075, GUN2, 10, 0.0165);
  for (const z of [-0.718, -0.75]) b.b(0, 0.002, z, 0.042, 0.014, 0.01, DARK);
  // 접은 양각대
  for (const s of [-1, 1]) b.b(s * 0.016, -0.047, -0.33, 0.01, 0.012, 0.2, DARK, 0, s * 0.03);
  // 조준경: 본체·대물·접안·조절 노브
  b.tube(0, 0.092, -0.02, 0.0165, 0.22, DARK, 20).tube(0, 0.092, -0.15, 0.026, 0.075, DARK, 20, 0.02).tube(0, 0.092, 0.105, 0.022, 0.06, DARK, 20);
  b.tube(0, 0.092, -0.188, 0.0272, 0.012, GUN2, 20).b(0, 0.117, -0.02, 0.018, 0.018, 0.02, GUN2).b(0.024, 0.092, -0.02, 0.018, 0.018, 0.02, GUN2);
  // 조준경 고리와 받침
  for (const z of [-0.075, 0.045]) b.bar(0, 0.058, z, 0.026, 0.036, 0.022, GUN2, 0.004).bar(0, 0.092, z, 0.044, 0.044, 0.02, GUN2, 0.0215, 0, 0.0055);
  // 손잡이, 방아쇠, 개머리판(볼판 포함)
  b.b(0, -0.078, 0.05, 0.012, 0.005, 0.07, GUN).b(0, -0.065, 0.016, 0.012, 0.026, 0.005, GUN).b(0, -0.063, 0.05, 0.007, 0.022, 0.008, DARK, 0.3);
  b.bar(0, -0.098, 0.115, 0.034, 0.046, 0.105, G2, 0.013, V - 0.4, 0, 1.08);
  b.bar(0, -0.022, 0.24, 0.034, 0.058, 0.18, G, 0.012, 0, 0, 1.12).bar(0, 0.02, 0.235, 0.034, 0.024, 0.12, G2, 0.01).bar(0, -0.034, 0.335, 0.04, 0.12, 0.02, DARK, 0.01).bar(0, -0.064, 0.27, 0.028, 0.03, 0.1, G, 0.009);
  b.b(0.0256, 0.006, 0.05, 0.002, 0.022, 0.08, DARK).b(-0.0235, -0.03, 0.075, 0.004, 0.008, 0.02, STEEL);
  for (const z of [-0.1, 0.13]) b.cyl({ x: -0.0222, y: -0.04, z, r0: 0.0042, r1: 0.0042, h: 0.003, c: STEEL, seg: 8, rz: V }, 1, true);
  mesh(b, root);
  const lens = new THREE.Mesh(new THREE.CircleGeometry(0.0225, 16), new THREE.MeshBasicMaterial({ color: 0x6f8fd6, toneMapped: false }));
  lens.position.set(0, 0.092, -0.1945);
  lens.rotation.y = Math.PI;
  const eye = new THREE.Mesh(new THREE.CircleGeometry(0.019, 16), new THREE.MeshBasicMaterial({ color: 0x0d131c, toneMapped: false }));
  eye.position.set(0, 0.092, 0.1355);
  root.add(lens, eye);
  const mag = mesh(gb().bar(0, -0.035, 0, 0.032, 0.075, 0.085, DARK, 0.008, V).bar(0, -0.08, 0, 0.036, 0.08, 0.012, GUN2, 0.008, V), root);
  mag.position.set(0, -0.045, -0.06);
  const bolt = mesh(gb().cyl({ x: 0.04, y: 0.008, z: 0, r0: 0.0045, r1: 0.0045, h: 0.034, c: STEEL, seg: 8, rz: V }, 1, true).ball(0.06, 0.008, 0, 0.0095, STEEL, 8), root);
  bolt.position.set(0, 0, 0.05);
  const left = arm(false, 1.05, -0.5);
  left.position.set(-0.004, -0.05, -0.27);
  const r = arm(true, 0.75, 0.42);
  r.position.set(0.004, -0.094, 0.112);
  root.add(left);
  weld(root, r);
  return { root, mag, bolt, left, muzzle: new THREE.Vector3(0, 0.002, -0.79), sight: new THREE.Vector3(0, 0.092, 0), hip: new THREE.Vector3(0.155, -0.175, -0.46), adsZ: -0.2, kick: 0.06 };
}

function shotgun(): Rig {
  const root = new THREE.Group();
  const W = 0x74482a;
  const W2 = 0x59361f;
  const b = gb();
  b.bar(0, 0, 0.01, 0.05, 0.068, 0.24, GUN, 0.015).bar(0, 0.035, 0.01, 0.03, 0.008, 0.23, GUN2, 0.003);
  b.tube(0, 0.018, -0.36, 0.0145, 0.52, DARK, 12).tube(0, -0.018, -0.31, 0.0135, 0.4, GUN2, 12);
  b.bar(0, 0.0, -0.5, 0.032, 0.066, 0.02, GUN, 0.014).tube(0, 0.018, -0.615, 0.018, 0.03, GUN2, 12);
  b.b(0, 0.036, -0.36, 0.008, 0.007, 0.5, GUN2);
  b.b(0, 0.0465, -0.6, 0.009, 0.015, 0.009, ORANGE).b(-0.012, 0.045, 0.1, 0.005, 0.014, 0.008, GUN2).b(0.012, 0.045, 0.1, 0.005, 0.014, 0.008, GUN2);
  b.b(0, -0.05, 0.075, 0.012, 0.005, 0.075, GUN).b(0, -0.042, 0.04, 0.012, 0.02, 0.005, GUN).b(0, -0.04, 0.078, 0.007, 0.022, 0.008, DARK, 0.3);
  // 목제 손잡이·개머리판
  b.bar(0, -0.05, 0.17, 0.036, 0.055, 0.12, W, 0.017, 0.5).bar(0, -0.07, 0.27, 0.036, 0.08, 0.13, W, 0.016, 0.12, 0, 1.15).bar(0, -0.078, 0.345, 0.04, 0.118, 0.03, W2, 0.015, 0.05).bar(0, -0.08, 0.366, 0.042, 0.122, 0.014, DARK, 0.015, 0.05);
  // 옆면 예비탄 (왼쪽): 받침 + 세워 꽂은 탄, 배출구 (오른쪽)
  b.bar(-0.028, -0.004, 0.01, 0.008, 0.03, 0.15, DARK, 0.003);
  for (let i = 0; i < 5; i++) {
    const z = -0.05 + i * 0.03;
    b.cyl({ x: -0.034, y: 0.004, z, r0: 0.0098, r1: 0.0098, h: 0.042, c: 0x9c3324, seg: 8 }, 1, true).cyl({ x: -0.034, y: -0.022, z, r0: 0.0102, r1: 0.0102, h: 0.012, c: 0xc79a45, seg: 8 }, 1, true);
  }
  b.b(0.0256, 0.008, -0.01, 0.002, 0.03, 0.085, DARK);
  mesh(b, root);
  // 재장전 때 손에 드는 산탄
  const mag = mesh(gb().tube(0, 0, 0, 0.01, 0.045, 0x9c3324, 8).tube(0, 0, 0.028, 0.0105, 0.014, 0xc79a45, 8), root);
  mag.position.set(0, -0.045, -0.03);
  const bolt = new THREE.Group();
  const fore = gb().bar(0, -0.018, 0, 0.05, 0.048, 0.15, W, 0.019);
  for (let i = 0; i < 6; i++) fore.bar(0, -0.018, -0.06 + i * 0.024, 0.054, 0.052, 0.009, W2, 0.021);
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
function smg(): Rig {
  const root = new THREE.Group();
  const P = 0x435258;
  const P2 = 0x343f45;
  const b = gb();
  // 총몸, 덮개, 통풍구
  b.bar(0, 0.006, -0.01, 0.05, 0.062, 0.3, P, 0.013).bar(0, -0.034, 0.02, 0.042, 0.024, 0.22, P2, 0.007).bar(0, 0.04, -0.01, 0.032, 0.01, 0.29, GUN2, 0.003);
  for (let i = 0; i < 9; i++) b.b(0, 0.0465, -0.13 + i * 0.026, 0.028, 0.005, 0.011, DARK);
  b.bar(0, 0.0, -0.215, 0.044, 0.05, 0.12, P2, 0.013);
  for (let i = 0; i < 4; i++) for (const s of [-1, 1]) b.b(s * 0.0216, 0.002, -0.255 + i * 0.027, 0.002, 0.02, 0.011, DARK, 0.35);
  // 총열과 소음기형 소염기
  b.tube(0, 0.006, -0.3, 0.0105, 0.07, DARK, 12).tube(0, 0.006, -0.345, 0.0175, 0.06, GUN, 12, 0.0155);
  for (const s of [-1, 1]) b.b(s * 0.0165, 0.006, -0.35, 0.004, 0.008, 0.03, DARK);
  // 전방 손잡이
  b.bar(0, -0.052, -0.215, 0.026, 0.032, 0.055, DARK, 0.01, V + 0.2);
  // 가늠쇠: 기둥 + 보호 귀
  b.b(0, 0.052, -0.245, 0.024, 0.018, 0.018, GUN).b(0, 0.0735, -0.245, 0.0032, 0.0285, 0.004, 0xfff0d0);
  for (const s of [-1, 1]) b.b(s * 0.0135, 0.076, -0.245, 0.0035, 0.034, 0.014, GUN);
  // 가늠자: 속이 빈 고리
  b.b(0, 0.055, 0.105, 0.026, 0.014, 0.018, GUN);
  b.bar(0, 0.088, 0.105, 0.0372, 0.0372, 0.01, GUN2, 0.0185, 0, 0.0042);
  // 탄창 삽입구, 방아쇠울, 권총 손잡이
  b.bar(0, -0.055, -0.075, 0.036, 0.056, 0.05, P2, 0.008, V).b(0, -0.079, 0.035, 0.011, 0.005, 0.066, GUN).b(0, -0.066, 0.004, 0.011, 0.026, 0.005, GUN).b(0, -0.063, 0.038, 0.007, 0.022, 0.008, DARK, 0.3);
  b.bar(0, -0.096, 0.088, 0.033, 0.043, 0.1, DARK, 0.013, V - 0.3, 0, 1.08).bar(0, -0.096, 0.09, 0.036, 0.028, 0.06, GUN2, 0.011, V - 0.3);
  // 배출구, 조정간
  b.b(0.0256, 0.012, 0.01, 0.002, 0.024, 0.06, DARK).b(0.0225, -0.03, 0.07, 0.004, 0.008, 0.02, STEEL).b(-0.0225, -0.03, 0.07, 0.004, 0.008, 0.02, STEEL);
  // 접이식 골조 개머리판: 경첩 + 두 줄 지지대 + 어깨받이
  b.bar(0, 0.0, 0.15, 0.044, 0.05, 0.022, GUN, 0.01).b(0.02, -0.004, 0.166, 0.01, 0.056, 0.014, GUN2);
  for (const y of [0.014, -0.028]) b.tube(0, y, 0.225, 0.0058, 0.14, GUN2, 8);
  b.bar(0, -0.01, 0.298, 0.028, 0.104, 0.014, DARK, 0.009).b(0, -0.007, 0.245, 0.009, 0.034, 0.009, GUN2);
  mesh(b, root);
  // 긴 막대 탄창 + 잔탄 창
  const m = gb().bar(0, -0.05, 0, 0.026, 0.04, 0.13, DARK, 0.006, V + 0.08).bar(0, -0.122, -0.006, 0.03, 0.046, 0.012, GUN2, 0.006, V + 0.08);
  for (let i = 0; i < 4; i++) for (const s of [-1, 1]) m.b(s * 0.0132, -0.03 - i * 0.02, -0.001, 0.002, 0.008, 0.014, 0xe0b04a, 0.08);
  const mag = mesh(m, root);
  mag.position.set(0, -0.06, -0.075);
  const bolt = mesh(gb().cyl({ x: -0.034, y: 0.022, z: 0, r0: 0.0055, r1: 0.0055, h: 0.022, c: 0x5d6168, seg: 8, rz: V }, 1, true).ball(-0.046, 0.022, 0, 0.0085, 0x5d6168, 8), root);
  bolt.position.set(0, 0, -0.1);
  const left = arm(false, 1.1, -0.55);
  left.position.set(-0.004, -0.062, -0.205);
  const r = arm(true, 0.75, 0.42);
  r.position.set(0.004, -0.092, 0.084);
  root.add(left);
  weld(root, r);
  return { root, mag, bolt, left, muzzle: new THREE.Vector3(0, 0.006, -0.39), sight: new THREE.Vector3(0, 0.088, 0), hip: new THREE.Vector3(0.145, -0.16, -0.4), adsZ: -0.3, kick: 0.017 };
}

const tmp = new THREE.Vector3();

/** 1인칭 무기: 별도 씬·카메라로 그려 벽에 박히지 않고, 조명 방향은 월드와 일치한다. */
export class ViewModel {
  readonly scene = new THREE.Scene();
  readonly camera = new THREE.PerspectiveCamera(56, 1, 0.01, 10);
  private readonly rigs: Record<string, Rig>;
  private readonly rest: Record<string, Rest>;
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
  private jab = 0;
  private lift = 0;

  private readonly sun = new THREE.DirectionalLight();
  private readonly hemi = new THREE.HemisphereLight();
  private readonly ambient = new THREE.AmbientLight();
  /** 총구에 끼우는 소음기와, 가늠쇠 자리에 얹는 조준경 */
  private readonly can = new THREE.Mesh(gb().tube(0, 0, -0.075, 0.0185, 0.15, DARK, 12).tube(0, 0, -0.152, 0.0125, 0.006, GUN2, 12).build(), mat);
  private readonly optic = new THREE.Mesh(
    gb().tube(0, 0, -0.03, 0.019, 0.15, DARK, 12).tube(0, 0, -0.115, 0.0265, 0.045, GUN, 12, 0.019).tube(0, 0, 0.055, 0.024, 0.035, GUN, 12).b(0, 0.022, -0.03, 0.014, 0.012, 0.02, GUN2).b(0.022, 0, -0.03, 0.012, 0.014, 0.02, GUN2).b(0, -0.024, -0.03, 0.02, 0.022, 0.06, DARK).build(),
    mat,
  );

  /** make: 들 수 있는 총마다 모형을 만드는 함수 (기본은 도시 전장의 네 자루) */
  constructor(make: Partial<Record<WeaponId, () => Rig>> = { rifle, dmr, shotgun, smg }) {
    this.rigs = Object.fromEntries(Object.entries(make).map(([k, f]) => [k, f()]));
    this.rest = Object.fromEntries(Object.entries(this.rigs).map(([k, r]) => [k, { mag: r.mag.position.clone(), left: r.left.position.clone(), bolt: r.bolt.position.z }]));
    // 하늘색은 화면 기준 값이라 그대로 빛으로 쓰면 너무 밝다
    this.scene.environmentIntensity = 0.45;
    this.scene.add(this.sun, this.sun.target, this.hemi, this.ambient);
    this.scene.add(this.camera);
    this.camera.add(this.pivot);
    for (const r of Object.values(this.rigs)) {
      r.root.visible = false;
      this.pivot.add(r.root);
    }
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
    this.kickZ = Math.min(0.12, this.kickZ + this.rigs[id]!.kick);
    this.kickR = Math.min(0.32, this.kickR + this.rigs[id]!.kick * 1.5);
    this.flashT = 0.045;
    this.flash.material.rotation = Math.random() * 6.28;
    this.pump = 1;
  }
  landed(speed: number): void {
    this.land = Math.min(0.09, speed * 0.009);
  }
  threw(): void {
    this.toss = 1;
  }
  /** 총으로 후려치기 */
  struck(): void {
    this.jab = 1;
  }

  /** 총구의 월드 좌표 근사 (예광탄·탄피 시작점) */
  muzzleWorld(cam: THREE.PerspectiveCamera, ads: number, id: WeaponId, out: THREE.Vector3): THREE.Vector3 {
    const h = this.rigs[id]!.hip;
    return out.set(lerp(h.x * 1.6, 0, ads), lerp(h.y * 1.3, -0.07, ads), -1.05).applyQuaternion(cam.quaternion).add(cam.position);
  }

  update(sim: Sim, dt: number, cam: THREE.PerspectiveCamera, look: { x: number; y: number }, sprint: boolean): void {
    const pl = sim.player;
    const g = pl.loadout;
    const id = g.def.id;
    const rig = this.rigs[id]!;
    const rest = this.rest[id]!;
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
    this.jab = Math.max(0, this.jab - dt * 2.7);
    // 빠르게 내질렀다가 천천히 거둔다
    const jab = Math.sin(Math.PI * Math.pow(1 - this.jab, 0.5)) * (this.jab > 0 ? 1 : 0);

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
      lerp(rig.hip.x, -rig.sight.x, ads) - jab * 0.14 + bx - this.sway.x * 0.45 * free - this.run * 0.045 - tilt * 0.03,
      lerp(rig.hip.y, -rig.sight.y, ads) + by + idle + this.sway.y * 0.4 * free - this.land - this.lift * 0.3 - this.run * 0.03 + tilt * 0.035 - this.slide * 0.01,
      lerp(rig.hip.z, rig.adsZ, ads) + this.kickZ * lerp(1, 0.55, ads) + this.run * 0.05 - jab * 0.26,
    );
    root.rotation.set(
      this.kickR * lerp(1, 0.18, ads) + this.sway.y * 0.8 * free + tilt * 0.42 - this.lift * 0.9 - this.run * 0.22 + Math.cos(this.bobT) * 0.012 * move * free,
      lerp(0.045, 0, ads) + this.sway.x * 1.1 * free + this.run * 0.72 + Math.sin(this.bobT) * 0.05 * this.run + jab * 0.95,
      -tilt * 0.62 + this.slide * 0.34 * free + this.sway.x * 0.9 * free + this.run * 0.14 + jab * 0.5,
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
    } else if (rig.clip) {
      // 클립: 왼손이 위에서 여덟 발을 한꺼번에 눌러 넣는다. 그 밖에는 총 속에 있어 보이지 않는다.
      const press = g.reloadT > 0 ? smooth(0.2, 0.62, rt) : 0;
      const grab = g.reloadT > 0 ? smooth(0.06, 0.22, rt) * (1 - smooth(0.74, 0.9, rt)) : 0;
      rig.mag.visible = g.reloadT > 0 && rt > 0.12 && press < 0.98;
      rig.mag.position.y = rest.mag.y + (1 - press) * 0.13;
      rig.left.position.lerpVectors(rest.left, tmp.set(-0.03, rig.mag.position.y + 0.012, 0.0), grab);
      if (g.slot.mag === 0 || (g.reloadT > 0 && rt < 0.7)) rig.bolt.position.z = rest.bolt + 0.06;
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
}
