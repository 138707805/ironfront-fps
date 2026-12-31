import * as THREE from 'three';
import { CASING, CasingPool, MAX_CASINGS } from '../core/casings';
import type { Cover } from '../core/covers';
import { GRENADE } from '../core/explosion';
import { clamp } from '../core/math';
import type { LiveGrenade } from '../core/sim';
import type { WeaponId } from '../core/weapons';
import { AIR, HAZE_GLSL } from './atmosphere';
import { bulletHole, puffs, scorch, starFlash } from './textures';

const N = 2400;
const TRACERS = 72;
const HOLES = 150;
const SCORCHES = 14;
const CHUNKS = 260;
const FLASHES = 24;
const BLASTS = 8;
/** 적 수류탄 하나에 고리 두 개 (위험 범위 + 줄어드는 신관) */
const MARKS = 8;

interface Emit {
  x: number;
  y: number;
  z: number;
  vx?: number;
  vy?: number;
  vz?: number;
  life: number;
  size: number;
  grow?: number;
  color: number;
  alpha?: number;
  /** 1 = 가산(불꽃), 0 = 일반(연기·먼지) */
  add?: number;
  gravity?: number;
  drag?: number;
}

const m4 = new THREE.Matrix4();
const q = new THREE.Quaternion();
const p3 = new THREE.Vector3();
const s3 = new THREE.Vector3();
const n3 = new THREE.Vector3();
const Z = new THREE.Vector3(0, 0, 1);
const col = new THREE.Color();
const flat = new THREE.Quaternion();
const rnd = (a = 1): number => (Math.random() * 2 - 1) * a;
const HIDE = new THREE.Matrix4().makeScale(0, 0, 0);

/** 탄환 궤적·파티클·탄흔·폭발. 전부 고정 크기 풀이라 전투 중 할당이 없다. */
export class Fx {
  readonly group = new THREE.Group();
  private readonly pos = new Float32Array(N * 3);
  private readonly rgba = new Float32Array(N * 4);
  private readonly misc = new Float32Array(N * 2);
  private readonly vel = new Float32Array(N * 3);
  private readonly dat = new Float32Array(N * 7); // life, maxLife, size, grow, alpha, gravity, drag
  private head = 0;
  private readonly geo = new THREE.BufferGeometry();
  private readonly points: THREE.Points<THREE.BufferGeometry, THREE.ShaderMaterial>;

  private readonly tracer: THREE.InstancedMesh;
  private readonly tr = Array.from({ length: TRACERS }, () => ({ from: new THREE.Vector3(), dir: new THREE.Vector3(), len: 0, t: 1, live: false }));
  private trHead = 0;

  private readonly holes: THREE.InstancedMesh;
  private holeHead = 0;
  private readonly burns: THREE.InstancedMesh;
  private burnHead = 0;

  private readonly chunk: THREE.InstancedMesh;
  private readonly ch = Array.from({ length: CHUNKS }, () => ({ p: new THREE.Vector3(), v: new THREE.Vector3(), r: new THREE.Vector3(), w: 0, a: 0, s: new THREE.Vector3(), floor: 0, life: 0 }));
  private chHead = 0;

  private readonly shells: THREE.InstancedMesh;
  readonly casings = new CasingPool();

  /** 카메라를 바라보는 섬광 판. w≠h면 렌즈 플레어처럼 늘어난다. */
  private readonly flash: THREE.InstancedMesh;
  private readonly fl = Array.from({ length: FLASHES }, () => ({ p: new THREE.Vector3(), w: 0, h: 0, rot: 0, life: 0, max: 1, color: 0 }));
  private flHead = 0;
  private readonly muzzleLight = new THREE.PointLight(0xffb25a, 0, 17, 1.7);
  /** 연쇄 폭발이 겹쳐도 앞선 섬광이 끊기지 않게 두 개를 번갈아 쓴다 */
  private readonly blastLights = [0, 1].map(() => new THREE.PointLight(0xff7e34, 0, 46, 1.4));
  private readonly ring: THREE.InstancedMesh;
  private readonly blasts = Array.from({ length: BLASTS }, () => ({ x: 0, y: 0, z: 0, t: 9, size: 9 }));
  private blHead = 0;
  private marked = false;
  /** 드럼통 폭발 뒤 잠시 타오르는 불기둥 */
  private readonly plumes = Array.from({ length: 8 }, () => ({ x: 0, y: 0, z: 0, t: 9, due: 0 }));
  private plHead = 0;

