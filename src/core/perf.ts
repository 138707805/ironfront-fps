/** 최근 프레임의 간격을 고리 모양으로 적어 두는 계측기. 재는 동안 아무것도 만들지 않는다. */
export const PERF = { frames: 240, sec: 2 } as const;
const r1 = (n: number): number => Math.round(n * 10) / 10;

export class Perf {
  private readonly ms = new Float32Array(PERF.frames);
  private readonly work = new Float32Array(PERF.frames);
  private n = 0;

  /** ms: 앞 프레임과의 간격, work: 그중 이 게임의 코드가 쓴 시간 */
  add(ms: number, work: number): void {
    const i = this.n++ % PERF.frames;
    this.ms[i] = ms;
    this.work[i] = work;
  }
  /** 최근 2초의 평균과 느린 쪽 5% */
  read(): { fps: number; frameMsP95: number; cpuMsP95: number } {
    const mine: number[] = [];
    let sum = 0;
    for (let k = 1; k <= Math.min(this.n, PERF.frames) && sum < PERF.sec * 1000; k++) {
      const i = (this.n - k) % PERF.frames;
      mine.push(i);
      sum += this.ms[i]!;
    }
    const n = mine.length;
    if (!n) return { fps: 0, frameMsP95: 0, cpuMsP95: 0 };
    const p95 = (a: Float32Array): number => r1(mine.map((i) => a[i]!).sort((x, y) => x - y)[Math.min(n - 1, Math.floor(n * 0.95))]!);
    return { fps: r1((n * 1000) / sum), frameMsP95: p95(this.ms), cpuMsP95: p95(this.work) };
  }
}
