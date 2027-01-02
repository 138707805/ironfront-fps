// @ts-expect-error 이 저장소에는 node 형 정의가 없다
import { createHash } from 'node:crypto';
// @ts-expect-error 이 저장소에는 node 형 정의가 없다
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { BackGuard, backResult, BACK_MS, BACK_TOAST, type BackEnv, type BackHooks, type BackKind } from '../src/back';
import { CAR, HULL_PARTS, RAMP_PARTS, WHEELS } from '../src/core/assaultcar';
import { LANDOP, nextShelter } from '../src/core/beachhead';
import {
  FASTROPE, FastRope, HELI, HELI_YAW, HOVER, ROPE, ROPE_AT, ROPE_CUES, ROPE_EYE, ROPE_FOV, ROPE_MOUNT, ROPE_SCENES, ROPE_SPOT, ROPE_TOP, dropAt, heliToWorld,
} from '../src/core/fastrope';
import { AT, EXIT, IMPACT, Landfall, PIVOT } from '../src/core/landfall';
import { CRAFT, CRAFTS } from '../src/core/landing';
import { buildLanding, SHORE, WALL } from '../src/core/landmap';
import { blocked, type Solid } from '../src/core/solids';
import { CHOP, CHOP_GLSL, WAVE_GLSL, chopAt } from '../src/render/ocean';
import { ROPE_RADIO, SQUADS, type Line } from '../src/story';
import { carGeo, carRampGeo, farCarGeo, partsGeo } from '../src/view/assaultcar';
import { APP_VERSION } from '../src/version';

const read = (p: string): string => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8') as string;
const sha = (...parts: string[]): string => parts.reduce((h, p) => h.update(p), createHash('sha256')).digest('hex') as string;
const [html, css, game, coast, wave, backSrc, ropeSrc] = ['index.html', 'src/style.css', 'src/game.ts', 'src/view/coast.ts', 'src/view/landingwave.ts', 'src/back.ts', 'src/ropefront.ts'].map(read) as [string, string, string, string, string, string, string];
const tris = (g: { index?: { count: number } | null; attributes: { position?: { count: number } } }): number => (g.index ? g.index.count : g.attributes.position!.count) / 3;

