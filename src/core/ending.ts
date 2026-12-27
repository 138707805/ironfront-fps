import { CAMPAIGN, DAWN, ENDINGS, NOVA } from '../story';
import { inZone } from './conquest';
import type { GameEvent, Sim } from './sim';

/** 매치 이벤트에서 모으는 플레이어의 라운드 기록 */
export class BattleRecord {
  shots = 0;
  /** 적을 맞힌 발사 수. 산탄은 한 번 쏜 것을 한 발로 센다. */
  landed = 0;
  headshots = 0;
  covers = 0;
  /** 아군 거점 안으로 들어온 적을 쓰러뜨린 수 */
  defends = 0;
  bestStreak = 0;

  add(e: GameEvent, sim: Sim): void {
    const me = sim.player;
    if (e.t === 'shot' && e.who === me) {
      this.shots++;
      if (e.impacts.some((i) => i.kind === 'flesh')) this.landed++;
    } else if (e.t === 'kill' && e.by === me && e.victim.team === 'enemy') {
      if (e.head) this.headshots++;
      if (sim.points.some((p) => p.owner === 'ally' && inZone(p, e.victim))) this.defends++;
    } else if (e.t === 'cover' && e.broke && e.by === me) this.covers++;
    else if (e.t === 'streak') this.bestStreak = Math.max(this.bestStreak, e.count);
  }
  /** 명중률(%) */
  get accuracy(): number {
    return this.shots ? Math.round((this.landed / this.shots) * 100) : 0;
  }
}

export interface Report {
  win: boolean;
  headline: string;
  epilogue: { by: string; text: string };
  stats: [label: string, value: string][];
  /** 캠페인을 끝까지 마쳤을 때의 총평과 다음 작전 예고 */
  finale?: Pick<typeof CAMPAIGN.finale, 'review' | 'next'>;
}
/** 작전 엔딩 리포트. 승패는 Sim이 이미 정한 것을 받기만 한다. */
export function makeReport(win: boolean, sim: Sim, r: BattleRecord): Report {
  const { finale } = CAMPAIGN;
  const { headline, epilogue } = !sim.act ? (sim.front ? DAWN.endings : ENDINGS)[win ? 'win' : 'lose'] : win ? finale : CAMPAIGN.acts[sim.act - 1]!.fail;
  const { player: p, tickets } = sim;
  return {
    win, headline, epilogue: { by: NOVA.callsign, text: epilogue },
    ...(win && sim.act === 3 && { finale: { review: finale.review, next: finale.next } }),
    stats: ([
      ['처치', p.kills],
      ['사망', p.deaths],
      ['명중률', `${r.accuracy}%`],
      ['거점 점령', sim.captures],
      ['거점 방어', r.defends],
      ['파괴한 엄폐물', r.covers],
      ['헤드샷', r.headshots],
      ['최고 연속 처치', r.bestStreak],
      ['남은 티켓', `${Math.ceil(tickets.ally)} : ${Math.ceil(tickets.enemy)}`],
    ] as const).map(([k, v]) => [k, String(v)]),
  };
}
