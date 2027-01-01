import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Sound } from '../src/audio';
import { MP_HTTP } from '../src/mp/config';
import { COOP, COOP_NAMES, COOPS, REVIVE, type CoopId } from '../src/mp/coop';
import { encode, type ClientMsg, type ServerMsg } from '../src/mp/protocol';
import { addPlayer, applyMessage, buildSnap, makeRoom, makeSession, publicPlayer, RULES, tickRound, validateMsg, wound, type Out, type Player, type Room, type Session } from '../src/mp/roomcore';
import { MpSession } from '../src/mp/session';
import { place } from './v250-room';
import { gapOf, park } from './v260-room';
import { calm, CO3, rout } from './v270-room';

/* 그림만 가짜다. 규칙은 진짜 서버의 것(roomcore)이 답한다. */
const drawn = vi.hoisted(() => ({ calls: [] as [string, ...unknown[]][], eye: null as unknown as Record<string, unknown>, map: undefined as unknown, op: undefined as unknown, coop: undefined as unknown, stage: -1, fallen: [] as { x: number; z: number }[], tanks: [] as { id: string; alive: boolean }[], hold: 0, seen: [] as { id: string; name: string; chute?: true }[] }));
vi.mock('../src/view/mp/arena', () => ({
  ArenaView: class {
    camera = { fov: 74 };
    stats = { calls: 0, triangles: 0 };
    constructor(_c: unknown, _t: unknown, _m: unknown, map: unknown, op: unknown, coop: unknown) {
      Object.assign(drawn, { map, op, coop });
    }
    coop = (stage: number, fallen: typeof drawn.fallen): void => void Object.assign(drawn, { stage, fallen });
    draw = (_dt: number, eye: Record<string, unknown>, seen: typeof drawn.seen): void => void Object.assign(drawn, { eye, seen });
    war = (_dt: number, tanks: typeof drawn.tanks, hold: number): void => void Object.assign(drawn, { tanks, hold });
    shell = (...a: unknown[]): void => void drawn.calls.push(['shell', ...a]);
    rocket = (...a: unknown[]): void => void drawn.calls.push(['rocket', ...a]);
    blast = (...a: unknown[]): void => void drawn.calls.push(['blast', ...a]);
    resize(): void {}
    dispose(): void {}
    shoot = (...a: unknown[]): void => void drawn.calls.push(['shoot', ...a]);
    fire = (...a: unknown[]): void => void drawn.calls.push(['fire', ...a]);
    volley3 = (...a: unknown[]): void => void drawn.calls.push(['volley3', ...a]);
    threw = (): void => void drawn.calls.push(['threw']);
    nades = (list: unknown[]): void => void (list.length && drawn.calls.push(['nades', list.length]));
    boom = (...a: unknown[]): void => void drawn.calls.push(['boom', ...a]);
    down = (...a: unknown[]): void => void drawn.calls.push(['down', ...a]);
  },
}));

