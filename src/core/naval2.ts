import { clamp, damp, wrapAngle, type Rng, type Vec3 } from './math';
import { ahead, Body, ECHO, Echoes, flat, Quarters, relative, swing, yawOf, type NavalRules, type Spot } from './navalop';

/** 제2막 「물 밑의 그림자」의 국면 */
export const ESCORT_PHASES = ['listen', 'hunter', 'pack', 'clear'] as const;
export type EscortPhase = (typeof ESCORT_PHASES)[number];

/** 구축함의 움직임: 빠르기(m/s), 조용히 들을 수 있는 빠르기, 빠르기를 바꾸는 힘, 트는 빠르기 */
export const SHIP = { slow: 3, fast: 25, quiet: 12, accel: 7, turn: 0.34, r: 26 } as const;
/** 속력 텔레그래프의 네 칸: 이름과 그때의 빠르기(m/s). 순항은 물속 소리를 들을 수 있는 가장 빠른 빠르기다. */
export const TELEGRAPH = [{ id: 'astern', name: '후진', v: -6 }, { id: 'stop', name: '정지', v: 0 }, { id: 'cruise', name: '순항', v: 11 }, { id: 'ahead', name: '전진', v: SHIP.fast }] as const;
/** 수송선단: 가는 빠르기, 자리(옆, 뒤), 버티는 어뢰 수, 이만큼 잃으면 진다 */
export const CONVOY = { speed: 6.5, slots: [[-130, -120], [130, -120], [-130, 150], [130, 150]], hp: 2, lose: 2, r: 30 } as const;
/** 수동 소나: 듣는 거리, 다 들었을 때의 신뢰도, 오르는 빠르기. 거리는 이 신뢰도부터 짐작한다. */
export const PASSIVE = { range: 2300, cap: 0.62, rate: 0.075, guess: 0.34 } as const;
/** 능동 소나: 닿는 거리, 다시 쏘기까지, 내 자리가 드러나는 시간 */
export const ACTIVE = { range: 1450, reload: 5.5, exposed: 9, wave: 760 } as const;
/** 접촉: 쏠 수 있는 신뢰도, 잊는 빠르기, 신뢰도가 0일 때의 오차(m) */
export const CONTACT = { solid: 0.5, fade: 0.028, error: 300 } as const;
/** 헬기 「쇠제비」: 나는 빠르기, 소나를 담그는 시간과 반지름, 나갈 수 있는 수, 갑판에서 쉬는 시간 */
export const HELO = { speed: 62, dip: 7.5, range: 520, trips: 5, rest: 7, y: 42 } as const;
/** 대잠 어뢰: 빠르기, 스스로 찾는 반지름, 헬기가 이끌 때의 반지름, 달리는 시간 */
export const FISH = { ammo: 7, speed: 40, seek: 175, guided: 330, turn: 1.5, life: 60, reload: 2.6, r: 17 } as const;
/** 폭뢰: 묶음 수와 한 묶음의 발 수, 가라앉는 빠르기, 잡는 반지름, 바로 위로 치는 거리 */
export const CHARGE = { ammo: 5, n: 6, sink: 22, r: 62, reach: 240, reload: 3.2, damage: 60 } as const;
/** 기만기: 수, 다시 던지기까지, 떠 있는 시간, 꾀는 거리와 확률 */
export const NOISE = { ammo: 6, reload: 3, life: 14, range: 620, sure: 0.9 } as const;
/** 적 잠수함 「늪뱀」. foil: 헬기가 이끌지 않는 어뢰를 속이는 기만기의 수와 거리. */
export const VIPER = { hp: 100, speed: 8.5, flee: 12, fire: 760, hold: 470, every: 22, first: 9, r: 16, foil: 1, foilAt: 95 } as const;
/** 적 어뢰: 빠르기, 트는 빠르기, 달리는 시간, 배에 주는 피해, 달리는 깊이 */
export const EEL = { speed: 25, turn: 0.34, life: 46, damage: 34, holes: 1, y: 7 } as const;
/** 대잠 로켓: 묶음 수, 다시 쏘기까지, 닿는 거리와 빠르기, 한 묶음의 발 수와 흩어지는 반지름, 잠수함에 주는 피해의 비율, 어뢰를 터뜨리는 반지름 */
export const ROCKET = { ammo: 4, reload: 6, range: 1150, speed: 150, n: 6, fan: 28, power: 0.5, guard: 48 } as const;
/** 선단 회피 기동: 이어지는 시간, 다시 명령하기까지, 지그재그의 폭과 주기, 밖으로 벌어지는 폭, 어뢰를 떨쳐 보는 거리와 그 확률 */
export const EVADE = { sec: 18, reload: 34, weave: 46, period: 9, spread: 50, near: 170, shake: 0.7 } as const;
/** 호위 구역: 선단 한가운데에서의 반지름, 막아설 자리까지의 거리, 부채꼴의 반각 */
export const ZONE = { r: 430, stand: 340, half: 0.5 } as const;

