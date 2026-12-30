import { AA_HULL, AA_SPECS, AaPlayer, rangeOf, type AaKind, type AaSpec, type AaTarget } from './aaplayer';
import { ESCORTS } from './armada';
import { Battery, TRIO, type Pass } from './battery';
import { anglesTo, gap, leadOf } from './flight';
import { clamp, wrapAngle, type Vec3 } from './math';

/**
 * 제5막의 원거리 방공. 가까운 하늘의 제원(AA_SPECS·PASS)은 그대로 두고, 미션이 쓰는 늘린 제원과 비행로를 여기 둔다.
 */
export const FAR_SPECS: Readonly<Record<AaKind, AaSpec>> = {
  twin20: { ...AA_SPECS.twin20, speed: 620, life: 1.38, spread: 0.003 },
  flak88: { ...AA_SPECS.flak88, speed: 780, life: 1.8 },
  quad: { ...AA_SPECS.quad, speed: 540, life: 1.3, spread: 0.009 },
};
/** 1.65km 밖에서 나타나 강하 고도로 내려오며 18초를 다가온다 */
export const FAR_PASS: Pass = { y: 96, speed: 90, from: -1650, life: 25, lead: 18.2, glide: 0.1, reach: 900 };
/** 첫 무리와 무리 사이의 시간: 편대가 먼 길을 다 올 만큼은 벌어진다 */
export const FAR_PACE = { first: FAR_PASS.lead + 1.8, rest: FAR_PASS.lead + 0.8 } as const;
/** 호위기는 수송기보다 무르다 */
export const ESCORT_HULL = 120;
/** 셋 뒤를 바짝 따르는 호위의 자리. 멀리서도 표적이 된다. */
export const FAR_SLOTS: readonly (readonly [number, number, number])[] = [...TRIO, ...ESCORTS.filter((e) => e.near).map((e) => [e.x, e.y, e.z] as const)];
/** 처음 이 거리 안으로 들어오면 무전이 온다 */
export const FAR_CALL = 1560;

export type PlaneName = 'transport' | 'escort';
export const PLANE_TEXT: Record<PlaneName, string> = { transport: '수송기', escort: '호위기' };
export const planeName = (id: number): PlaneName => (id < TRIO.length ? 'transport' : 'escort');
export const hullMax = (id: number): number => (planeName(id) === 'escort' ? ESCORT_HULL : AA_HULL);

/** 멀리서 들어오는 편대를 상대하는 포대 */
export const farBattery = (): Battery => new Battery(FAR_PASS, FAR_SLOTS);
/** 하늘에 있는 성한 기체들 */
export function planesOf(b: Battery): AaTarget[] {
  if (b.t < 0) return [];
  return b.slots.flatMap((_, id) => (b.tumble(id) ? [] : [{ id, plane: true, hull: hullMax(id), ...b.plane(id), ...b.flow(id) }]));
}

export interface AaLead extends Vec3 {
  /** 표적까지의 거리와, 지금 쏜 탄이 예상 요격점에 닿기까지(초) */
  dist: number;
  eta: number;
  inRange: boolean;
  target: { id: number; kind: PlaneName; dist: number; hp: number };
}
/** 지금 쏘면 만나는 자리. 탄이 사라지기 전에 닿으면 사거리 안이다. */
export function leadFor(eye: Vec3, spec: AaSpec, t: AaTarget, hp = hullMax(t.id)): AaLead | null {
  const p = leadOf(eye, t, spec.speed);
  if (!p) return null;
  const dist = gap(eye, t);
  return { x: p.x, y: p.y, z: p.z, dist, eta: p.t, inRange: p.t <= spec.life, target: { id: t.id, kind: planeName(t.id), dist, hp } };
}
/** 조준선에서 벌어진 각(라디안) */
export const offAim = (eye: Vec3, aim: { yaw: number; pitch: number }, at: Vec3): number => {
  const a = anglesTo(eye, at);
  return Math.hypot(wrapAngle(a.yaw - aim.yaw) * Math.cos(aim.pitch), a.pitch - aim.pitch);
};
/** 화면에 띄울 표적: 조준선에 가까운 것. 사거리 밖의 것은 그만큼 뒤로 밀린다. */
export function markOf(aa: AaPlayer, planes: readonly AaTarget[]): AaLead | null {
  const { spec, eye } = aa;
  if (!spec) return null;
  let best: AaLead | null = null;
  let least = Infinity;
  for (const t of planes) {
    const l = leadFor(eye, spec, t, aa.hullOf(t));
    if (!l) continue;
    const off = offAim(eye, aa, l) + (l.inRange ? 0 : 0.5);
    if (off < least) [best, least] = [l, off];
  }
  return best;
}
/** 약한 자석: 조준선이 링 가까이(gate)에 있을 때만, 초당 이만큼의 비율로 끌린다 */
export const MAGNET = { gate: 0.075, pull: 2.2 } as const;
export function magnet(eye: Vec3, aim: { yaw: number; pitch: number }, lead: AaLead | null, dt: number): { yaw: number; pitch: number } {
  if (!lead?.inRange) return { ...aim };
  const off = offAim(eye, aim, lead);
  if (off > MAGNET.gate) return { ...aim };
  const a = anglesTo(eye, lead);
  const k = clamp(MAGNET.pull * dt, 0, 1);
  return { yaw: wrapAngle(aim.yaw + wrapAngle(a.yaw - aim.yaw) * k), pitch: aim.pitch + (a.pitch - aim.pitch) * k };
}

