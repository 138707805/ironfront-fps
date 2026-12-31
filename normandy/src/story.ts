import type { Team } from './core/math';
import type { ModernId } from './core/weapons';

/** 규칙(Sim)을 임무 없이 돌릴 때 채우는 병사 */
export const SQUADS: Record<Team, readonly { callsign: string; gun: ModernId }[]> = {
  ally: [
    { callsign: '매', gun: 'rifle' },
    { callsign: '여우', gun: 'rifle' },
    { callsign: '곰', gun: 'shotgun' },
    { callsign: '늑대', gun: 'smg' },
    { callsign: '수달', gun: 'dmr' },
    { callsign: '까치', gun: 'rifle' },
  ],
  enemy: [
    { callsign: '코브라', gun: 'rifle' },
    { callsign: '전갈', gun: 'rifle' },
    { callsign: '까마귀', gun: 'shotgun' },
    { callsign: '자칼', gun: 'smg' },
    { callsign: '살모사', gun: 'dmr' },
    { callsign: '하이에나', gun: 'rifle' },
    { callsign: '독수리', gun: 'smg' },
    { callsign: '들개', gun: 'shotgun' },
  ],
};
