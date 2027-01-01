import type { Sound } from '../audio';
import { stepGrenade, type Grenade } from '../core/explosion';
import { bearing, KillStreak, streakLabel, WIN_STREAK } from '../core/feedback';
import { clamp, damp, lerp, mulberry32, wrapAngle, yawTo, type Vec3 } from '../core/math';
import { groundUnder, makeBody, PHYS, type Body } from '../core/physics';
import type { Solids } from '../core/solids';
import { drag, tap } from '../ui/tap';
import { ArenaView, type Seen } from '../view/mp/arena';
import type { MpClient, MpPlayer, MpTank } from './client';
import { COOPS } from './coop';
import { CoopPlay, type AllyDown } from './coopplay';
import type { Pose } from './interp';
import { gunOfKey, GUNS, leftOf, magOf, nextGun, pull, toss, type GunId } from './loadout';
import type { MapDef } from './maps2';
import { aimOf, castShot, clock, eyeOf, GUN, makeLocal, resultText, scoreText, walk, type Shot } from './match';
import { eyeAt, tall, volley, type Body3 } from './motion';
import { causeName, type WarCause } from './ops';
import { TEAM_NAMES, type AmmoInfo, type ServerMsg, type TeamNo } from './protocol';
import { HALF, MAX_PLAYERS, RULES } from './roomcore';
import { runs, Soldier } from './soldier';
import { isBot, ORDERS, type Order } from './squad';
import { TANK } from './tank';
import { fieldOf } from './war';
import { WarPlay, type Named } from './warplay';

const $ = <T extends HTMLElement>(id: string): T => document.getElementById(id) as T;
const MOUSE_SENS = 0.0021;
const TOUCH_SENS = 0.0062;
const STICK_R = 48;
const MAX_PITCH = 1.5;
const FEED_MS = 5000;
const BANNER_MS = 1500;
/** 땅에 닿기 직전에 누른 점프도 받아 준다(ms) */
const HOP_MS = 140;
/** 쏜 사람이 아니라 터진 쪽을 가리키는 것 */
const BLASTS: readonly WarCause[] = ['nade', 'cannon', 'rocket'];
const CONN = { idle: '끊김', connecting: '연결 중', connected: '연결됨', reconnecting: '재접속 중', lost: '끊김', closed: '끊김' } as const;
const put = (el: HTMLElement, text: string): void => {
  if (el.textContent !== text) el.textContent = text;
};

interface Flying extends Grenade {
  id: number;
}
/** 맵이든 전술 모드의 전장이든, 화면이 쓰는 만큼 */
type Ground = Pick<MapDef, 'name' | 'half'> & { solids: Solids };
/** 한 판의 화면과 조작. 맵을 고른 방은 soldier가 움직이고, 옛 서버의 방은 match의 평지 규칙으로 논다. 체력과 점수는 서버가 정한다. */
export class MpGame {
  readonly dialog = $<HTMLDialogElement>('mp-game');
  private readonly pauseBox = $<HTMLDialogElement>('mp-pause');
  private readonly resultBox = $<HTMLDialogElement>('mp-result');
  private readonly hud = { hp: $('mp-hp'), bar: $('mp-hp-bar'), score: $('mp-score'), timer: $('mp-timer'), ping: $('mp-ping'), conn: $('mp-conn'), feed: $('mp-killfeed'), down: $('mp-down'), wait: $('mp-reconnect'), hit: $('mp-hitmark'), hurt: $('mp-hurt'), team: $('mp-team') };
  private readonly kitHud = { box: $('mp-ammo'), name: $('mp-gun-name'), mag: $('mp-mag'), left: $('mp-left'), bar: $('mp-reload-bar'), nades: $('mp-nades'), badge: $('mp-nade-count'), streak: $('mp-streak'), cross: $('mp-cross'), kill: $('mp-killmark') };
  private view: ArenaView | null = null;
  private readonly soldier = new Soldier(mulberry32(Date.now()));
  private local: Body = makeLocal(0, 0);
  private yaw = 0;
  private pitch = 0;
  private readonly keys = new Set<string>();
  private stick = { x: 0, y: 0 };
  private firing = false;
  private aiming = false;
  private sprint = false;
  private hopAt = -Infinity;
  /** 눈이 발보다 높은 만큼. 앉고 설 때 부드럽게 따라간다. */
  private brow = 0;
  private flying: Flying[] = [];
  private boomAt: Vec3 | null = null;
  private readonly combo = new KillStreak();
  /** 쓰러지지 않고 이어 온 처치 수 */
  private run = 0;
  private bannerAt = -Infinity;
  /** 자리를 잡아 둔 판. 로비에 나갔다 와도 하던 대로 잇는다. */
  private placed = 0;
  private stock: AmmoInfo | null = null;
  private shotAt = 0;
  private downAt = 0;
  private fall = 0;
  private walked = 0;
  private last = 0;
  private raf = 0;
  /** 화면이 열려 있는 동안만 듣는 것들을 한꺼번에 뗀다 */
  private ears: AbortController | null = null;
  /** 전술 모드의 손과 표시. 그 밖의 방에서는 null이라 아무 일도 하지 않는다. */
  private war: WarPlay | null = null;
  /** 협동 작전의 부활과 표시. war와 함께 있다. */
  private coop: CoopPlay | null = null;
  /** 남마다의 걸음과 쓰러진 정도 */
  private readonly gait = new Map<string, { x: number; z: number; step: number; fall: number }>();

  /** guard: 창을 여닫은 뒤 뒤로가기 기록을 맞춘다 */
  constructor(private readonly client: MpClient, private readonly sound: Sound, private readonly mobile: boolean, private readonly guard: () => void, leave: () => void) {
    const on = (id: string, f: () => void): void => $(id).addEventListener('click', () => {
      sound.ui();
      f();
    });
    tap($('mp-pause-open'), () => this.pause());
    on('mp-resume', () => this.pauseBox.close());
    on('mp-pause-quit', () => this.exit());
    on('mp-again', () => {
      client.again();
      this.exit();
    });
    on('mp-next', () => {
      client.next();
      this.exit();
    });
    on('mp-result-quit', leave);
    this.pauseBox.addEventListener('close', () => this.dialog.open && this.client.room?.phase === 'playing' && this.lock());
    // 결과를 덮으면 방 로비다
    this.resultBox.addEventListener('close', () => this.exit());
    this.dialog.addEventListener('close', () => !this.dialog.open && this.exit());
    this.touchControls();
  }

