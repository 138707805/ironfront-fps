import type { Point } from './conquest';
import { FIELD_POINTS } from './fieldmap';
import { angleOf, sub, turnToward } from './flight';
import type { LossPlan } from './losses';
import { clamp, dirFromAngles, lerp, smooth, yawTo, type Rng, type Team, type Vec3 } from './math';
import { makeBody } from './physics';
import type { Mission, Sim } from './sim';

/** 제7막 아군 공수 강하. 규칙과 숫자만 있고 화면은 모른다. */
export const DROP = {
  alt: 250,
  /** 수송기가 동쪽(+x)으로 나는 속도와 지나는 자리 */
  plane: { x: -128, z: 34, speed: 13 },
  /** 문이 열리기 시작하고 다 열리는 때, 초록 불, 강하 제한 시각(초). 그때까지 서 있으면 기체와 함께 떨어진다. */
  door: [1.4, 3.6],
  green: 5.6,
  shove: 12,
  /** 추락: 기체가 땅으로 빨려드는 가속도와 구르는 빠르기 */
  plunge: 24,
  roll: 0.24,
  /** 낙하산이 펴지기까지, 그 전과 뒤의 하강 속도 */
  open: 1.5,
  free: 19,
  sink: 6.6,
  /** 조종 가속도와 공기 저항: 바람 없이 조종만으로 초당 7m쯤 흐른다 */
  pull: 6.3,
  drag: 0.9,
  /** 집결지 */
  zone: { x: FIELD_POINTS[1]!.x, z: FIELD_POINTS[1]!.z, r: 12 },
  /** 내려앉을 수 있는 땅 */
  bounds: { x: 74, z: 50 },
  /** 빛줄기의 반각과, 드러나고 숨는 빠르기(초당) */
  beam: 0.07,
  lit: 0.55,
  hide: 0.38,
  /** 이보다 드러나면 예광탄이 노린다 */
  danger: 0.5,
  hurt: 4.5,
  /** 공중에서는 이 아래로 깎이지 않는다 */
  floor: 35,
  /** 예광탄이 스쳤다고 느끼는 거리 */
  near: 7,
} as const;
/** 서치라이트의 자리와 훑는 박자 */
export const LIGHTS: readonly { x: number; z: number; yaw: number; swing: number; speed: number; phase: number }[] = [
  { x: 44, z: -40, yaw: 0.9, swing: 0.9, speed: 0.33, phase: 0 },
  { x: 40, z: 38, yaw: 2.2, swing: 0.8, speed: 0.27, phase: 2 },
  { x: -6, z: -46, yaw: Math.PI - 0.3, swing: 1, speed: 0.22, phase: 4 },
];
/** 편대의 다른 수송기. 내 기체에서 앞(동쪽), 위, 남쪽으로 떨어진 거리. 뒤따르는 기체들은 뛰어내린 내 머리 위를 지난다. */
export const WINGS: readonly Vec3[] = [
  { x: 16, y: 4, z: -44 }, { x: -34, y: 12, z: -86 }, { x: -72, y: 18, z: -62 }, { x: -130, y: 9, z: 34 }, { x: -205, y: 26, z: -58 }, { x: -300, y: 34, z: 12 }, { x: -352, y: 16, z: -70 },
];
/** 대공포에 떨어지는 세 대(WINGS의 차례). 시각은 막이 열린 뒤이고, 모두 내 쪽 반대편(북쪽)으로 기운다. */
export const PLANE_LOSS: readonly LossPlan[] = ([[0, 4.4], [2, 12.5], [6, 22]] as const).map(([id, at]) => ({ id, at, side: 1, burn: 2.4, depth: DROP.alt + WINGS[id]!.y }));
export interface Light extends Vec3 {
  /** 빛줄기의 방향 */
  dir: Vec3;
  tracking: boolean;
}
export type DropPhase = 'plane' | 'fall' | 'ground' | 'crash';
export type DropEvent =
  /** doom: 제한 시각을 넘겨 기체가 무너진다, wreck: 땅에 부딪혔다 */
  | { t: 'door' | 'green' | 'jump' | 'canopy' | 'lit' | 'dark' | 'doom' | 'wreck' }
  | { t: 'tracer'; from: Vec3; to: Vec3; near: boolean }
  | { t: 'hurt'; hp: number }
  | { t: 'land'; x: number; z: number; error: number; inside: boolean; speed: number };

