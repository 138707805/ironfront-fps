import * as THREE from 'three';
import { CASING, CasingPool, MAX_CASINGS } from '../core/casings';
import type { Cover } from '../core/covers';
import { GRENADE } from '../core/explosion';
import { clamp } from '../core/math';
import type { LiveGrenade } from '../core/sim';
import type { WeaponId } from '../core/weapons';
import { AIR, HAZE_GLSL, SUN } from './atmosphere';
import { bulletHole, puffAtlas, scorch, starFlash } from './textures';

const N = 2400;
const TRACERS = 72;
const HOLES = 150;
const SCORCHES = 14;
const CHUNKS = 260;
const FLASHES = 24;
const BLASTS = 8;
/** 적 수류탄 하나에 고리 두 개 (위험 범위 + 줄어드는 신관) */
const MARKS = 8;

export interface Emit {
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
const spin = new THREE.Quaternion();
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
  /** 크기, 가산 정도, 그림(0이면 점, 아니면 연기의 씨앗값), 나이 0..1 */
  private readonly misc = new Float32Array(N * 4);
  private readonly vel = new Float32Array(N * 3);
  private readonly dat = new Float32Array(N * 7); // life, maxLife, size, grow, alpha, gravity, drag
  private head = 0;
  private readonly geo = new THREE.BufferGeometry();
  private readonly points: THREE.Points<THREE.BufferGeometry, THREE.ShaderMaterial>;

  private readonly tracer: THREE.InstancedMesh;
  private readonly tr = Array.from({ length: TRACERS }, () => ({ from: new THREE.Vector3(), dir: new THREE.Vector3(), len: 0, t: 1, fat: 1, live: false }));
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

  private flameT = 0;
  private flameNo = 0;

