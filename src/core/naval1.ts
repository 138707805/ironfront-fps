import { gap, unit } from './flight';
import { clamp, dirFromAngles, wrapAngle, type Rng, type Vec3 } from './math';
import { ahead, Body, flat, Quarters, relative, swing, yawOf, type NavalRules } from './navalop';

/** 제1막 「해협 돌파」의 국면 */
export const STRAIT_PHASES = ['sweep', 'boats', 'frigates', 'flag', 'clear'] as const;
export type StraitPhase = (typeof STRAIT_PHASES)[number];

/** 구축함 「새벽별」 */
export const DAWN = {
  /** 앞으로 가는 빠르기(m/s), 키를 끝까지 꺾었을 때 트는 각과 그 빠르기, 맞는 반지름 */
  speed: 11, helm: 0.34, turn: 0.13, r: 34,
  /** 함교의 눈높이와, 뱃머리에서 포탑까지 */
  eye: 21, gun: 47, muzzle: 8.6,
} as const;
/** 주포: 탄속, 사거리, 장전(초), 흩어짐(m), 포탄 하나의 직격과 근접 신관의 피해, 신관이 터지는 여유 거리, 조준선이 표적의 거리를 잡아 주는 각.
 *  guns·gap·fan: 한 번에 쏘는 포문 수, 포문 사이의 간격(초), 탄착이 옆으로 벌어지는 폭(m). loose: 빈 바다로 쏠 때의 폭 */
export const DECK_GUN = { speed: 430, min: 220, max: 3000, reload: 1.35, spread: 5, hit: 20, near: 10, fuse: 15, lay: 0.13, guns: 3, gap: 0.17, fan: 8, loose: 70 } as const;
/** 대함·대공 겸용 미사일: 쏘아 올리는 시간(초), 순항 빠르기와 높이, 락온에 걸리는 시간과 각, 연달아 쏠 때 남는 락온 */
export const VLS = { ammo: 14, rise: 1.15, climb: 78, speed: 235, low: 9, turn: 2.6, lock: 1.5, cone: 0.17, keep: 0.62, gap: 0.55, damage: 130, blast: 16, range: 3400 } as const;
/** 근접포: 저절로 쏘는 거리와 손으로 쏘는 거리·각, 초당 격추 확률량, 탄약과 과열. shell: 적 포탄을 끊어 쏘는 거리 */
export const CIWS = { shell: 320, ammo: 900, rate: 60, auto: 620, manual: 1000, cone: 0.075, work: 0.4, hand: 1.15, heat: 0.21, cool: 0.24, ready: 0.35 } as const;
/** 채프: 수, 다시 뿌리기까지, 떠 있는 시간, 가장 잘 듣는 거리와 그 확률 */
export const CHAFF = { ammo: 7, reload: 2.4, life: 5, near: 170, far: 900, sure: 0.88, weak: 0.3 } as const;
/** 적의 대함 미사일 */
export const CROW = { speed: 150, low: 7, damage: 19, holes: 1, fires: 1, reach: 16, terminal: 900 } as const;
/** 응급수리: 횟수, 다시 나서기까지, 걸리는 시간(초), 그동안 1초에 퍼내는 물과 되살리는 선체 */
export const REPAIR = { ammo: 3, reload: 16, sec: 3, pump: 0.09, hull: 2.5 } as const;

export type FoeKind = 'boat' | 'frigate' | 'flag';
interface FoeSpec {
  name: string;
  hp: number;
  speed: number;
  r: number;
  /** 머무는 거리, 미사일을 쏘는 거리와 간격, 한 번에 쏘는 수 */
  hold: number;
  fire: number;
  every: number;
  salvo: number;
  /** 함포의 간격. 0이면 없다. */
  gun: number;
  /** 근접포가 한 발을 막은 뒤 다시 막기까지. 0이면 못 막는다. */
  guard: number;
}
export const FOES: Readonly<Record<FoeKind, FoeSpec>> = {
  boat: { name: '고속정', hp: 40, speed: 27, r: 14, hold: 980, fire: 1500, every: 17, salvo: 1, gun: 0, guard: 0 },
  frigate: { name: '호위함', hp: 260, speed: 12, r: 32, hold: 1650, fire: 2500, every: 15, salvo: 2, gun: 5.2, guard: 3.2 },
  flag: { name: '검은닻', hp: 540, speed: 12, r: 42, hold: 1800, fire: 2700, every: 13, salvo: 3, gun: 4, guard: 2.1 },
};
/** 파도마다 나오는 배: [종류, 방위(라디안, 앞이 0), 거리] */
export const WAVES: Readonly<Record<'boats' | 'frigates' | 'flag', readonly (readonly [FoeKind, number, number])[]>> = {
  boats: [['boat', 0.42, 2300], ['boat', -0.3, 2450], ['boat', 0.14, 2750], ['boat', -0.6, 2850]],
  frigates: [['frigate', 0.34, 2650], ['frigate', -0.4, 2850]],
  flag: [['flag', 0.05, 3000], ['boat', 0.62, 2500], ['boat', -0.55, 2600]],
};
/** 파도를 넘길 때마다 채워 주는 탄 */
export const RELOAD = { missiles: 5, chaff: 2, rounds: 320, hp: 8, repairs: 1 } as const;
/** 레이더가 처음 한 바퀴 도는 시간 */
export const SWEEP = 5.5;

