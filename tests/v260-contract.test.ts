// @ts-expect-error 이 저장소에는 node 형 정의가 없다
import { createHash } from 'node:crypto';
// @ts-expect-error 이 저장소에는 node 형 정의가 없다
import { readdirSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { GUN_IDS } from '../src/mp/loadout';
import { MAP_IDS } from '../src/mp/maps2';
import { OP_BONUS, OP_IDS, OP_NAMES, OPS, ROCKET, ROCKET_BLAST } from '../src/mp/ops';
import { buildSnap, VERSION } from '../src/mp/roomcore';
import { BOT, ORDER_NAME, ORDERS } from '../src/mp/squad';
import { SHELL_BLAST, TANK } from '../src/mp/tank';
import { APP_VERSION } from '../src/version';
import { duel, T0 } from './v250-room';
import { replay } from './v260-replay';

const read = (p: string): string => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8') as string;
const walk = (dir: string): string[] =>
  (readdirSync(new URL(`../${dir}`, import.meta.url), { withFileTypes: true }) as { name: string; isDirectory(): boolean }[]).flatMap((e) => (e.isDirectory() ? walk(`${dir}/${e.name}`) : [`${dir}/${e.name}`]));
const sha = (...parts: string[]): string => parts.reduce((h, p) => h.update(p), createHash('sha256')).digest('hex') as string;
const [html, css, session, protocol, readme] = ['index.html', 'src/mp/lobby.css', 'src/mp/session.ts', 'src/mp/protocol.ts', 'README.md'].map(read) as [string, string, string, string, string];
const HEAD = 'v0.26.0에서 바뀐 것\n------------------\n';
const section = readme.slice(readme.indexOf(HEAD));
const FRESH = ['src/mp/ops.ts', 'src/mp/squad.ts', 'src/mp/tank.ts', 'src/mp/war.ts', 'src/mp/warplay.ts', 'src/view/mp/warstage.ts'];
const TOUCHED = ['src/mp/client.ts', 'src/mp/game.ts', 'src/mp/lobby.css', 'src/mp/lobby.ts', 'src/mp/protocol.ts', 'src/mp/referee.ts', 'src/mp/roomcore.ts', 'src/mp/session.ts', 'src/version.ts', 'src/view/mp/arena.ts', 'src/view/mp/stage.ts'];
const TESTS = walk('tests').filter((f) => f.includes('/v260-'));
const tag = (id: string): string => html.match(new RegExp(`<\\w+ id="${id}"[^>]*>`))?.[0] ?? '';
const block = (id: string, end: string): string => html.slice(html.indexOf(`id="${id}"`)).split(end)[0]!;
const rules = (sel: RegExp): string[] => [...css.matchAll(/([^{}]*)\{([^{}]*)\}/g)].filter((m) => sel.test(m[1]!)).map((m) => m[2]!);

const PICKS = OP_IDS.map((o) => `mp-op-${o}`);
const TOUCH = [['mp-tank', '탑승'], ['mp-rocket', '로켓'], ['mp-order-assault', '돌격'], ['mp-order-hold', '방어'], ['mp-order-follow', '집결']] as const;
const HUD = ['mp-op', 'mp-tank-hud', 'mp-order', 'mp-squad', 'mp-key-war'];

describe('화면', () => {
  it.each([...PICKS, 'mp-op-note', ...TOUCH.map(([id]) => id), ...HUD])('%s 이름표는 하나고 안내문에 적혀 있다', (id) => {
    expect(html.split(`data-testid="${id}"`)).toHaveLength(2);
    expect(section).toContain(`\`${id}\``);
  });
  it('멀티플레이 화면의 id와 이름표가 겹치지 않는다', () => {
    for (const re of [/ id="(mp-[^"]+)"/g, / data-testid="(mp-[^"]+)"/g]) {
      const all = [...html.matchAll(re)].map((m) => m[1]);
      expect(new Set(all).size).toBe(all.length);
    }
  });
  it.each(TOUCH)('터치 단추 %s는 #mp-touch 안에 있고 이름은 「%s」다', (id, name) => {
    expect(block('mp-touch', '<div id="mp-hud"')).toContain(`<button id="${id}" class="mp-act"`);
    expect(tag(id)).toContain(`aria-label="${name}"`);
    expect(tag(id)).toContain('type="button"');
  });
  it.each(HUD)('%s는 겹침 검사가 보는 칸이다', (id) => {
    expect(block('mp-hud', '</dialog>')).toContain(`id="${id}"`);
    expect(tag(id)).toContain('class="part"');
  });
  it.each(OP_IDS)('로비의 %s 단추에는 이름과 크기가 적혀 있고 눌림을 알린다', (o) => {
    expect(block('mp-setup', 'id="mp-hint"')).toContain(`<button id="mp-op-${o}" class="btn mp-pick"`);
    expect(tag(`mp-op-${o}`)).toMatch(/type="button" aria-pressed="false"/);
    expect(block(`mp-op-${o}`, '</button>')).toMatch(new RegExp(`<b>${OP_NAMES[o]}</b><small>${OPS[o].field.half * 2}×${OPS[o].field.half * 2}m`));
  });
  it('고르는 칸은 예전처럼 숨은 채로 시작한다', () => expect(tag('mp-setup')).toMatch(/ hidden>$/));
  it('전술 모드가 아니면 새 단추와 칸이 나오지 않는다', () => {
    const off = [...css.matchAll(/([^{}]*)\{([^{}]*)\}/g)].filter((m) => m[1]!.includes('#mp-game:not([data-op])') || m[1]!.includes('#mp-game[data-op=""]'));
    const hidden = off.filter((m) => m[2]!.includes('display: none')).map((m) => m[1]!).join();
    for (const id of ['mp-tank', 'mp-rocket', 'mp-op', 'mp-tank-hud', 'mp-order', 'mp-squad', 'mp-key-war']) expect(hidden, id).toContain(`#${id}`);
    for (const o of ORDERS) expect(hidden.includes(`#mp-order-${o}`) || hidden.includes('[id^="mp-order-"]'), o).toBe(true);
  });
  it('새 터치 단추는 크기를 따로 줄이지 않고 있던 단추의 56px 이상을 따른다', () => {
    const sizes = rules(/#mp-(tank|rocket|order-\w+)(?![-\w])(?![^,{]* (svg|span|b|em|i|u))/).flatMap((b) => [...b.matchAll(/(?:^|;|\s)(?:min-)?(?:width|height):\s*(\d+)px/g)].map((m) => +m[1]!));
    expect(sizes).toEqual([]);
    const shared = rules(/\.mp-act(?![^,{]* svg)/).flatMap((b) => [...b.matchAll(/(?:^|;|\s)(?:min-)?(?:width|height):\s*(\d+)px/g)].map((m) => +m[1]!));
    expect(Math.min(...shared)).toBeGreaterThanOrEqual(56);
  });
});

describe('상태와 훅과 메시지', () => {
  it.each(['op', 'order', 'board', 'drive', 'cannon', 'rocket', 'tanks', 'tank', 'bots'])('mpDebug.%s가 하나 있고 안내문에 적혀 있다', (k) => {
    expect(session.split(new RegExp(`\\n {4}${k}: \\(`))).toHaveLength(2);
    expect(section).toContain(`mpDebug.${k}(`);
  });
  it.each(['state', 'setNick', 'teleport', 'lookAt', 'fire', 'hit', 'respawn', 'start', 'again', 'drop', 'pose', 'at', 'stats', 'setMap', 'gear', 'ads', 'jump', 'crouch', 'sprint', 'walk', 'reload', 'toss', 'aimAt', 'nades'])('예전 훅 %s도 그대로 하나다', (k) => expect(session.split(new RegExp(`\\n {4}${k}: \\(`))).toHaveLength(2));
  it.each(['op', 'opName', 'goal', 'order', 'tank', 'nearTank', 'rockets', 'bots'])('상태의 열쇠 %s가 안내문에 적혀 있다', (k) => {
    expect(session).toMatch(new RegExp(`\\n {6}${k}: `));
    expect(section).toContain(`\`${k}\``);
  });
  it.each(['op', 'order', 'board', 'drive', 'cannon', 'rocket', 'shell', 'tankhit', 'tankdown', 'tankrespawn', 'botdown'])('새 메시지 %s가 규약에 있고 안내문에 적혀 있다', (t) => {
    expect(protocol).toContain(`t: '${t}'`);
    expect(section).toContain(`\`${t}\``);
  });
  it.each(['bots', 'tanks', 'obj'])('스냅샷의 새 칸 %s는 있을 때만 붙는다', (k) => {
    expect(protocol).toMatch(new RegExp(`${k}\\?: `));
    expect(section).toContain(`\`${k}\``);
  });
});

describe('전술 모드를 고르지 않은 방은 v0.25.0과 같다', () => {
  /** v0.25.0의 코드(b79fccd)로 같은 대본을 돌려 얻은 글자 수와 지문 */
  const GOLD = [
    [null, 187471, 'a7febfa791ec181daada03606c16ba7dd3ae76376ebcfa60c23ab3862d18cbe4'],
    ['yard', 355095, '8ffc47cf7ac67c577823d56105b2ad4c9ebc0866266bdb6b679f1ae62247a287'],
    ['cross', 354657, 'cafa312d2a72186056c76ff6c84ec6eb436c23ef2560874d64e87dd2c87f124c'],
  ] as const;
  it.each(GOLD)('%s 방의 90초와 그 뒤의 다시 하기까지 한 글자도 다르지 않다', (map, size, want) => {
    const got = replay(map);
    expect(got.length).toBe(size);
    expect(sha(got)).toBe(want);
  });
  it('네 사람의 스냅샷은 여전히 520바이트 아래다', () => {
    const { room } = duel('yard', 4);
    expect(JSON.stringify({ ...buildSnap(room, T0), more: undefined }).length).toBeLessThan(520);
  });
  it.each(MAP_IDS)('%s 방에는 새 칸이 하나도 생기지 않는다', (map) => {
    const { room, p } = duel(map, 4);
    for (const k of ['op', 'tanks', 'bots', 'orders', 'leads', 'hold', 'troops', 'seed', 'ticks', 'tickAt']) expect(k in room, k).toBe(false);
    for (const k of ['rockets', 'rocketAt', 'tank']) expect(k in p[0]!, k).toBe(false);
  });
});

describe('건드리지 않은 것', () => {
  const SHA: Record<string, string> = {
    'src/audio.ts': '680134f256935fe603b2ed716dea364584706504f78a2c8c023e13a67f4cf4c2',
    'src/main.ts': '064d37369f2d7015cdc734d43a6c4524ee91017c06a1e73ba9ac2d1debe3ca3b',
    'src/landfallfront.ts': '0d4d9d00f0a7b4f0673a64b6db33215df76f624c7bc2f52396c3aa65ba85bb77',
    'src/ui/landfall.ts': '0b1d4ce557f760102e76f1412bd7e561f949393f5865c6819477e47da924fe74',
    'src/view/assaultcar.ts': 'f7cec87e72f6a8e2d0333747007cc59687519200719c0c941d6b7020a68445aa',
    'src/landingfront.ts': '6175dcfb5484174947b4fe5867dd445e74c52dd887f3baab7c631a5d281582a8',
    'src/ui/landing.ts': '0442bd6e9c7726fd5e7044218fff6bfd4dc6073e856412939e66b6c3581af603',
    'src/mp/config.ts': 'b1b69d7b72d565e3256368e9d69e606fc6335401977048f466a8d31390a58d9e',
    'src/mp/match.ts': '74aa21486e7c6a4051f7ec80ad568171a637413fe067e773ea801f0fe518beb9',
    'src/mp/maps2.ts': '63c9bc8a830fddadacb73dd76c9d52ea8713e97d69e164aaea6447f2c299bbde',
    'src/mp/loadout.ts': 'a04dd85c1fc96109b36846d6ec3023a77a593ce7b16b006a24f1a1ba46e994a7',
    'src/mp/motion.ts': '59ce7f8b3cd016a73f7c1e23a0b9bb3c74d7c61d10912537a149c9b34beb446a',
    'src/mp/soldier.ts': '46b9f5deb166ad6bdd5d73c826aa6562571cc5e817636c8f2975c10634becd0c',
    'src/mp/interp.ts': '82baf0c4edd7d319807b5b4980cffce94909aed872fe9275ac051b765cf70292',
    'src/view/figures.ts': 'a5b16d9e1f99ffa95dec7e9415edfb8a59f799d7d87649676e9ccf130f45cef7',
    'src/view/viewmodel.ts': '2120419f469ddebf16a3a221f350dd8ddda0db43397505274cc66d8c33267c97',
    'src/view/mp/guns.ts': '3ee2b1b18f247de9d06feeaca71fe1c097516465fb84e346c746b7ea1e1fd5ec',
    'worker/src/index.ts': '54fac4018d2554bb852ecb0872e60fdb41b211d922a26f5d4d028c2c0306b3d4',
    'worker/wrangler.toml': '92ae6b9d63b2002f75f133598bd2ec94e1e1d8ab31dd91c8ad1b5797e58a50da',
    'package.json': 'f3c7e70a98ae00fb91002c56bd6f0c493b27ac4c0fa8bbbd724a8fc29c94d9c5',
    'package-lock.json': '6b5c719cc58e5ac9642eaecc2d4e93fa4476d1c18832baeeafa55ae858145330',
    'public/_headers': 'f56a0e64cb9641613f0f339f8fdc080ac5f67c9c82a156533aa7d2758867eb81',
  };
  it.each(Object.entries(SHA))('%s는 글자 하나 그대로다', (f, want) => expect(sha(read(f))).toBe(want));
  it.each([
    ['normandy', 50, 'efb5a9332035d5e725fe23cfebd3bff3c7d5a367769475a1094824ee1865eedc'],
    ['src/core', 149, '0856358d1a18c7abfe3f5ce056590e5f5fb6572f8f93adc960cb1f1caff01b47'],
    ['src/missions', 21, '10cb44a04aa2760b216bca60e152ef11b1e16eebbd85dce7677cd9cb5341876b'],
  ] as const)('%s의 코드 %d개도 그대로다', (dir, n, want) => {
    const files = walk(dir).filter((f) => /\.(ts|html|css)$/.test(f)).sort();
    expect(files).toHaveLength(n);
    expect(sha(...files.flatMap((f) => [`${f}\n`, read(f)]))).toBe(want);
  });
  it('서버에 실리는 모듈은 그림과 화면을 끌고 오지 않는다', () => {
    const seen = new Set(['src/mp/roomcore.ts', 'src/mp/protocol.ts']);
    for (const f of seen) {
      const src = read(f);
      expect(src, f).not.toMatch(/document\.|window\.|\blocalStorage\b|setTimeout|setInterval|from 'three/);
      for (const [, from] of src.matchAll(/^(?:import|export) (?!type)[^;]*? from '([^']+)'/gm)) seen.add(new URL(`${from}.ts`, `file:///${f}`).pathname.slice(1));
    }
    expect([...seen]).toEqual(expect.arrayContaining(['src/mp/ops.ts', 'src/mp/squad.ts', 'src/mp/tank.ts', 'src/mp/war.ts']));
    expect([...seen].filter((f) => f.startsWith('src/view/') || f.startsWith('src/ui/') || f === 'src/mp/warplay.ts')).toEqual([]);
  });
});

describe('판 번호와 안내문', () => {
  it('화면과 서버는 0.31.0이고 꾸러미는 그대로다', () => {
    const pkg = JSON.parse(read('package.json')) as { version: string; dependencies: object };
    expect([APP_VERSION, VERSION, pkg.version, Object.keys(pkg.dependencies)]).toEqual(['0.31.0', '0.31.0', '0.16.0', ['three']]);
  });
  it('새 절이 맨 끝에 하나 있고 꼴이 맞다', () => {
    expect(readme.split(HEAD)).toHaveLength(2);
    expect(readme.indexOf('v0.25.0에서 바뀐 것\n---')).toBeLessThan(readme.indexOf(HEAD));
    expect(section.length).toBeGreaterThanOrEqual(4500);
    expect(section).not.toMatch(/^ {0,3}## /m);
    expect(section.match(/^### /gm)!.length).toBeGreaterThanOrEqual(6);
    for (const s of ['**배포하지 않았습니다.**', '### 이번 판의 한계']) expect(section).toContain(s);
  });
  it('예전 안내문은 한 글자도 바뀌지 않았다', () => expect(sha(readme.slice(0, readme.indexOf(HEAD)))).toBe('7a9ab16936740dfb3fe9994ff2fa5a4c2b61e5d194776f9f0d0ba9c86ee6e605'));
  it.each(OP_IDS)('안내문의 %s 줄이 규칙과 같다', (o) => {
    const op = OPS[o];
    const row = section.split('\n').find((l) => l.startsWith(`| ${op.name} | ${op.field.half * 2}×${op.field.half * 2}m | ${op.field.name} |`))!;
    expect(row).toContain(`거점을 ${op.holdSec}초 차지`);
    if (op.troops) expect(row).toContain(`낙하 병력 ${op.troops}명`);
    expect(section).toContain(`높은 점수에 ${OP_BONUS}점을 더한`);
  });
  it('안내문의 전차와 로켓과 병사의 숫자가 표와 같다', () => {
    const row = (k: string): string => section.split('\n').find((l) => l.startsWith(`| ${k} |`))!;
    expect(row('체력')).toContain(`| ${TANK.hp} |`);
    expect(row('빠르기')).toContain(`전진 ${TANK.fwd}m/s, 후진 ${TANK.back}m/s`);
    expect(row('선회')).toContain(`차체 ${TANK.turn.toFixed(1)}rad/s, 포탑 ${TANK.turret}rad/s`);
    expect(row('주포')).toContain(`${TANK.gapMs / 1000}초에 한 발, 사거리 ${TANK.range}m`);
    expect(row('바로 맞으면')).toContain(`전차 ${TANK.shell}, 사람과 병사 ${TANK.body}`);
    expect(row('곁에서 터지면')).toContain(`${SHELL_BLAST.radius}m 안에서 ${SHELL_BLAST.damage}부터`);
    expect(row('타는 거리')).toContain(`${TANK.board}m`);
    expect(row('다시 오기')).toContain(`${TANK.respawnMs / 1000}초`);
    expect(row('대전차 로켓')).toBe(`| 대전차 로켓 | ${ROCKET.count}발 | ${ROCKET.gapMs / 1000}초 | ${ROCKET.range}m | ${ROCKET.tank} | ${ROCKET.body} | ${ROCKET_BLAST.radius}m 안에서 ${ROCKET_BLAST.damage}부터 |`);
    expect(row('수류탄')).toContain(`상륙저지와 공수방어 ${OPS.beach.nade}, 탱크저지 ${OPS.at.nade}`);
    expect(OPS.air.nade).toBe(OPS.beach.nade);
    expect(section).toContain(`체력은 ${BOT.hp}이고, ${BOT.sight}m 안에서`);
    expect(section).toContain(`${BOT.gapMs[0] / 1000}~${(BOT.gapMs[1] / 1000).toFixed(1)}초에 한 발씩 ${BOT.dmg[0]}~${BOT.dmg[1]}의 피해`);
    expect(section).toContain(`${BOT.dropY}m 위에서 낙하산으로 1초에 ${BOT.fall[0]}~${BOT.fall[1]}m씩`);
    ORDERS.forEach((o, i) => expect(row(ORDER_NAME[o])).toContain(`| ${ORDER_NAME[o]} | ${i + 1} |`));
  });
  it('무기 다섯 자루는 그대로다', () => expect(GUN_IDS).toEqual(['rifle', 'smg', 'shotgun', 'dmr', 'pistol']));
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
    expect(src.includes(DICE)).toBe(false);
  });
  it('안내문의 새 절과 멀티플레이 화면에도 없다', () => {
    const page = html.slice(html.indexOf('<dialog id="mp-lobby"')).replace(/ d="[^"]*"/g, '');
    for (const w of BANNED) for (const [name, src] of [['readme', section], ['화면', page]] as const) expect(src.includes(w), `${name} ${w}`).toBe(false);
    expect(section).not.toMatch(OUTSIDE);
  });
  it('새 파일은 그림·소리·글꼴을 부르지 않고, 밖의 꾸러미는 three뿐이다', () => {
    for (const f of FRESH) {
      expect(read(f), f).not.toMatch(/new Audio\(|fetch\(|\.(mp3|ogg|wav|png|jpg|webp|woff2?|glb|gltf|hdr)\b|new Image\(|TextureLoader|@import|@font-face|url\(/);
      for (const [, from] of read(f).matchAll(/ from '([^'.][^']*)'/g)) expect(from, f).toMatch(/^three($|\/)/);
    }
  });
});
