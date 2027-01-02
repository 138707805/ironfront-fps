import { Vector3 } from 'three';
import { AA, type AntiAir, type Plane } from './core/aa';
import { AIRDROP_TOTAL, type Airdrop, type Jumper } from './core/airdrop';
import { makeVehicle, type VehicleKind } from './core/antitank';
import { ENGINE, engineOf, SLAT_PARTS, type SlatMission } from './core/atslat';
import { FLEET } from './core/barrage';
import { MATES, type Bomber, type Raider } from './core/bomber';
import type { BreachMission } from './core/breach';
import { stageName12, type Stage12No } from './core/campaign12';
import type { Door } from './core/cqb';
import type { Branch } from './core/crossmap';
import type { Craft, Dogfight } from './core/dogfight';
import type { Drop } from './core/drop';
import { anglesTo, clockAt } from './core/flight';
import { GATE } from './core/front';
import { clamp, dirFromAngles, lerp, wrapAngle, yawTo, type Vec3 } from './core/math';
import { NAVAL, type Naval, type Target } from './core/naval';
import { idleInput, type Sim, type Soldier } from './core/sim';
import { TANK, type Barricade, type Enemy, type Foot, type Mate, type TankBattle } from './core/tank';
import type { Game } from './game';
import type { Packed, World } from './mp/camp';
import type { Battle, CampLink, Field, Fighter, Group, Stand } from './mp/camplink';
import type { MpPlayer } from './mp/client';
import type { Pose } from './mp/interp';

// 막의 규칙(core)은 혼자 하는 게임의 것 그대로다. 함께 깰 때만 그 판 하나의 안쪽에 귀를 대므로, 감춰진 칸을 이름으로 짚는다.
// shortcut: 규칙의 감춰진 이름에 기댄다, 그 이름을 바꾸면 tests/v310-coop.test.ts가 먼저 깨진다.
type Inner = any;

const one = (o: object, ...keys: string[]): Group => ({ list: () => [o], keys });
const num = (v: unknown): number => (typeof v === 'number' ? v : 0);
/** 규칙 하나의 함수를 바꿔 끼운다 */
function wrap(o: Inner, name: string, make: (raw: (...a: any[]) => any) => (...a: any[]) => any): void {
  o[name] = make(o[name].bind(o));
}
const gapTo = (a: { x: number; z: number }, b: { x: number; z: number }): number => Math.hypot(a.x - b.x, a.z - b.z);

/** 통합 캠페인 열두 막을 CampLink에 보여 주는 창. 막마다 무엇을 옮기고 어디에 귀를 댈지만 안다. */
export class CampaignField implements Field {
  link!: CampLink;
  private readonly wired = new WeakSet<object>();
  /** 장갑 살창과 엔진룸처럼 제 번호가 없는 것에 번호를 붙여 준 껍데기 */
  private readonly shells = new Map<string, object>();
  /** 대신 앉은 기체들이 바로 전에 있던 자리 */
  private readonly trail = new WeakMap<object, { x: number; z: number; yaw: number }>();

  constructor(private readonly game: Game) {}
  get camera(): Game['camera'] {
    return this.game.camera;
  }

  /* ---------- 지금 막 ---------- */
  get act(): number {
    const { flow } = this.game.six;
    return flow.active ? flow.stage + 1 : 0;
  }
  get live(): boolean {
    const { phase, six } = this.game;
    return (phase === 'playing' || phase === 'paused') && six.active && !['card', 'failed', 'ending'].includes(six.flow.phase);
  }
  get sim(): Battle | null {
    return this.live && !this.game.manned ? (this.game.sim as unknown as Battle) : null;
  }
  private get naval(): Naval | null {
    return this.act === 1 ? this.game.tide.mv.naval : null;
  }
  private get aa(): AntiAir | null {
    return this.act === 3 ? this.game.tide.mv.aa : null;
  }
  private get tank(): TankBattle | null {
    const { front } = this.game.six;
    return front.on ? front.battle : null;
  }
  private rule<T>(act: number, at: 'airdrop' | 'bomber' | 'drop' | 'duel' | 'cqb' | 'antitank', name: string): T | null {
    const front = this.game.six[at];
    return this.act === act && front.on ? ((front as Inner)[name] as T) : null;
  }
  private get jump(): Airdrop | null {
    return this.rule<{ drop: Airdrop }>(6, 'airdrop', 'mission')?.drop ?? null;
  }
  private get bomber(): Bomber | null {
    return this.rule(7, 'bomber', 'rules');
  }
  private get fall(): Drop | null {
    return this.rule(8, 'drop', 'rules');
  }
  private get duel(): Dogfight | null {
    return this.rule(9, 'duel', 'rules');
  }
  private get cqb(): BreachMission | null {
    return this.rule(10, 'cqb', 'mission');
  }
  private get hunt(): SlatMission | null {
    return this.rule(11, 'antitank', 'mission');
  }

