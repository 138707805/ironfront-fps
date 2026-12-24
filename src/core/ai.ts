import { objectiveScore, inZone, type Point } from './conquest';
import { clamp, damp, lerp, wrapAngle, yawTo, type Vec3 } from './math';
import { PHYS, stepBody } from './physics';
import { blocked } from './solids';
import type { Sim, Soldier } from './sim';

const SIGHT = 62;
const EYE = 0.2;

export interface Brain {
  objective: Point | null;
  path: Vec3[];
  repathT: number;
  thinkT: number;
  target: Soldier | null;
  visible: boolean;
  /** 표적을 연속으로 본 시간 / 놓친 시간 */
  seenT: number;
  lostT: number;
  last: Vec3;
  tactic: 'push' | 'strafe' | 'cover';
  tacticT: number;
  strafe: number;
  burst: number;
  pauseT: number;
  react: number;
  errYaw: number;
  errPitch: number;
  stuckT: number;
  px: number;
  pz: number;
  jump: boolean;
  /** 0..1, 클수록 정확 */
  skill: number;
}

export function makeBrain(skill: number): Brain {
  return {
    objective: null, path: [], repathT: 0, thinkT: 0, target: null, visible: false, seenT: 0, lostT: 0,
    last: { x: 0, y: 0, z: 0 }, tactic: 'push', tacticT: 0, strafe: 1, burst: 0, pauseT: 0, react: 0.5,
    errYaw: 0, errPitch: 0, stuckT: 0, px: 0, pz: 0, jump: false, skill,
  };
}

const eyeOf = (s: Soldier): Vec3 => ({ x: s.x, y: s.y + s.height - EYE, z: s.z });

function look(sim: Sim, s: Soldier, b: Brain): void {
  let best: Soldier | null = null;
  let bd = SIGHT;
  const eye = eyeOf(s);
  for (const e of sim.soldiers) {
    if (!e.alive || e.team === s.team) continue;
    const dx = e.x - s.x;
    const dz = e.z - s.z;
    let d = Math.hypot(dx, dz);
    if (d > bd) continue;
    // 정면 220도 시야, 가까우면 전방위 감지
    if (d > 9 && Math.abs(wrapAngle(yawTo(dx, dz) - s.yaw)) > 1.92 && sim.time - s.hurtAt > 2) continue;
    if (e === b.target) d *= 0.7;
    if (d < bd && !blocked(eye, { x: e.x, y: e.y + e.height * 0.7, z: e.z }, sim.solids)) {
      bd = d;
      best = e;
    }
  }
  if (best) {
    if (best !== b.target) {
      b.target = best;
      b.seenT = 0;
      b.react = 0.28 + sim.rng() * 0.45 + (1 - b.skill) * 0.25;
      const r = sim.rng();
      b.tactic = r < 0.42 ? 'push' : r < 0.72 ? 'strafe' : 'cover';
      b.tacticT = 0;
    }
    b.visible = true;
    b.lostT = 0;
    b.last = { x: best.x, y: best.y, z: best.z };
  } else {
    b.visible = false;
  }
}

/** 위협에게서 시야가 막히는 가까운 지점 */
function coverSpot(sim: Sim, s: Soldier, threat: Vec3): number {
  const eye = { x: threat.x, y: threat.y + 1.6, z: threat.z };
  let best = -1;
  let bs = Infinity;
  for (let i = 0; i < 12; i++) {
    const n = sim.nav.randomNear(s, 10, sim.rng);
    const p = sim.nav.nodes[n]!;
    if (!blocked(eye, { x: p.x, y: p.y + 0.85, z: p.z }, sim.solids)) continue;
    const c = Math.hypot(p.x - s.x, p.z - s.z) + Math.abs(p.y - s.y) * 3;
    if (c < bs) {
      bs = c;
      best = n;
    }
  }
  return best;
}

function plan(sim: Sim, s: Soldier, b: Brain): void {
  let goal = -1;
  if (b.tactic === 'cover' && b.target) goal = coverSpot(sim, s, b.last);
  if (goal < 0) {
    let top = -Infinity;
    for (const p of sim.points) {
      const n = sim.soldiers.filter((m) => m !== s && m.alive && m.team === s.team && m.brain?.objective === p).length;
      const score = objectiveScore(p, s.team, Math.hypot(p.x - s.x, p.z - s.z), n) + sim.rng() * 9;
      if (score > top) {
        top = score;
        b.objective = p;
      }
    }
    goal = sim.nav.randomNear(b.objective!, b.objective!.r * 0.85, sim.rng);
  }
  b.path = sim.nav.path(sim.nav.nearest(s), goal);
  const inside = b.objective && inZone(b.objective, s);
  b.repathT = inside ? 2.5 + sim.rng() * 3 : 6 + sim.rng() * 4;
}

