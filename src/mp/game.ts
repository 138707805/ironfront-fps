import type { Sound } from '../audio';
import { bearing } from '../core/feedback';
import { clamp, damp, wrapAngle } from '../core/math';
import type { Body } from '../core/physics';
import { drag, tap } from '../ui/tap';
import { ArenaView, type Seen } from '../view/mp/arena';
import type { MpClient, MpPlayer } from './client';
import type { Pose } from './interp';
import { aimOf, castShot, clock, eyeOf, GUN, makeLocal, resultText, scoreText, walk, type Shot } from './match';
import { TEAM_NAMES, type ServerMsg, type TeamNo } from './protocol';
import { HALF, RULES } from './roomcore';

const $ = <T extends HTMLElement>(id: string): T => document.getElementById(id) as T;
const MOUSE_SENS = 0.0021;
const TOUCH_SENS = 0.0062;
const STICK_R = 48;
const MAX_PITCH = 1.5;
const FEED_MS = 5000;
const CONN = { idle: '끊김', connecting: '연결 중', connected: '연결됨', reconnecting: '재접속 중', lost: '끊김', closed: '끊김' } as const;
const put = (el: HTMLElement, text: string): void => {
  if (el.textContent !== text) el.textContent = text;
};

/** 「참호 마당」 한 판의 화면과 조작. 규칙은 서버가, 맞았는지는 match가 정한다. */
export class MpGame {
  readonly dialog = $<HTMLDialogElement>('mp-game');
  private readonly pauseBox = $<HTMLDialogElement>('mp-pause');
  private readonly resultBox = $<HTMLDialogElement>('mp-result');
  private readonly hud = { hp: $('mp-hp'), bar: $('mp-hp-bar'), score: $('mp-score'), timer: $('mp-timer'), ping: $('mp-ping'), conn: $('mp-conn'), feed: $('mp-killfeed'), down: $('mp-down'), wait: $('mp-reconnect'), hit: $('mp-hitmark'), hurt: $('mp-hurt'), team: $('mp-team') };
  private view: ArenaView | null = null;
  private body: Body = makeLocal(0, 0);
  private yaw = 0;
  private pitch = 0;
  private readonly keys = new Set<string>();
  private stick = { x: 0, y: 0 };
  private firing = false;
  private shotAt = 0;
  private downAt = 0;
  private fall = 0;
  private walked = 0;
  private last = 0;
  private raf = 0;
  /** 화면이 열려 있는 동안만 듣는 것들을 한꺼번에 뗀다 */
  private ears: AbortController | null = null;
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
    on('mp-result-quit', leave);
    this.pauseBox.addEventListener('close', () => this.dialog.open && this.client.room?.phase === 'playing' && this.lock());
    // 결과를 덮으면 방 로비다
    this.resultBox.addEventListener('close', () => this.exit());
    this.dialog.addEventListener('close', () => !this.dialog.open && this.exit());
    this.touchControls();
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

  enter(): void {
    const { me } = this.client;
    if (this.open || !me) return;
    this.dialog.showModal();
    this.guard();
    try {
      this.view = new ArenaView($<HTMLCanvasElement>('mp-view'), me.team, this.mobile);
    } catch (e) {
      // 그림을 그릴 수 없는 기기다. 방에는 남는다.
      console.warn(e);
      return this.exit();
    }
    this.stand(me);
    this.fall = me.alive ? 0 : 1;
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
  private stand(p: { x: number; z: number }): void {
    this.body = makeLocal(p.x, p.z);
    [this.yaw, this.pitch, this.fall] = [this.team ? Math.PI / 2 : -Math.PI / 2, 0, 0];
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
    this.firing = false;
    this.stick = { x: 0, y: 0 };
  }
  private turn(dx: number, dy: number): void {
    if (this.paused || this.resultBox.open) return;
    this.yaw = wrapAngle(this.yaw - dx);
    this.pitch = clamp(this.pitch - dy, -MAX_PITCH, MAX_PITCH);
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
      if (e.ctrlKey || ['Space', 'Tab', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(e.code)) e.preventDefault();
    });
    on('keyup', (e) => this.keys.delete(e.code));
    on('blur', () => this.release());
    on('resize', () => this.view?.resize());
    on('mousedown', (e) => {
      if (touch() || e.button || this.paused || this.resultBox.open || (e.target as Element).closest('button')) return;
      this.lock();
      this.firing = true;
    });
    on('mouseup', () => !touch() && (this.firing = false));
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
  }

