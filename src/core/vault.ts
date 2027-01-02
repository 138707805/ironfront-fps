import { smooth, type Vec3 } from './math';
import { groundUnder, PHYS, type Body } from './physics';
import { topAt, type Solid, type Solids } from './solids';

/**
 * 창문·담장·참호 흉벽 뛰어넘기. 입체 목록만 읽어 넘을 곳을 찾고, 정해진 길로 몸을 옮긴다.
 * 넘는 동안에는 벽에 밀리지 않으며, 끝은 언제나 몸이 들어가는 자리(넘어간 곳이나 떠난 곳)다.
 * 노르망디 편도 같은 규칙을 쓴다.
 */
export const VAULT = {
  /** 몸 겉에서 벽까지 손이 닿는 거리(m) */
  reach: 0.62,
  /** 이보다 낮으면 그냥 걸어 오르고, 높으면 넘지 못한다 */
  low: 0.55, high: 1.62,
  /** 건너뛰는 두께의 한도. 더 두꺼우면 위로 기어오른다. */
  deep: 1.4,
  /** 넘어간 쪽이 이보다 더 낮으면 넘지 않는다. 2층 창문에서는 내려설 수 있다. */
  drop: 4.6,
  /** 창틀 위를 지날 때의 키와 어깨 반폭 */
  height: 1.05, half: 0.24,
  /** 벽을 비스듬히 보면 넘지 않는다 (시선과 벽 법선의 코사인) */
  face: 0.77,
  time: 0.66,
} as const;
/** 벽면 옆으로 비켜서라도 창문에 몸을 맞춘다 */
const SHIFTS = [0, 0.12, -0.12, 0.24, -0.24, 0.36, -0.36, 0.48, -0.48];

export interface VaultPlan {
  /** over: 얇은 것을 넘어간다, climb: 두꺼운 것 위로 올라선다 */
  kind: 'over' | 'climb';
  from: Vec3;
  to: Vec3;
  /** 손을 짚는 자리 */
  edge: Vec3;
  /** 넘는 방향 (축에 맞춘 단위 벡터) */
  dx: number;
  dz: number;
}
type Spot = Pick<Body, 'x' | 'y' | 'z'>;
/** 노르망디 편의 몸에도 있는 칸만 만진다 */
type Mover = Spot & Pick<Body, 'vx' | 'vy' | 'vz' | 'height' | 'grounded' | 'slideT' | 'crouch'>;

/** 정면에 가까운 넘을 거리. 없으면 null. */
export function vaultPlan(b: Spot, yaw: number, solids: Solids): VaultPlan | null {
  const [fx, fz] = [-Math.sin(yaw), -Math.cos(yaw)];
  const alongX = Math.abs(fx) > Math.abs(fz);
  if (Math.max(Math.abs(fx), Math.abs(fz)) < VAULT.face) return null;
  const sign = Math.sign(alongX ? fx : fz);
  const [dx, dz] = alongX ? [sign, 0] : [0, sign];
  const near = solids.filter((s) => s.y1 > b.y + 0.05 && s.x0 < b.x + 4 && s.x1 > b.x - 4 && s.z0 < b.z + 4 && s.z1 > b.z - 4);
  /** 앞으로 a, 옆으로 o만큼 간 자리 */
  const at = (a: number, o: number): [number, number] => [b.x + dx * a + dz * o, b.z + dz * a + dx * o];
  const over = (a0: number, a1: number, o: number, r: number): Solid[] => {
    const [[p, q], [u, v]] = [at(a0, o), at(a1, o)];
    return near.filter((s) => s.x1 > Math.min(p, u) - r && s.x0 < Math.max(p, u) + r && s.z1 > Math.min(q, v) - r && s.z0 < Math.max(q, v) + r);
  };
  const peak = (s: Solid): number => (s.ramp ? Math.max(...[s.x0, s.x1].flatMap((x) => [s.z0, s.z1].map((z) => topAt(s, Math.min(Math.max(x, b.x - 1.5), b.x + 1.5), Math.min(Math.max(z, b.z - 1.5), b.z + 1.5))))) : s.y1);
  const low = (s: Solid): boolean => peak(s) <= b.y + VAULT.high;
  const faceOf = (s: Solid): number => (alongX ? (sign > 0 ? s.x0 - b.x : b.x - s.x1) : sign > 0 ? s.z0 - b.z : b.z - s.z1);

  for (const o of SHIFTS) {
    const walls = over(0, PHYS.radius + VAULT.reach, o, VAULT.half).filter((s) => s.y0 < b.y + VAULT.low && peak(s) > b.y + VAULT.low && faceOf(s) > -0.05);
    if (!walls.length || !walls.every(low)) continue;
    const edge = Math.min(...walls.map(faceOf));
    let top = b.y;
    /** 여기까지 오는 동안 어깨 폭 안에 걸리는 것이 없는지 */
    const clear = (a: number): boolean => !over(0, a, o, VAULT.half).some((s) => peak(s) > top + 0.02 && s.y0 < top + 0.06 + VAULT.height);
    const fits = (a: number, y: number, h: number): boolean => !over(a, a, o, PHYS.radius).some((s) => peak(s) > y + PHYS.step && s.y0 < y + h);
    const plan = (kind: VaultPlan['kind'], a: number, y: number): VaultPlan | null => {
      const [x, z] = at(a, o);
      const [ex, ez] = at(edge, o);
      if (solids.land?.steep(x, z)) return null;
      return { kind, from: { x: b.x, y: b.y, z: b.z }, to: { x, y, z }, edge: { x: ex, y: top, z: ez }, dx, dz };
    };
    for (let a = edge + 0.3; a <= edge + VAULT.deep + PHYS.radius; a += 0.1) {
      for (const s of over(edge, a, o, VAULT.half)) if (low(s)) top = Math.max(top, peak(s));
      if (!clear(a)) break;
      const [x, z] = at(a, o);
      const g = groundUnder(x, z, top + 0.01, solids);
      if (top - g < 0.45) continue;
      if (top - g > VAULT.drop) break;
      if (!fits(a, g, top - g + VAULT.height)) continue;
      const done = plan('over', a, g);
      if (done) return done;
    }
    // 두꺼운 것: 가장자리를 짚고 올라선다
    top = Math.max(...walls.map(peak));
    const a = edge + PHYS.radius + 0.1;
    const [x, z] = at(a, o);
    if (clear(a) && Math.abs(groundUnder(x, z, top + 0.01, solids) - top) < 0.05 && fits(a, top, VAULT.height)) {
      const done = plan('climb', a, top);
      if (done) return done;
    }
  }
  return null;
}

