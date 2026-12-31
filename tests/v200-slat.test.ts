import { describe, expect, it } from 'vitest';
import { AntitankMission, ARMOR_TOTAL, armorZone, buildCrossroads, forwardOf, localOf, makeVehicle, spotAt, VEHICLES, WAVES, type AtkEvent, type Vehicle } from '../src/core/antitank';
import { DRONE } from '../src/core/atdrone';
import { ESCALATION, HEAVY } from '../src/core/atescale';
import {
  beatAt, ENGINE, ENGINE_TEXT, engineOf, FAIL_TEXT, FINALE, inShade, isSlatPart, isSlatState, noticeOf, onEngine, PART_TEXT, partOf, SEGMENTS, SLAT, SLAT_PARTS, SLAT_STAGES, SLAT_STATES, SLAT_TEXT, SLAT_WAVES, SlatArmor, slatLook,
  SlatMission, slatStageOf, slatState, Stealth, STEALTH, type SlatEvent, type SlatPart, type Watcher,
} from '../src/core/atslat';
import { DroneGuard } from '../src/core/counterdrone';
import { HUMAN } from '../src/core/droneevade';
import { mulberry32, yawTo } from '../src/core/math';
import { idleInput, makeNav, Sim, type PlayerInput } from '../src/core/sim';

const map = buildCrossroads();
const nav = makeNav(map);
const DT = 1 / 60;
interface Battle {
  m: SlatMission;
  s: Sim;
  news: SlatEvent[];
  events: AtkEvent[];
  go(sec: number, input?: Partial<PlayerInput>, each?: () => void): void;
}
const battle = (seed = 5): Battle => {
  const m = new SlatMission();
  const s = new Sim(map, nav, seed, false, undefined, 0, m);
  const [news, events]: [SlatEvent[], AtkEvent[]] = [[], []];
  m.setup(s);
  m.guard = new DroneGuard(mulberry32(seed), HUMAN);
  const drain = (): void => {
    news.push(...m.news.splice(0));
    events.push(...m.events.splice(0));
    s.events.length = 0;
  };
  const go: Battle['go'] = (sec, input = {}, each = () => {}) => {
    for (let t = 0; t < sec - 1e-6; t += DT) {
      each();
      s.step(DT, { ...idleInput(), yaw: s.player.yaw, pitch: s.player.pitch, ...input });
      drain();
    }
  };
  return { m, s, news, events, go };
};
/** 파도 n을 연 싸움. 전차 하나를 세워 둔다. */
const facing = (n: number, seed = 5): Battle & { v: Vehicle } => {
  const b = battle(seed);
  b.m.force(n);
  const v = makeVehicle(40, 'tank', 'north');
  Object.assign(v, { x: 0, z: 20, heading: 0 });
  (b.m as unknown as { plate(v: Vehicle): void }).plate(v);
  b.m.vehicles.push(v);
  return { ...b, v };
};
const finale = (seed = 5): Battle => {
  const b = battle(seed);
  b.m.skip(b.s);
  b.go(0.1);
  return b;
};
/** 대열이 제자리에 눌러앉을 때까지 몸을 숨기고 기다린다 */
const settled = (seed = 5): Battle => {
  const b = finale(seed);
  const at = { x: b.s.player.x, z: b.s.player.z };
  b.go(26, {}, () => {
    Object.assign(b.s.player, { ...at, hp: 100 });
    Object.assign(b.m.stealth, { level: 0, spotted: false });
  });
  return b;
};
const behind = (b: Battle, v: Vehicle, far = 1.4): void => {
  const [e, f] = [engineOf(v), forwardOf(v.heading)];
  Object.assign(b.s.player, { x: e.x - f.x * far, z: e.z - f.z * far, y: 0, vx: 0, vy: 0, vz: 0, hp: 100 });
};

