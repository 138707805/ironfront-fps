import * as THREE from 'three';
import { rampAngle } from '../core/assaultcar';
import { AT, type Landfall } from '../core/landfall';
import { CRAFT, CRAFTS } from '../core/landing';
import { POOL, waveClock } from '../core/landingwave';
import { SHORE, WRECKS } from '../core/landmap';
import type { Coast } from '../core/layout';
import type { FirstWave } from '../core/firstwave';
import { NESTS, type Post } from '../core/resistance';
import { damp, yawTo } from '../core/math';
import type { Sim } from '../core/sim';
import { CHOP_GLSL, MIRROR_GLSL, WAVE_GLSL } from '../render/ocean';
import { AIR, AIR_GLSL, HAZE_GLSL } from './atmosphere';
import { GeoBuilder, NOISE_GLSL } from './build';
import { CabinView, carGeo, carRampGeo, type CabinLight } from './assaultcar';
import { LandingWaveView } from './landingwave';
import { Searchlights } from './searchlights';

const SPLASHES = 6;
const SPLASH_SEC = 1.9;
const HIDE = new THREE.Matrix4().makeScale(0, 0, 0);
const m4 = new THREE.Matrix4();
const hull = new THREE.Matrix4();
const euler = new THREE.Euler();
const quat = new THREE.Quaternion();
const pos = new THREE.Vector3();
const one = new THREE.Vector3(1, 1, 1);
const at = (x: number, y: number, z: number, rx = 0, ry = 0, rz = 0): THREE.Matrix4 => m4.compose(pos.set(x, y, z), quat.setFromEuler(euler.set(rx, ry, rz)), one);

/** 가까운 물가는 촘촘하고 먼바다로 갈수록 성긴 격자 */
function seaGeo(): THREE.BufferGeometry {
  const xs: number[] = [];
  for (let x = SHORE + 11; x > SHORE - 34; x -= 1.4) xs.push(x);
  for (let x = SHORE - 34, d = 3; x > -760; x -= d *= 1.5) xs.push(x);
  const half: number[] = [];
  for (let z = 1.5; z < 72; z += 3) half.push(z);
  for (let z = 72, d = 10; z < 620; z += d *= 1.7) half.push(z);
  const zs = [...half.map((z) => -z).reverse(), ...half];
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(xs.flatMap((x) => zs.flatMap((z) => [x, 0, z])), 3));
  const idx: number[] = [];
  for (let i = 0; i < xs.length - 1; i++) {
    for (let j = 0; j < zs.length - 1; j++) {
      const a = i * zs.length + j;
      const b = a + zs.length;
      idx.push(a, b, a + 1, b, b + 1, a + 1);
    }
  }
  g.setIndex(idx);
  return g;
}

/**
 * 얕은 바다 한 장: 물가로 밀려와 터지는 뾰족한 쇄파와 게르스트너 잔물결, 밀려오는 거품 띠, 물가 거품,
 * 물이 빠진 뒤 하늘을 비추는 젖은 모래. 물가선은 uSwell(파도 소리와 같은 박자)을 따라 오르내린다.
 */
