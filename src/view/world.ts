import * as THREE from 'three';
import { HALF_X, HALF_Z, STREAM, type Layout, type Prop } from '../core/layout';
import type { Point } from '../core/conquest';
import { damp, mulberry32, noise2 } from '../core/math';
import { HAZE_GLSL, FOG_DENSITY, makeSky, SUN } from './atmosphere';
import { addGrain, GeoBuilder } from './build';
import { flagTexture, groundTexture, softDot } from './textures';

export const TEAM_COLOR = { ally: 0x3c9dff, enemy: 0xff4c38, neutral: 0xd2d3d6 } as const;
const CHUNK = 40;

const dummy = new THREE.Object3D();
const tmpColor = new THREE.Color();

function instanced(
  geo: THREE.BufferGeometry,
  mat: THREE.Material,
  props: readonly Prop[],
  place: (p: Prop, o: THREE.Object3D) => void,
  tint?: (p: Prop, c: THREE.Color) => void,
): THREE.InstancedMesh {
  const m = new THREE.InstancedMesh(geo, mat, props.length);
  props.forEach((p, i) => {
    dummy.position.set(p.x, p.y, p.z);
    dummy.rotation.set(0, p.r, 0);
    dummy.scale.setScalar(p.s);
    place(p, dummy);
    dummy.updateMatrix();
    m.setMatrixAt(i, dummy.matrix);
    if (tint) {
      tint(p, tmpColor);
      m.setColorAt(i, tmpColor);
    }
  });
  m.computeBoundingSphere();
  return m;
}

function treeGeo(kind: number): THREE.BufferGeometry {
  const b = new GeoBuilder();
  const M = (x: number, y: number, z: number, s: THREE.Vector3Tuple = [1, 1, 1], ry = 0): THREE.Matrix4 =>
    new THREE.Matrix4().compose(new THREE.Vector3(x, y, z), new THREE.Quaternion().setFromEuler(new THREE.Euler(0, ry, 0)), new THREE.Vector3(...s));
  if (kind === 0) {
    b.cyl({ x: 0, y: 0.7, z: 0, r0: 0.13, r1: 0.22, h: 1.4, c: 0x5b3f2b, seg: 6 });
    const tiers = [[1.75, 1.7, 0x2f5a3a], [2.75, 1.35, 0x38683f], [3.65, 1.0, 0x437645], [4.45, 0.62, 0x528449]] as const;
    tiers.forEach(([y, r, c], i) => b.geo(new THREE.ConeGeometry(r, 1.5, 7), M(0, y, 0, [1, 1, 1], i * 0.7), c));
  } else if (kind === 1) {
    b.cyl({ x: 0, y: 0.95, z: 0, r0: 0.13, r1: 0.24, h: 1.9, c: 0x6b4a31, seg: 6 });
    b.b(0.35, 1.8, 0, 0.8, 0.12, 0.12, 0x6b4a31, 0, 0, 0.7);
    const blobs = [[0, 2.9, 0, 1.25, 0x6f8b3a], [0.75, 2.45, 0.3, 0.85, 0x7d9640], [-0.7, 2.5, -0.35, 0.9, 0x5f7c35], [0.1, 3.7, 0.1, 0.8, 0x8da447]] as const;
    for (const [x, y, z, r, c] of blobs) b.geo(new THREE.IcosahedronGeometry(r, 0), M(x, y, z, [1, 0.82, 1], x * 3), c);
  } else {
    b.cyl({ x: 0, y: 0.95, z: 0, r0: 0.11, r1: 0.2, h: 1.9, c: 0x6b4a31, seg: 6 });
    const blobs = [[0, 2.8, 0, 1.15, 0xd07a2c], [0.6, 2.4, -0.4, 0.8, 0xe0943a], [-0.6, 2.35, 0.3, 0.8, 0xb95f28], [0, 3.55, 0, 0.72, 0xeaa94c]] as const;
    for (const [x, y, z, r, c] of blobs) b.geo(new THREE.IcosahedronGeometry(r, 0), M(x, y, z, [1, 0.85, 1], z * 4), c);
  }
  return b.build();
}