describe('슬랫아머', () => {
  it('네 면이고 이름이 있다', () => {
    expect(SLAT_PARTS.map((p) => PART_TEXT[p])).toEqual(['상단', '좌측', '우측', '후면']);
    expect(SLAT_STATES.map((s) => SLAT_TEXT[s])).toEqual(['온전', '균열', '이탈', '노출']);
    expect([isSlatPart('top'), isSlatPart('front'), isSlatState('torn'), isSlatState('gone')]).toEqual([true, false, true, false]);
  });
  it('살창이 남아 있으면 어느 단계든 피해를 정확히 반으로 줄인다', () => {
    const a = new SlatArmor();
    expect(SLAT.cut).toBe(0.5);
    for (const s of ['intact', 'crack', 'torn'] as const) {
      a.set('rear', s);
      expect(a.cut('rear'), s).toBe(0.5);
    }
  });
  it('노출된 면은 온전한 피해를 받는다', () => {
    const a = new SlatArmor();
    a.set('left', 'bare');
    expect([a.cut('left'), a.cut('right'), a.cut('top')]).toEqual([1, 0.5, 0.5]);
  });
  it.each([[100, 'intact'], [76, 'intact'], [75, 'crack'], [41, 'crack'], [40, 'torn'], [1, 'torn'], [0, 'bare'], [-5, 'bare']] as const)('내구 %d은 %s 단계다', (hp, s) => expect(slatState(hp)).toBe(s));
  it('깎이면 단계를 하나도 건너뛰지 않고 노출까지 간다', () => {
    const a = new SlatArmor();
    const seen = [a.state('top')];
    for (let i = 0; i < 100; i++) {
      const s = a.wear('top', 1);
      if (s) seen.push(s);
    }
    expect(seen).toEqual(['intact', 'crack', 'torn', 'bare']);
  });
  it('단계가 바뀔 때만 새 단계를 돌려주고 내구는 0 밑으로 가지 않는다', () => {
    const a = new SlatArmor();
    expect(a.wear('top', 5)).toBeNull();
    expect(a.wear('top', 30)).toBe('crack');
    expect(a.wear('top', 900)).toBe('bare');
    expect(a.wear('top', 1)).toBeNull();
    expect(a.hp.top).toBe(0);
  });
  it('면마다 따로 닳는다', () => {
    const a = new SlatArmor();
    a.wear('left', 60);
    expect(SLAT_PARTS.map((p) => a.state(p))).toEqual(['intact', 'torn', 'intact', 'intact']);
  });
  it('같은 면을 드론 두 번이면 뜯어내고, 로켓과 불도 닳게 한다', () => {
    const a = new SlatArmor();
    a.wear('top', SLAT.wear.drone);
    expect(a.state('top')).toBe('torn');
    a.wear('top', SLAT.wear.drone);
    expect(a.state('top')).toBe('bare');
    expect(SLAT.wear.rocket).toBeGreaterThan(SLAT.wear.fire);
    expect(SLAT.wear.fire).toBeGreaterThan(0);
  });
});

describe('파손의 모습', () => {
  it('균열은 휘기만 하고, 이탈은 한 쪽이 떨어지고, 노출은 모두 없다', () => {
    const gone = SLAT_STATES.map((s) => slatLook(s).filter((q) => !q).length);
    expect(gone).toEqual([0, 0, 1, SEGMENTS]);
    for (const s of SLAT_STATES) expect(slatLook(s)).toHaveLength(SEGMENTS);
  });
  it('갈수록 더 크게 기울고 처진다', () => {
    const bend = (s: 'intact' | 'crack' | 'torn'): number => Math.max(...slatLook(s).map((q) => (q ? Math.abs(q.tilt) + q.sag : 0)));
    expect(bend('intact')).toBe(0);
    expect(bend('crack')).toBeGreaterThan(0.2);
    expect(bend('torn')).toBeGreaterThan(bend('crack') * 2);
  });
});

describe('맞은 자리', () => {
  const tank = (heading = 0): Vehicle => Object.assign(makeVehicle(1, 'tank', 'north'), { x: 10, z: -5, heading });
  it('차에서 본 자리는 어느 쪽을 보고 있어도 같다', () => {
    for (let h = 0; h < 6.2; h += 0.7) {
      const v = tank(h);
      const f = forwardOf(h);
      const back = localOf(v, { x: v.x - f.x * 3, z: v.z - f.z * 3 });
      expect(back.x).toBeCloseTo(0);
      expect(back.z).toBeCloseTo(3);
    }
  });
  it('위에 맞으면 상단, 앞뒤와 옆은 가까운 면이다', () => {
    const v = tank();
    const { w, l, h } = VEHICLES.tank;
    expect(spotAt(v, { x: 10, y: h, z: -5 })).toBe('top');
    expect(spotAt(v, { x: 10 + w, y: 1, z: -5 })).toBe('side');
    expect(spotAt(v, { x: 10, y: 1, z: -5 + l })).toBe('rear');
    expect(spotAt(v, { x: 10, y: 1, z: -5 - l })).toBe('front');
  });
  it('좌우를 가리고 정면에는 살창이 없다', () => {
    const v = tank();
    expect(partOf(v, 'side', { x: 12, z: -5 })).toBe('right');
    expect(partOf(v, 'side', { x: 8, z: -5 })).toBe('left');
    expect(partOf(v, 'front', { x: 10, z: -8 })).toBeNull();
    expect([partOf(v, 'top', v), partOf(v, 'rear', v)]).toEqual(['top', 'rear']);
  });
  it('엔진룸은 차체의 뒤쪽 위나 뒷면이다', () => {
    const v = tank(1.1);
    const e = engineOf(v);
    expect(onEngine(v, e)).toBe(true);
    const f = forwardOf(v.heading);
    expect(onEngine(v, { x: v.x + f.x * 2, y: 2, z: v.z + f.z * 2 })).toBe(false);
    expect(armorZone({ x: v.x - e.x + f.x * 0.01, z: v.z - e.z + f.z * 0.01 }, f)).toBe('rear');
  });
});

