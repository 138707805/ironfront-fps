import { SHORE, WADE, WALL } from './landmap';
import type { Rng, Vec3 } from './math';

/** 방벽 윗면(갓돌 위)의 높이와 가운데 */
const TOP = WALL.h + 0.35;
const MID = -4;
/** 방벽 위 모래주머니에 틀어박힌 기관총 진지와, 그 사이의 소총수. 토치카(P1·P2)와는 따로다. */
export const NESTS = [-13.8, 14.4, 30.5].map((z): Vec3 => ({ x: MID, y: TOP, z }));
export const RIFLES = [-29.5, -24.8, -8.2, 8.6, 25.6].map((z): Vec3 => ({ x: MID, y: TOP, z }));

export const RESIST = {
  /** 맞거나 곁에서 터지면 쓰러져 있는 시간(초). 그 뒤 다른 병사가 자리를 메운다. */
  down: [9, 13],
  nest: { rounds: [8, 14], rate: 0.1, rest: [1.4, 3.2] },
  rifle: { rounds: [1, 2], rate: 0.45, rest: [1.4, 3.4] },
  /** 탄착이 노린 사람에게서 비켜 가는 거리(m) */
  miss: [1.8, 4.6],
  shell: [2.6, 5],
  /** 포탄이 플레이어와 두는 거리 */
  clear: 14,
  /** 총알이 스치면 쓰러지는 거리, 폭발에 쓰러지는 거리 */
  graze: 0.6,
  blast: 4.5,
} as const;

export interface Post {
  readonly kind: 'nest' | 'rifle';
  readonly at: Vec3;
  yaw: number;
  pitch: number;
  /** 0보다 크면 비어 있는 자리 */
  downT: number;
  wait: number;
  left: number;
  aim: Vec3;
}
export type ResistEvent = { t: 'fire'; post: Post; to: Vec3 } | { t: 'shell'; x: number; z: number };

const chest = (p: Post): Vec3 => ({ x: p.at.x, y: p.at.y + 0.85, z: p.at.z });

/**
 * 토치카가 모두 멎어도 첫 단계를 점령하기 전까지 이어지는 저항: 방벽 위 기관총과 소총수, 바다와 배를 때리는 포격.
 * shortcut: 보이고 들릴 뿐 아무도 다치지 않는다, 해변의 난이도를 다시 맞출 때 Sim의 병사로 옮긴다
 */
export class Resistance {
  readonly posts: Post[];
  /** 지금까지 떨어진 포탄 */
  shells = 0;
  active = true;
  private shellT: number;

  constructor(private readonly rng: Rng) {
    const post = (kind: Post['kind']) => (at: Vec3): Post => ({ kind, at, yaw: Math.PI / 2, pitch: -0.1, downT: 0, wait: this.span([0.2, 2]), left: 0, aim: { x: -40, y: 0, z: at.z } });
    this.posts = [...NESTS.map(post('nest')), ...RIFLES.map(post('rifle'))];
    this.shellT = this.span([0.8, 1.6]);
  }

  private span([a, b]: readonly [number, number]): number {
    return a + this.rng() * (b - a);
  }

  /** foes: 쏠 만한 아군들의 자리. me: 포탄이 피해 떨어질 플레이어. */
  step(dt: number, foes: readonly Vec3[], me: Vec3): ResistEvent[] {
    const out: ResistEvent[] = [];
    if (!this.active) return out;
    for (const p of this.posts) {
      if (p.downT > 0) {
        p.downT = Math.max(0, p.downT - dt);
        continue;
      }
      if ((p.wait -= dt) > 0) continue;
      const how = RESIST[p.kind];
      if (!p.left) {
        p.left = Math.round(this.span(how.rounds));
        // 쏠 사람이 없으면 물가를 훑는다
        p.aim = foes.length ? foes[Math.floor(this.rng() * foes.length)]! : { x: -44 + this.rng() * 20, y: 0, z: p.at.z + (this.rng() - 0.5) * 24 };
      }
      const turn = this.rng() * Math.PI * 2;
      const r = this.span(RESIST.miss);
      // 방벽 앞 모래밭이나 물에만 박힌다
      const to = { x: Math.min(WALL.x0 - 2, Math.max(WADE, p.aim.x + Math.cos(turn) * r)), y: 0, z: p.aim.z + Math.sin(turn) * r };
      p.yaw = Math.atan2(p.at.x - to.x, p.at.z - to.z);
      p.pitch = -Math.atan2(p.at.y + 1.2, Math.hypot(p.at.x - to.x, p.at.z - to.z));
      p.wait = --p.left ? how.rate : this.span(how.rest);
      out.push({ t: 'fire', post: p, to });
    }
    if ((this.shellT -= dt) <= 0) {
      this.shellT = this.span(RESIST.shell);
      // 셋에 둘은 바다와 배 둘레, 나머지는 물가의 모래밭
      const x = this.rng() < 0.67 ? WADE - 16 + this.rng() * (SHORE - WADE + 16) : SHORE + this.rng() * 18;
      const z = (this.rng() * 2 - 1) * 46;
      const near = Math.hypot(x - me.x, z - me.z);
      // 너무 가까우면 바다 쪽으로 물려서 떨어뜨린다. 거르면 포성이 끊긴다.
      const at = near < RESIST.clear ? { x: me.x - RESIST.clear - 4, z } : { x, z };
      this.shells++;
      out.push({ t: 'shell', ...at });
    }
    return out;
  }

  private drop(p: Post): Post {
    p.downT = this.span(RESIST.down);
    p.left = 0;
    p.wait = this.span([0.3, 1.2]);
    return p;
  }
  /** 총알이 지나간 선분에 걸린 자리. 그 자리는 한동안 조용해진다. */
  struck(from: Vec3, to: Vec3): Post | null {
    if (!this.active) return null;
    const d = { x: to.x - from.x, y: to.y - from.y, z: to.z - from.z };
    const len2 = d.x ** 2 + d.y ** 2 + d.z ** 2 || 1;
    for (const p of this.posts) {
      if (p.downT > 0) continue;
      const c = chest(p);
      const k = Math.min(1, Math.max(0, ((c.x - from.x) * d.x + (c.y - from.y) * d.y + (c.z - from.z) * d.z) / len2));
      if (Math.hypot(from.x + d.x * k - c.x, from.y + d.y * k - c.y, from.z + d.z * k - c.z) < RESIST.graze) return this.drop(p);
    }
    return null;
  }
  blast(at: Vec3): Post[] {
    if (!this.active) return [];
    return this.posts.filter((p) => !(p.downT > 0) && Math.hypot(at.x - p.at.x, at.y - p.at.y, at.z - p.at.z) < RESIST.blast).map((p) => this.drop(p));
  }
  /** 교두보를 점령했다: 남은 저항이 물러난다 */
  stop(): void {
    this.active = false;
  }

  private count(kind: Post['kind']): number {
    return this.active ? this.posts.filter((p) => p.kind === kind && !(p.downT > 0)).length : 0;
  }
  state(pillboxesAlive: number): { active: boolean; mgnests: number; infantry: number; shells: number; pillboxesAlive: number } {
    return { active: this.active, mgnests: this.count('nest'), infantry: this.count('rifle'), shells: this.shells, pillboxesAlive };
  }
}
