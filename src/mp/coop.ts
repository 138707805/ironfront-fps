import { piece, type Field, type Op, type Row, type TankSpawn, type Zone } from './ops';
import type { Spot } from './maps2';
import type { Order } from './squad';

/**
 * 협동 캠페인 셋과 그 전장. 방장이 고른 방(room.coop)에서만 쓴다.
 * 사람은 모두 0번 팀이고, 세 단계를 차례로 깬다. 한 단계는 Op와 같은 꼴이라 전차와 병사의 솜씨가 그대로 읽는다.
 */
export const COOP_IDS = ['coast', 'town', 'armor'] as const;
export type CoopId = (typeof COOP_IDS)[number];
export const isCoop = (v: unknown): v is CoopId => (COOP_IDS as readonly unknown[]).includes(v);
export const COOP_NAMES: Record<CoopId, string> = { coast: '해안 상륙 돌파', town: '도심 거점 탈환', armor: '적 기갑 최종 방어선' };
/** 마지막 작전 다음은 다시 처음이다 */
export const nextCoop = (id: CoopId): CoopId => COOP_IDS[(COOP_IDS.indexOf(id) + 1) % COOP_IDS.length]!;
export const COOP = {
  /** 작전 하나의 제한 시간 */
  timeSec: 480,
  /** 지휘관과 지휘 전차의 체력 */
  chiefHp: 260,
  bossHp: 600,
  /** 아군 병사와 승무원이 주는 피해의 배수, 적 병사의 총이 사람에게 주는 피해의 배수 */
  aid: 0.3,
  bite: 1.6,
  /** 단계가 시작된 뒤 적 전차가 떠나기까지 */
  rollMs: 3000,
  /** MVP를 가리는 기여 점수 */
  worth: { kill: 1, wreck: 3, revive: 2 },
} as const;
/** 쓰러진 동료를 살릴 수 있는 시간, 일어난 체력, 닿는 거리 */
export const REVIVE = { graceMs: 15000, hp: 60, range: 3.0 } as const;
/** 지휘관의 번호 */
const CHIEF = 9;
export const CHIEF_ID = `b1-${CHIEF}`;

/** hold 거점을 차지한다, wave 증원을 모두 쓰러뜨린다, tanks 적 전차를 부순다, chief 지휘관이나 지휘 전차를 쓰러뜨린다 */
export type StageKind = 'hold' | 'wave' | 'tanks' | 'chief';
export interface Foe extends Spot {
  no: number;
}
export interface CoopStage extends Op {
  kind: StageKind;
  /** 이 단계가 시작될 때 새로 서는 적. 다시 오지 않는다. */
  foes: readonly Foe[];
  /** 두 편의 병사가 받은 명령 */
  orders: readonly [Order, Order];
  /** 이 단계에 떠나는 적 전차의 번호 */
  hulls: readonly number[];
}
export interface Coop {
  name: string;
  /** 로비에 적는 한 줄 */
  note: string;
  field: Field;
  /** 사람의 시작 자리. 자리 번호의 차례다. */
  spawns: readonly Spot[];
  /** 시작할 때 보는 쪽 */
  yaw: number;
  /** t0는 우리 전차, 나머지는 적 전차다 */
  tanks: readonly TankSpawn[];
  /** 아군 병사의 시작 자리 */
  allies: readonly Spot[];
  stages: readonly [CoopStage, CoopStage, CoopStage];
  /** 물가가 시작되는 x. 그림에만 쓴다. */
  shore?: number;
}