describe('단계와 대열', () => {
  it('네 국면이고 어느 문구에도 재밍이 없다', () => {
    expect(SLAT_STAGES.map((s) => s.label)).toEqual(['1단계 · 드론', '2단계 · 슬랫아머', '3단계 · 중장갑', '최종 · 소이탄 은밀 접근']);
    for (const s of SLAT_STAGES) expect(`${s.label}${s.tactic}${s.alert}`).not.toMatch(/재밍|전파|교란/);
    expect([slatStageOf(0).no, slatStageOf(99).no, slatStageOf(2.7).no]).toEqual([1, 4, 2]);
  });
  it('네 파도이고 마지막 파도에 전차 둘이 온다', () => {
    expect(SLAT_WAVES).toHaveLength(4);
    expect(SLAT_WAVES[3]!.map(([k]) => k)).toEqual(['tank', 'tank']);
    expect(new SlatMission().total).toBe(SLAT_WAVES.flat().length);
  });
  it('기존 임무의 대열과 단계는 그대로다', () => {
    const m = new AntitankMission();
    expect([m.waves, m.total]).toEqual([WAVES, ARMOR_TOTAL]);
    expect(ESCALATION).toHaveLength(3);
  });
  it.each([1, 2, 3])('%d단계에서도 드론의 전파는 깨끗하다', (n) => {
    const { m } = battle();
    m.force(n);
    expect(m.drone.jam).toBe(0);
    expect(m.act).toBe(n);
  });
  it('2단계부터 전차에 살창이 붙고, 장갑차에는 붙지 않는다', () => {
    expect(facing(1).m.slat(facing(1).v)).toBeNull();
    const b = facing(2);
    expect(b.m.slat(b.v)).toBeInstanceOf(SlatArmor);
    const car = makeVehicle(41, 'car', 'north');
    (b.m as unknown as { plate(v: Vehicle): void }).plate(car);
    expect(b.m.slat(car)).toBeNull();
  });
  it('3단계 전차는 살창 뒤에 반응장갑을 겹친다', () => {
    const { m, v } = facing(3);
    expect([v.heavy, v.era]).toEqual([true, 1]);
    expect(m.slat(v)).not.toBeNull();
  });
});

