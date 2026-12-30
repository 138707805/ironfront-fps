import { CqbMission, type CqbFoe, type Door } from './cqb';
import { signOf, type DoorSign } from './doorleaf';
import { clamp, lerp, type Vec3 } from './math';
import type { Impact, Sim, Soldier } from './sim';
import { blocked } from './solids';
import type { WeaponId } from './weapons';

/** 폭약, 샷건, 발차기 */
export type BreachMethod = 'charge' | 'shotgun' | 'kick';
export const BREACH_METHODS: readonly BreachMethod[] = ['charge', 'shotgun', 'kick'];
export const METHOD_NAME: Record<BreachMethod, string> = { charge: '폭약', shotgun: '샷건', kick: '발차기' };
export const isBreachMethod = (v: unknown): v is BreachMethod => BREACH_METHODS.includes(v as BreachMethod);

export const BREACH = {
  hp: 100,
  /** 이 아래로 떨어지면 금이 가고 손잡이가 떨어진다 */
  crack: 50,
  /** 한 발(산탄은 한 알)의 피해. 산탄은 near까지 온전하고 far부터 1/4이다. */
  bullet: { rifle: 7, dmr: 17, shotgun: 6, smg: 4 } satisfies Record<WeaponId, number>,
  near: 4, far: 10,
  /** 폭약: 붙여서 터지기까지, 적이 어는 거리와 시간, 가까이 선 사람이 다치는 거리와 피해 */
  charge: { fuse: 1.4, radius: 7, hurt: 2.4, damage: 26, slow: 0.9 },
  /** 샷건: 경첩에서 이만큼 안을 이 거리 안에서 두 번 맞히면 날아간다. 산탄 pellets알이 들어가야 한 번이다. */
  hinge: { reach: 0.62, range: 3, shells: 2, pellets: 3 },
  /** 발차기: 보통보다 몇 배 빨리 열리고, 소리는 몇 배로 작은지 */
  kick: { fast: 4, noise: 0.5 },
  /** 방법마다 안쪽의 적이 어는 시간(초) */
  stun: { charge: 2.5, shotgun: 1.1, kick: 0.6 } satisfies Record<BreachMethod, number>,
  /** 뚫은 뒤 「진입 기회」 */
  window: 1.2,
  /** 느린 화면의 빠르기 */
  tempo: 0.28,
} as const;

/** 0 멀쩡함, 1 흠집, 2 균열, 3 박살 */
export type DamageStage = 0 | 1 | 2 | 3;
export const DAMAGE_TEXT: Record<DamageStage, string> = { 0: '멀쩡함', 1: '흠집', 2: '균열 · 손잡이 파손', 3: '박살' };
export const stageOf = (hp: number): DamageStage => (hp <= 0 ? 3 : hp <= BREACH.crack ? 2 : hp < BREACH.hp ? 1 : 0);

/** 문에 남은 탄흔: 문의 가운데에서 벽을 따라 잰 자리와 높이, 맞은 쪽 */
export interface DoorMark {
  along: number;
  y: number;
  side: 1 | -1;
}
/** 문 한 짝의 내구도. 문(Door)의 규칙은 그대로 두고 곁에 붙여 센다. */
export class DoorWear {
  hp: number = BREACH.hp;
  marks: DoorMark[] = [];
  /** 샷건으로 경첩을 맞힌 횟수 */
  hinge = 0;
  /** 무엇으로 뚫렸는지. 총알로 부서졌으면 shot. */
  breach: BreachMethod | 'shot' | null = null;
  /** 부서진 때(임무 시간)와 조각이 날아간 쪽 */
  goneAt = -1;
  push: 1 | -1 = 1;

  constructor(readonly door: Door) {}
  get stage(): DamageStage {
    return stageOf(this.hp);
  }
  get destroyed(): boolean {
    return this.hp <= 0;
  }
  get damaged(): boolean {
    return this.hp < BREACH.hp;
  }
  /** 피해를 준다. 새로 넘어선 단계를 돌려준다. 열려 있어도 문짝은 맞는다. */
  doorDamage(n: number): DamageStage | null {
    const was = this.stage;
    if (was === 3 || !(n > 0)) return null;
    this.hp = Math.max(0, this.hp - n);
    return this.stage > was ? this.stage : null;
  }
}

/** 그 무기의 탄 한 발이 문에 주는 피해 */
export const bulletDamage = (weapon: WeaponId, dist: number): number => BREACH.bullet[weapon] * (weapon === 'shotgun' ? lerp(1, 0.25, clamp((dist - BREACH.near) / (BREACH.far - BREACH.near), 0, 1)) : 1);
/** 폭약에 가까이 선 사람이 다치는 정도 */
export const blastHurt = (dist: number): number => Math.round(BREACH.charge.damage * clamp((BREACH.charge.hurt - dist) / (BREACH.charge.hurt - 0.6), 0, 1));

