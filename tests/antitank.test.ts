import { describe, expect, it } from 'vitest';
import {
  AntitankMission, ARMOR_TOTAL, armorZone, buildCrossroads, forwardOf, Launcher, launchRocket, makeVehicle, rayVehicle, ROCKET, rocketPitch, shotsToKill, stepRocket, VEHICLES, WAVES,
  ZONE_MULT, ZONE_TEXT, zoneDamage, type AtkEvent, type ArmorZone,
} from '../src/core/antitank';
import { stageScore12 } from '../src/core/campaign12';
import { CROSS, CROSS_AT, ROAD_HALF, roadAt, roadGap, roadLen, ROUTES } from '../src/core/crossmap';
import { yawTo } from '../src/core/math';
import { idleInput, makeNav, Sim, type PlayerInput } from '../src/core/sim';
import { blocked } from '../src/core/solids';

const map = buildCrossroads();
const nav = makeNav(map);
const DT = 1 / 30;
const battle = (seed = 5): { m: AntitankMission; s: Sim; go: (sec: number, input?: Partial<PlayerInput>) => AtkEvent[] } => {
  const m = new AntitankMission();
  const s = new Sim(map, nav, seed, false, undefined, 0, m);
  const go = (sec: number, input: Partial<PlayerInput> = {}): AtkEvent[] => {
    const out: AtkEvent[] = [];
    for (let t = 0; t < sec - 1e-6; t += DT) {
      s.step(DT, { ...idleInput(), yaw: s.player.yaw, pitch: s.player.pitch, ...input });
      out.push(...m.events.splice(0));
      s.events.length = 0;
    }
    return out;
  };
  m.setup(s);
  return { m, s, go };
};
const deg = (d: number): { x: number; z: number } => ({ x: Math.sin((d * Math.PI) / 180), z: -Math.cos((d * Math.PI) / 180) });
/** 날아온 방향이 정면에서 d도 벗어났을 때 */
const from = (d: number): ArmorZone => {
  const v = deg(d);
  return armorZone({ x: -v.x, z: -v.z }, deg(0));
};

describe('부위 판정', () => {
  it('정면 ±35° 안은 정면, 뒤쪽 45° 안은 후면, 나머지는 측면이다', () => {
    expect([0, 20, 34.9, -34.9].map(from)).toEqual(['front', 'front', 'front', 'front']);
    expect([35.1, 90, -90, 134.9].map(from)).toEqual(['side', 'side', 'side', 'side']);
    expect([135.1, 180, -160].map(from)).toEqual(['rear', 'rear', 'rear']);
  });
  it('차가 어느 쪽을 보든 상대 각도만 따진다', () => {
    for (let h = 0; h < 360; h += 30) {
      const f = deg(h);
      expect(armorZone({ x: -f.x, z: -f.z }, f)).toBe('front');
      expect(armorZone(f, f)).toBe('rear');
      expect(armorZone(deg(h + 90), f)).toBe('side');
    }
  });
  it('방향의 길이는 상관없고, 길이가 없으면 측면으로 친다', () => {
    expect(armorZone({ x: 0, z: 300 }, { x: 0, z: -0.1 })).toBe('front');
    expect(armorZone({ x: 0, z: 0 }, { x: 0, z: -1 })).toBe('side');
  });
  it('정면은 튕기고 측면은 그대로, 후면은 더 아프다', () => {
    expect(ZONE_MULT).toEqual({ front: 0.1, side: 1, rear: 1.6 });
    expect(zoneDamage('front')).toBeCloseTo(ROCKET.damage * 0.1);
    expect(zoneDamage('rear')).toBeGreaterThan(zoneDamage('side'));
    expect(ZONE_TEXT).toEqual({ front: '정면 · 도탄', side: '측면 명중 · 유효타', rear: '후면 명중 · 치명타' });
  });
  it('장갑차는 측면 1~2발, 전차는 측면 2~3발·후면 1~2발이다', () => {
    expect([1, 2]).toContain(shotsToKill('car', 'side'));
    expect([2, 3]).toContain(shotsToKill('tank', 'side'));
    expect([1, 2]).toContain(shotsToKill('tank', 'rear'));
    expect(shotsToKill('tank', 'front')).toBeGreaterThan(ROCKET.count * 3);
  });
});

