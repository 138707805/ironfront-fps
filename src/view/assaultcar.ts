import * as THREE from 'three';
import { CABIN_PARTS, HEAD_PARTS, HULL_PARTS, LAMPS, MATE_PARTS, MATES, NECK, nodAt, RAMP_PARTS, type Part } from '../core/assaultcar';
import { CRAFT, CRAFTS } from '../core/landing';
import { AIR, HAZE_GLSL } from './atmosphere';
import { GeoBuilder } from './build';

const flat = new THREE.Matrix4();
/** 부품표를 지오메트리 하나로 굽는다. glow가 있는 부품은 색이 1을 넘어 셰이더가 빛나는 것으로 읽는다. */
export function partsGeo(parts: readonly Part[], ao = false, far = false): THREE.BufferGeometry {
  const b = new GeoBuilder(ao);
  for (const p of parts) {
    const gain = p.glow ?? 1;
    if (p.k === 'box') b.box({ ...p, glow: !!p.glow }, gain);
    else if (p.k === 'prism') {
      const shape = new THREE.Shape(p.pts.map(([x, y]) => new THREE.Vector2(x, y)));
      b.geo(new THREE.ExtrudeGeometry(shape, { depth: p.z1 - p.z0, bevelEnabled: false }), flat.makeTranslation(0, 0, p.z0), p.c, gain);
    } else {
      const seg = far ? 5 : (p.seg ?? 10);
      b.cyl({ x: p.x, y: p.y, z: p.z, r0: p.r, r1: p.r, h: p.len, c: p.c, seg, ...(p.axis === 'x' ? { rz: Math.PI / 2 } : p.axis === 'z' ? { rx: Math.PI / 2 } : {}) }, gain, !far);
    }
  }
  return b.build();
}
export const carGeo = (): THREE.BufferGeometry => partsGeo(HULL_PARTS, true);
export const carRampGeo = (): THREE.BufferGeometry => partsGeo(RAMP_PARTS);
/** 둘레의 물결에 뜬 차: 잔부품과 바퀴를 뺀 겉모양. 램프는 따로 그린다. */
export const farCarGeo = (): THREE.BufferGeometry => partsGeo(HULL_PARTS.filter((p) => !p.fine && p.tag !== 'wheel' && p.tag !== 'mast'), false, true);

export interface CabinLight {
  /** 붉은 실내등, 램프로 들어오는 빛, 해치의 빛 0..1 */
  red: number;
  door: number;
  hatch: number;
  /** 충격에 웅크리는 정도 */
  brace: number;
}

/** 실내의 빛은 전장의 해와 따로 논다: 실내등 셋의 붉은 빛, 램프 틈으로 새는 빛, 해치의 빛 */
function cabinMaterial(light: Record<'uRed' | 'uDoor' | 'uHatch', { value: number }>): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    vertexColors: true, uniforms: { ...light, uAir: AIR },
    vertexShader: /* glsl */ `
      varying vec3 vC, vL, vN, vP;
      void main() {
        vC = color;
        #ifdef USE_INSTANCING_COLOR
        vC *= instanceColor;
        #endif
        vec4 l = vec4(position, 1.0); vec3 n = normal;
        #ifdef USE_INSTANCING
        l = instanceMatrix * l; n = mat3(instanceMatrix) * n;
        #endif
        vL = l.xyz; vN = n;
        vec4 w = modelMatrix * l;
        vP = w.xyz;
        gl_Position = projectionMatrix * viewMatrix * w;
      }`,
    fragmentShader: /* glsl */ `
      ${HAZE_GLSL}
      varying vec3 vC, vL, vN, vP; uniform float uRed, uDoor, uHatch;
      void main() {
        vec3 n = normalize(vN);
        // 스스로 빛나는 부품: 색이 1을 넘는다
        float lit = step(1.02, max(vC.r, max(vC.g, vC.b)));
        vec3 red = vec3(0.0);
        ${LAMPS.map((x) => `{ vec3 d = vec3(${x.toFixed(2)}, 2.5, 0.0) - vL; float r = dot(d, d); red += vec3(1.0, 0.16, 0.08) * (0.5 + 0.5 * dot(n, d) / sqrt(r)) / (0.7 + r * 0.6); }`).join('\n        ')}
        vec3 door = vec3(6.4, 1.5, 0.0) - vL;
        float gap = length(door);
        vec3 day = AIR_WATER_SKY * 1.5 + vec3(0.1);
        vec3 in1 = day * uDoor * (0.25 + 0.75 * max(dot(n, door / gap), 0.0)) * (1.3 / (1.0 + gap * gap * 0.075));
        vec3 up = vec3(-1.7, 3.0, 0.1) - vL;
        float h = length(up);
        vec3 in2 = day * uHatch * (0.2 + 0.8 * max(dot(n, up / h), 0.0)) * (1.6 / (1.0 + h * h * 0.9));
        // 푸른 옷도 붉은 등 아래에서 윤곽이 서게, 붉은 빛은 색보다 밝기로 되쏜다
        vec3 c = mix(vC * (vec3(0.14, 0.12, 0.15) + in1 + in2) + (0.4 * vC.r + 0.6 * max(vC.g, vC.b)) * red * uRed * 10.0, vC * mix(0.25, 1.0, uRed), lit);
        vec3 ray = vP - cameraPosition;
        gl_FragColor = vec4(mix(c, hazeColor(normalize(ray)), hazeAmount(ray)), 1.0);
      }`,
  });
}

