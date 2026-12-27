import { describe, expect, it } from 'vitest';
import { BARRICADES, BOUNDS, buildFront, ENEMIES, FRONT, GATE, groundY, laneZ, PROPS, roadZ, START } from '../src/core/front';
import { wrapAngle, yawTo } from '../src/core/math';
import { AIM_SEC, BARRICADE, damageStage, FOE, GATE_SEC, solveArc, splashAt, TANK, TankBattle, type TankEvent } from '../src/core/tank';

const front = buildFront();
const EAST = -Math.PI / 2;
/** 적과 아군 AI를 재운 전장. 플레이어의 규칙만 본다. */
const quiet = (seed = 1): TankBattle => {
  const b = new TankBattle(seed, front);
  b.mates.length = b.feet.length = 0;
  for (const e of b.enemies) e.wakeX = 999;
  return b;
};
/** sec초를 굴리며 일어난 일을 모은다 */
const roll = (b: TankBattle, sec: number, dt = 1 / 60): TankEvent[] => {
  for (let i = 0; i < Math.round(sec / dt); i++) b.step(dt);
  return b.events.splice(0);
};
const of = <T extends TankEvent['t']>(ev: TankEvent[], t: T) => ev.filter((e): e is Extract<TankEvent, { t: T }> => e.t === t);
const at = (b: TankBattle, x: number, z = roadZ(x)): TankBattle => {
  Object.assign(b.me, { x, z, y: groundY(x, z), speed: 0 });
  return b;
};
const foe = (b: TankBattle, id: string) => b.enemies.find((e) => e.id === id)!;
/** 그 자리에 쏘고 탄착과 재장전까지 기다린다 */
const shoot = (b: TankBattle, x: number, z: number): TankEvent[] => (b.fire({ x, z }), roll(b, TANK.reload + 0.1));

describe('전차 전선 맵', () => {
  it('출발선에서 관문까지 260m가 넘는다', () => {
    expect(GATE.x - START.x).toBeGreaterThan(260);
    expect(FRONT.x1 - FRONT.x0).toBeGreaterThan(300);
  });
  it('바리케이드 4곳과 적 차량·진지 9곳이 앞에서 뒤로 놓인다', () => {
    expect(BARRICADES).toHaveLength(4);
    expect(ENEMIES.map((e) => e.kind).sort()).toEqual(['car', 'car', 'gun', 'gun', 'gun', 'light', 'light', 'light', 'light']);
    const xs = BARRICADES.map((b) => b.x);
    expect(xs).toEqual([...xs].sort((a, b) => a - b));
    expect(xs.every((x) => x > START.x && x < GATE.x)).toBe(true);
  });
  it('바리케이드는 모두 길을 가로막는다', () => {
    for (const { x, z, len } of BARRICADES) {
      expect(roadZ(x), `${x}`).toBeGreaterThan(z - len / 2 + TANK.radius);
      expect(roadZ(x), `${x}`).toBeLessThan(z + len / 2 - TANK.radius);
    }
  });
  it('길은 전차가 오를 수 있는 기울기로만 이어진다', () => {
    for (let x = START.x; x < GATE.x; x++) expect(Math.abs(groundY(x + 1, roadZ(x + 1)) - groundY(x, roadZ(x))), `${x}`).toBeLessThan(TANK.grade);
  });
  it('길 위에는 부술 수 없는 벽도, 밀 수 없는 집도 없다', () => {
    const solids = [...front.solids, ...front.props.filter((p) => !PROPS[p.kind].soft).map((p) => p.solid)];
    for (let x = START.x; x < GATE.x; x += 2) {
      const z = roadZ(x);
      const hit = solids.find((s) => x > s.x0 - 2 && x < s.x1 + 2 && z > s.z0 - 2 && z < s.z1 + 2);
      expect(hit, `${x}`).toBeUndefined();
    }
  });
  it('해변·들판·능선·골짜기로 높낮이가 있다', () => {
    const ys = Array.from({ length: 140 }, (_, i) => groundY(START.x + i * 2, roadZ(START.x + i * 2)));
    expect(Math.max(...ys) - Math.min(...ys)).toBeGreaterThan(3);
    // 능선은 고갯길 말고는 넘을 수 없을 만큼 높다
    expect(groundY(118, 40) - groundY(118, roadZ(118))).toBeGreaterThan(6);
  });
  it('같은 씨앗이라 언제 지어도 같고, 부서지는 것이 100개가 넘는다', () => {
    expect(buildFront().props.map((p) => [p.kind, p.x, p.z])).toEqual(front.props.map((p) => [p.kind, p.x, p.z]));
    expect(front.props.length).toBeGreaterThan(100);
    expect(new Set(front.props.map((p) => p.kind))).toEqual(new Set(Object.keys(PROPS)));
  });
  it('아군 전차의 길은 좁은 곳에서 모이고 트인 곳에서 벌어진다', () => {
    expect(Math.abs(laneZ(2, 1) - roadZ(2))).toBeLessThan(5);
    expect(Math.abs(laneZ(60, -1) - roadZ(60))).toBeGreaterThan(10);
  });
});