export interface Foe extends Vec3 {
  id: number;
  kind: FoeKind;
  name: string;
  yaw: number;
  speed: number;
  vx: number;
  vz: number;
  hp: number;
  max: number;
  state: 'up' | 'sinking' | 'gone';
  /** 가라앉기 시작한 뒤의 시간 */
  t: number;
  /** 불붙은 정도 0..1 */
  fire: number;
  /** 머무는 방위와 도는 쪽 */
  slot: number;
  dir: number;
  shootT: number;
  gunT: number;
  guardT: number;
}
export interface Shell extends Vec3 {
  vx: number;
  vy: number;
  vz: number;
  t: number;
}
export interface Shot extends Shell {
  id: number;
  stage: 'rise' | 'cruise';
  /** 표적: 배의 번호, 또는 요격할 적 미사일의 번호 */
  target: number;
  at: 'ship' | 'crow';
}
export interface Crow extends Shell {
  id: number;
  from: number;
  /** 근접포가 갉아 낸 정도. 1이면 떨어진다. */
  worn: number;
  /** 기만에 걸리면 헛것으로 간다 */
  lure: Vec3 | null;
  /** 이미 겪은 채프 */
  tried: number;
}
/** 날아오는 적 포탄 */
export interface Rain extends Shell {
  id: number;
  from: Vec3;
  sec: number;
  range: number;
  worn: number;
}
export interface Track {
  id: number;
  at: 'ship' | 'crow';
}
export type StraitEvent =
  | { t: 'phase'; phase: StraitPhase }
  | { t: 'contact'; foe: Foe }
  | { t: 'quarters'; why: 'contact' | 'hit' }
  /** no: 몇 번째 포문인지 */
  | { t: 'gun'; at: Vec3; sec: number; no: number }
  | { t: 'foegun'; foe: Foe }
  | { t: 'splash'; at: Vec3 }
  | { t: 'burst'; at: Vec3; foe: Foe; direct: boolean }
  | { t: 'beep'; full: boolean }
  | { t: 'locked'; name: string }
  | { t: 'launch'; at: Vec3 }
  | { t: 'dry'; what: 'gun' | 'missile' | 'chaff' | 'ciws' | 'repair' }
  | { t: 'hit'; foe: Foe; at: Vec3 }
  | { t: 'stopped'; at: Vec3; foe: Foe }
  | { t: 'sunk'; foe: Foe; left: number }
  | { t: 'inbound'; crow: Crow }
  | { t: 'splashed'; at: Vec3; by: 'missile' | 'ciws' }
  | { t: 'chaff'; n: number }
  | { t: 'decoyed'; at: Vec3 }
  | { t: 'hurt'; at: Vec3; by: 'missile' | 'gun' }
  | { t: 'near'; at: Vec3 }
  | { t: 'shelldown'; at: Vec3 }
  | { t: 'repair'; left: number }
  | { t: 'mended' }
  | { t: 'hot' }
  | { t: 'supply' }
  | { t: 'done' }
  | { t: 'fail'; why: string };

const G = 9.8;
/** 그 거리로 던지는 올림각과 나는 시간 (낮은 쪽). drop: 떨어질 곳이 포구보다 얼마나 낮은지. */
export const lay = (d: number, drop = 0): { pitch: number; sec: number } => {
  const v2 = DECK_GUN.speed ** 2;
  const pitch = Math.atan((v2 - Math.sqrt(Math.max(0, v2 * v2 - G * (G * d * d - 2 * drop * v2)))) / (G * d));
  return { pitch, sec: d / (DECK_GUN.speed * Math.cos(pitch)) };
};

