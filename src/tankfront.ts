import * as THREE from 'three';
import { INTRO_SEC, introView, nextScene6 } from './core/campaign6';
import { ENVIRONMENTS } from './core/environment';
import { GATE, groundY } from './core/front';
import { clamp, dirFromAngles, wrapAngle, yawTo, type Vec3 } from './core/math';
import { FOE, TANK, TankBattle, type TankEvent } from './core/tank';
import type { Game } from './game';
import { MG_KEY } from './input';
import { CAMPAIGN6, type Line, type Scene } from './story';
import { project } from './ui/multiview';
import { TankUi } from './ui/tank';
import { setAir } from './view/atmosphere';
import { chipOf, FrontView } from './view/front';
import { SoldierView } from './view/soldiers';
import { TankCamera, TankView } from './view/tank';

const v1 = new THREE.Vector3();
const rnd = (a: number): number => (Math.random() * 2 - 1) * a;
/** 관문을 차지한 뒤, 또는 전차가 멈춘 뒤 카드가 뜨기까지(초) */
const HOLD = { done: 4.2, fail: 2.4 } as const;
/** 재장전이 이만큼(초) 남았을 때 누른 발사는 잊지 않고 장전되는 순간 쏜다 */
const BUFFER = 0.3;
/** 먼 산과 관문이 보이도록 걷어 내는 안개 */
const AIR = { fog: 0.0021, lowFog: 0.0004 } as const;

/**
 * 제3막 전차 돌파의 진행. 규칙은 core/tank, 화면은 view/front·view/tank·ui/tank에 있고
 * 여기서는 그 둘과 Game(카메라, 소리, 입력)을 잇는다.
 */
export class TankFront {
  battle: TankBattle | null = null;
  get clock(): number {
    return this.battle?.time ?? 0;
  }
  /** 이 전장을 비추는 중 */
  on = false;
  private readonly ui = new TankUi();
  private readonly cam = new TankCamera();
  private front: FrontView | null = null;
  private tanks: TankView | null = null;
  private feet: SoldierView | null = null;
  private hold = -1;
  private line = 0;
  /** 지난 프레임에 누르고 있던 것. 바뀔 때만 옮겨야 자동 검증의 값이 남는다. */
  private was = { ads: false, mg: false };
  private pilot: { forward: number; turn: number } | null = null;
  /** 관문 너머에 떨어지는 아군 포격: 다음 발까지, 남은 발 */
  private guns = { wait: 1.5, left: 0, x: 0, z: 0 };
  private dust = 0;

  constructor(private readonly game: Game, private readonly end: { secured(b: TankBattle): void; done(): void; failed(): void }) {}

  /** 보병 전장 위에 전차 전선을 펼친다. 화면은 처음 한 번만 만든다. */
  open(): void {
    const { game } = this;
    const { world } = game;
    this.reset();
    if (!this.front) {
      this.front = new FrontView(this.battle!, world.time, game.mobile);
      this.tanks = new TankView(this.battle!);
      this.feet = new SoldierView();
      world.scene.add(this.front.group, this.tanks.group, this.feet.group);
    }
    this.on = true;
    this.visible(true);
  }
  private visible(on: boolean): void {
    this.game.world.cover(on);
    for (const v of [this.front!, this.tanks!, this.feet!]) v.group.visible = on;
  }
  /** 새 전투를 처음 자리에서 시작한다 */
  reset(): void {
    this.battle = new TankBattle(Date.now() % 1e6);
    this.hold = -1;
    this.pilot = null;
    this.was = { ads: false, mg: false };
    this.guns = { wait: 1.5, left: 0, x: 0, z: 0 };
    this.cam.reset();
    this.look();
  }
  close(): void {
    if (!this.on) return;
    this.on = false;
    this.battle = null;
    this.visible(false);
    this.game.sound.engine(null);
    setAir(ENVIRONMENTS[this.game.envId], !!this.game.world.coast);
  }
  /** 규칙이 가둔 시선을 입력에 돌려놓는다 */
  private look(): void {
    const { yaw, look } = this.battle!;
    Object.assign(this.game.input.state, { yaw, pitch: look });
  }