  get me(): { hp: number; max?: number } | null {
    return this.sim?.player ?? this.tank?.me ?? this.duel?.me ?? this.fall;
  }
  get local(): boolean {
    // 강하 중의 대공포와 공터의 장갑차는 사람마다 제 전장에서 저를 겨눈다
    return this.act === 11 || (this.act === 8 && !this.sim);
  }
  get shots(): number {
    const { naval, aa, tank, bomber, duel, sim } = this;
    return tank?.shots ?? naval?.fired ?? aa?.shotsFired ?? bomber?.shotsFired ?? duel?.shotsFired ?? (sim ? Math.max(0, sim.player.shotAt) : 0);
  }
  get stand(): Stand {
    const { sim, tank, duel, fall, game } = this;
    const { yaw, pitch } = game.input.state;
    if (sim) {
      const p = sim.player;
      const s = game.input.state;
      return { x: p.x, y: p.y, z: p.z, yaw: p.yaw, pitch: p.pitch, c: p.height < 1.5, a: p.ads > 0.5, s: s.sprint && s.mz > 0.3 };
    }
    if (tank) return { x: tank.me.x, y: tank.me.y, z: tank.me.z, yaw: tank.me.turretYaw, pitch: tank.me.pitch };
    if (duel) return { x: duel.me.x, y: duel.me.y, z: duel.me.z, yaw: duel.me.yaw, pitch: duel.me.pitch };
    if (fall) return { x: fall.x, y: fall.alt, z: fall.z, yaw, pitch };
    return { x: 0, y: 0, z: 0, yaw, pitch };
  }
  get mark(): { stage: number; prog: number; name: string } {
    const { act, naval, aa, tank, jump, bomber, fall, duel, cqb, hunt, game: { sim } } = this;
    const name = act ? stageName12((act - 1) as Stage12No) : '';
    const is = (stage: number, k: number): { stage: number; prog: number; name: string } => ({ stage, prog: Math.round(clamp(k, 0, 1) * 100), name });
    if (naval) return is(1, 1 - naval.left / naval.targets.length);
    if (aa) return is(1 + aa.wave, aa.kills / aa.total);
    if (tank) {
      const all = tank.barricades.length + tank.enemies.length;
      return is(1 + tank.barricadesDown, ((tank.barricadesDown + tank.enemiesDown) / all) * 0.85 + tank.gate.progress * 0.15);
    }
    if (jump) return is(1 + jump.wave, (jump.downed + jump.cleared) / AIRDROP_TOTAL);
    if (bomber) return is(1 + bomber.wave, (bomber.kills + bomber.wingKills) / bomber.total);
    if (duel) return is(1 + duel.wave, duel.downed / duel.total);
    if (cqb) return is(1 + cqb.secured, cqb.secured / cqb.plan.sectors.length);
    if (hunt) return is(1 + hunt.wave, hunt.killed / hunt.total);
    if (fall) {
      const foes = sim.soldiers.filter((s) => s.team === 'enemy');
      return fall.phase === 'ground' ? is(2, 0.3 + 0.7 * (1 - foes.filter((s) => s.alive).length / foes.length)) : is(1, 0.1);
    }
    if (act === 5) return is(1 + sim.jammers.filter((j) => !j.alive).length, sim.jammers.filter((j) => !j.alive).length / Math.max(1, sim.jammers.length));
    if (act === 12) return is(sim.uplink.done ? 3 : sim.uplink.active ? 2 : 1, 0.3 + 0.7 * sim.uplink.progress);
    return is(sim.front?.stage ?? 1, ((sim.front?.stage ?? 1) - 1) / 3);
  }