/** 넘고 있는 몸. 앞 절반에서 맞거나 물러서면 떠난 자리로 되돌아온다. */
export class Vault {
  t = 0;
  back = false;
  private last: Vec3;

  constructor(readonly plan: VaultPlan) {
    this.last = { ...plan.from };
  }
  /** 0..1 */
  get progress(): number {
    return Math.min(1, this.t / VAULT.time);
  }
  /** 손이 창틀에 얹힌 정도 0..1 */
  get grip(): number {
    const k = this.progress;
    return smooth(0.02, 0.2, k) * (1 - smooth(0.6, 0.86, k));
  }
  /** 물러선다. 이미 창틀을 넘었으면 그대로 끝까지 간다. */
  retreat(): void {
    if (this.progress < 0.5) this.back = true;
  }
  /** 몸을 한 틱 옮긴다. 끝났으면 true. 다른 일이 몸을 옮겼으면(부활, 순간이동) 그대로 놓아준다. */
  step(b: Mover, dt: number, solids: Solids): boolean {
    const { last } = this;
    if (Math.hypot(b.x - last.x, b.y - last.y, b.z - last.z) > 0.3) return true;
    this.t = Math.min(VAULT.time, Math.max(0, this.t + (this.back ? -dt * 1.4 : dt)));
    const { from, to, edge, dx, dz } = this.plan;
    const k = this.progress;
    // 내려설 자리가 그사이 막혔으면 되돌아간다
    if (k === 1 && !this.back && solids.some((s) => s.y0 < to.y + VAULT.height && s.y1 > to.y + PHYS.step && !s.ramp && to.x > s.x0 - 0.3 && to.x < s.x1 + 0.3 && to.z > s.z0 - 0.3 && to.z < s.z1 + 0.3)) this.back = true;
    const crest = edge.y + 0.06;
    const fall = Math.max(to.y, edge.y - 1.1);
    const [up, across, down] = [smooth(0, 0.42, k), smooth(0.24, 0.86, k), smooth(0.66, 1, k)];
    const go = (p: number, q: number): number => p + (q - p) * across;
    Object.assign(b, { x: go(from.x, to.x), z: go(from.z, to.z), y: from.y + (crest - from.y) * up + (fall - crest) * down, vx: dx * 3, vz: dz * 3, vy: 0, height: VAULT.height, grounded: false, slideT: 0, crouch: false });
    this.last = { x: b.x, y: b.y, z: b.z };
    const home = this.back && k === 0;
    if (!home && (k < 1 || this.back)) return false;
    const end = home ? from : { ...to, y: fall };
    Object.assign(b, end, { grounded: end.y - (home ? from.y : to.y) < 0.05, vx: home ? 0 : dx * 2.4, vz: home ? 0 : dz * 2.4 });
    return true;
  }
}
