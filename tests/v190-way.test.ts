// @ts-expect-error 이 저장소에는 node 형 정의가 없다
import { readFileSync } from 'node:fs';
import { beforeAll, describe, expect, it } from 'vitest';
import index_html from '../index.html?raw';
import src_game_ts from '../src/game.ts?raw';
import src_input_ts from '../src/input.ts?raw';
import src_view_missions_mountain_ts from '../src/view/missions/mountain.ts?raw';
import { GUIDES, guideOf, TIPS } from '../src/core/guide';
import { Guideway, WAY } from '../src/core/guideway';
import { HALF_X, HALF_Z, type Layout } from '../src/core/layout';
import { mulberry32, type Vec3 } from '../src/core/math';
import { buildMountain, FENCE, massif, PEAK, SITE, trail } from '../src/core/mountmap';
import { makeNav } from '../src/core/sim';
import { makeBody, stepBody } from '../src/core/physics';
import type { Nav } from '../src/core/nav';
import type { Solids } from '../src/core/solids';

const src_style_css = readFileSync(new URL('../src/style.css', import.meta.url), 'utf8') as string;
let layout: Layout;
let nav: Nav;
let solids: Solids;
const land = massif();
beforeAll(() => {
  layout = buildMountain();
  nav = makeNav(layout);
  solids = Object.assign(layout.solids.map((s) => ({ ...s })), { land });
});
const on = (x: number, z: number): Vec3 => ({ x, y: land.height(x, z), z });
const len = (a: Vec3, p: readonly Vec3[]): number => p.reduce((s, q) => ({ d: s.d + Math.hypot(q.x - s.at.x, q.z - s.at.z), at: q }), { d: 0, at: a }).d;

describe('투명 벽', () => {
  it('외따로 떨어진 작은 턱은 벼랑이 아니다', () => {
    const [w, h] = [HALF_X * 2, HALF_Z * 2];
    const st = Uint8Array.from({ length: w * h }, (_, c) => +land.steep((c % w) + 0.5 - HALF_X, Math.floor(c / w) + 0.5 - HALF_Z));
    const seen = new Uint8Array(w * h);
    for (let c = 0; c < st.length; c++) {
      if (!st[c] || seen[c]) continue;
      const patch = [c];
      seen[c] = 1;
      let [lo, hi] = [Infinity, -Infinity];
      for (const k of patch) {
        const [i, j] = [k % w, Math.floor(k / w)];
        const y = land.height(i + 0.5 - HALF_X, j + 0.5 - HALF_Z);
        [lo, hi] = [Math.min(lo, y), Math.max(hi, y)];
        for (let b = j - 1; b <= j + 1; b++) for (let a = i - 1; a <= i + 1; a++) {
          const n = b * w + a;
          if (a < 0 || b < 0 || a >= w || b >= h || !st[n] || seen[n]) continue;
          seen[n] = 1;
          patch.push(n);
        }
      }
      expect(patch.length > 8 || hi - lo >= PEAK.ledge, `${c}: ${patch.length}칸 ${hi - lo}m`).toBe(true);
    }
  });
  it('길바닥은 어디서도 막히지 않는다', () => {
    for (let x = -70; x < 70; x += 0.7) for (let z = -48; z < 48; z += 0.7) {
      if (trail(Math.floor(x) + 0.5, Math.floor(z) + 0.5).gap <= PEAK.worn) expect(land.steep(x, z), `${x},${z}`).toBe(false);
    }
  });
  it('계곡 길을 두 발로 끝까지 걸어간다', () => {
    const legs: [number, number][] = [[-48, 24], [-32, 28], [-14, 24], [0, 33], [18, 37]];
    const b = makeBody(SITE.drop.x, SITE.drop.y, SITE.drop.z);
    for (const [x, z] of legs) {
      let t = 0;
      for (; t < 14 && Math.hypot(x - b.x, z - b.z) > 1.2; t += 1 / 60) {
        const d = Math.hypot(x - b.x, z - b.z);
        stepBody(b, { dirX: (x - b.x) / d, dirZ: (z - b.z) / d, sprint: true, ads: false, jump: false, slide: false }, 1 / 60, Object.assign([], { land }));
      }
      expect(t, `${x},${z}에 닿지 못했다 (${b.x.toFixed(1)},${b.z.toFixed(1)})`).toBeLessThan(14);
    }
  });
  it('계곡으로도 탄약고에 갈 수 있어 능선으로 돌지 않아도 된다', () => {
    const p = nav.path(nav.nearest(SITE.drop), nav.nearest(on(27, 4)));
    expect(p.length).toBeGreaterThan(2);
    expect(len(SITE.drop, p)).toBeLessThan(120);
    expect(Math.max(...p.map((q) => q.y))).toBeLessThan(20);
  });
  it('그래도 큰 벼랑은 여전히 막는다', () => {
    let n = 0;
    for (let x = -78; x < 78; x += 2) for (let z = -54; z < 54; z += 2) n += +land.steep(x, z);
    expect(n).toBeGreaterThan(1200);
  });
  it('막힌 벼랑은 드러난 바위로 칠한다', () => {
    expect(src_view_missions_mountain_ts).toContain('m.steep(x, z) ? 1 :');
  });
  it('걸어서 닿는 가장자리에는 철조망이 서 있다', () => {
    const posts = layout.boxes.filter((b) => Math.abs(b.h - 2.1) < 1e-6 && (Math.abs(Math.abs(b.z) - (HALF_Z - FENCE.inset)) < 0.01 || Math.abs(Math.abs(b.x) - (HALF_X - FENCE.inset)) < 0.01));
    expect(posts.length).toBeGreaterThan(20);
    const edge = nav.nodes.filter((n) => Math.abs(n.z) > HALF_Z - 2 && !land.steep(n.x, n.z) && Math.abs(n.y - land.height(n.x, n.z)) < 0.1);
    for (const n of edge.slice(0, 60)) expect(posts.some((b) => Math.hypot(b.x - n.x, b.z - n.z) < FENCE.gap + 2), `${n.x},${n.z}`).toBe(true);
  });
  it('바위의 입체는 보이는 바위 밖으로 귀가 튀어나오지 않는다', () => {
    for (const r of layout.rocks) {
      const mine = layout.solids.filter((s) => s.mat === 'concrete' && Math.abs((s.x0 + s.x1) / 2 - r.x) < 1e-6 && Math.abs((s.z0 + s.z1) / 2 - r.z) < 1e-6);
      expect(mine.length).toBe(2);
      for (const s of mine) expect(Math.hypot(s.x1 - r.x, s.z1 - r.z)).toBeLessThanOrEqual(r.s * 0.85);
    }
  });
});