  /* ---------- 옮길 것 ---------- */
  get groups(): Record<string, Group> {
    const { act, naval, aa, tank, jump, bomber, duel, cqb, hunt, sim } = this;
    if (naval) return { t: this.targets(naval) };
    if (aa) {
      return {
        p: { list: () => aa.planes, live: true, hurt: (p: Plane, d) => aa.hurt(p, d) },
        k: one(aa, 'wave', 'tickets', 'lost', 'kills', 'rest', 'ids', 'failed'),
      };
    }
    if (tank) return this.armor(tank);
    if (bomber) {
      return {
        r: { list: () => bomber.raiders, live: true, hurt: (p: Raider, d) => bomber.hurt(p, d) },
        k: one(bomber, 'wave', 'formation', 'kills', 'wingKills', 'rest', 'waveT', 'ids', 'bombed', 'precision', 'sight', 'failed'),
        z: { list: () => [bomber], keys: [], hurt: () => void bomber.drop() },
      };
    }
    if (duel) {
      const held = this.link.seats.length;
      return {
        c: { list: () => duel.crafts, live: true, skip: (c: Partial<Craft>) => c.side === 'ally' && c.id! <= held, hurt: (c: Craft, d) => duel.hurt(c, d, true) },
        k: one(duel, 'wave', 'kills', 'mateKills', 'rest', 'waveT', 'ids'),
      };
    }
    if (!sim) return {};
    const real = this.game.sim;
    if (jump) {
      return {
        j: { list: () => jump.jumpers, live: true, up: (j: Partial<Jumper>) => j.state === 'fall' || j.state === 'ground' },
        k: one(jump, 'wave', 'lineHp', 'downed', 'landed', 'cleared', 'next', 'failed', 'queue', 'ids', 'jumpT'),
      };
    }
    if (cqb) return this.rooms(cqb, real);
    if (hunt) return this.convoy(hunt, real);
    if (act === 8) return { q: { list: () => real.points, keys: ['owner', 'value', 'contested', 'capturing'] } };
    return this.ground(real);
  }
  private targets(n: Naval): Group {
    return {
      list: () => n.targets, keys: ['hp', 'destroyed', 'hits'],
      hurt: (t: Target, d) => {
        t.hp = Math.max(0, t.hp - d);
        t.destroyed = t.hp === 0;
        n.events.push({ t: 'impact', at: { x: t.x, y: t.solid.y1, z: t.z }, ground: 'concrete', target: t, direct: d >= NAVAL.direct.dmg, broke: t.destroyed } as Inner);
        if (n.corridorOpen) n.events.push({ t: 'open' } as Inner);
      },
    };
  }
  /** 보병 막: 거점과 전선, 토치카, 중계기, 엄폐물, 송신기 */
  private ground(sim: Sim): Record<string, Group> {
    // 옮겨 적다가 부서진 것은 적이 부순 것으로 적어 내 처치로 세지 않는다
    const by = (): Soldier => (this.link.striker as unknown as Soldier) ?? ((this.link.mirroring && sim.soldiers.find((s) => s.brain && s.team === 'enemy')) || sim.player);
    return {
      q: { list: () => sim.points, keys: ['owner', 'value', 'contested', 'capturing'] },
      k: one(sim.tickets),
      b: { list: () => sim.pillboxes, keys: ['hp', 'alive', 'active'], hurt: (b, d) => sim.damagePillbox(b, d, by(), b.def) },
      m: { list: () => sim.jammers, keys: ['hp', 'alive'], hurt: (j, d) => sim.damageJammer(j, d, by(), j.def) },
      o: { list: () => sim.covers, keys: ['hp', 'broken'], hurt: (c, d) => sim.damageCover(c, d, by(), c.def) },
      u: { list: () => [sim.uplink], keys: ['active', 'done', 'elapsed'], up: () => true, hurt: () => void sim.startUplink() },
      ...(sim.front && { f: one(sim.front, 'stage', 'done') }),
    };
  }
  private armor(b: TankBattle): Record<string, Group> {
    const q = b as Inner;
    return {
      e: { list: () => b.enemies, keys: ['x', 'y', 'z', 'heading', 'speed', 'turretYaw', 'pitch', 'hp', 'alive', 'tilt', 'roll', 'awake', 'leg'], hurt: (e: Enemy, d) => void q.strike(e, d, d > 6, 'player') },
      f: { list: () => b.feet, keys: ['x', 'y', 'z', 'yaw', 'height', 'alive', 'hp'], hurt: (f: Foot, d) => void q.wound(f, d) },
      b: { list: () => b.barricades, keys: ['hp', 'destroyed'], hurt: (w: Barricade, d) => void q.batter(w, d, 'player') },
      g: one(b.gate, 'progress'),
      k: one(b, 'kills', 'assists', 'bonus'),
    };
  }
  private rooms(m: BreachMission, sim: Sim): Record<string, Group> {
    return {
      d: {
        list: () => m.doors, keys: ['state', 't', 'locked', 'dir', 'swings'], up: () => true,
        hurt: (d: Door) => void (m as Inner).move(sim, d, d.state === 'closed' || d.state === 'closing', (this.link.striker as unknown as Soldier) ?? sim.player, 'push'),
      },
      w: { list: () => m.doors.map((d) => m.wearOf(d)), keys: ['hp'], up: (w: Inner) => w.hp > 0, hurt: (w: Inner, d) => void m.harm(sim, w.door, d) },
      k: one(m, 'secured'),
    };
  }
  /** 번호가 없는 것에 번호를 붙인 껍데기. 같은 것에는 늘 같은 껍데기를 준다. */
  private shell(key: string, make: () => object): object {
    if (!this.shells.has(key)) this.shells.set(key, make());
    return this.shells.get(key)!;
  }
  private convoy(m: SlatMission, sim: Sim): Record<string, Group> {
    const q = m as Inner;
    const plates = (): object[] => [...m.slats].flatMap(([id, armor]) => SLAT_PARTS.map((part, i) => this.shell(`p${id}-${i}`, () => ({
      id: id * 4 + i, part, of: id,
      get hp(): number { return armor.hp[part]; },
      set hp(n: number) { armor.hp[part] = n; },
    }))));
    const engines = (): object[] => m.vehicles.map((v) => this.shell(`e${v.id}`, () => {
      const e = m.engine(v);
      return {
        id: v.id, of: v,
        get hp(): number { return (1 - e.heat) * 100; },
        set hp(n: number) { e.heat = 1 - n / 100; },
        get state(): string { return e.state; },
        set state(s: string) { e.state = s as typeof e.state; },
        get t(): number { return e.t; },
        set t(n: number) { e.t = n; },
      };
    }));
    return {
      v: {
        list: () => m.vehicles, live: true,
        keys: ['id', 'kind', 'branch', 'hp', 'alive', 's', 'off', 'heading', 'speed', 'halt', 'haltT', 'heavy', 'era', 'trackedT', 'burnT', 'x', 'y', 'z'],
        make: (row) => {
          const v = makeVehicle(num(row.id), row.kind as VehicleKind, row.branch as Branch);
          q.plate(v);
          return v;
        },
        hurt: (v, d) => void q.hurt(sim, v, d, 'drone'),
      },
      a: { list: plates, live: true, keys: ['id', 'hp'], make: () => null, hurt: (s: Inner, d) => void m.chip(m.vehicles[s.of]!, s.part, d) },
      n: { list: engines, live: true, keys: ['id', 'hp', 'state', 't'], make: () => null, up: (s: Inner) => s.state === 'ok', hurt: (s: Inner, d) => q.scorch(s.of, d / 100 / ENGINE.heat, engineOf(s.of)) },
      k: one(m, 'wave', 'nextT', 'finaleT', 'dryT'),
    };
  }

