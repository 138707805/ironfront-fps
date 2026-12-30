import * as THREE from 'three';
import { DOOR_H, type DoorDef } from '../core/bunkermap';
import type { Door } from '../core/cqb';
import { arrowOf, lampOf, leafPose, LEAF, signOf, SIGN_TEXT } from '../core/doorleaf';
import { lerp } from '../core/math';
import { GeoBuilder } from './build';
import { HIDE, pool } from './front';
import { canvasTexture } from './textures';

const m4 = new THREE.Matrix4();
const pos = new THREE.Vector3();
const quat = new THREE.Quaternion();
const euler = new THREE.Euler();
const size = new THREE.Vector3();
const color = new THREE.Color();
/** 바닥 화살표가 보이는 거리(m) */
const ARROW_FAR = 9;
const AMBER = 0xffa02e;
const GREEN = 0x4dff8c;

const put = (mesh: THREE.InstancedMesh, i: number, x: number, y: number, z: number, ry: number, sx = 1): void => {
  mesh.setMatrixAt(i, m4.compose(pos.set(x, y, z), quat.setFromEuler(euler.set(0, ry, 0, 'XYZ')), size.set(sx, 1, 1)));
};

/** 길이 1m짜리 철문. 원점은 경첩 축, 문짝이 +x로 뻗는다. 높이는 바닥에서 문틀 밑까지다. */
function leafGeo(): THREE.BufferGeometry {
  const b = new GeoBuilder(false, 0.25);
  const h = DOOR_H - LEAF.y0 * 2;
  const y0 = DOOR_H / 2;
  b.b(0.4915, y0, 0, 1.017, h, LEAF.thick, 0x5b676c);
  for (const s of [-1, 1]) {
    for (const y of [0.14, 1.14, 2.14]) b.b(0.5, y, s * 0.04, 0.95, 0.1, 0.025, 0x46525a);
    for (const x of [0.06, 0.94]) b.b(x, 1.14, s * 0.04, 0.08, 2.2, 0.025, 0x46525a);
    b.b(0.5, 1.68, s * 0.04, 0.34, 0.12, 0.025, 0x15191d).b(0.5, 0.62, s * 0.04, 0.62, 0.07, 0.02, 0xc98a34);
    // 손잡이는 늘 경첩 반대쪽 끝에 있다
    b.b(0.86, 1.08, s * 0.075, 0.05, 0.3, 0.05, 0xe2d9c0).b(0.86, 1.08, s * 0.05, 0.1, 0.12, 0.04, 0x2a3036);
  }
  for (const y of [0.39, 1.16, 1.93]) b.cyl({ x: 0, y, z: 0, r0: 0.03, r1: 0.03, h: 0.24, c: 0xc9c2b0, seg: 8 });
  return b.build();
}
/** 바닥에 칠한 화살표. +x를 가리킨다. */
function arrowGeo(): THREE.BufferGeometry {
  const s = new THREE.Shape([[-0.42, 0.09], [0.06, 0.09], [0.06, 0.26], [0.46, 0], [0.06, -0.26], [0.06, -0.09], [-0.42, -0.09]].map(([x, y]) => new THREE.Vector2(x, y)));
  return new THREE.ShapeGeometry(s).rotateX(-Math.PI / 2);
}
/** 문틈으로 새는 빛: 틈에 선 얇은 장막과 앞뒤 바닥에 번지는 자락. 폭 1m이고 +x로 벌어진다. */
function glowGeo(): THREE.BufferGeometry {
  const at: number[] = [];
  const hue: number[] = [];
  const quad = (pts: readonly (readonly [number, number, number, number])[]): void => {
    for (const i of [0, 1, 2, 0, 2, 3]) {
      const [x, y, z, k] = pts[i]!;
      at.push(x, y, z);
      hue.push(k, k * 0.86, k * 0.6);
    }
  };
  quad([[0, 0.02, 0, 0.3], [1, 0.02, 0, 0.3], [1, DOOR_H, 0, 0.12], [0, DOOR_H, 0, 0.12]]);
  for (const s of [-1, 1]) quad([[0, 0.035, 0, 0.55], [1, 0.035, 0, 0.55], [1.25, 0.035, s * 2.3, 0], [-0.25, 0.035, s * 2.3, 0]]);
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(at, 3));
  g.setAttribute('color', new THREE.Float32BufferAttribute(hue, 3));
  return g;
}

/** 상태판의 네 칸: 글자와 문짝이 도는 쪽(▲ 저쪽, ▼ 이쪽) */
const CELLS = [
  [SIGN_TEXT.locked, '#ff8a78', ''], [SIGN_TEXT.closed, '#ffd08a', '▲'], [SIGN_TEXT.open, '#9dffc2', '▲'], [SIGN_TEXT.open, '#9dffc2', '▼'],
] as const;
const signTexture = (): THREE.CanvasTexture => canvasTexture(256, 256, (c) => {
  c.textAlign = 'center';
  c.textBaseline = 'middle';
  CELLS.forEach(([label, hue, way], i) => {
    c.fillStyle = '#12171b';
    c.fillRect(0, i * 64, 256, 64);
    c.fillStyle = hue;
    c.font = '900 50px sans-serif';
    c.fillText(way ? `${label} ${way}` : label, 128, i * 64 + 34);
  });
});