describe('로켓', () => {
  it('초속 90~120m로 날고 조금씩 처진다', () => {
    expect(ROCKET.speed).toBeGreaterThanOrEqual(90);
    expect(ROCKET.speed).toBeLessThanOrEqual(120);
    const r = launchRocket({ x: 0, y: 2, z: 0 }, 0, 0);
    for (let i = 0; i < 100; i++) stepRocket(r, 0.01);
    expect(-r.z).toBeCloseTo(ROCKET.speed, 0);
    expect(r.y).toBeLessThan(0.1);
    expect(r.y).toBeGreaterThan(-0.2);
  });
  it('올림각을 맞추면 100m와 200m 너머의 표적에 닿는다', () => {
    for (const [d, up] of [[40, 0], [100, -0.6], [200, 1]] as const) {
      const r = launchRocket({ x: 0, y: 0, z: 0 }, -Math.PI / 2, rocketPitch(d, up));
      while (r.x < d) stepRocket(r, 0.002);
      expect(r.y).toBeCloseTo(up, 0);
    }
    expect(rocketPitch(200, 0)).toBeGreaterThan(rocketPitch(100, 0));
  });
  it('차체와 포탑을 맞히고, 옆으로 비켜 가면 빗나간다', () => {
    const v = { ...makeVehicle(0, 'tank', 'north'), x: 50, z: 0, heading: Math.PI / 2 };
    const east = { x: 1, y: 0, z: 0 };
    expect(rayVehicle({ x: 0, y: 1, z: 0 }, east, v, 99)).toBeCloseTo(50 - VEHICLES.tank.l, 1);
    expect(rayVehicle({ x: 0, y: 2, z: 0 }, east, v, 99)).not.toBeNull();
    expect(rayVehicle({ x: 0, y: 1, z: 2.2 }, east, v, 99)).toBeNull();
    expect(rayVehicle({ x: 0, y: 3, z: 0 }, east, v, 99)).toBeNull();
    // 옆을 보이면 더 넓게 맞는다
    expect(rayVehicle({ x: 0, y: 1, z: 2.2 }, east, { ...v, heading: 0 }, 99)).not.toBeNull();
  });
  it('엄폐물에 부딪히면 거기서 터지고, 하늘로 쏘면 사라진다', () => {
    const { m, s, go } = battle();
    Object.assign(s.player, { x: -31, z: -17, yaw: -Math.PI / 2, pitch: -0.25 });
    expect(m.fire(s)).toBe(true);
    const ev = go(0.5);
    expect(ev.some((e) => e.t === 'burst')).toBe(true);
    m.launcher.loaded = true;
    s.player.pitch = 1.2;
    m.fire(s);
    go(ROCKET.life + 0.2);
    expect(m.rockets).toHaveLength(0);
  });
});

describe('발사기', () => {
  const pass = (l: Launcher, sec: number): boolean => {
    let ready = false;
    for (let t = 0; t < sec; t += DT) ready = l.step(DT) || ready;
    return ready;
  };
  it('여섯 발을 싣고, 쏘면 재장전이 끝날 때까지 또 쏘지 못한다', () => {
    const l = new Launcher();
    expect(l.left).toBe(6);
    expect([l.fire(), l.fire()]).toEqual([true, false]);
    expect(l.left).toBe(5);
    expect(l.reload()).toBe(true);
    expect(l.reload()).toBe(false);
    expect(pass(l, ROCKET.reload - 0.2)).toBe(false);
    expect(l.fire()).toBe(false);
    expect(pass(l, 0.3)).toBe(true);
    expect(l.fire()).toBe(true);
  });
  it('재장전은 3.0~3.5초이고, 손대지 않아도 저절로 시작한다', () => {
    expect(ROCKET.reload).toBeGreaterThanOrEqual(3);
    expect(ROCKET.reload).toBeLessThanOrEqual(3.5);
    const l = new Launcher();
    l.fire();
    pass(l, ROCKET.auto + 0.1);
    expect(l.reloadT).toBeGreaterThan(0);
    expect(pass(l, ROCKET.reload)).toBe(true);
  });
  it('장전된 채로는 재장전하지 않고, 다 쓰면 보급이 와야 다시 장전한다', () => {
    const l = new Launcher();
    expect(l.reload()).toBe(false);
    for (let i = 0; i < 6; i++) {
      l.fire();
      l.finish();
    }
    expect([l.left, l.loaded, l.reload(), l.finish()]).toEqual([0, false, false, false]);
    l.refill(3);
    expect(l.reload()).toBe(true);
    l.refill(1);
    expect(l.left).toBe(3);
  });
});