describe('전차 주행', () => {
  it('W는 앞으로, S는 더 느리게 뒤로 간다', () => {
    const [a, b] = [quiet(), quiet()];
    at(b, -30);
    a.drive.forward = 1;
    b.drive.forward = -1;
    roll(a, 2);
    roll(b, 2);
    expect(a.me.x - START.x).toBeGreaterThan(8);
    expect(-30 - b.me.x).toBeGreaterThan(3);
    expect(a.me.speed).toBeLessThanOrEqual(TANK.forward);
    expect(b.me.speed).toBeGreaterThanOrEqual(-TANK.back);
  });
  it('놓으면 곧 멈춘다', () => {
    const b = quiet();
    b.drive.forward = 1;
    roll(b, 1.5);
    b.drive.forward = 0;
    roll(b, 1.2);
    expect(Math.abs(b.me.speed)).toBeLessThan(0.05);
  });
  it('D는 오른쪽(남쪽), A는 왼쪽으로 차체를 돌린다', () => {
    const [d, a] = [quiet(), quiet()];
    d.drive.turn = 1;
    a.drive.turn = -1;
    roll(d, 1);
    roll(a, 1);
    expect(wrapAngle(d.me.heading - EAST)).toBeCloseTo(-TANK.turn, 1);
    expect(wrapAngle(a.me.heading - EAST)).toBeCloseTo(TANK.turn, 1);
    expect([d.me.x, d.me.z]).toEqual([START.x, START.z]);
  });
  it('땅의 높이를 따라 달리고 언덕에서는 차체가 기운다', () => {
    const b = at(quiet(), 100);
    b.me.heading = yawTo(8, roadZ(108) - roadZ(100));
    b.drive.forward = 1;
    let tilt = 0;
    for (let i = 0; i < 80; i++) {
      b.step(1 / 60);
      tilt = Math.max(tilt, b.me.tilt);
      expect(Math.abs(b.me.y - groundY(b.me.x, b.me.z))).toBeLessThan(0.7);
    }
    expect(tilt).toBeGreaterThan(0.04);
  });
  it('바다로는 물가까지만 들어간다', () => {
    const b = quiet();
    b.drive.forward = -1;
    roll(b, 8);
    expect(b.me.x).toBeGreaterThanOrEqual(BOUNDS.x0);
    expect(b.me.speed).toBe(0);
  });
  it('급경사는 오르지 못한다', () => {
    const b = at(quiet(), 118, roadZ(118) + 8);
    b.me.heading = Math.PI;
    b.drive.forward = 1;
    roll(b, 12);
    expect(b.me.z).toBeLessThan(BOUNDS.z);
    expect(groundY(b.me.x, b.me.z)).toBeLessThan(groundY(118, 40));
  });
  it('바리케이드에 막히고, 부순 뒤에는 지나간다', () => {
    const b = quiet();
    b.drive.forward = 1;
    roll(b, 7);
    expect(b.me.x).toBeLessThan(BARRICADES[0]!.x - BARRICADE.depth / 2);
    b.destroyBarricade(1);
    roll(b, 3);
    expect(b.me.x).toBeGreaterThan(BARRICADES[0]!.x);
  });
  it('담장은 밀어 넘어뜨리고, 집은 돌아가야 한다', () => {
    const wall = front.props.find((p) => p.kind === 'wall' && p.turn === 0 && Math.abs(p.z) < 40)!;
    const b = at(quiet(), wall.x - 7, wall.z);
    b.drive.forward = 1;
    const ev = roll(b, 2.2);
    expect(of(ev, 'prop').some((e) => e.prop.id === wall.id && e.crushed)).toBe(true);
    const house = front.props.find((p) => p.kind === 'house')!;
    const h = at(quiet(), house.solid.x0 - 6, house.z);
    h.drive.forward = 1;
    roll(h, 4);
    expect(h.props[house.id]!.broken).toBe(false);
    const { x0, x1, z0, z1 } = house.solid;
    expect(h.me.x > x0 && h.me.x < x1 && h.me.z > z0 && h.me.z < z1).toBe(false);
  });
});

