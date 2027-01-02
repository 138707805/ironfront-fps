// @ts-expect-error 이 저장소에는 node 형 정의가 없다
import { readFileSync } from 'node:fs';
import * as THREE from 'three';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { Airlift, LAST_OFF, LIFT, liftPose, slideOf, SORTIES } from '../src/airlift';
import { BackGuard, type BackKind } from '../src/back';
import { LastLight } from '../src/campaign12';
import { HELI, HOVER } from '../src/core/fastrope';
import { EXIT, HATCH, Landfall } from '../src/core/landfall';
import { buildLanding } from '../src/core/landmap';
import { screenAt } from '../src/core/shellshock';
import { fault, GlGuard, openRenderer, plainOf } from '../src/glguard';
import { Overlays } from '../src/ui/overlays';
import { APP_VERSION } from '../src/version';

const read = (p: string): string => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8') as string;
const [html, css, game] = ['index.html', 'src/style.css', 'src/game.ts'].map(read) as [string, string, string];
/** game.ts의 메서드 하나 */
const method = (name: string): string => new RegExp(`^  (?:private )?${name}\\([^]*?^  }$`, 'm').exec(game)![0];
afterEach(() => vi.unstubAllGlobals());

/* ====================== ① 검은 화면의 원인: 창이 닫히는 칸과 뒤로가기 가드 ====================== */
/** 창(dialog)의 여닫기와 소식만 흉내 낸다 */
class Dialog extends EventTarget {
  open = false;
  show(): void {
    this.open = true;
  }
  close(): void {
    if (!this.open) return;
    this.open = false;
    this.dispatchEvent(new Event('close'));
  }
}
/** 브라우저처럼 두 장부(창 관리와 가드)가 한 history를 나눠 쓴다. 가드를 먼저 세우는 차례까지 게임과 같다. */
const desk = (first: BackKind = 'menu') => {
  const hist = {
    stack: [null] as unknown[], idx: 0, left: false, ears: new Set<() => void>(),
    get state(): unknown { return this.stack[this.idx] ?? null; },
    pushState(s: unknown): void { this.stack = [...this.stack.slice(0, ++this.idx), s]; },
    back(): void {
      if (--this.idx < 0) this.left = true;
      else for (const f of [...this.ears]) f();
    },
  };
  const listen = (t: string, f: () => void): void => void (t === 'popstate' && hist.ears.add(f));
  vi.stubGlobal('history', hist);
  vi.stubGlobal('addEventListener', listen);
  const log: string[] = [];
  const box = { kind: first };
  const note = (s: string) => () => void log.push(s);
  const dialogs = [new Dialog(), new Dialog()] as const;
  const overlays = new Overlays(dialogs as unknown as HTMLDialogElement[]);
  const guard = new BackGuard({
    kind: () => box.kind, onPause: note('pause'), onConfirm: note('confirm'), onCloseConfirm: note('close-confirm'), onLeaveBriefing: note('leave'),
    onMpPause: note('mp-pause'), onMpQuit: note('mp-quit'), onToast: (m) => void (m && log.push('toast')),
  }, { history: hist as unknown as History, target: { addEventListener: listen, removeEventListener: () => {} } as never, now: () => 0 });
  guard.install();
  return { hist, log, box, dialogs, overlays, guard };
};

