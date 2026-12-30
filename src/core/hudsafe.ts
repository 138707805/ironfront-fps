import { clamp } from './math';

/** 화면 위의 네모 (px, 왼쪽 위 기준) */
export interface Box {
  x: number;
  y: number;
  w: number;
  h: number;
}
export const meets = (a: Box, b: Box, gap = 0): boolean => a.x < b.x + b.w + gap && b.x < a.x + a.w + gap && a.y < b.y + b.h + gap && b.y < a.y + a.h + gap;
/** 서로 겹치는 짝의 이름들 */
export const clashes = (list: readonly (Box & { id: string })[]): string[] => list.flatMap((a, i) => list.slice(i + 1).filter((b) => meets(a, b)).map((b) => `${a.id}/${b.id}`));

/** 화면 밖 표식이 가장자리에서 물러서는 폭 */
export const EDGE = { x: 34, top: 0.27, bottom: 0.7 } as const;
/** 표식 하나가 핀 둘레로 차지하는 자리: 화살촉이나 괄호와, 그 아래 거리표 */
export const MARK = { side: 28, up: 20, down: 46, gap: 8 } as const;
export const markBox = (x: number, y: number, size = 40): Box => {
  const side = Math.max(MARK.side, size / 2);
  const up = Math.max(MARK.up, size / 2);
  return { x: x - side, y: y - up, w: side * 2, h: up + Math.max(MARK.down, size / 2 + 26) };
};
/** 표식이 단추에 걸리면 가장 가까운 빈자리로 민다. 빈자리가 없으면 그대로 둔다. */
export function dodge(x: number, y: number, solid: readonly Box[], w: number, h: number): { x: number; y: number; moved: boolean } {
  const free = (px: number, py: number): boolean => !solid.some((b) => meets(markBox(px, py), b));
  if (free(x, y)) return { x, y, moved: false };
  const { side, up, down, gap } = MARK;
  const xs = [x, ...solid.flatMap((b) => [b.x - gap - side, b.x + b.w + gap + side])].filter((v) => v >= EDGE.x && v <= w - EDGE.x);
  const ys = [y, ...solid.flatMap((b) => [b.y - gap - down, b.y + b.h + gap + up])].filter((v) => v >= up && v <= h - down);
  const far = ([px, py]: readonly [number, number]): number => Math.hypot(px - x, py - y);
  const best = xs.flatMap((px) => ys.map((py) => [px, py] as const)).filter(([px, py]) => free(px, py)).sort((a, b) => far(a) - far(b))[0];
  return best ? { x: best[0], y: best[1], moved: true } : { x, y, moved: false };
}
/** 화면 안 표적의 괄호를 단추에 닿지 않을 만큼 줄인다 */
export function fitMark(x: number, y: number, size: number, solid: readonly Box[]): number {
  let s = size;
  while (s > 40 && solid.some((b) => meets(markBox(x, y, s), b))) s -= 8;
  return Math.max(Math.min(size, 40), s);
}
/** 거리표가 놓이는 자리: 괄호 아래, flip이면 위 */
export const tagBox = (x: number, y: number, size: number, flip: boolean): Box => ({ x: x - MARK.side, y: flip ? y - size / 2 - 24 : y + size / 2 + 3, w: MARK.side * 2, h: 21 });
/** 표적의 거리표가 조준선 아래 글상자를 덮으면 괄호 위로 올리고, 위도 막혔으면 잠깐 감춘다 */
export const tagSide = (x: number, y: number, size: number, soft: readonly Box[], solid: readonly Box[] = []): 'down' | 'up' | 'none' =>
  !soft.some((b) => meets(tagBox(x, y, size, false), b)) ? 'down' : [...soft, ...solid].some((b) => meets(tagBox(x, y, size, true), b)) ? 'none' : 'up';
/** 화면 밖을 가리키는 표식의 자리. 등 뒤의 표적은 화면 한복판에 비칠 수 있어, 그때는 가운데에서 바깥으로 밀어낸다. */
export function edgeAt(x: number, y: number, w: number, h: number): [number, number] {
  const [x0, x1, y0, y1] = [EDGE.x, w - EDGE.x, h * EDGE.top, h * EDGE.bottom];
  if (x <= x0 || x >= x1 || y <= y0 || y >= y1) return [clamp(x, x0, x1), clamp(y, y0, y1)];
  const [cx, cy] = [w / 2, (y0 + y1) / 2];
  const [dx, dy] = [x - cx || 1e-3, y - cy];
  const k = Math.min((dx > 0 ? x1 - cx : cx - x0) / Math.abs(dx), dy ? (y1 - cy) / Math.abs(dy) : Infinity);
  return [cx + dx * k, cy + dy * k];
}

/** 세워 든 화면. 터치 화면의 배치만 바뀐다. */
export const isPortrait = (w: number, h: number): boolean => h > w && w <= 760;
export type Lane = 'top' | 'bottom';
/** 무전 자막이 집결지 표식의 반대쪽으로 비키는 경계 (화면 높이의 몫). 사이에서는 있던 자리를 지켜 깜빡이지 않는다. */
export const LANE = { up: 0.4, down: 0.6 } as const;
export const laneOf = (was: Lane, y: number | null, h: number): Lane => (y === null ? 'bottom' : y > h * LANE.down ? 'top' : y < h * LANE.up ? 'bottom' : was);

/** 가로 화면 권유: 세워 든 터치 화면의 하늘 임무에서만, 잠깐. 자막이 위에 서 있으면 그 자리를 내준다. */
export const TIP = { sec: 8, text: '가로 모드로 플레이하면 더 넓고 쾌적합니다', views: ['bomber', 'drop', 'dogfight'] } as const;
export const tipShows = (s: { touch: boolean; w: number; h: number; view: string | undefined; playing: boolean; closed: boolean; left: number; sub?: string }): boolean =>
  s.touch && s.playing && !(s.view === 'drop' && s.sub === 'top') && !s.closed && s.left > 0 && isPortrait(s.w, s.h) && (TIP.views as readonly (string | undefined)[]).includes(s.view);
