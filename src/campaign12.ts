import { STAGES10, total10, type SkyNo } from './core/campaign10';
import {
  canBrief12, continueLabel12, ENTRY12, Flow12, freshProgress12, isStage12, isUnlocked12, markCleared12, readProgress12, settle12, stageName12, stageScore12, STAGES12, total12,
  type GroundNo, type Progress12, type Stage12No,
} from './core/campaign12';
import { INTRO_SEC, total6, type Final } from './core/campaign6';
import { actOf, isFresh } from './core/campaign';
import { Dialogue } from './core/dialogue';
import type { Vec3 } from './core/math';
import type { Tactic } from './core/trenchops';
import type { Game } from './game';
import { AirdropFront } from './missions/airdrop';
import { AntitankFront } from './missions/antitank';
import type { TrenchFront } from './missions/trench';
import type { MissionEnd, Seat, SkyMission } from './missions/base';
import { BomberFront } from './missions/bomber';
import { CqbFront } from './missions/cqb';
import { DuelFront } from './missions/dogfight';
import { DropFront } from './missions/drop';
import type { TideEntry, TideLink } from './multiview';
import { CAMPAIGN6, type Scene } from './story';
import { CARRIER_OP } from './core/modern';
import { isAirOp } from './core/airdefop';
import { isNavalId, type NavalAct } from './core/navalop';
import type { SpecialId } from './core/special';
import { AirDefOps } from './airdefops';
import { ModernOps } from './modern';
import { NavalOps } from './navalops';
import { SpecialOps } from './special';
import { TankFront } from './tankfront';
import { Campaign12Ui } from './ui/campaign12';

/** 막이 시작되자마자 누르던 손가락이 컷신까지 넘기지 않게 한다(초) */
const SKIP_AFTER = 0.6;
const TIDE_AT: readonly TideEntry[] = ['naval', 'assault', 'aa-intro'];
const CUT = { id: 'c6-cut', title: '', lines: CAMPAIGN6.cut } as unknown as Scene;

/** 규칙과 화면을 따로 가진 막: 하늘의 네 막과 땅의 두 막 */
type MissionNo = SkyNo | GroundNo;
const isMission = (n: number): n is MissionNo => n >= 5 && n <= 10;

/**
 * 통합 캠페인 「최후의 불빛」의 진행. 순서·기록·점수는 core/campaign12에 있고, 여기서는
 * 다중 시점, 전차 전선, 보병 전장, 저마다의 규칙을 가진 여섯 막(missions/)을 열두 단계로 잇고 체크포인트를 남긴다.
 */
export class LastLight {
  readonly flow = new Flow12();
  readonly front: TankFront;
  readonly airdrop: AirdropFront;
  readonly bomber: BomberFront;
  readonly drop: DropFront;
  readonly duel: DuelFront;
  readonly cqb: CqbFront;
  readonly antitank: AntitankFront;
  private readonly skies: Record<MissionNo, SkyMission>;
  /** 특수작전(베타). 열두 막의 순서와 저장에는 끼지 않는다. */
  readonly ops: SpecialOps;
  /** 현대전 · 항모 출격. 특수작전 여덟과 따로 돈다. */
  readonly modern: ModernOps;
  /** 현대전 · 해전 네 막 「심연의 봉쇄선」 */
  readonly navy: NavalOps;
  /** 현대전 · 도시 방공 */
  readonly air: AirDefOps;
  readonly ui: Campaign12Ui;
  progress: Progress12;
  /** 베타 테스트: 모든 막 열기. 저장하지 않아 새로 고치면 꺼진다. */
  beta = false;
  private final: Final | null = null;
  /** 이번 막에서 새로 열린 일지 */
  private opened: string[] = [];
  /** 대공포 막이 끝났다. 다중 시점이 한 프레임을 다 돈 뒤에 걷어야 해서 다음 걸음으로 미룬다. */
  private landed = false;
  /** 막은 끝났지만 함께 깨는 방의 승패를 기다린다 */
  held = false;

