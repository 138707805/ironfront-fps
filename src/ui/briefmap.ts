import type { PointId } from '../core/conquest';
import { JAMMERS } from '../core/jammer';
import { CLIFF, SHORE } from '../core/landmap';
import { HALF_X, HALF_Z, PLAZA_R, ROADS, STREAM, YARD, type Layout, type Rect } from '../core/layout';
import type { ActNo } from '../story';

type At = readonly [x: number, z: number];
/** 막마다 그려 넣는 것: 목표 거점, 진격로(굵은 화살표), 우회로(점선), 적이 있는 자리 */
const PLAN: Record<ActNo, { goals: readonly PointId[]; start: At; routes: readonly (readonly At[])[]; flanks: readonly (readonly At[])[]; foes: readonly At[] }> = {
  1: {
    goals: ['A', 'B'], start: [-60, 0], routes: [[[-56, 2], [-46, 7], [-37, 2]], [[-16, 0], [-8, -5], [1, -1]]],
    flanks: [[[-22, -11], [-14, -36], [0, -37], [8, -12]], [[-22, 11], [-14, 37], [0, 38], [8, 12]]],
    foes: [[-14, -8], [-13, 9], [20, -10], [22, 8]],
  },
  2: {
    goals: ['B'], start: [-70, 0], routes: [[[-66, 0], [-40, 5], [-12, 1]]],
    flanks: [[[-66, -4], [-56, -14], [-48, -14]], [[-66, 5], [-30, 30], [10, 42]], [[2, -12], [18, -34], [41, -30]]],
    foes: [[14, -6], [18, 8], [52, 6], [-6, -20], [30, 30]],
  },
  3: {
    goals: ['C'], start: [-12, 0], routes: [[[-8, 0], [20, -7], [47, -1]]],
    flanks: [[[4, -14], [30, -40], [48, -10]], [[4, 14], [32, 38], [50, 11]]],
    foes: [[62, -8], [64, 9], [50, 3], [70, 1], [56, -14]],
  },
};
const f = (n: number): string => n.toFixed(1);
const path = (p: readonly At[]): string => (p.length === 3 ? `M${p[0]}Q${p[1]} ${p[2]}` : `M${p[0]}C${p.slice(1).join(' ')}`);
const rect = (r: Rect, cls: string): string => `<rect class="${cls}" x="${f(r.x0)}" y="${f(r.z0)}" width="${f(r.x1 - r.x0)}" height="${f(r.z1 - r.z0)}"/>`;

/** 손으로 그린 작전도. 실제 맵 데이터를 종이 위에 옮기고 이번 막의 계획을 덧그린다. */
export function briefMap(layout: Layout, act: ActNo): string {
  const plan = PLAN[act];
  const { coast } = layout;
  const W = HALF_X * 2;
  const H = HALF_Z * 2;
  const land = coast
    ? `${rect({ x0: -HALF_X, z0: -HALF_Z, x1: SHORE, z1: HALF_Z }, 'sea')}${[0, 5, 11].map((d) => `<path class="wave" d="M${SHORE - d} -56q-3 14 0 28t0 28 0 28 0 28"/>`).join('')}<path class="cliff" d="M${CLIFF.x} -56V56${Array.from({ length: 28 }, (_, i) => `M${CLIFF.x} ${-54 + i * 4}l-3.500 0`).join('')}"/>`
    : `${rect({ ...STREAM, z1: HALF_Z }, 'sea')}${ROADS.map((r) => rect(r, 'road')).join('')}${rect(YARD, 'road')}<circle class="road" r="${PLAZA_R}"/>`;
  const walls = layout.solids
    .filter((s) => s.y0 < 7 && s.y1 - s.y0 > 2.2 && s.y1 < 30 && (s.x1 - s.x0) * (s.z1 - s.z0) > 7 && s.x1 - s.x0 < 36 && s.x0 > (coast ? SHORE : -HALF_X))
    .map((s) => rect(s, 'wall')).join('');
  const wires = (coast?.wires ?? []).map((w) => `<path class="wire" d="M${f((w.x0 + w.x1) / 2)} ${f(w.z0)}V${f(w.z1)}"/>`).join('');
  const guns = (coast && act === 1 ? coast.pillboxes : []).map((b) => `<path class="gun" d="M${f(b.x + 4)} ${f(b.z - 4)}v8l-7 -4Z"/>`).join('');
  const relays = act === 2 ? JAMMERS.map(({ x, z }) => `<path class="relay" d="M${x} ${z + 4}V${z - 3}M${x - 3} ${z + 4}L${x} ${z - 1}L${x + 3} ${z + 4}M${x - 4} ${z - 6}q4 -4 8 0M${x - 2.4} ${z - 3.6}q2.400 -2.400 4.800 0"/>`).join('') : '';
  const points = layout.points.map((p) => {
    const on = plan.goals.includes(p.id);
    return `<g class="goal${on ? ' on' : ''}"><circle cx="${p.x}" cy="${p.z}" r="${p.r}"/>${on ? `<path class="mark" d="M${p.x - p.r - 2} ${p.z - 2}a${p.r + 2} ${p.r + 1.5} 8 1 1 1 5"/>` : ''}<text x="${p.x}" y="${p.z + 3.4}">${p.id}</text></g>`;
  }).join('');
  const foes = plan.foes.map(([x, z]) => `<path class="foe" d="M${x - 2} ${z - 2}l4 4M${x + 2} ${z - 2}l-4 4"/>`).join('');
  return `<svg viewBox="${-HALF_X} ${-HALF_Z} ${W} ${H}" role="img" aria-label="제${act}막 전술 지도">
<defs><filter id="ink" x="-5%" y="-5%" width="110%" height="110%"><feTurbulence type="fractalNoise" baseFrequency=".09" numOctaves="2" seed="${act}"/><feDisplacementMap in="SourceGraphic" scale="1.700"/></filter>
<marker id="tip" viewBox="0 0 10 10" refX="7" refY="5" markerWidth="4" markerHeight="4" orient="auto"><path d="M0 0L10 5L0 10L3 5Z"/></marker></defs>
<rect class="paper" x="${-HALF_X}" y="${-HALF_Z}" width="${W}" height="${H}"/>
<g filter="url(#ink)">${land}${walls}${wires}${points}${guns}${relays}${foes}
${plan.flanks.map((p) => `<path class="flank" d="${path(p)}" marker-end="url(#tip)"/>`).join('')}${plan.routes.map((p) => `<path class="route" d="${path(p)}" marker-end="url(#tip)"/>`).join('')}
<circle class="start" cx="${plan.start[0]}" cy="${plan.start[1]}" r="3"/></g>
<path class="grid" d="${[-40, 0, 40].map((x) => `M${x} -56V56`).join('')}${[-28, 0, 28].map((z) => `M-80 ${z}H80`).join('')}"/>
<g class="compass" transform="translate(-70 44)"><circle r="7"/><path d="M0 -6L2 0L0 6L-2 0Z"/><text y="-8.500">북</text></g>
</svg>`.replace(/\n/g, '');
}
