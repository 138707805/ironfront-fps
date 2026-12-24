import { makeBrain, updateBot, type Brain } from './ai';
import {
  drainTickets, inZone, loseTickets, makePoint, makeTickets, stepPoint, winnerOf,
  type CaptureEvent, type Point, type Tickets,
} from './conquest';
import { blastAt, GRENADE, stepGrenade, type Grenade } from './explosion';
import { raySoldier } from './hit';
import { BASES, HALF_X, HALF_Z, POINT_DEFS, type Layout } from './layout';
import { clamp, dirFromAngles, mulberry32, other, yawTo, type Rng, type Team, type Vec3 } from './math';
import { Nav } from './nav';
import { makeBody, PHYS, stepBody, type Body } from './physics';
import { blocked, rayWorld, type Material, type Solid } from './solids';
import { damageAt, Loadout, scatter, spreadOf, type WeaponId } from './weapons';

export const PLAYER_RESPAWN = 3;
export const BOT_RESPAWN = 5;
export const ALLY_BOTS = 6;
export const ENEMY_BOTS = 8;
export const MAX_GRENADES = 2;
const MAX_HP = 100;
const REGEN_DELAY = 4.5;
const REGEN_RATE = 22;
/** 봇 탄환 피해 보정: 플레이어가 순삭되지 않으면서 봇끼리는 교전이 늘어지지 않게 */
const BOT_VS_PLAYER = 0.42;
const BOT_VS_BOT = 0.6;
const SPAWN_SHIELD = 1.5;

const ALLY_NAMES = ['매', '여우', '곰', '늑대', '수달', '까치', '두루미'];
const ENEMY_NAMES = ['코브라', '전갈', '까마귀', '자칼', '살모사', '하이에나', '독수리', '들개', '바라쿠다'];
const BOT_GUNS: readonly WeaponId[] = ['rifle', 'rifle', 'shotgun', 'rifle', 'dmr', 'rifle', 'rifle', 'shotgun'];

export interface Soldier extends Body {
  id: number;
  name: string;
  team: Team;
  brain: Brain | null;
  yaw: number;
  pitch: number;
  hp: number;
  alive: boolean;
  ads: number;
  loadout: Loadout;
  respawnT: number;
  diedAt: number;
  shotAt: number;
  hurtAt: number;
  spawnAt: number;
  kills: number;
  deaths: number;
}

export interface PlayerInput {
  /** 로컬 이동: x 오른쪽, z 앞 */
  mx: number;
  mz: number;
  yaw: number;
  pitch: number;
  sprint: boolean;
  fire: boolean;
  ads: boolean;
  /** 아래는 한 번만 소비되는 펄스 */
  jump: boolean;
  slide: boolean;
  reload: boolean;
  grenade: boolean;
  weapon: number;
}
export const idleInput = (): PlayerInput => ({
  mx: 0, mz: 0, yaw: 0, pitch: 0, sprint: false, fire: false, ads: false,
  jump: false, slide: false, reload: false, grenade: false, weapon: -1,
});

export interface Impact extends Vec3 {
  nx: number;
  ny: number;
  nz: number;
  kind: Material | 'flesh' | 'none';
}
export type GameEvent =
  | { t: 'shot'; who: Soldier; weapon: WeaponId; impacts: Impact[] }
  | { t: 'hit'; by: Soldier; victim: Soldier; damage: number; head: boolean; lethal: boolean }
  | { t: 'kill'; by: Soldier; victim: Soldier; head: boolean; cause: WeaponId | 'grenade' }
  | { t: 'point'; point: Point; ev: CaptureEvent }
  | { t: 'explosion'; x: number; y: number; z: number }
  | { t: 'spawn'; who: Soldier }
  | { t: 'land'; speed: number }
  | { t: 'end'; winner: Team }
  | { t: 'dry' | 'reload' | 'reloaded' | 'switch' | 'throw' | 'jump' | 'slide' | 'bounce' };

export class Sim {
  readonly solids: readonly Solid[];
  readonly points: Point[];
  readonly tickets: Tickets = makeTickets();
  readonly soldiers: Soldier[] = [];
  readonly player: Soldier;
  readonly grenades: (Grenade & { by: Soldier })[] = [];
  events: GameEvent[] = [];
  winner: Team | null = null;
  time = 0;
  captures = 0;
  grenadeCount = MAX_GRENADES;
  pathBudget = 0;
  readonly rng: Rng;
  private supplyT = 0;