function hills(): THREE.BufferGeometry {
  // 맵을 두르는 극좌표 지형: 안쪽은 평지와 이어지고 바깥으로 갈수록 산이 된다
  const seg = 84;
  const rings = [1.02, 1.3, 1.65, 2.05, 2.5, 3.0, 3.6, 4.4];
  const pos: number[] = [];
  const colr: number[] = [];
  const at = (i: number, k: number): THREE.Vector3 => {
    const a = (i / seg) * Math.PI * 2;
    const ring = rings[k]!;
    // 안쪽 고리는 맵 사각형을 정확히 감싸도록 초타원
    const ca = Math.cos(a);
    const sa = Math.sin(a);
    const sq = 1 / Math.max(Math.abs(ca), Math.abs(sa));
    const m = Math.min(1, k / 3);
    const f = sq * (1 - m) + 1.15 * m;
    const x = ca * f * HALF_X * ring;
    const z = sa * f * (HALF_Z + (HALF_X - HALF_Z) * m) * ring;
    const n = noise2(x * 0.018 + 30, z * 0.018 + 11);
    const n2 = noise2(x * 0.06, z * 0.06 + 50);
    const y = k === 0 ? -0.06 : Math.pow((k - 0.3) / (rings.length - 1), 1.5) * (22 + n * 62) + n2 * k * 1.3 - 0.5;
    return new THREE.Vector3(x, y, z);
  };
  const c = new THREE.Color();
  const low = new THREE.Color(0xa39154);
  const mid = new THREE.Color(0x6f7f48);
  const high = new THREE.Color(0x7a6a72);
  for (let i = 0; i < seg; i++) {
    for (let k = 0; k < rings.length - 1; k++) {
      const [a, b, d, e] = [at(i, k), at(i + 1, k), at(i + 1, k + 1), at(i, k + 1)];
      for (const tri of (i + k) % 2 ? [[a, b, d], [a, d, e]] : [[a, b, e], [b, d, e]]) {
        const y = (tri[0]!.y + tri[1]!.y + tri[2]!.y) / 3;
        c.copy(low).lerp(mid, Math.min(1, y / 9)).lerp(high, Math.min(1, Math.max(0, (y - 20) / 34)));
        const j = 0.88 + noise2(tri[0]!.x * 1.7, tri[2]!.z * 1.3) * 0.24;
        for (const p of tri) {
          pos.push(p.x, p.y, p.z);
          colr.push(c.r * j, c.g * j, c.b * j);
        }
      }
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('color', new THREE.Float32BufferAttribute(colr, 3));
  g.computeVertexNormals();
  return g;
}

function cloudGeo(seed: number): THREE.BufferGeometry {
  const r = mulberry32(seed);
  const b = new GeoBuilder();
  const n = 6 + Math.floor(r() * 4);
  for (let i = 0; i < n; i++) {
    const u = i / (n - 1) - 0.5;
    const s = (1 - Math.abs(u) * 1.3) * 5 + 2.4;
    const m = new THREE.Matrix4().compose(
      new THREE.Vector3(u * 28, r() * 1.8, (r() - 0.5) * 7),
      new THREE.Quaternion().setFromEuler(new THREE.Euler(r() * 3, r() * 3, 0)),
      new THREE.Vector3(1.25, 0.62, 1),
    );
    b.geo(new THREE.IcosahedronGeometry(s, 1), m, 0xffffff);
  }
  return b.build();
}

/** 후광 점: 가로등·경고등·태양빛 */
function glows(props: Prop[], colors: number[], time: { value: number }): THREE.Points {
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(props.flatMap((p) => [p.x, p.y, p.z]), 3));
  g.setAttribute('aSize', new THREE.Float32BufferAttribute(props.map((p) => p.s), 1));
  g.setAttribute('aBlink', new THREE.Float32BufferAttribute(props.map((p) => p.kind), 1));
  const c = new THREE.Color();
  g.setAttribute('color', new THREE.Float32BufferAttribute(props.flatMap((p) => c.setHex(colors[p.kind]!, THREE.LinearSRGBColorSpace).toArray()), 3));
  const m = new THREE.Points(g, new THREE.ShaderMaterial({
    transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, vertexColors: true,
    uniforms: { map: { value: softDot() }, uTime: time, uScale: { value: 600 } },
    vertexShader: /* glsl */ `
      attribute float aSize; attribute float aBlink; varying vec3 vC; uniform float uTime, uScale;
      void main() {
        vec4 mv = modelViewMatrix * vec4(position, 1.0);
        vC = color * mix(1.0, step(0.55, fract(uTime * 0.7 + position.x)), aBlink);
        gl_Position = projectionMatrix * mv;
        gl_PointSize = min(220.0, aSize * uScale / -mv.z);
      }`,
    fragmentShader: /* glsl */ `
      uniform sampler2D map; varying vec3 vC;
      void main() { gl_FragColor = vec4(vC * texture2D(map, gl_PointCoord).a * 0.7, 1.0); }`,
  }));
  m.frustumCulled = false;
  return m;
}

function waterMaterial(time: { value: number }): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    transparent: true,
    uniforms: { uTime: time, uDensity: { value: FOG_DENSITY } },
    vertexShader: /* glsl */ `
      varying vec3 vP;
      void main() { vP = (modelMatrix * vec4(position, 1.0)).xyz; gl_Position = projectionMatrix * viewMatrix * vec4(vP, 1.0); }`,
    fragmentShader: /* glsl */ `
      ${HAZE_GLSL}
      varying vec3 vP; uniform float uTime, uDensity;
      float hash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
      float noise(vec2 p) {
        vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
        return mix(mix(hash(i), hash(i + vec2(1, 0)), f.x), mix(hash(i + vec2(0, 1)), hash(i + vec2(1, 1)), f.x), f.y);
      }
      void main() {
        vec3 ray = vP - cameraPosition;
        float dist = length(ray);
        vec3 V = ray / dist;
        vec2 uv = vP.xz * vec2(0.9, 0.55);
        float a = noise(uv * 2.0 + vec2(0.0, -uTime * 0.9)) - 0.5;
        float b = noise(uv * 4.3 + vec2(uTime * 0.3, -uTime * 1.3)) - 0.5;
        vec3 N = normalize(vec3((a + b) * 0.28, 1.0, (a - b) * 0.28));
        vec3 R = reflect(V, N);
        float fres = 0.12 + 0.88 * pow(1.0 - max(dot(-V, N), 0.0), 3.0);
        vec3 sky = mix(hazeColor(R), vec3(0.33, 0.42, 0.68), smoothstep(0.08, 0.7, R.y));
        vec3 c = mix(vec3(0.10, 0.27, 0.30), sky, fres);
        c += vec3(1.0, 0.78, 0.45) * pow(max(dot(R, SUN), 0.0), 90.0) * 1.4;
        float edge = min(vP.x - ${STREAM.x0.toFixed(1)}, ${STREAM.x1.toFixed(1)} - vP.x);
        float foam = smoothstep(0.62, 0.75, noise(uv * 3.0 + vec2(0.0, -uTime * 0.7)) + smoothstep(1.4, 0.0, edge) * 0.3);
        c = mix(c, vec3(1.0, 0.90, 0.80), foam * 0.35);
        float f = dist * uDensity;
        c = mix(c, hazeColor(V), 1.0 - exp(-f * f));
        gl_FragColor = vec4(c, 0.86 * smoothstep(-0.2, 0.9, edge));
      }`,
  });
}

