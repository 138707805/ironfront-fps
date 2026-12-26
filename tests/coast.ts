import { buildLanding } from '../src/core/landmap';
import { makeNav, Sim } from '../src/core/sim';

export const coast = buildLanding();
export const coastNav = makeNav(coast);

/** 해안 맵에서 봇을 모두 치워 두고 플레이어와 토치카만 본다 */
export const quietCoast = (seed = 1): Sim => {
  const s = new Sim(coast, coastNav, seed);
  for (const b of s.soldiers) if (b.brain) Object.assign(b, { alive: false, respawnT: Infinity });
  Object.assign(s.player, { spawnAt: -9 });
  return s;
};