/* ---------- 전장 ---------- */
/** +x와 -x를 보는 각 */
const [EASTWARD, WESTWARD] = [-Math.PI / 2, Math.PI / 2];
const LOW = ['edge', 'sea', 'pillar'];
/** spawns: 모두 사람의 자리다. 앞의 둘이 0·1번, 뒤의 둘이 2·3번. sea: 오른쪽 담이 보이지 않는 먼바다의 끝이다 */
function ground(name: string, half: number, spawns: Field['spawns'], rows: readonly Row[], sea = false): Field {
  const wall = (x: number, z: number, shape: 'edge' | 'sea' = 'edge'): Row => [shape, x * (half + 0.5), z * (half + 0.5), x ? 1 : half * 2, x ? half * 2 + 2 : 1, 5];
  const solids = [wall(-1, 0), wall(1, 0, sea ? 'sea' : 'edge'), wall(0, -1), wall(0, 1), ...rows].map(piece);
  return { name, note: `${half * 2}×${half * 2}m`, half, top: Math.max(...solids.filter((s) => !LOW.includes(s.prop)).map((s) => s.y1)), spawns, solids };
}
/** 바다를 보는 토치카: 앞은 총안, 뒤는 문 */
const pillbox = (x: number, z: number): Row[] => [
  ['bunker', x + 2.75, z, 0.5, 6, 1.05], ['bunker', x + 2.75, z, 0.5, 6, 2.3, 1.65], ['bunker', x, z - 2.75, 5, 0.5, 2.3], ['bunker', x, z + 2.75, 5, 0.5, 2.3],
  ['bunker', x - 2.75, z - 2, 0.5, 2, 2.3], ['bunker', x - 2.75, z + 2, 0.5, 2, 2.3], ['bunker', x, z, 6.8, 6.8, 2.8, 2.3],
];
/** 12×8m의 2층 골조. sx: 계단이 놓인 쪽, sz: 거리를 등진 쪽. 지붕에서 거리가 내려다보인다. */
const frame = (x: number, z: number, sx: 1 | -1, sz: 1 | -1): Row[] => [
  ...[-5.6, 0, 5.6].flatMap((dx) => [-3.6, 3.6].map((dz): Row => ['pillar', x + dx, z + dz, 0.6, 0.6, 3])),
  ['wall', x - 3 * sx, z + 3.85 * sz, 4.4, 0.3, 3], ['wall', x + 3 * sx, z + 3.85 * sz, 4.4, 0.3, 3], ['wall', x - 5.85 * sx, z, 0.3, 5.6, 3], ['wall', x - 3 * sx, z - 3.85 * sz, 4.4, 0.3, 1.1],
  ['slab', x, z, 12, 8, 3.3, 3], ['barrier', x, z - 3.9 * sz, 11.8, 0.2, 4.2, 3.3], ['stair', x + 8.7 * sx, z, 5.4, 2.2, 3.3, 0, sx > 0 ? 'x-' : 'x+'],
];

/* ---------- 해안: 오른쪽이 바다다 ---------- */
const COAST = ground('새벽 해안', 28, [[{ x: 22, z: -9 }, { x: 24.6, z: -9 }], [{ x: 22, z: 9 }, { x: 24.6, z: 9 }]], [
  // 해안에 얹힌 상륙정 두 척. 앞문이 내려가 있다.
  ...[-9, 9].flatMap((z): Row[] => [['boat', 23, z - 1.6, 7, 0.4, 1.5], ['boat', 23, z + 1.6, 7, 0.4, 1.5], ['boat', 26.7, z, 0.4, 3.6, 2.2]]),
  // 물가의 장애물. 가운데는 전차가 지나가게 비어 있다.
  ['hedgehog', 16.4, -5, 1.2, 1.2, 1.1], ['hedgehog', 13, -12.4, 1.2, 1.2, 1.1], ['hedgehog', 17.4, -16.6, 1.2, 1.2, 1.1], ['hedgehog', 10, -20.6, 1.2, 1.2, 1.1],
  ['hedgehog', 12.4, 5.2, 1.2, 1.2, 1.1], ['hedgehog', 15.6, 13.4, 1.2, 1.2, 1.1], ['hedgehog', 11.4, 19, 1.2, 1.2, 1.1], ['hedgehog', 18, 22, 1.2, 1.2, 1.1],
  ['rubble', 10.2, 11, 2.4, 2, 1.2], ['rubble', 9.6, -7, 2.2, 2, 1.2],
  // 방파제: 가운데와 양옆이 터져 있다
  ['seawall', 5, -22.5, 0.9, 11, 1.1], ['seawall', 5, -8.5, 0.9, 10, 1.1], ['seawall', 5, 7.75, 0.9, 8.5, 1.1], ['seawall', 5, 21.75, 0.9, 12.5, 1.1],
  ['wire', 1.6, -8.4, 0.9, 7, 0.45], ['wire', 1.6, 8, 0.9, 7.4, 0.45], ['wire', 1.6, 22, 0.9, 8, 0.45],
  ...pillbox(-4, -13.4), ...pillbox(-7, 13.6),
  // 해안 거점의 모래주머니
  ['bags', 0.2, -4.7, 0.9, 3, 1.15], ['bags', -0.4, 5, 0.9, 3.4, 1.15], ['bags', -10.8, 4.8, 0.9, 3.6, 1.15], ['bags', -10.2, -6.4, 3.4, 0.9, 1.15], ['crate', -7.6, -5.4, 1.4, 1.4, 1.2],
  // 안쪽의 교통호와 지휘소
  ['trench', -13.6, -11.4, 6, 0.6, 2.4], ['trench', -15.4, 10.4, 0.6, 7, 2.4], ['trench', -12, 21, 7, 0.6, 2.4], ['trench', -16.4, -20.6, 0.6, 6, 2.4],
  ['block', -23.6, 1, 1.8, 1.8, 1.2], ['bags', -16.6, -3.4, 0.9, 3.4, 1.15], ['bags', -16.6, 4.6, 0.9, 2.8, 1.15], ['bags', -21, -6.4, 4.4, 0.9, 1.15], ['bags', -20.4, 8.2, 4, 0.9, 1.15],
  ['crate', -18.8, -13.2, 1.5, 1.5, 1.3], ['crate', -22.4, 15, 1.4, 1.4, 1.2], ['rubble', -6.6, -22.8, 2.6, 2, 1.2], ['rubble', -20.4, 22.6, 2.4, 2.2, 1.2],
], true);