interface FlagView {
  cloth: THREE.Mesh;
  mat: THREE.MeshLambertMaterial;
  rings: THREE.Mesh[];
  ringMat: THREE.ShaderMaterial;
  color: THREE.Color;
  y0: number;
}

export class World {
  readonly scene = new THREE.Scene();
  readonly time = { value: 0 };
  readonly sun: THREE.DirectionalLight;
  private readonly sky: THREE.Mesh;
  private readonly clouds: THREE.InstancedMesh;
  private readonly glow: THREE.Points;
  private readonly flags: FlagView[] = [];

  constructor(layout: Layout, points: readonly Point[], mobile: boolean) {
    const scene = this.scene;
    scene.fog = new THREE.FogExp2(0xffffff, FOG_DENSITY);

    // --- 조명: 낮은 석양 직사광 + 푸른 하늘/따뜻한 지면 반구광 + 약한 환경광 ---
    this.sun = new THREE.DirectionalLight(0xffb46e, 4.3);
    this.sun.castShadow = true;
    const size = mobile ? 1024 : 2048;
    this.sun.shadow.mapSize.set(size, size);
    const r = mobile ? 38 : 52;
    const cam = this.sun.shadow.camera;
    cam.left = cam.bottom = -r;
    cam.right = cam.top = r;
    cam.near = 1;
    cam.far = 220;
    this.sun.shadow.bias = -0.0006;
    this.sun.shadow.normalBias = 0.05;
    this.sun.shadow.radius = 2;
    scene.add(this.sun, this.sun.target);
    scene.add(new THREE.HemisphereLight(0xa8baff, 0xc08a5c, 1.95));
    scene.add(new THREE.AmbientLight(0xffdcc6, 0.5));

    // 그늘면의 형태를 살리는 약한 역방향 보조광 (그림자 없음)
    const fill = new THREE.DirectionalLight(0xc3b6ff, 0.75);
    fill.position.set(-0.7, 0.45, 0.6);
    scene.add(fill);

    this.sky = makeSky(this.time);
    scene.add(this.sky);

    // --- 정적 구조물: 구역 단위로 병합해 드로콜을 줄이고 절두체 컬링을 살린다 ---
    const solidMat = new THREE.MeshLambertMaterial({ vertexColors: true });
    addGrain(solidMat, 0.17);
    const glowMat = new THREE.MeshBasicMaterial({ vertexColors: true });
    const chunks = new Map<string, GeoBuilder>();
    const lit = new GeoBuilder();
    const bucket = (x: number, z: number): GeoBuilder => {
      const k = `${Math.floor(x / CHUNK)},${Math.floor(z / CHUNK)}`;
      let g = chunks.get(k);
      if (!g) chunks.set(k, (g = new GeoBuilder(true)));
      return g;
    };
    for (const b of layout.boxes) (b.glow ? lit : bucket(b.x, b.z)).box(b, b.glow ? 1.5 : 1);
    for (const c of layout.cyls) (c.glow ? lit : bucket(c.x, c.z)).cyl(c, c.glow ? 1.4 : 1);
    for (const b of chunks.values()) {
      const m = new THREE.Mesh(b.build(), solidMat);
      m.castShadow = m.receiveShadow = true;
      m.matrixAutoUpdate = false;
      scene.add(m);
    }
    scene.add(new THREE.Mesh(lit.build(), glowMat));

    // --- 바닥 ---
    const gmat = new THREE.MeshLambertMaterial({ map: groundTexture() });
    addGrain(gmat, 0.2, 9);
    const ground = new THREE.Mesh(new THREE.PlaneGeometry(HALF_X * 2, HALF_Z * 2).rotateX(-Math.PI / 2), gmat);
    ground.receiveShadow = true;
    scene.add(ground);
    const hillMesh = new THREE.Mesh(hills(), new THREE.MeshLambertMaterial({ vertexColors: true, side: THREE.DoubleSide }));
    scene.add(hillMesh);

    const water = new THREE.Mesh(
      new THREE.PlaneGeometry(STREAM.x1 - STREAM.x0, HALF_Z - STREAM.z0).rotateX(-Math.PI / 2),
      waterMaterial(this.time),
    );
    water.position.set((STREAM.x0 + STREAM.x1) / 2, 0.05, (STREAM.z0 + HALF_Z) / 2);
    scene.add(water);

    // --- 인스턴스 소품 ---
    const propMat = new THREE.MeshLambertMaterial({ vertexColors: true });
    const add = (m: THREE.InstancedMesh, cast = true): void => {
      m.castShadow = cast;
      m.receiveShadow = true;
      scene.add(m);
    };
    for (const kind of [0, 1, 2]) {
      const g = treeGeo(kind);
      const all = layout.trees.filter((t) => t.kind === kind);
      const inside = (t: Prop): boolean => Math.abs(t.x) < HALF_X && Math.abs(t.z) < HALF_Z;
      for (const set of [all.filter(inside), all.filter((t) => !inside(t))]) {
        if (!set.length) continue;
        add(instanced(g, propMat, set, (p, o) => {
          const out = !inside(p);
          o.position.y = out ? this.outerHeight(p.x, p.z) - 0.4 : 0;
          o.scale.set(p.s, p.s * (0.9 + ((p.r * 7) % 1) * 0.3), p.s);
        }, (p, c) => c.setHSL(0.08 + ((p.r * 3) % 1) * 0.06, 0.35, 0.86 + ((p.r * 11) % 1) * 0.12)), inside(set[0]!));
      }
    }
    const rock = new GeoBuilder().geo(new THREE.IcosahedronGeometry(0.85, 0), new THREE.Matrix4().makeScale(1, 0.75, 0.9), 0x93897c).build();
    add(instanced(rock, propMat, layout.rocks, (p, o) => o.rotation.set(p.r, p.r * 2, p.r * 0.5), (p, c) => c.setScalar(0.85 + ((p.r * 5) % 1) * 0.3)));

    const barrel = new GeoBuilder()
      .cyl({ x: 0, y: 0.45, z: 0, r0: 0.3, r1: 0.3, h: 0.9, c: 0xffffff, seg: 12 })
      .cyl({ x: 0, y: 0.31, z: 0, r0: 0.325, r1: 0.325, h: 0.05, c: 0xb0b0b0, seg: 12 })
      .cyl({ x: 0, y: 0.6, z: 0, r0: 0.325, r1: 0.325, h: 0.05, c: 0xb0b0b0, seg: 12 })
      .cyl({ x: 0, y: 0.9, z: 0, r0: 0.315, r1: 0.315, h: 0.04, c: 0x8c8c8c, seg: 12 })
      .cyl({ x: 0.12, y: 0.93, z: 0, r0: 0.05, r1: 0.05, h: 0.04, c: 0x555555, seg: 6 })
      .build();
    add(instanced(barrel, propMat, layout.barrels, () => {}, (p, c) => c.setHex([0xc23b2a, 0x2f6fb0, 0xd9a22c][p.kind]!)));

    const bag = new GeoBuilder()
      .geo(new THREE.CapsuleGeometry(0.15, 0.32, 1, 6), new THREE.Matrix4().makeRotationZ(Math.PI / 2).premultiply(new THREE.Matrix4().makeScale(1, 0.88, 1.2)), 0xb79a6b)
      .b(0.27, 0, 0, 0.1, 0.1, 0.18, 0x8f7850)
      .build();
    add(instanced(bag, propMat, layout.bags, () => {}, (p, c) => c.setScalar(0.86 + ((p.r * 9 + p.s * 31) % 1) * 0.2)));

    const tuft = new THREE.BufferGeometry();
    const tv: number[] = [];
    const tc: number[] = [];
    const lo = new THREE.Color(0x5d6b2e);
    const hi = new THREE.Color(0xc0b45a);
    for (let i = 0; i < 5; i++) {
      const a = (i / 5) * Math.PI * 2;
      const [x, z] = [Math.cos(a) * 0.1, Math.sin(a) * 0.1];
      const [dx, dz] = [-Math.sin(a) * 0.05, Math.cos(a) * 0.05];
      tv.push(x - dx, 0, z - dz, x + dx, 0, z + dz, x * 2.6, 0.34 + (i % 3) * 0.1, z * 2.6);
      for (const c of [lo, lo, hi]) tc.push(c.r, c.g, c.b);
    }
    tuft.setAttribute('position', new THREE.Float32BufferAttribute(tv, 3));
    tuft.setAttribute('color', new THREE.Float32BufferAttribute(tc, 3));
    // 법선을 위로 고정해 바닥과 같은 밝기로 보이게 한다
    tuft.setAttribute('normal', new THREE.Float32BufferAttribute(tv.map((_, i) => (i % 3 === 1 ? 1 : 0)), 3));
    const tufts = mobile ? layout.tufts.filter((_, i) => i % 2) : layout.tufts;
    add(instanced(tuft, new THREE.MeshLambertMaterial({ vertexColors: true, side: THREE.DoubleSide }), tufts, () => {}, (p, c) =>
      c.setHex(p.kind ? 0xffd9a0 : 0xffffff)), false);

    // --- 구름 ---
    const cr = mulberry32(99);
    const cloudProps: Prop[] = Array.from({ length: 26 }, (_, i) => {
      const a = (i / 26) * Math.PI * 2 + cr() * 0.2;
      const d = 170 + cr() * 190;
      return { x: Math.cos(a) * d, y: 62 + cr() * 58, z: Math.sin(a) * d, s: 0.9 + cr() * 1.3, r: cr() * 0.8 - a, kind: 0 };
    });
    this.clouds = instanced(cloudGeo(4), new THREE.MeshLambertMaterial({ color: 0xffe6da, fog: false, transparent: true, opacity: 0.9 }), cloudProps, () => {});
    this.clouds.frustumCulled = false;
    scene.add(this.clouds);

    this.glow = glows(layout.lamps, [0xffb65c, 0xff3a22], this.time);
    scene.add(this.glow);

    this.addFlags(layout, points);
  }

