import { EPILOGUE, TITLE } from '../normandy';
import type { GameEvent, Sim } from './sim';

/** 임무 중에 모으는 플레이어의 기록. 저장 지점에서 다시 시작해도 이어진다. */
export class BattleRecord {
  shots = 0;
  /** 적을 맞힌 발사 수 */
  landed = 0;
  headshots = 0;

  add(e: GameEvent, sim: Sim): void {
    const me = sim.player;
    if (e.t === 'shot' && e.who === me) {
      this.shots++;
      if (e.impacts.some((i) => i.kind === 'flesh')) this.landed++;
    } else if (e.t === 'kill' && e.by === me && e.victim.team === 'enemy' && e.head) this.headshots++;
  }
  /** 명중률(%) */
  get accuracy(): number {
    return this.shots ? Math.round((this.landed / this.shots) * 100) : 0;
  }
}

export interface Report {
  title: string;
  headline: string;
  epilogue: string;
  stats: [label: string, value: string][];
}
/** 임무를 마쳤을 때의 기록. sec는 다시 시작한 시간까지 더한 플레이 시간이다. */
export function missionReport(sim: Sim, r: BattleRecord, sec: number): Report {
  const { kills, deaths } = sim.player;
  return {
    title: '임무 완료', headline: TITLE.name, epilogue: `${EPILOGUE.win} ${EPILOGUE.source}`,
    stats: [
      ['걸린 시간', `${Math.floor(sec / 60)}분 ${Math.floor(sec % 60)}초`],
      ['처치', String(kills)],
      ['다시 시작', String(deaths)],
      ['명중률', `${r.accuracy}%`],
      ['헤드샷', String(r.headshots)],
    ],
  };
}