/** 제1막의 규칙. 배는 북쪽(-z)으로 나아가고, 적은 앞쪽 반원에서 다가온다. */
export class Strait implements NavalRules {
  readonly act = 1;
  time = 0;
  phase: StraitPhase = 'sweep';
  failed: string | null = null;
  readonly me = { x: 0, y: 0, z: 0, yaw: 0, helm: 0, speed: DAWN.speed as number };
  readonly body = new Body();
  /** 함교에서 겨누는 쪽 */
  readonly aim = { yaw: 0, pitch: -0.012 };
  foes: Foe[] = [];
  shells: Shell[] = [];
  shots: Shot[] = [];
  crows: Crow[] = [];
  rain: Rain[] = [];
  readonly quarters = new Quarters();
  /** 일제사격에서 아직 나가지 않은 포문과 다음 포문까지 */
  readonly salvo = { left: 0, t: 0 };
  repairs: number = REPAIR.ammo;
  /** 다시 수리하기까지, 지금 하는 수리가 끝나기까지 */
  repairT = 0;
  mendT = 0;
  /** 채프 구름 */
  clouds: (Vec3 & { t: number; no: number })[] = [];
  gunT = 0;
  missiles: number = VLS.ammo;
  chaffs: number = CHAFF.ammo;
  chaffT = 0;
  private vlsT = 0;
  readonly ciws = { mode: 'auto' as 'auto' | 'manual', ammo: CIWS.ammo as number, heat: 0, hot: false, firing: false, target: null as number | null };
  readonly lock = { track: null as Track | null, gauge: 0 };
  /** 근접포로 돌린 손잡이가 당겨져 있는지 */
  trigger = false;
  events: StraitEvent[] = [];
  private next = 1;
  private beepT = 0;
  private restT = 0;
  readonly tally = { fired: 0, hits: 0, missiles: 0, struck: 0, sunk: 0, downed: 0, decoyed: 0, hurt: 0, repairs: 0 };

  constructor(private readonly rng: Rng) {}

  get over(): boolean {
    return this.phase === 'clear' || !!this.failed;
  }
  get hp(): number {
    return this.body.hp;
  }
  get up(): Foe[] {
    return this.foes.filter((f) => f.state === 'up');
  }
  /** 가장 급한 적 미사일 */
  get threat(): (Crow & { dist: number; eta: number }) | null {
    const list = this.crows.filter((c) => !c.lure).map((c) => ({ ...c, dist: flat(c, this.me), eta: flat(c, this.me) / CROW.speed }));
    return list.sort((a, b) => a.dist - b.dist)[0] ?? null;
  }

  /* ---------- 겨눔과 주포 ---------- */
  point(yaw: number, pitch: number): void {
    this.aim.yaw = wrapAngle(yaw);
    this.aim.pitch = clamp(pitch, -0.35, 0.6);
  }
  /** 조준선이 가리키는 배: 방위가 가장 가까운 것 */
  get focus(): Foe | null {
    const off = (f: Foe): number => Math.abs(wrapAngle(yawOf(this.me, f) - this.aim.yaw));
    const best = this.up.sort((a, b) => off(a) - off(b))[0];
    return best && off(best) < DECK_GUN.lay * 2.4 && flat(best, this.me) < DECK_GUN.max ? best : null;
  }
  /** 그 배를 맞히려면 겨눠야 할 자리 */
  lead(f: Foe): Vec3 & { sec: number } {
    let sec = 0;
    let p = { x: f.x, z: f.z };
    for (let i = 0; i < 4; i++) {
      sec = lay(flat(p, this.gun())).sec;
      p = { x: f.x + f.vx * sec, z: f.z + f.vz * sec };
    }
    return { x: p.x, y: 6, z: p.z, sec };
  }
  gun(): Vec3 {
    const p = ahead(this.me, this.me.yaw, DAWN.gun);
    return { x: p.x, y: DAWN.muzzle, z: p.z };
  }
  /** 지금 쏘면 떨어질 자리. 조준선 곁에 배가 있으면 레이더가 거리를 맞춰 준다. */
  solution(): Vec3 & { sec: number; id: number | null; dist: number } {
    const { me, aim } = this;
    const lead = this.focus && this.lead(this.focus);
    const near = lead && Math.abs(wrapAngle(yawOf(me, lead) - aim.yaw)) < DECK_GUN.lay ? lead : null;
    const sea = aim.pitch < -0.002 ? DAWN.eye / Math.tan(-aim.pitch) : DECK_GUN.max;
    const d = clamp(near ? flat(near, me) : sea, DECK_GUN.min, DECK_GUN.max);
    const at = ahead(me, aim.yaw, d);
    const dist = flat(at, this.gun());
    return { x: at.x, y: 0, z: at.z, sec: lay(dist, DAWN.muzzle).sec, id: near ? this.focus!.id : null, dist };
  }
  /** 일제사격. 첫 포문은 바로, 나머지는 잇따라 나간다. */
  fire(): boolean {
    if (this.over || this.gunT > 0) return false;
    this.gunT = DECK_GUN.reload;
    Object.assign(this.salvo, { left: DECK_GUN.guns, t: 0 });
    this.volley(0);
    return true;
  }
  private volley(dt: number): void {
    const { salvo } = this;
    for (salvo.t -= dt; salvo.left && salvo.t <= 0; salvo.t += DECK_GUN.gap) this.shoot(DECK_GUN.guns - salvo.left--);
  }
  /** no번 포문 하나. 포문마다 지금의 조준으로 다시 겨눈다. */
  private shoot(no: number): void {
    const s = this.solution();
    const from = this.gun();
    const wide = ahead({ x: 0, z: 0 }, yawOf(from, s) + Math.PI / 2, (no % 2 ? -1 : 1) * Math.ceil(no / 2) * (s.id ? DECK_GUN.fan : DECK_GUN.loose));
    const to = { x: s.x + wide.x + (this.rng() - 0.5) * DECK_GUN.spread * 2, z: s.z + wide.z + (this.rng() - 0.5) * DECK_GUN.spread * 2 };
    // 배를 노릴 때는 물낯이 아니라 선체를 겨눈다
    const { pitch } = lay(flat(from, to), from.y - (s.id ? 5 : 0));
    const d = dirFromAngles(yawOf(from, to), pitch);
    this.shells.push({ ...from, vx: d.x * DECK_GUN.speed, vy: d.y * DECK_GUN.speed, vz: d.z * DECK_GUN.speed, t: 0 });
    this.tally.fired++;
    this.events.push({ t: 'gun', at: from, sec: s.sec, no });
  }

