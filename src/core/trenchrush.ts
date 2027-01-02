import { clamp, yawTo, type Rng, type Vec3 } from './math';
import type { Solid } from './solids';
import { DEPTH, HMG_POSTS, lipAt, underRoof } from './trenchmap';

/**
 * 포격이 걷히면 들판을 건너오는 적 보병의 돌격. 철조망에서 한 번 묶이고, 흉벽에 붙으면 수류탄을 던진 뒤 참호로 뛰어내린다.
 * 참호 길을 도는 침투 보병(Sim의 병사)과 달리 들판만 달리므로 길찾기 없이 가볍게 수십 명을 다룬다.
 */
export const RUSH = {
  /** 포격 국면과 총공세에서 파도마다 오는 수 */
  barrage: [9, 11, 13], clear: [10, 12], escort: [5],
  /** 기관총이 불을 뿜고 있으면 파도마다 이만큼 더 몰아넣는다 */
  more: 5,
  /** 다음 파도까지의 시간(초). 이만큼만 남으면 앞당긴다. */
  gap: 11, early: 2,
  /** 나타나는 줄, 퍼지는 폭의 절반, 뛰는 빠르기 */
  from: -50, wide: 17, speed: 5,
  hp: 70, tall: 1.75, lying: 0.55, kneeling: 1.1, girth: 0.42,
  wire: { z: -31, half: 1.3, pace: 0.3 },
  /** 탄이 이만큼 스치면 이 확률로 엎드리고, 이만큼 뒤에 다시 뛴다 */
  duck: { near: 1.5, odds: 0.3, sec: 1.5 },
  /** 흉벽에 붙어 버티는 시간, 그동안 수류탄까지(초), 뛰어내리는 시간 */
  lodge: 5, nade: 2, leap: 0.5,
  /** 흉벽에 붙은 하나가 1초에, 뛰어내린 하나가 한꺼번에 깎는 참호선 */
  press: 0.14, breach: 1.35,
  /** 뛰면서 쏘는 총: 간격(초), 거리, 맞을 확률, 피해 */
  fire: { every: 0.6, range: 44, odds: 0.13, hit: 7 },
  /** 던진 수류탄: 나는 시간, 터지는 반경과 피해, 참호선 */
  frag: { sec: 1.2, blast: 3.8, hit: 40, line: 0.5, reach: 9 },
  /** 시신이 남는 시간과 수 */
  body: { sec: 16, max: 14 },
} as const;

export type FellBy = 'hmg' | 'rifle' | 'blast' | 'mate' | 'inside';
export interface Charger extends Vec3 {
  id: number;
  hp: number;
  yaw: number;
  mode: 'run' | 'down' | 'lodge' | 'leap' | 'dead';
  /** 이 몸짓을 한 시간 */
  t: number;
  /** 저마다의 빠르기 */
  pace: number;
  /** 흉벽 앞에 붙는 자리 */
  stop: number;
  lobbed: boolean;
  hurtAt: number;
  shotAt: number;
  diedAt: number;
}
export type RushEvent =
  | { t: 'rush'; no: number; of: number; n: number }
  | { t: 'fell'; at: Vec3; by: FellBy; left: number }
  | { t: 'leap'; at: Vec3 }
  | { t: 'lob'; from: Vec3; to: Vec3 }
  | { t: 'volley'; from: Vec3; who: number };

export class Rush {
  men: Charger[] = [];
  readonly events: RushEvent[] = [];
  /** 아직 나오지 않은 파도 */
  private waves: number[] = [];
  private of = 0;
  private no = 0;
  private waitT = 0;
  private fireT = 0;
  private serial = 0;
  readonly stats = { sent: 0, felled: 0, leaked: 0 };

  constructor(private readonly roll: Rng) {}