  /** old10, old6: 열 막, 여섯 막이던 때의 저장. 새 저장이 비어 있을 때만 이어받고, 그대로 둔다. */
  constructor(private readonly game: Game, saved: string | null, old10: string | null, old6: string | null, private readonly save: (s: string) => void) {
    this.progress = readProgress12(saved, old10, old6);
    this.front = new TankFront(game, {
      secured: (b) => this.clear(3, b.record),
      done: () => this.card(),
      failed: () => this.lose({ ...this.front.battle!.record }),
    });
    const end = (stage: MissionNo): MissionEnd => ({ won: (r) => this.clear(stage, r), done: () => this.card(), lost: (r) => this.lose(r) });
    this.airdrop = new AirdropFront(game, end(5));
    this.bomber = new BomberFront(game, end(6));
    this.drop = new DropFront(game, end(7));
    this.duel = new DuelFront(game, end(8));
    this.cqb = new CqbFront(game, end(9));
    this.antitank = new AntitankFront(game, end(10));
    this.skies = { 5: this.airdrop, 6: this.bomber, 7: this.drop, 8: this.duel, 9: this.cqb, 10: this.antitank };
    this.ops = new SpecialOps(game);
    this.modern = new ModernOps(game);
    this.navy = new NavalOps(game);
    this.air = new AirDefOps(game);
    this.ui = new Campaign12Ui(() => this.progress, () => this.beta, {
      tap: () => {
        game.sound.start();
        game.sound.ui();
      },
      fresh: () => isFresh(game.progress),
      brief: (stage) => this.brief(stage),
      op: (id, tactic) => (id === CARRIER_OP ? this.carrier() : isNavalId(id) ? this.navy.open(id) : isAirOp(id) ? this.air.open() : this.special(id, tactic)),
      beta: () => void this.openAll(!this.beta),
      resume: () => this.resume(),
      skip: () => this.skip(),
      // 함께 깨는 중이면 다음 막과 다시 하기는 방이 정한다
      next: () => game.mp.proceed() || this.next(),
      retry: () => game.mp.proceed() || this.retry(),
      again: () => game.mp.proceed() || this.start(0),
      leave: () => {
        if (['card', 'failed', 'ending'].includes(this.flow.phase)) game.toTitle();
      },
    });
  }

  get active(): boolean {
    return this.flow.active;
  }
  /** 지금 벌어지는, 규칙을 따로 가진 막 */
  get sky(): SkyMission | null {
    return this.ops.front ?? (this.modern.front.on ? this.modern.front : null) ?? this.navy.front ?? (this.air.on ? this.air.front : null) ?? Object.values(this.skies).find((s) => s.on) ?? null;
  }
  /** 보병의 눈 대신 화면을 차지한 자리: 전차, 터렛, 낙하산, 조종석 */
  get seat(): Seat | null {
    return this.front.on ? this.front : this.sky?.manned ? this.sky : null;
  }
  get manned(): boolean {
    return !!this.seat;
  }
  /** 플레이어의 은폐를 잴 적의 눈. 보병 전장 밖에 적이 있는 막만 돌려준다. */
  get watcher(): Vec3 | null {
    return this.antitank.watcher;
  }
  /** 몸은 들판에 둔 채 다른 눈으로 보는 막: 자폭 드론과 직접 앉은 대공포 */
  get eyes(): AntitankFront | AirdropFront | TrenchFront | null {
    return this.antitank.piloting ? this.antitank : this.airdrop.mounted ? this.airdrop : this.ops.trench.piloting ? this.ops.trench : null;
  }
  get cut(): boolean {
    return this.flow.phase === 'tank-intro';
  }
  get clock(): number {
    return this.cut ? this.flow.elapsed : (this.sky ?? this.front).clock;
  }
  /** 보병 막의 목표 줄과 배너에 적는 이름 */
  get chapter(): string | null {
    return this.active ? STAGES12[this.flow.stage]!.no : null;
  }