describe('피해 반감과 노출', () => {
  const pound = (part: SlatPart, by: 'drone' | 'rocket', bare: boolean): number => {
    const { m, s, v } = facing(2);
    if (bare) m.slat(v)!.set(part, 'bare');
    v.hp = 9999;
    return m.pound(s, v, part, by)!.damage;
  };
  it.each(SLAT_PARTS)('%s: 드론의 피해가 살창에 걸리면 반, 노출되면 온전하다', (part) => {
    expect(pound(part, 'drone', true)).toBe(DRONE.damage);
    expect(pound(part, 'drone', false)).toBe(Math.round(DRONE.damage / 2));
  });
  it.each(['left', 'rear'] as const)('%s: 로켓도 마찬가지다', (part) => {
    const [held, bare] = [pound(part, 'rocket', false), pound(part, 'rocket', true)];
    expect(held / bare).toBeCloseTo(0.5, 1);
  });
  it('걸리면 반감을 알리고, 뜯기면 노출을 알린다', () => {
    const { m, s, v } = facing(2);
    v.hp = 9999;
    for (let i = 0; i < 2; i++) m.pound(s, v, 'top', 'drone');
    const seen = m.news.flatMap((e) => (e.t === 'dull' ? ['dull'] : e.t === 'slat' ? [e.state] : []));
    expect(seen).toEqual(['dull', 'torn', 'dull', 'bare']);
    m.news.length = 0;
    expect(m.pound(s, v, 'top', 'drone')!.damage).toBe(DRONE.damage);
    expect(m.news).toEqual([]);
  });
  it('다른 면을 때리면 그 면은 아직 반감이다', () => {
    const { m, s, v } = facing(2);
    v.hp = 9999;
    for (let i = 0; i < 2; i++) m.pound(s, v, 'left', 'drone');
    expect(m.pound(s, v, 'left', 'drone')!.damage).toBe(DRONE.damage);
    expect(m.pound(s, v, 'right', 'drone')!.damage).toBe(Math.round(DRONE.damage / 2));
  });
  it('중장갑은 살창과 반응장갑이 함께 깎는다', () => {
    const { m, s, v } = facing(3);
    v.hp = 9999;
    const first = m.pound(s, v, 'top', 'drone')!.damage;
    expect(first).toBe(Math.round(DRONE.damage * (1 - HEAVY.absorb) * 0.5));
  });
  it('불길 속에 있으면 온 면이 조금씩 약해진다', () => {
    const { m, s, v } = facing(2);
    s.fire.addZone({ x: v.x, y: 0, z: v.z });
    for (let i = 0; i < 120; i++) (m as unknown as { scald(s: Sim, v: Vehicle, dt: number): void }).scald(s, v, DT);
    for (const p of SLAT_PARTS) expect(m.slat(v)!.hp[p]).toBeLessThan(SLAT.hp);
    expect(v.hp).toBeLessThan(VEHICLES.tank.hp);
  });
  it('살창 없는 차에는 때릴 면이 없다', () => {
    const { m, s, v } = facing(1);
    expect(m.pound(s, v, 'top', 'drone')).toBeNull();
  });
});

describe('탄약 고갈과 최종전', () => {
  it('로켓·드론·지뢰가 모두 떨어지고 소이탄만 남는다', () => {
    const { m, s, news } = finale();
    expect(news.map((e) => e.t)).toContain('finale');
    expect([m.finale, m.act, m.wave]).toEqual([true, 4, 4]);
    expect([m.launcher.left, m.launcher.loaded, m.drone.count, m.mines.left]).toEqual([0, false, 0, 0]);
    expect([m.flasks, s.incendiaryCount, s.smokeCount, s.flashCount]).toEqual([FINALE.flasks, FINALE.flasks, FINALE.smoke, FINALE.flash]);
  });
  it('시간이 지나도 로켓이 보급되지 않고 드론도 뜨지 않는다', () => {
    const { m, s, go } = finale();
    go(8);
    expect(m.launcher.left).toBe(0);
    expect(m.launch(s)).toBeFalsy();
    expect(m.drone.active).toBe(false);
  });
  it('기지 곁에 있어도 소이탄은 늘지 않는다', () => {
    const { m, s, go } = finale();
    m.flasks = s.incendiaryCount = 2;
    s.incendiaryCount = 5;
    go(0.1);
    expect([m.flasks, s.incendiaryCount]).toEqual([2, 2]);
  });
  it('전차 둘이 교차로 둘레에 눌러앉고, 하나는 중장갑이다', () => {
    const { m } = settled();
    expect(m.alive.map((v) => v.kind)).toEqual(['tank', 'tank']);
    expect(m.alive.filter((v) => v.heavy)).toHaveLength(1);
    for (const v of m.alive) expect(v.speed).toBeLessThan(0.1);
  });
  it('은밀 접근은 앞 국면을 모두 넘긴 뒤에만 열린다', () => {
    const { m } = battle();
    for (const n of [1, 2, 3]) {
      m.force(n);
      expect(m.finale).toBe(false);
    }
  });
});