  /* ---------- 락온과 미사일 ---------- */
  private off(p: Vec3): number {
    const { me, aim } = this;
    const pitch = Math.atan2(p.y - DAWN.eye, flat(p, me));
    return Math.hypot(wrapAngle(yawOf(me, p) - aim.yaw), (pitch - aim.pitch) * 0.45);
  }
  /** 락온할 것: 조준선 안의 적 미사일이 먼저, 그다음이 배 */
  private seek(): Track | null {
    const pick = <T extends Vec3 & { id: number }>(list: readonly T[], cone: number): T | undefined => list.filter((p) => this.off(p) < cone && flat(p, this.me) < VLS.range).sort((a, b) => this.off(a) - this.off(b))[0];
    const crow = pick(this.crows.filter((c) => !c.lure), VLS.cone);
    if (crow) return { id: crow.id, at: 'crow' };
    const foe = pick(this.up, VLS.cone);
    return foe ? { id: foe.id, at: 'ship' } : null;
  }
  trackAt(t: Track | null): (Vec3 & { id: number }) | null {
    return (t && (t.at === 'ship' ? this.up : this.crows).find((p) => p.id === t.id)) ?? null;
  }
  trackName(t: Track | null): string {
    return !t ? '' : t.at === 'crow' ? '적 미사일' : this.foes.find((f) => f.id === t.id)?.name ?? '';
  }
  private lockOn(dt: number): void {
    const { lock } = this;
    const now = this.trackAt(lock.track);
    // 잡고 있던 것은 조금 벗어나도 놓지 않는다
    const keep = now && this.off(now) < VLS.cone * 1.35 && !(lock.track!.at === 'ship' && this.seek()?.at === 'crow');
    if (!keep) {
      const was = lock.track;
      lock.track = this.seek();
      if (!was || !lock.track || was.id !== lock.track.id) lock.gauge = 0;
    }
    if (!lock.track) return;
    const full = lock.gauge >= 1;
    lock.gauge = Math.min(1, lock.gauge + dt / (lock.track.at === 'crow' ? VLS.lock * 0.55 : VLS.lock));
    if (!full && lock.gauge >= 1) this.events.push({ t: 'locked', name: this.trackName(lock.track) });
    if ((this.beepT -= dt) <= 0) {
      this.beepT = lock.gauge >= 1 ? 0.5 : 0.24;
      this.events.push({ t: 'beep', full: lock.gauge >= 1 });
    }
  }
  /** 락온한 것에 미사일 한 발. 뒤이어 빨리 또 쏠 수 있다. */
  launch(): boolean {
    const { lock } = this;
    if (this.over) return false;
    if (!this.missiles) {
      this.events.push({ t: 'dry', what: 'missile' });
      return false;
    }
    if (lock.gauge < 1 || !lock.track || this.vlsT > 0) return false;
    const p = ahead(this.me, this.me.yaw, 28);
    const at = { x: p.x, y: 7, z: p.z };
    this.shots.push({ id: this.next++, ...at, vx: 0, vy: 26, vz: 0, t: 0, stage: 'rise', target: lock.track.id, at: lock.track.at });
    this.missiles--;
    this.vlsT = VLS.gap;
    lock.gauge = VLS.keep;
    this.tally.missiles++;
    this.events.push({ t: 'launch', at });
    return true;
  }

