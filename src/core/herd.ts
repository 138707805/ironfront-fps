/**
 * 수십 명이 한꺼번에 싸울 때의 밑바탕: 칸으로 나눈 들판과 생각할 차례.
 * 이웃은 둘레 칸에서만 찾고, 판단은 프레임마다 몇 명씩 돌아가며 한다.
 */
export interface Spotted {
  x: number;
  z: number;
}
interface Seat<T> {
  o: T;
  key: number;
  /** 이번 물음에서 이미 본 것인지 */
  stamp: number;
}
const WIDE = 4096;

/** 공간 그리드. 몸이 칸을 넘을 때만 자리를 옮겨 적는다. */
export class Grid<T extends Spotted> {
  /** 지금까지 거리를 견준 횟수. 전수 순회보다 적은지 재는 데 쓴다. */
  compared = 0;
  /** 칸을 옮겨 적은 횟수 */
  moves = 0;
  private readonly cells = new Map<number, Seat<T>[]>();
  private readonly seats = new Map<T, Seat<T>>();
  private stamp = 0;

  constructor(private readonly size = 6) {}

  get count(): number {
    return this.seats.size;
  }
  private key(x: number, z: number): number {
    return (Math.floor(x / this.size) + WIDE / 2) * WIDE + Math.floor(z / this.size) + WIDE / 2;
  }
  private pull(s: Seat<T>): void {
    const list = this.cells.get(s.key)!;
    const last = list.pop()!;
    if (last !== s) list[list.indexOf(s)] = last;
  }
  /** 올리거나 옮긴다. 같은 칸이면 아무 일도 하지 않는다. */
  put(o: T): void {
    const key = this.key(o.x, o.z);
    let s = this.seats.get(o);
    if (s?.key === key) return;
    if (s) {
      this.pull(s);
      s.key = key;
    } else this.seats.set(o, (s = { o, key, stamp: 0 }));
    const list = this.cells.get(key);
    if (list) list.push(s);
    else this.cells.set(key, [s]);
    this.moves++;
  }
  drop(o: T): void {
    const s = this.seats.get(o);
    if (!s) return;
    this.pull(s);
    this.seats.delete(o);
  }
  clear(): void {
    this.cells.clear();
    this.seats.clear();
  }
  /** (x, z)에서 r 안의 것마다 부른다. far2는 거리의 제곱이다. */
  near(x: number, z: number, r: number, visit: (o: T, far2: number) => void): void {
    this.stamp++;
    this.scan(x, z, r, visit);
  }
  private scan(x: number, z: number, r: number, visit: (o: T, far2: number) => void): void {
    const { size, cells, stamp } = this;
    const [x1, z1] = [Math.floor((x + r) / size), Math.floor((z + r) / size)];
    for (let i = Math.floor((x - r) / size); i <= x1; i++) for (let k = Math.floor((z - r) / size); k <= z1; k++) {
      const list = cells.get((i + WIDE / 2) * WIDE + k + WIDE / 2);
      if (!list) continue;
      for (let n = 0; n < list.length; n++) {
        const s = list[n]!;
        if (s.stamp === stamp) continue;
        s.stamp = stamp;
        this.compared++;
        const far2 = (s.o.x - x) ** 2 + (s.o.z - z) ** 2;
        if (far2 <= r * r) visit(s.o, far2);
        // 선을 따라 훑을 때는 다음 걸음에서 다시 볼 수 있어야 한다
        else s.stamp = stamp - 1;
      }
    }
  }
  /** 가장 가까운 것. ok가 거른다. */
  nearest(x: number, z: number, r: number, ok?: (o: T) => boolean): T | null {
    let best: T | null = null;
    let far = Infinity;
    this.near(x, z, r, (o, d) => {
      if (d < far && (!ok || ok(o))) [best, far] = [o, d];
    });
    return best;
  }
  /** 선분을 따라 옆으로 r 안에 드는 것마다 한 번씩 부른다. 총알이 걸릴 만한 것만 추린다. */
  along(x: number, z: number, dx: number, dz: number, max: number, r: number, visit: (o: T) => void): void {
    this.stamp++;
    const l = Math.hypot(dx, dz) || 1;
    const step = this.size;
    const wide = Math.hypot(step / 2, r) + 0.01;
    for (let t = step / 2; t < max + step / 2; t += step) this.scan(x + (dx / l) * t, z + (dz / l) * t, wide, visit);
  }
}

/** 생각할 차례를 기다리는 몸 */
export interface Thinker {
  /** 다음 판단까지 남은 시간 */
  thinkT: number;
}
/**
 * 생각의 차례를 나누는 시계. 저마다 hz번씩 판단하되 시작하는 때가 어긋나 있고, 한 프레임에는 정해진 몫만 생각한다.
 * 몫을 넘긴 이는 다음 프레임에 먼저 생각한다.
 */
export class Turns {
  /** 이번 프레임에 생각한 수와 전체 수 */
  thinking = 0;
  total = 0;
  private cap = 1;
  private dt = 0;

  constructor(readonly hz = 12) {}

  /** 몸마다 어긋난 첫 차례 */
  phase(id: number): number {
    return ((id * 0.618034) % 1) / this.hz;
  }
  begin(dt: number, total: number): void {
    this.dt = dt;
    this.total = total;
    this.thinking = 0;
    // 밀리지 않을 만큼 넉넉히 잡되, 프레임이 길어도 절반은 넘기지 않는다
    this.cap = Math.max(1, Math.min(Math.ceil(total / 2), Math.ceil(total * this.hz * dt * 1.5)));
  }
  take(m: Thinker): boolean {
    if ((m.thinkT -= this.dt) > 0 || this.thinking >= this.cap) return false;
    this.thinking++;
    // 적어도 다음 프레임은 쉰다. 그래야 프레임이 길어도 차례가 돌아간다.
    m.thinkT = Math.max(this.dt * 1.01, m.thinkT + 1 / this.hz);
    return true;
  }
}
