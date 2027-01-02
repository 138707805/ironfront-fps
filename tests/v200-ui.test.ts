// @ts-expect-error 이 저장소에는 node 형 정의가 없다
import { readdirSync, readFileSync } from 'node:fs';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { Sound } from '../src/audio';
import { AIR_OP } from '../src/core/airdefop';
import { SLAT_STAGES } from '../src/core/atslat';
import { GUIDES, guideOf, TIPS } from '../src/core/guide';
import { WAR_GOAL, WAR_NAME, WAR_PHASES } from '../src/core/trenchwar';
import { ARTILLERY_KEY } from '../src/input';
import { airDefOpList } from '../src/ui/airdefop';
import { modernOpList } from '../src/ui/modernop';
import { navalOpList } from '../src/ui/navalop';
import { APP_VERSION } from '../src/version';

const read = (p: string): string => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8') as string;
const walk = (dir: string): string[] =>
  (readdirSync(new URL(`../${dir}`, import.meta.url), { withFileTypes: true }) as { name: string; isDirectory(): boolean }[]).flatMap((e) => (e.isDirectory() ? walk(`${dir}/${e.name}`) : [`${dir}/${e.name}`]));
const html = read('index.html');
const css = read('src/style.css');
const audio = read('src/audio.ts');
const game = read('src/game.ts');
const readme = read('README.md');
const SOURCES = walk('src').filter((f) => f.endsWith('.ts'));
const MISSIONS = SOURCES.filter((f) => f.startsWith('src/missions/') || /src\/(airdefops|campaign12|landingfront|multiview|navalops|special|modernops)\.ts/.test(f));
/** 이번 판에 새로 생긴 파일 */
const FRESH = ['src/airdefops.ts', 'src/core/aircity.ts', 'src/core/airdef.ts', 'src/core/airdefop.ts', 'src/core/atslat.ts', 'src/core/droneevade.ts', 'src/core/trenchwar.ts', 'src/missions/airdef.ts', 'src/ui/airdefop.ts', 'src/view/missions/airdef.ts', ...walk('tests').filter((f) => f.includes('/v200-'))];
const section = readme.slice(readme.indexOf('## v0.20.0에서 바뀐 것'));
const testids = (id: string): number => html.split(`data-testid="${id}"`).length - 1;
const buttonOf = (id: string): string => html.match(new RegExp(`<button id="${id}".*?</button>`, 's'))?.[0] ?? '';

/* ---------- 재밍 소리 ---------- */
class Param {
  value = 0;
  set: number[] = [];
  setTargetAtTime(v: number): this { this.set.push(v); return this; }
  setValueAtTime(v: number): this { this.set.push(v); return this; }
  exponentialRampToValueAtTime(v: number): this { this.set.push(v); return this; }
  linearRampToValueAtTime(v: number): this { this.set.push(v); return this; }
  cancelScheduledValues(): this { return this; }
}
class AudioNodeLike {
  readonly to: unknown[] = [];
  readonly gain = new Param();
  readonly frequency = new Param();
  readonly Q = new Param();
  readonly pan = new Param();
  readonly playbackRate = new Param();
  readonly delayTime = new Param();
  readonly threshold = new Param();
  readonly ratio = new Param();
  readonly attack = new Param();
  readonly release = new Param();
  type = '';
  buffer: unknown = null;
  loop = false;
  onended: (() => void) | null = null;
  constructor(readonly kind: string) {}
  connect<T>(to: T): T { this.to.push(to); return to; }
  disconnect(): void {}
  start(): void {}
  stop(): void {}
}
class Ctx {
  static last: Ctx;
  state = 'running';
  currentTime = 1;
  sampleRate = 100;
  readonly destination = new AudioNodeLike('out');
  readonly made: AudioNodeLike[] = [];
  constructor() { Ctx.last = this; }
  private add(kind: string): AudioNodeLike { const n = new AudioNodeLike(kind); this.made.push(n); return n; }
  createGain() { return this.add('gain'); }
  createBiquadFilter() { return this.add('filter'); }
  createStereoPanner() { return this.add('pan'); }
  createDynamicsCompressor() { return this.add('comp'); }
  createConvolver() { return this.add('conv'); }
  createDelay() { return this.add('delay'); }
  createOscillator() { return this.add('osc'); }
  createBufferSource() { return this.add('src'); }
  createBuffer(_c: number, n: number) { const data = new Float32Array(n); return { getChannelData: () => data, duration: n / 100 }; }
  resume() { return Promise.resolve(); }
  suspend() { return Promise.resolve(); }
}
const speaker = (): { s: Sound; ctx: Ctx; base: number } => {
  vi.stubGlobal('AudioContext', Ctx);
  const s = new Sound();
  s.start();
  return { s, ctx: Ctx.last, base: Ctx.last.made.length };
};
afterEach(() => vi.unstubAllGlobals());