  /* ---------- 근접포와 채프 ---------- */
  toggleCiws(): 'auto' | 'manual' {
    this.ciws.mode = this.ciws.mode === 'auto' ? 'manual' : 'auto';
    this.trigger = false;
    return this.ciws.mode;
  }
  chaff(): boolean {
    if (this.over || this.chaffT > 0) return false;
    if (!this.chaffs) {
      this.events.push({ t: 'dry', what: 'chaff' });
      return false;
    }
    this.chaffs--;
    this.chaffT = CHAFF.reload;
    const no = this.next++;
    const p = ahead(this.me, this.me.yaw + 1.9, 70);
    this.clouds.push({ x: p.x, y: 24, z: p.z, t: 0, no });
    this.events.push({ t: 'chaff', n: this.chaffs });
    this.jamAll();
    return true;
  }
  /** 떠 있는 채프 구름은 다가오는 미사일마다 한 번씩 꾄다 */
  private jamAll(): void {
    const cloud = this.clouds.at(-1);
    if (!cloud) return;
    for (const c of this.crows) {
      if (c.lure || c.tried === cloud.no) continue;
      const d = flat(c, this.me);
      if (d > CHAFF.far) continue;
      c.tried = cloud.no;
      if (this.rng() > (d > CHAFF.near ? CHAFF.sure : CHAFF.weak)) continue;
      c.lure = { x: cloud.x, y: cloud.y, z: cloud.z };
      this.tally.decoyed++;
      this.events.push({ t: 'decoyed', at: { x: c.x, y: c.y, z: c.z } });
    }
  }
  private guns(dt: number): void {
    const { ciws, crows, me } = this;
    ciws.target = null;
    ciws.firing = false;
    const hand = ciws.mode === 'manual';
    const can = !ciws.hot && ciws.ammo > 0;
    let rate: number = CIWS.rate;
    if (can && (!hand || this.trigger)) {
      const near = crows.filter((c) => !c.lure && (hand ? this.off(c) < CIWS.cone && flat(c, me) < CIWS.manual : flat(c, me) < CIWS.auto)).sort((a, b) => flat(a, me) - flat(b, me))[0];
      // 미사일이 없으면 떨어지는 적 포탄을 짧게 끊어 쏜다
      const shell = near || hand ? null : this.rain.find((r) => flat(r, me) < CIWS.shell);
      if (shell) {
        ciws.target = shell.id;
        shell.worn = Math.min(1, shell.worn + dt * 2);
        rate /= 5;
      }
      ciws.firing = hand || !!near || !!shell;
      if (near) {
        ciws.target = near.id;
        near.worn += (hand ? CIWS.hand : CIWS.work) * dt;
        if (near.worn >= 1) this.down(near, 'ciws');
      }
    }
    if (ciws.firing) {
      ciws.ammo = Math.max(0, ciws.ammo - rate * dt);
      ciws.heat = Math.min(1, ciws.heat + CIWS.heat * dt);
      if (!ciws.ammo) this.events.push({ t: 'dry', what: 'ciws' });
      if (ciws.heat >= 1) {
        ciws.hot = true;
        this.events.push({ t: 'hot' });
      }
    } else {
      ciws.heat = Math.max(0, ciws.heat - CIWS.cool * dt);
      if (ciws.heat < CIWS.ready) ciws.hot = false;
    }
  }
  private down(c: Crow, by: 'missile' | 'ciws'): void {
    this.crows = this.crows.filter((x) => x !== c);
    this.tally.downed++;
    this.events.push({ t: 'splashed', at: { x: c.x, y: c.y, z: c.z }, by });
  }

  /** 근접포가 지금 쏘는 것 */
  get prey(): Crow | Rain | null {
    return [...this.crows, ...this.rain].find((c) => c.id === this.ciws.target) ?? null;
  }

  /* ---------- 전투배치와 응급수리 ---------- */
  private alarm(why: 'contact' | 'hit'): void {
    if (this.quarters.call(this.time)) this.events.push({ t: 'quarters', why });
  }
  /** 응급수리반을 보낸다: 불을 끄고 물을 퍼내고 구멍을 막는다 */
  repair(): boolean {
    if (this.over || this.repairT > 0 || !this.body.broken) return false;
    if (!this.repairs) {
      this.events.push({ t: 'dry', what: 'repair' });
      return false;
    }
    this.repairs--;
    this.tally.repairs++;
    this.repairT = REPAIR.reload;
    this.mendT = REPAIR.sec;
    this.events.push({ t: 'repair', left: this.repairs });
    return true;
  }
  private mend(dt: number): void {
    const { body } = this;
    this.repairT = Math.max(0, this.repairT - dt);
    if (this.mendT <= 0) return;
    body.flood = Math.max(0, body.flood - REPAIR.pump * dt);
    body.hp = Math.min(100, body.hp + REPAIR.hull * dt);
    if ((this.mendT -= dt) > 0) return;
    body.fires = [];
    body.leaks = [];
    this.events.push({ t: 'mended' });
  }