export function updateBot(sim: Sim, s: Soldier, dt: number): void {
  const b = s.brain!;
  b.thinkT -= dt;
  b.repathT -= dt;
  b.tacticT -= dt;
  b.pauseT -= dt;
  if (b.thinkT <= 0) {
    b.thinkT = 0.16 + sim.rng() * 0.12;
    look(sim, s, b);
  }
  if (b.target && (!b.target.alive || b.lostT > 2.2)) {
    b.target = null;
    b.visible = false;
    b.burst = 0;
  }
  const t = b.target;
  if (t && b.visible) b.seenT += dt;
  else b.lostT += dt;

  // 재장전 중이거나 많이 다치면 엄폐 우선
  const gun = s.loadout;
  const weak = gun.reloadT > 0 || s.hp < 35;
  if (t && weak && b.tactic !== 'cover') {
    b.tactic = 'cover';
    b.repathT = 0;
  }
  if (!t && b.tactic === 'cover' && gun.reloadT <= 0) b.tactic = 'push';
  if (b.tacticT <= 0) {
    b.tacticT = 0.7 + sim.rng() * 1.1;
    b.strafe = sim.rng() < 0.5 ? -1 : 1;
  }

  const holding = b.objective && inZone(b.objective, s) && b.objective.owner !== s.team;
  if ((b.repathT <= 0 || (!b.path.length && !holding && !t)) && sim.pathBudget > 0) {
    sim.pathBudget--;
    plan(sim, s, b);
  }

  // 경로 추종
  let wx = 0;
  let wz = 0;
  while (b.path.length && Math.hypot(b.path[0]!.x - s.x, b.path[0]!.z - s.z) < 0.55) b.path.shift();
  const fighting = !!t && b.visible;
  const dist = t ? Math.hypot(b.last.x - s.x, b.last.z - s.z) : Infinity;
  const next = b.path[0];
  const strafing = fighting && b.tactic === 'strafe';
  if (next && !strafing) {
    const l = Math.hypot(next.x - s.x, next.z - s.z) || 1;
    wx = (next.x - s.x) / l;
    wz = (next.z - s.z) / l;
  } else if (strafing) {
    const l = dist || 1;
    const close = gun.def.id === 'shotgun' && dist > 9 ? 0.8 : dist < 7 ? -0.5 : 0;
    const fx = (b.last.x - s.x) / l;
    const fz = (b.last.z - s.z) / l;
    wx = -fz * b.strafe * 0.8 + fx * close;
    wz = fx * b.strafe * 0.8 + fz * close;
  }
  // 겹치지 않도록 서로 밀어냄
  for (const o of sim.soldiers) {
    if (o === s || !o.alive) continue;
    const dx = s.x - o.x;
    const dz = s.z - o.z;
    const d2 = dx * dx + dz * dz;
    if (d2 < 1.1 && d2 > 1e-4 && Math.abs(o.y - s.y) < 1.5) {
      wx += (dx / d2) * 0.45;
      wz += (dz / d2) * 0.45;
    }
  }
  const wl = Math.hypot(wx, wz);
  if (wl > 1) {
    wx /= wl;
    wz /= wl;
  }
  const running = !fighting && wl > 0.4 && b.path.length > 0;
  const covered = fighting && b.tactic === 'cover' && !b.path.length;
  stepBody(s, { dirX: wx, dirZ: wz, sprint: running, ads: fighting, jump: b.jump, slide: false }, dt, sim.solids);
  if (covered || (s.hp < 35 && !b.path.length)) s.height = PHYS.height * 0.72;
  b.jump = false;

  // 끼임 감지
  b.stuckT += dt;
  if (b.stuckT > 1) {
    if (wl > 0.3 && Math.hypot(s.x - b.px, s.z - b.pz) < 0.35 && !strafing) {
      b.jump = true;
      b.repathT = 0;
    }
    b.stuckT = 0;
    b.px = s.x;
    b.pz = s.z;
  }

  // 조준
  let yaw = s.yaw;
  let pitch = 0;
  if (t) {
    const ty = b.last.y + (t.height > 1.5 ? 1.15 : 0.7);
    yaw = yawTo(b.last.x - s.x, b.last.z - s.z) + b.errYaw;
    pitch = Math.atan2(ty - (s.y + s.height - EYE), Math.max(0.5, dist)) + b.errPitch;
  } else if (wl > 0.2) {
    yaw = yawTo(wx, wz);
  } else {
    // 거점에서 대기할 때는 적 기지 방향을 훑어본다
    yaw = (s.team === 'ally' ? -Math.PI / 2 : Math.PI / 2) + Math.sin(sim.time * 0.7 + s.id) * 0.9;
  }
  const turn = damp(t ? 9 : 6, dt);
  s.yaw = wrapAngle(s.yaw + wrapAngle(yaw - s.yaw) * turn);
  s.pitch += (clamp(pitch, -1.2, 1.2) - s.pitch) * turn;
  s.ads = clamp(s.ads + (fighting ? dt : -dt) * 4, 0, 1);

  // 점사
  const range = gun.def.id === 'shotgun' ? 20 : SIGHT;
  const ready = fighting && b.seenT > b.react && dist < range && Math.abs(wrapAngle(yaw - s.yaw)) < 0.14;
  if (gun.slot.mag === 0) gun.reload();
  if (ready && b.burst <= 0 && b.pauseT <= 0) {
    b.burst = gun.def.auto ? 3 + Math.floor(sim.rng() * 4) : 1;
    const err = (lerp(0.062, 0.02, clamp(b.seenT / 2.2, 0, 1)) * (1.5 - b.skill * 0.7)) as number;
    b.errYaw = (sim.rng() * 2 - 1) * err;
    b.errPitch = (sim.rng() * 2 - 1) * err * 0.7;
  }
  if (!ready) b.burst = 0;
  const shot = sim.trigger(s, b.burst > 0);
  if (!gun.def.auto) gun.pull(false);
  if (shot && --b.burst <= 0) {
    b.pauseT = gun.def.auto ? 0.3 + sim.rng() * 0.6 : 0.7 + sim.rng() * 0.8;
  }
}
