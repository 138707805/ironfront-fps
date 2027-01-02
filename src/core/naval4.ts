import { clamp, damp, lerp, wrapAngle, type Rng, type Vec3 } from './math';
import { ahead, flat, Quarters, relative, swing, yawOf, type NavalRules, type Spot } from './navalop';

/** 제4막 「마지막 카운트다운」의 국면: 물속의 저지 → 수면 돌파 → 하늘의 요격 → (놓치면) 재진입 */
export const LAST_PHASES = ['count', 'breach', 'intercept', 'reentry', 'clear'] as const;
export type LastPhase = (typeof LAST_PHASES)[number];

/** 발사까지의 시간과, 급해지는 두 고비 */
export const COUNT = { sec: 90, half: 30, ten: 10 } as const;
/** 전략잠수함 「깊은왕관」: 자리, 발사관의 간격(뱃머리 쪽이 -), 표류하는 빠르기, 어뢰가 닿는 거리 */
export const CROWN = { x: 60, y: 60, z: -680, yaw: 1.15, tubes: 3, gap: 26, drift: 1.6, r: 24, decoyAt: 330, decoyEvery: 15, decoyLife: 10 } as const;
/** 「은빛고래」가 물속에서 노리는 자리와 움직임 */
export const NEST = { y: 74, fast: 12, slow: 1.5, accel: 2.6, turn: 0.24, r: 20 } as const;
/** 유선 어뢰. 이끌지 않으면 기만기에 잘 속는다. */
export const LANCE = { ammo: 7, speed: 37, turn: 0.85, home: 100, seek: 210, reload: 2.6, life: 40 } as const;
/** 적이 되쏘는 어뢰와 내 기만기 */
export const RIPOSTE = { first: 13, every: 19, speed: 27, turn: 0.4, damage: 24, life: 40 } as const;
export const LURE = { ammo: 4, reload: 3, life: 11, range: 420, sure: 0.92 } as const;

/** 떠오른 탄: 솟는 간격, 추진 단계와 중간 단계의 끝, 이 시간을 넘기면 놓친다 */
export const SLBM = { gap: 9, boost: 11, out: 21, accel: 21, start: 34, slant: 0.62, breach: 3.4, from: 2500 } as const;
/** 요격 미사일 「번개창」: 여분, 장전, 솟는 시간, 빠르기, 제원이 차는 시간과 각, 터지는 반지름, 제원이 모자란 만큼의 빗나감 */
export const SPEAR = { spare: 3, reload: 1.5, rise: 0.9, speed: 720, fill: 1.5, cone: 0.075, lose: 0.55, kill: 32, miss: 110, mid: 1.45, min: 0.25 } as const;
/** 놓친 탄두가 다시 떨어지기까지 */
export const REENTRY = 5.2;

export interface Lance extends Vec3 {
  id: number;
  yaw: number;
  t: number;
  wired: boolean;
  /** 물어 버린 기만기 */
  lure: Vec3 | null;
}
export interface Riser extends Vec3 {
  id: number;
  /** 수면을 뚫은 뒤의 시간. 아직이면 음수. */
  t: number;
  side: number;
  state: 'wait' | 'boost' | 'mid' | 'dead' | 'leaked';
}
export interface Spear extends Vec3 {
  id: number;
  t: number;
  /** 만나기까지 */
  eta: number;
  target: number;
  from: Vec3;
  to: Vec3;
  miss: number;
}
export type LastEvent =
  | { t: 'phase'; phase: LastPhase }
  | { t: 'tick'; left: number }
  | { t: 'half' }
  | { t: 'quarters' }
  | { t: 'ten' }
  | { t: 'fire' }
  | { t: 'early' }
  | { t: 'dry'; what: 'torp' | 'lure' | 'spear' }
  | { t: 'tube'; at: Vec3; left: number }
  | { t: 'chaffed'; at: Vec3 }
  | { t: 'boom'; at: Vec3 }
  | { t: 'hostile'; yaw: number }
  | { t: 'lure'; at: Vec3 }
  | { t: 'lured'; at: Vec3 }
  | { t: 'hurt'; at: Vec3; by: 'torp' }
  | { t: 'surface'; at: Vec3; no: number }
  | { t: 'stage'; at: Vec3 }
  | { t: 'spear'; at: Vec3; eta: number }
  | { t: 'late' }
  | { t: 'kill'; at: Vec3; left: number }
  | { t: 'missed'; at: Vec3 }
  | { t: 'leak'; at: Vec3 }
  | { t: 'prevented' }
  | { t: 'done' }
  | { t: 'fail'; why: string };