  /* ---------- 매 프레임 ---------- */
  /** 컷신 동안: 전투는 멈춰 있고 먼 포격만 이어진다 */
  idle(dt: number): void {
    this.barrage(dt);
  }
  step(dt: number): void {
    const { game } = this;
    const b = this.battle!;
    if (game.phase === 'playing') this.control(b);
    b.step(dt);
    this.drain();
    this.barrage(dt);
    this.roll(b, dt);
    if (game.phase !== 'playing') return;
    game.sound.engine(b.me.alive ? Math.min(1, (Math.abs(b.me.speed) + Math.abs(b.drive.turn) * 2) / TANK.forward) : null);
    const next = nextScene6(b, game.talk);
    if (next) game.talk.play(next, b.time);
    if (this.hold < 0 || (this.hold -= dt) > 0) return;
    this.hold = -1;
    if (b.gate.secured) this.end.done();
    else this.end.failed();
  }
  private control(b: TankBattle): void {
    const { input } = this.game;
    const { state, pressed } = input;
    b.aimAt(state.yaw, state.pitch);
    this.look();
    if (state.mx || state.mz) this.pilot = null;
    b.drive = this.pilot ?? { forward: state.mz, turn: state.mx };
    // PC는 우클릭을 누르는 동안 망원과 기관총, 휴대폰은 단추가 따로다
    if (state.ads !== this.was.ads) this.zoom(state.ads);
    else if (pressed.ads && !state.ads) this.zoom(!b.zoomed);
    const mg = state.ads || input.held(MG_KEY);
    if (mg !== this.was.mg) b.mg = mg;
    this.was = { ads: state.ads, mg };
    pressed.ads = false;
    if (!pressed.fire || (b.me.reload > 0 && b.me.reload < BUFFER)) return;
    pressed.fire = false;
    if (b.fire()) return;
    if (!b.ready) {
      this.game.sound.dry();
      this.ui.say(`장전 중 — ${b.me.reload.toFixed(1)}초`, b.time, 1);
    }
  }
  hint(msg: string): void {
    this.ui.say(msg, this.battle!.time, 7);
  }
  zoom(on = !this.battle?.zoomed): boolean {
    const b = this.battle;
    if (!b || !this.on) return false;
    if (b.zoomed !== on) this.game.sound.swap();
    return (b.zoomed = on);
  }

  /** 달리는 전차가 끄는 흙먼지와 타는 잔해의 불길 */
  private roll(b: TankBattle, dt: number): void {
    if ((this.dust -= dt) > 0) return;
    this.dust = 0.07;
    const { fx } = this.game;
    for (const v of [b.me, ...b.mates, ...b.enemies]) {
      if (!v.alive) {
        // 불길은 갓 멈춘 잔해에서 세고 점점 잦아든다. 연기 기둥은 FrontView가 그린다.
        const k = Math.exp(-(b.time - v.diedAt) / 26);
        if (Math.random() < k * 0.7) fx.emit({ x: v.x + rnd(0.9), y: v.y + 1.3, z: v.z + rnd(0.9), vy: 2.4 + Math.random() * 1.6, life: 0.6, size: 1.1, grow: -0.4, color: Math.random() < 0.5 ? 0xff7a22 : 0xffb04a, alpha: 0.75, add: 1 });
        continue;
      }
      const k = Math.abs(v.speed) / TANK.forward;
      if (k < 0.2 || Math.random() > k * 1.1 || Math.hypot(v.x - b.me.x, v.z - b.me.z) > 120) continue;
      const f = dirFromAngles(v.heading, 0);
      const s = Math.random() < 0.5 ? 1.4 : -1.4;
      const wet = v.x < -47;
      fx.emit({ x: v.x - f.x * 3 - f.z * s, y: v.y + 0.35, z: v.z - f.z * 3 + f.x * s, vx: -f.x * 1.2 + 0.5, vy: wet ? 1.6 : 0.9, vz: -f.z * 1.2 + rnd(0.4), life: 1.5 + Math.random(), size: 0.8, grow: 2.2, color: wet ? 0xdfe9ec : v.x < 6 ? 0xd9bd8c : 0xb7a07a, alpha: 0.34, drag: 1.2 });
    }
  }

