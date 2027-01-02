import { clamp, lerp, mulberry32, wrapAngle, yawTo, type Rng, type Vec3 } from './math';
import type { Sim } from './sim';
import { blocked, type Solid } from './solids';
import type { Foe } from './fpvdroner';
import type { Charger } from './trenchrush';
import type { TrenchWar } from './trenchwar';
import { DEPTH, inTrench } from './trenchmap';

/** 참호전의 세 전술. 전면전은 다섯 국면을 그대로 따르고, 교란과 후방기습은 저마다의 단계를 밟는다. */
export const TACTICS = ['frontal', 'feint', 'flank'] as const;
export type Tactic = (typeof TACTICS)[number];
export const isTactic = (v: unknown): v is Tactic => TACTICS.includes(v as Tactic);
export const TACTIC_NAME: Record<Tactic, string> = { frontal: '전면전', feint: '교란', flank: '후방기습' };
export const TACTIC_ABOUT: Record<Tactic, string> = {
  frontal: '포격을 버티고 기관총으로 막은 뒤, 들판으로 나가 되받아칩니다.',
  feint: '한쪽에 연막과 포격을 퍼부어 예비대를 묶고, 반대쪽 틈을 뚫습니다.',
  flank: '어둠과 연막을 따라 적 뒤로 돌아가 포진지·지휘부·보급고를 부숩니다.',
};
export interface StageInfo {
  id: string;
  name: string;
  goal: string;
}
/** 전면전의 단계. 국면 안에서 포격 대피와 기관총 방어, 역공이 나뉜다. */
export const FRONTAL: readonly StageInfo[] = [
  { id: 'shelter', name: '포격 대피', goal: '휘슬이 들리면 덮개로 숨어 포격을 버티세요' },
  { id: 'hmg', name: '기관총 방어', goal: '기관총을 잡고 몰려오는 보병을 막으세요' },
  { id: 'armor', name: '전차 저지', goal: '지뢰와 대전차 무기로 전차의 궤도와 옆을 노리세요' },
  { id: 'infiltrate', name: '참호 소탕', goal: '참호로 들어온 적 보병을 몰아내세요' },
  { id: 'swarm', name: '드론 저지', goal: '산탄총·그물·요격기로 드론을 막으세요' },
  { id: 'assault', name: '총공세 저지', goal: '기관총과 대전차 무기로 총공세를 막으세요' },
  { id: 'counter', name: '역공 돌파', goal: '참호를 나가 아군과 함께 남은 적을 치세요' },
];

export type OpEvent =
  | { t: 'stage'; no: number; of: number; name: string; goal: string }
  | { t: 'radio'; text: string }
  | { t: 'alarm'; at: Vec3 }
  | { t: 'planted'; at: Vec3 }
  | { t: 'target'; at: Vec3; name: string; left: number };

/** 작전 하나의 뼈대: 단계와 점수, 승패 */
export abstract class Op {
  abstract readonly kind: Exclude<Tactic, 'frontal'>;
  abstract readonly stages: readonly StageInfo[];
  /** 0부터 센 지금 단계와 그 안에서 지난 시간 */
  at = 0;
  t = 0;
  total = 0;
  why: string | null = null;
  protected readonly roll: Rng;

  constructor(protected readonly war: TrenchWar, seed: number) {
    this.roll = mulberry32(seed ^ 0x3d71);
  }
  get stage(): StageInfo {
    return this.stages[this.at]!;
  }
  abstract get status(): string;
  abstract get progress(): number;
  abstract get score(): number;
  abstract get won(): string;
  abstract setup(sim: Sim): void;
  abstract run(sim: Sim, dt: number): void;
  abstract report(): object;
  step(sim: Sim, dt: number): void {
    this.t += dt;
    this.total += dt;
    this.run(sim, dt);
  }
  /** 적 진지 f가 지금 플레이어를 쏘지 못하는지 */
  blind(_f: Foe): boolean {
    return false;
  }
  /** 나를 겨누는 사격의 명중률에 곱하는 값 */
  get wrath(): number {
    return 1;
  }
  /** 내 탄이 떨어진 자리, 폭발 */
  shot(_from: Vec3, _to: Vec3): void {}
  bang(_at: Vec3, _r: number, _n: number): void {}
  /** 글쇠 하나로 하는 작전 행동. 할 것이 없으면 null */
  action(_sim: Sim): string | null {
    return null;
  }
  act(_sim: Sim): boolean {
    return false;
  }
  protected go(id: string): void {
    this.at = this.stages.findIndex((s) => s.id === id);
    this.t = 0;
    this.tell();
  }
  tell(): void {
    const { name, goal } = this.stage;
    this.war.news.push({ t: 'stage', no: this.at + 1, of: this.stages.length, name, goal });
  }
  protected radio(text: string): void {
    this.war.news.push({ t: 'radio', text });
  }
  protected lose(why: string): void {
    this.why ??= why;
    this.war.forfeit();
  }
}

