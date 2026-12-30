import * as THREE from 'three';
import { MARKS, type BreachMission } from '../core/breach';
import { DOOR_H } from '../core/bunkermap';
import { leafPose } from '../core/doorleaf';
import { mulberry32 } from '../core/math';
import { GeoBuilder } from './build';
import { HIDE, pool } from './front';
import { canvasTexture } from './textures';

/** 한 번에 날아다니거나 바닥에 누운 문 조각: 문 넷, 문마다 열두 조각 */
const [GONE, BITS] = [4, 12];
const m4 = new THREE.Matrix4();
const pos = new THREE.Vector3();
const quat = new THREE.Quaternion();
const euler = new THREE.Euler();
const size = new THREE.Vector3();
const at = (x: number, y: number, z: number, rx: number, ry: number, rz: number, sx = 1, sy = 1, sz = 1): THREE.Matrix4 => m4.compose(pos.set(x, y, z), quat.setFromEuler(euler.set(rx, ry, rz)), size.set(sx, sy, sz));

/** 조각마다 문짝에서의 자리와 크기, 날아가는 빠르기. 문마다 같은 꼴이고 도는 방향만 다르다. */
const SHARDS = (() => {
  const rnd = mulberry32(0xb2ea);
  return Array.from({ length: BITS }, (_, i) => ({
    u: ((i % 3) + 0.5) / 3 - 0.5 + (rnd() - 0.5) * 0.1, y: (Math.floor(i / 3) + 0.5) * (DOOR_H / 4), w: 0.24 + rnd() * 0.14, h: 0.3 + rnd() * 0.26,
    out: 2.4 + rnd() * 4.2, side: (rnd() - 0.5) * 3.4, up: 0.6 + rnd() * 2.8, spin: (rnd() - 0.5) * 17, turn: (rnd() - 0.5) * 9,
  }));
})();
const holeTexture = (): THREE.CanvasTexture => canvasTexture(64, 64, (c) => {
  const g = c.createRadialGradient(32, 32, 2, 32, 32, 30);
  g.addColorStop(0, 'rgba(6,7,8,1)');
  g.addColorStop(0.24, 'rgba(10,11,12,1)');
  g.addColorStop(0.32, 'rgba(206,212,214,.95)');
  g.addColorStop(0.5, 'rgba(120,126,130,.55)');
  g.addColorStop(1, 'rgba(60,62,64,0)');
  c.fillStyle = g;
  c.fillRect(0, 0, 64, 64);
});
/** 금: 가운데에서 뻗는 꺾인 줄기와 잔가지 */
const crackTexture = (): THREE.CanvasTexture => canvasTexture(256, 512, (c) => {
  const rnd = mulberry32(0xc4ac);
  c.lineCap = 'round';
  const crawl = (x: number, y: number, a: number, w: number): void => {
    for (let i = 0; i < 9 && w > 0.6; i++) {
      const [nx, ny] = [x + Math.cos(a) * (16 + rnd() * 22), y + Math.sin(a) * (16 + rnd() * 22)];
      for (const [hue, k] of [['rgba(190,198,202,.4)', 1.9], ['rgba(10,12,14,.85)', 0.8]] as const) {
        c.strokeStyle = hue;
        c.lineWidth = w * k;
        c.beginPath();
        c.moveTo(x, y);
        c.lineTo(nx, ny);
        c.stroke();
      }
      if (rnd() < 0.4) crawl(nx, ny, a + (rnd() - 0.5) * 2.4, w * 0.55);
      [x, y, a, w] = [nx, ny, a + (rnd() - 0.5) * 1.1, w * 0.86];
    }
  };
  for (let i = 0; i < 9; i++) crawl(128 + (rnd() - 0.5) * 30, 250 + (rnd() - 0.5) * 50, (i / 9) * 6.283 + rnd() * 0.5, 5);
});
/** 폭약: 문틀에 붙인 띠 셋과 뇌관 상자 */
function chargeGeo(): THREE.BufferGeometry {
  const b = new GeoBuilder(false, 0.2);
  b.b(0, 1.35, 0, 0.09, 1.5, 0.05, 0x6b7a3c).b(0, 0.7, 0.01, 0.13, 0.06, 0.05, 0x22262a).b(0, 1.95, 0.01, 0.13, 0.06, 0.05, 0x22262a);
  return b.b(0, 1.32, 0.05, 0.16, 0.22, 0.08, 0x2b3036).b(0, 1.36, 0.095, 0.09, 0.07, 0.01, 0xff5a3c).b(0.03, 1.2, 0.06, 0.012, 0.3, 0.012, 0xd8b23c, 0, 0, 0.4).build();
}
/** 떨어져 매달린 손잡이와 뜯긴 자리 */
const handleGeo = (): THREE.BufferGeometry => new GeoBuilder(false, 0.2).b(0, 0, 0, 0.13, 0.2, 0.012, 0x0c0e10).b(0.05, -0.14, 0.03, 0.05, 0.3, 0.045, 0xe2d9c0, 0, 0, 1.9).build();