  /** demo: 타이틀 배경용. 플레이어 없이 봇만 싸우고 티켓은 줄지 않는다. */
  constructor(layout: Layout, readonly nav: Nav, seed: number, readonly demo = false) {
    this.solids = layout.solids;
    this.rng = mulberry32(seed);
    this.points = POINT_DEFS.map((p) => makePoint(p.id, p.x, p.y, p.z, p.r));
    this.player = this.add('나', 'ally', null, new Loadout());
    for (let i = 0; i < ALLY_BOTS; i++) this.addBot(ALLY_NAMES[i]!, 'ally', i);
    for (let i = 0; i < ENEMY_BOTS; i++) this.addBot(ENEMY_NAMES[i]!, 'enemy', i);
    for (const s of this.soldiers) this.spawn(s, true);
    if (demo) this.player.alive = false;
    this.events = [];
  }

  private addBot(name: string, team: Team, i: number): void {
    const l = new Loadout([BOT_GUNS[i % BOT_GUNS.length]!]);
    l.slot.reserve = Infinity;
    this.add(name, team, makeBrain(0.35 + this.rng() * 0.5), l);
  }
  private add(name: string, team: Team, brain: Brain | null, loadout: Loadout): Soldier {
    const s: Soldier = {
      ...makeBody(0, 0, 0), id: this.soldiers.length, name, team, brain, loadout,
      yaw: 0, pitch: 0, hp: MAX_HP, alive: true, ads: 0, respawnT: 0,
      diedAt: -99, shotAt: -99, hurtAt: -99, spawnAt: 0, kills: 0, deaths: 0,
    };
    this.soldiers.push(s);
    return s;
  }

  /** 플레이어는 전선에 가장 가까운 안전한 아군 거점, 봇은 기지/거점 중 무작위 */
  private spawnAnchor(s: Soldier): Vec3 {
    const owned = this.points.filter((p) => p.owner === s.team && !p.contested && !p.capturing);
    if (s.brain) return owned.length && this.rng() < 0.45 ? owned[Math.floor(this.rng() * owned.length)]! : BASES[s.team];
    const front = this.points.filter((p) => p.owner !== s.team);
    const gap = (p: Vec3): number => Math.min(...front.map((f) => Math.hypot(f.x - p.x, f.z - p.z)));
    return owned.sort((a, b) => gap(a) - gap(b))[0] ?? BASES[s.team];
  }

  spawn(s: Soldier, atBase = false): void {
    const a = atBase ? BASES[s.team] : this.spawnAnchor(s);
    const base = a === BASES[s.team];
    let n = 0;
    // 적 시야에 바로 노출되는 자리는 피한다
    for (let i = 0; i < 10; i++) {
      n = this.nav.randomNear(a, base ? 7 : 12, this.rng);
      const p = this.nav.nodes[n]!;
      const seen = this.soldiers.some(
        (e) =>
          e.alive && e.team !== s.team && Math.hypot(e.x - p.x, e.z - p.z) < 35 &&
          !blocked({ x: e.x, y: e.y + 1.6, z: e.z }, { x: p.x, y: p.y + 1.2, z: p.z }, this.solids),
      );
      const crowded = this.soldiers.some((e) => e !== s && e.alive && Math.hypot(e.x - p.x, e.z - p.z) < 1.3);
      if (!seen && !crowded) break;
    }
    const p = this.nav.nodes[n]!;
    Object.assign(s, makeBody(p.x, p.y, p.z));
    s.yaw = base ? (s.team === 'ally' ? -Math.PI / 2 : Math.PI / 2) : yawTo(BASES[other(s.team)].x - p.x, -p.z);
    s.pitch = 0;
    s.hp = MAX_HP;
    s.alive = true;
    s.ads = 0;
    s.spawnAt = this.time;
    s.hurtAt = -99;
    s.loadout.refill();
    if (s.brain) {
      s.loadout.slot.reserve = Infinity;
      s.brain = makeBrain(s.brain.skill);
    } else {
      this.grenadeCount = MAX_GRENADES;
    }
    this.events.push({ t: 'spawn', who: s });
  }

  eye(s: Soldier): Vec3 {
    return { x: s.x, y: s.y + s.height - 0.2, z: s.z };
  }

  step(dt: number, input: PlayerInput): void {
    const n = Math.max(1, Math.ceil(dt * 30));
    for (let i = 0; i < n && !this.winner; i++) {
      this.tick(dt / n, input);
      input.jump = input.slide = input.reload = input.grenade = false;
      input.weapon = -1;
    }
  }

