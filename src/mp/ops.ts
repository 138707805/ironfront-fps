import type { Blast } from '../core/explosion';
import type { Material, RampDir, Solid } from '../core/solids';
import type { Cause } from './loadout';
import { CAUSE_NAME } from './loadout';
import type { MapDef, Shape, Spot } from './maps2';
import type { TeamNo } from './protocol';

/**
 * 전술 모드 셋과 그 전장. 방장이 고른 방(room.op)에서만 쓴다.
 * 0번 팀이 지키고 1번 팀이 친다. 전장은 위아래(z)가 거울처럼 같아, 어느 길로 가도 형편이 같다.
 */
export const OP_IDS = ['beach', 'air', 'at'] as const;
export type OpId = (typeof OP_IDS)[number];
export const isOp = (v: unknown): v is OpId => (OP_IDS as readonly unknown[]).includes(v);
export const OP_NAMES: Record<OpId, string> = { beach: '상륙저지', air: '공수방어', at: '탱크저지' };
export const [GUARD, ATTACK] = [0, 1] as const satisfies readonly TeamNo[];

/** ridge 흙 둔덕(전차가 오른다), bunker 토치카, seawall 방파제, hedgehog·teeth 대전차 장애물, wire 철조망, rubble 잔해, boat 상륙정, sea 보이지 않는 먼바다의 끝 */
export type WarShape = Shape | 'ridge' | 'bunker' | 'seawall' | 'hedgehog' | 'teeth' | 'wire' | 'rubble' | 'boat' | 'sea';
export interface WarPiece extends Solid {
  prop: WarShape;
}
/** MapDef와 같은 꼴이라 심판과 물리가 그대로 읽는다 */
export interface Field extends Omit<MapDef, 'id' | 'solids'> {
  solids: readonly (Solid & { prop: WarShape })[];
}
export interface Zone extends Spot {
  r: number;
}
export interface TankSpawn extends Spot {
  team: TeamNo;
  yaw: number;
  /** 아무도 타지 않으면 승무원이 이 길로 몬다. 없으면 사람을 기다린다. */
  lane?: readonly Spot[];
}
export interface Op {
  name: string;
  /** 로비에 적는 한 줄 */
  note: string;
  field: Field;
  attack: TeamNo;
  /** 지키는 쪽과 치는 쪽에 알리는 목표 */
  goal: readonly [string, string];
  /** 거점. 치는 쪽이 안에서 더 많으면 차오른다. */
  zone: Zone;
  holdSec: number;
  /** 치는 쪽이 사수 명령을 받으면 지키는 자리 */
  base: Spot;
  /** 치는 쪽에서 거점으로 가는 세 길. 지키는 쪽은 거꾸로 간다. */
  lanes: readonly (readonly Spot[])[];
  tanks: readonly TankSpawn[];
  /** 전차에 터진 수류탄의 피해 */
  nade: number;
  /** 치는 쪽 전차가 닿으면 이기는 곳 */
  exit?: Zone;
  /** 부서진 공격 전차가 다시 오지 않는다. 다 부수면 지킨 쪽이 이긴다. 돌격하는 공격 분대는 남은 전차를 호위한다. */
  lastTanks?: true;
  /** 공격 분대가 뛰어내리는 자리와 모두의 수. 다 쓰러지면 지킨 쪽이 이긴다. */
  drops?: readonly Spot[];
  troops?: number;
  /** x가 이보다 크면 전차가 들어갈 수 없는 깊은 물 */
  deep?: number;
  /** 물가가 시작되는 x. 그림에만 쓴다. */
  shore?: number;
}