/* ---------- 도심: 왼쪽에서 들어간다 ---------- */
const TOWN = ground('흐린 낮 도심', 30, [[{ x: -27, z: -4.6 }, { x: -27, z: 7 }], [{ x: -23.4, z: -6.4 }, { x: -23.4, z: 9 }]], [
  ...frame(-13, -14, 1, -1), ...frame(13, 16, -1, 1),
  // 시작 자리 앞의 모래주머니: 서서 내다보고 쏠 만큼 낮고, 가슴은 가려진다. 가운데로 전차가 나간다.
  ['bags', -20.6, -5.6, 0.9, 8, 1.35], ['bags', -20.6, 7.2, 0.9, 7, 1.35],
  // 반파된 집 두 채
  ['wall', -14, 17.6, 11, 0.4, 2.8], ['wall', -19.6, 13.2, 0.4, 8.4, 2.8], ['wall', -10.4, 8.8, 4, 0.4, 2.8], ['wall', -8.4, 14, 0.4, 5, 1.1], ['rubble', -16.4, 10, 3, 2, 1.2], ['pillar', -14, 13, 0.5, 0.5, 2.8], ['slab', -16.9, 14.9, 5, 5, 3.1, 2.8],
  ['wall', 13, -18.6, 12, 0.4, 2.8], ['wall', 19.2, -14.2, 0.4, 8.4, 2.8], ['wall', 9, -9.8, 4.6, 0.4, 2.8], ['wall', 6.8, -15.4, 0.4, 5, 1.1], ['rubble', 15.8, -11, 3, 2.2, 1.2], ['pillar', 12.6, -14, 0.5, 0.5, 2.8], ['slab', 16.5, -15.9, 5, 5, 3.1, 2.8],
  // 큰길의 바리케이드와 거점 둘레
  ['barrier', -17.6, -3.2, 0.5, 3.6, 1.1], ['barrier', -10.6, -4.6, 0.5, 3.2, 1.1], ['crate', -10.4, 6, 1.5, 1.5, 1.3], ['bags', -1, -5, 3.6, 0.9, 1.15], ['bags', -3.4, 6.2, 3.8, 0.9, 1.15], ['barrier', 4.4, -3, 0.5, 3.8, 1.1], ['crate', 3.6, 7.4, 1.5, 1.5, 1.3],
  // 광장: 가운데의 기념석과 모래주머니
  ['block', 21.4, 0, 2.2, 2.2, 1.2], ['pillar', 21.4, 0, 0.8, 0.8, 4, 1.2], ['bags', 13.6, -4.8, 0.9, 3.4, 1.15], ['bags', 13.8, 5.6, 0.9, 3, 1.15], ['bags', 19.6, 7.8, 4.4, 0.9, 1.15], ['bags', 19, -7.4, 4, 0.9, 1.15], ['crate', 25.6, 10.4, 1.5, 1.5, 1.3], ['crate', 25, -10.6, 1.5, 1.5, 1.3],
  // 뒷골목
  ['barrier', -23.4, -12, 3.4, 0.5, 1.1], ['crate', -23.6, 12.6, 1.5, 1.5, 1.3], ['rubble', -2, -22.4, 2.6, 2.2, 1.2], ['crate', 1.6, 22.4, 1.5, 1.5, 1.3], ['wall', -4, 24.6, 6, 0.4, 2.4], ['wall', 4, -24.8, 6, 0.4, 2.4], ['barrier', 22.6, -21.6, 3.4, 0.5, 1.1], ['barrier', 23.4, 21, 3.4, 0.5, 1.1],
]);