/** 느린 화면: 남은 시간에 따른 빠르기. 끝에서 제 빠르기로 풀린다. */
export const tempoOf = (left: number): number => (left <= 0 ? 1 : left < 0.25 ? lerp(1, BREACH.tempo, left / 0.25) : BREACH.tempo);

export type BreachEvent =
  | { t: 'mark'; door: Door; at: Vec3; hp: number }
  | { t: 'crack'; door: Door; at: Vec3 }
  /** 문짝이 조각난다. push: 조각이 날아가는 쪽(벽의 -쪽/+쪽) */
  | { t: 'smash'; door: Door; push: 1 | -1; by: BreachMethod | 'shot' }
  | { t: 'charge'; door: Door; side: 1 | -1; sec: number }
  | { t: 'blast'; door: Door; stunned: number; hurt: number }
  | { t: 'kick'; door: Door }
  /** 잠긴 문은 발로 열리지 않는다 */
  | { t: 'solid'; door: Door };

export interface BreachPrompt {
  id: string;
  locked: boolean;
  methods: BreachMethod[];
  text: string;
}
/** 닫힌 문 앞의 브리칭 안내 */
export const breachText = (locked: boolean, touch: boolean): string => {
  const [f, b] = touch ? ['', ''] : ['F ', 'B '];
  return `${f}브리칭${locked ? '' : ` · ${b}발차기`} · 경첩에 산탄 2발`;
};

/** 문을 쏴 부수고 폭약과 발차기로 뚫는 근접전. 문과 구역의 규칙은 CqbMission 그대로다. */
export class BreachMission extends CqbMission {
  readonly wear = new Map<Door, DoorWear>(this.doors.map((d) => [d, new DoorWear(d)]));
  readonly out: BreachEvent[] = [];
  /** 붙여 둔 폭약 */
  charge: { door: Door; side: 1 | -1; t: number } | null = null;
  /** 마지막으로 뚫은 방법과 남은 「진입 기회」 */
  method: BreachMethod | null = null;
  window = 0;
  /** 남은 느린 화면(실제 시간, 초) */
  slow = 0;
  private readonly kicked = new Set<Door>();
  private readonly stunned = new Map<Soldier, number>();
  /** 관문을 먼저 부수면 다음 구역의 적이 미리 선다 */
  private readonly ahead = new Map<number, CqbFoe[]>();
  private readonly seen = new WeakSet<object>();

  wearOf(d: Door): DoorWear {
    return this.wear.get(d)!;
  }
  get tempo(): number {
    return tempoOf(this.slow);
  }
  stunOf(s: Soldier): number {
    return this.stunned.get(s) ?? 0;
  }
  /** 부서진 문은 여닫지 못한다 */
  override doorNear(p: { x: number; z: number; yaw: number }): Door | null {
    return this.reach(p, this.doors.filter((d) => !this.wear.get(d)!.destroyed));
  }
  /** 바로 앞의 뚫을 수 있는 문 */
  breachable(sim: Sim): Door | null {
    const d = sim.player.alive && !this.over ? this.doorNear(sim.player) : null;
    return d && d.state === 'closed' && this.charge?.door !== d ? d : null;
  }
  breachPrompt(sim: Sim, touch: boolean): BreachPrompt | null {
    const d = this.breachable(sim);
    return d && { id: d.def.id, locked: d.locked, methods: d.locked ? ['charge', 'shotgun'] : ['charge', 'kick', 'shotgun'], text: breachText(d.locked, touch) };
  }

  override step(sim: Sim, dt: number): void {
    this.slow = Math.max(0, this.slow - dt / this.tempo);
    this.window = Math.max(0, this.window - dt);
    for (const d of this.kicked) {
      if (d.state === 'opening') d.step(dt * (BREACH.kick.fast - 1));
      else this.kicked.delete(d);
    }
    this.shots(sim);
    if (this.charge && (this.charge.t -= dt) <= 0) this.blast(sim);
    super.step(sim, dt);
    this.freeze(sim, dt);
  }