const MAT: Record<WarShape, Material> = {
  edge: 'concrete', trench: 'wood', bags: 'sand', crate: 'wood', wall: 'concrete', pillar: 'concrete', slab: 'concrete', block: 'concrete', barrier: 'concrete', deck: 'wood', post: 'wood', ramp: 'wood', stair: 'concrete',
  ridge: 'dirt', bunker: 'concrete', seawall: 'concrete', hedgehog: 'metal', teeth: 'concrete', wire: 'metal', rubble: 'concrete', boat: 'metal', sea: 'sand',
};
/** 중심, 크기, 윗면, 밑면, 비탈이 높아지는 쪽. maps2의 줄과 같은 차례다. */
export type Row = readonly [prop: WarShape, x: number, z: number, w: number, d: number, top: number, base?: number, ramp?: RampDir];
const cm = (v: number): number => Math.round(v * 100) / 100;
export const piece = ([prop, x, z, w, d, top, base = 0, ramp]: Row): WarPiece => ({ prop, mat: MAT[prop], x0: cm(x - w / 2), x1: cm(x + w / 2), y0: base, y1: top, z0: cm(z - d / 2), z1: cm(z + d / 2), ...(ramp && { ramp }) });
/** 가로 가운데 줄을 축으로 뒤집은 짝 */
export const mirror = (p: WarPiece): WarPiece => ({ ...p, z0: -p.z1, z1: -p.z0, ...(p.ramp && { ramp: p.ramp[0] === 'z' ? (p.ramp === 'z+' ? 'z-' : 'z+') : p.ramp }) });
const LOW: readonly WarShape[] = ['edge', 'sea', 'pillar'];
/** spawns: 두 팀의 첫 자리. 둘째 자리는 거울에 비친 곳이다. */
function make(name: string, note: string, half: number, spawns: readonly [Spot, Spot], middle: readonly Row[], side: readonly Row[], sea = false): Field {
  const walls: Row[] = [['edge', -half - 0.5, 0, 1, half * 2 + 2, 5], [sea ? 'sea' : 'edge', half + 0.5, 0, 1, half * 2 + 2, 5]];
  const solids = [...[...walls, ...middle].map(piece), ...[['edge', 0, half + 0.5, half * 2, 1, 5] as Row, ...side].map(piece).flatMap((p) => [p, mirror(p)])];
  const pair = (s: Spot): [Spot, Spot] => [{ x: s.x, z: -s.z }, s];
  return { name, note, half, top: Math.max(...solids.filter((s) => !LOW.includes(s.prop)).map((s) => s.y1)), spawns: [pair(spawns[0]), pair(spawns[1])], solids };
}
const both = (...lane: Spot[]): Spot[][] => [lane, lane.map(({ x, z }) => ({ x, z: -z }))];

/* ---------- 상륙저지: 오른쪽이 바다다 ---------- */
const BEACH = make('새벽 해안', '64×64m · 새벽 · 방파제와 토치카', 32, [{ x: -29, z: 6 }, { x: 28, z: 10 }], [
  // 거점의 지휘소 받침
  ['block', -18, 0, 1.8, 1.8, 1.2],
], [
  // 해안에 얹힌 상륙정. 앞문이 내려가 있다.
  ['boat', 27, 8.4, 7, 0.4, 1.5],
  ['boat', 27, 11.6, 7, 0.4, 1.5],
  ['boat', 30.7, 10, 0.4, 3.6, 2.2],
  // 물가의 장애물. 가운데는 전차가 지나가게 비어 있다.
  ['hedgehog', 20, 5.4, 1.2, 1.2, 1.1],
  ['hedgehog', 16.4, 9.6, 1.2, 1.2, 1.1],
  ['hedgehog', 19, 15.6, 1.2, 1.2, 1.1],
  ['hedgehog', 13, 20.4, 1.2, 1.2, 1.1],
  ['hedgehog', 20.6, 24.4, 1.2, 1.2, 1.1],
  ['hedgehog', 11.2, 6.4, 1.2, 1.2, 1.1],
  ['rubble', 10.2, 13, 2.4, 2, 1.2],
  // 방파제: 가운데와 양옆이 터져 있다
  ['seawall', 4, 8.75, 0.9, 9.5, 1.1],
  ['seawall', 4, 25.25, 0.9, 13.5, 1.1],
  ['wire', -0.6, 8.6, 0.9, 7.6, 0.45],
  ['wire', -0.6, 24, 0.9, 9, 0.45],
  // 토치카: 앞은 총안, 뒤는 문
  ['bunker', -4.25, 12, 0.5, 6, 1.05],
  ['bunker', -4.25, 12, 0.5, 6, 2.3, 1.65],
  ['bunker', -7, 9.25, 5, 0.5, 2.3],
  ['bunker', -7, 14.75, 5, 0.5, 2.3],
  ['bunker', -9.75, 10, 0.5, 2, 2.3],
  ['bunker', -9.75, 14, 0.5, 2, 2.3],
  ['bunker', -7, 12, 6.8, 6.8, 2.8, 2.3],
  // 모래주머니 방어선과 뒤쪽 교통호
  ['bags', -3.4, 5.8, 0.9, 3.4, 1.15],
  ['bags', -7.4, 21, 0.9, 4.4, 1.15],
  ['bags', -12.4, 5.2, 0.9, 3.2, 1.15],
  ['bags', -18, 7.6, 4.4, 0.9, 1.15],
  ['bags', -23.4, 4.6, 0.9, 3.6, 1.15],
  ['trench', -17, 14, 7, 0.6, 2.4],
  ['trench', -22, 22, 0.6, 7, 2.4],
  ['crate', -20.8, 3.8, 1.4, 1.4, 1.2],
  ['crate', -14.6, 18.2, 1.5, 1.5, 1.3],
  ['crate', 1.4, 5.8, 1.4, 1.4, 1.2],
  ['rubble', -14, 25, 2.6, 2, 1.2],
], true);

