import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Sound } from '../src/audio';
import { MP_HTTP } from '../src/mp/config';
import { GUN_IDS, GUNS, type GunId } from '../src/mp/loadout';
import { MAPS } from '../src/mp/maps2';
import { encode, type ClientMsg, type ServerMsg } from '../src/mp/protocol';
import { applyMessage, buildSnap, makeRoom, makeSession, RULES, tickRound, validateMsg, type Out, type Room, type Session } from '../src/mp/roomcore';
import { MpSession } from '../src/mp/session';
import { OPEN, place } from './v250-room';

/* 그림만 가짜다. 규칙은 진짜 서버의 것(roomcore)이 답한다. */
const drawn = vi.hoisted(() => ({ calls: [] as [string, ...unknown[]][], eye: null as unknown as Record<string, unknown>, map: undefined as unknown, made: 0 }));
vi.mock('../src/view/mp/arena', () => ({
  ArenaView: class {
    camera = { fov: 74 };
    stats = { calls: 0, triangles: 0 };
    constructor(_c: unknown, _t: unknown, _m: unknown, map: unknown) {
      drawn.map = map;
      drawn.made++;
    }
    draw = (_dt: number, eye: Record<string, unknown>): void => void (drawn.eye = eye);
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
/** 옛 서버는 새 메시지를 모른다 */
let old: boolean;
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
    if (old && ['map', 'gear', 'strike', 'reload', 'throw'].includes(m.t)) say({ t: 'error', code: 'bad_msg' });
    else deliver(applyMessage(room, mine, Date.now(), validateMsg(JSON.stringify(m))!), 'me');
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
const press = (code: string): void => win.fire('keydown', { code });
const lift = (code: string): void => win.fire('keyup', { code });

beforeEach(() => {
  vi.useFakeTimers({ now: 1_000_000, toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'Date', 'performance'] });
  [els, win, heard, log, raf, old] = [new Map(), new El('window'), [], [], null, false];
  Object.assign(drawn, { calls: [], eye: null, map: undefined, made: 0 });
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
/** 마주 보고 선 판. 나는 상대의 가슴을 겨눈다. */
async function battle(gun: GunId = 'rifle'): Promise<void> {
  await lobby();
  if (gun !== 'rifle') $(`mp-gun-${gun}`).fire('click');
  $('mp-start').fire('click');
  flow(RULES.countdownMs + 100);
  face();
}
function face(): void {
  const spots = OPEN[room.map ?? 'yard'];
  place(me(), spots[me().team]!, Date.now());
  place(him(), spots[him().team]!, Date.now());
  say({ t: 'fix', x: me().x, y: 0, z: me().z });
  flow(400);
  mp.debug.aimAt(foe.id!);
}

describe('로비', () => {
  it('첫 사람이 방장이고 기본 맵이 저절로 정해진다', async () => {
    await lobby();
    expect(sent('map')).toEqual([{ t: 'map', map: 'yard' }]);
    expect(state()).toMatchObject({ map: 'yard', mapName: '참호 마당', host: mine.id });
    expect([$('mp-map-yard').attrs['aria-pressed'], $('mp-map-cross').attrs['aria-pressed'], $('mp-map-cross').disabled]).toEqual(['true', 'false', false]);
    expect($('mp-setup').hidden).toBe(false);
  });
  it('방장은 맵을 바꾸고, 다음 방에서도 그 맵으로 연다', async () => {
    await lobby();
    $('mp-map-cross').fire('click');
    serve();
    expect([room.map, state().mapName, $('mp-map-cross').attrs['aria-pressed']]).toEqual(['cross', '콘크리트 교차로', 'true']);
    mp.close();
    room = makeRoom('ABCD', Date.now());
    [mine, foe, log] = [makeSession(), makeSession(), []];
    await lobby();
    expect(sent('map')).toEqual([{ t: 'map', map: 'cross' }]);
  });
  it('방장이 아니면 맵 단추가 잠기고 누가 고르는지 적힌다', async () => {
    await lobby('foe');
    expect(sent('map')).toEqual([]);
    foeSays({ t: 'map', map: 'cross' });
    serve();
    expect([$('mp-map-yard').disabled, $('mp-map-cross').disabled]).toEqual([true, true]);
    expect($('mp-map-note').textContent).toContain('상대');
    expect(mp.debug.setMap('yard')).toBe(true);
    serve();
    expect(room.map).toBe('cross');
  });
  it.each(GUN_IDS)('%s를 고르면 방에 남는다', async (id) => {
    await lobby();
    $(`mp-gun-${id}`).fire('click');
    serve();
    expect([me().w, state().players.find((p) => p.id === mine.id)!.w]).toEqual([id, id]);
    expect(GUN_IDS.filter((g) => $(`mp-gun-${g}`).attrs['aria-pressed'] === 'true')).toEqual([id]);
  });
  it('세는 동안에는 맵이 잠기고 총은 바꿀 수 있다', async () => {
    await lobby();
    $('mp-start').fire('click');
    flow(200);
    expect($('mp-map-cross').disabled).toBe(true);
    $('mp-gun-smg').fire('click');
    serve();
    expect(me().w).toBe('smg');
  });
  it('없는 맵과 없는 총은 보내지 않는다', async () => {
    await lobby();
    log = [];
    expect([mp.debug.setMap('moon' as never), mp.debug.gear('laser' as never)]).toEqual([false, false]);
    serve();
    expect(log).toEqual([]);
  });
});

describe('옛 서버의 방', () => {
  it('한 번만 물어보고 옛 규칙으로 논다', async () => {
    old = true;
    await lobby();
    flow(500);
    expect(sent('map')).toHaveLength(1);
    expect($('mp-setup').hidden).toBe(true);
    $('mp-start').fire('click');
    flow(RULES.countdownMs + 300);
    expect([drawn.map, $('mp-game').dataset.map]).toEqual([undefined, '']);
    expect(state()).toMatchObject({ map: null, loadout: null, motion: null, battle: true });
    expect(Object.keys(sent('state')[0]!).sort()).toEqual(['pitch', 't', 'x', 'yaw', 'z']);
    press('Digit4');
    press('Space');
    flow(300);
    expect(sent('gear')).toEqual([]);
    win.fire('mousedown', { button: 0 });
    flow(300);
    expect(sent('fire').length).toBeGreaterThan(0);
    expect(sent('strike')).toEqual([]);
  });
});

describe('싸움', () => {
  it('맵과 총과 자리가 화면에 넘어간다', async () => {
    await battle('dmr');
    expect(drawn.map).toBe('yard');
    expect($('mp-game').attrs['aria-label']).toBe('참호 마당 전투');
    expect(drawn.eye).toMatchObject({ y: 0, grip: { id: 'dmr', ads: 0, zoom: 1, reload: null } });
    expect(state().loadout).toEqual({ gun: 'dmr', mag: 7, left: 35, reload: null, nades: 2 });
    expect([$('mp-gun-name').textContent, $('mp-mag').textContent, $('mp-left').textContent, $('mp-nades').textContent, $('mp-nade-count').textContent]).toEqual(['정밀소총', '7', '/ 35', '수류탄 2', '2']);
  });
  it.each(GUN_IDS)('%s: 우클릭으로 조준하면 배율만큼 좁아지고, 떼면 돌아온다', async (id) => {
    await battle(id);
    win.fire('mousedown', { button: 2 });
    flow(400);
    const zoom = (): number => (drawn.eye.grip as { zoom: number }).zoom;
    expect(zoom()).toBeCloseTo(GUNS[id].zoom, 6);
    expect($('mp-game').dataset.sight).toBe(id === 'dmr' ? 'scope' : 'dot');
    expect(me().a).toBe(true);
    win.fire('mouseup', { button: 2 });
    flow(400);
    expect([zoom(), $('mp-game').dataset.sight, me().a]).toEqual([1, '', false]);
  });
  it('쏘면 탄이 줄고 상대가 다치고 흰 표시가 뜬다', async () => {
    await battle();
    win.fire('mousedown', { button: 2 });
    flow(300);
    mp.debug.aimAt(foe.id!);
    win.fire('mousedown', { button: 0 });
    flow(32);
    win.fire('mouseup', { button: 0 });
    flow(50);
    expect(him().hp).toBe(74);
    expect([$('mp-hitmark').dataset.kind, $('mp-hitmark').flashes, $('mp-mag').textContent]).toEqual(['body', 1, '29']);
    expect([sounds('gun'), sounds('casing'), sounds('hit')]).toEqual([[['rifle']], [['rifle']], [[false]]]);
    expect(drawn.calls.filter((c) => c[0] === 'fire')).toHaveLength(1);
    expect(sent('strike')[0]).not.toHaveProperty('dmg');
  });
  it('정밀소총 머리 한 발: 노란 표시, 붉은 표시, 처치 소리, 킬피드', async () => {
    await battle('dmr');
    mp.debug.ads(true);
    flow(400);
    mp.debug.aimAt(foe.id!, true);
    expect(mp.debug.fire()).toBe(foe.id);
    serve();
    expect(him().alive).toBe(false);
    expect([$('mp-hitmark').dataset.kind, $('mp-killmark').flashes]).toEqual(['head', 1]);
    expect([sounds('hit'), sounds('kill')]).toEqual([[[true]], [[true]]]);
    expect($('mp-killfeed').children[0]!.said).toMatch(/정밀소총 · 헤드샷 ▸상대$/);
    expect(state().streak).toBe(1);
    expect($('mp-streak').hidden).toBe(true);
  });
  it('잇달아 쓰러뜨리면 배너가 1.5초 뜬다', async () => {
    await battle('dmr');
    const kill = (): void => {
      him().hp = 1;
      him().alive = true;
      flow(150);
      mp.debug.aimAt(foe.id!);
      Object.assign(me().kit!, { fireAt: 0 });
      mp.debug.fire();
      flow(48);
    };
    mp.debug.ads(true);
    flow(400);
    kill();
    flow(600);
    kill();
    expect([$('mp-streak').textContent, $('mp-streak').hidden]).toEqual(['더블킬', false]);
    flow(600);
    kill();
    expect([$('mp-streak').textContent, sounds('streak')]).toEqual(['트리플킬', [[2], [3]]]);
    flow(1600);
    expect($('mp-streak').hidden).toBe(true);
    for (let i = 0; i < 2; i++) {
      flow(4500);
      kill();
    }
    expect([$('mp-streak').textContent, state().streak, sounds('winstreak')]).toEqual(['5연속 처치', 5, [[]]]);
  });
  it('킬피드는 네 줄까지다', async () => {
    await battle();
    for (let i = 0; i < 7; i++) say({ t: 'down', id: foe.id!, by: mine.id!, w: 'smg' });
    expect($('mp-killfeed').children).toHaveLength(4);
    expect($('mp-killfeed').children[3]!.said).toContain('기관단총 ▸');
  });
  it('빈 탄창은 딸깍할 뿐 저절로 장전하지 않는다', async () => {
    await battle('pistol');
    for (let i = 0; i < 13; i++) {
      win.fire('mousedown', { button: 0 });
      flow(100);
      win.fire('mouseup', { button: 0 });
      flow(100);
    }
    flow(2000);
    expect([state().loadout!.mag, sounds('dry').length, sent('reload').length, $('mp-gun-name').textContent]).toEqual([0, 1, 0, '탄창 빔']);
    press('KeyR');
    flow(600);
    expect(state().loadout!.reload).toBeCloseTo(0.5, 1);
    expect([$('mp-gun-name').textContent, sounds('reload')]).toEqual(['재장전 중', [['smg', 1.2]]]);
    flow(800);
    expect([state().loadout!.mag, state().loadout!.left, me().kit!.reloadAt > 0]).toEqual([12, 48, true]);
  });
  it.each(GUN_IDS)('숫자키로 %s를 든다', async (id) => {
    await battle(id === 'rifle' ? 'smg' : 'rifle');
    press(`Digit${GUN_IDS.indexOf(id) + 1}`);
    flow(400);
    expect([state().loadout!.gun, me().w, me().kit!.w, $('mp-ammo').dataset.w]).toEqual([id, id, id, id]);
    expect(sounds('swap')).toHaveLength(1);
  });
  it('Space로 뛰고, 서버와 상대가 그 높이를 안다', async () => {
    await battle();
    press('Space');
    flow(320);
    expect(state().motion!.y).toBeGreaterThan(0.7);
    expect(me().y).toBeGreaterThan(0.7);
    expect(buildSnap(room, Date.now()).more!.some((r) => r[0] > 0.7)).toBe(true);
    flow(900);
    expect([state().motion!.y, me().y, sounds('jump').length]).toEqual([0, 0, 1]);
  });
  it('C로 앉고, Shift로 달리면 일어선다', async () => {
    await battle();
    press('KeyC');
    flow(400);
    expect([state().motion!.crouch, me().c, $('mp-crouch').attrs['aria-pressed']]).toEqual([true, true, 'true']);
    press('ShiftLeft');
    press('KeyW');
    flow(500);
    expect(state().motion).toMatchObject({ crouch: false, sprint: true });
    expect(me().s).toBe(true);
    lift('KeyW');
    lift('ShiftLeft');
    flow(300);
    expect(me().s).toBe(false);
  });
  it('G로 던진 수류탄이 구르고 터지고, 가까운 상대가 쓰러진다', async () => {
    await battle();
    press('KeyG');
    flow(500);
    expect([state().loadout!.nades, mp.debug.nades().length, sounds('throwIt').length]).toEqual([1, 1, 1]);
    const lob = room.nades![0]!;
    Object.assign(lob, { x: him().x - 1, y: 0.1, z: him().z });
    flow(2400);
    expect([mp.debug.nades(), him().alive, sounds('explosion').length]).toEqual([[], false, 1]);
    expect(drawn.calls.filter((c) => c[0] === 'boom')).toHaveLength(1);
    expect($('mp-killfeed').said).toContain('수류탄 ▸');
  });
  it('화면에서 구르는 자리와 서버가 정한 폭발 자리가 같다', async () => {
    await battle();
    mp.debug.lookAt(0.4, 0.2);
    press('KeyG');
    serve();
    const { x, y, z } = room.nades![0]!;
    while (mp.debug.nades()[0]!.fuse > 0.02) flow(16);
    const g = mp.debug.nades()[0]!;
    expect(Math.hypot(g.x - x, g.y - y, g.z - z)).toBeLessThan(0.35);
  });
  it('상대가 쏘면 그 총의 소리가 나고, 맞으면 쏜 쪽을 가리킨다', async () => {
    await battle();
    mp.debug.lookAt(-Math.PI / 2, 0);
    foeSays({ t: 'gear', w: 'shotgun' });
    flow(400);
    heard = [];
    foeSays({ t: 'strike', x: him().x, y: 0, z: him().z, dx: Math.sign(me().x - him().x), dy: 0, dz: 0, hits: [[mine.id!, 0, 4]] });
    expect(sounds('gun')[0]![0]).toBe('shotgun');
    expect(drawn.calls.find((c) => c[0] === 'volley3')![3]).toHaveLength(9);
    expect(me().hp).toBeLessThan(100);
    expect(parseFloat($('mp-hurt').vars['--from']!)).toBeCloseTo(0, 0);
    expect(sounds('hurt')).toHaveLength(1);
  });
  it('수류탄에 다치면 터진 쪽을 가리킨다', async () => {
    await battle();
    mp.debug.lookAt(-Math.PI / 2, 0);
    say({ t: 'boom', id: 9, x: me().x, y: 0.1, z: me().z + 3 });
    say({ t: 'hit', by: foe.id!, to: mine.id!, dmg: 30, hp: 70, w: 'nade' });
    expect(Math.abs(parseFloat($('mp-hurt').vars['--from']!))).toBeCloseTo(90, 0);
  });
  it('서버가 돌려보내면 그 자리에 선다', async () => {
    await battle();
    mp.debug.teleport(20, 20);
    flow(200);
    expect([state().motion!.y, mp.debug.at().x, mp.debug.at().z]).toEqual([0, me().x, me().z]);
    expect(me().x).toBeCloseTo(OPEN.yard[me().team]!.x, 1);
  });
  it('쓰러진 동안 고른 총으로 부활한다', async () => {
    await battle();
    Object.assign(me(), { hp: 10 });
    foeSays({ t: 'strike', x: him().x, y: 0, z: him().z, dx: Math.sign(me().x - him().x), dy: 0, dz: 0, hits: [[mine.id!, 0, 1]] });
    expect(me().alive).toBe(false);
    flow(500);
    press('Digit3');
    flow(RULES.respawnMs + 500);
    expect([me().alive, me().kit!.w, state().loadout]).toEqual([true, 'shotgun', { gun: 'shotgun', mag: 6, left: 30, reload: null, nades: 2 }]);
    expect(MAPS.yard.spawns[me().team]).toContainEqual({ x: me().x, z: me().z });
  });
  it('로비에 나갔다 와도 쓰던 탄창 그대로다', async () => {
    await battle();
    mp.debug.fire();
    flow(50);
    $('mp-pause-quit').fire('click');
    expect(state().battle).toBe(false);
    $('mp-start').fire('click');
    flow(100);
    expect([state().battle, state().loadout!.mag, me().kit!.mags[0]]).toEqual([true, 29, 29]);
  });
  it('조작이 멎으면 조준과 질주도 풀린다', async () => {
    await battle();
    win.fire('mousedown', { button: 2 });
    press('ShiftLeft');
    flow(200);
    win.fire('blur');
    flow(500);
    expect(state().motion).toMatchObject({ ads: 0, sprint: false });
  });
  it('예전 상태의 열쇠와 새 열쇠가 함께 있다', async () => {
    await battle();
    for (const k of ['phase', 'code', 'conn', 'reason', 'seq', 'you', 'players', 'scores', 'timeLeft', 'countdown', 'winner', 'pingMs', 'battle', 'map', 'mapName', 'host', 'loadout', 'motion', 'streak']) expect(state(), k).toHaveProperty(k);
  });
});

describe('손가락', () => {
  const touch = (id: string, ev = 'pointerdown'): void => $(id).fire(ev, { pointerType: 'touch', pointerId: 7, clientX: 0, clientY: 0 });
  it('조준은 누르는 동안만이고, 끌면 시점이 돈다', async () => {
    await battle();
    const yaw = mp.debug.at().yaw;
    touch('mp-ads');
    flow(300);
    expect(state().motion!.ads).toBe(1);
    $('mp-ads').fire('pointermove', { pointerId: 7, clientX: 40, clientY: 0 });
    expect(mp.debug.at().yaw).not.toBe(yaw);
    touch('mp-ads', 'pointerup');
    flow(300);
    expect(state().motion!.ads).toBe(0);
  });
  it('점프·앉기·질주·재장전·수류탄·무기 단추', async () => {
    await battle();
    touch('mp-jump');
    flow(200);
    expect(state().motion!.grounded).toBe(false);
    flow(900);
    touch('mp-crouch');
    flow(300);
    expect(state().motion!.crouch).toBe(true);
    touch('mp-crouch');
    touch('mp-sprint');
    expect($('mp-sprint').attrs['aria-pressed']).toBe('true');
    mp.debug.fire();
    flow(200);
    touch('mp-reload');
    expect(state().loadout!.reload).not.toBeNull();
    touch('mp-swap');
    flow(400);
    expect(state().loadout!.gun).toBe('smg');
    touch('mp-nade');
    flow(50);
    expect(state().loadout!.nades).toBe(1);
  });
});
