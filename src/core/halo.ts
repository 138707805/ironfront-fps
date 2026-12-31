import { Crisis, type CrisisEvent } from './crisis';
import { PlaneHit, type HitEvent } from './drophit';
import { clamp, lerp, smooth, type Rng } from './math';

/** 고고도 강하 저개방: 수송기 안에서 시작해 직접 뛰어내리고, 고도계를 보며 손으로 산개한다. */
export const HALO = {
  /** 기내: 대기가 끝나는 때, 램프가 열리기 시작하고 다 열리는 때, 초록 불, 끝내 떠밀리는 때(초) */
  lead: 1.6,
  ramp: [1, 3.4],
  green: 9.2,
  shove: 13,
  speed: 22,
  /** 주 낙하산이 펴지기까지와 예비 낙하산이 펴지기까지(초) */
  open: 1.5,
  reserve: 0.8,
  /** 고도계의 초록 띠(땅에서 m): 이 안에서 펴야 숨고 산다 */
  band: [150, 330],
  /** 이보다 높이 펴면 낙하산이 방공망에 드러난다 */
  early: 430,
  /** 여기까지 펴지 않으면 고도 경고가 다급해진다 */
  low: 210,
  /** 자유 낙하 중 몸으로 흐르는 가속도와 저항: 초당 15m쯤 */
  track: 6.6,
  slip: 0.44,
  /** 찢긴 주 낙하산에 매달린 하강 속도와 빙빙 도는 빠르기 */
  torn: 40,
  spin: 2.6,
  /** 주 낙하산이 찢기는 확률 */
  fault: 0.3,
  /** 이보다 빠르게 닿으면 살지 못한다(m/s) */
  fatal: 21,
  /** 고도계가 울리는 간격(초): 띠 위와 띠 안, 띠 아래 */
  beep: [0, 0.8, 0.28],
} as const;
const H = HALO;
export type HaloPhase = 'cabin' | 'freefall' | 'canopy' | 'reserve' | 'ground' | 'exfil';
export type Verdict = 'high' | 'ok' | 'low';
/** 지금 펴면 어떤지 */
export const verdictOf = (alt: number): Verdict => (alt > H.band[1] ? 'high' : alt >= H.band[0] ? 'ok' : 'low');
export type HaloEvent =
  | { t: 'ramp' | 'green' | 'jump' | 'deploy' | 'canopy' | 'fault' | 'reserve' | 'reserved' | 'early' | 'beep' }
  | { t: 'verdict'; at: Verdict }
  | { t: 'hit'; e: HitEvent }
  | { t: 'crisis'; e: CrisisEvent };

export class Halo {
  phase: HaloPhase = 'cabin';
  /** 이 단계에 들어온 뒤의 시간 */
  t = 0;
  ramp = 0;
  green = false;
  /** 주 낙하산과 예비 낙하산이 펴진 정도 0..1 */
  main = 0;
  spare = 0;
  opened = false;
  mainFailed = false;
  reserveLeft = 1;
  /** 줄을 당긴 높이. 아직이면 -1. */
  pulledAt = -1;
  events: HaloEvent[] = [];
  readonly hit = new PlaneHit();
  readonly crisis = new Crisis(this.hit);
  /** 이번 주 낙하산이 찢기는지. 판이 시작될 때 정해진다. */
  faulty: boolean;
  private pullT = 0;
  private spareT = 0;
  private beepT = 0;
  private said: Verdict = 'high';

  constructor(rng: Rng) {
    this.faulty = rng() < H.fault;
  }

  /** 하늘에 있는지: 기내 다음부터 땅에 닿기 전까지 */
  get falling(): boolean {
    return this.phase === 'freefall' || this.phase === 'canopy' || this.phase === 'reserve';
  }
  /** 떨어지는 몸을 붙드는 정도 0..1 */
  get canopy(): number {
    return Math.max(this.mainFailed ? 0 : this.main, this.spare);
  }
  /** 찢긴 천에 매달려 빙빙 도는 정도 0..1 */
  get wild(): number {
    return this.mainFailed ? this.main * (1 - this.spare) : 0;
  }
  /** 하강 속도가 향하는 값(m/s): 자유 낙하 free, 낙하산을 편 뒤 sink */
  sink(free: number, sink: number): number {
    return lerp(lerp(free, H.torn, this.wild), sink, this.canopy);
  }
  private enter(to: HaloPhase): void {
    this.phase = to;
    this.t = 0;
  }