describe('포탑과 포신', () => {
  it('포탑은 시선을 따라 정해진 빠르기로 돈다', () => {
    const b = quiet();
    b.aimAt(EAST + 1.2, -0.05);
    roll(b, 0.4);
    expect(wrapAngle(b.me.turretYaw - EAST)).toBeCloseTo(TANK.slew * 0.4, 1);
    roll(b, 1.5);
    expect(Math.abs(wrapAngle(b.me.turretYaw - (EAST + 1.2)))).toBeLessThan(0.35);
  });
  it('차체가 돌아도 포탑은 조준점을 붙든다', () => {
    const b = quiet();
    roll(b, 0.5);
    const { x, z } = b.aim;
    b.drive.turn = 1;
    roll(b, 1);
    expect(Math.abs(wrapAngle(yawTo(x - b.me.x, z - b.me.z) - b.me.turretYaw))).toBeLessThan(0.03);
  });
  it('시선과 포신의 상하각에는 한계가 있다', () => {
    const b = quiet();
    b.aimAt(0, 2);
    expect(b.look).toBe(TANK.look[1]);
    b.aimAt(0, -2);
    expect(b.look).toBe(TANK.look[0]);
    roll(b, 3);
    expect(b.me.pitch).toBeGreaterThanOrEqual(TANK.pitch[0]);
    b.aimAt(0, 0.3);
    roll(b, 3);
    expect(b.me.pitch).toBeLessThanOrEqual(TANK.pitch[1]);
  });
  it('망원은 눈을 포탑 위 조준경으로 옮긴다', () => {
    const b = quiet();
    const far = b.eye;
    b.zoomed = true;
    expect(Math.hypot(far.x - b.me.x, far.z - b.me.z)).toBeCloseTo(TANK.chase.back);
    expect(b.eye.x).toBe(b.me.x);
  });
});

