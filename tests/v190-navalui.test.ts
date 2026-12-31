// @ts-expect-error 이 저장소에는 node 형 정의가 없다
import { readdirSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import index_html from '../index.html?raw';
import src_audio_ts from '../src/audio.ts?raw';
import src_campaign12_ts from '../src/campaign12.ts?raw';
import src_game_ts from '../src/game.ts?raw';
import src_input_ts from '../src/input.ts?raw';
import src_navalops_ts from '../src/navalops.ts?raw';
import src_ui_campaign_ts from '../src/ui/campaign.ts?raw';
import src_ui_campaign12_ts from '../src/ui/campaign12.ts?raw';
import { ABYSS, abyssAt, SEA_DAWN, SEA_NOON } from '../src/core/environment';
import { GUIDES, guideOf, TIPS, type GuideId } from '../src/core/guide';
import { mulberry32 } from '../src/core/math';
import { Strait } from '../src/core/naval1';
import { Escort } from '../src/core/naval2';
import { Route } from '../src/core/naval3';
import { Last } from '../src/core/naval4';
import { panelOf, PHASE_NAME, type NavalGame } from '../src/core/navalhud';
import { isNavalId, NAVAL_OPS, NAVAL_VOICES, nextNaval, type NavalAct } from '../src/core/navalop';
import { modernOpList } from '../src/ui/modernop';
import { navalOpList, navalStats } from '../src/ui/navalop';

const read = (p: string): string => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8') as string;
const src_style_css = read('src/style.css');
const FRONTS = [1, 2, 3, 4].map((n) => read(`src/missions/naval${n}.ts`));
const FRESH = ['src/missions/navalop.ts', 'src/navalops.ts', 'src/ui/navalop.ts', 'src/core/navalhud.ts', 'src/core/navalop.ts', 'src/view/navalgeo.ts', 'src/view/glow.ts', 'src/view/missions/navalsea.ts', 'src/view/missions/navaldeep.ts', ...[1, 2, 3, 4].flatMap((n) => [`src/missions/naval${n}.ts`, `src/core/naval${n}.ts`])];
const testids = (id: string): number => index_html.split(`data-testid="${id}"`).length - 1;
const make = (act: NavalAct): NavalGame => ({ 1: () => new Strait(mulberry32(7)), 2: () => new Escort(mulberry32(7)), 3: () => new Route(mulberry32(7)), 4: () => new Last(mulberry32(7)) })[act]();
const ACTS = [1, 2, 3, 4] as const;

describe('현대전 탭의 해전 섹션', () => {
  const list = navalOpList();
  it('네 막이 제 이름표로 선다', () => {
    expect([...list.matchAll(/data-testid="(naval-op-\d)"/g)].map((m) => m[1])).toEqual(['naval-op-1', 'naval-op-2', 'naval-op-3', 'naval-op-4']);
    expect([...list.matchAll(/data-op="(naval-op-\d)"/g)]).toHaveLength(4);
    expect(list).toContain('<h3>현대전 · 해전</h3>');
    expect(list).toContain('심연의 봉쇄선');
  });
  it('특수작전의 이름표를 쓰지 않는다', () => expect(list).not.toContain('special-op'));
  it('항모 출격과 특수작전보다 먼저 온다', () => expect(src_ui_campaign12_ts).toContain("$('campaign-panel-modern').innerHTML = navalOpList() + modernOpList();"));
  it('항모 출격 목록은 해전을 모른다', () => expect(modernOpList()).not.toContain('naval'));
  it('막마다 제목·자리·설명·시간이 있다', () => {
    for (const o of NAVAL_OPS) for (const s of [o.no, o.title, o.place, o.about, o.span]) expect(list, o.id).toContain(s);
  });
  it('이름표를 가려낸다', () => {
    expect(NAVAL_OPS.every((o) => isNavalId(o.id))).toBe(true);
    expect(isNavalId('special-op-carrier')).toBe(false);
  });
});

describe('진행: 브리핑 → 전투 → 결과 → 다음 막', () => {
  it('네 막이 차례로 이어지고 마지막에서 끝난다', () => expect(ACTS.map(nextNaval)).toEqual([2, 3, 4, null]));
  it('캠페인은 해전을 브리핑으로 연다', () => expect(src_campaign12_ts).toContain('isNavalId(id) ? this.navy.open(id)'));
  it('막을 떠날 때 함께 걷는다', () => expect(src_campaign12_ts).toMatch(/this\.modern\.leave\(\);\n\s+this\.navy\.leave\(\);/));
  it('끝난 판을 해전 카드로 돌린다', () => expect(src_campaign12_ts).toContain('navy.on ? navy : null'));
  it('아무것도 저장하지 않는다', () => {
    for (const f of FRESH) expect(read(f), f).not.toMatch(/localStorage|saveProgress/);
  });
  it('브리핑과 결과 창은 뒤로가기로 덮인다', () => {
    expect(src_ui_campaign_ts).toContain("'naval-brief', 'naval-result'");
    expect(src_navalops_ts).toContain('if (this.front) game.toTitle();');
  });
  it('이긴 막에만 다음 막 단추가 뜬다', () => expect(read('src/ui/navalop.ts')).toContain("$('naval-next').hidden = !next;"));
  it.each(['naval-brief', 'naval-brief-title', 'naval-go', 'naval-back', 'naval-result', 'naval-result-title', 'naval-retry', 'naval-next', 'naval-quit'])('창의 %s가 하나씩 있다', (id) => expect(testids(id)).toBe(1));
  it.each(ACTS)('%i막의 기록이 결과 카드에 모두 읽힌다', (act) => {
    const html = navalStats(act, make(act).record());
    expect(html).toContain('소요 시간');
    expect(html).not.toMatch(/undefined|NaN/);
  });
});

describe('계기판', () => {
  it.each(['navalop-hud', 'naval-radar', 'naval-hull', 'naval-weapon-card', 'naval-sonar', 'naval-depth', 'naval-contact-card', 'naval-countdown', 'naval-objective-card', 'navalop-radio', 'navalop-alert', 'navalop-reticle', 'navalop-lead', 'navalop-fall'])('%s가 하나 있다', (id) => expect(testids(id)).toBe(1));
  it('서막의 함포 화면은 그대로다', () => {
    expect(testids('naval-hud')).toBe(1);
    expect(testids('naval-impact-timer')).toBe(1);
  });
  it.each(ACTS)('%i막의 판이 칸의 수를 넘지 않는다', (act) => {
    const p = panelOf(make(act));
    expect(p.meters.length).toBeGreaterThanOrEqual(2);
    expect(p.meters.length).toBeLessThanOrEqual(3);
    expect(p.arms.length).toBeLessThanOrEqual(5);
    expect(p.scope.dots.length).toBeLessThanOrEqual(16);
    expect(p.marks.length).toBeLessThanOrEqual(9);
    expect(p.phase && p.goal).toBeTruthy();
  });
  it('물 위에서는 레이더, 물속에서는 소나', () => {
    expect(ACTS.map((a) => panelOf(make(a)).scope.kind)).toEqual(['radar', 'sonar', 'sonar', 'sonar']);
    const g = new Last(mulberry32(3));
    g.jump('intercept');
    expect(panelOf(g).scope.kind).toBe('radar');
  });
  it('깊이 칸은 잠수함에만 있다', () => expect(ACTS.map((a) => !!panelOf(make(a)).depth)).toEqual([false, false, true, true]));
  it('초읽기는 4막에만 있다', () => {
    expect(ACTS.map((a) => !!panelOf(make(a)).count)).toEqual([false, false, false, true]);
    const g = new Last(mulberry32(3));
    expect(panelOf(g).count!.value).toMatch(/^01:(30|29)$/);
  });
  it('미사일이 오면 방위와 남은 시간을 알린다', () => {
    const g = new Strait(mulberry32(5));
    g.jump('frigates');
    for (let t = 0; t < 40 && !panelOf(g).threat; t += 0.1) g.step(0.1);
    expect(panelOf(g).threat!.text).toMatch(/적 미사일 \d{3}°/);
  });
  it('락온이 차면 대함 칸이 준비로 바뀐다', () => {
    const g = new Strait(mulberry32(5));
    g.jump('boats');
    const arm = () => panelOf(g).arms.find((a) => a.name === '대함')!.state;
    expect(arm()).toBe('wait');
    g.ready();
    expect(arm()).toBe('ready');
  });
  it('방위만 아는 접촉은 거리 없이 선으로 뜬다', () => {
    const g = new Escort(mulberry32(5));
    for (let t = 0; t < 40; t += 0.1) {
      g.step(0.1);
      const d = panelOf(g).scope.dots.find((x) => x.kind === 'sub');
      if (d) return expect(d.k).toBeNull();
    }
    expect.unreachable();
  });
  it('국면마다 이름이 있다', () => {
    for (const p of ['sweep', 'boats', 'frigates', 'flag', 'listen', 'hunter', 'pack', 'depart', 'picket', 'harbor', 'identify', 'count', 'breach', 'intercept', 'reentry']) expect(PHASE_NAME[p], p).toBeTruthy();
  });
  it('발사관 이름표는 하나만 붙어 겹치지 않는다', () => expect(panelOf(new Last(mulberry32(1))).marks.filter((m) => m.kind === 'main')).toHaveLength(1));
});

describe('조작: 단추와 안내', () => {
  const BUTTONS: readonly (readonly [id: string, label: string, key: string | null, subs: readonly string[]])[] = [
    ['gun', '주포', null, ['1']], ['missile', '대함', 'MG_KEY', ['1']], ['ciws', 'CIWS', "'KeyR'", ['1']], ['chaff', '채프', "'KeyF'", ['1']],
    ['passive', '수동소나', "'KeyQ'", ['2']], ['active', '능동소나', "'KeyR'", ['2']], ['helo', '헬기', "'KeyT'", ['2']],
    ['torpedo', '어뢰', 'MG_KEY', ['2', '3', '4']], ['decoy', '기만', "'KeyF'", ['2', '3', '4']],
    ['dive', '잠항', "'KeyC'", ['3']], ['rise', '부상', "'Space'", ['3']], ['crash', '긴급잠항', "'KeyV'", ['3']], ['intercept', '요격', "'Space'", ['sky']],
  ];
  it.each(BUTTONS)('%s 단추에 「%s」이라고 적힌다', (id, label) => {
    expect(testids(`touch-naval-${id}`)).toBe(1);
    const b = index_html.match(new RegExp(`<button id="t-naval-${id}"[\\s\\S]*?</button>`))![0];
    expect(b).toContain(`<span>${label}</span>`);
    expect(b).toMatch(/aria-label="[가-힣]/);
    expect(b).toContain('naval-key');
  });
  it.each(BUTTONS)('%s 단추가 키와 이어진다', (id, _label, key) => {
    if (key) expect(src_input_ts).toContain(`['t-naval-${id}', ${key}]`);
    else expect(src_input_ts).toContain("'t-naval-gun']");
  });
  it('단추는 44px보다 크다', () => {
    const size = +src_style_css.match(/#touch \.naval-key:not\(\.big\) \{\s+width: (\d+)px/)![1]!;
    expect(size).toBeGreaterThanOrEqual(44);
  });
  it('막마다 제 단추만 남긴다', () => {
    const css = src_style_css.slice(src_style_css.indexOf('해전 네 막 「심연의 봉쇄선」'));
    expect(css).toContain('body:not([data-sub="naval-op-1"]) :is(#t-naval-gun');
    expect(css).toContain('body:not([data-sub="naval-op-2"]) :is(#t-naval-passive');
    expect(css).toContain('body:not([data-sub="naval-op-3"]) :is(#t-naval-dive');
    expect(css).toContain('body:not([data-sub="naval-op-sky"]) #t-naval-intercept');
    expect(css).toContain('body:not([data-view="navalop"]) :is(.naval-key');
  });
  const IDS = ['naval-op-1', 'naval-op-2', 'naval-op-3', 'naval-op-4', 'naval-op-sky'] as const satisfies readonly GuideId[];
  it.each(IDS)('%s의 키 안내와 팁이 있다', (id) => {
    expect(GUIDES[id].length).toBeLessThanOrEqual(130);
    expect(GUIDES[id].split(' · ').length).toBeGreaterThanOrEqual(3);
    expect(GUIDES[id]).toContain('Esc 일시정지');
    expect(TIPS[id]).toBeTruthy();
    expect(guideOf({ sky: 'navalop', view: 'navalop', sub: id })).toBe(id);
  });
  it('휴대폰 팁에는 키 이름이 없다', () => {
    for (const id of IDS) expect(JSON.stringify(TIPS[id]!.touch), id).not.toMatch(/\[(E|F|R|T|V|Space)\]/);
  });
  it('일시정지 화면에 네 막의 도움말이 따로 있다', () => {
    for (const a of ACTS) {
      expect(index_html).toContain(`<ul class="keys navalop n${a}">`);
      expect(index_html).toContain(`<p class="touch-help navalop n${a}">`);
    }
  });
  it('서막 함포의 안내는 그대로다', () => expect(guideOf({ view: 'naval' })).toBe('naval'));
});

describe('훅과 상태', () => {
  it.each(['navalStart', 'navalState', 'navalReady', 'navalContact', 'navalSetHp', 'navalAdvance', 'navalTrigger', 'navalActComplete', 'navalRetry', 'navalNext'])('debug.%s가 있다', (name) => expect(src_game_ts).toMatch(new RegExp(`\\n    ${name}: \\(`)));
  it('navalFire는 이름이면 해전 네 막, 숫자면 서막의 함포다', () => {
    expect(src_game_ts).toContain("typeof x === 'string' ? !!this.six.navy.live?.shoot(x) : this.tide.fire(");
    expect(src_game_ts).toContain('navalFire: (x?: number | string, z?: number): boolean');
  });
  it('getState에 naval이 붙고 modern은 그대로다', () => {
    expect(src_game_ts).toContain('\n      naval: this.six.navy.state(),');
    expect(src_game_ts).toContain('\n      modern: this.six.modern.state(),');
  });
  it('보병 전장과 드론 호출을 멈춘다', () => {
    expect(src_game_ts).toContain('modern.on || navy.on');
    expect(src_game_ts).toContain('!this.six.navy.on) this.sim.startUplink()');
  });
  it('state는 막·국면·체력을 준다', () => expect(src_navalops_ts).toMatch(/active: this\.on, act, phase: null as string \| null, hp:/));
});

describe('소리', () => {
  const NAMES = ['deckGun', 'shellFall', 'vls', 'ciws', 'chaff', 'sonarPing', 'contact', 'depths', 'propeller', 'torpedo', 'chargeDrop', 'deepBlast', 'ballast', 'creak', 'diveAlarm', 'ascent', 'spear', 'countTick'];
  it.each(NAMES)('%s가 한 번만 정의된다', (name) => expect(src_audio_ts.match(new RegExp(`\\n  ${name}\\(`, 'g'))).toHaveLength(1));
  it('네 막이 부르는 소리가 모두 있다', () => {
    for (const s of [...FRONTS, read('src/missions/navalop.ts')]) for (const [, name] of s.matchAll(/sound\.(\w+)\(/g)) expect(src_audio_ts, name).toMatch(new RegExp(`\\n  ${name}\\(`));
  });
  it('새 소리는 모두 막에서 쓰인다', () => {
    const all = [...FRONTS, read('src/missions/navalop.ts')].join('');
    for (const n of NAMES) expect(all, n).toContain(`sound.${n}(`);
  });
});

describe('바다와 물속', () => {
  it('깊을수록 어둡다', () => {
    const lum = (d: number): number => abyssAt(d).haze.reduce((a, b) => a + b, 0);
    for (let d = 0; d < 260; d += 20) expect(lum(d + 20)).toBeLessThan(lum(d));
    expect(abyssAt(999).haze).toEqual(abyssAt(260).haze);
  });
  it('바다의 안개는 옅고 물속의 안개는 짙다', () => {
    expect(SEA_DAWN.fog).toBeLessThan(0.001);
    expect(SEA_NOON.fog).toBeLessThan(0.001);
    expect(ABYSS.fog).toBeGreaterThan(SEA_NOON.fog * 5);
  });
  it('4막은 물속에서 하늘로 옷을 갈아입는다', () => {
    expect(FRONTS[3]).toContain("this.stage(SEA_DAWN, 'naval-op-sky');");
    expect(FRONTS[3]).toContain('this.view?.show(false);');
  });
  it('앞 전장의 연기를 지우고 시작한다', () => {
    expect(read('src/missions/navalop.ts')).toContain('game.fx.clear();');
    expect(read('src/view/fx.ts')).toContain('\n  clear(): void');
  });
  it('화면의 난수는 제 씨앗을 쓴다', () => {
    for (const f of FRESH.filter((x) => x.includes('/view/'))) expect(read(f), f).not.toContain('Math.random');
  });
  it('반복되는 것은 한 번에 그린다', () => {
    for (const f of ['src/view/missions/navalsea.ts', 'src/view/missions/navaldeep.ts']) expect(read(f), f).toMatch(/InstancedMesh|inst\(/);
  });
});

describe('세계관과 비용', () => {
  // 실제 무기·함급의 이름. 금지어는 거꾸로 적어 이 파일이 스스로 걸리지 않게 한다.
  const REAL = ['스지이', '나어스', '크호마토', '푼하', '스런팰', '퍼키골', '트든이라트', '로킬', '푼이타', '오이하오', '이부노소', 'DOCA', 'CORSA', 'MSSE', '84-kM', '06-HM'].map((w) => [...w].reverse().join(''));
  it.each(FRESH)('%s에 실존 이름과 바깥 요청이 없다', (f) => {
    const s = read(f);
    for (const w of REAL) expect(s, w).not.toContain(w);
    expect(s).not.toMatch(/https?:\/\/|fetch\(|TextureLoader|new Audio\(/);
  });
  it('규칙은 화면을 모른다', () => {
    for (const f of readdirSync(new URL('../src/core/', import.meta.url)).filter((x: string) => /^naval(\d|op|hud)/.test(x))) expect(read(`src/core/${f}`), f).not.toMatch(/from 'three'|\.\.\/(view|ui|missions)\/|document\.|window\./);
  });
  it('무전의 목소리에 이름이 있다', () => expect(Object.values(NAVAL_VOICES).every((v) => v.length > 1)).toBe(true));
  it('SLBM은 우리말로 풀어 적는다', () => expect(NAVAL_OPS[3]!.brief.join(' ') + NAVAL_OPS[3]!.about).toContain('잠수함발사탄도미사일'));
});

describe('놓친 탄두', () => {
  it('떨어지는 동안에는 표적도 요격 창도 없다', () => {
    const g = new Last(mulberry32(3));
    g.jump('intercept');
    for (let t = 0; t < 40 && !g.risers.some((r) => r.state === 'boost'); t += 0.1) g.step(0.1);
    expect(panelOf(g).count!.note).toBe('요격 창');
    g.jump('reentry');
    const p = panelOf(g);
    expect(g.prey).toBeNull();
    expect(p.count).toBeNull();
    expect(p.marks).toEqual([]);
    expect(p.contact!.name).toBe('탄두');
    expect(g.intercept()).toBe(false);
  });
});

describe('README', () => {
  const readme = read('README.md');
  const part = readme.slice(readme.indexOf('## v0.19.0에서 바뀐 것'));
  it('이번 판의 절이 지난 판 뒤에 붙는다', () => expect(readme.indexOf('## v0.19.0에서 바뀐 것')).toBeGreaterThan(readme.indexOf('## v0.18.0에서 바뀐 것')));
  it('적어 둔 훅과 이름표가 실제로 있다', () => {
    for (const [, name] of part.matchAll(/`(naval[A-Z]\w+|halo[A-Z]\w+|landing[A-Z]\w+|mountainDrive|bomberGunners|atkDroneShot|atkGuard)\(/g)) expect(src_game_ts, name).toMatch(new RegExp(`\\n    ${name}: \\(`));
    for (const id of ['naval-op-1', 'navalop-hud', 'naval-countdown', 'halo-altimeter', 'landing-hull', 'way-chip']) expect(part).toContain(id);
  });
});
