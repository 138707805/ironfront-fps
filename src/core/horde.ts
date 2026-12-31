import { ARMADA, driftAt, type Drift, type DriftPose, FIELD, landingOf, type SkyPose } from './armada';
import { DROP, WINGS } from './drop';
import { mulberry32, type Vec3 } from './math';

/**
 * 하늘을 끝없이 메우는 편대. core/armada의 서른여섯 대 둘레로 지평선까지 앞뒤 좌우와 머리 위를 채운다.
 * 화면에만 쓰고 자체 시드로 정해져 게임의 난수를 건드리지 않는다.
 */
export const HORDE = {
  /** 셋씩 짝지은 쐐기의 수 */
  vics: 60,
  /** 앞뒤로 되풀이되는 폭의 절반과 옆으로 퍼진 폭의 절반(m) */
  span: 1500,
  wide: 1250,
  /** 다른 기체와 띄우는 거리 */
  room: 64,
  /** 낙하산 줄: 수, 한 줄에 매달린 수, 하늘에 떠 있는 높이 */
  chutes: 320,
  stick: 10,
} as const;
export interface Mote extends Vec3 {
  phase: number;
}
const rel = (x: number): number => ((((x + HORDE.span) % (HORDE.span * 2)) + HORDE.span * 2) % (HORDE.span * 2)) - HORDE.span;

export const SWARM: readonly Mote[] = (() => {
  const rng = mulberry32(1907);
  const old: readonly Vec3[] = [{ x: 0, y: 0, z: 0 }, ...WINGS, ...ARMADA];
  const lead: Vec3[] = [];
  while (lead.length < HORDE.vics) {
    const n = lead.length;
    // 넷 가운데 하나는 머리 위를 지난다
    const over = n % 4 === 0;
    const p = { x: (rng() * 2 - 1) * HORDE.span, y: over ? 70 + rng() * 120 : -70 + rng() * 190, z: (rng() * 2 - 1) * (over ? 320 : HORDE.wide) };
    const clear = (o: Vec3, m: number): boolean => Math.hypot(rel(o.x - p.x), o.y - p.y, o.z - p.z) > m;
    if (old.every((o) => clear(o, HORDE.room + 44)) && lead.every((o) => clear(o, HORDE.room + 66))) lead.push(p);
  }
  return lead.flatMap(({ x, y, z }) => [0, -1, 1].map((s) => ({ x: x - Math.abs(s) * 30 + (rng() - 0.5) * 6, y: y + Math.abs(s) * 4 + (rng() - 0.5) * 5, z: z + s * 31 + (rng() - 0.5) * 6, phase: rng() * 6.28 })));
})();
/** me: 지금 보고 있는 x. 앞으로 지나간 쐐기는 뒤에서 다시 온다. */
export function swarmAt(s: Mote, planeX: number, me: number, time: number): SkyPose {
  return { x: me + rel(planeX + s.x - me), y: DROP.alt + s.y + Math.sin(time * 0.45 + s.phase) * 0.9, z: DROP.plane.z + s.z, bank: Math.sin(time * 0.4 + s.phase) * 0.025 };
}

/** 비행로를 따라 한 줄씩 늘어진 낙하산 무리. 싸움터에는 내려앉지 않는다. */
export const STICKS: readonly Drift[] = (() => {
  const rng = mulberry32(4207);
  const out: Drift[] = [];
  while (out.length < HORDE.chutes) {
    const a = rng() * Math.PI * 2;
    const far = 180 + rng() ** 1.2 * 1150;
    const [x, z, top] = [Math.cos(a) * far * 1.15, Math.sin(a) * far, FIELD.top[0] + rng() * (FIELD.top[1] - FIELD.top[0])];
    const phase = rng() * 60;
    const stick = Array.from({ length: HORDE.stick }, (_, i): Drift => ({ x: x - i * 15 + rng() * 5, z: z + (rng() - 0.5) * 9, top: top - i * 0.4, phase: phase - i * 1.1 + 60, yaw: rng() * 6.28 }));
    if (stick.every((d) => [d, landingOf(d)].every((p) => Math.abs(p.x) >= FIELD.clear.x || Math.abs(p.z) >= FIELD.clear.z))) out.push(...stick);
  }
  return out;
})();
export const stickAt = (d: Drift, time: number): DriftPose => driftAt(d, time);
