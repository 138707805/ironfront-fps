import { gap, sub, turnToward, unit, type Mover } from './flight';
import { arc } from './artillery';
import { clamp, damp, type Rng, type Vec3 } from './math';
import { BASE, Compound, Strike, type Easy, type Salvo, type Threat } from './strike';

export const MSL = {
  /** 순항: 평소와 저고도의 높이·빠르기, 초당 선회, 내리꽂기 시작하는 거리 */
  cruise: { high: 62, low: 13, fast: 108, slow: 84, turn: 0.95, dive: 120, start: { y: 48, z: 380 } },
  /** 탄도: 높이 솟았다 떨어진다. 요격을 분산으로만 떼어 낸다. */
  ballistic: { apex: 400, flight: 8, start: { y: 0, z: 860 } },
  gap: 0.9,
  /** 한 번에 떠 있는 수 */
  air: 3,
  blast: 20,
  damage: 100,
  /** 분산: 쓸 수 있는 수, 한 발에서 갈라지는 기만체, 떠 있는 시간(초) */
  decoys: 4,
  split: 3,
  decoyLife: 3.6,
  /** 이 안으로 다가온 발사가 확인되면 경보가 울린다(초) */
  detect: 1.6,
  /** 쉬운 공습: 요격 확률을 더 낮추고 여섯 발을 더 싣는다 */
  easy: { gun: 0.08, sure: 0.34 },
} as const;
/** 쏘는 차례 */
export const RACK = ['cruise', 'cruise', 'ballistic', 'cruise', 'cruise', 'ballistic', 'cruise', 'cruise', 'ballistic'] as const;

export interface Missile extends Threat {
  kind: 'cruise' | 'ballistic';
  t: number;
  /** 탄도 미사일의 떨어질 자리 */
  to: Vec3;
  from: Vec3;
  salvo?: Salvo;
}
interface Decoy extends Threat {
  left: number;
}

/** 2단계 미사일 공습: 조준점이 곧 표적 지시다. 낮게 날거나 기만체로 흩어져 요격탄을 뗀다. */
export class MissileRaid extends Strike {
  readonly field: Compound;
  missiles: Missile[] = [];
  decoys: Decoy[] = [];
  low = false;
  chaff: number = MSL.decoys;
  launched = 0;
  hits = 0;
  lost = 0;
  private wait = 0;
  private serial = 0;

  private readonly rack: readonly (typeof RACK)[number][];

  /** easy: 쏠 때 겨눈 표적으로 스스로 날아간다. 여섯 발을 더 싣는다. */
  constructor(private readonly rng: Rng, private readonly easy?: Easy) {
    super();
    this.field = new Compound(rng, ['radar', 'command', 'hangar'], easy && { ...easy, ...MSL.easy });
    this.rack = easy ? [...RACK, ...RACK.slice(0, 6)] : RACK;
  }
  get left(): number {
    return this.rack.length - this.launched;
  }
  get next(): (typeof RACK)[number] | null {
    return this.rack[this.launched] ?? null;
  }
  protected get spent(): boolean {
    return !this.left && !this.missiles.length;
  }
  /** 우리 미사일을 쫓는 요격탄이 남은 시간 */
  get chased(): number | null {
    return this.field.threat(this.missiles.map((m) => m.id));
  }

  fire(): boolean {
    const kind = this.next;
    if (this.over || !kind || this.wait > 0 || this.missiles.length >= MSL.air) return false;
    this.wait = MSL.gap;
    this.launched++;
    this.counter.fired++;
    const s = MSL[kind].start;
    const at = { x: (this.rng() - 0.5) * 160, y: s.y, z: s.z };
    this.missiles.push({ id: this.serial++, ...at, vx: 0, vy: 0, vz: kind === 'cruise' ? -MSL.cruise.fast : -60, alive: true, seen: 0, lockable: true, kind, t: 0, to: { ...this.aim }, from: at, ...(this.easy && { salvo: this.muster(1) }) });
    this.field.events.push({ t: 'launch', at, kind });
    return true;
  }
  /** 저고도 비행을 켜고 끈다 */
  act(): boolean {
    if (this.over) return false;
    this.low = !this.low;
    return true;
  }
  /** 분산: 떠 있는 미사일마다 기만체를 흩뿌린다 */
  alt(): boolean {
    if (this.over || !this.chaff || !this.missiles.length) return false;
    this.chaff--;
    for (const m of this.missiles) for (let i = 0; i < MSL.split; i++) {
      const a = (i / MSL.split) * 6.2832 + this.rng();
      this.decoys.push({ id: this.serial++, x: m.x, y: m.y, z: m.z, vx: m.vx * 0.8 + Math.cos(a) * 26, vy: m.vy * 0.5 + 6 + this.rng() * 10, vz: m.vz * 0.8 + Math.sin(a) * 26, alive: true, seen: 0.9, lockable: true, left: MSL.decoyLife });
    }
    // 쫓아오던 요격탄은 열에 여덟이 기만체를 문다
    for (const s of this.field.sams) {
      if (!this.missiles.some((m) => m.id === s.target) || this.rng() > 0.8) continue;
      const d = this.decoys.slice(-this.missiles.length * MSL.split).sort((p, q) => gap(p, s) - gap(q, s))[0];
      if (d) s.target = d.id;
    }
    return true;
  }