  /** 방장이 고른 맵. 옛 서버의 방이면 null. */
  private get map(): Ground | null {
    const { room } = this.client;
    return room?.map ? fieldOf(room) : null;
  }
  private get body(): Body {
    return this.map ? this.soldier.body : this.local;
  }
  /** 고른 총. 부활해도, 다음 방에서도 이 총을 든다. */
  get gun(): GunId {
    return this.soldier.kit.w;
  }
  get open(): boolean {
    return this.dialog.open;
  }
  private get paused(): boolean {
    return this.pauseBox.open;
  }
  private get team(): TeamNo {
    return this.client.you?.team ?? 0;
  }
  private get live(): boolean {
    return !!this.view && this.client.room?.phase === 'playing' && !!this.client.me?.alive;
  }
  /** 두 발로 서 있다. 전차 안에서는 총도 수류탄도 쓰지 못한다. */
  private get onFoot(): boolean {
    return this.live && !this.war?.ride;
  }

  enter(): void {
    const { me, room } = this.client;
    if (this.open || !me) return;
    this.dialog.dataset.map = room?.map ?? '';
    // 협동 작전도 전차와 로켓을 쓴다. 표시의 자리는 전술 모드의 규칙을 함께 따른다.
    this.dialog.dataset.op = room?.op ?? (room?.coop ? 'coop' : '');
    this.dialog.dataset.coop = room?.coop ?? '';
    this.war = room?.op || room?.coop ? new WarPlay(this.client, this.sound) : null;
    this.coop = room?.coop ? new CoopPlay(this.client) : null;
    this.dialog.setAttribute('aria-label', `${this.map?.name ?? '참호 마당'} 전투`);
    this.dialog.showModal();
    this.guard();
    try {
      this.view = new ArenaView($<HTMLCanvasElement>('mp-view'), me.team, this.mobile, room?.map, room?.op, room?.coop);
    } catch (e) {
      // 그림을 그릴 수 없는 기기다. 방에는 남는다.
      console.warn(e);
      return this.exit();
    }
    const { stock } = this;
    if (!this.map || this.placed !== room!.roundEnd) this.stand(me);
    if (stock) this.refill(stock);
    this.fall = me.alive ? 0 : 1;
    this.flying = [];
    this.bannerAt = -Infinity;
    this.gait.clear();
    this.hud.feed.replaceChildren();
    this.sound.hush(false);
    this.listen();
    this.view.resize();
    this.lock();
    this.last = performance.now();
    this.raf = requestAnimationFrame(this.frame);
  }
  /** 방 로비로 돌아간다. 방에는 그대로 남는다. */
  exit(): void {
    for (const d of [this.resultBox, this.pauseBox, this.dialog]) if (d.open) d.close();
    this.teardown();
    this.guard();
  }
  /** 여러 번 불려도 된다. 창의 close 소식은 한 박자 늦게 온다. */
  private teardown(): void {
    if (!this.view) return;
    cancelAnimationFrame(this.raf);
    this.ears?.abort();
    this.ears = null;
    this.view.dispose();
    this.view = null;
    this.war?.quiet();
    this.release();
    this.sound.hush(true);
    if (document.pointerLockElement === this.dialog) document.exitPointerLock();
  }
  private pause(): void {
    if (this.paused || this.resultBox.open || !this.open) return;
    this.release();
    if (document.pointerLockElement) document.exitPointerLock();
    this.pauseBox.showModal();
    this.guard();
  }
  private stand(p: { x: number; z: number; y?: number }): void {
    this.local = makeLocal(p.x, p.z);
    this.soldier.stand(p);
    this.war?.fresh();
    this.stock = null;
    this.placed = this.client.room?.roundEnd ?? 0;
    this.brow = 1.62;
    this.aiming = this.sprint = false;
    [this.yaw, this.pitch, this.fall] = [this.facing, 0, 0];
  }

  /** 시작 자리에서 보는 쪽 */
  private get facing(): number {
    const { room } = this.client;
    return room?.coop ? COOPS[room.coop].yaw : this.team ? Math.PI / 2 : -Math.PI / 2;
  }
  private refill({ mags, left, nades }: AmmoInfo): void {
    Object.assign(this.soldier.kit, { mags, left, nades });
    this.stock = null;
  }
  /** 총을 고른다. 싸우는 중이면 바꿔 들고, 아니면 다음에 그 총으로 선다. */
  equip(w: GunId): boolean {
    const { soldier } = this;
    if (w === this.gun || this.war?.ride) return false;
    if (this.live) {
      soldier.swap(w, performance.now());
      this.sound.swap();
    } else soldier.kit.w = w;
    if (this.map) this.client.gear(w);
    return true;
  }
  reload(): boolean {
    if (!this.onFoot || !this.map || !this.soldier.reload(performance.now())) return false;
    this.sound.reload(this.soldier.gun.id, this.soldier.gun.reload);
    return this.client.reload();
  }
  toss(): boolean {
    if (!this.onFoot || !this.map || !toss(this.soldier.kit, performance.now())) return false;
    this.sound.throwIt();
    this.view!.threw();
    // 수류탄은 서버가 모두에게 띄운다
    return this.client.toss(this.soldier.aim(this.yaw, this.pitch));
  }
  jump(): void {
    this.hopAt = performance.now();
  }
  crouch(on = !this.soldier.crouch): void {
    if (this.onFoot) this.soldier.crouch = on;
  }
  aimDown(on: boolean): void {
    this.aiming = on;
  }
  dash(on = !this.sprint): void {
    this.sprint = on;
    $('mp-sprint').setAttribute('aria-pressed', String(on));
  }

