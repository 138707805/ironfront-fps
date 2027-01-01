// @ts-expect-error 이 저장소에는 node 형 정의가 없다
import { readdirSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { GUIDES } from '../src/core/guide';
import { HELO } from '../src/core/heloguns';
import { massif, buildMountain, SITE } from '../src/core/mountmap';
import { MOUNT } from '../src/core/mountain';
import { mulberry32, type Vec3 } from '../src/core/math';
import { PHYS } from '../src/core/physics';
import { PLANT } from '../src/core/plantmotion';
import { lookout, Raid, RAID } from '../src/core/raid';
import { makeNav } from '../src/core/sim';
import { OPS } from '../src/core/special';
import { BOMB } from '../src/core/stealth';
import { BODY, C4, LURE, MARK, SCOUT, THERMAL } from '../src/core/tactics';
import { CT_KEYS, RAID_KEYS } from '../src/input';
import { VERSION } from '../src/mp/roomcore';
import { APP_VERSION } from '../src/version';

const read = (p: string): string => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8') as string;
const html = read('index.html');
const css = read('src/style.css');
const game = read('src/game.ts');
const readme = read('README.md');
const HEAD = 'v0.22.0에서 바뀐 것\n------------------\n';
const section = readme.slice(readme.indexOf(HEAD));
const testids = (id: string): number => html.split(`data-testid="${id}"`).length - 1;
const buttonOf = (id: string): string => html.match(new RegExp(`<button[^>]*data-testid="${id}".*?</button>`, 's'))?.[0] ?? '';

/** 이번 판에 새로 만든 파일 */
const MADE = ['src/core/glare.ts', 'src/core/heloguns.ts', 'src/core/plantmotion.ts', 'src/core/raid.ts', 'src/core/tactics.ts', 'src/missions/raid.ts', 'src/view/missions/raid.ts'];
/** 이번 판에 고친 파일 */
const TOUCHED = [
  'src/core/bunkermap.ts', 'src/core/depotmap.ts', 'src/core/guide.ts', 'src/core/guideway.ts', 'src/core/mountain.ts', 'src/core/nav.ts', 'src/core/sim.ts', 'src/core/watch.ts', 'src/game.ts', 'src/input.ts', 'src/missions/ct.ts', 'src/missions/infil.ts',
  'src/missions/mountain.ts', 'src/special.ts', 'src/style.css', 'src/ui/hud.ts', 'src/ui/missions.ts', 'src/ui/opshud.ts', 'src/version.ts', 'src/view/missions/cabin.ts', 'src/view/missions/getaway.ts', 'src/view/missions/mountain.ts', 'src/view/post.ts',
  'src/view/soldiers.ts', 'src/view/viewmodel.ts', 'src/view/world.ts',
];
const TESTS = (readdirSync(new URL('.', import.meta.url)) as string[]).filter((f) => f.startsWith('v220-')).map((f) => `tests/${f}`);

const PANELS = ['raid-tools', 'raid-thermal', 'raid-scout', 'raid-lure', 'raid-c4', 'raid-detour', 'raid-objectives', 'plant-steps', 'thermal-overlay'];
const KEYS = [['touch-thermal', '열상'], ['touch-recon', '드론'], ['touch-lure', '돌'], ['touch-body', '은닉'], ['touch-c4', '45초'], ['touch-detour', '우회'], ['touch-helo-gun', '총'], ['touch-ct-flash', '섬광'], ['touch-ct-smoke', '연막']] as const;

describe('화면의 이름표', () => {
  it.each([...PANELS, ...KEYS.map(([id]) => id)])('%s가 하나 있고 README에 적혀 있다', (id) => {
    expect(testids(id)).toBe(1);
    expect(section).toContain(`\`${id}\``);
  });
  it.each(KEYS)('단추 %s에는 「%s」가 적혀 있고 읽어 줄 이름이 있다', (id, name) => {
    const b = buttonOf(id);
    expect(b).toContain(name);
    expect(b).toMatch(/aria-label="[^"]{2,}"/);
    expect(b).toContain('type="button"');
  });
  it('설치의 네 칸은 자세의 차례다', () => expect(html.match(/data-testid="plant-steps".*?<\/ol>/s)![0].match(/<li[^>]*>(.*?)<\/li>/g)!.map((s) => s.replace(/<[^>]+>/g, ''))).toEqual(['무릎', '거치', '결선', '점등']));
  it('예전 타이틀 단추와 특수작전 여덟 개가 그대로다', () => {
    expect(html).toContain('<a class="play tide" href="normandy/" data-testid="title-normandy"');
    expect(OPS).toHaveLength(8);
  });
});

describe('스타일', () => {
  it('새 단추는 특수전과 대테러에서만 보인다', () => {
    expect(css).toContain('body:not([data-raid]) :is(#t-recon, #t-lure, #t-body, #t-c4, #t-detour)');
    expect(css).toContain('body:not([data-ct]) :is(#t-ct-flash, #t-ct-smoke)');
    expect(css).toContain('body:not([data-mountain="gunner"]) #t-helo-gun');
  });
  it('새 단추는 엄지에 맞는 크기다', () => {
    const base = css.match(/\.op-key \{[^}]*\}/g)!.join('');
    expect(+base.match(/width: (\d+)px/)![1]!).toBeGreaterThanOrEqual(44);
  });
  it('중괄호가 짝이 맞는다', () => expect(css.split('{').length).toBe(css.split('}').length));
});