  /** 먼 포격: 몇 발씩 줄지어 관문 뒤와 양옆 언덕에 떨어진다. 전투에는 영향이 없다. */
  private barrage(dt: number): void {
    const g = this.guns;
    if ((g.wait -= dt) > 0) return;
    if (g.left <= 0) {
      const { x } = this.battle!.me;
      const side = Math.random() < 0.5 ? -1 : 1;
      // 관문이 가까워지면 그 너머로 옮겨 떨어진다
      Object.assign(g, { left: 3 + Math.floor(Math.random() * 4), x: Math.min(300, x + 130 + Math.random() * 110), z: side * (74 + Math.random() * 30), wait: 0 });
    }
    g.left--;
    g.wait = g.left ? 0.22 + Math.random() * 0.4 : 2.2 + Math.random() * 3.4;
    g.x += 9 + Math.random() * 7;
    this.farBurst(g.x, g.z + rnd(9));
  }
  private farBurst(x: number, z: number): void {
    const { fx, sound } = this.game;
    const y = groundY(x, z);
    fx.muzzle(v1.set(x, y + 3, z), 15, 0);
    for (let i = 0; i < 11; i++) {
      const k = i / 11;
      fx.emit({ x: x + rnd(2.4), y: y + 1, z: z + rnd(2.4), vx: rnd(5) * (1.3 - k), vy: 7 + k * 17, vz: rnd(5) * (1.3 - k), life: 2 + k * 1.6, size: 2.6 + Math.random() * 1.6, grow: 1.5, color: i % 3 ? 0x5a4c40 : 0x857566, alpha: 0.62, gravity: 8, drag: 0.4 });
    }
    sound.shell(...this.game.distPan(x, y, z));
  }

  /** 규칙이 남긴 사건을 화면과 소리로 옮긴다 */
  private drain(): void {
    const b = this.battle!;
    for (const e of b.events.splice(0)) this.on6(e, b);
  }
  /** 대화가 비어 있을 때만 끼어드는 한마디 */
  private chat(list: readonly Line[] | Line): void {
    const { talk } = this.game;
    if (talk.scene) return;
    const many = Array.isArray(list[0]);
    const line = (many ? list[this.line++ % list.length] : list) as Line;
    talk.force({ id: `c6-line-${this.line}`, title: '', lines: [line] } as unknown as Scene, this.battle!.time);
  }
  /** 가까울수록 크게 흔들린다 */
  private quake(p: Vec3, power: number): void {
    const { game } = this;
    const d = Math.hypot(p.x - this.battle!.me.x, p.z - this.battle!.me.z);
    game.trauma = Math.min(1, Math.max(game.trauma, power * (1 - d / 70)));
  }

