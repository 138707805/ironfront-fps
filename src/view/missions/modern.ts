import * as THREE from 'three';
import { BOAT, ISLE, SKY, type Jet, type Sortie } from '../../core/modern';
import { mulberry32, smooth, type Vec3 } from '../../core/math';
import { deckMaterial, glassMaterial, hullMaterial, paintMaterial } from '../../render/pbr';
import { Ocean } from '../../render/sea';
import { NOISE_GLSL } from '../build';
import { canopyGeo, carrierGeo, crewGeo, FIELD, flightDeckGeo, gearGeo, isleGeo, isleTable, jetGeo, missileGeo, OURS, SHIP_BOX, shieldGeo, shipGeo, shuttleGeo, sitesGeo, THEIRS } from '../moderngeo';
import { Shots } from '../planes';
import { Clouds } from '../sky';
import { canvasTexture } from '../textures';
import { Trails } from '../trails';

/** 멀리서도 알아보게 키워 그리는 배율 */
const FOE = 1.5;
const [FOES, MISSILES, LIGHTS, PLUMES] = [8, 14, 56, 12];
const m4 = new THREE.Matrix4();
const pos = new THREE.Vector3();
const quat = new THREE.Quaternion();
const euler = new THREE.Euler(0, 0, 0, 'YXZ');
const size = new THREE.Vector3();
const tint = new THREE.Color();
const pose = (p: Vec3, yaw: number, pitch: number, bank: number, s = 1): THREE.Matrix4 => m4.compose(pos.set(p.x, p.y, p.z), quat.setFromEuler(euler.set(pitch, yaw, bank)), size.setScalar(s));

const inst = (g: THREE.BufferGeometry, m: THREE.Material, n: number, group: THREE.Group): THREE.InstancedMesh => {
  const mesh = new THREE.InstancedMesh(g, m, n);
  mesh.frustumCulled = false;
  mesh.count = 0;
  group.add(mesh);
  return mesh;
};