  /* ---------- 시작과 끝 ---------- */
  /** 그 막부터 시작한다. opening: 상륙·컷신을 보고 시작할지 */
  start(stage: number = this.progress.next, opening = true): boolean {
    if (!isStage12(stage)) return false;
    this.leave();
    this.enter(stage);
    if (!opening && stage === 1) this.game.skipLanding();
    else if (!opening && stage === 2) this.game.tide.skip();
    else if (!opening && stage === 3) this.skip();
    return true;
  }
  /** 특수작전을 바로 시작한다. tactic은 참호전의 전술이다. */
  special(id: SpecialId, tactic: Tactic = 'frontal'): void {
    this.leave();
    this.game.tide.leave();
    this.ops.trench.tactic = tactic;
    this.ops.start(id);
    this.ui.close();
  }
  /** 현대전 · 항모 출격을 바로 시작한다 */
  carrier(): void {
    this.leave();
    this.game.tide.leave();
    this.modern.start();
    this.ui.close();
  }
  /** 해전의 한 막을 바로 시작한다 */
  naval(act: NavalAct): void {
    this.leave();
    this.game.tide.leave();
    this.navy.start(act);
    this.ui.close();
  }
  /** 도시 방공을 바로 시작한다 */
  cityAir(): void {
    this.leave();
    this.game.tide.leave();
    this.air.start();
    this.ui.close();
  }
  /** 이어 하기: 카드가 떠 있으면 다음 막으로, 아니면 저장된 막부터 */
  resume(): boolean {
    return this.flow.phase === 'card' ? this.next() : this.start();
  }
  private enter(stage: Stage12No): void {
    const { game, flow } = this;
    this.opened = [];
    this.held = false;
    this.final = null;
    this.sky?.close();
    // 구역 체크포인트는 막을 새로 시작할 때 지운다
    if (stage === 9) this.cqb.restart();
    // 다음 막의 화면을 미리 받아 두어 기다리지 않게 한다
    if (isMission(stage + 1)) this.warm((stage + 1) as MissionNo);
    if (stage <= 2) {
      flow.go(ENTRY12[stage]!);
      game.tide.enter(TIDE_AT[stage]!, this.link);
    } else if (stage === 3) this.board();
    else {
      this.front.close();
      flow.go(ENTRY12[stage]!);
      this.ui.phase('idle');
      this.march(stage);
      this.ui.close();
    }
  }
  private warm(stage: MissionNo): void {
    // 못 받았으면 막을 열 때 다시 받는다
    this.skies[stage].warm().catch(() => {});
  }
  /** 보병 막은 원래 있던 맵에서, 규칙을 따로 가진 막은 저마다의 전장에서 연다 */
  private march(stage: Stage12No): void {
    if (isMission(stage)) return this.skies[stage].open();
    const act = STAGES12[stage]!.act!;
    this.game.launch(actOf(act).mode, act);
  }
  /** 막 사이의 카드와 전장을 걷는다. 저장은 그대로 남는다. */
  leave(): void {
    this.ops.leave();
    this.modern.leave();
    this.navy.leave();
    this.air.leave();
    if (!this.active) return;
    this.flow.reset();
    this.landed = false;
    this.game.tide.leave();
    this.front.close();
    this.sky?.close();
    this.ui.phase('idle');
    this.ui.close();
  }
  /** 막을 끝냈다. 카드나 컷신이 뜨기 전에 체크포인트부터 남긴다. */
  private clear(stage: Stage12No, record: unknown): void {
    markCleared12(this.progress, stage, record);
    const { act } = STAGES12[stage]!;
    // 상륙·시가지·절벽은 작전 일지의 세 막이기도 하다
    if (act) this.opened.push(...this.game.learn(act));
    if (stage === 11) this.final = settle12(this.progress);
    this.store();
  }
  private store(): void {
    this.save(JSON.stringify(this.progress));
    this.ui.title();
  }
  reset(): void {
    this.progress = freshProgress12();
    this.store();
  }
  /** 베타 챕터 선택기를 켜고 끈다. 진행과 저장은 건드리지 않는다. */
  openAll(on: boolean): void {
    this.beta = on;
    this.ui.title();
  }
  /** 베타 챕터 선택기의 형편: 켜졌는지와 지금 누를 수 있는 막 */
  betaState(): { open: boolean; unlocked: number[] } {
    return { open: this.beta, unlocked: STAGES12.filter((s) => canBrief12(this.progress, s.id, this.beta)).map((s) => s.id) };
  }
  /** 브리핑 카드를 편다. 잠긴 막이면 false. */
  brief(stage: number): boolean {
    if (!canBrief12(this.progress, stage, this.beta)) return false;
    if (isMission(stage)) this.warm(stage);
    this.game.openStage(stage);
    return true;
  }

