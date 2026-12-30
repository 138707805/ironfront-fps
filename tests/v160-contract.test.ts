// @ts-expect-error node의 형식 정의는 이 저장소에 없다. 파일을 읽는 데만 쓴다.
import { readdirSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { ENVIRONMENTS, SEA_DAWN } from '../src/core/environment';
import { PHASES } from '../src/core/modern';
import { VOICES, CUES } from '../src/core/modernradio';
import { SHADES } from '../src/render/sea';
import { GOAL } from '../src/ui/modern';

const read = (f: string): string => readFileSync(f, 'utf8');
const files = (dir: string): string[] => readdirSync(dir, { withFileTypes: true }).flatMap((e: { name: string; isDirectory(): boolean }) => (e.isDirectory() ? files(`${dir}/${e.name}`) : [`${dir}/${e.name}`]));
const html = read('index.html');
const css = read('src/style.css');
const game = read('src/game.ts');
const input = read('src/input.ts');
const audio = read('src/audio.ts');
const readme = read('README.md');
const mission = read('src/missions/modern.ts');
const view = read('src/view/missions/modern.ts');
const RENDER = files('src/render');
const NEW = [...RENDER, 'src/core/modern.ts', 'src/core/modernradio.ts', 'src/ui/modern.ts', 'src/ui/modernop.ts', 'src/modern.ts', 'src/missions/modern.ts', 'src/view/missions/modern.ts', 'src/view/moderngeo.ts', 'src/view/trails.ts'];
const count = (id: string): number => html.split(`data-testid="${id}"`).length - 1;
/** 숫자 px를 읽는다 */
const px = (block: string, prop: string): number => Number(new RegExp(`(?:^|[\\s;{])${prop}: (\\d+)px`).exec(block)?.[1] ?? 0);

describe('화면의 이름표', () => {
  it.each(['modern-hud', 'modern-alt', 'modern-speed', 'modern-fuel', 'modern-hull', 'modern-gun', 'modern-missile', 'modern-lock', 'modern-rwr', 'modern-flare', 'modern-radio', 'modern-objective', 'modern-phase', 'modern-result', 'touch-modern-gun', 'touch-modern-missile', 'touch-modern-flare', 'touch-modern-boost'])('%s가 하나씩 있다', (id) => {
    expect(count(id)).toBe(1);
  });
  it('경보는 바로 읽히고 무전과 목표는 조용히 알린다', () => {
    expect(html).toMatch(/data-testid="modern-rwr" role="alert"/);
    expect(html).toMatch(/data-testid="modern-radio" role="status"/);
    expect(html).toMatch(/data-testid="modern-objective" role="status"/);
  });
  it('터치 단추마다 읽어 줄 이름이 있다', () => {
    for (const k of ['gun', 'missile', 'flare', 'boost']) expect(html).toMatch(new RegExp(`data-testid="touch-modern-${k}" type="button" aria-label="[가-힣 ]+"`));
  });
  it('터치 단추는 44px보다 크고 현대전에서만 뜬다', () => {
    const ids = ['gun', 'missile', 'flare', 'boost'].map((k) => `#t-modern-${k}`);
    expect(px(/\n#touch button \{([^}]*)\}/.exec(css)![1]!, 'width')).toBeGreaterThanOrEqual(44);
    for (const id of ids) for (const m of css.matchAll(new RegExp(`${id}\\b[^{}]*\\{([^}]*)\\}`, 'g'))) for (const side of ['width', 'height']) {
      const v = px(m[1]!, side);
      if (v) expect(v, `${id} ${side}`).toBeGreaterThanOrEqual(44);
    }
    expect(css).toContain(`body:not([data-view="modern"]) :is(${ids.join(', ')}`);
    expect(css).toContain(`[data-view="modern"] #touch > :not(#stick, ${ids.join(', ')})`);
  });
  it('조작 안내에 기총·미사일·플레어·부스트의 단추가 적혀 있다', () => {
    const keys = html.slice(html.indexOf('<ul class="keys modern">'), html.indexOf('</ul>', html.indexOf('<ul class="keys modern">')));
    for (const k of ['A D', 'W S', 'Shift', 'Space', '<kbd>E', '<kbd>F']) expect(keys).toContain(k);
  });
  it('단계마다 할 일이 짧게 적혀 있다', () => {
    for (const p of PHASES) {
      expect(GOAL[p].length).toBeGreaterThan(3);
      expect(GOAL[p].length).toBeLessThan(24);
    }
  });
});

describe('입력', () => {
  it('플레어는 F, 부스트는 Shift, 미사일은 E나 오른쪽 단추, 기총은 Space다', () => {
    expect(input).toMatch(/KeyF[\s\S]{0,80}flare/);
    expect(input).toContain('t-modern-flare');
    expect(mission).toContain('pressed.use || pressed.ads');
    expect(mission).toContain("input.held('Space')");
    expect(mission).toContain('BOOST_KEY');
  });
});

describe('상태와 훅', () => {
  it('약속한 디버그 훅이 모두 있다', () => {
    for (const k of ['modernStart', 'modernStage', 'modernSkipLaunch', 'modernLock', 'modernFireGun', 'modernMissile', 'modernFlare', 'modernThreat', 'modernHit', 'modernKill', 'modernSetPos', 'modernComplete', 'modernRetry', 'selectTab', 'graphics', 'setGraphics']) expect(game, k).toMatch(new RegExp(`\\n    ${k}: \\(`));
  });
  it('getState에 modern과 graphics가 더해진다', () => {
    expect(game).toMatch(/\n      modern: /);
    expect(game).toMatch(/\n      graphics: /);
  });
  it('쉴 때의 상태에도 약속한 칸이 모두 있다', () => {
    const idle = mission.slice(mission.indexOf('const IDLE'));
    for (const k of ['phase', 'sec', 'alt', 'speed', 'throttle', 'boost', 'afterburner', 'fuel', 'hull', 'gun', 'missiles', 'flares', 'rwr', 'enemies', 'kills', 'samsFired', 'samsUp', 'evaded', 'hitCount', 'radio', 'cloud', 'fov', 'shake', 'blur']) expect(idle, k).toMatch(new RegExp(`\\b${k}: `));
    for (const k of ['ammo', 'heat', 'firing', 'left', 'flying', 'hits', 'lock', 'lockId', 'lockTarget', 'active', 'decoys', 'deceived', 'on', 'threat', 'dist', 'eta', 'dir', 'source', 'speaker', 'line', 'log', 'inside', 'density']) expect(idle, k).toMatch(new RegExp(`\\b${k}: `));
  });
  it('예전 훅과 상태 키가 남아 있다', () => {
    for (const k of ['hudReport', 'specialOp', 'startCampaign12', 'skipCampaign12Cut']) expect(game, k).toMatch(new RegExp(`\\n    ${k}: `));
    for (const k of ['campaign12', 'special', 'render']) expect(game, k).toMatch(new RegExp(`\\n      ${k}: `));
  });
});

describe('소리', () => {
  it('새 소리는 모두 합성이다', () => {
    for (const k of ['jet', 'vulcan', 'rwr', 'talkback']) expect(audio, k).toMatch(new RegExp(`\\n  ${k}\\(`));
    expect(audio).not.toMatch(/new Audio\(|fetch\(|\.mp3|\.ogg|\.wav/);
  });
  it('사출·락온·발사·플레어·폭발의 소리를 임무가 부른다', () => {
    const calls = new Set([...mission.matchAll(/sound\.(\w+)\(/g)].map((m) => m[1]!));
    expect(calls.size).toBeGreaterThanOrEqual(10);
    for (const c of calls) expect(audio, c).toMatch(new RegExp(`\\n  (?:get )?${c}\\(`));
  });
});

describe('0원 원칙', () => {
  it('새 파일은 외부 주소와 파일을 부르지 않는다', () => {
    for (const f of NEW) expect(read(f), f).not.toMatch(/https?:\/\/|TextureLoader|GLTFLoader|new Audio\(|fetch\(|XMLHttpRequest/);
  });
  it('의존성은 그대로 three 하나다', () => {
    const p = JSON.parse(read('package.json'));
    expect(Object.keys(p.dependencies)).toEqual(['three']);
    expect(p.version).toBe('0.16.0');
    expect(JSON.parse(read('package-lock.json')).version).toBe('0.16.0');
  });
  it('그리는 모듈은 기존 난수를 건드리지 않고 제 씨앗을 쓴다', () => {
    for (const f of [...RENDER, 'src/view/missions/modern.ts', 'src/view/moderngeo.ts', 'src/view/trails.ts']) expect(read(f), f).not.toContain('Math.random');
    expect(view).toContain('mulberry32(');
  });
  it('규칙은 three도 화면도 모른다', () => {
    for (const f of ['src/core/modern.ts', 'src/core/modernradio.ts']) expect(read(f), f).not.toMatch(/from 'three'|\.\.\/(?:view|ui)\/|document\.|window\./);
  });
  it('규칙이 가져다 쓰는 그래픽 모듈도 three를 부르지 않는다', () => {
    for (const f of ['clouds', 'erosion', 'ocean', 'scattering', 'postfx']) expect(read(`src/render/${f}.ts`), f).not.toContain("from 'three'");
  });
});

describe('성능 예산', () => {
  it('되풀이되는 것은 고정된 칸의 인스턴스로 그린다', () => {
    expect((view.match(/InstancedMesh|pool\(|new Trails\(/g) ?? []).length).toBeGreaterThanOrEqual(5);
    expect(read('src/view/trails.ts')).toContain('InstancedBufferGeometry');
    expect(SHADES).toBeLessThanOrEqual(8);
  });
  it('장면은 들어갈 때 내려받는다', () => {
    expect(mission).toContain("await import('../view/missions/modern')");
    expect(mission).not.toMatch(/^import \{[^}]*\} from '\.\.\/view\/missions\/modern'/m);
  });
});

describe('공용 모듈의 쓰임', () => {
  it.each([['src/view/coast.ts', 'render/ocean'], ['src/view/naval.ts', 'render/'], ['src/view/atmosphere.ts', 'render/scattering'], ['src/view/sky.ts', 'render/clouds'], ['src/view/post.ts', 'render/postfx'], ['src/view/planes.ts', 'render/pbr'], ['src/missions/dogfight.ts', 'this.streak('], ['src/missions/drop.ts', 'this.streak('], ['src/missions/bomber.ts', 'this.mist('], ['src/missions/base.ts', 'render/postfx']])('클래식의 %s가 %s를 쓴다', (f, what) => {
    expect(read(f)).toContain(what);
  });
  it('예전 하늘의 값은 그대로고, 새벽 바다만 더해졌다', () => {
    expect(Object.keys(ENVIRONMENTS)).toEqual(['overcast', 'dusk', 'night']);
    expect(Object.values(ENVIRONMENTS).every((e) => !('paint' in e))).toBe(true);
    expect(SEA_DAWN).toMatchObject({ label: '새벽 바다', fog: 0.00026 });
  });
});

/* 이 저장소에 남기지 않을 말. 검사하는 이 파일에도 통째로 적히지 않게 둘로 나눠 적는다. */
const join = (l: readonly (readonly [string, string])[]): RegExp => new RegExp(l.map(([a, b]) => a + b).join('|'));
const OUT = join([['군무', '원'], ['군', '인'], ['육', '군'], ['공', '군'], ['해', '군'], ['장', '교'], ['병', '역'], ['부', '대'], ['국', '방'], ['국과', '연'], ['방', '산'], ['위', '성'], ['관', '제'], ['지상', '국'], ['우', '주'], ['KA', 'SA'], ['KA', 'RI'], ['공무', '원'], ['공', '직'], ['현', '직'], ['직', '장'], ['명', '지'], ['이학', '사']]);
const CLICHE = join([['혁', '신'], ['시너', '지'], ['끊임', '없'], ['극대', '화'], ['발자', '취'], ['뿐만', ' 아니라'], ['[을를]', ' 통해'], ['귀', '사'], ['첫', '걸음']]);
const REAL = join([['F-', '22'], ['F-', '35'], ['F/A', '-18'], ['Su-', '57'], ['J-', '20'], ['니미', '츠'], ['이지', '스'], ['패트', '리어트'], ['SM', '-2'], ['랩', '터'], ['톰', '캣']]);
describe('말', () => {
  const TEXTS: [string, string][] = [...files('src').filter((f) => /\.(ts|css)$/.test(f)), 'index.html', 'README.md'].map((f) => [f, read(f)]);
  it.each([['쓰지 않기로 한 말', OUT], ['상투어', CLICHE], ['실존 무기 이름', REAL]] as const)('%s이 src·index.html·README에 없다', (_, re) => {
    for (const [f, s] of TEXTS) expect(re.exec(s)?.[0] ?? '', f).toBe('');
  });
  it('이름은 지어낸 것만 쓴다', () => {
    const all = JSON.stringify(CUES) + Object.values(VOICES).join() + read('src/core/modern.ts') + read('src/ui/modernop.ts');
    for (const n of ['철벽', '매-1', '하늘눈', '철벽 지휘', '공격기 약탈자', '검은 갈매기']) expect(all).toContain(n);
  });
});

describe('README', () => {
  const at = readme.indexOf('## v0.16.0에서 바뀐 것');
  const part = readme.slice(at, readme.indexOf('## v0.15.0에서 바뀐 것'));
  it('바뀐 것을 맨 앞에 적었다', () => {
    expect(at).toBeGreaterThan(0);
    expect(part.length).toBeGreaterThan(1500);
    expect(readme).toContain('(v0.16.0)');
    for (const s of ['클래식 캠페인 (12막)', '현대전 아크 (특수작전·항모)', '침식', 'PBR', '파도', '대기 산란', '구름', '모션 블러', '드로우콜', '알려진 한계']) expect(part, s).toContain(s);
  });
  it('새 이름표·훅·상태가 정확한 이름으로 적혀 있다', () => {
    for (const s of ['campaign-tab-classic', 'campaign-panel-modern', 'special-op-carrier', 'modern-hud', 'modern-rwr', 'touch-modern-flare', 'modern-result', 'modernStart()', 'modernThreat(', 'setGraphics(', "selectTab('classic'", '`modern`', '`graphics`']) expect(readme, s).toContain(s);
  });
});