/* ---------- 공수방어: 능선과 짓다 만 시가지 ---------- */
const AIR = make('고지 시가지', '68×68m · 맑은 낮 · 능선과 2층 골조', 34, [{ x: -31, z: 7 }, { x: 31, z: 11 }], [
  // 광장의 급수탑 받침
  ['block', -8, 0, 3, 3, 1.1],
  ['pillar', -8, 0, 1, 1, 4, 1.1],
  // 동쪽 능선
  ['ridge', 10, 0, 8, 16, 1.6, 0, 'x+'],
  ['ridge', 17, 0, 6, 16, 1.6],
  ['ridge', 24, 0, 8, 16, 1.6, 0, 'x-'],
], [
  // 2층 골조. 지붕에서 광장이 내려다보인다.
  ['pillar', -15.6, 14.4, 0.6, 0.6, 3],
  ['pillar', -10, 14.4, 0.6, 0.6, 3],
  ['pillar', -4.4, 14.4, 0.6, 0.6, 3],
  ['pillar', -15.6, 21.6, 0.6, 0.6, 3],
  ['pillar', -10, 21.6, 0.6, 0.6, 3],
  ['pillar', -4.4, 21.6, 0.6, 0.6, 3],
  ['wall', -13, 21.85, 4.4, 0.3, 3],
  ['wall', -7, 21.85, 4.4, 0.3, 3],
  ['wall', -15.85, 18, 0.3, 5.6, 3],
  ['wall', -13, 14.15, 4.4, 0.3, 1.1],
  ['slab', -10, 18, 12, 8, 3.3, 3],
  ['barrier', -10, 14.1, 11.8, 0.2, 4.2, 3.3],
  ['stair', -1.3, 18, 5.4, 2.2, 3.3, 0, 'x-'],
  // 반파된 집
  ['wall', 4, 25.4, 0.4, 6.4, 2.6],
  ['wall', 7.8, 28.4, 7.2, 0.4, 2.6],
  ['rubble', 8.6, 23.6, 2.6, 2.2, 1.2],
  // 광장 둘레와 길의 엄폐물
  ['bags', -8, 8.8, 5, 0.9, 1.15],
  ['bags', -15.8, 4.2, 0.9, 4, 1.15],
  ['barrier', -0.6, 6.2, 0.5, 3.6, 1.1],
  ['crate', -14, 8.6, 1.4, 1.4, 1.2],
  ['wall', -21, 9.6, 0.4, 6, 2.4],
  ['crate', -24, 17, 1.5, 1.5, 1.3],
  ['barrier', -23, 23.4, 3.6, 0.5, 1.1],
  ['barrier', 3.6, 12, 3.4, 0.5, 1.1],
  ['crate', 9.6, 12.6, 1.5, 1.5, 1.3],
  ['bags', 20.6, 12.4, 4, 0.9, 1.15],
  ['wall', 27.4, 18, 0.4, 5, 2.4],
  ['crate', 17, 20.6, 1.4, 1.4, 1.2],
  ['block', 22.8, 25, 2.6, 2.6, 1.2],
]);

