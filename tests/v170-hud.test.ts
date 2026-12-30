import { describe, expect, it } from 'vitest';
import { idleMountain } from '../src/missions/mountain';
import { modernOpList } from '../src/ui/modernop';
import { statRows } from '../src/ui/special';
// @ts-expect-error node의 형식 정의는 이 저장소에 없다. 파일을 읽는 데만 쓴다.
import { readdirSync, readFileSync } from 'node:fs';
// @ts-expect-error node의 형식 정의는 이 저장소에 없다. 원본 문자열과 견주는 데만 쓴다.
import { createHash } from 'node:crypto';

const read = (p: string): string => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8') as string;
const html = read('index.html');
const css = read('src/style.css');
const game = read('src/game.ts');
const special = read('src/special.ts');
const NEW = ['src/core/blackout.ts', 'src/core/loops.ts', 'src/core/mountain.ts', 'src/core/mountmap.ts', 'src/core/shield.ts', 'src/core/swarmauto.ts', 'src/missions/infil.ts', 'src/missions/mountain.ts', 'src/ui/opshud.ts', 'src/view/missions/mountain.ts'];

describe('산악 HUD의 틀', () => {
  it.each(['mountain-hud', 'mountain-phase', 'mountain-objective', 'mountain-alt', 'mountain-lz', 'mountain-exfil', 'mountain-radio', 'mountain-result'])('%s가 하나씩 있다', (id) => {
    expect(html.split(`data-testid="${id}"`)).toHaveLength(2);
  });
  it.each(['left', 'right', 'brake', 'board'])('touch-mountain-%s는 이름을 읽어 주는 진짜 단추다', (k) => {
    const tag = new RegExp(`<button id="t-mountain-${k}"[^>]*data-testid="touch-mountain-${k}"[^>]*aria-label="[^"]+"`);
    expect(html).toMatch(tag);
    expect(html.match(tag)![0]).toContain('type="button"');
  });
  it('산악 칸은 특수작전 HUD 안에 있어 기존 자리를 함께 쓴다', () => {
    const from = html.indexOf('id="special-hud"');
    expect(html.indexOf('id="mountain-hud"')).toBeGreaterThan(from);
    expect(html.indexOf('id="mountain-hud"')).toBeLessThan(html.indexOf('id="capture"'));
  });
  it('기존 특수작전 이름표는 그대로다', () => {
    for (const id of ['special-hud', 'special-result', 'special-retry', 'special-quit', 'special-next', 'special-objective', 'special-gauge', 't-special-fire', 't-special-a']) expect(html, id).toMatch(new RegExp(`(data-testid|id)="${id}"`));
  });
  it('일시정지 화면이 산악 조작을 알려 준다', () => {
    expect(html).toMatch(/keys special mountain[\s\S]*?낙하산 활공[\s\S]*?줄 당겨 감속[\s\S]*?헬기 탑승/);
    expect(css).toContain('body:not([data-mountain][data-view="special"]) .special.mountain');
  });
});

