import * as THREE from 'three';
import { clamp, smooth, type Vec3 } from '../../core/math';
import { DAWN, type Strait } from '../../core/naval1';
import { ACTIVE, CONTACT, ZONE, type Escort } from '../../core/naval2';
import { pathOf, type Last } from '../../core/naval4';
import { ahead, flat, relative, yawOf, type Spot } from '../../core/navalop';
import { graphics } from '../../render/graphics';
import { waveAt } from '../../render/ocean';
import { hullMaterial } from '../../render/pbr';
import { Ocean } from '../../render/sea';
import { AIR, HAZE_GLSL } from '../atmosphere';
import { NOISE_GLSL } from '../build';
import { inst, Lights, m4, pose } from '../glow';
import { missileGeo } from '../moderngeo';
import { barrelGeo, boatGeo, BOXES, bridgeGeo, cargoGeo, chargeGeo, ciwsGeo, destroyerGeo, flagGeo, frigateGeo, heliGeo, rotorGeo, slbmGeo, turretGeo } from '../navalgeo';
import { Shots } from '../planes';
import { Clouds } from '../sky';
import { Trails } from '../trails';

/** 우리 배에서의 자리: 함교의 눈, 포탑, 근접포, 수직 발사관 */
export const DECK = { eye: { x: 0, y: DAWN.eye, z: -9 }, gun: { x: 0, y: 8.2, z: -DAWN.gun }, ciws: { x: 0, y: 12.1, z: -20 }, stern: 76 } as const;
/** 멀리서도 보이게 키워 그리는 배율: 미사일, 떠오르는 탄 */
const GROW = { missile: 2.2, crow: 2.6, slbm: 4.5, spear: 3 } as const;
const [RINGS, WAKES, MISSILES, LINES] = [10, 12, 22, 40];
/** 포문: 몇 번째 포탑의 어느 쪽 포신인지. 앞 포탑은 쌍열, 그 뒤 한 단 높은 포탑은 단열이다. */
const GUNS = [{ turret: 1, x: 0 }, { turret: 0, x: -0.85 }, { turret: 0, x: 0.85 }] as const;
/** 포탑의 자리: 갑판에서의 높이와 앞 포탑에서 뒤로 물러난 거리 */
const TURRETS = [{ up: 0, back: 0 }, { up: 2.5, back: 9 }] as const;
/** 불붙는 갑판 자리 */
const WOUNDS = [[6, 9, -24], [-6.5, 9, 2], [5, 9, 30]] as const;
const tint = new THREE.Color();
const muzzle = new THREE.Vector3();
const place = new THREE.Vector3();
const turn = new THREE.Euler(0, 0, 0, 'YXZ');

/** 배가 끌고 가는 흰 자취: 뱃머리에서 갈라지고 뒤로 갈수록 옅다 */
function wakeMaterial(time: { value: number }): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    transparent: true, depthWrite: false, uniforms: { uTime: time, uAir: AIR },
    vertexShader: /* glsl */ `
      varying vec2 vUv; varying vec3 vRay;
      void main() {
        vUv = uv;
        vec4 w = modelMatrix * instanceMatrix * vec4(position, 1.0);
        vRay = w.xyz - cameraPosition;
        gl_Position = projectionMatrix * viewMatrix * w;
      }`,
    fragmentShader: /* glsl */ `
      ${HAZE_GLSL}${NOISE_GLSL}
      varying vec2 vUv; varying vec3 vRay; uniform float uTime;
      void main() {
        float back = 1.0 - vUv.y, side = abs(vUv.x - 0.5) * 2.0;
        float arm = smoothstep(0.16, 0.0, abs(side - 0.12 - back * 0.8)) * (1.0 - back);
        float churn = smoothstep(0.2 + back * 0.2, 0.0, side) * smoothstep(0.0, 0.12, back) * pow(1.0 - back, 0.7);
        float run = sNoise(vec2(vUv.x * 26.0, back * 30.0 - uTime * 1.5)) * 0.6 + sNoise(vec2(vUv.x * 70.0, back * 90.0 - uTime * 3.0)) * 0.4;
        float a = max(arm, churn) * smoothstep(0.25, 0.62, run);
        gl_FragColor = vec4(mix(AIR_FOAM, hazeColor(normalize(vRay)), hazeAmount(vRay)), a * 0.9);
      }`,
  });
}