describe('시야와 발각', () => {
  const eye = (kind: Watcher['kind'] = 'tank'): Watcher => ({ x: 0, y: 2, z: 0, yaw: 0, kind });
  const walk = { crouch: false, speed: 2, shade: false };
  const at = (far: number, deg = 0) => ({ x: Math.sin((deg * Math.PI) / 180) * far, y: 1, z: -Math.cos((deg * Math.PI) / 180) * far });
  it('앞쪽 원뿔 안에서만 보인다', () => {
    expect(noticeOf(eye(), at(15), walk)).toBeGreaterThan(0);
    expect(noticeOf(eye(), at(15, STEALTH.tank.cone + 5), walk)).toBe(0);
    expect(noticeOf(eye(), at(15, 180), walk)).toBe(0);
  });
  it('가까울수록 또렷하고, 거리 밖에서는 보이지 않는다', () => {
    expect(noticeOf(eye(), at(6), walk)).toBeGreaterThan(noticeOf(eye(), at(25), walk));
    expect(noticeOf(eye(), at(STEALTH.tank.range + 1), walk)).toBe(0);
  });
  it('앉으면 보이는 거리가 0.6배로 준다', () => {
    const far = STEALTH.tank.range * 0.7;
    expect(noticeOf(eye(), at(far), walk)).toBeGreaterThan(0);
    expect(noticeOf(eye(), at(far), { ...walk, crouch: true })).toBe(0);
  });
  it('그늘과 연막도 거리를 줄이고, 뛰면 늘어난다', () => {
    const far = STEALTH.sentry.range * 0.9;
    expect(noticeOf(eye('sentry'), at(far), walk)).toBeGreaterThan(0);
    expect(noticeOf(eye('sentry'), at(far), { ...walk, shade: true })).toBe(0);
    expect(noticeOf(eye('sentry'), at(far), walk, 0.3)).toBe(0);
    expect(noticeOf(eye('sentry'), at(STEALTH.sentry.range * 1.2), { ...walk, speed: 7 })).toBeGreaterThan(0);
  });
  it('등 뒤라도 코앞에서 뛰면 소리로 안다', () => {
    expect(noticeOf(eye(), at(5, 180), { ...walk, speed: 7 })).toBe(0.5);
    expect(noticeOf(eye(), at(5, 180), { ...walk, speed: 3 })).toBe(0);
  });
  it('호위는 전차보다 넓게 보지만 멀리 보지 못한다', () => {
    expect(STEALTH.sentry.cone).toBeGreaterThan(STEALTH.tank.cone);
    expect(STEALTH.sentry.range).toBeLessThan(STEALTH.tank.range);
  });
  it('해가 있는 쪽이 막히면 그늘이다', () => {
    const wall = { x0: 2, y0: 0, z0: -8, x1: 9, y1: 12, z1: 0, mat: 'concrete' as const };
    expect(inShade({ x: 0, y: 1, z: 0 }, [wall])).toBe(true);
    expect(inShade({ x: 0, y: 1, z: 0 }, [])).toBe(false);
  });
  it('게이지는 차야 들키고, 가까울수록 빨리 찬다', () => {
    const until = (k: number): number => {
      const s = new Stealth();
      let t = 0;
      while (s.step(DT, k) !== 'spot') t += DT;
      return t;
    };
    expect(until(0.15)).toBeGreaterThan(1);
    expect(until(1)).toBeLessThan(until(0.15) / 2);
    expect(until(1)).toBeGreaterThan(0.3);
  });
  it('눈길을 벗어나면 게이지가 빈다', () => {
    const s = new Stealth();
    for (let i = 0; i < 30; i++) s.step(DT, 0.3);
    const { level } = s;
    for (let i = 0; i < 60; i++) s.step(DT, 0);
    expect(s.level).toBeCloseTo(Math.max(0, level - STEALTH.fall), 1);
  });
  it('들킨 뒤 얼마간 시야를 끊으면 놓치고, 의심은 남는다', () => {
    const s = new Stealth();
    s.alarm();
    let t = 0;
    while (s.step(DT, 0) !== 'lost') t += DT;
    expect(t).toBeCloseTo(STEALTH.lose, 1);
    expect([s.spotted, s.level, s.times]).toEqual([false, STEALTH.doubt, 1]);
  });
  it('계속 보이면 놓치지 않는다', () => {
    const s = new Stealth();
    s.alarm();
    for (let i = 0; i < 600; i++) expect(s.step(DT, 0.2)).toBeNull();
    expect(s.spotted).toBe(true);
  });
  it('호위는 차 곁을 오가며 뒤도 돌아본다', () => {
    const zs = Array.from({ length: 170 }, (_, i) => beatAt(0, i / 10));
    expect(Math.max(...zs.map((b) => b.z)) - Math.min(...zs.map((b) => b.z))).toBeGreaterThan(8);
    expect(new Set(zs.map((b) => b.back))).toEqual(new Set([true, false]));
    expect(new Set(zs.map((b) => b.x)).size).toBe(1);
  });
  it('서서 정면으로 걸어가면 들켜서 맞는다', () => {
    const b = settled();
    const v = b.m.alive[0]!;
    const f = forwardOf(v.heading);
    b.go(6, {}, () => Object.assign(b.s.player, { x: v.x + f.x * 14, z: v.z + f.z * 14, y: 0 }));
    expect(b.m.stealth.times).toBeGreaterThan(0);
    expect(b.news.some((e) => e.t === 'spot')).toBe(true);
    expect(b.news.some((e) => e.t === 'coax' || e.t === 'rifle')).toBe(true);
    expect(b.s.player.hp).toBeLessThan(100);
  });
  it('들켜도 바로 죽지 않는다: 두 숨은 버틴다', () => {
    for (const seed of [3, 5, 8]) {
      const b = settled(seed);
      const v = b.m.alive[0]!;
      const f = forwardOf(v.heading);
      b.m.stealth.alarm();
      b.go(2, {}, () => Object.assign(b.s.player, { x: v.x + f.x * 16, z: v.z + f.z * 16, y: 0 }));
      expect(b.s.player.alive, `${seed}`).toBe(true);
    }
  });
});