  private outerHeight(x: number, z: number): number {
    // hills()의 안쪽 경사를 대략 따라간다 (숲이 뜨거나 묻히지 않을 정도)
    const m = Math.max(Math.abs(x) / HALF_X, Math.abs(z) / HALF_Z);
    return Math.max(0, m - 1.12) * 7;
  }

  private addFlags(layout: Layout, points: readonly Point[]): void {
    const cloth = new THREE.PlaneGeometry(3.4, 2.1, 12, 5).translate(1.7, 0, 0);
    const wave = (map: THREE.Texture, color: number): THREE.MeshLambertMaterial => {
      const m = new THREE.MeshLambertMaterial({ map, color, side: THREE.DoubleSide, emissive: color, emissiveIntensity: 0.22 });
      m.onBeforeCompile = (s) => {
        s.uniforms.uTime = this.time;
        s.vertexShader = s.vertexShader
          .replace('#include <common>', '#include <common>\nuniform float uTime;')
          .replace('#include <begin_vertex>', /* glsl */ `#include <begin_vertex>
            float wx = position.x / 3.4;
            float ph = uTime * 6.0 - position.x * 2.4;
            transformed.z += sin(ph) * 0.34 * wx + sin(ph * 1.7 + position.y) * 0.1 * wx;
            transformed.y -= wx * wx * 0.28 - sin(ph * 0.8) * 0.05 * wx;`);
      };
      return m;
    };
    const pole = new GeoBuilder()
      .cyl({ x: 0, y: 4.6, z: 0, r0: 0.07, r1: 0.1, h: 9.2, c: 0xe3ded2, seg: 8 })
      .cyl({ x: 0, y: 0.2, z: 0, r0: 0.3, r1: 0.42, h: 0.4, c: 0x5b5c60, seg: 8 })
      .geo(new THREE.IcosahedronGeometry(0.17, 1), new THREE.Matrix4().makeTranslation(0, 9.3, 0), 0xf1c04a)
      .build();
    const poleMat = new THREE.MeshLambertMaterial({ vertexColors: true });
    const ring = new THREE.CylinderGeometry(1, 1, 1, 72, 1, true).translate(0, 0.5, 0);

    for (const p of points) {
      const pm = new THREE.Mesh(pole, poleMat);
      pm.position.set(p.x, p.y, p.z);
      pm.castShadow = true;
      const mat = wave(flagTexture(p.id), TEAM_COLOR.neutral);
      const c = new THREE.Mesh(cloth, mat);
      c.position.set(p.x + 0.08, p.y + 8, p.z);
      c.rotation.y = -0.5;
      c.castShadow = true;
      const ringMat = new THREE.ShaderMaterial({
        transparent: true, depthWrite: false, side: THREE.DoubleSide, blending: THREE.AdditiveBlending,
        uniforms: { uTime: this.time, uColor: { value: new THREE.Color(0xffffff) }, uActive: { value: 0 }, uProgress: { value: 0 } },
        vertexShader: 'varying vec2 vUv; void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
        fragmentShader: /* glsl */ `
          varying vec2 vUv; uniform float uTime, uActive, uProgress; uniform vec3 uColor;
          void main() {
            float up = pow(1.0 - vUv.y, 2.2);
            float base = smoothstep(0.10, 0.0, vUv.y);
            float dash = step(0.35, fract(vUv.x * 36.0 + uTime * uActive * 1.2));
            float fill = step(vUv.x, uProgress);
            float wave = smoothstep(0.12, 0.0, abs(fract(vUv.y - uTime * 0.7) - 0.5)) * uActive;
            float a = up * (0.16 + 0.12 * uActive) + base * dash * (0.35 + fill * 0.65) + wave * up * 0.35;
            gl_FragColor = vec4(uColor * a, 1.0);
          }`,
      });
      const rings: THREE.Mesh[] = [];
      for (const y of p.y > 2 ? [0.06, p.y + 0.03] : [0.06]) {
        const rm = new THREE.Mesh(ring, ringMat);
        rm.scale.set(p.r, 1.7, p.r);
        rm.position.set(p.x, y, p.z);
        rings.push(rm);
        this.scene.add(rm);
      }
      this.scene.add(pm, c);
      this.flags.push({ cloth: c, mat, rings, ringMat, color: new THREE.Color(TEAM_COLOR.neutral), y0: p.y });
    }
    for (const team of ['ally', 'enemy'] as const) {
      const mat = wave(flagTexture(''), TEAM_COLOR[team]);
      for (const f of layout.flags.filter((q) => q.team === team)) {
        const m = new THREE.Mesh(cloth, mat);
        m.scale.setScalar(0.72);
        m.position.set(f.x, f.y - 0.8, f.z);
        m.castShadow = true;
        this.scene.add(m);
      }
    }
  }