describe('교차로와 대열', () => {
  it('도로는 약 300m를 달려와 교차로에서 남북으로 갈라진다', () => {
    expect(CROSS_AT).toBeGreaterThan(270);
    expect(CROSS_AT).toBeLessThan(330);
    const at = roadAt('north', CROSS_AT);
    expect(Math.hypot(at.x - CROSS.x, at.z - CROSS.z)).toBeLessThan(1.5);
    expect(roadAt('north', 9999).z).toBeLessThan(-40);
    expect(roadAt('south', 9999).z).toBeGreaterThan(40);
    expect(ROUTES.north[0]).toEqual(ROUTES.south[0]);
  });
  it('도로 위에는 부딪힐 것이 없다', () => {
    for (const b of ['north', 'south'] as const) {
      for (let s = CROSS_AT - 70; s < roadLen(b); s += 2) {
        const { x, z } = roadAt(b, s);
        expect(map.solids.some((q) => q.y0 < 2 && q.y1 < 39 && x > q.x0 - 1.6 && x < q.x1 + 1.6 && z > q.z0 - 1.6 && z < q.z1 + 1.6), `${x},${z}`).toBe(false);
      }
    }
    expect(roadGap(CROSS.x, CROSS.z)).toBeLessThan(ROAD_HALF);
  });
  it('갈림길에서는 방어선에 옆을 보이고, 끝에서는 뒤를 보인다', () => {
    const me = { x: -39, z: 0 };
    const zone = (b: 'north' | 'south', s: number): ArmorZone => {
      const at = roadAt(b, s);
      return armorZone({ x: at.x - me.x, z: at.z - me.z }, { x: at.dx, z: at.dz });
    };
    for (const b of ['north', 'south'] as const) {
      expect(zone(b, CROSS_AT - 10)).toBe('front');
      expect(zone(b, CROSS_AT + 30)).toBe('side');
      expect(zone(b, roadLen(b))).toBe('rear');
    }
  });
  it('세 파도에 장갑차 넷과 전차 둘, 모두 여섯 대다', () => {
    expect(WAVES).toHaveLength(3);
    expect(ARMOR_TOTAL).toBe(6);
    expect(WAVES.flat().filter(([k]) => k === 'tank')).toHaveLength(2);
    expect(WAVES[0]!.every(([k]) => k === 'car')).toBe(true);
  });
  it('장갑차는 빠르고 약하고, 전차는 느리고 튼튼하다', () => {
    expect(VEHICLES.car.speed).toBeGreaterThan(VEHICLES.tank.speed);
    expect(VEHICLES.car.hp).toBeLessThan(VEHICLES.tank.hp);
  });
  it('첫 파도가 도로를 따라 다가오고, 멈춰서 쏘고, 저마다 다른 길로 갈라진다', () => {
    const { m, s, go } = battle();
    s.player.hp = 1e6;
    expect(m.alive).toHaveLength(0);
    const ev = go(9);
    expect(ev.find((e) => e.t === 'wave')).toMatchObject({ no: 1, count: 2, tank: false });
    expect(m.alive).toHaveLength(2);
    expect(m.approach!.range).toBeLessThanOrEqual(300);
    let stopped = false;
    for (let i = 0; i < 30 * 45; i++) {
      s.player.hp = 1e6;
      ev.push(...go(DT));
      const v = m.vehicles[0]!;
      stopped ||= v.s > 50 && v.s < roadLen(v.branch) - 5 && v.speed < 0.1;
    }
    expect(stopped).toBe(true);
    expect(ev.some((e) => e.t === 'mg')).toBe(true);
    expect(Math.sign(m.vehicles[0]!.z)).toBe(-Math.sign(m.vehicles[1]!.z));
    expect(m.wave).toBe(1);
  });
  it('차는 도로를 벗어나지 않고 제 방향으로 달린다', () => {
    const { m, s, go } = battle();
    for (let i = 0; i < 30 * 40; i++) {
      s.player.hp = 1e6;
      go(DT);
      for (const v of m.alive) {
        expect(roadGap(v.x, v.z)).toBeLessThan(4);
        if (v.speed < 3) continue;
        const at = roadAt(v.branch, v.s);
        const f = forwardOf(v.heading);
        expect(f.x * at.dx + f.z * at.dz).toBeGreaterThan(0.6);
      }
    }
  });
});