  constructor() {
    const g = this.geo;
    const dyn = (a: Float32Array, n: number): THREE.BufferAttribute => new THREE.BufferAttribute(a, n).setUsage(THREE.DynamicDrawUsage);
    g.setAttribute('position', dyn(this.pos, 3));
    g.setAttribute('aColor', dyn(this.rgba, 4));
    g.setAttribute('aMisc', dyn(this.misc, 2));
    this.points = new THREE.Points(g, new THREE.ShaderMaterial({
      transparent: true, depthWrite: false,
      blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneMinusSrcAlphaFactor,
      uniforms: { map: { value: puffs() }, uScale: { value: 600 }, uAir: AIR },
      vertexShader: /* glsl */ `
        attribute vec4 aColor; attribute vec2 aMisc; varying vec4 vC; varying float vAdd; varying vec3 vRay; varying vec4 vPuff; uniform float uScale;
        void main() {
          vec4 mv = modelViewMatrix * vec4(position, 1.0);
          vC = aColor; vAdd = fract(aMisc.y) * 1.25; vRay = position - cameraPosition;
          // 입자마다 다른 그림을 조금씩 기울이고 뒤집어 같은 연기가 되풀이되어 보이지 않게 한다
          float id = floor(aMisc.y);
          float turn = (fract(id * 0.37) - 0.5) * 1.3;
          vPuff = vec4(cos(turn), sin(turn), mod(id, 2.0) * 0.5, mod(floor(id / 2.0), 2.0) * 0.5);
          gl_Position = projectionMatrix * mv;
          gl_PointSize = aMisc.x <= 0.0 ? 0.0 : clamp(aMisc.x * uScale / max(0.1, -mv.z), 1.0, 420.0);
          // 화면을 덮을 만큼 가까운 연기는 옅게
          vC.a *= smoothstep(0.25, 1.6, -mv.z);
        }`,
      fragmentShader: /* glsl */ `
        ${HAZE_GLSL}
        uniform sampler2D map; varying vec4 vC; varying float vAdd; varying vec3 vRay; varying vec4 vPuff;
        void main() {
          vec2 uv = gl_PointCoord - 0.5;
          uv = vec2(uv.x * vPuff.x - uv.y * vPuff.y, uv.x * vPuff.y + uv.y * vPuff.x);
          // 불똥처럼 작고 빛나는 입자는 매끈한 점, 연기와 불길은 뭉게뭉게한 그림
          float dotA = pow(max(0.0, 1.0 - length(uv) * 2.0), 2.0);
          vec4 puff = texture2D(map, clamp(uv + 0.5, 0.01, 0.99) * 0.5 + vPuff.zw);
          float a = mix(puff.a, dotA * 1.6, smoothstep(0.6, 0.95, vAdd)) * vC.a;
          float lit = mix(0.5 + puff.r * 0.8, 1.0, vAdd);
          vec3 c = mix(vC.rgb * lit * mix(AIR_DUST, vec3(1.0), min(1.0, vAdd * 4.0)), hazeColor(normalize(vRay)), hazeAmount(vRay) * (1.0 - vAdd));
          gl_FragColor = vec4(c * a, a * (1.0 - vAdd));
        }`,
    }));
    this.points.frustumCulled = false;
    this.points.renderOrder = 5;
    this.group.add(this.points);

    this.tracer = this.inst(new THREE.BoxGeometry(1, 1, 1), new THREE.MeshBasicMaterial({
      transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false, fog: false,
    }), TRACERS);
    this.holes = this.inst(new THREE.PlaneGeometry(1, 1), decalMat(bulletHole()), HOLES);
    this.burns = this.inst(new THREE.PlaneGeometry(1, 1), decalMat(scorch()), SCORCHES);
    this.chunk = this.inst(new THREE.BoxGeometry(1, 1, 1), new THREE.MeshLambertMaterial(), CHUNKS);

    this.shells = this.inst(new THREE.CylinderGeometry(0.92, 1, 1, 10).rotateX(Math.PI / 2), new THREE.MeshLambertMaterial({ emissive: 0x3a2a10 }), MAX_CASINGS);
    const glow = { transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false, fog: false };
    this.flash = this.inst(new THREE.PlaneGeometry(1, 1), new THREE.MeshBasicMaterial({ map: starFlash(), ...glow }), FLASHES);
    this.flash.renderOrder = 6;
    this.ring = this.inst(new THREE.RingGeometry(0.93, 1, 48).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ side: THREE.DoubleSide, ...glow }), BLASTS + MARKS);
    this.group.add(this.muzzleLight, ...this.blastLights);
  }

  private inst(g: THREE.BufferGeometry, m: THREE.Material, n: number): THREE.InstancedMesh {
    const i = new THREE.InstancedMesh(g, m, n);
    for (let k = 0; k < n; k++) {
      i.setMatrixAt(k, HIDE);
      i.setColorAt(k, col.setScalar(1));
    }
    i.frustumCulled = i.visible = false;
    this.group.add(i);
    return i;
  }

  emit(e: Emit): void {
    const i = this.head;
    this.head = (i + 1) % N;
    this.pos.set([e.x, e.y, e.z], i * 3);
    this.vel.set([e.vx ?? 0, e.vy ?? 0, e.vz ?? 0], i * 3);
    this.dat.set([e.life, e.life, e.size, e.grow ?? 0, e.alpha ?? 1, e.gravity ?? 0, e.drag ?? 0], i * 7);
    col.setHex(e.color, THREE.LinearSRGBColorSpace); // 화면 색 그대로 사용
    this.rgba.set([col.r, col.g, col.b, 0], i * 4);
    // 정수부: 연기 그림의 번호, 소수부: 가산 비율
    this.misc[i * 2 + 1] = (this.head % 16) + (e.add ?? 0) * 0.8;
  }

  /** 전장이 바뀔 때 남은 연기와 자국을 지운다 */
  clear(): void {
    this.misc.fill(0);
    for (let i = 0; i < N; i++) this.dat[i * 7] = 0;
    for (const [m, n] of [[this.holes, HOLES], [this.burns, SCORCHES]] as const) {
      for (let i = 0; i < n; i++) m.setMatrixAt(i, HIDE);
      m.instanceMatrix.needsUpdate = true;
    }
  }

  tracerLine(from: THREE.Vector3, to: { x: number; y: number; z: number }, color: number): void {
    const i = this.trHead;
    this.trHead = (i + 1) % TRACERS;
    const t = this.tr[i]!;
    t.from.copy(from);
    t.dir.set(to.x - from.x, to.y - from.y, to.z - from.z);
    t.len = t.dir.length();
    if (t.len < 2) return;
    t.dir.divideScalar(t.len);
    t.t = 0;
    t.live = true;
    this.tracer.setColorAt(i, col.setHex(color, THREE.LinearSRGBColorSpace));
    this.tracer.instanceColor!.needsUpdate = true;
  }

  private decal(mesh: THREE.InstancedMesh, i: number, x: number, y: number, z: number, n: THREE.Vector3, size: number): void {
    q.setFromUnitVectors(Z, n);
    q.multiply(new THREE.Quaternion().setFromAxisAngle(Z, Math.random() * 6.28));
    mesh.setMatrixAt(i, m4.compose(p3.set(x, y, z).addScaledVector(n, 0.012), q, s3.setScalar(size)));
    mesh.instanceMatrix.needsUpdate = mesh.visible = true;
  }

  impact(x: number, y: number, z: number, nx: number, ny: number, nz: number, kind: string): void {
    n3.set(nx, ny, nz);
    if (kind === 'flesh') {
      // 피격 스파크 (유혈 표현 없음)
      for (let i = 0; i < 9; i++) {
        this.emit({ x, y, z, vx: nx * 2 + rnd(2.6), vy: 1.4 + rnd(2), vz: nz * 2 + rnd(2.6), life: 0.16 + Math.random() * 0.2, size: 0.07, color: 0xffe2a0, add: 1, gravity: 9 });
      }
      // 군복에서 튀는 붉은 먼지
      for (let i = 0; i < 3; i++) this.emit({ x, y, z, vx: nx * 1.4 + rnd(0.7), vy: 0.3 + rnd(0.5), vz: nz * 1.4 + rnd(0.7), life: 0.3 + Math.random() * 0.2, size: 0.16, grow: 1.7, color: i ? 0xb0493c : 0xd8c4ae, alpha: 0.5, drag: 4 });
      return;
    }
    if (kind === 'none') return;
    this.decal(this.holes, this.holeHead, x, y, z, n3, kind === 'dirt' || kind === 'sand' ? 0.16 : 0.2);
    this.holeHead = (this.holeHead + 1) % HOLES;
    const metal = kind === 'metal';
    const dust = { concrete: 0xcbbba5, metal: 0x9a9691, wood: 0xa88358, sand: 0xd3b581, dirt: 0xb99765 }[kind] ?? 0xc0b09a;
    for (let i = 0; i < (metal ? 8 : 3); i++) {
      this.emit({ x, y, z, vx: nx * 4 + rnd(3), vy: ny * 4 + 1 + rnd(3), vz: nz * 4 + rnd(3), life: 0.12 + Math.random() * 0.25, size: 0.055, color: 0xffd27a, add: 1, gravity: 12 });
    }
    for (let i = 0; i < (metal ? 1 : 4); i++) {
      this.emit({ x, y, z, vx: nx * 1.6 + rnd(0.6), vy: ny * 1.6 + 0.4 + rnd(0.5), vz: nz * 1.6 + rnd(0.6), life: 0.45 + Math.random() * 0.4, size: 0.16, grow: 1.1, color: dust, alpha: 0.55, drag: 3 });
    }
    if (!metal && Math.random() < 0.6) this.debris(x, y, z, nx, ny, nz, dust, 1, 0.05);
  }

  /** shape: 조각의 가로·세로·길이 비율. floor 위에서 튕기다 사라진다. */
  debris(x: number, y: number, z: number, nx: number, ny: number, nz: number, color: number, n: number, size: number, power = 3, life = 1.6, floor = 0, shape: readonly [number, number, number] = [1, 1, 1]): void {
    for (let i = 0; i < n; i++) {
      const c = this.ch[this.chHead]!;
      c.p.set(x, y, z);
      c.v.set(nx * power + rnd(power * 0.7), ny * power + Math.random() * power, nz * power + rnd(power * 0.7));
      c.r.set(rnd(), rnd(), rnd()).normalize();
      c.w = 6 + Math.random() * 12;
      c.a = Math.random() * 6;
      const k = (): number => size * (0.6 + Math.random());
      c.s.set(k() * shape[0], k() * shape[1], k() * shape[2]);
      c.floor = floor;
      c.life = life * (0.7 + Math.random() * 0.5);
      this.chunk.setColorAt(this.chHead, col.setHex(color).multiplyScalar(0.8 + Math.random() * 0.4));
      this.chunk.instanceColor!.needsUpdate = true;
      this.chHead = (this.chHead + 1) % CHUNKS;
    }
  }

  /** 엄폐물 피탄·파괴: 재질에 맞는 조각과 먼지 */
  cover(c: Cover, at: { x: number; y: number; z: number }, broke: boolean): void {
    const { kind, solid, y: floor, s } = c.def;
    const { x, y, z } = at;
    const puff = (n: number, color: number, spread: number, size: number, up: number, alpha = 0.5): void => {
      for (let i = 0; i < n; i++) {
        // 긴 벽은 전체 길이에 걸쳐 피어오르게 한다
        const px = broke ? solid.x0 + Math.random() * (solid.x1 - solid.x0) : x;
        const pz = broke ? solid.z0 + Math.random() * (solid.z1 - solid.z0) : z;
        this.emit({ x: px, y: broke ? floor + Math.random() * 0.9 : y, z: pz, vx: rnd(spread), vy: Math.random() * up, vz: rnd(spread), life: 0.6 + Math.random() * (broke ? 1.1 : 0.4), size: size * (0.7 + Math.random() * 0.6), grow: 1.5, color, alpha, drag: 2.6, gravity: -0.15 });
      }
    };
    if (kind === 'crate') {
      if (!broke) {
        this.debris(x, y, z, 0, 0.7, 0, 0xb98a55, 3, 0.05, 2.4, 1.6, floor, [0.5, 0.4, 2.4]);
        return puff(1, 0xb99a70, 0.5, 0.2, 0.6);
      }
      puff(16, 0xc0a078, 1.6, 0.75, 1.6);
      this.debris(x, y, z, 0, 0.8, 0, 0xa87a49, 11, 0.13 * s, 4.2, 4.5, floor, [1, 0.3, 4.6]);
      this.debris(x, y, z, 0, 0.8, 0, 0x7b5836, 7, 0.12 * s, 3.6, 4.5, floor, [0.9, 0.9, 5]);
      this.debris(x, y, z, 0, 1, 0, 0xc99a62, 12, 0.05, 5, 2, floor, [0.5, 0.4, 3]);
    } else if (kind === 'sandbag') {
      const grains = (n: number): void => {
        for (let i = 0; i < n; i++) {
          const px = broke ? solid.x0 + Math.random() * (solid.x1 - solid.x0) : x;
          const pz = broke ? solid.z0 + Math.random() * (solid.z1 - solid.z0) : z;
          this.emit({ x: px, y: broke ? floor + 0.4 + Math.random() * 0.6 : y, z: pz, vx: rnd(broke ? 2.6 : 1.4), vy: 0.6 + Math.random() * 2.4, vz: rnd(broke ? 2.6 : 1.4), life: 0.5 + Math.random() * 0.4, size: 0.075, color: 0xdcb878, alpha: 0.95, gravity: 9 });
        }
      };
      grains(broke ? 60 : 9);
      puff(broke ? 30 : 2, 0xd3b17c, broke ? 1.5 : 0.5, broke ? 0.85 : 0.24, 1.2);
      if (broke) {
        const [w, d] = [solid.x1 - solid.x0, solid.z1 - solid.z0];
        for (let i = 0; i < 9; i++) this.debris(solid.x0 + Math.random() * w, floor + 0.3 + Math.random() * 0.6, solid.z0 + Math.random() * d, 0, 0.5, 0, i % 3 ? 0xb39a6c : 0x8f7a54, 2, 0.17, 2.4, 5, floor, [1.5, 0.35, 1.1]);
      }
    } else {
      for (let i = 0; i < (broke ? 0 : 9); i++) this.emit({ x, y, z, vx: rnd(4), vy: 1 + rnd(3), vz: rnd(4), life: 0.2 + Math.random() * 0.25, size: 0.06, color: 0xffc45a, add: 1, gravity: 12 });
      this.debris(x, y, z, 0, 1, 0, 0xc8301f, broke ? 10 : 1, broke ? 0.15 : 0.04, broke ? 8 : 2, broke ? 4 : 1.4, floor, [1.6, 0.2, 1.9]);
      if (broke) this.debris(x, y, z, 0, 1, 0, 0x33302e, 6, 0.09, 9, 4, floor, [2.4, 0.3, 0.7]);
    }
  }

  /** 병사가 쓰러질 때 떨어져 나가는 장구 조각 */
  gear(x: number, y: number, z: number, floor: number, colors: readonly number[]): void {
    for (const c of colors) this.debris(x, y, z, 0, 0.8, 0, c, 2, 0.085, 2.6, 2.8, floor, [1.2, 0.8, 1.2]);
  }

  casing(id: WeaponId, p: THREE.Vector3, right: THREE.Vector3, carry: { vx: number; vz: number }, floor: number): void {
    const i = this.casings.items.indexOf(this.casings.eject(id, p, right, carry, floor, Math.random));
    this.shells.setColorAt(i, col.setHex(CASING[id].color));
    this.shells.instanceColor!.needsUpdate = true;
  }

  private flare(p: { x: number; y: number; z: number }, w: number, h: number, rot: number, life: number, color: number): void {
    Object.assign(this.fl[this.flHead]!, { w, h, rot, life, max: life, color }).p.set(p.x, p.y, p.z);
    this.flHead = (this.flHead + 1) % FLASHES;
  }

  /** light: 총구 화염이 주변을 비추는 세기 (0이면 끔) */
  muzzle(p: THREE.Vector3, size: number, light: number): void {
    if (size > 0) {
      const s = size * (0.8 + Math.random() * 0.5);
      this.flare(p, s, s, Math.random() * 6.28, 0.05, 0xffffff);
    }
    this.emit({ x: p.x, y: p.y, z: p.z, vy: 0.5, life: 0.4, size: 0.14, grow: 1.3, color: 0xcabfb4, alpha: 0.28, drag: 2 });
    if (light > this.muzzleLight.intensity) {
      this.muzzleLight.position.copy(p);
      this.muzzleLight.intensity = light;
    }
  }

  /** big: 드럼통. 불기둥·불티·짙은 연기가 더해진다. */
  explosion(x: number, y: number, z: number, onGround: boolean, big: boolean): void {
    Object.assign(this.blasts[this.blHead]!, { x, y: y + 0.12, z, t: 0, size: big ? 12 : 9 });
    const light = this.blastLights[this.blHead % 2]!;
    this.blHead = (this.blHead + 1) % BLASTS;
    light.position.set(x, y + 1.6, z);
    light.intensity = big ? 270 : 210;
    // 섬광 별 + 수평 렌즈 플레어
    const at = { x, y: y + 0.9, z };
    this.flare(at, big ? 13 : 9, big ? 13 : 9, Math.random() * 6, 0.13, 0xffc58a);
    this.flare(at, big ? 34 : 22, big ? 2.4 : 1.6, 0, big ? 0.32 : 0.22, 0xffa050);
    if (big) {
      Object.assign(this.plumes[this.plHead]!, { x, y, z, t: 0, due: 0 });
      this.plHead = (this.plHead + 1) % this.plumes.length;
      for (let i = 0; i < 26; i++) {
        const a = Math.random() * 6.28;
        const s = 2 + Math.random() * 9;
        this.emit({ x, y: y + 0.5, z, vx: Math.cos(a) * s, vy: 6 + Math.random() * 13, vz: Math.sin(a) * s, life: 1 + Math.random() * 1.3, size: 0.1, color: i % 3 ? 0xffa23a : 0xffdf9a, add: 1, gravity: 9, drag: 0.6 });
      }
    }
    // 뒤에 넣은 입자가 위에 그려지므로 연기 → 먼지 → 불길 → 불똥 순서
    for (let i = 0; i < 26; i++) {
      const a = Math.random() * 6.28;
      const s = 1 + Math.random() * 5.5;
      const up = Math.random();
      this.emit({ x: x + Math.cos(a) * 0.6, y: y + 0.3 + up, z: z + Math.sin(a) * 0.6, vx: Math.cos(a) * s, vy: 1 + up * 6, vz: Math.sin(a) * s, life: 1.2 + Math.random() * 1.5, size: 0.9 + Math.random() * 0.5, grow: 1.5, color: [0x5b4c4a, 0x7d6862, 0xa3867a][i % 3]!, alpha: 0.5, drag: 2.1, gravity: -0.5 });
    }
    // 지면을 훑는 먼지 고리
    for (let i = 0; i < 20; i++) {
      const a = (i / 20) * 6.28;
      this.emit({ x, y: y + 0.2, z, vx: Math.cos(a) * 11, vy: 0.4, vz: Math.sin(a) * 11, life: 0.9, size: 0.7, grow: 2, color: 0xd3ab7c, alpha: 0.4, drag: 3.2 });
    }
    // 불길: 일부만 가산으로 섞어야 하얗게 타지 않고 주황이 남는다
    for (let i = 0; i < 24; i++) {
      const a = Math.random() * 6.28;
      const s = 1.5 + Math.random() * 6;
      const hot = i > 17;
      this.emit({ x, y: y + 0.4, z, vx: Math.cos(a) * s, vy: 1 + Math.random() * 6, vz: Math.sin(a) * s, life: 0.24 + Math.random() * (hot ? 0.16 : 0.36), size: hot ? 0.8 : 1, grow: 1.5, color: hot ? 0xffb54a : i % 2 ? 0xff6a1a : 0xd23c14, alpha: 0.62, add: hot ? 0.5 : 0.22, drag: 4 });
    }
    for (let i = 0; i < 34; i++) {
      const a = Math.random() * 6.28;
      const s = 6 + Math.random() * 15;
      this.emit({ x, y: y + 0.3, z, vx: Math.cos(a) * s, vy: 3 + Math.random() * 10, vz: Math.sin(a) * s, life: 0.4 + Math.random() * 0.7, size: 0.12, color: 0xffc861, add: 1, gravity: 16 });
    }
    // 섬광
    this.emit({ x, y: y + 0.8, z, life: 0.13, size: 5.5, grow: 0.5, color: 0xffd49a, add: 1 });
    this.debris(x, y + 0.2, z, 0, 1, 0, 0x5a4a3c, 12, 0.13, 7);
    if (onGround) {
      this.decal(this.burns, this.burnHead, x, y - 0.06, z, n3.set(0, 1, 0), 4.6);
      this.burnHead = (this.burnHead + 1) % SCORCHES;
    }
  }

  /** 포탄: 불길보다 높이 솟는 흙기둥. 물에 떨어지면 흰 물기둥이 선다. */
  shell(x: number, y: number, z: number, water: boolean): void {
    const light = this.blastLights[this.blHead % 2]!;
    this.blHead = (this.blHead + 1) % BLASTS;
    light.position.set(x, y + 1.6, z);
    light.intensity = water ? 60 : 230;
    if (!water) this.flare({ x, y: y + 0.8, z }, 10, 10, Math.random() * 6, 0.12, 0xffc58a);
    const tones = water ? [0xd9e0e0, 0xbcc7c9, 0xeef2f1] : [0x2f271f, 0x453a2d, 0x5d4e3b];
    // 뒤에 남아 바람에 밀리는 연기
    for (let i = 0; i < 18; i++) this.emit({ x: x + rnd(1.8), y: y + 0.8 + Math.random() * 3.4, z: z + rnd(1.8), vx: rnd(0.8), vy: 0.7 + Math.random() * 1.5, vz: 0.7 + rnd(0.6), life: 3.4 + Math.random() * 2.6, size: 2.1, grow: 1.5, color: water ? 0xc9d1d1 : [0x4d443c, 0x6b6157][i % 2]!, alpha: 0.42, drag: 1.1 });
    // 부챗살로 솟는 줄기 여러 갈래. 한 줄기는 느린 뿌리부터 빠른 끝까지 이어진다.
    const jets = water ? 5 : 9;
    for (let k = 0; k < jets; k++) {
      const a = Math.random() * 6.28;
      const tilt = k < 3 ? Math.random() * 1.2 : 2 + Math.random() * 4.6;
      const top = (k < 3 ? 17 : 12) * (0.75 + Math.random() * 0.4);
      for (let i = 0; i < 8; i++) {
        const u = (i + 1) / 8;
        this.emit({ x: x + rnd(0.35), y: y + 0.1, z: z + rnd(0.35), vx: Math.cos(a) * tilt * u + rnd(0.3), vy: top * u, vz: Math.sin(a) * tilt * u + rnd(0.3), life: 1 + u * 0.9 + Math.random() * 0.4, size: 1.25 - u * 0.65, grow: 0.9, color: tones[(i + k) % 3]!, alpha: water ? 0.62 : 0.92, gravity: 11.5, drag: 0.55 });
      }
    }
    if (!water) for (let i = 0; i < 16; i++) this.emit({ x, y: y + 0.5, z, vx: rnd(5), vy: 1 + Math.random() * 6, vz: rnd(5), life: 0.2 + Math.random() * 0.24, size: 1.5, grow: 1.4, color: i % 2 ? 0xff7a22 : 0xffb44a, alpha: 0.75, add: 0.35, drag: 4 });
    for (let i = 0; i < 20; i++) {
      const a = (i / 20) * 6.28;
      this.emit({ x, y: y + 0.3, z, vx: Math.cos(a) * 9, vy: 0.5, vz: Math.sin(a) * 9, life: 1.1, size: 0.9, grow: 2, color: water ? 0xdfe6e5 : 0x8f8069, alpha: 0.5, drag: 3.2 });
    }
    if (water) return;
    this.debris(x, y + 0.2, z, 0, 1.4, 0, 0x3f3428, 26, 0.13, 9, 2.8, y);
    this.decal(this.burns, this.burnHead, x, y + 0.02, z, n3.set(0, 1, 0), 5.2);
    this.burnHead = (this.burnHead + 1) % SCORCHES;
  }

  /** 불기둥: 폭발 직후 0.7초 동안 불길을, 이후 잠깐 검은 연기를 뿜는다 */
  private burn(dt: number): void {
    for (const p of this.plumes) {
      if (p.t > 2.4) continue;
      p.t += dt;
      for (p.due += dt * (p.t < 0.7 ? 75 : 16); p.due >= 1; p.due--) {
        const hot = p.t < 0.7;
        const w = hot ? 0.5 : 0.8;
        if (hot) this.emit({ x: p.x + rnd(w), y: p.y + 0.2, z: p.z + rnd(w), vx: rnd(0.8), vy: 5 + Math.random() * 6.5, vz: rnd(0.8), life: 0.4 + Math.random() * 0.4, size: 1.15 * (1 - p.t * 0.5), grow: 0.8, color: [0xff6a1a, 0xdc3f12, 0xffa234][Math.floor(Math.random() * 3)]!, alpha: 0.7, add: 0.18, drag: 1.6 });
        else this.emit({ x: p.x + rnd(w), y: p.y + 0.4, z: p.z + rnd(w), vx: 0.4 + rnd(0.5), vy: 2.2 + Math.random() * 1.6, vz: rnd(0.5), life: 1.8 + Math.random(), size: 0.9, grow: 1.7, color: Math.random() < 0.5 ? 0x2e292b : 0x4a4042, alpha: 0.42, drag: 0.7 });
      }
    }
  }

  /** 적 수류탄의 예상 폭발 지점을 바닥에 표시한다. */
  landings(grenades: readonly LiveGrenade[], time: number): void {
    let i = 0;
    for (const g of grenades) {
      if (g.by.team === 'ally' || !g.land || i >= MARKS) continue;
      const k = clamp(g.fuse / GRENADE.fuse, 0, 1);
      const pulse = 0.5 + 0.5 * Math.sin(time * (14 + (1 - k) * 26));
      for (const [r, v] of [[3.4, 0.35 + pulse * 0.25], [0.35 + k * 3, 1]] as const) {
        this.ring.setMatrixAt(BLASTS + i, m4.compose(p3.set(g.land.x, g.land.y + 0.05, g.land.z), flat, s3.set(r, 1, r)));
        this.ring.setColorAt(BLASTS + i++, col.setRGB(1, 0.42, 0.08).multiplyScalar(v));
      }
    }
    this.marked = i > 0;
    for (; i < MARKS; i++) this.ring.setMatrixAt(BLASTS + i, HIDE);
  }

  update(dt: number, camera: THREE.PerspectiveCamera, viewH: number): void {
    this.burn(dt);
    this.points.material.uniforms.uScale!.value = (viewH * camera.projectionMatrix.elements[5]!) / 2;
    const { pos, vel, dat, rgba, misc } = this;
    for (let i = 0; i < N; i++) {
      const d = i * 7;
      if (dat[d]! <= 0) continue;
      const life = (dat[d]! -= dt);
      if (life <= 0) {
        misc[i * 2] = 0;
        continue;
      }
      const k = 1 - life / dat[d + 1]!;
      const j = i * 3;
      const drag = Math.max(0, 1 - dat[d + 6]! * dt);
      vel[j]! *= drag;
      vel[j + 1] = vel[j + 1]! * drag - dat[d + 5]! * dt;
      vel[j + 2]! *= drag;
      pos[j]! += vel[j]! * dt;
      pos[j + 1] = Math.max(0.03, pos[j + 1]! + vel[j + 1]! * dt);
      pos[j + 2]! += vel[j + 2]! * dt;
      misc[i * 2] = dat[d + 2]! * (1 + dat[d + 3]! * k * 1.6);
      rgba[i * 4 + 3] = dat[d + 4]! * Math.min(1, k * 14) * (1 - k * k);
    }
    let live = false;
    for (const a of ['position', 'aColor', 'aMisc'] as const) (this.geo.getAttribute(a) as THREE.BufferAttribute).needsUpdate = true;

    // 예광탄: 총구에서 착탄점까지 빛줄기가 날아간다
    this.tr.forEach((t, i) => {
      if (!t.live) return;
      live = true;
      t.t += dt * 230;
      const headAt = Math.min(t.t + 5, t.len);
      const tail = clamp(t.t - 2, 0, t.len);
      if (tail >= t.len - 0.05) {
        t.live = false;
        this.tracer.setMatrixAt(i, HIDE);
      } else {
        const l = headAt - tail;
        p3.copy(t.from).addScaledVector(t.dir, tail + l / 2);
        const w = 0.018 + p3.distanceTo(camera.position) * 0.0011;
        q.setFromUnitVectors(Z, t.dir);
        this.tracer.setMatrixAt(i, m4.compose(p3, q, s3.set(w, w, l)));
      }
      this.tracer.instanceMatrix.needsUpdate = true;
    });

    // 살아 있는 조각이 없는 배치는 드로우콜도 내지 않는다
    this.tracer.visible = live;
    live = false;

    this.ch.forEach((c, i) => {
      if (c.life <= 0) return;
      live = true;
      c.life -= dt;
      c.v.y -= 14 * dt;
      c.p.addScaledVector(c.v, dt);
      const lo = c.floor + Math.min(c.s.x, c.s.y, c.s.z) / 2;
      if (c.p.y < lo) {
        c.p.y = lo;
        c.v.multiplyScalar(0.45);
        c.v.y = Math.abs(c.v.y);
        c.w *= 0.45;
      }
      c.a += c.w * dt;
      q.setFromAxisAngle(c.r, c.a);
      this.chunk.setMatrixAt(i, c.life <= 0 ? HIDE : m4.compose(c.p, q, s3.copy(c.s).multiplyScalar(Math.min(1, c.life * 4))));
      this.chunk.instanceMatrix.needsUpdate = true;
    });

    this.chunk.visible = live;

    this.shells.visible = this.casings.live > 0;
    this.casings.step(dt);
    this.casings.items.forEach((c, i) => {
      const d = CASING[c.id];
      q.setFromAxisAngle(n3.set(c.axis.x, c.axis.y, c.axis.z), c.rot);
      p3.set(c.p.x, c.p.y, c.p.z);
      // 멀리서도 보이게 조금 키우되 눈앞에서는 조준을 가리지 않게 줄인다. 마지막 0.3초에 작아지며 사라진다
      const k = Math.min(1.25, 0.1 + p3.distanceTo(camera.position) * 0.42) * Math.min(1, c.life / 0.3);
      this.shells.setMatrixAt(i, c.life <= 0 ? HIDE : m4.compose(p3, q, s3.set(d.r * k, d.r * k, d.len * k)));
    });
    this.shells.instanceMatrix.needsUpdate = true;

    this.fl.forEach((f, i) => {
      f.life -= dt;
      const k = Math.max(0, f.life / f.max);
      q.setFromAxisAngle(Z, f.rot).premultiply(camera.quaternion);
      this.flash.setMatrixAt(i, k > 0 ? m4.compose(f.p, q, s3.set(f.w, f.h, 1)) : HIDE);
      this.flash.setColorAt(i, col.setHex(f.color, THREE.LinearSRGBColorSpace).multiplyScalar(0.35 + k * 0.65));
    });
    this.flash.visible = this.fl.some((f) => f.life > 0);
    this.flash.instanceMatrix.needsUpdate = this.flash.instanceColor!.needsUpdate = true;

    this.muzzleLight.intensity *= Math.exp(-dt * 26);
    for (const l of this.blastLights) l.intensity *= Math.exp(-dt * 6);
    this.blasts.forEach((b, i) => {
      b.t += dt;
      const k = b.t / 0.5;
      const r = 0.5 + b.size * (1 - Math.pow(1 - Math.min(1, k), 3));
      this.ring.setMatrixAt(i, k < 1 ? m4.compose(p3.set(b.x, b.y, b.z), flat, s3.set(r, 1, r)) : HIDE);
      this.ring.setColorAt(i, col.setRGB(1, 0.62, 0.3).multiplyScalar(Math.max(0, 1 - k) * 0.7));
    });
    this.ring.visible = this.marked || this.blasts.some((b) => b.t < 0.5);
    this.ring.instanceMatrix.needsUpdate = this.ring.instanceColor!.needsUpdate = true;
  }
}

function decalMat(map: THREE.Texture): THREE.Material {
  return new THREE.MeshLambertMaterial({ map, transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -4 });
}
