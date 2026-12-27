import {
  continueLabel, ENTRY, Flow6, freshProgress6, INTRO_SEC, isStage, isUnlocked, markCleared, readProgress6, settle6, stageName, stageScore, STAGES6, total6,
  type Final, type Progress6, type StageNo,
} from './core/campaign6';
import { actOf, isFresh } from './core/campaign';
import { Dialogue } from './core/dialogue';
import type { Game } from './game';
import type { TideEntry, TideLink } from './multiview';
import { CAMPAIGN6, type Scene } from './story';
import { TankFront } from './tankfront';
import { Campaign6Ui } from './ui/campaign6';

/** 막이 시작되자마자 누르던 손가락이 컷신까지 넘기지 않게 한다(초) */
const SKIP_AFTER = 0.6;
const TIDE_AT: readonly TideEntry[] = ['naval', 'assault', 'aa-intro'];
const CUT = { id: 'c6-cut', title: '', lines: CAMPAIGN6.cut } as unknown as Scene;

/**
 * 통합 캠페인 「최후의 불빛」의 진행. 순서·기록·점수는 core/campaign6에 있고, 여기서는
 * 이미 있는 것들(다중 시점, 보병 전장)과 새 전차 전선을 여섯 막으로 잇고 체크포인트를 남긴다.
 */
export class LastLight {
  readonly flow = new Flow6();
  readonly front: TankFront;
  readonly ui: Campaign6Ui;
  progress: Progress6;
  private final: Final | null = null;
  /** 이번 막에서 새로 열린 일지 */
  private opened: string[] = [];
  /** 대공포 막이 끝났다. 다중 시점이 한 프레임을 다 돈 뒤에 걷어야 해서 다음 걸음으로 미룬다. */
  private landed = false;

  constructor(private readonly game: Game, saved: string | null, private readonly save: (s: string) => void) {
    this.progress = readProgress6(saved);
    this.front = new TankFront(game, {
      secured: (b) => this.clear(3, b.record),
      done: () => this.card(),
      failed: () => this.lose(),
    });
    this.ui = new Campaign6Ui(() => this.progress, {
      tap: () => {
        game.sound.start();
        game.sound.ui();
      },
      fresh: () => isFresh(game.progress),
      brief: (stage) => this.brief(stage),
      resume: () => this.resume(),
      skip: () => this.skip(),
      next: () => this.next(),
      retry: () => this.retry(),
      again: () => this.start(0),
      leave: () => {
        if (['card', 'failed', 'ending'].includes(this.flow.phase)) game.toTitle();
      },
    });
  }

  get active(): boolean {
    return this.flow.active;
  }
  /** 전차 전선이 화면을 차지하고 있다 */
  get manned(): boolean {
    return this.front.on;
  }
  get cut(): boolean {
    return this.flow.phase === 'tank-intro';
  }
  get clock(): number {
    return this.cut ? this.flow.elapsed : this.front.battle!.time;
  }
  /** 보병 막의 목표 줄과 배너에 적는 이름 */
  get chapter(): string | null {
    return this.active ? STAGES6[this.flow.stage]!.no : null;
  }

  /* ---------- 시작과 끝 ---------- */
  /** 그 막부터 시작한다. opening: 상륙·컷신을 보고 시작할지 */
  start(stage: number = this.progress.next, opening = true): boolean {
    if (!isStage(stage)) return false;
    this.leave();
    this.enter(stage);
    if (!opening && stage === 1) this.game.skipLanding();
    else if (!opening && stage === 2) this.game.tide.skip();
    else if (!opening && stage === 3) this.skip();
    return true;
  }
  /** 이어 하기: 카드가 떠 있으면 다음 막으로, 아니면 저장된 막부터 */
  resume(): boolean {
    return this.flow.phase === 'card' ? this.next() : this.start();
  }
  private enter(stage: StageNo): void {
    const { game, flow } = this;
    this.opened = [];
    this.final = null;
    if (stage <= 2) {
      flow.go(ENTRY[stage]!);
      game.tide.enter(TIDE_AT[stage]!, this.link);
    } else if (stage === 3) this.board();
    else {
      this.front.close();
      flow.go(ENTRY[stage]!);
      this.ui.phase('idle');
      this.march(stage);
      this.ui.close();
    }
  }
  /** 원래 있던 보병 막을 그 맵에서 연다 */
  private march(stage: StageNo): void {
    const act = STAGES6[stage]!.act!;
    this.game.launch(actOf(act).mode, act);
  }
  /** 막 사이의 카드와 전장을 걷는다. 저장은 그대로 남는다. */
  leave(): void {
    if (!this.active) return;
    this.flow.reset();
    this.landed = false;
    this.game.tide.leave();
    this.front.close();
    this.ui.phase('idle');
    this.ui.close();
  }
  /** 막을 끝냈다. 카드나 컷신이 뜨기 전에 체크포인트부터 남긴다. */
  private clear(stage: StageNo, record: unknown): void {
    markCleared(this.progress, stage, record);
    const { act } = STAGES6[stage]!;
    // 상륙·시가지·절벽은 작전 일지의 세 막이기도 하다
    if (act) this.opened.push(...this.game.learn(act));
    if (stage === 5) this.final = settle6(this.progress);
    this.store();
  }
  private store(): void {
    this.save(JSON.stringify(this.progress));
    this.ui.title();
  }
  reset(): void {
    this.progress = freshProgress6();
    this.store();
  }
  /** 브리핑 카드를 편다. 잠긴 막이면 false. */
  brief(stage: number): boolean {
    if (!isStage(stage) || !isUnlocked(this.progress, stage)) return false;
    this.game.openStage(stage);
    return true;
  }

