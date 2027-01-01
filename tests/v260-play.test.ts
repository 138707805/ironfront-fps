import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Sound } from '../src/audio';
import { MP_HTTP } from '../src/mp/config';
import { OP_NAMES, OPS, ROCKET, type OpId } from '../src/mp/ops';
import { encode, type ClientMsg, type ServerMsg } from '../src/mp/protocol';
import { applyMessage, buildSnap, makeRoom, makeSession, roomInfo, RULES, tickRound, validateMsg, type Out, type Room, type Session } from '../src/mp/roomcore';
import { MpSession } from '../src/mp/session';
import { ORDERS } from '../src/mp/squad';
import { TANK } from '../src/mp/tank';
import { place } from './v250-room';
import { gapOf, park } from './v260-room';

/* 그림만 가짜다. 규칙은 진짜 서버의 것(roomcore)이 답한다. */
const drawn = vi.hoisted(() => ({ calls: [] as [string, ...unknown[]][], eye: null as unknown as Record<string, unknown>, map: undefined as unknown, op: undefined as unknown, tanks: [] as { id: string; alive: boolean }[], hold: 0, seen: [] as { id: string; name: string; chute?: true }[] }));
vi.mock('../src/view/mp/arena', () => ({
  ArenaView: class {
    camera = { fov: 74 };
    stats = { calls: 0, triangles: 0 };
    constructor(_c: unknown, _t: unknown, _m: unknown, map: unknown, op: unknown) {
      Object.assign(drawn, { map, op });
    }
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
let foe: Session;
let mp: MpSession;
let heard: [string, ...unknown[]][];
let log: ClientMsg[];
let raf: ((t: number) => void) | null;
const $ = (id: string): El => els.get(id) ?? (els.set(id, new El(id)), els.get(id)!);
const say = (m: ServerMsg): void => Wire.last.onmessage!({ data: encode(m) });
const deliver = (out: Out[], from: 'me' | 'foe' | 'room'): void => {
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
const foeSays = (m: ClientMsg): void => deliver(applyMessage(room, foe, Date.now(), m), 'foe');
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
const him = () => room.players.find((p) => p.id === foe.id)!;
const state = () => mp.state()!;
const sent = <K extends ClientMsg['t']>(t: K) => log.filter((m) => m.t === t) as Extract<ClientMsg, { t: K }>[];
const sounds = (name: string): unknown[][] => heard.filter((h) => h[0] === name).map((h) => h.slice(1));
const drew = (name: string): unknown[][] => drawn.calls.filter((c) => c[0] === name).map((c) => c.slice(1));
const press = (code: string): void => win.fire('keydown', { code });
const lift = (code: string): void => win.fire('keyup', { code });

beforeEach(() => {
  vi.useFakeTimers({ now: 1_000_000, toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'Date', 'performance'] });
  [els, win, heard, log, raf] = [new Map(), new El('window'), [], [], null];
  Object.assign(drawn, { calls: [], eye: null, map: undefined, op: undefined, tanks: [], hold: 0, seen: [] });
  room = makeRoom('ABCD', Date.now());
  mine = makeSession();
  foe = makeSession();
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
async function lobby(first: 'me' | 'foe' = 'me'): Promise<void> {
  if (first === 'foe') applyMessage(room, foe, Date.now(), { t: 'join', name: '상대' });
  const done = mp.join('abcd');
  for (let i = 0; i < 10; i++) await Promise.resolve();
  expect(await done).toBe(true);
  serve();
  if (first === 'me') foeSays({ t: 'join', name: '상대' });
  serve();
}
/** 전술 모드의 판. 병사와 승무원은 재우고 사람과 전차만 남긴다. */
async function battle(op: OpId = 'beach', awake = false): Promise<void> {
  await lobby();
  $(`mp-op-${op}`).fire('click');
  serve();
  $('mp-start').fire('click');
  flow(RULES.countdownMs + 100);
  if (!awake) {
    room.bots = [];
    for (const t of room.tanks!) t.auto = false;
  }
  flow(200);
}
/** 나를 그 자리에 세운다 */
function stand(x: number, z: number): void {
  place(me(), { x, z }, Date.now());
  say({ t: 'fix', x, y: 0, z });
  flow(300);
}
const own = () => room.tanks![0]!;
function ride(): void {
  stand(own().x, own().z + 2.6);
  press('KeyE');
  flow(200);
}

describe('로비에서 고르기', () => {
  it.each(['beach', 'air', 'at'] as const)('방장이 %s 단추를 누르면 모드가 정해진다', async (op) => {
    await lobby();
    $(`mp-op-${op}`).fire('click');
    serve();
    expect(room.op).toBe(op);
    expect(state()).toMatchObject({ op, opName: OP_NAMES[op], goal: OPS[op].goal[0] });
    expect(['beach', 'air', 'at'].map((o) => $(`mp-op-${o}`).attrs['aria-pressed'])).toEqual(['beach', 'air', 'at'].map((o) => String(o === op)));
    expect([$('mp-map-yard').attrs['aria-pressed'], $('mp-map-cross').attrs['aria-pressed']]).toEqual(['false', 'false']);
  });
  it('맵 단추를 누르면 모드가 풀린다', async () => {
    await lobby();
    $('mp-op-at').fire('click');
    serve();
    $('mp-map-cross').fire('click');
    serve();
    expect([room.op, room.map, state().op, $('mp-map-cross').attrs['aria-pressed'], $('mp-op-at').attrs['aria-pressed']]).toEqual([undefined, 'cross', null, 'true', 'false']);
  });
  it('원래 고르던 맵을 눌러도 모드가 풀린다', async () => {
    await lobby();
    $('mp-op-at').fire('click');
    serve();
    $('mp-map-yard').fire('click');
    serve();
    expect([room.op, room.map, $('mp-map-yard').attrs['aria-pressed']]).toEqual([undefined, 'yard', 'true']);
  });
  it('방장이 아니면 단추가 잠기고 누가 고르는지 적힌다', async () => {
    await lobby('foe');
    foeSays({ t: 'op', op: 'air' });
    serve();
    expect(['beach', 'air', 'at'].every((o) => $(`mp-op-${o}`).disabled)).toBe(true);
    expect($('mp-op-note').textContent).toBe('방장 상대님이 전술 모드를 고릅니다');
    expect([state().op, $('mp-op-air').attrs['aria-pressed']]).toEqual(['air', 'true']);
  });
  it('세는 동안에는 잠긴다', async () => {
    await lobby();
    $('mp-start').fire('click');
    flow(200);
    expect($('mp-op-beach').disabled).toBe(true);
    mp.debug.op('beach');
    serve();
    expect('op' in room).toBe(false);
  });
  it('훅으로도 고르고 풀고, 없는 모드는 보내지 않는다', async () => {
    await lobby();
    expect(mp.debug.op('air')).toBe(true);
    serve();
    expect(room.op).toBe('air');
    log = [];
    expect(mp.debug.op('moon' as never)).toBe(false);
    serve();
    expect([log, mp.debug.order('run' as never)]).toEqual([[], false]);
    mp.debug.op('none');
    serve();
    expect('op' in room).toBe(false);
  });
  it('치는 쪽에는 치는 쪽의 목표가 보인다', async () => {
    await lobby('foe');
    foeSays({ t: 'op', op: 'at' });
    serve();
    expect([me().team, state().goal]).toEqual([1, OPS.at.goal[1]]);
  });
});

describe('전투 화면', () => {
  it.each(['beach', 'air', 'at'] as const)('%s의 전장과 표시가 열린다', async (op) => {
    await battle(op);
    expect([drawn.op, $('mp-game').dataset.op, state().battle]).toEqual([op, op, true]);
    expect(drawn.tanks).toHaveLength(OPS[op].tanks.length);
    expect($('mp-op-text').textContent).toMatch(new RegExp(`^${OP_NAMES[op]} · 거점 사수 0?[23]:\\d\\d$`));
    expect($('mp-order').textContent).toBe('명령 방어');
    expect($('mp-squad').textContent).toBe(`분대 0 · 적 0 · 로켓 ${ROCKET.count}`);
    expect($('mp-rocket-count').textContent).toBe('2');
  });
  it('탱크저지에서는 남은 공격 전차를, 공수방어에서는 낙하 병력을 적는다', async () => {
    await battle('at');
    expect($('mp-op-left').textContent).toBe('점유 0% · 공격 전차 2');
    room.tanks![1]!.alive = false;
    flow(200);
    expect($('mp-op-left').textContent).toContain('공격 전차 1');
  });
  it('공수방어에서는 남은 낙하 병력이 보이고 낙하산을 그린다', async () => {
    await battle('air', true);
    expect($('mp-op-left').textContent).toBe('점유 0% · 낙하 병력 20');
    expect(drawn.seen.filter((s) => s.chute)).toHaveLength(5);
  });
  it('점유가 막대와 전장에 나타난다', async () => {
    await battle();
    room.hold = OPS.beach.holdSec / 2;
    place(him(), { x: OPS.beach.zone.x + 2, z: 0 }, Date.now());
    flow(200);
    expect(drawn.hold).toBeGreaterThanOrEqual(50);
    expect($('mp-op-bar').style.transform).toMatch(/^scaleX\(0\.5/);
    expect($('mp-op-left').textContent).toMatch(/^점유 5\d%/);
  });
  it('병사는 편을 갈라 그리고 우리 편에만 표식이 붙는다', async () => {
    await battle('beach', true);
    const bots = drawn.seen.filter((s) => s.id !== foe.id);
    expect(bots).toHaveLength(10);
    expect(bots.map((s) => s.name)).toEqual(bots.map((s) => (s.id.startsWith('b0') ? '▼' : '')));
    expect(state().bots).toEqual({ ally: 5, foe: 5 });
    expect($('mp-squad').textContent).toContain('분대 5 · 적 5');
  });
  it('산탄이 병사 다섯에 흩어져도 서버가 받는 셋까지만 보낸다', async () => {
    await battle('beach', true);
    room.bots = room.bots!.filter((b) => b.team === 1);
    mp.debug.gear('shotgun');
    stand(4, 0);
    log = [];
    for (let shot = 0; shot < 6; shot++) {
      // 병사들은 서로 비켜서므로 프레임마다 도로 모아 세운다
      for (let n = 0; n < 56; n++) {
        room.bots.forEach((b, i) => Object.assign(b, { x: 20, z: (i - 2) * 0.35, y: 0, hp: 100, alive: true, state: 'go' }));
        me().hp = 100;
        flow(16);
      }
      mp.debug.aimAt(room.bots[2]!.id);
      mp.debug.fire();
      flow(16);
    }
    expect(sent('strike')).toHaveLength(6);
    expect(Math.max(...sent('strike').map((m) => m.hits.length))).toBe(3);
  });
  it('맵 방에서는 새 표시와 글쇠가 아무 일도 하지 않는다', async () => {
    await lobby();
    $('mp-start').fire('click');
    flow(RULES.countdownMs + 200);
    log = [];
    for (const k of ['KeyE', 'KeyV', 'KeyQ']) press(k);
    press('Digit3');
    flow(300);
    expect(log.filter((m) => ['board', 'rocket', 'order', 'cannon', 'drive', 'op'].includes(m.t))).toEqual([]);
    expect(sent('gear').at(-1)).toEqual({ t: 'gear', w: 'shotgun' });
    expect([drawn.op, $('mp-game').dataset.op, $('mp-op-text').textContent]).toEqual([undefined, '', '']);
    expect(state()).toMatchObject({ op: null, opName: null, goal: null, order: null, tank: null, nearTank: null, rockets: 0, bots: { ally: 0, foe: 0 } });
    expect([mp.debug.board(), mp.debug.cannon(), mp.debug.rocket(), mp.debug.order('follow'), mp.debug.tanks(), mp.debug.tank(), mp.debug.bots()]).toEqual([null, false, false, false, [], null, []]);
  });
});

describe('전차', () => {
  it('멀면 안내가 없고, 가까이 가면 「E 탑승」이 뜬다', async () => {
    await battle();
    stand(own().x + 10, own().z + 10);
    expect([$('mp-tank-hud').hidden, $('mp-tank').hidden, state().nearTank]).toEqual([true, true, null]);
    stand(own().x, own().z + 2.6);
    expect([$('mp-tank-hud').hidden, $('mp-tank').hidden, state().nearTank]).toEqual([false, false, 't0']);
    expect($('mp-tank-act').textContent).toBe('E 탑승');
  });
  it('E로 타고 E로 내린다', async () => {
    await battle();
    ride();
    expect(sent('board')).toEqual([{ t: 'board', tank: 't0' }]);
    expect([own().rider, state().tank, state().nearTank]).toEqual([mine.id, 't0', null]);
    expect([$('mp-tank-act').textContent, $('mp-tank-name').textContent, $('mp-tank').attrs['aria-pressed'], $('mp-game').dataset.ride]).toEqual(['하차 E', '하차', 'true', 'true']);
    press('KeyE');
    flow(300);
    expect(sent('board').at(-1)).toEqual({ t: 'board', tank: null });
    expect([own().rider, state().tank, $('mp-game').dataset.ride]).toEqual([null, null, 'false']);
    expect(gapOf(me(), own())).toBeGreaterThan(1.5);
  });
  it('터치 단추로도 탄다', async () => {
    await battle();
    stand(own().x, own().z + 2.6);
    $('mp-tank').fire('pointerdown', { pointerId: 1, pointerType: 'touch' });
    flow(200);
    expect(own().rider).toBe(mine.id);
  });
  it('타면 눈이 해치 위로 올라가고 총이 사라진다', async () => {
    await battle();
    ride();
    flow(800);
    expect(drawn.eye.seat).toBe(true);
    expect((drawn.eye.eyeY as number) - (drawn.eye.y as number)).toBeCloseTo(TANK.hatch, 1);
  });
  it('W로 나아가고 나와 화면이 함께 옮겨진다', async () => {
    await battle();
    park(own(), 2, 0);
    ride();
    const x = own().x;
    press('KeyW');
    flow(2000);
    lift('KeyW');
    expect(own().x).toBeGreaterThan(x + 6);
    expect(gapOf(drawn.eye as never, own())).toBeLessThan(1.5);
    expect(gapOf(me(), own())).toBeLessThan(0.1);
    expect(sent('drive').some((m) => m.f === 1 && m.r === 0)).toBe(true);
    expect(sounds('engine').length).toBeGreaterThan(0);
  });
  it('D로 오른쪽으로, A로 왼쪽으로 돈다', async () => {
    await battle();
    ride();
    const yaw = own().yaw;
    press('KeyD');
    flow(500);
    lift('KeyD');
    expect(own().yaw).toBeLessThan(yaw - 0.2);
    press('KeyA');
    flow(1200);
    lift('KeyA');
    expect(own().yaw).toBeGreaterThan(yaw);
  });
  it('훅으로도 타고 몰고 쏜다', async () => {
    await battle();
    park(own(), 2, 0);
    stand(2, 2.6);
    expect(mp.debug.board()).toBe('t0');
    flow(200);
    expect(mp.debug.tank()).toMatchObject({ id: 't0', team: 0, hp: TANK.hp, rider: mine.id });
    mp.debug.drive(1, 0);
    flow(1000);
    mp.debug.drive(0, 0);
    expect(own().x).toBeGreaterThan(4);
    expect(mp.debug.cannon()).toBe(true);
    flow(100);
    expect(mp.debug.cannon()).toBe(false);
    expect(mp.debug.tanks().map((t) => t.id)).toEqual(['t0', 't1']);
  });
  it('좌클릭은 주포다. 4.5초 동안 다시 나가지 않는다', async () => {
    await battle();
    ride();
    mp.debug.lookAt(own().yaw, 0);
    flow(600);
    log = [];
    win.fire('mousedown', { button: 0 });
    flow(300);
    expect([sent('cannon').length, sent('strike').length]).toEqual([1, 0]);
    expect(drew('shell')).toHaveLength(1);
    expect(drew('blast').length).toBeGreaterThan(0);
    expect(sounds('cannon')[0]).toEqual([0, 0]);
    expect($('mp-tank-note').textContent).toMatch(/^주포 장전 4\.\d초$/);
    flow(3500);
    expect(sent('cannon')).toHaveLength(1);
    flow(1000);
    expect(sent('cannon')).toHaveLength(2);
    win.fire('mouseup', { button: 0 });
  });
  it('주포로 적 전차를 맞히면 맞았다는 표시와 체력이 바뀐다', async () => {
    await battle();
    park(own(), 2, 0);
    park(room.tanks![1]!, 20, 0);
    ride();
    mp.debug.lookAt(own().yaw, -0.06);
    flow(1500);
    heard = [];
    expect(mp.debug.cannon()).toBe(true);
    flow(200);
    expect(room.tanks![1]!.hp).toBe(TANK.hp - TANK.shell);
    expect(sounds('hit')).toEqual([[false]]);
    expect(mp.debug.tanks()[1]!.hp).toBe(TANK.hp - TANK.shell);
  });
  it('전차 안에서는 총도 수류탄도 로켓도 나가지 않는다', async () => {
    await battle();
    ride();
    log = [];
    for (const k of ['KeyG', 'KeyR', 'KeyV', 'KeyQ']) press(k);
    flow(300);
    expect(log.filter((m) => ['throw', 'reload', 'rocket', 'gear', 'strike'].includes(m.t))).toEqual([]);
  });
  it('내리면 쓰던 총과 탄약이 그대로다', async () => {
    await battle();
    const had = state().loadout;
    ride();
    press('KeyE');
    flow(400);
    expect(state().loadout).toEqual(had);
  });
  it('맞으면 체력 막대가 줄고, 부서지면 함께 쓰러진다', async () => {
    await battle();
    park(own(), 2, 0);
    ride();
    for (const [i, left] of [[0, TANK.hp - ROCKET.tank], [1, TANK.hp - 2 * ROCKET.tank]] as const) {
      place(him(), { x: own().x + 9, z: own().z }, Date.now());
      him().rocketAt = -1e9;
      foeSays({ t: 'rocket', x: him().x, y: 0, z: him().z, dx: -1, dy: -0.05, dz: 0 });
      flow(200);
      expect(own().hp, String(i)).toBe(left);
      expect($('mp-tank-text').textContent).toBe(`전차 ${left} / ${TANK.hp}`);
    }
    expect(sounds('hurt').length).toBeGreaterThan(0);
    him().rockets = 1;
    him().rocketAt = -1e9;
    foeSays({ t: 'rocket', x: him().x, y: 0, z: him().z, dx: -1, dy: -0.05, dz: 0 });
    flow(200);
    expect([own().alive, me().alive, state().tank]).toEqual([false, false, null]);
    expect(drawn.tanks.find((t) => t.id === 't0')!.alive).toBe(false);
    expect($('mp-killfeed').said).toContain('블루가드 전차');
  });
  it('부서진 전차는 15초 뒤 다시 보인다', async () => {
    await battle();
    Object.assign(own(), { alive: false, hp: 0, downAt: Date.now() });
    flow(300);
    expect(drawn.tanks.find((t) => t.id === 't0')!.alive).toBe(false);
    flow(TANK.respawnMs);
    expect(drawn.tanks.find((t) => t.id === 't0')!.alive).toBe(true);
  });
  it('방을 나가면 기관 소리가 멎는다', async () => {
    await battle();
    ride();
    heard = [];
    mp.close();
    expect(sounds('engine')).toContainEqual([null]);
  });
});

describe('로켓', () => {
  it('V로 쏘고 남은 수와 장전이 보인다', async () => {
    await battle();
    stand(4, 0);
    press('KeyV');
    flow(300);
    expect(sent('rocket')).toHaveLength(1);
    expect([state().rockets, $('mp-rocket-count').textContent]).toEqual([1, '1']);
    expect($('mp-squad').textContent).toMatch(/로켓 1 \(5초\)$/);
    expect(drew('rocket')).toHaveLength(1);
    press('KeyV');
    flow(300);
    expect(sent('rocket')).toHaveLength(1);
    flow(ROCKET.gapMs);
    press('KeyV');
    flow(300);
    expect([sent('rocket').length, state().rockets]).toEqual([2, 0]);
    flow(ROCKET.gapMs);
    press('KeyV');
    flow(300);
    expect(sent('rocket')).toHaveLength(2);
  });
  it('터치 단추로도 쏜다', async () => {
    await battle();
    stand(4, 0);
    $('mp-rocket').fire('pointerdown', { pointerId: 1, pointerType: 'touch' });
    flow(200);
    expect(state().rockets).toBe(1);
  });
});

describe('분대 명령', () => {
  it.each([['Digit1', 'assault', '돌격'], ['Digit2', 'hold', '방어'], ['Digit3', 'follow', '집결']] as const)('%s은 %s다', async (key, order, name) => {
    await battle('beach', true);
    press(key);
    flow(200);
    expect(sent('order')).toEqual([{ t: 'order', order }]);
    expect(room.orders![0]).toBe(order);
    expect(state().order).toBe(order);
    expect($('mp-order').textContent).toBe(`명령 ${name} · ${me().name}`);
    expect(ORDERS.map((o) => $(`mp-order-${o}`).attrs['aria-pressed'])).toEqual(ORDERS.map((o) => String(o === order)));
    expect(sounds('order').length).toBeGreaterThan(0);
  });
  it.each(ORDERS)('터치 단추 mp-order-%s', async (o) => {
    await battle('beach', true);
    $(`mp-order-${o}`).fire('pointerdown', { pointerId: 1, pointerType: 'touch' });
    flow(200);
    expect(room.orders![0]).toBe(o);
  });
  it('숫자키는 무기를 바꾸지 않고, Q와 휠이 바꾼다', async () => {
    await battle();
    press('Digit4');
    press('Digit5');
    press('Digit3');
    flow(200);
    expect(sent('gear')).toEqual([]);
    press('KeyQ');
    flow(500);
    expect(me().w).toBe('smg');
    win.fire('wheel', { deltaY: 100 });
    win.fire('wheel', { deltaY: 100 });
    flow(500);
    expect(me().w).toBe('shotgun');
  });
  it('상대의 명령은 소리로 알리지 않고 내 표시도 바꾸지 않는다', async () => {
    await battle('beach', true);
    heard = [];
    foeSays({ t: 'order', order: 'follow' });
    flow(200);
    expect([sounds('order').length, state().order, room.orders![1]]).toEqual([0, 'hold', 'follow']);
  });
  it('훅으로 명령하고 병사의 자리를 본다', async () => {
    await battle('beach', true);
    expect(mp.debug.order('follow')).toBe(true);
    flow(200);
    const bots = mp.debug.bots();
    expect(bots).toHaveLength(10);
    expect(bots[0]).toMatchObject({ id: 'b0-1', team: 0, hp: 100 });
    expect(room.orders![0]).toBe('follow');
  });
});

describe('알림과 끝', () => {
  it('병사에게 쓰러지면 누가 쓰러뜨렸는지 이름이 뜬다', async () => {
    await battle('beach', true);
    stand(4, 0);
    Object.assign(me(), { hp: 1 });
    room.bots = [Object.assign(room.bots!.find((b) => b.id === 'b1-1')!, { x: 12, z: 0, y: 0, state: 'go' as const })];
    flow(4000);
    expect($('mp-killfeed').said).toMatch(/^화살-1돌격소총 ▸/);
  });
  it('병사끼리의 일은 알림에 적지 않는다', async () => {
    await battle('beach', true);
    say({ t: 'botdown', id: 'b1-2', by: 'b0-1', w: 'rifle' });
    expect($('mp-killfeed').said).toBe('');
    say({ t: 'botdown', id: 'b1-2', by: mine.id!, w: 'rocket' });
    expect($('mp-killfeed').said).toContain('대전차 로켓');
    expect(sounds('kill')).toHaveLength(1);
  });
  it('목표로 이기면 결과 칸에 모드와 전장이 적힌다', async () => {
    await battle('at');
    for (const t of room.tanks!.slice(1)) Object.assign(t, { alive: false, hp: 0, downAt: Date.now() });
    flow(300);
    expect([room.phase, state().phase]).toEqual(['ended', 'ended']);
    expect($('mp-result-map').textContent).toBe('탱크저지 · 돌파로 · 판 끝');
  });
  it('다시 하면 전차와 로켓과 명령이 처음으로 돌아온다', async () => {
    await battle('at');
    stand(-20, 12);
    press('KeyV');
    press('Digit1');
    flow(300);
    for (const t of room.tanks!.slice(1)) Object.assign(t, { alive: false, hp: 0, downAt: Date.now() });
    flow(300);
    $('mp-again').fire('click');
    serve();
    $('mp-start').fire('click');
    flow(RULES.countdownMs + 600);
    expect(room.phase).toBe('playing');
    expect(state()).toMatchObject({ rockets: 2, order: 'hold', op: 'at' });
    expect(drawn.tanks.every((t) => t.alive)).toBe(true);
  });
  it('방에서 나왔다 맵 방에 들어가면 전술 모드의 흔적이 없다', async () => {
    await battle();
    ride();
    mp.close();
    room = makeRoom('ABCD', Date.now());
    [mine, foe, log] = [makeSession(), makeSession(), []];
    await lobby();
    $('mp-start').fire('click');
    flow(RULES.countdownMs + 300);
    expect('op' in roomInfo(room, Date.now())).toBe(false);
    expect([$('mp-game').dataset.op, mp.debug.tanks(), mp.debug.bots(), state().tank]).toEqual(['', [], [], null]);
  });
});