  /* ---------- 한 프레임 ---------- */
  private readonly frame = (t: number): void => {
    this.raf = requestAnimationFrame(this.frame);
    const dt = Math.min((t - this.last) / 1000, 0.1);
    this.last = t;
    if (dt <= 0 || !this.view) return;
    const { client, body } = this;
    let pace = 0;
    if (this.live) {
      const k = (...codes: string[]): number => (codes.some((c) => this.keys.has(c)) ? 1 : 0);
      const [x, z] = [body.x, body.z];
      walk(body, { mx: k('KeyD', 'ArrowRight') - k('KeyA', 'ArrowLeft') + this.stick.x, mz: k('KeyW', 'ArrowUp') - k('KeyS', 'ArrowDown') - this.stick.y, yaw: this.yaw }, dt);
      const gone = Math.hypot(body.x - x, body.z - z);
      pace = Math.min(1, gone / dt / 5.5);
      if ((this.walked += gone) > 2.1) {
        this.walked = 0;
        this.sound.step(false, false);
      }
      client.state({ x: body.x, z: body.z, yaw: this.yaw, pitch: this.pitch });
      if (this.firing && t - this.shotAt >= GUN.gap * 1000) this.shoot();
    }
    this.fall += ((client.me?.alive === false ? 1 : 0) - this.fall) * damp(7, dt);
    this.view.draw(dt, { x: body.x, z: body.z, yaw: this.yaw, pitch: this.pitch, fall: this.fall, pace }, this.others(dt), this.team);
    this.paint();
  };
  private others(dt: number): Seen[] {
    return this.client.players.filter((p) => p.id !== this.client.you?.id).map((p) => {
      const pose = this.client.pose(p);
      let g = this.gait.get(p.id);
      if (!g) this.gait.set(p.id, (g = { x: pose.x, z: pose.z, step: 0, fall: p.alive ? 0 : 1 }));
      const gone = Math.hypot(pose.x - g.x, pose.z - g.z);
      // 스폰으로 옮겨 간 것은 걸음이 아니다
      g.step = gone > 0.004 && gone < 1 ? g.step + gone * 2.4 : 0;
      g.fall += ((p.alive ? 0 : 1) - g.fall) * damp(p.alive ? 30 : 8, dt);
      [g.x, g.z] = [pose.x, pose.z];
      return { ...pose, id: p.id, name: p.name, team: p.team, alive: p.alive, stride: g.step, fall: g.fall };
    });
  }
  /** 살아 있는 상대. 화면에 그려진 자리에서 맞는다. */
  private marks(skip: (p: MpPlayer) => boolean): { id: string; x: number; z: number }[] {
    return this.client.players.filter((p) => p.alive && !skip(p)).map((p) => {
      const { x, z } = p.id === this.client.you?.id ? this.body : this.client.pose(p);
      return { id: p.id, x, z };
    });
  }
  /** 한 발 쏜다. 맞힌 사람의 id나 null을 돌려준다. */
  shoot(): string | null {
    if (!this.live) return null;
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
    el.animate([{ opacity: 1 }, { opacity: 0 }], { duration: el === this.hud.hit ? 220 : 700, easing: 'ease-out' });
  }

  /* ---------- 서버에서 온 일 ---------- */
  event(m: ServerMsg): void {
    if (!this.view) return;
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
        const pose = from && client.pose(from);
        sound.hurt(m.hp < RULES.hp / 2);
        this.hud.hurt.style.setProperty('--from', `${pose ? bearing(this.yaw, pose.x - this.body.x, pose.z - this.body.z) : 0}deg`);
        return this.flash(this.hud.hurt);
      }
      case 'down': {
        const [p, by] = [who(m.id), who(m.by)];
        if (p && by) this.feed(by, p);
        if (m.by === mine) sound.kill(false);
        if (m.id !== mine) return p && view.down(p.x, p.z);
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
  /** 끊기거나 되돌아왔다 */
  link(back: boolean): void {
    if (!this.open) return;
    if (back) this.sound.radio();
    else this.sound.signalLost();
  }
  private feed(by: MpPlayer, p: MpPlayer): void {
    const li = document.createElement('li');
    const name = (q: MpPlayer): HTMLElement => Object.assign(document.createElement('b'), { textContent: q.name, className: `t${q.team}` });
    li.append(name(by), ' ▸ ', name(p));
    this.hud.feed.append(li);
    while (this.hud.feed.children.length > 4) this.hud.feed.firstElementChild!.remove();
    setTimeout(() => li.remove(), FEED_MS);
  }
  private finish(winner: TeamNo | null): void {
    this.release();
    if (this.pauseBox.open) this.pauseBox.close();
    if (document.pointerLockElement) document.exitPointerLock();
    const { room, players } = this.client;
    put($('mp-result-title'), resultText(winner));
    this.resultBox.dataset.win = winner === null ? 'draw' : String(winner === this.team);
    put($('mp-result-score'), `${TEAM_NAMES[0]} ${room!.scores.join(' : ')} ${TEAM_NAMES[1]}`);
    $('mp-result-list').replaceChildren(...[...players].sort((a, b) => b.kills - a.kills || a.deaths - b.deaths).map((p) => {
      const li = document.createElement('li');
      li.append(Object.assign(document.createElement('b'), { textContent: p.name, className: `t${p.team}` }), Object.assign(document.createElement('span'), { textContent: `${p.kills}킬 · ${p.deaths}다운` }));
      return li;
    }));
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
    if (!hud.down.hidden) put(hud.down.lastElementChild as HTMLElement, `${Math.max(1, Math.ceil((RULES.respawnMs - performance.now() + this.downAt) / 1000))}초 뒤 부활`);
  }

  /* ---------- 자동 검증용 ---------- */
  get at(): Pose {
    return { x: this.body.x, z: this.body.z, yaw: this.yaw, pitch: this.pitch };
  }
  teleport(x: number, z: number): void {
    this.body = makeLocal(clamp(x, -HALF + 0.5, HALF - 0.5), clamp(z, -HALF + 0.5, HALF - 0.5));
  }
  lookAt(yaw: number, pitch = 0): void {
    [this.yaw, this.pitch] = [wrapAngle(yaw), clamp(pitch, -MAX_PITCH, MAX_PITCH)];
  }
  get stats(): { calls: number; triangles: number } | null {
    return this.view?.stats ?? null;
  }
}