  get alive(): Charger[] {
    return this.men.filter((c) => c.hp > 0);
  }
  /** 파도가 남았거나 들판에 적이 있는 동안 */
  get on(): boolean {
    return this.waves.length > 0 || this.men.some((c) => c.hp > 0);
  }
  get wave(): { no: number; of: number } {
    return { no: this.no, of: this.of };
  }
  /** 이번 돌격에서 아직 쓰러뜨리지 못한 수 */
  get left(): number {
    return this.alive.length + this.waves.reduce((a, b) => a + b, 0);
  }
  begin(waves: readonly number[], delay = 0): void {
    this.waves = [...waves];
    [this.of, this.no, this.waitT] = [waves.length, 0, delay];
  }
  /** 들판을 비운다. 전과로 세지 않는다. */
  clear(): void {
    this.men = [];
    this.waves = [];
  }
  /** 가장 가까운 기관총 앞으로 몰려온다 */
  private send(n: number, x: number): void {
    const mid = HMG_POSTS.reduce((a, b) => (Math.abs(a.x - x) <= Math.abs(b.x - x) ? a : b)).x;
    for (let i = 0; i < n; i++) {
      let at = 0;
      // 덮개 위로 뛰어내리지 않게 하늘이 트인 자리를 고른다
      for (let k = 0; k < 8; k++) {
        at = clamp(mid + ((i + 0.5) / n - 0.5) * 2 * RUSH.wide + (this.roll() - 0.5) * 5 + k * 1.3, -62, 62);
        if (!underRoof(at, lipAt(at) + 0.9)) break;
      }
      this.men.push({
        id: this.serial++, x: at, y: DEPTH, z: RUSH.from - this.roll() * 5, hp: RUSH.hp, yaw: Math.PI, mode: 'run', t: 0, pace: 0.88 + this.roll() * 0.26,
        stop: lipAt(at) - 1.4, lobbed: false, hurtAt: -9, shotAt: -9, diedAt: 0,
      });
    }
    this.stats.sent += n;
    this.events.push({ t: 'rush', no: ++this.no, of: this.of, n });
  }

  /** me: 플레이어가 선 자리. manned: 기관총을 잡고 있는지. boxes: 들판에서 비켜 가야 할 전차와 차. 깎이는 참호선을 돌려준다. */
  step(dt: number, time: number, me: Vec3, boxes: readonly Solid[], manned = false): number {
    this.waitT -= dt;
    if (this.waves.length && (this.waitT <= 0 || (this.no > 0 && this.alive.length <= RUSH.early && this.waitT < RUSH.gap - 3))) {
      this.send(this.waves.shift()! + (manned ? RUSH.more : 0), me.x);
      this.waitT = RUSH.gap;
    }
    let worn = 0;
    for (const c of this.men) if (c.hp > 0) worn += this.move(c, dt, time, me, boxes);
    this.spread();
    this.shoot(dt, time, me);
    const dead = this.men.filter((c) => c.hp <= 0);
    const old = new Set(dead.filter((c, i) => time - c.diedAt > RUSH.body.sec || i < dead.length - RUSH.body.max));
    if (old.size) this.men = this.men.filter((c) => !old.has(c));
    return worn;
  }
  private move(c: Charger, dt: number, time: number, me: Vec3, boxes: readonly Solid[]): number {
    const { wire } = RUSH;
    c.t += dt;
    const turn = (mode: Charger['mode']): void => void ([c.mode, c.t] = [mode, 0]);
    if (c.mode === 'down') {
      if (c.t > RUSH.duck.sec) turn('run');
      return 0;
    }
    if (c.mode === 'run') {
      const v = RUSH.speed * c.pace * (Math.abs(c.z - wire.z) < wire.half ? wire.pace : 1);
      let side = Math.sin(time * 0.9 + c.id * 2.4) * 0.5;
      for (const b of boxes) {
        if (c.x < b.x0 - 0.9 || c.x > b.x1 + 0.9 || c.z < b.z0 - 3.5 || c.z > b.z1 + 0.5) continue;
        // 옆구리로 돌아 나간다
        side = (c.x < (b.x0 + b.x1) / 2 ? -1 : 1) * 4.2;
        if (c.z > b.z0 - 0.5) c.x = side < 0 ? Math.min(c.x, b.x0 - 0.5) : Math.max(c.x, b.x1 + 0.5);
      }
      c.x = clamp(c.x + side * dt, -64, 64);
      c.z += v * dt;
      c.yaw = yawTo(side, v);
      c.stop = lipAt(c.x) - 1.4;
      if (c.z >= c.stop) {
        c.z = c.stop;
        turn('lodge');
      }
      return 0;
    }
    if (c.mode === 'lodge') {
      c.yaw = yawTo(me.x - c.x, Math.max(0.5, me.z - c.z));
      if (!c.lobbed && c.t > RUSH.nade) {
        c.lobbed = true;
        const near = Math.hypot(me.x - c.x, me.z - c.z) < RUSH.frag.reach;
        this.events.push({ t: 'lob', from: { x: c.x, y: c.y + 1.3, z: c.z }, to: near ? { x: me.x + (this.roll() - 0.5) * 3, y: 0.1, z: me.z + (this.roll() - 0.5) * 2 } : { x: c.x + (this.roll() - 0.5) * 4, y: 0.1, z: lipAt(c.x) + 1.1 } });
      }
      if (c.t < RUSH.lodge) return RUSH.press * dt;
      if (underRoof(c.x, lipAt(c.x) + 0.9)) c.x += c.x > 0 ? 0.6 * dt * 10 : -0.6 * dt * 10;
      else turn('leap');
      return 0;
    }
    // 흉벽을 넘어 뛰어내리고, 안에서 백병전 끝에 쓰러진다
    const k = Math.min(1, c.t / RUSH.leap);
    c.z = c.stop + (2.3 * k);
    c.y = DEPTH + 0.5 * Math.sin(Math.PI * Math.min(1, k * 1.2)) * (1 - k) - DEPTH * k * k;
    if (k < 1) return 0;
    c.y = 0;
    this.stats.leaked++;
    this.events.push({ t: 'leap', at: { x: c.x, y: 0, z: c.z } });
    this.fell(c, 'inside', time);
    return RUSH.breach;
  }
  /** 서로 포개지지 않게 벌린다 */
  private spread(): void {
    const list = this.men.filter((c) => c.hp > 0 && c.mode !== 'leap');
    for (let i = 0; i < list.length; i++) for (let j = i + 1; j < list.length; j++) {
      const [a, b] = [list[i]!, list[j]!];
      const dx = b.x - a.x;
      if (Math.abs(dx) > 0.9 || Math.abs(a.z - b.z) > 0.9) continue;
      const push = ((0.9 - Math.abs(dx)) / 2) * (dx < 0 || (dx === 0 && a.id > b.id) ? -1 : 1);
      a.x -= push;
      b.x += push;
    }
  }
  private shoot(dt: number, time: number, me: Vec3): void {
    if ((this.fireT -= dt) > 0) return;
    const near = this.alive.filter((c) => c.mode !== 'leap' && Math.hypot(c.x - me.x, c.z - me.z) < RUSH.fire.range);
    if (!near.length) return;
    this.fireT = RUSH.fire.every * (0.7 + this.roll() * 0.6);
    const c = near[Math.floor(this.roll() * near.length)]!;
    c.shotAt = time;
    this.events.push({ t: 'volley', from: { x: c.x, y: c.y + Rush.height(c) - 0.35, z: c.z }, who: c.id });
  }