/* ---------- 기갑 방어선: 왼쪽에서 들어간다 ---------- */
const ARMOR = ground('황혼 기갑 방어선', 32, [[{ x: -29, z: -5 }, { x: -29, z: 5 }], [{ x: -25.4, z: -7 }, { x: -25.4, z: 7.4 }]], [
  // 지휘 전차가 올라서는 둔덕과 북쪽 둔덕
  ['ridge', 12, 0, 6, 11, 1.2, 0, 'x+'], ['ridge', 18, 0, 6, 11, 1.2], ['ridge', 24, 0, 6, 11, 1.2, 0, 'x-'],
  ['ridge', -5, -25, 6, 8, 1.2, 0, 'x+'], ['ridge', 1, -25, 6, 8, 1.2], ['ridge', 7, -25, 6, 8, 1.2, 0, 'x-'],
  // 시작 자리 앞의 모래주머니. 서서 내다보고 쏠 만큼 낮고, 가슴은 가려진다.
  ['bags', -23, -6, 0.9, 8, 1.35], ['bags', -23, 6, 0.9, 8, 1.35],
  // 대전차 장애물. 가운데와 양옆의 길 셋이 터져 있다.
  ...[-20, -17.4, -8, -5.4, 5.4, 8, 17.4, 20, 22.6].map((z): Row => ['teeth', 3.4, z, 1, 1, 1.1]),
  ['hedgehog', 7.6, 7.4, 1.2, 1.2, 1.1], ['hedgehog', 7.6, -7.4, 1.2, 1.2, 1.1], ['hedgehog', 8, 18.4, 1.2, 1.2, 1.1],
  // 방어선의 교통호
  ['trench', -17, -12.6, 8, 0.6, 2.4], ['trench', -17, -10.4, 8, 0.6, 2.4], ['trench', -16.2, 13, 0.6, 8, 2.4], ['trench', -14, 13, 0.6, 8, 2.4],
  ['bags', -1.6, -4.6, 0.9, 3.2, 1.15], ['bags', -1.6, 4.8, 0.9, 3.2, 1.15], ['bags', -7.6, 7.2, 4.4, 0.9, 1.15], ['bags', -8.4, -6.8, 4.4, 0.9, 1.15], ['bags', -14.6, -4.4, 0.9, 3.4, 1.15], ['bags', -15, 4.8, 0.9, 3.2, 1.15], ['crate', -20.4, 6.6, 1.4, 1.4, 1.2], ['crate', -21, -6.4, 1.4, 1.4, 1.2],
  // 반파된 집
  ['wall', 15, -18.4, 9, 0.4, 2.8], ['wall', 19.4, -22.6, 0.4, 8, 2.8], ['wall', 11, -23.6, 0.4, 5, 1.1], ['rubble', 15.4, -22, 3, 2.4, 1.2], ['slab', 17, -20.9, 4.6, 4.6, 3.1, 2.8],
  ['wall', -12, 24.4, 9, 0.4, 2.8], ['wall', -16.4, 21.4, 0.4, 5.6, 2.8], ['rubble', -10.4, 21, 3, 2.2, 1.2], ['wall', -7.6, 21.6, 0.4, 5, 1.1],
  // 전차 진지
  ['bags', 26, -15.6, 6, 0.9, 1.15], ['bags', 26, 15.6, 6, 0.9, 1.15], ['bags', 22.6, 8.2, 3.4, 0.9, 1.15], ['bags', 22.6, -8.2, 3.4, 0.9, 1.15], ['crate', 28.6, 20, 1.5, 1.5, 1.3], ['rubble', 16, 21.4, 2.6, 2.2, 1.2], ['wall', 21.6, 25, 7, 0.4, 2.4], ['rubble', -24, -20, 2.6, 2.4, 1.2], ['crate', -25.4, 17, 1.5, 1.5, 1.3],
]);

