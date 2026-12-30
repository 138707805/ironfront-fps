// @ts-expect-error node의 형식 정의는 이 저장소에 없다. 파일을 읽는 데만 쓴다.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { clashes, dodge, EDGE, edgeAt, fitMark, isPortrait, LANE, laneOf, MARK, markBox, meets, tagBox, tagSide, TIP, tipShows, type Box, type Lane } from '../src/core/hudsafe';

const read = (f: string): string => readFileSync(f, 'utf8');
const html = read('index.html');
const css = read('src/style.css');
/** 세워 든 휴대폰들 */
const PHONES = [[390, 844], [360, 640], [360, 780], [412, 915]] as const;
/** 사격·강하 단추: 오른쪽 14px, 아래 84px의 96px 원 */
const fire = (w: number, h: number): Box => ({ x: w - 110, y: h - 180, w: 96, h: 96 });
const stick = (h: number): Box => ({ x: 19, y: h - 208, w: 130, h: 130 });
const grid = (w: number, h: number): [number, number][] => Array.from({ length: 41 * 41 }, (_, i) => [(w * (i % 41)) / 40, (h * Math.floor(i / 41)) / 40]);
/** style.css의 세로 배치 블록 */
const upright = css.slice(css.indexOf('/* 제7막을 세워 들었을 때'), css.indexOf('/* 짧은 화면에서는 안내 줄이'));
const px = (sel: string, prop: string): number => Number(upright.slice(upright.indexOf(`${sel} {`)).match(new RegExp(`${prop}: calc\\((\\d+)px`))![1]);

describe('네모 겹침', () => {
  const a = { x: 0, y: 0, w: 10, h: 10 };
  it('맞닿기만 하면 겹치지 않은 것이다', () => {
    expect(meets(a, { x: 10, y: 0, w: 5, h: 5 })).toBe(false);
    expect(meets(a, { x: 9, y: 9, w: 5, h: 5 })).toBe(true);
    expect(meets(a, { x: 12, y: 0, w: 5, h: 5 }, 3)).toBe(true);
  });
  it('겹친 짝의 이름을 모은다', () => {
    expect(clashes([{ id: 'a', ...a }, { id: 'b', x: 5, y: 5, w: 9, h: 9 }, { id: 'c', x: 40, y: 0, w: 5, h: 5 }])).toEqual(['a/b']);
  });
});

describe('표식은 단추를 피한다', () => {
  it.each(PHONES)('%i×%i: 화면 어디를 가리켜도 사격 단추에 닿지 않는다', (w, h) => {
    const solid = [fire(w, h)];
    for (const [x, y] of grid(w, h)) {
      const p = dodge(...edgeAt(x, y, w, h), solid, w, h);
      expect(meets(markBox(p.x, p.y), solid[0]!), `${x},${y}`).toBe(false);
    }
  });
  it.each(PHONES)('%i×%i: 스틱과 강하 단추가 함께 있어도 둘 다 피하고 화면을 벗어나지 않는다', (w, h) => {
    const solid = [fire(w, h), stick(h)];
    for (const [x, y] of grid(w, h).filter(([gx, gy]) => gx >= EDGE.x && gx <= w - EDGE.x && gy >= 20 && gy <= h - 46)) {
      const p = dodge(x, y, solid, w, h);
      expect(solid.some((b) => meets(markBox(p.x, p.y), b)), `${x},${y}`).toBe(false);
      const b = markBox(p.x, p.y);
      expect(b.x >= 0 && b.x + b.w <= w && b.y >= 0 && b.y + b.h <= h).toBe(true);
    }
  });
  it('걸리지 않으면 1px도 옮기지 않는다', () => {
    expect(dodge(100, 300, [fire(390, 844)], 390, 844)).toEqual({ x: 100, y: 300, moved: false });
    expect(dodge(330, 700, [], 390, 844)).toEqual({ x: 330, y: 700, moved: false });
  });
  it('가장 가까운 빈자리로 옮긴다', () => {
    const b = fire(390, 844);
    const p = dodge(330, b.y + 4, [b], 390, 844);
    expect(p.moved).toBe(true);
    expect(p.x).toBe(330);
    expect(p.y).toBe(b.y - MARK.gap - MARK.down);
  });
  it('빈자리가 없으면 그대로 둔다', () => {
    expect(dodge(50, 50, [{ x: 0, y: 0, w: 100, h: 100 }], 100, 100).moved).toBe(false);
  });
  it('예전에는 짧은 화면에서 실제로 겹쳤다', () => {
    const [x, y] = edgeAt(999, 999, 360, 640);
    expect(meets(markBox(x, y), fire(360, 640))).toBe(true);
  });
});

