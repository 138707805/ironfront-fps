import { teamOf, type Line, type Scene } from '../story';
import { clamp, type Team } from './math';

/** 한 마디가 떠 있는 시간(초). 글자가 많을수록 길다. */
export const LINE_SEC = [2.4, 3] as const;
export const lineSec = (text: string): number => clamp(1.6 + text.length * 0.055, ...LINE_SEC);
/** 장면과 장면 사이의 숨 고르기 (초) */
export const SCENE_GAP = 3;

export interface DialogueState {
  active: boolean;
  scene: string | null;
  /** 지금 뜬 줄. 1부터 세고, 쉬는 동안은 0이다. */
  line: number;
  by: string | null;
  text: string | null;
  total: number;
  played: string[];
}

/** 무전 대화 한 장면을 한 줄씩 내보낸다. 시계는 매치 시간이고, 한 막에서 같은 장면은 한 번만 나온다. */
export class Dialogue {
  scene: Scene | null = null;
  readonly played: string[] = [];
  private index = 0;
  private lineAt = 0;
  private freeAt = 0;
  private readonly ended = new Map<string, number>();

  /** 새 장면을 받을 수 있는지. 중요한 장면은 하던 말을 끊고 들어온다. */
  ready(s: Scene, time: number): boolean {
    if (this.played.includes(s.id)) return false;
    return s.major ? !this.scene?.major : !this.scene && time >= this.freeAt;
  }
  play(s: Scene, time: number): boolean {
    if (!this.ready(s, time)) return false;
    this.force(s, time);
    return true;
  }
  /** 순서와 중복을 따지지 않고 바로 시작한다 (자동 검증용) */
  force(s: Scene, time: number): void {
    this.stop(time);
    if (!this.played.includes(s.id)) this.played.push(s.id);
    this.scene = s;
    this.index = 0;
    this.lineAt = time;
  }
  /** 장면을 끊는다 */
  stop(time: number): void {
    if (this.scene) this.ended.set(this.scene.id, time);
    this.scene = null;
    this.freeAt = time + SCENE_GAP;
  }
  /** 매 프레임 호출. 줄이 다 뜬 만큼 다음으로 넘어간다. */
  update(time: number): void {
    while (this.scene && time - this.lineAt >= lineSec(this.scene.lines[this.index]![1])) {
      this.lineAt += lineSec(this.scene.lines[this.index]![1]);
      if (++this.index >= this.scene.lines.length) this.stop(time);
    }
  }
  /** 장면이 끝난 뒤 지난 시간. 아직이면 -1. */
  since(id: string, time: number): number {
    const at = this.ended.get(id);
    return at === undefined ? -1 : time - at;
  }
  get line(): Line | null {
    return this.scene && this.scene.lines[this.index]!;
  }
  get team(): Team {
    return this.line ? teamOf(this.line[0]) : 'ally';
  }
  state(): DialogueState {
    const { scene, line } = this;
    return {
      active: !!scene, scene: scene?.id ?? null, line: scene ? this.index + 1 : 0,
      by: line?.[0] ?? null, text: line?.[1] ?? null, total: scene?.lines.length ?? 0, played: [...this.played],
    };
  }
}
