import type { Door, DoorDir } from './cqb';
import type { DoorDef } from './bunkermap';
import { clamp, smooth } from './math';

/** 문짝 두께(m). 경첩 축은 문틀 안쪽 모서리에서 이 절반만큼 들어와 있어 돌아도 문틀을 파고들지 않는다. */
export const LEAF = { thick: 0.07, slack: 0.01, y0: 0.01, max: Math.PI / 2 } as const;

export interface LeafPose {
  /** 경첩 축. 여닫는 내내 제자리다. */
  pivot: { x: number; z: number };
  /** 손잡이 쪽 끝 */
  tip: { x: number; z: number };
  /** 벽에서 떨어진 각(라디안) 0..π/2 */
  angle: number;
  /** 문짝이 뻗은 쪽을 잰 y축 회전값. 원점이 경첩이고 +x로 뻗은 모형에 그대로 건다. */
  ry: number;
  /** 축에서 끝까지의 길이 */
  len: number;
  /** 손잡이 쪽에 벌어진 틈의 폭(m) */
  gap: number;
}

/** 열린 정도 t(0..1)일 때 문짝이 놓이는 자리. 닫히면 문틀을 꼭 채우고, 다 열리면 벽과 직각이다. */
export function leafPose(def: DoorDef, swings: 1 | -1, t: number): LeafPose {
  const { x, z, w, axis, hinge } = def;
  const half = LEAF.thick / 2;
  const angle = smooth(0, 1, clamp(t, 0, 1)) * LEAF.max;
  const len = w - half - LEAF.slack;
  const end = hinge * (w / 2 - half);
  const [along, out] = [-Math.cos(angle) * hinge, Math.sin(angle) * swings];
  const pivot = axis === 'z' ? { x, z: z + end } : { x: x + end, z };
  const [dx, dz] = axis === 'z' ? [out, along] : [along, out];
  return { pivot, tip: { x: pivot.x + dx * len, z: pivot.z + dz * len }, angle, ry: Math.atan2(-dz, dx), len, gap: w * (1 - Math.cos(angle)) };
}

/** 화면에 적는 세 가지 상태 */
export type DoorSign = 'open' | 'closed' | 'locked';
export const SIGN_TEXT: Record<DoorSign, string> = { open: '열림', closed: '닫힘', locked: '잠김' };
/** 여닫는 중에는 가려는 쪽의 상태를 적는다 */
export const signOf = (d: Pick<Door, 'state' | 'locked'>): DoorSign => (d.locked ? 'locked' : d.state === 'open' || d.state === 'opening' ? 'open' : 'closed');
/** 문 위 램프: 잠김 빨강, 닫힘 주황, 지나갈 수 있으면 초록 */
export const LAMP: Record<DoorSign, number> = { locked: 0xff3a24, closed: 0xffa02e, open: 0x4dff8c };
export const lampOf = (d: Pick<Door, 'locked' | 'passable'>): number => LAMP[d.locked ? 'locked' : d.passable ? 'open' : 'closed'];

const WAY: Record<DoorDir, string> = { push: '안쪽으로', pull: '바깥쪽으로' };
/** 문 앞에서 뜨는 안내 한 줄. way: 밀지 당길지 고를 수 있을 때 */
export function doorPrompt(d: Pick<Door, 'state' | 'locked'>, ways: boolean, touch: boolean): string {
  const sign = signOf(d);
  if (sign === 'locked') return '문 잠김 — 이 구역부터 비우세요';
  const key = touch ? '' : 'E ';
  if (sign === 'open') return `${key}문 닫기`;
  return ways ? `${key}문 열기 — ${WAY.push} · ${touch ? '' : 'Q '}${WAY.pull}` : `${key}문 열기`;
}
/** 바닥 화살표가 가리키는 쪽(벽의 -쪽/+쪽). 열린 문은 열린 쪽, 닫힌 문은 보는 사람이 밀 쪽. */
export function arrowOf(d: Door, eye: { x: number; z: number }): 1 | -1 {
  return d.state === 'closed' ? (-d.sideOf(eye).across as 1 | -1) : d.swings;
}