  /* ---------- 규칙에 귀 대기 ---------- */
  private fresh(o: object | null): o is object {
    if (!o || this.wired.has(o)) return false;
    this.wired.add(o);
    return true;
  }
  /** 남의 전장을 비추는 동안에는 쉰다 */
  private gag(o: Inner, name: string, back?: unknown): void {
    wrap(o, name, (raw) => (...a) => (this.link.muted ? back : raw(...a)));
  }
  wire(): void {
    const { link, game, aa, tank, bomber, duel, cqb, hunt, fall } = this;
    const jump = this.rule<object>(6, 'airdrop', 'mission') && this.jump;
    if (this.fresh(game.sim)) {
      this.gag(game.sim, 'judge', null);
      // 송신기는 앞장선 사람의 전장에서 켜진다
      wrap(game.sim, 'startUplink', (raw) => () => {
        const on = raw();
        if (on) link.act('u', 0);
        return on;
      });
    }
    if (this.fresh(aa)) this.gag(aa, 'launch');
    if (this.fresh(jump)) this.gag(jump, 'release');
    if (this.fresh(bomber)) {
      this.gag(bomber, 'launch');
      this.gag(bomber, 'wound', false);
      this.gag(bomber, 'damageFormation');
      wrap(bomber, 'hurt', (raw) => (p, d, by) => (link.muted && by !== undefined ? undefined : raw(p, d, by)));
      wrap(bomber, 'drop', (raw) => () => {
        const ok = raw();
        if (ok) link.act('z', 0);
        return ok;
      });
    }
    if (this.fresh(fall)) {
      // 함께 뛰는 동안에는 늦은 사람을 전우가 문밖으로 떠민다: 기체와 함께 떨어져 혼자 지는 일이 없다
      wrap(fall, 'doom', (raw) => () => (link.company ? fall.jump(true) : raw()));
      wrap(fall, 'hurt', (raw) => (n: number) => link.guard(fall, true, () => raw(n)));
    }
    if (this.fresh(duel)) this.wireDuel(duel);
    if (this.fresh(tank)) this.wireTank(tank);
    if (this.fresh(cqb)) {
      for (const name of ['secure', 'hunt', 'gun', 'listen']) this.gag(cqb, name);
      wrap(cqb, 'move', (raw) => (sim: Sim, d: Door, open: boolean, by: Soldier, mode) => {
        const ok = raw(sim, d, open, by, mode);
        if (ok && by === sim.player) link.act('d', cqb.doors.indexOf(d));
        return ok;
      });
      wrap(cqb, 'breach', (raw) => (sim: Sim, how: string, d?: Door | null) => {
        const at = d ?? cqb.breachable(sim);
        const ok = raw(sim, how, at);
        if (ok && how === 'kick' && at) link.act('d', cqb.doors.indexOf(at));
        return ok;
      });
    }
    if (this.fresh(hunt)) {
      this.shells.clear();
      this.gag(hunt, 'flow');
    }
  }
  private wireDuel(duel: Dogfight): void {
    const { link } = this;
    this.gag(duel, 'launch');
    wrap(duel, 'damage', (raw) => (n: number, from: Vec3) => link.guard(duel.me, true, () => raw(n, from)));
    wrap(duel, 'hurt', (raw) => (c: Craft, d: number, mine: boolean) => {
      const p = c.side === 'ally' ? link.seats[c.id - 1] : undefined;
      if (p) return link.wound(p, d, c);
      if (!link.muted || mine) raw(c, d, mine);
    });
    wrap(duel, 'pilot', (raw) => (c: Craft, dt: number) => {
      if (c.side !== 'ally' || !link.seats[c.id - 1]) raw(c, dt);
    });
  }
  private wireTank(b: TankBattle): void {
    const { link } = this;
    const held = (m: Mate): MpPlayer | undefined => link.seats[b.mates.indexOf(m)];
    // 따라온 사람은 AI 전우의 전차 자리에서 시작한다: 두 전차가 겹쳐 서지 않는다
    const berth = link.lead ? undefined : b.mates[link.seats.indexOf(link.leader!)];
    if (berth) Object.assign(b.me, { x: berth.x, y: berth.y, z: berth.z });
    wrap(b, 'damage', (raw) => (n: number, from) => link.guard(b.me, true, () => raw(n, from)));
    for (const name of ['strike', 'batter']) wrap(b, name, (raw) => (o, n, a, by = a) => (link.muted && by !== 'player' ? false : raw(o, n, a, by)));
    wrap(b, 'stepMate', (raw) => (m: Mate, dt: number) => void (held(m) || raw(m, dt)));
    wrap(b, 'hurtMate', (raw) => (m: Mate, n: number) => {
      const p = held(m);
      if (p) link.wound(p, n, m);
      else if (!link.muted) raw(m, n);
    });
    // 걷는 이들끼리의 사격만 막는다. 내 기관총과 포탄은 그대로 듣는다.
    let feud = false;
    wrap(b, 'stepFeet', (raw) => (dt: number) => {
      feud = true;
      raw(dt);
      feud = false;
    });
    wrap(b, 'wound', (raw) => (f: Foot, n: number) => void ((feud && link.muted) || raw(f, n)));
    wrap(b, 'stepGate', (raw) => (dt: number) => {
      if (link.muted) return;
      const { x, z } = b.me;
      // 누구의 전차든 관문 안에 서면 점령이 찬다
      const in_ = gapTo(b.me, GATE) >= GATE.r && b.mates.find((m) => held(m) && m.alive && gapTo(m, GATE) < GATE.r);
      if (in_) Object.assign(b.me, { x: in_.x, z: in_.z });
      raw(dt);
      Object.assign(b.me, { x, z });
    });
  }

