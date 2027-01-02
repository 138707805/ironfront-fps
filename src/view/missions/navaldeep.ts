import * as THREE from 'three';
import { ABYSS } from '../../core/environment';
import { mulberry32, type Vec3 } from '../../core/math';
import { bedAt, DEPTH, GOAL, SONAR, type Route } from '../../core/naval3';
import { CROWN, type Last } from '../../core/naval4';
import { ahead, type Spot } from '../../core/navalop';
import { hullMaterial } from '../../render/pbr';
import { AIR, AIR_GLSL, HAZE_GLSL } from '../atmosphere';
import { GeoBuilder, NOISE_GLSL } from '../build';
import { inst, Lights, m4, pos, pose, quat, size } from '../glow';
import { BED, bedGeo, buoyGeo, chargeGeo, decoyGeo, frigateGeo, HATCH, rockGeo, screwGeo, subGeo, torpedoGeo } from '../navalgeo';
import { Trails } from '../trails';

const SEED = 4107;
const tint = new THREE.Color();

/** 밑에서 올려다본 수면: 물결 사이로 빛이 새고, 멀어지면 물빛에 묻힌다 */
function surfaceMaterial(time: { value: number }): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    side: THREE.DoubleSide, uniforms: { uTime: time, uAir: AIR }, transparent: true, depthWrite: false,
    vertexShader: 'varying vec3 vP; void main() { vec4 w = modelMatrix * vec4(position, 1.0); vP = w.xyz; gl_Position = projectionMatrix * viewMatrix * w; }',
    fragmentShader: /* glsl */ `
      ${HAZE_GLSL}${NOISE_GLSL}
      varying vec3 vP; uniform float uTime;
      void main() {
        vec3 ray = vP - cameraPosition;
        vec2 q = vP.xz * 0.05;
        float n = sNoise(q + uTime * 0.22) - sNoise(q * 1.9 - uTime * 0.31 + 5.0);
        float net = pow(1.0 - min(abs(n) * 2.2, 1.0), 4.0);
        float up = clamp(normalize(ray).y, 0.0, 1.0);
        vec3 c = mix(AIR_HIGH_W, vec3(0.86, 1.0, 0.98), net * 0.6 + pow(up, 5.0) * 0.45);
        gl_FragColor = vec4(mix(c, hazeColor(normalize(ray)), hazeAmount(ray)), 0.94);
      }`,
  });
}
/** 수면에서 비스듬히 내려오는 빛줄기 */
function rayMaterial(time: { value: number }, dim: { value: number }): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide, uniforms: { uTime: time, uAir: AIR, uDim: dim },
    vertexShader: /* glsl */ `
      ${AIR_GLSL}
      attribute vec4 aRay; uniform float uTime; uniform float uDim; varying vec2 vUv; varying float vK;
      void main() {
        // 카메라를 따라 접히는 칸 안에 흩어 놓는다
        vec2 c = mod(aRay.xy - cameraPosition.xz + 210.0, 420.0) - 210.0;
        vUv = uv;
        float r = length(c);
        vK = smoothstep(210.0, 120.0, r) * smoothstep(14.0, 60.0, r) * (0.55 + 0.45 * sin(uTime * 0.5 + aRay.w * 6.28)) * smoothstep(-190.0, -20.0, cameraPosition.y) * uDim;
        vec2 side = normalize(vec2(-c.y, c.x) + 1e-3);
        float down = 1.0 - uv.y;
        vec3 p = vec3(c.x + cameraPosition.x, -down * 170.0, c.y + cameraPosition.z);
        p.xz += side * (uv.x - 0.5) * aRay.z * (0.5 + down) + vec2(-0.32, 0.2) * down * 120.0;
        gl_Position = projectionMatrix * viewMatrix * vec4(p, 1.0);
      }`,
    fragmentShader: 'varying vec2 vUv; varying float vK; void main() { float side = 1.0 - abs(vUv.x - 0.5) * 2.0; gl_FragColor = vec4(vec3(0.42, 0.86, 0.88) * side * side * pow(vUv.y, 1.4) * vK * 0.17, 1.0); }',
  });
}
/** 떠다니는 부스러기. 스쳐 가는 빠르기로 배의 움직임이 느껴진다. */
function motes(time: { value: number }, n: number): THREE.Points {
  const rng = mulberry32(SEED + 1);
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(Float32Array.from({ length: n * 3 }, () => rng() * 120), 3));
  const m = new THREE.Points(g, new THREE.ShaderMaterial({
    transparent: true, depthWrite: false, uniforms: { uTime: time, uAir: AIR },
    vertexShader: /* glsl */ `
      ${AIR_GLSL}
      uniform float uTime; varying float vK;
      void main() {
        vec3 p = mod(position + vec3(uTime * 0.7, -uTime * 0.5, 0.0) - cameraPosition + 60.0, 120.0) - 60.0;
        vK = smoothstep(60.0, 34.0, length(p)) * smoothstep(3.0, 12.0, length(p));
        vec4 v = viewMatrix * vec4(p + cameraPosition, 1.0);
        gl_Position = projectionMatrix * v;
        gl_PointSize = clamp(150.0 / max(-v.z, 1.0), 1.0, 5.0);
      }`,
    fragmentShader: `${AIR_GLSL}\nvarying float vK; void main() { float r = length(gl_PointCoord - 0.5); if (r > 0.5) discard; gl_FragColor = vec4(AIR_DUST, vK * 0.42 * (1.0 - r * 2.0)); }`,
  }));
  m.frustumCulled = false;
  m.renderOrder = 4;
  return m;
}
/** 수온약층: 물결치듯 아른거리는 얇은 막 */
function layerMaterial(time: { value: number }): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    side: THREE.DoubleSide, transparent: true, depthWrite: false, uniforms: { uTime: time, uAir: AIR },
    vertexShader: 'varying vec3 vP; void main() { vec4 w = modelMatrix * vec4(position, 1.0); vP = w.xyz; gl_Position = projectionMatrix * viewMatrix * w; }',
    fragmentShader: /* glsl */ `
      ${HAZE_GLSL}${NOISE_GLSL}
      varying vec3 vP; uniform float uTime;
      void main() {
        vec3 ray = vP - cameraPosition;
        float d = length(ray);
        float band = sNoise(vP.xz * vec2(0.03, 0.008) + uTime * 0.09) * 0.6 + sNoise(vP.xz * vec2(0.09, 0.03) - uTime * 0.13) * 0.4;
        gl_FragColor = vec4(AIR_HIGH_W + vec3(0.03, 0.12, 0.13), smoothstep(0.4, 0.8, band) * 0.36 * smoothstep(330.0, 60.0, d) * smoothstep(6.0, 40.0, d) * (1.0 - hazeAmount(ray)));
      }`,
  });
}
/** 쇠고리 만의 잔교: 바닥에서 솟은 기둥 줄과 가로보, 작업등 */
function pierGeo(): THREE.BufferGeometry {
  const b = new GeoBuilder();
  const { x, z } = GOAL.boss;
  for (const s of [-1, 1]) {
    for (let i = -3; i <= 3; i++) {
      const [px, pz] = [x + s * 44, z + i * 34];
      const y = bedAt(px, pz);
      b.cyl({ x: px, y: y / 2 + 2, z: pz, r0: 3, r1: 3.6, h: 8 - y, c: 0x4f5a58, seg: 8 }).b(px - s * 2.4, -44, pz, 1.1, 1.1, 1.1, 0xffd9a0);
    }
    b.b(x + s * 44, -8, z, 9, 4, 226, 0x434e4d).b(x + s * 44, -58, z, 2, 2, 212, 0x3a4443);
  }
  return b.b(x, -4, z - 104, 92, 6, 14, 0x434e4d).build();
}

