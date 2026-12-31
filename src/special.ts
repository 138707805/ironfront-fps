import type { Reaction } from './core/trench';
import { isReaction } from './core/trench';
import type { WaveNo } from './core/defense';
import { nextOp, opOf, OPS, type SpecialId } from './core/special';
import type { Game } from './game';
import type { MissionEnd, SkyMission } from './missions/base';
import { CtFront } from './missions/ct';
import { DefenseFront } from './missions/defense';
import { StealthFront, TelFront } from './missions/infil';
import { idleHalo, idleMount, idleWay, idleMountain } from './missions/mountain';
import { idleHelo, idleRaid } from './missions/raid';
import { StrikeFront } from './missions/strike';
import { TrenchFront } from './missions/trench';
import { statRows, SpecialSheet } from './ui/special';

/**
 * 특수작전(베타)의 진행. 캠페인의 순서·저장·점수와 얽히지 않는다: 고르는 즉시 시작하고, 끝나면 결과 카드만 띄운다.
 * 공습 세 단계는 카드에서 다음 단계로 이어진다.
 */
export class SpecialOps {
  readonly strike: StrikeFront;
  readonly defense: DefenseFront;
  readonly trench: TrenchFront;
  readonly ct: CtFront;
  readonly stealth: StealthFront;
  readonly tel: TelFront;
  private readonly fronts: Record<SpecialId, SkyMission>;
  private readonly sheet: SpecialSheet;
  id: SpecialId | null = null;
  phase: 'idle' | 'playing' | 'result' = 'idle';
  private won = false;

  constructor(private readonly game: Game) {
    const end: MissionEnd = { won: () => {}, done: () => this.close(true), lost: () => this.close(false) };
    this.strike = new StrikeFront(game, end);
    this.defense = new DefenseFront(game, end);
    this.trench = new TrenchFront(game, end);
    this.ct = new CtFront(game, end);
    this.stealth = new StealthFront(game, end);
    this.tel = new TelFront(game, end);
    this.fronts = {
      'special-op-airstrike-1': this.strike, 'special-op-airstrike-2': this.strike, 'special-op-airstrike-3': this.strike, 'special-op-defense': this.defense,
      'special-op-trench': this.trench, 'special-op-ct': this.ct, 'special-op-stealth': this.stealth, 'special-op-tel': this.tel,
    };
    const tap = (): void => {
      game.sound.start();
      game.sound.ui();
    };
    this.sheet = new SpecialSheet({ tap, retry: () => void this.retry(), next: () => void this.next(), leave: () => this.phase === 'result' && game.toTitle() });
  }

  get on(): boolean {
    return this.phase !== 'idle';
  }
  /** 지금 벌어지는 작전 */
  get front(): SkyMission | null {
    return this.id && this.fronts[this.id].on ? this.fronts[this.id] : null;
  }

  /** 앞서 걷을 것은 부른 쪽(LastLight)이 걷는다 */
  start(id: SpecialId): void {
    this.front?.close();
    this.id = id;
    this.won = false;
    this.phase = 'playing';
    const { stage } = opOf(id);
    this.strike.stage = stage;
    this.defense.from = 1;
    if (id === 'special-op-ct') this.ct.restart();
    this.fronts[id].open();
    this.sheet.close();
  }
  retry(): boolean {
    if (!this.id || this.phase !== 'result') return false;
    // 대테러 작전은 확보한 구역부터 잇는다
    const { id } = this;
    this.phase = 'playing';
    this.won = false;
    this.fronts[id].close();
    this.fronts[id].open();
    this.sheet.close();
    return true;
  }
  /** 공습의 다음 단계로 이어진다 */
  next(): boolean {
    const to = this.id && this.phase === 'result' && this.won ? nextOp(this.id) : null;
    if (to) this.start(to);
    return !!to;
  }
  leave(): void {
    if (!this.on) return;
    const { front } = this;
    this.phase = 'idle';
    front?.close();
    this.id = null;
    this.sheet.close();
  }
  private close(won: boolean): void {
    const { game, id } = this;
    if (!id || this.phase !== 'playing') return;
    this.phase = 'result';
    this.won = won;
    game.input.clear();
    game.setPhase('ended');
    this.sheet.open(opOf(id), won, statRows(this.fronts[id].record() as Record<string, number | boolean>), nextOp(id), this.fronts[id].reason);
    game.campaign.guard();
    if (won) game.sound.win();
    else game.sound.lose();
  }
  finish(won: boolean): void {
    this.close(won);
  }
  step(dt: number): void {
    this.front?.step(dt);
  }

