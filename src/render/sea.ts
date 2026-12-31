import * as THREE from 'three';
import type { Vec3 } from '../core/math';
import { AIR, AIR_GLSL, HAZE_GLSL } from '../view/atmosphere';
import { NOISE_GLSL } from '../view/build';
import { CREST, MIRROR_GLSL, SEA, WAVE_GLSL } from './ocean';

/** 물에 비칠 기체의 수 */
export const SHADES = 6;

/** 물에 비칠 상자 하나(배의 몸체나 함교) */
export interface Slab {
  min: Vec3;
  max: Vec3;
}

/** 카메라를 따라다니는 둥근 바다: 가까울수록 촘촘하다 */
function ringGeo(rings: number, spokes: number, reach: number): THREE.BufferGeometry {
  const p: number[] = [0, 0, 0];
  const idx: number[] = [];
  for (let i = 1; i <= rings; i++) {
    const r = 3 * i + (reach - 3 * rings) * (i / rings) ** 3.4;
    for (let j = 0; j < spokes; j++) {
      const a = ((j + (i % 2) * 0.5) / spokes) * Math.PI * 2;
      p.push(Math.cos(a) * r, 0, Math.sin(a) * r);
    }
  }
  const at = (i: number, j: number): number => 1 + (i - 1) * spokes + (j % spokes);
  for (let j = 0; j < spokes; j++) idx.push(0, at(1, j + 1), at(1, j));
  for (let i = 1; i < rings; i++) {
    for (let j = 0; j < spokes; j++) {
      // 엇갈려 놓은 고리라 어느 쪽 대각선으로 자를지가 줄마다 바뀐다
      const s = i % 2;
      const [a, b, c, d] = [at(i, j), at(i, j + 1), at(i + 1, j), at(i + 1, j + 1)];
      if (s) idx.push(a, b, d, a, d, c);
      else idx.push(a, b, c, b, d, c);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(p, 3));
  g.setIndex(idx);
  return g;
}

/**
 * 먼바다 한 장. 정점은 파도표를 따라 출렁이고, 법선은 같은 표를 미분해 얻는다.
 * 비친 상은 장면을 다시 그리지 않고, 반사된 시선이 배의 상자와 기체를 스치는지만 셈해 어둡힌다.
 */
export class Ocean {
  readonly mesh: THREE.Mesh<THREE.BufferGeometry, THREE.ShaderMaterial>;
  /** x, y, z, 크기 */
  readonly shades = Array.from({ length: SHADES }, () => new THREE.Vector4(0, -999, 0, 0));
  private readonly slabs = { value: Array.from({ length: 4 }, () => new THREE.Vector3(0, -999, 0)) };
  /** 배의 자취: 배꼬리 x·z, 폭, 세기 */
  readonly wake = new THREE.Vector4();
  /** 그 배가 향한 쪽의 sin·cos와, 배꼬리에서 뱃머리 물결이 갈라지는 곳까지의 길이 */
  readonly course = new THREE.Vector3(0, 1, 290);
  /** 배꼬리의 자리와 뱃머리 방향으로 자취를 놓는다 */
  trail(p: { x: number; z: number }, yaw: number, stern: number, width: number, long: number, power: number): void {
    const [s, c] = [Math.sin(yaw), Math.cos(yaw)];
    this.wake.set(p.x + s * stern, p.z + c * stern, width, power);
    this.course.set(s, c, long);
  }
  /** 여울: 물 밑 땅의 높이표와 그 자리(가운데 x·z, 한 변) */
  private readonly bed = { value: new THREE.DataTexture(new Uint8Array([0, 0, 0, 255]), 1, 1) };
  private readonly plot = { value: new THREE.Vector3(0, 0, 1) };
  /** 파도의 높이 배율 */
  readonly swell = { value: 1 };

  constructor(time: { value: number }, mobile: boolean, reach = 9000) {
    this.mesh = new THREE.Mesh(ringGeo(mobile ? 64 : 92, mobile ? 84 : 128, reach), new THREE.ShaderMaterial({
      defines: mobile ? { LITE: '' } : {},
      uniforms: { uTime: time, uAir: AIR, uSwell: this.swell, uShade: { value: this.shades }, uSlab: this.slabs, uWake: { value: this.wake }, uCourse: { value: this.course }, uBed: this.bed, uPlot: this.plot },
      vertexShader: /* glsl */ `
        ${AIR_GLSL}
        uniform float uTime, uSwell; varying vec3 vP; varying float vH;
        ${WAVE_GLSL}
        void main() {
          vec4 w = modelMatrix * vec4(position, 1.0);
          float d = length(w.xz - cameraPosition.xz);
          // 격자가 성긴 먼 곳에서는 눕혀 톱니를 없앤다
          float k = uSwell * GFX_WAVE * (1.0 - smoothstep(260.0, 1500.0, d));
          vH = oceanWave(w.xz, uTime).x * k;
          w.y += vH;
          vP = w.xyz;
          gl_Position = projectionMatrix * viewMatrix * w;
        }`,
      fragmentShader: /* glsl */ `
        ${HAZE_GLSL}
        ${NOISE_GLSL}
        ${WAVE_GLSL}
        ${MIRROR_GLSL}
        uniform float uTime, uSwell; uniform vec4 uShade[${SHADES}]; uniform vec3 uSlab[4]; uniform vec4 uWake; uniform vec3 uCourse; uniform sampler2D uBed; uniform vec3 uPlot;
        varying vec3 vP; varying float vH;
        // 반사된 시선이 상자를 지나는 만큼 어둡힌다
        float slab(vec3 o, vec3 d, vec3 lo, vec3 hi) {
          vec3 a = (lo - o) / d, b = (hi - o) / d;
          vec3 n = min(a, b), f = max(a, b);
          float t0 = max(max(n.x, n.y), n.z), t1 = min(min(f.x, f.y), f.z);
          return smoothstep(0.0, 6.0, t1 - max(t0, 0.0));
        }
        void main() {
          vec3 ray = vP - cameraPosition;
          float dist = length(ray);
          vec3 V = ray / dist;
          float wave = GFX_WAVE;
          vec3 w = oceanWave(vP.xz, uTime) * uSwell * wave;
          // 잔물결: 가까이서만 또렷하고 멀어지면 눕는다
          float calm = 1.0 - smoothstep(120.0, 900.0, dist);
          vec2 q = vP.xz;
          vec2 rip = vec2(sNoise(q * 0.21 + uTime * vec2(0.5, 0.2)) - 0.5, sNoise(q * 0.21 + 17.0 - uTime * vec2(0.2, 0.4)) - 0.5) * 0.5;
          #ifndef LITE
          rip += vec2(sNoise(q * 0.83 - uTime * vec2(0.9, 0.3)) - 0.5, sNoise(q * 0.83 + 31.0 + uTime * vec2(0.3, 0.8)) - 0.5) * 0.42 * calm;
          #endif
          rip += vec2(sNoise(q * 2.7 + uTime * vec2(1.4, -0.8)) - 0.5, sNoise(q * 2.7 + 51.0 + uTime * vec2(-0.7, 1.3)) - 0.5) * 0.3 * calm;
          float flatK = 1.0 - smoothstep(500.0, 5200.0, dist) * 0.82;
          vec3 N = normalize(vec3(-(w.yz + rip * (0.12 + 0.34 * wave)) * flatK, 1.0).xzy);
          vec3 R = reflect(V, N);
          R.y = abs(R.y) + 0.004;
          R = normalize(R);
          float f = seaFresnel(dot(-V, N));
          vec3 sky = seaMirror(R, uTime);
          // 비친 배와 기체의 그림자
          float shade = max(slab(vP, R, uSlab[0], uSlab[1]), slab(vP, R, uSlab[2], uSlab[3]) * 0.9);
          for (int i = 0; i < ${SHADES}; i++) {
            vec3 o = uShade[i].xyz - vP;
            float t = dot(o, R);
            shade = max(shade, smoothstep(uShade[i].w, uShade[i].w * 0.35, length(o - R * t)) * step(0.0, t) * 0.75);
          }
          sky = mix(sky, sky * 0.24 + AIR_ROCK_W * 0.1, shade * 0.85);
          // 물빛: 마루가 얇아 빛이 비친다
          float s = max(dot(normalize(vec3(V.x, 0.0, V.z)), normalize(vec3(SUN.x, 0.0, SUN.z))), 0.0);
          float crest = clamp(vH / ${CREST.toFixed(3)} * 0.5 + 0.5, 0.0, 1.0);
          vec3 body = mix(AIR_WATER_DEEP * 0.62, AIR_WATER_DEEP * vec3(1.35, 1.6, 1.5) + AIR_WATER_SKY * 0.07, crest * (0.35 + s * 0.5));
          // 물가로 갈수록 바닥이 비쳐 옥빛이 된다
          vec2 e = (vP.xz - uPlot.xy) / uPlot.z + 0.5;
          float bed = all(lessThan(abs(e - 0.5), vec2(0.5))) ? texture2D(uBed, e).r : 0.0;
          body = mix(body, AIR_WATER_DEEP * vec3(1.6, 2.3, 2.0) + vec3(0.03, 0.12, 0.1), smoothstep(0.3, 0.95, bed) * 0.75);
          vec3 c = mix(body, sky, f * (0.94 - bed * 0.2));
          float grain = sNoise(q * 1.9 + uTime * 1.2) * sNoise(q * 3.7 - uTime * 0.9) * calm * 2.0;
          c += seaGlint(R, grain) * (1.0 - shade * 0.8);
          // 거품: 부서지는 마루와 배가 지나간 자취
          float lace = sNoise(q * 0.7 + uTime * 0.16) * 0.55 + sNoise(q * 2.3 - uTime * 0.2) * 0.45;
          float foam = smoothstep(${SEA.foam.toFixed(2)}, ${(SEA.foam + 0.3).toFixed(2)}, w.x / ${CREST.toFixed(3)} + (lace - 0.5) * 0.5) * smoothstep(0.42, 0.66, lace) * (1.0 - smoothstep(350.0, 1600.0, dist)) * min(wave, 1.0);
          foam = max(foam, smoothstep(0.8, 0.97, bed + (lace - 0.5) * 0.24 + sin(uTime * 0.9 + lace * 6.0) * 0.03) * smoothstep(0.35, 0.6, lace));
          vec2 k = vP.xz - uWake.xy;
          k = vec2(k.x * uCourse.y - k.y * uCourse.x, k.x * uCourse.x + k.y * uCourse.y);
          if (uWake.w > 0.0 && k.y > -uCourse.z - 10.0) {
            float back = max(k.y, 0.0);
            float churn = smoothstep(uWake.z + back * 0.03, uWake.z * 0.35, abs(k.x)) * smoothstep(1500.0, 60.0, back) * step(0.0, k.y);
            float arm = abs(abs(k.x) - uWake.z * 1.1 - (k.y + uCourse.z) * 0.2);
            float bow = smoothstep(9.0 + (k.y + uCourse.z) * 0.02, 0.0, arm) * smoothstep(1300.0, 0.0, k.y + uCourse.z) * 0.7;
            float run = sNoise(vec2(k.x * 0.32, k.y * 0.07 - uTime * 1.6)) * 0.6 + sNoise(vec2(k.x * 1.1, k.y * 0.3 - uTime * 4.0)) * 0.4;
            foam = max(foam, max(churn, bow) * smoothstep(0.3, 0.62, run) * uWake.w);
            c = mix(c, AIR_WATER_DEEP * 1.5 + AIR_WATER_SKY * 0.2, churn * 0.35);
          }
          c = mix(c, AIR_FOAM * (0.82 + 0.18 * f), foam * 0.85);
          gl_FragColor = vec4(mix(c, hazeColor(V), hazeAmount(ray)), 1.0);
        }`,
    }));
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = -4;
  }
  /** 비칠 배를 정한다: 몸체와 함교 */
  hull(body: Slab, tower: Slab): void {
    [body.min, body.max, tower.min, tower.max].forEach((p, i) => this.slabs.value[i]!.set(p.x, p.y, p.z));
  }
  /** 물 밑 24m까지를 0..1로 굽는다. 1이면 물가다. */
  shoal(table: Float32Array, n: number, at: { x: number; z: number }, side: number): void {
    const px = new Uint8Array(n * n * 4);
    table.forEach((y, i) => px.set([Math.round(Math.min(1, Math.max(0, 1 + y / 24)) * 255), 0, 0, 255], i * 4));
    const t = new THREE.DataTexture(px, n, n);
    t.magFilter = t.minFilter = THREE.LinearFilter;
    t.needsUpdate = true;
    this.bed.value.dispose();
    this.bed.value = t;
    this.plot.value.set(at.x, at.z, side);
  }
  follow(p: Vec3): void {
    // 격자를 정수 칸으로 옮겨 정점이 물결 위를 미끄러지지 않게 한다
    this.mesh.position.set(Math.round(p.x / 3) * 3, 0, Math.round(p.z / 3) * 3);
  }
}