/** 물속: 바닥과 수면, 빛줄기, 잠수함들과 어뢰. 제3막과 제4막 앞부분이 함께 쓴다. */
export class DeepView {
  readonly group = new THREE.Group();
  readonly trails: Trails;
  private readonly whale = new THREE.Group();
  private readonly screw: THREE.Mesh;
  private readonly crown = new THREE.Group();
  private readonly crownScrew: THREE.Mesh;
  private readonly hatches: THREE.InstancedMesh;
  private readonly surface: THREE.Mesh;
  private readonly layer: THREE.Mesh;
  private readonly pier: THREE.Mesh;
  private readonly hunters: THREE.InstancedMesh;
  private readonly fish: THREE.InstancedMesh;
  private readonly charges: THREE.InstancedMesh;
  private readonly buoys: THREE.InstancedMesh;
  private readonly decoys: THREE.InstancedMesh;
  private readonly waves: THREE.InstancedMesh;
  private readonly lights = new Lights(64);
  private readonly glow: (Vec3 & { s: number })[] = [];
  private readonly alive = new Set<number>();
  private readonly all: THREE.InstancedMesh[];
  /** 빛을 받는 것들과 제 색. 깊이 내려가면 함께 어두워진다. */
  private readonly solids: (readonly [THREE.MeshStandardMaterial | THREE.MeshLambertMaterial, THREE.Color])[];
  private readonly rays = { value: 1 };
  private fog: number = ABYSS.fog;

