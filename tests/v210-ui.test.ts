// @ts-expect-error 이 저장소에는 node 형 정의가 없다
import { readdirSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { MP_HTTP, MP_WS } from '../src/mp/config';
import { VERSION } from '../src/mp/roomcore';
import { APP_VERSION } from '../src/version';

const read = (p: string): string => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8') as string;
const walk = (dir: string): string[] =>
  (readdirSync(new URL(`../${dir}`, import.meta.url), { withFileTypes: true }) as { name: string; isDirectory(): boolean }[]).flatMap((e) => (e.name.startsWith('.') ? [] : e.isDirectory() ? walk(`${dir}/${e.name}`) : [`${dir}/${e.name}`]));
const html = read('index.html');
const css = read('src/mp/lobby.css');
const game = read('src/game.ts');
const readme = read('README.md');
const worker = read('worker/src/index.ts');
const toml = read('worker/wrangler.toml');
const HEAD = '## v0.21.0에서 바뀐 것';
const section = readme.slice(readme.indexOf(HEAD));
const CODE = [...walk('src/mp'), ...walk('src/view/mp'), ...walk('worker')];
/** 이번 판에 새로 생긴 파일 */
const FRESH = [...CODE, ...walk('tests').filter((f) => f.includes('/v210-'))];
const testids = (id: string): number => html.split(`data-testid="${id}"`).length - 1;
const tag = (id: string): string => html.match(new RegExp(`<(\\w+) id="${id}"[^>]*>`))?.[0] ?? '';
const buttonOf = (id: string): string => html.match(new RegExp(`<button id="${id}".*?</button>`, 's'))?.[0] ?? '';
const rule = (sel: string): string => css.match(new RegExp(`(?:^|\\n)${sel.replace(/[.#[\]()]/g, '\\$&')} \\{([^}]*)\\}`))?.[1] ?? '';

const IDS = [
  'title-mp', 'mp-lobby', 'mp-close', 'mp-notice', 'mp-entry', 'mp-nick', 'mp-nick-reroll', 'mp-create', 'mp-code-input', 'mp-join', 'mp-room', 'mp-code', 'mp-copy', 'mp-link', 'mp-player-0', 'mp-player-1', 'mp-player-2', 'mp-player-3', 'mp-countdown',
  'mp-hint', 'mp-start', 'mp-leave', 'mp-game', 'mp-view', 'mp-hud', 'mp-team', 'mp-score', 'mp-timer', 'mp-conn', 'mp-ping', 'mp-hp', 'mp-killfeed', 'mp-down', 'mp-reconnect', 'mp-key-guide', 'mp-pause-open', 'mp-touch', 'mp-look', 'mp-stick', 'mp-fire',
  'mp-pause', 'mp-resume', 'mp-pause-quit', 'mp-result', 'mp-result-title', 'mp-result-score', 'mp-result-list', 'mp-again', 'mp-result-quit',
];
describe('화면', () => {
  it.each(IDS)('%s가 하나 있고 README에 적혀 있다', (id) => {
    expect(testids(id)).toBe(1);
    expect(section).toContain(`\`${id}\``);
  });
  it.each([['mp-nick-reroll', '이름 바꾸기'], ['mp-create', '방 만들기'], ['mp-join', '입장'], ['mp-copy', '링크 복사'], ['mp-start', '전투 시작'], ['mp-leave', '나가기'], ['mp-resume', '계속'], ['mp-pause-quit', '나가기'], ['mp-again', '다시 하기'], ['mp-result-quit', '나가기']])('%s에는 「%s」라고 적혀 있다', (id, text) => {
    expect(buttonOf(id).replace(/<[^>]+>/g, '').trim()).toBe(text);
    expect(buttonOf(id)).toMatch(/class="btn[ "]/);
  });
  it.each([['mp-close', '닫기'], ['mp-pause-open', '일시정지'], ['mp-fire', '발사']])('그림 단추 %s의 이름은 「%s」다', (id, name) => expect(buttonOf(id)).toContain(`aria-label="${name}"`));
  it('타이틀 단추의 글이 정한 그대로다', () => {
    const b = buttonOf('mp-open');
    expect(b).toContain('class="play tide"');
    expect(b).toContain('<span>멀티플레이 — 방 코드</span><small>최대 4인 · 2대2 작은 맵 · 0원</small>');
  });
  it('예전 타이틀 단추가 모두 그대로다', () => {
    expect(html).toContain('<a class="play tide" href="normandy/" data-testid="title-normandy"');
    expect(html).toMatch(/노르망디 상륙 — 1944년 6월 6일/);
    for (const id of ['play', 'campaign-open', 'briefing-open']) expect(tag(id), id).not.toBe('');
  });
  it('네 칸이 팀마다 둘씩이다', () => {
    const [blue, red] = ['t0', 't1'].map((t) => html.match(new RegExp(`<div class="${t}">.*?</ul></div>`, 's'))![0]);
    expect([...blue!.matchAll(/ id="(mp-player-\d)"/g)].map((m) => m[1])).toEqual(['mp-player-0', 'mp-player-2']);
    expect([...red!.matchAll(/ id="(mp-player-\d)"/g)].map((m) => m[1])).toEqual(['mp-player-1', 'mp-player-3']);
    expect(blue).toContain('블루가드');
    expect(red).toContain('아이언크라운');
  });
  it('창 넷이 모두 뒤로가기로 한 겹씩 덮인다', () => {
    expect(read('src/ui/campaign.ts')).toContain("'airdef-brief', 'airdef-result', 'mp-lobby', 'mp-game', 'mp-pause', 'mp-result']");
    for (const id of ['mp-lobby', 'mp-game', 'mp-pause', 'mp-result']) expect(tag(id)).toMatch(/^<dialog .*aria-modal="true"/);
  });
  it('전투 화면은 자기 캔버스를 쓴다', () => {
    expect(tag('mp-view')).toMatch(/^<canvas/);
    expect(tag('view')).toMatch(/^<canvas/);
  });
  it('키 안내 한 줄이 정한 그대로다', () => expect(html).toContain('data-testid="mp-key-guide">WASD 이동 · 마우스 시점 · 좌클릭 발사 · Esc 일시정지</p>'));
  it('입력 칸에 이름이 있고 글자가 16px 이상이라 iOS가 확대하지 않는다', () => {
    expect(html).toContain('<label for="mp-nick">');
    expect(tag('mp-code-input')).toContain('aria-label=');
    expect(rule('#mp-lobby input')).toMatch(/font: 700 18px/);
  });
  it('안내는 읽어 주는 기계에도 전해진다', () => {
    expect(tag('mp-notice')).toContain('role="status"');
    expect(tag('mp-reconnect')).toContain('role="alert"');
    expect(tag('mp-killfeed')).toContain('aria-live="polite"');
  });
});