  /* ---------- 받은 전장 ---------- */
  see({ g = {} }: World): void {
    const { game, aa, bomber, duel, cqb, hunt, tank, sim } = this;
    const { mv } = game.tide;
    const { tide } = game;
    const k: Packed = g.k?.[0] ?? {};
    const wave = num(k.wave);
    if (this.act === 3 && g.p && mv.phase === 'aa-prompt' && game.phase === 'playing') tide.mount();
    /** 파도가 넘어갔으면 내 화면도 알린다 */
    const rise = (rule: { wave: number; events: Inner[] } | null, more: object): void => {
      if (rule && wave > rule.wave) rule.events.push({ t: 'wave', no: wave, ...more });
    };
    rise(aa, { count: g.p?.length ?? 0 });
    rise(this.jump, { count: num(k.queue) || 1 });
    const r = g.r?.[0];
    rise(bomber, { count: g.r?.length ?? 0, clock: r ? clockAt(yawTo(num(r.x), num(r.z))) : 12 });
    if (bomber) {
      if (k.sight && !bomber.sight) (bomber as Inner).approach();
      if (k.bombed === true && !bomber.bombed) bomber.events.push({ t: 'bombs' });
      // 아직 접근이 없었거나 이미 지나간 판에 끼어들어도 칸이 있어야 옮겨 적힌다
      if (!k.sight) bomber.sight = null;
    }
    if (duel) {
      const mine = this.link.seats.indexOf(this.link.leader!) + 1;
      // 0번은 저마다의 제 기체다: 앞장선 사람의 0번과 내 자리를 서로 바꿔 읽는다
      for (const c of g.c ?? []) c.target = c.target === 0 ? mine : c.target === mine ? 0 : c.target!;
      const near = g.c?.find((c) => c.side === 'enemy' && c.alive);
      rise(duel, { count: g.c?.filter((c) => c.side === 'enemy').length ?? 0, clock: near ? clockAt(wrapAngle(anglesTo(duel.me, { x: num(near.x), y: num(near.y), z: num(near.z) }).yaw - duel.me.yaw)) : 12 });
    }
    if (hunt) {
      while (hunt.wave < wave) {
        hunt.escalate(++hunt.wave);
        const list = hunt.waves[hunt.wave - 1]!;
        hunt.events.push({ t: 'wave', no: hunt.wave, count: list.length, tank: list.some(([kind]) => kind === 'tank') });
      }
    }
    if (tank && num(g.g?.[0]?.progress) > 0 !== tank.gate.inside) {
      tank.gate.inside = !tank.gate.inside;
      tank.events.push({ t: 'gate', on: tank.gate.inside } as Inner);
    }
    if (!sim) return;
    const real = game.sim;
    if (cqb) {
      while (!cqb.done && cqb.secured < num(k.secured)) (cqb as Inner).secure(real);
      // 문의 열린 정도를 옮겨 적기 전에, 지난번에 옮긴 것에 맞춰 몸을 막는 문짝을 맞춘다
      for (const d of cqb.doors) {
        const at = real.solids.indexOf(d.solid);
        if (d.passable && at >= 0) real.solids.splice(at, 1);
        else if (!d.passable && at < 0 && !cqb.wearOf(d).destroyed) real.solids.push(d.solid);
      }
    }
    const f = g.f?.[0];
    if (f && real.front) {
      for (let n = 0; n < 3 && !real.front.done && real.front.stage < num(f.stage); n++) real.captureStage(real.front.stage);
      if (f.done === true && !real.front.done) real.captureStage(3);
    }
    if (g.u?.[0]?.active === true && !real.uplink.active) real.startUplink();
  }
  take(): void {
    const { hunt } = this;
    // 남은 차들을 다시 줄 세운다: 내 규칙은 지금까지 온 것만 안다
    if (hunt) {
      const all = hunt.waves.slice(0, hunt.wave).flat().slice(hunt.vehicles.length);
      (hunt as Inner).queue.splice(0, Infinity, ...all.map(([kind, branch], i) => ({ kind, branch, t: 1 + i * 3 })));
    }
  }

