import type * as THREE from 'three';
import { BreachMission, DAMAGE_TEXT, isBreachMethod, METHOD_NAME, type BreachEvent, type BreachMethod } from '../core/breach';
import { cues12 } from '../core/campaign12';
import { BUNKER_PLAN, foesOf, freshCheckpoint, isDoorDir, NEST, type CqbEvent, type CqbPlan, type CqbMission, type DoorDir } from '../core/cqb';
import type { Dialogue } from '../core/dialogue';
import { doorPrompt, leafPose, signOf } from '../core/doorleaf';
import { UNDERGROUND, type Environment } from '../core/environment';
import type { Prop } from '../core/layout';
import { clamp, type Vec3 } from '../core/math';
import { BREACH_KEY, KICK_KEY } from '../input';
import type { Mode } from '../core/mode';
import { CAMPAIGN12, type Line, type Scene } from '../story';
import { CqbUi } from '../ui/missions';
import type { BunkerView } from '../view/missions/cqb';
import { at2, r2, visual, SkyMission } from './base';

const { rnd } = visual(0xb0c4);

/** 이 근접전이 벌어지는 건물: 지도와 설계도, 서쪽 문의 x(그 안쪽에서만 소리가 울리고 손전등을 켠다), 적어 줄 말 */
export interface CqbSite {
  mode: Mode;
  plan: CqbPlan;
  inside: number;
  title: string;
  cleared: string;
  lines: readonly Line[];
}
const BUNKER: CqbSite = { mode: 'bunker', plan: BUNKER_PLAN, inside: -46.5, title: '제9막 · 벙커 소탕', cleared: '벙커 소탕 완료!', lines: CAMPAIGN12.lines.cqb };
/** 다가오는 적이 이만큼 가까우면 알린다(m) */
const CLOSE = 9;

/** 제9막 벙커 소탕. 총싸움은 보병 전장이, 문·소리·구역은 core/cqb가 맡는다. */
export class CqbFront extends SkyMission<BunkerView> {
  readonly env: Environment = UNDERGROUND;
  protected readonly site: CqbSite = BUNKER;
  protected mission: BreachMission | null = null;
  private readonly ui = new CqbUi();
  private readonly cues = cues12<CqbMission>({
    'c12-cqb-low': () => this.game.sim.player.hp < 30,
    'c12-cqb-done': (m) => m.done,
    'c12-cqb-command': (m) => m.secured === 3 && !m.done,
    'c12-cqb-hall': (m) => m.secured === 2,
    'c12-cqb-control': (m) => m.secured === 1,
    'c12-cqb-start': (m) => !m.secured && m.time > 0.8,
  });
  protected lamps: readonly Prop[] = [];
  protected inside = false;

  get clock(): number {
    return this.mission!.time + this.mission!.outro;
  }
  /** 총을 든 채로 싸우므로 보병 전장이 그대로 돈다 */
  override get manned(): boolean {
    return false;
  }
  /** 화면의 빠르기. 폭약이 터진 직후에만 느려진다. */
  get tempo(): number {
    return this.on && this.mission && !this.game.still.matches ? this.mission.tempo : 1;
  }
  scene(d: Dialogue): Scene | null {
    return this.cues(this.mission!, d);
  }
  protected async load(): Promise<BunkerView> {
    return new (await import('../view/missions/cqb')).BunkerView(this.site.plan);
  }

  /** 막을 새로 시작한다. 확보한 구역은 다시 하기에서만 이어진다. */
  restart(): void {
    this.mission = null;
  }
  protected begin(): void {
    const { game } = this;
    const last = this.mission?.saved;
    const from = last ? { ...last, retries: last.retries + 1 } : freshCheckpoint();
    game.deploy(this.site.mode, 0, (layout) => {
      this.lamps = layout.lamps;
      return (this.mission = new BreachMission(from, this.site.plan));
    }, this.env);
    this.mission!.setup(game.sim);
    this.dress('cqb');
    game.placePlayer();
    this.ui.reset();
    this.inside = false;
    game.input.lock();
    game.hud.banner(from.secured ? `체크포인트 · 구역 ${from.secured + 1}부터` : this.site.title, 'ally');
  }

