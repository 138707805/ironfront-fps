// @ts-expect-error 이 저장소에는 node 형 정의가 없다
import { readdirSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { GUIDES } from '../src/core/guide';
import { OPS } from '../src/core/special';
import { TIPS } from '../src/core/guide';
import { TrenchWar, WAR, WAR_GOAL, WAR_NAME, WAR_PHASES } from '../src/core/trenchwar';
import { ARTILLERY_KEY, CUAS_KEYS } from '../src/input';
import { VERSION } from '../src/mp/roomcore';
import { APP_VERSION } from '../src/version';

const read = (p: string): string => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8') as string;
const html = read('index.html');
const css = read('src/style.css');
const game = read('src/game.ts');
const hud = read('src/ui/hud.ts');
const front = read('src/missions/trench.ts');
const readme = read('README.md');
const HEAD = 'v0.23.0에서 바뀐 것\n------------------\n';
const section = readme.slice(readme.indexOf(HEAD));
/** 이번 판에 고친 파일. 새로 만든 소스는 없다. */
const TOUCHED = [
  'src/core/fpvdroner.ts', 'src/core/special.ts', 'src/core/threat.ts', 'src/core/trench.ts', 'src/core/trenchmap.ts', 'src/core/trenchwar.ts', 'src/game.ts', 'src/missions/trench.ts', 'src/style.css', 'src/ui/guide.ts', 'src/ui/hud.ts', 'src/ui/hudsafe.ts', 'src/ui/missions.ts',
  'src/version.ts', 'src/view/fx.ts', 'src/view/missions/trench.ts',
];
const TESTS = (readdirSync(new URL('.', import.meta.url)) as string[]).filter((f) => f.startsWith('v230-')).map((f) => `tests/${f}`);
/** 스타일에서 선택자의 첫 블록 */
const rule = (sel: string): string => css.slice(css.indexOf(`${sel} {`)).split('}')[0]!;

describe('지도 읽는 법', () => {
  const legend = html.match(/<ul id="trench-legend".*?<\/ul>/s)![0];
  const marks = [...legend.matchAll(/<i class="([a-z]+)"><\/i>([^<]+)</g)].map(([, cls, name]) => [cls!, name!] as const);
  it('일시정지 화면에 하나 있고 읽어 줄 이름이 있다', () => {
    expect(html.split('data-testid="trench-legend"')).toHaveLength(2);
    expect(legend).toContain('aria-label="참호전 지도 읽는 법"');
    const pause = html.slice(html.indexOf('id="pause"'));
    expect(pause.indexOf('trench-legend')).toBeGreaterThan(0);
    expect(section).toContain('`trench-legend`');
  });
  it('지도에 얹는 여섯 가지와 바닥의 두 색을 모두 풀이한다', () => expect(marks.map(([, n]) => n)).toEqual(['적 전차', '침투 보병', '드론', '떨어질 포탄', '부른 포격', '아군 전차', '덮개', '사격 발판']));
  it.each(marks)('%s 표시의 이름이 다른 화면의 스타일에 걸려 사라지지 않는다 (%s)', (cls) => expect(css).not.toMatch(new RegExp(`(^|[\\s,}])\\.${cls} \\{[^}]*(display: none|position: absolute|opacity: 0)`)));
  it.each([['드론', '#ffd23c'], ['아군 전차', '#58b6ff'], ['떨어질 포탄', '#ff7a3c'], ['부른 포격', '#ffd27c'], ['적 전차', '#ff4a30'], ['덮개', '#7fd08a'], ['사격 발판', '#d9b98a']] as const)('%s의 색이 지도와 같다', (_, color) => {
    expect(hud).toContain(color);
    expect(css.slice(css.indexOf('#trench-legend {'))).toContain(color);
  });
  it('다른 작전에서는 보이지 않는다', () => expect(css).toContain('body:not([data-sub="trench"]) :is(#trench-legend,'));
});

describe('작은 지도와 이름표', () => {
  it('참호전의 점을 Game이 지도에 넘기고 상태에도 싣는다', () => {
    expect(game).toContain('pips: this.six.ops.trench.pips()');
    expect(hud).toContain('this.minimap(sim, threat.dots, threat.pips ?? [])');
  });
  it('덮개와 발판을 바닥에 칠하고 천장 상자는 그리지 않는다', () => {
    expect(hud).toMatch(/l\.mode === 'trench' \? DUGOUTS : \[\]/);
    expect(hud).toMatch(/l\.mode === 'trench' \? STEPS : \[\]/);
    expect(hud).toContain('q.y0 < 2');
  });
  it('이름표는 작은 지도와 무전을 비켜 간다', () => {
    const ui = read('src/ui/missions.ts');
    expect(ui.match(/keepClear\(\)[^}]*#minimap/s)).not.toBeNull();
    expect(ui.match(/notes = new Solids[^;]*'dialogue'/s)).not.toBeNull();
  });
});

describe('막 뜨거나 사라지는 문구', () => {
  it('이름표는 문구가 뜨는 그 프레임부터 다 흐려질 때까지 비킨다', () => {
    const ui = read('src/ui/missions.ts');
    const update = ui.slice(ui.lastIndexOf('update(h: SpecialHud'));
    // 문구를 먼저 켜고 끈 다음에 이름표를 놓는다
    expect(update.indexOf('this.clock(h.time)')).toBeLessThan(update.indexOf('this.pins(this.goals'));
    const notes = ui.slice(ui.indexOf('notes = new Solids'), ui.indexOf('hurt(): void', ui.indexOf('notes = new Solids')));
    expect(notes).toContain("el!.classList.contains('show') || (visibility !== 'hidden' && +opacity > 0.05)");
    // 한 프레임에 한 번, 이름표를 놓기 바로 앞에서 잰다
    expect(update).toContain('this.labels = [...this.notes.get()];');
    expect(css).toContain('body[data-sub="trench"]:has(#timing-tip:not([hidden])) #special-hud .lock-on b {');
  });
  it('경고가 떠 있는 동안에는 같은 자리의 요령 띠가 기다린다', () => expect(read('src/ui/guide.ts')).toContain("urgent = ['special-warn', 'trench-incoming',"));
  it('나머지 칸은 예전처럼 0.15초에 한 번만 잰다', () => expect(read('src/ui/hudsafe.ts')).toContain('every = 150'));
});

describe('세로 화면', () => {
  const tall = css.slice(css.lastIndexOf('#special-hud .cuas', css.indexOf('calc(199px + var(--st))')));
  it('방어망 계기판은 상황판 아래에 떨어져 선다', () => {
    expect(css.split('calc(199px + var(--st))')).toHaveLength(2);
    expect(tall).toContain('grid-template-columns: 66px 1fr 1fr');
  });
  it('드론이 닿기 직전의 경보가 뜨면 같은 자리의 배너를 접는다', () => {
    const at = css.indexOf('[data-sub="trench"]:has(#trench-incoming.show) #banner {');
    expect(at).toBeGreaterThan(0);
    expect(css.slice(at, css.indexOf('}', at))).toContain('visibility: hidden');
    expect(css.lastIndexOf('@media', at)).toBe(css.lastIndexOf('@media (max-width: 760px)', at));
  });
  it('가로 화면의 경고는 상황판 아래에 떨어져 서고, 그동안 배너를 접는다', () => {
    const at = css.indexOf('body[data-sub="trench"]:not([data-view]) #special-hud .warn {');
    expect(css.lastIndexOf('@media', at)).toBe(css.lastIndexOf('@media (max-height: 480px)', at));
    // 상황판의 아랫단은 123px이다
    expect(+css.slice(at).match(/top: calc\((\d+)px/)![1]!).toBeGreaterThan(123);
    expect(css).toContain(':has(#special-hud > .warn.show:not(#trench-incoming)) #banner {');
  });
  it('무전 한 줄은 스물넉 자를 넘지 않는다', () => {
    const list = front.slice(front.indexOf('const RADIO'), front.indexOf('const DOWNED'));
    const lines = [...list.matchAll(/\['(?:까치|부엉이|해머)', '([^']+)'\]/g)].map((q) => q[1]!);
    expect(lines.length).toBeGreaterThanOrEqual(18);
    for (const l of lines) expect(l.length, l).toBeLessThanOrEqual(24);
  });
  it('터치 안내는 글쇠를 말하지 않는다', () => {
    const block = front.slice(front.indexOf('const HINT'), front.indexOf('const FIELD'));
    const touch = [...block.matchAll(/\['[^']+', '([^']+)'\]/g)].map((q) => q[1]!);
    expect(touch).toHaveLength(WAR_PHASES.length);
    for (const t of touch) expect(t).not.toMatch(/[A-Z0-9]/);
  });
  it('단추는 엄지에 맞고 중괄호가 짝이 맞는다', () => {
    expect(+rule('.op-key').match(/width: (\d+)px/)![1]!).toBeGreaterThanOrEqual(44);
    expect(css.split('{').length).toBe(css.split('}').length);
  });
});

describe('안내와 글쇠', () => {
  const block = front.slice(front.indexOf('const HINT'), front.indexOf('const FIELD'));
  it.each([['포격', ARTILLERY_KEY, 'H 두 번'], ['드론', CUAS_KEYS.drone, 'V 드론'], ['기폭', CUAS_KEYS.detonate, 'Space 기폭'], ['산탄총', CUAS_KEYS.shotgun, '4 산탄총'], ['그물', CUAS_KEYS.netgun, '3 그물'], ['요격기', CUAS_KEYS.interceptor, 'T 요격기'], ['방어포', CUAS_KEYS.cdef, 'K 방어포']] as const)('%s의 글쇠가 실제와 같다', (_, code, words) => {
    expect(block).toContain(words);
    expect(code.replace(/^(Key|Digit)/, '')).toBe(words.split(' ')[0]);
  });
  it('작전 카드의 목표는 지금의 다섯 국면을 말하고, 고정된 설명은 그대로다', () => {
    const op = OPS.find((o) => o.id === 'special-op-trench')!;
    expect(op.goal).toBe('다섯 국면을 버텨 참호선 지키기');
    expect(op.about).toBe('드론 아래에서 네 가지 반응이 벌어집니다. 덮개 밑만 안전합니다.');
  });
  it('예전 안내의 계약이 남아 있다', () => {
    expect(GUIDES.trench).toContain('포격 H');
    expect(TIPS.trench!.pc).toBe('드론이 2.5초 안에 오면 → 덮개로');
  });
});

describe('지킨 계약', () => {
  it('다섯 국면의 이름과 차례', () => {
    expect(WAR_PHASES).toEqual(['barrage', 'armor', 'infiltrate', 'swarm', 'clear']);
    expect(WAR_PHASES.map((p) => WAR_NAME[p])).toEqual(['교차 포격', '전차 돌파', '참호 침투', '드론 떼', '마지막 총공세']);
    for (const p of WAR_PHASES) expect(WAR_GOAL[p]).toMatch(/세요$/);
  });
  it('오는 적의 수와 포격, 전차의 세기는 그대로다', () => {
    expect([WAR.foot.count, WAR.foot.clear, WAR.tank.waves, WAR.tank.hp, WAR.tank.hit, WAR.call.count, WAR.call.damage, WAR.rake.salvos]).toEqual([8, 4, [2, 1], 110, 58, 3, 105, 7]);
  });
  it('상태에는 예전 칸이 모두 있고 새 칸이 더해졌다', () => {
    const m = new TrenchWar(5);
    const keys = Object.keys(m.report({ x: 0, y: 0, z: 0 }));
    for (const k of ['phase', 'no', 'name', 'phaseSec', 'resting', 'progress', 'line', 'why', 'shells', 'foeShells', 'craters', 'strike', 'tanks', 'raiders', 'batteries', 'salvos', 'impacts', 'armor', 'infantry', 'calls', 'shellHits', 'breaches', 'rounds', 'rifleHits']) expect(keys).toContain(k);
    for (const k of ['status', 'wave', 'waves', 'mates', 'posts', 'hurt']) {
      expect(keys).toContain(k);
      expect(section).toContain(`\`trenchwar.${k}\``);
    }
    expect(section).toContain('`threat.pips`');
  });
  it('훅의 수가 줄지 않았다', () => {
    expect(game.match(/^ {4}[a-zA-Z0-9]+: (\(|async|<|this\.)/gm)!.length).toBeGreaterThanOrEqual(253);
    for (const h of ['trenchWarStart', 'trenchWarPhase', 'trenchWarState', 'trenchWarStrike', 'trenchWarComplete', 'trenchScene', 'cuasJam', 'cuasShotgun', 'cuasNet', 'fpvLaunch', 'fpvDetonate']) expect(game).toMatch(new RegExp(`^ {4}${h}: `, 'm'));
  });
  it('폭발 자국의 규칙이 없으면 그을음은 예전 크기와 높이다', () => expect(read('src/view/fx.ts')).toContain('at?.y ?? y - 0.06'));
});

describe('판 번호와 안내문', () => {
  it('화면만 0.28.0이고 서버와 꾸러미는 그대로다', () => {
    expect([APP_VERSION, VERSION]).toEqual(['0.28.0', '0.21.0']);
    expect(JSON.parse(read('package.json'))).toMatchObject({ version: '0.16.0' });
    expect(Object.keys(JSON.parse(read('package.json')).dependencies)).toEqual(['three']);
  });
  it('새 절은 하나고 맨 끝에 있으며 앞 절의 셈을 깨지 않는다', () => {
    expect(readme.split(HEAD)).toHaveLength(2);
    expect(section.length).toBeGreaterThan(3000);
    expect(section).not.toMatch(/^ {0,3}## /m);
    expect(section.match(/^### /gm)!.length).toBeGreaterThanOrEqual(5);
    expect(readme.indexOf('v0.22.0에서 바뀐 것\n---')).toBeLessThan(readme.indexOf(HEAD));
    expect(readme[readme.indexOf(HEAD) - 2]).toBe('\n');
  });
  it('README의 숫자가 규칙과 같다', () => {
    for (const s of [`${WAR.foot.hush}초 동안 쏘지 않고`, `${WAR.sniper.grace}초가 지나면`, `포격 2/${WAR.rake.salvos}줄`, `드론 1/${WAR.swarm.waves}파`, `1에서 ${WAR.swarm.waves}까지`]) expect(section, s).toContain(s);
  });
  it('배포하지 않았다는 것과 한계를 숨기지 않는다', () => {
    expect(section).toContain('**배포하지 않았습니다.**');
    expect(section).toContain('### 이번 판의 한계');
  });
});

describe('쓰지 않는 말과 바깥 주소', () => {
  const join = (list: readonly (readonly string[])[]): string[] => list.map((w) => w.join(''));
  const BANNED = join([
    ['군무', '원'], ['군', '인'], ['육', '군'], ['공', '군'], ['해', '군'], ['장', '교'], ['병', '역'], ['부', '대'], ['국', '방'], ['국과', '연'], ['방', '산'], ['위', '성'], ['관', '제'], ['지상', '국'], ['우', '주'], ['KA', 'SA'], ['KA', 'RI'],
    ['공무', '원'], ['공', '직'], ['현', '직'], ['직', '장'], ['명', '지'], ['이학', '사'], ['B', 'Y'], ['범', '용'],
    ['샤', '헤드'], ['아이언', '돔'], ['패트리', '어트'], ['NAS', 'AMS'], ['천', '궁'], ['SM', '-2'], ['SM', '-3'], ['SM', '-6'], ['ES', 'SM'], ['하', '푼'], ['토마', '호크'], ['팰', '런스'], ['재블', '린'], ['자벨', '린'], ['F-', '22'], ['F-', '35'], ['Su-', '57'], ['AK', '-47'], ['M', '16'], ['M4', 'A1'], ['K', '2 소총'],
    ['우크', '라이나'], ['러', '시아'], ['미', '국'], ['중', '국'], ['북', '한'], ['일', '본'], ['독', '일'],
  ]);
  const OUTSIDE = new RegExp([['ht', 'tps?'].join(''), 'wss?'].map((s) => `\\b${s}:\\/\\/`).join('|'));
  const DICE = ['Math', '.random'].join('');
  it('이번 판의 테스트 파일을 빠짐없이 본다', () => expect(TESTS.length).toBeGreaterThanOrEqual(5));
  it.each([...TOUCHED, ...TESTS])('%s에 금지어와 실존 이름, 바깥 주소가 없다', (f) => {
    // 스타일에 예전부터 있던 그림의 이름공간은 불러오는 주소가 아니다
    const src = read(f).replace(/xmlns='[^']*'/g, '');
    for (const w of BANNED) expect(src.includes(w), w).toBe(false);
    expect(src).not.toMatch(OUTSIDE);
  });
  it('안내문의 새 절과 화면에도 없다', () => {
    for (const w of BANNED) for (const [name, src] of [['index', html.replace(/ d="[^"]*"/g, '')], ['readme', section]] as const) expect(src.includes(w), `${name} ${w}`).toBe(false);
    expect(section).not.toMatch(OUTSIDE);
  });
  it.each(TOUCHED.filter((f) => f.startsWith('src/core/') || f === 'src/view/missions/trench.ts' || f === 'src/missions/trench.ts'))('%s의 난수는 씨앗을 받는다', (f) => expect(read(f)).not.toContain(DICE));
  it('참호전에 새 잡음을 넣지 않았다', () => expect(front).not.toMatch(/sound\.(noise|static|hiss)\(/));
});