describe('재밍 소리는 나지 않는다', () => {
  it('재밍 루프는 켜져도 세기가 0이다', () => {
    const { s, ctx, base } = speaker();
    s.jamming(1);
    const osc = ctx.made.slice(base).find((n) => n.kind === 'osc')!;
    expect(osc).toBeDefined();
    const out = osc.to[0] as AudioNodeLike;
    expect(out.kind).toBe('gain');
    expect([out.gain.value, ...out.gain.set].every((v) => v === 0)).toBe(true);
    s.jamming(0);
  });
  it('재머 건과 재밍 효과음은 아무 소리도 만들지 않는다', () => {
    const { s, ctx, base } = speaker();
    s.jammerGun(1);
    s.jam();
    s.jam(1);
    expect(ctx.made).toHaveLength(base);
  });
  it('무전 소리는 재밍의 지지직을 받지 않는다', () => {
    expect(audio).toMatch(/\n {2}squelch\(foe = false\): void/);
    expect(Sound.prototype.squelch.length).toBe(0);
  });
  it.each(MISSIONS)('%s는 재밍 소리를 부르지 않는다', (f) => {
    const src = read(f);
    for (const call of ['jamming(', 'jammerGun(', 'sound.jam(', 'jam?.(']) expect(src, call).not.toContain(call);
  });
  it('임무 밖의 어디서도 소리로 부르지 않는다', () => {
    for (const f of SOURCES) if (f !== 'src/audio.ts') expect(read(f), f).not.toMatch(/sound\??\.(jam|jamming|jammerGun)\b/);
  });
  it('화면의 재밍 표시는 남아 있다', () => {
    expect(testids('atk-jam')).toBe(1);
    expect(testids('touch-jammer-gun') + html.split('id="t-jammer-gun"').length - 1).toBeGreaterThan(0);
  });
});