describe('탄도', () => {
  it('멀수록 포신을 더 든다', () => {
    const p = [60, 120, 200, 280].map((d) => solveArc(d, 0, TANK.shell)!);
    expect(p).toEqual([...p].sort((a, b) => a - b));
    expect(p[0]).toBeGreaterThan(0);
  });
  it('낙하를 보정한 각도로 쏘면 그 거리에 떨어진다', () => {
    for (const d of [80, 160, 250]) {
      const a = solveArc(d, 0, TANK.shell)!;
      const t = d / (Math.cos(a) * TANK.shell);
      expect(Math.sin(a) * TANK.shell * t - (TANK.gravity * t * t) / 2).toBeCloseTo(0, 5);
    }
  });
  it('닿지 않는 거리는 null이다', () => {
    expect(solveArc(5000, 0, TANK.shell)).toBeNull();
  });
  it('포탄은 날아가는 동안 떨어진다', () => {
    const b = quiet();
    b.aimAt(EAST, 0.25);
    roll(b, 2);
    b.fire();
    const v0 = b.rounds[0]!.vy;
    roll(b, 0.5);
    expect(b.rounds[0]!.vy).toBeCloseTo(v0 - TANK.gravity * 0.5, 1);
  });
  it('150m 밖도 겨눈 자리를 1m 안으로 지난다', () => {
    const open = { ...front, solids: [], props: [] };
    for (const [from, to, side] of [[20, 60, 0], [126, 216, 0], [-44, 112, 34]] as const) {
      const b = at(quiet(), from);
      const bare = Object.assign(new TankBattle(1, open), { enemies: b.enemies, barricades: [], mates: [], feet: [] });
      at(bare, from);
      const p = { x: to, y: groundY(to, roadZ(to) + side) + 1, z: roadZ(to) + side };
      bare.fire(p);
      let near = 99;
      for (let i = 0; i < 400 && bare.rounds.length; i++) {
        const { x, y, z } = bare.rounds[0]!;
        near = Math.min(near, Math.hypot(x - p.x, y - p.y, z - p.z));
        bare.step(1 / 240);
      }
      expect(near, `${from}→${to}`).toBeLessThan(1);
    }
  });
});

