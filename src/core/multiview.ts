import { AA, AntiAir } from './aa';
import { clamp, lerp, smooth, type Rng } from './math';
import { CRAFTS, type Shot } from './landing';
import { NAVAL, type Naval, type Wreck } from './naval';
import { hurtPillbox } from './pillbox';
import type { Sim } from './sim';

export type MultiviewPhase = 'idle' | 'naval' | 'transition' | 'assault' | 'aa-prompt' | 'aa-intro' | 'aa' | 'debrief' | 'failed';
/** 여기서 갈 수 있는 다음 단계. 어디서든 idle로 나갈 수 있다. */
const NEXT: Record<MultiviewPhase, readonly MultiviewPhase[]> = {
  idle: ['naval'],
  naval: ['transition'],
  transition: ['assault'],
  assault: ['aa-prompt', 'failed'],
  'aa-prompt': ['aa-intro'],
  'aa-intro': ['aa'],
  aa: ['debrief', 'failed'],
  failed: ['assault', 'aa'],
  debrief: ['naval'],
};
/** 단계마다의 시점 번호. 0이면 전투 밖이다. */
export const VIEW_NO: Record<MultiviewPhase, 0 | 1 | 2 | 3> = {
  idle: 0, naval: 1, transition: 1, assault: 2, 'aa-prompt': 2, 'aa-intro': 3, aa: 3, debrief: 3, failed: 3,
};

/* ---------- 전환 컷신 ---------- */
export type CutPhase = 'transition' | 'aa-intro';
interface Cut {
  sec: number;
  from: Shot;
  to: Shot;
}
const seat = { x: AA.post.x, y: AA.post.y + AA.seat, z: AA.post.z };
export const CUTS: Record<CutPhase, readonly Cut[]> = {
  // 조준경에서 빠져나와 구축함을 돌아본 뒤, 상륙정을 뒤쫓아 조타실 위로 내려앉는다. 마지막 구도는 상륙 오프닝의 첫 구도다.
  transition: [
    { sec: 2.2, from: { x: -139, y: 7, z: 43, lx: -190, ly: 8, lz: 0 }, to: { x: -128, y: 5, z: 36, lx: -186, ly: 7, lz: 2 } },
    { sec: 2.8, from: { x: -142, y: 13, z: 17, lx: -96, ly: 1.5, lz: 0 }, to: { x: CRAFTS[0].x - 22.5, y: 6.2, z: 4.4, lx: CRAFTS[0].x + 1, ly: 0.6, lz: 0 } },
  ],
  // 돌파구 쪽에서 진지를 내려다보다가 좌석에 앉아 바다 위 하늘을 본다
  'aa-intro': [
    { sec: 1.9, from: { x: 1, y: 8.5, z: 8, lx: AA.post.x, ly: 1.4, lz: 0 }, to: { ...seat, lx: seat.x - Math.sin(AA.facing) * 30, ly: seat.y + 11, lz: seat.z - Math.cos(AA.facing) * 30 } },
  ],
};
export const cutSec = (p: CutPhase): number => CUTS[p].reduce((n, c) => n + c.sec, 0);
/** 컷신의 그 순간 구도와, 몇 번째 컷인지 */
export function cutView(p: CutPhase, time: number): Shot & { cut: number } {
  let t = clamp(time, 0, cutSec(p));
  let i = 0;
  while (i < CUTS[p].length - 1 && t >= CUTS[p][i]!.sec) t -= CUTS[p][i++]!.sec;
  const { sec, from, to } = CUTS[p][i]!;
  const k = smooth(0, sec, t);
  const at = (q: keyof Shot): number => lerp(from[q], to[q], k);
  return { x: at('x'), y: at('y'), z: at('z'), lx: at('lx'), ly: at('ly'), lz: at('lz'), cut: i };
}
/** 상륙정이 해변에서 떨어진 거리. 함포 사격 동안에는 바다에서 기다리다가, 컷신에서 상륙 오프닝의 출발선까지 들어온다. */
export const STANDBY = 70;
export const START_LINE = 13;
export const craftAway = (p: MultiviewPhase, elapsed: number): number =>
  p === 'transition' ? lerp(STANDBY, START_LINE, smooth(0, cutSec('transition'), elapsed)) : STANDBY;

/* ---------- 기록 ---------- */
export interface Stats {
  naval: { fired: number; hits: number; destroyed: number };
  assault: { points: number; kills: number; deaths: number };
  aa: { kills: number; total: number; accuracy: number; streak: number; score: number };
  sec: number;
  score: number;
  /** 이번에 최고 기록을 갈아 치웠는지 */
  best: boolean;
}
/** 총점: 토치카와 함포 명중률, 거점과 처치, 대공포 점수, 15분 안에 끝낸 만큼의 시간 */
export function totalScore({ naval, assault, aa, sec }: Omit<Stats, 'score' | 'best'>): number {
  const aim = naval.fired ? naval.hits / naval.fired : 0;
  return Math.round(
    naval.destroyed * 300 + aim * 600 + assault.points * 400 + assault.kills * 50 - Math.min(assault.deaths, 8) * 40
    + aa.score + aa.accuracy * 1000 + Math.max(0, 900 - sec),
  );
}