describe('엔진룸', () => {
  it('뒤에서만 손이 닿고, 옆이나 앞에서는 닿지 않는다', () => {
    const b = settled();
    const v = b.m.alive[0]!;
    behind(b, v);
    expect(b.m.reach(b.s)).toBe(v);
    behind(b, v, ENGINE.reach + 1.5);
    expect(b.m.reach(b.s)).toBeNull();
    const f = forwardOf(v.heading);
    Object.assign(b.s.player, { x: v.x + f.x * 5, z: v.z + f.z * 5 });
    expect(b.m.reach(b.s)).toBeNull();
  });
  it('누르고 있어야 붙고, 손을 떼면 처음부터다', () => {
    const b = settled();
    const v = b.m.alive[0]!;
    const hold = (sec: number, on: boolean): void => b.go(sec, {}, () => {
      behind(b, v);
      b.m.holding = on;
    });
    hold(ENGINE.hold * 0.7, true);
    expect(b.m.holdT).toBeGreaterThan(1);
    hold(0.05, false);
    expect([b.m.holdT, b.m.attached]).toEqual([0, 0]);
    hold(ENGINE.hold + 0.1, true);
    expect([b.m.attached, b.m.flasks]).toEqual([1, FINALE.flasks - 1]);
    expect(b.m.engine(v).state).toBe('fire');
  });
  it('화재 → 엔진 정지 → 유폭으로 격파된다', () => {
    const b = settled();
    const v = b.m.alive[0]!;
    expect(b.m.attach(b.s, v)).toBe(true);
    Object.assign(b.s.player, { x: -30, z: -30 });
    b.go(ENGINE.stop + 0.1, {}, () => (b.s.player.hp = 100));
    expect([b.m.engine(v).state, v.alive]).toEqual(['stop', true]);
    b.go(ENGINE.blast - ENGINE.stop, {}, () => (b.s.player.hp = 100));
    expect([b.m.engine(v).state, v.alive]).toEqual(['dead', false]);
    expect(b.news.flatMap((e) => (e.t === 'engine' ? [e.ev] : []))).toEqual(['attach', 'fire', 'stop', 'blast']);
    expect(Object.values(ENGINE_TEXT)).toEqual(['가동', '화재', '정지', '유폭']);
  });
  it('멎은 전차는 보지도 쏘지도 못한다', () => {
    const b = settled();
    const v = b.m.alive[0]!;
    const eyes = b.m.watchers().filter((w) => w.kind === 'tank').length;
    b.m.engine(v).state = 'stop';
    expect(b.m.watchers().filter((w) => w.kind === 'tank')).toHaveLength(eyes - 1);
  });
  it('곁에 서 있으면 유폭에 다친다', () => {
    const b = settled();
    const v = b.m.alive[0]!;
    b.m.attach(b.s, v);
    b.m.guard!.shooters.length = 0;
    b.go(ENGINE.blast + 0.2, {}, () => {
      if (v.alive) behind(b, v, 2);
    });
    expect(v.alive).toBe(false);
    expect(b.s.player.hp).toBeLessThan(80);
  });
  it('던진 소이탄은 살창이 남은 엔진룸에서 두 병, 노출된 엔진룸에서 한 병이면 된다', () => {
    const bottles = (bare: boolean): number => {
      const { m, v } = facing(4);
      if (bare) m.slat(v)!.set('top', 'bare');
      const e = engineOf(v);
      let n = 0;
      while (m.engine(v).state === 'ok' && n < 5) {
        n++;
        (m as unknown as { shield(v: Vehicle, spot: string, at: object, by: string): number }).shield(v, 'top', e, 'fire');
      }
      return n;
    };
    expect([bottles(false), bottles(true)]).toEqual([2, 1]);
  });
  it('엔진룸이 아닌 곳의 불은 거의 듣지 않는다', () => {
    const { m, v } = facing(4);
    const f = forwardOf(v.heading);
    const cut = (m as unknown as { shield(v: Vehicle, spot: string, at: object, by: string): number }).shield(v, 'front', { x: v.x + f.x * 3, y: 1, z: v.z + f.z * 3 }, 'fire');
    expect(cut).toBeLessThanOrEqual(FINALE.hull);
    expect(m.engine(v).heat).toBe(0);
  });
  it('소이탄이 없으면 붙일 수 없고, 이미 타는 엔진에도 붙이지 않는다', () => {
    const b = settled();
    const v = b.m.alive[0]!;
    b.m.attach(b.s, v);
    expect(b.m.attach(b.s, v)).toBe(false);
    b.m.flasks = 0;
    expect(b.m.attach(b.s, b.m.alive[1]!)).toBe(false);
  });
});