/* ---------- 교란 ---------- */
export type Side = 'west' | 'east';
export const FEINT = {
  /** 양동을 펼치는 곳과 실제로 뚫는 반대쪽 틈 */
  bait: { west: { x: -32, z: -24 }, east: { x: 32, z: -24 } },
  gap: { west: { x: -58, z: -41 }, east: { x: 58, z: -41 } },
  home: { x: 2, z: -49 },
  reserve: 8, guards: 5, decoys: 4, main: 6,
  /** 고르지 않으면 이만큼 뒤에 무전이 정한다(초) */
  plan: 15,
  /** 양동이 무르익어 틈이 열리는 정도와, 예비대가 돌아가는 정도 */
  open: 0.7, lost: 0.35,
  /** 끌려가고 돌아오는 빠르기(1초에) */
  rise: 0.055, fall: 0.03,
  /** 양동을 먹이는 것들의 몫 */
  feed: { men: 0.25, smoke: 0.25, shells: 0.45, fire: 0.3 },
  hold: 22, near: 16, limit: 330,
  /** 내가 틈에 없을 때 아군만으로 확보하는 빠르기와, 그렇게 채울 수 있는 몫 */
  alone: 0.4, most: 0.6,
} as const;
const other = (s: Side): Side => (s === 'west' ? 'east' : 'west');
const SIDE_NAME: Record<Side, string> = { west: '서쪽', east: '동쪽' };

export class FeintOp extends Op {
  readonly kind = 'feint';
  readonly stages: readonly StageInfo[] = [
    { id: 'plan', name: '양동 계획', goal: '양동을 펼칠 쪽을 고르세요' },
    { id: 'decoy', name: '양동 화력', goal: '양동 쪽에 포격과 연막, 사격을 퍼부으세요' },
    { id: 'breach', name: '틈 돌파', goal: '반대쪽 틈으로 나가 적 진지를 뚫으세요' },
    { id: 'secure', name: '틈 확보', goal: '뚫은 자리를 지키며 되밀려 오는 적을 막으세요' },
  ];
  side: Side | null = null;
  /** 예비대가 양동 쪽으로 끌려간 정도 0..1 */
  pull = 0;
  best = 0;
  /** 양동이 꺼져 예비대가 돌아왔는지 */
  collapsed = false;
  holdT = 0;
  private shells = 0;
  private fire = 0;
  private fireT = 2;
  private clearT = 0;
  readonly reserve: Charger[] = [];
  readonly guards: Charger[] = [];