  /* ---------- 동료 ---------- */
  enlist(name: string, id: number): Fighter {
    const s = (this.game.sim as Inner).addBot(name, 'ally', 'rifle') as Soldier;
    Object.assign(s, { id, respawnT: Infinity, respawnAt: undefined });
    return s as unknown as Fighter;
  }
  /** AI 전우의 기체를 사람이 모는 대로 옮긴다 */
  crew(dt: number): void {
    const { link, tank, duel } = this;
    link.seats.forEach((p, i) => {
      const at = link.poseOf(p);
      if (!at || !p.v) return;
      if (tank?.mates[i]) this.drive(tank.mates[i]!, at, p, dt);
      if (!duel) return;
      let c = duel.crafts.find((q) => q.id === i + 1);
      if (!c) {
        c = (duel as Inner).make('ally', at.x, at.y ?? 0, at.z, at.yaw, 60) as Craft;
        c.id = i + 1;
        duel.crafts.push(c);
      }
      const was = this.trail.get(c)?.yaw ?? at.yaw;
      this.trail.set(c, { x: at.x, z: at.z, yaw: at.yaw });
      const d = dirFromAngles(at.yaw, at.pitch);
      Object.assign(c, {
        x: at.x, y: at.y ?? c.y, z: at.z, yaw: at.yaw, pitch: at.pitch, alive: true, state: 'fly', hp: Math.max(1, p.hp),
        bank: lerp(c.bank, clamp(wrapAngle(at.yaw - was) / Math.max(dt, 1e-3), -1, 1) * 1.1, Math.min(1, dt * 3)), vx: d.x * 80, vy: d.y * 80, vz: d.z * 80,
      });
    });
  }
  private drive(m: Mate, at: Pose, p: MpPlayer, dt: number): void {
    const was = this.trail.get(m) ?? { x: at.x, z: at.z, yaw: m.heading };
    const gone = gapTo(at, was);
    if (gone > 0.35) {
      const way = yawTo(at.x - was.x, at.z - was.z);
      // 뒤로 물러설 때 차체까지 돌아서지 않는다
      was.yaw = Math.abs(wrapAngle(way - m.heading)) > 1.9 ? wrapAngle(way + Math.PI) : way;
      Object.assign(was, { x: at.x, z: at.z });
    }
    this.trail.set(m, was);
    m.speed = Math.hypot(at.x - m.x, at.z - m.z) / Math.max(dt, 1e-3);
    Object.assign(m, { x: at.x, y: at.y ?? m.y, z: at.z, turretYaw: at.yaw, pitch: at.pitch, heading: wrapAngle(m.heading + wrapAngle(was.yaw - m.heading) * Math.min(1, dt * 4)), alive: true, hp: Math.max(1, (p.hp / 100) * m.max) });
  }
  flare(p: MpPlayer): void {
    const { link, tank, duel, game } = this;
    const i = link.seats.indexOf(p);
    const at = this.spot(p);
    if (tank?.mates[i]) (tank as Inner).launch(tank.mates[i], 'mate', TANK.shell, 0, 'tank');
    else if (at) {
      const { yaw, pitch } = link.poseOf(p)!;
      const d = dirFromAngles(yaw, pitch);
      const far = duel ? 320 : 60;
      game.fx.tracerLine(new Vector3(at.x, at.y, at.z), { x: at.x + d.x * far, y: at.y + d.y * far, z: at.z + d.z * far }, 0xffd884, duel ? 2 : 1.2);
    }
  }
  spot(p: MpPlayer): Vec3 | null {
    const { link, naval, aa, bomber, tank, duel, fall } = this;
    const i = link.seats.indexOf(p);
    const up = (v: Vec3 | undefined, h: number): Vec3 | null => (v ? { x: v.x, y: v.y + h, z: v.z } : null);
    if (i < 0) return null;
    if (tank) return up(tank.mates[i] ?? link.poseOf(p) as Vec3, 4.4);
    if (duel) return up(duel.crafts.find((c) => c.id === i + 1), 6);
    if (bomber) return up(MATES[i], 5);
    if (naval && FLEET[i + 1]) return up({ x: NAVAL.eye.x + FLEET[i + 1]!.x, y: NAVAL.eye.y, z: NAVAL.eye.z + FLEET[i + 1]!.z }, 6);
    if (aa) return up({ x: AA.post.x, y: AA.post.y, z: AA.post.z + (i % 2 ? -1 : 1) * (9 + i * 3) }, 3);
    const at = fall && p.v ? link.poseOf(p) : null;
    return at ? { x: at.x, y: (at.y ?? 0) + 3, z: at.z } : null;
  }
  smite(dmg: number, from: Vec3): void {
    if (this.tank) this.tank.damage(dmg, from);
    else if (this.duel) this.duel.damage(dmg, { ...from, y: this.duel.me.y });
  }
  place(at: Vec3): void {
    const { game } = this;
    game.skipLanding();
    Object.assign(game.sim.player, { x: at.x, y: at.y, z: at.z, vx: 0, vy: 0, vz: 0 });
    game.placePlayer();
  }
  rest(): void {
    const { input } = this.game;
    const { yaw, pitch } = input.state;
    Object.assign(input.state, idleInput(), { yaw, pitch });
    for (const k of Object.keys(input.pressed) as (keyof typeof input.pressed)[]) input.pressed[k] = false;
    if (this.tank) this.tank.mg = false;
  }

