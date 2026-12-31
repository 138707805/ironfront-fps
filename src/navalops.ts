import type { NavalFront, NavalKit } from './missions/navalop';
import { StraitFront } from './missions/naval1';
import { EscortFront } from './missions/naval2';
import { RouteFront } from './missions/naval3';
import { LastFront } from './missions/naval4';
import type { MissionEnd } from './missions/base';
import { NAVAL_OPS, navalOf, nextNaval, type NavalAct, type NavalId } from './core/navalop';
import type { Game } from './game';
import { navalStats, NavalSheet, NavalUi } from './ui/navalop';
import type { DeepView } from './view/missions/navaldeep';
import type { SeaView } from './view/missions/navalsea';

/** 처음 부를 때 한 번 만든다. 실패하면 다음에 다시 받는다. */
const once = <T>(make: () => Promise<T>): (() => Promise<T>) => {
  let p: Promise<T> | null = null;
  return () => (p ??= make().catch((e: unknown) => {
    p = null;
    throw e;
  }));
};

/**
 * 현대전 해전 「심연의 봉쇄선」 네 막의 진행: 브리핑 → 전투 → 결과 카드 → 다음 막.
 * 열두 막의 기록·항모 출격·특수작전 여덟의 순서에는 끼지 않고, 아무것도 저장하지 않는다.
 */
export class NavalOps {
  readonly fronts: Readonly<Record<NavalAct, NavalFront>>;
  private readonly sheet: NavalSheet;
  act: NavalAct | null = null;
  phase: 'idle' | 'brief' | 'playing' | 'result' = 'idle';
  private won: boolean | null = null;

  constructor(private readonly game: Game) {
    const end: MissionEnd = { won: () => {}, done: () => this.finish(true), lost: () => this.finish(false) };
    const kit: NavalKit = {
      ui: new NavalUi(),
      sea: once<SeaView>(async () => new (await import('./view/missions/navalsea')).SeaView(game.world.time, game.mobile)),
      deep: once<DeepView>(async () => new (await import('./view/missions/navaldeep')).DeepView(game.world.time, game.mobile)),
    };
    this.fronts = { 1: new StraitFront(game, end, kit), 2: new EscortFront(game, end, kit), 3: new RouteFront(game, end, kit), 4: new LastFront(game, end, kit) } as unknown as Record<NavalAct, NavalFront>;
    this.sheet = new NavalSheet({
      tap: () => {
        game.sound.start();
        game.sound.ui();
      },
      go: () => void this.go(),
      retry: () => void this.retry(),
      next: () => void this.next(),
      leave: (from) => {
        // 다음 막의 브리핑을 덮어도 끝난 판이 뒤에 남아 있으면 타이틀로 간다
        if (from !== this.phase) return;
        if (this.front) game.toTitle();
        else this.leave();
      },
    });
  }

  /** 판이 펼쳐져 있는지. 타이틀 위에 뜬 브리핑만으로는 아니다. */
  get on(): boolean {
    return !!this.front;
  }
  get front(): NavalFront | null {
    return Object.values(this.fronts).find((f) => f.on) ?? null;
  }
  /** 뒤로가기로 덮을 수 있는 창들 */
  get dialogs(): HTMLDialogElement[] {
    return [this.sheet.brief, this.sheet.result];
  }
  /** 브리핑을 편다. 타이틀 위에 떠서, 덮으면 현대전 탭으로 돌아온다. 그새 화면을 받아 둔다. */
  open(id: NavalId): void {
    this.act = NAVAL_OPS.find((o) => o.id === id)!.act;
    this.phase = 'brief';
    this.sheet.openBrief(this.act);
    this.game.campaign.guard();
    this.fronts[this.act].warm().catch(() => {});
  }
  private go(): void {
    if (this.act && this.phase === 'brief') this.game.six.naval(this.act);
  }
  /** 앞서 걷을 것은 부른 쪽(LastLight)이 걷는다 */
  start(act: NavalAct): void {
    this.front?.close();
    this.act = act;
    this.won = null;
    this.phase = 'playing';
    this.fronts[act].open();
    this.sheet.close();
    const next = nextNaval(act);
    if (next) this.fronts[next].warm().catch(() => {});
  }
  retry(): boolean {
    if (this.phase !== 'result' || !this.act) return false;
    this.start(this.act);
    return true;
  }
  /** 이긴 막의 다음 막으로: 브리핑을 거쳐 이어진다 */
  next(): boolean {
    const to = this.act && this.phase === 'result' && this.won ? nextNaval(this.act) : null;
    if (!to) return false;
    this.act = to;
    this.phase = 'brief';
    this.sheet.openBrief(to);
    this.game.campaign.guard();
    return true;
  }
  leave(): void {
    if (this.phase === 'idle') return;
    this.phase = 'idle';
    this.front?.close();
    this.act = null;
    this.sheet.close();
  }
  finish(won: boolean): void {
    const { game, act, phase } = this;
    if (phase !== 'playing' || !act) return;
    this.phase = 'result';
    this.won = won;
    const front = this.fronts[act];
    game.input.clear();
    game.setPhase('ended');
    this.sheet.openResult(act, won, front.why, navalStats(act, front.record()));
    game.campaign.guard();
    if (won) game.sound.win();
    else game.sound.lose();
  }
  step(dt: number): void {
    this.front?.step(dt);
  }

  /* ---------- 자동 검증용 ---------- */
  /** 훅은 막이 벌어지는 동안에만 듣는다 */
  get live(): NavalFront | null {
    return this.phase === 'playing' ? this.front : null;
  }
  complete(): boolean {
    const { live } = this;
    if (!live?.complete()) return false;
    live.settle();
    this.finish(true);
    return true;
  }
  state() {
    const { act, front, phase, won } = this;
    return { active: this.on, act, phase: null as string | null, hp: null as number | null, title: act ? navalOf(act).title : '', status: phase, ...(front && front.state()), result: { won, stats: phase === 'result' && act ? this.fronts[act].record() : null } };
  }
}