/** 여닫이 철문이 쓰는 모든 것: 문짝, 위쪽 램프와 상태판, 바닥 화살표, 문틈의 빛. 벙커와 대테러 건물이 함께 쓴다. */
export class DoorsView {
  private readonly leaves: THREE.InstancedMesh;
  private readonly lamps: THREE.InstancedMesh;
  private readonly signs: THREE.InstancedMesh;
  private readonly arrows: THREE.InstancedMesh;
  private readonly glows: THREE.InstancedMesh;
  private readonly cells: THREE.InstancedBufferAttribute;

  constructor(group: THREE.Object3D, defs: readonly DoorDef[]) {
    const n = defs.length;
    this.leaves = pool(group, leafGeo(), new THREE.MeshLambertMaterial({ vertexColors: true }), n);
    const lamp = new GeoBuilder();
    for (const s of [-1, 1]) lamp.b(s * 0.46, 0, 0, 0.16, 0.09, 0.44, 0xffffff);
    this.lamps = pool(group, lamp.build(), new THREE.MeshBasicMaterial(), n, false);
    const plate = new THREE.PlaneGeometry(0.64, 0.14);
    this.cells = new THREE.InstancedBufferAttribute(new Float32Array(n * 2), 1);
    plate.setAttribute('aCell', this.cells);
    const paint = new THREE.MeshBasicMaterial({ map: signTexture() });
    paint.onBeforeCompile = (s) => {
      s.vertexShader = s.vertexShader.replace('#include <common>', '#include <common>\nattribute float aCell;')
        .replace('#include <uv_vertex>', `#include <uv_vertex>\nvMapUv.y = 1.0 - (aCell + 1.0 - vMapUv.y) / ${CELLS.length.toFixed(1)};`);
    };
    this.signs = pool(group, plate, paint, n * 2, false);
    const flat = { transparent: true, depthWrite: false, side: THREE.DoubleSide, fog: false } as const;
    this.arrows = pool(group, arrowGeo(), new THREE.MeshBasicMaterial({ ...flat, opacity: 0.85 }), n, false);
    this.glows = pool(group, glowGeo(), new THREE.MeshBasicMaterial({ ...flat, vertexColors: true, blending: THREE.AdditiveBlending }), n, false);
    defs.forEach(({ x, z, axis }, i) => {
      this.arrows.setColorAt(i, color.setHex(AMBER));
      const turn = axis === 'z' ? Math.PI / 2 : 0;
      put(this.lamps, i, x, DOOR_H + 0.075, z, turn);
      for (const [k, s] of [[0, 1], [1, -1]] as const) put(this.signs, i * 2 + k, x + (axis === 'z' ? s * 0.196 : 0), DOOR_H + 0.075, z + (axis === 'x' ? s * 0.196 : 0), turn + (s < 0 ? Math.PI : 0));
    });
  }

  /** wear: 문짝의 상함. gone이면 문짝을 걷고, twist(라디안)만큼 기울여 비튼다. */
  update(doors: readonly Door[], eye: { x: number; z: number }, wear?: (d: Door) => { gone: boolean; twist: number }): void {
    doors.forEach((d, i) => {
      const { def } = d;
      const p = leafPose(def, d.swings, d.t);
      const { gone, twist } = wear?.(d) ?? { gone: false, twist: 0 };
      if (gone) this.leaves.setMatrixAt(i, HIDE);
      else if (twist) this.leaves.setMatrixAt(i, m4.compose(pos.set(p.pivot.x, 0, p.pivot.z), quat.setFromEuler(euler.set(twist * 0.6, p.ry, -twist, 'YXZ')), size.set(p.len, 1, 1)));
      else put(this.leaves, i, p.pivot.x, 0, p.pivot.z, p.ry, p.len);
      this.lamps.setColorAt(i, color.setHex(lampOf(d)));
      const sign = signOf(d);
      for (const [k, s] of [[0, 1], [1, -1]] as const) this.cells.setX(i * 2 + k, sign === 'locked' ? 0 : sign === 'closed' ? 1 : d.swings === s ? 3 : 2);

      // 닫혀 있어도 손잡이 쪽 틈으로 실금 같은 빛이 샌다
      const gap = Math.max(0.02, p.gap);
      const latch = (-def.hinge * def.w) / 2;
      const along = def.axis === 'z' ? { x: 0, z: 1 } : { x: 1, z: 0 };
      put(this.glows, i, def.x + along.x * latch, 0, def.z + along.z * latch, Math.atan2(-along.z * def.hinge, along.x * def.hinge), gap);
      this.glows.setColorAt(i, color.setScalar(d.locked ? 0.25 : lerp(1.5, 0.75, p.gap / def.w)));

      const far = Math.hypot(eye.x - def.x, eye.z - def.z);
      if (gone || d.locked || far > ARROW_FAR) this.arrows.setMatrixAt(i, HIDE);
      else {
        const way = arrowOf(d, eye);
        // 닫혀 있으면 보는 사람 앞에, 열렸으면 열려 나간 쪽에 놓는다
        const off = (d.state === 'closed' ? -way : way) * 0.95;
        const [x, z] = def.axis === 'z' ? [def.x + off, def.z] : [def.x, def.z + off];
        put(this.arrows, i, x, 0.045, z, def.axis === 'z' ? (way > 0 ? 0 : Math.PI) : -way * Math.PI / 2);
        this.arrows.setColorAt(i, color.setHex(sign === 'open' ? GREEN : AMBER));
      }
    });
    this.cells.needsUpdate = true;
    for (const m of [this.leaves, this.arrows, this.glows]) m.instanceMatrix.needsUpdate = true;
    for (const m of [this.lamps, this.arrows, this.glows]) m.instanceColor!.needsUpdate = true;
  }
}