/** 해전의 물 위: 우리 구축함과 적함, 수송선단, 헬기, 미사일, 떠오르는 탄. 제1·2막과 제4막 뒷부분이 함께 쓴다. */
export class SeaView {
  readonly group = new THREE.Group();
  readonly ocean: Ocean;
  readonly trails: Trails;
  private readonly ship = new THREE.Group();
  private readonly turrets = TURRETS.map(() => new THREE.Group());
  private readonly barrels: readonly THREE.Mesh[];
  /** 우리 배의 겉칠. 전투배치의 붉은 등이 여기에 비친다. */
  private readonly skin = hullMaterial();
  private readonly ciws: THREE.Mesh;
  private readonly bridge: THREE.Mesh;
  private readonly boats: THREE.InstancedMesh;
  private readonly frigates: THREE.InstancedMesh;
  private readonly flag: THREE.InstancedMesh;
  private readonly cargo: THREE.InstancedMesh;
  private readonly heli = new THREE.Group();
  private readonly rotor: THREE.Mesh;
  private readonly cable: THREE.Mesh;
  private readonly missiles: THREE.InstancedMesh;
  private readonly charges: THREE.InstancedMesh;
  private readonly rockets: THREE.InstancedMesh;
  private readonly wakes: THREE.InstancedMesh;
  private readonly rings: THREE.InstancedMesh;
  /** 바다 위에 그은 선과 막아설 자리의 부채꼴 */
  private readonly lines: THREE.InstancedMesh;
  private readonly fan: THREE.Mesh<THREE.BufferGeometry, THREE.MeshBasicMaterial>;
  private readonly shots = new Shots(24, 34, 0xffd9a0);
  private readonly lights = new Lights(40);
  private readonly alive = new Set<number>();
  private readonly glow: (Vec3 & { s: number })[] = [];
  /** 포신마다 물러난 정도 0..1 */
  private readonly kicks = GUNS.map(() => 0);
  /** 쏠 때마다 함체가 밀려 기우는 정도 */
  private heave = 0;
  private turretYaw = 0;