  /* ---------- 서막에서 제2막까지: 다중 시점 ---------- */
  private readonly link: TideLink = {
    name: CAMPAIGN6.name,
    code: CAMPAIGN6.code,
    views: STAGES6.slice(0, 3).map((s) => `${s.no} · ${s.title}`),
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
      this.flow.go(STAGES6[stage + 1]!.key);
    },
    failed: (on) => void this.flow.go(on ? 'failed' : STAGES6[this.flow.stage]!.key),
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
  private lose(): void {
    const { game } = this;
    if (!this.flow.go('failed')) return;
    game.setPhase('ended');
    this.change();
    this.ui.openFailed({ ...this.front.battle!.record });
    game.campaign.guard();
    game.sound.lose();
  }
  /** 실패한 막만 다시 한다 */
  retry(): boolean {
    const { game, flow } = this;
    if (flow.phase !== 'failed') return false;
    if (flow.stage <= 2) return game.tide.retry();
    flow.go(STAGES6[flow.stage]!.key);
    if (flow.stage === 3) {
      this.front.reset();
      game.setPhase('playing');
      this.ui.close();
      this.roll();
    } else {
      this.opened = [];
      this.march(flow.stage);
    }
    return true;
  }

  /* ---------- 카드와 엔딩 ---------- */
  /** 자리를 옮기기 전에 쉬어 가는 막 완료 카드 */
  private card(): void {
    const { game, flow } = this;
    const { stage } = flow;
    if (!flow.go('card')) return;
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
    const { game, flow } = this;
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
    this.clear(5, { uplink: 1, kills, deaths, sec: time });
    flow.go('ending');
    game.setPhase('ended');
    this.ui.openEnding(this.progress, this.final!, this.opened);
    game.campaign.guard();
    game.sound.win();
    return true;
  }

  /* ---------- 매 프레임 ---------- */
  step(dt: number): void {
    const { flow, front, game } = this;
    if (!flow.active) return;
    flow.elapsed += dt;
    if (this.landed) return this.card();
    if (this.cut) {
      front.idle(dt);
      const { line } = game.talk;
      if (line && this.ui.caption(line)) game.sound.squelch();
      if (flow.elapsed >= INTRO_SEC) this.skip();
    } else if (front.on) front.step(dt);
  }

  /** 지금 단계를 바로 끝낸다 (자동 검증용) */
  advance(): boolean {
    const { game, flow, front } = this;
    switch (flow.phase) {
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

  state() {
    const { flow, progress: p, ui } = this;
    return {
      active: flow.active,
      phase: flow.phase,
      stage: flow.active ? flow.stage : null,
      title: flow.active ? stageName(flow.stage) : '',
      elapsed: flow.elapsed,
      next: p.next,
      cleared: [...p.cleared],
      unlocked: STAGES6.filter((s) => isUnlocked(p, s.id)).map((s) => s.id),
      label: continueLabel(p),
      records: p.records.map((r) => (r ? { ...r } : null)),
      scores: p.records.map((r, i) => stageScore(i as StageNo, r)),
      total: total6(p.records),
      best: { ...p.best },
      final: this.final && { ...this.final },
      cut: { active: this.cut, elapsed: this.cut ? flow.elapsed : 0, sec: INTRO_SEC },
      open: ui.open,
      tank: this.front.state(flow.phase === 'tank'),
    };
  }
}