  step(dt: number): void {
    this.time += dt;
    this.wait -= dt;
    for (const m of this.missiles) {
      m.t += dt;
      if (m.kind === 'cruise') this.cruise(m, dt);
      else this.fall(m, dt);
      if (m.t > MSL.detect) this.field.alarm();
    }
    for (const d of this.decoys) {
      d.left -= dt;
      d.vy -= 9 * dt;
      d.x += d.vx * dt;
      d.y += d.vy * dt;
      d.z += d.vz * dt;
    }
    this.decoys = this.decoys.filter((d) => d.alive && d.left > 0 && d.y > 0);
    this.field.step(dt, [...this.missiles, ...this.decoys]);
    this.missiles = this.missiles.filter((m) => {
      if (!m.alive) {
        this.lost++;
        this.field.events.push({ t: 'down', at: { x: m.x, y: m.y, z: m.z }, kind: m.kind });
        this.tally('down', m.salvo);
        return false;
      }
      if (m.y > 0.5) return true;
      const { easy } = this;
      const hit = this.strike({ x: m.x, y: 0, z: m.z }, MSL.blast * (easy?.blast ?? 1), MSL.damage * (m.kind === 'ballistic' ? 1.5 : 1) * (easy?.damage ?? 1), true);
      if (hit) this.hits++;
      this.tally(hit ? 'hit' : 'miss', m.salvo);
      return false;
    });
    this.settle();
  }
  private cruise(m: Missile, dt: number): void {
    const { cruise: c } = MSL;
    const aim = this.easy ? m.to : this.aim;
    const flat = Math.hypot(aim.x - m.x, aim.z - m.z);
    const speed = this.low ? c.slow : c.fast;
    // 표적 앞에서는 조준점으로 곧장 내리꽂는다
    const dive = flat < c.dive;
    const y = dive ? aim.y : this.low ? c.low : c.high;
    const want = dive ? sub(aim, m) : { x: ((aim.x - m.x) / flat) * speed, y: clamp((y - m.y) * 2.2, -70, 40), z: ((aim.z - m.z) / flat) * speed };
    const d = turnToward(unit({ x: m.vx, y: m.vy, z: m.vz }), want, (dive ? c.turn * 2.6 : c.turn) * dt);
    [m.vx, m.vy, m.vz] = [d.x * speed, d.y * speed, d.z * speed];
    m.x += m.vx * dt;
    m.y += m.vy * dt;
    m.z += m.vz * dt;
    m.seen = clamp((m.y - 6) / 60, 0.05, 1) * 0.5;
    m.lockable = m.y > 18;
    // 표적을 지나쳐 버렸으면 땅으로 떨어진다
    if (m.t > 16) m.y -= 40 * dt;
  }
  private fall(m: Missile, dt: number): void {
    const { ballistic: b } = MSL;
    // 꼭대기를 넘기 전까지만 표적 지시를 따라간다
    if (!this.easy && m.t < b.flight * 0.7) for (const k of ['x', 'z'] as const) m.to[k] += (this.aim[k] - m.to[k]) * damp(1.6, dt);
    const p = arc(m.from, m.to, b.apex, Math.min(1, m.t / b.flight));
    [m.vx, m.vy, m.vz] = [(p.x - m.x) / dt, (p.y - m.y) / dt, (p.z - m.z) / dt];
    Object.assign(m, p);
    m.lockable = m.t > b.flight * 0.45;
    m.seen = m.lockable ? 0.25 : 0;
    if (m.t >= b.flight) m.y = 0;
  }
}
/** 가장 가까운 표적까지(m) */
export const toBase = (p: Mover): number => Math.hypot(p.x - BASE.x, p.z - BASE.z);
