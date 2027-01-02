import { objectiveScore, inZone, type Point } from './conquest';
import { GRENADE, lob, predictBlast, type Grenade } from './explosion';
import { clamp, damp, lerp, wrapAngle, yawTo, type Vec3 } from './math';
import { PHYS, stepBody } from './physics';
import { blocked, type Solid } from './solids';
import type { Sim, Soldier } from './sim';
import { areaOf, astray, type Area } from './squad';

const SIGHT = 62;
const EYE = 0.2;

export const BOT_NADE = {
  min: 8, max: 26, cooldownMin: 12, cooldownMax: 20,
  /** 외친 뒤 던지기까지 */
  windup: 0.6,
  /** 예상 폭발 지점이 표적에서 이보다 멀면 던지지 않는다 */
  miss: 4.5,
} as const;

export interface NadeChance {
  /** 남은 개인 쿨다운과 팀 간격 (0 이하면 가능) */
  cooldown: number;
  gap: number;
  dist: number;
  /** 방금까지 보이던 적이 엄폐물 뒤로 숨음 */
  hidden: boolean;
  /** 표적이나 내가 거점 쟁탈 중 */
  contesting: boolean;
  /** 표적을 연속으로 보며 교전한 시간 */
  engaged: number;
}
/** 봇이 지금 수류탄을 던질 상황인지 */
export const wantsGrenade = (c: NadeChance): boolean =>
  c.cooldown <= 0 && c.gap <= 0 && c.dist >= BOT_NADE.min && c.dist <= BOT_NADE.max &&
  (c.hidden || c.contesting || c.engaged > 1.4);

/** 튕김까지 굴려 보고 표적에 가장 가깝게 터지는 투척을 고른다. 마땅치 않으면 null. */
export function aimGrenade(from: Vec3, to: Vec3, solids: readonly Solid[]): Grenade | null {
  let best: Grenade | null = null;
  let miss: number = BOT_NADE.miss;
  const dist = Math.hypot(to.x - from.x, to.z - from.z);
  for (const k of [0.72, 0.88, 0.55]) {
    for (const t of [0.75, 1.15]) {
      const at = { x: from.x + (to.x - from.x) * k, y: to.y, z: from.z + (to.z - from.z) * k };
      const g = { ...from, ...lob(from, at, t + dist * 0.02), fuse: GRENADE.fuse };
      const end = predictBlast(g, solids);
      const d = Math.hypot(end.x - to.x, end.y - to.y, end.z - to.z);
      if (d < miss) {
        miss = d;
        best = g;
      }
      if (miss < 1.5) return best;
    }
  }
  return best;
}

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
  /** 수류탄 쿨다운, 던지기 직전 준비 시간과 준비된 투척 */
  nadeT: number;
  windT: number;
  nade: Grenade | null;
  staggerAt: number;
  /** 총성을 듣고 그쪽을 경계하는 남은 시간 */
  alertT: number;
  /** 임무가 맡긴 자리. 분대 명령처럼 그 안에서만 움직인다. */
  post?: Area | null;
  /** 벗어나면 안 되는 자리. 참호의 병사는 뛰어올라 흙둑을 넘지 않고, 막히면 길을 다시 찾는다. */
  pen?: (x: number, z: number) => boolean;
  /** pen 안에서 잇따라 막힌 횟수 */
  jams?: number;
}

export function makeBrain(skill: number): Brain {
  return {
    objective: null, path: [], repathT: 0, thinkT: 0, target: null, visible: false, seenT: 0, lostT: 0,
    last: { x: 0, y: 0, z: 0 }, tactic: 'push', tacticT: 0, strafe: 1, burst: 0, pauseT: 0, react: 0.5,
    errYaw: 0, errPitch: 0, stuckT: 0, px: 0, pz: 0, jump: false, skill,
    nadeT: 3 + skill * 8, windT: 0, nade: null, staggerAt: -9, alertT: 0,
  };
}