  /* ---------- 막을 열고 닫기 ---------- */
  go(act: number, late: boolean): void {
    const { game } = this;
    const { six } = game;
    const stage = act - 1;
    game.resume();
    // 서막에서 제2막까지는 한 전장의 세 시점이다: 앞장선 사람이 먼저 넘어갔으면 남은 것을 끝낸 셈 치고 따라간다
    if (!late && this.live && act <= 3 && act === this.act + 1 && six.advance()) return;
    if (!late && six.flow.phase === 'card' && six.flow.after === stage && six.next()) return;
    if (six.flow.phase === 'failed' && six.flow.stage === stage && six.retry()) return;
    six.start(stage, !late);
  }
  conclude(win: boolean): void {
    const { game } = this;
    const { six, tide } = game;
    game.resume();
    if (!this.live) return;
    if (win) {
      if (six.held) six['card']();
      // 아직 덜 끝난 내 화면은 남은 것을 끝낸 셈 친다 (탑승 컷신처럼 앞에 낀 것까지)
      for (let i = 0; i < 4 && this.live; i++) six.advance();
      return;
    }
    if (tide.active) tide['fail']();
    else if (this.tank) six['lose']({ ...this.tank.record });
    else game['finish'](false);
    // 함포와 컷신에는 지는 길이 없다. 방장이 다시 열 때까지 기다린다.
    if (this.live) game.hud.banner('작전 실패 — 다시 시작하기를 기다립니다', 'enemy');
  }
}