/* ---------- 탱크저지: 능선을 끊은 대전차 도랑과 반파 시가 ---------- */
const AT = make('돌파로', '72×72m · 흐림 · 대전차 도랑과 무너진 시가', 36, [{ x: -33, z: 9 }, { x: 33, z: 12 }], [
  // 능선. 가운데를 가로지르는 도랑은 양쪽이 깎아지른 벽이라 전차가 내려서지 못한다.
  ['ridge', 17, 0, 6, 72, 1.2, 0, 'x-'],
  ['ridge', 12.5, 0, 3, 72, 1.2],
  ['ridge', 5.5, 0, 3, 72, 1.2],
  ['ridge', 1, 0, 6, 72, 1.2, 0, 'x+'],
  // 돌파로: 도랑을 메운 길
  ['ridge', 9, 0, 4, 10, 1.2],
], [
  ['ridge', 9, 21, 4, 7, 1.2],
  // 보병이 도랑을 건너는 흙계단
  ['stair', 8, 11, 2, 2, 1.2, 0, 'x-'],
  ['stair', 10, 11, 2, 2, 1.2, 0, 'x+'],
  ['stair', 8, 30, 2, 2, 1.2, 0, 'x-'],
  ['stair', 10, 30, 2, 2, 1.2, 0, 'x+'],
  // 도랑을 굽어보는 진지
  ['bags', 5, 14, 0.9, 3.4, 2.35, 1.2],
  ['bags', 5, 7.6, 0.9, 2.6, 2.35, 1.2],
  ['teeth', 5.4, 26.6, 1, 1, 2.1, 1.2],
  ['teeth', 5.4, 33, 1, 1, 2.1, 1.2],
  // 공격측 출발선
  ['barrier', 25.4, 9.4, 0.5, 3.4, 1.1],
  ['rubble', 23.6, 14.6, 2.6, 2, 1.2],
  ['crate', 27.4, 17, 1.5, 1.5, 1.3],
  ['wall', 23, 28.6, 0.4, 6, 2.4],
  // 반파된 이층집
  ['wall', -12.5, 18.8, 10.6, 0.4, 2.8],
  ['wall', -18, 14.2, 0.4, 8.4, 2.8],
  ['wall', -9.4, 9.8, 4.4, 0.4, 2.8],
  ['wall', -7, 15, 0.4, 5, 1.1],
  ['rubble', -14.6, 10.2, 3, 2, 1.2],
  ['pillar', -12.6, 13.4, 0.5, 0.5, 2.8],
  ['slab', -14.9, 15.7, 5.6, 5.4, 3.1, 2.8],
  ['stair', -9.8, 17.5, 4.6, 1.8, 3.1, 0, 'x-'],
  // 뒷골목
  ['wall', -23.4, 22.6, 6, 0.4, 2.6],
  ['wall', -27, 27, 0.4, 7, 2.6],
  ['crate', -22.6, 26, 1.5, 1.5, 1.3],
  ['rubble', -18.6, 28.6, 2.4, 2.4, 1.2],
  ['rubble', -6.4, 27.6, 2.4, 2, 1.2],
  // 거점과 종점
  ['bags', -10.8, 5.6, 0.9, 3, 1.15],
  ['bags', -16, 7, 4.4, 0.9, 1.15],
  ['barrier', -21.6, 5.4, 0.5, 3.2, 1.1],
  ['hedgehog', -25, 6.4, 1.2, 1.2, 1.1],
  ['hedgehog', -25, 10, 1.2, 1.2, 1.1],
]);

