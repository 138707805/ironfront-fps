import * as THREE from 'three';
import type { Environment } from '../core/environment';
import type { Dialogue } from '../core/dialogue';
import type { Vec3 } from '../core/math';
import type { Game } from '../game';
import type { Line, Scene } from '../story';

/** 화면을 차지하는 자리. 전차 전선과 새 막들이 Game에 같은 모양으로 보인다. */
export interface Seat {
  readonly clock: number;
  /** cut: 컷신이면 지난 시간 */
  camera(dt: number, cut: number | null): void;
  /** 그림자가 따라다닐 자리 */
  focus(out: THREE.Vector3, cut: number | null): void;
  draw(dt: number, playing: boolean): void;
}
export interface MissionView {
  readonly group: THREE.Group;
}
export interface MissionEnd {
  /** 이긴 순간. 카드가 뜨기 전에 기록부터 남긴다. */
  won(record: object): void;
  done(): void;
  lost(record: object): void;
}
/** 이긴 뒤와 진 뒤에 카드가 뜨기까지(초) */
const HOLD = { won: 3.4, lost: 2.6 } as const;

const v = new THREE.Vector3();
export const rnd = (a: number): number => (Math.random() * 2 - 1) * a;

/**
 * 새 네 막의 공통 틀. 규칙은 core에, 화면은 view/missions에 있고 여기서는 둘을 Game과 잇는다.
 * 화면 모듈은 처음 번들에 넣지 않고 타이틀이 한가할 때 따로 받는다.
 */
export abstract class SkyMission<V extends MissionView = MissionView> implements Seat {
  on = false;
  abstract readonly env: Environment;
  protected view: V | null = null;
  protected hold = -1;
  protected won = false;
  private loading: Promise<void> | null = null;
  private chatNo = 0;

  constructor(protected readonly game: Game, protected readonly end: MissionEnd) {}

  abstract readonly clock: number;
  /** 지금 틀 무전 장면 */
  abstract scene(d: Dialogue): Scene | null;
  /** 새 판의 규칙을 만들고 전장을 편다 */
  protected abstract begin(): void;
  protected abstract tick(dt: number): void;
  protected abstract load(): Promise<V>;
  abstract record(): object;
  /** 바로 이긴다 (자동 검증용) */
  abstract complete(): boolean;
  abstract state(): object;
  abstract camera(dt: number): void;
  abstract focus(out: THREE.Vector3): void;
  abstract draw(dt: number, playing: boolean): void;

  /** 조종석에 앉아 보병 전장이 멈춰 있는지 */
  get manned(): boolean {
    return this.on;
  }
  /** 땅의 것을 모두 감추는 높은 하늘인지 */
  protected get bare(): boolean {
    return false;
  }

  /** 화면 모듈을 받아 둔다. 두 번 불러도 한 번만 받는다. */
  warm(): Promise<void> {
    return (this.loading ??= this.load().then((view) => void (this.view = view), (e: unknown) => {
      this.loading = null;
      throw e;
    }));
  }
  open(): void {
    this.hold = -1;
    this.won = false;
    this.on = true;
    this.begin();
    if (this.view) this.show(true);
    else this.warm().then(() => this.on && this.show(true), () => this.game.hud.banner('화면을 받지 못했습니다. 연결을 확인하고 다시 시작하세요', 'enemy'));
  }
  close(): void {
    if (!this.on) return;
    this.on = false;
    this.show(false);
    this.dress(null);
    this.lens(null);
    this.game.sound.quiet();
  }
  protected show(on: boolean): void {
    const { world } = this.game;
    if (this.bare) world.cover(on);
    if (!this.view) return;
    if (on) world.scene.add(this.view.group);
    else this.view.group.removeFromParent();
  }
  /** 화면의 옷: sky는 막의 이름표, view는 보병 HUD를 걷어 내는 조종석 */
  protected dress(sky: string | null, view: string | null = null): void {
    const { dataset } = document.body;
    if (sky) dataset.sky = sky;
    else delete dataset.sky;
    if (view) dataset.view = view;
    else delete dataset.view;
  }
  /** 멀리까지 보이는 렌즈. null이면 원래대로. */
  protected lens(far: number | null): void {
    const { camera } = this.game;
    camera.near = far ? 0.25 : 0.08;
    camera.far = far ?? 700;
    camera.updateProjectionMatrix();
  }

