import { CARRIER_OP } from './core/modern';
import type { Game } from './game';
import { ModernFront } from './missions/modern';
import { modernStats, ModernSheet } from './ui/modernop';

/**
 * 「현대전 · 항모 출격」의 진행. 열두 막의 기록과 특수작전 여덟의 순서에는 끼지 않는다.
 * 고르면 바로 시작하고, 끝나면 결과 카드에서 다시 하거나 타이틀로 나간다.
 */
export class ModernOps {
  readonly front: ModernFront;
  private readonly sheet: ModernSheet;
  phase: 'idle' | 'playing' | 'result' = 'idle';
  private won: boolean | null = null;

  constructor(private readonly game: Game) {
    this.front = new ModernFront(game, { won: () => {}, done: () => this.finish(true), lost: () => this.finish(false) });
    this.sheet = new ModernSheet({
      tap: () => {
        game.sound.start();
        game.sound.ui();
      },
      retry: () => void this.retry(),
      leave: () => this.phase === 'result' && game.toTitle(),
    });
  }

  get on(): boolean {
    return this.phase !== 'idle';
  }
  /** 앞서 걷을 것은 부른 쪽(LastLight)이 걷는다 */
  start(): void {
    this.front.close();
    this.won = null;
    this.phase = 'playing';
    this.front.open();
    this.sheet.close();
  }
  retry(): boolean {
    if (this.phase !== 'result') return false;
    this.start();
    return true;
  }
  leave(): void {
    if (!this.on) return;
    this.phase = 'idle';
    this.front.close();
    this.sheet.close();
  }
  finish(won: boolean): void {
    if (this.phase !== 'playing') return;
    const { game, front } = this;
    this.phase = 'result';
    this.won = won;
    game.input.clear();
    game.setPhase('ended');
    this.sheet.open(won, front.why, modernStats(front.record()));
    game.campaign.guard();
    if (won) game.sound.win();
    else game.sound.lose();
  }
  step(dt: number): void {
    this.front.step(dt);
  }

  /* ---------- 자동 검증용 ---------- */
  /** 훅은 작전이 벌어지는 동안에만 듣는다 */
  get live(): ModernFront | null {
    return this.phase === 'playing' ? this.front : null;
  }
  /** 바로 이기고 결과 카드를 띄운다 */
  complete(): boolean {
    if (!this.live?.complete()) return false;
    this.front.settle();
    this.finish(true);
    return true;
  }
  state() {
    return { active: this.on, op: this.on ? CARRIER_OP : null, status: this.phase, ...this.front.state(), result: { won: this.won, stats: this.phase === 'result' ? this.front.record() : null } };
  }
}
