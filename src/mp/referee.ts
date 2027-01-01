import { clamp, lerp, type Vec3 } from '../core/math';
import { groundUnder, PHYS } from '../core/physics';
import { blocked, type Solid } from '../core/solids';
import { damageAt } from '../core/weapons';
import { MAX_PACE, type Gun } from './loadout';
import { buried } from './maps2';
/** 심판은 전장의 입체만 본다 */
type Ground = { solids: readonly Solid[] };

/**
 * 서버의 심판: 옮겨 간 자리와 맞혔다는 말을 믿을 수 있는지 본다.
 * 통신이 밀리고 몰려 오는 것은 봐주되, 봐준 만큼을 셈해 두어 오래 속일 수는 없게 한다.
 */
export const REF = {
  /** 몰려 온 메시지를 봐주는 시간(ms) */
  slackMs: 200,
  /** 가장 빠른 질주에 얹는 여유 */
  haste: 1.12,
  /** 소식이 없던 동안 모아 둘 수 있는 걸음(초) */
  saveSec: 1.5,
  /** 점프로 오르는 높이와 그 여유, 뛰어서 디딜 수 있는 높이 */
  jump: PHYS.jumpSpeed ** 2 / (2 * PHYS.gravity) + 0.15,
  climb: PHYS.jumpSpeed ** 2 / (2 * PHYS.gravity) + PHYS.step + 0.15,
  /** 가장 높은 곳에서 뛰어내려도 이 안에 땅에 닿는다(ms) */
  airMs: 1800,
  /** 상대가 있던 자리를 되짚어 보는 시간(ms). 보간과 왕복 시간을 합친 만큼이다. */
  backMs: 700,
  /** 겨눈 선이 몸 가운데에서 벗어나도 되는 거리(m) */
  miss: 1.4,
} as const;
/** 한 걸음에 쓸 수 있는 거리(m/s) */
export const REACH = PHYS.sprint * MAX_PACE * REF.haste;

/** 언제 어디에 어떤 키로 있었는지 */
export type Past = [at: number, x: number, y: number, z: number, height: number];
/** 한 사람의 이동 기록 */
export interface Track {
  at: number;
  /** 남은 걸음(m) */
  budget: number;
  /** 마지막으로 디딘 높이와 발이 뜬 때(0이면 디디고 있다) */
  base: number;
  airAt: number;
  trail: Past[];
}
export const freshTrack = (now: number): Track => ({ at: now, budget: REACH * REF.saveSec, base: 0, airAt: 0, trail: [] });

/** from에서 to로 옮겨 갈 수 있는지. 되면 기록을 고치고 true. */
export function checkMove(map: Ground, k: Track, from: Vec3, to: Vec3, now: number): boolean {
  k.budget = Math.min(REACH * REF.saveSec, k.budget + (Math.max(0, now - k.at) / 1000) * REACH);
  k.at = now;
  const far = Math.hypot(to.x - from.x, to.z - from.z);
  if (far > k.budget + 0.05 || buried(map.solids, to.x, to.y, to.z)) return false;
  const ground = groundUnder(to.x, to.z, to.y + PHYS.step, map.solids);
  if (to.y <= ground + 0.12) {
    if (ground > k.base + REF.climb) return false;
    k.base = ground;
    k.airAt = 0;
  } else {
    if (to.y > Math.max(k.base, ground) + REF.jump) return false;
    k.airAt ||= now;
    if (now - k.airAt > REF.airMs) return false;
  }
  k.budget -= far;
  return true;
}
/** 자리를 적어 둔다. 오래된 것은 버리되 마지막 하나는 남긴다. */
export function remember(k: Track, p: Vec3, height: number, now: number): void {
  k.trail.push([now, p.x, p.y, p.z, height]);
  while (k.trail.length > 1 && now - k.trail[0]![0] > REF.backMs) k.trail.shift();
}
/**
 * eye에서 d쪽으로 쏘아 상대가 요즈음 있던 자리를 맞힐 수 있는지. 되면 거리, 아니면 null.
 * 머리나 몸 가운데 가운데 하나만 보여도 된다. shortcut: 머리와 몸은 쏜 쪽의 말을 믿는다, 순위전을 만들면 서버가 광선을 다시 쏜다.
 */
export function checkAim(map: Ground, eye: Vec3, d: Vec3, g: Gun, trail: readonly Past[], now: number): number | null {
  let best: number | null = null;
  trail.forEach(([at, x, y, z, h], i) => {
    if (now - at > REF.backMs && i < trail.length - 1) return;
    const [rx, ry, rz] = [x - eye.x, y + h / 2 - eye.y, z - eye.z];
    const dist = Math.hypot(rx, ry, rz);
    const along = rx * d.x + ry * d.y + rz * d.z;
    const off = Math.sqrt(Math.max(0, dist * dist - along * along));
    if (dist > g.range + 2 || (along < 0 && dist > 1) || off > REF.miss + dist * Math.tan(((g.spreadHip + 4) * Math.PI) / 180)) return;
    const seen = [0.5, 0.9].some((k) => !blocked(eye, { x, y: lerp(y, y + h, k), z }, map.solids));
    if (seen && (best === null || dist < best)) best = dist;
  });
  return best;
}
/** 박힌 알에서 나온 피해. 한 번에 한 사람의 체력을 넘지 않는다. */
export const strikeDamage = (g: Gun, dist: number, head: number, body: number): number => clamp(Math.round(damageAt(g, dist, 'head') * head + damageAt(g, dist, 'body') * body), 1, 100);