  step(dt: number): void {
    // 화면이 아직 오지 않았으면 조종석의 시계를 세워 둔다
    if (!this.view && this.manned) return;
    this.tick(dt);
    if (this.hold < 0 || this.game.phase !== 'playing' || (this.hold -= dt) > 0) return;
    this.hold = -1;
    if (this.won) this.end.done();
    else this.end.lost(this.record());
  }
  protected win(): void {
    this.won = true;
    this.hold = HOLD.won;
    this.end.won(this.record());
  }
  protected fail(): void {
    this.hold = HOLD.lost;
  }
  /** 카드가 뜨기 전의 숨 고르기를 없앤다 */
  settle(): void {
    this.hold = -1;
  }

  /** 대화가 비어 있을 때만 끼어드는 한마디 */
  protected chat(list: readonly Line[]): void {
    const { talk } = this.game;
    if (talk.scene) return;
    talk.force({ id: `c10-line-${this.chatNo}`, title: '', lines: [list[this.chatNo++ % list.length]!] } as unknown as Scene, this.clock);
  }
  /** 카메라에 얹을 흔들림의 세기 */
  protected shake(dt: number): number {
    const { game } = this;
    game.trauma = Math.max(0, game.trauma - dt * 1.4);
    return game.still.matches ? 0 : game.trauma ** 2;
  }
  protected jolt(k: number): void {
    this.game.trauma = Math.min(1, Math.max(this.game.trauma, k));
  }

  /* ---------- 하늘의 폭발과 연기. drift: 틀이 앞으로 나아가 뒤로 밀리는 빠르기 ---------- */
  protected blast(p: Vec3, size: number, drift = 0): void {
    const { fx } = this.game;
    fx.muzzle(v.set(p.x, p.y, p.z), size * 9, 0);
    for (let i = 0; i < 26; i++) {
      const hot = i < 12;
      const k = Math.random();
      fx.emit({ x: p.x + rnd(size), y: p.y + rnd(size), z: p.z + rnd(size), vx: rnd(9 * size), vy: rnd(8 * size) + 2, vz: rnd(9 * size) + drift * (hot ? 0.3 : 0.7), life: hot ? 0.4 + k * 0.35 : 1.6 + k * 1.6, size: (hot ? 2 : 2.6) * size, grow: (hot ? 3 : 3.4) * size, color: hot ? (i % 2 ? 0xff8a2c : 0xffd27a) : i % 3 ? 0x3a3532 : 0x5e5650, alpha: hot ? 0.95 : 0.6, add: hot ? 0.9 : 0, drag: 1.6 });
    }
    for (let i = 0; i < 12; i++) fx.emit({ x: p.x, y: p.y, z: p.z, vx: rnd(26 * size), vy: rnd(24 * size), vz: rnd(26 * size) + drift * 0.4, life: 0.7 + Math.random() * 0.7, size: 0.4, color: 0xffcf7a, add: 1, gravity: 14 });
    fx.debris(p.x, p.y, p.z, 0, 0.4, 0, 0x3c4143, 8, 0.5 * size, 16, 2.4, 0, [1, 0.3, 2.4]);
  }
  /** 연기 한 덩이. fire면 불꽃이 섞인다. */
  protected puff(p: Vec3, size: number, dark: boolean, fire: boolean, drift = 0, life = 2.4): void {
    const { fx } = this.game;
    fx.emit({ x: p.x + rnd(0.4), y: p.y + rnd(0.4), z: p.z + rnd(0.4), vx: rnd(0.8), vy: 0.8 + rnd(0.6), vz: drift + rnd(0.8), life: life * (0.7 + Math.random() * 0.6), size, grow: size * 1.1, color: dark ? 0x2f2b29 : 0xc8cdd0, alpha: dark ? 0.62 : 0.4 });
    if (fire) fx.emit({ x: p.x + rnd(0.5), y: p.y + rnd(0.5), z: p.z + rnd(0.5), vz: drift * 0.7, life: 0.35, size: size * 1.2, grow: -size, color: Math.random() < 0.5 ? 0xff7a22 : 0xffb84e, alpha: 0.9, add: 1 });
  }
  protected sparks(p: Vec3, n: number, drift = 0): void {
    for (let i = 0; i < n; i++) this.game.fx.emit({ x: p.x + rnd(0.8), y: p.y + rnd(0.6), z: p.z + rnd(0.8), vx: rnd(14), vy: rnd(12), vz: rnd(14) + drift * 0.6, life: 0.25 + Math.random() * 0.3, size: 0.55, color: i % 2 ? 0xffd27a : 0xfff0c0, add: 1, gravity: 9 });
  }
}
/** 소수 둘째 자리까지 */
export const r2 = (n: number): number => Math.round(n * 100) / 100;
export const at2 = ({ x, y, z }: Vec3): Vec3 => ({ x: r2(x), y: r2(y), z: r2(z) });