describe('주포', () => {
  it('한 발 뒤 2.6초 동안 쏠 수 없고, 끝나면 한 번 알린다', () => {
    const b = quiet();
    expect(b.ready).toBe(true);
    expect(b.fire()).toBe(true);
    expect([b.me.reload, b.shells, b.shots]).toEqual([2.6, TANK.shells - 1, 1]);
    expect(b.fire()).toBe(false);
    const early = roll(b, 2.5);
    expect(b.fire()).toBe(false);
    expect(b.loaded).toBeGreaterThan(0.9);
    const late = roll(b, 0.2);
    expect([...of(early, 'ready'), ...of(late, 'ready')]).toHaveLength(1);
    expect(b.fire()).toBe(true);
  });
  it('프레임이 느려도 재장전 시간은 같다', () => {
    const b = quiet();
    b.fire();
    roll(b, 2.5, 0.1);
    expect(b.ready).toBe(false);
    roll(b, 0.2, 0.1);
    expect(b.ready).toBe(true);
  });
  it('쏘면 차체가 뒤로 밀린다', () => {
    const b = quiet();
    b.fire();
    expect(b.me.speed).toBeLessThan(0);
  });
  it('바리케이드는 두 발에 무너지고 단계마다 부서진다', () => {
    const b = quiet();
    const [r] = b.barricades;
    expect(damageStage(r!.hp)).toBe(0);
    shoot(b, r!.x, 0);
    expect([r!.hp, damageStage(r!.hp), b.hits]).toEqual([100, 2, 1]);
    const ev = of(shoot(b, r!.x, 0), 'barricade');
    expect(ev.at(-1)).toMatchObject({ broke: true, by: 'player' });
    expect([r!.destroyed, damageStage(r!.hp), b.barricadesDown]).toEqual([true, 3, 1]);
  });
  it('바짝 붙어 쏴도 포탄이 바리케이드를 지나치지 않는다', () => {
    const b = quiet();
    b.drive.forward = 1;
    roll(b, 7);
    const [r] = b.barricades;
    expect(r!.x - b.me.x).toBeLessThan(TANK.muzzle.len);
    b.fire();
    roll(b, 0.5);
    expect(r!.hp).toBe(BARRICADE.hp - TANK.direct);
  });
  it('파손 단계는 0에서 3까지다', () => {
    expect([200, 199, 101, 100, 1, 0].map((hp) => damageStage(hp))).toEqual([0, 1, 1, 2, 2, 3]);
  });
  it('폭발 피해는 중심에서 멀수록 줄어 반경 밖에서 0이다', () => {
    expect(splashAt(0)).toBe(TANK.splash.dmg);
    expect(splashAt(2)).toBeGreaterThan(splashAt(4));
    expect(splashAt(TANK.splash.r)).toBe(0);
  });
  it('직격은 100, 옆에 떨어지면 그보다 적게 깎는다', () => {
    const b = quiet();
    const x = START.x + 20;
    const e = Object.assign(foe(b, 'T1'), { x, z: 0, y: groundY(x, 0) });
    b.snap({ x, y: e.y + 1.2, z: 0 });
    b.fire();
    expect(of(roll(b, 3), 'enemy')[0]).toMatchObject({ direct: true, by: 'player' });
    expect(e.hp).toBe(FOE.light.hp - TANK.direct);
    // 차체 바로 옆의 땅을 때린다
    b.me.turretYaw = yawTo(20, 3.4);
    b.me.pitch = -0.1;
    b.fire();
    const [side] = of(roll(b, 1), 'enemy');
    expect(side).toMatchObject({ direct: false });
    expect(e.hp).toBeGreaterThan(FOE.light.hp - TANK.direct - TANK.splash.dmg);
  });
  it('포탄이 떨어진 땅에 구덩이가 남는다', () => {
    const b = quiet();
    b.barricades.forEach((r) => (r.destroyed = true));
    shoot(b, -20, 6);
    expect(b.scars).toHaveLength(1);
    expect(b.scars[0]!.sand).toBe(true);
  });
  it('포탄이 떨어지면 한 발씩 옮겨 온다', () => {
    const b = quiet();
    b.shells = 0;
    expect(b.fire()).toBe(false);
    expect(of(b.events, 'dry')).toHaveLength(1);
    roll(b, TANK.scrape + 0.1);
    expect(b.shells).toBe(1);
    expect(b.fire()).toBe(true);
  });
  it('바리케이드를 부수면 포탄과 장갑을 채워 준다', () => {
    const b = quiet();
    b.shells = 10;
    b.damage(50);
    b.destroyBarricade(1);
    expect([b.shells, b.me.hp]).toEqual([10 + TANK.resupply, 50 + TANK.repair]);
    b.destroyBarricade(3);
    expect(b.shells).toBeLessThanOrEqual(TANK.shells);
  });
  it('조준선 가까이의 표적은 사통 장치가 문다', () => {
    const b = quiet();
    const e = Object.assign(foe(b, 'T1'), { x: START.x + 24, z: 3, y: groundY(START.x + 24, 3) });
    b.snap({ x: e.x, y: e.y + 1.2, z: e.z });
    expect(b.aim.lock).toBe(e);
    b.aimAt(b.yaw + 0.5, b.look);
    b.step(1 / 60);
    expect(b.aim.lock).toBeNull();
  });
});

describe('기관총', () => {
  it('켜 있는 동안만 쏘고 포탄은 쓰지 않는다', () => {
    const b = quiet();
    b.mg = true;
    const ev = of(roll(b, 1), 'mg');
    expect(ev.length).toBeGreaterThanOrEqual(10);
    expect(ev.length).toBeLessThanOrEqual(13);
    b.mg = false;
    expect(of(roll(b, 1), 'mg')).toHaveLength(0);
    expect(b.shells).toBe(TANK.shells);
  });
  it('보병을 쓰러뜨린다', () => {
    const b = new TankBattle(3, front);
    b.mates.length = 0;
    for (const e of b.enemies) e.wakeX = 999;
    const f = b.feet.find((q) => q.team === 'enemy')!;
    b.feet.length = 0;
    b.feet.push(Object.assign(f, { x: START.x + 18, z: 2, y: groundY(START.x + 18, 2) }));
    b.snap({ x: f.x, y: f.y + 0.9, z: f.z });
    b.mg = true;
    roll(b, 2);
    expect([f.alive, b.footKills]).toEqual([false, 1]);
  });
});