  private on6(e: TankEvent, b: TankBattle): void {
    const { game, ui } = this;
    const { fx, sound, hud } = game;
    switch (e.t) {
      case 'fire':
        return this.fired(e);
      case 'ready':
        return sound.breech();
      case 'dry':
        sound.dry();
        ui.say('포탄 없음 — 한 발씩 옮기는 중', b.time);
        return this.chat(CAMPAIGN6.lines.dry);
      case 'impact': {
        const { x, y, z } = e.at;
        if (e.water) return game.shell(x, z);
        const [d, pan] = game.distPan(x, y, z);
        const armor = e.on === 'enemy' || e.on === 'player' || e.on === 'mate';
        fx.explosion(x, y, z, false, e.big && e.on !== 'ground');
        sound.explosion(d * 0.6, pan, e.big);
        if (armor) sound.clang(d * 0.6, pan);
        this.quake(e.at, e.big ? 0.55 : 0.45);
        // 땅에 맞으면 흙기둥, 철에 맞으면 불꽃이 튄다
        for (let i = 0; i < (e.on === 'ground' ? 16 : 10); i++) {
          const k = Math.random();
          fx.emit(e.on === 'ground'
            ? { x: x + rnd(0.8), y: y + 0.4, z: z + rnd(0.8), vx: rnd(4), vy: 6 + k * 11, vz: rnd(4), life: 1.1 + k, size: 0.7 + k * 0.5, grow: 1, color: x < 2 ? 0xb99c6c : i % 2 ? 0x6d5a42 : 0x4c4034, alpha: 0.7, gravity: 13 }
            : { x, y, z, vx: rnd(16), vy: 3 + k * 13, vz: rnd(16), life: 0.5 + k * 0.5, size: 0.16, color: 0xffd27a, add: 1, gravity: 15 });
        }
        return;
      }
      case 'barricade': {
        const r = e.barricade;
        if (e.by === 'player') {
          ui.hit(e.broke);
          sound.hit(false);
        }
        if (!e.broke) return ui.say(`명중 — ${r.name} 바리케이드 내구 ${Math.ceil(r.hp)}`, b.time);
        hud.banner(`바리케이드 파괴! ${b.barricadesDown}/${b.barricades.length}`, 'ally');
        ui.say(`${r.name} 바리케이드 파괴 — 길이 열렸다`, b.time, 3.2);
        for (let i = 0; i < 3; i++) fx.debris(r.x, r.y + 1, r.z + rnd(r.len * 0.35), 0.5, 1, 0, i % 2 ? 0x8d887e : 0x5c4a3e, 9, 0.34, 8, 2.6, r.y);
        for (const s of [-0.3, 0.3]) fx.explosion(r.x, r.y + 0.4, r.z + r.len * s, false, true);
        sound.cover('barrel', true, 12, 0);
        sound.captured();
        this.quake(r, 1);
        return;
      }
      case 'enemy': {
        const { enemy: q } = e;
        const { label } = FOE[q.kind];
        if (e.by === 'player') {
          ui.hit(e.dead);
          sound.hit(e.dead);
        }
        if (!e.dead) {
          if (e.by !== 'player') return;
          ui.say(`${e.direct ? '직격' : '근접 명중'} — ${label} 내구 ${Math.ceil(q.hp)}`, b.time);
          return e.direct ? this.chat(CAMPAIGN6.lines.bounce) : undefined;
        }
        hud.banner(`${label} 격파! ${b.enemiesDown}/${b.enemies.length}`, 'ally');
        ui.say(e.by === 'player' ? `${label} 격파 +${FOE[q.kind].score}` : `아군 전차가 ${label} 격파`, b.time, 3);
        fx.explosion(q.x, q.y + 1.4, q.z, false, true);
        fx.debris(q.x, q.y + 1.6, q.z, 0, 1.2, 0, 0x4a3a30, 14, 0.3, 8, 2.6, q.y);
        sound.explosion(game.distPan(q.x, q.y, q.z)[0] * 0.5, game.distPan(q.x, q.y, q.z)[1], true);
        if (e.by === 'player') sound.kill(true);
        this.quake(q, 0.8);
        return this.chat(e.by === 'player' ? CAMPAIGN6.lines.kill : CAMPAIGN6.lines.assist);
      }
      case 'prop': {
        const p = e.prop;
        this.front!.broke(p);
        const { color, size } = chipOf(p.kind);
        const [d, pan] = game.distPan(p.x, p.y, p.z);
        if (d > 140) return;
        fx.debris(p.x, p.y + 0.6, p.z, 0, 1, 0, color, p.kind === 'house' ? 26 : 9, size, e.crushed ? 3 : 6, 2, p.y);
        for (let i = 0; i < (p.kind === 'house' ? 14 : 4); i++) fx.emit({ x: p.x + rnd(2), y: p.y + 0.6 + Math.random() * 1.4, z: p.z + rnd(2), vx: rnd(2), vy: 0.8 + Math.random(), vz: rnd(2), life: 1.2 + Math.random(), size: p.kind === 'house' ? 2.2 : 0.8, grow: 1.6, color: 0xc4b295, alpha: 0.42, drag: 1.6 });
        sound.cover(p.kind === 'fence' || p.kind === 'tree' ? 'crate' : 'sandbag', true, d * 0.6, pan);
        if (e.crushed) game.trauma = Math.max(game.trauma, 0.32);
        return;
      }
      case 'mate':
        if (!e.dead) return;
        hud.banner('아군 전차 정지', 'enemy');
        fx.explosion(e.mate.x, e.mate.y + 1.4, e.mate.z, false, true);
        return;
      case 'hurt': {
        sound.clang(0, 0);
        sound.hurt(e.dmg > 9);
        ui.hurt(wrapAngle(b.yaw - yawTo(e.from.x - b.me.x, e.from.z - b.me.z)));
        ui.say(`피격 −${Math.ceil(e.dmg)}`, b.time, 1.6);
        game.trauma = Math.min(1, game.trauma + clamp(e.dmg / 16, 0.3, 0.8));
        game.shower(clamp(e.dmg / 30, 0.15, 0.6));
        return this.chat(CAMPAIGN6.lines.hurt);
      }
      case 'warn':
        return sound.warn(0.6);
      case 'contact':
        return ui.say(`${FOE[e.enemy.kind].label} 발견 — ${Math.round(Math.hypot(e.enemy.x - b.me.x, e.enemy.z - b.me.z))}m`, b.time);
      case 'mg':
        sound.coax();
        v1.set(e.from.x, e.from.y, e.from.z);
        fx.tracerLine(v1, e.to, 0xffd890);
        fx.muzzle(v1, 0.55, 8);
        if (e.hit) fx.impact(e.to.x, e.to.y, e.to.z, e.hit.nx, e.hit.ny, e.hit.nz, e.hit.mat);
        return;
      case 'shot': {
        const { foot: f, to } = e;
        v1.set(f.x, f.y + f.height * 0.74, f.z);
        fx.tracerLine(v1, to, f.team === 'ally' ? 0xbfe0ff : 0xffb27a);
        fx.muzzle(v1, 0.4, 0);
        sound.gun(f.loadout.def.id, ...game.distPan(f.x, f.y, f.z));
        return;
      }
      case 'supply':
        ui.say(e.hp ? `보급 — 포탄 +${e.shells} · 수리 +${Math.ceil(e.hp)}` : `포탄 +${e.shells}`, b.time);
        sound.breech();
        return e.shells > 1 ? this.chat(CAMPAIGN6.lines.supply) : undefined;
      case 'open':
        hud.banner('관문이 열렸다! 진입하세요', 'ally');
        return sound.captured();
      case 'gate':
        return e.on ? sound.order() : undefined;
      case 'done':
        hud.banner('관문 확보!', 'ally');
        sound.captured();
        b.drive = { forward: 0, turn: 0 };
        this.hold = HOLD.done;
        this.end.secured(b);
        return;
      case 'fail':
        fx.explosion(b.me.x, b.me.y + 1.6, b.me.z, false, true);
        sound.explosion(2, 0, true);
        game.trauma = 1;
        this.hold = HOLD.fail;
        return;
      default:
    }
  }