describe('글쇠', () => {
  it.each([['thermal', 'KeyN'], ['scout', 'KeyV'], ['lure', 'KeyL'], ['body', 'KeyF'], ['c4', 'KeyO'], ['detour', 'KeyZ']] as const)('%s은 %s다', (k, code) => expect(RAID_KEYS[k]).toBe(code));
  it('움직이고 쏘는 글쇠와 겹치지 않는다', () => {
    const base = ['KeyW', 'KeyA', 'KeyS', 'KeyD', 'KeyE', 'KeyC', 'KeyR', 'KeyG', 'Space', 'Escape'];
    for (const k of [...Object.values(RAID_KEYS), ...Object.values(CT_KEYS)]) expect(base).not.toContain(k);
  });
  it.each(['special-op-stealth', 'special-op-tel'] as const)('%s의 안내 줄에 새 도구가 다 있다', (id) => {
    for (const s of ['F 시체 숨기기', 'V 드론', 'L 돌', 'N 열상', 'O 기폭 방식', 'Z 우회']) expect(GUIDES[id]).toContain(s);
  });
  it('헬기와 대테러의 안내 줄', () => {
    expect(GUIDES['helo-gun']).toContain('거치 총/개인화기 E');
    expect(GUIDES.ct).toContain('T 섬광 · Y 연막 · N 투시경');
  });
  it.each(['열상', '정찰 드론', '시체', '우회'])('일시정지의 조작표에 %s이 있다', (w) => expect(html).toContain(w));
});