/** 떠오른 탄의 t초 뒤 자리. 곧게 솟다가 옆으로 눕는다. */
export const pathOf = (t: number, side: number, at: Spot): Vec3 => {
  if (t <= 0) return { x: at.x, y: Math.max(-60, t * SLBM.start), z: at.z };
  const climb = SLBM.start * t + 0.5 * SLBM.accel * Math.min(t, SLBM.boost) ** 2 + SLBM.accel * SLBM.boost * Math.max(0, t - SLBM.boost);
  // 눕는 정도는 추진이 끝날 무렵 다 찬다
  const lean = SLBM.slant * clamp((t - 2) / (SLBM.boost - 2), 0, 1) ** 1.5;
  return { x: at.x + side * climb * lean, y: climb * (1 - lean * 0.28), z: at.z - climb * lean * 0.2 };
};

/** 제4막의 규칙 */
export class Last implements NavalRules {
  readonly act = 4;
  time = 0;
  phase: LastPhase = 'count';
  failed: string | null = null;
  hp = 100;
  /** 발사까지 남은 시간 */
  left: number = COUNT.sec;
  readonly me = { x: 0, y: NEST.y as number, z: 0, yaw: 0, v: 4, turn: 0, lever: 0.25 };
  readonly aim = { yaw: 0, pitch: 0 };
  readonly boss = { x: CROWN.x as number, y: CROWN.y as number, z: CROWN.z as number, yaw: CROWN.yaw as number, tubes: [true, true, true], decoyT: 9 };
  fish: Lance[] = [];
  torps: number = LANCE.ammo;
  chaff: (Vec3 & { t: number })[] = [];
  eels: Lance[] = [];
  lures: (Vec3 & { t: number; no: number })[] = [];
  luresLeft: number = LURE.ammo;
  risers: Riser[] = [];
  spears: Spear[] = [];
  spearsLeft = 0;
  /** 요격 제원 0..1과, 지금 좇는 탄 */
  readonly track = { id: null as number | null, k: 0 };
  readonly quarters = new Quarters();
  events: LastEvent[] = [];
  private next = 1;
  private fireT = 0;
  private lureT = 0;
  private eelT: number = RIPOSTE.first;
  private restT = 0;
  readonly tally = { torps: 0, tubes: 0, spears: 0, killed: 0 };

  constructor(private readonly rng: Rng) {}

  get over(): boolean {
    return this.phase === 'clear' || !!this.failed;
  }
  get under(): boolean {
    return this.phase === 'count';
  }
  get tubesLeft(): number {
    return this.boss.tubes.filter(Boolean).length;
  }
  get led(): Lance | null {
    return this.fish.find((f) => f.wired) ?? null;
  }
  /** 발사관 i의 자리 */
  tube(i: number): Vec3 {
    const p = ahead(this.boss, this.boss.yaw, (1 - i) * CROWN.gap);
    return { x: p.x, y: -this.boss.y + 8, z: p.z };
  }
  /** 아직 하늘에 있거나 곧 솟을 탄 */
  get flying(): Riser[] {
    return this.risers.filter((r) => r.state === 'wait' || r.state === 'boost' || r.state === 'mid');
  }
  /** 지금 좇아야 할 탄: 가장 오래 난 것 */
  /** 하나라도 놓쳐 탄두가 떨어지면 나머지를 겨눌 겨를이 없다 */
  get prey(): Riser | null {
    if (this.phase === 'reentry') return null;
    return this.risers.filter((r) => r.state === 'boost' || r.state === 'mid').sort((a, b) => b.t - a.t)[0] ?? null;
  }
  steer(turn: number, lever: number): void {
    this.me.turn = clamp(turn, -1, 1);
    this.me.lever = clamp(lever, 0, 1);
  }
  point(yaw: number, pitch: number): void {
    this.aim.yaw = wrapAngle(yaw);
    this.aim.pitch = clamp(pitch, -0.6, 1.35);
  }