  /* ---------- 전술 모드의 손 ---------- */
  /** 곁의 우리 전차에 타거나, 탄 전차에서 내린다. 그 전차의 id나 null. */
  board(): string | null {
    return this.live && this.war ? this.war.board(this.body) : null;
  }
  /** 협동 작전: 곁에 쓰러진 동료를 살린다. 그 사람의 id나 null. */
  revive(): string | null {
    return this.onFoot && this.coop ? this.coop.revive(this.body) : null;
  }
  order(o: Order): boolean {
    return this.client.room?.phase === 'playing' && !!this.war?.command(o);
  }
  rocket(): boolean {
    return this.live && !!this.war?.rocket(this.soldier.aim(this.yaw, this.pitch));
  }
  cannon(): boolean {
    return this.live && !!this.war?.cannon(this.soldier.aim(this.yaw, this.pitch));
  }
  /** 전술 모드의 글쇠. 1~3은 무기가 아니라 분대 명령이다. 협동 작전에는 명령이 없고, E는 부활이 먼저다. */
  private warKey(code: string): boolean {
    const n = /^Digit([1-5])$/.exec(code)?.[1];
    if (n && !this.coop) {
      if (ORDERS[+n - 1]) this.order(ORDERS[+n - 1]!);
    } else if (code === 'KeyE') this.revive() ?? this.board();
    else if (code === 'KeyV') this.rocket();
    else if (code === 'KeyQ') this.equip(nextGun(this.gun));
    else return false;
    return true;
  }

