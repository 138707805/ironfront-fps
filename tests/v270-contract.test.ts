// @ts-expect-error 이 저장소에는 node 형 정의가 없다
import { createHash } from 'node:crypto';
// @ts-expect-error 이 저장소에는 node 형 정의가 없다
import { readdirSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { COOP, COOP_IDS, COOP_NAMES, COOPS, countOf, REVIVE } from '../src/mp/coop';
import { MAP_IDS } from '../src/mp/maps2';
import { OP_BONUS, OP_IDS, ROCKET } from '../src/mp/ops';
import { buildSnap, publicPlayer, roomInfo, startRound, VERSION } from '../src/mp/roomcore';
import { BOT, ORDERS } from '../src/mp/squad';
import { TANK } from '../src/mp/tank';
import { APP_VERSION } from '../src/version';
import { duel, msgs, seat, T0 } from './v250-room';
import { replay } from './v260-replay';
import { replayOp } from './v270-replay';

const read = (p: string): string => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8') as string;
const walk = (dir: string): string[] =>
  (readdirSync(new URL(`../${dir}`, import.meta.url), { withFileTypes: true }) as { name: string; isDirectory(): boolean }[]).flatMap((e) => (e.isDirectory() ? walk(`${dir}/${e.name}`) : [`${dir}/${e.name}`]));
const sha = (...parts: string[]): string => parts.reduce((h, p) => h.update(p), createHash('sha256')).digest('hex') as string;
const [html, css, session, protocol, readme] = ['index.html', 'src/mp/lobby.css', 'src/mp/session.ts', 'src/mp/protocol.ts', 'README.md'].map(read) as [string, string, string, string, string];
const HEAD = 'v0.27.0에서 바뀐 것\n------------------\n';
const section = readme.slice(readme.indexOf(HEAD));
const FRESH = ['src/mp/coop.ts', 'src/mp/coopwar.ts', 'src/mp/coopplay.ts', 'src/view/mp/coopstage.ts'];
const TOUCHED = ['src/mp/client.ts', 'src/mp/game.ts', 'src/mp/lobby.css', 'src/mp/lobby.ts', 'src/mp/ops.ts', 'src/mp/protocol.ts', 'src/mp/roomcore.ts', 'src/mp/session.ts', 'src/mp/squad.ts', 'src/mp/war.ts', 'src/mp/warplay.ts', 'src/version.ts', 'src/view/mp/arena.ts', 'src/view/mp/warstage.ts'];
const TESTS = walk('tests').filter((f) => f.includes('/v270-'));
const tag = (id: string): string => html.match(new RegExp(`<\\w+ id="${id}"[^>]*>`))?.[0] ?? '';
const block = (id: string, end: string): string => html.slice(html.indexOf(`id="${id}"`)).split(end)[0]!;
const RULE = [...css.matchAll(/([^{}]*)\{([^{}]*)\}/g)].map((m) => [m[1]!, m[2]!] as const);

const PICKS = COOP_IDS.map((c) => `mp-coop-${c}`);
const HUD = ['mp-coop', 'mp-down-ally', 'mp-key-coop'];
const STATE = ['coop', 'coopName', 'stage', 'stageName', 'stageCount', 'progress', 'revives', 'down', 'allyDown', 'coopStats'];

describe('화면', () => {
  it.each([...PICKS, 'mp-coop-note', 'mp-revive', ...HUD, 'mp-result-stats', 'mp-next'])('%s 이름표는 하나고 안내문에 적혀 있다', (id) => {
    expect(html.split(`data-testid="${id}"`)).toHaveLength(2);
    expect(html.split(` id="${id}"`)).toHaveLength(2);
    expect(section).toContain(`\`${id}\``);
  });
  it('멀티플레이 화면의 id와 이름표가 겹치지 않는다', () => {
    for (const re of [/ id="(mp-[^"]+)"/g, / data-testid="(mp-[^"]+)"/g]) {
      const all = [...html.matchAll(re)].map((m) => m[1]);
      expect(new Set(all).size).toBe(all.length);
    }
  });
  it.each(COOP_IDS)('로비의 %s 단추에는 이름과 크기와 한 줄이 적혀 있다', (c) => {
    const size = COOPS[c].field.half * 2;
    expect(block('mp-setup', 'id="mp-hint"')).toContain(`<button id="mp-coop-${c}" class="btn mp-pick"`);
    expect(tag(`mp-coop-${c}`)).toMatch(/type="button" aria-pressed="false"/);
    expect(block(`mp-coop-${c}`, '</button>')).toContain(`<b>${COOP_NAMES[c]}</b><small>${size}×${size}m · ${COOPS[c].field.name} · `);
  });
  it('고르는 칸은 예전처럼 숨은 채로 시작한다', () => expect(tag('mp-setup')).toMatch(/ hidden>$/));
  it('부활 단추는 #mp-touch 안에 있다', () => {
    expect(block('mp-touch', '<div id="mp-hud"')).toContain('<button id="mp-revive" class="mp-act"');
    for (const a of ['type="button"', 'aria-label="부활"']) expect(tag('mp-revive')).toContain(a);
  });
  it('부활 단추는 크기를 따로 정하지 않고 있던 단추의 56px 이상을 따른다', () => {
    const sizes = (re: RegExp): number[] => RULE.filter(([s]) => re.test(s)).flatMap(([, b]) => [...b.matchAll(/(?:^|;|\s)(?:min-)?(?:width|height):\s*(\d+)px/g)].map((m) => +m[1]!));
    expect(sizes(/#mp-revive(?![-\w])(?![^,{]* (svg|span|b|em|i|u))/)).toEqual([]);
    expect(Math.min(...sizes(/\.mp-act(?![^,{]* svg)/))).toBeGreaterThanOrEqual(56);
  });
  it.each(HUD)('%s는 겹침 검사가 보는 칸이다', (id) => {
    expect(block('mp-hud', '</dialog>')).toContain(`id="${id}"`);
    expect(tag(id)).toContain('class="part"');
  });
  it('결과 창의 새 칸은 숨은 채로 시작하고, 「다음 작전」은 발치의 단추다', () => {
    for (const id of ['mp-result-stats', 'mp-next']) expect(tag(id), id).toMatch(/ hidden[ >]/);
    const foot = block('mp-result', '</dialog>').split('<footer')[1]!;
    expect(foot).toContain('id="mp-next"');
    for (const a of ['class="btn', 'type="button"']) expect(tag('mp-next')).toContain(a);
    for (const id of ['mp-again', 'mp-result-quit']) expect(foot).toContain(`id="${id}"`);
  });
  it('글쇠 안내에 부활과 탑승과 로켓이 적혀 있다', () => {
    const said = block('mp-key-coop', '</div>').split('</p>')[0]!.replace(/<[^>]+>/g, '');
    for (const w of ['부활·전차 탑승', '로켓', '주포', '15초 안에 동료가 살려 줍니다']) expect(said, w).toContain(w);
  });
  const hides = (gate: string): string => RULE.filter(([, b]) => /display:\s*none/.test(b)).flatMap(([s]) => s.split('\n')).filter((s) => s.includes(gate)).join();
  it.each(['#mp-game:not([data-coop])', '#mp-game[data-coop=""]'])('%s이면 새 칸과 단추가 나오지 않는다', (gate) => {
    for (const id of [...HUD, 'mp-revive']) expect(hides(gate), id).toContain(`#${id}`);
  });
  it('협동 방에서는 전술 모드의 목표와 명령이 숨고, 전차와 로켓은 남는다', () => {
    const gone = hides('[data-coop]:not([data-coop=""])');
    for (const id of ['mp-op', 'mp-order', 'mp-squad', 'mp-key-war', ...ORDERS.map((o) => `mp-order-${o}`)]) expect(gone, id).toMatch(new RegExp(`#${id}(?![-\\w])`));
    for (const id of ['mp-tank', 'mp-rocket', 'mp-tank-hud', 'mp-revive', 'mp-coop']) expect(gone, id).not.toMatch(new RegExp(`#${id}(?![-\\w])`));
  });
  it.each(['mp-down-ally', 'mp-revive', 'mp-next', 'mp-result-stats'])('%s는 숨김 표시를 지킨다', (id) => expect(hides(`#${id}[hidden]`)).not.toBe(''));
});

describe('상태와 훅과 메시지', () => {
  it.each(['coop', 'revive', 'next', 'coopStats'])('mpDebug.%s가 하나 있고 안내문에 적혀 있다', (k) => {
    expect(session.split(new RegExp(`\\n {4}${k}: \\(`))).toHaveLength(2);
    expect(section).toContain(`mpDebug.${k}(`);
  });
  it.each(['state', 'setNick', 'teleport', 'lookAt', 'fire', 'hit', 'respawn', 'start', 'again', 'drop', 'pose', 'at', 'stats', 'setMap', 'gear', 'ads', 'jump', 'crouch', 'sprint', 'walk', 'reload', 'toss', 'aimAt', 'nades', 'op', 'order', 'board', 'drive', 'cannon', 'rocket', 'tanks', 'tank', 'bots'])('예전 훅 %s도 그대로 하나다', (k) => expect(session.split(new RegExp(`\\n {4}${k}: \\(`))).toHaveLength(2));
  it.each(STATE)('상태의 열쇠 %s가 안내문에 적혀 있다', (k) => {
    expect(session).toMatch(new RegExp(`\\n {6}${k}: `));
    expect(section).toContain(`\`${k}\``);
  });
  it.each(['coop', 'revive', 'next', 'revived', 'coopstage'])('새 메시지 %s가 규약에 있고 안내문에 적혀 있다', (t) => {
    expect(protocol).toContain(`t: '${t}'`);
    expect(section).toContain(`\`${t}\``);
  });
  it.each(['stage', 'name', 'prog', 'revives', 'revive', 'gone', 'coop'])('규약의 %s는 있을 때만 붙는다', (k) => {
    expect(protocol).toMatch(new RegExp(`\\b${k}\\?: `));
    expect(section).toContain(`\`${k}\``);
  });
});

describe('협동을 고르지 않은 방은 v0.26.0과 같다', () => {
  /** v0.26.0의 코드(7e1f0b6)로 같은 대본을 돌려 얻은 글자 수와 지문 */
  const MAPS = [
    [null, 187471, 'a7febfa791ec181daada03606c16ba7dd3ae76376ebcfa60c23ab3862d18cbe4'],
    ['yard', 355095, '8ffc47cf7ac67c577823d56105b2ad4c9ebc0866266bdb6b679f1ae62247a287'],
    ['cross', 354657, 'cafa312d2a72186056c76ff6c84ec6eb436c23ef2560874d64e87dd2c87f124c'],
  ] as const;
  const MODES = [
    ['beach', 1106353, '02de80a85de3d29538b6373ecf619ba436f1beced9a233879b67a05b73c9a228'],
    ['air', 1117423, 'b8832f89e5b40e0e45ea319a1887c95a7e73b82773dd75c6ec6ae01db81e4f63'],
    ['at', 1116059, 'efabfb23d1f8a17cdb5c38293a29a9caa7c9420d1f7e28b39923d951dfc6511a'],
  ] as const;
  it.each(MAPS)('%s 방의 90초와 그 뒤의 다시 하기까지 한 글자도 다르지 않다', (map, size, want) => {
    const got = replay(map);
    expect([got.length, sha(got)]).toEqual([size, want]);
  });
  it.each(MODES)('전술 모드 %s의 방도 한 글자도 다르지 않다', (op, size, want) => {
    const got = replayOp(op);
    expect([got.length, sha(got)]).toEqual([size, want]);
  });
  it.each([...MAP_IDS, ...OP_IDS])('%s 방에는 협동의 칸이 하나도 생기지 않는다', (id) => {
    const s = seat(4, 'yard');
    s.say(0, id === 'yard' || id === 'cross' ? { t: 'map', map: id } : { t: 'op', op: id }, T0);
    const out = startRound(s.room, T0);
    for (const k of ['coop', 'stage', 'coopRevives']) expect([k in s.room, k in roomInfo(s.room, T0), k in msgs(out, 'phase')[0]!], k).toEqual([false, false, false]);
    for (const k of ['revives', 'wrecks']) expect([k in s.p[0]!, k in publicPlayer(s.p[0]!)], k).toEqual([false, false]);
    for (const k of ['stage', 'name', 'prog', 'revives', 'revive', 'gone']) expect(k in (buildSnap(s.room, T0).obj ?? {}), k).toBe(false);
  });
  it('네 사람의 스냅샷은 여전히 520바이트 아래다', () => expect(JSON.stringify({ ...buildSnap(duel('yard', 4).room, T0), more: undefined }).length).toBeLessThan(520));
  it('협동 모듈을 부르는 자리는 모두 협동 방인지 먼저 본다', () => {
    const core = read('src/mp/roomcore.ts').split('\n').filter((l) => /\b(coopTick|resetCoop|coopSnap|revive)\(/.test(l));
    expect(core.length).toBeGreaterThan(0);
    for (const l of core) expect(l, l).toMatch(/coop\b/);
  });
});

describe('건드리지 않은 것', () => {
  const SHA: Record<string, string> = {
    'src/audio.ts': '35a49bc5ab94950e28c02c4fd60b445bb38892b5df7a61e011c79b89235d2a39',
    'src/main.ts': '5fa199126f410cf4295987953ead34b61e4ce0d9c9aef0857612d674f97c92ba',
    'src/landfallfront.ts': '878c9428f29d8c17868e7034e98d2af9f5978b35434b2badbffff5770f699528',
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
    'src/mp/tank.ts': 'bec948bf1b24be0adc9c02e1571b6365c025945320396f7fede26688dda5ac31',
    'src/view/figures.ts': 'a5b16d9e1f99ffa95dec7e9415edfb8a59f799d7d87649676e9ccf130f45cef7',
    'src/view/viewmodel.ts': '54703b8869d6412409824bba54eadf519454fe2190e1801af2b1e6ab557277d3',
    'src/view/mp/guns.ts': '3ee2b1b18f247de9d06feeaca71fe1c097516465fb84e346c746b7ea1e1fd5ec',
    'src/view/mp/stage.ts': '4736133744d0acca792226706e5a7f5acb8132ece70889fa654928de38332b6c',
    'worker/src/index.ts': '02197c22c832aea7d4a281a4cdcc054af15502ea98f89e831c5eec33eafc2ced',
    'worker/wrangler.toml': '92ae6b9d63b2002f75f133598bd2ec94e1e1d8ab31dd91c8ad1b5797e58a50da',
    'package.json': 'f3c7e70a98ae00fb91002c56bd6f0c493b27ac4c0fa8bbbd724a8fc29c94d9c5',
    'package-lock.json': '6b5c719cc58e5ac9642eaecc2d4e93fa4476d1c18832baeeafa55ae858145330',
    'public/_headers': 'f56a0e64cb9641613f0f339f8fdc080ac5f67c9c82a156533aa7d2758867eb81',
  };
  it.each(Object.entries(SHA))('%s는 글자 하나 그대로다', (f, want) => expect(sha(read(f))).toBe(want));
  it.each([
    ['normandy', 48, 'a1f4b5d019c1a6955e9784baafc6d60be35af208b0fd367b8b5ab811d6da8d0d'],
    ['src/core', 140, '790c47d7921a6d829779b556ab8cdd92ad1ed80a2940b5a1c935231cbf0ef392'],
    ['src/missions', 21, '7abc86b3464e2963994563565c1822f7390b017f70207e0e7d7b2815ff5ca4b1'],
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
    expect([...seen]).toEqual(expect.arrayContaining(['src/mp/coop.ts', 'src/mp/coopwar.ts', 'src/mp/war.ts']));
    expect([...seen].filter((f) => f.startsWith('src/view/') || f.startsWith('src/ui/') || f.endsWith('play.ts'))).toEqual([]);
  });
});

describe('판 번호와 안내문', () => {
  const row = (k: string): string => section.split('\n').find((l) => l.startsWith(`| ${k} |`)) ?? '';
  it('화면만 0.28.1이고 서버와 꾸러미는 그대로다', () => {
    const pkg = JSON.parse(read('package.json')) as { version: string; dependencies: object };
    expect([APP_VERSION, VERSION, pkg.version, Object.keys(pkg.dependencies)]).toEqual(['0.28.1', '0.21.0', '0.16.0', ['three']]);
  });
  it('새 절이 맨 끝에 하나 있고 꼴이 맞다', () => {
    expect(readme.split(HEAD)).toHaveLength(2);
    expect(readme.indexOf('v0.26.0에서 바뀐 것\n---')).toBeLessThan(readme.indexOf(HEAD));
    expect(readme.slice(0, readme.indexOf(HEAD))).toMatch(/[^\n]\n\n$/);
    expect(section.length).toBeGreaterThanOrEqual(4500);
    expect(section).not.toMatch(/^ {0,3}## /m);
    expect(section.match(/^### /gm)!.length).toBeGreaterThanOrEqual(6);
    for (const s of ['**배포하지 않았습니다.**', '### 이번 판의 한계']) expect(section).toContain(s);
  });
  it('예전 안내문은 한 글자도 바뀌지 않았다', () => expect(sha(readme.slice(0, readme.indexOf(HEAD) - 1))).toBe('20f3f5c16ca75a17d7014cbfc7337f72cf47644468d1a724f04fb8bf912c6263'));
  it.each(COOP_IDS)('안내문의 %s 줄이 작전 표와 같다', (id) => {
    const { name, field, tanks, allies, stages } = COOPS[id];
    const size = field.half * 2;
    const foes = tanks.filter((t) => t.team).length;
    expect(section).toContain(`| ${name} | ${size}×${size}m | ${field.name} | 1대 | ${foes ? `${foes - 1}대, 마지막에 지휘 전차 1대` : '없음'} | ${allies.length}명 |`);
    const steps = section.split('\n').find((l) => l.startsWith(`| ${name} | ${stages[0].name}`))!.split(' | ');
    stages.forEach((s, i) => {
      const cell = steps[i + 1]!;
      expect(cell).toContain(s.name);
      if (s.kind === 'hold') expect(cell).toContain(`${s.holdSec}초`);
      if (s.kind === 'wave') expect(cell).toContain(`적 ${s.foes.length}명`);
      if (s.kind === 'tanks') expect(cell).toContain(`${s.hulls.length}대 · 적 ${s.foes.length}명`);
      if (s.kind === 'chief') expect(cell).toContain(`체력 ${s.hulls.length ? COOP.bossHp : COOP.chiefHp} · 호위 ${s.foes.filter((f) => f.no !== 9).length}명`);
    });
  });
  it('안내문의 부활과 시간의 숫자가 표와 같다', () => {
    expect([row('유예'), row('일어난 체력'), row('닿는 거리')]).toEqual([`| 유예 | ${REVIVE.graceMs / 1000}초 |`, `| 일어난 체력 | ${REVIVE.hp} |`, `| 닿는 거리 | ${REVIVE.range}m |`]);
    expect(section).toContain(`제한 시간은 ${COOP.timeSec}초`);
    expect(section).toContain(`거점은 반경 ${COOPS.coast.stages[0].zone.r}m`);
    expect(section).toContain(`높은 점수에 ${OP_BONUS}점을 더한`);
    expect(section).toContain(`MVP는 킬 ${COOP.worth.kill}점, 전차 격파 ${COOP.worth.wreck}점, 부활 ${COOP.worth.revive}점`);
  });
  it('안내문의 전차와 로켓과 병사의 숫자가 표와 같다', () => {
    expect(row('우리 전차')).toContain(`체력 ${TANK.hp}. 아무도 타지 않으면 ${TANK.crewWaitMs / 1000}초 뒤 승무원이 천천히 몰고, 부서지면 ${TANK.respawnMs / 1000}초 뒤`);
    expect(row('적 전차')).toContain(`체력 ${TANK.hp}. 부서지면 다시 오지 않습니다`);
    expect(row('지휘 전차')).toContain(`체력 ${COOP.bossHp}`);
    expect(row('대전차 로켓')).toContain(`${ROCKET.count}발, 전차에 ${ROCKET.tank}`);
    expect(row('수류탄이 전차에 주는 피해')).toContain(`해안과 도심 ${COOPS.coast.stages[0].nade}, 기갑 방어선 ${COOPS.armor.stages[0].nade}`);
    expect(COOPS.town.stages[0].nade).toBe(COOPS.coast.stages[0].nade);
    expect(row('아군 병사와 승무원이 주는 피해')).toContain(`${COOP.aid}배`);
    expect(row('적 병사의 총이 사람에게 주는 피해')).toContain(`${COOP.bite}배`);
    expect(BOT.hp).toBe(100);
  });
  it('수치의 글은 단계마다 다르다', () => expect(COOP_IDS.flatMap((id) => COOPS[id].stages.map((s) => countOf(s, 0)))).toEqual(['점유 0%', '증원 0/6', '지휘관 체력 100%', '점유 0%', '증원 0/8', '점유 0%', '점유 0%', '전차 0/2', '지휘 전차 체력 100%']));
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
  it('이번 판의 테스트 파일을 빠짐없이 본다', () => expect(TESTS.length).toBeGreaterThanOrEqual(8));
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