  /* ---------- 물속 ---------- */
  fire(): boolean {
    if (this.over || !this.under || this.fireT > 0) return false;
    if (!this.torps) {
      this.events.push({ t: 'dry', what: 'torp' });
      return false;
    }
    for (const f of this.fish) f.wired = false;
    const p = ahead(this.me, this.me.yaw, 46);
    this.fish.push({ id: this.next++, x: p.x, y: -this.me.y, z: p.z, yaw: this.me.yaw, t: 0, wired: true, lure: null });
    this.torps--;
    this.fireT = LANCE.reload;
    this.tally.torps++;
    this.events.push({ t: 'fire' });
    return true;
  }
  decoy(): boolean {
    if (this.over || !this.under || this.lureT > 0) return false;
    if (!this.luresLeft) {
      this.events.push({ t: 'dry', what: 'lure' });
      return false;
    }
    this.luresLeft--;
    this.lureT = LURE.reload;
    const p = ahead(this.me, this.me.yaw + 2.2, 60);
    const at = { x: p.x, y: -this.me.y, z: p.z };
    this.lures.push({ ...at, t: 0, no: this.next++ });
    this.events.push({ t: 'lure', at });
    return true;
  }
  private deep(dt: number): void {
    const { me, boss } = this;
    this.fireT = Math.max(0, this.fireT - dt);
    this.lureT = Math.max(0, this.lureT - dt);
    me.v += clamp(NEST.slow + (NEST.fast - NEST.slow) * me.lever - me.v, -NEST.accel * dt, NEST.accel * dt);
    me.yaw = wrapAngle(me.yaw - me.turn * NEST.turn * dt);
    Object.assign(me, ahead(me, me.yaw, me.v * dt));
    // 너무 다가가지는 않는다
    const d = flat(me, boss);
    if (d < 240) Object.assign(me, ahead(me, yawOf(me, boss), d - 240));
    Object.assign(boss, ahead(boss, boss.yaw, CROWN.drift * dt));
    this.chaff = this.chaff.filter((c) => (c.t += dt) < CROWN.decoyLife);
    this.lures = this.lures.filter((c) => (c.t += dt) < LURE.life);
    boss.decoyT -= dt;
    const near = this.fish.find((f) => flat(f, boss) < CROWN.decoyAt);
    if (near && boss.decoyT <= 0) {
      boss.decoyT = CROWN.decoyEvery;
      const p = ahead(boss, yawOf(boss, me) + (this.rng() < 0.5 ? 0.9 : -0.9), 95);
      const at = { x: p.x, y: -boss.y, z: p.z };
      this.chaff.push({ ...at, t: 0 });
      this.events.push({ t: 'chaffed', at });
    }
    this.run(dt);
    this.riposte(dt);
  }
  private run(dt: number): void {
    const { me, boss } = this;
    this.fish = this.fish.filter((f) => {
      f.t += dt;
      const d = flat(f, boss);
      if (!f.lure) {
        const bait = this.chaff.find((c) => flat(c, f) < (f.wired ? 34 : LANCE.seek));
        if (bait) f.lure = { x: bait.x, y: bait.y, z: bait.z };
      }
      const goal: Spot = f.lure ?? (d < LANCE.home || !f.wired ? boss : ahead(me, this.aim.yaw, flat(f, me) + 200));
      // 선을 놓은 어뢰는 가까워야 스스로 찾는다
      if (f.lure || f.wired || d < LANCE.seek) f.yaw = swing(f.yaw, yawOf(f, goal), LANCE.turn * dt);
      Object.assign(f, ahead(f, f.yaw, LANCE.speed * dt));
      f.y += (-boss.y - f.y) * damp(0.4, dt);
      if (f.lure && flat(f, f.lure) < 12) {
        this.events.push({ t: 'boom', at: { x: f.x, y: f.y, z: f.z } });
        return false;
      }
      if (!f.lure && this.touches(f)) {
        this.breakTube(f);
        return false;
      }
      return f.t < LANCE.life;
    });
  }
  /** 긴 선체 어디든 닿으면 맞는다 */
  private touches(f: Spot): boolean {
    return [0, 1, 2].some((i) => flat(this.tube(i), f) < CROWN.r);
  }
  /** 맞은 곳에서 가장 가까운 멀쩡한 발사관이 부서진다 */
  breakTube(at?: Spot): boolean {
    const live = [0, 1, 2].filter((i) => this.boss.tubes[i]);
    if (!live.length || !this.under) return false;
    const i = live.sort((a, b) => flat(this.tube(a), at ?? this.me) - flat(this.tube(b), at ?? this.me))[0]!;
    this.boss.tubes[i] = false;
    this.tally.tubes++;
    this.events.push({ t: 'tube', at: this.tube(i), left: this.tubesLeft });
    if (this.tubesLeft) return true;
    this.events.push({ t: 'prevented' });
    this.enter('clear');
    return true;
  }
  private riposte(dt: number): void {
    const { me, boss } = this;
    if ((this.eelT -= dt) <= 0) {
      this.eelT = RIPOSTE.every * (0.9 + this.rng() * 0.2);
      this.eels.push({ id: this.next++, x: boss.x, y: -boss.y, z: boss.z, yaw: yawOf(boss, me), t: 0, wired: false, lure: null });
      this.events.push({ t: 'hostile', yaw: yawOf(me, boss) });
      if (!this.quarters.on) this.battle();
    }
    this.eels = this.eels.filter((e) => {
      e.t += dt;
      for (const l of this.lures) {
        if (e.lure || flat(l, e) > LURE.range || l.no === e.id) continue;
        // 기만기 하나는 어뢰마다 한 번만 꾄다
        const caught = this.rng() < LURE.sure;
        if (!caught) {
          l.no = e.id;
          continue;
        }
        e.lure = { x: l.x, y: l.y, z: l.z };
        this.events.push({ t: 'lured', at: { x: e.x, y: e.y, z: e.z } });
      }
      e.yaw = swing(e.yaw, yawOf(e, e.lure ?? me), RIPOSTE.turn * dt);
      Object.assign(e, ahead(e, e.yaw, RIPOSTE.speed * dt));
      e.y += (-me.y - e.y) * damp(0.5, dt);
      if (e.t > RIPOSTE.life) return false;
      if (e.lure) return flat(e, e.lure) > 14;
      if (flat(e, me) > NEST.r) return true;
      this.hp = Math.max(0, this.hp - RIPOSTE.damage);
      this.events.push({ t: 'hurt', at: { x: e.x, y: e.y, z: e.z }, by: 'torp' });
      this.battle();
      return false;
    });
  }

