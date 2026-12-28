import type * as THREE from 'three';
import { cues12 } from '../core/campaign12';
import { CQB_TOTAL, CqbMission, freshCheckpoint, isDoorDir, NEST, type CqbEvent, type DoorDir } from '../core/cqb';
import type { Dialogue } from '../core/dialogue';
import { UNDERGROUND } from '../core/environment';
import type { Prop } from '../core/layout';
import { clamp, type Vec3 } from '../core/math';
import { CAMPAIGN12, type Scene } from '../story';
import { CqbUi } from '../ui/missions';
import type { BunkerView } from '../view/missions/cqb';
import { at2, r2, SkyMission } from './base';

/** 벙커의 서쪽 문. 이 안쪽에서만 소리가 울리고 손전등을 켠다. */
const INSIDE = -46.5;
/** 다가오는 적이 이만큼 가까우면 알린다(m) */
const CLOSE = 9;

/** 제9막 벙커 소탕. 총싸움은 보병 전장이, 문·소리·구역은 core/cqb가 맡는다. */
export class CqbFront extends SkyMission<BunkerView> {
  readonly env = UNDERGROUND;
  private mission: CqbMission | null = null;
  private readonly ui = new CqbUi();
  private readonly cues = cues12<CqbMission>({
    'c12-cqb-low': () => this.game.sim.player.hp < 30,
    'c12-cqb-done': (m) => m.done,
    'c12-cqb-command': (m) => m.secured === 3 && !m.done,
    'c12-cqb-hall': (m) => m.secured === 2,
    'c12-cqb-control': (m) => m.secured === 1,
    'c12-cqb-start': (m) => !m.secured && m.time > 0.8,
  });
  private lamps: readonly Prop[] = [];
  private inside = false;

  get clock(): number {
    return this.mission!.time + this.mission!.outro;
  }
  /** 총을 든 채로 싸우므로 보병 전장이 그대로 돈다 */
  override get manned(): boolean {
    return false;
  }
  scene(d: Dialogue): Scene | null {
    return this.cues(this.mission!, d);
  }
  protected async load(): Promise<BunkerView> {
    return new (await import('../view/missions/cqb')).BunkerView();
  }

  /** 막을 새로 시작한다. 확보한 구역은 다시 하기에서만 이어진다. */
  restart(): void {
    this.mission = null;
  }
  protected begin(): void {
    const { game } = this;
    const last = this.mission?.saved;
    const from = last ? { ...last, retries: last.retries + 1 } : freshCheckpoint();
    game.deploy('bunker', 0, (layout) => {
      this.lamps = layout.lamps;
      return (this.mission = new CqbMission(from));
    }, this.env);
    this.mission!.setup(game.sim);
    this.dress('cqb');
    game.placePlayer();
    this.ui.reset();
    this.inside = false;
    game.input.lock();
    game.hud.banner(from.secured ? `체크포인트 · 구역 ${from.secured + 1}부터` : '제9막 · 벙커 소탕', 'ally');
  }

  protected tick(): void {
    const { game } = this;
    const m = this.mission!;
    const { pressed } = game.input;
    for (const e of m.events.splice(0)) this.on9(e);
    if (game.phase !== 'playing') return;
    if (game.sim.player.alive) {
      if (pressed.use) m.use(game.sim);
      else if (pressed.pull) m.use(game.sim, 'pull');
    }
    pressed.use = pressed.pull = false;
    const { x, y, z } = game.camera.position;
    const inside = x > INSIDE;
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
        if (!m.done) this.chat(CAMPAIGN12.lines.cqb);
        return sound.captured();
      case 'crossed':
        return ui.say('연막 돌파 — 기관총을 따돌렸습니다', m.time, 3);
      case 'done':
        hud.banner('벙커 소탕 완료!', 'ally');
        this.won = true;
        return this.end.won(this.record());
      case 'fail':
        return sound.lost();
    }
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
    this.view?.update(m, camera, p.alive && camera.position.x > INSIDE - 2);
    const door = p.alive && !m.over ? m.doorNear(p) : null;
    const ways = !!m.prompt(sim);
    const act = ways ? (game.input.touch ? '안으로 밀기 · 밖으로 당기기' : 'E 안으로 밀기 · Q 밖으로 당기기') : door && (door.locked ? '잠긴 철문' : `${game.input.touch ? '' : 'E '}문 ${door.state === 'open' || door.state === 'opening' ? '닫기' : '열기'}`);
    document.getElementById('t-use')!.classList.toggle('ready', !!door);
    this.ui.update(m, p, camera, {
      near: m.foes.some((f) => f.who.alive && f.huntT > 0 && Math.hypot(f.who.x - p.x, f.who.z - p.z) < CLOSE),
      nade: !!sim.incoming(),
      door: act || '',
      ways,
    });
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
  private ask(m: CqbMission): { id: string; actions: DoorDir[] } | null {
    const door = m.prompt(this.game.sim);
    return door && { id: door.def.id, actions: ['push', 'pull'] };
  }
  state() {
    const m = this.on ? this.mission : null;
    if (!m) return { active: false, sector: 0, name: '', sectors: 4, secured: 0, left: 0, killed: 0, total: CQB_TOTAL, hp: 0, done: false, failed: false, sec: 0, checkpoint: 0, prompt: null, exposure: 0, doors: [], foes: [] };
    const { player } = this.game.sim;
    const r = m.record();
    return {
      active: true, sector: m.sector.no as number, name: m.sector.name, sectors: 4, secured: m.secured, left: m.left, killed: r.kills + m.foes.length - m.left, total: CQB_TOTAL,
      hp: Math.max(0, Math.ceil(player.hp)), done: m.done, failed: m.failed || !player.alive, sec: r2(m.time), checkpoint: m.saved.secured, retries: r.retries, smokes: r.smokes, crossed: !!r.crossed, gunner: !!m.gunner,
      door: m.doorNear(player)?.def.id ?? null,
      prompt: this.ask(m), exposure: r2(m.exposure(player)),
      player: at2(player),
      doors: m.doors.map((d) => ({ id: d.def.id, x: d.def.x, z: d.def.z, state: d.state as string, locked: d.locked, dir: d.dir as string, hinge: d.hinge as number, exposed: r2(d.exposed) })),
      foes: m.foes.filter((f) => f.who.alive).map((f) => ({ ...at2(f.who as Vec3), hunting: f.huntT > 0 })),
    };
  }
}