describe('자동 검증의 훅과 상태', () => {
  const HOOKS = ['ctGlare', 'ctThrow', 'haloEscort', 'heloGun', 'heloFire', 'heloState', 'plantState', 'thermal', 'reconDrone', 'lure', 'c4Mode', 'blowC4', 'raidSites'];
  it.each(HOOKS)('debug.%s가 하나 있고 README에 적혀 있다', (h) => {
    expect(game.match(new RegExp(`^ {4}${h}: \\(`, 'gm'))).toHaveLength(1);
    expect(section).toMatch(new RegExp(`\`${h}\\(`));
  });
  it.each(['stage', 'objectives', 'heloCombat', 'plantMotion', 'thermal', 'drone', 'lure', 'bodies', 'c4', 'detour', 'wave', 'glare', 'throws', 'escort', 'raid'])('상태의 %s가 README에 적혀 있다', (k) => expect(section).toContain(`\`${k}\``));
  it('예전 훅이 남아 있다', () => {
    expect(game.match(/^ {4}[a-zA-Z0-9]+: (\(|async|<|this\.)/gm)!.length).toBeGreaterThanOrEqual(253);
    for (const h of ['specialAdvance', 'specialComplete', 'mountainStart', 'hudReport']) expect(game).toMatch(new RegExp(`^ {4}${h}: `, 'm'));
  });
});

describe('은밀 단독 강하', () => {
  const cabin = read('src/view/missions/cabin.ts');
  const view = read('src/view/missions/mountain.ts');
  it('함께 나는 편대를 그리지 않는다', () => {
    for (const s of ['CONVOY', 'COLUMN']) expect(cabin + view).not.toContain(s);
    expect(view).not.toMatch(/convoys?\b/);
  });
  it('수를 묻는 곳은 하나고 상태에도 실린다', () => {
    expect(read('src/special.ts')).toContain('escort: this.escort');
    expect(game).toContain('haloEscort: (): number => this.six.ops.escort');
  });
  it('맞은 엔진의 불길은 기체에 매달려 흐른다', () => {
    const src = read('src/missions/mountain.ts');
    expect(src).toContain('if (m.phase === \'drop\') this.engineFire(m, dt);');
    expect(src).toContain('sound.burning(');
    expect(cabin).toContain('BLAZE');
  });
  it('다른 작전의 편대는 그대로다', () => expect(read('src/view/planes.ts').length).toBeGreaterThan(1000));
});

describe('한 판의 길이', () => {
  const land = massif();
  const nav = makeNav(buildMountain());
  /** 자리들을 차례로 걷는 데 드는 시간(초) */
  const walk = (...stops: Vec3[]): number => {
    let [sum, a] = [0, stops[0]!];
    for (const to of stops.slice(1)) for (const q of nav.path(nav.nearest(a), nav.nearest(to))) {
      sum += Math.hypot(q.x - a.x, q.z - a.z);
      a = q;
    }
    return sum / PHYS.walk;
  };
  const heli = MOUNT.inbound + MOUNT.hover + MOUNT.settle + MOUNT.lift;
  const fight = RAID.first + RAID.gap;
  it.each([['stealth', ['relay', 'generator'], SITE.depot], ['tel', ['radar', 'relay'], SITE.overlook]] as const)('%s: 꼭 할 일만 해도 두 배, 선택 목표까지 하면 두 배 반을 넘는다', (op, ids, main) => {
    const r = new Raid(op, land, mulberry32(1));
    const at = (id: Parameters<Raid['site']>[0]): Vec3 => r.site(id)!;
    const strike = op === 'stealth' ? BOMB.plant : 0;
    const old = walk(SITE.drop, main, SITE.overlook, SITE.pad) + strike + heli + MOUNT.clearing;
    const must = walk(SITE.drop, lookout(land), ...ids.map(at), main, SITE.overlook, SITE.pad) + MARK.need * MARK.dwell + 2 * RAID.work + strike + fight + heli + HELO.orbit + HELO.exit;
    const full = walk(SITE.drop, lookout(land), at(ids[0]), at('intel'), at(ids[1]), main, SITE.overlook, at('aa1'), at('aa2'), SITE.pad) + MARK.need * MARK.dwell + 5 * RAID.work + strike + fight + heli + HELO.orbit + HELO.exit;
    expect(must / old).toBeGreaterThan(2);
    expect(full / old).toBeGreaterThan(2.5);
  });
});

describe('판 번호와 안내문', () => {
  it('화면만 0.22.0이고 서버와 꾸러미는 그대로다', () => {
    expect([APP_VERSION, VERSION]).toEqual(['0.26.0', '0.21.0']);
    expect(JSON.parse(read('package.json'))).toMatchObject({ version: '0.16.0' });
  });
  it('새 절은 하나고 맨 끝에 있으며 앞 절의 셈을 깨지 않는다', () => {
    expect(readme.split(HEAD)).toHaveLength(2);
    expect(section.length).toBeGreaterThan(3000);
    expect(section).not.toMatch(/^ {0,3}## /m);
    expect(section.match(/^### /gm)!.length).toBeGreaterThanOrEqual(5);
    expect(readme.indexOf('## v0.21.0에서 바뀐 것')).toBeLessThan(readme.indexOf(HEAD));
    expect(readme[readme.indexOf(HEAD) - 2]).toBe('\n');
  });
  it('README의 숫자가 규칙과 같다', () => {
    const said = [
      `${RAID.lose}초를 버티면`, `계곡을 ${HELO.orbit}초 동안`, `${HELO.gun.ammo}발`, `${HELO.arm.mag}발마다`, `내구 ${HELO.hp}`, `${BOMB.plant}초의 설치`, `${PLANT.extra * 100}% 더`, ...C4.delays.map((d) => `${d}초`), `${C4.range}m 안에서만`,
      `${BODY.hide}초를 누르면`, `${BODY.call}초 뒤 동료가`, `전지는 ${THERMAL.battery}초`, `${SCOUT.air}초 동안 앞쪽`, `${LURE.hear}m 안의 순찰`,
    ];
    for (const s of said) expect(section, s).toContain(s);
    expect([MARK.need, SCOUT.flights, LURE.stones]).toEqual([5, 2, 5]);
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
  it('이번 판의 테스트 파일을 빠짐없이 본다', () => expect(TESTS.length).toBeGreaterThanOrEqual(6));
  it.each([...MADE, ...TOUCHED, ...TESTS])('%s에 금지어와 실존 이름, 바깥 주소가 없다', (f) => {
    // 스타일에 예전부터 있던 그림의 이름공간은 불러오는 주소가 아니다
    const src = read(f).replace(/xmlns='[^']*'/g, '');
    for (const w of BANNED) expect(src.includes(w), w).toBe(false);
    expect(src).not.toMatch(OUTSIDE);
  });
  it('안내문의 새 절과 화면에도 없다', () => {
    for (const w of BANNED) for (const [name, src] of [['index', html.replace(/ d="[^"]*"/g, '')], ['readme', section]] as const) expect(src.includes(w), `${name} ${w}`).toBe(false);
    expect(section).not.toMatch(OUTSIDE);
  });
  it.each(MADE)('%s의 난수는 씨앗을 받는다', (f) => expect(read(f)).not.toContain(DICE));
  it('꾸러미와 서버, 멀티플레이는 판 번호를 올리지 않았다', () => {
    expect(Object.keys(JSON.parse(read('package.json')).dependencies)).toEqual(['three']);
    expect(read('src/mp/roomcore.ts')).toContain("VERSION = '0.21.0'");
  });
});
