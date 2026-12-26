import type { Mode } from './mode';
import type { Rng } from './math';

export type Cue = 'wave' | 'shell' | 'ramp' | 'pillbox';
/** 파도 한 번의 길이(초) */
export const SWELL_SEC = 7;
/** 다음 포격까지 (초) */
export const SHELL_GAP = [5, 10] as const;
/** 연막은 이 주기마다 앞쪽 몇 초 동안 피어오른다 (초) */
export const SMOKE = { every: 26, lasts: 11 } as const;
/** 물기둥이 솟는 바다 */
const SEA = { x0: -76, x1: -60, z: 48 };

/** 밀려왔다 빠지는 파도의 세기 0..1. 물결 셰이더와 파도 소리가 같은 박자를 쓴다. */
export const swellAt = (t: number): number => 0.5 + 0.5 * Math.sin((t / SWELL_SEC) * Math.PI * 2);

/** 해안 앰비언스의 상태와 박자. 소리는 audio가, 물기둥은 view가 이것을 받아 낸다. 시가전에서는 꺼져 있다. */
export class Ambient {
  on = false;
  time = 0;
  lastCue: Cue | null = null;
  private nextShell: number = SHELL_GAP[0];

  use(mode: Mode): void {
    this.on = mode === 'landing';
    this.time = 0;
    this.nextShell = SHELL_GAP[0];
    this.lastCue = null;
  }
  cue(c: Cue): void {
    if (this.on) this.lastCue = c;
  }
  get swell(): number {
    return this.on ? swellAt(this.time) : 0;
  }
  /** 모래밭에 연막이 피어오르는 동안 */
  get smoking(): boolean {
    return this.on && this.time % SMOKE.every < SMOKE.lasts;
  }
  /** 이번 프레임에 떨어진 포탄 자리, 없으면 null */
  step(dt: number, rng: Rng): { x: number; z: number } | null {
    if (!this.on) return null;
    const crest = Math.floor(this.time / SWELL_SEC);
    this.time += dt;
    if (Math.floor(this.time / SWELL_SEC) > crest) this.cue('wave');
    if (this.time < this.nextShell) return null;
    this.nextShell = this.time + SHELL_GAP[0] + rng() * (SHELL_GAP[1] - SHELL_GAP[0]);
    return this.shell(rng);
  }
  /** 포탄 한 발. 자리를 비우면 바다의 아무 곳이나 고른다. */
  shell(rng: Rng, x?: number, z?: number): { x: number; z: number } {
    this.cue('shell');
    return { x: x ?? SEA.x0 + rng() * (SEA.x1 - SEA.x0), z: z ?? (rng() * 2 - 1) * SEA.z };
  }
  state(muted: boolean, volume: number): { muted: boolean; volume: number; waves: boolean; artillery: boolean; lastCue: Cue | null } {
    return { muted, volume: muted ? 0 : volume, waves: this.on, artillery: this.on, lastCue: this.lastCue };
  }
}
