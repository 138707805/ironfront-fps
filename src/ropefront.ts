import * as THREE from 'three';
import { Beachhead } from './core/beachhead';
import { FastRope, ROPE_AT, ROPE_EYE, ROPE_SPOT, ROPE_TOP } from './core/fastrope';
import { clamp, lerp, mulberry32 } from './core/math';
import { PHYS } from './core/physics';
import type { Game } from './game';
import { ROPE_RADIO } from './story';
import { RopeUi } from './ui/fastrope';
import { FastRopeView } from './view/fastrope';

/** 연출 뒤 플레이어가 서는 자리: 착지점 물가, 해변(동쪽)을 본다 */
export const ROPE_STAND = { x: ROPE_SPOT.x, y: ROPE_SPOT.y, z: ROPE_SPOT.z, yaw: -Math.PI / 2 } as const;

/**
 * 수송헬기 고속 레펠 강하(core/fastrope)를 Game의 화면·소리·입자에 잇는다.
 * 접안 시네마틱처럼 매치를 멈춰 둔 채 자기 시계로 흐르고, 끝나면 플레이어를 착지점에 세운다.
 */
export class RopeFront {
  readonly rope = new FastRope();
  private readonly ui: RopeUi;
  private readonly view = new FastRopeView();
  private scene: THREE.Scene | null = null;
  private dustT = 0;
  private captionShown = -1;
  private readonly rng = mulberry32(0x2801);
  private rnd(a: number): number {
    return (this.rng() * 2 - 1) * a;
  }

  constructor(private readonly game: Game) {
    this.ui = new RopeUi(() => void game.skipLanding());
  }
  /** 자유 모드의 해변 돌파 임무 */
  get op(): Beachhead | null {
    const { mission } = this.game.sim;
    return mission instanceof Beachhead ? mission : null;
  }
  get active(): boolean {
    return this.rope.active;
  }
  /** 아직 로프를 타고 있는 동안의 높이(m): 남은 높이 안내에 쓴다 */
  get height(): number {
    return Math.max(0, this.rope.feet - ROPE_SPOT.y);
  }

  /* ---------- 시작과 끝 ---------- */
  open(): void {
    const { game } = this;
    const { sim } = game;
    this.rope.start();
    this.dustT = 0;
    this.captionShown = -1;
    game.beach.open();
    this.op?.muster(sim);
    this.op?.watch(game.beach.holdout!.posts.filter((p) => p.kind === 'nest'));
    if (!this.scene) {
      this.scene = game.world.scene;
      this.scene.add(this.view.group);
    }
    this.ui.screen(true, 'approach');
    this.ui.height(ROPE_TOP - ROPE_EYE);
    game.trauma = 0;
    game.sound.chopper(0.22);
    this.ui.caption(ROPE_RADIO[0]!.line);
  }
  close(): void {
    this.rope.reset();
    this.detach();
    this.ui.screen(false);
    this.ui.height(null);
    this.game.sound.chopper(0);
  }
  private detach(): void {
    if (!this.scene) return;
    this.scene.remove(this.view.group);
    this.view.dispose();
    this.scene = null;
  }
  /** 연출이 끝났거나 건너뛰었다: 플레이어를 착지점에 세우고 조작을 돌려준다 */
  begin(skipped: boolean): void {
    const { game, op } = this;
    const { sim, sound } = game;
    const p = sim.player;
    Object.assign(p, ROPE_STAND, { vx: 0, vy: 0, vz: 0, pitch: 0, grounded: true });
    p.spawnAt = sim.time;
    sound.chopper(0);
    sound.clearEars();
    game.trauma = 0;
    game.post.shock = 0;
    this.rope.phase = skipped ? 'skipped' : 'done';
    this.detach();
    this.ui.screen(false);
    this.ui.height(null);
    if (op) game.hud.banner(`${op.current!.name} · ${op.current!.order}`, 'ally');
  }