export interface Viper extends Vec3 {
  id: number;
  name: string;
  yaw: number;
  v: number;
  hp: number;
  state: 'stalk' | 'flee' | 'sunk';
  /** 상태를 지킨 시간 */
  t: number;
  fireT: number;
  /** 끼고 도는 쪽 */
  side: number;
  foil: number;
  /** 추정 자리가 어긋난 쪽 */
  bias: number;
}
export interface Contact {
  id: number;
  name: string;
  conf: number;
  /** 추정한 자리. 신뢰도가 오를수록 진짜에 다가간다. */
  at: Vec3;
  by: 'passive' | 'active' | 'dip';
  /** 거리까지 짐작하는지 */
  ranged: boolean;
}
export interface Cargo extends Spot {
  id: number;
  name: string;
  yaw: number;
  hp: number;
  /** 가라앉기 시작한 뒤의 시간. 떠 있으면 -1. */
  sink: number;
}
export interface Fish extends Vec3 {
  id: number;
  yaw: number;
  t: number;
  /** 우리 것이면 노리는 접촉, 적의 것이면 노리는 배(0이면 구축함) */
  target: number;
  at: Vec3;
  lure: Vec3 | null;
  tried: number;
  /** 표적을 스스로 잡았는지 */
  hot: boolean;
  /** 회피하는 수송선을 놓칠지 이미 가렸는지 */
  shook?: boolean;
}
/** 포물선으로 날아가는 대잠 로켓 */
export interface Rocket extends Vec3 {
  id: number;
  from: Vec3;
  to: Spot;
  t: number;
  sec: number;
  deep: number;
}
export type EscortEvent =
  | { t: 'phase'; phase: EscortPhase }
  | { t: 'whisper'; yaw: number }
  | { t: 'ping'; n: number; dist: number }
  | { t: 'mode'; mode: 'passive' | 'active' }
  | { t: 'helo'; step: HeloStep; found?: boolean }
  | { t: 'torp'; at: Vec3 }
  | { t: 'charges'; at: Vec3 }
  | { t: 'deep'; at: Vec3 }
  | { t: 'dry'; what: 'torp' | 'charge' | 'noise' | 'helo' | 'rocket' }
  | { t: 'quarters' }
  | { t: 'rocket'; at: Vec3; eel: boolean }
  | { t: 'stopped'; at: Vec3 }
  | { t: 'evade' }
  | { t: 'evaded'; ship: Cargo }
  | { t: 'telegraph'; no: number }
  | { t: 'nofix' }
  | { t: 'boom'; at: Vec3 }
  | { t: 'subhit'; sub: Viper }
  | { t: 'foiled'; at: Vec3 }
  | { t: 'subdown'; sub: Viper; left: number }
  | { t: 'hostile'; fish: Fish; yaw: number }
  | { t: 'noise'; at: Vec3 }
  | { t: 'lured'; at: Vec3 }
  | { t: 'dodged' }
  | { t: 'cargohit'; ship: Cargo }
  | { t: 'cargolost'; ship: Cargo }
  | { t: 'hurt'; at: Vec3; by: 'torp' }
  | { t: 'done' }
  | { t: 'fail'; why: string };
export type HeloStep = 'deck' | 'out' | 'dip' | 'back';

/** 제2막의 규칙. 구축함을 몰며 선단 밑의 잠수함을 찾아 잡는다. */
export class Escort implements NavalRules {
  readonly act = 2;
  time = 0;
  phase: EscortPhase = 'listen';
  failed: string | null = null;
  /** order: 텔레그래프의 칸. null이면 lever로 빠르기를 정한다. */
  readonly me = { x: 0, y: 0, z: 0, yaw: 0, v: 9, turn: 0, lever: 0.35, order: 2 as number | null };
  /** 보고 있는 쪽. 경보 화살표가 이것을 기준으로 돈다. */
  readonly aim = { yaw: 0 };
  readonly quarters = new Quarters();
  readonly echoes = new Echoes();
  readonly body = new Body();
  /** evade: 회피 기동이 남은 시간, wait: 다시 명령하기까지, wide: 벌어진 정도 0..1, guard: 막아설 방위 */
  readonly convoy = { x: 0, z: 0, evade: 0, wait: 0, wide: 0, guard: 0 };
  readonly ships: Cargo[] = CONVOY.slots.map(([x, z], i) => ({ id: i + 1, name: ['한결호', '너울호', '등대호', '바람호'][i]!, x, z, yaw: 0, hp: CONVOY.hp, sink: -1 }));
  subs: Viper[] = [];
  readonly contacts = new Map<number, Contact>();
  mode: 'passive' | 'active' = 'passive';
  pingT = 0;
  /** 능동 소나 물결의 반지름. 없으면 -1. */
  wave = -1;
  exposed = 0;
  fish: Fish[] = [];
  eels: Fish[] = [];
  charges: (Vec3 & { deep: number; power?: number })[] = [];
  flights: Rocket[] = [];
  rockets: number = ROCKET.ammo;
  rocketT = 0;
  noises: (Vec3 & { t: number; no: number })[] = [];
  torps: number = FISH.ammo;
  racks: number = CHARGE.ammo;
  decoys: number = NOISE.ammo;
  private armT = 0;
  private noiseT = 0;
  readonly helo = { step: 'deck' as HeloStep, x: 0, y: 8, z: 0, yaw: 0, t: 0, trips: HELO.trips as number, to: { x: 0, z: 0 } as Spot };
  events: EscortEvent[] = [];
  private next = 10;
  private restT = 0;
  readonly tally = { torps: 0, racks: 0, pings: 0, dips: 0, sunk: 0, lured: 0, rockets: 0, stopped: 0, evades: 0 };