  constructor() {
    const g = this.geo;
    const dyn = (a: Float32Array, n: number): THREE.BufferAttribute => new THREE.BufferAttribute(a, n).setUsage(THREE.DynamicDrawUsage);
    g.setAttribute('position', dyn(this.pos, 3));
    g.setAttribute('aColor', dyn(this.rgba, 4));
    g.setAttribute('aMisc', dyn(this.misc, 4));
    this.points = new THREE.Points(g, new THREE.ShaderMaterial({
      transparent: true, depthWrite: false,
      blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneMinusSrcAlphaFactor,
      uniforms: { map: { value: puffAtlas() }, uScale: { value: 600 }, uSun: { value: SUN }, uAir: AIR },
      vertexShader: /* glsl */ `
        attribute vec4 aColor, aMisc; uniform float uScale; uniform vec3 uSun;
        varying vec4 vC, vM; varying vec3 vRay, vSun; varying vec2 vRot;
        void main() {
          vec4 mv = modelViewMatrix * vec4(position, 1.0);
          float seed = aMisc.z;
          float a = fract(seed * 7.31) * 6.283 + aMisc.w * (fract(seed * 13.7) - 0.5) * 1.6;
          vC = aColor; vRay = position - cameraPosition; vSun = (viewMatrix * vec4(uSun, 0.0)).xyz;
          vM = vec4(aMisc.y, aMisc.w, seed > 0.0 ? 1.0 + floor(seed * 2.999) : 0.0, 0.0);
          vRot = vec2(cos(a), sin(a));
          gl_Position = projectionMatrix * mv;
          gl_PointSize = aMisc.x <= 0.0 ? 0.0 : clamp(aMisc.x * uScale / max(0.1, -mv.z), 1.0, 420.0);
          // 화면을 덮을 만큼 가까운 연기는 옅게
          vC.a *= smoothstep(0.25, 1.6, -mv.z);
        }`,
      fragmentShader: /* glsl */ `
        ${HAZE_GLSL}
        uniform sampler2D map; varying vec4 vC, vM; varying vec3 vRay, vSun; varying vec2 vRot;
        void main() {
          vec2 p = gl_PointCoord - 0.5;
          float add = vM.x, age = vM.y, tile = floor(vM.z + 0.5);
          vec3 c = vC.rgb;
          float a;
          if (tile < 0.5) {
            a = texture2D(map, gl_PointCoord * 0.5).a;
            a = mix(smoothstep(0.02, 0.5, a), a * 1.6, add);
          } else {
            vec2 q = clamp(vec2(vRot.x * p.x - vRot.y * p.y, vRot.y * p.x + vRot.x * p.y) + 0.5, 0.01, 0.99);
            vec4 s = texture2D(map, (vec2(mod(tile, 2.0), floor(tile * 0.5)) + q) * 0.5);
            // 나이를 먹으면 옅은 곳부터 삭아 구멍이 난다
            float hot = smoothstep(0.04, 0.16, add);
            float e = age * mix(0.42, 0.7, hot);
            a = smoothstep(e, e + 0.42, s.a);
            vec2 g = (s.rg - 0.502) * 4.6;
            vec3 n = vec3(vRot.x * g.x + vRot.y * g.y, vRot.y * g.x - vRot.x * g.y, 1.0);
            float lit = dot(normalize(n), vSun) * 0.5 + 0.5;
            // 불길은 희게 시작해 붉어졌다가 그을음으로 식는다. 연기는 햇빛을 받는 쪽이 밝다.
            vec3 fire = mix(vec3(1.0, 0.86, 0.56), c, smoothstep(0.0, 0.4, age)) * (0.72 + 0.5 * s.a);
            fire = mix(fire, vec3(0.15, 0.115, 0.105), smoothstep(0.5, 0.95, age));
            c = mix(c * (0.52 + 0.84 * lit), fire, hot);
            add *= 1.0 - 0.7 * age * hot;
          }
          a *= vC.a;
          c = mix(c * mix(AIR_DUST, vec3(1.0), min(1.0, vM.x * 4.0)), hazeColor(normalize(vRay)), hazeAmount(vRay) * (1.0 - add));
          gl_FragColor = vec4(c * a, a * (1.0 - add));
        }`,
    }));
    this.points.frustumCulled = false;
    this.points.renderOrder = 5;
    this.group.add(this.points);

    this.tracer = this.inst(new THREE.BoxGeometry(1, 1, 1), new THREE.MeshBasicMaterial({
      // 빛을 더하면서 뒤를 거의 가려, 밝은 하늘 앞에서도 색이 남는다
      transparent: true, opacity: 0.88, blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneMinusSrcAlphaFactor, depthWrite: false, toneMapped: false, fog: false,
    }), TRACERS);
    this.holes = this.inst(new THREE.PlaneGeometry(1, 1), decalMat(bulletHole()), HOLES);
    this.burns = this.inst(new THREE.PlaneGeometry(1, 1), decalMat(scorch()), SCORCHES);
    this.chunk = this.inst(new THREE.BoxGeometry(1, 1, 1), new THREE.MeshLambertMaterial(), CHUNKS);

    this.shells = this.inst(new THREE.CylinderGeometry(1, 1, 1, 6).rotateX(Math.PI / 2), new THREE.MeshLambertMaterial({ emissive: 0x3a2a10 }), MAX_CASINGS);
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

  /** 떠 있는 입자를 모두 지운다: 다른 바다로 건너갈 때 앞 전장의 연기가 따라오지 않게 */
  clear(): void {
    for (let i = 0; i < N; i++) this.dat[i * 7] = 0;
  }
  emit(e: Emit): void {
    const i = this.head;
    this.head = (i + 1) % N;
    const { pos, vel, dat, rgba, misc } = this;
    const [a, b, c] = [i * 3, i * 7, i * 4];
    pos[a] = e.x;
    pos[a + 1] = e.y;
    pos[a + 2] = e.z;
    vel[a] = e.vx ?? 0;
    vel[a + 1] = e.vy ?? 0;
    vel[a + 2] = e.vz ?? 0;
    dat[b] = dat[b + 1] = e.life;
    dat[b + 2] = e.size;
    dat[b + 3] = e.grow ?? 0;
    dat[b + 4] = e.alpha ?? 1;
    dat[b + 5] = e.gravity ?? 0;
    dat[b + 6] = e.drag ?? 0;
    col.setHex(e.color, THREE.LinearSRGBColorSpace); // 화면 색 그대로 사용
    rgba[c] = col.r;
    rgba[c + 1] = col.g;
    rgba[c + 2] = col.b;
    rgba[c + 3] = misc[c] = misc[c + 3] = 0;
    misc[c + 1] = e.add ?? 0;
    // 불똥과 알갱이는 점, 나머지는 뭉게연기
    misc[c + 2] = (e.add ?? 0) > 0.95 || e.size < 0.13 ? 0 : 0.001 + Math.random() * 0.998;
  }

  /** fat: 굵기와 길이의 배율. 대공포는 소총보다 크다. */
  tracerLine(from: THREE.Vector3, to: { x: number; y: number; z: number }, color: number, fat = 1): void {
    const i = this.trHead;
    this.trHead = (i + 1) % TRACERS;
    const t = this.tr[i]!;
    t.from.copy(from);
    t.dir.set(to.x - from.x, to.y - from.y, to.z - from.z);
    t.len = t.dir.length();
    if (t.len < 2) return;
    t.dir.divideScalar(t.len);
    t.t = 0;
    t.fat = fat;
    t.live = true;
    this.tracer.setColorAt(i, col.setHex(color, THREE.LinearSRGBColorSpace));
    this.tracer.instanceColor!.needsUpdate = true;
  }

  private decal(mesh: THREE.InstancedMesh, i: number, x: number, y: number, z: number, n: THREE.Vector3, size: number): void {
    q.setFromUnitVectors(Z, n);
    q.multiply(spin.setFromAxisAngle(Z, Math.random() * 6.28));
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
  muzzle(p: THREE.Vector3, size: number, light: number, life = 0.05): void {
    if (size > 0) {
      const s = size * (0.8 + Math.random() * 0.5);
      this.flare(p, s, s, Math.random() * 6.28, life, 0xffffff);
    }
    this.emit({ x: p.x, y: p.y, z: p.z, vy: 0.5, life: 0.4, size: 0.14, grow: 1.3, color: 0xcabfb4, alpha: 0.28, drag: 2 });
    if (light > this.muzzleLight.intensity) {
      this.muzzleLight.position.copy(p);
      this.muzzleLight.intensity = light;
    }
  }

  /** 지붕 아래. 솟는 흙기둥과 오래 남는 연기를 내지 않는다. */
  roofed = false;
  /** 폭발 자국을 얹을 높이와 반지름. 바닥이 평평하지 않은 전장(참호)만 넣는다. */
  scorch: ((x: number, y: number, z: number) => { y: number; r: number }) | null = null;
  /** big: 드럼통. 불기둥·불티·짙은 연기가 더해진다. k: 멀리서도 보이게 키우는 배율. glow: 둘레를 비추는 빛의 배율. */
  explosion(x: number, y: number, z: number, onGround: boolean, big: boolean, k = 1, glow = 1): void {
    Object.assign(this.blasts[this.blHead]!, { x, y: y + 0.12, z, t: 0, size: big ? 12 : 9 });
    const light = this.blastLights[this.blHead % 2]!;
    this.blHead = (this.blHead + 1) % BLASTS;
    light.position.set(x, y + 1.6, z);
    light.intensity = (big ? 270 : 210) * glow;
    // 섬광 별 + 수평 렌즈 플레어
    const at = { x, y: y + 0.9, z };
    this.flare(at, (big ? 13 : 9) * k, (big ? 13 : 9) * k, Math.random() * 6, 0.13, 0xffc58a);
    this.flare(at, (big ? 34 : 22) * k, (big ? 2.4 : 1.6) * k, 0, big ? 0.32 : 0.22, 0xffa050);
    if (big) {
      Object.assign(this.plumes[this.plHead]!, { x, y, z, t: 0, due: 0 });
      this.plHead = (this.plHead + 1) % this.plumes.length;
      for (let i = 0; i < 26; i++) {
        const a = Math.random() * 6.28;
        const s = 2 + Math.random() * 9;
        this.emit({ x, y: y + 0.5, z, vx: Math.cos(a) * s, vy: 6 + Math.random() * 13, vz: Math.sin(a) * s, life: 1 + Math.random() * 1.3, size: 0.1, color: i % 3 ? 0xffa23a : 0xffdf9a, add: 1, gravity: 9, drag: 0.6 });
      }
    }
    // 뒤에 넣은 입자가 위에 그려지므로 남는 연기 → 흙기둥 → 연기 → 먼지 → 불길 → 불똥 순서
    if (!this.roofed) {
      for (let i = 0; i < (big ? 9 : 6); i++) {
        this.emit({ x: x + rnd(1.2 * k), y: y + 0.8 + Math.random() * 2 * k, z: z + rnd(1.2 * k), vx: 0.5 + rnd(0.7), vy: (1 + Math.random() * 1.6) * k, vz: rnd(0.7), life: 2.6 + Math.random() * 2.4, size: (1.5 + Math.random() * 0.8) * k, grow: 1.1, color: i % 3 ? 0x5a504a : 0x8a7a6c, alpha: 0.36, drag: 0.5, gravity: -0.12 });
      }
      // 땅에서 터지면 흙이 기둥으로 솟았다가 쏟아진다
      for (let i = 0; onGround && i < (big ? 34 : 24); i++) {
        const a = Math.random() * 6.28;
        const s = Math.random() * (i % 3 ? 2.2 : 4.6) * k;
        const up = Math.random();
        this.emit({ x: x + Math.cos(a) * 0.4 * k, y: y + 0.2, z: z + Math.sin(a) * 0.4 * k, vx: Math.cos(a) * s, vy: (3 + up * up * (big ? 13 : 10)) * Math.sqrt(k), vz: Math.sin(a) * s, life: 1 + Math.random() * 0.9, size: (0.55 - up * 0.3 + Math.random() * 0.35) * k, grow: 1.1, color: [0x3e3026, 0x57442f, 0x6d583e][i % 3]!, alpha: 0.92, gravity: 10.5, drag: 0.25 });
      }
    }
    for (let i = 0; i < 20; i++) {
      const a = Math.random() * 6.28;
      const s = 1 + Math.random() * 5.5;
      const up = Math.random();
      this.emit({ x: x + Math.cos(a) * 0.6, y: y + 0.3 + up, z: z + Math.sin(a) * 0.6, vx: Math.cos(a) * s, vy: 1 + up * 6, vz: Math.sin(a) * s, life: 1.2 + Math.random() * 1.5, size: (0.9 + Math.random() * 0.5) * k, grow: 1.5, color: [0x453a38, 0x6b5a54, 0x94796c][i % 3]!, alpha: 0.6, drag: 2.1, gravity: -0.5 });
    }
    // 지면을 훑는 먼지 고리
    for (let i = 0; i < 16; i++) {
      const a = (i / 16) * 6.28;
      this.emit({ x, y: y + 0.2, z, vx: Math.cos(a) * 11, vy: 0.4, vz: Math.sin(a) * 11, life: 0.9, size: 0.7, grow: 2, color: 0xd3ab7c, alpha: 0.4, drag: 3.2 });
    }
    // 불길: 일부만 가산으로 섞어야 하얗게 타지 않고 주황이 남는다
    for (let i = 0; i < 24; i++) {
      const a = Math.random() * 6.28;
      const s = 1.5 + Math.random() * 6;
      const hot = i > 17;
      this.emit({ x, y: y + 0.4, z, vx: Math.cos(a) * s, vy: 1 + Math.random() * 6, vz: Math.sin(a) * s, life: 0.3 + Math.random() * (hot ? 0.2 : 0.5), size: (hot ? 0.9 : 1.25) * k, grow: 1.5, color: hot ? 0xffb54a : i % 2 ? 0xff6a1a : 0xd23c14, alpha: 0.62, add: hot ? 0.5 : 0.22, drag: 4 });
    }
    for (let i = 0; i < 34; i++) {
      const a = Math.random() * 6.28;
      const s = 6 + Math.random() * 15;
      this.emit({ x, y: y + 0.3, z, vx: Math.cos(a) * s, vy: 3 + Math.random() * 10, vz: Math.sin(a) * s, life: 0.4 + Math.random() * 0.7, size: 0.12, color: 0xffc861, add: 1, gravity: 16 });
    }
    // 섬광
    this.emit({ x, y: y + 0.8, z, life: 0.13, size: 5.5 * k, grow: 0.5, color: 0xffd49a, add: 1 });
    this.debris(x, y + 0.2, z, 0, 1, 0, 0x5a4a3c, 12, 0.13 * k, 7);
    if (onGround) this.debris(x, y + 0.2, z, 0, 1.3, 0, 0x3e3026, 14, 0.1 * k, 8, 2.2);
    if (onGround) {
      const at = this.scorch?.(x, y, z);
      const size = Math.min(4.6, (at?.r ?? 2.3) * 2);
      if (size < 0.7) return;
      this.decal(this.burns, this.burnHead, x, at?.y ?? y - 0.06, z, n3.set(0, 1, 0), size);
      this.burnHead = (this.burnHead + 1) % SCORCHES;
    }
  }

  /** 불기둥: 폭발 직후 0.7초 동안 불길을, 이후 한동안 검은 연기를 뿜는다 */
  private burn(dt: number): void {
    for (const p of this.plumes) {
      if (p.t > (this.roofed ? 2.4 : 6)) continue;
      p.t += dt;
      for (p.due += dt * (p.t < 0.7 ? 75 : p.t < 2.4 ? 16 : 6); p.due >= 1; p.due--) {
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

  /** 섬광탄: 하얗게 터지는 빛과 얇은 연기 */
  dazzle(x: number, y: number, z: number): void {
    const at = { x, y: y + 0.5, z };
    this.flare(at, 15, 15, Math.random() * 6, 0.16, 0xffffff);
    this.flare(at, 30, 1.6, 0, 0.24, 0xdfeaff);
    for (let i = 0; i < 12; i++) {
      const a = Math.random() * 6.28;
      this.emit({ x, y: y + 0.4, z, vx: Math.cos(a) * 3, vy: 0.6 + Math.random() * 2, vz: Math.sin(a) * 3, life: 0.9 + Math.random() * 0.6, size: 0.4, grow: 1.6, color: 0xe6e9ee, alpha: 0.4, drag: 3 });
    }
    for (let i = 0; i < 18; i++) {
      const a = Math.random() * 6.28;
      const s = 5 + Math.random() * 10;
      this.emit({ x, y: y + 0.4, z, vx: Math.cos(a) * s, vy: 2 + Math.random() * 7, vz: Math.sin(a) * s, life: 0.25 + Math.random() * 0.35, size: 0.09, color: 0xffffff, add: 1, gravity: 10 });
    }
  }
  /** 화염 구역: 바닥을 덮는 불꽃과 솟는 연기 기둥. 구역이 늘어도 한 번에 내는 입자는 24개까지다. */
  flames(zones: readonly { x: number; y: number; z: number; r: number; age: number; life: number; on?: object }[], dt: number): void {
    if (!zones.length || (this.flameT -= dt) > 0) return;
    // 프레임이 느려도 불길이 성기지 않게 밀린 몫을 한꺼번에 낸다
    const due = Math.min(4, 1 + Math.floor(-this.flameT / 0.05));
    this.flameT = 0.05;
    for (let i = 0; i < Math.min(24, 8 + zones.length * 4) * due; i++) {
      const q = zones[(this.flameNo = (this.flameNo + 1) % zones.length)]!;
      const [a, k] = [Math.random() * 6.28, Math.sqrt(Math.random())];
      // 차에 붙은 불은 차체 위에 모인다
      const r = q.on ? 1.7 : q.r;
      const [x, z] = [q.x + Math.cos(a) * r * k, q.z + Math.sin(a) * r * k];
      const low = Math.min(1, (q.life - q.age) / 1.2);
      if (i % 4 === 3) this.emit({ x: q.x + (x - q.x) * 0.5, y: q.y + 1.5, z: q.z + (z - q.z) * 0.5, vx: 0.4, vy: 2.4 + Math.random(), vz: 0.2, life: 2.4, size: 0.7, grow: 1.1, color: 0x38322f, alpha: 0.4 * low, drag: 0.5 });
      else this.emit({ x, y: q.y + 0.15, z, vx: Math.random() - 0.5, vy: (1.4 + Math.random() * 2) * (1.2 - k * 0.6), vz: Math.random() - 0.5, life: 0.45 + Math.random() * 0.35, size: (0.75 + Math.random() * 0.55) * low, grow: -0.7, color: i % 2 ? 0xff8a2a : 0xf0501a, alpha: 0.8, add: 0.45, drag: 0.8 });
    }
  }

  update(dt: number, camera: THREE.PerspectiveCamera, viewH: number): void {
    this.burn(dt);
    this.points.material.uniforms.uScale!.value = (viewH * camera.projectionMatrix.elements[5]!) / 2;
    const { pos, vel, dat, rgba, misc } = this;
    let live = false;
    for (let i = 0; i < N; i++) {
      const d = i * 7;
      if (dat[d]! <= 0) continue;
      live = true;
      const life = (dat[d]! -= dt);
      if (life <= 0) {
        misc[i * 4] = 0;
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
      misc[i * 4] = dat[d + 2]! * (1 + dat[d + 3]! * k * 1.6);
      misc[i * 4 + 3] = k;
      rgba[i * 4 + 3] = dat[d + 4]! * Math.min(1, k * 14) * (1 - k * k);
    }
    // 떠 있는 입자가 없으면 올리지도 그리지도 않는다
    this.points.visible = live;
    if (live) for (const a of ['position', 'aColor', 'aMisc'] as const) (this.geo.getAttribute(a) as THREE.BufferAttribute).needsUpdate = true;
    live = false;

    // 예광탄: 총구에서 착탄점까지 빛줄기가 날아간다
    this.tr.forEach((t, i) => {
      if (!t.live) return;
      live = true;
      t.t += dt * 230;
      const headAt = Math.min(t.t + 5 * t.fat, t.len);
      const tail = clamp(t.t - 2, 0, t.len);
      if (tail >= t.len - 0.05) {
        t.live = false;
        this.tracer.setMatrixAt(i, HIDE);
      } else {
        const l = headAt - tail;
        p3.copy(t.from).addScaledVector(t.dir, tail + l / 2);
        const w = (0.018 + p3.distanceTo(camera.position) * 0.0011) * t.fat;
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
      const k = Math.min(1.35, 0.35 + p3.distanceTo(camera.position) * 0.6) * Math.min(1, c.life / 0.3);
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