describe('화면 밖을 가리키는 자리', () => {
  it('가장자리의 폭은 예전과 같다', () => {
    expect(EDGE).toEqual({ x: 34, top: 0.27, bottom: 0.7 });
    expect(edgeAt(-500, 100, 1280, 720)).toEqual([34, 720 * 0.27]);
    const [x, y] = edgeAt(2000, 700, 1280, 720);
    expect(x).toBe(1246);
    expect(y).toBeCloseTo(504);
  });
  it('등 뒤의 표적이 화면 한복판에 비쳐도 가장자리로 밀어낸다', () => {
    for (const [x, y] of [[640, 360], [700, 380], [500, 300]] as const) {
      const [ex, ey] = edgeAt(x, y, 1280, 720);
      expect([34, 1246].some((v) => Math.abs(ex - v) < 1e-6) || [194.4, 504].some((v) => Math.abs(ey - v) < 1e-6)).toBe(true);
    }
  });
});

describe('표적 괄호와 거리표', () => {
  it('단추에 닿을 만큼 크면 줄이고, 멀면 그대로다', () => {
    const b = fire(390, 844);
    expect(fitMark(200, 300, 120, [b])).toBe(120);
    const s = fitMark(300, b.y - 60, 120, [b]);
    expect(s).toBeLessThan(120);
    expect(s).toBeGreaterThanOrEqual(40);
    expect(fitMark(300, b.y - 60, 24, [b])).toBe(24);
  });
  it('아래에 과열 막대가 있으면 거리표를 위로 올린다', () => {
    const heat = { x: 85, y: 498, w: 220, h: 41 };
    expect(tagSide(195, 480, 40, [heat])).toBe('up');
    expect(tagSide(195, 300, 40, [heat])).toBe('down');
    expect(meets(tagBox(195, 480, 40, true), heat)).toBe(false);
  });
  it('위아래가 모두 막히면 잠깐 감춘다', () => {
    expect(tagSide(195, 480, 40, [{ x: 85, y: 498, w: 220, h: 41 }, { x: 85, y: 420, w: 220, h: 30 }])).toBe('none');
  });
});

describe('강하 자막은 집결지 표식의 반대쪽에 선다', () => {
  it('표식이 아래면 위, 위면 아래, 없으면 아래다', () => {
    expect(laneOf('bottom', 700, 844)).toBe('top');
    expect(laneOf('top', 250, 844)).toBe('bottom');
    expect(laneOf('top', null, 844)).toBe('bottom');
  });
  it('가운데에서는 있던 자리를 지켜 깜빡이지 않는다', () => {
    for (const was of ['top', 'bottom'] as Lane[]) expect(laneOf(was, 844 / 2, 844)).toBe(was);
  });
  it.each(PHONES)('%i×%i: 표식이 어디에 있든 두 자리 가운데 고른 쪽과 겹치지 않는다', (w, h) => {
    const top = { x: 10, y: px('.touch[data-view="drop"][data-sub="top"] #dialogue', 'top'), w: w - 20, h: 38 };
    const bottom = { x: 10, y: h - 8 - 38, w: w - 20, h: 38 };
    let lane: Lane = 'bottom';
    const sweep = Array.from({ length: h - 80 }, (_, i) => 20 + i);
    for (const y of [...sweep, ...[...sweep].reverse()]) {
      lane = laneOf(lane, y, h);
      expect(meets(markBox(w / 2, y), lane === 'top' ? top : bottom), `${y} ${lane}`).toBe(false);
    }
  });
  it('두 자리 사이에는 여유가 있다', () => {
    expect(LANE.up).toBeLessThan(LANE.down);
  });
});