  protected tick(_dt: number): void {
    const { game } = this;
    const m = this.mission!;
    const { pressed } = game.input;
    for (const e of m.events.splice(0)) this.on9(e);
    for (const e of m.out.splice(0)) this.onBreach(e);
    if (game.phase !== 'playing') return;
    if (game.sim.player.alive) {
      const { taps } = game.input;
      if (taps.has(BREACH_KEY)) this.breach('charge');
      else if (taps.has(KICK_KEY)) this.breach('kick');
      if (pressed.use) m.use(game.sim);
      else if (pressed.pull) m.use(game.sim, 'pull');
    }
    pressed.use = pressed.pull = false;
    const { x, y, z } = game.camera.position;
    const inside = x > this.site.inside;
    if (inside !== this.inside) game.sound.room((game.fx.roofed = this.inside = inside));
    // 가까운 등에서 전기가 운다
    game.sound.hum(clamp(1 - Math.min(...this.lamps.map((l) => Math.hypot(l.x - x, l.y - y, l.z - z))) / 6, 0, 1));
  }
  private on9(e: CqbEvent): void {
    const { game, ui } = this;
    const { sound, fx, hud } = game;
    const m = this.mission!;
    switch (e.t) {
      case 'door':
        // 부서지거나 걷어차인 문은 제 소리가 따로 난다
        if (e.mine && m.wearOf(e.door).breach) return;
        return sound.hinge(e.open, ...game.distPan(e.door.def.x, 1.2, e.door.def.z), e.dir);
      case 'locked':
        ui.say('잠긴 철문 — 이 구역의 적부터 제압하세요', m.time);
        return sound.rattle();
      case 'heard':
        hud.callout(e.who, '소리가 났다!', game.sim.time);
        return sound.shout(...game.distPan(e.who.x, 1.6, e.who.z), true);
      case 'mg': {
        const { x, y, z, nx, ny, nz, kind } = e.impact;
        const from = game.camera.position.clone().set(NEST.x - 0.7, NEST.y, NEST.z);
        sound.pillbox(...game.distPan(from.x, from.y, from.z));
        fx.muzzle(from, 1.2, 20);
        fx.tracerLine(from, e.impact, 0xffa04a);
        return fx.impact(x, y, z, nx, ny, nz, kind);
      }
      case 'secured':
        hud.banner(`구역 확보 · ${e.sector.name}`, 'ally');
        ui.say('체크포인트 저장 · 보급 완료', m.time, 3.4);
        if (!m.done) this.chat(this.site.lines);
        return sound.captured();
      case 'crossed':
        return ui.say('연막 돌파 — 기관총을 따돌렸습니다', m.time, 3);
      case 'done':
        hud.banner(this.site.cleared, 'ally');
        this.won = true;
        return this.end.won(this.record());
      case 'fail':
        return sound.lost();
    }
  }

