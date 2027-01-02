// @ts-expect-error 이 저장소에는 node 형 정의가 없다
import { createHash } from 'node:crypto';
// @ts-expect-error 이 저장소에는 node 형 정의가 없다
import { readdirSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { LANDOP, STEPS } from '../src/core/beachhead';
import { guideOf, GUIDES, TIPS } from '../src/core/guide';
import { AT, IMPACT, LANDFALL } from '../src/core/landfall';
import { WRECKS } from '../src/core/landmap';
import { DAWN, LANDFALL_RADIO, TIDE } from '../src/story';
import { APP_VERSION } from '../src/version';

const read = (p: string): string => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8') as string;
const [html, css, game, audio, front, ui, readme] = ['index.html', 'src/style.css', 'src/game.ts', 'src/audio.ts', 'src/landfallfront.ts', 'src/ui/landfall.ts', 'README.md'].map(read) as [string, string, string, string, string, string, string];
const HEAD = 'v0.24.0에서 바뀐 것\n------------------\n';
const section = readme.slice(readme.indexOf(HEAD));
const NEW = ['src/core/assaultcar.ts', 'src/core/beachhead.ts', 'src/core/landfall.ts', 'src/core/shellshock.ts', 'src/landfallfront.ts', 'src/ui/landfall.ts', 'src/view/assaultcar.ts'];
const TOUCHED = ['src/audio.ts', 'src/beach.ts', 'src/core/guide.ts', 'src/core/landmap.ts', 'src/core/sim.ts', 'src/game.ts', 'src/story.ts', 'src/style.css', 'src/ui/hudsafe.ts', 'src/ui/multiview.ts', 'src/version.ts', 'src/view/coast.ts', 'src/view/landingwave.ts', 'src/view/world.ts'];
const TESTS = (readdirSync(new URL('.', import.meta.url)) as string[]).filter((f) => f.startsWith('v240-')).map((f) => `tests/${f}`);
const layer = html.match(/<section id="landfall"[\s\S]*?<\/section>/)![0];
const panel = html.match(/<div id="landop"[\s\S]*?<\/div>/)![0];
const method = (name: string): string => game.slice(game.search(new RegExp(`\\n  (private )?${name}\\(`))).split('\n  }\n')[0]!;

describe('미니게임이 놀이에서 빠졌다', () => {
  it('접안은 새 시네마틱으로 열리고 닫힌다', () => {
    expect(method('openLanding')).toContain('this.landfall.open()');
    expect(method('beginAssault')).toContain('this.landfall.begin(');
    for (const old of ['start', 'step', 'draw', 'camera', 'caption']) expect(game, old).not.toContain(`this.boat.${old}(`);
    // 남은 하나는 예전 검사용 훅 landingStorm이다
    expect(game.split('this.boat.ashore()')).toHaveLength(2);
  });
  it.each(['landingact', 'landingqte', 'landingduck', 'landingrush', 'landingassault'])('새 모듈은 옛 %s의 규칙을 쓰지 않는다', (old) => {
    for (const f of NEW) expect(read(f), f).not.toMatch(new RegExp(`import (?!type)[^;]*\\{[^}]*(Qte|Duck|Storm|Rush|LandingAct)[^}]*\\} from '[^']*${old}'`));
  });
  it('옛 접안 화면은 처음부터 숨어 있고 띄우는 스타일이 없다', () => {
    expect(html).toMatch(/<section id="landing" data-testid="landing"[^>]* hidden>/);
    expect(css).not.toMatch(/\.landing #landing(?![-\w])[^{]*\{[^}]*display: (?!none)/);
  });
  it('엄폐를 시키던 옛 안내는 숨은 채로 남아 있다', () => expect(html).toMatch(/<p id="landing-cover" data-testid="landing-cover"[^>]* hidden>/));
  it.each(['landing-qte', 'landing-hull', 'landing-call', 'landing-count', 'landing-duck-warn'])('%s는 숨은 옛 화면 안에만 남아 있다', (id) => {
    const old = html.slice(html.indexOf('<section id="landing"'), html.indexOf('</section>', html.indexOf('<section id="landing"')));
    expect(html.split(`data-testid="${id}"`)).toHaveLength(2);
    expect(old).toContain(`data-testid="${id}"`);
    expect(layer + panel).not.toContain(id);
  });
  it.each(['t-landing-pump', 't-landing-duck'])('터치 단추 %s는 감춰진 채고 새 코드가 켜지 않는다', (id) => {
    expect(html).toMatch(new RegExp(`id="${id}"[^>]*`));
    for (const f of [...NEW, 'src/game.ts']) expect(read(f), f).not.toContain(id);
  });
  it('새 화면에서 누를 것은 건너뛰기 하나뿐이다', () => {
    expect(layer.match(/<button/g)).toHaveLength(1);
    expect(panel).not.toMatch(/<button|<input/);
  });
  it('새 자막과 안내는 박자·숙이기·펌프·틈막이를 시키지 않는다', () => {
    const said = [...LANDFALL_RADIO.dawn, ...LANDFALL_RADIO.tide].map((r) => r.line[1]).join(' ') + GUIDES.boat + TIPS.boat!.pc + TIPS.boat!.touch + STEPS.map((s) => s.order).join(' ');
    expect(said).not.toMatch(/박자|펌프|숙여|틈|배수|연타|출력/);
  });
  it('작전 설명도 배가 아니라 장갑차를 말한다', () => {
    expect(JSON.stringify([DAWN, TIDE])).not.toContain('상륙정');
    expect(JSON.stringify(DAWN)).toMatch(/상륙돌격차|장갑차/);
  });
});

describe('옛 모듈은 글자 하나 고치지 않았다', () => {
  const SHA: Record<string, string> = {
    'src/core/landing.ts': 'c5febf2d8ee71364f5f22de1a11fef13cbb4f0c6dd19a8fdbf866a8010b2a84f',
    'src/core/landingact.ts': '46b1c4126cea4deb55008555a3f32680d64fa9b30b58760e304db3432d62fe06',
    'src/core/landingqte.ts': '7cf693c279897b4bd8e42039bf1d5819012d98c70d33d2077864ff19e16275a3',
    'src/core/landingduck.ts': '014d929f4bb25859afd06c99d4e0e6cfb950c6d80743806df9ab692fdde870e2',
    'src/core/landingrush.ts': 'aace0c30845512050e2cce1242db94669697eb1a8ee4244328d7594d31ff4e27',
    'src/core/landingwave.ts': '53ef5cd4b4f90361d4693f59f96f40a8c767592d86086c1999da3fef000b3392',
    'src/core/landingassault.ts': 'f96e23f6d41172d174f2b0151f252260eb7d058bf93cc13c4e532af748c148e7',
    'src/landingfront.ts': '6175dcfb5484174947b4fe5867dd445e74c52dd887f3baab7c631a5d281582a8',
    'src/ui/landing.ts': '0442bd6e9c7726fd5e7044218fff6bfd4dc6073e856412939e66b6c3581af603',
  };
  it.each(Object.entries(SHA))('%s', (f, sha) => expect(createHash('sha256').update(read(f)).digest('hex')).toBe(sha));
  it.each(['landingHull', 'landingBreach', 'landingStorm', 'landingSeek', 'landingDuck', 'landingQte'])('예전 훅 %s가 있다', (h) => expect(game).toMatch(new RegExp(`\\n    ${h}[:(]`)));
  it('예전 상태의 열쇠가 있다', () => {
    expect(game).toContain('rush: this.boat.rushState()');
    expect(game).toContain('landingAct:');
  });
  it('새 상태와 새 훅이 한 번씩 있다', () => {
    expect(game.split('landingOp: this.landfall.state()')).toHaveLength(2);
    for (const h of ['landfallSeek', 'landopAdvance', 'landopDrone']) expect(game.split(`    ${h}: (`), h).toHaveLength(2);
  });
});

describe('새 화면', () => {
  it.each(['landfall', 'landfall-line', 'landfall-skip', 'landfall-lens', 'landop', 'landop-step', 'landop-goal', 'landop-next', 'landop-foes', 'landop-hold', 'landop-cover'])('%s 이름표는 하나고 안내문에 적혀 있다', (id) => {
    expect(html.split(`data-testid="${id}"`)).toHaveLength(2);
    expect(section).toContain(`\`${id}\``);
  });
  it('시네마틱과 목표 칸은 처음에 숨어 있다', () => {
    expect(layer).toMatch(/^<section id="landfall"[^>]* hidden>/);
    expect(panel).toMatch(/^<div id="landop"[^>]* hidden>/);
  });
  it('자막은 읽어 주고, 꾸밈 층은 읽지 않는다', () => {
    expect(layer).toMatch(/data-testid="landfall-line" role="status"/);
    for (const id of ['landfall-lens', 'landfall-dark', 'landfall-flash']) expect(layer).toMatch(new RegExp(`id="${id}"[^>]*aria-hidden="true"`));
  });
  it('건너뛰기는 44px보다 낮아지지 않는다', () => expect(css).toMatch(/#landfall-skip \{[^}]*min-height: 44px/));
  it('건너뛰기는 접안이 도는 동안에만 보인다', () => expect(css).toMatch(/body:not\(\.landing\) #landfall :is\(\.dawn, #landfall-skip\)/));
  it('꾸밈 층은 손가락을 막지 않는다', () => expect(css.slice(css.indexOf('#landfall {')).split('}')[0]).toContain('pointer-events: none'));
  it('겹침 검사가 새 칸을 본다', () => {
    const parts = read('src/ui/hudsafe.ts');
    for (const id of ['#landop', '#landfall-skip', '#landfall .dawn > p']) expect(parts).toContain(id);
  });
  it('좁은 화면과 낮은 화면의 자리가 따로 있다', () => {
    const own = css.slice(css.indexOf('/* 목표 칸: 전선 칸의 자리를 그대로 쓴다'));
    for (const q of ['(max-width: 760px), (max-height: 480px)', '(max-width: 760px)', '(max-height: 480px)']) expect(own).toContain(`@media ${q} {\n`);
  });
  it('엄폐 상태 셋이 글과 색으로 다르다', () => {
    expect(ui).toMatch(/hot: '노출[^']*', safe: '엄폐', open: '[^']+'/);
    for (const c of ['safe', 'hot']) expect(css).toContain(`#landop[data-cover="${c}"] #landop-cover`);
  });
  it('방향 화살표는 있던 것을 쓴다', () => expect(ui).toMatch(/import \{[^}]*arrowTo[^}]*\} from/));
  it('배너와 요령 띠의 자리는 시네마틱 때 이미 비켜 둔다', () => expect(ui).toContain("classList.toggle('landop', !!m)"));
});

describe('입력과 되돌리기', () => {
  it('접안 중의 안내는 boat 자리고, 램프 뒤에는 보병의 자리다', () => {
    expect(guideOf({ afloat: true } as never)).toBe('boat');
    expect(guideOf({ afloat: false } as never)).toBe('infantry');
    expect(GUIDES.boat).toMatch(/WASD.*Enter/);
  });
  it('판을 새로 열거나 닫을 때마다 연출과 임무를 함께 치운다', () => {
    expect(game.split('this.landfall.close()').length).toBeGreaterThanOrEqual(3);
    const close = front.slice(front.indexOf('\n  close(')).split('\n  }\n')[0]!;
    for (const s of ['this.seal(false)', 'this.ui.screen(null)', 'this.ui.op(null']) expect(close).toContain(s);
  });
  it('닫을 때 소리도 멎고 귀도 열린다', () => {
    const quiet = front.match(/carrier\(null\)/g) ?? [];
    expect(quiet.length).toBeGreaterThan(0);
    expect(front).toContain('clearEars()');
  });
  it('세상의 빠르기는 연출이 도는 동안에만 바뀐다', () => {
    expect(game.match(/landing\.tempo/g)).toHaveLength(1);
    expect(read('src/core/landfall.ts')).toMatch(/get tempo\(\)/);
  });
});

describe('소리와 성능의 약속', () => {
  it('전파 방해 소리를 새 흐름에서 부르지 않는다', () => {
    for (const f of [...NEW, 'src/beach.ts']) expect(read(f), f).not.toMatch(/\b(jam|jamming|jammerGun)\(/);
  });
  it('소리 파일을 불러오지 않는다', () => {
    for (const f of [...NEW, 'src/audio.ts']) expect(read(f), f).not.toMatch(/new Audio\(|fetch\(|decodeAudioData|\.(mp3|ogg|wav|png|jpg|webp|woff2?|glb|gltf|hdr)\b|new Image\(|TextureLoader/);
  });
  it('끊이지 않고 도는 잡음은 예전 수를 넘지 않는다', () => expect(audio.match(/\.loop = true/g)!.length).toBeLessThanOrEqual(4));
  it('밖으로 열린 꾸러미는 three 하나다', () => {
    const from = NEW.flatMap((f) => [...read(f).matchAll(/from '([^']+)'/g)].map((m) => m[1]!)).filter((m) => !m.startsWith('.'));
    expect(from.every((m) => m === 'three' || m.startsWith('three/'))).toBe(true);
  });
  it('규칙 모듈은 화면과 그림을 끌고 오지 않는다', () => {
    for (const f of NEW.filter((q) => q.startsWith('src/core/'))) expect(read(f), f).not.toMatch(/from 'three|document\.|window\./);
  });
  it('닫힌 차 안에서는 바깥 전장을 그리지 않는다', () => expect(front).toMatch(/world\.cover\(/));
});

describe('판 번호와 안내문', () => {
  it('화면은 0.29.0이고 꾸러미는 그대로다', () => {
    expect(APP_VERSION).toBe('0.29.0');
    const pkg = JSON.parse(read('package.json')) as { version: string; dependencies: object };
    expect([pkg.version, Object.keys(pkg.dependencies)]).toEqual(['0.16.0', ['three']]);
  });
  it('새 절은 하나고 맨 끝에 있으며 모양을 지킨다', () => {
    expect(readme.split(HEAD)).toHaveLength(2);
    expect(readme.indexOf('v0.23.0에서 바뀐 것\n---')).toBeLessThan(readme.indexOf(HEAD));
    expect(section.length).toBeGreaterThan(3000);
    expect(section).not.toMatch(/^ {0,3}## /m);
    expect(section.match(/^### /gm)!.length).toBeGreaterThanOrEqual(5);
  });
  it('안내문의 숫자가 규칙과 같다', () => {
    const { mg, mortar, drone, gate, foes } = LANDOP;
    expect(drone.loads).toBe(4);
    for (const s of [
      `| ${AT.shells}초 | 포탄`, `| ${AT.radio}초 | 무전`, `${IMPACT}초에 궤도가`, `| ${+AT.ramp.toFixed(2)}초 | 유압`, `| ${+AT.slow.toFixed(2)}초 | 슬로모션`, `| ${+AT.shock.toFixed(2)}초 | 쉘쇼크`, `| ${+AT.end.toFixed(2)}초 | 조작 시작`,
      `${LANDFALL.slow}초입니다`, `${LANDFALL.shock}초 동안 소리가`, `화망에 ${mg.warm}초`, `${mortar.gap[0]}초에서 ${mortar.gap[1]}초`, `제압 ${gate.need[0]}`, `동료의 처치는 ${gate.mate}`, `기관총은 ${gate.nest}`, `벙커는 ${gate.pillbox}`, `${foes[0]}명, ${foes[1]}명, ${foes[2]}명`,
    ]) expect(section, s).toContain(s);
    expect(WRECKS).toHaveLength(3);
  });
  it('배포하지 않았다는 것과 한계를 숨기지 않는다', () => {
    expect(section).toContain('**배포하지 않았습니다.**');
    expect(section).toContain('### 이번 판의 한계');
  });
});

describe('쓰지 않는 말과 바깥 주소', () => {
  const BANNED = ([
    ['군무', '원'], ['군', '인'], ['육', '군'], ['공', '군'], ['해', '군'], ['장', '교'], ['병', '역'], ['부', '대'], ['국', '방'], ['국과', '연'], ['방', '산'], ['위', '성'], ['관', '제'], ['지상', '국'], ['우', '주'], ['KA', 'SA'], ['KA', 'RI'],
    ['공무', '원'], ['공', '직'], ['현', '직'], ['직', '장'], ['명', '지'], ['이학', '사'], ['B', 'Y'], ['범', '용'],
    ['샤', '헤드'], ['아이언', '돔'], ['패트리', '어트'], ['NAS', 'AMS'], ['천', '궁'], ['SM', '-2'], ['SM', '-3'], ['SM', '-6'], ['ES', 'SM'], ['하', '푼'], ['토마', '호크'], ['팰', '런스'], ['재블', '린'], ['자벨', '린'], ['F-', '22'], ['F-', '35'], ['Su-', '57'], ['AK', '-47'], ['M', '16'], ['M4', 'A1'], ['K', '2 소총'],
    ['우크', '라이나'], ['러', '시아'], ['미', '국'], ['중', '국'], ['북', '한'], ['일', '본'], ['독', '일'], ['AA', 'V'], ['LC', 'AC'], ['노르', '망디'], ['오마', '하'], ['해병', '대'], ['라이', '언'],
  ] as const).map((w) => w.join(''));
  const OUTSIDE = new RegExp([['ht', 'tps?'].join(''), 'wss?'].map((s) => `\\b${s}:\\/\\/`).join('|'));
  const DICE = ['Math', '.random'].join('');
  it('이번 판의 테스트 파일을 빠짐없이 본다', () => expect(TESTS.length).toBeGreaterThanOrEqual(5));
  it.each([...NEW, ...TESTS])('%s에 금지어와 실존 이름, 바깥 주소, 씨앗 없는 난수가 없다', (f) => {
    const src = read(f);
    for (const w of BANNED) expect(src.includes(w), w).toBe(false);
    expect(src).not.toMatch(OUTSIDE);
    expect(src).not.toContain(DICE);
  });
  it.each(TOUCHED)('고친 %s에 금지어와 바깥 주소가 없다', (f) => {
    const src = read(f).replace(/xmlns='[^']*'/g, '');
    for (const w of BANNED) if (src.includes(w)) throw new Error(`${f}: ${w}`);
    expect(src).not.toMatch(OUTSIDE);
  });
  it('안내문의 새 절과 새 화면에도 없다', () => {
    for (const w of BANNED) for (const [name, src] of [['readme', section], ['landfall', layer], ['landop', panel]] as const) expect(src.includes(w), `${name} ${w}`).toBe(false);
    expect(section).not.toMatch(OUTSIDE);
  });
});