  constructor(private readonly time: { value: number }, mobile: boolean) {
    const { group } = this;
    this.trails = new Trails(mobile ? 500 : 800);
    const hull = hullMaterial();
    const plain = new THREE.MeshLambertMaterial({ vertexColors: true, emissive: 0x0a1418 });
    const flatSheet = new THREE.PlaneGeometry(2600, 2600).rotateX(-Math.PI / 2);
    this.surface = new THREE.Mesh(flatSheet, surfaceMaterial(time));
    this.layer = new THREE.Mesh(flatSheet, layerMaterial(time));
    this.layer.renderOrder = 1;
    const [ground, stone] = [new THREE.MeshLambertMaterial({ vertexColors: true }), new THREE.MeshLambertMaterial({ color: 0x55645f })];
    this.solids = [hull, plain, ground, stone].map((m) => [m, m.color.clone()] as const);
    const bed = new THREE.Mesh(mobile ? bedGeo(34, 56) : bedGeo(52, 84), ground);
    // 바위: 바닥에 반쯤 묻힌다
    const rng = mulberry32(SEED);
    const n = mobile ? 70 : 130;
    const rocks = inst(rockGeo(), stone, n, group);
    for (let i = 0; i < n; i++) {
      const [x, z, s] = [(rng() - 0.5) * BED.half * 1.7, BED.z0 + rng() * (BED.z1 - BED.z0), 5 + rng() ** 2 * 26];
      rocks.setMatrixAt(i, m4.compose(pos.set(x, bedAt(x, z) + s * 0.15, z), quat.setFromAxisAngle(size.set(0, 1, 0), rng() * 6.28), size.set(s * (0.8 + rng() * 0.6), s, s * (0.8 + rng() * 0.6))));
    }
    rocks.count = n;
    this.screw = new THREE.Mesh(screwGeo(), hull);
    this.screw.position.z = 38.6;
    this.screw.scale.setScalar(3.1);
    this.whale.add(new THREE.Mesh(subGeo('whale'), hull), this.screw);
    this.crownScrew = new THREE.Mesh(this.screw.geometry, hull);
    this.crownScrew.position.z = 78;
    this.crownScrew.scale.setScalar(5.2);
    this.crown.add(new THREE.Mesh(subGeo('crown'), hull), this.crownScrew);
    this.whale.rotation.order = this.crown.rotation.order = 'YXZ';
    this.whale.traverse((o) => void (o.castShadow = true));
    // 열린 발사관의 불빛 셋. 부서지면 꺼진다.
    this.hatches = inst(new THREE.CylinderGeometry(2.3, 2.3, 0.3, 20), new THREE.MeshBasicMaterial({ toneMapped: false }), 3, this.crown);
    this.pier = new THREE.Mesh(pierGeo(), plain);
    this.hunters = inst(frigateGeo(), hull, 5, group);
    this.fish = inst(torpedoGeo(), plain, 12, group);
    this.charges = inst(chargeGeo(), plain, 14, group);
    this.buoys = inst(buoyGeo(), plain, 6, group);
    this.decoys = inst(decoyGeo(), plain, 8, group);
    this.waves = inst(new THREE.TorusGeometry(1, 0.012, 4, 80).rotateX(Math.PI / 2), new THREE.MeshBasicMaterial({ transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, fog: false, toneMapped: false }), 14, group);
    this.all = [this.hunters, this.fish, this.charges, this.buoys, this.decoys, this.waves];
    // 빛줄기는 인스턴스마다 자리를 품은 판
    const rays = new THREE.InstancedBufferGeometry();
    const plane = new THREE.PlaneGeometry(1, 1);
    rays.index = plane.index;
    rays.attributes.position = plane.attributes.position!;
    rays.attributes.uv = plane.attributes.uv!;
    rays.setAttribute('aRay', new THREE.InstancedBufferAttribute(Float32Array.from({ length: 26 * 4 }, (_, i) => (i % 4 < 2 ? rng() * 420 : i % 4 === 2 ? 14 + rng() * 34 : rng())), 4));
    rays.instanceCount = 26;
    const shafts = new THREE.Mesh(rays, rayMaterial(time, this.rays));
    shafts.frustumCulled = false;
    shafts.renderOrder = 3;
    group.add(this.surface, this.layer, bed, shafts, motes(time, mobile ? 260 : 520), this.trails.mesh, this.lights.mesh, this.whale, this.crown, this.pier);
  }