describe('검은 화면의 원인: 브리핑 창이 닫힐 때의 뒤로가기', () => {
  it('출격을 눌러 브리핑 창이 닫혀도 일시정지가 불리지 않는다', () => {
    const { hist, log, box, dialogs: [brief], overlays, guard } = desk();
    brief.show();
    overlays.sync();
    expect(hist.idx).toBe(2);
    // 게임은 먼저 전장을 열고 창을 닫는다. 창의 칸이 걷히는 popstate는 사용자가 누른 뒤로가기가 아니다.
    box.kind = 'play';
    brief.close();
    expect(log).toEqual([]);
    expect([hist.idx, guard.armed]).toEqual([1, true]);
    hist.back();
    expect(log).toEqual(['pause']);
  });
  it('메뉴에서 뒤로가기는 열린 창만 닫고, 나가기 안내는 그다음부터다', () => {
    const { hist, log, dialogs: [list], overlays } = desk();
    list.show();
    overlays.sync();
    hist.back();
    expect([list.open, hist.idx, log.length]).toEqual([false, 1, 0]);
    hist.back();
    expect(log).toEqual(['toast']);
    hist.back();
    expect(hist.left).toBe(true);
  });
  it('전투 화면처럼 cancel을 막은 창은 덮이지 않고, 그 칸을 다시 지킨다', () => {
    const { hist, dialogs: [, battle], overlays } = desk();
    let paused = 0;
    battle.addEventListener('cancel', (e) => {
      e.preventDefault();
      paused++;
    });
    battle.show();
    overlays.sync();
    hist.back();
    expect([battle.open, paused, hist.idx]).toEqual([true, 1, 2]);
  });
  it('가드 자리는 몇 번을 불러도 하나다', () => {
    const { hist, guard } = desk();
    guard.install();
    expect(hist.idx).toBe(1);
  });
  it('작전 기록과 장비 창도 뒤로가기로 닫힌다', () => {
    expect(read('src/ui/campaign.ts')).toContain("new Overlays(['codex', 'loadout', ");
    expect(game.match(/this\.(?:story\.openCodex|panels\.openLoadout)\(\);\n\s+this\.campaign\.guard\(\);/g)).toHaveLength(2);
  });
});