function seaMaterial(time: { value: number }, swell: { value: number }): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    transparent: true, depthWrite: false,
    uniforms: { uTime: time, uSwell: swell, uAir: AIR },
    vertexShader: /* glsl */ `
      ${AIR_GLSL}
      ${WAVE_GLSL}
      ${CHOP_GLSL}
      varying vec3 vP; varying float vH; varying float vBreak; varying vec2 vShore;
      uniform float uTime, uSwell;
      void main() {
        vec3 p = position;
        float off = max(${SHORE.toFixed(1)} - p.x, 0.0);
        float sea = smoothstep(2.0, 24.0, off);
        // 물가로 밀려오는 쇄파: 해안과 나란한 마루가 뾰족해지며 나아간다
        float phase = p.x * 0.46 + uTime * 1.25 + sin(p.z * 0.075 + uTime * 0.11) * 1.7;
        float swellA = sin(phase);
        float swellB = sin(p.x * 0.23 - p.z * 0.19 + uTime * 0.85);
        float sharp = pow(0.5 + 0.5 * swellA, 2.4) * 2.0 - 0.32;
        float amp = (0.06 + 0.3 * sea) * (0.65 + 0.35 * uSwell);
        float h = (sharp * 0.64 + swellB * 0.36) * amp;
        // 마루 쪽으로 물을 당긴다
        p.x += cos(phase) * amp * 0.9 * sea;
        // 게르스트너 잔물결: 가로 변위와 높이를 함께 더한다
        float k = GFX_WAVE * smoothstep(1.0, 14.0, off);
        vec4 cw = chopWave(p.xz * 1.12, uTime);
        p.xz += chopPull(p.xz * 1.12, uTime) * 0.55 * k;
        h += cw.x * 0.55 * k;
        // 먼바다의 너울. 격자가 성긴 끝에서는 눕힌다.
        h += oceanWave(p.xz * 1.7, uTime).x * 0.4 * GFX_WAVE * smoothstep(12.0, 46.0, off) * (1.0 - smoothstep(110.0, 220.0, off)) * (1.0 - smoothstep(80.0, 160.0, abs(position.z)));
        vP = vec3(p.x, 0.11 + uSwell * 0.05 + h, p.z);
        vH = h;
        vShore = vec2(phase, off);
        // 부서지는 쇄파 띠: 마루가 뾰족한데 물이 얕은 3~24m에서 크게 터진다
        vBreak = sharp * smoothstep(1.2, 3.4, off) * (1.0 - smoothstep(15.0, 30.0, off));
        gl_Position = projectionMatrix * viewMatrix * vec4(vP, 1.0);
      }`,
    fragmentShader: /* glsl */ `
      ${HAZE_GLSL}
      ${NOISE_GLSL}
      ${WAVE_GLSL}
      ${CHOP_GLSL}
      ${MIRROR_GLSL}
      varying vec3 vP; varying float vH; varying float vBreak; varying vec2 vShore;
      uniform float uTime, uSwell;
      void main() {
        vec3 ray = vP - cameraPosition;
        float dist = length(ray);
        vec3 V = ray / dist;
        // 물가에서 바다 쪽으로 얼마나 들어왔는지(m). 음수면 물이 막 지나간 모래다.
        float line = ${SHORE.toFixed(1)} + (uSwell - 0.5) * 3.4 + (sNoise(vec2(vP.z * 0.17, uTime * 0.07)) - 0.5) * 5.0 + (sNoise(vec2(vP.z * 0.9, uTime * 0.2)) - 0.5) * 0.9;
        float d = line - vP.x;
        float calm = 1.0 - smoothstep(30.0, 160.0, dist);
        vec2 uv = vP.xz * vec2(0.55, 0.34);
        // 물결을 세로로 눌러 둥근 얼룩이 아니라 해안과 나란한 잔물결로 보이게 한다
        float a = sNoise(uv * vec2(2.6, 0.9) + vec2(uTime * 0.7, uTime * 0.1)) - 0.5;
        float b = sNoise(uv * vec2(7.4, 2.6) + vec2(uTime * 1.3, -uTime * 0.25)) - 0.5;
        b += (sNoise(uv * vec2(17.0, 6.5) + vec2(uTime * 1.9, uTime * 0.6)) - 0.5) * calm * 0.8;
        // 쇄파 마루의 기울기와 거친 물결의 기울기
        float slope = cos(vShore.x) * 0.16 * smoothstep(1.0, 18.0, d);
        vec4 cw = chopWave(vP.xz * 1.12, uTime);
        float deep = smoothstep(0.0, 26.0, d);
        vec3 N = normalize(vec3((a * 0.62 + b) * 0.3 * (0.35 + 0.65 * calm) + slope - cw.y * 1.1 * deep, 1.0, (a * 0.36 - b * 0.55) * 0.16 * (0.35 + 0.65 * calm) - cw.z * 1.1 * deep));
        // 공용 파도: 깊은 쪽으로 갈수록 너울의 기울기가 얹힌다
        float sea = min(GFX_WAVE, 1.0);
        vec3 w = oceanWave(vP.xz * 1.7, uTime) * smoothstep(8.0, 46.0, d) * GFX_WAVE;
        N = normalize(N + vec3(-w.y, 0.0, -w.z) * 1.5 * (1.0 - smoothstep(200.0, 700.0, dist) * 0.7));
        vec3 R = reflect(V, N);
        R.y = abs(R.y);
        float fres = mix(0.05 + 0.95 * pow(1.0 - max(dot(-V, N), 0.0), 4.0), seaFresnel(dot(-V, N)), sea * 0.6);
        vec3 sky = mix(mix(hazeColor(R), AIR_WATER_SKY, smoothstep(0.06, 0.6, R.y)), seaMirror(R, uTime), sea * smoothstep(4.0, 30.0, d));
        // 물빛: 얕은 물은 바닥이 비쳐 따뜻하고, 깊은 물은 푸르며, 마루는 빛이 비친다
        vec3 body = mix(AIR_WATER_DEEP * vec3(1.9, 1.75, 1.35) + AIR_WATER_SKY * 0.08, AIR_WATER_DEEP * vec3(1.25, 1.5, 1.42) + AIR_WATER_SKY * 0.05, deep);
        body += AIR_WATER_SKY * 0.09 * smoothstep(0.3, 1.1, vH) * deep;
        vec3 c = mix(body, sky, fres);
        c += mix(AIR_GLINT * (pow(max(dot(R, SUN), 0.0), 140.0) + pow(max(dot(R, SUN), 0.0), 18.0) * 0.12), seaGlint(R, sNoise(vP.xz * 1.9 + uTime * 1.2) * calm), sea * 0.7);
        // 거품: 물가의 레이스, 밀려와 터지는 쇄파의 흰 띠, 잔물결의 거품
        float lace = sNoise(vP.xz * 1.9 + vec2(uTime * 0.25, 0.0)) * 0.6 + sNoise(vP.xz * 4.7 - vec2(uTime * 0.2, 0.0)) * 0.4;
        float rim = smoothstep(-0.15, 0.12, d) * smoothstep(1.9, 0.1, d);
        float rush = smoothstep(0.52, 0.9, 0.5 + 0.5 * sin(vShore.x)) * smoothstep(0.4, 0.62, lace + 0.1);
        float crest = clamp(vBreak, 0.0, 1.0) * rush;
        float spume = smoothstep(0.55, 0.78, lace) * smoothstep(0.9, 1.25, vH + (lace - 0.5) * 0.5) * deep;
        float foam = clamp(rim * smoothstep(0.24, 0.5, lace) + crest * 0.95 + spume * 0.8 + 0.3 * smoothstep(0.86, 0.97, 1.0 - abs(lace - 0.5) * 2.0) * smoothstep(10.0, 1.0, d) * step(0.0, d), 0.0, 1.0);
        // 먼바다의 흰 물마루
        foam = max(foam, smoothstep(0.75, 1.2, w.x + (lace - 0.5) * 0.9) * smoothstep(0.5, 0.68, lace * 0.45 + sNoise(vP.xz * vec2(3.2, 8.0) + uTime * 0.3) * 0.55) * (1.0 - smoothstep(180.0, 520.0, dist)) * 0.8);
        c = mix(c, AIR_FOAM * (0.9 + 0.1 * fres), foam * 0.9);
        float wet = smoothstep(-7.5, -0.6, d) * (1.0 - step(0.0, d));
        float alpha = d > 0.0 ? mix(0.42 + fres * 0.45, 1.0, smoothstep(0.5, 19.0, d)) : wet * (0.16 + fres * 0.6);
        c = mix(c, hazeColor(V), hazeAmount(ray));
        gl_FragColor = vec4(c, max(alpha, foam * 0.94));
      }`,
  });
}