/** 땅의 결: 비탈에는 가로 지층과 세로로 씻긴 골, 물가에는 젖은 띠 */
function rockMaterial(): THREE.MeshStandardMaterial {
  const m = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.94, metalness: 0 });
  m.onBeforeCompile = (s) => {
    s.vertexShader = s.vertexShader.replace('#include <common>', '#include <common>\nvarying vec3 vRock, vRockN;').replace('#include <begin_vertex>', '#include <begin_vertex>\nvRock = position; vRockN = normal;');
    s.fragmentShader = s.fragmentShader.replace('#include <common>', `#include <common>\nvarying vec3 vRock, vRockN;\n${NOISE_GLSL}`).replace('#include <color_fragment>', /* glsl */ `#include <color_fragment>
      {
        float steep = smoothstep(0.9, 0.6, normalize(vRockN).y);
        float layer = sNoise(vec2(vRock.y * 0.16 + sNoise(vRock.xz * 0.012) * 5.0, 3.0));
        float gully = sNoise(vec2(vRock.x * 0.055 + vRock.z * 0.021, vRock.y * 0.008)) * 0.6 + sNoise(vRock.xz * 0.11) * 0.4;
        float grit = sNoise(vRock.xz * 0.5) * 0.5 + sNoise(vRock.xz * 0.05 + 7.0) * 0.5;
        diffuseColor.rgb *= mix(0.72 + grit * 0.56, 0.5 + layer * 0.55 + gully * 0.5, steep * min(GFX_EROSION, 1.0));
        diffuseColor.rgb *= mix(0.55, 1.0, smoothstep(1.5, 5.0, vRock.y));
      }`);
  };
  return m;
}
/** 애프터버너의 불기둥. 충격파 마디가 있고 뒤로 갈수록 붉다. */
function plumeMaterial(time: { value: number }): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide, uniforms: { uTime: time },
    vertexShader: /* glsl */ `
      varying float vT; varying vec3 vN, vE;
      void main() {
        vT = position.z;
        vec4 v = modelViewMatrix * instanceMatrix * vec4(position, 1.0);
        vN = normalize(mat3(modelViewMatrix) * mat3(instanceMatrix) * vec3(position.xy, 0.0));
        vE = normalize(-v.xyz);
        gl_Position = projectionMatrix * v;
      }`,
    fragmentShader: /* glsl */ `
      varying float vT; varying vec3 vN, vE; uniform float uTime;
      void main() {
        float core = pow(abs(dot(normalize(vN), vE)), 1.6);
        float node = 0.62 + 0.38 * pow(0.5 + 0.5 * cos(vT * 30.0 - 0.6), 3.0);
        float fade = pow(1.0 - vT, 1.5) * (0.86 + 0.14 * sin(uTime * 71.0 + vT * 24.0));
        vec3 c = mix(vec3(0.75, 0.82, 1.0), vec3(1.0, 0.46, 0.14), smoothstep(0.02, 0.5, vT));
        gl_FragColor = vec4(c * core * node * fade * 1.5, 1.0);
      }`,
  });
}
/** 빛 알갱이: 열원과 미사일의 꽁무니. 크기는 화면에서 끝을 두어 해처럼 번지지 않는다. */
class Lights {
  readonly mesh: THREE.Points;
  private readonly at = new THREE.BufferAttribute(new Float32Array(LIGHTS * 4), 4);
  constructor() {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(LIGHTS * 3), 3));
    g.setAttribute('aAt', this.at);
    const map = canvasTexture(64, 64, (c) => {
      const q = c.createRadialGradient(32, 32, 0, 32, 32, 32);
      for (const [k, a] of [[0, 1], [0.12, 0.95], [0.3, 0.32], [1, 0]] as const) q.addColorStop(k, `rgba(255,255,255,${a})`);
      c.fillStyle = q;
      c.fillRect(0, 0, 64, 64);
    });
    this.mesh = new THREE.Points(g, new THREE.ShaderMaterial({
      transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, uniforms: { map: { value: map }, uView: { value: 800 } },
      vertexShader: 'attribute vec4 aAt; uniform float uView; void main() { vec4 v = viewMatrix * vec4(aAt.xyz, 1.0); gl_Position = projectionMatrix * v; gl_PointSize = clamp(aAt.w * uView / max(-v.z, 1.0), 3.0, 170.0); }',
      fragmentShader: 'uniform sampler2D map; void main() { float a = texture2D(map, gl_PointCoord).a; gl_FragColor = vec4(mix(vec3(1.0, 0.5, 0.18), vec3(1.0, 0.96, 0.86), a) * a, 1.0); }',
    }));
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 5;
  }
  update(list: readonly (Vec3 & { s: number })[], height: number): void {
    const n = Math.min(list.length, LIGHTS);
    for (let i = 0; i < n; i++) this.at.setXYZW(i, list[i]!.x, list[i]!.y, list[i]!.z, list[i]!.s);
    this.at.needsUpdate = true;
    this.mesh.geometry.setDrawRange(0, n);
    this.mesh.visible = n > 0;
    (this.mesh.material as THREE.ShaderMaterial).uniforms.uView!.value = height;
  }
}

/** 현대전의 바다와 하늘: 항모, 전투기, 구름층, 깎인 섬과 발사함 */
export class ModernView {
  readonly group = new THREE.Group();
  readonly ocean: Ocean;
  readonly clouds = new Clouds(SKY.count, SKY.span, SKY.y, SKY.size, 0.92, SKY.seed);
  readonly trails: Trails;
  private readonly boat = new THREE.Group();
  private readonly jet = new THREE.Group();
  private readonly gear: THREE.Mesh;
  private readonly body: THREE.Mesh;
  private readonly shield: THREE.Mesh;
  private readonly shuttle: THREE.Mesh;
  private readonly foes: THREE.InstancedMesh;
  private readonly missiles: THREE.InstancedMesh;
  private readonly plumes: THREE.InstancedMesh;
  private readonly crew: THREE.InstancedMesh;
  private readonly shots = new Shots(40, 26, 0xffd27a);
  private readonly lights = new Lights();
  private readonly ship: THREE.Mesh;
  private readonly time = { value: 0 };
  private readonly posts: { x: number; z: number; yaw: number }[] = [];
  private readonly alive = new Set<number>();