  /* ---------- 자동 검증용 ---------- */
  /** 지금 국면을 바로 넘긴다: 방어는 파도 하나, 대테러는 구역 하나, 나머지는 단계 하나. 카드에서는 다음 작전. */
  advance(): boolean {
    if (this.phase === 'result') return this.next() || this.retry();
    switch (this.id) {
      case 'special-op-defense':
        return this.defense.advance();
      case 'special-op-ct':
        return this.ct.skip();
      case 'special-op-stealth':
        return this.stealth.advance();
      case 'special-op-tel':
        return this.tel.advance();
      case 'special-op-trench':
        return this.trench.advance();
      default:
        return this.complete();
    }
  }
  /** 바로 이기고 결과 카드를 띄운다 */
  complete(): boolean {
    const { front } = this;
    if (this.phase !== 'playing' || !front?.complete()) return false;
    front.settle();
    this.close(true);
    return true;
  }
  stage(n: number): boolean {
    const id = `special-op-airstrike-${n}`;
    const op = OPS.find((o) => o.id === id);
    if (op) this.game.six.special(op.id);
    return !!op;
  }
  fire(): boolean {
    if (this.phase !== 'playing') return false;
    if (this.strike.on) return this.strike.fire();
    if (this.defense.on) return this.defense.intercept();
    if (this.stealth.on || this.tel.on) return this.advance();
    return false;
  }
  /** 지금 벌어지는 산악 작전 */
  get peak(): StealthFront | TelFront | null {
    return this.stealth.on ? this.stealth : this.tel.on ? this.tel : null;
  }
  mountain() {
    return { ...(this.peak?.mountain() ?? idleMountain()), ...(this.peak?.raid() ?? idleRaid()) };
  }
  halo() {
    return { ...(this.peak?.halo() ?? idleHalo()), escort: this.escort };
  }
  /** 고공침투에서 함께 나는 기체의 수. 은밀 단독 강하라 늘 0이다. */
  get escort(): number {
    return this.peak?.escort ?? 0;
  }
  heloState() {
    return this.peak?.heloState() ?? idleHelo();
  }
  way() {
    return this.peak?.way() ?? idleWay();
  }
  mount() {
    return this.peak?.mount() ?? idleMount();
  }
  /** 산악 작전을 처음부터: 카드에서도, 싸우는 중에도 */
  again(): boolean {
    return this.retry() || !!this.peak?.jump('drop');
  }
  scene(kind: string): boolean {
    if (!isReaction(kind)) return false;
    if (!this.trench.on || this.phase !== 'playing') this.game.six.special('special-op-trench');
    return this.trench.play(kind satisfies Reaction);
  }
  wave(n: number): boolean {
    if (![1, 2, 3].includes(n)) return false;
    if (!this.defense.on || this.phase !== 'playing') this.game.six.special('special-op-defense');
    return this.defense.jump(n as WaveNo);
  }
  state() {
    const { id, phase, front } = this;
    if (!id) return { active: false as const, id: null, no: '', title: '', stage: null, phase, state: 'idle', sec: 0 };
    const { no, title, stage } = opOf(id);
    const detail = (front ? (front === this.ct ? this.ctState() : front.state()) : {}) as { state?: string; phase?: string };
    return {
      active: true as const, id, no, title, stage: id.includes('airstrike') ? stage : null, sec: front ? Math.round(front.clock * 100) / 100 : 0,
      ...detail, phase, step: detail.phase ?? null, state: phase === 'result' ? (this.won ? 'won' : 'lost') : detail.state ?? 'playing',
    };
  }
  private ctState() {
    const { done, failed, doors, foes, killed, total, left, sector, name, sectors, secured, hp, prompt, exposure } = this.ct.state();
    return { state: done ? 'won' : failed ? 'lost' : 'playing', hp, sector, name, sectors, secured, left, killed, total, prompt, exposure, foes: foes.length, doors: { total: doors.length, open: doors.filter((d) => d.state === 'open').length, locked: doors.filter((d) => d.locked).length } };
  }
}
