import { Blackout, type BlackoutEvent } from '../core/blackout';
import { foesOf } from '../core/cqb';
import { DEPOT_PLAN } from '../core/depotmap';
import type { Dialogue } from '../core/dialogue';
import { OFFICE, OUTAGE } from '../core/environment';
import { glareOf } from '../core/glare';
import { CT_KEYS, NVG_KEY } from '../input';
import type { Line, Scene } from '../story';
import { NvgUi } from '../ui/opshud';
import { r2, rnd } from './base';
import { CqbFront, type CqbSite } from './cqb';

const LINES: readonly Line[] = [['여우-1', '구역 확보. 다음 문으로.']];
const SITE: CqbSite = { mode: 'depot', plan: DEPOT_PLAN, inside: -40.5, title: '대테러 작전 · 창고 사무동', cleared: '건물 확보 · 테러범 전원 제압', lines: LINES };
const DARK = { id: 'ct-dark', title: '', lines: [['매-1', '전원이 끊겼다! 야간투시경 켜!'], ['여우-1', '저쪽이 차단기를 터뜨렸어. 비상등만 남았다.']] } as unknown as Scene;

/** 대테러 작전: 규칙과 문은 제9막과 같고 건물만 다르다. 손전등 없이 들어가고, 도중에 전기가 나간다. */
export class CtFront extends CqbFront {
  override readonly env = OFFICE;
  protected override readonly site = SITE;
  private grid = new Blackout();
  private readonly nvgUi = new NvgUi();
  private sparkT = 0;

  /** 제9막의 대사는 부르지 않는다 */
  override scene(_: Dialogue): Scene | null {
    return null;
  }
  protected override get torch(): boolean {
    return false;
  }
  get tally(): { kills: number; total: number } {
    return { kills: this.mission?.record().kills ?? 0, total: foesOf(DEPOT_PLAN) };
  }

  protected override begin(): void {
    super.begin();
    // 구역을 확보한 뒤 다시 들어가면 전기는 이미 나가 있다
    this.grid = new Blackout(this.mission!.secured > 0);
    this.sparkT = 0;
    document.body.dataset.ct = this.grid.out ? 'dark' : 'lit';
    if (this.grid.out) this.darken();
  }
  override close(): void {
    if (this.on) {
      this.game.world.power(true);
      this.nvgUi.hide();
      delete document.body.dataset.ct;
    }
    super.close();
  }
  private darken(): void {
    this.game.relight(OUTAGE);
    this.game.world.power(false);
    document.body.dataset.ct = 'dark';
  }

  protected override tick(dt: number): void {
    super.tick(dt);
    const { game, grid } = this;
    if (game.phase !== 'playing') return;
    if (game.input.taps.has(NVG_KEY) && game.sim.player.alive) grid.toggle();
    for (const k of ['flash', 'smoke'] as const) if (game.input.taps.has(CT_KEYS[k]) && !this.lob(k)) game.sound.dry();
    grid.step(dt, this.mission!.secured, this.inside);
    this.drain();
    if (!grid.out) return;
    // 전기가 없으니 등도 울지 않는다. 터진 등에서는 한동안 불똥이 떨어진다.
    game.sound.hum(0);
    if (grid.sec < 4 && (this.sparkT -= dt) <= 0) this.pop(0.16 + Math.random() * 0.3, 1);
  }
  /** 섬광탄이나 연막탄을 보는 쪽으로 바로 던진다. 투척무기를 고르지 않아도 된다. */
  lob(kind: 'flash' | 'smoke'): boolean {
    const { sim } = this.game;
    return this.on && (kind === 'flash' ? sim.throwFlash() : sim.throwSmoke());
  }
  private drain(): void {
    for (const e of this.grid.events.splice(0)) this.onGrid(e);
  }
  private onGrid(e: BlackoutEvent): void {
    const { game } = this;
    if (e === 'out') {
      this.darken();
      game.sound.breaker();
      this.jolt(0.35);
      this.pop(0.1, 4);
      return game.talk.force(DARK, this.clock);
    }
    if (e === 'locked') {
      this.nvgUi.refuse();
      return game.sound.dry();
    }
    game.sound.nvg(e === 'on');
  }
  /** 가까운 작업등 n개가 불똥을 튀기며 터진다 */
  private pop(next: number, n: number): void {
    const { camera, sound, fx } = this.game;
    this.sparkT = next;
    const near = (l: { x: number; z: number }): number => Math.hypot(l.x - camera.position.x, l.z - camera.position.z);
    const list = this.lamps.filter((l) => l.kind === 0).sort((a, b) => near(a) - near(b)).slice(0, 5);
    for (const l of n > 1 ? list.slice(0, n) : list.slice(Math.floor(Math.random() * list.length)).slice(0, 1)) {
      this.sparks({ x: l.x, y: l.y - 0.1, z: l.z }, n > 1 ? 14 : 6);
      fx.muzzle(camera.position.clone().set(l.x + rnd(0.1), l.y - 0.1, l.z), n > 1 ? 1.6 : 0.8, n > 1 ? 14 : 5);
      if (n > 1) sound.shards(near(l), 0);
    }
  }

  override draw(): void {
    super.draw();
    const { game, grid } = this;
    game.renderer.toneMappingExposure = game.env.exposure * grid.exposure;
    game.post.nvg = grid.tube;
    this.nvgUi.update(grid, game.input.touch, game.post.enabled);
    this.nvgUi.cans(game.sim);
  }

  /* ---------- 자동 검증용 ---------- */
  blackout(): boolean {
    if (!this.on || !this.grid.cut()) return false;
    this.drain();
    return true;
  }
  nvg(on?: boolean): boolean {
    if (!this.on) return false;
    const ok = this.grid.toggle(on);
    this.drain();
    return ok;
  }
  /** 문 밖 등의 후광과 발광. 작전이 아닐 때는 비운다. */
  glare() {
    const g = this.on ? glareOf(this.game.layout, this.game.env, SITE.inside) : null;
    return g ?? { lamps: [], maxGlow: 0, emissive: 0, ambient: 0, exposure: 0, street: 0 };
  }
  ctState() {
    const { on, grid } = this;
    const { sim } = this.game;
    return { glare: this.glare(), throws: { flash: on ? sim.flashCount : 0, smoke: on ? sim.smokeCount : 0, blinded: on ? sim.soldiers.filter((s) => s.team === 'enemy' && s.alive && sim.flash.blindAt(sim.eye(s)) > 0.1).length : 0 }, active: on, blackout: on && grid.out, blackoutSec: on && grid.out ? r2(grid.sec) : 0, nvg: { available: on && grid.available, on: on && grid.on }, flashlight: false as const, ...this.doorState() };
  }
}