  /* ---------- 문 사격과 브리칭 ---------- */
  /** 앞의 문을 뚫는다. id를 주면 그 문이다. */
  breach(method: BreachMethod, id?: string): boolean {
    const m = this.on ? this.mission : null;
    if (!m || m.over || !isBreachMethod(method)) return false;
    const { sim } = this.game;
    const d = id ? m.doors.find((q) => q.def.id === id) ?? null : m.breachable(sim);
    const ok = m.breach(sim, method, d);
    for (const e of m.out.splice(0)) this.onBreach(e);
    return ok;
  }
  private onBreach(e: BreachEvent): void {
    const { game, ui } = this;
    const { sound, fx, camera } = game;
    const m = this.mission!;
    const { x, z, axis } = e.door.def;
    const [d, pan] = game.distPan(x, 1.2, z);
    switch (e.t) {
      case 'mark':
        this.sparks(e.at, 3);
        return sound.doorHit(d, pan, 1 - e.hp / 100);
      case 'crack':
        this.sparks(e.at, 10);
        ui.say(`문 ${DAMAGE_TEXT[2]}`, m.time, 1.6);
        return sound.doorCrack(d, pan);
      case 'smash': {
        const [nx, nz] = axis === 'z' ? [e.push, 0] : [0, e.push];
        for (const y of [0.5, 1.2, 1.9]) {
          fx.debris(x, y, z, nx, 0.3, nz, 0x5b676c, 7, 0.13, 7, 1.8, 0, [1, 0.3, 1.8]);
          this.sparks({ x, y, z }, 6);
          for (let i = 0; i < 3; i++) this.puff({ x: x + nx * rnd(0.5) + rnd(0.3), y: y + rnd(0.3), z: z + nz * rnd(0.5) + rnd(0.3) }, 0.8, false, false, 0, 1.8);
        }
        this.jolt(e.by === 'shot' ? 0.3 : 0.55);
        if (e.by === 'shot') ui.say('문이 부서졌습니다', m.time, 1.8);
        return sound.doorSmash(d, pan);
      }
      case 'charge':
        ui.say('폭약 부착 — 문에서 물러나세요', m.time, 1.4);
        return sound.chargeSet(e.sec);
      case 'blast': {
        // 좁은 방에서는 바닥이 하얗게 타므로 빛을 줄인다
        fx.explosion(x, 1.2, z, false, false, 0.9, 0.16);
        fx.muzzle(camera.position.clone().set(x, 1.3, z), 2.2, 9);
        for (let i = 0; i < 16; i++) this.puff({ x: x + rnd(1.3), y: 0.5 + Math.abs(rnd(1.4)), z: z + rnd(1.3) }, 1.4, i % 3 > 0, i < 3, 0, 3.2);
        this.jolt(1);
        if (e.hurt) ui.hurt();
        ui.say(e.stunned ? `브리칭 성공 · 적 ${e.stunned}명 기절` : '브리칭 성공', m.time, 2.2);
        return sound.breachBlast();
      }
      case 'kick':
        this.jolt(0.35);
        for (let i = 0; i < 5; i++) this.puff({ x: x + rnd(0.6), y: 0.3 + Math.abs(rnd(0.8)), z: z + rnd(0.6) }, 0.5, false, false, 0, 1);
        return sound.doorKick();
      case 'solid':
        ui.say('잠긴 문은 발로 열리지 않습니다 — 폭약이나 산탄총으로', m.time, 2.2);
        return sound.rattle();
    }
  }

  /** 총에 단 손전등을 쓰는지 */
  protected get torch(): boolean {
    return true;
  }
  camera(): void {
    /* 보병의 눈은 Game이 맡는다 */
  }
  focus(out: THREE.Vector3): void {
    const { x, y, z } = this.game.sim.player;
    out.set(x, y, z);
  }
  draw(): void {
    const { game } = this;
    const { sim, camera } = game;
    const m = this.mission!;
    const p = sim.player;
    this.view?.update(m, camera, this.torch && p.alive && camera.position.x > this.site.inside - 2, game.world.time.value);
    const door = p.alive && !m.over ? m.doorNear(p) : null;
    const ways = !!m.prompt(sim);
    document.getElementById('t-use')!.classList.toggle('ready', !!door);
    this.ui.update(m, p, camera, {
      near: m.foes.some((f) => f.who.alive && f.huntT > 0 && Math.hypot(f.who.x - p.x, f.who.z - p.z) < CLOSE),
      nade: !!sim.incoming(),
      door: door ? { id: door.def.id, sign: signOf(door), act: doorPrompt(door, ways, game.input.touch) } : null,
      ways,
    });
    const breach = m.breachPrompt(sim, game.input.touch);
    const worn = p.alive ? door ?? m.doors.find((q) => m.wearOf(q).damaged && !m.wearOf(q).destroyed && Math.hypot(q.def.x - p.x, q.def.z - p.z) < 9) : null;
    this.ui.breach({ prompt: breach, wear: worn ? m.wearOf(worn) : null, fuse: m.charge?.t ?? 0, window: m.window, method: m.method && METHOD_NAME[m.method] });
  }

