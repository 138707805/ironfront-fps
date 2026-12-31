import { BOMBER, crosses, MATES, type Bomber, type Raider } from './bomber';
import { angleOf, anglesTo, flyRound, gap, leadOf, sub, type Round } from './flight';
import { clamp, dirFromAngles, wrapAngle, type Rng, type Vec3 } from './math';

const DEG = Math.PI / 180;
/** 함께 나는 폭격기의 사수들. 나보다 느슨하게 쏘아, 맡겨 두기만 해서는 편대를 지키지 못한다. */
export const WING = {
  range: 380,
  slew: 1.9,
  rate: 8,
  speed: 300,
  life: 1.4,
  spread: 0.06,
  damage: 2,
  /** 끊어 쏘는 길이와 쉬는 시간(초) */
  burst: [0.7, 1.3],
  rest: [1.3, 2.8],
  /** 총열이 이만큼 안으로 들어와야 쏜다 */
  lined: 0.07,
} as const;
/** 총좌: 기체에서 본 축, 바라보는 쪽(yaw), 좌우와 상하의 한계, 축에서 총구까지 */
export interface Post {
  name: string;
  at: Vec3;
  face: number;
  side: number;
  pitch: readonly [number, number];
  barrel: number;
}
export const POSTS: readonly Post[] = [
  { name: '상부', at: { x: 0, y: 2.3, z: 3.4 }, face: 0, side: Math.PI, pitch: [-4 * DEG, 85 * DEG], barrel: 1.9 },
  { name: '꼬리', at: { x: 0, y: 0.44, z: 14.4 }, face: Math.PI, side: 62 * DEG, pitch: [-42 * DEG, 48 * DEG], barrel: 1.9 },
  { name: '왼쪽', at: { x: -1.35, y: 0.35, z: 5.3 }, face: Math.PI / 2, side: 52 * DEG, pitch: [-46 * DEG, 44 * DEG], barrel: 1.7 },
  { name: '오른쪽', at: { x: 1.35, y: 0.35, z: 5.3 }, face: -Math.PI / 2, side: 52 * DEG, pitch: [-46 * DEG, 44 * DEG], barrel: 1.7 },
];
export interface Gunner {
  mate: number;
  post: number;
  yaw: number;
  pitch: number;
  /** 겨누는 적기의 번호 */
  target: number | null;
  firing: boolean;
  shots: number;
  hits: number;
}
export interface WingRound extends Round {
  mate: number;
}
export type WingEvent = { t: 'wingshot'; mate: number; post: number; from: Vec3 } | { t: 'winghit'; mate: number; at: Vec3 };

export class WingGunners {
  readonly crew: Gunner[] = MATES.flatMap((_, mate) => POSTS.map((p, post) => ({ mate, post, yaw: p.face, pitch: 0.1, target: null, firing: false, shots: 0, hits: 0 })));
  readonly rounds: WingRound[] = [];
  /** 기체마다 떨어뜨린 적기 */
  readonly kills = MATES.map(() => 0);
  events: WingEvent[] = [];
  /** 동료가 지금 떠 있는 자리. 화면이 오르내림을 더하면 그 자리에서 쏜다. */
  place: (id: number) => Vec3 = (id) => MATES[id]!;
  private readonly wait: number[];
  private readonly left: number[];