describe('새 단추와 칸', () => {
  it.each(['strike-counter', 'strike-guide', 'touch-strike-fire', 'touch-swarm-fire', 'defense-radar', 'defense-impact', 'defense-shield', 'defense-shield-ammo', 'defense-shield-auto', 'defense-shield-hint', 'touch-defense-shield', 'touch-defense-auto', 'bomber-friendly-warn', 'bomber-friendly-hp', 'ct-blackout', 'ct-nvg', 'ct-nvg-overlay', 'touch-nvg'])('%s가 하나씩 있다', (id) => {
    expect(html.split(`data-testid="${id}"`)).toHaveLength(2);
  });
  it('터치 단추는 44px보다 크다', () => {
    const size = /#touch \.op-key \{\s*width: (\d+)px;\s*height: (\d+)px;/.exec(css)!;
    expect(Math.min(+size[1]!, +size[2]!)).toBeGreaterThanOrEqual(44);
  });
  it('저마다 제 작전에서만 보인다', () => {
    for (const rule of ['body:not([data-sub="defense"]) :is(#t-defense-shield', 'body:not([data-sub="strike-3"]) #t-swarm-fire', 'body:not([data-ct]) #t-nvg', 'body:not([data-mountain="drop"]) :is(#t-mountain-left', 'body:not([data-mountain="board"]) #t-mountain-board']) expect(css).toContain(rule);
  });
  it('탑승 단추가 서면 발사 단추가 자리를 비킨다', () => {
    expect(css).toMatch(/\[data-mountain="board"\] #t-fire \{\s*display: none/);
  });
  it('중괄호가 맞는다', () => {
    expect(css.split('{').length).toBe(css.split('}').length);
  });
});

describe('getState와 debug 훅', () => {
  it('산악 상태의 모양은 작전 밖에서도 같다', () => {
    expect(idleMountain()).toEqual({
      active: false, op: null, phase: 'idle', alt: 0, descent: 0, landed: false, lz: { x: 0, z: 0, dist: 0, ready: false },
      helo: { dist: 0, state: 'none', aboard: false }, objective: '', radio: { speaker: '', line: '', log: [] }, result: { won: false }, sec: 0,
    });
  });
  it.each(['mountain: this.six.ops.mountain()', 'ct: this.six.ops.ct.ctState()', 'strike: this.six.ops.strike.state()', 'defense: this.six.ops.defense.state()'])('%s가 상태에 실린다', (line) => {
    expect(game).toContain(line);
  });
  it.each(['mountainStart', 'mountainPhase', 'mountainLand', 'mountainSetPos', 'mountainComplete', 'mountainExfil', 'mountainRetry', 'strikeFire', 'strikeAim', 'strikeSetTarget', 'defenseShield', 'defenseShieldAuto', 'ctBlackout', 'ctNvg', 'bomberFriendlyHit', 'bomberFriendlyKill', 'hudReport'])('debug.%s가 있다', (name) => {
    expect(game).toMatch(new RegExp(`\\n    ${name}(?::|\\()|\\n    ${name},`));
  });
  it('두 카드는 산악 작전을 연다', () => {
    const infil = read('src/missions/infil.ts');
    expect(infil).toContain('class StealthFront extends MountainFront<MountainStealth>');
    expect(infil).toContain('class TelFront extends MountainFront<MountainTel>');
    expect(special).toMatch(/new StealthFront[\s\S]*new TelFront|StealthFront\(/);
  });
});

describe('결과 카드와 목록', () => {
  it('착지 오차가 표에 실린다', () => {
    expect(statRows({ sec: 200, landing: 3.4 })).toContain('<dt>착지 오차</dt><dd>3.4m</dd>');
  });
  it('현대전 아크는 아홉 단추 그대로다', () => {
    const list = modernOpList();
    expect(list.match(/<button/g)).toHaveLength(9);
    for (const id of ['special-op-stealth', 'special-op-tel', 'special-op-airstrike-3']) expect(list).toContain(id);
    // v0.16.0의 문자열 그대로다
    expect(createHash('sha256').update(list).digest('hex')).toBe('b17ab6f1a5f4323b14a457eb67361f0b54c9e4d6857254f133f096f06c3a6894');
  });
});

describe('0원 원칙', () => {
  it.each(NEW)('%s는 외부 주소와 파일을 부르지 않는다', (f) => {
    expect(read(f)).not.toMatch(/https?:\/\/|TextureLoader|GLTFLoader|new Audio\(|fetch\(|XMLHttpRequest/);
  });
  it('규칙은 three도 화면도 모른다', () => {
    for (const f of NEW.filter((n) => n.startsWith('src/core/'))) expect(read(f), f).not.toMatch(/from 'three'|\.\.\/(?:view|ui)\/|document\.|window\./);
  });
  it('실존 무기와 방공체계의 이름은 어디에도 없다', () => {
    // 이 파일이 걸리지 않도록 글자를 떼어 적는다
    const banned = [['샤', '헤드'], ['아이언', '돔']].map((w) => w.join(''));
    const files = (readdirSync(new URL('../', import.meta.url), { recursive: true }) as string[]).filter((f) => /^(src|tests)[\\/].*\.(ts|css)$|^(README\.md|index\.html)$/.test(f));
    expect(files.length).toBeGreaterThan(150);
    for (const f of files) for (const w of banned) expect(read(f).includes(w), `${f}: ${w}`).toBe(false);
  }, 20_000);
  it('산악 화면은 새 그림자 조명을 더하지 않는다', () => {
    expect(read('src/view/missions/mountain.ts')).not.toMatch(/new THREE\.(?:Point|Spot|Directional)Light/);
  });
});