describe('교전', () => {
  const shoot = (zone: ArmorZone): { e: Extract<AtkEvent, { t: 'hit' }>; m: AntitankMission } => {
    const { m, s, go } = battle();
    expect(m.aimZone(s, zone)).toBe(true);
    expect(m.sight(s)).toMatchObject({ zone, hit: true });
    expect(m.fire(s)).toBe(true);
    return { e: go(1.5).find((q) => q.t === 'hit') as never, m };
  };
  it('겨눈 부위에 맞고, 부위대로 피해가 들어간다', () => {
    expect(shoot('front').e).toMatchObject({ zone: 'front', damage: 10, killed: false });
    expect(shoot('side').e).toMatchObject({ zone: 'side', damage: 100, killed: true });
    const { e, m } = shoot('rear');
    expect(e.zone).toBe('rear');
    expect(m.record()).toMatchObject({ kills: 1, rear: 1, side: 0, fired: 1 });
  });
  it('도탄은 따로 세고 차는 멀쩡하다', () => {
    const { m } = shoot('front');
    expect(m.record()).toMatchObject({ kills: 0, bounced: 1 });
    expect(m.alive).toHaveLength(1);
  });
  it('격파된 차는 몸과 시선을 막는 잔해로 남는다', () => {
    const { m, s } = battle();
    m.aimZone(s, 'side');
    const v = m.nearest(s)!;
    const [a, b] = [{ x: v.x - 6, y: 1, z: v.z }, { x: v.x + 6, y: 1, z: v.z }];
    expect(blocked(a, b, s.solids)).toBe(false);
    m.kill(s);
    expect(v.alive).toBe(false);
    expect(blocked(a, b, s.solids)).toBe(true);
  });
  it('파도를 막으면 로켓과 연막이 차고 잠시 뒤 다음 파도가 온다', () => {
    const { m, s, go } = battle();
    m.launcher.left = 1;
    s.smokeCount = 0;
    m.kill(s, 2);
    const ev = go(0.1);
    expect(ev.find((e) => e.t === 'supply')).toMatchObject({ n: ROCKET.count });
    expect(s.smokeCount).toBeGreaterThan(0);
    expect(m.wave).toBe(1);
    expect(go(9).find((e) => e.t === 'wave')).toMatchObject({ no: 2, tank: true });
  });
  it('로켓이 바닥나면 예비가 온다', () => {
    const { m, s, go } = battle();
    s.player.pitch = 1;
    for (let i = 0; i < ROCKET.count; i++) {
      m.fire(s);
      m.launcher.finish();
    }
    expect(m.fire(s)).toBe(false);
    expect(m.events.some((e) => e.t === 'empty')).toBe(true);
    expect(m.events.at(-1)!.t).toBe('dry');
    go(ROCKET.spareSec + ROCKET.reload + ROCKET.auto + 0.5);
    expect(m.launcher).toMatchObject({ left: ROCKET.spare, loaded: true });
  });
  it('쏘면 화면이 들리고 곧 가라앉는다', () => {
    const { m, s, go } = battle();
    m.fire(s);
    expect(m.kick).toBe(ROCKET.kick);
    go(1);
    expect(m.kick).toBeLessThan(ROCKET.kick * 0.05);
  });
  it('연막이 사이에 끼면 차가 플레이어를 놓친다', () => {
    const seen = (smoke: boolean): boolean => {
      const { m, s, go } = battle();
      m.aimZone(s, 'side');
      const v = m.nearest(s)!;
      if (smoke) {
        s.smoke.add({ x: s.player.x + 6, y: 0, z: s.player.z + (v.z - s.player.z) * 0.15 });
        s.smoke.clouds[0]!.age = 3;
      }
      go(0.1);
      return v.sees;
    };
    expect(seen(false)).toBe(true);
    expect(seen(true)).toBe(false);
  });
  it('전차 포탄은 날아오는 동안 보이고, 가까이에서 터지면 다친다', () => {
    const { m, s, go } = battle();
    m.kill(s, 2);
    s.player.hp = 100;
    let ev: AtkEvent[] = [];
    let hurt = 0;
    for (let i = 0; i < 30 * 60 && hurt < 3; i++) {
      s.player.hp = 100;
      const now = go(DT);
      if (now.some((e) => e.t === 'splash') && s.player.hp < 100) hurt++;
      ev = ev.concat(now);
    }
    expect(ev.some((e) => e.t === 'cannon')).toBe(true);
    expect(ev.some((e) => e.t === 'splash')).toBe(true);
    expect(hurt).toBeGreaterThan(0);
  });
  it('총은 쏠 수 없지만 연막탄은 던질 수 있다', () => {
    const { s, go } = battle();
    const { mag } = s.player.loadout.slot;
    const { grenadeCount } = s;
    go(0.5, { fire: true, grenade: true });
    expect(s.player.loadout.slot.mag).toBe(mag);
    expect(s.grenadeCount).toBe(grenadeCount);
    go(DT, { smoke: true });
    expect(s.smoke.cans).toHaveLength(1);
  });
});