/** 높이마다 바람이 다르다. 내려오면서 방향이 돌고 땅 가까이서 약해진다. */
export function windAt(alt: number, seed: number): { x: number; z: number } {
  const a = seed + alt * 0.011;
  const v = lerp(1.1, 3.1, smooth(20, 200, alt));
  return { x: Math.cos(a) * v, z: Math.sin(a) * v };
}

export class Drop {
  phase: DropPhase = 'plane';
  time = 0;
  /** 이 단계에 들어온 뒤의 시간 */
  t = 0;
  x: number = DROP.plane.x;
  z: number = DROP.plane.z;
  alt: number = DROP.alt;
  vx = 0;
  vy = 0;
  vz = 0;
  hp = 100;
  /** 문이 열린 정도와 낙하산이 펴진 정도 0..1 */
  door = 0;
  canopy = 0;
  green = false;
  /** 빛에 드러난 정도 0..1 */
  expose = 0;
  readonly lights: Light[] = LIGHTS.map(({ x, z }) => ({ x, y: 1.2, z, dir: { x: 0, y: 1, z: 0 }, tracking: false }));
  /** 착지 오차(m)와 원 안인지. 내리기 전에는 -1. */
  error = -1;
  inside = false;
  events: DropEvent[] = [];
  private pull = { x: 0, z: 0 };
  private tracerT = 2;
  private readonly wind0: number;
  /** 맞은 기체가 처진 높이(m). 막이 위급상황(core/crisis)을 켰을 때만 는다. */
  sag = 0;
  /** 기체가 땅에 부딪혔는지 */
  wrecked = false;

  /** plan: 초록 불과 강하 제한 시각(초) */
  constructor(private readonly rng: Rng, private readonly plan: { green: number; shove: number } = DROP) {
    this.wind0 = rng() * Math.PI * 2;
    this.sweep(0);
  }

  /** 초록 불 뒤 뛰어내릴 수 있는 남은 시간(초). 재고 있지 않으면 null. */
  get left(): number | null {
    return this.phase === 'plane' && this.green ? Math.max(0, this.plan.shove - this.t) : null;
  }
  /** 떨어지는 기체가 구르고 숙인 각(라디안) */
  get spin(): { roll: number; nose: number } {
    const t = this.phase === 'crash' ? this.t : 0;
    return { roll: DROP.roll * t * t, nose: Math.min(0.7, 0.24 * t) };
  }
  get wind(): { x: number; z: number } {
    return windAt(this.alt, this.wind0);
  }
  /** 집결지까지의 거리 */
  get distance(): number {
    return Math.hypot(DROP.zone.x - this.x, DROP.zone.z - this.z);
  }
  /** 이대로 내려가면 닿을 자리 */
  get mark(): { x: number; z: number } {
    const T = this.vy < -1 ? this.alt / -this.vy : 0;
    return { x: this.x + this.vx * T, z: this.z + this.vz * T };
  }
  /** 조종 줄을 당긴다. 월드 좌표의 방향이고 크기는 0..1. */
  steer(x: number, z: number): void {
    const l = Math.max(1, Math.hypot(x, z));
    this.pull = { x: x / l, z: z / l };
  }
  /** 문밖으로 뛴다. 초록 불 전이면 false. */
  jump(force = false): boolean {
    if (this.phase !== 'plane' || (!this.green && !force)) return false;
    this.phase = 'fall';
    this.t = 0;
    this.door = 1;
    this.green = true;
    this.vx = DROP.plane.speed * 0.7;
    this.vy = -1;
    this.events.push({ t: 'jump' });
    return true;
  }