  get gap(): { x: number; z: number } {
    return FEINT.gap[other(this.side ?? 'west')];
  }
  get bait(): { x: number; z: number } {
    return FEINT.bait[this.side ?? 'west'];
  }
  /** 예비대의 가운데 */
  get reserveX(): number {
    const live = this.reserve.filter((c) => c.hp > 0);
    return live.length ? live.reduce((a, c) => a + c.x, 0) / live.length : FEINT.home.x;
  }
  get status(): string {
    const id = this.stage.id;
    return id === 'plan' ? `결정까지 ${Math.max(0, Math.ceil(FEINT.plan - this.t))}초` : id === 'secure' ? `확보 ${Math.floor(this.holdT)}/${FEINT.hold}초` : id === 'breach' ? (this.collapsed ? '예비대가 돌아옴' : `틈의 적 ${this.guards.filter((c) => c.hp > 0).length}명`) : `양동 ${Math.round(this.pull * 100)}%`;
  }
  get progress(): number {
    return [0, 0.1 + Math.min(1, this.pull / FEINT.open) * 0.4, 0.55, 0.7 + 0.3 * (this.holdT / FEINT.hold)][this.at]!;
  }
  get score(): number {
    return Math.max(0, Math.round(600 + this.best * 300 + this.war.garrison.out * 40 - this.war.garrison.stats.lost * 20 - (this.collapsed ? 250 : 0) - this.total * 0.5));
  }
  get won(): string {
    return this.collapsed ? '양동은 꺼졌지만 반대쪽 틈을 끝내 뚫었습니다.' : '양동으로 예비대를 묶고 반대쪽 틈을 뚫었습니다.';
  }
  setup(): void {
    const { war } = this;
    war.battery.left = 4;
    war.garrison.call(FEINT.decoys + FEINT.main + 2, war.me);
    for (let i = 0; i < FEINT.reserve; i++) {
      const c = war.rush.spawn(FEINT.home.x + (i - (FEINT.reserve - 1) / 2) * 1.9, FEINT.home.z - (i % 2) * 1.6, 'reserve');
      this.reserve.push(c);
    }
    this.herd();
  }
  choose(side: Side): boolean {
    if (this.side) return false;
    this.side = side;
    const { war, bait, gap } = this;
    war.garrison.sortie(FEINT.decoys, bait.x, bait.z);
    for (const dx of [-6, 6]) war.screen(bait.x + dx, bait.z - 3, 7, 26);
    for (let i = 0; i < FEINT.guards; i++) {
      const c = war.rush.spawn(gap.x + (i - 2) * 3.4, gap.z - 4 - (i % 2) * 2, 'hunt');
      Object.assign(c, { goalX: gap.x, goalZ: gap.z - 3, leash: 11 });
      this.guards.push(c);
    }
    this.go('decoy');
    this.radio(`${SIDE_NAME[side]}에서 시끄럽게! 포격을 불러!`);
    return true;
  }
  override shot(_from: Vec3, to: Vec3): void {
    if (this.side && Math.abs(to.x - this.bait.x) < 22 && to.z < -6) this.fire = Math.min(FEINT.feed.fire, this.fire + 0.014);
  }
  override bang(at: Vec3): void {
    if (this.side && Math.hypot(at.x - this.bait.x, at.z - this.bait.z) < 24) this.shells = Math.min(FEINT.feed.shells, this.shells + 0.09);
  }
  override blind(f: Foe): boolean {
    return this.pull > 0.45 && Math.abs(f.x - this.gap.x) > 16;
  }
  /** 양동을 먹이는 것들의 합 */
  private feed(sim: Sim, dt: number): number {
    const { war, bait } = this;
    const { feed } = FEINT;
    let men = 0;
    for (const g of war.garrison.men) if (g.hp > 0 && g.order === 'sortie' && Math.abs(g.x - bait.x) < 20) men++;
    let smoke = 0;
    for (const c of sim.smoke.clouds) if (Math.abs(c.x - bait.x) < 20 && c.z < -6) smoke++;
    this.shells = Math.max(0, this.shells - dt * 0.012);
    this.fire = Math.max(0, this.fire - dt * 0.03);
    return Math.min(1, feed.men * Math.min(1, men / FEINT.decoys) + feed.smoke * Math.min(1, smoke / 2) + this.shells + this.fire);
  }
  /** 예비대를 끌려간 만큼 옮겨 세운다 */
  private herd(): void {
    const { home } = FEINT;
    const k = this.side ? this.pull : 0;
    const x = lerp(home.x, this.bait.x, k);
    const z = lerp(home.z, this.bait.z - 17, k);
    this.reserve.forEach((c, i) => {
      if (c.hp <= 0 || c.order !== 'reserve') return;
      c.goalX = x + (i - (FEINT.reserve - 1) / 2) * 1.9;
      c.goalZ = z - (i % 2) * 1.6;
      if (c.mode === 'hold' && Math.hypot(c.goalX - c.x, c.goalZ - c.z) > 1.6) [c.mode, c.t] = ['run', 0];
      if (c.mode === 'hold') c.yaw = this.side ? yawTo(this.bait.x - c.x, this.bait.z - c.z) : Math.PI;
    });
  }
  /** 예비대 n명이 틈으로 달려온다 */
  private back(n: number): number {
    const { gap } = this;
    const list = this.reserve.filter((c) => c.hp > 0 && c.order === 'reserve').slice(0, n);
    for (const c of list) Object.assign(c, { order: 'hunt', goalX: gap.x, goalZ: gap.z - 2, leash: 15, set: false, mode: 'run', t: 0 });
    return list.length;
  }
  private there(p: Vec3 & { hp?: number }): boolean {
    return (p.hp ?? 1) > 0 && Math.hypot(p.x - this.gap.x, p.z - this.gap.z) < FEINT.near && p.y > DEPTH - 0.3;
  }
  run(sim: Sim, dt: number): void {
    const { war, t } = this;
    const { id } = this.stage;
    if (id === 'plan') {
      if (t > FEINT.plan) this.choose(this.roll() < 0.5 ? 'west' : 'east');
      return;
    }
    const want = this.feed(sim, dt);
    this.pull = clamp(this.pull + clamp(want - this.pull, -FEINT.fall * dt, FEINT.rise * dt), 0, 1);
    this.best = Math.max(this.best, this.pull);
    this.herd();
    // 끌려간 예비대가 양동조를 쏜다. 연막이 짙으면 잘 맞지 않는다.
    if ((this.fireT -= dt) <= 0 && this.pull > 0.3) {
      this.fireT = 1.2 + this.roll() * 0.8;
      const c = this.reserve.find((q) => q.hp > 0 && q.order === 'reserve' && this.roll() < 0.5);
      const g = war.garrison.men.find((q) => q.hp > 0 && q.order === 'sortie' && Math.abs(q.x - this.bait.x) < 20 && this.roll() < 0.5);
      if (c && g) war.trade(sim, c, g, 0.3, 30);
    }
    if (id === 'decoy') {
      if (this.pull < FEINT.open && t < 110) return;
      war.garrison.call(FEINT.main + 3, sim.player);
      war.garrison.sortie(FEINT.main, this.gap.x, this.gap.z);
      this.go('breach');
      if (this.pull < FEINT.open) return this.fold();
      this.radio(`걸렸다! ${SIDE_NAME[other(this.side!)]} 틈이 비었다!`);
      return;
    }
    if (!this.collapsed && id === 'breach' && this.pull < FEINT.lost) this.fold();
    const men = war.garrison.men.filter((g) => this.there(g)).length;
    const here = this.there(sim.player) && sim.player.alive;
    if (id === 'breach') {
      const left = this.guards.filter((c) => c.hp > 0).length + (this.collapsed ? Math.max(0, this.reserve.filter((c) => c.hp > 0 && c.order === 'hunt').length - 2) : 0);
      this.clearT = left <= 1 && (here || men >= 3) ? this.clearT + dt : 0;
      if (this.clearT > 2.5) {
        this.go('secure');
        const n = this.back(this.collapsed ? FEINT.reserve : Math.round(FEINT.reserve * (1 - this.pull * 0.6)));
        this.radio(n ? '뚫렸다! 되밀려 온다, 버텨!' : '뚫렸다! 자리를 지켜!');
      }
    } else {
      // 아군이 버텨 주기는 하지만, 마지막은 내가 가서 굳혀야 한다
      if (here) this.holdT += dt;
      else if (men && this.holdT < FEINT.hold * FEINT.most) this.holdT += dt * FEINT.alone;
      if (this.holdT >= FEINT.hold) return war.win();
    }
    if (!here && !war.garrison.men.some((g) => g.hp > 0 && g.order === 'sortie' && Math.abs(g.x - this.gap.x) < 24) && t > 20) return this.lose('돌파조가 모두 쓰러졌습니다. 양동을 더 오래 끌고, 함께 틈으로 나가세요.');
    if (this.total > FEINT.limit) this.lose('돌파가 너무 늦어 적이 전열을 가다듬었습니다.');
  }
  private fold(): void {
    this.collapsed = true;
    this.back(FEINT.reserve);
    this.radio('양동이 꺼졌다! 예비대가 돌아온다!');
  }
  report() {
    const r2 = (n: number): number => Math.round(n * 100) / 100;
    const g = this.side ? this.gap : null;
    return {
      feint: {
        side: this.side, mainSide: this.side && other(this.side), pull: r2(this.pull), best: r2(this.best), collapsed: this.collapsed, open: this.at >= 2 && !this.collapsed,
        reserve: { x: r2(this.reserveX), alive: this.reserve.filter((c) => c.hp > 0).length, home: FEINT.home.x, bait: this.side ? this.bait.x : null },
        gap: g && { ...g, guards: this.guards.filter((c) => c.hp > 0).length }, hold: r2(this.holdT), need: FEINT.hold,
      },
    };
  }
}