describe('손가락 크기', () => {
  it.each([['#mp-fire', 104], ['#mp-stick', 132], ['#mp-pause-open', 48]])('%s는 %dpx다', (sel, px) => {
    expect(rule(sel)).toContain(`width: ${px}px`);
    expect(rule(sel)).toContain(`height: ${px}px`);
  });
  it('단추를 다시 적은 규칙에서도 44px 밑으로 가지 않는다', () => {
    let n = 0;
    for (const m of css.matchAll(/([^{}]*(?:\.btn|input|#mp-fire|#mp-pause-open)[^{}]*)\{([^{}]*)\}/g)) {
      if (/ (svg|span|i)\b[^,]*$/.test(m[1]!.trim())) continue;
      for (const [, px] of m[2]!.matchAll(/(?:^|;|\s)(?:min-)?height:\s*(\d+)px/g)) {
        n++;
        expect(Number(px), m[1]!.trim()).toBeGreaterThanOrEqual(44);
      }
    }
    expect(n).toBeGreaterThan(4);
  });
  it('겹침 검사가 새 HUD와 단추를 센다', () => {
    const src = read('src/ui/hudsafe.ts');
    expect(src).toContain('#mp-game[open] :is(#mp-hud > .part, #mp-touch > :not(#mp-look))');
    for (const id of ['mp-killfeed', 'mp-down', 'mp-reconnect', 'mp-key-guide', 'mp-pause-open']) expect(html).toMatch(new RegExp(`id="${id}" class="part`));
  });
  it('긴 이름의 킬피드는 줄임표로 줄고 화면 밖으로 나가지 않는다', () => {
    expect(rule('#mp-killfeed')).toContain('grid-template-columns: minmax(0, 1fr)');
    expect(rule('#mp-killfeed b')).toContain('text-overflow: ellipsis');
  });
  it('누운 휴대전화와 좁은 화면의 규칙이 있다', () => {
    expect(css).toContain('@media (max-height: 480px)');
    expect(css).toContain('@media (max-width: 760px)');
    expect(css).toMatch(/var\(--s[tblr]\)/);
  });
});

describe('이어 붙인 곳', () => {
  it('멀티플레이가 열려 있으면 혼자 하는 루프가 쉰다', () => expect(game).toContain('if (raw <= 0 || this.mp.active) return;'));
  it('커서 잠금은 자기 캔버스의 것만 푼다', () => expect(game).toContain("this.phase !== 'playing' && document.pointerLockElement === canvas"));
  it('getState에 mp가 있고 예전 것도 있다', () => {
    expect(game).toMatch(/\n {6}mp: this\.mp\.state\(\),/);
    for (const k of ['phase', 'mode', 'airdef', 'trenchwar', 'slat']) expect(game).toMatch(new RegExp(`\\n {6}${k}: `));
    expect(section).toContain('| `mp` |');
  });
  it.each(['mpState', 'mpDebug'])('debug에 %s 훅이 있다', (h) => {
    expect(game.split(new RegExp(`\\n {4}${h}: \\(`)).length - 1).toBe(1);
    expect(section).toContain(`debug.${h}()`);
  });
  it.each(['open', 'close', 'create', 'join', 'leave', 'state'])('__IRONFRONT__.mp.%s가 있다', (k) => {
    expect(read('src/main.ts')).toMatch(new RegExp(`mp: \\{[^}]*\\b${k}: \\(`));
    expect(section).toContain(`mp.${k}(`);
  });
  it.each(['state', 'setNick', 'teleport', 'lookAt', 'fire', 'hit', 'respawn', 'start', 'again', 'drop', 'pose', 'at', 'stats'])('mpDebug.%s가 있다', (k) => {
    expect(read('src/mp/session.ts')).toMatch(new RegExp(`\\n {4}${k}: \\(`));
    expect(section).toContain(`mpDebug.${k}(`);
  });
  it('공유 링크는 켤 때 본다', () => expect(read('src/main.ts')).toContain('mp.follow();'));
});

describe('방 서버', () => {
  it('wrangler.toml은 정한 것만 적는다', () => {
    const lines = toml.split('\n').filter((l) => l && !l.startsWith('#'));
    expect(lines).toEqual(['name = "ironfront-mp"', 'main = "src/index.ts"', 'compatibility_date = "2026-12-01"', 'workers_dev = true', '[[durable_objects.bindings]]', 'name = "ROOMS"', 'class_name = "Room"', '[[migrations]]', 'tag = "v1"', 'new_sqlite_classes = ["Room"]']);
  });
  it('다른 저장소나 비밀을 쓰지 않는다', () => {
    const names = [['SU', 'BS'], ['NE', 'WS'], ['HQ', '_KV']].map((w) => w.join(''));
    for (const src of [toml, worker]) {
      expect(src).not.toMatch(/\bkv_namespaces|\bd1_databases|\br2_buckets|\[ai\]|\[vars\]|\broutes?\s*=|secret|new_classes/i);
      for (const n of names) expect(src.includes(n)).toBe(false);
    }
  });
  it('휴면 API를 쓰고 소켓에 귀를 달지 않는다', () => {
    for (const s of ['this.ctx.acceptWebSocket(', 'serializeAttachment(', 'deserializeAttachment(', 'async webSocketMessage(ws', 'async webSocketClose(ws', 'async webSocketError(ws', 'this.ctx.getWebSockets()', 'async alarm()', 'storage.setAlarm(', 'storage.deleteAll()']) expect(worker, s).toContain(s);
    expect(worker).not.toMatch(/addEventListener|\.accept\(\)|setInterval/);
  });
  it('클라이언트와 같은 규칙을 불러다 쓰고 꾸러미를 들이지 않는다', () => {
    const from = [...worker.matchAll(/from '([^']+)'/g)].map((m) => m[1]);
    expect(from).toEqual(['../../src/mp/roomcore', '../../src/mp/protocol']);
    // 서버에 실리는 모듈은 그림이나 화면을 끌고 오지 않는다
    for (const f of ['src/mp/roomcore.ts', 'src/mp/protocol.ts', 'src/core/math.ts']) expect(read(f), f).not.toMatch(/from 'three|document\.|window\./);
  });
  it('클래스 이름이 바인딩과 같다', () => expect(worker).toMatch(/export class Room \{/));
  it('CSP는 우리 서버만 더 열고 나머지는 그대로다', () => {
    const csp = /Content-Security-Policy: (.*)/.exec(read('public/_headers'))![1]!;
    expect(csp).toContain(`; connect-src 'self' ${MP_HTTP} ${MP_WS}; `);
    expect(csp.replace(` ${MP_HTTP} ${MP_WS}`, '')).toBe("default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; font-src 'self' data:; media-src 'self' blob:; connect-src 'self'; worker-src 'self' blob:; manifest-src 'self'; frame-ancestors 'none'; base-uri 'self'; form-action 'self'; object-src 'none'; upgrade-insecure-requests");
  });
});

describe('쓰지 않는 말과 바깥 주소', () => {
  const join = (list: readonly (readonly string[])[]): string[] => list.map((w) => w.join(''));
  const WORDS = join([
    ['군무', '원'], ['군', '인'], ['육', '군'], ['공', '군'], ['해', '군'], ['장', '교'], ['병', '역'], ['부', '대'], ['국', '방'], ['국과', '연'], ['방', '산'], ['위', '성'], ['관', '제'], ['지상', '국'], ['우', '주'], ['KA', 'SA'], ['KA', 'RI'],
    ['공무', '원'], ['공', '직'], ['현', '직'], ['직', '장'], ['명', '지'], ['이학', '사'], ['B', 'Y'], ['범', '용'],
  ]);
  const REAL = join([
    ['샤', '헤드'], ['아이언', '돔'], ['패트리', '어트'], ['NAS', 'AMS'], ['천', '궁'], ['SM', '-2'], ['SM', '-3'], ['SM', '-6'], ['ES', 'SM'], ['하', '푼'], ['토마', '호크'], ['팰', '런스'], ['재블', '린'], ['자벨', '린'], ['F-', '22'], ['F-', '35'], ['Su-', '57'], ['AK', '-47'], ['M', '16'], ['M4', 'A1'], ['K', '2 소총'],
    ['우크', '라이나'], ['러', '시아'], ['미', '국'], ['중', '국'], ['북', '한'], ['일', '본'], ['독', '일'],
  ]);
  const SCHEME = new RegExp([['ht', 'tps?'].join(''), 'wss?'].map((s) => `\\b${s}:\\/\\/`).join('|'), 'g');
  it('새 파일을 빠짐없이 본다', () => {
    expect(CODE).toEqual(expect.arrayContaining(['src/mp/client.ts', 'src/mp/config.ts', 'src/mp/game.ts', 'src/mp/interp.ts', 'src/mp/lobby.css', 'src/mp/lobby.ts', 'src/mp/match.ts', 'src/mp/protocol.ts', 'src/mp/roomcore.ts', 'src/mp/session.ts', 'src/view/mp/arena.ts', 'worker/src/index.ts', 'worker/wrangler.toml']));
    expect(FRESH.length).toBe(CODE.length + 7);
  });
  it.each(FRESH)('%s에 금지어와 실존 이름이 없다', (f) => {
    const src = read(f);
    for (const w of [...WORDS, ...REAL]) expect(src.includes(w), w).toBe(false);
  });
  it.each(FRESH)('%s의 바깥 주소는 우리 서버뿐이다', (f) => {
    const src = read(f);
    const ours = src.split(MP_HTTP).length - 1 + src.split(MP_WS).length - 1;
    expect(src.match(SCHEME)?.length ?? 0).toBe(ours);
    expect(ours).toBe(f === 'src/mp/config.ts' ? 2 : 0);
  });
  it('안내문의 새 절과 화면에도 없다', () => {
    // 그림의 좌표(d="…")는 글이 아니다
    for (const w of [...WORDS, ...REAL]) for (const [name, src] of [['index', html.replace(/ d="[^"]*"/g, '')], ['readme', section]] as const) expect(src.includes(w), `${name} ${w}`).toBe(false);
    expect(section.match(SCHEME)).toBeNull();
  });
  it('새 난수는 짐작할 수 없는 것이거나 씨앗을 받는다', () => {
    const dice = ['Math', 'random'].join('.');
    for (const f of CODE) expect(read(f).includes(dice), f).toBe(false);
  });
  it('소리·그림·글꼴 파일을 새로 부르지 않는다', () => {
    for (const f of CODE) expect(read(f), f).not.toMatch(/\.(mp3|ogg|wav|png|jpg|webp|woff2?|glb|gltf|hdr)\b|new Image\(|TextureLoader|@import|@font-face|url\(/);
  });
  it('들인 꾸러미는 그대로다', () => {
    const pkg = JSON.parse(read('package.json')) as { version: string; dependencies: object; devDependencies: object };
    expect(pkg.version).toBe('0.16.0');
    expect(Object.keys({ ...pkg.dependencies, ...pkg.devDependencies }).sort()).toEqual(['@types/three', 'three', 'typescript', 'vite', 'vitest']);
  });
});

describe('판 번호와 안내문', () => {
  it('화면과 서버의 판 번호가 0.21.0이다', () => expect([APP_VERSION, VERSION]).toEqual(['0.21.0', '0.21.0']));
  it('새 절은 하나고 맨 끝에 있다', () => {
    expect(readme.split(HEAD)).toHaveLength(2);
    expect(section.length).toBeGreaterThan(3000);
    expect(section.match(/^ {0,3}## /gm)).toHaveLength(1);
    expect(section.match(/^### /gm)!.length).toBeGreaterThan(5);
    expect(readme.indexOf('## v0.20.0에서 바뀐 것')).toBeLessThan(readme.indexOf(HEAD));
  });
  it('README의 숫자가 규칙과 같다', () => {
    for (const s of ['0.2초에 한 발', '먼저 15점, 또는 180초', '3초 뒤 팀 스폰', '36×36m', '45초 동안', '120초 동안', '10~60의 정수', '120ms 이상']) expect(section, s).toContain(s);
  });
  it('배포하지 않았다는 것과 한계를 숨기지 않는다', () => {
    expect(section).toContain('**배포하지 않았습니다**');
    expect(section).toContain('### 남은 한계');
  });
});
