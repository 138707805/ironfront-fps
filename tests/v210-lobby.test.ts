import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Sound } from '../src/audio';
import { MP_HTTP } from '../src/mp/config';
import { BUSY, NOTICE } from '../src/mp/lobby';
import { encode, type ClientMsg } from '../src/mp/protocol';
import { applyMessage, makeRoom, makeSession, tickRound, validateMsg, type Room, type Session } from '../src/mp/roomcore';
import { MpSession } from '../src/mp/session';

/** 로비가 쓰는 만큼만 흉내 낸 요소 */
class El {
  textContent = '';
  value = '';
  hidden = false;
  disabled = false;
  open = false;
  className = '';
  readonly dataset: Record<string, string> = {};
  readonly attrs: Record<string, string> = {};
  readonly style = { setProperty: () => {} } as Record<string, unknown>;
  readonly classList = { toggle: () => {}, add: () => {}, remove: () => {}, contains: () => false };
  children: El[] = [];
  private readonly ears: Record<string, ((e: unknown) => void)[]> = {};
  constructor(readonly id = '') {
    if (/^mp-player-/.test(id)) this.children = [new El(), new El(), new El()];
  }
  get firstElementChild(): El {
    return (this.children[0] ??= new El());
  }
  addEventListener(ev: string, f: (e: unknown) => void): void {
    (this.ears[ev] ??= []).push(f);
  }
  fire(ev: string, e: object = {}): void {
    for (const f of this.ears[ev] ?? []) f({ preventDefault: () => {}, stopPropagation: () => {}, ...e });
  }
  setAttribute(k: string, v: string): void {
    this.attrs[k] = v;
  }
  replaceChildren(...c: El[]): void {
    this.children = c;
  }
  showModal(): void {
    this.open = true;
  }
  close(): void {
    this.open = false;
    this.fire('close');
  }
}
class Wire {
  static last: Wire;
  static made = 0;
  readyState = 0;
  onopen: (() => void) | null = null;
  onmessage: ((e: { data: string }) => void) | null = null;
  onclose: ((e: { code: number }) => void) | null = null;
  readonly sent: ClientMsg[] = [];
  constructor(readonly url: string) {
    Wire.last = this;
    Wire.made++;
  }
  send(t: string): void {
    this.sent.push(JSON.parse(t) as ClientMsg);
  }
  close(): void {
    this.readyState = 3;
  }
}

let els: Map<string, El>;
let win: El;
let room: Room;
let mine: Session;
let answer: unknown;
let shows: boolean[];
let mp: MpSession;
let copied: string[];
const $ = (id: string): El => els.get(id) ?? (els.set(id, new El(id)), els.get(id)!);
const flush = async (): Promise<void> => {
  for (let i = 0; i < 10; i++) await Promise.resolve();
};
/** 소켓을 열고, 보낸 것을 진짜 규칙으로 처리해 답한다 */
function serve(): void {
  const w = Wire.last;
  if (w.readyState === 0) {
    w.readyState = 1;
    w.onopen!();
  }
  for (const m of w.sent.splice(0)) for (const o of applyMessage(room, mine, Date.now(), validateMsg(JSON.stringify(m))!)) if (o.msg && o.to !== 'others') w.onmessage!({ data: encode(o.msg) });
}
const tell = (id: Session, m: ClientMsg): void => {
  for (const o of applyMessage(room, id, Date.now(), m)) if (o.msg && o.to !== 'me') Wire.last.onmessage!({ data: encode(o.msg) });
};
beforeEach(() => {
  vi.useFakeTimers();
  els = new Map();
  win = new El('window');
  shows = [];
  copied = [];
  room = makeRoom('ABCD', Date.now());
  mine = makeSession();
  answer = { ok: true, code: 'ABCD', exists: true, players: [], max: 4 };
  vi.stubGlobal('document', { getElementById: $, addEventListener: () => {}, createElement: () => new El(), body: new El(), hidden: false, pointerLockElement: null });
  vi.stubGlobal('addEventListener', win.addEventListener.bind(win));
  vi.stubGlobal('location', { hash: '', pathname: '/', search: '', origin: MP_HTTP });
  vi.stubGlobal('history', { state: null, replaceState: (_: unknown, __: string, url: string) => Object.assign(location, { hash: '', pathname: url }) });
  vi.stubGlobal('fetch', async () => ({ json: async () => answer }));
  vi.stubGlobal('WebSocket', Wire);
  vi.stubGlobal('navigator', { clipboard: { writeText: async (t: string) => void copied.push(t) } });
  mp = new MpSession({ sound: { ui: () => {}, hush: () => {} } as unknown as Sound, mobile: false, guard: () => {}, show: (on) => shows.push(on) });
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});
async function enter(): Promise<void> {
  const done = mp.join('abcd');
  await flush();
  expect(await done).toBe(true);
  serve();
  serve();
}