  constructor(private readonly rng: Rng) {
    this.me.z = -330;
  }
  get over(): boolean {
    return this.phase === 'clear' || !!this.failed;
  }
  get hp(): number {
    return this.body.hp;
  }
  get alive(): Viper[] {
    return this.subs.filter((s) => s.state !== 'sunk');
  }
  get afloat(): Cargo[] {
    return this.ships.filter((s) => s.sink < 0);
  }
  /** 가장 미더운 접촉 */
  get contact(): Contact | null {
    return [...this.contacts.values()].sort((a, b) => b.conf - a.conf)[0] ?? null;
  }
  /** 조용할수록 잘 들린다 0..1 */
  get hush(): number {
    return 1 - clamp((this.me.v - SHIP.quiet) / (SHIP.fast - SHIP.quiet), 0, 1) * 0.8;
  }
  /** 가장 가까운 적 어뢰 */
  get danger(): (Fish & { dist: number }) | null {
    return this.eels.filter((e) => !e.lure).map((e) => ({ ...e, dist: flat(e, this.me) })).sort((a, b) => a.dist - b.dist)[0] ?? null;
  }

  /** 제 표적에 가장 먼저 닿을 적 어뢰. gap: 그 표적까지의 거리, name: 표적의 이름 */
  get incoming(): (Fish & { gap: number; name: string }) | null {
    return this.eels.filter((e) => !e.lure).map((e) => {
      const ship = e.target ? this.ships[e.target - 1]! : null;
      return { ...e, gap: flat(e, ship ?? this.me), name: ship?.name ?? '새벽별' };
    }).sort((a, b) => a.gap - b.gap)[0] ?? null;
  }
  /** 선단의 한가운데 */
  get hub(): Spot {
    return { x: this.convoy.x, z: this.convoy.z + 15 };
  }
  /** 막아설 자리: 선단과 위협 사이 */
  get station(): Spot {
    return ahead(this.hub, this.convoy.guard, ZONE.stand);
  }
  /** 텔레그래프의 지금 칸. 손잡이로 정한 빠르기면 가장 가까운 칸. */
  get order(): number {
    const { order, v } = this.me;
    return order ?? TELEGRAPH.reduce((best, s, i) => (Math.abs(s.v - v) < Math.abs(TELEGRAPH[best]!.v - v) ? i : best), 0);
  }

  steer(turn: number, lever: number): void {
    this.helm(turn);
    this.me.lever = clamp(lever, 0, 1);
    this.me.order = null;
  }
  helm(turn: number): void {
    this.me.turn = clamp(turn, -1, 1);
  }
  /** 텔레그래프를 그 칸으로 돌린다. 이미 그 칸이면 false. */
  telegraph(no: number): boolean {
    const to = clamp(Math.round(no), 0, TELEGRAPH.length - 1);
    if (this.over || this.me.order === to) return false;
    this.me.order = to;
    this.events.push({ t: 'telegraph', no: to });
    return true;
  }