/* ---------- 작전 ---------- */
type Step = Pick<CoopStage, 'name' | 'kind' | 'zone' | 'base' | 'lanes' | 'orders'> & {
  foes: readonly (readonly [x: number, z: number])[];
  /** 마지막 적이 지휘관이다 */
  chief?: true;
  hulls?: readonly number[];
  holdSec?: number;
  /** 우리 전차의 승무원이 이 단계까지 가는 길 */
  road: readonly Spot[];
};
const at = (x: number, z: number): Spot => ({ x, z });
function mission(id: CoopId, note: string, m: Omit<Coop, 'name' | 'note' | 'stages' | 'spawns'> & { nade: number; deep?: number }, steps: readonly [Step, Step, Step]): Coop {
  const { nade, deep, ...rest } = m;
  const stage = ({ foes, chief, road, hulls = [], holdSec = 10, ...s }: Step): CoopStage => ({
    ...s, note, field: m.field, attack: 0, goal: [s.name, s.name], holdSec, hulls, nade, ...(deep !== undefined && { deep }),
    foes: foes.map(([x, z], i) => ({ x, z, no: chief && i === foes.length - 1 ? CHIEF : i + 1 })),
    tanks: m.tanks.map((t, i) => (i ? t : { ...t, lane: road })),
  });
  return { ...rest, spawns: m.field.spawns.flat(), name: COOP_NAMES[id], note: `${m.field.note} · ${m.field.name} · ${note}`, stages: [stage(steps[0]), stage(steps[1]), stage(steps[2])] };
}
const Z = { coast: [{ x: -5, z: 0, r: 6 }, { x: -20, z: 1, r: 6 }], town: [{ x: -4, z: 0, r: 6 }, { x: 19, z: 0, r: 6 }], armor: [{ x: -7, z: 0, r: 6 }, { x: 18, z: 0, r: 6 }] } as const satisfies Record<CoopId, readonly Zone[]>;
const LINKS: Record<CoopId, [out: readonly (readonly Spot[])[], on: readonly (readonly Spot[])[]]> = {
  coast: [[[at(13, 0), at(5, 0)], [at(12, -15.4), at(5, -15.2)], [at(13, 15.6), at(5, 13.8)]], [[at(-12, 0)], [at(-10, -9), at(-20, -9)], [at(-12, 7), at(-19, 12)]]],
  town: [[[at(-18, 1.6)], [at(-20, -8), at(-4, -8.4)], [at(-22, 7), at(-6, 9)]], [[at(5, 1.6), at(12, 1)], [at(3, -8), at(21, -9.6)], [at(4, 11), at(21, 10)]]],
  armor: [[[at(-18, 0)], [at(-20, -9), at(-11, -9)], [at(-20, 10), at(-11, 10)]], [[at(3.4, 0), at(10, 0)], [at(3.4, -12), at(14, -12)], [at(3.4, 12), at(14, 12)]]],
};