  static height(c: Charger): number {
    return c.mode === 'down' ? RUSH.lying : c.mode === 'lodge' ? RUSH.kneeling : RUSH.tall;
  }
  /** 광선에 가장 먼저 걸리는 적. 스친 적은 엎드리게 한다(graze가 있을 때). */
  ray(o: Vec3, d: Vec3, max: number, graze = false): { c: Charger; t: number; head: boolean } | null {
    const flat = d.x * d.x + d.z * d.z;
    let best: { c: Charger; t: number; head: boolean } | null = null;
    if (flat < 1e-6) return null;
    for (const c of this.men) {
      if (c.hp <= 0) continue;
      const t = ((c.x - o.x) * d.x + (c.z - o.z) * d.z) / flat;
      if (t <= 0 || t > max) continue;
      const side = Math.hypot(o.x + d.x * t - c.x, o.z + d.z * t - c.z);
      const up = o.y + d.y * t - c.y;
      const h = Rush.height(c);
      if (side < RUSH.girth && up > 0 && up < h) {
        if (!best || t < best.t) best = { c, t, head: c.mode !== 'down' && up > h - 0.28 };
      } else if (graze && c.mode === 'run' && side < RUSH.duck.near && Math.abs(up - h / 2) < 2 && this.roll() < RUSH.duck.odds * 0.25) [c.mode, c.t] = ['down', 0];
    }
    return best;
  }
  hurt(c: Charger, n: number, by: FellBy, time: number): boolean {
    if (c.hp <= 0) return false;
    c.hp = Math.max(0, c.hp - n);
    c.hurtAt = time;
    if (c.hp > 0) return false;
    this.fell(c, by, time);
    return true;
  }
  private fell(c: Charger, by: FellBy, time: number): void {
    Object.assign(c, { hp: 0, mode: 'dead', diedAt: time });
    if (by !== 'inside') this.stats.felled++;
    this.events.push({ t: 'fell', at: { x: c.x, y: c.y + 0.9, z: c.z }, by, left: this.left });
  }
  /** 폭발에 휩쓸린 수 */
  blast(at: Vec3, r: number, n: number, time: number): number {
    let felled = 0;
    for (const c of this.alive) {
      const far = Math.hypot(c.x - at.x, c.z - at.z);
      if (far < r && this.hurt(c, n * (1.15 - far / r), 'blast', time)) felled++;
    }
    return felled;
  }
}