/* ---------- 후방기습 ---------- */
export const FLANK = {
  start: { x: -62, z: 0 },
  targets: [
    { id: 'battery', name: '포진지', x: -52, z: -51, hp: 120 },
    { id: 'hq', name: '지휘부', x: 0, z: -50, hp: 120 },
    { id: 'depot', name: '보급고', x: 44, z: -50, hp: 120 },
  ],
  /** 보초가 오가는 길 */
  posts: [
    [[-62, -25], [-42, -25]], [[-58, -44], [-44, -43]], [[-46, -49], [-34, -48]], [[-30, -49], [-14, -50]], [[-8, -44], [8, -43]],
    [[11, -45], [10, -51]], [[16, -47], [32, -49]], [[12, -27], [34, -26]], [[38, -43], [54, -44]], [[52, -47], [50, -54.4]],
  ] as readonly (readonly (readonly [number, number])[])[],
  /** 우회로를 가려 주는 둑: x0·x1·z0·z1. 엎드려 걸으면 머리가 가려지고, 서면 드러난다. */
  berms: [[-67.4, -66.2, -49, -38], [-67.4, -66.2, -33, -21], [-62, -56.5, -53, -52], [-46, -33, -53, -52], [-28, -8, -53, -52], [4.5, 11, -53, -52], [13, 24, -53, -52], [28, 38, -53, -52]] as readonly (readonly [number, number, number, number])[],
  bermTop: 1.4,
  /** 보초의 시야: 거리(m), 부채꼴의 절반(라디안), 밤에 줄어드는 몫 */
  sight: { range: 36, cone: 0.72, night: 0.68, close: 3.2 },
  /** 자세와 걸음, 구덩이가 바꾸는 들킴 */
  low: 0.5, fast: 1.45, pit: 0.55,
  /** 이보다 희미하면 알아보지 못한다 */
  dim: 0.14,
  /** 눈에 띈 동안 차오르고, 벗어나면 가라앉는 빠르기(1초에) */
  rise: 1, fall: 0.12,
  /** 수상하다고 여겨 살피러 오는 정도 */
  wary: 0.45,
  /** 총성과 폭발이 들리는 거리와 더하는 발각도 */
  hear: { shot: 34, shotAdd: 0.2, bang: 60, bangAdd: 0.2 },
  /** 놓치기까지(초)와 그 뒤에 남는 발각도, 지원 병력 */
  lose: 13, after: 0.45, chase: 42, more: 4, moreAt: 12,
  /** 추격대의 사격이 전면전의 몇 배로 맞는지 */
  wrath: 3,
  charge: { reach: 4.6, fuse: 9, r: 7, n: 200 },
  /** 포대가 쏘아 주는 연막: 발수, 반경, 남는 시간, 다시 부르기까지 */
  veil: { count: 6, r: 8, life: 30, cooldown: 6 },
  limit: 480, deep: -38,
} as const;
export interface Target extends Vec3 {
  id: string;
  name: string;
  hp: number;
  solid: Solid;
}
interface Sentry {
  c: Charger;
  route: readonly (readonly [number, number])[];
  leg: number;
  restT: number;
  lookT: number;
}

