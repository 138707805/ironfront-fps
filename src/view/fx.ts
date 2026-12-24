import * as THREE from 'three';
import { clamp } from '../core/math';
import { HAZE_GLSL } from './atmosphere';
import { bulletHole, scorch, softDot, starFlash } from './textures';

const N = 1500;
const TRACERS = 72;
const HOLES = 150;
const SCORCHES = 14;
const CHUNKS = 90;
const FLASHES = 14;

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
  private readonly ch = Array.from({ length: CHUNKS }, () => ({ p: new THREE.Vector3(), v: new THREE.Vector3(), r: new THREE.Vector3(), w: 0, s: new THREE.Vector3(), floor: 0, life: 0 }));
  private chHead = 0;

  private readonly flashes: { s: THREE.Sprite; life: number }[] = [];
  private flHead = 0;
  private readonly muzzleLight = new THREE.PointLight(0xffb25a, 0, 14, 1.8);
  private readonly blastLight = new THREE.PointLight(0xff9440, 0, 42, 1.4);
  private readonly blasts: { ring: THREE.Mesh; t: number }[] = [];
  private blHead = 0;

  constructor() {
    const g = this.geo;
    const dyn = (a: Float32Array, n: number): THREE.BufferAttribute => new THREE.BufferAttribute(a, n).setUsage(THREE.DynamicDrawUsage);
    g.setAttribute('position', dyn(this.pos, 3));
    g.setAttribute('aColor', dyn(this.rgba, 4));
    g.setAttribute('aMisc', dyn(this.misc, 2));
    this.points = new THREE.Points(g, new THREE.ShaderMaterial({
      transparent: true, depthWrite: false,
      blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneMinusSrcAlphaFactor,
      uniforms: { map: { value: softDot() }, uScale: { value: 600 } },
      vertexShader: /* glsl */ `
        attribute vec4 aColor; attribute vec2 aMisc; varying vec4 vC; varying float vAdd; varying vec3 vRay; uniform float uScale;
        void main() {
          vec4 mv = modelViewMatrix * vec4(position, 1.0);
          vC = aColor; vAdd = aMisc.y; vRay = position - cameraPosition;
          gl_Position = projectionMatrix * mv;
          gl_PointSize = aMisc.x <= 0.0 ? 0.0 : clamp(aMisc.x * uScale / max(0.1, -mv.z), 1.0, 420.0);
          // 화면을 덮을 만큼 가까운 연기는 옅게
          vC.a *= smoothstep(0.25, 1.6, -mv.z);
        }`,
      fragmentShader: /* glsl */ `
        ${HAZE_GLSL}
        uniform sampler2D map; varying vec4 vC; varying float vAdd; varying vec3 vRay;
        void main() {
          float a = texture2D(map, gl_PointCoord).a;
          a = mix(smoothstep(0.02, 0.5, a), a * 1.6, vAdd) * vC.a;
          float d = length(vRay) * 0.0058;
          vec3 c = mix(vC.rgb, hazeColor(normalize(vRay)), (1.0 - exp(-d * d)) * (1.0 - vAdd));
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

    const star = starFlash();
    for (let i = 0; i < FLASHES; i++) {
      const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: star, blending: THREE.AdditiveBlending, depthWrite: false, transparent: true, toneMapped: false, fog: false }));
      s.visible = false;
      this.flashes.push({ s, life: 0 });
      this.group.add(s);
    }
    const ringGeo = new THREE.RingGeometry(0.86, 1, 48).rotateX(-Math.PI / 2);
    for (let i = 0; i < 4; i++) {
      const ring = new THREE.Mesh(ringGeo, new THREE.MeshBasicMaterial({ color: 0xffd9a0, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide, toneMapped: false, fog: false }));
      ring.visible = false;
      this.group.add(ring);
      this.blasts.push({ ring, t: 9 });
    }
    this.group.add(this.muzzleLight, this.blastLight);
  }

  private inst(g: THREE.BufferGeometry, m: THREE.Material, n: number): THREE.InstancedMesh {
    const i = new THREE.InstancedMesh(g, m, n);
    for (let k = 0; k < n; k++) {
      i.setMatrixAt(k, HIDE);
      i.setColorAt(k, col.setScalar(1));
    }
    i.frustumCulled = false;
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
    this.misc[i * 2 + 1] = e.add ?? 0;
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
    mesh.instanceMatrix.needsUpdate = true;
  }

  impact(x: number, y: number, z: number, nx: number, ny: number, nz: number, kind: string): void {
    n3.set(nx, ny, nz);
    if (kind === 'flesh') {
      // 피격 스파크 (유혈 표현 없음)
      for (let i = 0; i < 7; i++) {
        this.emit({ x, y, z, vx: nx * 2 + rnd(2.6), vy: 1.4 + rnd(2), vz: nz * 2 + rnd(2.6), life: 0.16 + Math.random() * 0.2, size: 0.07, color: 0xffe2a0, add: 1, gravity: 9 });
      }
      this.emit({ x, y, z, life: 0.28, size: 0.25, grow: 1.6, color: 0xd8c4ae, alpha: 0.45 });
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

  debris(x: number, y: number, z: number, nx: number, ny: number, nz: number, color: number, n: number, size: number, power = 3): void {
    for (let i = 0; i < n; i++) {
      const c = this.ch[this.chHead]!;
      c.p.set(x, y, z);
      c.v.set(nx * power + rnd(power * 0.7), ny * power + Math.random() * power, nz * power + rnd(power * 0.7));
      c.r.set(rnd(), rnd(), rnd()).normalize();
      c.w = 6 + Math.random() * 12;
      c.s.set(size * (0.6 + Math.random()), size * (0.6 + Math.random()), size * (0.6 + Math.random()));
      c.floor = 0;
      c.life = 1.6;
      this.chunk.setColorAt(this.chHead, col.setHex(color));
      this.chunk.instanceColor!.needsUpdate = true;
      this.chHead = (this.chHead + 1) % CHUNKS;
    }
  }

  /** 탄피 배출 */
  casing(p: THREE.Vector3, right: THREE.Vector3, floor: number, shell: boolean): void {
    const c = this.ch[this.chHead]!;
    c.p.copy(p);
    c.v.copy(right).multiplyScalar(2 + Math.random()).add(p3.set(0, 1.8 + Math.random(), 0));
    c.r.set(rnd(), rnd(), rnd()).normalize();
    c.w = 22;
    if (shell) c.s.set(0.028, 0.028, 0.075);
    else c.s.set(0.014, 0.014, 0.045);
    c.floor = floor;
    c.life = 1.5;
    this.chunk.setColorAt(this.chHead, col.setHex(shell ? 0xc23a26 : 0xe8b64a));
    this.chunk.instanceColor!.needsUpdate = true;
    this.chHead = (this.chHead + 1) % CHUNKS;
  }

  muzzle(p: THREE.Vector3, size: number, light: boolean): void {
    const f = this.flashes[this.flHead]!;
    this.flHead = (this.flHead + 1) % FLASHES;
    f.s.position.copy(p);
    f.s.scale.setScalar(size * (0.8 + Math.random() * 0.5));
    f.s.material.rotation = Math.random() * 6.28;
    f.s.visible = true;
    f.life = 0.05;
    this.emit({ x: p.x, y: p.y, z: p.z, vy: 0.5, life: 0.4, size: 0.14, grow: 1.3, color: 0xcabfb4, alpha: 0.28, drag: 2 });
    if (light) {
      this.muzzleLight.position.copy(p);
      this.muzzleLight.intensity = 26;
    }
  }

  explosion(x: number, y: number, z: number, onGround: boolean): void {
    const b = this.blasts[this.blHead]!;
    this.blHead = (this.blHead + 1) % this.blasts.length;
    b.t = 0;
    b.ring.position.set(x, y + 0.12, z);
    this.blastLight.position.set(x, y + 1.6, z);
    this.blastLight.intensity = 260;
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
      this.emit({ x, y: y + 0.4, z, vx: Math.cos(a) * s, vy: 1 + Math.random() * 6, vz: Math.sin(a) * s, life: 0.24 + Math.random() * (hot ? 0.16 : 0.36), size: hot ? 0.8 : 1, grow: 1.5, color: hot ? 0xffc861 : i % 2 ? 0xff7420 : 0xd8431a, alpha: 0.6, add: 0.4, drag: 4 });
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

  update(dt: number, camera: THREE.PerspectiveCamera, viewH: number): void {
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
    for (const a of ['position', 'aColor', 'aMisc'] as const) (this.geo.getAttribute(a) as THREE.BufferAttribute).needsUpdate = true;

    // 예광탄: 총구에서 착탄점까지 빛줄기가 날아간다
    this.tr.forEach((t, i) => {
      if (!t.live) return;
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

    this.ch.forEach((c, i) => {
      if (c.life <= 0) return;
      c.life -= dt;
      c.v.y -= 14 * dt;
      c.p.addScaledVector(c.v, dt);
      const lo = c.floor + c.s.y / 2;
      if (c.p.y < lo) {
        c.p.y = lo;
        c.v.multiplyScalar(0.45);
        c.v.y = Math.abs(c.v.y);
        c.w *= 0.5;
      }
      q.setFromAxisAngle(c.r, c.life * c.w);
      this.chunk.setMatrixAt(i, c.life <= 0 ? HIDE : m4.compose(c.p, q, s3.copy(c.s).multiplyScalar(Math.min(1, c.life * 4))));
      this.chunk.instanceMatrix.needsUpdate = true;
    });

    for (const f of this.flashes) {
      if (!f.s.visible) continue;
      f.life -= dt;
      if (f.life <= 0) f.s.visible = false;
    }
    this.muzzleLight.intensity *= Math.exp(-dt * 28);
    this.blastLight.intensity *= Math.exp(-dt * 7);
    for (const b of this.blasts) {
      b.t += dt;
      b.ring.visible = b.t < 0.5;
      b.ring.scale.setScalar(0.5 + 9 * (1 - Math.pow(1 - Math.min(1, b.t / 0.5), 3)));
      (b.ring.material as THREE.MeshBasicMaterial).opacity = Math.max(0, 1 - b.t / 0.5) * 0.85;
    }
  }
}

function decalMat(map: THREE.Texture): THREE.Material {
  return new THREE.MeshLambertMaterial({ map, transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -4 });
}
