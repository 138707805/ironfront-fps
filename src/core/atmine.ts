import type { Blast } from './explosion';
import { dirFromAngles, type Vec3 } from './math';
import { groundUnder } from './physics';
import { blocked, type Solid } from './solids';

export const MINE = {
  /** 처음 들고 나가는 수. 파도 하나를 막을 때마다 하나 더 받는다. */
  count: 3,
  /** 플레이어 앞 이만큼에 묻는다(m) */
  ahead: 1.8,
  /** 묻는 시간, 그 뒤 뇌관이 장전되기까지(초) */
  place: 0.6,
  arm: 0.8,
  /** 차의 가운데가 이 안에 들면 터진다(m) */
  trigger: { car: 2.3, tank: 2.8 },
  /** 전차가 입는 피해와 궤도가 끊겨 멈추는 시간. 장갑차는 한 발에 부서진다. */
  damage: 220,
  track: 4,
  /** 사람에게 미치는 폭풍. 묻자마자 터뜨려도 성한 몸이면 살아남는다. */
  blast: { radius: 5.5, damage: 80, core: 1.2 } as Blast,
  /** 터진 자리를 보여 주는 시간(초) */
  flash: 0.5,
  size: 0.3,
} as const;

export type MineState = 'placing' | 'armed' | 'blast' | 'gone';
export interface Mine extends Vec3 {
  id: number;
  state: MineState;
  /** 뇌관이 장전되어 밟으면 터진다 */
  armed: boolean;
  /** 묻기 시작한 뒤(터졌으면 터진 뒤) 지난 시간 */
  t: number;
}
/** 묻는 동작이 끝난 정도 0..1 */
export const mineProgress = (m: Mine): number => (m.state === 'placing' ? Math.min(1, m.t / MINE.place) : 1);

/** 지뢰를 묻을 바닥. 벽이나 물건 속이면 null. from이 있으면 그 자리에서 손이 닿아야 한다. */
export function mineSpot(x: number, z: number, solids: readonly Solid[], from: Vec3 | null = null): Vec3 | null {
  const y = groundUnder(x, z, (from?.y ?? 0) + 0.3, solids);
  const r = MINE.size;
  if (solids.some((s) => x > s.x0 - r && x < s.x1 + r && z > s.z0 - r && z < s.z1 + r && s.y0 < y + 0.4 && s.y1 > y + 0.05)) return null;
  return from && blocked({ x: from.x, y: from.y + 0.7, z: from.z }, { x, y: y + 0.4, z }, solids) ? null : { x, y, z };
}
/** 바라보는 쪽 바로 앞 */
export function aheadOf(p: Vec3 & { yaw: number }, far: number = MINE.ahead): { x: number; z: number } {
  const d = dirFromAngles(p.yaw, 0);
  return { x: p.x + d.x * far, z: p.z + d.z * far };
}
/** 바로 앞의 묻을 자리. 엄폐물이 막고 있으면 그 앞까지 당겨 묻고, 코앞이 벽이면 null. */
export function reachSpot(p: Vec3 & { yaw: number }, solids: readonly Solid[]): Vec3 | null {
  for (const far of [MINE.ahead, MINE.ahead * 0.75, MINE.ahead * 0.5]) {
    const { x, z } = aheadOf(p, far);
    const at = mineSpot(x, z, solids, p);
    if (at) return at;
  }
  return null;
}

export type MineStep = { t: 'armed' | 'blast'; mine: Mine };
/** 묻은 지뢰들과 남은 수 */
export class MineField {
  left: number = MINE.count;
  readonly mines: Mine[] = [];

  /** 지금 묻고 있는 것 */
  get placing(): Mine | null {
    return this.mines.find((m) => m.state === 'placing') ?? null;
  }
  place(at: Vec3): Mine | null {
    if (!this.left) return null;
    this.left--;
    const m: Mine = { ...at, id: this.mines.length + 1, state: 'placing', armed: false, t: 0 };
    this.mines.push(m);
    return m;
  }
  /** 장전된 지뢰를 터뜨린다 */
  blast(m: Mine): boolean {
    if (!m.armed) return false;
    Object.assign(m, { state: 'blast', armed: false, t: 0 });
    return true;
  }
  /** 막 장전됐거나 밟힌 지뢰를 알린다 */
  step(dt: number, foes: readonly { x: number; z: number; kind: 'car' | 'tank' }[]): MineStep[] {
    const out: MineStep[] = [];
    for (const m of this.mines) {
      if (m.state === 'gone') continue;
      m.t += dt;
      if (m.state === 'blast') {
        if (m.t >= MINE.flash) m.state = 'gone';
        continue;
      }
      if (m.state === 'placing' && m.t >= MINE.place) m.state = 'armed';
      if (!m.armed && m.t >= MINE.place + MINE.arm) {
        m.armed = true;
        out.push({ t: 'armed', mine: m });
      }
      if (m.armed && foes.some((v) => under(m, v)) && this.blast(m)) out.push({ t: 'blast', mine: m });
    }
    return out;
  }
}
/** 그 차가 지뢰를 밟는 자리에 있는지 */
export const under = (m: { x: number; z: number }, v: { x: number; z: number; kind: 'car' | 'tank' }): boolean => Math.hypot(v.x - m.x, v.z - m.z) < MINE.trigger[v.kind];