  /** 램프에서 뛴다. 초록 불 전이면 false. */
  jump(force = false): boolean {
    if (this.phase !== 'cabin' || (!this.green && !force)) return false;
    this.green = true;
    this.ramp = 1;
    this.enter('freefall');
    this.events.push({ t: 'jump' });
    return true;
  }
  /** 주 낙하산을 편다. alt: 땅에서 잰 높이. 한 번뿐이다. */
  open(alt: number): boolean {
    if (this.phase !== 'freefall' || this.opened) return false;
    this.opened = true;
    this.pulledAt = alt;
    this.events.push({ t: 'deploy' });
    if (alt > H.early) this.events.push({ t: 'early' });
    return true;
  }
  /** 예비 낙하산. 주 낙하산이 찢겼거나 아직 펴지 않았을 때 한 번만 편다. */
  pull(): boolean {
    if (this.phase !== 'freefall' || !this.reserveLeft || (this.opened && !this.mainFailed)) return false;
    this.reserveLeft = 0;
    this.enter('reserve');
    this.events.push({ t: 'reserve' });
    return true;
  }
  /** 주 낙하산이 찢긴다. 이미 폈으면 펴진 채로, 아니면 펴는 순간. */
  tear(): boolean {
    if (this.mainFailed || this.phase === 'cabin' || !this.falling || this.reserveLeft === 0) return false;
    this.faulty = true;
    if (!this.opened) return true;
    if (this.phase === 'canopy') this.enter('freefall');
    this.mainFailed = true;
    this.events.push({ t: 'fault' });
    return true;
  }
  /** 낙하산이 다 펴진 채로 건너뛴다 (자동 검증용) */
  hang(): void {
    Object.assign(this, { green: true, ramp: 1, opened: true, faulty: false, main: 1, pullT: H.open, pulledAt: H.band[1] });
    if (this.phase !== 'canopy') this.enter('canopy');
  }
  /** 땅에 닿았다 */
  land(): void {
    this.enter('ground');
    this.main = this.spare = 0;
  }
  exfil(): void {
    if (this.phase === 'ground') this.enter('exfil');
  }

  step(dt: number, alt: number): void {
    this.t += dt;
    if (this.phase === 'cabin') return this.ride(dt);
    if (!this.falling) return;
    this.crisis.step(dt, false);
    if (this.opened) this.pullT += dt;
    // 찢긴 천은 다 펴지지 못하고 펄럭인다
    this.main = this.opened ? smooth(0.2, H.open, this.pullT) * (this.mainFailed ? 1 - this.spare * 0.9 : 1) : 0;
    if (this.opened && this.faulty && !this.mainFailed && this.pullT >= H.open * 0.62) {
      this.mainFailed = true;
      this.events.push({ t: 'fault' });
    }
    if (this.phase === 'freefall' && this.opened && !this.mainFailed && this.main >= 1) {
      this.enter('canopy');
      this.events.push({ t: 'canopy' });
    }
    if (this.phase === 'reserve') {
      const was = this.spare;
      this.spareT += dt;
      this.spare = smooth(0.1, H.reserve, this.spareT);
      if (was < 1 && this.spare >= 1) this.events.push({ t: 'reserved' });
    }
    if (this.canopy > 0.5) return;
    const at = verdictOf(alt);
    if (at !== this.said) {
      this.said = at;
      this.events.push({ t: 'verdict', at });
    }
    const gap = alt < H.low ? H.beep[2] : at === 'high' ? 0 : H.beep[1];
    if (gap && (this.beepT -= dt) <= 0) {
      this.beepT = gap;
      this.events.push({ t: 'beep' });
    }
  }
  private ride(dt: number): void {
    const was = this.t - dt;
    this.ramp = smooth(...H.ramp, this.t);
    if (was < H.ramp[0] && this.t >= H.ramp[0]) this.events.push({ t: 'ramp' });
    if (!this.green && this.t >= H.green) {
      this.green = true;
      this.events.push({ t: 'green' });
    }
    // 대기가 끝나야 맞는다. 떠미는 때도 PlaneHit이 정한다.
    const live = clamp(this.t - H.lead, 0, dt);
    if (live <= 0) return;
    for (const e of this.hit.step(live, { phase: 'plane', green: this.green })) {
      this.events.push({ t: 'hit', e });
      if (e === 'bail') this.jump(true);
    }
    for (const e of this.crisis.step(live, this.phase === 'cabin')) this.events.push({ t: 'crisis', e });
    if (this.t >= H.shove) this.jump(true);
  }
}