export class FlankOp extends Op {
  readonly kind = 'flank';
  readonly stages: readonly StageInfo[] = [
    { id: 'infil', name: '야간 잠입', goal: '서쪽 비탈로 나가 보초를 피해 적 뒤로 돌아가세요' },
    { id: 'strike', name: '후방 타격', goal: '포진지·지휘부·보급고에 폭약을 붙이세요' },
    { id: 'exfil', name: '이탈', goal: '아군 참호로 돌아오세요' },
  ];
  readonly targets: Target[] = FLANK.targets.map((t) => ({ ...t, y: DEPTH, solid: { x0: t.x - 2, x1: t.x + 2, y0: DEPTH, y1: DEPTH + 1.9, z0: t.z - 1.4, z1: t.z + 1.4, mat: 'metal' } }));
  readonly berms: Solid[] = FLANK.berms.map(([x0, x1, z0, z1]) => ({ x0, x1, y0: DEPTH, y1: DEPTH + FLANK.bermTop, z0, z1, mat: 'dirt' }));
  readonly sentries: Sentry[] = [];
  readonly charges: { at: Vec3; t: number; target: Target }[] = [];
  /** 발각도 0..1. 가득 차면 들킨다. */
  seen = 0;
  spotted = false;
  alarms = 0;
  last: { x: number; z: number } = { x: 0, z: 0 };
  /** 이번 순간 보초의 눈에 들었는지 */
  eyed = false;
  private blindT = 0;
  private moreT = Infinity;
  private beat = 0;

