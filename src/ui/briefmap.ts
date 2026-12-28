import type { PointId } from '../core/conquest';
import { LANES, PLOTS, RIVER } from '../core/fieldmap';
import { JAMMERS } from '../core/jammer';
import { CLIFF, SHORE } from '../core/landmap';
import { HALF_X, HALF_Z, PLAZA_R, ROADS, STREAM, YARD, type Layout, type Rect } from '../core/layout';
import { BARRICADES, buildFront, ENEMIES, FRONT, GATE, roadZ, START } from '../core/front';
import { SECTORS } from '../core/bunkermap';
import { STAGES12 } from '../core/campaign12';
import { CROSS_PLOTS, ROUTES } from '../core/crossmap';
import type { ActNo, Stage12No } from '../story';

type At = readonly [x: number, z: number];
/** 막마다 그려 넣는 것: 목표 거점, 진격로(굵은 화살표), 우회로(점선), 적이 있는 자리 */
interface Plan {
  goals: readonly PointId[];
  start: At;
  routes: readonly (readonly At[])[];
  flanks: readonly (readonly At[])[];
  foes: readonly At[];
  /** 적기가 날아드는 길 */
  raids?: readonly (readonly At[])[];
  /** 활주로처럼 이 막에만 있는 것 */
  extra?: string;
}
const PLAN: Record<ActNo, Plan> = {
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
/** 통합 캠페인에만 있는 막. 함포는 바다에서 토치카로, 적 편대는 바다에서 돌파구로 온다. 하늘의 네 막은 나는 길을, 땅의 두 막은 벙커 속과 도로를 그린다. */
const PLAN12: Partial<Record<Stage12No, Plan>> = {
  0: { goals: [], start: [-72, 0], routes: [[[-68, -4], [-40, -26], [2, -24]], [[-68, 0], [-40, 2], [2, 4]], [[-68, 4], [-40, 30], [2, 26]]], flanks: [], foes: [] },
  2: { goals: ['B'], start: [14, 0], routes: [], flanks: [[[-74, -34], [-40, -26], [2, -8]], [[-76, 4], [-44, 4], [0, 1]], [[-74, 40], [-40, 30], [2, 9]]], foes: [[-74, -34], [-76, 4], [-74, 40]] },
  5: { goals: ['A'], start: [-52, 0], routes: [], flanks: [], raids: [[[74, -44], [30, -44], [-6, -24]], [[76, 0], [40, -6], [4, 0]], [[74, 44], [30, 44], [-6, 26]]], foes: [[-6, -28], [-14, -8], [4, 6], [-12, 24], [6, -16], [2, 34]] },
  6: {
    goals: [], start: [-70, 22], routes: [[[-66, 20], [-34, 8], [10, -10], [47, -37]]], flanks: [], raids: [[[76, 30], [40, 22], [2, 6]], [[-30, -48], [-20, -26], [-10, -4]], [[78, -6], [60, -14], [36, -22]]],
    foes: [[74, 30], [-30, -48], [76, -6]], extra: '<path class="strip" d="M46 -50L70 -35L67.500 -31L43.500 -46Z"/><path class="flank" d="M49 -46L65 -36"/><text class="strip" x="33" y="-44">활주로</text>',
  },
  7: { goals: ['B', 'C'], start: [-26, 0], routes: [[[-20, -2], [-10, -8], [2, -1]], [[14, 0], [28, 6], [44, 1]]], flanks: [[[-78, 46], [-40, 30], [-26, 6]]], foes: [[56, -8], [58, 10], [40, -16], [44, 20]] },
  8: { goals: [], start: [-70, 20], routes: [[[-66, 18], [-46, -6], [-10, 14], [6, -20]]], flanks: [], raids: [[[70, -44], [30, -40], [-20, -34]], [[74, 10], [40, 20], [10, 14]]], foes: [[70, -44], [74, 10], [38, -40], [26, 30]] },
  9: {
    goals: [], start: [-55, 0], routes: [[[-52, 0], [-34, -1], [-28, 1], [-27, 9]], [[-23, 11], [-17, 13], [-12, 12]], [[18, 12], [23, 12], [23, 0]]],
    flanks: [[[-9, 12], [2, 13], [8, 12]], [[-7, 9], [-7, 0], [4, 1], [9, 6]]], foes: SECTORS.flatMap((q) => q.foes.map(({ x, z }) => [x, z] as const)),
  },
  10: { goals: [], start: [-39, 7], routes: [], flanks: [[[-36, 5], [-28, 0], [-20, -20]], [[-36, 9], [-30, 14], [-20, 21]]], raids: [[[76, 4], [44, -12], [20, -3]], [[8, -4], [-6, -14], [-7, -36]], [[8, 4], [-6, 14], [-7, 36]]], foes: [[68, -4], [58, -8], [44, -11]] },
};
const f = (n: number): string => n.toFixed(1);
const path = (p: readonly At[]): string => (p.length === 3 ? `M${p[0]}Q${p[1]} ${p[2]}` : `M${p[0]}C${p.slice(1).join(' ')}`);
const rect = (r: Rect, cls: string): string => `<rect class="${cls}" x="${f(r.x0)}" y="${f(r.z0)}" width="${f(r.x1 - r.x0)}" height="${f(r.z1 - r.z0)}"/>`;

/** 잉크가 번진 듯한 선과 화살촉 */
const defs = (seed: number): string => `<defs><filter id="ink" x="-5%" y="-5%" width="110%" height="110%"><feTurbulence type="fractalNoise" baseFrequency=".09" numOctaves="2" seed="${seed}"/><feDisplacementMap in="SourceGraphic" scale="1.700"/></filter>
${['tip', 'foe-tip'].map((id) => `<marker id="${id}" viewBox="0 0 10 10" refX="7" refY="5" markerWidth="4" markerHeight="4" orient="auto"><path d="M0 0L10 5L0 10L3 5Z"/></marker>`).join('')}</defs>`;
/** 손으로 그린 작전도. 실제 맵 데이터를 종이 위에 옮기고 이번 막의 계획을 덧그린다. */
export function briefMap(layout: Layout, act: ActNo, stage: Stage12No | null = null): string {
  const plan = (stage === null ? undefined : PLAN12[stage]) ?? PLAN[act];
  const no = stage === null ? `제${act}막` : STAGES12[stage]!.no;
  const { coast } = layout;
  const bunker = layout.mode === 'bunker';
  // 벙커는 맵의 가운데만 크게 그린다
  const [X, Z, W, H] = bunker ? [-62, -36, 108, 75.6] : [-HALF_X, -HALF_Z, HALF_X * 2, HALF_Z * 2];
  const land = coast
    ? `${rect({ x0: -HALF_X, z0: -HALF_Z, x1: SHORE, z1: HALF_Z }, 'sea')}${[0, 5, 11].map((d) => `<path class="wave" d="M${SHORE - d} -56q-3 14 0 28t0 28 0 28 0 28"/>`).join('')}<path class="cliff" d="M${CLIFF.x} -56V56${Array.from({ length: 28 }, (_, i) => `M${CLIFF.x} ${-54 + i * 4}l-3.500 0`).join('')}"/>`
    : layout.mode === 'field'
    ? `${rect(RIVER, 'sea')}${PLOTS.map((p) => rect(p, 'plot')).join('')}${LANES.map((r) => rect(r, 'road')).join('')}`
    : layout.mode === 'crossroads'
    ? `${CROSS_PLOTS.map((p) => rect(p, 'plot')).join('')}${Object.values(ROUTES).map((r) => `<path class="lane" d="M${r.filter(([x], i) => x < 84 && i % 4 === 0).map(([x, z]) => `${f(x)} ${f(z)}`).join('L')}"/>`).join('')}`
    : bunker
    ? SECTORS.map((q) => `${q.rooms.map((r) => rect(r, 'road')).join('')}<text class="tag" x="${q.rooms[0]!.x0 + 3}" y="${q.rooms[0]!.z0 - 1.5}">${q.no}</text>`).join('')
    : `${rect({ ...STREAM, z1: HALF_Z }, 'sea')}${ROADS.map((r) => rect(r, 'road')).join('')}${rect(YARD, 'road')}<circle class="road" r="${PLAZA_R}"/>`;
  const walls = layout.solids
    .filter((s) => s.y0 < (bunker ? 0.5 : 7) && s.y1 - s.y0 > 2.2 && s.y1 < 30 && (s.x1 - s.x0) * (s.z1 - s.z0) > (bunker ? 0.2 : 7) && s.x1 - s.x0 < 36 && s.x0 > (coast ? SHORE : -HALF_X))
    .map((s) => rect(s, 'wall')).join('');
  const wires = (coast?.wires ?? []).map((w) => `<path class="wire" d="M${f((w.x0 + w.x1) / 2)} ${f(w.z0)}V${f(w.z1)}"/>`).join('');
  const guns = (coast && act === 1 && (stage ?? 1) < 2 ? coast.pillboxes : []).map((b) => `<path class="gun" d="M${f(b.x + 4)} ${f(b.z - 4)}v8l-7 -4Z"/>`).join('');
  const relays = act === 2 ? JAMMERS.map(({ x, z }) => `<path class="relay" d="M${x} ${z + 4}V${z - 3}M${x - 3} ${z + 4}L${x} ${z - 1}L${x + 3} ${z + 4}M${x - 4} ${z - 6}q4 -4 8 0M${x - 2.4} ${z - 3.6}q2.400 -2.400 4.800 0"/>`).join('') : '';
  // 거점이 없는 맵은 표식을 땅 밑에 둔다
  const points = layout.points.filter((p) => p.y > -9).map((p) => {
    const on = plan.goals.includes(p.id);
    return `<g class="goal${on ? ' on' : ''}"><circle cx="${p.x}" cy="${p.z}" r="${p.r}"/>${on ? `<path class="mark" d="M${p.x - p.r - 2} ${p.z - 2}a${p.r + 2} ${p.r + 1.5} 8 1 1 1 5"/>` : ''}<text x="${p.x}" y="${p.z + 3.4}">${p.id}</text></g>`;
  }).join('');
  const m = bunker ? 1 : 2;
  const foes = plan.foes.map(([x, z]) => `<path class="foe" d="M${x - m} ${z - m}l${m * 2} ${m * 2}M${x + m} ${z - m}l${-m * 2} ${m * 2}"/>`).join('');
  return `<svg viewBox="${X} ${Z} ${W} ${H}" role="img" aria-label="${no} 전술 지도">
${defs(act)}
<rect class="paper" x="${X}" y="${Z}" width="${W}" height="${H}"/>
<g filter="url(#ink)">${land}${plan.extra ?? ''}${walls}${wires}${points}${guns}${relays}${foes}
${plan.flanks.map((p) => `<path class="flank" d="${path(p)}" marker-end="url(#tip)"/>`).join('')}${(plan.raids ?? []).map((p) => `<path class="flank raid" d="${path(p)}" marker-end="url(#foe-tip)"/>`).join('')}${plan.routes.map((p) => `<path class="route" d="${path(p)}" marker-end="url(#tip)"/>`).join('')}
<circle class="start" cx="${plan.start[0]}" cy="${plan.start[1]}" r="3"/></g>
<path class="grid" d="${[-40, 0, 40].map((x) => `M${x} -56V56`).join('')}${[-28, 0, 28].map((z) => `M-80 ${z}H80`).join('')}"/>
<g class="compass" transform="translate(${X + 10} ${Z + H - 12})"><circle r="7"/><path d="M0 -6L2 0L0 6L-2 0Z"/><text y="-8.500">북</text></g>
</svg>`.replace(/\n/g, '');
}

/** 제3막 전차 전선의 작전도. 상륙 맵보다 두 배 넓어 축척이 다르다. */
export function frontMap(): string {
  const { x0, x1, z0, z1 } = FRONT;
  const [w, h] = [x1 - x0, z1 - z0];
  const road = Array.from({ length: 60 }, (_, i) => START.x + ((GATE.x + 16 - START.x) * i) / 59).map((x) => `${f(x)} ${f(roadZ(x))}`);
  const houses = buildFront().props.filter((p) => p.kind === 'house').map((p) => rect({ x0: p.solid.x0, z0: p.solid.z0, x1: p.solid.x1, z1: p.solid.z1 }, 'wall')).join('');
  // 능선과 양옆 언덕의 등고선
  const hill = [7, 12, 17].map((r) => [-1, 1].map((s) => `<ellipse class="wave" cx="118" cy="${s * 46}" rx="${r}" ry="${r * 1.7}"/>`).join('')).join('');
  const wall = (x: number, gap: number): string => [[z0, -gap], [gap, z1]].map(([a, b]) => rect({ x0: x - 1.5, z0: a!, x1: x + 1.5, z1: b! }, 'wall')).join('');
  const blocks = BARRICADES.map((b, i) => `<path class="block" d="M${b.x} ${f(b.z - b.len / 2)}V${f(b.z + b.len / 2)}"/><text class="tag" x="${b.x}" y="${f(b.z - b.len / 2 - 4)}">${i + 1}</text>`).join('');
  const foes = ENEMIES.map(({ kind, path: [[x, z] = [0, 0]] }) => (kind === 'gun' ? `<path class="gun" d="M${x + 5} ${z - 5}v10l-9 -5Z"/>` : `<path class="foe" d="M${x - 5} ${z - 3}h10v6h-10ZM${x - 5} ${z}h-5"/>`)).join('');
  return `<svg viewBox="${x0} ${z0} ${w} ${h}" role="img" aria-label="제3막 전선 지도">${defs(6)}
<rect class="paper" x="${x0}" y="${z0}" width="${w}" height="${h}"/>
<g filter="url(#ink)">${rect({ x0, z0, x1: -49, z1 }, 'sea')}${hill}<path class="lane" d="M${road.join('L')}"/>${houses}${wall(1, 9)}${wall(226, 12)}
<g class="goal on"><circle cx="${GATE.x}" cy="0" r="${GATE.r}"/><text x="${GATE.x}" y="-19">관문</text></g>${blocks}${foes}
<path class="route" d="M${road.slice(3, 52).join('L')}" marker-end="url(#tip)"/><circle class="start" cx="${START.x}" cy="0" r="4"/></g>
<path class="grid" d="${[0, 50, 100, 150, 200].map((x) => `M${x} ${z0}V${z1}`).join('')}${[-50, 0, 50].map((z) => `M${x0} ${z}H${x1}`).join('')}"/>
<g class="scale" transform="translate(-50 64)"><path d="M0 0H50M0 -2.500V2.500M50 -2.500V2.500"/><text x="25" y="-5">50m</text></g>
</svg>`.replace(/\n/g, '');
}
