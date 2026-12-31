import { wrapAngle, yawTo, type Vec3 } from '../../normandy/src/core/math';
import type { Nav } from '../../normandy/src/core/nav';
import { idleInput, type PlayerInput, type Sim, type Soldier } from '../../normandy/src/core/sim';
import { blocked } from '../../normandy/src/core/solids';

/**
 * 임무를 처음부터 끝까지 해 보는 자동 플레이어. 목표 표시를 따라 걷고, 보이는 적을 쏘고,
 * 기관총이 노리면 엄폐물 뒤에 앉는다. 사람처럼 반응이 늦고 조준이 조금 흔들린다.
 */
export class Pilot {
  private path: Vec3[] = [];
  private goal: Vec3 | null = null;
  private pathT = 0;
  private yaw: number;
  private pitch = 0;
  private seen = 0;
  private foe: Soldier | null = null;
  private nadeT = 4;
  private hideT = 0;
  private hop: Vec3 | null = null;
  constructor(private readonly sim: Sim, private readonly nav: Nav, private readonly hides: readonly Vec3[] = []) {
    this.yaw = sim.player.yaw;
  }

  input(dt: number): PlayerInput {
    const { sim } = this;
    const m = sim.mission!;
    const p = sim.player;
    const i = idleInput();
    const eye = sim.eye(p);
    const see = (e: Soldier): boolean => {
      const c = { x: e.x, y: e.y + e.height * 0.8, z: e.z };
      return !blocked(eye, c, sim.solids) && !m.hazy(eye, c);
    };
    const crew = (e: Soldier): boolean => m.crews.includes(e);
    const foes = sim.soldiers
      .filter((e) => e.alive && e.team === 'enemy' && Math.hypot(e.x - p.x, e.z - p.z) < (m.stage === 1 ? 20 : 60) && see(e))
      .sort((a, b) => Math.hypot(a.x - p.x, a.z - p.z) - Math.hypot(b.x - p.x, b.z - p.z));
    const foe = foes[0] ?? null;
    this.seen = foe && foe === this.foe ? this.seen + dt : 0;
    this.foe = foe;

    // 갯벌에서는 엄폐물을 이어 달리고, 그 밖에는 목표로 곧장 간다
    let to: Vec3 = m.marks[0] ?? p;
    if (m.prompt) i.use = true;
    if (m.id === 'nests') {
      const n = m.marks[0]!;
      to = Math.hypot(p.x - n.x, p.z - n.z) < 5 ? n : { x: 24, y: 8.6, z: n.z };
    }
    if (m.id === 'beach' && p.x < -33 && this.hides.length) {
      // 기관총이 조준을 좁히기 전에 가까운 장애물 뒤로 붙고, 식으면 다시 뛴다
      if (!this.hop || (Math.hypot(this.hop.x - p.x, this.hop.z - p.z) < 0.6 && m.exposed < 0.5 && p.hp > 60)) {
        const ahead = this.hides.filter((h) => h.x > p.x + 6);
        this.hop = ahead.sort((a, b) => Math.hypot(a.x - p.x, a.z - p.z) - Math.hypot(b.x - p.x, b.z - p.z))[0] ?? to;
      }
      to = this.hop;
      i.slide = Math.hypot(to.x - p.x, to.z - p.z) < 0.5 && !p.crouch;
    }
    if (p.hp < 45) this.hideT = 3.5;
    this.hideT -= dt;
    if (m.id === 'hold' && !m.marks.length) to = { x: 65.3, y: 11, z: -4.6 };
    this.pathT -= dt;
    if (!this.goal || Math.hypot(to.x - this.goal.x, to.z - this.goal.z) > 1 || this.pathT <= 0) {
      this.goal = { ...to };
      this.pathT = 2;
      this.path = this.nav.path(this.nav.nearest(p), this.nav.nearest(to));
      this.path.push(this.goal);
    }
    while (this.path.length > 1 && Math.hypot(this.path[0]!.x - p.x, this.path[0]!.z - p.z) < 0.6) this.path.shift();
    const next = this.path[0]!;
    const far = Math.hypot(to.x - p.x, to.z - p.z);
    let look = far > 1 ? yawTo(next.x - p.x, next.z - p.z) : m.id === 'hold' ? -Math.PI / 2 : this.yaw;
    let pitch = 0;
    const shoot = foe && this.hideT <= 0 && m.stage > 1;
    if (shoot) {
      const head = 0.78;
      look = yawTo(foe.x - p.x, foe.z - p.z) + Math.sin(sim.time * 3.1) * 0.006;
      pitch = Math.atan2(foe.y + foe.height * head - eye.y, Math.hypot(foe.x - p.x, foe.z - p.z)) + Math.sin(sim.time * 2.3) * 0.006;
    }
    const turn = Math.min(1, dt * 9);
    this.yaw = wrapAngle(this.yaw + wrapAngle(look - this.yaw) * turn);
    this.pitch += (pitch - this.pitch) * turn;
    i.yaw = this.yaw;
    i.pitch = this.pitch;
    const crewFoe = !!foe && crew(foe);
    if (shoot) {
      const on = Math.abs(wrapAngle(look - this.yaw)) < 0.03 && this.seen > 0.35;
      const d = Math.hypot(foe.x - p.x, foe.z - p.z);
      i.ads = d > 6;
      i.fire = on && Math.floor(sim.time * 6) % 2 === 0;
      if (d < 2) i.melee = true;
      this.nadeT -= dt;
      if (crewFoe && d > 8 && d < 22 && this.nadeT <= 0) {
        this.nadeT = 5;
        i.grenade = true;
      }
    }
    const stop = far < 0.4 || (shoot && !crewFoe && m.stage !== 1) || (this.hideT > 0 && !foe && m.stage !== 1);
    if (!stop) {
      const a = Math.atan2(next.x - p.x, next.z - p.z);
      const dx = Math.sin(a);
      const dz = Math.cos(a);
      // 월드 방향을 시선 기준으로 바꾼다
      i.mx = Math.cos(this.yaw) * dx - Math.sin(this.yaw) * dz;
      i.mz = -Math.sin(this.yaw) * dx - Math.cos(this.yaw) * dz;
      i.sprint = !shoot;
    }
    return i;
  }
}