describe('성공과 실패', () => {
  it('두 대의 엔진룸을 태우면 작전이 끝난다', () => {
    const b = settled();
    for (const v of [...b.m.alive]) expect(b.m.attach(b.s, v)).toBe(true);
    Object.assign(b.s.player, { x: -30, z: -30 });
    b.go(ENGINE.blast + 0.3, {}, () => (b.s.player.hp = 100));
    expect([b.m.done, b.m.failed, b.m.why, b.m.left]).toEqual([true, false, '', 0]);
    expect(b.events.some((e) => e.t === 'done')).toBe(true);
  });
  it('소이탄을 모두 쓰고 남은 전차가 있으면 진다', () => {
    const b = settled();
    b.m.flasks = b.s.incendiaryCount = 0;
    b.go(FINALE.dry + 1, {}, () => (b.s.player.hp = 100));
    expect([b.m.failed, b.m.why]).toEqual([true, 'dry']);
    expect(b.news.at(-1)).toMatchObject({ t: 'out', why: 'dry' });
  });
  it('마지막 병의 불이 타는 동안은 기다려 준다', () => {
    const b = settled();
    b.m.attach(b.s, b.m.alive[0]!);
    b.m.flasks = b.s.incendiaryCount = 0;
    Object.assign(b.s.player, { x: -30, z: -30 });
    b.go(ENGINE.blast - 0.5, {}, () => (b.s.player.hp = 100));
    expect(b.m.failed).toBe(false);
  });
  it('시간이 다 되면 진다', () => {
    const b = settled();
    b.m.finaleT = FINALE.sec - 0.1;
    expect(b.m.timeLeft).toBeLessThan(0.2);
    b.go(0.3, {}, () => (b.s.player.hp = 100));
    expect([b.m.failed, b.m.why]).toEqual([true, 'late']);
  });
  it('은밀 접근 중에 쓰러지면 그 까닭으로 진다', () => {
    const b = settled();
    b.s.damage(b.s.player, 9999, b.s.soldiers.find((q) => q.team === 'enemy')!, false, 'pillbox', b.s.player);
    b.go(0.2);
    expect(b.m.why).toBe('down');
  });
  it('까닭마다 다음에 할 일을 알려 준다', () => {
    for (const w of ['down', 'dry', 'late'] as const) expect(FAIL_TEXT[w].length).toBeGreaterThan(20);
    expect(FAIL_TEXT.down).toContain('앉아서');
    expect(FAIL_TEXT.dry).toContain('부착');
    expect(FAIL_TEXT.late).toContain('시간');
  });
  it('같은 씨앗이면 대열이 같은 자리에 선다', () => {
    const at = (): number[] => settled(7).m.alive.map((v) => +v.x.toFixed(3));
    expect(at()).toEqual(at());
    expect(yawTo(0, -1)).toBeCloseTo(0);
  });
});
