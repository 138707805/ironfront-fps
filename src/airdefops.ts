import { AirDefFront } from './missions/airdef';
import type { Game } from './game';
import { AirDefSheet, AirDefUi } from './ui/airdefop';

/**
 * 현대전 「도시 방공」 한 판의 진행: 브리핑 → 전투 → 결과 카드(다시 하기 · 타이틀로).
 * 다른 작전의 순서와 기록에는 끼지 않고, 아무것도 저장하지 않는다.
 */
export class AirDefOps {
  readonly front: AirDefFront;
  private readonly sheet: AirDefSheet;
  phase: 'idle' | 'brief' | 'playing' | 'result' = 'idle';
  private won: boolean | null = null;

  constructor(private readonly game: Game) {
    this.front = new AirDefFront(game, { won: () => {}, done: () => this.finish(true), lost: () => this.finish(false) }, new AirDefUi());
    this.sheet = new AirDefSheet({
      tap: () => {
        game.sound.start();
        game.sound.ui();
      },
      go: () => this.phase === 'brief' && this.game.six.cityAir(),
      retry: () => void this.retry(),
      leave: (from) => {
        if (from !== this.phase) return;
        if (this.on) game.toTitle();
        else this.leave();
      },
    });
  }

  /** 판이 펼쳐져 있는지. 타이틀 위에 뜬 브리핑만으로는 아니다. */
  get on(): boolean {
    return this.front.on;
  }
  /** 브리핑을 편다. 덮으면 현대전 탭으로 돌아온다. 그새 화면을 받아 둔다. */
  open(): void {
    this.phase = 'brief';
    this.sheet.openBrief();
    this.game.campaign.guard();
    this.front.warm().catch(() => {});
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
    if (this.phase === 'idle') return;
    this.phase = 'idle';
    this.front.close();
    this.sheet.close();
  }
  finish(won: boolean): void {
    const { game } = this;
    if (this.phase !== 'playing') return;
    this.phase = 'result';
    this.won = won;
    game.input.clear();
    game.setPhase('ended');
    this.sheet.openResult(won, this.front.record());
    game.campaign.guard();
    if (won) game.sound.win();
    else game.sound.lose();
  }

  /* ---------- 자동 검증용 ---------- */
  /** 훅은 전투가 벌어지는 동안에만 듣는다 */
  get live(): AirDefFront | null {
    return this.phase === 'playing' && this.on ? this.front : null;
  }
  complete(): boolean {
    if (!this.live?.complete()) return false;
    this.front.settle();
    this.finish(true);
    return true;
  }
  state() {
    return { active: this.on, status: this.phase, ...this.front.state(), result: { won: this.won, stats: this.phase === 'result' ? this.front.record() : null } };
  }
}