describe('적 차량과 대전차 진지', () => {
  it('종류마다 내구가 달라 경전차는 두 발, 장갑차와 진지는 한 발이다', () => {
    const need = (k: keyof typeof FOE): number => Math.ceil(FOE[k].hp / TANK.direct);
    expect([need('light'), need('car'), need('gun')]).toEqual([2, 1, 1]);
  });
  it('가까이 오기 전에는 자고, 넘어서면 깨어나 알린다', () => {
    const b = new TankBattle(1, front);
    b.mates.length = b.feet.length = 0;
    expect(b.enemies.every((e) => !e.awake)).toBe(true);
    at(b, ENEMIES[0]!.wakeX + 1);
    expect(of(roll(b, 0.1), 'contact').map((e) => e.enemy.id)).toContain('G1');
  });
  it('쏘기 전에 1.8초 동안 겨누며 경고한다', () => {
    const b = new TankBattle(2, front);
    b.mates.length = b.feet.length = 0;
    for (const e of b.enemies) if (e.id !== 'G1') e.wakeX = 999;
    b.destroyBarricade(2);
    b.events.length = 0;
    at(b, 12);
    let warned = -1;
    let fired = -1;
    for (let i = 0; i < 60 * 12 && fired < 0; i++) {
      b.step(1 / 60);
      for (const e of b.events.splice(0)) {
        if (e.t === 'warn' && warned < 0) {
          warned = b.time;
          expect(b.warn?.id).toBe('G1');
        }
        if (e.t === 'fire' && e.by === 'enemy') fired = b.time;
      }
    }
    expect(warned).toBeGreaterThan(0);
    expect(fired - warned).toBeCloseTo(AIM_SEC, 1);
  });
  it('첫 발은 더 크게 빗나가고, 멀고 빠를수록 흩어진다', () => {
    expect(TankBattle.spread(60, 0, 0)).toBeGreaterThan(TankBattle.spread(60, 0, 1));
    expect(TankBattle.spread(120, 0, 1)).toBeGreaterThan(TankBattle.spread(40, 0, 1));
    expect(TankBattle.spread(60, 9, 1)).toBeGreaterThan(TankBattle.spread(60, 0, 1));
  });
  it('부수면 처치와 점수가 오르고 다시 살아나지 않는다', () => {
    const b = quiet();
    expect(b.destroyEnemy(1)).toBe(1);
    const dead = b.enemies.find((e) => !e.alive)!;
    expect([b.enemiesDown, b.kills]).toEqual([1, 1]);
    expect(b.bonus).toBe(FOE[dead.kind].score);
    roll(b, 5);
    expect(dead.alive).toBe(false);
  });
});

describe('아군 전차와 분대', () => {
  it('전차 2대와 분대원 6명이 함께 전진한다', () => {
    const b = new TankBattle(4, front);
    expect(b.mates).toHaveLength(2);
    expect(b.feet.filter((f) => f.team === 'ally')).toHaveLength(6);
    b.destroyBarricade(2);
    b.destroyEnemy(9);
    b.drive.forward = 1;
    roll(b, 8);
    for (const m of b.mates) expect(m.x).toBeGreaterThan(START.x + 20);
    for (const f of b.feet.filter((q) => q.team === 'ally')) expect(f.x).toBeGreaterThan(START.x + 8);
  });
  it('막힌 바리케이드 앞에서는 멈춰 기다린다', () => {
    const b = new TankBattle(4, front);
    at(b, -10, 30);
    roll(b, 15);
    for (const m of b.mates) expect(m.x).toBeLessThan(BARRICADES[0]!.x - 8);
  });
  it('스스로 쏘아 적을 맞힌다', () => {
    const b = new TankBattle(7, front);
    b.destroyBarricade(2);
    at(b, 20);
    b.me.hp = 1e6;
    for (const [i, m] of b.mates.entries()) Object.assign(m, { x: 12 - i * 3, z: laneZ(12, m.side), y: groundY(12, laneZ(12, m.side)) });
    const ev = roll(b, 40);
    expect(of(ev, 'fire').filter((e) => e.by === 'mate').length).toBeGreaterThan(3);
    expect(of(ev, 'enemy').some((e) => e.by === 'mate')).toBe(true);
  });
  it('쓰러진 분대원은 잠시 뒤 다시 붙는다', () => {
    const b = new TankBattle(1, front);
    const [f] = b.feet;
    Object.assign(f!, { alive: false, diedAt: 0 });
    roll(b, 6);
    expect(f!.alive).toBe(false);
    roll(b, 1.5);
    expect(f!.alive).toBe(true);
  });
});

