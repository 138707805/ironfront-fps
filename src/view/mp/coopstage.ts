import * as THREE from 'three';
import { ENVIRONMENTS, EVENING, type Environment } from '../../core/environment';
import { groundUnder } from '../../core/physics';
import { COOPS, type CoopId } from '../../mp/coop';
import { MAX_PLAYERS } from '../../mp/roomcore';
import { GeoBuilder } from '../build';
import { HIDE, pool } from '../front';
import { canvasTexture } from '../textures';
import { TEAM_HEX, type Stage } from './stage';
import { brushes, LIGHT, stageWith, type Scape, type WarStage } from './warstage';

/* 협동 작전의 전장 셋과 표시. 협동 방에서만 만든다. 소품과 전차는 warstage.ts의 솜씨를 그대로 쓴다. */
const AIR: Record<CoopId, Environment> = {
  coast: { ...LIGHT.beach, label: '해안 상륙 돌파' },
  town: { ...ENVIRONMENTS.overcast, label: '도심 거점 탈환', rain: 0, fog: 0.0036, lowFog: 0.0008 },
  armor: { ...EVENING, label: '적 기갑 최종 방어선', sunY: 0.5, fog: 0.0026, lowFog: 0.001, ambient: { ...EVENING.ambient, power: 0.8 }, sky: { ...EVENING.sky, power: 2.1 } },
};
const floorOf = (id: CoopId) => (): THREE.CanvasTexture => {
  const { field, stages, tanks } = COOPS[id];
  const { half } = field;
  const { size, k, at, stain, road } = brushes(half, 0x270 + id.length);
  return canvasTexture(size, size, (c) => {
    c.fillStyle = { coast: '#b29a72', town: '#7d7d79', armor: '#75603f' }[id];
    c.fillRect(0, 0, size, size);
    stain(c, 440, { coast: ['146,118,78', '204,184,146'], town: ['70,72,74', '150,146,136', '98,92,84'], armor: ['78,60,40', '138,116,80', '92,90,58'] }[id], 56, 0.13);
    if (id === 'coast') {
      // 물에 젖은 모래와 상륙정에서 거점으로 난 길
      const wet = c.createLinearGradient(at(8), 0, at(16), 0);
      wet.addColorStop(0, 'rgba(92,76,54,0)');
      wet.addColorStop(1, 'rgba(70,60,46,.72)');
      c.fillStyle = wet;
      c.fillRect(at(8), 0, size, size);
      road(c, [{ x: 24, z: 0 }, { x: -26, z: 0.6 }], 4.4, 'rgba(120,98,66,.34)');
    }
    if (id === 'town') {
      // 큰길과 건널목, 광장
      road(c, [{ x: -half, z: 1.4 }, { x: half, z: 1.4 }], 7.6, '#54575a');
      for (const x of [-5, 21]) road(c, [{ x, z: -half }, { x, z: half }], 5, '#5b5e60');
      c.fillStyle = '#a39d90';
      c.beginPath();
      c.arc(at(stages[2].zone.x), at(stages[2].zone.z), 8.4 * k, 0, 7);
      c.fill();
      c.fillStyle = 'rgba(232,226,208,.6)';
      for (let x = -half + 1; x < 8; x += 3) c.fillRect(at(x), at(1.4) - 2, 1.4 * k, 4);
      stain(c, 240, ['36,38,40', '186,180,166'], 40, 0.07);
    }
    if (id === 'armor') {
      for (const t of tanks.slice(1)) road(c, [t, ...t.lane!], 5, 'rgba(98,82,60,.72)');
      road(c, [tanks[0]!, ...stages[2].tanks[0]!.lane!, tanks[3]!], 5.6, 'rgba(104,90,68,.8)');
      stain(c, 200, ['48,38,28', '128,110,82'], 46, 0.1);
    }
  });
};
export const coopStageOf = (id: CoopId): Stage => stageWith(COOPS[id], AIR[id], floorOf(id));
export const coopScape = (id: CoopId): Scape => {
  const { field, tanks, stages, shore } = COOPS[id];
  return { field, tanks, zone: stages[0].zone, attack: 0, grass: false, boats: id === 'coast' ? [-9, 9].map((z) => ({ x: 23, z })) : [], ...(shore !== undefined && { shore }) };
};

/** 지금 단계의 거점과, 쓰러진 동료의 자리에 선 붉은 기둥 */
export class CoopMarks {
  readonly group = new THREE.Group();
  private readonly posts: THREE.InstancedMesh;
  private stage = -1;
  private readonly m = new THREE.Matrix4();

  constructor(private readonly id: CoopId, private readonly field: WarStage) {
    // 벽 너머로도 보여야 찾아간다
    const glow = new THREE.MeshBasicMaterial({ color: 0xff3b30, transparent: true, opacity: 0.5, depthTest: false, depthWrite: false, fog: false });
    const post = new GeoBuilder().cyl({ x: 0, y: 1.9, z: 0, r0: 0.07, r1: 0.14, h: 2.6, c: 0xffffff, seg: 8 }).b(0, 3.7, 0, 0.72, 0.2, 0.2, 0xffffff).b(0, 3.7, 0, 0.2, 0.72, 0.2, 0xffffff).build();
    this.posts = pool(this.group, post, glow, MAX_PLAYERS, false);
    this.posts.renderOrder = 6;
    // 해안에서는 왼쪽이 적의 진영이다. 늘 걸리는 우리 깃발을 적의 것으로 덮는다.
    if (id === 'coast') {
      const b = new GeoBuilder();
      const x = -COOPS.coast.field.half + 0.14;
      for (const z of [-6, 0, 6]) b.b(x, 1.95, z, 0.1, 1.56, 1.06, TEAM_HEX[1]).b(x + 0.05, 1.95, z, 0.04, 0.24, 1.06, 0xf2ead8);
      this.group.add(new THREE.Mesh(b.build(), new THREE.MeshLambertMaterial({ vertexColors: true })));
    }
  }
  update(stage: number, fallen: readonly { x: number; y?: number; z: number }[], time: number): void {
    if (stage !== this.stage) {
      this.stage = stage;
      const { zone, kind } = COOPS[this.id].stages[stage]!;
      const { solids } = COOPS[this.id].field;
      this.field.mark(kind === 'hold' ? zone : null, groundUnder(zone.x, zone.z, 2, solids));
    }
    for (let i = 0; i < MAX_PLAYERS; i++) {
      const p = fallen[i];
      this.posts.setMatrixAt(i, p ? this.m.makeRotationY(time * 1.6).setPosition(p.x, (p.y ?? 0) + Math.sin(time * 4) * 0.08, p.z) : HIDE);
    }
    this.posts.instanceMatrix.needsUpdate = true;
  }
}