  /* ---------- 서막에서 제2막까지: 다중 시점 ---------- */
  private readonly link: TideLink = {
    name: CAMPAIGN6.name,
    code: CAMPAIGN6.code,
    views: STAGES12.slice(0, 3).map((s) => `${s.no} · ${s.title}`),
    cleared: (stage) => {
      const { mv } = this.game.tide;
      const { naval, aa, assault } = mv;
      if (stage === 0) this.clear(0, { fired: naval!.fired, hits: naval!.hits, bunkers: naval!.targets.filter((t) => t.destroyed).length, sec: mv.time });
      else if (stage === 1) this.clear(1, { ...assault, sec: this.game.sim.time });
      else {
        this.clear(2, { kills: aa!.kills, total: aa!.total, accuracy: aa!.accuracy, streak: aa!.bestStreak, sec: aa!.time });
        this.landed = true;
        return;
      }
      this.flow.go(STAGES12[stage + 1]!.key);
    },
    failed: (on) => void this.flow.go(on ? 'failed' : STAGES12[this.flow.stage]!.key),
  };

  /* ---------- 제3막: 전차 ---------- */
  /** 전차에 오르는 컷신부터 */
  private board(): void {
    const { game, flow } = this;
    game.tide.leave();
    game.deploy('landing', 1);
    flow.go('tank-intro');
    this.ui.close();
    this.front.open();
    this.change();
    game.talk.force(CUT, 0);
    this.ui.caption(CAMPAIGN6.cut[0]!);
  }
  /** 컷신을 끝낸다. 다 보았을 때도 이 길로 온다. */
  skip(): boolean {
    const { game, flow } = this;
    if (!this.cut || game.phase !== 'playing') return false;
    flow.go('tank');
    this.roll();
    return true;
  }
  skipKey(): boolean {
    return this.flow.elapsed >= SKIP_AFTER && this.skip();
  }
  private roll(): void {
    const { game } = this;
    this.change();
    game.input.lock();
    game.hud.banner('제3막 · 전선 관문까지 돌파하세요', 'ally');
    this.front.hint(game.input.touch ? '왼쪽 스틱으로 주행 · 오른쪽을 끌어 조준' : 'WASD 주행 · 좌클릭 주포 · 우클릭 망원과 기관총');
  }
  /** 단계가 바뀔 때마다: 누르던 단추를 놓고, 대화를 새 시계로 옮기고, 화면을 갈아입힌다 */
  private change(): void {
    const { game, flow } = this;
    game.input.clear();
    game.trauma = 0;
    game.talk = new Dialogue();
    if (this.cut) game.input.unlock();
    this.ui.phase(flow.phase);
  }
  private lose(record: object): void {
    const { game } = this;
    if (!game.mp.settle(false) || !this.flow.go('failed')) return;
    game.setPhase('ended');
    this.change();
    this.ui.openFailed(this.flow.stage, record);
    game.campaign.guard();
    game.sound.lose();
  }
  /** 실패한 막만 다시 한다 */
  retry(): boolean {
    const { game, flow } = this;
    if (flow.phase !== 'failed') return false;
    if (flow.stage <= 2) return game.tide.retry();
    flow.go(STAGES12[flow.stage]!.key);
    if (flow.stage === 3) {
      this.front.reset();
      game.setPhase('playing');
      this.ui.close();
      this.roll();
    } else {
      this.opened = [];
      this.march(flow.stage);
      this.ui.close();
    }
    return true;
  }