export interface Tally {
  /** 지금까지 닿은 시점 0..3 */
  reached: number;
  clears: number;
  best: number;
  /** 가장 빨리 끝낸 시간(초). 끝낸 적이 없으면 null. */
  sec: number | null;
}
export const freshTally = (): Tally => ({ reached: 0, clears: 0, best: 0, sec: null });
/** 저장된 글을 읽는다. 망가진 값은 칸마다 기본값으로 되돌린다. */
export function readTally(raw: string | null): Tally {
  let v: Partial<Record<keyof Tally, unknown>> | null;
  try {
    v = JSON.parse(raw ?? 'null');
  } catch {
    return freshTally();
  }
  const n = (x: unknown, max: number): number => (typeof x === 'number' && Number.isFinite(x) && x >= 0 ? Math.min(max, Math.floor(x)) : 0);
  return { reached: n(v?.reached, 3), clears: n(v?.clears, 1e6), best: n(v?.best, 1e9), sec: n(v?.sec, 1e6) || null };
}

/* ---------- 보병 전장에 남기는 것 ---------- */
/** 함포가 부순 토치카를 처음부터 꺼진 채로 둔다. 보병이 부순 것이 아니라 사건은 남기지 않는다. */
export function wreck(sim: Sim, wrecks: readonly Wreck[]): void {
  for (const b of sim.pillboxes) if (wrecks.some((w) => w.destroyed && w.id === b.def.id)) hurtPillbox(b, b.hp);
}
/** 토치카가 살아 있어야 말이 되는 1막 장면들. 여기서는 이미 나온 것으로 친다. */
export const MUTED = ['a1-start', 'a1-water', 'a1-pinned', 'a1-bunker', 'a1-flank', 'a1-end'] as const;

/* ---------- 상태 기계 ---------- */
export class Multiview {
  phase: MultiviewPhase = 'idle';
  /** 이 단계에 들어온 뒤, 그리고 시점 1을 시작한 뒤 지난 시간 */
  elapsed = 0;
  time = 0;
  naval: Naval | null = null;
  aa: AntiAir | null = null;
  assault = { points: 0, kills: 0, deaths: 0 };
  /** 실패한 자리. 다시 하면 여기서 이어진다. */
  failedAt: 'assault' | 'aa' = 'aa';
  stats: Stats | null = null;

  get active(): boolean {
    return this.phase !== 'idle';
  }
  get cut(): CutPhase | null {
    return this.phase === 'transition' || this.phase === 'aa-intro' ? this.phase : null;
  }
  /** 병사가 아니라 함포·대공포·컷신의 눈으로 보는 단계. 이 동안 보병 전장은 멈춰 있다. */
  get manned(): boolean {
    return this.phase === 'naval' || this.phase === 'aa' || this.phase === 'debrief' || !!this.cut || (this.phase === 'failed' && this.failedAt === 'aa');
  }
  get view(): 0 | 1 | 2 | 3 {
    return this.phase === 'failed' && this.failedAt === 'assault' ? 2 : VIEW_NO[this.phase];
  }
  /** 순서에 맞는 단계로만 넘어간다. 통로가 열리기 전에는 함포를 떠날 수 없다. */
  go(to: MultiviewPhase): boolean {
    if (!NEXT[this.phase].includes(to)) return false;
    if (to === 'transition' && !this.naval?.corridorOpen) return false;
    if (this.phase === 'failed' && to !== this.failedAt) return false;
    if (to === 'failed') this.failedAt = this.phase as 'assault' | 'aa';
    if (to === 'naval') this.reset();
    this.enter(to);
    return true;
  }
  /** 순서를 건너뛰어 바로 들어간다 (자동 검증용) */
  enter(to: MultiviewPhase): void {
    this.phase = to;
    this.elapsed = 0;
  }
  reset(): void {
    this.phase = 'idle';
    this.elapsed = this.time = 0;
    this.naval = this.aa = this.stats = null;
    this.assault = { points: 0, kills: 0, deaths: 0 };
  }
  man(tickets: number, rng: Rng): AntiAir {
    return (this.aa = new AntiAir(tickets, rng));
  }
  /** 이번 걸음에 컷신이 끝났으면 true */
  step(dt: number): boolean {
    if (!this.active || this.phase === 'debrief' || this.phase === 'failed') return false;
    this.elapsed += dt;
    this.time += dt;
    return !!this.cut && this.elapsed >= cutSec(this.cut);
  }
  /** 세 시점의 기록을 모으고 최고 기록을 고친다 */
  settle(r: Tally): Stats {
    const { naval: n, aa, assault } = this;
    const s = {
      naval: { fired: n?.fired ?? 0, hits: n?.hits ?? 0, destroyed: n ? n.targets.length - n.left : 0 },
      assault: { ...assault },
      aa: { kills: aa?.kills ?? 0, total: aa?.total ?? 0, accuracy: aa?.accuracy ?? 0, streak: aa?.bestStreak ?? 0, score: aa?.score ?? 0 },
      sec: this.time,
    };
    const score = totalScore(s);
    const best = score > r.best;
    r.clears++;
    r.best = Math.max(r.best, score);
    r.sec = Math.min(r.sec ?? Infinity, Math.max(1, Math.floor(this.time)));
    return (this.stats = { ...s, score, best });
  }
}

/** 방위(도): 북 0, 동 90 */
export const heading = (yaw: number): number => Math.round((((-yaw * 180) / Math.PI) % 360) + 360) % 360;
/** 첫 조준은 가운데 토치카 사이의 해안선이다 */
export const FIRST_LOOK = { yaw: -Math.PI / 2, pitch: Math.atan2(1.5 - NAVAL.eye.y, 184) } as const;