/** 방벽 위 기관총 진지: 바다 쪽으로 굽은 모래주머니 세 줄과 탄약통. 원점은 방벽 윗면, 총구는 -x. */
function nestGeo(): THREE.BufferGeometry {
  const b = new GeoBuilder(true, 0.4);
  for (let row = 0; row < 3; row++) {
    for (let i = 0; i < 9 - row; i++) {
      const a = ((i + row * 0.5) / 8 - 0.5) * 2.5;
      b.b(-Math.cos(a) * 1.12 + 0.3, 0.1 + row * 0.19, Math.sin(a) * 1.35, 0.3, 0.2, 0.48, (i + row) % 2 ? 0xa58c62 : 0x8f7852, 0, a, 0);
    }
  }
  return b.b(0.35, 0.14, 0.95, 0.42, 0.28, 0.22, 0x4a5238).b(0.4, 0.12, -0.9, 0.36, 0.24, 0.2, 0x4a5238).b(-0.5, 0.62, 0, 0.1, 0.1, 0.34, 0x2a2d31).build();
}

/** 가시 철조망 한 토막(1m): 나선 두 가닥과 말뚝 */
function wireGeo(): THREE.BufferGeometry {
  const b = new GeoBuilder();
  const turn = 2 * Math.PI;
  for (const [r, lift, phase] of [[0.42, 0.44, 0], [0.34, 0.92, 2]] as const) {
    let prev: THREE.Vector3 | null = null;
    for (let i = 0; i <= 14; i++) {
      const a = (i / 7) * turn + phase;
      const p = new THREE.Vector3(Math.cos(a) * r, lift + Math.sin(a) * r, i / 14 - 0.5);
      if (prev) {
        const mid = prev.clone().add(p).multiplyScalar(0.5);
        const dir = p.clone().sub(prev);
        const q = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(1, 0, 0), dir.clone().normalize());
        b.geo(new THREE.CylinderGeometry(0.018, 0.018, dir.length() + 0.02, 3, 1, true).rotateZ(Math.PI / 2), new THREE.Matrix4().compose(mid, q, one), i % 3 ? 0x54504c : 0x7a6a5c);
      }
      prev = p;
    }
  }
  b.b(0, 0.6, 0, 0.07, 1.25, 0.07, 0x5a4634, 0, 0, 0.25).b(0, 0.6, 0, 0.07, 1.25, 0.07, 0x5a4634, 0, 0, -0.25);
  return b.build();
}