export const COOPS: Record<CoopId, Coop> = {
  coast: mission('coast', '상륙과 증원 격퇴', {
    field: COAST, yaw: WESTWARD, allies: [at(18.4, -2.6), at(18.4, 2.8), at(16.6, 7.6)], shore: 15, deep: 25, nade: 100,
    tanks: [{ team: 0, x: 21.6, z: 0, yaw: WESTWARD, lane: [] }],
  }, [
    { name: '해안 거점 점령', kind: 'hold', zone: Z.coast[0], base: at(17, 0), lanes: LINKS.coast[0], orders: ['assault', 'hold'], road: [at(12, 0), at(4, 0), at(-2, 0)], foes: [[-5, -3], [-5, 3.4], [-3.4, -13], [-6.4, 13.4]] },
    { name: '적 증원 격퇴', kind: 'wave', zone: Z.coast[1], base: Z.coast[0], lanes: LINKS.coast[1], orders: ['hold', 'assault'], road: [at(12, 0), at(4, 0), at(-2, 0)], foes: [[-26, -20], [-26, -9], [-26, -3], [-26, 5], [-26, 12], [-25, 19]] },
    { name: '적 지휘관 격파', kind: 'chief', zone: Z.coast[1], base: Z.coast[0], lanes: LINKS.coast[1], orders: ['assault', 'hold'], road: [at(12, 0), at(4, 0), at(-2, 0), at(-12.4, 0)], foes: [[-20, -4], [-20, 5.4], [-22, 3]], chief: true },
  ]),
  town: mission('town', '광장까지 거점 둘', {
    field: TOWN, yaw: EASTWARD, allies: [at(-19, -3.4), at(-19, 5)], nade: 100,
    tanks: [{ team: 0, x: -25, z: 1, yaw: EASTWARD, lane: [] }],
  }, [
    { name: '외곽 거점 점령', kind: 'hold', zone: Z.town[0], base: at(-20, 1), lanes: LINKS.town[0], orders: ['assault', 'hold'], road: [at(-16, 1.4), at(-7, 1.4)], foes: [[-4, -3], [-3, 3.6], [1.6, 0], [2, -9]] },
    { name: '적 증원 격퇴', kind: 'wave', zone: Z.town[1], base: Z.town[0], lanes: LINKS.town[1], orders: ['hold', 'assault'], road: [at(-16, 1.4), at(-7, 1.4)], foes: [[27, -23], [27, -14], [27, -6], [25.6, -1], [25.6, 2], [27, 7], [27, 15], [27, 24]] },
    { name: '최후 거점 점령', kind: 'hold', zone: Z.town[1], base: Z.town[0], lanes: LINKS.town[1], orders: ['assault', 'hold'], road: [at(-16, 1.4), at(-7, 1.4), at(5, 1.8), at(14, 1)], holdSec: 12, foes: [[18, -4], [18, 5], [25, -3], [24, 2]], chief: true },
  ]),
  armor: mission('armor', '적 전차와 지휘 전차 격파', {
    field: ARMOR, yaw: EASTWARD, allies: [at(-20.4, -3), at(-20.4, 3)], nade: 120,
    tanks: [
      { team: 0, x: -27, z: 0, yaw: EASTWARD, lane: [] },
      { team: 1, x: 26, z: -12, yaw: WESTWARD, lane: [at(14, -12), at(3.4, -12), at(-5, -11)] },
      { team: 1, x: 26, z: 12, yaw: WESTWARD, lane: [at(14, 12), at(3.4, 12), at(-5, 11)] },
      { team: 1, x: 28.6, z: 0, yaw: WESTWARD, lane: [at(18, 0)] },
    ],
  }, [
    { name: '방어선 거점 점령', kind: 'hold', zone: Z.armor[0], base: at(-20, 0), lanes: LINKS.armor[0], orders: ['assault', 'hold'], road: [at(-16, 0), at(-9, 0)], foes: [[-7, -3.4], [-7, 3.6], [-2.6, 0], [-4, -9]] },
    { name: '적 전차 격파', kind: 'tanks', zone: Z.armor[1], base: Z.armor[0], lanes: LINKS.armor[1], orders: ['hold', 'assault'], road: [at(-16, 0), at(-9, 0), at(-2, 0)], hulls: [1, 2], foes: [[28, -18], [28, 18]] },
    { name: '지휘 전차 격파', kind: 'chief', zone: Z.armor[1], base: Z.armor[0], lanes: LINKS.armor[1], orders: ['assault', 'hold'], road: [at(-16, 0), at(-9, 0), at(-2, 0), at(7, 0)], hulls: [3], foes: [[19.6, -7], [19.6, 7], [28, 4]] },
  ]),
};
export const STAGES = 3;

/* ---------- 셈 ---------- */
/** 단계가 찬 만큼(0..100)을 사람이 읽을 글로 */
export function countOf(s: CoopStage, prog: number): string {
  const of = (n: number): string => `${Math.round((prog / 100) * n)}/${n}`;
  return s.kind === 'hold' ? `점유 ${prog}%` : s.kind === 'wave' ? `증원 ${of(s.foes.length)}` : s.kind === 'tanks' ? `전차 ${of(s.hulls.length)}` : `${s.hulls.length ? '지휘 전차' : '지휘관'} 체력 ${100 - prog}%`;
}
type Merit = { kills: number; wrecks?: number; revives?: number };
export const meritOf = (p: Merit): number => p.kills * COOP.worth.kill + (p.wrecks ?? 0) * COOP.worth.wreck + (p.revives ?? 0) * COOP.worth.revive;
/** 기여가 가장 큰 사람. 같으면 킬이 많은 쪽, 그래도 같으면 먼저 온 사람이다. */
export const mvpOf = <T extends Merit>(players: readonly T[]): T | null => [...players].sort((a, b) => meritOf(b) - meritOf(a) || b.kills - a.kills)[0] ?? null;
export const reach = (a: { x: number; y?: number; z: number }, b: { x: number; y?: number; z: number }): number => Math.hypot(a.x - b.x, (a.y ?? 0) - (b.y ?? 0), a.z - b.z);