  constructor(private readonly time: { value: number }, mobile: boolean) {
    const { group, ship } = this;
    this.ocean = new Ocean(time, mobile);
    this.trails = new Trails(mobile ? 700 : 1200);
    const hull = hullMaterial();
    const mesh = (g: THREE.BufferGeometry): THREE.Mesh => {
      const m = new THREE.Mesh(g, this.skin);
      m.castShadow = m.receiveShadow = true;
      return m;
    };
    const [tube, house] = [barrelGeo(), turretGeo()];
    this.barrels = GUNS.map(({ turret, x }) => {
      const m = mesh(tube);
      m.position.set(x, 2, 0);
      this.turrets[turret]!.add(m);
      return m;
    });
    this.turrets.forEach((t, i) => {
      const { up, back } = TURRETS[i]!;
      t.add(mesh(house));
      t.position.set(DECK.gun.x, DECK.gun.y + up, DECK.gun.z + back);
      if (up) ship.add(mesh(new THREE.CylinderGeometry(2.9, 3.2, up, 20).translate(DECK.gun.x, DECK.gun.y + up / 2, DECK.gun.z + back)));
    });
    this.ciws = mesh(ciwsGeo());
    this.ciws.position.set(DECK.ciws.x, DECK.ciws.y, DECK.ciws.z);
    this.bridge = new THREE.Mesh(bridgeGeo(), this.skin);
    this.bridge.position.set(DECK.eye.x, DECK.eye.y, DECK.eye.z);
    const stand = new THREE.Mesh(new THREE.BoxGeometry(4.4, 4.2, 4.4).translate(DECK.ciws.x, DECK.ciws.y - 2.1, DECK.ciws.z), new THREE.MeshStandardMaterial({ color: 0x8593a0, roughness: 0.62, metalness: 0.4 }));
    ship.add(mesh(destroyerGeo()), stand, ...this.turrets, this.ciws, this.bridge);
    this.skin.emissive.setHex(0xff1a08);
    this.skin.emissiveIntensity = 0;
    ship.rotation.order = this.heli.rotation.order = 'YXZ';
    this.boats = inst(boatGeo(), hull, 6, group);
    this.frigates = inst(frigateGeo(), hull, 3, group);
    this.flag = inst(flagGeo(), hull, 1, group);
    this.cargo = inst(cargoGeo(), hull, 4, group);
    this.rotor = new THREE.Mesh(rotorGeo(), hull);
    this.rotor.position.set(0, 3.1, -0.6);
    this.cable = new THREE.Mesh(new THREE.BoxGeometry(0.12, 1, 0.12).translate(0, -0.5, 0), new THREE.MeshBasicMaterial({ color: 0x2a3035 }));
    this.heli.add(new THREE.Mesh(heliGeo(), hull), this.rotor);
    const paint = new THREE.MeshLambertMaterial({ vertexColors: true, emissive: 0x22252a });
    this.missiles = inst(missileGeo(), paint, MISSILES, group);
    this.charges = inst(chargeGeo(), paint, 12, group);
    this.rockets = inst(slbmGeo(), paint, 3, group);
    // 자취: 뱃머리가 위(uv.y=1), 배꼬리 쪽으로 눕힌 판
    this.wakes = inst(new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2).translate(0, 0, 0.5), wakeMaterial(time), WAKES, group);
    this.wakes.renderOrder = 1;
    const light = { transparent: true, opacity: 0.8, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide, fog: false, toneMapped: false } as const;
    this.rings = inst(new THREE.RingGeometry(0.965, 1, 96).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial(light), RINGS, group);
    this.lines = inst(new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial(light), LINES, group);
    // 부채꼴의 가운데가 뱃머리 쪽(-z)을 본다
    this.fan = new THREE.Mesh(new THREE.RingGeometry(ZONE.stand - 110, ZONE.r, 40, 1, Math.PI / 2 - ZONE.half, ZONE.half * 2).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ ...light, opacity: 0.16 }));
    this.rings.renderOrder = this.lines.renderOrder = this.fan.renderOrder = 2;
    group.add(this.ocean.mesh, new Clouds(mobile ? 26 : 40, 9000, [900, 1700], [160, 420], 0.8, 91).mesh, this.trails.mesh, this.shots.mesh, this.lights.mesh, ship, this.heli, this.cable, this.fan);
  }

  reset(): void {
    this.trails.clear();
    this.heave = this.turretYaw = 0;
    this.kicks.fill(0);
  }
  /** 물결에 실린 배의 높이와 기울기. long: 선체 길이 */
  rock(p: Spot, yaw: number, long: number): { y: number; pitch: number; bank: number } {
    const k = graphics.of('wave');
    const t = this.time.value;
    const [bow, tail] = [ahead(p, yaw, long * 0.36), ahead(p, yaw, -long * 0.36)];
    const [a, b, c] = [waveAt(bow.x, bow.z, t, k), waveAt(tail.x, tail.z, t, k), waveAt(p.x, p.z, t, k)];
    // 긴 배일수록 물결을 타고 넘어 덜 흔들린다
    const ease = clamp(70 / long, 0.4, 1);
    return { y: (a.y + b.y + c.y) * 0.3 * ease, pitch: Math.atan2(a.y - b.y, long * 0.72) * 0.9, bank: (c.dx * Math.cos(yaw) - c.dz * Math.sin(yaw)) * 0.8 * ease };
  }
  /** 우리 배를 그 자리에 놓고 물에 비춘다 */
  private moor(p: Spot, yaw: number, speed: number, roll = 0): void {
    const { ship, ocean } = this;
    const w = this.rock(p, yaw, 152);
    ship.position.set(p.x, w.y, p.z);
    ship.rotation.set(w.pitch, yaw, w.bank + roll);
    ocean.trail(p, yaw, DECK.stern, 9, 150, clamp(speed / 11, 0, 1.1));
    const [half, long, deck, tall] = BOXES.ours;
    const c = Math.abs(Math.cos(yaw));
    const [ex, ez] = [half * c + long * (1 - c), long * c + half * (1 - c)];
    ocean.hull({ min: { x: p.x - ex, y: 0, z: p.z - ez }, max: { x: p.x + ex, y: deck, z: p.z + ez } }, { min: { x: p.x - half, y: deck, z: p.z - 16 }, max: { x: p.x + half, y: tall, z: p.z + 20 } });
  }
  /** 방금 놓은 배의 옆 기울기 */
  roll = 0;
  /** 물결을 타는 함교의 눈 */
  eye(p: Spot, yaw: number, helm: number): THREE.Vector3 {
    const w = this.rock(p, yaw, 152);
    this.roll = w.bank + helm * 0.05 + this.heave;
    return muzzle.set(DECK.eye.x, DECK.eye.y, DECK.eye.z).applyEuler(turn.set(w.pitch, yaw, this.roll)).add(place.set(p.x, w.y, p.z));
  }
  /** 다음 판을 놓기 전에 비운다 */
  private begin(): void {
    for (const m of [this.boats, this.frigates, this.flag, this.cargo, this.missiles, this.charges, this.rockets, this.wakes, this.rings, this.lines]) m.count = 0;
    this.heli.visible = this.cable.visible = this.fan.visible = false;
    this.alive.clear();
    this.glow.length = 0;
  }
  private put(m: THREE.InstancedMesh, p: Vec3, yaw: number, pitch = 0, bank = 0, s = 1): void {
    if (m.count < m.instanceMatrix.count) m.setMatrixAt(m.count++, pose(p, yaw, pitch, bank, s));
  }
  /** 떠다니는 배 하나. down: 가라앉은 정도 0..1 */
  private float(m: THREE.InstancedMesh, p: Spot, yaw: number, long: number, speed: number, down = 0, side = 1): void {
    const w = this.rock(p, yaw, long);
    this.put(m, { x: p.x, y: w.y - down * 24, z: p.z }, yaw, w.pitch - down * 0.42 * side, w.bank + down * 0.6 * side);
    if (speed > 1 && down < 0.3 && this.wakes.count < WAKES) {
      const bow = ahead(p, yaw, long * 0.48);
      this.wakes.setMatrixAt(this.wakes.count++, pose({ x: bow.x, y: 0.9, z: bow.z }, yaw, 0, 0).scale(muzzle.set(long * 0.95, 1, long * (1 + speed * 0.07))));
    }
  }
  private ring(p: Spot, r: number, color: number, k: number): void {
    const { rings } = this;
    if (rings.count >= RINGS || k <= 0) return;
    rings.setMatrixAt(rings.count, m4.makeScale(r, 1, r).setPosition(p.x, 2.2, p.z));
    rings.setColorAt(rings.count++, tint.setHex(color).multiplyScalar(k));
  }
  /** 바다 위의 곧은 선 한 토막 */
  private line(p: Spot, q: Spot, width: number, color: number, k: number): void {
    const { lines } = this;
    if (lines.count >= LINES) return;
    lines.setMatrixAt(lines.count, pose({ x: (p.x + q.x) / 2, y: 2.4, z: (p.z + q.z) / 2 }, Math.atan2(p.x - q.x, p.z - q.z), 0, 0).scale(muzzle.set(width, 1, flat(p, q))));
    lines.setColorAt(lines.count++, tint.setHex(color).multiplyScalar(k));
  }
  private dart(m: Vec3 & { vx: number; vy: number; vz: number }, s: number): void {
    this.put(this.missiles, m, Math.atan2(-m.vx, -m.vz), Math.atan2(m.vy, Math.hypot(m.vx, m.vz)), 0, s);
  }
  private smoke(id: number, kind: 'missile' | 'sam' | 'damage' | 'slbm' | 'bubble', p: Vec3, gap: number): void {
    this.alive.add(id);
    this.trails.lay(id, kind, p, gap);
  }
  private end(dt: number, height: number, camera: THREE.Camera): void {
    for (const m of [this.boats, this.frigates, this.flag, this.cargo, this.missiles, this.charges, this.rockets, this.wakes, this.rings, this.lines]) {
      m.visible = m.count > 0;
      m.instanceMatrix.needsUpdate = true;
    }
    for (const m of [this.rings, this.lines]) if (m.instanceColor) m.instanceColor.needsUpdate = true;
    this.trails.forget(this.alive);
    this.trails.update(dt);
    this.lights.update(this.glow, height);
    this.ocean.follow(camera.position);
  }

  /* ---------- 제1막 ---------- */
  strait(g: Strait, dt: number, height: number, camera: THREE.Camera): void {
    this.begin();
    const { me } = g;
    this.moor(me, me.yaw, me.speed, me.helm * 0.05 + this.heave);
    this.skin.emissiveIntensity = g.quarters.light * 0.22;
    this.bridge.visible = true;
    this.aim(g.aim.yaw - me.yaw, Math.max(0.02, g.aim.pitch + 0.05), dt);
    const { ciws, prey } = g;
    this.train(prey ? { yaw: Math.atan2(me.x - prey.x, me.z - prey.z) - me.yaw, pitch: Math.atan2(prey.y - 14, flat(prey, me)) } : ciws.mode === 'manual' ? { yaw: g.aim.yaw - me.yaw, pitch: g.aim.pitch } : null, dt);
    g.body.fires.slice(0, WOUNDS.length).forEach((left, i) => {
      const p = this.wound(i);
      this.smoke(2000 + i, 'damage', p, 3);
      this.glow.push({ x: p.x, y: p.y + 1, z: p.z, s: clamp(left / 6, 0.3, 1) * (9 + Math.sin(this.time.value * 21 + i) * 2) });
    });
    for (const f of g.foes) {
      if (f.state === 'gone') continue;
      const down = f.state === 'sinking' ? smooth(0, 13, f.t) : 0;
      const [mesh, long] = f.kind === 'boat' ? [this.boats, 48] : f.kind === 'frigate' ? [this.frigates, 120] : [this.flag, 172];
      this.float(mesh, f, f.yaw, long, Math.hypot(f.vx, f.vz), down, f.id % 2 ? 1 : -1);
      if (f.fire > 0.05 || down) {
        this.smoke(f.id, 'damage', { x: f.x + Math.sin(this.time.value * 3 + f.id) * 6, y: 14 + (this.time.value * 9) % 7, z: f.z }, 6);
        this.glow.push({ x: f.x, y: 11 - down * 12, z: f.z, s: 16 * Math.max(f.fire, down ? 1 - down : 0) * (0.85 + Math.sin(this.time.value * 23 + f.id) * 0.15) });
      }
    }
    for (const m of g.shots) {
      this.dart(m, GROW.missile);
      this.smoke(m.id, m.stage === 'rise' ? 'sam' : 'missile', m, m.stage === 'rise' ? 5 : 9);
      this.glow.push({ x: m.x, y: m.y, z: m.z, s: 7 });
    }
    for (const c of g.crows) {
      if (c.t < 0) continue;
      this.dart(c, GROW.crow);
      this.smoke(c.id, 'missile', c, 10);
      this.glow.push({ x: c.x, y: c.y, z: c.z, s: 9 });
    }
    this.shots.update([...g.shells, ...g.rain], camera.position);
    this.end(dt, height, camera);
  }
  /** 포탑을 돌리고 포신을 올린다. 상부 구조 쪽으로는 돌지 않는다. */
  private aim(yaw: number, pitch: number, dt: number): void {
    const want = clamp(Math.atan2(Math.sin(yaw), Math.cos(yaw)), -2.3, 2.3);
    this.turretYaw += clamp(want - this.turretYaw, -2.6 * dt, 2.6 * dt);
    for (const t of this.turrets) t.rotation.y = this.turretYaw;
    this.barrels.forEach((b, i) => {
      const k = (this.kicks[i] = Math.max(0, this.kicks[i]! - dt * 2.4));
      b.rotation.x = clamp(pitch, -0.05, 0.7);
      b.position.z = -2 + k * 1.5;
    });
    this.heave *= Math.exp(-dt * 2.6);
  }
  private train(to: { yaw: number; pitch: number } | null, dt: number): void {
    const r = this.ciws.rotation;
    r.order = 'YXZ';
    const k = Math.min(1, dt * 12);
    r.y += Math.atan2(Math.sin((to?.yaw ?? 0) - r.y), Math.cos((to?.yaw ?? 0) - r.y)) * k;
    r.x += (clamp(to?.pitch ?? 0, -0.2, 0.9) - r.x) * k;
  }
  /** 쏘는 포문의 포구. 그 포신이 물러나고 함체가 쏘는 쪽의 반대로 밀린다. */
  gunMuzzle(no: number): THREE.Vector3 {
    this.kicks[no] = 1;
    this.heave = clamp(this.heave + Math.sin(this.turretYaw) * 0.012 + 0.002, -0.05, 0.05);
    this.ship.updateMatrixWorld();
    return new THREE.Vector3(0, 0, -7.8).applyMatrix4(this.barrels[no]!.matrixWorld);
  }
  /** 불붙은 갑판 자리 (세계 좌표) */
  wound(i: number): THREE.Vector3 {
    return new THREE.Vector3(...WOUNDS[i % WOUNDS.length]!).applyMatrix4(this.ship.matrixWorld);
  }
  ciwsMuzzle(): THREE.Vector3 {
    this.ship.updateMatrixWorld();
    return new THREE.Vector3(0, 1.6, -3).applyMatrix4(this.ciws.matrixWorld);
  }

  /* ---------- 제2막 ---------- */
  escort(g: Escort, dt: number, height: number, camera: THREE.Camera): void {
    this.begin();
    const { me, helo } = g;
    this.skin.emissiveIntensity = g.quarters.light * 0.1;
    this.moor(me, me.yaw, Math.abs(me.v), me.turn * me.v * 0.006);
    this.bridge.visible = false;
    this.aim(0, 0.05, dt);
    this.train(null, dt);
    for (const s of g.ships) if (s.sink < 26) this.float(this.cargo, s, s.yaw, 116, s.sink < 0 ? 6.5 : 0, s.sink < 0 ? 0 : smooth(0, 24, s.sink), s.id % 2 ? 1 : -1);
    for (const s of g.ships) {
      if (s.hp > 1 && s.sink < 0) continue;
      if (s.sink > 18) continue;
      this.smoke(s.id, 'damage', { x: s.x + Math.sin(this.time.value * 3 + s.id) * 6, y: 16 + (this.time.value * 9) % 7, z: s.z + 10 }, 6);
      this.glow.push({ x: s.x, y: 13, z: s.z + 8, s: 13 });
    }
    // 헬기는 갑판에 앉아 있거나 난다
    this.heli.visible = true;
    const deck = helo.step === 'deck';
    const w = deck ? this.rock(me, me.yaw, 152) : { y: 0, pitch: 0, bank: 0 };
    this.heli.position.set(helo.x, helo.y + (deck ? 0.2 : 0) + w.y, helo.z);
    this.heli.rotation.set(helo.step === 'out' || helo.step === 'back' ? -0.16 : w.pitch, helo.yaw, w.bank);
    this.rotor.rotation.y += dt * (deck && helo.t <= 0 ? 2 : 34);
    if (helo.step === 'dip') {
      this.cable.visible = true;
      this.cable.position.set(helo.x, helo.y - 1.6, helo.z);
      this.cable.scale.y = helo.y;
      this.ring(helo, 26 + (this.time.value * 24) % 60, 0x7fe8ff, 0.8);
    }
    // 어뢰가 지나간 거품 줄기: 우리 것은 옅고, 적의 것은 희다
    for (const f of g.fish) if (f.y > -60) this.smoke(f.id, 'bubble', { x: f.x, y: 0.9, z: f.z }, 6);
    for (const f of g.eels) {
      this.smoke(f.id, 'bubble', { x: f.x, y: 1.1, z: f.z }, 4);
      this.glow.push({ x: f.x, y: 1.2, z: f.z, s: 1.6 });
    }
    for (const c of g.charges) if (c.y > -3) this.put(this.charges, { x: c.x, y: c.y, z: c.z }, c.x, c.y * 0.3, 0, 2.2);
    if (g.wave >= 0) this.ring(me, Math.max(20, g.wave), 0x46e0c8, 1 - g.wave / (ACTIVE.range * 1.15));
    // 접촉의 추정 자리: 신뢰도가 차면 원이 좁아지고 붉어진다
    for (const c of g.contacts.values()) if (c.ranged) this.ring(c.at, 24 + (1 - c.conf) * CONTACT.error * 0.7, c.conf >= CONTACT.solid ? 0xff6a4a : 0xffc24a, 0.55 + Math.sin(this.time.value * 5) * 0.15);
    this.guide(g);
    for (const r of g.flights) {
      if (r.t < 0) continue;
      const k = r.t / r.sec;
      this.dart({ ...r, vx: r.to.x - r.from.x, vy: 9.8 * 2 * r.sec * r.sec * (1 - 2 * k) - r.from.y, vz: r.to.z - r.from.z }, 1.3);
      this.smoke(r.id, 'missile', r, 7);
      this.glow.push({ x: r.x, y: r.y, z: r.z, s: 5 });
    }
    this.shots.update([], camera.position);
    this.end(dt, height, camera);
  }
  /** 바다 위의 길잡이: 선단 항로, 호위 구역과 막아설 부채꼴, 적 어뢰의 길, 우리 기만기 */
  private guide(g: Escort): void {
    const { fan } = this;
    const { hub, me, incoming } = g;
    const pulse = 0.7 + Math.sin(this.time.value * 6) * 0.3;
    // 항로의 점선은 바다에 박혀 있고 배가 그 위를 지난다
    for (let i = 0; i < 12; i++) {
      const z = Math.floor((hub.z - 260) / 110) * 110 - i * 110;
      this.line({ x: hub.x, z }, { x: hub.x, z: z - 56 }, 5, 0x7dffb0, 0.5 * (1 - i / 13));
    }
    const inside = Math.abs(relative(hub, g.convoy.guard, me)) < ZONE.half && flat(hub, me) < ZONE.r + 60;
    const color = inside ? 0x7dffb0 : incoming ? 0xff5a3c : 0xffc24a;
    this.ring(hub, ZONE.r, 0x7dffb0, 0.2);
    fan.visible = true;
    fan.position.set(hub.x, 2.3, hub.z);
    fan.rotation.y = g.convoy.guard;
    fan.material.color.setHex(color).multiplyScalar(incoming ? pulse : 0.8);
    // 어뢰: 노리는 배까지의 길은 붉고, 기만기를 물면 그쪽으로 꺾인 노란 길이 된다
    for (const e of g.eels) {
      const to = e.lure ?? (e.target ? g.ships[e.target - 1]! : me);
      const far = flat(e, to);
      for (let d = 12; d < Math.min(far, 420); d += 42) this.line(ahead(e, yawOf(e, to), d), ahead(e, yawOf(e, to), Math.min(far, d + 24)), e.lure ? 3 : 4, e.lure ? 0xffe08a : 0xff4a30, (e.lure ? 0.7 : pulse) * (1 - d / 520));
      if (!e.lure) this.ring(e, 15 + (this.time.value * 30) % 22, 0xff4a30, 0.9);
    }
    for (const n of g.noises) this.ring(n, 6 + (n.t * 42) % 64, 0xffe08a, 0.9 * (1 - ((n.t * 42) % 64) / 64));
  }

  /* ---------- 제4막의 하늘 ---------- */
  /** fall: 놓친 탄두가 떨어지는 자리 */
  last(g: Last, dt: number, height: number, camera: THREE.Camera, fall: readonly Vec3[]): void {
    this.begin();
    this.moor({ x: 0, z: 9 }, 0, 6);
    this.skin.emissiveIntensity = 0;
    this.bridge.visible = false;
    this.aim(clamp(g.aim.yaw, -1, 1), g.aim.pitch, dt);
    this.train({ yaw: g.aim.yaw, pitch: g.aim.pitch }, dt);
    for (const r of g.risers) {
      if (r.state !== 'boost' && r.state !== 'mid') continue;
      const mid = r.state === 'mid';
      const [p, q] = [pathOf(r.t, r.side, { x: 0, z: 0 }), pathOf(r.t + 0.2, r.side, { x: 0, z: 0 })];
      const [vx, vy, vz] = [q.x - p.x, q.y - p.y, q.z - p.z];
      this.put(this.rockets, r, Math.atan2(-vx, -vz), Math.atan2(vy, Math.hypot(vx, vz)), 0, GROW.slbm * (mid ? 0.72 : 1));
      this.smoke(r.id + 900, mid ? 'sam' : 'slbm', { x: r.x, y: r.y - 26, z: r.z }, mid ? 40 : 17);
      this.glow.push({ x: r.x, y: r.y - 30, z: r.z, s: mid ? 34 : 90 }, { x: r.x, y: r.y - 60, z: r.z, s: mid ? 0 : 60 });
    }
    for (const s of g.spears) {
      const u = clamp(s.t / s.eta, 0, 1);
      const [dx, dy, dz] = u < 0.2 ? [0, 1, -0.2] : [s.to.x - s.x, s.to.y - s.y, s.to.z - s.z];
      this.put(this.missiles, s, Math.atan2(-dx, -dz), Math.atan2(dy, Math.hypot(dx, dz)), 0, GROW.spear);
      this.smoke(s.id + 1900, 'sam', s, 14);
      this.glow.push({ x: s.x, y: s.y - 2, z: s.z, s: 16 });
    }
    if (fall[0]) this.smoke(1899, 'slbm', fall[0], 24);
    fall.forEach((p, i) => this.glow.push({ ...p, s: 330 / (1 + i * 0.7) }));
    this.shots.update([], camera.position);
    this.end(dt, height, camera);
  }
}