  step(dt: number): void {
    const n = Math.max(1, Math.ceil(dt * 30));
    for (let i = 0; i < n && this.phase !== 'ground' && !this.wrecked; i++) this.tick(dt / n);
  }
  private tick(dt: number): void {
    this.time += dt;
    this.t += dt;
    this.sweep(dt);
    if (this.phase === 'plane') this.ride(dt);
    else if (this.phase === 'crash') this.plunge(dt);
    else this.fall(dt);
  }
  private ride(dt: number): void {
    const was = this.t - dt;
    this.x += DROP.plane.speed * dt;
    this.alt = DROP.alt - this.sag;
    this.door = smooth(...DROP.door, this.t);
    if (was < DROP.door[0] && this.t >= DROP.door[0]) this.events.push({ t: 'door' });
    if (!this.green && this.t >= this.plan.green) {
      this.green = true;
      this.events.push({ t: 'green' });
    }
    if (this.t >= this.plan.shove) this.doom();
  }
  /** 끝내 뛰어내리지 않았다. 남은 날개가 부서지고 기체가 불길 속에 곤두박질친다. */
  doom(): boolean {
    if (this.phase !== 'plane') return false;
    this.phase = 'crash';
    this.t = 0;
    this.green = true;
    this.vx = DROP.plane.speed;
    this.events.push({ t: 'doom' });
    return true;
  }
  private plunge(dt: number): void {
    this.vx += 9 * dt;
    this.vy -= DROP.plunge * dt;
    this.x += this.vx * dt;
    this.alt = Math.max(0, this.alt + this.vy * dt);
    if (this.alt) return;
    this.wrecked = true;
    this.hp = 0;
    this.events.push({ t: 'wreck' });
  }
  private fall(dt: number): void {
    const was = this.canopy;
    this.canopy = smooth(DROP.open, DROP.open + 0.9, this.t);
    if (!was && this.canopy) this.events.push({ t: 'canopy' });
    const { x, z } = this.wind;
    const k = this.canopy;
    // 펴지기 전에는 조종도 바람도 거의 듣지 않는다
    this.vx += (this.pull.x * DROP.pull * k - DROP.drag * (0.25 + 0.75 * k) * (this.vx - x * k)) * dt;
    this.vz += (this.pull.z * DROP.pull * k - DROP.drag * (0.25 + 0.75 * k) * (this.vz - z * k)) * dt;
    const want = -lerp(DROP.free, DROP.sink, k);
    this.vy += (want - this.vy) * Math.min(1, dt * (k ? 3 : 1.4));
    this.x = clamp(this.x + this.vx * dt, -DROP.bounds.x * 2, DROP.bounds.x * 2);
    this.z = clamp(this.z + this.vz * dt, -DROP.bounds.z * 2, DROP.bounds.z * 2);
    this.alt += this.vy * dt;
    this.danger(dt);
    if (this.alt <= 0) this.land();
  }

  private get at(): Vec3 {
    return { x: this.x, y: this.alt, z: this.z };
  }
  /** 빛줄기가 하늘을 훑는다. 드러난 만큼 따라붙는다. */
  private sweep(dt: number): void {
    this.lights.forEach((l, i) => {
      const { yaw, swing, speed, phase } = LIGHTS[i]!;
      const a = this.time * speed + phase;
      const free = dirFromAngles(yaw + Math.sin(a) * swing, 1.02 + Math.sin(a * 1.7) * 0.22);
      l.tracking = this.phase === 'fall' && this.expose > 0.3 && i !== this.blind;
      if (!dt) l.dir = free;
      else l.dir = turnToward(l.dir, l.tracking ? sub(this.at, l) : free, dt * (l.tracking ? 0.02 + this.expose * 0.025 : 0.3));
    });
  }
  /** 셋이 한꺼번에 따라붙지는 않는다: 늘 하나는 딴 데를 본다 */
  private get blind(): number {
    return Math.floor(this.time / 6) % LIGHTS.length;
  }
  private danger(dt: number): void {
    const lit = this.lights.filter((l) => angleOf(l.dir, sub(this.at, l)) < DROP.beam).length;
    const was = this.expose;
    this.expose = clamp(this.expose + (lit ? DROP.lit * Math.min(2, lit) : -DROP.hide) * dt, 0, 1);
    if (was <= DROP.danger && this.expose > DROP.danger) this.events.push({ t: 'lit' });
    if (was > DROP.danger && this.expose <= DROP.danger) this.events.push({ t: 'dark' });
    const hot = this.expose > DROP.danger;
    if (hot) this.hurt(DROP.hurt * this.expose * dt);
    if ((this.tracerT -= dt) > 0 || this.alt < 25) return;
    this.tracerT = hot ? 0.16 + this.rng() * 0.2 : 0.7 + this.rng() * 1.2;
    const l = LIGHTS[Math.floor(this.rng() * LIGHTS.length)]!;
    const miss = hot ? 9 : 42;
    const off = (): number => (this.rng() * 2 - 1) * miss;
    const to = { x: this.x + off(), y: this.alt + off(), z: this.z + off() };
    this.events.push({ t: 'tracer', from: { x: l.x + 3, y: 1, z: l.z }, to, near: Math.hypot(to.x - this.x, to.y - this.alt, to.z - this.z) < DROP.near });
  }
  private hurt(n: number): void {
    const was = this.hp;
    this.hp = Math.max(DROP.floor, this.hp - n);
    if (Math.floor(was / 8) !== Math.floor(this.hp / 8)) this.events.push({ t: 'hurt', hp: this.hp });
  }
  /** 바로 땅에 내린다 */
  land(): void {
    if (this.phase === 'ground') return;
    const speed = Math.min(-this.vy, DROP.free);
    this.x = clamp(this.x, -DROP.bounds.x, DROP.bounds.x);
    this.z = clamp(this.z, -DROP.bounds.z, DROP.bounds.z);
    this.alt = 0;
    this.phase = 'ground';
    this.t = 0;
    this.canopy = 0;
    this.error = this.distance;
    this.inside = this.error <= DROP.zone.r;
    this.events.push({ t: 'land', x: this.x, z: this.z, error: this.error, inside: this.inside, speed });
  }
}