const WEST = -Math.PI / 2;
const EAST = Math.PI / 2;
/** 오른쪽(+x)을 보는 각이 WEST쪽 팀의 정면이다. yaw 0이 -z라서 +x는 -π/2다. */
export const OPS: Record<OpId, Op> = {
  beach: {
    name: OP_NAMES.beach, note: '새벽 해안 · 방파제와 토치카', field: BEACH, attack: ATTACK,
    goal: ['180초 동안 해안 거점을 지키세요', '해안을 뚫고 거점을 점령하세요'],
    zone: { x: -18, z: 0, r: 6 }, holdSec: 14, base: { x: 15, z: 0 },
    lanes: [[{ x: 14, z: 0 }, { x: 4, z: 0 }, { x: -8, z: 0 }], ...both({ x: 14.5, z: 16 }, { x: 4, z: 16 }, { x: -11.5, z: 16.5 })],
    tanks: [{ team: GUARD, x: -27, z: 0, yaw: WEST }, { team: ATTACK, x: 23, z: 0, yaw: EAST, lane: [{ x: 14, z: 0 }, { x: 4, z: 0 }, { x: -9.5, z: 0 }] }],
    nade: 100, deep: 27.5, shore: 17,
  },
  air: {
    name: OP_NAMES.air, note: '고지 시가지 · 낙하 분대', field: AIR, attack: ATTACK,
    goal: ['광장을 지키거나 낙하 분대를 모두 쓰러뜨리세요', '낙하 분대와 함께 광장을 점령하세요'],
    zone: { x: -8, z: 0, r: 7 }, holdSec: 14, base: { x: 17, z: 0 },
    lanes: [[{ x: 10, z: 3 }, { x: 2, z: 0 }], ...both({ x: 13, z: 16 }, { x: 1.6, z: 9.6 })],
    tanks: [{ team: GUARD, x: -27, z: 0, yaw: WEST }, { team: ATTACK, x: 30.6, z: 0, yaw: EAST }],
    nade: 100, drops: [{ x: 17, z: 0 }, { x: 13.5, z: 16.5 }, { x: 13.5, z: -16.5 }, { x: 25.5, z: 10.5 }, { x: 25.5, z: -10.5 }], troops: 20,
  },
  at: {
    name: OP_NAMES.at, note: '돌파로 · 대전차 도랑과 로켓', field: AT, attack: ATTACK,
    goal: ['로켓과 수류탄으로 전차를 모두 멈추세요', '전차로 돌파로 끝까지 나아가세요'],
    zone: { x: -16, z: 0, r: 6 }, holdSec: 14, base: { x: 23, z: 0 },
    lanes: [[{ x: 17, z: 0 }, { x: 9, z: 0 }, { x: -5, z: 0 }], ...both({ x: 17, z: 11 }, { x: 9, z: 11 }, { x: -4, z: 9 })],
    tanks: [
      { team: GUARD, x: -30, z: 15, yaw: WEST },
      { team: ATTACK, x: 29, z: -5, yaw: EAST, lane: [{ x: 22, z: 0 }, { x: 9, z: 0 }, { x: -8, z: 0 }, { x: -30, z: 0 }] },
      { team: ATTACK, x: 29, z: 5, yaw: EAST, lane: [{ x: 31, z: 14 }, { x: 29, z: 21 }, { x: 9, z: 21 }, { x: -3.8, z: 21 }, { x: -3.8, z: 2 }, { x: -30, z: 0 }] },
    ],
    nade: 120, exit: { x: -30, z: 0, r: 4.5 }, lastTanks: true,
  },
};
/** 목표를 이룬 쪽이 얹어 받는 점수. 판의 승패는 여전히 winnerOf가 점수로 가른다. */
export const OP_BONUS = 50;

/* ---------- 대전차 로켓 ---------- */
export const ROCKET = { count: 2, gapMs: 5000, range: 70, /** 전차와 사람에게 바로 맞았을 때 */ tank: 180, body: 110 } as const;
export const ROCKET_BLAST: Blast = { radius: 3.5, damage: 70, core: 0.8 };

/** 총과 수류탄에 더해 전술 모드에서 맞을 수 있는 것 */
export type WarCause = Cause | 'cannon' | 'rocket';
export const causeName = (w: WarCause): string => (w === 'cannon' ? '주포' : w === 'rocket' ? '대전차 로켓' : CAUSE_NAME(w));