const m4 = new THREE.Matrix4();
const seat = new THREE.Matrix4();
const euler = new THREE.Euler(0, 0, 0, 'YXZ');
const quat = new THREE.Quaternion();
const pos = new THREE.Vector3();
const one = new THREE.Vector3(1, 1, 1);
/** 옷 색을 조금씩 달리한다 */
const TONES = [0xffffff, 0xdfe6ee, 0xf2ead9, 0xd6dccb].map((c) => new THREE.Color(c));

/** 상륙돌격차의 실내와 마주 앉은 분대원. 실내는 세 대에 똑같이 들어 있고, 앉은 사람은 플레이어의 차에만 있다. */
export class CabinView {
  readonly group = new THREE.Group();
  private readonly light = { uRed: { value: 0 }, uDoor: { value: 0 }, uHatch: { value: 0 } };
  private readonly cabins: THREE.Group[];
  private readonly rows = new THREE.Group();
  private readonly bodies: THREE.InstancedMesh;
  private readonly heads: THREE.InstancedMesh;

  constructor() {
    const mat = cabinMaterial(this.light);
    const geo = partsGeo(CABIN_PARTS);
    // 차체마다 자리가 다르므로 묶음 셋이 지오메트리와 재질을 나눠 쓴다
    this.cabins = CRAFTS.map(() => {
      const g = new THREE.Group();
      g.matrixAutoUpdate = false;
      g.add(new THREE.Mesh(geo, mat));
      this.group.add(g);
      return g;
    });
    const add = (g: THREE.BufferGeometry): THREE.InstancedMesh => {
      const i = new THREE.InstancedMesh(g, mat, MATES.length);
      i.frustumCulled = false;
      MATES.forEach((_, k) => i.setColorAt(k, TONES[k % TONES.length]!));
      this.rows.add(i);
      return i;
    };
    this.bodies = add(partsGeo(MATE_PARTS));
    this.heads = add(partsGeo(HEAD_PARTS));
    this.cabins[0]!.add(this.rows);
  }

  /** hulls: 차체의 월드 자세. light가 없으면 램프를 내린 채 비어 있는 모습이다. */
  update(hulls: readonly THREE.Matrix4[], time: number, light: CabinLight | null): void {
    const l = light ?? { red: 0.45, door: 1, hatch: 0.25, brace: 0 };
    this.light.uRed.value = l.red;
    this.light.uDoor.value = l.door;
    this.light.uHatch.value = l.hatch;
    this.cabins.forEach((c, i) => {
      c.matrix.copy(hulls[i]!);
      c.matrixWorldNeedsUpdate = true;
    });
    this.rows.visible = !!light;
    if (!light) return;
    MATES.forEach((m, i) => {
      const { pitch, yaw, lean } = nodAt(m, time, l.brace);
      // 등을 옆 철갑에 대고 통로를 본다. 몸은 차체의 흔들림을 따라 기운다.
      const face = m.side > 0 ? Math.PI : 0;
      seat.compose(pos.set(m.x, CRAFT.deck, m.side * 1.62), quat.setFromEuler(euler.set(l.brace * 0.12, face, lean)), one);
      this.bodies.setMatrixAt(i, seat);
      this.heads.setMatrixAt(i, m4.compose(pos.set(0, NECK.y, NECK.z), quat.setFromEuler(euler.set(pitch, yaw, 0)), one).premultiply(seat));
    });
    this.bodies.instanceMatrix.needsUpdate = this.heads.instanceMatrix.needsUpdate = true;
  }
}