  /* ---------- 파도 ---------- */
  private enter(phase: StraitPhase): void {
    this.phase = phase;
    this.restT = 0;
    this.events.push({ t: 'phase', phase });
    if (phase === 'clear') {
      this.quarters.stand();
      return void this.events.push({ t: 'done' });
    }
    if (phase === 'sweep') return;
    for (const [kind, slot, d] of WAVES[phase]) this.spawn(kind, slot, d);
  }
  spawn(kind: FoeKind, slot: number, d: number): Foe {
    const s = FOES[kind];
    const at = ahead(this.me, slot, d);
    const f: Foe = { id: this.next++, kind, name: kind === 'flag' ? s.name : `${s.name} ${this.foes.filter((o) => o.kind === kind).length + 1}`, x: at.x, y: 0, z: at.z, yaw: Math.PI + slot, speed: s.speed, vx: 0, vz: 0, hp: s.hp, max: s.hp, state: 'up', t: 0, fire: 0, slot, dir: slot >= 0 ? -1 : 1, shootT: 3 + this.rng() * 5, gunT: 4 + this.rng() * 3, guardT: 0 };
    this.foes.push(f);
    this.events.push({ t: 'contact', foe: f });
    if (!this.quarters.on) this.alarm('contact');
    return f;
  }

  step(dt: number): void {
    if (this.over) return;
    this.time += dt;
    this.gunT = Math.max(0, this.gunT - dt);
    this.vlsT = Math.max(0, this.vlsT - dt);
    this.chaffT = Math.max(0, this.chaffT - dt);
    this.sail(dt);
    this.volley(dt);
    for (const f of this.foes) this.crew(f, dt);
    this.fly(dt);
    this.clouds = this.clouds.filter((c) => (c.t += dt) < CHAFF.life);
    this.jamAll();
    this.come(dt);
    this.pour(dt);
    this.guns(dt);
    this.lockOn(dt);
    this.quarters.step(dt);
    this.mend(dt);
    this.body.step(dt);
    if (this.body.lost) {
      this.failed = this.body.lost;
      this.events.push({ t: 'fail', why: this.failed });
      return;
    }
    if (this.phase === 'sweep') {
      if (this.time >= SWEEP) this.enter('boats');
    } else if (!this.up.length && (this.restT += dt) > 3.2) this.advance();
  }
  /** 다음 파도로. 사이에 탄을 조금 채운다. */
  private advance(): void {
    const to = STRAIT_PHASES[STRAIT_PHASES.indexOf(this.phase) + 1]!;
    if (to !== 'clear') {
      this.missiles = Math.min(VLS.ammo, this.missiles + RELOAD.missiles);
      this.chaffs = Math.min(CHAFF.ammo, this.chaffs + RELOAD.chaff);
      this.ciws.ammo = Math.min(CIWS.ammo, this.ciws.ammo + RELOAD.rounds);
      this.body.hp = Math.min(100, this.body.hp + RELOAD.hp);
      this.repairs = Math.min(REPAIR.ammo, this.repairs + RELOAD.repairs);
      this.events.push({ t: 'supply' });
    }
    this.enter(to);
  }
  private sail(dt: number): void {
    const { me } = this;
    me.yaw = swing(me.yaw, -me.helm * DAWN.helm, DAWN.turn * dt);
    Object.assign(me, ahead(me, me.yaw, me.speed * dt));
  }
  /** 적 배: 제 방위와 거리를 지키며 가로지르고, 사거리에 들면 쏜다 */
  private crew(f: Foe, dt: number): void {
    const s = FOES[f.kind];
    if (f.state !== 'up') {
      f.t += dt;
      if (f.t > 14) f.state = 'gone';
      f.vx *= 1 - dt * 0.5;
      f.vz *= 1 - dt * 0.5;
      f.x += f.vx * dt;
      f.z += f.vz * dt;
      return;
    }
    const { me } = this;
    f.fire = Math.max(0, f.fire - dt * 0.012);
    f.slot += (f.dir * s.speed * 0.42 * dt) / s.hold;
    if (Math.abs(f.slot) > 0.85) f.dir = -Math.sign(f.slot);
    const want = ahead(me, f.slot, s.hold);
    const d = flat(want, f);
    f.yaw = swing(f.yaw, yawOf(f, want), (f.kind === 'boat' ? 1.1 : 0.42) * dt);
    // 제자리에 다 오면 앞서가는 우리 배와 빠르기를 맞춘다
    const v = clamp(DAWN.speed * 0.9 + d * 0.09, 6, s.speed + (f.kind === 'boat' ? 0 : 4));
    const p = ahead(f, f.yaw, v);
    [f.vx, f.vz] = [p.x - f.x, p.z - f.z];
    f.x += f.vx * dt;
    f.z += f.vz * dt;
    f.guardT = Math.max(0, f.guardT - dt);
    const range = flat(f, me);
    if (range < s.fire && (f.shootT -= dt) <= 0) {
      f.shootT = s.every * (0.85 + this.rng() * 0.3);
      for (let i = 0; i < s.salvo; i++) this.sting(f, i);
    }
    if (s.gun && range < 2600 && (f.gunT -= dt) <= 0) {
      f.gunT = s.gun * (0.8 + this.rng() * 0.4);
      const from = { x: f.x, y: 11, z: f.z };
      this.rain.push({ id: this.next++, from, ...from, vx: 0, vy: 0, vz: 0, t: 0, sec: range / DECK_GUN.speed, range, worn: 0 });
      this.events.push({ t: 'foegun', foe: f });
    }
  }
  /** 적 포탄이 포물선을 그리며 떨어진다 */
  private pour(dt: number): void {
    const { me } = this;
    this.rain = this.rain.filter((r) => {
      const k = (r.t += dt) / r.sec;
      if (k >= 1) return void this.shelled(r);
      const arch = (G * r.sec * r.sec) / 2;
      Object.assign(r, { vx: (me.x - r.from.x) / r.sec, vy: (arch * (1 - 2 * k)) / r.sec, vz: (me.z - r.from.z) / r.sec });
      Object.assign(r, { x: r.from.x + r.vx * r.t, y: r.from.y + arch * k * (1 - k), z: r.from.z + r.vz * r.t });
      return true;
    });
  }
  /** 적 함포의 탄착: 키를 꺾고 있으면 덜 맞고, 근접포가 갉은 만큼 공중에서 터진다 */
  private shelled(r: Rain): void {
    const { me } = this;
    const dodge = Math.abs(me.helm) > 0.4 ? 0.4 : 1;
    const hit = this.rng() < (r.range < 1500 ? 0.34 : 0.2) * dodge;
    if (hit && this.rng() < r.worn * 0.3) return void this.events.push({ t: 'shelldown', at: { x: r.x, y: Math.max(20, r.y), z: r.z } });
    const p = ahead(me, me.yaw + this.rng() * 6.28, hit ? 8 : 45 + this.rng() * 40);
    if (!hit) return void this.events.push({ t: 'near', at: { x: p.x, y: 0, z: p.z } });
    this.body.hit(3);
    this.tally.hurt++;
    this.events.push({ t: 'hurt', at: { x: p.x, y: 9, z: p.z }, by: 'gun' });
    this.alarm('hit');
  }
  /** 적 미사일 한 발. i: 한꺼번에 쏠 때의 차례 */
  sting(f: Foe, i = 0): Crow {
    const a = yawOf(f, this.me) + (i ? (i % 2 ? 0.5 : -0.5) : 0);
    const d = ahead({ x: 0, z: 0 }, a, CROW.speed);
    const c: Crow = { id: this.next++, from: f.id, x: f.x, y: 14, z: f.z, vx: d.x, vy: 18, vz: d.z, t: -i * 0.35, worn: 0, lure: null, tried: 0 };
    this.crows.push(c);
    this.events.push({ t: 'inbound', crow: c });
    return c;
  }
  /** 적 미사일이 물을 스치며 다가온다 */
  private come(dt: number): void {
    const { me } = this;
    for (const c of [...this.crows]) {
      c.t += dt;
      const to = c.lure ?? { x: me.x, y: 8, z: me.z };
      const a = swing(Math.atan2(-c.vx, -c.vz), yawOf(c, to), 1.1 * dt);
      const d = ahead({ x: 0, z: 0 }, a, CROW.speed);
      [c.vx, c.vz] = [d.x, d.z];
      const y = flat(c, to) < 160 ? to.y : CROW.low;
      c.vy = clamp((y - c.y) * 1.6, -30, 22);
      c.x += c.vx * dt;
      c.y += c.vy * dt;
      c.z += c.vz * dt;
      if (flat(c, to) > CROW.reach + (c.lure ? 0 : 10)) continue;
      this.crows = this.crows.filter((x) => x !== c);
      const at = { x: c.x, y: c.y, z: c.z };
      if (c.lure) {
        this.events.push({ t: 'splash', at });
        continue;
      }
      this.body.hit(CROW.damage, CROW.holes, CROW.fires);
      this.tally.hurt++;
      this.events.push({ t: 'hurt', at, by: 'missile' });
      this.alarm('hit');
    }
  }
  /** 우리 포탄과 미사일 */
  private fly(dt: number): void {
    this.shells = this.shells.filter((s) => {
      // 근접 신관: 한 걸음을 잘게 나눠 지나친 배를 놓치지 않는다
      for (let i = 0; i < 4; i++) {
        const h = dt / 4;
        s.t += h;
        s.x += s.vx * h;
        s.y += s.vy * h;
        s.z += s.vz * h;
        s.vy -= G * h;
        const foe = s.y < 24 && this.up.find((f) => flat(f, s) < FOES[f.kind].r + (s.y < 3 ? DECK_GUN.fuse : 0));
        if (foe) {
          const direct = flat(foe, s) < FOES[foe.kind].r;
          this.tally.hits++;
          this.events.push({ t: 'burst', at: { x: s.x, y: Math.max(3, s.y), z: s.z }, foe, direct });
          this.strike(foe, direct ? DECK_GUN.hit : DECK_GUN.near);
          return false;
        }
        if (s.y <= 0) {
          this.events.push({ t: 'splash', at: { x: s.x, y: 0, z: s.z } });
          return false;
        }
      }
      return true;
    });
    this.shots = this.shots.filter((m) => this.guide(m, dt));
  }
  private guide(m: Shot, dt: number): boolean {
    m.t += dt;
    if (m.t > 26) return false;
    let to = this.trackAt({ id: m.target, at: m.at });
    // 노리던 것이 사라지면 가까운 배로 바꾼다
    if (!to) {
      const other = this.up.sort((a, b) => flat(a, m) - flat(b, m))[0];
      if (!other) return m.t < 14 && this.drift(m, dt);
      Object.assign(m, { target: other.id, at: 'ship' });
      to = other;
    }
    if (m.stage === 'rise') {
      // 곧게 솟아 화염을 끌다가 표적 쪽으로 눕는다
      m.vy = Math.min(VLS.climb, m.vy + 80 * dt);
      if (m.t > VLS.rise) m.stage = 'cruise';
    } else {
      const d = flat(to, m);
      const y = m.at === 'crow' ? to.y : d < 260 ? 6 : VLS.low;
      const want = unit({ x: to.x - m.x, y: (y - m.y) * (m.at === 'crow' ? 1 : 1.4), z: to.z - m.z });
      const now = unit({ x: m.vx, y: m.vy, z: m.vz });
      const k = clamp(VLS.turn * dt, 0, 1);
      const dir = unit({ x: now.x + (want.x - now.x) * k, y: now.y + (want.y - now.y) * k, z: now.z + (want.z - now.z) * k });
      const v = Math.min(VLS.speed, Math.hypot(m.vx, m.vy, m.vz) + 130 * dt);
      Object.assign(m, { vx: dir.x * v, vy: dir.y * v, vz: dir.z * v });
    }
    this.drift(m, dt);
    m.y = Math.max(m.y, 3);
    if (m.at === 'crow') {
      if (gap(m, to) > VLS.blast + 6) return true;
      this.down(to as Crow, 'missile');
      return false;
    }
    const foe = to as Foe;
    const s = FOES[foe.kind];
    const d = flat(foe, m);
    // 호위함의 근접포는 한 번에 한 발만 막는다. 함께 쏘면 뚫린다.
    if (s.guard && d < 330 && foe.guardT <= 0 && m.stage === 'cruise') {
      foe.guardT = s.guard;
      this.events.push({ t: 'stopped', at: { x: m.x, y: m.y, z: m.z }, foe });
      return false;
    }
    if (d > s.r * 0.7) return true;
    this.tally.struck++;
    this.events.push({ t: 'hit', foe, at: { x: m.x, y: 9, z: m.z } });
    this.strike(foe, VLS.damage);
    return false;
  }
  private drift(m: Shell, dt: number): boolean {
    m.x += m.vx * dt;
    m.y += m.vy * dt;
    m.z += m.vz * dt;
    return true;
  }
  strike(f: Foe, n: number): void {
    if (f.state !== 'up') return;
    f.hp = Math.max(0, f.hp - n);
    f.fire = Math.min(1, f.fire + n / 90);
    if (f.hp > 0) return;
    f.state = 'sinking';
    this.tally.sunk++;
    this.events.push({ t: 'sunk', foe: f, left: this.up.length });
  }