  constructor(time: { value: number }, mobile: boolean) {
    const { group, boat, jet } = this;
    this.ocean = new Ocean(time, mobile);
    this.trails = new Trails(mobile ? 700 : 1200);
    const hull = hullMaterial();
    // 항모
    const deck = new THREE.Mesh(flightDeckGeo(), deckMaterial(mobile));
    const ship = new THREE.Mesh(carrierGeo(), hull);
    deck.receiveShadow = ship.receiveShadow = ship.castShadow = true;
    this.shield = new THREE.Mesh(shieldGeo(), hull);
    this.shield.position.set(BOAT.rail, BOAT.deck, -16.5);
    this.shuttle = new THREE.Mesh(shuttleGeo(), hull);
    this.shield.castShadow = true;
    boat.add(deck, ship, this.shield, this.shuttle);
    // 세워 둔 기체와 덮개
    const parked = [[24, -34, 1.9], [25, -50, 1.9], [25.5, -66, 1.9], [25, 72, 1.2], [24, 90, 1.2], [21, 108, 1.2], [-26, -34, -2.2], [-29, 96, -0.9]] as const;
    const paint = paintMaterial();
    const glass = glassMaterial();
    const our = jetGeo(OURS);
    const [rows, lids] = [inst(our, paint, parked.length, boat), inst(canopyGeo(), glass, parked.length, boat)];
    parked.forEach(([x, z, yaw], i) => [rows, lids].forEach((m) => m.setMatrixAt(i, pose({ x, y: BOAT.deck + BOAT.gear - 0.35, z }, yaw, 0, 0))));
    rows.count = lids.count = parked.length;
    rows.castShadow = rows.receiveShadow = true;
    // 갑판 요원: 노랑은 유도, 빨강은 무장, 초록은 사출, 흰 것은 안전
    this.crew = inst(crewGeo(), new THREE.MeshLambertMaterial({ vertexColors: true }), 22, boat);
    this.crew.castShadow = true;
    const rng = mulberry32(27);
    const spots = [[16.2, -33, 0xe8c22e], [15.4, -26, 0x3fae5a], [2.6, -31, 0xe8c22e], [2.2, -24, 0xd8dcd8], [16.8, -39, 0x3fae5a], [1.6, -40, 0x3fae5a], [17.4, -46, 0xc8402c]] as const;
    for (let i = 0; i < 22; i++) {
      const s = spots[i];
      const p = s ? { x: s[0], z: s[1], yaw: Math.atan2(s[0] - BOAT.rail, s[1] + 30) } : { x: 15 + rng() * 4, z: -60 + rng() * 170, yaw: rng() * 6 };
      this.posts.push(p);
      this.crew.setColorAt(i, tint.setHex(s ? s[2] : [0xe8c22e, 0xc8402c, 0x3fae5a, 0x3c72c8, 0xd8dcd8][i % 5]!));
    }
    this.crew.count = 22;
    // 내 기체
    this.body = new THREE.Mesh(our, paint);
    this.gear = new THREE.Mesh(gearGeo(), paint);
    this.body.castShadow = this.gear.castShadow = true;
    this.body.receiveShadow = true;
    jet.rotation.order = 'YXZ';
    jet.add(this.body, new THREE.Mesh(canopyGeo(), glass), this.gear);
    // 적과 날아다니는 것들
    this.foes = inst(jetGeo(THEIRS, true), paint, FOES, group);
    this.missiles = inst(missileGeo(), new THREE.MeshLambertMaterial({ vertexColors: true, emissive: 0x22252a }), MISSILES, group);
    this.plumes = inst(new THREE.CylinderGeometry(1, 0.12, 1, 14, 6, true).rotateX(-Math.PI / 2).translate(0, 0, 0.5), plumeMaterial(this.time), PLUMES, group);
    this.plumes.renderOrder = 4;
    // 섬, 발사대, 발사함
    const n = mobile ? 121 : 176;
    const table = isleTable(n);
    this.ship = new THREE.Mesh(shipGeo(), hull);
    this.ship.rotation.order = 'YXZ';
    group.add(this.ocean.mesh, this.clouds.mesh, this.trails.mesh, this.shots.mesh, this.lights.mesh, boat, jet, this.ship, new THREE.Mesh(isleGeo(table, n), rockMaterial()), new THREE.Mesh(sitesGeo(), hull));
    this.ocean.shoal(table, n, ISLE, FIELD);
    this.ocean.wake.set(0, BOAT.stern, 17, 1);
  }