  /* ---------- 총알 ---------- */
  private shots(sim: Sim): void {
    for (const e of sim.events) {
      if (e.t !== 'shot' || e.who !== sim.player || this.seen.has(e)) continue;
      this.seen.add(e);
      const hits = new Map<Door, Impact[]>();
      for (const i of e.impacts) {
        const d = i.kind === 'metal' ? this.doorAt(i) : null;
        if (d) hits.set(d, [...(hits.get(d) ?? []), i]);
      }
      for (const [d, list] of hits) this.shoot(sim, d, list, e.weapon);
    }
  }
  /** 그 점이 닿은 닫힌 문 */
  private doorAt(p: Vec3): Door | null {
    const e = 0.03;
    return this.doors.find((d) => !d.passable && p.x > d.solid.x0 - e && p.x < d.solid.x1 + e && p.z > d.solid.z0 - e && p.z < d.solid.z1 + e && p.y < d.solid.y1 + e) ?? null;
  }
  private shoot(sim: Sim, d: Door, hits: readonly Impact[], weapon: WeaponId): void {
    const w = this.wearOf(d);
    const { x, z, axis } = d.def;
    const p = sim.player;
    const dist = Math.hypot(x - p.x, z - p.z);
    const side = d.sideOf(p).across;
    for (const at of hits) {
      const along = axis === 'z' ? at.z - z : at.x - x;
      w.marks.push({ along, y: at.y, side });
    }
    // 탄흔은 문마다 열여섯 개까지만 남긴다
    w.marks = w.marks.slice(-MARKS);
    const { reach, range, shells, pellets } = BREACH.hinge;
    const edge = (d.hinge * d.def.w) / 2;
    if (weapon === 'shotgun' && dist < range && w.marks.slice(-hits.length).filter((q) => Math.abs(q.along - edge) < reach).length >= pellets && ++w.hinge >= shells) {
      this.finish(sim, d, 'shotgun', side);
      return;
    }
    // 경첩을 노린 첫 발에 문이 먼저 부서지지는 않게 두 발째까지 버틴다
    this.harm(sim, d, hits.length * bulletDamage(weapon, dist), hits[0]!, side);
  }
  /** 문에 피해를 준다. 다 닳으면 부서져 열린다. */
  harm(sim: Sim, d: Door, n: number, at: Vec3 = { x: d.def.x, y: 1.2, z: d.def.z }, side: 1 | -1 = d.sideOf(sim.player).across): boolean {
    const w = this.wearOf(d);
    if (w.destroyed || !(n > 0)) return false;
    const stage = w.doorDamage(n);
    this.out.push({ t: 'mark', door: d, at, hp: w.hp });
    if (stage === 2) this.out.push({ t: 'crack', door: d, at });
    if (stage === 3) this.smash(sim, d, 'shot', side);
    return true;
  }
  private smash(sim: Sim, d: Door, by: BreachMethod | 'shot', side: 1 | -1): void {
    const w = this.wearOf(d);
    const gate = d.locked ? d.def.gate : undefined;
    Object.assign(w, { hp: 0, breach: by, goneAt: this.time, push: -side as 1 | -1 });
    // 문짝이 사라졌으니 활짝 열린 문과 같다
    Object.assign(d, { locked: false, state: 'open', t: 1, dir: 'push', swings: -side as 1 | -1 });
    const at = sim.solids.indexOf(d.solid);
    if (at >= 0) sim.solids.splice(at, 1);
    if (this.charge?.door === d) this.charge = null;
    this.out.push({ t: 'smash', door: d, push: w.push, by });
    this.events.push({ t: 'door', door: d, open: true, mine: true, dir: 'push' });
    if (gate) this.advance(sim, gate);
  }