describe('세로 배치 (style.css)', () => {
  it('세워 든 좁은 화면에만 걸린다', () => {
    expect(upright).toContain('@media (max-width: 760px) and (orientation: portrait)');
    expect(isPortrait(390, 844)).toBe(true);
    for (const [w, h] of [[1280, 720], [844, 390], [820, 1180]] as const) expect(isPortrait(w, h)).toBe(false);
  });
  it('위에서부터 카드, 경고, 착지 안내, 자막, 알림이 겹치지 않는 차례로 선다', () => {
    const at = [px('#drop-hud .card', 'top'), px('#drop-hud .warn', 'top'), px('#drop-hud .hint', 'top'), px('[data-sub="top"] #dialogue', 'top'), px('#drop-hud .msg', 'top'), px('[data-view="drop"] #banner', 'top')];
    // 줄마다의 높이: 카드 55, 경고 34, 안내 30, 자막 38(두 줄이면 50), 알림 32
    const tall = [55, 34, 30, 50, 32];
    for (let i = 0; i < tall.length; i++) expect(at[i]! + tall[i]!).toBeLessThanOrEqual(at[i + 1]!);
  });
  it('카드 둘과 멈춤 단추가 한 줄에 들어간다', () => {
    for (const [w] of PHONES) {
      const card = (w - 82) / 2;
      expect(10 + card * 2 + 8).toBeLessThanOrEqual(w - 10 - 44);
    }
    expect(upright).toContain('width: calc((100vw - 82px) / 2)');
  });
  it('예전 카드보다 덜 가린다', () => {
    const now = 2 * ((390 - 82) / 2) * 55;
    const was = (390 / 2 - 15) * (63 + 104);
    expect(now / was).toBeLessThan(0.6);
  });
});

describe('가로 모드 권유 배지', () => {
  const on = { touch: true, w: 390, h: 844, view: 'drop', playing: true, closed: false, left: 5 };
  it('세워 든 터치 화면의 하늘 임무에서만 뜬다', () => {
    for (const view of TIP.views) expect(tipShows({ ...on, view })).toBe(true);
    for (const no of [{ touch: false }, { w: 844, h: 390 }, { view: undefined }, { view: 'tank' }, { playing: false }]) expect(tipShows({ ...on, ...no })).toBe(false);
  });
  it('닫거나 8초가 지나면 사라진다', () => {
    expect(tipShows({ ...on, closed: true })).toBe(false);
    expect(tipShows({ ...on, left: 0 })).toBe(false);
    expect(TIP.sec).toBe(8);
  });
  it('자막이 위에 서면 자리를 내준다', () => {
    expect(tipShows({ ...on, sub: 'top' })).toBe(false);
    expect(tipShows({ ...on, view: 'bomber', sub: 'top' })).toBe(true);
  });
  it('숨은 채 시작하고 닫기 단추가 있다', () => {
    expect(html).toMatch(/<div id="rotate-tip" data-testid="rotate-tip" role="status" hidden>/);
    expect(html).toMatch(/data-testid="rotate-tip-close" type="button" aria-label="[^"]+"/);
    expect(TIP.text).toBe('가로 모드로 플레이하면 더 넓고 쾌적합니다');
  });
  it('글은 손가락을 막지 않고 닫기 단추는 44px다', () => {
    const tip = css.slice(css.indexOf('\n#rotate-tip {'), css.indexOf('#rotate-tip svg'));
    expect(tip).toMatch(/#rotate-tip \{[^}]*pointer-events: none/);
    expect(tip).toMatch(/#rotate-tip button \{[^}]*width: 44px;[^}]*height: 44px;[^}]*pointer-events: auto/);
  });
});

describe('예전 이름표', () => {
  it('두 막의 testid가 그대로 있다', () => {
    for (const id of ['bomber-hud', 'bomber-lead', 'bomber-reticle', 'bomber-hit', 'bomber-warn', 'bomber-kills', 'bomber-wave', 'bomber-formation', 'bomber-heat', 'bomber-status', 'bomber-msg', 'drop-hud', 'drop-warn', 'drop-light', 'drop-alt', 'drop-wind', 'drop-zone', 'drop-hp', 'drop-expose', 'drop-objective', 'drop-hint', 'drop-result', 'drop-msg', 'touch-bomber-fire', 'touch-drop-jump', 'touch-joystick', 'dialogue']) {
      expect(html.split(`data-testid="${id}"`), id).toHaveLength(2);
    }
  });
});

describe('새 모듈은 밖으로 나가지 않는다', () => {
  const FILES = ['src/core/hudsafe.ts', 'src/core/backlight.ts', 'src/core/landingassault.ts', 'src/ui/hudsafe.ts', 'src/view/assault.ts'];
  it.each(FILES)('%s: 외부 주소, 텍스처와 소리 파일, 게임 난수가 없다', (f) => {
    const s = read(f);
    for (const no of ['http://', 'https://', 'TextureLoader', 'new Audio(', 'Math.random', 'fetch(']) expect(s).not.toContain(no);
  });
});