  /** 총구: 기수 왼쪽 */
  muzzle(j: Jet): THREE.Vector3 {
    return new THREE.Vector3(0.5, 0.42, -6.6).applyMatrix4(pose(j, j.yaw, j.pitch, j.bank));
  }
  reset(): void {
    this.trails.clear();
  }

  /** height: 그리는 화면의 높이(px) */
  update(g: Sortie, dt: number, height: number, camera: THREE.Camera): void {
    this.time.value = (this.time.value + dt) % 1000;
    const t = this.time.value;
    const { jet } = this;
    const { me } = g;
    jet.position.set(me.x, me.y, me.z);
    jet.rotation.set(me.pitch, me.yaw, me.bank);
    const near = Math.hypot(me.x, me.z) < 2600;
    this.boat.visible = Math.hypot(me.x, me.z) < 8500;
    this.gear.visible = g.phase === 'launch' ? g.launch.step !== 'away' : g.phase === 'ending';
    this.crew.visible = near && me.y < 700;
    if (this.crew.visible) this.wave(g, t);
    // 배기 막이 판은 증기를 채울 때 서고, 떠나면 눕는다
    const up = g.phase === 'launch' ? (g.launch.step === 'align' ? 0 : g.launch.step === 'steam' ? smooth(0, 0.7, g.launch.k) : g.launch.step === 'dip' ? 1 - g.launch.k : 1) : 0;
    this.shield.rotation.x = up * 0.95;
    this.shuttle.position.set(BOAT.rail, BOAT.deck, g.phase === 'launch' ? Math.max(-136, me.z - 6) : -36);
    this.ocean.follow(camera.position);
    this.hulls(g);
    this.fly(g, t, dt);
    this.shots.update(g.rounds, me);
    this.sail(g);
    this.trails.update(dt);
    this.glow(g, height);
  }
  /** 갑판 요원의 몸짓: 사출 직전에는 무릎을 굽히고 앞을 가리킨다 */
  private wave(g: Sortie, t: number): void {
    const low = g.phase === 'launch' && (g.launch.step === 'burner' || g.launch.step === 'stroke');
    this.posts.forEach((p, i) => this.crew.setMatrixAt(i, m4.compose(pos.set(p.x, BOAT.deck, p.z), quat.setFromEuler(euler.set(low && i < 7 ? -0.22 : 0, p.yaw + Math.sin(t * 1.3 + i * 2) * 0.16, Math.sin(t * 2.1 + i) * 0.04)), size.set(1, low && i < 7 ? 0.7 : 1, 1))));
    this.crew.instanceMatrix.needsUpdate = true;
  }
  private hulls(g: Sortie): void {
    const { ship } = this;
    const s = g.ship;
    const down = s.state === 'sunk' ? Math.min(1, s.t / 26) : 0;
    ship.visible = down < 1;
    ship.position.set(s.x, -down * 26, s.z);
    ship.rotation.set(-down * 0.3, Math.PI / 2 + 0.3, down * 0.34 + Math.sin(this.time.value * 0.6) * 0.012);
  }
  private fly(g: Sortie, t: number, dt: number): void {
    const { foes, missiles, plumes, trails, alive } = this;
    alive.clear();
    foes.count = missiles.count = plumes.count = 0;
    const plume = (c: Jet, scale: number, k: number, wide = 1): void => {
      for (const s of [-0.78, 0.78]) {
        if (plumes.count >= PLUMES || k < 0.03) return;
        const at = new THREE.Vector3(s, 0, 8.1).applyMatrix4(pose(c, c.yaw, c.pitch, c.bank, scale));
        const flick = 0.92 + Math.sin(t * 90 + s * 7) * 0.08;
        plumes.setMatrixAt(plumes.count++, m4.compose(at, quat, size.set(0.52 * scale * wide, 0.52 * scale * wide, 8.5 * k * scale * flick)));
      }
    };
    const burn = g.phase === 'launch' ? g.launch.burner : g.burning ? 1 : 0;
    if (!g.failed) plume(g.me, 1, Math.max(burn, g.throttle * 0.16));
    for (const f of g.foes) {
      if (foes.count >= FOES) break;
      foes.setMatrixAt(foes.count, pose(f, f.yaw, f.pitch, f.bank, FOE));
      // 에이스는 새까맣다
      foes.setColorAt(foes.count++, tint.setHex(f.role === 'ace' ? 0x4a4a52 : 0xffffff));
      if (f.state === 'falling' || f.hp < f.max * 0.55) {
        alive.add(f.id);
        trails.lay(f.id, 'damage', f, 7);
      } else plume(f, FOE, f.role === 'ace' ? 0.7 : 0.3);
    }
    for (const m of g.missiles) {
      if (missiles.count >= MISSILES) break;
      const yaw = Math.atan2(-m.vx, -m.vz);
      const pitch = Math.atan2(m.vy, Math.hypot(m.vx, m.vz));
      missiles.setMatrixAt(missiles.count++, pose(m, yaw, pitch, 0, m.from === 'sam' ? 2.6 : 1.5));
      alive.add(m.id);
      trails.lay(m.id, m.from === 'sam' ? 'sam' : 'missile', m, m.from === 'sam' ? 13 : 8);
    }
    for (const f of g.flares) {
      alive.add(f.id);
      trails.lay(f.id, 'flare', f, 7);
    }
    // 다친 내 기체가 끄는 연기
    if (dt && (g.failed || g.hull <= 62)) {
      alive.add(0);
      const back = new THREE.Vector3(0.8, 0.2, 7.6).applyMatrix4(pose(g.me, g.me.yaw, g.me.pitch, g.me.bank));
      if (g.phase !== 'ending' || g.me.speed > 20) trails.lay(0, 'damage', back, g.hull <= 35 || g.failed ? 5 : 9);
    }
    trails.forget(alive);
    for (const m of [foes, missiles, plumes]) {
      m.visible = m.count > 0;
      m.instanceMatrix.needsUpdate = true;
    }
    if (foes.instanceColor) foes.instanceColor.needsUpdate = true;
  }
  /** 바다: 배와 기체의 상을 물에 비춘다 */
  private sail(g: Sortie): void {
    const { ocean } = this;
    const { me } = g;
    const far = me.z < -2700;
    // 가까운 배 하나만 비춘다
    if (far) {
      const { x, z, half, long, tall } = SHIP_BOX;
      const y = g.ship.state === 'sunk' ? 2 : 7;
      ocean.hull({ min: { x: x - long, y: 0, z: z - half * 2 }, max: { x: x + long, y, z: z + half * 2 } }, { min: { x: x - 16, y: 0, z: z - half }, max: { x: x + 16, y: y * (tall / 7), z: z + half } });
    } else ocean.hull({ min: { x: -26, y: 1, z: -140 }, max: { x: 28, y: BOAT.deck, z: 140 } }, { min: { x: 21, y: BOAT.deck, z: 16 }, max: { x: 30, y: 46, z: 50 } });
    const shades: Vec3[] = [me, ...g.foes];
    ocean.shades.forEach((v, i) => (shades[i] ? v.set(shades[i].x, shades[i].y, shades[i].z, 7) : v.set(0, -999, 0, 0)));
  }
  private glow(g: Sortie, height: number): void {
    const list: (Vec3 & { s: number })[] = [];
    for (const f of g.flares) list.push({ x: f.x, y: f.y, z: f.z, s: 9 * Math.min(1, f.left * 1.5) });
    for (const m of g.missiles) list.push({ x: m.x - m.vx * 0.004, y: m.y - m.vy * 0.004, z: m.z - m.vz * 0.004, s: m.from === 'sam' ? 10 : 6 });
    this.lights.update(list, height);
  }
}
