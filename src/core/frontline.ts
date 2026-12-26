import { makePoint, type Owner, type Point, type PointId } from './conquest';
import type { Team, Vec3 } from './math';

export type StageNo = 1 | 2 | 3;
export type StageId = 'beach' | 'breach' | 'cliff';
export type StageStatus = 'locked' | 'open' | 'captured' | 'contested';

/** 전선 3단계. 거점 A·B·C가 이 순서로만 열린다. */
export const STAGES = [
  { point: 'A', id: 'beach', place: '해변 교두보', label: '해변 교두보 확보' },
  { point: 'B', id: 'breach', place: '방벽 돌파구', label: '방벽 돌파구 장악' },
  { point: 'C', id: 'cliff', place: '절벽 관측소', label: '절벽 관측소 점령' },
] as const satisfies readonly { point: PointId; id: StageId; place: string; label: string }[];

export interface StageState {
  point: PointId;
  id: StageId;
  label: string;
  status: StageStatus;
  /** 아군 점령 진행도: 0 적이 완전히 장악, 0.5 중립, 1 점령 */
  progress: number;
  owner: Owner;
}
export type Bases = Readonly<Record<Team, Vec3>>;

/**
 * 해안 모드의 전선. 세 거점 모두 적의 것으로 시작하고, 열린 거점 하나만 점령 규칙이 돈다.
 * 점령한 단계는 되빼앗기지 않으며, 그때마다 양 팀의 스폰이 다음 줄로 옮겨 간다.
 */
export class Frontline {
  stage: StageNo = 1;
  /** 마지막 단계까지 점령 */
  done = false;

  constructor(readonly points: readonly Point[], private readonly spawns: readonly Bases[]) {
    for (const p of points) Object.assign(p, { owner: 'enemy', value: -1 });
  }

  /** 지금 싸우는 거점 */
  get open(): Point {
    return this.points[this.stage - 1]!;
  }
  get bases(): Bases {
    return this.spawns[this.stage - 1]!;
  }
  locked(id: PointId): boolean {
    return STAGES.findIndex((s) => s.point === id) >= this.stage;
  }

  /** 열린 거점이 아군 것이 되었으면 다음 단계를 연다. 넘어갔으면 true. */
  advance(): boolean {
    if (this.done || this.open.owner !== 'ally') return false;
    if (this.stage === 3) this.done = true;
    else this.stage++;
    return true;
  }

  stages(): StageState[] {
    return STAGES.map(({ point, id, label }, i) => {
      const p = this.points[i]!;
      const captured = this.done || i + 1 < this.stage;
      const status = captured ? 'captured' : i + 1 > this.stage ? 'locked' : p.contested ? 'contested' : 'open';
      return { point, id, label, status, progress: (p.value + 1) / 2, owner: p.owner };
    });
  }
}
/** 단위 검증용: 좌표가 필요 없는 세 거점 */
export const blankPoints = (): Point[] => STAGES.map((s) => makePoint(s.point, 0, 0, 0, 9));