describe('전차 내구도와 실패', () => {
  it('맞은 만큼 깎이고 35 아래로 내려갈 때 한 번 알린다', () => {
    const b = quiet();
    b.damage(12);
    expect(b.me.hp).toBe(88);
    b.damage(60);
    b.damage(5);
    expect(of(b.events, 'low')).toHaveLength(1);
    expect(of(b.events, 'hurt')).toHaveLength(3);
  });
  it('0이 되면 실패하고, 그 뒤로는 쏘지도 움직이지도 못한다', () => {
    const b = quiet();
    b.damage(150);
    expect([b.me.hp, b.me.alive, b.over]).toEqual([0, false, true]);
    expect(of(b.events, 'fail')).toHaveLength(1);
    expect(b.fire()).toBe(false);
    const { x } = b.me;
    b.drive.forward = 1;
    roll(b, 1);
    expect(b.me.x).toBe(x);
    b.damage(10);
    expect(of(b.events, 'fail')).toHaveLength(0);
  });
  it('이상한 피해는 무시한다', () => {
    const b = quiet();
    b.damage(0);
    b.damage(-20);
    expect(b.me.hp).toBe(TANK.hp);
  });
});

describe('전선 관문', () => {
  it('바리케이드와 적을 모두 부숴야 열린다', () => {
    const b = at(quiet(), GATE.x, GATE.z);
    b.destroyBarricade(4);
    roll(b, 1);
    expect([b.gateOpen, b.gate.progress]).toEqual([false, 0]);
    b.destroyEnemy(8);
    expect(b.gateOpen).toBe(false);
    b.events.length = 0;
    b.destroyEnemy(1);
    expect(b.gateOpen).toBe(true);
    expect(of(b.events, 'open')).toHaveLength(1);
  });
  it('안에서 7초를 버티면 확보한다', () => {
    const b = at(quiet(), GATE.x, GATE.z);
    b.destroyBarricade(4);
    b.destroyEnemy(9);
    roll(b, GATE_SEC - 0.5);
    expect(b.gate.secured).toBe(false);
    expect(b.gate.progress).toBeGreaterThan(0.85);
    const ev = roll(b, 0.7);
    expect(of(ev, 'done')).toHaveLength(1);
    expect([b.gate.secured, b.over, b.goal.kind]).toEqual([true, true, 'done']);
  });
  it('밖으로 나가면 천천히 줄어든다', () => {
    const b = at(quiet(), GATE.x, GATE.z);
    b.destroyBarricade(4);
    b.destroyEnemy(9);
    roll(b, 3);
    const p = b.gate.progress;
    at(b, GATE.x - GATE.r - 10);
    roll(b, 2);
    expect(b.gate.progress).toBeCloseTo(p - 0.1, 1);
    expect(b.gate.inside).toBe(false);
  });
  it('확보한 뒤에는 맞지 않는다', () => {
    const b = quiet();
    b.complete();
    b.damage(500);
    expect(b.me.alive).toBe(true);
  });
});