  /** 적과 처음 맞닥뜨렸거나 맞았다 */
  private battle(): void {
    if (this.quarters.call(this.time)) this.events.push({ t: 'quarters' });
  }

  /* ---------- 하늘 ---------- */
  /** 요격 미사일을 쏘는 구축함 「하늘방패」의 자리 */
  get shield(): Vec3 {
    return { x: 0, y: 22, z: 0 };
  }
  private rack(): Vec3 {
    return { x: 0, y: 8, z: -30 };
  }
  private get site(): Spot {
    return { x: 0, z: -SLBM.from };
  }
  private at(r: Riser, t: number): Vec3 {
    return pathOf(t, r.side, { x: this.site.x + (r.id % 3 - 1) * 60, z: this.site.z });
  }
  /** 지금 쏘면 만날 자리와 걸리는 시간. 창을 넘기면 null. */
  lead(r: Riser): (Vec3 & { eta: number }) | null {
    let eta: number = SPEAR.rise + 3;
    for (let i = 0; i < 14; i++) {
      const p = this.at(r, r.t + eta);
      const from = this.rack();
      eta = SPEAR.rise + Math.hypot(p.x - from.x, p.y - from.y, p.z - from.z) / SPEAR.speed;
    }
    return r.t + eta > SLBM.out ? null : { ...this.at(r, r.t + eta), eta };
  }
  /** 조준선이 그 점에서 벗어난 각 */
  off(p: Vec3): number {
    const e = this.shield;
    const yaw = Math.atan2(e.x - p.x, e.z - p.z);
    const pitch = Math.atan2(p.y - e.y, flat(p, e));
    return Math.hypot(wrapAngle(yaw - this.aim.yaw) * Math.cos(pitch), pitch - this.aim.pitch);
  }
  /** 요격 미사일 발사. 제원이 모자라면 빗나가고, 너무 모자라면 쏘지 않는다. */
  intercept(): boolean {
    if (this.over || this.phase !== 'intercept' || this.fireT > 0) return false;
    const r = this.prey;
    if (!r) return false;
    if (!this.spearsLeft) {
      this.events.push({ t: 'dry', what: 'spear' });
      return false;
    }
    if (this.track.k < SPEAR.min) {
      this.events.push({ t: 'early' });
      return false;
    }
    const lead = this.lead(r);
    if (!lead) {
      this.events.push({ t: 'late' });
      return false;
    }
    const miss = (1 - this.track.k) * SPEAR.miss * (r.state === 'mid' ? SPEAR.mid : 1);
    const a = this.rng() * Math.PI * 2;
    const to = { x: lead.x + Math.cos(a) * miss, y: lead.y + Math.sin(a) * miss, z: lead.z };
    const from = this.rack();
    this.spears.push({ id: this.next++, ...from, t: 0, eta: lead.eta, target: r.id, from, to, miss });
    this.spearsLeft--;
    this.fireT = SPEAR.reload;
    this.track.k *= 0.5;
    this.tally.spears++;
    this.events.push({ t: 'spear', at: from, eta: lead.eta });
    return true;
  }
  private air(dt: number): void {
    this.fireT = Math.max(0, this.fireT - dt);
    for (const r of this.risers) {
      if (r.state === 'dead' || r.state === 'leaked') continue;
      const was = r.t;
      r.t += dt;
      Object.assign(r, this.at(r, r.t));
      if (was < 0 && r.t >= 0) {
        r.state = 'boost';
        this.events.push({ t: 'surface', at: { x: r.x, y: 0, z: r.z }, no: r.id });
      }
      if (r.state === 'boost' && r.t >= SLBM.boost) {
        r.state = 'mid';
        this.events.push({ t: 'stage', at: { x: r.x, y: r.y, z: r.z } });
      }
      if (r.t < SLBM.out) continue;
      r.state = 'leaked';
      this.events.push({ t: 'leak', at: { x: r.x, y: r.y, z: r.z } });
    }
    this.spears = this.spears.filter((s) => {
      s.t += dt;
      const u = clamp(s.t / s.eta, 0, 1);
      // 곧게 솟았다가 만날 점으로 휜다
      const top = { x: s.from.x, y: s.from.y + 260, z: s.from.z - 60 };
      const e = u * u * (1.6 - 0.6 * u);
      const [ax, ay, az] = [lerp(s.from.x, top.x, e), lerp(s.from.y, top.y, e), lerp(s.from.z, top.z, e)];
      const [bx, by, bz] = [lerp(top.x, s.to.x, e), lerp(top.y, s.to.y, e), lerp(top.z, s.to.z, e)];
      Object.assign(s, { x: lerp(ax, bx, e), y: lerp(ay, by, e), z: lerp(az, bz, e) });
      if (u < 1) return true;
      const r = this.risers.find((x) => x.id === s.target);
      const at = { x: s.x, y: s.y, z: s.z };
      if (!r || (r.state !== 'boost' && r.state !== 'mid') || s.miss > SPEAR.kill) {
        this.events.push({ t: 'missed', at });
        return false;
      }
      r.state = 'dead';
      this.tally.killed++;
      this.track.k = 0;
      this.events.push({ t: 'kill', at, left: this.flying.length });
      return false;
    });
    // 제원: 앞질러 겨눌 점에 조준선을 얹고 있으면 찬다
    const prey = this.prey;
    if (this.track.id !== (prey?.id ?? null)) Object.assign(this.track, { id: prey?.id ?? null, k: 0 });
    const lead = prey && this.lead(prey);
    const on = !!lead && this.off(lead) < SPEAR.cone;
    this.track.k = clamp(this.track.k + (on ? dt / SPEAR.fill : -dt * SPEAR.lose), 0, 1);
  }

