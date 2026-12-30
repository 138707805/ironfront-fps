import { WALL } from './landmap';
import { lerp, type Vec3 } from './math';
import { groundAt, shellAt, type Ground, type Shell } from './naval';

/** 함대의 일제 사격. 보이고 들릴 뿐 토치카의 내구와 구덩이(core/naval)는 건드리지 않는다. */
export const BARRAGE = {
  /** 한 차례의 포탄 수, 차례의 수와 간격, 한 차례 안에서 포마다 어긋나는 시간(초) */
  per: 6,
  salvos: 4,
  gap: 1,
  stagger: 0.09,
  flight: [0.65, 1],
  /** 사수를 도와 절벽 너머로 넘기는 탄의 비행 시간(초) */
  over: 1.2,
  /** 해안을 훑는 폭(±z)과 깊이(x) */
  z: 46,
  x: [-47, -9],
  /** 마지막 탄착 뒤 여운(초) */
  tail: 1.2,
} as const;
const B = BARRAGE;
/** 함대가 늘어선 자리: 우리 구축함에서 벗어난 거리. 0번이 우리 배다. */
export const FLEET: readonly Vec3[] = [{ x: 0, y: 0, z: 0 }, { x: 44, y: 0, z: 108 }, { x: 44, y: 0, z: -108 }];

export interface SalvoShell extends Shell {
  /** FLEET의 차례 */
  ship: number;
  /** 하늘을 넘어 뭍 깊숙이 떨어지는 탄. 탄착은 보이지 않는다. */
  over?: true;
}
export type BarrageEvent = { t: 'salvo'; n: number } | { t: 'fire'; shell: SalvoShell } | { t: 'impact'; at: Vec3; ground: Ground };

const frac = (n: number): number => n - Math.floor(n);
/** n번째 포탄. 차례가 지날수록 북쪽에서 남쪽으로 훑고, 같은 차례면 늘 같은 자리다. */
export function salvoShell(n: number): SalvoShell {
  const x = lerp(...B.x, frac(n * 0.618 + 0.2));
  const z = lerp(-B.z, B.z, (n + 0.5) / (B.per * B.salvos)) + (frac(n * 0.377) - 0.5) * 16;
  const total = lerp(...B.flight, frac(n * 0.271));
  return { x, y: 0, z, ground: groundAt(x), left: total, total, ship: n % FLEET.length };
}
/** 날아가는 포탄의 자리. 쏜 배의 포구에서 떠나 우리 주포와 같은 저곡사 탄도를 그린다. */
export function salvoAt(s: SalvoShell): Vec3 {
  const p = shellAt(s);
  const { x, y, z } = FLEET[s.ship]!;
  const k = s.left / s.total;
  return { x: p.x + x * k, y: p.y + y * k, z: p.z + z * k };
}

export class Barrage {
  active = false;
  t = 0;
  /** 날아가는 포탄 */
  shells: SalvoShell[] = [];
  /** 지금까지 쏜 차례의 수 */
  salvo = 0;
  private fired = 0;

  start(): void {
    this.active = true;
    this.t = this.salvo = this.fired = 0;
    this.shells = [];
  }
  stop(): void {
    this.active = false;
    this.shells = [];
  }
  /** 사수가 쏠 때 함대가 잇따라 쏘는 탄. 사수의 탄착과 헷갈리지 않게 절벽 너머로 넘긴다. */
  support(): SalvoShell[] {
    const list = [1, 2].map((ship): SalvoShell => ({ x: 96, y: 14, z: ship === 1 ? 70 : -70, ground: 'dirt', left: B.over, total: B.over, ship, over: true }));
    this.shells.push(...list);
    return list;
  }

  step(dt: number): BarrageEvent[] {
    const out: BarrageEvent[] = [];
    for (const s of this.shells) if ((s.left -= dt) <= 0 && !s.over) out.push({ t: 'impact', at: { x: s.x, y: s.y, z: s.z }, ground: s.ground });
    this.shells = this.shells.filter((s) => s.left > 0);
    if (!this.active) return out;
    this.t += dt;
    const all = B.per * B.salvos;
    while (this.fired < all && Math.floor(this.fired / B.per) * B.gap + (this.fired % B.per) * B.stagger <= this.t) {
      if (this.fired % B.per === 0) out.push({ t: 'salvo', n: ++this.salvo });
      const shell = salvoShell(this.fired++);
      this.shells.push(shell);
      out.push({ t: 'fire', shell });
    }
    if (this.fired >= all && this.t > (B.salvos - 1) * B.gap + B.per * B.stagger + B.flight[1] + B.tail) this.active = false;
    return out;
  }
  state(): { active: boolean; t: number; shells: number; salvo: number } {
    return { active: this.active, t: this.t, shells: this.shells.length, salvo: this.salvo };
  }
}

/** 토치카가 무너진 뒤 이어지는 유폭: 안의 탄약, 그다음 옆 잔해와 쌓아 둔 탄약. wait초 뒤에 터진다. */
export interface Cookoff extends Vec3 {
  wait: number;
  /** 1이면 토치카만 한 폭발 */
  size: number;
}
export const cookoffs = (at: Vec3): Cookoff[] => [
  { x: at.x, y: at.y, z: at.z, wait: 0.35, size: 1 },
  { x: at.x - 1.5, y: at.y, z: at.z + 4.5, wait: 0.85, size: 0.6 },
  { x: at.x + 1, y: at.y, z: at.z - 5.5, wait: 1.3, size: 0.75 },
  { x: at.x - 3, y: at.y, z: at.z + 1, wait: 2.1, size: 0.5 },
];

/** 포격이 지나간 해안에 남는 불과 연기 기둥. 뛰어들 길(가운데)은 비워 둔다. */
export const EMBERS: readonly Vec3[] = ([[-7, -37], [-12, -21], [-3, -9.5], [-3, 11], [-14, 22], [-7, 39], [-33, -33], [-33, 34]] as const).map(([x, z]) => ({ x, y: x > WALL.x0 ? WALL.h : 0.2, z }));