  /* ---------- 브리칭 ---------- */
  /** 앞의 문을 그 방법으로 뚫는다. 샷건은 총으로 하므로 여기서는 자동 검증만 쓴다. */
  breach(sim: Sim, method: BreachMethod, d: Door | null = this.breachable(sim)): boolean {
    if (!d || this.over || d.state !== 'closed' || this.wearOf(d).destroyed) return false;
    const side = d.sideOf(sim.player).across;
    if (method === 'charge') {
      if (this.charge) return false;
      this.charge = { door: d, side, t: BREACH.charge.fuse };
      this.out.push({ t: 'charge', door: d, side, sec: BREACH.charge.fuse });
      return true;
    }
    if (method === 'kick') {
      if (d.locked) {
        this.out.push({ t: 'solid', door: d });
        return false;
      }
      d.set(true, 'push', sim.player);
      this.kicked.add(d);
      this.wearOf(d).breach = 'kick';
      this.out.push({ t: 'kick', door: d });
      this.noise(sim, d.def, 11 * BREACH.kick.noise);
      this.opened(sim, d, 'kick', side);
      return true;
    }
    this.finish(sim, d, 'shotgun', side);
    return true;
  }
  private finish(sim: Sim, d: Door, by: 'charge' | 'shotgun', side: 1 | -1): number {
    this.smash(sim, d, by, side);
    return this.opened(sim, d, by, side);
  }
  /** 뚫린 순간: 진입 기회를 열고, 문 너머에서 이쪽이 보이는 적을 얼린다 */
  private opened(sim: Sim, d: Door, method: BreachMethod, side: 1 | -1): number {
    this.method = method;
    this.window = BREACH.window;
    const { x, z, axis } = d.def;
    const eye = { x: x + (axis === 'z' ? -side * 0.35 : 0), y: 1.3, z: z + (axis === 'x' ? -side * 0.35 : 0) };
    let n = 0;
    for (const { who } of this.foes) {
      if (!who.alive || d.sideOf(who).across === side || Math.hypot(who.x - x, who.z - z) > BREACH.charge.radius || blocked(eye, { x: who.x, y: 1.4, z: who.z }, sim.solids)) continue;
      this.stunned.set(who, Math.max(this.stunOf(who), BREACH.stun[method]));
      n++;
    }
    return n;
  }
  private blast(sim: Sim): void {
    const { door: d, side } = this.charge!;
    this.charge = null;
    const stunned = this.finish(sim, d, 'charge', side);
    this.slow = BREACH.charge.slow;
    this.noise(sim, d.def, 24);
    const p = sim.player;
    // 너무 가까우면 다친다. 쓰러뜨리지는 않는다.
    const hurt = p.alive ? Math.min(blastHurt(Math.hypot(p.x - d.def.x, p.z - d.def.z)), Math.ceil(p.hp) - 1) : 0;
    if (hurt > 0) {
      p.hp -= hurt;
      p.hurtAt = sim.time;
    }
    this.out.push({ t: 'blast', door: d, stunned, hurt: Math.max(0, hurt) });
  }
  /** 얼어붙은 적은 보지도 듣지도 쏘지도 못한다 */
  private freeze(sim: Sim, dt: number): void {
    for (const f of this.foes) {
      const left = this.stunOf(f.who);
      if (!left) continue;
      if (left <= dt || !f.who.alive) {
        this.stunned.delete(f.who);
        continue;
      }
      this.stunned.set(f.who, left - dt);
      Object.assign(f.who.brain!, { target: null, visible: false, seenT: 0, burst: 0, path: [], thinkT: 0.2, repathT: 0.2, pauseT: 0.2, alertT: 0, nade: null, staggerAt: sim.time });
      f.wakeT = -1;
    }
  }

  /* ---------- 먼저 연 관문 ---------- */
  /** 관문이 구역을 비우기 전에 부서지면, 남는 몸으로 다음 구역의 적을 미리 세운다 */
  private advance(sim: Sim, gate: number): void {
    const next = this.plan.sectors.find((s) => s.no === gate + 1);
    if (!next || this.ahead.has(next.no) || this.over) return;
    const busy = new Set(this.foes.filter((f) => f.who.alive).map((f) => f.who));
    const placed = this.place(next, sim.soldiers.filter((s) => s.team === 'enemy' && !busy.has(s)));
    this.foes = [...this.foes.filter((f) => !placed.some((q) => q.who === f.who)), ...placed];
    this.ahead.set(next.no, placed);
  }
  protected override post(sim: Sim): void {
    const early = this.ahead.get(this.sector.no);
    // 미리 섰던 구역은 다시 세우지 않는다. 앞 구역과 함께 이미 비웠다.
    if (early?.length) this.foes = early;
    else super.post(sim);
  }

  /* ---------- 상태 ---------- */
  doorState(): { id: string; sign: DoorSign; locked: boolean; hp: number; maxHp: number; damaged: boolean; destroyed: boolean; stage: DamageStage; breach: BreachMethod | 'shot' | null }[] {
    return this.doors.map((d) => {
      const w = this.wearOf(d);
      return { id: d.def.id, sign: signOf(d), locked: d.locked, hp: Math.round(w.hp), maxHp: BREACH.hp, damaged: w.damaged, destroyed: w.destroyed, stage: w.stage, breach: w.breach };
    });
  }
  breachState(sim: Sim) {
    const r = (v: number): number => Math.round(v * 100) / 100;
    return {
      near: this.breachable(sim)?.def.id ?? null, method: this.charge ? ('charge' as BreachMethod) : this.method, t: this.charge ? r(this.charge.t) : 0, window: r(this.window),
      slow: r(this.slow), stunned: [...this.stunned.values()].filter((v) => v > 0).length,
    };
  }
}
/** 문마다 남기는 탄흔의 수 */
export const MARKS = 16;