/** 포탄이 만든 물기둥·모래기둥·불기둥. 인스턴스마다 나이만 다르고 모양은 셰이더가 세운다. */
function splashMesh(max: number): THREE.InstancedMesh {
  const geo = new THREE.CylinderGeometry(1, 1, 1, 12, 8, true).translate(0, 0.5, 0);
  // aLife: 나이 0..1 (1이면 안 보임), 재질(0 물, 1 모래, 2 불)
  geo.setAttribute('aLife', new THREE.InstancedBufferAttribute(new Float32Array(max * 2).fill(1), 2));
  const m = new THREE.InstancedMesh(geo, new THREE.ShaderMaterial({
    transparent: true, depthWrite: false, side: THREE.DoubleSide, uniforms: { uAir: AIR },
    vertexShader: /* glsl */ `
      attribute vec2 aLife; varying vec2 vUv; varying vec2 vLife; varying vec3 vP;
      void main() {
        vUv = uv; vLife = aLife;
        float t = aLife.x;
        float rise = (1.0 - pow(1.0 - min(t * 2.6, 1.0), 3.0)) * (1.0 - smoothstep(0.42, 1.0, t) * 0.85);
        float r = mix(1.5, 0.55, position.y) * (0.6 + t * 1.5) + sin(uv.x * 25.0 + position.y * 9.0) * 0.22;
        vec4 w = instanceMatrix * vec4(position.x * r, position.y * 13.0 * rise, position.z * r, 1.0);
        vP = w.xyz;
        gl_Position = projectionMatrix * viewMatrix * w;
      }`,
    fragmentShader: /* glsl */ `
      ${HAZE_GLSL}
      ${NOISE_GLSL}
      varying vec2 vUv, vLife; varying vec3 vP;
      void main() {
        float n = sNoise(vec2(vUv.x * 14.0, vUv.y * 5.0 - vLife.x * 6.0)) * 0.6 + sNoise(vec2(vUv.x * 34.0, vUv.y * 13.0 - vLife.x * 9.0)) * 0.4;
        float a = smoothstep(0.12 + vUv.y * 0.38 + vLife.x * 0.32, 0.5 + vUv.y * 0.3 + vLife.x * 0.3, n + 0.14) * (1.0 - smoothstep(0.7, 1.0, vLife.x));
        vec3 c = mix(mix(AIR_FOAM, AIR_WATER_SKY, 0.35 - n * 0.3), AIR_DUST * vec3(0.62, 0.5, 0.36) * (0.6 + n * 0.6), min(vLife.y, 1.0));
        c = mix(c, mix(vec3(1.7, 0.95, 0.38), vec3(0.75, 0.16, 0.03), smoothstep(0.1, 0.9, vUv.y * 0.6 + vLife.x * 0.7)) * (0.5 + n), step(1.5, vLife.y));
        vec3 ray = vP - cameraPosition;
        gl_FragColor = vec4(mix(c, hazeColor(normalize(ray)), hazeAmount(ray)), a * 0.92);
      }`,
  }), max);
  for (let i = 0; i < max; i++) m.setMatrixAt(i, HIDE);
  m.frustumCulled = m.visible = false;
  m.renderOrder = 4;
  return m;
}

/** 불에 그을린 차체의 색 */
const BURNT = new THREE.Color(0x3a3532);
const CLEAN = new THREE.Color(0xffffff);