const eyeOf = (s: Soldier): Vec3 => ({ x: s.x, y: s.y + s.height - EYE, z: s.z });

function look(sim: Sim, s: Soldier, b: Brain): void {
  let best: Soldier | null = null;
  let bd = SIGHT;
  const eye = eyeOf(s);
  // 섬광은 플레이어만 던지므로 적의 눈만 먼다
  const dazed = s.team === 'enemy' ? sim.flash.sightMult(eye) : 1;
  for (const e of sim.soldiers) {
    if (!e.alive || e.team === s.team) continue;
    const dx = e.x - s.x;
    const dz = e.z - s.z;
    let d = Math.hypot(dx, dz);
    if (d > bd) continue;
    // 정면 220도 시야, 가까우면 전방위 감지
    if (d > 9 && Math.abs(wrapAngle(yawTo(dx, dz) - s.yaw)) > 1.92 && sim.time - s.hurtAt > 2) continue;
    if (e === b.target) d *= 0.7;
    if (!e.brain && sim.sheltered) d *= 2.5;
    const chest = { x: e.x, y: e.y + e.height * 0.7, z: e.z };
    if (d < bd && !blocked(eye, chest, sim.solids) && ((sim.smoke.idle && dazed === 1) || d < SIGHT * dazed * sim.smoke.sight(eye, chest))) {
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

/** pen에 묶인 병사가 갈 수 있는 길목인지: 흙둑 위가 아니라 파낸 자리의 바닥이다 */
const roomy = (sim: Sim, b: Brain, n: number): boolean => ((p) => !b.pen || (p.y < 0.9 && b.pen(p.x, p.z)))(sim.nav.nodes[n]!);

/** 위협에게서 시야가 막히는 가까운 지점. hold가 있으면 그 자리를 벗어나지 않는다. */
function coverSpot(sim: Sim, s: Soldier, threat: Vec3, hold: Area | null): number {
  const eye = { x: threat.x, y: threat.y + 1.6, z: threat.z };
  let best = -1;
  let bs = Infinity;
  for (let i = 0; i < 12; i++) {
    const n = sim.nav.randomNear(s, 10, sim.rng);
    const p = sim.nav.nodes[n]!;
    if ((hold && astray(hold, p)) || !roomy(sim, s.brain!, n) || !blocked(eye, { x: p.x, y: p.y + 0.85, z: p.z }, sim.solids)) continue;
    const c = Math.hypot(p.x - s.x, p.z - s.z) + Math.abs(p.y - s.y) * 3;
    if (c < bs) {
      bs = c;
      best = n;
    }
  }
  return best;
}

function plan(sim: Sim, s: Soldier, b: Brain, area: Area | null): void {
  let goal = -1;
  const away = !!area && astray(area, s);
  if (b.tactic === 'cover' && b.target) goal = coverSpot(sim, s, b.last, away ? null : area);
  if (area && goal < 0) {
    b.objective = sim.points.find((p) => p.id === sim.order?.point) ?? null;
    if (!b.objective && !away) {
      // 집결해 있는 동안에는 제자리에서 기다린다
      // 자리가 옮겨 온 뒤에 예전 길을 마저 걸어 나가지 않게 지운다
      if (b.pen) b.path = [];
      b.repathT = 0.6;
      return;
    }
    goal = sim.nav.randomNear(area, area.r * 0.6, sim.rng);
    // 여러 층 가운데 덮개 위나 들판이 뽑히면 참호 끝의 비탈로 돌아 나가 버린다
    for (let i = 0; i < 6 && !roomy(sim, b, goal); i++) goal = sim.nav.randomNear(area, area.r * 0.6, sim.rng);
    if (!roomy(sim, b, goal)) goal = sim.nav.nearest(area);
  } else if (goal < 0) {
    let top = -Infinity;
    for (const p of sim.live) {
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
  // 플레이어는 계속 움직이므로 자주 다시 찾는다
  if (area && !b.objective) {
    b.repathT = 1 + sim.rng() * 0.5;
    return;
  }
  const inside = b.objective && inZone(b.objective, s);
  b.repathT = inside ? 2.5 + sim.rng() * 3 : 6 + sim.rng() * 4;
}

/** 교전 중 조건이 맞으면 외치고, 잠시 뒤 포물선으로 던진다. */
function useGrenade(sim: Sim, s: Soldier, b: Brain, dist: number, dt: number): void {
  b.nadeT -= dt;
  if (b.nade) {
    if ((b.windT -= dt) > 0) return;
    // 준비 자세에서 움직인 만큼 던지는 위치만 옮긴다
    sim.launch(s, { ...b.nade, ...eyeOf(s) });
    sim.events.push({ t: 'lob', who: s });
    b.nade = null;
    return;
  }
  const t = b.target;
  if (!t) return;
  const contesting = sim.points.some((p) => (p.contested || p.capturing) && (inZone(p, t) || inZone(p, s)));
  const hidden = !b.visible && b.lostT > 0.25;
  if (!wantsGrenade({ cooldown: b.nadeT, gap: sim.nadeGap[s.team], dist, hidden, contesting, engaged: b.visible ? b.seenT : 0 })) return;
  const err = (): number => (sim.rng() * 2 - 1) * (1.8 - b.skill);
  b.nade = aimGrenade(eyeOf(s), { x: b.last.x + err(), y: b.last.y + 0.1, z: b.last.z + err() }, sim.solids);
  if (!b.nade) {
    b.nadeT = 1.5;
    return;
  }
  b.windT = BOT_NADE.windup;
  b.nadeT = BOT_NADE.cooldownMin + sim.rng() * (BOT_NADE.cooldownMax - BOT_NADE.cooldownMin);
  sim.nadeGap[s.team] = 4 + sim.rng() * 5;
  sim.events.push({ t: 'shout', who: s });
}

/** 좁은 참호에서 막혔다: 옆걸음의 방향을 바꾸고, 거듭 막히면 가장 가까운 길목으로 옮겨 선다 */
function unjam(sim: Sim, s: Soldier, b: Brain): void {
  b.strafe = -b.strafe;
  b.path = [];
  b.jams = (b.jams ?? 0) + 1;
  if (b.jams < 3) return;
  b.jams = 0;
  const at = sim.nav.nodes[sim.nav.nearest(s)]!;
  if (b.pen!(at.x, at.z) && Math.hypot(at.x - s.x, at.z - s.z) < 1.2) Object.assign(s, { x: at.x, y: at.y, z: at.z, vx: 0, vz: 0 });
}

export function updateBot(sim: Sim, s: Soldier, dt: number): void {
  const b = s.brain!;
  b.thinkT -= dt;
  b.repathT -= dt;
  b.tacticT -= dt;
  b.pauseT -= dt;
  b.alertT -= dt;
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

  const area = b.post ?? areaOf(sim, s);
  const away = !!area && astray(area, s);
  const holding = area ? !away : b.objective && inZone(b.objective, s) && b.objective.owner !== s.team;
  if ((b.repathT <= 0 || (!b.path.length && !holding && !t)) && sim.pathBudget > 0) {
    sim.pathBudget--;
    plan(sim, s, b, area);
  }

  // 경로 추종
  let wx = 0;
  let wz = 0;
  while (b.path.length && Math.hypot(b.path[0]!.x - s.x, b.path[0]!.z - s.z) < 0.55) b.path.shift();
  const fighting = !!t && b.visible;
  const dist = t ? Math.hypot(b.last.x - s.x, b.last.z - s.z) : Infinity;
  useGrenade(sim, s, b, dist, dt);
  const rigid = sim.staggered(s);
  const next = b.path[0];
  // 명령받은 자리에서 벗어났으면 옆걸음 대신 쏘면서 그리로 간다
  const strafing = fighting && b.tactic === 'strafe' && !away;
  if (next && !strafing) {
    const l = Math.hypot(next.x - s.x, next.z - s.z) || 1;
    wx = (next.x - s.x) / l;
    wz = (next.z - s.z) / l;
  } else if (strafing) {
    const l = dist || 1;
    const close = (gun.def.id === 'shotgun' || gun.def.id === 'smg') && dist > 9 ? 0.8 : dist < 7 ? -0.5 : 0;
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
  if (rigid || b.nade) {
    wx *= 0.3;
    wz *= 0.3;
  }
  const running = !fighting && wl > 0.4 && b.path.length > 0;
  const covered = fighting && b.tactic === 'cover' && !b.path.length;
  const was = { x: s.x, z: s.z };
  stepBody(s, { dirX: wx, dirZ: wz, sprint: running, ads: fighting, jump: b.jump, slide: false, pace: sim.paceOf(s) }, dt, sim.solids);
  if (covered || (s.hp < 35 && !b.path.length)) s.height = PHYS.height * 0.72;
  b.jump = false;
  if (b.pen && !b.pen(s.x, s.z) && b.pen(was.x, was.z)) Object.assign(s, was, { vx: 0, vz: 0 });

  // 벽에 대고 옆걸음을 계속하지 않는다
  if (b.pen && strafing && b.tacticT < 0.6 && Math.hypot(s.vx, s.vz) < 0.4) [b.strafe, b.tacticT] = [-b.strafe, 1];

  // 끼임 감지
  b.stuckT += dt;
  if (b.stuckT > 1) {
    if (wl > 0.3 && Math.hypot(s.x - b.px, s.z - b.pz) < 0.35 && !strafing) {
      if (b.pen) unjam(sim, s, b);
      else b.jump = true;
      b.repathT = 0;
    } else b.jams = 0;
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
  } else if (b.alertT > 0 && sim.noise) {
    yaw = yawTo(sim.noise.x - s.x, sim.noise.z - s.z);
  } else if (wl > 0.2) {
    yaw = yawTo(wx, wz);
  } else {
    // 거점에서 대기할 때는 적 기지 방향을 훑어본다
    // 참호에서는 벽이 아니라 적이 오는 들판 쪽이다
    yaw = (b.pen && s.team === 'ally' ? 0 : s.team === 'ally' ? -Math.PI / 2 : Math.PI / 2) + Math.sin(sim.time * 0.7 + s.id) * 0.9;
  }
  const turn = damp(t ? 9 : 6, dt);
  s.yaw = wrapAngle(s.yaw + wrapAngle(yaw - s.yaw) * turn);
  s.pitch += (clamp(pitch, -1.2, 1.2) - s.pitch) * turn;
  s.ads = clamp(s.ads + (fighting ? dt : -dt) * 4, 0, 1);

  // 점사
  const range = gun.def.id === 'shotgun' ? 20 : gun.def.id === 'smg' ? 32 : SIGHT;
  const ready = fighting && !rigid && !b.nade && b.seenT > b.react && dist < range && Math.abs(wrapAngle(yaw - s.yaw)) < 0.14;
  if (gun.slot.mag === 0) gun.reload();
  if (ready && b.burst <= 0 && b.pauseT <= 0) {
    b.burst = gun.def.auto ? 3 + Math.floor(sim.rng() * 4) : 1;
    let err = (lerp(0.062, 0.02, clamp(b.seenT / 2.2, 0, 1)) * (1.5 - b.skill * 0.7)) as number;
    // 연기 너머로는 조준이 흩어진다
    if (!sim.smoke.idle && t) err /= sim.smoke.aim(eyeOf(s), { x: t.x, y: t.y + t.height * 0.7, z: t.z });
    if (s.team === 'enemy') err /= sim.flash.aimMult(eyeOf(s));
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