describe('길 안내', () => {
  const lead = (from: Vec3, goal: Vec3): Guideway => {
    const g = new Guideway();
    g.update(nav, from, goal, 0);
    return g;
  };
  it('목표까지 이어진 길을 찾고 끝은 목표 그 자리다', () => {
    const g = lead(SITE.drop, SITE.lz);
    expect(g.path.length).toBeGreaterThan(2);
    expect(g.path.at(-1)).toEqual(SITE.lz);
    expect(g.left(SITE.drop)).toBeGreaterThan(Math.hypot(SITE.lz.x - SITE.drop.x, SITE.lz.z - SITE.drop.z));
  });
  it('굽이에 다가서면 지우고 남은 거리가 줄어든다', () => {
    const g = lead(SITE.drop, SITE.lz);
    const [all, d] = [g.path.length, g.left(SITE.drop)];
    const at = { ...g.path[0]! };
    g.update(nav, at, SITE.lz, 0.1);
    expect(g.path.length).toBeLessThan(all);
    expect(g.left(at)).toBeLessThan(d);
    expect(g.finds).toBe(1);
  });
  it('길을 벗어나면 다시 찾되 너무 자주 찾지는 않는다', () => {
    const g = lead(SITE.drop, SITE.lz);
    const off = on(-32, 28);
    g.update(nav, off, SITE.lz, 0.1);
    expect(g.finds).toBe(1);
    g.update(nav, off, SITE.lz, WAY.every);
    expect(g.finds).toBe(2);
    expect(Math.hypot(g.path[0]!.x - off.x, g.path[0]!.z - off.z)).toBeLessThan(20);
  });
  it('목표가 바뀌면 곧바로 새 길을 낸다', () => {
    const g = lead(SITE.drop, SITE.lz);
    g.update(nav, SITE.drop, on(27, 4), 0.01);
    expect(g.finds).toBe(2);
    expect(g.path.at(-1)!.x).toBe(27);
  });
  it('도착은 한 번만 알린다', () => {
    const g = lead(SITE.drop, SITE.lz);
    expect(g.took()).toBe(false);
    g.update(nav, on(SITE.lz.x + 2, SITE.lz.z), SITE.lz, 0.1);
    expect([g.arrived, g.took(), g.took()]).toEqual([true, true, false]);
    g.update(nav, on(SITE.lz.x + 9, SITE.lz.z), SITE.lz, 0.1);
    expect(g.arrived).toBe(false);
  });
  it('목표가 없으면 길도 없다', () => {
    const g = lead(SITE.drop, SITE.lz);
    g.update(nav, SITE.drop, null, 0.1);
    expect([g.path.length, g.goal, g.heading(SITE.drop)]).toEqual([0, null, null]);
    expect(g.marks(SITE.drop)).toEqual([]);
  });
  it('바닥 화살표는 길 위에 고르게 놓이고 앞을 가리킨다', () => {
    const g = lead(SITE.drop, SITE.lz);
    const all = g.marks(SITE.drop);
    expect(all).toHaveLength(WAY.marks);
    for (const [i, p] of all.entries()) {
      expect(Math.hypot(p.dx, p.dz)).toBeCloseTo(1, 6);
      if (i) expect(Math.hypot(p.x - all[i - 1]!.x, p.z - all[i - 1]!.z)).toBeLessThanOrEqual(WAY.gap + 1e-6);
    }
    const to = g.heading(SITE.drop)!;
    expect(all[0]!.dx * to.x + all[0]!.dz * to.z).toBeCloseTo(1, 6);
  });
  it('안내대로 걸으면 두 작전의 모든 목표에 닿는다', () => {
    const goals: Vec3[] = [on(SITE.depot.x - 7, SITE.depot.z), SITE.overlook, SITE.lz, on(-1.4, 37.8)];
    for (const goal of goals) {
      const b = makeBody(SITE.drop.x, SITE.drop.y, SITE.drop.z);
      const g = new Guideway();
      let t = 0;
      for (; t < 60 && !g.arrived; t += 1 / 60) {
        g.update(nav, b, goal, 1 / 60);
        const to = g.heading(b) ?? { x: 0, z: 0 };
        stepBody(b, { dirX: to.x, dirZ: to.z, sprint: true, ads: false, jump: false, slide: false }, 1 / 60, solids);
      }
      expect(g.arrived, `${goal.x},${goal.z} — ${b.x.toFixed(1)},${b.z.toFixed(1)}에서 멈췄다`).toBe(true);
    }
  });
  it('어디에 내려도 길을 낸다', () => {
    const rng = mulberry32(5);
    for (let i = 0; i < 30; i++) {
      const [x, z] = [(rng() * 2 - 1) * (HALF_X - 5), (rng() * 2 - 1) * (HALF_Z - 5)];
      const at = nav.nodes[nav.nearest(on(x, z))]!;
      expect(lead(at, SITE.lz).path.length, `${x},${z}`).toBeGreaterThan(0);
    }
  });
});