describe('승패와 점수', () => {
  it('체력이 다하면 진다', () => {
    const { m, s, go } = battle();
    go(2);
    s.damage(s.player, 1e6, s.player, false, 'grenade');
    go(0.2);
    expect(s.winner).toBe('enemy');
    expect(m.done).toBe(false);
  });
  it('여섯 대를 모두 부수면 숨을 고른 뒤 이긴다', () => {
    const { m, s, go } = battle();
    expect(m.kill(s, 99)).toBe(ARMOR_TOTAL);
    go(0.1);
    expect([m.done, m.left, m.killed]).toEqual([true, 0, 6]);
    expect(s.winner).toBeNull();
    go(4);
    expect(s.winner).toBe('ally');
    expect(m.fire(s)).toBe(false);
  });
  it('후면 격파와 남은 체력은 점수가 되고, 도탄과 늦은 시간은 깎인다', () => {
    const base = { kills: 6, total: 6, side: 4, rear: 2, bounced: 1, fired: 10, hp: 70, sec: 200 };
    const more = (o: Partial<typeof base>): number => stageScore12(10, { ...base, ...o }) - stageScore12(10, base);
    expect(more({ side: 2, rear: 4 })).toBeGreaterThan(0);
    expect(more({ hp: 90 })).toBeGreaterThan(0);
    expect(more({ bounced: 4 })).toBeLessThan(0);
    expect(more({ sec: 280 })).toBeLessThan(0);
  });
  it('갈림길에서 옆을 기다려 쏘는 사람 흉내로 끝까지 막을 수 있다', () => {
    let won = 0;
    for (let seed = 1; seed <= 6; seed++) {
      const { m, s } = battle(seed);
      hold(m, s);
      if (s.winner === 'ally') won++;
    }
    expect(won).toBeGreaterThanOrEqual(3);
  });
});

/** 참호에 서서, 옆이나 뒤가 보이는 차에 앞지름을 주고 쏜다 */
function hold(m: AntitankMission, s: Sim): void {
  const p = s.player;
  for (let t = 0; t < 240 && !s.winner; t += DT) {
    const i = { ...idleInput(), yaw: p.yaw, pitch: p.pitch };
    const eye = s.eye(p);
    const ready = m.launcher.loaded && p.hp > 45;
    const v = m.alive.filter((q) => Math.hypot(q.x - p.x, q.z - p.z) < 95 && !blocked(eye, { x: q.x, y: 1.2, z: q.z }, s.solids.filter((w) => w.y1 < 39)))
      .find((q) => armorZone({ x: q.x - p.x, z: q.z - p.z }, forwardOf(q.heading)) !== 'front');
    if (v) {
      const lead = Math.hypot(v.x - p.x, v.z - p.z) / ROCKET.speed;
      const f = forwardOf(v.heading);
      const [dx, dz] = [v.x + f.x * v.speed * lead - p.x, v.z + f.z * v.speed * lead - p.z];
      i.yaw = yawTo(dx, dz);
      i.pitch = rocketPitch(Math.hypot(dx, dz), 1.1 - eye.y);
    }
    // 다치면 둔덕 뒤로 몸을 낮춘다
    if (p.hp < 45) i.slide = true;
    s.step(DT, i);
    if (v && ready) m.fire(s);
    s.events.length = m.events.length = 0;
  }
}