/** 문이 맞고 부서지는 모습: 탄흔, 금, 뜯긴 손잡이, 붙은 폭약, 날아가는 조각, 충격파 링 */
export class BreachView {
  private readonly holes: THREE.InstancedMesh;
  private readonly cracks: THREE.InstancedMesh;
  private readonly handles: THREE.InstancedMesh;
  private readonly shards: THREE.InstancedMesh;
  private readonly charge: THREE.Mesh;
  private readonly lamp: THREE.Mesh<THREE.SphereGeometry, THREE.MeshBasicMaterial>;
  private readonly ring: THREE.Mesh<THREE.RingGeometry, THREE.MeshBasicMaterial>;

  constructor(group: THREE.Object3D, doors: number) {
    const decal = (map: THREE.Texture): THREE.MeshLambertMaterial => new THREE.MeshLambertMaterial({ map, transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2 });
    this.holes = pool(group, new THREE.PlaneGeometry(0.11, 0.11), decal(holeTexture()), doors * MARKS, false);
    this.cracks = pool(group, new THREE.PlaneGeometry(1, DOOR_H * 0.94), decal(crackTexture()), doors * 2, false);
    const mat = new THREE.MeshLambertMaterial({ vertexColors: true });
    this.handles = pool(group, handleGeo(), mat, doors * 2, false);
    this.shards = pool(group, new GeoBuilder(false, 0.3).b(0, 0, 0, 1, 1, 0.07, 0x5b676c).b(0.1, 0.2, 0.04, 0.7, 0.16, 0.02, 0x46525a).b(-0.3, -0.42, 0, 0.3, 0.2, 0.072, 0xc98a34).build(), mat, GONE * BITS);
    this.charge = new THREE.Mesh(chargeGeo(), mat);
    this.lamp = new THREE.Mesh(new THREE.SphereGeometry(0.035, 8, 6), new THREE.MeshBasicMaterial({ color: 0xff3a24, fog: false }));
    this.ring = new THREE.Mesh(new THREE.RingGeometry(0.72, 1, 48), new THREE.MeshBasicMaterial({ color: 0xffd9a0, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide, fog: false }));
    this.ring.renderOrder = 6;
    group.add(this.charge, this.lamp, this.ring);
  }