describe('화면과 손잡이', () => {
  const [html, css, game, input] = [index_html, src_style_css, src_game_ts, src_input_ts];
  it('새 화면 요소는 한 번씩만 있다', () => {
    for (const id of ['way-chip', 'halo-altimeter', 'halo-band', 'halo-alt', 'halo-call', 'mount-offzone', 'mount-hurt', 'touch-halo-jump', 'touch-halo-open', 'touch-halo-reserve', 'touch-car-smoke']) expect(html.split(`data-testid="${id}"`).length, id).toBe(2);
    expect(html).toContain('작전 구역 이탈 · 적 방공망 노출');
  });
  it('모바일 단추는 한글 이름을 달고 글쇠와 이어진다', () => {
    for (const [id, label, key] of [['t-halo-jump', '강하', "'Space'"], ['t-halo-open', '산개', "'Space'"], ['t-halo-reserve', '예비산개', "'KeyX'"], ['t-car-smoke', '연막', 'MG_KEY']] as const) {
      expect(html).toMatch(new RegExp(`id="${id}"[^\\n]*<span>${label}</span>`));
      expect(input).toContain(`['${id}', ${key}]`);
      expect(css).toContain(`#${id}`);
    }
  });
  it('검증 손잡이와 상태가 있다', () => {
    for (const k of ['haloJump', 'haloOpen', 'haloReserve', 'haloBreakMain', 'haloState', 'mountainDrive']) expect(game, k).toMatch(new RegExp(`\\n    ${k}: \\(`));
    for (const k of ['halo', 'mount', 'way', 'mountain', 'guide']) expect(game, k).toMatch(new RegExp(`\\n      ${k}: `));
  });
  it('국면마다 글쇠 안내와 길잡이가 다르다', () => {
    const at = (mountain: string, halo?: string) => guideOf({ afloat: false, sky: 'special', view: 'special', sub: 'stealth', mountain, ...(halo ? { halo } : {}) }, false);
    expect([at('drop', 'cabin'), at('drop', 'freefall'), at('drop', 'torn'), at('drop', 'canopy'), at('drop'), at('ride')]).toEqual(['halo-cabin', 'halo-fall', 'halo-fall', 'mountain-drop', 'mountain-drop', 'car-exfil']);
    expect(GUIDES['halo-fall']).toContain('예비산개 X');
    for (const id of ['halo-cabin', 'halo-fall', 'car-exfil'] as const) expect([TIPS[id]!.pc, TIPS[id]!.touch].every((t) => t.includes(' → '))).toBe(true);
  });
  it('일시정지 도움말이 새 조작을 적는다', () => {
    const list = html.match(/<ul class="keys special mountain">.*?<\/ul>/s)![0];
    for (const w of ['강하', '산개', '예비산개', '차량', '연막']) expect(list, w).toContain(w);
  });
});