  private tick(dt: number, input: PlayerInput): void {
    this.time += dt;
    this.pathBudget = 2;
    if (!this.demo) this.stepPlayer(dt, input);
    for (const s of this.soldiers) {
      s.loadout.update(s.brain ? dt : 0);
      if (!s.brain) continue;
      if (s.alive) updateBot(this, s, dt);
      else if ((s.respawnT -= dt) <= 0) this.spawn(s);
    }
    this.stepGrenades(dt);
    for (const p of this.points) {
      const count = (t: Team): number => this.soldiers.filter((s) => s.alive && s.team === t && inZone(p, s)).length;
      const ev = stepPoint(p, count('ally'), count('enemy'), dt);
      if (!ev) continue;
      this.events.push({ t: 'point', point: p, ev });
      if (ev.kind === 'captured' && ev.team === 'ally' && this.player.alive && inZone(p, this.player)) this.captures++;
    }
    if (this.demo) return;
    drainTickets(this.tickets, this.points, dt);
    this.winner = winnerOf(this.tickets);
    if (this.winner) this.events.push({ t: 'end', winner: this.winner });
  }

  private stepPlayer(dt: number, i: PlayerInput): void {
    const p = this.player;
    if (!p.alive) {
      if ((p.respawnT -= dt) <= 0) this.spawn(p);
      return;
    }
    p.yaw = i.yaw;
    p.pitch = i.pitch;
    const g = p.loadout;
    if (g.update(dt) === 'reloaded') this.events.push({ t: 'reloaded' });

    const sprint = i.sprint && i.mz > 0.3 && !i.fire && !i.ads;
    const cos = Math.cos(i.yaw);
    const sin = Math.sin(i.yaw);
    let mx = i.mx;
    let mz = i.mz;
    const l = Math.hypot(mx, mz);
    if (l > 1) {
      mx /= l;
      mz /= l;
    }
    const r = stepBody(
      p,
      { dirX: cos * mx - sin * mz, dirZ: -sin * mx - cos * mz, sprint, ads: i.ads, jump: i.jump, slide: i.slide },
      dt,
      this.solids,
    );
    if (r.jumped) this.events.push({ t: 'jump' });
    if (r.slid) this.events.push({ t: 'slide' });
    if (r.landed > 2) this.events.push({ t: 'land', speed: r.landed });

    if (i.weapon >= 0 && g.switchTo(i.weapon)) this.events.push({ t: 'switch' });
    const wantAds = i.ads && g.switchT <= 0 && g.reloadT <= 0;
    p.ads = clamp(p.ads + ((wantAds ? 1 : -1) * dt) / g.def.adsTime, 0, 1);
    if (i.reload && g.reload()) this.events.push({ t: 'reload' });
    this.trigger(p, i.fire);
    if (g.slot.mag === 0 && g.cooldown <= 0.05 && g.reload()) this.events.push({ t: 'reload' });
    if (i.grenade && this.grenadeCount > 0) this.throwGrenade(p);

    if (this.time - p.hurtAt > REGEN_DELAY) p.hp = Math.min(MAX_HP, p.hp + REGEN_RATE * dt);
    this.resupply(p, dt);
  }

  /** 아군 기지나 안전한 아군 거점에서 탄약·수류탄이 천천히 채워진다. */
  private resupply(p: Soldier, dt: number): void {
    const near =
      Math.hypot(p.x - BASES.ally.x, p.z - BASES.ally.z) < 14 ||
      this.points.some((q) => q.owner === 'ally' && !q.contested && inZone(q, p));
    this.supplyT = near ? this.supplyT + dt : 0;
    if (this.supplyT < 3) return;
    this.supplyT = 0;
    this.grenadeCount = Math.min(MAX_GRENADES, this.grenadeCount + 1);
    for (const s of p.loadout.slots) s.reserve = Math.min(s.def.reserve, s.reserve + s.def.mag);
  }

