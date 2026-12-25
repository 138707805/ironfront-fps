import { buildLayout, type CoverKind } from '../src/core/layout';
import { centerOf, type Cover } from '../src/core/covers';
import { idleInput, makeNav, Sim, type GameEvent, type PlayerInput, type Soldier } from '../src/core/sim';

export const layout = buildLayout();
export const nav = makeNav(layout);

/** 봇을 모두 치워 두고 플레이어 상호작용만 본다 */
export const quiet = (seed = 1): Sim => {
  const s = new Sim(layout, nav, seed);
  for (const b of s.soldiers) if (b.brain) Object.assign(b, { alive: false, respawnT: Infinity });
  Object.assign(s.player, { spawnAt: -9 });
  return s;
};
export const place = (s: Soldier, x: number, z: number, y = 0): void => {
  Object.assign(s, { x, y, z, vx: 0, vy: 0, vz: 0, alive: true, hp: 100, spawnAt: -9, height: 1.8 });
};
export const run = (s: Sim, sec: number, over: Partial<PlayerInput> = {}): GameEvent[] => {
  const out: GameEvent[] = [];
  for (let i = 0; i < Math.round(sec * 60); i++) {
    s.step(1 / 60, { ...idleInput(), ...over });
    out.push(...s.events);
    s.events.length = 0;
  }
  return out;
};
export const of = <T extends GameEvent['t']>(ev: GameEvent[], t: T): Extract<GameEvent, { t: T }>[] =>
  ev.filter((e): e is Extract<GameEvent, { t: T }> => e.t === t);

export const flat = (a: Cover, b: Cover): number => {
  const [p, q] = [centerOf(a.def.solid), centerOf(b.def.solid)];
  return Math.hypot(p.x - q.x, p.z - q.z);
};
/** 조건에 맞는 첫 엄폐물 */
export const find = (s: Sim, kind: CoverKind, ok: (c: Cover) => boolean = () => true): Cover => {
  const c = s.covers.find((o) => o.def.kind === kind && ok(o));
  if (!c) throw new Error(`맵에 조건을 만족하는 ${kind}가 없다`);
  return c;
};