  /** 일시정지에서: 지금 막이나 작전을 처음부터 다시 연다. 맡은 판이 없으면 false. */
  restart(): boolean {
    const { ops, modern, navy, air } = this;
    if (ops.on) this.special(ops.id!, ops.id === 'special-op-trench' ? ops.trench.tactic : undefined);
    else if (modern.on) this.carrier();
    else if (navy.on) this.naval(navy.act!);
    else if (air.on) this.cityAir();
    else return this.active && this.start(this.flow.stage);
    return true;
  }

  /* ---------- 카드와 엔딩 ---------- */
  /** 자리를 옮기기 전에 쉬어 가는 막 완료 카드 */
  private card(): void {
    const { game, flow } = this;
    const { stage } = flow;
    this.held = !game.mp.settle(true);
    if (this.held || !flow.go('card')) return;
    this.landed = false;
    game.tide.leave();
    game.setPhase('ended');
    this.ui.phase('card');
    this.ui.openCard(stage, this.progress.records[stage]!, this.opened);
    game.campaign.guard();
    game.sound.win();
  }
  /** 다음 막으로 끊김 없이 이어진다 */
  next(): boolean {
    if (this.flow.phase !== 'card') return false;
    this.enter(this.flow.after);
    return true;
  }
  /** 보병 막의 승패를 가로챈다. 이긴 판만 맡고, 진 판은 원래의 리포트가 뜬다. */
  finish(win: boolean): boolean {
    const { game, flow, sky, ops, modern, navy, air } = this;
    const side = ops.on ? ops : modern.on ? modern : navy.on ? navy : null;
    if (air.on) {
      air.finish(win);
      return true;
    }
    if (side) {
      side.finish(win);
      return true;
    }
    if (!game.mp.settle(win)) return true;
    // 그런 막은 저마다 이긴 순간에 기록을 남겼다. 진 판도 그 막만 다시 한다.
    if (sky) {
      if (win) this.card();
      else this.lose(sky.record());
      return true;
    }
    if (flow.phase !== 'city' && flow.phase !== 'cliff') return false;
    if (!win) {
      flow.go('failed');
      return false;
    }
    const { player: { kills, deaths }, time, jammers } = game.sim;
    if (flow.phase === 'city') {
      this.clear(4, { jammers: jammers.filter((j) => !j.alive).length, point: 1, kills, deaths, sec: time });
      this.card();
      return true;
    }
    this.clear(11, { uplink: 1, kills, deaths, sec: time });
    flow.go('ending');
    game.setPhase('ended');
    this.ui.openEnding(this.progress, this.final!, this.opened);
    game.campaign.guard();
    game.sound.win();
    return true;
  }

  /* ---------- 매 프레임 ---------- */
  step(dt: number): void {
    const { flow, front, game, ops, modern } = this;
    if (ops.on) return ops.step(dt);
    if (modern.on) return modern.step(dt);
    if (this.navy.on) return this.navy.step(dt);
    if (this.air.on) return this.air.front.step(dt);
    if (!flow.active) return;
    flow.elapsed += dt;
    if (this.landed) return this.card();
    if (this.cut) {
      front.idle(dt);
      const { line } = game.talk;
      if (line && this.ui.caption(line)) game.sound.squelch();
      if (flow.elapsed >= INTRO_SEC) this.skip();
    } else if (front.on) front.step(dt);
    else this.sky?.step(dt);
  }