  private fired(e: Extract<TankEvent, { t: 'fire' }>): void {
    const { game } = this;
    const { fx, sound } = game;
    const { at, by } = e;
    const own = by === 'player';
    const [d, pan] = game.distPan(at.x, at.y, at.z);
    sound.cannon(own ? 0 : Math.max(1, d), own ? 0 : pan);
    v1.set(at.x, at.y, at.z);
    fx.muzzle(v1, own ? 5.4 : 6, own ? 160 : 40);
    if (own) {
      this.cam.fired();
      game.trauma = Math.max(game.trauma, 0.8);
    } else this.quake(at, 0.4);
    // 포구 제퇴기가 앞과 양옆으로 뿜는 불길과 연기
    const f = dirFromAngles(e.yaw, e.pitch);
    const n = own ? 24 : 11;
    for (let i = 0; i < n; i++) {
      const hot = i < n * 0.4;
      const side = i % 3 === 0 ? (i % 2 ? 1 : -1) * (4 + Math.random() * 6) : rnd(2.4);
      const go = 3 + Math.random() * 15;
      fx.emit({ x: at.x + f.x * rnd(0.4), y: at.y, z: at.z + f.z * rnd(0.4), vx: f.x * go - f.z * side, vy: f.y * go + rnd(1.2), vz: f.z * go + f.x * side, life: hot ? 0.16 + Math.random() * 0.1 : 0.8 + Math.random() * 0.9, size: hot ? 0.9 : 0.8, grow: hot ? 1.6 : 2.6, color: hot ? (i % 2 ? 0xffa23a : 0xffd08a) : i % 2 ? 0xb4aca4 : 0x8f867e, alpha: hot ? 0.9 : 0.36, add: hot ? 0.8 : 0, drag: 3.4 });
    }
    if (!own && d > 90) return;
    // 포구 바람이 땅의 먼지를 걷어 올린다
    const gy = groundY(at.x, at.z);
    for (let i = 0; i < (own ? 14 : 7); i++) {
      const a = (i / (own ? 14 : 7)) * Math.PI * 2;
      fx.emit({ x: at.x, y: gy + 0.3, z: at.z, vx: Math.cos(a) * 7, vy: 0.5, vz: Math.sin(a) * 7, life: 1.1, size: 0.8, grow: 2, color: at.x < 6 ? 0xd9bd8c : 0xb09a76, alpha: 0.34, drag: 3 });
    }
  }