describe('여닫기', () => {
  it('닫혀 있으면 상태가 null이다', () => expect([mp.active, mp.state()]).toEqual([false, null]));
  it('타이틀 단추로 열고, 닫으면 돌려준다', () => {
    $('mp-open').fire('click');
    expect([mp.active, $('mp-lobby').open, shows]).toEqual([true, true, [true]]);
    expect(mp.state()).toMatchObject({ phase: null, conn: 'idle', you: null, players: [], battle: false });
    $('mp-close').fire('click');
    expect([mp.active, $('mp-lobby').open, shows]).toEqual([false, false, [true, false]]);
  });
  it('첫 열림에 호출명을 뽑고, 고친 이름은 지킨다', () => {
    mp.open();
    expect($('mp-nick').value).toMatch(/^[가-힣]+-\d\d$/);
    $('mp-nick').value = '철벽';
    mp.close();
    mp.open();
    expect($('mp-nick').value).toBe('철벽');
    $('mp-nick-reroll').fire('click');
    expect($('mp-nick').value).toMatch(/-\d\d$/);
  });
  it('두 번 열거나 닫아도 한 번만 알린다', () => {
    mp.open();
    mp.open();
    mp.close();
    mp.close();
    expect(shows).toEqual([true, false]);
  });
});

describe('들어가기와 안내', () => {
  it('코드 칸은 대문자 네 글자로 고친다', () => {
    $('mp-code-input').value = 'ab0c-de';
    $('mp-code-input').fire('input');
    expect($('mp-code-input').value).toBe('ABCD');
  });
  it('거는 동안 연결 중이라고 하고 단추를 잠근다', () => {
    void mp.join('ABCD');
    expect([$('mp-notice').textContent, $('mp-join').disabled, $('mp-create').disabled]).toEqual([BUSY, true, true]);
    expect(BUSY).toBe('연결 중…');
  });
  it.each([
    ['없는 방', { ok: true, exists: false }, '방을 찾을 수 없습니다'],
    ['가득 찬 방', { ok: true, exists: true, players: [1, 1, 1, 1], max: 4 }, '방이 가득 찼습니다'],
    ['불통', null, '서버에 연결할 수 없습니다'],
  ])('%s: %j → %s', async (_, a, text) => {
    answer = a;
    expect(await mp.join('ABCD')).toBe(false);
    expect([$('mp-notice').textContent, $('mp-notice').dataset.bad, $('mp-entry').hidden, $('mp-join').disabled]).toEqual([text, 'true', false, false]);
  });
  it('덜 쓴 코드는 보내지 않는다', async () => {
    expect(await mp.join('AB')).toBe(false);
    expect($('mp-notice').textContent).toBe('방 코드 네 글자를 넣어 주세요');
  });
  it('들어가면 방 로비로 바뀌고 내 칸을 표시한다', async () => {
    applyMessage(room, makeSession(), Date.now(), { t: 'join', name: '상대' });
    mp.open();
    $('mp-nick').value = '<철벽>';
    await enter();
    expect([$('mp-entry').hidden, $('mp-room').hidden, $('mp-foot').hidden]).toEqual([true, false, false]);
    expect([$('mp-code').textContent, $('mp-link').textContent]).toEqual(['ABCD', `${MP_HTTP}/#mp=ABCD`]);
    const slot = (n: number): unknown[] => [$(`mp-player-${n}`).children[0]!.textContent, $(`mp-player-${n}`).children[1]!.textContent, $(`mp-player-${n}`).dataset.me];
    expect(slot(0)).toEqual(['상대', '연결됨', 'false']);
    expect(slot(1)).toEqual(['철벽 (나)', '연결됨', 'true']);
    expect(slot(2)).toEqual(['빈자리', '', 'false']);
    expect($('mp-player-3').attrs['aria-label']).toBe('아이언크라운 빈자리');
  });
  it('방을 만들면 그 코드로 들어간다', async () => {
    answer = { ok: true, code: 'ABCD' };
    const done = mp.create();
    await flush();
    expect(await done).toBe('ABCD');
    serve();
    expect(mp.state()).toMatchObject({ code: 'ABCD', conn: 'connected', phase: 'lobby' });
  });
  it('링크를 복사하고 잠깐 알린다', async () => {
    await enter();
    $('mp-copy').fire('click');
    await flush();
    expect([copied, $('mp-copy').textContent]).toEqual([[`${MP_HTTP}/#mp=ABCD`], '복사됨']);
    vi.advanceTimersByTime(2000);
    expect($('mp-copy').textContent).toBe('링크 복사');
  });
  it('클립보드가 막히면 보이는 링크를 골라 준다', async () => {
    await enter();
    const picked: unknown[] = [];
    vi.stubGlobal('navigator', {});
    vi.stubGlobal('getSelection', () => ({ selectAllChildren: (e: unknown) => picked.push(e) }));
    $('mp-copy').fire('click');
    await flush();
    expect([picked, $('mp-copy').textContent]).toEqual([[$('mp-link')], '아래 링크를 복사하세요']);
  });
});