  get left(): number {
    return this.targets.filter((t) => t.hp > 0).length;
  }
  get status(): string {
    return this.spotted ? '발각! 시야를 끊으세요' : this.stage.id === 'infil' ? `발각도 ${Math.round(this.seen * 100)}%` : this.stage.id === 'strike' ? `목표 ${3 - this.left}/3 파괴` : '참호로 복귀';
  }
  get progress(): number {
    return this.at === 0 ? 0.1 : this.at === 1 ? 0.2 + (3 - this.left) * 0.2 : 0.85;
  }
  get score(): number {
    return Math.max(0, Math.round(500 + (3 - this.left) * 150 + (this.alarms ? 0 : 400) - this.alarms * 60 - this.total * 0.4));
  }
  get won(): string {
    return this.alarms ? '세 목표를 모두 부수고 추격을 뿌리쳤습니다.' : '들키지 않고 세 목표를 모두 부쉈습니다. 은밀 보너스!';
  }
  setup(sim: Sim): void {
    const { war } = this;
    Object.assign(sim.player, { ...FLANK.start, yaw: Math.PI / 2 });
    war.battery.left = FLANK.veil.count;
    war.thin();
    for (const t of this.targets) war.raise(t.solid);
    for (const q of this.berms) war.raise(q);
    FLANK.posts.forEach((route, i) => {
      const c = war.rush.spawn(route[0]![0], route[0]![1], 'guard', 'rifleman');
      this.sentries.push({ c, route, leg: 1, restT: i * 0.7, lookT: 0 });
      this.march(this.sentries[i]!);
    });
    // 아군이 길목에 연막을 깔아 준다
    for (const [x, z] of [[-71, -19], [-68, -33]] as const) war.screen(x, z, 7, 55);
  }
  private march(s: Sentry): void {
    const [x, z] = s.route[s.leg]!;
    Object.assign(s.c, { goalX: x, goalZ: z, mode: 'run', t: 0 });
  }
  /** 보초 하나가 플레이어를 알아보는 세기 0..1 */
  private notice(sim: Sim, c: Charger): number {
    const p = sim.player;
    const { range, cone, night, close } = FLANK.sight;
    const far = Math.hypot(p.x - c.x, p.z - c.z);
    const reach = range * night;
    if (far > reach || p.y < DEPTH - 0.6) return 0;
    if (far > close && Math.abs(wrapAngle(yawTo(p.x - c.x, p.z - c.z) - c.yaw)) > cone) return 0;
    const eye = { x: c.x, y: c.y + 1.6, z: c.z };
    const body = { x: p.x, y: p.y + p.height * 0.7, z: p.z };
    if (blocked(eye, body, sim.solids)) return 0;
    const pit = this.war.craters.some((q) => Math.hypot(q.x - p.x, q.z - p.z) < q.r * 0.9);
    const fast = Math.hypot(p.vx, p.vz) > 5;
    const n = (1.15 - far / reach) * (p.crouch ? FLANK.low : 1) * (fast ? FLANK.fast : 1) * (pit ? FLANK.pit : 1) * sim.smoke.sight(eye, body) ** 2;
    return n > FLANK.dim ? n : 0;
  }
  override blind(): boolean {
    return !this.spotted;
  }
  /** 적 한복판에서 들키면 숨을 벽이 없다 */
  override get wrath(): number {
    return FLANK.wrath;
  }
  override shot(from: Vec3): void {
    this.noise(from, FLANK.hear.shot, FLANK.hear.shotAdd);
  }
  private noise(at: { x: number; z: number }, loud: number, add: number): void {
    if (this.spotted || !this.war.rush.noise(at, loud)) return;
    this.seen = Math.min(1, this.seen + add);
    this.last = { x: at.x, z: at.z };
  }
  override bang(at: Vec3, r: number, n: number): void {
    for (const t of this.targets) {
      const far = Math.hypot(Math.max(t.solid.x0 - at.x, 0, at.x - t.solid.x1), Math.max(t.solid.z0 - at.z, 0, at.z - t.solid.z1));
      if (t.hp > 0 && far < r) this.break(t, n * (1.1 - far / r));
    }
    this.noise(at, FLANK.hear.bang, FLANK.hear.bangAdd);
  }
  private break(t: Target, n: number): void {
    t.hp = Math.max(0, t.hp - n);
    if (t.hp) return;
    if (t.id === 'battery') this.war.silence(t);
    this.war.news.push({ t: 'target', at: { x: t.x, y: DEPTH + 1, z: t.z }, name: t.name, left: this.left });
    this.radio(this.left ? `${t.name} 파괴! 남은 목표 ${this.left}` : '모두 부쉈다! 참호로 돌아와!');
  }
  /** 손이 닿는 성한 목표 */
  private reach(sim: Sim): Target | null {
    const p = sim.player;
    return this.targets.find((t) => t.hp > 0 && Math.hypot(t.x - p.x, t.z - p.z) < FLANK.charge.reach && !this.charges.some((c) => c.target === t)) ?? null;
  }
  override action(sim: Sim): string | null {
    return this.reach(sim) ? '폭약 설치' : null;
  }
  override act(sim: Sim): boolean {
    const t = this.reach(sim);
    if (!t) return false;
    const p = sim.player;
    const at = { x: clamp(p.x, t.solid.x0, t.solid.x1), y: DEPTH + 0.5, z: clamp(p.z, t.solid.z0, t.solid.z1) };
    this.charges.push({ at, t: FLANK.charge.fuse, target: t });
    this.war.news.push({ t: 'planted', at });
    return true;
  }
  /** 경보: 둘레의 보초가 쫓아오고, 조금 뒤 지원이 온다 */
  alarm(): void {
    if (this.spotted) return;
    this.spotted = true;
    this.seen = 1;
    this.alarms++;
    this.blindT = 0;
    this.moreT = FLANK.moreAt;
    this.war.news.push({ t: 'alarm', at: { ...this.last, y: DEPTH } });
    this.radio('들켰다! 엎드려 시야를 끊어!');
  }
  private chase(): void {
    for (const s of this.sentries) {
      const { c } = s;
      if (c.hp <= 0 || Math.hypot(c.x - this.last.x, c.z - this.last.z) > FLANK.chase) continue;
      if (c.order !== 'hunt') Object.assign(c, { order: 'hunt', set: false, mode: 'run', t: 0 });
      [c.goalX, c.goalZ] = [this.last.x, this.last.z];
    }
  }
  private calm(): void {
    this.spotted = false;
    this.seen = FLANK.after;
    this.radio('놓친 모양이다. 몸을 낮춰.');
    for (const s of this.sentries) if (s.c.hp > 0) {
      s.c.order = 'guard';
      this.march(s);
    }
  }
  private patrol(s: Sentry, i: number, dt: number): void {
    const { c } = s;
    if (c.hp <= 0 || c.order !== 'guard') return;
    if (c.mode !== 'hold') return;
    s.restT -= dt;
    s.lookT += dt;
    // 멈춰 선 동안 좌우를 살핀다
    if (c.mind.alertT <= 0) c.yaw = yawTo(s.route[s.leg]![0] - s.route[1 - s.leg]![0], s.route[s.leg]![1] - s.route[1 - s.leg]![1]) + Math.sin(s.lookT * 0.9 + i) * 1.1;
    if (s.restT > 0) return;
    s.restT = 2.5 + this.roll() * 2.5;
    s.leg = 1 - s.leg;
    this.march(s);
  }
  run(sim: Sim, dt: number): void {
    const p = sim.player;
    const { war } = this;
    this.sentries.forEach((s, i) => this.patrol(s, i, dt));
    // 보초 둘씩 돌아가며 살핀다. 들킴은 가장 또렷이 본 눈을 따른다.
    this.beat++;
    let top = 0;
    for (let i = this.beat % 3; i < this.sentries.length; i += 3) {
      const { c } = this.sentries[i]!;
      if (c.hp > 0) top = Math.max(top, this.notice(sim, c));
    }
    this.eyed = top > 0;
    if (top > 0) {
      this.last = { x: p.x, z: p.z };
      this.seen = Math.min(1, this.seen + top * FLANK.rise * dt * 3);
      this.blindT = 0;
    } else {
      this.blindT += dt;
      if (!this.spotted && this.blindT > 1) this.seen = Math.max(0, this.seen - FLANK.fall * dt);
    }
    if (this.seen >= 1) this.alarm();
    if (this.spotted) {
      this.chase();
      if ((this.moreT -= dt) <= 0) {
        this.moreT = Infinity;
        for (let i = 0; i < FLANK.more; i++) {
          const c = war.rush.spawn(clamp(this.last.x + (this.last.x > 0 ? -26 : 26) + i * 1.8, -70, 70), -53, 'hunt');
          this.sentries.push({ c, route: [[c.x, -50], [c.x + 10, -50]], leg: 0, restT: 2, lookT: 0 });
        }
      }
      if (this.blindT > FLANK.lose) this.calm();
    } else if (this.seen > FLANK.wary) {
      // 가장 가까운 보초가 수상한 쪽을 살피러 간다
      const near = this.sentries.reduce<Sentry | null>((a, s) => (s.c.hp > 0 && (!a || Math.hypot(s.c.x - this.last.x, s.c.z - this.last.z) < Math.hypot(a.c.x - this.last.x, a.c.z - this.last.z)) ? s : a), null);
      if (near && Math.hypot(near.c.x - this.last.x, near.c.z - this.last.z) > 7 && near.c.mode === 'hold') Object.assign(near.c, { goalX: this.last.x, goalZ: this.last.z, mode: 'run', t: 0 });
    }
    for (const c of this.charges) if ((c.t -= dt) <= 0) {
      war.boom(sim, c.at, FLANK.charge.r, FLANK.charge.n);
      if (c.target.hp > 0) this.break(c.target, 999);
    }
    for (let i = this.charges.length - 1; i >= 0; i--) if (this.charges[i]!.t <= 0) this.charges.splice(i, 1);
    if (this.stage.id === 'infil' && ((p.z < FLANK.deep && p.y > DEPTH - 0.3) || this.left < 3)) this.go('strike');
    if (this.stage.id === 'strike' && !this.left) this.go('exfil');
    if (this.stage.id === 'exfil' && p.alive && inTrench(p.x, p.z) && p.y < DEPTH - 0.3) return war.win();
    if (this.total > FLANK.limit) this.lose('날이 밝아 적 뒤에 갇혔습니다. 더 빠르게 움직이세요.');
  }
  report() {
    const r2 = (n: number): number => Math.round(n * 100) / 100;
    return {
      flank: {
        detection: r2(this.seen), spotted: this.spotted, alarms: this.alarms, stealth: !this.alarms, eyed: this.eyed, night: true, sight: r2(FLANK.sight.range * FLANK.sight.night),
        targets: this.targets.map((t) => ({ id: t.id, name: t.name, x: t.x, z: t.z, hp: r2(t.hp), destroyed: t.hp <= 0 })), destroyed: 3 - this.left, charges: this.charges.length,
        sentries: this.sentries.filter((s) => s.c.hp > 0).map((s) => ({ x: r2(s.c.x), z: r2(s.c.z), yaw: r2(s.c.yaw), order: s.c.order })),
      },
    };
  }
}
export const makeOp = (tactic: Tactic, war: TrenchWar, seed: number): FeintOp | FlankOp | null => (tactic === 'feint' ? new FeintOp(war, seed) : tactic === 'flank' ? new FlankOp(war, seed) : null);