/** 해안 맵에서만 움직이는 것들: 바다, 상륙돌격차, 철조망, 토치카 총열, 물기둥 */
export class CoastView {
  readonly group = new THREE.Group();
  private readonly swell = { value: 0.5 };
  private readonly hulls: THREE.InstancedMesh;
  private readonly ramps: THREE.InstancedMesh;
  private readonly guns: THREE.InstancedMesh;
  private readonly nests: THREE.InstancedMesh;
  private readonly aim: { yaw: number; pitch: number }[];
  private readonly splash = splashMesh(SPLASHES);
  private readonly life = new Float32Array(SPLASHES).fill(9);
  private head = 0;
  private readonly wire: THREE.InstancedMesh;
  readonly lights = new Searchlights();
  private readonly cabin = new CabinView();
  private readonly sea: THREE.Mesh;
  /** 차체 세 대의 자세. 실내와 램프가 따라간다. */
  private readonly poses = CRAFTS.map(() => new THREE.Matrix4());
  /** 둘레의 상륙정 물결과 먼 함대, 연막과 물보라 */
  readonly wave: LandingWaveView;

  constructor(coast: Coast, time: { value: number }) {
    const mat = new THREE.MeshLambertMaterial({ vertexColors: true });
    const add = (geo: THREE.BufferGeometry, n: number, m: THREE.Material = mat): THREE.InstancedMesh => {
      const i = new THREE.InstancedMesh(geo, m, n);
      i.castShadow = i.receiveShadow = true;
      i.frustumCulled = false;
      this.group.add(i);
      return i;
    };
    // 해변에 멈춰 선 차들도 같은 차체다. 타고 온 차 뒤에 이어 붙이고 자리는 고정한다.
    this.hulls = add(carGeo(), CRAFTS.length + WRECKS.length);
    this.ramps = add(carRampGeo(), CRAFTS.length + WRECKS.length);
    for (const m of [this.hulls, this.ramps]) for (let i = 0; i < CRAFTS.length; i++) m.setColorAt(i, CLEAN);
    WRECKS.forEach((w, k) => {
      const i = CRAFTS.length + k;
      hull.copy(at(w.x, 0, w.z, 0, Math.PI, 0));
      this.hulls.setMatrixAt(i, hull);
      this.ramps.setMatrixAt(i, at(CRAFT.len / 2, CRAFT.deck, 0, 0, 0, rampAngle(0)).premultiply(hull));
      for (const m of [this.hulls, this.ramps]) m.setColorAt(i, w.burnt ? BURNT : CLEAN);
    });
    this.guns = add(new GeoBuilder().b(0, 0, -0.1, 0.16, 0.2, 0.9, 0x2a2d31).tube(0, 0.02, -0.85, 0.045, 0.9, 0x1b1d20, 7).tube(0, 0.02, -1.3, 0.07, 0.16, 0x3a3e43, 7).build(), coast.pillboxes.length + NESTS.length);
    this.nests = add(nestGeo(), NESTS.length);
    NESTS.forEach((n, i) => this.nests.setMatrixAt(i, at(n.x, n.y, n.z)));
    this.aim = coast.pillboxes.map((p) => ({ yaw: p.yaw, pitch: 0 }));

    const bits = coast.wires.flatMap((w) => {
      const n = Math.round(w.z1 - w.z0);
      return Array.from({ length: n }, (_, i) => ({ x: (w.x0 + w.x1) / 2, z: w.z0 + ((i + 0.5) * (w.z1 - w.z0)) / n }));
    });
    const wire = (this.wire = add(wireGeo(), bits.length));
    wire.castShadow = false;
    bits.forEach((p, i) => wire.setMatrixAt(i, at(p.x + Math.sin(i * 7) * 0.08, 0, p.z, 0, i % 2 ? Math.PI : 0)));

    const sea = (this.sea = new THREE.Mesh(seaGeo(), seaMaterial(time, this.swell)));
    sea.frustumCulled = false;
    sea.renderOrder = -1;
    this.wave = new LandingWaveView(time, splashMesh(POOL.bursts));
    this.group.add(sea, this.splash, this.lights.group, this.wave.group, this.wave.shore, this.cabin.group);
  }

  /** 다른 전장을 펼친 동안에는 바다와 상륙정만 남긴다 */
  bare(on: boolean): void {
    this.wave.group.visible = this.wave.shore.visible = !on;
    this.wire.visible = this.guns.visible = this.nests.visible = !on;
  }

