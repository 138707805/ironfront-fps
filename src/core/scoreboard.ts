import type { Owner, PointId, Tickets } from './conquest';
import type { BattleRecord } from './ending';
import type { Team } from './math';
import type { Sim } from './sim';
import { squadOf, type Member } from './squad';

export interface Row {
  name: string;
  kills: number;
  deaths: number;
  alive: boolean;
  me: boolean;
}
export interface Scoreboard {
  ally: Row[];
  enemy: Row[];
  points: { id: PointId; owner: Owner; progress: number; contested: boolean }[];
  tickets: Tickets;
  mine: { kills: number; deaths: number; accuracy: number; headshots: number; captures: number; defends: number; bestStreak: number };
  squad: Member[];
}

/** 점수판 한 장. 처치가 많고 덜 쓰러진 순서로 줄을 세운다. */
export function makeScoreboard(sim: Sim, r: BattleRecord): Scoreboard {
  const rows = (t: Team): Row[] =>
    sim.soldiers
      // 이름 없는 수비병은 명단에 올리지 않는다
      .filter((s) => s.team === t && !s.garrison)
      .map((s) => ({ name: s.name, kills: s.kills, deaths: s.deaths, alive: s.alive, me: s === sim.player }))
      .sort((a, b) => b.kills - a.kills || a.deaths - b.deaths);
  const { player: p, tickets } = sim;
  return {
    ally: rows('ally'), enemy: rows('enemy'),
    points: sim.points.map((q) => ({ id: q.id, owner: q.owner, progress: Math.abs(q.value), contested: q.contested })),
    tickets: { ally: Math.ceil(tickets.ally), enemy: Math.ceil(tickets.enemy) },
    mine: {
      kills: p.kills, deaths: p.deaths, accuracy: r.accuracy, headshots: r.headshots,
      captures: sim.captures, defends: r.defends, bestStreak: r.bestStreak,
    },
    squad: squadOf(sim),
  };
}