  reset(): void {
    this.trails.clear();
  }
  private begin(): void {
    for (const m of this.all) m.count = 0;
    this.glow.length = 0;
    this.alive.clear();
  }
  private put(m: THREE.InstancedMesh, p: Vec3, yaw: number, pitch = 0, bank = 0, s = 1): void {
    if (m.count < m.instanceMatrix.count) m.setMatrixAt(m.count++, pose(p, yaw, pitch, bank, s));
  }
  /** 퍼지는 소나 물결 */
  private wave(p: Vec3, r: number, color: number, k: number): void {
    if (this.waves.count >= this.waves.instanceMatrix.count || k <= 0) return;
    this.waves.setMatrixAt(this.waves.count, m4.makeScale(r, r * 0.4, r).setPosition(p.x, p.y, p.z));
    this.waves.setColorAt(this.waves.count++, tint.setHex(color).multiplyScalar(k));
  }
  private dive(o: THREE.Object3D, screw: THREE.Mesh, p: Spot & { yaw: number }, y: number, pitch: number, bank: number, spin: number): void {
    o.position.set(p.x, y, p.z);
    o.rotation.set(pitch, p.yaw, bank);
    screw.rotation.z += spin;
  }
  private torpedo(id: number, f: Vec3 & { yaw: number }, foe: boolean): void {
    this.put(this.fish, f, f.yaw, 0, 0, 1.7);
    this.alive.add(id);
    this.trails.lay(id, 'bubble', { x: f.x + Math.sin(f.yaw) * 5, y: f.y, z: f.z + Math.cos(f.yaw) * 5 }, 3);
    this.glow.push({ x: f.x + Math.sin(f.yaw) * 5, y: f.y, z: f.z + Math.cos(f.yaw) * 5, s: foe ? 6 : 3.4 });
  }
  private end(dt: number, height: number, camera: THREE.Camera): void {
    for (const m of this.all) {
      m.visible = m.count > 0;
      m.instanceMatrix.needsUpdate = true;
    }
    if (this.waves.instanceColor) this.waves.instanceColor.needsUpdate = true;
    for (const m of [this.surface, this.layer]) m.position.set(camera.position.x, m === this.layer ? -DEPTH.layer : 0, camera.position.z);
    this.trails.forget(this.alive);
    this.trails.update(dt);
    // 불빛도 안개만큼 묻힌다. 멀면 아예 보이지 않는다.
    const { x, y, z } = camera.position;
    const seen = this.glow.map((p) => ({ ...p, s: p.s * Math.exp(-((Math.hypot(p.x - x, p.y - y, p.z - z) * this.fog) ** 2)) })).filter((p) => p.s > 0.5);
    this.lights.update(seen, height);
  }
  /** 그 깊이의 흐림과 어두움을 입힌다 */
  private dusk(fog: number, dim: number): void {
    this.fog = fog;
    this.rays.value = (ABYSS.fog / fog) ** 2;
    for (const [m, base] of this.solids) m.color.copy(base).multiplyScalar(dim);
  }
  /** 뱃머리의 전조등과 사령탑의 등: 어두운 물에서 배의 앞뒤를 알려 준다 */
  private lamps(p: Spot & { yaw: number }, y: number): void {
    const [bow, tail] = [ahead(p, p.yaw, 39), ahead(p, p.yaw, -34)];
    this.glow.push({ x: bow.x, y: y + 1, z: bow.z, s: 3.4 }, { x: tail.x, y: y + 5, z: tail.z, s: 1.6 });
  }
  private boss(p: Spot & { yaw: number }, y: number, open: readonly boolean[], heat: number): void {
    this.dive(this.crown, this.crownScrew, p, y, 0, 0, 0.004);
    this.hatches.count = 0;
    open.forEach((on, i) => {
      if (!on) return;
      const flick = 0.75 + Math.sin(this.time.value * (4 + heat * 14) + i * 2) * 0.25;
      this.hatches.setMatrixAt(this.hatches.count, m4.makeTranslation(0, HATCH.y - 0.6, (i - 1) * HATCH.gap));
      this.hatches.setColorAt(this.hatches.count++, tint.setRGB(1.5 * flick, (0.5 - heat * 0.34) * flick, 0.12));
      const q = ahead(p, p.yaw, (1 - i) * HATCH.gap);
      if (heat > 0) this.glow.push({ x: q.x, y: y + HATCH.y + 1, z: q.z, s: (9 + heat * 12) * flick });
    });
    this.hatches.instanceMatrix.needsUpdate = true;
    if (this.hatches.instanceColor) this.hatches.instanceColor.needsUpdate = true;
  }