describe('공유 링크', () => {
  it('#mp=ABCD로 열리면 바로 들어가고 해시를 지운다', async () => {
    location.hash = '#mp=abcd';
    mp.follow();
    expect([location.hash, mp.active, $('mp-code-input').value]).toEqual(['', true, 'ABCD']);
    await flush();
    serve();
    expect(mp.state()!.conn).toBe('connected');
  });
  it('꼴이 틀린 링크는 로비를 열고 까닭을 적는다', () => {
    location.hash = '#mp=AB0';
    mp.follow();
    expect([location.hash, mp.active, $('mp-notice').textContent]).toEqual(['', true, NOTICE.not_found]);
  });
  it('다른 해시는 건드리지 않는다', () => {
    location.hash = '#other';
    mp.follow();
    expect([location.hash, mp.active]).toEqual(['#other', false]);
  });
});

describe('방 로비', () => {
  it('둘이 연결돼야 시작 단추가 켜진다', async () => {
    await enter();
    expect([$('mp-start').disabled, $('mp-start').textContent]).toEqual([true, '전투 시작']);
    const other = makeSession();
    tell(other, { t: 'join', name: '상대' });
    expect($('mp-start').disabled).toBe(false);
    tell(other, { t: 'leave' });
    expect($('mp-start').disabled).toBe(true);
  });
  it('누르면 3-2-1을 센다', async () => {
    await enter();
    tell(makeSession(), { t: 'join', name: '상대' });
    $('mp-start').fire('click');
    serve();
    const seen: string[] = [];
    for (let i = 0; i < 28; i++) {
      seen.push($('mp-countdown').textContent);
      vi.advanceTimersByTime(100);
    }
    expect([...new Set(seen)]).toEqual(['3', '2', '1']);
    expect([$('mp-countdown').hidden, $('mp-start').disabled]).toEqual([false, true]);
  });
  it('끝난 방에서는 다시 하기로 바뀐다', async () => {
    await enter();
    tell(makeSession(), { t: 'join', name: '상대' });
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    Wire.last.onmessage!({ data: encode({ t: 'end', scores: [2, 1], winner: 0 }) });
    expect($('mp-start').textContent).toBe('다시 하기');
    expect(mp.state()).toMatchObject({ phase: 'ended', scores: [2, 1], winner: 0 });
    $('mp-start').fire('click');
    expect(Wire.last.sent.at(-1)).toEqual({ t: 'again' });
  });
  it('끊긴 상대는 재접속 중, 내가 끊기면 내 칸이 그렇다', async () => {
    await enter();
    tell(makeSession(), { t: 'join', name: '상대' });
    const { buf: _, ...info } = { buf: 0, ...mp.state()!.players[1]! };
    Wire.last.onmessage!({ data: JSON.stringify({ t: 'joined', player: { ...info, connected: false } }) });
    expect($('mp-player-1').children[1]!.textContent).toBe('재접속 중');
    mp.debug.drop();
    expect([mp.state()!.conn, $('mp-player-0').children[1]!.textContent, $('mp-notice').textContent, $('mp-start').disabled]).toEqual(['reconnecting', '재접속 중', '재접속 중…', true]);
  });
  it('되돌아가지 못하면 입구에서 까닭을 알리고 코드를 남긴다', async () => {
    await enter();
    answer = { ok: true, exists: false };
    mp.debug.drop();
    vi.advanceTimersByTime(500);
    Wire.last.onclose!({ code: 1006 });
    await flush();
    expect([mp.state()!.conn, $('mp-notice').textContent, $('mp-code-input').value, $('mp-entry').hidden]).toEqual(['lost', '연결이 끊겼습니다 — 다시 입장하세요', 'ABCD', false]);
  });
  it('방에서 나가면 leave를 보내고 타이틀로 간다', async () => {
    await enter();
    const w = Wire.last;
    $('mp-leave').fire('click');
    expect(w.sent.at(-1)).toEqual({ t: 'leave' });
    expect([mp.active, mp.state(), shows.at(-1), vi.getTimerCount()]).toEqual([false, null, false, 0]);
  });
  it('mp.leave()는 방에서만 나가고 창은 남긴다', async () => {
    await enter();
    mp.leave();
    expect([mp.active, mp.state()!.conn, $('mp-entry').hidden]).toEqual([true, 'idle', false]);
  });
  it('그림을 그릴 수 없는 기기는 판이 열려도 방에 남는다', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    vi.spyOn(console, 'error').mockImplementation(() => {});
    await enter();
    tell(makeSession(), { t: 'join', name: '상대' });
    tell(mine, { t: 'start' });
    for (const o of tickRound(room, Date.now() + 3000)) Wire.last.onmessage!({ data: encode(o.msg!) });
    expect(warn).toHaveBeenCalled();
    expect(mp.state()).toMatchObject({ phase: 'playing', battle: false, conn: 'connected' });
    expect($('mp-start').textContent).toBe('전투로 돌아가기');
  });
});