  record() {
    return this.mission!.record();
  }
  /* ---------- 자동 검증용 ---------- */
  private run<T>(f: (m: CqbMission) => T): T | null {
    return this.on && !this.mission!.over ? f(this.mission!) : null;
  }
  openDoor(id?: string, mode: DoorDir = 'push'): string | null {
    return isDoorDir(mode) ? this.run((m) => m.openDoor(this.game.sim, id, mode)?.def.id ?? null) : null;
  }
  kill(n = 1): number {
    return this.run((m) => m.kill(this.game.sim, n)) ?? 0;
  }
  skip(): boolean {
    if (!this.run((m) => m.skip(this.game.sim))) return false;
    this.game.placePlayer();
    return true;
  }
  complete(): boolean {
    if (!this.on || this.mission!.over) return false;
    while (this.mission!.skip(this.game.sim)) { /* 남은 구역을 차례로 넘긴다 */ }
    for (const e of this.mission!.events.splice(0)) this.on9(e);
    return true;
  }
  /** 문에 피해를 준다 (기본 25) */
  shootDoor(id: string, n = 25): boolean {
    const m = this.on ? this.mission : null;
    const d = m?.doors.find((q) => q.def.id === id);
    if (!m || !d || !Number.isFinite(n)) return false;
    const ok = m.harm(this.game.sim, d, n);
    for (const e of m.out.splice(0)) this.onBreach(e);
    return ok;
  }
  /** 문마다의 내구도와 뚫은 방법, 앞의 문과 남은 「진입 기회」 */
  doorState() {
    const m = this.on ? this.mission : null;
    return { doors: m ? m.doorState() : [], breach: m ? m.breachState(this.game.sim) : { near: null, method: null, t: 0, window: 0, slow: 0, stunned: 0 } };
  }
  /** 문마다 경첩 축과 손잡이 끝, 벌어진 각(도)과 틈(m) */
  doorInfo() {
    return (this.on ? this.mission!.doors : []).map((d) => {
      const { pivot, tip, angle, gap } = leafPose(d.def, d.swings, d.t);
      return { id: d.def.id, axis: d.def.axis, w: d.def.w, hinge: d.hinge, swings: d.swings, dir: d.dir, state: d.state, sign: signOf(d), locked: d.locked, open: r2(d.t), angleDeg: Math.round((angle * 180) / Math.PI), pivot: { x: r2(pivot.x), z: r2(pivot.z) }, tip: { x: r2(tip.x), z: r2(tip.z) }, gap: r2(gap) };
    });
  }
  private ask(m: CqbMission): { id: string; actions: DoorDir[] } | null {
    const door = m.prompt(this.game.sim);
    return door && { id: door.def.id, actions: ['push', 'pull'] };
  }
  state() {
    const m = this.on ? this.mission : null;
    const { sectors: { length: sectors } } = this.site.plan;
    const total = foesOf(this.site.plan);
    if (!m) return { active: false, sector: 0, name: '', sectors, secured: 0, left: 0, killed: 0, total, hp: 0, done: false, failed: false, sec: 0, checkpoint: 0, prompt: null, exposure: 0, doors: [], foes: [] };
    const { player } = this.game.sim;
    const r = m.record();
    return {
      active: true, sector: m.sector.no as number, name: m.sector.name, sectors, secured: m.secured, left: m.left, killed: r.kills + m.foes.length - m.left, total,
      hp: Math.max(0, Math.ceil(player.hp)), done: m.done, failed: m.failed || !player.alive, sec: r2(m.time), checkpoint: m.saved.secured, retries: r.retries, smokes: r.smokes, crossed: !!r.crossed, gunner: !!m.gunner,
      door: m.doorNear(player)?.def.id ?? null,
      prompt: this.ask(m), exposure: r2(m.exposure(player)),
      player: at2(player),
      doors: m.doors.map((d) => ({ id: d.def.id, x: d.def.x, z: d.def.z, state: d.state as string, locked: d.locked, dir: d.dir as string, hinge: d.hinge as number, open: r2(d.t), sign: signOf(d) as string, exposed: r2(d.exposed) })),
      foes: m.foes.filter((f) => f.who.alive).map((f) => ({ ...at2(f.who as Vec3), hunting: f.huntT > 0 })),
    };
  }
}