  /* ---------- 연출 ---------- */
  /** dt는 실제 시간이다. 끝났으면 true. */
  step(dt: number): boolean {
    const { game, rope } = this;
    const { sound } = game;
    for (const c of rope.step(dt)) this.on(c.id);
    if (!rope.active) return true;
    // 큰 날이 공기를 때리는 소리: 가까이 올수록 크고, 로프를 타면 조금씩 멀어진다
    const near = rope.t < ROPE_AT.descend ? 0.5 + 0.4 * clamp(rope.t / ROPE_AT.hover, 0, 1) : lerp(0.9, 0.45, rope.drop);
    sound.chopper(near);
    this.wash(dt);
    const line = ROPE_RADIO.filter((r) => rope.t >= r.at).at(-1);
    if (line && this.captionShown !== ROPE_RADIO.indexOf(line)) {
      this.captionShown = ROPE_RADIO.indexOf(line);
      if (this.ui.caption(line.line)) sound.squelch();
    }
    return false;
  }
  private on(id: string): void {
    const { game } = this;
    const { sound } = game;
    switch (id) {
      case 'door':
        sound.clang(1.5, -0.3);
        return;
      case 'rope': {
        for (let i = 0; i < 3; i++) sound.clang(0.6, -0.3 + this.rnd(0.2));
        return;
      }
      case 'grab':
        return sound.swap();
      case 'touch': {
        // 착지: 무릎과 발목에 충격이 오고, 로프가 손에서 풀린다
        sound.slam(0.9);
        sound.clang(2, 0.1);
        game.trauma = Math.max(game.trauma, game.still.matches ? 0.3 : 0.85);
        for (let i = 0; i < 22; i++) {
          const a = (i / 22) * Math.PI * 2;
          game.fx.emit({ x: ROPE_SPOT.x + Math.cos(a) * 0.4, y: 0.18, z: ROPE_SPOT.z + Math.sin(a) * 0.4, vx: Math.cos(a) * (1.4 + this.rng() * 1.8), vy: 0.7 + this.rng() * 1.2, vz: Math.sin(a) * (1.4 + this.rng() * 1.8), life: 0.9, size: 0.3, grow: 2.2, color: 0xcbb68c, alpha: 0.5, gravity: 2.2, drag: 2.4 });
        }
        return;
      }
      case 'release':
        return sound.clang(1, 0);
      case 'ready':
        return sound.order();
      case 'go':
        return;
    }
  }
  /** 헬기 아래로 바람이 원을 그리며 물과 모래를 밀어낸다. 로프를 타고 내려올수록 가까워진다 */
  private wash(dt: number): void {
    const { game, rope } = this;
    const { fx } = game;
    const still = game.still.matches;
    const k = rope.t < ROPE_AT.hover ? clamp(rope.t / ROPE_AT.hover, 0, 1) : 1;
    const rate = still ? 6 : 22;
    for (this.dustT += dt * rate * k; this.dustT >= 1; this.dustT--) {
      const a = this.rng() * Math.PI * 2;
      const r = 1 + this.rng() * 5;
      const x = ROPE_SPOT.x + Math.cos(a) * r;
      const z = ROPE_SPOT.z + Math.sin(a) * r;
      const water = x < -50;
      fx.emit({ x, y: 0.15, z, vx: Math.cos(a) * (2.4 + this.rng() * 2.4), vy: 0.5 + this.rng() * 1.1, vz: Math.sin(a) * (2.4 + this.rng() * 2.4), life: 0.9 + this.rng() * 0.5, size: 0.42, grow: 2.4, color: water ? 0xe6f0f2 : 0xc7b089, alpha: 0.3, gravity: 1.6, drag: 1.8 });
      if (rope.drop > 0.35 && this.rng() < 0.5) fx.emit({ x: ROPE_SPOT.x + this.rnd(1.2), y: 0.1, z: ROPE_SPOT.z + this.rnd(1.2), vx: this.rnd(1.2), vy: 0.9 + this.rng() * 1.2, vz: this.rnd(1.2), life: 0.7, size: 0.2, grow: 1.8, color: 0xd8c8a4, alpha: 0.4, gravity: 3, drag: 1.5 });
    }
  }

  /* ---------- 화면 ---------- */
  camera(dt: number): void {
    const { game, rope } = this;
    const { camera: c, still } = game;
    const q = rope.camera(game.world.time.value + dt, still.matches);
    game.trauma = Math.max(0, game.trauma - dt * 1.5);
    const sh = still.matches ? 0 : game.trauma ** 2;
    const t = rope.t * 38;
    c.up.set(0, 1, 0);
    c.position.set(q.x + Math.sin(t * 0.91) * sh * 0.08, q.y + Math.sin(t * 1.19 + 1) * sh * 0.12, q.z + Math.sin(t * 1.03 + 2) * sh * 0.08);
    c.rotation.set(q.pitch + Math.sin(t * 1.1) * sh * 0.05, q.yaw + Math.sin(t * 0.83 + 2) * sh * 0.03, q.roll + Math.sin(t * 1.27 + 4) * sh * 0.06, 'YXZ');
    game.setFov(q.fov);
    this.view.update(game.world.time.value + dt, rope.phase, rope.heli, rope.ropeOut, rope.drop, c, still.matches);
  }
  /** 카메라가 자리를 잡은 뒤 */
  draw(dt: number): void {
    const { game, rope } = this;
    if (!rope.active) {
      if (this.scene) this.detach();
      this.ui.screen(false);
      this.ui.height(null);
      return;
    }
    void dt;
    this.ui.screen(true, rope.phase);
    this.ui.height(rope.drop > 0 && rope.drop < 1 ? this.height : null);
    void game;
  }

  state() {
    const { game } = this;
    return { ...this.rope.state(), height: Math.round(this.height * 10) / 10, op: this.op?.state(game.sim) ?? null, stand: ROPE_STAND };
  }
  /** 자동 검증용: 연출의 그 초로 옮긴다 */
  seek(sec: number): boolean {
    if (this.game.phase !== 'playing' || !this.rope.seek(sec)) return false;
    this.ui.screen(true, this.rope.phase);
    return true;
  }
  /** 건너뛸 때의 착지점과 눈높이 */
  static readonly EYE = ROPE_EYE;
  static readonly PHYS_HEIGHT = PHYS.height;
}