  constructor(private readonly rng: Rng) {
    this.wait = this.crew.map(() => rng() * WING.rest[1]);
    this.left = this.crew.map(() => 0);
  }
  get total(): number {
    return this.kills.reduce((n, k) => n + k, 0);
  }
  get shots(): number {
    return this.crew.reduce((n, g) => n + g.shots, 0);
  }
  get hits(): number {
    return this.crew.reduce((n, g) => n + g.hits, 0);
  }
  /** 총좌의 축 */
  pivot(g: Gunner): Vec3 {
    const [m, { at }] = [this.place(g.mate), POSTS[g.post]!];
    return { x: m.x + at.x, y: m.y + at.y, z: m.z + at.z };
  }
  muzzle(g: Gunner): Vec3 {
    const [p, d, { barrel }] = [this.pivot(g), dirFromAngles(g.yaw, g.pitch), POSTS[g.post]!];
    return { x: p.x + d.x * barrel, y: p.y + d.y * barrel, z: p.z + d.z * barrel };
  }
  private reaches(g: Gunner, a: { yaw: number; pitch: number }): boolean {
    const p = POSTS[g.post]!;
    return Math.abs(wrapAngle(a.yaw - p.face)) <= p.side && a.pitch >= p.pitch[0] && a.pitch <= p.pitch[1];
  }
  /** 사선에 아군기가 들면 참는다. 0은 내가 탄 기체다. */
  private clear(g: Gunner, from: Vec3, to: Vec3, b: Bomber): boolean {
    return !crosses(from, to, { x: 0, y: 0, z: 0 }) && !MATES.some((_, id) => id !== g.mate && !b.gone.has(id) && crosses(from, to, this.place(id)));
  }
  private pick(g: Gunner, b: Bomber): Raider | null {
    const at = this.pivot(g);
    const score = (p: Raider): number => gap(p, at) - (p.mark === g.mate + 1 ? 90 : 0) - (p.id === g.target ? 40 : 0);
    return b.alive.filter((p) => gap(p, at) < WING.range && this.reaches(g, anglesTo(at, p))).sort((x, y) => score(x) - score(y))[0] ?? null;
  }

  step(dt: number, b: Bomber): void {
    this.crew.forEach((g, i) => this.man(g, i, dt, b));
    for (const s of [...this.rounds]) {
      const hit = flyRound(s, dt, b.alive, () => BOMBER.r);
      if (hit || s.left <= 0) this.rounds.splice(this.rounds.indexOf(s), 1);
      if (!hit) continue;
      const g = this.crew.find((c) => c.mate === s.mate && c.target === hit.id) ?? this.crew[s.mate * POSTS.length]!;
      g.hits++;
      this.events.push({ t: 'winghit', mate: s.mate, at: { x: s.x, y: s.y, z: s.z } });
      b.hurt(hit, WING.damage, s.mate);
      if (!hit.alive) this.kills[s.mate]!++;
    }
  }
  private man(g: Gunner, i: number, dt: number, b: Bomber): void {
    g.firing = false;
    const p = b.gone.has(g.mate) || b.over ? null : this.pick(g, b);
    g.target = p?.id ?? null;
    this.wait[i] = Math.max(0, this.wait[i]! - dt);
    if (!p) return;
    const at = this.pivot(g);
    const lead = leadOf(at, p, WING.speed) ?? { ...p, t: 0 };
    const to = anglesTo(at, lead);
    const max = WING.slew * dt;
    const { face, side, pitch } = POSTS[g.post]!;
    const turn = wrapAngle(g.yaw - face) + clamp(wrapAngle(to.yaw - g.yaw), -max, max);
    g.yaw = wrapAngle(face + (side < Math.PI ? clamp(turn, -side, side) : turn));
    g.pitch = clamp(g.pitch + clamp(to.pitch - g.pitch, -max, max), ...pitch);
    if (this.left[i]! <= 0) {
      if (this.wait[i]! > 0) return;
      this.left[i] = WING.burst[0] + this.rng() * (WING.burst[1] - WING.burst[0]);
    }
    if ((this.left[i]! -= dt) <= 0) {
      this.wait[i] = WING.rest[0] + this.rng() * (WING.rest[1] - WING.rest[0]);
      return;
    }
    const d = dirFromAngles(g.yaw, g.pitch);
    if (angleOf(d, sub(lead, at)) > WING.lined || !this.clear(g, this.muzzle(g), lead, b)) return;
    g.firing = true;
    // 다음 한 발까지는 남은 연사 시간의 눈금이 센다
    if (Math.floor(this.left[i]! * WING.rate) === Math.floor((this.left[i]! + dt) * WING.rate)) return;
    const from = this.muzzle(g);
    const jitter = (): number => (this.rng() * 2 - 1) * WING.spread;
    const v = dirFromAngles(g.yaw + jitter(), g.pitch + jitter());
    this.rounds.push({ ...from, vx: v.x * WING.speed, vy: v.y * WING.speed, vz: v.z * WING.speed, left: WING.life, mate: g.mate });
    g.shots++;
    this.events.push({ t: 'wingshot', mate: g.mate, post: g.post, from });
  }
}