  /** 포탄이 떨어진 자리에 기둥을 세운다 */
  shell(x: number, y: number, z: number, sand: boolean): void {
    const i = this.head;
    this.head = (i + 1) % SPLASHES;
    this.life[i] = 0;
    this.splash.setMatrixAt(i, at(x, y, z, 0, x * 3));
    this.splash.instanceMatrix.needsUpdate = this.splash.visible = true;
    (this.splash.geometry.getAttribute('aLife') as THREE.InstancedBufferAttribute).setY(i, sand ? 1 : 0);
  }

  /**
   * away: 상륙돌격차가 램프를 닫은 채 바다에서 기다리는 거리. 비우면 접안 시네마틱(core/landfall)을 따른다. wave: 맞아 가라앉는 차.
   * posts: 방벽 위 기관총이 겨누는 곳. light: 연출 동안의 실내 빛. still: 움직임 줄이기.
   */
  update(dt: number, sim: Sim, landing: Landfall, swell: number, time: number, away?: number, wave?: FirstWave | null, posts?: readonly Post[], light: CabinLight | null = null, still = false, eye?: THREE.Camera): void {
    this.swell.value = swell;
    const crossing = landing.active && away === undefined;
    // 닫힌 차체 안에서는 물결도 둘레의 배도 보이지 않는다. 물에 잠긴 바닥으로 물결이 비쳐 들지 않게 통째로 끈다.
    this.sea.visible = !(crossing && landing.sealed);
    this.wave.update(waveClock({ act: landing.wave, away, phase: landing.phase === 'idle' ? 'idle' : 'done', elapsed: 0, sim: sim.time }), time, crossing && landing.t > AT.shells, eye);
    const ramp = away !== undefined ? 0 : landing.ramp;
    CRAFTS.forEach((_, i) => {
      const p = landing.pose(i, time, away, still);
      const w = wave?.wreck(i);
      const pose = this.poses[i]!.copy(at(p.x, p.y - (w?.drop ?? 0), p.z, w?.roll ?? p.roll, p.yaw, p.pitch + (w?.pitch ?? 0)));
      this.hulls.setMatrixAt(i, pose);
      this.ramps.setMatrixAt(i, at(CRAFT.len / 2, CRAFT.deck, 0, 0, 0, rampAngle(Math.min(ramp, w?.ramp ?? 1))).premultiply(pose));
    });
    this.hulls.instanceMatrix.needsUpdate = this.ramps.instanceMatrix.needsUpdate = true;
    this.cabin.update(this.poses, time, light);

    sim.pillboxes.forEach((b, i) => {
      const a = this.aim[i]!;
      const p = sim.player;
      // 노리는 동안 플레이어를 따라가고, 아니면 천천히 좌우를 훑는다. 무력화되면 총구를 떨군다.
      const yaw = b.inSight ? yawTo(p.x - b.def.x, p.z - b.def.z) : b.def.yaw + (b.active ? Math.sin(time * 0.5 + i * 2) * 0.6 : 0.3);
      const pitch = b.inSight ? Math.atan2(p.y + 1.1 - b.def.y, Math.hypot(p.x - b.def.x, p.z - b.def.z)) : b.active ? -0.04 : -0.5;
      a.yaw += (yaw - a.yaw) * damp(7, dt);
      a.pitch += (pitch - a.pitch) * damp(7, dt);
      euler.order = 'YXZ';
      this.guns.setMatrixAt(i, b.alive ? at(b.def.x + 0.35, b.def.y, b.def.z, a.pitch, a.yaw, 0) : HIDE);
      euler.order = 'XYZ';
    });
    euler.order = 'YXZ';
    NESTS.forEach((n, i) => {
      const p = posts?.[i];
      const idle = !p || p.downT > 0;
      this.guns.setMatrixAt(sim.pillboxes.length + i, at(n.x - 0.5, n.y + 0.72, n.z, idle ? -0.45 : p.pitch, idle ? Math.PI / 2 : p.yaw, 0));
    });
    euler.order = 'XYZ';
    this.guns.instanceMatrix.needsUpdate = true;

    if (!this.splash.visible) return;
    const attr = this.splash.geometry.getAttribute('aLife') as THREE.InstancedBufferAttribute;
    let live = false;
    this.life.forEach((t, i) => {
      if (t >= 1) return;
      const next = (this.life[i] = t + dt / SPLASH_SEC);
      attr.setX(i, Math.min(1, next));
      if (next >= 1) this.splash.setMatrixAt(i, HIDE);
      else live = true;
    });
    attr.needsUpdate = this.splash.instanceMatrix.needsUpdate = true;
    this.splash.visible = live;
  }
}