  /** 방아쇠 처리 + 명중 판정. 실제로 발사되면 true. */
  trigger(s: Soldier, pressed: boolean): boolean {
    const g = s.loadout;
    const bloom = g.bloom;
    const r = g.pull(pressed);
    if (r === 'dry' && !s.brain) this.events.push({ t: 'dry' });
    if (r !== 'fire') return false;
    s.shotAt = this.time;
    const w = g.def;
    const o = this.eye(s);
    const spread = spreadOf(w, {
      ads: s.ads, speed: Math.hypot(s.vx, s.vz), airborne: !s.grounded, bloom,
    });
    const aim = dirFromAngles(s.yaw, s.pitch);
    const impacts: Impact[] = [];
    const hurt = new Map<Soldier, { dmg: number; head: boolean }>();
    for (let k = 0; k < w.pellets; k++) {
      const d = scatter(aim, spread, this.rng);
      const wall = rayWorld(o, d, 220, this.solids);
      let t = wall?.t ?? 220;
      let victim: Soldier | null = null;
      let head = false;
      for (const e of this.soldiers) {
        if (!e.alive || e.team === s.team) continue;
        const h = raySoldier(o, d, e, t);
        if (h) {
          t = h.t;
          victim = e;
          head = h.part === 'head';
        }
      }
      const at = { x: o.x + d.x * t, y: o.y + d.y * t, z: o.z + d.z * t };
      if (victim) {
        const rec = hurt.get(victim) ?? { dmg: 0, head: false };
        rec.dmg += damageAt(w, t, head ? 'head' : 'body');
        rec.head ||= head;
        hurt.set(victim, rec);
        impacts.push({ ...at, nx: -d.x, ny: -d.y, nz: -d.z, kind: 'flesh' });
      } else {
        impacts.push({ ...at, nx: wall?.nx ?? 0, ny: wall?.ny ?? 1, nz: wall?.nz ?? 0, kind: wall?.mat ?? 'none' });
      }
    }
    this.events.push({ t: 'shot', who: s, weapon: w.id, impacts });
    for (const [v, h] of hurt) this.damage(v, h.dmg, s, h.head, w.id);
    return true;
  }

  damage(v: Soldier, raw: number, by: Soldier, head: boolean, cause: WeaponId | 'grenade'): void {
    if (!v.alive) return;
    if (!v.brain && this.time - v.spawnAt < SPAWN_SHIELD) return;
    const dmg = raw * (by.brain ? (v.brain ? BOT_VS_BOT : BOT_VS_PLAYER) : 1);
    v.hp -= dmg;
    v.hurtAt = this.time;
    const lethal = v.hp <= 0;
    this.events.push({ t: 'hit', by, victim: v, damage: dmg, head, lethal });
    if (v.brain && !v.brain.target) {
      // 맞으면 쏜 쪽을 돌아본다
      v.brain.thinkT = 0;
      v.yaw = yawTo(by.x - v.x, by.z - v.z);
    }
    if (!lethal) return;
    v.hp = 0;
    v.alive = false;
    v.diedAt = this.time;
    v.deaths++;
    v.respawnT = v.brain ? BOT_RESPAWN : PLAYER_RESPAWN;
    if (by !== v) by.kills++;
    if (!this.demo) loseTickets(this.tickets, v.team);
    this.events.push({ t: 'kill', by, victim: v, head, cause });
  }

  private throwGrenade(p: Soldier): void {
    this.grenadeCount--;
    const d = dirFromAngles(p.yaw, Math.min(1.3, p.pitch + 0.16));
    const e = this.eye(p);
    this.grenades.push({
      x: e.x, y: e.y - 0.1, z: e.z,
      vx: d.x * GRENADE.throwSpeed + p.vx * 0.5, vy: d.y * GRENADE.throwSpeed, vz: d.z * GRENADE.throwSpeed + p.vz * 0.5,
      fuse: GRENADE.fuse, by: p,
    });
    this.events.push({ t: 'throw' });
  }

  private stepGrenades(dt: number): void {
    for (let i = this.grenades.length - 1; i >= 0; i--) {
      const g = this.grenades[i]!;
      if (stepGrenade(g, dt, this.solids)) this.events.push({ t: 'bounce' });
      if (g.fuse > 0) continue;
      this.grenades.splice(i, 1);
      this.events.push({ t: 'explosion', x: g.x, y: g.y, z: g.z });
      for (const s of this.soldiers) {
        if (!s.alive || (s.team === g.by.team && s !== g.by)) continue;
        const dmg = blastAt({ x: g.x, y: g.y + 0.25, z: g.z }, s, this.solids);
        if (dmg > 0) this.damage(s, s === g.by ? dmg * 0.6 : dmg, g.by, false, 'grenade');
      }
    }
  }
}

export function makeNav(layout: Layout): Nav {
  return new Nav(layout.solids, HALF_X, HALF_Z, BASES.ally);
}
export { PHYS };