/* ====================== ① 뒤로가기 가드 ====================== */
describe('뒤로가기 가드', () => {
  const KINDS: BackKind[] = ['play', 'paused', 'confirm', 'briefing', 'mp-battle', 'mp-paused', 'mp-lobby', 'menu'];
  it('하는 중인 판에서는 곧바로 나가지 않고 일시정지부터 띄운다', () => {
    expect(backResult('play', -Infinity, 0)).toBe('pause');
    expect(backResult('paused', -Infinity, 0)).toBe('confirm');
    expect(backResult('confirm', -Infinity, 0)).toBe('close-confirm');
    expect(backResult('briefing', -Infinity, 0)).toBe('leave-briefing');
    expect(backResult('mp-battle', -Infinity, 0)).toBe('mp-pause');
    expect(backResult('mp-paused', -Infinity, 0)).toBe('mp-quit');
  });
  it('메인에서는 2초 안에 두 번 눌러야 나간다', () => {
    expect(BACK_MS).toBe(2000);
    for (const k of ['menu', 'mp-lobby'] as const) {
      expect(backResult(k, -Infinity, 5000)).toBe('toast');
      expect(backResult(k, 5000, 5000 + BACK_MS)).toBe('exit');
      expect(backResult(k, 5000, 5000 + BACK_MS + 1)).toBe('toast');
    }
    expect(BACK_TOAST).toContain('한 번 더');
  });
  it('가드가 도는 동안 어떤 판정도 곧바로 「exit」가 되지 않는다(메인의 두 번째만 예외)', () => {
    for (const k of KINDS) {
      const r = backResult(k, 0, 1);
      expect(r === 'exit').toBe(k === 'menu' || k === 'mp-lobby');
    }
  });

  /** 브라우저 history의 최소 흉내: 뒤로 가면 popstate가 오고, 첫 자리 밖으로 나가면 페이지를 떠난다 */
  const env = () => {
    const hist = {
      stack: [null] as unknown[],
      idx: 0,
      backs: 0,
      left: false,
      listeners: new Set<() => void>(),
      get state(): unknown {
        return this.idx >= 0 ? this.stack[this.idx] : null;
      },
      pushState(s: unknown): void {
        this.stack.length = this.idx + 1;
        this.stack.push(s);
        this.idx = this.stack.length - 1;
      },
      back(): void {
        this.backs++;
        this.idx--;
        if (this.idx < 0) this.left = true;
        else for (const f of this.listeners) f();
      },
      addEventListener(t: string, f: () => void): void {
        if (t === 'popstate') this.listeners.add(f);
      },
      removeEventListener(t: string, f: () => void): void {
        if (t === 'popstate') this.listeners.delete(f);
      },
    };
    return hist;
  };
  const rig = (kind: BackKind | (() => BackKind) = 'play') => {
    const h = env();
    let now = 1000;
    const log: string[] = [];
    const hooks: BackHooks = {
      kind: typeof kind === 'function' ? kind : () => kind,
      onPause: () => log.push('pause'),
      onConfirm: () => log.push('confirm'),
      onCloseConfirm: () => log.push('close-confirm'),
      onLeaveBriefing: () => log.push('leave-briefing'),
      onMpPause: () => log.push('mp-pause'),
      onMpQuit: () => log.push('mp-quit'),
      onToast: (m) => log.push(m === null ? 'toast-off' : `toast:${m}`),
    };
    const e: BackEnv = { history: h as unknown as BackEnv['history'], target: h as unknown as BackEnv['target'], now: () => now };
    return { h, hooks, e, log, setNow: (n: number) => (now = n) };
  };

  it('설치하면 history에 자리를 하나 잡고, 뒤로가기가 와도 앱 안에 머문다', () => {
    const { h, e, hooks, log } = rig('play');
    const g = new BackGuard(hooks, e);
    g.install();
    expect(g.armed).toBe(true);
    expect(h.idx).toBe(1);
    h.back();
    expect(log).toEqual(['pause']);
    expect(g.armed).toBe(true);
    expect(h.left).toBe(false);
    expect(h.idx).toBe(1);
    g.dispose();
  });
  it('판정마다 다른 문을 부른다', () => {
    const { h, e, hooks, log } = rig('play');
    const g = new BackGuard(hooks, e);
    g.install();
    h.back();
    expect(log).toEqual(['pause']);
    g.dispose();
    for (const [k, want] of [['paused', 'confirm'], ['confirm', 'close-confirm'], ['briefing', 'leave-briefing'], ['mp-battle', 'mp-pause'], ['mp-paused', 'mp-quit']] as const) {
      const r = rig(k);
      const g2 = new BackGuard(r.hooks, r.e);
      g2.install();
      r.h.back();
      expect(r.log, k).toEqual([want]);
      g2.dispose();
    }
  });
  it('메인에서는 한 번 누르면 안내만, 2초 안에 또 누르면 그때 나간다', () => {
    const { h, e, hooks, log, setNow } = rig('menu');
    const g = new BackGuard(hooks, e);
    g.install();
    h.back();
    expect(log).toEqual([`toast:${BACK_TOAST}`]);
    expect(h.left).toBe(false);
    expect(g.armed).toBe(true);
    setNow(1000 + BACK_MS + 5);
    h.back();
    expect(log.filter((l) => l.startsWith('toast:'))).toHaveLength(2);
    expect(h.left).toBe(false);
    h.back();
    expect(h.left).toBe(true);
    g.dispose();
  });
  it('확인을 받은 종료는 뒤로 두 번 물러나 앱을 떠난다', () => {
    const { h, e, hooks } = rig('paused');
    const g = new BackGuard(hooks, e);
    g.install();
    g.exit();
    expect(h.left).toBe(true);
    expect(h.backs).toBe(2);
    expect(h.idx).toBe(-1);
    g.dispose();
  });
  it('dispose 뒤에는 다시 붙잡지 않는다', () => {
    const { h, e, hooks, log } = rig('play');
    const g = new BackGuard(hooks, e);
    g.install();
    g.dispose();
    h.back();
    expect(log).toEqual([]);
  });
  it('화면 쪽: 확인 창·안내·일시정지 한 줄이 있고, 버튼이 44px 이상이다', () => {
    for (const id of ['back-confirm', 'back-continue', 'back-exit', 'back-toast', 'pause-back-hint']) {
      expect(html.split(`data-testid="${id}"`)).toHaveLength(2);
      expect(html.split(` id="${id}"`)).toHaveLength(2);
    }
    expect(html).toMatch(/<div id="back-confirm"[^>]*role="dialog"[^>]*hidden>/);
    expect(html).toMatch(/<p id="back-toast"[^>]*role="status"[^>]*hidden>/);
    expect(css).toMatch(/#back-toast\[hidden\]\s*\{\s*display:\s*none;/);
    expect(css).toMatch(/#back-confirm \.btn\s*\{[^}]*min-height:\s*44px/);
    expect(css).toMatch(/#pause-back-hint\s*\{/);
    expect(html).toContain('뒤로가기를 한 번 더 누르면 종료를 묻습니다');
    expect(html).toContain('종료하기');
    expect(backSrc).not.toMatch(/Math\.random/);
    expect(game).toContain("private readonly back: BackGuard;");
    expect(game).toContain('this.back.install();');
    expect(game).toContain("on('back-exit', () => {");
    expect(game).toContain('private backKind(): BackKind');
    expect(game).toContain("if (p !== 'paused') this.closeBackConfirm();");
  });
});

/* ====================== ③ 헬기 레펠 강하 ====================== */
describe('헬기 레펠 강하(core/fastrope)', () => {
  const FPS = 60;
  const playRope = (): { r: FastRope; cues: string[]; seen: string[] } => {
    const r = new FastRope();
    r.start();
    const cues: string[] = [];
    const seen: string[] = [];
    let i = 0;
    while (r.active && i < 60 * FPS) {
      if (seen.at(-1) !== r.phase) seen.push(r.phase);
      cues.push(...r.step(1 / FPS).map((c) => c.id));
      i++;
    }
    return { r, cues, seen };
  };
  it('시각표: 여섯 장면이 차례로 흐르고 끝나면 멈춘다', () => {
    expect(ROPE_SCENES).toEqual(['approach', 'hover', 'rope', 'descend', 'land', 'ready']);
    expect(ROPE_AT.hover).toBe(FASTROPE.approach);
    expect(ROPE_AT.rope).toBe(ROPE_AT.hover + FASTROPE.hover);
    expect(ROPE_AT.descend).toBe(ROPE_AT.rope + FASTROPE.rope);
    expect(ROPE_AT.land).toBe(ROPE_AT.descend + FASTROPE.descend);
    expect(ROPE_AT.ready).toBe(ROPE_AT.land + FASTROPE.land);
    expect(ROPE_AT.end).toBe(ROPE_AT.ready + FASTROPE.ready);
    expect(ROPE_AT.end).toBeCloseTo(11.1, 6);
    const { r, cues, seen } = playRope();
    expect(seen).toEqual(['approach', 'hover', 'rope', 'descend', 'land', 'ready']);
    expect(r.phase).toBe('done');
    expect(r.active).toBe(false);
    expect(r.over).toBe(true);
    expect(cues).toEqual(ROPE_CUES.map((c) => c.id));
  });
  it('이번 걸음에 지나친 일만 한 번씩 돌려준다', () => {
    const r = new FastRope();
    r.start();
    expect(r.step(0)).toEqual([]);
    r.seek(ROPE_AT.hover);
    const hit = r.step(FASTROPE.hover + FASTROPE.rope + FASTROPE.descend + 0.1);
    expect(hit.map((c) => c.id)).toEqual(['door', 'rope', 'grab', 'descend', 'touch']);
    expect(r.phase).toBe('land');
  });
  it('강하 진행: 내려가는 동안만 늘고, 땅에 닿으면 1이다', () => {
    expect(dropAt(0)).toBe(0);
    expect(dropAt(1)).toBe(1);
    expect(dropAt(0.5)).toBeGreaterThan(0.35);
    let prev = -1;
    for (let t = 0; t <= ROPE_AT.end; t += 0.05) {
      const r = new FastRope();
      r.start();
      r.seek(Math.min(t, ROPE_AT.end - 0.01));
      const d = r.drop;
      if (t <= ROPE_AT.descend) expect(d).toBe(0);
      expect(d).toBeGreaterThanOrEqual(prev - 1e-9);
      prev = d;
    }
    const r = new FastRope();
    r.start();
    r.seek(ROPE_AT.descend + FASTROPE.descend / 2);
    expect(r.drop).toBeCloseTo(dropAt(0.5), 6);
    r.seek(ROPE_AT.land - 0.01);
    expect(r.drop).toBeGreaterThan(0.98);
  });
  it('로프는 호버링 뒤에 내려오고 착지점 바로 위에 곧게 선다', () => {
    const r = new FastRope();
    r.start();
    r.seek(ROPE_AT.hover + 0.2);
    expect(r.ropeOut).toBe(0);
    r.seek(ROPE_AT.rope + FASTROPE.rope);
    expect(r.ropeOut).toBe(1);
    const at = heliToWorld({ ...HOVER, y: 0 }, ROPE_MOUNT.x, 0, ROPE_MOUNT.z);
    expect(at.x).toBeCloseTo(ROPE_SPOT.x, 9);
    expect(at.z).toBeCloseTo(ROPE_SPOT.z, 9);
    expect(ROPE_TOP).toBe(HELI.alt + ROPE_MOUNT.y);
    expect(ROPE_TOP).toBeGreaterThan(14);
    expect(HOVER.yaw).toBe(HELI_YAW);
    // 문은 해변(+x)을 보고, 로프는 문 바깥(-z 로컬 → +x 월드)에 매달린다
    expect(heliToWorld({ ...HOVER, y: 0 }, 0, 0, -1).x).toBeGreaterThan(HOVER.x);
    expect(ROPE_SPOT.x).toBeGreaterThan(-50);
    expect(ROPE.r).toBeGreaterThan(0.05);
  });
  it('헬기: 먼바다에서 들어와 호버링 자리에 선다', () => {
    const r = new FastRope();
    r.start();
    const far = r.heli;
    expect(far.x).toBeLessThan(HOVER.x - 50);
    expect(far.y).toBeGreaterThan(HELI.alt + 5);
    r.seek(ROPE_AT.rope);
    const hov = r.heli;
    expect(hov.x).toBeCloseTo(HOVER.x, 1);
    expect(hov.y).toBeCloseTo(HELI.alt, 1);
    expect(hov.z).toBeCloseTo(HOVER.z, 0);
    expect(Math.abs(hov.yaw - HELI_YAW)).toBeLessThan(0.06);
  });
  it('문 안의 눈은 해변을 내려다보고, 로프 위의 눈은 착지점 곁에서 내려온다', () => {
    const r = new FastRope();
    r.start();
    r.seek(ROPE_AT.hover + 0.4);
    const cabin = r.camera(0, true);
    const door = heliToWorld(r.heli, ROPE.cam.x, ROPE.cam.y, ROPE.cam.z);
    expect(Math.hypot(cabin.x - door.x, cabin.y - door.y, cabin.z - door.z)).toBeLessThan(0.05);
    expect(cabin.yaw).toBeCloseTo(-Math.PI / 2, 2);
    expect(cabin.pitch).toBeLessThan(-0.7);
    r.seek(ROPE_AT.descend + FASTROPE.descend * 0.5);
    const mid = r.camera(0, true);
    expect(mid.x).toBeCloseTo(ROPE_SPOT.x - 0.3, 2);
    expect(mid.z).toBeCloseTo(ROPE_SPOT.z + 0.04, 2);
    expect(mid.y).toBeGreaterThan(5);
    expect(mid.y).toBeLessThan(ROPE_TOP - 3);
    expect(mid.pitch).toBeLessThan(-1);
    r.seek(ROPE_AT.land - 0.01);
    expect(r.camera(0, true).y).toBeLessThan(ROPE_SPOT.y + ROPE_EYE + 0.05);
  });
  it('착지 순간에는 무릎이 꺾이고 화각이 한 번 튄다', () => {
    const r = new FastRope();
    r.start();
    r.seek(ROPE_AT.land + FASTROPE.land * 0.42);
    const hit = r.camera(0, true);
    expect(hit.y).toBeLessThan(ROPE_SPOT.y + ROPE_EYE - 0.15);
    expect(hit.fov).toBeGreaterThan(ROPE_FOV);
    r.seek(ROPE_AT.ready - 0.02);
    const up = r.camera(0, true);
    expect(up.y).toBeCloseTo(ROPE_SPOT.y + ROPE_EYE, 1);
    expect(up.pitch).toBeGreaterThan(-0.45);
  });
  it('끝나면 카메라가 플레이어의 눈·시선·화각과 정확히 겹친다', () => {
    const r = new FastRope();
    r.start();
    r.seek(ROPE_AT.end - 0.01);
    expect(r.step(0.05)).toEqual([{ at: ROPE_AT.end, id: 'go' }]);
    expect(r.phase).toBe('done');
    const eye = { x: ROPE_SPOT.x, y: ROPE_SPOT.y + ROPE_EYE, z: ROPE_SPOT.z, yaw: -Math.PI / 2, pitch: 0, roll: 0, fov: ROPE_FOV };
    expect(r.camera(3)).toEqual(eye);
    expect(r.feet).toBe(ROPE_SPOT.y);
    expect(r.ropeOut).toBe(1);
    expect(r.drop).toBe(1);
    expect(ROPE_EYE).toBe(1.6);
    expect(ROPE_FOV).toBe(75);
  });
  it('건너뛰면 곧바로 착지점에 선 것과 같다', () => {
    const r = new FastRope();
    r.start();
    r.seek(ROPE_AT.hover);
    expect(r.skip()).toBe(true);
    expect(r.phase).toBe('skipped');
    expect(r.over).toBe(true);
    expect(r.skip()).toBe(false);
    expect(r.drop).toBe(1);
    expect(r.camera(0)).toMatchObject({ x: ROPE_SPOT.x, y: ROPE_SPOT.y + ROPE_EYE, z: ROPE_SPOT.z });
    expect(r.reset()).toBeUndefined();
    expect(r.active).toBe(false);
    expect(r.seek(3)).toBe(false);
    expect(r.skip()).toBe(false);
  });
  it('seek는 범위를 벗어나도 끝 안으로 물린다', () => {
    const r = new FastRope();
    r.start();
    expect(r.seek(-4)).toBe(true);
    expect(r.t).toBe(0);
    expect(r.phase).toBe('approach');
    expect(r.seek(99)).toBe(true);
    expect(r.t).toBeLessThan(ROPE_AT.end);
    expect(r.phase).toBe('ready');
    expect(r.seek(NaN)).toBe(false);
  });
  it('같은 박자로 흐르면 언제나 같은 그림이 나온다', () => {
    const a = new FastRope();
    const b = new FastRope();
    a.start();
    b.start();
    for (let i = 0; i < 300; i++) {
      a.step(1 / 60);
      b.step(1 / 60);
    }
    expect(a.camera(1.25)).toEqual(b.camera(1.25));
    expect(a.heli).toEqual(b.heli);
    expect(a.state()).toEqual(b.state());
  });
  it('무전 자막: 판 안의 시각에 차례로 놓이고, 짧고, 한국어다', () => {
    const names = [...SQUADS.ally.map((m) => m.callsign), '노바'];
    let prev = -1;
    for (const r of ROPE_RADIO) {
      expect(r.at).toBeGreaterThan(prev);
      prev = r.at;
      expect(r.at).toBeLessThan(ROPE_AT.end);
    }
    expect(ROPE_RADIO).toHaveLength(6);
    for (const [by, body] of ROPE_RADIO.map((r) => r.line as Line)) {
      expect(names).toContain(by);
      expect(body.length).toBeLessThanOrEqual(26);
      expect(body).not.toMatch(/[A-Za-z0-9]/);
    }
  });
  it('화면 쪽: 강하 자막 층에는 누를 것이 건너뛰기 하나뿐이고, 게임이 연출을 잇는다', () => {
    const layer = html.match(/<section id="rope"[\s\S]*?<\/section>/)![0];
    expect(layer.match(/<button/g)).toHaveLength(1);
    expect(layer).toContain('id="rope-skip"');
    for (const id of ['rope', 'rope-skip', 'rope-line', 'rope-alt']) {
      expect(html.split(`data-testid="${id}"`)).toHaveLength(2);
    }
    expect(css).toMatch(/#rope-skip\s*\{[^}]*min-height:\s*44px/);
    expect(css).toMatch(/body:not\(\.rope\) #rope :is\(\.dawn, #rope-skip, #rope-alt\) \{\s*display:\s*none;/);
    expect(css).toMatch(/:is\(\.landing, \.rope,[^)]*\)\s*:is\(#hud, #touch\)\s*\{\s*visibility:\s*hidden;/);
    // 진입 방식 고르기 창
    for (const id of ['insert-pick', 'insert-heli', 'insert-craft', 'insert-close']) expect(html.split(`data-testid="${id}"`)).toHaveLength(2);
    expect(html).toMatch(/<dialog id="insert-pick"[^>]*aria-modal="true"/);
    expect(game).toContain("['insert-heli', 'heli']");
    expect(game).toContain("['insert-craft', 'craft']");
    expect(game).toContain('this.startMatch(this.mode, 0, true, how);');
    expect(game).toContain('private openInsertPick(): void');
    expect(game).toContain('ropeSeek: (sec: number): boolean => this.ropefront.seek(sec)');
    expect(game).toContain("ropeOp: this.ropefront.state()");
    expect(game).toContain('insertion: this.insertion');
    expect(game).toContain("document.body.classList.toggle('rope', this.ropefront.active);");
    expect(game).toContain('if (this.ropefront.step(step)) this.beginRopeAssault();');
    expect(game).toContain('else if (this.ropefront.active) this.ropefront.camera(dt);');
    expect(game).toContain('readonly ropefront = new RopeFront(this);');
    expect(ropeSrc).toContain('ROPE_STAND');
    expect(ropeSrc).toContain('Object.assign(p, ROPE_STAND');
    expect(ropeSrc).toContain('const near = rope.t < ROPE_AT.descend ?');
    expect(ropeSrc).not.toMatch(/Math\.random/);
  });
});

/* ====================== ④ 후방 램프·차체 엄폐 ====================== */
describe('후방 램프와 차체 엄폐', () => {
  const at = (t: number): Landfall => {
    const l = new Landfall();
    l.start();
    l.seek(t);
    return l;
  };
  it('차는 해변에 뱃머리를 두고 선 채 돌지 않는다', () => {
    for (const t of [2, IMPACT, PIVOT[0], PIVOT[1] - 0.001, PIVOT[1] + 0.05, AT.shock, AT.end - 0.02]) {
      const yaw = at(t).pose(0, 0).yaw;
      expect(Math.cos(yaw)).toBeLessThan(-0.99); // 늘 π 근처: 뱃머리(-x 로컬)가 +x(해변)를 본다
      expect(Math.abs(Math.sin(yaw))).toBeLessThan(0.05);
    }
    expect(Math.cos(at(3).pose(1, 0).yaw)).toBeLessThan(-0.99);
    expect(Math.cos(at(AT.end - 0.02).pose(0, 0).yaw)).toBeLessThan(-0.99);
  });
  it('조작이 시작되는 자리는 램프 문턱 뒤쪽이고, 뒤(바다 쪽)로 열린 램프를 본다', () => {
    expect(EXIT.x).toBeCloseTo(CRAFTS[0].x - 3.8, 6);
    expect(EXIT.z).toBe(CRAFTS[0].z);
    expect(EXIT.y).toBe(CRAFT.deck);
    // 차체 안쪽이되 무게중심보다 뒤(바다 쪽)다
    expect(EXIT.x).toBeLessThan(CRAFTS[0].x - 2);
    expect(EXIT.x).toBeGreaterThan(CRAFTS[0].x - CRAFT.len / 2);
    const end = at(AT.end - 0.001).camera(0, true);
    expect(end.x).toBeCloseTo(EXIT.x, 2);
    expect(end.z).toBeCloseTo(EXIT.z, 2);
    expect(end.yaw).toBeCloseTo(Math.PI / 2, 2); // -x(바다) 쪽
    // 시선이 차체 뒤쪽, 즉 적(+x)의 반대를 본다
    expect(-Math.sin(end.yaw)).toBeLessThan(-0.9);
  });
  it('맵 충돌체: 앞 격벽은 +x, 원웨이 램프는 -x로 열린다', () => {
    const map = buildLanding();
    const solids: readonly Solid[] = map.solids;
    const c = CRAFTS[0]!;
    const near = (x: number, z: number, from: number): Solid | undefined =>
      solids.filter((s) => Math.abs((s.x0 + s.x1) / 2 - x) < from && Math.abs((s.z0 + s.z1) / 2 - z) < from && s.y1 > 2.2)[0];
    const bulk = near(c.x + CRAFT.len / 2 - 1.2, c.z, 0.2);
    expect(bulk, '앞 격벽').toBeTruthy();
    const ramp = solids.find((s) => s.ramp === 'x+' && Math.abs((s.x0 + s.x1) / 2 - (c.x - (CRAFT.len + CRAFT.ramp) / 2)) < 0.2 && Math.abs((s.z0 + s.z1) / 2 - c.z) < 0.2);
    expect(ramp, '원웨이 램프').toBeTruthy();
    expect(ramp!.y1).toBeCloseTo(CRAFT.deck, 6);
    // 램프가 +x(해변)로 열리던 예전 자리에는 아무것도 없다
    expect(solids.some((s) => s.ramp === 'x-' && Math.abs((s.x0 + s.x1) / 2 - (c.x + (CRAFT.len + CRAFT.ramp) / 2)) < 0.5)).toBe(false);
  });
  it('차체가 적의 총을 막는다: 차 뒤의 눈에서 정면 기관총까지 선이 뚫리지 않는다', () => {
    const map = buildLanding();
    const solids: readonly Solid[] = map.solids;
    const me = { x: EXIT.x, y: EXIT.y + 1.2, z: EXIT.z };
    const gun = { x: WALL.x0 - 1.2, y: 2.2, z: 0 };
    expect(blocked(me, gun, solids)).toBe(true);
    // 뱃머리 바로 앞 모래밭에 나서면 뚫린다
    expect(blocked({ x: CRAFTS[0].x + CRAFT.len / 2 + 1.5, y: 1.2, z: 0 }, gun, solids)).toBe(false);
  });
  it('다음 엄폐물: 자기 차체 안은 엄폐물로 세지 않고, 남의 차와 방벽 블록은 센다', () => {
    const map = buildLanding();
    const solids: readonly Solid[] = map.solids;
    const me = { x: EXIT.x - 2.5, y: 0, z: EXIT.z };
    const sh = nextShelter(me, solids);
    expect(sh).toBeTruthy();
    const inside = (p: { x: number; z: number }, c: { x: number; z: number }): boolean => Math.abs(p.x - c.x) < CRAFT.len / 2 + 1.3 && Math.abs(p.z - c.z) < CRAFT.wid / 2 + 0.9;
    for (const c of CRAFTS) expect(inside(sh!, c), `차 ${c.x},${c.z}`).toBe(false);
    expect(sh!.name).toBeTruthy();
    expect(LANDOP.ashore).toBe(SHORE + 1.5);
    expect(me.x).toBeLessThan(LANDOP.ashore);
  });
  it('무전 대사도 돌지 않는다고 말한다', () => {
    expect(ROPE_RADIO.length).toBeGreaterThan(0);
    const readme = read('README.md');
    expect(readme).toContain('차 세운다! 뱃머리로 막고 뒤로 내린다!');
    expect(readme).not.toContain('차 돌린다');
    expect(read('src/story.ts')).not.toContain('차 돌린다');
    expect(read('src/story.ts')).toContain('차 세운다! 뱃머리로 막고 뒤로 내린다!');
  });
  it('분대는 램프 밖(서쪽)으로 내려가 차체 양옆을 돈다', () => {
    const src = read('src/landfallfront.ts');
    expect(src).toContain('const RAMP_FOOT = CRAFTS[0].x - CRAFT.len / 2 - CRAFT.ramp;');
    expect(src).toMatch(/const back = RAMP_FOOT \+ 1\.8;/);
    expect(src).toContain('const FLANK = 3.45;');
    expect(src).toContain('const FACING = Math.PI / 2;');
    expect(src).toContain('CRAFTS[0].x + 4.4 + rnd(1.7)');
    const fallen = src.match(/const FALLEN = \[([^\]]+)\]/)![1]!;
    expect(fallen).not.toMatch(/x: -4[89]/);
  });
});

/* ====================== ⑤ 상륙돌격장갑차 새 차체 ====================== */
describe('상륙돌격장갑차 새 차체(core/assaultcar)', () => {
  const of = <T extends { tag: string }>(parts: readonly T[], tag: string): T[] => parts.filter((p) => p.tag === tag);
  const bx = (p: { x: number; w: number }) => ({ x0: p.x - p.w / 2, x1: p.x + p.w / 2 });
  it('뱃머리: 뾰족한 배 모양 경사 철갑이 가장 앞이고, 파수판이 그 앞으로 펼쳐진다', () => {
    const gl = of(HULL_PARTS, 'glacis');
    const first = gl[0] as { k: string; pts?: readonly (readonly number[])[] };
    expect(first.k).toBe('prism');
    for (const [x, y] of first.pts!) {
      expect(x).toBeLessThanOrEqual(CAR.bulkhead + 1e-9);
      expect(y).toBeGreaterThanOrEqual(0);
    }
    expect(first.pts!.some(([x, y]) => x === CAR.bulkhead && y === CAR.top)).toBe(true);
    expect(first.pts!.some(([x]) => x === CAR.nose)).toBe(true);
    const vane = of(HULL_PARTS, 'vane');
    expect(vane.length).toBeGreaterThanOrEqual(4);
    const vb = vane.filter((p) => p.k === 'box') as { x: number; z: number; w: number; d: number }[];
    expect(vb.length).toBeGreaterThanOrEqual(4);
    const vx0 = Math.min(...vb.map((p) => p.x - p.w / 2));
    const vz = vb.flatMap((p) => [p.z - p.d / 2, p.z + p.d / 2]);
    expect(vx0).toBeLessThan(CAR.nose - 0.5);
    expect(Math.max(...vz) - Math.min(...vz)).toBeGreaterThan(4);
  });
  it('지붕과 포탑: 1인승 포탑 해치 위에 기관총·유탄 발사기가 앞을 겨눈다', () => {
    const roof = of(HULL_PARTS, 'hull').find((p) => p.k === 'box' && p.y > CAR.roof && p.d > CAR.inner * 2 - 0.1)!;
    expect(roof).toBeTruthy();
    expect(bx(roof as { x: number; w: number }).x1).toBeCloseTo(CAR.lip, 0);
    expect(of(HULL_PARTS, 'turret').length).toBeGreaterThanOrEqual(8);
    const barrels = of(HULL_PARTS, 'turret').filter((p) => p.k === 'cyl' && p.axis === 'x' && p.y > CAR.top + 0.4 && p.len > 0.9) as { x: number; len: number; r: number }[];
    expect(barrels.length).toBeGreaterThanOrEqual(2);
    for (const c of barrels) {
      expect(c.len).toBeGreaterThan(0.9);
      expect(c.x).toBeLessThan(0);
      expect(c.r).toBeLessThan(0.1);
    }
    expect(of(HULL_PARTS, 'turret').some((p) => p.k === 'cyl' && p.axis === 'y' && p.y > CAR.top + 0.7 && p.x > 0)).toBe(true); // 조준경 손잡이
  });
  it('궤도·바퀴·스커트: 좌우 대칭이고 바퀴는 여섯 개가 고르게 놓인다', () => {
    expect(WHEELS).toHaveLength(6);
    for (let i = 1; i < WHEELS.length; i++) expect(WHEELS[i]! - WHEELS[i - 1]!).toBeCloseTo(WHEELS[1]! - WHEELS[0]!, 6);
    for (const tag of ['track', 'wheel']) {
      const balls = of(HULL_PARTS, tag);
      expect(balls.length).toBeGreaterThanOrEqual(tag === 'track' ? 20 : 20);
      type Any = { k: string; x: number; y: number; z: number; r?: number; len?: number; w?: number; h?: number; d?: number; axis?: string };
      const sig = (p: Any): string => (p.k === 'cyl' ? `c:${p.r!.toFixed(3)}:${p.len!.toFixed(3)}:${p.axis}:${p.x.toFixed(2)}:${p.y.toFixed(2)}` : `b:${p.w!.toFixed(2)}:${p.h!.toFixed(2)}:${p.d!.toFixed(2)}:${p.x.toFixed(2)}:${p.y.toFixed(2)}`);
      const list = balls as unknown as Any[];
      const pos = list.filter((p) => p.z > 0.01).map(sig).sort();
      const neg = list.filter((p) => p.z < -0.01).map(sig).sort();
      expect(pos.length).toBeGreaterThanOrEqual(10);
      expect(pos).toEqual(neg);
      expect(list.every((p) => Math.abs(p.z) > 0.01)).toBe(true);
      const z1 = Math.max(...list.map((p) => Math.abs(p.z)));
      expect(Math.abs(z1 - CAR.track)).toBeLessThan(0.45);
    }
    const skirts = of(HULL_PARTS, 'hull').filter((p) => p.k === 'box' && Math.abs(p.z) > CAR.track - 0.1 && p.y < 1.7 && p.y > 0.9);
    expect(skirts.length).toBeGreaterThanOrEqual(14);
  });
  it('뒤: 물분사 추진구(워터젯)가 좌우에 있고 후방 램프에는 미끄럼 방지 턱이 있다', () => {
    const jets = HULL_PARTS.filter((p) => p.k === 'cyl' && p.axis === 'x' && p.x > 5.4 && p.r >= 0.3) as { z: number; x: number; len: number }[];
    expect(jets.length).toBeGreaterThanOrEqual(2);
    expect(jets.some((j) => j.z > 1)) .toBe(true);
    expect(jets.some((j) => j.z < -1)).toBe(true);
    expect(Math.max(...jets.map((j) => j.x + j.len / 2))).toBeGreaterThan(6);
    const ribs = RAMP_PARTS.filter((p) => p.k === 'box' && p.tag === 'ramp' && p.w < 0.12);
    expect(ribs.length).toBeGreaterThanOrEqual(6);
    expect(RAMP_PARTS.length).toBeGreaterThanOrEqual(13);
    expect(RAMP_PARTS[0]!.k).toBe('box');
  });
  it('올리브·녹색·흙갈색 3색 위장에 파란 식별 띠가 있다', () => {
    const cols = new Set<number>();
    const walk = (p: unknown): void => {
      const o = p as { c?: number; parts?: unknown[] };
      if (typeof o.c === 'number') cols.add(o.c);
      if (o.parts) o.parts.forEach(walk);
      if ((o as { k?: string }).k && !o.c) cols.add(-1);
    };
    HULL_PARTS.forEach(walk);
    RAMP_PARTS.forEach(walk);
    for (const c of [0x555c3a, 0x3a442d, 0x4d3c2a, 0x3c86d6]) expect(cols.has(c), c.toString(16)).toBe(true);
    expect(of(HULL_PARTS, 'band').length).toBeGreaterThanOrEqual(2);
    const bands = of(HULL_PARTS, 'band');
    expect(bands.some((p) => (p as { z: number }).z > 0)).toBe(true);
    expect(bands.some((p) => (p as { z: number }).z < 0)).toBe(true);
  });
  it('부품 값은 모두 양수이고 삼각형은 10,000 미만, 먼 차체는 그 1/3 미만이다', () => {
    for (const p of [...HULL_PARTS, ...RAMP_PARTS]) {
      if (p.k === 'box') for (const n of [p.x, p.y, p.z, p.w, p.h, p.d]) expect(Number.isFinite(n)).toBe(true);
      expect(p.c).toBeGreaterThanOrEqual(0);
      expect(p.c).toBeLessThanOrEqual(0xffffff);
    }
    const hull = tris(carGeo());
    expect(hull).toBeGreaterThan(3000);
    expect(hull).toBeLessThan(10000);
    expect(tris(farCarGeo())).toBeLessThan(hull / 3);
    expect(tris(carRampGeo())).toBeGreaterThan(150);
    expect(tris(partsGeo(HULL_PARTS))).toBe(hull);
    expect(game).toContain('ropefront');
  });
});

/* ====================== ② 배와 파도 ====================== */
describe('바다와 파도(render/ocean · view/coast · view/landingwave)', () => {
  it('거친 물결 표: 다섯 겹이 서로 다른 방향과 길이로 겹친다', () => {
    expect(CHOP.waves).toHaveLength(5);
    const dirs = CHOP.waves.map((w) => w.dir);
    expect(new Set(dirs).size).toBe(5);
    for (const w of CHOP.waves) {
      expect(w.len).toBeGreaterThan(2);
      expect(w.amp).toBeGreaterThan(0);
      expect(w.chop).toBeGreaterThan(0);
      expect(w.chop).toBeLessThanOrEqual(1);
    }
  });
  it('chopAt의 기울기는 높이의 미분과 맞는다', () => {
    const h = 1e-4;
    for (const [x, z, t] of [[0, 0, 0], [-52, 13, 3.4], [-60, -20, 7.9], [-70, 40, 12.5]] as const) {
      const p = chopAt(x, z, t);
      const dx = (chopAt(x + h, z, t).y - chopAt(x - h, z, t).y) / (2 * h);
      const dz = (chopAt(x, z + h, t).y - chopAt(x, z - h, t).y) / (2 * h);
      expect(p.dx).toBeCloseTo(dx, 3);
      expect(p.dz).toBeCloseTo(dz, 3);
      expect(chopAt(x, z, t, 2).y).toBeCloseTo(p.y * 2, 9);
      expect(Number.isFinite(p.px) && Number.isFinite(p.pz)).toBe(true);
    }
  });
  it('셰이더: 공용 파도(WAVE_GLSL)는 그대로이고, 거친 물결은 다른 이름으로 겹친다', () => {
    const count = (WAVE_GLSL.match(/o \+= vec3\(/g) ?? []).length;
    expect(count).toBeGreaterThanOrEqual(3);
    expect(CHOP_GLSL).not.toContain('o += vec3(');
    expect((CHOP_GLSL.match(/acc \+= vec4\(/g) ?? []).length).toBe(CHOP.waves.length);
    expect((CHOP_GLSL.match(/acc \+= vec2\(/g) ?? []).length).toBe(CHOP.waves.length);
    for (const w of CHOP.waves) {
      const k = (Math.PI * 2) / w.len;
      expect(CHOP_GLSL).toContain((Math.cos(w.dir) * k).toFixed(5));
      expect(CHOP_GLSL).toContain((Math.sin(w.dir) * k).toFixed(5));
    }
  });
  it('바다 셰이더는 쇄파 마루·포말·젖은 모래를 그리고, 파도 함수를 겹쳐 부른다', () => {
    expect(coast).toContain('CHOP_GLSL');
    expect(coast).toContain('chopWave(p.xz * 1.12, uTime)');
    expect(coast).toContain('chopPull(p.xz * 1.12, uTime)');
    expect(coast).toContain('varying float vBreak;');
    expect(coast).toContain('vBreak = sharp * smoothstep(1.2, 3.4, off)');
    expect(coast).toContain('AIR_FOAM');
    expect(coast).toContain('float wet = smoothstep(-7.5, -0.6, d)');
    expect(coast).not.toContain('Math.random');
    // 다시 쓴 바다 셰이더는 공용 파도 표를 여전히 쓴다
    expect(coast).toContain('oceanWave(p.xz * 1.7, uTime)');
    expect(coast).toContain('WAVE_GLSL');
  });
  it('함대: 큰 배들이 롤·피치로 뜨고, 상륙함에는 함교·연돌·마스트·난간이 있다', () => {
    expect(wave).toContain('roll: Math.sin(time * 0.47 + i * 1.3) * 0.05');
    expect(wave).toContain('pitch: Math.sin(time * 0.39 + i * 0.9) * 0.018');
    expect(wave).toContain('const bobs = (i: number, k: number)');
    for (const s of ['레이다', '마스트']) void s;
    expect(wave).toContain('b.cyl({ x: -14.2, y: 20.4, z: 0, r0: 1.4, r1: 1.4, h: 0.28, c: 0x9aa3a8, seg: 12, rx: Math.PI / 2 });'); // 레이더 안테나
    expect(wave).toContain('for (let x = -30; x <= 24; x += 3) b.b(x, 9.5, s * 6.76, 0.08, 1.1, 0.08, DARK);'); // 뱃전 난간
    expect(wave).toContain('strip(6.6, s * 0.6, 0.8, 0.9, -5, s * 3.4, 1.1, 0.55);');
    expect(wave).toMatch(/뱃머리가 밀어 올린 물벽/);
    expect(wave).not.toContain('Math.random');
    expect(read('src/render/ocean.ts')).not.toMatch(/from 'three'/);
    expect(coast).toContain('function seaMaterial(');
  });
  it('상륙돌격차의 항적: 뱃머리 물벽과 꼬리 거품, 모래밭 흙먼지를 뿌린다', () => {
    const src = read('src/landfallfront.ts');
    expect(src).toContain('뱃머리의 물보라와 양옆으로 갈라지는 물벽');
    expect(src).toContain('p.x + 6.6 + rnd(0.4)');
    expect(src).toContain('p.x - 6.2 + rnd(0.8)');
    expect(src).toContain('0xb79a6c');
    expect(src).not.toContain('Math.random');
  });
});

/* ====================== 판과 안내문 ====================== */
describe('판과 안내문', () => {
  it('판 번호는 0.31.0이다', () => expect(APP_VERSION).toBe('0.31.0'));
  it('README: 새 절이 맨 끝에 하나 있고 꼴이 맞다', () => {
    const readme = read('README.md');
    const HEAD = 'v0.28.0에서 바뀐 것\n------------------\n';
    expect(readme.split(HEAD)).toHaveLength(2);
    expect(readme.indexOf('v0.27.1에서 바뀐 것\n------------------')).toBeLessThan(readme.indexOf(HEAD));
    const section = readme.slice(readme.indexOf(HEAD));
    expect(section.length).toBeGreaterThanOrEqual(3000);
    expect(section).not.toMatch(/^ {0,3}## /m);
    expect(section.match(/^### /gm)!.length).toBeGreaterThanOrEqual(6);
    for (const s of ['**배포하지 않았습니다.**', '### 이번 판의 한계']) expect(section).toContain(s);
    expect(section).not.toMatch(/https?:\/\//);
  });
  it('README·새 소스에 쓰지 않는 말이 없다', () => {
    const readme = read('README.md');
    const section = readme.slice(readme.indexOf('v0.28.0에서 바뀐 것\n------------------\n'));
    const BANNED = ['군무원', '군인', '육군', '공군', '해군', '장교', '병역', '부대', '국방', '방산', '위성', '관제', '우주', '공무원', '공직', '현직', '직장', 'AAV', 'LCAC', '노르망디', '오마하', '해병대', '라이언', '범용', '혁신', '시너지', '극대화'];
    for (const w of BANNED) {
      expect(section.includes(w), `readme ${w}`).toBe(false);
      expect(backSrc.includes(w) || ropeSrc.includes(w), `src ${w}`).toBe(false);
    }
    expect(section).not.toMatch(/[을를] 통해/);
  });
  it('새 파일은 서로 겹치지 않는 이름으로 있다', () => {
    for (const f of ['src/back.ts', 'src/core/fastrope.ts', 'src/ropefront.ts', 'src/ui/fastrope.ts', 'src/view/fastrope.ts', 'tests/v280-feature.test.ts']) {
      expect(sha(read(f)).length).toBe(64);
    }
  });
});
