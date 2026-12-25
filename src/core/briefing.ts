import { BRIEFING, type View } from '../story';
import { clamp, lerp, smooth } from './math';

export type BriefingState = 'idle' | 'playing' | 'done' | 'skipped';
export const BRIEFING_SEC = BRIEFING.reduce((s, c) => s + c.sec, 0);
/** 컷 길이 중 자막을 타자하는 비율. 나머지는 읽는 시간이다. */
const TYPE_SHARE = 0.55;

/** 오프닝 브리핑의 진행 상태. 매치(Sim)와 무관하게 자기 시계로만 흐른다. */
export class Briefing {
  state: BriefingState = 'idle';
  time = 0;

  start(): void {
    this.state = 'playing';
    this.time = 0;
  }
  skip(): void {
    if (this.state === 'playing') this.state = 'skipped';
  }
  step(dt: number): void {
    if (this.state !== 'playing') return;
    this.time = Math.min(BRIEFING_SEC, this.time + dt);
    if (this.time >= BRIEFING_SEC) this.state = 'done';
  }

  /** 지금 컷의 번호와 그 안에서의 진행도(0~1) */
  at(): { cut: number; k: number } {
    let t = this.time;
    let cut = 0;
    while (cut < BRIEFING.length - 1 && t >= BRIEFING[cut]!.sec) t -= BRIEFING[cut++]!.sec;
    return { cut, k: clamp(t / BRIEFING[cut]!.sec, 0, 1) };
  }
  /** 지금까지 타자된 자막 */
  typed(): string {
    const { cut, k } = this.at();
    const { text } = BRIEFING[cut]!;
    return text.slice(0, Math.floor(text.length * Math.min(1, k / TYPE_SHARE)));
  }
  /** still: 움직임 줄이기 설정이면 컷마다 카메라를 세워 둔다 */
  view(still = false): View {
    const { cut, k } = this.at();
    const { from, to } = BRIEFING[cut]!;
    const e = still ? 0.5 : lerp(k, smooth(0, 1, k), 0.5);
    return {
      x: lerp(from.x, to.x, e), y: lerp(from.y, to.y, e), z: lerp(from.z, to.z, e),
      lx: lerp(from.lx, to.lx, e), ly: lerp(from.ly, to.ly, e), lz: lerp(from.lz, to.lz, e),
    };
  }
}