  update(m: BreachMission, time: number): void {
    let last: { x: number; z: number; turn: number; age: number } | null = null;
    const gone = m.doors.filter((d) => m.wearOf(d).destroyed).sort((a, b) => m.wearOf(b).goneAt - m.wearOf(a).goneAt).slice(0, GONE);
    m.doors.forEach((d, i) => {
      const w = m.wearOf(d);
      const p = leafPose(d.def, d.swings, d.t);
      // 문짝을 따라 도는 좌표: along은 경첩에서 잰 거리, off는 앞뒤로 띄운 거리
      const [cx, cz] = [Math.cos(p.ry), -Math.sin(p.ry)];
      const [nx, nz] = [Math.sin(p.ry), Math.cos(p.ry)];
      for (let k = 0; k < MARKS; k++) {
        const q = w.destroyed ? undefined : w.marks[k];
        if (!q) {
          this.holes.setMatrixAt(i * MARKS + k, HIDE);
          continue;
        }
        // 닫혔을 때 벽을 따라 잰 자리를 문짝 위의 자리로 옮긴다
        const along = Math.abs((d.hinge * d.def.w) / 2 - q.along);
        const face = leafPose(d.def, d.swings, 0).ry;
        const n0 = d.def.axis === 'z' ? Math.sin(face) : Math.cos(face);
        const s = n0 * q.side > 0 ? 1 : -1;
        this.holes.setMatrixAt(i * MARKS + k, at(p.pivot.x + cx * along + nx * s * 0.056, q.y, p.pivot.z + cz * along + nz * s * 0.056, 0, p.ry + (s > 0 ? 0 : Math.PI), k * 1.7, 0.8 + (k % 3) * 0.2, 0.8 + (k % 3) * 0.2));
      }
      for (const [k, s] of [1, -1].entries()) {
        const bad = !w.destroyed && w.stage >= 2;
        const mid = p.len * 0.5;
        this.cracks.setMatrixAt(i * 2 + k, bad ? at(p.pivot.x + cx * mid + nx * s * 0.055, DOOR_H / 2, p.pivot.z + cz * mid + nz * s * 0.055, 0, p.ry + (s > 0 ? 0 : Math.PI), 0, p.len * 0.94) : HIDE);
        const grip = p.len * 0.86;
        this.handles.setMatrixAt(i * 2 + k, bad ? at(p.pivot.x + cx * grip + nx * s * 0.105, 1.08, p.pivot.z + cz * grip + nz * s * 0.105, 0, p.ry + (s > 0 ? 0 : Math.PI), 0) : HIDE);
      }
      if (w.breach === 'charge' && w.destroyed) {
        const age = m.time - w.goneAt;
        if (age < 0.6 && (!last || age < last.age)) last = { x: d.def.x, z: d.def.z, turn: d.def.axis === 'z' ? Math.PI / 2 : 0, age };
      }
    });
    for (let g = 0; g < GONE; g++) {
      const d = gone[g];
      SHARDS.forEach((q, k) => {
        const i = g * BITS + k;
        if (!d) return void this.shards.setMatrixAt(i, HIDE);
        const w = m.wearOf(d);
        const t = Math.max(0, m.time - w.goneAt);
        const hard = w.breach === 'charge' ? 1.35 : w.breach === 'shot' ? 0.5 : 1;
        // 포물선으로 떨어져 바닥에 눕는다
        const land = (q.up + Math.sqrt(q.up * q.up + 19.6 * (q.y - 0.05))) / 9.8;
        const f = Math.min(t, land);
        const [out, side] = [q.out * hard * f * w.push, q.u * d.def.w + q.side * hard * f * 0.4];
        const y = Math.max(0.05, q.y + q.up * f - 4.9 * f * f);
        const turn = d.def.axis === 'z' ? Math.PI / 2 : 0;
        const down = t >= land;
        this.shards.setMatrixAt(i, at(d.def.x + (d.def.axis === 'z' ? out : side), y, d.def.z + (d.def.axis === 'z' ? side : out), down ? Math.PI / 2 : q.spin * f, turn + q.turn * f, down ? 0 : q.spin * 0.4 * f, q.w, q.h));
      });
    }
    for (const o of [this.holes, this.cracks, this.handles, this.shards]) {
      o.instanceMatrix.needsUpdate = true;
      o.visible = m.doors.some((d) => m.wearOf(d).damaged || m.wearOf(d).destroyed);
    }

    const c = m.charge;
    this.charge.visible = this.lamp.visible = !!c;
    if (c) {
      const { x, z, axis, w } = c.door.def;
      const edge = -c.door.hinge * (w / 2 - 0.1);
      const off = c.side * 0.07;
      this.charge.position.set(axis === 'z' ? x + off : x + edge, 0, axis === 'z' ? z + edge : z + off);
      this.charge.rotation.y = axis === 'z' ? (c.side * Math.PI) / 2 : c.side > 0 ? 0 : Math.PI;
      this.lamp.position.copy(this.charge.position).add(pos.set(axis === 'z' ? c.side * 0.11 : 0, 1.36, axis === 'z' ? 0 : c.side * 0.11));
      this.lamp.material.color.setHex(Math.sin(time * (18 + (1.4 - c.t) * 30)) > 0 ? 0xffe0b0 : 0x7a1408);
    }
    const r = last as { x: number; z: number; turn: number; age: number } | null;
    this.ring.visible = !!r;
    if (r) {
      this.ring.position.set(r.x, 1.25, r.z);
      this.ring.rotation.y = r.turn;
      this.ring.scale.setScalar(0.5 + r.age * 11);
      this.ring.material.opacity = Math.max(0, 1 - r.age / 0.6) ** 1.5;
    }
  }
}