  /* ---------- 흐름 ---------- */
  private enter(phase: LastPhase): void {
    this.phase = phase;
    this.restT = 0;
    this.events.push({ t: 'phase', phase });
    if (phase === 'breach') {
      this.fish = [];
      this.eels = [];
      this.risers = Array.from({ length: this.tubesLeft }, (_, i) => ({ id: i + 1, x: 0, y: -60, z: -SLBM.from, t: -1.2 - i * SLBM.gap, side: i % 2 ? -1 : 1, state: 'wait' as const }));
      this.spearsLeft = this.risers.length + SPEAR.spare;
      this.point(0, 0.02);
      this.fireT = 0;
    }
    if (phase === 'clear') this.events.push({ t: 'done' });
  }
  step(dt: number): void {
    if (this.over) return;
    this.time += dt;
    this.quarters.step(dt);
    if (this.phase === 'count') {
      const was = this.left;
      this.left = Math.max(0, this.left - dt);
      if (Math.ceil(was) !== Math.ceil(this.left)) this.events.push({ t: 'tick', left: Math.ceil(this.left) });
      if (was > COUNT.half && this.left <= COUNT.half) this.events.push({ t: 'half' });
      if (was > COUNT.ten && this.left <= COUNT.ten) this.events.push({ t: 'ten' });
      this.deep(dt);
      if (this.hp <= 0) this.lose('hull');
      else if (this.phase === 'count' && this.left <= 0) this.enter('breach');
      return;
    }
    if (this.phase === 'breach') {
      if ((this.restT += dt) > SLBM.breach) this.enter('intercept');
      return;
    }
    if (this.phase === 'reentry') {
      if ((this.restT += dt) > REENTRY) this.lose('impact');
      return;
    }
    this.air(dt);
    if (this.risers.some((r) => r.state === 'leaked')) this.enter('reentry');
    else if (!this.flying.length && !this.spears.length && (this.restT += dt) > 1.6) this.enter('clear');
  }
  private lose(why: string): void {
    this.failed = why;
    this.events.push({ t: 'fail', why });
  }