  /* ---------- 소나 ---------- */
  listen(): void {
    if (this.mode === 'passive') return;
    this.mode = 'passive';
    this.events.push({ t: 'mode', mode: 'passive' });
  }
  /** 능동 소나 한 번. 자리가 드러나고, 가까운 잠수함은 달아나며 쏜다. */
  ping(): boolean {
    if (this.over || this.pingT > 0) return false;
    if (this.mode !== 'active') {
      this.mode = 'active';
      this.events.push({ t: 'mode', mode: 'active' });
    }
    this.pingT = ACTIVE.reload;
    this.wave = 0;
    this.exposed = ACTIVE.exposed;
    this.tally.pings++;
    this.echoes.ping(this.me, ACTIVE.wave, ACTIVE.range, [...this.alive.map((s) => ({ x: s.x, z: s.z, kind: 'sub' as const })), ...this.eels.map((e) => ({ x: e.x, z: e.z, kind: 'eel' as const })), ...this.afloat.map((s) => ({ x: s.x, z: s.z, kind: 'ship' as const }))]);
    let n = 0;
    let dist = Infinity;
    for (const s of this.alive) {
      const d = flat(s, this.me);
      if (d > ACTIVE.range) continue;
      n++;
      dist = Math.min(dist, d);
      this.hear(s, 1, 'active');
      s.state = 'flee';
      s.t = 0;
      if (s.fireT < VIPER.every * 0.6 && d < 1100) {
        s.fireT = VIPER.every;
        this.bite(s, 0);
      }
    }
    this.events.push({ t: 'ping', n, dist: n ? dist : 0 });
    return true;
  }
  private hear(s: Viper, conf: number, by: Contact['by']): void {
    const was = this.contacts.get(s.id);
    const c: Contact = was ?? { id: s.id, name: `접촉 ${s.id - 9}`, conf: 0, at: { x: s.x, y: -s.y, z: s.z }, by, ranged: false };
    if (!was) this.contacts.set(s.id, c);
    if (conf >= c.conf) c.by = by;
    c.conf = Math.max(c.conf, conf);
  }
  private track(dt: number): void {
    this.pingT = Math.max(0, this.pingT - dt);
    this.exposed = Math.max(0, this.exposed - dt);
    if (this.wave >= 0 && (this.wave += ACTIVE.wave * dt) > ACTIVE.range * 1.15) this.wave = -1;
    for (const s of this.alive) {
      const d = flat(s, this.me);
      const c = this.contacts.get(s.id);
      if (this.mode === 'passive' && d < PASSIVE.range && (c?.conf ?? 0) < PASSIVE.cap) {
        const gain = PASSIVE.rate * this.hush * (1.15 - d / PASSIVE.range) * (s.state === 'flee' ? 1.6 : 1);
        this.hear(s, Math.min(PASSIVE.cap, (c?.conf ?? 0.04) + (gain + CONTACT.fade) * dt), 'passive');
        if (!c) this.events.push({ t: 'whisper', yaw: yawOf(this.me, s) });
      }
      if (this.helo.step === 'dip' && flat(this.helo, s) < HELO.range) this.hear(s, 1, 'dip');
    }
    for (const [id, c] of this.contacts) {
      const s = this.subs.find((x) => x.id === id)!;
      if (s.state === 'sunk' || (c.conf -= CONTACT.fade * dt) <= 0) {
        this.contacts.delete(id);
        continue;
      }
      c.ranged = c.conf >= PASSIVE.guess;
      // 어긋난 만큼은 신뢰도가 오르며 줄고, 방위는 거리보다 먼저 맞는다
      const miss = (1 - c.conf) * CONTACT.error;
      const line = yawOf(this.me, s);
      const p = ahead(s, line, Math.cos(s.bias) * miss);
      const q = ahead(p, line + Math.PI / 2, Math.sin(s.bias) * miss * 0.35);
      const k = damp(3, dt);
      c.at = { x: c.at.x + (q.x - c.at.x) * k, y: s.y, z: c.at.z + (q.z - c.at.z) * k };
    }
  }

  /* ---------- 헬기 ---------- */
  sendHelo(): boolean {
    const { helo } = this;
    if (this.over || helo.step !== 'deck' || helo.t > 0) return false;
    if (!helo.trips) {
      this.events.push({ t: 'dry', what: 'helo' });
      return false;
    }
    const c = this.contact;
    helo.to = c ? { x: c.at.x, z: c.at.z } : ahead(this.convoy, 0, 520);
    helo.trips--;
    Object.assign(helo, { step: 'out', x: this.me.x, y: 10, z: this.me.z, t: 0 });
    this.events.push({ t: 'helo', step: 'out' });
    return true;
  }
  private hover(dt: number): void {
    const { helo, me } = this;
    if (helo.step === 'deck') {
      helo.t = Math.max(0, helo.t - dt);
      Object.assign(helo, ahead(me, me.yaw + Math.PI, 46), { y: 10, yaw: me.yaw });
      return;
    }
    if (helo.step === 'dip') {
      helo.t += dt;
      helo.y += (17 - helo.y) * damp(1.6, dt);
      const found = this.alive.find((s) => flat(s, helo) < HELO.range);
      // 물어 온 것이 있으면 그 위를 따라간다
      if (found) Object.assign(helo, { x: helo.x + clamp(found.x - helo.x, -9 * dt, 9 * dt), z: helo.z + clamp(found.z - helo.z, -9 * dt, 9 * dt) });
      if (helo.t < HELO.dip) return;
      helo.step = 'back';
      this.events.push({ t: 'helo', step: 'back', found: !!found });
      return;
    }
    const to = helo.step === 'out' ? helo.to : ahead(me, me.yaw + Math.PI, 46);
    const d = flat(helo, to);
    const go = Math.min(d, HELO.speed * dt);
    if (d > 1) helo.yaw = swing(helo.yaw, yawOf(helo, to), 2.4 * dt);
    if (d > 0.01) Object.assign(helo, { x: helo.x + ((to.x - helo.x) / d) * go, z: helo.z + ((to.z - helo.z) / d) * go });
    helo.y += ((helo.step === 'back' && d < 90 ? 10 : HELO.y) - helo.y) * damp(1.4, dt);
    if (d > 6) return;
    if (helo.step === 'out') {
      Object.assign(helo, { step: 'dip', t: 0 });
      this.tally.dips++;
      const found = this.alive.some((s) => flat(s, helo) < HELO.range);
      this.events.push({ t: 'helo', step: 'dip', found });
    } else {
      Object.assign(helo, { step: 'deck', t: HELO.rest });
      this.events.push({ t: 'helo', step: 'deck' });
    }
  }