  /* ---------- 조작 ---------- */
  private lock(): void {
    if (document.body.classList.contains('touch') || document.pointerLockElement === this.dialog) return;
    // 거부돼도(손동작 없이 열렸거나 Esc 직후) 화면을 누르면 다시 건다
    try {
      (this.dialog.requestPointerLock() as unknown as Promise<void> | undefined)?.catch?.(() => {});
    } catch {
      /* 미지원 환경 */
    }
  }
  private release(): void {
    this.keys.clear();
    this.firing = this.aiming = false;
    this.hopAt = -Infinity;
    this.dash(false);
    this.stick = { x: 0, y: 0 };
  }
  private turn(dx: number, dy: number): void {
    if (this.paused || this.resultBox.open) return;
    const k = this.map ? this.soldier.sense : 1;
    this.yaw = wrapAngle(this.yaw - dx * k);
    this.pitch = clamp(this.pitch - dy * k, -MAX_PITCH, MAX_PITCH);
  }
  private listen(): void {
    this.ears = new AbortController();
    const on = <K extends keyof WindowEventMap>(ev: K, f: (e: WindowEventMap[K]) => void): void => addEventListener(ev, f, { signal: this.ears!.signal });
    const touch = (): boolean => document.body.classList.contains('touch');
    let [locked, lockedAt] = [false, 0];
    on('keydown', (e) => {
      if (this.paused || this.resultBox.open) return;
      // 창이 닫히기 전에 먼저 받아 일시정지로 돌린다
      if (e.code === 'Escape') {
        e.preventDefault();
        return this.pause();
      }
      this.keys.add(e.code);
      if (!e.repeat && this.map) this.key(e.code);
      if (e.ctrlKey || ['Space', 'Tab', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(e.code)) e.preventDefault();
    });
    on('keyup', (e) => this.keys.delete(e.code));
    on('blur', () => this.release());
    on('resize', () => this.view?.resize());
    on('mousedown', (e) => {
      if (touch() || ![0, 2].includes(e.button) || this.paused || this.resultBox.open || (e.target as Element).closest('button')) return;
      this.lock();
      if (e.button) this.aiming = true;
      else this.firing = true;
    });
    on('mouseup', (e) => {
      if (touch()) return;
      if (e.button === 2) this.aiming = false;
      else if (!e.button) this.firing = false;
    });
    on('contextmenu', (e) => e.preventDefault());
    // 한 번 굴린 것이 여러 소식으로 온다
    let rolledAt = 0;
    on('wheel', () => {
      if (!this.war || touch() || this.paused || this.resultBox.open || performance.now() - rolledAt < 180) return;
      rolledAt = performance.now();
      this.equip(nextGun(this.gun));
    });
    on('mousemove', (e) => {
      // 잠금 직후와 커서 재배치로 튀는 값은 손의 움직임이 아니다
      if (touch() || performance.now() - lockedAt < 120 || Math.hypot(e.movementX, e.movementY) > 400) return;
      this.turn(e.movementX * MOUSE_SENS, e.movementY * MOUSE_SENS);
    });
    document.addEventListener('pointerlockchange', () => {
      const now = document.pointerLockElement === this.dialog;
      // 잠금 중의 Esc는 글쇠로 오지 않고 잠금만 풀린다
      if (locked && !now) this.pause();
      if (now) lockedAt = performance.now();
      locked = now;
    }, { signal: this.ears.signal });
  }
  private key(code: string): void {
    if (this.war && this.warKey(code)) return;
    const w = gunOfKey(code);
    if (w) this.equip(w);
    else if (code === 'KeyR') this.reload();
    else if (code === 'KeyG') this.toss();
    else if (code === 'KeyC') this.crouch();
    else if (code === 'Space') this.jump();
  }
  private touchControls(): void {
    const look = (_: PointerEvent, dx: number, dy: number): void => this.turn(dx * TOUCH_SENS, dy * TOUCH_SENS);
    drag($('mp-look'), () => {}, look, () => {});
    const base = $('mp-stick');
    const knob = base.firstElementChild as HTMLElement;
    const move = (e: PointerEvent): void => {
      const r = base.getBoundingClientRect();
      const [x, y] = [(e.clientX - r.left - r.width / 2) / STICK_R, (e.clientY - r.top - r.height / 2) / STICK_R];
      const l = Math.max(1, Math.hypot(x, y));
      this.stick = Math.hypot(x, y) < 0.14 ? { x: 0, y: 0 } : { x: x / l, y: y / l };
      knob.style.transform = `translate(${(x / l) * STICK_R}px, ${(y / l) * STICK_R}px)`;
    };
    drag(base, move, move, () => {
      this.stick = { x: 0, y: 0 };
      knob.style.transform = '';
    });
    const fire = $('mp-fire');
    drag(fire, () => {
      fire.classList.add('down');
      this.firing = true;
    }, look, () => {
      fire.classList.remove('down');
      this.firing = false;
    });
    const ads = $('mp-ads');
    drag(ads, () => {
      ads.classList.add('down');
      this.aiming = true;
    }, look, () => {
      ads.classList.remove('down');
      this.aiming = false;
    });
    tap($('mp-jump'), () => this.jump());
    tap($('mp-crouch'), () => this.crouch());
    tap($('mp-sprint'), () => this.dash());
    tap($('mp-reload'), () => this.reload());
    tap($('mp-nade'), () => this.toss());
    tap($('mp-swap'), () => this.equip(nextGun(this.gun)));
    tap($('mp-tank'), () => this.board());
    tap($('mp-rocket'), () => this.rocket());
    tap($('mp-revive'), () => this.revive());
    for (const o of ORDERS) tap($(`mp-order-${o}`), () => this.order(o));
  }

  /* ---------- 한 프레임 ---------- */
  private readonly frame = (t: number): void => {
    this.raf = requestAnimationFrame(this.frame);
    const dt = Math.min((t - this.last) / 1000, 0.1);
    this.last = t;
    if (dt <= 0 || !this.view) return;
    const { client, body, map } = this;
    let pace = 0;
    const ride = this.live ? (this.war?.ride ?? null) : null;
    if (ride) this.crew(ride, dt);
    else this.war?.quiet();
    if (this.live && !ride) {
      const [x, z] = [body.x, body.z];
      const go = { ...this.lean(), yaw: this.yaw };
      if (map) this.act(go, this.held('ShiftLeft', 'ShiftRight') > 0, map, dt, t);
      else walk(body, go, dt);
      const gone = Math.hypot(body.x - x, body.z - z);
      pace = Math.min(1, gone / dt / 5.5);
      const dash = !!map && runs(this.soldier);
      if (body.grounded && (this.walked += gone) > (dash ? 2.5 : 2.1)) {
        this.walked = 0;
        this.sound.step(dash, false);
      }
      if (!map) {
        client.state({ x: body.x, z: body.z, yaw: this.yaw, pitch: this.pitch });
        if (this.firing && t - this.shotAt >= GUN.gap * 1000) this.shoot();
      }
    }
    this.fall += ((client.me?.alive === false ? 1 : 0) - this.fall) * damp(7, dt);
    if (map) {
      this.roll(dt, map);
      const { soldier: s } = this;
      const { yaw, pitch } = { yaw: this.yaw + s.kick.yaw, pitch: Math.min(MAX_PITCH, this.pitch + s.kick.pitch) };
      this.brow += ((ride ? TANK.hatch : s.eyeY - body.y) - this.brow) * damp(16, dt);
      const { kit, gun } = s;
      if (this.war) this.view.war(dt, this.war.tanks(), client.goal?.hold ?? 0);
      if (this.coop) this.view.coop(client.goal?.stage ?? 0, client.players.filter((p) => p !== client.me && client.graceOf(p) > 0).map((p) => client.pose(p)));
      const guide = this.coop?.guide;
      const see = guide && client.pose(guide);
      // 탈락하면 살아 있는 동료의 눈으로 본다
      if (see) this.view.draw(dt, { x: see.x, y: see.y ?? 0, z: see.z, yaw: see.yaw, pitch: see.pitch, fall: 0, pace: 0, eyeY: (see.y ?? 0) + tall(see.c ?? 0) - 0.18, seat: true }, this.others(dt).filter((p) => p.id !== guide.id), this.team);
      else this.view.draw(dt, {
        x: body.x, y: body.y, z: body.z, yaw, pitch, fall: this.fall, pace, eyeY: body.y + this.brow, ...(ride && { seat: true }),
        grip: { id: kit.w, ads: s.ads, zoom: lerp(1, gun.zoom, s.ads), reload: s.reloading(t), swap: clamp((kit.readyAt - t) / (gun.swap * 1000), 0, 1), speed: s.speed, sprint: runs(s), grounded: body.grounded, look: { x: wrapAngle(this.yaw - this.seen.yaw), y: this.pitch - this.seen.pitch } },
      }, this.others(dt), this.team);
      this.seen = { yaw: this.yaw, pitch: this.pitch };
    } else this.view.draw(dt, { x: body.x, z: body.z, yaw: this.yaw, pitch: this.pitch, fall: this.fall, pace }, this.others(dt), this.team);
    this.paint();
  };
  private seen = { yaw: 0, pitch: 0 };
  private held(...codes: string[]): number {
    return codes.some((c) => this.keys.has(c)) ? 1 : 0;
  }
  /** 글쇠와 스틱이 미는 쪽: 오른쪽과 앞 */
  private lean(): { mx: number; mz: number } {
    return { mx: this.held('KeyD', 'ArrowRight') - this.held('KeyA', 'ArrowLeft') + this.stick.x, mz: this.held('KeyW', 'ArrowUp') - this.held('KeyS', 'ArrowDown') - this.stick.y };
  }
  /** 전차를 모는 한 프레임. 발사 단추는 주포다. */
  private crew(t: MpTank, dt: number): void {
    const { soldier: s } = this;
    s.ads = 0;
    s.crouch = false;
    this.war!.crew(t, s.body, this.lean(), { yaw: this.yaw, pitch: this.pitch }, dt);
    if (this.firing) this.cannon();
  }
  /** 맵을 고른 방의 한 걸음: 뛰고 앉고 겨누고 쏜다 */
  private act(go: { mx: number; mz: number; yaw: number }, shift: boolean, map: Ground, dt: number, t: number): void {
    const { soldier: s, sound } = this;
    const m = s.step({ ...go, fire: this.firing, ads: this.aiming, sprint: shift || this.sprint, jump: t - this.hopAt < HOP_MS }, dt, t, map.solids);
    this.war?.push(s.body);
    if (m.jumped) {
      this.hopAt = -Infinity;
      sound.jump();
    }
    if (m.landed > 3) sound.land(m.landed);
    this.client.state({ x: s.body.x, y: s.body.y, z: s.body.z, yaw: this.yaw, pitch: this.pitch, c: s.body.crouch, a: s.ads > 0.5, s: runs(s) });
    const r = s.trigger(this.firing, t);
    if (r === 'fire') this.burst(map);
    if (r === 'dry') sound.dry();
  }
  /** 탄창에서 이미 나간 한 발을 쏜다 */
  private burst(map: Ground): string | null {
    const { soldier: s, sound, war } = this;
    const { gun } = s;
    const eye = eyeAt(s.body);
    const { aim, shots, hits, up } = s.fire(this.yaw, this.pitch, this.bodies((p) => p.team === this.team).filter((b) => !war?.screened(eye, b)), map.solids);
    this.view!.fire(war ? war.clip(eye, shots) : shots, gun, s.body);
    sound.gun(gun.id);
    sound.casing(gun.id);
    // 서버는 한 발에 상대 셋까지만 받는다
    this.client.strike(aim, hits.slice(0, MAX_PLAYERS - 1));
    this.lookAt(this.yaw + up.yaw, this.pitch + up.pitch);
    return hits[0]?.[0] ?? null;
  }
  /** 날아가는 수류탄을 서버와 같은 박자로 굴린다 */
  private roll(dt: number, map: Ground): void {
    this.due = Math.min(0.2, this.due + dt);
    for (; this.due >= 1 / 60; this.due -= 1 / 60) for (const g of this.flying) if (g.fuse > 0 && stepGrenade(g, 1 / 60, map.solids)) this.sound.bounce();
    this.view!.nades(this.flying, dt);
  }
  private due = 0;
  private others(dt: number): Seen[] {
    const people = this.client.players.filter((p) => p.id !== this.client.you?.id).map((p): Seen => {
      const pose = this.client.pose(p);
      // 전차에 탄 사람은 해치 위로 몸을 내민다
      const seat = !!this.war?.rides(p);
      if (seat) Object.assign(pose, { y: (pose.y ?? 0) + 1.25, c: 0 });
      let g = this.gait.get(p.id);
      if (!g) this.gait.set(p.id, (g = { x: pose.x, z: pose.z, step: 0, fall: p.alive ? 0 : 1 }));
      const gone = Math.hypot(pose.x - g.x, pose.z - g.z);
      // 스폰으로 옮겨 간 것은 걸음이 아니다
      g.step = gone > 0.004 && gone < 1 && !seat ? g.step + gone * 2.4 : 0;
      g.fall += ((p.alive ? 0 : 1) - g.fall) * damp(p.alive ? 30 : 8, dt);
      [g.x, g.z] = [pose.x, pose.z];
      return { ...pose, id: p.id, name: p.name, team: p.team, alive: p.alive, stride: g.step, fall: g.fall, ...(p.w && !seat && { gun: p.w, run: !!p.s }) };
    });
    return this.war ? [...people, ...this.war.squad(dt)] : people;
  }
  /** 살아 있는 상대. 화면에 그려진 자리에서 맞는다. */
  private marks(skip: (p: MpPlayer) => boolean): { id: string; x: number; z: number }[] {
    return this.client.players.filter((p) => p.alive && !skip(p)).map((p) => {
      const { x, z } = p.id === this.client.you?.id ? this.body : this.client.pose(p);
      return { id: p.id, x, z };
    });
  }
  /** 맵을 고른 방의 과녁: 높이와 앉은 키까지 본다 */
  private bodies(skip: (p: { id: string; team: TeamNo }) => boolean): Body3[] {
    const people = this.client.players.filter((p) => p.alive && !skip(p) && !this.war?.rides(p)).map((p): Body3 => {
      if (p.id === this.client.you?.id) return { ...this.body, id: p.id };
      const { x, y = 0, z, c = 0 } = this.client.pose(p);
      return { id: p.id, x, y, z, height: tall(c) };
    });
    return this.war ? [...people, ...this.war.bodies(skip)] : people;
  }
  /** 한 발 쏜다. 맞힌 사람의 id나 null을 돌려준다. */
  shoot(): string | null {
    if (!this.live) return null;
    if (this.war?.ride) return this.cannon(), null;
    if (this.map) return pull(this.soldier.kit, performance.now()) === 'fire' ? this.burst(this.map) : null;
    this.shotAt = performance.now();
    const d = aimOf({ x: 0, z: 0, yaw: this.yaw, pitch: this.pitch });
    const s = castShot(eyeOf(this.body), d, this.marks((p) => p.team === this.team));
    this.view!.shoot(s);
    this.sound.gun('rifle');
    this.client.fire(d);
    if (s.id && this.client.hit(s.id)) {
      this.sound.hit(false);
      this.flash(this.hud.hit);
    }
    return s.id;
  }
  private flash(el: HTMLElement): void {
    el.getAnimations().forEach((a) => a.cancel());
    el.animate([{ opacity: 1 }, { opacity: 0 }], { duration: el === this.hud.hurt ? 700 : el === this.hud.hit ? 220 : 420, easing: 'ease-out' });
  }

  /* ---------- 서버에서 온 일 ---------- */
  event(m: ServerMsg): void {
    // 로비에 나가 있어도 내 탄약과 자리는 서버를 따라간다
    if (m.t === 'welcome') [this.stock, this.placed] = [m.ammo ?? null, m.room.phase === 'playing' ? this.placed : 0];
    if (m.t === 'respawn' && !this.view && m.id === this.client.you?.id) return this.stand(m);
    if (!this.view) return;
    if ((this.war && this.event4(m, this.war)) || (this.map && this.event3(m, this.map))) return;
    const { client, sound, view } = this;
    const who = (id: string): MpPlayer | undefined => client.players.find((p) => p.id === id);
    const mine = client.you?.id;
    switch (m.t) {
      case 'shot': {
        const p = who(m.id);
        if (!p) return;
        const [from, d] = [eyeOf(client.pose(p)), { x: m.dx, y: m.dy, z: m.dz }];
        const s: Shot = castShot(from, d, this.marks((q) => q.team === p.team));
        view.volley(from, d, s, p.team);
        const [dx, dz] = [from.x - this.body.x, from.z - this.body.z];
        return sound.gun('rifle', Math.max(2, Math.hypot(dx, dz)), Math.sin((bearing(this.yaw, dx, dz) * Math.PI) / 180) * 0.8);
      }
      case 'hit': {
        if (m.to !== mine) return;
        const from = who(m.by);
        const pose = from ? client.pose(from) : this.war?.named(m.by)?.at;
        sound.hurt(m.hp < RULES.hp / 2);
        this.hud.hurt.style.setProperty('--from', `${pose ? bearing(this.yaw, pose.x - this.body.x, pose.z - this.body.z) : 0}deg`);
        return this.flash(this.hud.hurt);
      }
      case 'down': {
        const [p, by] = [who(m.id), who(m.by) ?? this.war?.named(m.by)];
        if (p && by) this.feed(by, p, m.w, m.hs);
        if (m.by === mine) sound.kill(!!m.hs);
        if (m.id !== mine) return p && view.down(p.x, p.z, p.y);
        this.downAt = performance.now();
        this.firing = false;
        return sound.thud(0, 0);
      }
      case 'respawn':
        if (m.id !== mine) return;
        this.stand(m);
        return sound.order();
      case 'welcome':
        // 끊긴 사이에 부활했으면 서버가 세운 자리에서 다시 시작한다
        return void (this.fall > 0.5 && client.me?.alive && this.stand(client.me));
      case 'end':
        return this.finish(m.winner);
    }
  }
  /** 맵을 고른 방에서만 다르게 다루는 일. 다 했으면 true. */
  private event3(m: ServerMsg, map: Ground): boolean {
    const { client, sound, soldier } = this;
    const view = this.view!;
    const mine = client.you?.id;
    const far = (p: Vec3): [dist: number, pan: number] => this.far(p);
    switch (m.t) {
      case 'shot': {
        const p = client.players.find((q) => q.id === m.id) ?? client.bots.find((q) => q.id === m.id);
        if (!p) return true;
        const { x, y = 0, z, c = 0 } = client.pose(p);
        const g = GUNS[m.w ?? 'rifle'];
        const [from, d] = [eyeAt({ x, y, z, height: tall(c) }), { x: m.dx, y: m.dy, z: m.dz }];
        const { shots } = volley(from, d, g, g.spreadAds, this.dice, this.bodies((q) => q.team === p.team), map.solids);
        view.volley3(from, d, this.war ? this.war.clip(from, shots) : shots, p.team);
        sound.gun(g.id, ...far(from));
        return true;
      }
      case 'hit':
        if (m.by === mine) {
          sound.hit(!!m.hs);
          this.hud.hit.dataset.kind = m.hs ? 'head' : 'body';
          this.flash(this.hud.hit);
        }
        // 수류탄은 던진 사람이 아니라 터진 쪽을 가리킨다
        if (m.to !== mine || !m.w || !BLASTS.includes(m.w) || !this.boomAt) return false;
        sound.hurt(m.hp < RULES.hp / 2);
        this.hud.hurt.style.setProperty('--from', `${bearing(this.yaw, this.boomAt.x - this.body.x, this.boomAt.z - this.body.z)}deg`);
        this.flash(this.hud.hurt);
        return true;
      case 'down':
        if (m.id === mine) this.run = 0;
        if (m.by === mine) {
          this.flash(this.kitHud.kill);
          this.streak();
        }
        return false;
      case 'nade':
        this.flying.push({ id: m.id, x: m.x, y: m.y, z: m.z, vx: m.vx, vy: m.vy, vz: m.vz, fuse: m.fuse });
        return true;
      case 'boom':
        this.flying = this.flying.filter((g) => g.id !== m.id);
        this.boomAt = m;
        view.boom(m, m.y - groundUnder(m.x, m.z, m.y, map.solids) < 0.4);
        sound.explosion(...far(m));
        return true;
      case 'fix':
        // 서버가 믿지 않은 자리다. 탄약과 자세는 그대로 두고 돌아간다.
        soldier.body = makeBody(m.x, m.y, m.z);
        return true;
      case 'ammo':
        this.refill(m);
        return true;
      case 'welcome':
        if (this.stock) this.refill(this.stock);
        return false;
      default:
        return false;
    }
  }
  /** 내게서 그곳까지의 거리와 좌우 */
  private far(p: { x: number; z: number }): [dist: number, pan: number] {
    const [dx, dz] = [p.x - this.body.x, p.z - this.body.z];
    return [Math.max(2, Math.hypot(dx, dz)), Math.sin((bearing(this.yaw, dx, dz) * Math.PI) / 180) * 0.8];
  }
  /** 포탄이나 로켓이 막 떨어졌다. 뒤따르는 폭발은 수류탄보다 크다. */
  private heavy = false;
  /** 전술 모드에서만 오는 일. 다 했으면 true. */
  private event4(m: ServerMsg, war: WarPlay): boolean {
    const { client, sound } = this;
    const view = this.view!;
    const mine = client.you?.id;
    const who = (id: string): Named | null => client.players.find((p) => p.id === id) ?? war.named(id);
    /** 내가 맞혔다 */
    const mark = (): void => {
      sound.hit(false);
      this.hud.hit.dataset.kind = 'body';
      this.flash(this.hud.hit);
    };
    const felled = (from: string, id: string, w?: WarCause, hs?: true): void => {
      const [by, to] = [who(from), who(id)];
      // 병사끼리의 일까지 적으면 알림이 넘친다
      if (by && to && !isBot(from)) this.feed(by, to, w, hs);
      if (from !== mine) return;
      sound.kill(!!hs);
      this.flash(this.kitHud.kill);
      this.streak();
    };
    switch (m.t) {
      case 'shell': {
        war.fired(m.tank);
        const t = war.named(m.tank);
        this.heavy = true;
        if (!t) return true;
        sound.cannon(...(m.tank === war.ride?.id ? ([0, 0] as const) : this.far(t.at)));
        view.shell(t.at, t.at.pitch, m, m.tank === war.ride?.id);
        return true;
      }
      case 'rocket': {
        const p = client.players.find((q) => q.id === m.by);
        this.heavy = true;
        if (!p) return true;
        const from = m.by === mine ? eyeAt(this.body) : { ...client.pose(p), y: (client.pose(p).y ?? 0) + 1.5 };
        sound.cannon(...this.far(from));
        view.rocket(from, m);
        return true;
      }
      case 'boom': {
        const big = this.heavy;
        this.heavy = false;
        if (!big) return false;
        this.boomAt = m;
        view.blast(m, m.y - groundUnder(m.x, m.z, m.y, war.op.field.solids) < 0.5);
        sound.explosion(...this.far(m), true);
        return true;
      }
      case 'tankhit':
        if (m.by === mine) mark();
        if (m.tank !== war.ride?.id) return true;
        sound.hurt(m.hp < TANK.hp / 2);
        this.hud.hurt.style.setProperty('--from', `${this.boomAt ? bearing(this.yaw, this.boomAt.x - this.body.x, this.boomAt.z - this.body.z) : 0}deg`);
        this.flash(this.hud.hurt);
        return true;
      case 'tankdown': {
        felled(m.by, m.tank);
        const t = war.named(m.tank);
        if (!t) return true;
        const y = war.floor(t.at);
        view.blast({ x: t.at.x, y: y + 0.6, z: t.at.z }, false);
        sound.explosion(...this.far(t.at), true);
        return true;
      }
      case 'botdown': {
        const b = war.named(m.id);
        if (b) view.down(b.at.x, b.at.z, b.at.y);
        felled(m.by, m.id, m.w, m.hs);
        return true;
      }
      case 'order':
        if (m.team === this.team) sound.order();
        return true;
      case 'tankrespawn':
        return true;
      case 'revived':
        if (m.id === mine) {
          // 총과 탄약, 보던 쪽은 그대로 두고 서버가 세운 자리에서 일어난다
          const { solids } = war.op.field;
          this.soldier.body = makeBody(m.x, groundUnder(m.x, m.z, this.body.y + PHYS.step, solids), m.z);
        }
        sound.order();
        return true;
      case 'coopstage':
        put(this.kitHud.streak, `${m.stage + 1}단계 · ${m.name}`);
        this.bannerAt = performance.now();
        sound.order();
        return true;
      default:
        return false;
    }
  }
  private readonly dice = mulberry32(0x51f);
  /** 이어진 처치를 알린다: 4초 안에 이은 것, 또는 쓰러지지 않고 이은 것 */
  private streak(): void {
    const now = performance.now();
    const n = this.combo.add(now / 1000);
    this.run++;
    if (this.run < 2) return;
    put(this.kitHud.streak, n > 1 ? streakLabel(n) : `${this.run}연속 처치`);
    this.bannerAt = now;
    if (this.run % WIN_STREAK === 0) this.sound.winstreak();
    else this.sound.streak(Math.max(n, 2));
  }
  /** 끊기거나 되돌아왔다 */
  link(back: boolean): void {
    if (!this.open) return;
    if (back) this.sound.radio();
    else this.sound.signalLost();
  }
  private feed(by: Named, p: Named, w?: WarCause, hs?: true): void {
    const li = document.createElement('li');
    const name = (q: Named): HTMLElement => Object.assign(document.createElement('b'), { textContent: q.name, className: `t${q.team}` });
    li.append(name(by), w ? Object.assign(document.createElement('span'), { textContent: `${causeName(w)}${hs ? ' · 헤드샷' : ''} ▸`, className: hs ? 'hs' : '' }) : ' ▸ ', name(p));
    this.hud.feed.append(li);
    while (this.hud.feed.children.length > 4) this.hud.feed.firstElementChild!.remove();
    setTimeout(() => li.remove(), FEED_MS);
  }
  private finish(winner: TeamNo | null): void {
    this.release();
    this.run = 0;
    if (this.pauseBox.open) this.pauseBox.close();
    if (document.pointerLockElement) document.exitPointerLock();
    for (const [id, on] of [['mp-result-stats', !!this.coop], ['mp-next', !!this.coop], ['mp-result-score', !this.coop]] as const) $(id).hidden = !on;
    put($('mp-result-map'), `${this.war ? `${this.war.op.name} · ` : ''}${this.map?.name ?? '참호 마당'} · 판 끝`);
    const { room, players } = this.client;
    put($('mp-result-title'), resultText(winner));
    this.resultBox.dataset.win = winner === null ? 'draw' : String(winner === this.team);
    put($('mp-result-score'), `${TEAM_NAMES[0]} ${room!.scores.join(' : ')} ${TEAM_NAMES[1]}`);
    $('mp-result-list').replaceChildren(...[...players].sort((a, b) => b.kills - a.kills || a.deaths - b.deaths).map((p) => {
      const li = document.createElement('li');
      li.append(Object.assign(document.createElement('b'), { textContent: p.name, className: `t${p.team}` }), Object.assign(document.createElement('span'), { textContent: `${p.kills}킬 · ${p.deaths}다운` }));
      return li;
    }));
    this.coop?.report(winner === this.team);
    if (winner === this.team) this.sound.win();
    else this.sound.lose();
    this.resultBox.showModal();
    this.guard();
  }

  private paint(): void {
    const { client, hud } = this;
    const { me, room, conn } = client;
    if (!me || !room) return;
    put(hud.hp, String(Math.ceil(me.hp)));
    hud.bar.style.transform = `scaleX(${me.hp / RULES.hp})`;
    hud.hp.parentElement!.classList.toggle('low', me.hp <= 34);
    put(hud.score, scoreText(room.scores, me.team));
    put(hud.timer, clock(client.timeLeft));
    put(hud.ping, client.pingMs ? `${client.pingMs}ms` : '–');
    put(hud.conn, CONN[conn]);
    hud.conn.dataset.conn = conn;
    put(hud.team, TEAM_NAMES[me.team]);
    hud.team.className = `t${me.team}`;
    hud.wait.hidden = conn !== 'reconnecting';
    hud.down.hidden = me.alive || room.phase !== 'playing' || conn !== 'connected';
    if (!hud.down.hidden) put(hud.down.lastElementChild as HTMLElement, this.coop?.plea ?? `${Math.max(1, Math.ceil((RULES.respawnMs - performance.now() + this.downAt) / 1000))}초 뒤 부활`);
    if (this.map) this.paint3(me.alive);
    this.war?.paint(this.body, me.alive, this.yaw);
    this.coop?.paint(this.body, me.alive);
  }
  private paint3(alive: boolean): void {
    const { soldier: s, kitHud: hud, view } = this;
    const now = performance.now();
    const [reload, mag] = [s.reloading(now), magOf(s.kit)];
    put(hud.name, reload !== null ? '재장전 중' : mag ? s.gun.name : '탄창 빔');
    put(hud.mag, String(mag));
    put(hud.left, `/ ${leftOf(s.kit)}`);
    hud.bar.style.transform = `scaleX(${reload ?? mag / s.gun.mag})`;
    put(hud.nades, `수류탄 ${s.kit.nades}`);
    put(hud.badge, String(s.kit.nades));
    Object.assign(hud.box.dataset, { w: s.kit.w, low: String(reload === null && mag <= s.gun.mag / 4) });
    hud.streak.hidden = now - this.bannerAt > BANNER_MS || !this.hud.down.hidden || !this.hud.wait.hidden;
    const sees = alive && s.ads > 0.6;
    this.dialog.dataset.sight = !sees ? '' : s.gun.scope ? 'scope' : 'dot';
    // 조준선이 벌어진 만큼이 곧 흩어지는 만큼이다
    const half = Math.tan((view!.camera.fov * Math.PI) / 360);
    hud.cross.style.setProperty('--gap', `${Math.round(5 + (Math.tan((s.spread * Math.PI) / 180) / half) * innerHeight * 0.5)}px`);
    $('mp-crouch').setAttribute('aria-pressed', String(s.crouch));
  }

  /* ---------- 자동 검증용 ---------- */
  get at(): Pose {
    return { x: this.body.x, z: this.body.z, yaw: this.yaw, pitch: this.pitch, ...(this.map && { y: this.body.y, c: +this.body.crouch, a: this.soldier.ads }) };
  }
  /** 맵을 고른 방에서는 서버가 먼 거리를 받아 주지 않아 되돌아올 수 있다 */
  teleport(x: number, z: number): void {
    const edge = (this.map?.half ?? HALF) - 0.5;
    const [tx, tz] = [clamp(x, -edge, edge), clamp(z, -edge, edge)];
    if (this.map) this.soldier.body = makeBody(tx, groundUnder(tx, tz, PHYS.step, this.map.solids), tz);
    else this.local = makeLocal(tx, tz);
  }
  /** 그 사람의 가슴이나 머리를 겨눈다 */
  aimAt(id: string, head = false): boolean {
    const t = this.bodies(() => false).find((p) => p.id === id);
    if (!t) return false;
    const eye = eyeAt(this.map ? this.body : { ...this.body, height: PHYS.height });
    const [dx, dy, dz] = [t.x - eye.x, t.y + (head ? t.height - 0.2 : t.height * 0.6) - eye.y, t.z - eye.z];
    this.lookAt(yawTo(dx, dz), Math.atan2(dy, Math.hypot(dx, dz)));
    return true;
  }
  /** 스틱을 민 것처럼 걷는다. mx는 오른쪽, mz는 앞. */
  push(mx: number, mz: number): void {
    this.stick = { x: clamp(mx, -1, 1), y: -clamp(mz, -1, 1) };
  }
  get lobs(): { id: number; x: number; y: number; z: number; fuse: number }[] {
    return this.flying.map(({ id, x, y, z, fuse }) => ({ id, x, y, z, fuse }));
  }
  /** 무기와 몸의 요약. 맵을 고른 방이 아니면 null. */
  get kit() {
    const { soldier: s } = this;
    if (!this.map) return null;
    return {
      loadout: { gun: s.kit.w, mag: magOf(s.kit), left: leftOf(s.kit), reload: s.reloading(performance.now()), nades: s.kit.nades },
      motion: { y: s.body.y, crouch: s.body.crouch, ads: s.ads, sprint: runs(s), grounded: s.body.grounded },
    };
  }
  get kills(): number {
    return this.run;
  }
  /** 전술 모드의 요약. 전투 화면이 닫혔거나 그 밖의 방이면 null. */
  get front() {
    const { war } = this;
    if (!war || !this.view) return null;
    const near = war.ride ? null : war.near(this.body);
    return { order: war.order, tank: war.ride?.id ?? null, nearTank: near?.id ?? null, rockets: war.rockets, bots: war.count };
  }
  /** 협동 작전에서 가장 가까운 쓰러진 동료. 전투 화면이 닫혔거나 없으면 null. */
  get ally(): AllyDown | null {
    return (this.view && this.coop?.fallen(this.body)) || null;
  }
  lookAt(yaw: number, pitch = 0): void {
    [this.yaw, this.pitch] = [wrapAngle(yaw), clamp(pitch, -MAX_PITCH, MAX_PITCH)];
  }
  get stats(): { calls: number; triangles: number } | null {
    return this.view?.stats ?? null;
  }
}