describe('새 소리는 모두 그 자리에서 합성한다', () => {
  const NEW = ['whistle', 'impact', 'battery', 'slatHit', 'slatTear', 'attach', 'engineDie', 'spotted', 'cityGun', 'gateGun', 'lance', 'skyKill', 'collapse', 'station'];
  it.each(NEW)('%s가 한 번만 정의되고 어딘가에서 불린다', (m) => {
    expect(audio.split(new RegExp(`\\n {2}${m}\\(`)).length - 1).toBe(1);
    expect(SOURCES.some((f) => f !== 'src/audio.ts' && new RegExp(`sound\\.${m}\\(`).test(read(f)))).toBe(true);
  });
  const ARGS: Record<string, unknown[]> = { whistle: [2, 10, 0], impact: [10, 0], battery: [4], slatHit: [8, 0], slatTear: [8, 0], cityGun: [true], gateGun: [true], skyKill: [90, 0], collapse: [90, 0], station: [1] };
  it('실제로 오실레이터나 잡음을 켠다', () => {
    const { s, ctx } = speaker();
    for (const m of NEW) {
      const was = ctx.made.length;
      (s as unknown as Record<string, (...a: unknown[]) => void>)[m]!(...(ARGS[m] ?? []));
      expect(ctx.made.slice(was).some((n) => n.kind === 'osc' || n.kind === 'src'), m).toBe(true);
    }
  });
  it('소리나 그림 파일을 새로 부르지 않는다', () => {
    for (const f of FRESH) if (f.startsWith('src/')) expect(read(f), f).not.toMatch(/\.(mp3|ogg|wav|png|jpg|glb|gltf|hdr)\b|fetch\(|new Image\(|TextureLoader/);
  });
});

describe('쓰지 않는 말', () => {
  const join = (list: readonly (readonly string[])[]): string[] => list.map((w) => w.join(''));
  const WORDS = join([
    ['군무', '원'], ['군', '인'], ['육', '군'], ['공', '군'], ['해', '군'], ['장', '교'], ['병', '역'], ['부', '대'], ['국', '방'], ['국과', '연'], ['방', '산'], ['위', '성'], ['관', '제'], ['지상', '국'], ['우', '주'], ['KA', 'SA'], ['KA', 'RI'],
    ['공무', '원'], ['공', '직'], ['현', '직'], ['직', '장'], ['명', '지'], ['이학', '사'],
  ]);
  const REAL = join([
    ['샤', '헤드'], ['아이언', '돔'], ['패트리', '어트'], ['NAS', 'AMS'], ['천', '궁'], ['SM', '-2'], ['SM', '-3'], ['SM', '-6'], ['ES', 'SM'], ['하', '푼'], ['토마', '호크'], ['팰', '런스'], ['골', '키퍼'], ['판처파', '우스트'], ['재블', '린'], ['자벨', '린'], ['FGM', '-148'], ['우크', '라이나'], ['러', '시아'],
  ]);
  const URL_MARK = ['ht', 'tp'].join('');
  it.each(FRESH)('%s에 금지어와 실존 이름과 외부 주소가 없다', (f) => {
    const src = read(f);
    for (const w of [...WORDS, ...REAL]) expect(src.includes(w), w).toBe(false);
    expect(src).not.toMatch(new RegExp(`${URL_MARK}s?://`));
  });
  it('안내문과 화면에도 없다', () => {
    for (const w of [...WORDS, ...REAL]) for (const [name, src] of [['index', html], ['readme', section]] as const) expect(src.includes(w), `${name} ${w}`).toBe(false);
  });
  it('새 난수는 모두 씨앗을 받는다', () => {
    for (const f of FRESH) if (f.startsWith('src/core/') || f.startsWith('src/view/')) expect(read(f), f).not.toContain(['Math', 'random'].join('.'));
  });
  it('도시 방공은 아무것도 저장하지 않는다', () => {
    for (const f of ['src/airdefops.ts', 'src/missions/airdef.ts', 'src/ui/airdefop.ts']) expect(read(f), f).not.toMatch(/localStorage|saveProgress/);
  });
});

describe('도시 방공 카드', () => {
  const list = airDefOpList();
  it('카드 한 장이 제 이름표로 선다', () => {
    expect([...list.matchAll(/data-op="([^"]+)"/g)].map((m) => m[1])).toEqual(['airdef-op-1']);
    expect([...list.matchAll(/data-testid="airdef-op-1"/g)]).toHaveLength(1);
    expect(list).toContain('현대전 · 도시 방공');
    for (const s of [AIR_OP.title, AIR_OP.span, AIR_OP.about]) expect(list).toContain(s);
  });
  it('다른 작전의 이름표를 흉내 내지 않는다', () => {
    expect(list).not.toContain('special-op');
    expect(list).not.toContain('naval');
  });
  it('해전과 항모보다 앞에 끼우되 그 목록은 건드리지 않는다', () => {
    const src = read('src/ui/campaign12.ts');
    const [fill, add] = ["$('campaign-panel-modern').innerHTML = navalOpList() + modernOpList();", "insertAdjacentHTML('afterbegin', airDefOpList())"].map((s) => src.indexOf(s));
    expect(fill).toBeGreaterThan(0);
    expect(add).toBeGreaterThan(fill!);
    expect(navalOpList() + modernOpList()).not.toContain('airdef');
  });
  it.each(['airdef-hud', 'airdef-guard', 'airdef-zones', 'airdef-city', 'airdef-wave', 'airdef-radar', 'airdef-focus', 'airdef-systems', 'airdef-reticle', 'airdef-brief', 'airdef-go', 'airdef-back', 'airdef-result', 'airdef-retry', 'airdef-quit', 'atk-slat', 'atk-engine-mark', 'atk-flask-hud', 'atk-stealth-hud'])('%s가 하나 있다', (id) => expect(testids(id)).toBe(1));
  it('브리핑과 결과 창은 뒤로가기로 덮인다', () => expect(read('src/ui/campaign.ts')).toContain("'airdef-brief', 'airdef-result'"));
});

describe('단추와 안내', () => {
  it.each([['t-air-fire', '발사'], ['t-air-swap', '체계전환'], ['t-air-reload', '장전'], ['t-air-zoom', '확대'], ['t-air-gun', '기관포'], ['t-air-missile', '미사일'], ['t-air-gate', '근접요격'], ['t-artillery', '포격'], ['t-atk-attach', '부착'], ['t-fpv-drone', '드론'], ['t-fpv-detonate', '기폭']])('%s에 「%s」가 적혀 있다', (id, label) => {
    const b = buttonOf(id);
    expect(b).toMatch(new RegExp(`<span[^>]*>${label}</span>`));
    expect(b).toMatch(/aria-label="[^"]+"/);
    expect(b).toMatch(/data-testid="touch-[^"]+"/);
  });
  it('참호와 최종전에 들어서면 단추 이름을 그때의 일로 바꾸고 나올 때 되돌린다', () => {
    const [atk, trench] = [read('src/missions/antitank.ts'), read('src/missions/trench.ts')];
    for (const s of ['소이탄', '은밀']) expect(atk).toContain(`: '${s}'`);
    for (const s of ['산탄', '그물', '엄폐']) expect(trench).toContain(`: '${s}'`);
    for (const src of [atk, trench]) expect(src).toContain('this.unlabel?.();');
  });
  it('임무 단추는 손가락보다 작아지지 않는다', () => {
    expect(css).toMatch(/#touch \.op-key \{\n {2}width: 60px;\n {2}height: 60px;/);
    // 새 단추를 다시 적은 규칙에서도 폭과 높이가 44px 밑으로 가지 않는다
    for (const m of css.matchAll(/([^{}]*(?:t-air-|air-key|t-artillery|t-atk-attach)[^{}]*)\{([^{}]*)\}/g)) {
      if (/ (svg|span|em|b|i)\b[^,]*$/.test(m[1]!.trim())) continue;
      for (const [, prop, px] of m[2]!.matchAll(/(?:^|;|\s)(width|height|min-width|min-height):\s*(\d+)px/g)) expect(Number(px), `${m[1]!.trim()} ${prop}`).toBeGreaterThanOrEqual(44);
    }
  });
  it('키 안내는 한 줄이고 새 키가 모두 적혀 있다', () => {
    for (const s of ['기관포 1', '미사일 2', '근접요격 3', '체계전환 Q/Tab', '장전 R']) expect(GUIDES.airdef).toContain(s);
    for (const s of ['소이탄', '은밀', '부착 E']) expect(GUIDES.atkfinale).toContain(s);
    expect(ARTILLERY_KEY).toBe('KeyH');
    expect(GUIDES.trench).toContain('포격 H');
    for (const id of ['airdef', 'atkfinale', 'trench'] as const) expect(GUIDES[id].length).toBeLessThanOrEqual(130);
  });
  it('첫 진입 귀띔이 있다', () => {
    for (const id of ['airdef', 'atkfinale', 'trench'] as const) for (const touch of [false, true]) expect(JSON.stringify(TIPS[id]), `${id} ${touch}`).toContain('→');
  });
  it('자리에 맞는 안내가 뜨고, 최종전에 들면 소이탄 안내로 바뀐다', () => {
    expect(guideOf({ view: 'airdef' })).toBe('airdef');
    expect(guideOf({ sky: 'antitank' })).toBe('antitank');
    expect(guideOf({ sky: 'antitank', sub: 'antitank-finale' })).toBe('atkfinale');
  });
  it('일시정지 화면에 도시 방공의 조작이 있다', () => {
    expect(html).toMatch(/<ul class="keys airdef">/);
    expect(html).toMatch(/<p class="touch-help airdef">/);
  });
  it('참호 국면마다 이름과 할 일이 있다', () => {
    expect(WAR_PHASES.map((p) => WAR_NAME[p])).toEqual(['교차 포격', '전차 돌파', '참호 침투', '드론 떼', '마지막 총공세']);
    for (const p of WAR_PHASES) expect(WAR_GOAL[p]).toMatch(/세요$/);
  });
  it('제10막의 화면 글에는 재밍 단계가 없다', () => {
    for (const s of SLAT_STAGES) expect(s.label + s.alert).not.toContain('재밍');
    expect(read('src/missions/antitank.ts')).not.toMatch(/'[^']*재밍[^']*'/);
  });
});

describe('훅과 상태와 안내문', () => {
  const HOOKS = [
    'airStart', 'airState', 'airWave', 'airSetMode', 'airAim', 'airFire', 'airReload', 'airSpawn', 'airStrike', 'airComplete', 'airRetry', 'slatState', 'slatSetStage', 'slatStrike', 'slatExpose', 'atkStealth', 'atkIncendiary', 'atkAttach',
    'trenchWarStart', 'trenchWarState', 'trenchWarPhase', 'trenchWarStrike', 'trenchWarComplete',
  ];
  it.each(HOOKS)('%s 훅이 있고 README에 적혀 있다', (h) => {
    expect(game.split(new RegExp(`\\n {4}${h}: `)).length - 1).toBe(1);
    expect(section).toContain(`${h}(`);
  });
  it.each(['airdef', 'trenchwar', 'slat'])('getState에 %s가 있다', (k) => {
    expect(game).toMatch(new RegExp(`\\n {6}${k}: this\\.six\\.`));
    expect(section).toContain(`| \`${k}\` |`);
  });
  it('예전 훅은 하나도 빠지지 않았다', () => expect(game.match(/^ {4}[a-zA-Z0-9]+: (\(|async|<|this\.)/gm)!.length).toBeGreaterThanOrEqual(240));
  it('판 번호가 올랐고 꾸러미의 번호는 그대로다', () => {
    expect(APP_VERSION).toBe('0.28.1');
    expect(JSON.parse(read('package.json'))).toMatchObject({ version: '0.16.0' });
  });
  it('README의 새 절은 맨 끝에 있고 이전 절을 밀어내지 않았다', () => {
    expect(section.length).toBeGreaterThan(3000);
    expect(section.match(/^## /gm)).toHaveLength(1);
    expect(readme.indexOf('## v0.19.0에서 바뀐 것')).toBeLessThan(readme.indexOf('## v0.20.0에서 바뀐 것'));
  });
  it('README에 적은 이름표가 모두 화면에 있다', () => {
    const ids = [...section.matchAll(/`((?:airdef|atk|touch)-[a-z-]+(?:-1)?)`/g)].map((m) => m[1]!).filter((id) => id !== 'airdef-op-1');
    expect(ids.length).toBeGreaterThan(30);
    for (const id of ids) expect(testids(id), id).toBe(1);
  });
});