  /* ---------- 공격 ---------- */
  /** 바로 위면 폭뢰, 멀면 어뢰. 쏜 것의 이름을 돌려준다. */
  attack(): 'torp' | 'charge' | null {
    if (this.over || this.armT > 0) return null;
    const c = this.contact;
    if (!c || c.conf < CONTACT.solid) {
      this.events.push({ t: 'nofix' });
      return null;
    }
    const d = flat(c.at, this.me);
    if (d < CHARGE.reach && this.racks) return this.drop(c.at) ? 'charge' : null;
    if (!this.torps) {
      this.events.push({ t: 'dry', what: 'torp' });
      return null;
    }
    const at = ahead(this.me, this.me.yaw + 0.5, 20);
    this.fish.push({ id: this.next++, x: at.x, y: -4, z: at.z, yaw: yawOf(at, c.at), t: 0, target: c.id, at: { ...c.at }, lure: null, tried: 0, hot: false });
    this.torps--;
    this.armT = FISH.reload;
    this.tally.torps++;
    this.events.push({ t: 'torp', at: { x: at.x, y: 2, z: at.z } });
    return 'torp';
  }
  private drop(at: Vec3): boolean {
    this.racks--;
    this.armT = CHARGE.reload;
    this.tally.racks++;
    // 배꼬리에서 접촉 쪽으로 던져 자리를 에워싼다
    for (let i = 0; i < CHARGE.n; i++) {
      const p = ahead(at, (i / CHARGE.n) * Math.PI * 2, 34);
      this.charges.push({ x: p.x, y: 12 + i * 5, z: p.z, deep: at.y });
    }
    this.events.push({ t: 'charges', at: { ...at, y: 0 } });
    return true;
  }
  decoy(): boolean {
    if (this.over || this.noiseT > 0) return false;
    if (!this.decoys) {
      this.events.push({ t: 'dry', what: 'noise' });
      return false;
    }
    this.decoys--;
    this.noiseT = NOISE.reload;
    const p = ahead(this.me, this.me.yaw + Math.PI, 60);
    const at = { x: p.x, y: -8, z: p.z };
    this.noises.push({ ...at, t: 0, no: this.next++ });
    this.events.push({ t: 'noise', at });
    return true;
  }
  /** 대잠 로켓 한 묶음: 다가오는 어뢰가 먼저, 없으면 또렷한 접촉 */
  rocket(): boolean {
    if (this.over || this.rocketT > 0) return false;
    const { me, contact: c } = this;
    const eel = this.eels.filter((e) => !e.lure && flat(e, me) < ROCKET.range).sort((a, b) => flat(a, me) - flat(b, me))[0];
    const sub = c && c.conf >= CONTACT.solid && flat(c.at, me) < ROCKET.range ? c.at : null;
    if (!this.rockets) this.events.push({ t: 'dry', what: 'rocket' });
    if ((!eel && !sub) || !this.rockets) return false;
    const bow = ahead(me, me.yaw, 46);
    const from = { x: bow.x, y: 11, z: bow.z };
    let sec = 0;
    let to: Spot = eel ?? sub!;
    // 달리는 어뢰는 떨어질 때의 자리를 앞질러 겨눈다
    for (let i = 0; i < 3; i++) {
      sec = 0.8 + flat(from, to) / ROCKET.speed;
      if (eel) to = ahead(eel, eel.yaw, EEL.speed * (sec + EEL.y / CHARGE.sink));
    }
    for (let i = 0; i < ROCKET.n; i++) this.flights.push({ id: this.next++, ...from, from, to: ahead(to, (i / ROCKET.n) * Math.PI * 2, ROCKET.fan), t: -i * 0.08, sec, deep: eel ? EEL.y : sub!.y });
    this.rockets--;
    this.rocketT = ROCKET.reload;
    this.tally.rockets++;
    this.events.push({ t: 'rocket', at: from, eel: !!eel });
    return true;
  }
  private soar(dt: number): void {
    this.flights = this.flights.filter((r) => {
      const k = (r.t += dt) / r.sec;
      if (k >= 1) return void this.charges.push({ x: r.to.x, y: 0, z: r.to.z, deep: r.deep, power: ROCKET.power });
      if (k > 0) Object.assign(r, { x: r.from.x + (r.to.x - r.from.x) * k, y: r.from.y * (1 - k) + 9.8 * 2 * r.sec * r.sec * k * (1 - k), z: r.from.z + (r.to.z - r.from.z) * k });
      return true;
    });
  }