describe('다음 목표와 기록', () => {
  it('앞에서부터: 바리케이드, 그 너머의 적, 마지막에 관문', () => {
    const b = quiet();
    expect(b.goal).toMatchObject({ kind: 'barricade', x: BARRICADES[0]!.x });
    b.destroyBarricade(2);
    expect(b.goal).toMatchObject({ kind: 'enemy', x: 36 });
    b.destroyBarricade(2);
    b.destroyEnemy(9);
    expect(b.goal).toMatchObject({ kind: 'gate', x: GATE.x });
  });
  it('점수는 부순 만큼 오르고, 확보하면 내구도·명중률·시간을 더한다', () => {
    const b = quiet();
    expect(b.score).toBe(0);
    b.destroyBarricade(1);
    expect(b.score).toBe(BARRICADE.score);
    const mid = b.score;
    b.complete();
    expect(b.score).toBeGreaterThan(mid + 500 + 300);
    const hurt = quiet();
    // 바리케이드를 부수면 수리되니 다 부순 뒤에 맞는다
    hurt.destroyBarricade(4);
    hurt.damage(60);
    hurt.complete();
    expect(hurt.score).toBeLessThan(b.score);
  });
  it('기록 한 장에 목표와 결과가 모두 담긴다', () => {
    const b = quiet();
    shoot(b, BARRICADES[0]!.x, 0);
    b.complete();
    expect(b.record).toMatchObject({ barricades: 4, barricadeAll: 4, enemies: 9, enemyAll: 9, gate: 1, shots: 1, hits: 1, hp: 100 });
    expect(b.accuracy).toBe(100);
  });
  it('같은 씨앗은 같은 전투가 된다', () => {
    const run = (seed: number): unknown => {
      const b = new TankBattle(seed, front);
      b.destroyBarricade(2);
      b.drive.forward = 1;
      roll(b, 14);
      return [b.me.hp, b.enemies.map((e) => [e.x, e.hp]), b.mates.map((m) => [m.x, m.hp])];
    };
    expect(run(5)).toEqual(run(5));
  });
});

describe('한 판의 길이', () => {
  /** 보이는 적과 앞을 막은 것을 쏘며 길을 따라간다. skill은 조준의 흔들림(라디안). */
  const play = (seed: number, skill: number): TankBattle => {
    const b = new TankBattle(seed, front);
    while (!b.over && b.time < 400) {
      const { me } = b;
      const foes = b.enemies.filter((e) => e.alive && e.awake && Math.hypot(e.x - me.x, e.z - me.z) < 130 && b.sees({ x: me.x, y: me.y + 2.4, z: me.z }, { x: e.x, y: e.y + 1.5, z: e.z })).sort((p, q) => Math.hypot(p.x - me.x, p.z - me.z) - Math.hypot(q.x - me.x, q.z - me.z));
      const wall = b.barricades.find((w) => !w.destroyed);
      const t = foes[0] ?? (wall && wall.x - me.x < 70 ? wall : null);
      if (t) {
        const { eye } = b;
        const jit = skill * Math.sin(b.time * 1.7 + seed);
        b.aimAt(yawTo(t.x - eye.x, t.z - eye.z) + jit, Math.atan2(t.y + 1.2 - eye.y, Math.hypot(t.x - eye.x, t.z - eye.z)) + jit * 0.5);
        if (b.ready && Math.abs(wrapAngle(yawTo(b.aim.x - me.x, b.aim.z - me.z) - me.turretYaw)) < 0.02) b.fire();
      }
      const x = Math.min(GATE.x, me.x + 10);
      const off = wrapAngle(yawTo(x - me.x, roadZ(x) - me.z) - me.heading);
      b.drive = { turn: Math.max(-1, Math.min(1, -off * 3)), forward: (wall && wall.x - me.x < 16) || me.x > GATE.x - 4 || (b.goal.kind === 'enemy' && foes.length && b.goal.x - me.x < 40) ? 0 : Math.abs(off) > 0.8 ? 0.2 : 0.8 };
      b.mg = !!t;
      b.step(1 / 30);
      b.events.length = 0;
    }
    return b;
  };
  it('서툴게 겨눠도 관문까지 닿고 1분에서 3분 사이에 끝난다', () => {
    for (const seed of [1, 2, 3]) {
      const b = play(seed, 0.04);
      expect(b.gate.secured, `seed ${seed}`).toBe(true);
      expect(b.time).toBeGreaterThan(55);
      expect(b.time).toBeLessThan(200);
    }
  });
});