  /* ---------- 검증용 ---------- */
  damage(n: number): void {
    this.hp = Math.max(0, this.hp - n);
  }
  jump(phase: string): boolean {
    const p = LAST_PHASES.find((x) => x === phase);
    if (!p || this.over) return false;
    if (p !== 'count') this.left = 0;
    if (p === 'intercept' && !this.risers.length) this.enter('breach');
    this.enter(p);
    return true;
  }
  /** 물속에서는 전략잠수함에, 하늘에서는 앞질러 겨눌 점에 조준선을 얹고 제원을 채운다 */
  ready(): boolean {
    this.fireT = this.lureT = 0;
    if (this.under) {
      this.aim.yaw = yawOf(this.me, this.boss);
      return true;
    }
    const r = this.prey;
    const p = r && this.lead(r);
    if (!r || !p) return false;
    const e = this.shield;
    this.point(Math.atan2(e.x - p.x, e.z - p.z), Math.atan2(p.y - e.y, flat(p, e)));
    Object.assign(this.track, { id: r.id, k: 1 });
    return true;
  }
  blips(range = 900): { a: number; k: number; kind: 'boss' | 'eel' | 'torp' | 'decoy' | 'riser' | 'spear' }[] {
    const { me } = this;
    if (!this.under) {
      const dot = (p: Spot, kind: 'riser' | 'spear') => ({ a: relative(this.shield, 0, p), k: Math.min(1, flat(p, this.shield) / (SLBM.from * 1.35)), kind });
      return [...this.risers.filter((r) => r.state === 'boost' || r.state === 'mid').map((r) => dot(r, 'riser')), ...this.spears.map((s) => dot(s, 'spear'))];
    }
    const dot = (p: Spot, kind: 'boss' | 'eel' | 'torp' | 'decoy') => ({ a: relative(me, me.yaw, p), k: Math.min(1, flat(p, me) / range), kind });
    return [dot(this.boss, 'boss'), ...this.eels.filter((e) => !e.lure).map((e) => dot(e, 'eel')), ...this.fish.map((f) => dot(f, 'torp')), ...this.chaff.map((c) => dot(c, 'decoy'))];
  }
  record(): Record<string, number> {
    return { sec: this.time, ...this.tally, left: Math.ceil(this.left), hp: Math.ceil(this.hp) };
  }
}