  /* ---------- 선단 회피 기동 ---------- */
  /** 선단에 지그재그로 흩어지라고 명령한다 */
  evade(): boolean {
    const { convoy } = this;
    if (this.over || convoy.wait > 0) return false;
    Object.assign(convoy, { evade: EVADE.sec, wait: EVADE.reload });
    this.tally.evades++;
    this.events.push({ t: 'evade' });
    return true;
  }
  private flock(dt: number): void {
    const { convoy } = this;
    convoy.z -= CONVOY.speed * dt;
    convoy.evade = Math.max(0, convoy.evade - dt);
    convoy.wait = Math.max(0, convoy.wait - dt);
    convoy.wide = clamp(convoy.wide + (convoy.evade ? dt / 3.5 : -dt / 6), 0, 1);
    const threat = this.incoming ?? this.contact?.at;
    convoy.guard = swing(convoy.guard, threat ? yawOf(this.hub, threat) : 0, 0.7 * dt);
    for (const s of this.ships) {
      if (s.sink >= 0) {
        s.sink += dt;
        continue;
      }
      const [home] = CONVOY.slots[s.id - 1]!;
      const ease = convoy.wide * convoy.wide * (3 - 2 * convoy.wide);
      const x = convoy.x + home + ease * (Math.sign(home) * EVADE.spread + Math.sin((this.time / EVADE.period) * Math.PI * 2 + s.id * 1.3) * EVADE.weave);
      s.yaw = swing(s.yaw, Math.atan2(s.x - x, CONVOY.speed * dt), 0.9 * dt);
      s.x = x;
      s.z -= CONVOY.speed * dt;
    }
  }
  private run(dt: number): void {
    this.fish = this.fish.filter((f) => {
      f.t += dt;
      const led = (s: Viper): boolean => this.helo.step === 'dip' && flat(this.helo, s) < HELO.range;
      const prey = f.lure ? undefined : this.alive.filter((s) => flat(s, f) < (led(s) ? FISH.guided : FISH.seek)).sort((a, b) => flat(a, f) - flat(b, f))[0];
      f.hot = !!prey;
      if (prey && prey.foil && !led(prey) && flat(prey, f) < VIPER.foilAt) {
        prey.foil--;
        const p = ahead(prey, prey.yaw + Math.PI, 70);
        f.lure = { x: p.x, y: -prey.y, z: p.z };
        Object.assign(prey, { state: 'flee', t: 0 });
        this.events.push({ t: 'foiled', at: { ...f.lure } });
      }
      if (f.lure && flat(f, f.lure) < 20) return false;
      // 접촉이 살아 있으면 고쳐 준 자리로, 없으면 그 자리를 맴돈다
      const c = this.contacts.get(f.target);
      if (c) f.at = { ...c.at };
      const to = f.lure ?? prey ?? f.at;
      const circling = !prey && flat(f, to) < 40;
      f.yaw = circling ? wrapAngle(f.yaw + FISH.turn * 0.55 * dt) : swing(f.yaw, yawOf(f, to), FISH.turn * dt);
      Object.assign(f, ahead(f, f.yaw, FISH.speed * dt));
      f.y += (-(prey?.y ?? f.at.y) - f.y) * damp(1.1, dt);
      if (prey && !f.lure && flat(prey, f) < FISH.r) {
        this.wound(prey, VIPER.hp, { x: f.x, y: f.y, z: f.z });
        return false;
      }
      return f.t < FISH.life;
    });
    this.charges = this.charges.filter((c) => {
      c.y -= CHARGE.sink * dt;
      if (c.y > -c.deep) return true;
      const at = { x: c.x, y: c.y, z: c.z };
      this.events.push({ t: 'deep', at });
      for (const s of this.alive) {
        const d = Math.hypot(s.x - c.x, s.z - c.z, s.y - c.deep);
        if (d < CHARGE.r) this.wound(s, CHARGE.damage * (c.power ?? 1) * (1 - (d / CHARGE.r) * 0.6), at);
      }
      // 곁을 달리던 적 어뢰도 함께 터진다
      this.eels = this.eels.filter((e) => {
        if (Math.hypot(e.x - c.x, e.z - c.z, e.y - c.y) > ROCKET.guard) return true;
        this.tally.stopped++;
        this.events.push({ t: 'stopped', at: { x: e.x, y: 0, z: e.z } });
        return false;
      });
      return false;
    });
  }
  wound(s: Viper, n: number, at: Vec3): void {
    if (s.state === 'sunk') return;
    s.hp -= n;
    this.events.push({ t: 'boom', at });
    if (s.hp > 0) {
      Object.assign(s, { state: 'flee', t: 0 });
      return void this.events.push({ t: 'subhit', sub: s });
    }
    Object.assign(s, { state: 'sunk', t: 0, hp: 0 });
    this.contacts.delete(s.id);
    this.tally.sunk++;
    this.events.push({ t: 'subdown', sub: s, left: this.alive.length });
  }