  /** 컷신과 전투의 카메라 */
  camera(dt: number, cut: number | null): void {
    const { game } = this;
    const c = game.camera;
    c.up.set(0, 1, 0);
    if (cut !== null) {
      const [x, y, z, lx, ly, lz] = introView(cut);
      // 언덕을 스치지 않게 땅에서 띄운다
      c.position.set(x, Math.max(y, groundY(x, z) + 1.6), z);
      c.lookAt(lx, ly, lz);
      return game.setFov(cut < INTRO_SEC - 0.01 ? 52 : TankCamera.wide);
    }
    game.trauma = Math.max(0, game.trauma - dt * 1.4);
    const shake = game.still.matches ? 0 : game.trauma ** 2;
    game.setFov(this.cam.pose(c, this.battle!, dt, shake, game.world.time.value));
  }
  /** 그림자가 따라다닐 자리: 전차의 조금 앞 */
  focus(out: THREE.Vector3, cut: number | null): void {
    const b = this.battle!;
    if (cut !== null) {
      const [x, , z, lx, , lz] = introView(cut);
      const d = dirFromAngles(yawTo(lx - x, lz - z), 0);
      out.set(x + d.x * 26, groundY(x, z), z + d.z * 26);
      return;
    }
    const d = dirFromAngles(b.yaw, 0);
    out.set(b.me.x + d.x * 22, b.me.y, b.me.z + d.z * 22);
  }
  draw(dt: number, playing: boolean): void {
    const { game } = this;
    const b = this.battle!;
    const env = ENVIRONMENTS[game.envId];
    setAir({ ...env, fog: Math.min(env.fog, AIR.fog), lowFog: Math.min(env.lowFog, AIR.lowFog) }, true);
    this.front!.update(b, game.world.time.value);
    this.tanks!.update(b, dt);
    // 병사 그림은 판(Sim)에서 이 세 칸만 읽는다
    this.feet!.update({ soldiers: b.feet, time: b.time, demo: false } as never, dt, game.camera);
    if (playing) this.ui.update(b, game.camera, this.bore(b));
  }
  /** 포신이 지금 가리키는 자리. 조준점과 같은 거리에서 잰다. */
  private bore(b: TankBattle): Vec3 {
    const m = b.muzzle();
    const t = Math.max(4, b.aim.dist - TANK.muzzle.len) / TANK.shell;
    const d = dirFromAngles(b.me.turretYaw, b.me.pitch);
    return { x: m.x + d.x * TANK.shell * t, y: m.y + d.y * TANK.shell * t - 0.5 * TANK.gravity * t * t, z: m.z + d.z * TANK.shell * t };
  }