  /** 지금 단계를 바로 끝낸다 (자동 검증용) */
  advance(): boolean {
    const { game, flow, front, sky } = this;
    // 따라가는 쪽은 스스로 막을 넘기지 않는다
    if (game.mp.link.muted) return false;
    switch (flow.phase) {
      case 'anti_airdrop':
      case 'bomber_gunner':
      case 'paratrooper_drop':
      case 'dogfight':
      case 'cqb':
      case 'antitank':
        if (game.phase !== 'playing') return false;
        sky!.complete();
        sky!.settle();
        this.card();
        return true;
      case 'naval':
      case 'assault':
      case 'aa':
        if (game.phase !== 'playing') return false;
        game.tide.advance();
        if (this.landed) this.card();
        return true;
      case 'tank-intro':
        return this.skip();
      case 'tank':
        front.complete();
        front.settle();
        this.card();
        return true;
      case 'card':
        return this.next();
      case 'city':
      case 'cliff':
        if (game.phase !== 'playing') return false;
        game.winAct();
        return true;
      case 'failed':
        return this.retry();
      default:
        return false;
    }
  }

  /** 열 막이던 때의 번호로 옮긴 상태. 새 막 둘은 빠지고, 거기서 이어 할 때의 next는 마지막 신호(9)다. */
  state10() {
    const { cqb, antitank, beta, ...s } = this.state();
    const old = (n: number): number | null => STAGES12[n]!.old;
    const ten = STAGES12.filter((q) => q.old !== null).map((q) => q.id);
    const had = (list: readonly number[]): number[] => list.map(old).filter((n): n is Exclude<typeof n, null> => n !== null);
    const records = ten.map((i) => s.records[i]!);
    return {
      ...s, stage: s.stage === null ? null : old(s.stage), next: old(s.next) ?? 9, cleared: had(s.cleared), unlocked: had(s.unlocked),
      records, scores: ten.map((i) => s.scores[i]!), total: total10(records),
    };
  }
  /** 여섯 막이던 때의 번호로 옮긴 상태. 옛 검증 도구가 읽는다. */
  state6() {
    const { airdrop, bomber, drop, dogfight, ...s } = this.state10();
    const old = (n: number): number | null => STAGES10[n]!.old;
    const six = STAGES10.filter((q) => q.old !== null).map((q) => q.id);
    const had = (list: readonly number[]): number[] => list.map(old).filter((n): n is number => n !== null);
    return {
      ...s, stage: s.stage === null ? null : old(s.stage), next: old(s.next) ?? 5, cleared: had(s.cleared), unlocked: had(s.unlocked),
      records: six.map((i) => s.records[i]!), scores: six.map((i) => s.scores[i]!), total: total6(six.map((i) => s.records[i]!)),
    };
  }

  state() {
    const { flow, progress: p, ui } = this;
    return {
      active: flow.active,
      phase: flow.phase as string,
      stage: (flow.active ? flow.stage : null) as number | null,
      title: flow.active ? stageName12(flow.stage) : '',
      elapsed: flow.elapsed,
      next: p.next,
      cleared: [...p.cleared],
      unlocked: STAGES12.filter((s) => isUnlocked12(p, s.id)).map((s) => s.id as number),
      label: continueLabel12(p),
      records: p.records.map((r) => (r ? { ...r } : null)),
      scores: p.records.map((r, i) => stageScore12(i as Stage12No, r)),
      total: total12(p.records),
      best: { ...p.best },
      final: this.final && { ...this.final },
      cut: { active: this.cut, elapsed: this.cut ? flow.elapsed : 0, sec: INTRO_SEC },
      open: ui.open,
      tank: this.front.state(flow.phase === 'tank'),
      airdrop: this.airdrop.state(),
      bomber: this.bomber.state(),
      drop: this.drop.state(),
      dogfight: this.duel.state(),
      cqb: this.cqb.state(),
      antitank: this.antitank.state(),
      beta: this.betaState(),
    };
  }
}