/** 북쪽(-z)을 0으로 시계 방향으로 잰 방위각(도) */
export const compass = (from: Vec3, to: Vec3): number => Math.round((Math.atan2(to.x - from.x, from.z - to.z) * 180) / Math.PI + 360) % 360;
const ROSE = ['북', '북동', '동', '남동', '남', '남서', '서', '북서'] as const;
export const compassText = (deg: number): string => `${ROSE[Math.round(deg / 45) % 8]} ${String(deg).padStart(3, '0')}°`;
/** 1km를 넘으면 소수 첫째 자리까지의 km */
export const farText = (m: number): string => (m >= 1000 ? `${(m / 1000).toFixed(1)}km` : `${Math.round(m)}m`);
export const rangeText = (l: Pick<AaLead, 'inRange' | 'dist'>): string => (l.inRange ? '교전 가능' : `사거리 밖 ${farText(l.dist)}`);

export interface FarContact {
  id: number;
  kind: PlaneName;
  dist: number;
  bearing: number;
  alt: number;
  hp: number;
}
/** 하늘에 있는 기체마다의 종류·거리·방위·고도·남은 내구도. 가까운 차례다. */
export const contactsOf = (eye: Vec3, planes: readonly AaTarget[], hp: (t: AaTarget) => number): FarContact[] =>
  planes.map((t) => ({ id: t.id, kind: planeName(t.id), dist: gap(eye, t), bearing: compass(eye, t), alt: t.y, hp: hp(t) })).sort((a, b) => a.dist - b.dist);
/** 편대가 처음 무전 거리에 들어왔는지. 한 번 지나갈 때 한 번만 울린다. */
export class FarCall {
  private rang = false;
  step(near: number | null): boolean {
    if (near === null) this.rang = false;
    if (near === null || this.rang || near > FAR_CALL) return false;
    return (this.rang = true);
  }
}
export const farCall = (dist: number): string => `수송기 편대, ${farText(dist)} — 방공포 준비`;

/** 예광탄 하나를 화면에 그리는 치수: 거리가 멀어져도 화면에서 굵기가 남게 키운다 */
export const TRACE_FAR: Readonly<Record<AaKind, { color: number; halo: number; core: number; glow: number; length: number }>> = {
  twin20: { color: 0xfff2b0, halo: 0xff5a10, core: 0.1, glow: 0.42, length: 30 },
  flak88: { color: 0xffffff, halo: 0xff3c08, core: 0.2, glow: 0.9, length: 46 },
  quad: { color: 0xd8ffc0, halo: 0x10c832, core: 0.09, glow: 0.36, length: 24 },
};
/** 1km에서도 이만큼(거리의 비율)은 굵다. 390px 화면에서 심이 세 점쯤 된다. */
export const TRACE_WIDE = 0.007;
export const traceWidth = (base: number, dist: number): number => Math.max(base, dist * TRACE_WIDE * (base / 0.1) ** 0.5);
/** 공중 파열 구름의 크기: 멀리서 터져도 구름으로 읽힌다 */
export const burstSize = (dist: number): number => clamp(1.6 + dist / 260, 1.6, 6);
export const farRange = (k: AaKind): number => rangeOf(FAR_SPECS[k]);