  /* ---------- 제3막 ---------- */
  route(g: Route, dt: number, height: number, camera: THREE.Camera, murk: { fog: number; dim: number }): void {
    this.begin();
    this.dusk(murk.fog, murk.dim);
    const { me } = g;
    const dive = g.crash.left ? -0.42 : me.climb * 0.16;
    this.pitch += (dive - this.pitch) * Math.min(1, dt * 1.6);
    this.bank += (me.turn * 0.12 * Math.min(1, me.v / 9) - this.bank) * Math.min(1, dt * 1.4);
    this.dive(this.whale, this.screw, me, -me.y, this.pitch, this.bank, dt * (1.5 + me.v * 0.9));
    this.lamps(me, -me.y);
    if (me.v > 9) this.wash(me, -me.y);
    this.pier.visible = this.crown.visible = me.z < -900;
    this.layer.visible = true;
    if (this.crown.visible) {
      const { x, z } = GOAL.boss;
      this.boss({ ...GOAL.boss, yaw: 0.06 }, -GOAL.boss.y, [true, true, true], 0);
      // 잔교의 작업등과 선체를 따라 늘어선 등: 흐린 물에서 덩치를 읽게 한다
      for (const s of [-1, 1]) for (let i = -3; i <= 3; i++) {
        this.glow.push({ x: x + s * 41, y: -44, z: z + i * 34, s: 9 });
        if (i > -3) this.glow.push({ x: x + s * 12.5, y: -GOAL.boss.y + 2, z: z + i * 24 - 12, s: 4 });
      }
    }
    for (const h of g.hunters) {
      if (h.state === 'sunk') {
        // 두 동강 나며 가라앉는다
        if (h.t < 34) this.put(this.hunters, { x: h.x, y: -h.t * 9, z: h.z }, h.yaw, -Math.min(1.1, h.t * 0.09), Math.min(0.8, h.t * 0.07));
        continue;
      }
      this.put(this.hunters, { x: h.x, y: Math.sin(this.time.value * 0.7 + h.id) * 0.8, z: h.z }, h.yaw, 0, Math.sin(this.time.value * 0.9 + h.id) * 0.04);
      this.alive.add(h.id);
      this.trails.lay(h.id, 'bubble', { x: h.x + Math.sin(h.yaw) * 58, y: -3, z: h.z + Math.cos(h.yaw) * 58 }, 7);
      if (h.wave >= 0) this.wave({ x: h.x, y: -h.wave * 0.42, z: h.z }, Math.max(8, h.wave), h.state === 'hunt' ? 0xff5a3c : 0xffb060, 0.8 * (1 - h.wave / 610));
      this.glow.push({ x: h.x, y: -4, z: h.z, s: h.state === 'hunt' ? 14 : 6 });
    }
    for (const b of g.buoys) {
      this.put(this.buoys, { x: b.x, y: -0.4, z: b.z }, b.x);
      this.wave({ x: b.x, y: -48, z: b.z }, 6 + ((b.t * 34) % 90), 0x9fe0ff, 0.5 * (1 - ((b.t * 34) % 90) / 90));
      this.glow.push({ x: b.x, y: -48, z: b.z, s: 5 });
    }
    for (const c of g.charges) {
      if (c.wait > 0) continue;
      this.put(this.charges, c, c.x, c.y * 0.05, 0, 2.4);
      this.alive.add(5000 + Math.round(c.x * 7 + c.z * 3));
      this.trails.lay(5000 + Math.round(c.x * 7 + c.z * 3), 'bubble', { x: c.x, y: c.y + 2, z: c.z }, 4);
      this.glow.push({ x: c.x, y: c.y, z: c.z, s: 5 });
    }
    for (const p of g.puppets) this.puppet(p, p.t);
    for (const f of g.fish) this.torpedo(f.id, f, false);
    for (const e of g.eels) this.torpedo(e.id + 3000, e, true);
    // 우리 핑: 배에서 퍼져 나가는 세 겹의 물결
    if (g.wave >= 0) for (const lag of [0, 40, 80]) this.wave({ x: me.x, y: -me.y, z: me.z }, Math.max(4, g.wave - lag), 0x6affd8, (1 - g.wave / (SONAR.range * 1.1)) * (1 - lag / 120));
    this.end(dt, height, camera);
  }
  private pitch = 0;
  private bank = 0;
  /** 기만기: 거품을 뿜으며 소리를 낸다 */
  private puppet(p: Vec3, t: number): void {
    this.put(this.decoys, p, t, Math.sin(t * 2) * 0.3, 0, 1.6);
    this.wave(p, 4 + ((t * 40) % 70), 0xffe08a, 0.8 * (1 - ((t * 40) % 70) / 70));
    this.glow.push({ ...p, s: 7 + Math.sin(t * 17) * 2 });
  }
  /** 스크루의 거품 */
  private wash(p: Spot & { yaw: number }, y: number): void {
    const q = ahead(p, p.yaw, -40);
    this.alive.add(1);
    this.trails.lay(1, 'bubble', { x: q.x, y, z: q.z }, 5);
  }

  /* ---------- 제4막의 물속 ---------- */
  last(g: Last, dt: number, height: number, camera: THREE.Camera): void {
    this.begin();
    this.dusk(ABYSS.fog, 1);
    const { me, boss } = g;
    this.bank += (me.turn * 0.1 - this.bank) * Math.min(1, dt * 1.4);
    this.pitch = 0;
    this.dive(this.whale, this.screw, me, -me.y, 0, this.bank, dt * (1.5 + me.v * 0.9));
    this.lamps(me, -me.y);
    this.pier.visible = this.layer.visible = false;
    this.crown.visible = true;
    this.boss(boss, -CROWN.y, boss.tubes, 1 - Math.min(1, g.left / 90) * 0.8);
    for (const c of g.chaff) this.puppet(c, c.t);
    for (const l of g.lures) this.puppet(l, l.t);
    for (const f of g.fish) this.torpedo(f.id, f, false);
    for (const e of g.eels) this.torpedo(e.id + 3000, e, true);
    this.end(dt, height, camera);
  }
}