class El {
  textContent = '';
  value = '';
  hidden = false;
  disabled = false;
  open = false;
  className = '';
  readonly dataset: Record<string, string> = {};
  readonly attrs: Record<string, string> = {};
  readonly vars: Record<string, string> = {};
  readonly style = { setProperty: (k: string, v: string) => void (this.vars[k] = v) } as Record<string, unknown>;
  readonly on = new Set<string>();
  readonly classList = { toggle: (c: string, v: boolean) => void (v ? this.on.add(c) : this.on.delete(c)), add: (c: string) => void this.on.add(c), remove: (c: string) => void this.on.delete(c), contains: (c: string) => this.on.has(c) };
  children: El[] = [];
  parent: El | null = null;
  flashes = 0;
  private readonly ears: Record<string, ((e: unknown) => void)[]> = {};
  constructor(readonly id = '') {
    if (/^mp-player-/.test(id)) this.children = [new El(), new El(), new El()];
  }
  get firstElementChild(): El {
    return (this.children[0] ??= new El());
  }
  get lastElementChild(): El {
    return this.children.at(-1) ?? this.firstElementChild;
  }
  get parentElement(): El {
    return (this.parent ??= new El());
  }
  /** 화면에 보이는 글 */
  get said(): string {
    return this.textContent + this.children.map((c) => c.said).join('');
  }
  addEventListener(ev: string, f: (e: unknown) => void, o?: { signal?: AbortSignal }): void {
    (this.ears[ev] ??= []).push(f);
    o?.signal?.addEventListener('abort', () => (this.ears[ev] = this.ears[ev]!.filter((g) => g !== f)));
  }
  fire(ev: string, e: object = {}): void {
    for (const f of [...(this.ears[ev] ?? [])]) f({ preventDefault: () => {}, stopPropagation: () => {}, target: { closest: () => null }, detail: 1, ...e });
  }
  setAttribute(k: string, v: string): void {
    this.attrs[k] = v;
  }
  append(...c: (El | string)[]): void {
    for (const x of c) {
      const e = typeof x === 'string' ? Object.assign(new El(), { textContent: x }) : x;
      e.parent = this;
      this.children.push(e);
    }
  }
  remove(): void {
    if (this.parent) this.parent.children = this.parent.children.filter((c) => c !== this);
  }
  replaceChildren(...c: El[]): void {
    this.children = [];
    this.append(...c);
  }
  getAnimations(): never[] {
    return [];
  }
  animate(): void {
    this.flashes++;
  }
  setPointerCapture(): void {}
  getBoundingClientRect(): object {
    return { left: 0, top: 0, width: 132, height: 132 };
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
  readyState = 0;
  onopen: (() => void) | null = null;
  onmessage: ((e: { data: string }) => void) | null = null;
  onclose: ((e: { code: number }) => void) | null = null;
  readonly sent: ClientMsg[] = [];
  constructor() {
    Wire.last = this;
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
let pal: Session;
let mp: MpSession;
let heard: [string, ...unknown[]][];
let log: ClientMsg[];
let raf: ((t: number) => void) | null;
const $ = (id: string): El => els.get(id) ?? (els.set(id, new El(id)), els.get(id)!);
const say = (m: ServerMsg): void => Wire.last.onmessage!({ data: encode(m) });
const deliver = (out: Out[], from: 'me' | 'pal' | 'room'): void => {
  for (const o of out) if (o.msg && (o.to === 'all' || (o.to === 'me') === (from === 'me'))) say(o.msg);
};
function serve(): void {
  const w = Wire.last;
  if (w.readyState === 0) {
    w.readyState = 1;
    w.onopen!();
  }
  for (let n = 0; w.sent.length && n < 20; n++) for (const m of w.sent.splice(0)) {
    log.push(m);
    deliver(applyMessage(room, mine, Date.now(), validateMsg(JSON.stringify(m))!), 'me');
  }
}
const palSays = (m: ClientMsg): void => deliver(applyMessage(room, pal, Date.now(), m), 'pal');
/** 60프레임으로 흘려 보낸다. 서버는 0.1초마다 스냅샷을 보낸다. */
function flow(ms: number): void {
  for (let t = 0; t < ms; t += 16) {
    vi.advanceTimersByTime(16);
    const f = raf;
    raf = null;
    f?.(performance.now());
    serve();
    deliver(tickRound(room, Date.now()), 'room');
    if (Math.floor(Date.now() / 100) !== Math.floor((Date.now() - 16) / 100) && room.phase === 'playing') say(buildSnap(room, Date.now()));
  }
}
const me = () => room.players.find((p) => p.id === mine.id)!;
const him = () => room.players.find((p) => p.id === pal.id)!;
const state = () => mp.state()!;
const sent = <K extends ClientMsg['t']>(t: K) => log.filter((m) => m.t === t) as Extract<ClientMsg, { t: K }>[];
const sounds = (name: string): unknown[][] => heard.filter((h) => h[0] === name).map((h) => h.slice(1));
const drew = (name: string): unknown[][] => drawn.calls.filter((c) => c[0] === name).map((c) => c.slice(1));
const press = (code: string): void => win.fire('keydown', { code });
const lift = (code: string): void => win.fire('keyup', { code });

beforeEach(() => {
  vi.useFakeTimers({ now: 1_000_000, toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'Date', 'performance'] });
  [els, win, heard, log, raf] = [new Map(), new El('window'), [], [], null];
  Object.assign(drawn, { calls: [], eye: null, map: undefined, op: undefined, coop: undefined, stage: -1, fallen: [], tanks: [], hold: 0, seen: [] });
  room = makeRoom('ABCD', Date.now());
  mine = makeSession();
  pal = makeSession();
  vi.stubGlobal('document', { getElementById: $, addEventListener: () => {}, createElement: () => new El(), body: new El(), hidden: false, pointerLockElement: null });
  vi.stubGlobal('addEventListener', win.addEventListener.bind(win));
  vi.stubGlobal('location', { hash: '', pathname: '/', search: '', origin: MP_HTTP });
  vi.stubGlobal('history', { state: null, replaceState: () => {} });
  vi.stubGlobal('fetch', async () => ({ json: async () => ({ ok: true, code: 'ABCD', exists: true, players: [], max: 4 }) }));
  vi.stubGlobal('WebSocket', Wire);
  vi.stubGlobal('innerHeight', 720);
  vi.stubGlobal('requestAnimationFrame', (f: (t: number) => void) => ((raf = f), 1));
  vi.stubGlobal('cancelAnimationFrame', () => (raf = null));
  const sound = new Proxy({}, { get: (_, k: string) => (...a: unknown[]) => void heard.push([k, ...a]) }) as unknown as Sound;
  mp = new MpSession({ sound, mobile: false, guard: () => {}, show: () => {} });
});
afterEach(() => {
  mp.close();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});
async function lobby(first: 'me' | 'pal' = 'me'): Promise<void> {
  if (first === 'pal') applyMessage(room, pal, Date.now(), { t: 'join', name: '동료' });
  const done = mp.join('abcd');
  for (let i = 0; i < 10; i++) await Promise.resolve();
  expect(await done).toBe(true);
  serve();
  if (first === 'me') palSays({ t: 'join', name: '동료' });
  serve();
}
/** 협동 작전의 판. 아무도 쏘지 않고, 우리 병사는 비운다. */
async function battle(id: CoopId = 'coast'): Promise<void> {
  await lobby();
  $(`mp-coop-${id}`).fire('click');
  serve();
  $('mp-start').fire('click');
  flow(RULES.countdownMs + 100);
  hush();
  flow(200);
}
/** 병사와 승무원을 재운다 */
function hush(): void {
  room.bots = room.bots!.filter((b) => b.team);
  calm(room);
  for (const t of room.tanks!) t.auto = false;
}
/** 나를 그 자리에 세운다 */
function stand(x: number, z: number): void {
  place(me(), { x, z }, Date.now());
  say({ t: 'fix', x, y: 0, z });
  flow(300);
}
const own = () => room.tanks![0]!;
const fall = (p: Player): void => deliver(wound(room, { id: 'b1-1', team: 1, kills: 0, score: 0 }, p, 999, Date.now(), { w: 'rifle' }), 'room');
/** 동료가 내 곁 gap미터에 쓰러진다 */
function drop(gap = 2): void {
  place(him(), { x: me().x, z: me().z + gap }, Date.now());
  fall(him());
  flow(200);
}
/** 지금 단계를 깬다 */
function clear(): void {
  const { zone, kind, holdSec } = COOPS[room.coop!].stages[room.stage!]!;
  const was = room.stage;
  rout(room, Date.now());
  if (kind === 'hold') {
    stand(zone.x, zone.z + 2);
    room.hold = holdSec - 0.2;
  }
  for (let n = 0; n < 60 && room.phase === 'playing' && room.stage === was; n++) flow(16);
  if (room.phase === 'playing') hush();
}
const win3 = (): void => [0, 1, 2].forEach(clear);
const list = (): string[] => $('mp-result-list').children.map((c) => c.said);

describe('로비에서 고르기', () => {
  it.each(CO3)('방장이 %s 단추를 누르면 작전이 정해진다', async (id) => {
    await lobby();
    $(`mp-coop-${id}`).fire('click');
    serve();
    expect([room.coop, sent('coop')]).toEqual([id, [{ t: 'coop', coop: id }]]);
    expect(state()).toMatchObject({ coop: id, coopName: COOP_NAMES[id], op: null, stageCount: 3, stage: null, progress: null, revives: 0, down: null, allyDown: null, coopStats: null });
    expect(CO3.map((c) => $(`mp-coop-${c}`).attrs['aria-pressed'])).toEqual(CO3.map((c) => String(c === id)));
    expect(['mp-map-yard', 'mp-map-cross', 'mp-op-beach', 'mp-op-air', 'mp-op-at'].map((b) => $(b).attrs['aria-pressed'])).toEqual(Array(5).fill('false'));
  });
  it('방장에게는 안내가, 남에게는 방장의 이름이 적힌다', async () => {
    await lobby();
    expect($('mp-coop-note').textContent).toBe('내가 방장입니다. 고르면 2~4명이 같은 편으로 작전을 합니다');
    expect(CO3.every((c) => !$(`mp-coop-${c}`).disabled)).toBe(true);
  });
  it('방장이 아니면 단추가 잠기고 훅도 듣지 않는다', async () => {
    await lobby('pal');
    expect($('mp-coop-note').textContent).toBe('방장 동료님이 협동 작전을 고릅니다');
    expect(CO3.every((c) => $(`mp-coop-${c}`).disabled)).toBe(true);
    log = [];
    expect(mp.debug.coop('town')).toBe(false);
    serve();
    expect(log).toEqual([]);
    palSays({ t: 'coop', coop: 'town' });
    expect([state().coop, me().team, $('mp-coop-town').attrs['aria-pressed']]).toEqual(['town', 0, 'true']);
  });
  it('모두 블루가드 자리에 보이고, 빈자리도 우리 편이다', async () => {
    await lobby();
    $('mp-coop-town').fire('click');
    serve();
    expect($('mp-room').dataset.coop).toBe('town');
    expect([0, 1, 2, 3].map((i) => $(`mp-player-${i}`).attrs['aria-label'])).toEqual([expect.stringMatching(/^블루가드 /), '블루가드 동료', '블루가드 빈자리', '블루가드 빈자리']);
    expect(state().players.map((p) => p.team)).toEqual([0, 0]);
  });
  it.each([['mp-map-cross', undefined, 'cross'], ['mp-map-yard', undefined, 'yard'], ['mp-op-air', 'air', 'yard']])('%s 단추를 누르면 협동이 풀리고 두 편이 된다', async (btn, op, map) => {
    await lobby();
    $('mp-coop-armor').fire('click');
    serve();
    $(btn).fire('click');
    serve();
    expect([room.coop, room.op, room.map, state().coop, state().coopName, state().stageCount]).toEqual([undefined, op, map, null, null, null]);
    expect([$('mp-room').dataset.coop, $('mp-coop-armor').attrs['aria-pressed'], state().players.map((p) => p.team)]).toEqual(['', 'false', [0, 1]]);
    expect($('mp-player-1').attrs['aria-label']).toBe('아이언크라운 동료');
  });
  it('전술 모드에서 협동으로 바로 넘어온다', async () => {
    await lobby();
    $('mp-op-at').fire('click');
    serve();
    $('mp-coop-coast').fire('click');
    serve();
    expect([room.op, room.coop, state().op, state().coop, $('mp-op-at').attrs['aria-pressed']]).toEqual([undefined, 'coast', null, 'coast', 'false']);
  });
  it('세는 동안에는 잠긴다', async () => {
    await lobby();
    $('mp-start').fire('click');
    flow(200);
    expect($('mp-coop-coast').disabled).toBe(true);
    mp.debug.coop('coast');
    serve();
    expect('coop' in room).toBe(false);
  });
  it('훅으로도 고르고 풀고, 없는 작전은 보내지 않는다', async () => {
    await lobby();
    expect([mp.debug.coop('armor'), mp.debug.coop('moon' as never)]).toEqual([true, false]);
    serve();
    expect(room.coop).toBe('armor');
    mp.debug.coop('none');
    serve();
    expect(['coop' in room, state().coop]).toEqual([false, null]);
  });
});

describe('전투 화면', () => {
  it.each(CO3)('%s의 전장과 표시가 열린다', async (id) => {
    await battle(id);
    const s = COOPS[id].stages[0];
    expect([drawn.coop, drawn.op, drawn.stage, $('mp-game').dataset.coop, $('mp-game').dataset.op, state().battle]).toEqual([id, undefined, 0, id, 'coop', true]);
    expect([$('mp-coop-text').textContent, $('mp-coop-left').textContent, $('mp-coop-bar').style.transform]).toEqual([`1/3 ${s.name}`, '점유 0%', 'scaleX(0)']);
    expect([$('mp-down-ally').hidden, $('mp-revive').hidden]).toEqual([true, true]);
    expect(state()).toMatchObject({ stage: 1, stageName: s.name, stageCount: 3, progress: 0 });
    expect(drawn.tanks).toHaveLength(Math.min(3, COOPS[id].tanks.length));
    expect(drawn.eye.yaw).toBeCloseTo(COOPS[id].yaw, 5);
  });
  it('시계는 8분에서 줄어든다', async () => {
    await battle();
    expect([room.roundSec, $('mp-timer').textContent]).toEqual([COOP.timeSec, '8:00']);
    flow(1500);
    expect($('mp-timer').textContent).toMatch(/^7:5[89]$/);
  });
  it('점유가 글과 막대에 나타난다', async () => {
    await battle();
    rout(room, Date.now());
    stand(COOPS.coast.stages[0].zone.x, 2);
    room.hold = 4.2;
    flow(120);
    expect($('mp-coop-left').textContent).toMatch(/^점유 4[2-4]%$/);
    expect($('mp-coop-bar').style.transform).toMatch(/^scaleX\(0\.4[2-4]\)$/);
    expect(state().progress).toBeGreaterThanOrEqual(42);
  });
  it('단계가 바뀌면 글과 소리로 알린다', async () => {
    await battle();
    heard = [];
    clear();
    flow(150);
    expect([$('mp-streak').textContent, $('mp-coop-text').textContent, $('mp-coop-left').textContent, drawn.stage]).toEqual(['2단계 · 적 증원 격퇴', '2/3 적 증원 격퇴', '증원 0/6', 1]);
    expect(sounds('order').length).toBeGreaterThan(0);
    expect(state()).toMatchObject({ stage: 2, stageName: '적 증원 격퇴' });
  });
  it('지휘관은 이름을 달고 나온다', async () => {
    await battle();
    clear();
    clear();
    flow(150);
    expect([$('mp-coop-text').textContent, $('mp-coop-left').textContent]).toEqual(['3/3 적 지휘관 격파', '지휘관 체력 100%']);
    expect(drawn.seen.filter((s) => s.name).map((s) => [s.id, s.name])).toEqual(expect.arrayContaining([['b1-9', '적 지휘관']]));
  });
  it('숫자키는 명령이 아니라 무기다', async () => {
    await battle();
    log = [];
    press('Digit2');
    flow(200);
    for (const o of ['assault', 'hold', 'follow']) $(`mp-order-${o}`).fire('pointerdown', { pointerId: 1, pointerType: 'touch' });
    press('KeyQ');
    flow(200);
    expect(sent('gear').map((m) => m.w)).toEqual(['smg', 'shotgun']);
  });
  it('로켓은 V와 단추로 쏘고 두 발뿐이다', async () => {
    await battle('armor');
    expect($('mp-rocket-count').textContent).toBe('2');
    press('KeyV');
    flow(5200);
    $('mp-rocket').fire('pointerdown', { pointerId: 1, pointerType: 'touch' });
    flow(300);
    expect([sent('rocket').length, me().rockets, $('mp-rocket-count').textContent, drew('rocket').length]).toEqual([2, 0, '0', 2]);
  });
});

describe('전차', () => {
  it('E로 타고 W로 몰고 E로 내린다', async () => {
    await battle('town');
    park(own(), -10, 0, COOPS.town.yaw);
    stand(-10, 2.6);
    expect([$('mp-tank').hidden, state().nearTank]).toEqual([false, 't0']);
    press('KeyE');
    flow(200);
    expect([own().rider, state().tank]).toEqual([mine.id, 't0']);
    const x = own().x;
    press('KeyW');
    flow(1500);
    lift('KeyW');
    expect(own().x).toBeGreaterThan(x + 3);
    press('KeyE');
    flow(300);
    expect([own().rider, state().tank]).toEqual([null, null]);
  });
  it('터치 단추로도 타고, 발사는 주포가 된다', async () => {
    await battle('coast');
    park(own(), 8, 0, COOPS.coast.yaw);
    stand(8, 2.6);
    $('mp-tank').fire('pointerdown', { pointerId: 1, pointerType: 'touch' });
    flow(200);
    own().shotAt = 0;
    expect([own().rider, mp.debug.cannon()]).toEqual([mine.id, true]);
    flow(200);
    expect(drew('shell')).toHaveLength(1);
  });
  it('적 전차를 부수면 처치 알림과 셈에 오른다', async () => {
    await battle('armor');
    clear();
    flow(150);
    expect($('mp-coop-left').textContent).toBe('전차 0/2');
    Object.assign(park(room.tanks![1]!, 0, 0), { hp: 50, auto: false });
    stand(-11, 0);
    mp.debug.aimAt('t1');
    mp.debug.rocket();
    flow(300);
    expect([$('mp-coop-left').textContent, me().wrecks, state().progress]).toEqual(['전차 1/2', 1, 50]);
    expect(mp.debug.coopStats()).toMatchObject({ stage: 2, tanks: 1 });
  });
});

describe('쓰러진 동료', () => {
  it('이름과 거리가 뜨고, 가까우면 E 부활이 뜬다', async () => {
    await battle();
    stand(12, 0);
    drop(6);
    expect($('mp-down-ally').hidden).toBe(false);
    expect($('mp-down-ally').textContent).toMatch(/^아군 쓰러짐 · 동료 · 6\.0m · 15초$/);
    expect($('mp-revive').hidden).toBe(true);
    expect(state().allyDown).toMatchObject({ id: pal.id, name: '동료', can: false });
    stand(12, 4);
    expect([$('mp-down-ally').textContent, $('mp-revive').hidden]).toEqual(['아군 쓰러짐 · 동료 · 2.0m · E 부활', false]);
    expect(state().allyDown).toMatchObject({ can: true });
  });
  it('터치 화면에서는 단추를 가리킨다', async () => {
    await battle();
    (document.body as unknown as El).on.add('touch');
    stand(12, 0);
    drop();
    expect($('mp-down-ally').textContent).toBe('아군 쓰러짐 · 동료 · 2.0m · 부활 단추');
  });
  it('전장에 표식을 세우고, 살리면 지운다', async () => {
    await battle();
    stand(12, 0);
    drop();
    expect(drawn.fallen).toHaveLength(1);
    expect(drawn.fallen[0]!.z).toBeCloseTo(2, 1);
    press('KeyE');
    flow(200);
    expect(drawn.fallen).toEqual([]);
  });
  it('E로 살린다', async () => {
    await battle();
    stand(12, 0);
    drop();
    heard = [];
    press('KeyE');
    flow(200);
    expect(sent('revive')).toEqual([{ t: 'revive', to: pal.id }]);
    expect(him()).toMatchObject({ alive: true, hp: REVIVE.hp });
    expect([$('mp-down-ally').hidden, $('mp-revive').hidden, state().revives, state().allyDown]).toEqual([true, true, 1, null]);
    expect(sounds('order')).toHaveLength(1);
    expect(state().players.find((p) => p.id === pal.id)).toMatchObject({ alive: true, hp: 60 });
  });
  it('터치 단추로 살린다', async () => {
    await battle('town');
    stand(-10, 0);
    drop();
    $('mp-revive').fire('pointerdown', { pointerId: 1, pointerType: 'touch' });
    flow(200);
    expect([him().alive, room.coopRevives]).toEqual([true, 1]);
  });
  it('전차 곁이어도 부활이 먼저고, 그다음 E는 탑승이다', async () => {
    await battle();
    park(own(), 8, 0, COOPS.coast.yaw);
    stand(8, 2.8);
    drop(1.5);
    expect(state().nearTank).toBe('t0');
    press('KeyE');
    flow(200);
    lift('KeyE');
    expect([him().alive, own().rider, sent('board')]).toEqual([true, null, []]);
    press('KeyE');
    flow(200);
    expect(own().rider).toBe(mine.id);
  });
  it('멀면 E를 눌러도 보내지 않는다', async () => {
    await battle();
    stand(12, 0);
    drop(5);
    press('KeyE');
    flow(200);
    expect([sent('revive'), mp.debug.revive()]).toEqual([[], null]);
  });
  it('훅은 살린 사람의 id를 돌려준다', async () => {
    await battle();
    stand(12, 0);
    drop();
    expect(mp.debug.revive()).toBe(pal.id);
    flow(200);
    expect(him().alive).toBe(true);
  });
  it('전차에 타고 있으면 살릴 수 없다고 나온다', async () => {
    await battle();
    park(own(), 8, 0, COOPS.coast.yaw);
    stand(8, 2.6);
    press('KeyE');
    flow(200);
    drop(2.4);
    expect([state().tank, state().allyDown?.can, $('mp-revive').hidden]).toEqual(['t0', false, true]);
  });
  it('15초가 지나면 안내가 사라진다', async () => {
    await battle();
    stand(12, 0);
    drop();
    flow(REVIVE.graceMs);
    expect([state().allyDown, $('mp-down-ally').hidden, $('mp-revive').hidden, drawn.fallen]).toEqual([null, true, true, []]);
  });
});

describe('쓰러진 나', () => {
  it('남은 시간이 줄어들고, 저절로 일어나지 않는다', async () => {
    await battle();
    stand(12, 0);
    fall(me());
    flow(200);
    expect([$('mp-down').hidden, $('mp-down').lastElementChild.textContent, state().down!.left]).toEqual([false, '동료가 올 때까지 15초', expect.closeTo(14.8, 0)]);
    flow(5000);
    expect([$('mp-down').lastElementChild.textContent, me().alive]).toEqual(['동료가 올 때까지 10초', false]);
    expect(sent('respawn')).toEqual([]);
  });
  it('걷거나 쏘거나 타지 못한다', async () => {
    await battle();
    park(own(), 12, 0);
    stand(12, 2.8);
    fall(me());
    flow(200);
    log = [];
    for (const k of ['KeyW', 'KeyE', 'KeyV', 'KeyR']) press(k);
    mp.debug.fire();
    flow(500);
    lift('KeyW');
    expect(log.filter((m) => ['board', 'rocket', 'strike', 'revive', 'drive', 'reload'].includes(m.t))).toEqual([]);
    expect([me().x, own().rider]).toEqual([12, null]);
  });
  it('동료가 살리면 체력 60으로 그 자리에서 이어 싸운다', async () => {
    await battle();
    stand(12, 0);
    place(him(), { x: 12, z: 2 }, Date.now());
    fall(me());
    flow(1000);
    palSays({ t: 'revive', to: me().id });
    flow(200);
    expect([me().alive, me().hp, $('mp-down').hidden, state().down]).toEqual([true, 60, true, null]);
    expect(gapOf(drawn.eye as unknown as { x: number; z: number }, { x: 12, z: 0 })).toBeLessThan(0.5);
    const { x } = me();
    press('KeyW');
    flow(1000);
    lift('KeyW');
    expect(me().x).toBeLessThan(x - 2);
  });
  it('탈락하면 동료의 눈으로 지켜본다', async () => {
    await battle();
    stand(12, 0);
    place(him(), { x: 5, z: 3 }, Date.now());
    fall(me());
    flow(REVIVE.graceMs + 400);
    expect([$('mp-down').lastElementChild.textContent, state().down]).toEqual(['탈락 · 동료 시점으로 관전', { left: 0 }]);
    expect([drawn.eye.x, drawn.eye.z, drawn.eye.seat]).toEqual([5, 3, true]);
    expect(drawn.seen.some((s) => s.id === pal.id)).toBe(false);
    expect(room.phase).toBe('playing');
  });
});

describe('결과', () => {
  it('세 단계를 깨면 작전 성공과 요약이 뜬다', async () => {
    await battle();
    him().kills = 2;
    stand(12, 0);
    drop();
    press('KeyE');
    flow(200);
    win3();
    flow(100);
    expect([room.phase, $('mp-result').open, $('mp-result-title').textContent, $('mp-result-map').textContent]).toEqual(['ended', true, '작전 성공', '해안 상륙 돌파 · 작전 끝']);
    expect([$('mp-result-stats').hidden, $('mp-next').hidden, $('mp-result-score').hidden]).toEqual([false, false, true]);
    const stats = $('mp-result-stats').children.map((c) => c.said);
    expect(stats.map((t) => t.replace(/[\d:]+$/, ''))).toEqual(['작전 시간', '팀 총 킬', '전차 격파', '부활']);
    expect(stats[0]).toMatch(/^작전 시간0?0:\d\d$/);
    expect(stats[3]).toBe('부활1');
    expect(state().coopStats).toMatchObject({ revives: 1, tanks: 0, mvp: { name: expect.any(String) } });
    expect(sounds('win')).toHaveLength(1);
    expect(state().progress).toBe(100);
  });
  it('사람마다 킬과 다운과 부활과 전차가 적히고 MVP가 맨 위다', async () => {
    await battle('armor');
    Object.assign(him(), { kills: 1, wrecks: 2 } satisfies Partial<Player>);
    me().kills = 3;
    flow(200);
    fall(me());
    fall(him());
    flow(200);
    expect(list()).toHaveLength(2);
    for (const row of list()) expect(row).toMatch(/\d+킬 · 1다운 · 부활 0 · 전차 \d+$/);
    expect(list()[0]).toContain('MVP');
    expect(list()[1]).not.toContain('MVP');
  });
  it('모두 쓰러지면 작전 실패다', async () => {
    await battle('town');
    fall(him());
    fall(me());
    flow(200);
    expect([$('mp-result-title').textContent, $('mp-result-map').textContent, sounds('lose').length, state().coopStats?.kills]).toEqual(['작전 실패', '도심 거점 탈환 · 작전 끝', 1, 0]);
  });
  it('다음 작전을 누르면 다음 전장이 열린다', async () => {
    await battle();
    win3();
    flow(100);
    $('mp-next').fire('click');
    serve();
    expect([sent('next'), room.coop, room.phase, $('mp-game').open]).toEqual([[{ t: 'next' }], 'town', 'lobby', false]);
    flow(RULES.countdownMs + 300);
    expect([room.phase, drawn.coop, state().battle, state().stage, state().coopStats]).toEqual(['playing', 'town', true, 1, null]);
    expect($('mp-coop-text').textContent).toBe('1/3 외곽 거점 점령');
  });
  it('다시 하기는 같은 작전의 로비로 간다', async () => {
    await battle('armor');
    fall(him());
    fall(me());
    flow(200);
    $('mp-again').fire('click');
    serve();
    expect([room.coop, room.phase, state().coop, state().players.map((p) => p.kills + p.deaths)]).toEqual(['armor', 'lobby', 'armor', [0, 0]]);
  });
  it('훅으로도 넘어가지만, 끝나기 전에는 안 된다', async () => {
    await battle();
    expect(mp.debug.next()).toBe(false);
    win3();
    expect(mp.debug.next()).toBe(true);
    serve();
    expect(room.coop).toBe('town');
  });
  it('coopStats는 지금까지의 셈을 돌려준다', async () => {
    await battle();
    stand(12, 0);
    drop();
    expect(Object.keys(mp.debug.coopStats()!).sort()).toEqual(['allyDown', 'down', 'kills', 'mvp', 'names', 'progress', 'revives', 'stage', 'stageName', 'tanks', 'time']);
    expect(mp.debug.coopStats()).toMatchObject({ stage: 1, stageName: '해안 거점 점령', revives: 0, down: null, allyDown: { name: '동료' }, names: [expect.any(String), '동료'] });
  });
  it('마지막 한 방으로 부순 지휘 전차도 셈에 든다', async () => {
    await battle('armor');
    clear();
    clear();
    flow(150);
    Object.assign(park(room.tanks![3]!, 0, 0), { hp: 50, auto: false });
    room.tanks![3]!.shotAt = 9e15;
    stand(-11, 0);
    mp.debug.aimAt('t3');
    mp.debug.rocket();
    flow(300);
    expect(room.phase).toBe('ended');
    expect(state().coopStats).toMatchObject({ tanks: 3, mvp: { id: mine.id } });
    expect(list()[0]).toMatch(/전차 1$/);
  });
});

describe('협동이 아닌 방', () => {
  it.each(['map', 'op'] as const)('%s 방에서는 새 표시와 단추가 움직이지 않는다', async (kind) => {
    await lobby();
    if (kind === 'op') $('mp-op-beach').fire('click');
    serve();
    $('mp-start').fire('click');
    flow(RULES.countdownMs + 300);
    expect([drawn.coop, drawn.stage, $('mp-game').dataset.coop, $('mp-coop-text').textContent, $('mp-down-ally').textContent]).toEqual([undefined, -1, '', '', '']);
    log = [];
    $('mp-revive').fire('pointerdown', { pointerId: 1, pointerType: 'touch' });
    flow(200);
    expect(log.filter((m) => ['revive', 'next', 'coop'].includes(m.t))).toEqual([]);
    expect([mp.debug.revive(), mp.debug.next(), mp.debug.coopStats()]).toEqual([null, false, null]);
    expect(state()).toMatchObject({ coop: null, coopName: null, stage: null, stageName: null, stageCount: null, progress: null, revives: 0, down: null, allyDown: null, coopStats: null });
  });
  it('결과 창은 예전 그대로고 새 칸은 숨는다', async () => {
    await lobby();
    $('mp-start').fire('click');
    flow(RULES.countdownMs + 300);
    room.roundEnd = Date.now() + 100;
    flow(300);
    expect([$('mp-result').open, $('mp-result-stats').hidden, $('mp-next').hidden, $('mp-result-score').hidden]).toEqual([true, true, true, false]);
    expect($('mp-result-map').textContent).toContain('판 끝');
    for (const row of list()) expect(row).toMatch(/\d+킬 · \d+다운$/);
  });
  it('쓰러지면 예전처럼 3초 뒤 부활한다고 적는다', async () => {
    await lobby();
    $('mp-start').fire('click');
    flow(RULES.countdownMs + 300);
    fall(me());
    flow(100);
    expect($('mp-down').lastElementChild.textContent).toBe('3초 뒤 부활');
  });
});

describe('도중에 온 사람', () => {
  it('셋째 사람이 들어와도 한편으로 보인다', async () => {
    await battle();
    const late = addPlayer(room, Date.now(), '늦은이', 'zz')!;
    say({ t: 'joined', player: publicPlayer(late) });
    flow(200);
    expect(state().players.map((p) => [p.name, p.team]).at(-1)).toEqual(['늦은이', 0]);
  });
});