  /* ---------- 적 잠수함과 어뢰 ---------- */
  spawn(side: number, back: number): Viper {
    const s: Viper = { id: this.next++, name: '늪뱀', x: this.convoy.x + side * 900, y: 85 + this.rng() * 50, z: this.convoy.z + back, yaw: -side * 1.2, v: VIPER.speed, hp: VIPER.hp, state: 'stalk', t: 0, fireT: VIPER.first + this.rng() * 5, side, foil: VIPER.foil, bias: this.rng() * Math.PI * 2 };
    this.subs.push(s);
    return s;
  }
  private prowl(s: Viper, dt: number): void {
    s.t += dt;
    if (s.state === 'sunk') {
      s.y = Math.min(400, s.y + 9 * dt);
      return;
    }
    s.fireT -= dt;
    let want = yawOf(s, ahead(this.convoy, Math.PI / 2 * -s.side, VIPER.hold));
    if (s.state === 'flee') {
      want = yawOf(this.me, s);
      s.y = Math.min(175, s.y + 7 * dt);
      if (s.t > 11) Object.assign(s, { state: 'stalk', t: 0 });
    } else s.y += (105 - s.y) * damp(0.1, dt);
    s.v += ((s.state === 'flee' ? VIPER.flee : VIPER.speed) - s.v) * damp(0.7, dt);
    s.yaw = swing(s.yaw, want, 0.3 * dt);
    Object.assign(s, ahead(s, s.yaw, s.v * dt));
    const prey = this.afloat.sort((a, b) => flat(a, s) - flat(b, s))[0];
    if (s.state === 'stalk' && prey && flat(prey, s) < VIPER.fire && s.fireT <= 0) {
      s.fireT = VIPER.every * (0.9 + this.rng() * 0.3);
      this.bite(s, prey.id);
    }
  }
  /** 적 어뢰. target 0은 구축함. */
  bite(s: Spot, target: number): Fish {
    const at = target ? this.ships[target - 1]! : this.me;
    // 앞서가는 배를 보고 앞을 겨눈다
    const v = target ? CONVOY.speed : this.me.v;
    const lead = ahead(at, target ? 0 : this.me.yaw, (flat(s, at) / EEL.speed) * v * 0.85);
    const f: Fish = { id: this.next++, x: s.x, y: -EEL.y, z: s.z, yaw: yawOf(s, lead), t: 0, target, at: { ...lead, y: 0 }, lure: null, tried: 0, hot: false };
    this.eels.push(f);
    this.events.push({ t: 'hostile', fish: f, yaw: yawOf(this.me, s) });
    if (!this.quarters.on) this.alarm();
    return f;
  }
  private alarm(): void {
    if (this.quarters.call(this.time)) this.events.push({ t: 'quarters' });
  }
  private dart(dt: number): void {
    const { me } = this;
    this.eels = this.eels.filter((f) => {
      f.t += dt;
      const prey = f.target ? this.ships[f.target - 1]! : me;
      for (const n of this.noises) {
        if (f.lure || f.tried === n.no || flat(n, f) > NOISE.range) continue;
        f.tried = n.no;
        if (this.rng() > NOISE.sure) continue;
        f.lure = { x: n.x, y: n.y, z: n.z };
        this.tally.lured++;
        this.events.push({ t: 'lured', at: { x: f.x, y: 0, z: f.z } });
      }
      // 지그재그로 꺾는 수송선은 다가온 어뢰를 떨쳐 낼 수 있다
      if (f.target && this.convoy.evade > 0 && !f.lure && !f.shook && flat(f, prey) < EVADE.near) {
        f.shook = true;
        if (this.rng() < EVADE.shake) {
          f.lure = { ...ahead(f, f.yaw + (this.rng() < 0.5 ? 0.55 : -0.55), 900), y: f.y };
          this.events.push({ t: 'evaded', ship: prey as Cargo });
        }
      }
      const to: Spot = f.lure ?? prey;
      f.yaw = swing(f.yaw, yawOf(f, to), EEL.turn * dt);
      Object.assign(f, ahead(f, f.yaw, EEL.speed * dt));
      if (f.t > EEL.life) return false;
      if (f.lure) {
        if (flat(f, f.lure) > 14) return true;
        this.events.push({ t: 'boom', at: { x: f.x, y: -EEL.y, z: f.z } });
        return false;
      }
      if (f.target) {
        const ship = prey as Cargo;
        if (ship.sink >= 0) return false;
        if (flat(f, ship) > CONVOY.r) return true;
        this.holed(ship, { x: f.x, y: 2, z: f.z });
        return false;
      }
      if (flat(f, me) > SHIP.r) return true;
      // 빠르게 크게 꺾는 배 곁은 스쳐 지나간다
      if (Math.abs(me.turn) > 0.7 && me.v > 17 && !f.hot) {
        f.hot = true;
        // 능동 소나로 드러난 배는 어뢰가 놓치지 않는다
        if (this.rng() < (this.exposed > 0 ? 0.25 : 0.55)) {
          this.events.push({ t: 'dodged' });
          return false;
        }
      }
      this.body.hit(EEL.damage, EEL.holes);
      this.events.push({ t: 'hurt', at: { x: f.x, y: 3, z: f.z }, by: 'torp' });
      this.alarm();
      return false;
    });
  }
  private holed(s: Cargo, at: Vec3): void {
    s.hp--;
    this.events.push({ t: 'boom', at });
    if (s.hp > 0) return void this.events.push({ t: 'cargohit', ship: s });
    s.sink = 0;
    this.events.push({ t: 'cargolost', ship: s });
  }