  /* ---------- 자동 검증용 ---------- */
  drive(forward: number, turn: number): boolean {
    if (!this.on) return false;
    this.pilot = forward || turn ? { forward: clamp(forward, -1, 1), turn: clamp(turn, -1, 1) } : null;
    return true;
  }
  /** 비우면 다음 목표를 겨누고 포탑까지 돌려 놓는다 */
  aim(yaw?: number, pitch?: number): boolean {
    const b = this.battle;
    if (!this.on || !b) return false;
    if (yaw === undefined) {
      const { goal } = b;
      b.snap({ x: goal.x, y: (goal.ref?.y ?? groundY(goal.x, goal.z)) + 1.2, z: goal.z });
    } else {
      b.aimAt(yaw, pitch ?? b.look);
      b.align();
    }
    this.look();
    return true;
  }
  fire(at?: { x: number; z: number }): boolean {
    if (!this.on || !this.battle!.fire(at)) return false;
    this.drain();
    return true;
  }
  mg(on: boolean): boolean {
    if (!this.on) return false;
    this.battle!.mg = on;
    return true;
  }
  hurt(n: number): boolean {
    if (!this.on || this.battle!.over) return false;
    this.battle!.damage(n);
    this.drain();
    return true;
  }
  smash(what: 'barricade' | 'enemy', n = 1): number {
    if (!this.on) return 0;
    const count = what === 'barricade' ? this.battle!.destroyBarricade(n) : this.battle!.destroyEnemy(n);
    this.drain();
    return count;
  }
  complete(): boolean {
    if (!this.on || !this.battle!.complete()) return false;
    this.drain();
    return true;
  }
  /** 카드가 뜨기 전의 숨 고르기를 없앤다 */
  settle(): void {
    this.hold = -1;
  }
  state(active: boolean) {
    const b = this.battle;
    if (!b) return { active: false, x: 0, z: 0, heading: 0, turretYaw: 0, pitch: 0, speed: 0, reload: 0, ready: false, zoom: 1, hp: 0, alive: false, shells: 0, barricades: [], enemies: [], gate: { progress: 0, secured: false }, mg: false, shots: 0, hits: 0, kills: 0, sec: 0 };
    const { me } = b;
    const r2 = (n: number): number => Math.round(n * 100) / 100;
    return {
      active, x: r2(me.x), z: r2(me.z), heading: me.heading, turretYaw: me.turretYaw, pitch: me.pitch, speed: r2(me.speed),
      reload: r2(me.reload), ready: b.ready, zoom: b.zoomed ? TANK.zoom : 1, hp: Math.ceil(me.hp), alive: me.alive, shells: b.shells,
      barricades: b.barricades.map((q) => ({ id: q.id, hp: Math.ceil(q.hp), destroyed: q.destroyed, x: q.x, z: q.z })),
      enemies: b.enemies.map((e) => {
        const { sx, sy } = project({ x: e.x, y: e.y + 1.2, z: e.z }, this.game.camera);
        return { id: e.id, kind: e.kind, hp: Math.ceil(e.hp), destroyed: !e.alive, awake: e.awake, x: r2(e.x), z: r2(e.z), sx, sy };
      }),
      gate: { progress: r2(b.gate.progress), secured: b.gate.secured, open: b.gateOpen, x: GATE.x, z: GATE.z },
      mg: b.mg, shots: b.shots, hits: b.hits, kills: b.kills, sec: r2(b.time), assists: b.assists, score: b.score,
      aim: { x: r2(b.aim.x), z: r2(b.aim.z), dist: r2(b.aim.dist), lock: b.aim.lock?.id ?? null },
      mates: b.mates.map((m) => ({ id: m.id, hp: Math.ceil(m.hp), alive: m.alive, x: r2(m.x), z: r2(m.z) })),
      squad: b.feet.filter((f) => f.team === 'ally' && f.alive).length,
      goal: { kind: b.goal.kind, id: b.goal.ref?.id ?? null },
    };
  }
}