  /* ---------- 검증용 ---------- */
  damage(n: number): void {
    this.body.hit(n);
  }
  jump(phase: string): boolean {
    const p = STRAIT_PHASES.find((x) => x === phase);
    if (!p || this.over) return false;
    this.foes = [];
    this.crows = [];
    this.rain = [];
    this.shells = [];
    this.shots = [];
    if (p === 'clear') this.tally.sunk = Math.max(this.tally.sunk, 9);
    this.enter(p);
    return true;
  }
  /** 적 하나를 바로 조준하고 락온한다 */
  ready(): boolean {
    const f = this.up[0];
    if (!f) return false;
    this.point(yawOf(this.me, f), Math.atan2(6 - DAWN.eye, flat(f, this.me)));
    this.lock.track = { id: f.id, at: 'ship' };
    this.lock.gauge = 1;
    this.gunT = this.vlsT = 0;
    return true;
  }
  /** 레이더의 점: 뱃머리가 위. k: 0..1 거리 */
  blips(range = 3200): { a: number; k: number; kind: FoeKind | 'crow' }[] {
    const { me } = this;
    const dot = (p: Vec3, kind: FoeKind | 'crow') => ({ a: relative(me, me.yaw, p), k: Math.min(1, flat(p, me) / range), kind });
    return this.phase === 'sweep' ? [] : [...this.crows.filter((c) => !c.lure).map((c) => dot(c, 'crow')), ...this.up.map((f) => dot(f, f.kind))];
  }
  record(): Record<string, number> {
    const { fired, hits, ...t } = this.tally;
    return { sec: this.time, ...t, fired, accuracy: fired ? hits / fired : 0, hp: Math.ceil(this.hp), flood: Math.round(this.body.flood * 100), fires: this.body.fires.length };
  }
}