  /* ---------- 흐름 ---------- */
  private enter(phase: EscortPhase): void {
    this.phase = phase;
    this.restT = 0;
    this.events.push({ t: 'phase', phase });
    if (phase === 'hunter') this.spawn(-1, 180);
    if (phase === 'pack') {
      this.fish = [];
      this.spawn(1, -120);
      this.spawn(-1, 420);
      this.helo.trips = Math.min(HELO.trips, this.helo.trips + 2);
      this.torps = Math.min(FISH.ammo, this.torps + 2);
      this.decoys = Math.min(NOISE.ammo, this.decoys + 2);
      this.rockets = Math.min(ROCKET.ammo, this.rockets + 2);
    }
    if (phase !== 'clear') return;
    this.quarters.stand();
    this.events.push({ t: 'done' });
  }
  step(dt: number): void {
    if (this.over) return;
    this.time += dt;
    this.armT = Math.max(0, this.armT - dt);
    this.noiseT = Math.max(0, this.noiseT - dt);
    this.rocketT = Math.max(0, this.rocketT - dt);
    const { me } = this;
    const want = me.order === null ? SHIP.slow + (SHIP.fast - SHIP.slow) * me.lever : TELEGRAPH[me.order]!.v;
    me.v += clamp(want - me.v, -SHIP.accel * dt, SHIP.accel * dt);
    // 느리면 키가 덜 듣지만, 멈춰서도 추진기로 뱃머리는 돌린다
    me.yaw = wrapAngle(me.yaw - me.turn * SHIP.turn * clamp(Math.abs(me.v) / 9, 0.45, 1) * dt);
    Object.assign(me, ahead(me, me.yaw, me.v * dt));
    this.flock(dt);
    for (const s of this.subs) this.prowl(s, dt);
    this.hover(dt);
    this.track(dt);
    this.echoes.step(dt);
    this.quarters.step(dt);
    this.soar(dt);
    this.run(dt);
    this.noises = this.noises.filter((n) => (n.t += dt) < NOISE.life);
    this.dart(dt);
    this.body.step(dt);
    const lost = this.ships.length - this.afloat.length;
    if (this.body.lost || lost >= CONVOY.lose) {
      this.failed = this.body.lost ? 'hull' : 'convoy';
      return void this.events.push({ t: 'fail', why: this.failed });
    }
    if (this.phase === 'listen') {
      if (this.time > 4) this.enter('hunter');
    } else if (!this.alive.length && (this.restT += dt) > 4) this.enter(this.phase === 'hunter' ? 'pack' : 'clear');
  }

  /* ---------- 검증용 ---------- */
  damage(n: number): void {
    this.body.hit(n);
  }
  jump(phase: string): boolean {
    const p = ESCORT_PHASES.find((x) => x === phase);
    if (!p || this.over) return false;
    this.subs = [];
    this.contacts.clear();
    this.fish = [];
    this.eels = [];
    this.flights = [];
    if (p === 'clear') this.tally.sunk = Math.max(this.tally.sunk, 3);
    this.enter(p);
    return true;
  }
  /** 가장 가까운 잠수함을 바로 또렷이 잡는다 */
  reveal(): Contact | null {
    const s = this.alive.sort((a, b) => flat(a, this.me) - flat(b, this.me))[0];
    if (!s) return null;
    this.hear(s, 1, 'dip');
    const c = this.contacts.get(s.id)!;
    c.at = { x: s.x, y: s.y, z: s.z };
    c.ranged = true;
    return c;
  }
  ready(): boolean {
    this.armT = this.pingT = this.noiseT = this.rocketT = 0;
    if (this.helo.step === 'deck') this.helo.t = 0;
    return !!this.reveal();
  }
  /** 소나 화면의 점과 선. 거리를 모르는 접촉은 방위선(k 없음)으로만 뜬다. */
  blips(range: number = ECHO.range): { a: number; k: number | null; kind: 'sub' | 'eel' | 'ship' | 'helo'; conf: number }[] {
    const { me } = this;
    const dot = (p: Spot, kind: 'sub' | 'eel' | 'ship' | 'helo', conf = 1, ranged = true) => ({ a: relative(me, me.yaw, p), k: ranged ? Math.min(1, flat(p, me) / range) : null, kind, conf });
    return [
      ...[...this.contacts.values()].map((c) => dot(c.at, 'sub', c.conf, c.ranged)),
      ...this.eels.filter((e) => !e.lure && flat(e, me) < 1200).map((e) => dot(e, 'eel')),
      ...this.afloat.map((s) => dot(s, 'ship')),
      ...(this.helo.step === 'deck' ? [] : [dot(this.helo, 'helo')]),
    ];
  }
  record(): Record<string, number> {
    return { sec: this.time, ...this.tally, saved: this.afloat.length, hp: Math.ceil(this.hp), flood: Math.round(this.body.flood * 100) };
  }
}