  update(dt: number, points: readonly Point[], camera: THREE.PerspectiveCamera, focus: THREE.Vector3, viewH: number): void {
    this.time.value += dt;
    this.sky.position.copy(camera.position);
    this.clouds.rotation.y += dt * 0.0035;
    (this.glow.material as THREE.ShaderMaterial).uniforms.uScale!.value = (viewH * camera.projectionMatrix.elements[5]!) / 2;

    // 그림자 카메라를 텍셀 단위로 스냅해 움직일 때 가장자리가 떨리지 않게 한다
    const cam = this.sun.shadow.camera;
    const texel = (cam.right - cam.left) / this.sun.shadow.mapSize.x;
    right.crossVectors(UP, SUN).normalize();
    up2.crossVectors(SUN, right);
    const a = Math.round(focus.dot(right) / texel) * texel;
    const b = Math.round(focus.dot(up2) / texel) * texel;
    const c = focus.dot(SUN);
    const t = this.sun.target.position;
    t.set(0, 0, 0).addScaledVector(right, a).addScaledVector(up2, b).addScaledVector(SUN, c);
    this.sun.position.copy(t).addScaledVector(SUN, 110);

    points.forEach((p, i) => {
      const f = this.flags[i]!;
      const lead = p.value > 0 ? 'ally' : p.value < 0 ? 'enemy' : 'neutral';
      const k = damp(5, dt);
      tmpColor.setHex(p.owner === 'neutral' && Math.abs(p.value) < 0.05 ? TEAM_COLOR.neutral : TEAM_COLOR[lead]);
      if (p.owner === 'neutral') tmpColor.lerp(NEUTRAL, 0.55);
      f.color.lerp(tmpColor, k);
      f.mat.color.copy(f.color);
      f.mat.emissive.copy(f.color);
      // 게이지만큼 깃발이 오르내린다
      const y = f.y0 + 3.4 + Math.max(0.12, Math.abs(p.value)) * 4.6;
      f.cloth.position.y += (y - f.cloth.position.y) * k;
      const u = f.ringMat.uniforms;
      (u.uColor!.value as THREE.Color).copy(f.color);
      u.uActive!.value += ((p.capturing || p.contested ? 1 : 0) - u.uActive!.value) * k;
      u.uProgress!.value = Math.abs(p.value);
    });
  }
}
const UP = new THREE.Vector3(0, 1, 0);
const right = new THREE.Vector3();
const up2 = new THREE.Vector3();
const NEUTRAL = new THREE.Color(TEAM_COLOR.neutral);
