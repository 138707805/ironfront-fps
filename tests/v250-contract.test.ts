// @ts-expect-error 이 저장소에는 node 형 정의가 없다
import { createHash } from 'node:crypto';
// @ts-expect-error 이 저장소에는 node 형 정의가 없다
import { readdirSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { GUN_IDS, GUNS, NADE, NADE_BLAST } from '../src/mp/loadout';
import { MAP_IDS, MAPS } from '../src/mp/maps2';
import { VERSION } from '../src/mp/roomcore';
import { APP_VERSION } from '../src/version';

const read = (p: string): string => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8') as string;
const walk = (dir: string): string[] =>
  (readdirSync(new URL(`../${dir}`, import.meta.url), { withFileTypes: true }) as { name: string; isDirectory(): boolean }[]).flatMap((e) => (e.isDirectory() ? walk(`${dir}/${e.name}`) : [`${dir}/${e.name}`]));
const sha = (...parts: string[]): string => parts.reduce((h, p) => h.update(p), createHash('sha256')).digest('hex') as string;
const [html, css, game, session, readme] = ['index.html', 'src/mp/lobby.css', 'src/mp/game.ts', 'src/mp/session.ts', 'README.md'].map(read) as [string, string, string, string, string];
const HEAD = 'v0.25.0에서 바뀐 것\n------------------\n';
const section = readme.slice(readme.indexOf(HEAD));
const FRESH = ['src/mp/loadout.ts', 'src/mp/maps2.ts', 'src/mp/motion.ts', 'src/mp/referee.ts', 'src/mp/soldier.ts', 'src/view/mp/guns.ts', 'src/view/mp/stage.ts'];
const TOUCHED = ['src/mp/client.ts', 'src/mp/game.ts', 'src/mp/interp.ts', 'src/mp/lobby.css', 'src/mp/lobby.ts', 'src/mp/protocol.ts', 'src/mp/roomcore.ts', 'src/mp/session.ts', 'src/version.ts', 'src/view/figures.ts', 'src/view/mp/arena.ts', 'src/view/viewmodel.ts'];
const TESTS = walk('tests').filter((f) => f.includes('/v250-'));
const tag = (id: string): string => html.match(new RegExp(`<\\w+ id="${id}"[^>]*>`))?.[0] ?? '';
const block = (id: string, end: string): string => html.slice(html.indexOf(`id="${id}"`)).split(end)[0]!;
/** 이 이름표가 끼는 모든 규칙의 본문 */
const rules = (sel: RegExp): string[] => [...css.matchAll(/([^{}]*)\{([^{}]*)\}/g)].filter((m) => sel.test(m[1]!)).map((m) => m[2]!);

const PICKS = ['mp-map-yard', 'mp-map-cross', ...GUN_IDS.map((g) => `mp-gun-${g}`)];
const TOUCH = [['mp-ads', '조준'], ['mp-jump', '점프'], ['mp-crouch', '앉기'], ['mp-sprint', '질주'], ['mp-reload', '재장전'], ['mp-nade', '수류탄'], ['mp-swap', '무기']] as const;
const HUD = ['mp-ammo', 'mp-streak', 'mp-key-more'];
const AIM = ['mp-scope', 'mp-sight', 'mp-killmark'];
const IDS = ['mp-setup', 'mp-map-note', ...PICKS, ...TOUCH.map(([id]) => id), ...HUD, ...AIM, 'mp-gun-name', 'mp-mag', 'mp-left', 'mp-nades'];

describe('화면', () => {
  it.each(IDS)('%s 이름표는 하나고 안내문에 적혀 있다', (id) => {
    expect(html.split(`data-testid="${id}"`)).toHaveLength(2);
    expect(section).toContain(`\`${id}\``);
  });
  it('id가 겹치지 않는다', () => {
    const ids = [...html.matchAll(/ id="(mp-[^"]+)"/g)].map((m) => m[1]);
    expect(new Set(ids).size).toBe(ids.length);
  });
  it.each(TOUCH)('터치 단추 %s는 #mp-touch 안에 있고 이름은 「%s」다', (id, name) => {
    expect(block('mp-touch', '<div id="mp-hud"')).toContain(`<button id="${id}"`);
    expect(tag(id)).toContain(`aria-label="${name}"`);
    expect(tag(id)).toContain('type="button"');
  });
  it.each(['mp-crouch', 'mp-sprint', ...PICKS])('켜고 끄는 %s는 눌림을 알린다', (id) => expect(tag(id)).toMatch(/aria-pressed="(true|false)"/));
  it.each(HUD)('%s는 겹침 검사가 보는 칸이다', (id) => {
    expect(block('mp-hud', '</dialog>')).toContain(`id="${id}"`);
    expect(tag(id)).toMatch(/class="part[ "]/);
  });
  it.each(AIM)('조준 표시 %s는 읽지 않고 손가락을 막지 않는다', (id) => {
    expect(tag(id)).toContain('aria-hidden="true"');
    expect(rules(new RegExp(`#${id}(?![-\\w])`)).some((b) => b.includes('pointer-events: none'))).toBe(true);
  });
  it('고르는 칸은 방에 들어가기 전에는 숨어 있다', () => expect(tag('mp-setup')).toMatch(/ hidden>$/));
  it('터치 단추는 어느 크기에서도 56px 이상이다', () => {
    const sizes = rules(/\.mp-act(?![^,{]* svg)|#mp-(ads|jump|crouch|sprint|reload|nade|swap)(?![-\w])(?![^,{]* (svg|span|b))/).flatMap((b) => [...b.matchAll(/(?:^|;|\s)(?:min-)?(?:width|height):\s*(\d+)px/g)].map((m) => +m[1]!));
    expect(sizes.length).toBeGreaterThanOrEqual(4);
    expect(Math.min(...sizes)).toBeGreaterThanOrEqual(56);
  });
  it('맵과 무기 단추는 48px 이상이다', () => {
    const sizes = rules(/\.btn\.mp-pick/).flatMap((b) => [...b.matchAll(/min-height:\s*(\d+)px/g)].map((m) => +m[1]!));
    expect(sizes.length).toBeGreaterThanOrEqual(2);
    expect(Math.min(...sizes)).toBeGreaterThanOrEqual(48);
  });
  it('맵이 없는 방에서는 새 단추와 탄약 칸이 나오지 않는다', () => expect(rules(/#mp-game\[data-map=""\] :is\(\.mp-act, #mp-ammo, #mp-key-more\)/)[0]).toContain('display: none'));
  it('화면에 적힌 맵 크기와 무기 이름이 표와 같다', () => {
    for (const id of MAP_IDS) expect(block(`mp-map-${id}`, '</button>')).toContain(`<b>${MAPS[id].name}</b>`);
    for (const id of GUN_IDS) expect(block(`mp-gun-${id}`, '</button>')).toContain(GUNS[id].name);
  });
});

describe('상태와 훅', () => {
  it.each(['setMap', 'gear', 'ads', 'jump', 'crouch', 'sprint', 'walk', 'reload', 'toss', 'aimAt', 'nades'])('mpDebug.%s가 있고 안내문에 적혀 있다', (k) => {
    expect(session.split(new RegExp(`\\n {4}${k}: \\(`))).toHaveLength(2);
    expect(section).toContain(`\`${k}\``);
  });
  it.each(['map', 'mapName', 'host', 'loadout', 'motion', 'streak'])('상태의 열쇠 %s가 안내문에 적혀 있다', (k) => expect(section).toContain(`\`${k}\``));
  it.each(['gun', 'mag', 'left', 'nades', 'y', 'crouch', 'ads', 'sprint', 'grounded'])('안쪽 열쇠 %s도 적혀 있다', (k) => expect(section).toContain(`\`${k}\``));
  it.each(['map', 'gear', 'strike', 'reload', 'throw', 'fix', 'ammo', 'nade', 'boom'])('새 메시지 %s가 규약에 있고 안내문에 적혀 있다', (t) => {
    expect(read('src/mp/protocol.ts')).toContain(`t: '${t}'`);
    expect(section).toContain(`\`${t}\``);
  });
  it('이동은 있던 물리를 쓰고, 소리는 있던 합성음만 쓴다', () => {
    expect(read('src/mp/motion.ts')).toMatch(/import \{[^}]*stepBody[^}]*\} from '\.\.\/core\/physics'/);
    for (const s of ['sound.gun(', 'sound.casing(', 'sound.reload(', 'sound.dry()', 'sound.swap()', 'sound.explosion(', 'sound.streak(', 'sound.winstreak()']) expect(game, s).toContain(s);
  });
});

describe('건드리지 않은 것', () => {
  const SHA: Record<string, string> = {
    'src/core/assaultcar.ts': '2912011145d6f57968c72527a85cd1879d6bc6fecc52fb66fee4e349bb0fa7b2',
    'src/core/beachhead.ts': '6ef759ed3c4d7ae196cb4c97be650400bd0fbceacd46a16a3cdc780b75ef9f83',
    'src/core/landfall.ts': 'b40326ded7fa94dd376f03c0d777d24a064b956cb52cca276869f73c2c99295e',
    'src/core/shellshock.ts': '5c58fc7d52c31fcb4a4bf045a73a83f59f8b0eb6b202dd85575cec810dd278b2',
    'src/core/trench.ts': '7292d044592d3d0a8a695243bcc0f78ee3831306bab9fd12c369f0b2bb494ad8',
    'src/core/trenchcuas.ts': 'b8b90b30550a504b4308d4f3d13fc805a3f495f74d49dc1cad5e16cf9c5f4759',
    'src/core/trenchmap.ts': '1b1953fa50c7c8acd7d864cca8899bff159c2a9c729443a8e05c7edbb3a90206',
    'src/core/trenchwar.ts': 'd3808e2486229ddeade00b396d48f1eba32c03d2aace34241d0971eaa5ee08a8',
    'src/landfallfront.ts': '53f6673fe6a43c00d8e614211b718ec118300916dab332d74c49534d077c1f41',
    'src/ui/landfall.ts': '0b1d4ce557f760102e76f1412bd7e561f949393f5865c6819477e47da924fe74',
    'src/view/assaultcar.ts': 'f7cec87e72f6a8e2d0333747007cc59687519200719c0c941d6b7020a68445aa',
    'src/missions/trench.ts': '632f30045e364193d3c8d0a0e6c438002eda2234e90cbb7c5dcffd3007b9a5d1',
    'package.json': 'f3c7e70a98ae00fb91002c56bd6f0c493b27ac4c0fa8bbbd724a8fc29c94d9c5',
    'package-lock.json': '6b5c719cc58e5ac9642eaecc2d4e93fa4476d1c18832baeeafa55ae858145330',
    'public/_headers': 'f56a0e64cb9641613f0f339f8fdc080ac5f67c9c82a156533aa7d2758867eb81',
    'worker/wrangler.toml': '92ae6b9d63b2002f75f133598bd2ec94e1e1d8ab31dd91c8ad1b5797e58a50da',
    'worker/src/index.ts': '02197c22c832aea7d4a281a4cdcc054af15502ea98f89e831c5eec33eafc2ced',
    'src/mp/match.ts': '74aa21486e7c6a4051f7ec80ad568171a637413fe067e773ea801f0fe518beb9',
    'src/mp/config.ts': 'b1b69d7b72d565e3256368e9d69e606fc6335401977048f466a8d31390a58d9e',
  };
  it.each(Object.entries(SHA))('%s는 글자 하나 그대로다', (f, want) => expect(sha(read(f))).toBe(want));
  it('normandy의 코드도 그대로다', () => {
    const files = walk('normandy').filter((f) => /\.(ts|html|css)$/.test(f)).sort();
    expect(files).toHaveLength(48);
    expect(sha(...files.flatMap((f) => [`${f}\n`, read(f)]))).toBe('a1f4b5d019c1a6955e9784baafc6d60be35af208b0fd367b8b5ab811d6da8d0d');
  });
  it('서버에 실리는 모듈은 그림과 화면을 끌고 오지 않는다', () => {
    const seen = new Set(['src/mp/roomcore.ts', 'src/mp/protocol.ts']);
    for (const f of seen) {
      const src = read(f);
      expect(src, f).not.toMatch(/document\.|window\.|\blocalStorage\b/);
      for (const [, from] of src.matchAll(/^(?:import|export) (?!type)[^;]*? from '([^']+)'/gm)) {
        expect(from, f).toMatch(/^\./);
        seen.add(new URL(`${from}.ts`, `file:///${f}`).pathname.slice(1));
      }
    }
    expect([...seen]).toEqual(expect.arrayContaining(['src/mp/loadout.ts', 'src/mp/maps2.ts', 'src/mp/referee.ts']));
    expect([...seen].filter((f) => f.startsWith('src/view/') || f.startsWith('src/ui/'))).toEqual([]);
  });
});

describe('판 번호와 안내문', () => {
  it('화면만 0.26.0이고 서버와 꾸러미는 그대로다', () => {
    const pkg = JSON.parse(read('package.json')) as { version: string; dependencies: object };
    expect([APP_VERSION, VERSION, pkg.version, Object.keys(pkg.dependencies)]).toEqual(['0.26.0', '0.21.0', '0.16.0', ['three']]);
  });
  it('새 절은 하나고 맨 끝에 있으며 모양을 지킨다', () => {
    expect(readme.split(HEAD)).toHaveLength(2);
    expect(readme.indexOf('v0.24.0에서 바뀐 것\n---')).toBeLessThan(readme.indexOf(HEAD));
    expect(section.length).toBeGreaterThan(3000);
    expect(section).not.toMatch(/^ {0,3}## /m);
    expect(section.match(/^### /gm)!.length).toBeGreaterThanOrEqual(5);
  });
  it.each(GUN_IDS)('안내문의 %s 줄이 표와 같다', (id) => {
    const g = GUNS[id];
    const row = section.split('\n').find((l) => l.startsWith(`| \`${GUN_IDS.indexOf(id) + 1}\` | ${g.name} |`))!.split('|').map((c) => c.trim());
    expect([row[3], row[4], row[5], row[7], row[9], row[10]]).toEqual([`${g.gapMs / 1000}초`, `${g.mag} / ${g.reserve}`, `${g.reload}초`, `${g.headMult}배`, `${g.swap}초`, g.pace.toFixed(2)]);
    expect(row[6]).toMatch(new RegExp(`^${g.damage} .*\\(${g.minDamage}\\)$`));
    expect(row[8]).toMatch(new RegExp(`^${g.zoom}배`));
  });
  it('안내문의 맵과 수류탄 숫자가 규칙과 같다', () => {
    for (const id of MAP_IDS) expect(section).toContain(`| ${MAPS[id].name} | ${MAPS[id].half * 2}×${MAPS[id].half * 2}m |`);
    expect(NADE.count).toBe(2);
    for (const s of [`${NADE.fuse}초 뒤에 터지고`, `반경 ${NADE_BLAST.radius}m`]) expect(section, s).toContain(s);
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
  it('이번 판의 테스트 파일을 빠짐없이 본다', () => expect(TESTS.length).toBeGreaterThanOrEqual(7));
  it.each([...FRESH, ...TESTS, ...TOUCHED])('%s에 금지어와 실존 이름, 바깥 주소, 씨앗 없는 난수가 없다', (f) => {
    const src = read(f);
    for (const w of BANNED) expect(src.includes(w), w).toBe(false);
    expect(src).not.toMatch(OUTSIDE);
    // 혼자 하는 게임의 1인칭 총에는 예전부터 있던 난수가 있다
    if (f !== 'src/view/viewmodel.ts') expect(src.includes(DICE)).toBe(false);
  });
  it('안내문의 새 절과 멀티플레이 화면에도 없다', () => {
    const page = html.slice(html.indexOf('<dialog id="mp-lobby"')).replace(/ d="[^"]*"/g, '');
    for (const w of BANNED) for (const [name, src] of [['readme', section], ['화면', page]] as const) expect(src.includes(w), `${name} ${w}`).toBe(false);
    expect(section).not.toMatch(OUTSIDE);
  });
  it('새 파일은 그림·소리·글꼴을 부르지 않고, 밖의 꾸러미는 three뿐이다', () => {
    for (const f of FRESH) {
      expect(read(f), f).not.toMatch(/new Audio\(|fetch\(|\.(mp3|ogg|wav|png|jpg|webp|woff2?|glb|gltf|hdr)\b|new Image\(|TextureLoader/);
      for (const [, from] of read(f).matchAll(/ from '([^'.][^']*)'/g)) expect(from, f).toMatch(/^three($|\/)/);
    }
  });
});