/* ---------- 착지한 뒤의 교전 ---------- */
/** hp: 적 소대는 자리를 잡고 있어 조금 더 버틴다 */
export const SKIRMISH = { foes: 8, hp: 140, lives: 3, outro: 3.4 } as const;
/** 적 소대가 지키는 자리: 마을 광장 둘레와 강가 */
const POSTS = [[44, -5], [44, 5], [52, -7], [52, 7], [58, -3], [58, 3], [33, -9], [33, 9]] as const;

/** 집결지에서 마을까지: 적 소대 여덟을 모두 쓰러뜨리거나 마을 C를 점령하면 끝난다 */
export class Skirmish implements Mission {
  begun = false;
  outro = 0;
  private won = false;

  live(points: readonly Point[]): readonly Point[] {
    return points.slice(2);
  }
  get done(): boolean {
    return this.won;
  }
  foesLeft(sim: Sim): number {
    return this.begun ? sim.soldiers.filter((s) => s.team === 'enemy' && s.alive).length : SKIRMISH.foes;
  }
  /** 착지한 자리에 플레이어를 세우고 둘레에 분대를, 마을에 적 소대를 놓는다 */
  begin(sim: Sim, at: { x: number; z: number }, hp: number): void {
    this.begun = true;
    const { nav } = sim;
    const home = nav.nodes[nav.nearest({ x: at.x, y: 0, z: at.z })]!;
    const face = yawTo(FIELD_POINTS[2]!.x - home.x, FIELD_POINTS[2]!.z - home.z);
    const put = (s: Sim['player'], p: Vec3, yaw: number): void => {
      Object.assign(s, makeBody(p.x, p.y, p.z), { yaw, pitch: 0, alive: true, hp: s.team === 'enemy' ? SKIRMISH.hp : 100, spawnAt: sim.time, hurtAt: -99 });
      if (s.brain) s.brain.repathT = 0;
    };
    put(sim.player, home, face);
    sim.player.hp = hp;
    for (const s of sim.soldiers) if (s.brain && s.team === 'ally') put(s, nav.nodes[nav.randomNear(home, 7, sim.rng)]!, face);
    sim.soldiers.filter((s) => s.team === 'enemy').forEach((s, i) => {
      const [x, z] = POSTS[i % POSTS.length]!;
      put(s, nav.nodes[nav.nearest({ x, y: 0, z })]!, Math.PI / 2);
      s.loadout.refill();
    });
    [0, 1, 2].forEach((i) => Object.assign(sim.points[i]!, { owner: i === 2 ? 'enemy' : 'ally', value: i === 2 ? -1 : 1 }));
  }
  step(sim: Sim, dt: number): void {
    if (!this.begun) return;
    this.won ||= !this.foesLeft(sim) || sim.points[2]!.owner === 'ally';
    if (this.won) this.outro += dt;
  }
  judge(sim: Sim): Team | null {
    if (this.won) return this.outro >= SKIRMISH.outro ? 'ally' : null;
    return sim.player.deaths >= SKIRMISH.lives ? 'enemy' : null;
  }
  /** 남은 적을 모두 쓰러뜨린다 (자동 검증용) */
  complete(sim: Sim): void {
    for (const s of sim.soldiers) if (s.team === 'enemy' && s.alive) sim.damage(s, 9999, sim.player, false, 'rifle');
  }
}