describe('오프닝의 첫 프레임', () => {
  it('접안은 해치를 연 낮빛에서 시작한다', () => {
    expect(game).toContain('const OPENING = HATCH.up + 0.9;');
    expect(method('openLanding')).toMatch(/this\.landfall\.open\(\);[^]*this\.landfall\.seek\(OPENING\);/);
    const sea = new Landfall();
    sea.start();
    sea.seek(HATCH.up + 0.9);
    const { dark, flash } = screenAt(HATCH.up + 0.9);
    expect([sea.phase, sea.sealed, dark, flash]).toEqual(['calm', false, 0, 0]);
    expect(HATCH.up + 0.9).toBeLessThan(HATCH.near);
  });
  it('연출의 어둠은 비치고, 일시정지 창은 그 위에 선다', () => {
    const dark = /#landfall-dark \{[^}]*background: rgb\(3 4 6 \/ (0\.\d+)\)/.exec(css)!;
    expect(+dark[1]!).toBeLessThan(0.85);
    const z = (re: RegExp): number => +re.exec(css)![1]!;
    const pause = z(/^#pause \{\s*z-index: (\d+)/m);
    expect(pause).toBeGreaterThan(z(/^#landfall,?[^{]*\{[^}]*z-index: (\d+)/m));
    expect(pause).toBeLessThan(z(/#back-confirm \{[^}]*z-index: (\d+)/));
  });
  it('화면 크기가 0으로 와도 투영이 깨지지 않는다', () => {
    for (const m of ['resize', 'view']) expect(method(m)).toContain('const [w, h] = [innerWidth || 1, innerHeight || 1];');
  });
});

/* ====================== ② 그리기 오류의 폴백과 배너 ====================== */
describe('그리기 오류', () => {
  const page = () => {
    const el: Record<string, { hidden: boolean; textContent: string }> = { 'gl-fault': { hidden: true, textContent: '' }, 'gl-fault-why': { hidden: false, textContent: '' } };
    vi.stubGlobal('document', { getElementById: (id: string) => el[id] });
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    vi.spyOn(console, 'error').mockImplementation(() => {});
    fault(null);
    return el;
  };
  const rig = () => {
    const canvas = new EventTarget();
    const programs = new Map<THREE.Material, { currentProgram: { program: object } }>();
    const r = { debug: {} as { onShaderError: (...a: unknown[]) => void }, domElement: canvas, properties: { get: (m: THREE.Material) => programs.get(m) ?? {} } };
    const log: string[] = [];
    const guard = new GlGuard(r as unknown as THREE.WebGLRenderer, { lost: () => void log.push('lost'), restored: () => void log.push('restored') });
    const gl = { isContextLost: () => false, getShaderInfoLog: (s: string) => s, getProgramInfoLog: () => '' };
    return { canvas, programs, r, log, guard, gl };
  };
  it('깨진 셰이더를 쓰는 재질만 단순한 것으로 바꾸고 원인을 띄운다', () => {
    const el = page();
    const { programs, r, guard, gl } = rig();
    const [bad, good] = [new THREE.MeshLambertMaterial({ color: 0x336699 }), new THREE.MeshLambertMaterial()];
    const program = {};
    programs.set(bad, { currentProgram: { program } });
    programs.set(good, { currentProgram: { program: {} } });
    const scene = new THREE.Group();
    const [sea, hull] = [new THREE.Mesh(undefined, bad), new THREE.Mesh(undefined, good)];
    scene.add(sea, hull);
    expect(guard.mend(scene)).toBe(false);
    r.debug.onShaderError(gl, program, '', "ERROR: 0:12: 'uChop' : undeclared");
    expect(el['gl-fault']!.hidden).toBe(false);
    expect(el['gl-fault-why']!.textContent).toContain('uChop');
    expect(guard.mend(scene)).toBe(false);
    const plain = sea.material as unknown as THREE.MeshBasicMaterial;
    expect([plain.type, plain.color.getHex(), plain.visible]).toEqual(['MeshBasicMaterial', 0x336699, true]);
    expect(hull.material).toBe(good);
  });
  it('장면에 주인이 없는 셰이더(후처리)가 깨지면 알려 준다', () => {
    page();
    const { r, guard, gl } = rig();
    r.debug.onShaderError(gl, {}, '', 'post');
    expect(guard.mend(new THREE.Group())).toBe(true);
    expect(guard.mend(new THREE.Group())).toBe(false);
    expect(game).toContain('if (this.gl.mend(this.world.scene, this.vm.scene)) this.post.enabled = false;');
  });
  it('비치는 재질은 덮개가 되지 않게 감춘다', () => {
    expect(plainOf(new THREE.MeshBasicMaterial({ transparent: true })).visible).toBe(false);
    expect(plainOf(new THREE.MeshBasicMaterial({ blending: THREE.AdditiveBlending })).visible).toBe(false);
  });
  it('연결이 끊기면 멈추고 알리며, 되살아나면 배너를 거둔다', () => {
    const el = page();
    const { canvas, log } = rig();
    canvas.dispatchEvent(new Event('webglcontextlost'));
    expect([log, el['gl-fault']!.hidden]).toEqual([['lost'], false]);
    canvas.dispatchEvent(new Event('webglcontextrestored'));
    expect([log, el['gl-fault']!.hidden]).toEqual([['lost', 'restored'], true]);
  });
  it('WebGL을 못 열면 가벼운 설정으로 한 번 더 해 보고, 그래도 안 되면 원인을 띄운다', () => {
    const el = page();
    const asked: unknown[] = [];
    const canvas = { addEventListener: () => {}, removeEventListener: () => {}, setAttribute: () => {}, style: {}, getContext: (_: string, a?: { antialias: boolean }) => (a && asked.push(a.antialias), null) };
    expect(() => openRenderer(canvas as unknown as HTMLCanvasElement)).toThrow();
    expect(asked).toEqual([true, false]);
    expect(el['gl-fault']!.hidden).toBe(false);
    expect(el['gl-fault-why']!.textContent).toContain('WebGL');
  });
  it('한 프레임이 넘어져도 다음 프레임을 부른다', () => {
    expect(game).toMatch(/requestAnimationFrame\(this\.frame\);\n\s+try \{\n\s+this\.tick\(t\);\n\s+\} catch \(e\) \{[^}]*fault\(/);
    for (const id of ['gl-fault', 'gl-fault-why', 'gl-reload', 'gl-close']) expect(html.split(` id="${id}"`)).toHaveLength(2);
    expect(html).toMatch(/<div id="gl-fault"[^>]*role="alert" hidden>/);
  });
});

/* ====================== ③ 일시정지와 나가기 ====================== */
describe('일시정지와 나가기', () => {
  const button = (id: string): string => new RegExp(`<button id="${id}"[^>]*>([^<]*)</button>`).exec(html)![1]!;
  it('세 동작이 한 줄에 차례로 있다', () => {
    expect(['resume', 'restart', 'quit'].map(button)).toEqual(['계속하기', '다시 시작', '메인 메뉴로 나가기']);
    expect(/<div class="row">\s*(?:<button id="(?:resume|restart|quit)"[^>]*>[^<]*<\/button>\s*){3}<\/div>/.test(html)).toBe(true);
    for (const id of ['resume', 'restart', 'quit']) expect(game).toContain(`on('${id}', () => this.`);
  });
  it('확인 창: 계속하기는 게임으로, 나가기는 페이지 밖이 아니라 메인 메뉴로', () => {
    expect([button('back-continue'), button('back-exit')]).toEqual(['계속하기', '메인 메뉴로 나가기']);
    expect(game).toContain("on('back-continue', () => this.resume());");
    expect(game).toMatch(/on\('back-exit', \(\) => \{\n\s+this\.closeBackConfirm\(\);\n\s+this\.toTitle\(\);/);
  });
  it('협동·멀티의 일시정지에도 다시 시작과 메인 메뉴가 있다', () => {
    expect([button('mp-pause-restart'), button('mp-pause-menu')]).toEqual(['다시 시작', '메인 메뉴로 나가기']);
    expect(game).toMatch(/\$\('mp-game'\)\.addEventListener\('cancel', \(e\) => \{\n\s+e\.preventDefault\(\);\n\s+this\.clickIn\('mp-pause-open'\);/);
    expect(game).toContain("on('mp-pause-menu', () => this.mp.close());");
  });
  it('메인 메뉴로 나갈 때 연출의 층을 모두 거둔다', () => {
    for (const s of ['landfall', 'ropefront', 'airlift', 'beach']) expect(method('toTitle')).toContain(`this.${s}.close();`);
  });
  it('연출 중에도 터치의 일시정지 단추가 보인다', () => {
    expect(css).toMatch(/\.touch\[data-phase="playing"\]:is\(\.landing, \.rope, [^{]*\) #btn-pause \{\s*visibility: visible;/);
  });
  it('다시 시작은 지금 맡은 판을 처음부터 연다', () => {
    const off = { on: false };
    const run = (o: object) => {
      const log: unknown[] = [];
      const say = (n: string) => (v?: unknown) => (log.push([n, v]), true);
      const self = { ops: off, modern: off, navy: off, air: off, active: false, flow: { stage: 5 }, special: say('special'), carrier: say('carrier'), naval: say('naval'), cityAir: say('air'), start: say('start'), ...o };
      return [LastLight.prototype.restart.call(self as never), log];
    };
    expect(run({})).toEqual([false, []]);
    expect(run({ ops: { on: true, id: 'special-op-tel' } })).toEqual([true, [['special', 'special-op-tel']]]);
    expect(run({ modern: { on: true } })).toEqual([true, [['carrier', undefined]]]);
    expect(run({ navy: { on: true, act: 3 } })).toEqual([true, [['naval', 3]]]);
    expect(run({ air: { on: true } })).toEqual([true, [['air', undefined]]]);
    expect(run({ active: true })).toEqual([true, [['start', 5]]]);
  });
});

/* ====================== ④ 상륙은 상륙돌격차로, 레펠은 배경으로 ====================== */
describe('플레이어의 상륙', () => {
  it('PLAY와 브리핑은 진입 방식을 묻지 않고 곧바로 상륙돌격차에 태운다', () => {
    for (const id of ['play', 'briefing-play']) expect(game).toContain(`on('${id}', () => this.startMatch());`);
    expect(method('startMatch')).toContain("insertion: 'craft' | 'heli' = 'craft'");
    // 진입 방식 창을 여는 곳은 검증용 훅 하나뿐이다
    expect(game.match(/this\.openInsertPick\(\)/g)).toHaveLength(1);
    expect(game).toContain('insertPick: (): void => this.openInsertPick(),');
  });
});

describe('배경의 레펠', () => {
  it('두 편대 모두 가운데 상륙로를 비우고, 빈 땅에 로프를 드리운다', () => {
    const { solids } = buildLanding();
    const gap = (x: number, z: number): number => Math.min(...solids.filter((s) => s.y1 > 0.3).map((s) => Math.hypot(Math.max(s.x0 - x, 0, x - s.x1), Math.max(s.z0 - z, 0, z - s.z1))));
    expect(SORTIES).toHaveLength(2);
    for (const wave of SORTIES) {
      expect(wave.map((s) => Math.sign(s.z)).sort()).toEqual([-1, 1]);
      for (const s of wave) {
        expect(Math.abs(s.z - EXIT.z)).toBeGreaterThanOrEqual(12);
        expect(gap(s.x, s.z), `${s.x},${s.z}`).toBeGreaterThan(1);
      }
    }
  });
  it('헬기는 바다에서 와서 떠 있다가, 마지막 사람이 내린 뒤 바깥쪽으로 물러난다', () => {
    for (const side of [1, -1]) {
      expect(liftPose(0, side).z).toBeCloseTo(HOVER.z - LIFT.far);
      for (const t of [LIFT.approach, LAST_OFF]) {
        const h = liftPose(t, side);
        expect([h.x, h.z]).toEqual([HOVER.x, HOVER.z]);
        expect(Math.abs(h.y - HELI.alt)).toBeLessThan(0.2);
      }
      // 화면 부품의 -x가 해변의 +z다
      expect(Math.sign(HOVER.x - liftPose(LAST_OFF + 4, side).x)).toBe(side);
    }
    expect(slideOf(LAST_OFF, LIFT.men - 1)).toBeCloseTo(1);
    expect(slideOf(LIFT.approach, 0)).toBeLessThan(0);
  });
  const stage = (manned = false) => {
    const camera = new THREE.PerspectiveCamera();
    camera.position.set(-50, 1.6, 0);
    const chops: number[] = [];
    let dust = 0;
    const g = {
      world: { scene: new THREE.Scene(), time: { value: 0 } }, still: { matches: false }, manned, landing: { sealed: false },
      camera, fx: { emit: () => dust++ }, sound: { chopper: (v: number) => chops.push(v) },
    };
    return { g, lift: new Airlift(g as never), chops, dust: () => dust };
  };
  it('병사들이 로프를 타고 내려 모두 땅을 밟고, 끝나면 스스로 치운다', () => {
    const { g, lift, chops, dust } = stage();
    expect(lift.active).toBe(false);
    lift.open(0);
    expect(g.world.scene.children).toHaveLength(1);
    let most = 0;
    let t = 0;
    for (; lift.active && t < 60; t += 0.05) {
      lift.step(0.05);
      most = Math.max(most, lift.state().roping);
    }
    expect(most).toBeGreaterThanOrEqual(4);
    expect(dust()).toBeGreaterThan(50);
    expect(Math.max(...chops)).toBeGreaterThan(0.2);
    expect(t).toBeLessThan(30);
    expect([lift.active, g.world.scene.children.length, chops.at(-1)]).toEqual([false, 0, 0]);
  });
  it('함포나 대공포에 앉은 동안에는 그리지 않고 소리도 없다', () => {
    const { g, lift, chops } = stage(true);
    lift.open(1);
    for (let i = 0; i < 80; i++) lift.step(0.05);
    expect(g.world.scene.children[0]!.visible).toBe(false);
    expect(Math.max(...chops)).toBe(0);
  });
  it('접안할 때와 상륙한 뒤에 한 편대씩 부르고, 새 판을 열 때 치운다', () => {
    expect(method('openLanding')).toContain('this.airlift.open(0);');
    expect(game.match(/this\.airlift\.open\(1\);/g)).toHaveLength(1);
    expect(method('launch') + method('deploy')).toContain('this.airlift.close();');
    expect(read('src/airlift.ts') + read('src/glguard.ts')).not.toContain('Math.random');
  });
});

/* ====================== 판과 안내문 ====================== */
describe('판과 안내문', () => {
  it('판 번호는 0.29.0이다', () => expect(APP_VERSION).toBe('0.29.0'));
  it('README의 v0.28.1 절이 하나 있고, 쓰지 않는 말이 없다', () => {
    const readme = read('README.md');
    const HEAD = 'v0.28.1에서 바뀐 것\n------------------\n';
    expect(readme.split(HEAD)).toHaveLength(2);
    const [section] = readme.slice(readme.indexOf(HEAD)).split(/(?=^v0\.29\.0에서 바뀐 것$)/m) as [string];
    expect(section.match(/에서 바뀐 것\n-{10,}/g)).toHaveLength(1);
    for (const s of ['**배포하지 않았습니다.**', '### 이번 판의 한계']) expect(section).toContain(s);
    expect(section).not.toMatch(/https?:\/\/|^ {0,3}## /m);
    for (const w of ['군인', '부대', '국방', 'AAV', '해병대', '범용', '노르망디']) expect(section.includes(w), w).toBe(false);
  });
});
