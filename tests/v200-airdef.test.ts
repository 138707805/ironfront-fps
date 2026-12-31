import { describe, expect, it } from 'vitest';
import { Building, CITY, City, gapOf, LOTS, STAGE_TEXT, ZONES, type CityEvent, type ThreatKind, type Zone } from '../src/core/aircity';
import { AIR, AIR_WAVES, AirDefense, EFFECT, FOES, gradeOf, isSystem, queueOf, SALVO, SYSTEM_TEXT, SYSTEMS, THREAT_TEXT, type AirEvent, type SystemId } from '../src/core/airdef';
import { AIR_CUES, AIR_OP, airStats, armOf, isAirOp, panelOf, SCOPE } from '../src/core/airdefop';
import { anglesTo, gap } from '../src/core/flight';
import { damp, mulberry32, wrapAngle } from '../src/core/math';
import { airDefOpList } from '../src/ui/airdefop';

const DT = 1 / 60;
const KINDS = ['hornet', 'cruise', 'ballistic', 'shell'] as const;
const at0 = { x: 0, y: 10, z: 0 };
const fresh = (seed = 1): AirDefense => new AirDefense(mulberry32(seed));
/** 파도 없이 규칙만 본다: 첫 파도가 열리기 전에 n초를 넘기지 않는다 */
const calm = (seed = 1, mode: SystemId = 'gun', auto = false): AirDefense => {
  const g = fresh(seed);
  if (mode !== 'gun') g.swap(mode);
  g.auto = auto;
  Object.assign(g, { nextT: 1e9 });
  return g;
};
const run = (g: AirDefense, sec: number, each: () => void = () => {}): AirEvent[] => {
  const log: AirEvent[] = [];
  for (let t = 0; t < sec; t += DT) {
    each();
    g.step(DT);
    log.push(...g.events.splice(0));
  }
  return log;
};
const has = <T extends AirEvent['t']>(log: readonly AirEvent[], t: T): Extract<AirEvent, { t: T }>[] => log.filter((e): e is Extract<AirEvent, { t: T }> => e.t === t);
/** 사람 손으로 한 종류를 쏜다: 겨눔은 부드럽게 따라가고, 맞을 만할 때만 당긴다 */
function shootDown(kind: ThreatKind, by: SystemId, seeds = 12): { kills: number; made: number } {
  const sum = { kills: 0, made: 0 };
  for (let s = 1; s <= seeds; s++) {
    const g = calm(s, by);
    sum.made += g.spawn(kind, s - 1).length;
    while (g.threats.length && g.time < 40) {
      const f = g.threats[0]!;
      const to = anglesTo(g.eye, by === 'missile' ? f : g.lead(f) ?? f);
      const k = damp(6, DT);
      g.point(g.want.yaw + wrapAngle(to.yaw - g.want.yaw) * k, g.want.pitch + (to.pitch - g.want.pitch) * k);
      if (by !== 'missile') g.trigger = !!g.lead(f);
      else if (g.missile.lock && g.missile.lock.k >= 1) g.launch();
      g.step(DT);
    }
    sum.kills += g.kills;
  }
  return sum;
}
/** 다섯 파도를 끝까지 치르는 사람. skill은 손떨림, think는 다음 표적을 고르는 데 걸리는 시간. */
function play(seed: number, o: { skill: number; think: number; slew: number; only?: SystemId } | null, auto = true): AirDefense {
  const rng = mulberry32(seed * 7 + 1);
  const g = fresh(seed);
  g.auto = auto;
  let [wait, target, dy, dp] = [0, -1, 0, 0];
  while (!g.over && g.time < 500) {
    if (o) {
      if ((wait -= DT) <= 0 || !g.find(target)) {
        wait = o.think * (0.7 + rng() * 0.6);
        const f = g.threats.filter((q) => q.t >= 0 && !g.spears.some((s) => s.target === q.id)).sort((a, b) => g.eta(a) - g.eta(b))[0];
        target = f?.id ?? -1;
        const want = o.only ?? (!f ? g.mode : f.kind === 'shell' ? 'gate' : f.kind === 'ballistic' ? (g.missile.ready ? 'missile' : 'gun') : f.kind === 'cruise' ? (g.missile.ready && g.eta(f) > 3 ? 'missile' : 'gun') : g.eta(f) < 2.5 ? 'gate' : 'gun');
        g.swap(want);
        [dy, dp] = [(rng() - 0.5) * o.skill, (rng() - 0.5) * o.skill];
      }
      const f = g.find(target);
      g.trigger = false;
      if (f) {
        const to = anglesTo(g.eye, g.mode === 'missile' ? f : g.lead(f) ?? f);
        const k = damp(o.slew, DT);
        g.point(g.want.yaw + wrapAngle(to.yaw + dy - g.want.yaw) * k, g.want.pitch + (to.pitch + dp - g.want.pitch) * k);
        if (g.mode === 'missile') {
          if (g.missile.lock && g.missile.lock.k >= 1) g.launch();
        } else g.trigger = !!g.lead(f) && g[g.mode].heat < 90;
      }
    }
    g.step(DT);
    g.events.length = 0;
  }
  return g;
}

describe('도시', () => {
  it('건물은 여덟에서 열네 동이고 이름이 겹치지 않는다', () => {
    expect(LOTS.length).toBeGreaterThanOrEqual(8);
    expect(LOTS.length).toBeLessThanOrEqual(14);
    expect(new Set(LOTS.map((l) => l.name)).size).toBe(LOTS.length);
  });
  it('세 구역에 모두 건물이 있고 중앙이 더 무겁다', () => {
    for (const z of Object.keys(ZONES)) expect(LOTS.some((l) => l.zone === z), z).toBe(true);
    expect(ZONES.center.weight).toBeGreaterThan(ZONES.west.weight);
  });
  it('건물 사이에 길이 있어 서로 겹치지 않는다', () => {
    LOTS.forEach((a, i) => LOTS.slice(i + 1).forEach((b) => expect(gapOf(a, b), `${a.name}·${b.name}`).toBeGreaterThan(10)));
  });
  it('처음의 방호율은 1이고 모든 건물이 온전하다', () => {
    const c = new City(mulberry32(1));
    expect(c.guard).toBe(1);
    expect(c.buildings.every((b) => b.stage === 'intact')).toBe(true);
    expect([c.fires, c.standing, c.ignited]).toEqual([0, LOTS.length, 0]);
  });
  it('방호율은 건물과 구역의 무게로 평균한 남은 내구다', () => {
    const c = new City(mulberry32(1));
    c.buildings[1]!.hp = 0;
    const total = LOTS.reduce((n, l) => n + City.worth(l), 0);
    expect(c.guard).toBeCloseTo(1 - City.worth(LOTS[1]!) / total);
    expect(City.worth(LOTS[1]!)).toBeCloseTo(2 * 1.25);
  });
  it('무거운 건물을 잃으면 방호율이 더 떨어진다', () => {
    const lose = (name: string): number => {
      const c = new City(mulberry32(1));
      c.buildings.find((b) => b.lot.name === name)!.hp = 0;
      return c.guard;
    };
    expect(lose('시민 병원')).toBeLessThan(lose('서문 창고'));
  });
  it('구역의 방호율은 그 구역의 건물만 센다', () => {
    const c = new City(mulberry32(1));
    c.hit(0, 'hornet', at0);
    expect(c.zone('west')).toBeLessThan(1);
    expect((['center', 'east'] as Zone[]).map((z) => c.zone(z))).toEqual([1, 1]);
  });
  it.each(KINDS)('%s가 맞으면 정해진 만큼 내구가 깎이고 자리가 남는다', (kind) => {
    const c = new City(mulberry32(1));
    c.hit(3, kind, { x: 1, y: 2, z: 3 });
    const b = c.buildings[3]!;
    expect(b.hp).toBe(LOTS[3]!.hp - CITY.hit[kind]);
    expect(b.wounds[0]).toMatchObject({ x: 1, y: 2, z: 3 });
    expect(c.events[0]).toMatchObject({ t: 'struck', id: 3, kind });
  });
  it('탄도가 가장 아프고 포탄 한 발이 가장 가볍다', () => {
    const { hornet, cruise, ballistic, shell } = CITY.hit;
    expect([shell, hornet, cruise, ballistic]).toEqual([shell, hornet, cruise, ballistic].sort((a, b) => a - b));
  });
  it('온전 → 파손 → 화재 → 붕괴로 무너진다', () => {
    const c = new City(mulberry32(1));
    const seen = [c.buildings[0]!.stage];
    while (c.buildings[0]!.standing) {
      c.hit(0, 'hornet', at0);
      if (seen.at(-1) !== c.buildings[0]!.stage) seen.push(c.buildings[0]!.stage);
    }
    expect(seen).toEqual(['intact', 'cracked', 'burning', 'collapsed']);
    expect(c.events.map((e) => e.t)).toContain('collapse');
    expect(STAGE_TEXT).toEqual({ intact: '온전', cracked: '파손', burning: '화재', collapsed: '붕괴' });
  });
  it('무너진 건물은 다시 맞거나 타지 않는다', () => {
    const c = new City(mulberry32(1));
    for (let i = 0; i < 9; i++) c.hit(0, 'ballistic', at0);
    const n = c.events.length;
    c.hit(0, 'shell', at0);
    expect(c.events).toHaveLength(n);
    expect(c.ignite(c.buildings[0]!, null)).toBe(false);
    expect(c.buildings[0]!.hp).toBe(0);
  });
  it('순항과 탄도의 폭풍은 곁의 건물도 깎지만 건물 간격 밖은 멀쩡하다', () => {
    const near = LOTS.findIndex((l, i) => i !== 8 && gapOf(l, LOTS[8]!) < CITY.splash.reach);
    const c = new City(mulberry32(1));
    c.hit(8, 'ballistic', at0);
    c.buildings.forEach((b, i) => {
      const hurt = i !== 8 && gapOf(b.lot, LOTS[8]!) < CITY.splash.reach;
      if (i !== 8) expect(b.hp, b.lot.name).toBe(hurt ? b.lot.hp - CITY.hit.ballistic * CITY.splash.share : b.lot.hp);
    });
    const d = new City(mulberry32(1));
    d.hit(8, 'hornet', at0);
    if (near >= 0) expect(d.buildings[near]!.hp).toBe(LOTS[near]!.hp);
  });
  it('불은 자라며 내구를 깎고 끝내 꺼진다', () => {
    const c = new City(() => 0.99);
    const b = c.buildings[0]!;
    c.ignite(b, null);
    c.step(1);
    const early = LOTS[0]!.hp - b.hp;
    for (let i = 0; i < 9; i++) c.step(1);
    const was = b.hp;
    c.step(1);
    expect(was - b.hp).toBeGreaterThan(early);
    for (let i = 0; i < CITY.fire.life; i++) c.step(1);
    expect(b.fire).toBe(0);
    expect(b.stage).toBe('cracked');
    expect(c.events.some((e) => e.t === 'out')).toBe(true);
  });
  it('불은 옆 건물로 한 번만 옮겨붙는다', () => {
    const c = new City(() => 0);
    c.ignite(c.buildings[1]!, null);
    const jumps: Extract<CityEvent, { t: 'ignite' }>[] = [];
    for (let i = 0; i < 12; i++) c.step(1);
    for (const e of c.events) if (e.t === 'ignite' && e.from === 1) jumps.push(e);
    expect(jumps).toHaveLength(1);
    expect(gapOf(LOTS[1]!, LOTS[jumps[0]!.id]!)).toBeLessThan(CITY.fire.reach);
  });
  it('불붙은 지 얼마 안 되면 번지지 않는다', () => {
    const c = new City(() => 0);
    c.ignite(c.buildings[1]!, null);
    for (let t = 0; t < CITY.fire.wait - 1; t++) c.step(1);
    expect(c.fires).toBe(1);
  });
  it('이미 타는 건물이 또 맞으면 불이 되살아나되 화재 수는 늘지 않는다', () => {
    const c = new City(() => 0.99);
    const b = c.buildings[0]!;
    c.ignite(b, null);
    c.step(10);
    expect(c.ignite(b, null)).toBe(false);
    expect(b.fireT).toBe(0);
    expect(c.ignited).toBe(1);
  });
  it('다음 표적은 서 있는 건물에서만 뽑고 무거운 쪽이 잦다', () => {
    const c = new City(mulberry32(3));
    c.buildings[5]!.hp = 0;
    const n = LOTS.map(() => 0);
    for (let i = 0; i < 4000; i++) n[c.pick().id]!++;
    expect(n[5]).toBe(0);
    expect(n[1]!).toBeGreaterThan(n[4]! * 1.8);
  });
  it('건물의 남은 내구는 음수가 되지 않는다', () => {
    const b = new Building(0, LOTS[0]!);
    b.hp = -5;
    expect(b.left).toBe(0);
  });
});

describe('파도', () => {
  it('네다섯 파도이고 번호가 차례대로다', () => expect(AIR_WAVES.map((w) => w.no)).toEqual([1, 2, 3, 4, 5]));
  it('갈수록 센 공습이 온다', () => {
    const load = AIR_WAVES.map((w) => queueOf(w).reduce((n, k) => n + CITY.hit[k] * (k === 'shell' ? SALVO : 1), 0) / w.gap);
    expect(load).toEqual([...load].sort((a, b) => a - b));
  });
  it('첫 파도는 말벌뿐이고 네 종류가 모두 한 번은 나온다', () => {
    expect(Object.keys(AIR_WAVES[0]!.mix)).toEqual(['hornet']);
    expect(new Set(AIR_WAVES.flatMap((w) => Object.keys(w.mix)))).toEqual(new Set(KINDS));
  });
  it('마지막 파도에는 네 종류가 모두 섞인다', () => expect(Object.keys(AIR_WAVES[4]!.mix).sort()).toEqual([...KINDS].sort()));
  it.each(AIR_WAVES.map((w) => [w.name, w] as const))('%s의 차례는 적힌 수 그대로이고 고르게 섞인다', (_, w) => {
    const q = queueOf(w);
    for (const [k, n] of Object.entries(w.mix)) expect(q.filter((x) => x === k)).toHaveLength(n);
    // 앞 절반에 모든 종류가 하나는 있다
    for (const k of Object.keys(w.mix)) expect(q.slice(0, Math.ceil(q.length * 0.75))).toContain(k);
    expect(w.hint.length).toBeLessThan(44);
  });
  it('준비 → 파도 → 쉼으로 넘어가며 쉬는 동안 탄을 채운다', () => {
    const g = fresh();
    expect(g.state).toBe('ready');
    run(g, AIR.first + 0.1);
    expect([g.state, g.wave]).toEqual(['wave', 1]);
    Object.assign(g, { queue: [], threats: [] });
    g.gun.stock = 0;
    g.step(DT);
    expect(g.state).toBe('rest');
    expect(g.gun.stock).toBe(AIR.gun.supply);
    run(g, AIR.rest + 0.1);
    expect(g.wave).toBe(2);
  });
  it('jump로 파도를 바로 열고 없는 파도는 거절한다', () => {
    const g = fresh();
    expect([g.jump(0), g.jump(6), g.jump(4)]).toEqual([false, false, true]);
    expect([g.wave, g.left]).toEqual([4, queueOf(AIR_WAVES[3]!).length]);
  });
});

describe('공습의 거동', () => {
  it('말벌은 낮게 꺾으며 오고, 순항은 더 빠르고 곧게 온다', () => {
    const track = (kind: 'hornet' | 'cruise') => {
      const g = calm(3);
      const [f] = g.spawn(kind, 6);
      let [side, top] = [0, 0];
      run(g, 4, () => {
        side = Math.max(side, Math.hypot(f!.x - f!.way.x, f!.y - f!.way.y, f!.z - f!.way.z));
        top = Math.max(top, f!.y);
      });
      return { side, top };
    };
    expect(track('hornet').side).toBeGreaterThan(2);
    expect(track('cruise').side).toBe(0);
    expect(Math.max(track('hornet').top, track('cruise').top)).toBeLessThan(90);
    expect(FOES.cruise.speed).toBeGreaterThan(FOES.hornet.speed * 2);
  });
  it('탄도는 높은 데서 가파르게 꽂히며 끝에서 가장 빠르다', () => {
    const g = calm(2);
    const [f] = g.spawn('ballistic', 5);
    expect(f!.y).toBeGreaterThan(600);
    run(g, 1);
    const early = Math.hypot(f!.vx, f!.vy, f!.vz);
    run(g, 6);
    expect(Math.hypot(f!.vx, f!.vy, f!.vz)).toBeGreaterThan(early * 1.4);
    expect(-f!.vy).toBeGreaterThan(Math.hypot(f!.vx, f!.vz));
  });
  it('포격은 떨어질 자리를 먼저 알리고 세 발이 잇달아 온다', () => {
    const g = calm(2);
    const made = g.spawn('shell', 2);
    const [e] = has(g.events, 'barrage');
    expect(made).toHaveLength(SALVO);
    expect(e).toMatchObject({ goal: 2, at: { x: LOTS[2]!.x, z: LOTS[2]!.z } });
    expect(e!.eta).toBeGreaterThan(4);
    expect(new Set(made.map((f) => f.t)).size).toBe(SALVO);
  });
  it.each(KINDS)('막지 않은 %s는 노린 건물에 닿는다', (kind) => {
    const g = calm(4);
    const made = g.spawn(kind, 7);
    const log = run(g, 25);
    expect(has(log, 'struck').filter((e) => e.id === 7)).toHaveLength(made.length);
    expect(g.leaked).toBe(made.length);
    expect(g.city.buildings[7]!.left).toBeLessThan(1);
  });
  it.each(KINDS)('%s의 남은 시간은 줄어들기만 하고 끝에서 0이다', (kind) => {
    const g = calm(5);
    const [f] = g.spawn(kind, 1);
    let was = g.eta(f!);
    run(g, 25, () => {
      if (!g.threats.includes(f!)) return;
      const now = g.eta(f!);
      expect(now).toBeLessThanOrEqual(was + 0.05);
      was = now;
    });
    expect(was).toBeLessThan(0.1);
  });
  it('노린 건물이 이미 무너졌으면 땅에 떨어지고 방호율은 그대로다', () => {
    const g = calm(4);
    g.spawn('hornet', 7);
    g.city.buildings[7]!.hp = 0;
    const was = g.city.guard;
    const log = run(g, 25);
    expect(has(log, 'burst')).toHaveLength(1);
    expect(g.city.guard).toBe(was);
  });
});

describe('기관포 「수문장」', () => {
  it('당기는 동안 쏘고 놓으면 멈춘다', () => {
    const g = calm();
    g.trigger = true;
    run(g, 1);
    const n = g.shots.gun;
    expect(n).toBeGreaterThan(9);
    expect(n).toBeLessThanOrEqual(Math.ceil(1 / AIR.gun.gap) + 1);
    g.trigger = false;
    run(g, 1);
    expect(g.shots.gun).toBe(n);
    expect(g.gun.mag).toBe(AIR.gun.mag - n);
  });
  it('길게 당기면 과열로 멈추고 식어야 다시 나간다', () => {
    const g = calm();
    g.trigger = true;
    const log = run(g, 7);
    expect(has(log, 'hot')[0]).toEqual({ t: 'hot', by: 'gun' });
    expect(g.gun.hot || has(log, 'cooled').length > 0).toBe(true);
    const shots = g.shots.gun;
    g.gun.hot = true;
    g.gun.heat = 90;
    run(g, 0.5);
    expect(g.shots.gun).toBe(shots);
    run(g, 3);
    expect(g.shots.gun).toBeGreaterThan(shots);
  });
  it('탄띠가 비면 스스로 갈고 남은 탄에서 뺀다', () => {
    const g = calm();
    g.gun.mag = 3;
    g.trigger = true;
    const log = run(g, 0.5);
    expect(has(log, 'reload')).toEqual([{ t: 'reload', by: 'gun' }]);
    g.trigger = false;
    run(g, AIR.gun.reload);
    expect([g.gun.mag, g.gun.stock]).toEqual([AIR.gun.mag, AIR.gun.stock - AIR.gun.mag]);
  });
  it('남은 탄도 없으면 빈 총을 알린다', () => {
    const g = calm();
    Object.assign(g.gun, { mag: 1, stock: 0 });
    g.trigger = true;
    expect(has(run(g, 0.5), 'empty')).toHaveLength(1);
    expect(armOf(g, 'gun')).toMatchObject({ value: '없음', state: 'empty' });
    expect(g.reload()).toBe(false);
  });
  it('손으로 장전할 수 있고, 가득하거나 이미 가는 중이면 거절한다', () => {
    const g = calm();
    expect(g.reload()).toBe(false);
    g.gun.mag = 40;
    expect(g.reload()).toBe(true);
    expect(g.reload()).toBe(false);
  });
  it('앞지른 자리를 겨눠야 맞는 거리만 lead가 준다', () => {
    const g = calm();
    const [f] = g.spawn('cruise', 5);
    run(g, 0.1);
    expect(g.lead(f!)).toBeNull();
    run(g, 6);
    const at = g.lead(f!)!;
    expect(at.t).toBeGreaterThan(0);
    expect(gap(at, f!)).toBeCloseTo(at.t * Math.hypot(f!.vx, f!.vy, f!.vz), 0);
  });
});

describe('요격 미사일 「창공의창」', () => {
  const aimed = (kind: ThreatKind, sec = 0): AirDefense => {
    const g = calm(3, 'missile');
    const [f] = g.spawn(kind, 5);
    run(g, 2);
    run(g, sec, () => {
      const to = anglesTo(g.eye, f!);
      g.point(to.yaw, to.pitch);
    });
    return g;
  };
  it('원뿔 안에 두고 있으면 락온이 차고, 다 차면 알린다', () => {
    const g = aimed('ballistic', 0.6);
    expect(g.missile.lock!.k).toBeGreaterThan(0.2);
    expect(g.missile.lock!.k).toBeLessThan(1);
    const f = g.threats[0]!;
    const log = run(g, 1, () => g.point(anglesTo(g.eye, f).yaw, anglesTo(g.eye, f).pitch));
    expect(has(log, 'locked')).toEqual([{ t: 'locked', kind: 'ballistic' }]);
  });
  it('락온이 차기 전에는 나가지 않는다', () => {
    const g = aimed('ballistic', 0.4);
    g.events.length = 0;
    expect(g.launch()).toBe(false);
    expect(g.events).toEqual([{ t: 'nolock' }]);
    expect(g.missile.ready).toBe(AIR.missile.tubes);
  });
  it('눈을 돌리면 락온이 풀린다', () => {
    const g = aimed('ballistic', 0.6);
    g.point(g.want.yaw + 1.5, 0);
    run(g, 0.1);
    expect(g.missile.lock).toBeNull();
  });
  it('쏘면 날아가 맞히고 관이 비며, 시간이 지나면 다시 찬다', () => {
    const g = aimed('ballistic', 1.6);
    expect(g.launch()).toBe(true);
    expect([g.missile.ready, g.spears.length]).toEqual([AIR.missile.tubes - 1, 1]);
    const log = run(g, 6);
    expect(has(log, 'kill')[0]).toMatchObject({ kind: 'ballistic', by: 'missile' });
    expect(g.missile).toMatchObject({ ready: AIR.missile.tubes, stock: AIR.missile.stock - 1 });
  });
  it('관이 비면 쏘지 못한다', () => {
    const g = aimed('ballistic', 1.6);
    g.missile.ready = 0;
    g.events.length = 0;
    expect(g.launch()).toBe(false);
    expect(g.events).toEqual([{ t: 'empty' }]);
  });
  it('포탄은 락온되지 않는다', () => expect(aimed('shell', 1).missile.lock).toBeNull());
  it('이미 쏜 표적 대신 다른 것을 문다', () => {
    const g = aimed('ballistic', 1.6);
    g.launch();
    run(g, 0.3);
    expect(g.missile.lock).toBeNull();
  });
});

describe('근접요격 「문지기」', () => {
  it('비워 두면 스스로 쏘고, 끄면 쏘지 않는다', () => {
    const shots = (auto: boolean): number => {
      const g = calm(2, 'gun', auto);
      g.spawn('hornet', 5);
      run(g, 18);
      return g.shots.gate;
    };
    expect(shots(true)).toBeGreaterThan(20);
    expect(shots(false)).toBe(0);
  });
  it('사거리 밖의 것에는 탄을 쓰지 않는다', () => {
    const g = calm(2, 'gun', true);
    const [f] = g.spawn('hornet', 5);
    run(g, 6);
    expect(gap(f!, AIR.seat.gate)).toBeGreaterThan(AIR.gate.range);
    expect(g.shots.gate).toBe(0);
  });
  it('앉으면 조준선 가까운 위협에 포신이 붙는다', () => {
    const g = calm(2, 'gate');
    const [f] = g.spawn('shell', 5);
    run(g, 4, () => {
      const to = anglesTo(g.eye, g.lead(f!) ?? f!);
      g.point(to.yaw + 0.05, to.pitch);
    });
    expect(g.tracked).toBe(f);
    const to = anglesTo(g.eye, g.lead(f!)!);
    expect(Math.abs(wrapAngle(g.aim.gate.yaw - to.yaw))).toBeLessThan(0.03);
  });
  it('기관포보다 사거리는 짧고 연사는 빠르다', () => {
    expect(AIR.gate.range).toBeLessThan(AIR.gun.speed * AIR.gun.life);
    expect(AIR.gate.gap).toBeLessThan(AIR.gun.gap / 2);
  });
  it('과열과 장전이 있다', () => {
    const g = calm(1, 'gate');
    run(g, AIR.swap + 0.1);
    g.trigger = true;
    expect(has(run(g, 5), 'hot')).toEqual([{ t: 'hot', by: 'gate' }]);
    Object.assign(g.gate, { mag: 2, heat: 0, hot: false });
    expect(has(run(g, 0.3), 'reload')).toEqual([{ t: 'reload', by: 'gate' }]);
  });
});

describe('체계마다 듣는 표적이 다르다', () => {
  it.each([['hornet', 'gun'], ['cruise', 'gun'], ['cruise', 'missile'], ['ballistic', 'missile'], ['shell', 'gate'], ['hornet', 'gate']] as const)('%s에는 %s가 듣는다', (kind, by) => {
    const { kills, made } = shootDown(kind, by);
    expect(kills / made).toBeGreaterThan(0.8);
  });
  it.each([['ballistic', 'gun'], ['shell', 'gun']] as const)('%s는 %s로 거의 막지 못한다', (kind, by) => {
    const { kills, made } = shootDown(kind, by);
    expect(kills / made).toBeLessThan(0.2);
  });
  it('효과표가 그 차이를 적는다', () => {
    expect(EFFECT.missile.shell).toBe(0);
    expect(EFFECT.gun.ballistic).toBeLessThan(0.3);
    expect(EFFECT.gate.shell).toBe(1);
  });
});

describe('체계전환', () => {
  it('기관포 → 미사일 → 근접요격으로 돌고, 바로 고를 수도 있다', () => {
    const g = fresh();
    const seen = [g.mode];
    for (let i = 0; i < 3; i++) if (g.swap()) seen.push(g.mode);
    expect(seen).toEqual(['gun', 'missile', 'gate', 'gun']);
    expect([g.swap('gun'), g.swap('gate')]).toEqual([false, true]);
    expect(g.eye).toBe(AIR.seat.gate);
  });
  it('갈아타는 동안에는 쏘지 못하고 방아쇠가 풀린다', () => {
    const g = calm();
    g.trigger = true;
    g.swap('gate');
    expect(g.trigger).toBe(false);
    g.trigger = true;
    run(g, AIR.swap - 0.1);
    expect(g.shots.gate).toBe(0);
    run(g, 0.4);
    expect(g.shots.gate).toBeGreaterThan(0);
  });
  it('체계마다 탄과 열을 따로 센다', () => {
    const g = calm();
    g.trigger = true;
    run(g, 1);
    const { mag } = g.gun;
    g.swap('gate');
    run(g, 2);
    expect(g.gun.mag).toBe(mag);
    expect(g.gun.heat).toBe(0);
  });
  it('보던 위협을 새 자리에서도 바라본다', () => {
    const g = calm(3);
    const [f] = g.spawn('ballistic', 5);
    run(g, 2);
    const to = anglesTo(g.eye, f!);
    g.point(to.yaw, to.pitch);
    g.swap('gate');
    const now = anglesTo(g.eye, f!);
    expect(Math.abs(wrapAngle(g.want.yaw - now.yaw))).toBeLessThan(0.02);
  });
  it('셋만 체계다', () => {
    expect(SYSTEMS.every(isSystem)).toBe(true);
    expect([isSystem('laser'), isSystem(undefined)]).toEqual([false, false]);
  });
});

describe('승패와 등급', () => {
  it('방호율이 임계 밑으로 내려가면 진다', () => {
    const g = calm();
    for (const b of g.city.buildings) b.hp = b.lot.hp * (CITY.lost + 0.01);
    g.step(DT);
    expect(g.over).toBe(false);
    for (const b of g.city.buildings) b.hp = b.lot.hp * (CITY.lost - 0.01);
    g.step(DT);
    expect(g.state).toBe('lost');
    expect(has(g.events, 'lost')).toHaveLength(1);
  });
  it('마지막 파도를 비우면 이긴다', () => {
    const g = calm();
    g.jump(5);
    Object.assign(g, { queue: [] });
    g.step(DT);
    expect(g.state).toBe('won');
    expect(g.finish()).toBe(false);
  });
  it('끝난 뒤에는 쏘거나 바꾸지 못하지만 도시의 불은 마저 탄다', () => {
    const g = calm();
    g.city.ignite(g.city.buildings[0]!, null);
    g.finish();
    expect([g.swap(), g.launch(), g.reload(), g.jump(1)]).toEqual([false, false, false, false]);
    const was = g.city.buildings[0]!.hp;
    run(g, 3);
    expect(g.city.buildings[0]!.hp).toBeLessThan(was);
  });
  it.each([[1, 'S'], [0.88, 'S'], [0.8, 'A'], [0.6, 'B'], [0.41, 'C']] as const)('방호율 %s는 %s등급이다', (k, grade) => expect(gradeOf(k)).toBe(grade));
  it('기록에 건물·화재·요격·방호율이 담긴다', () => {
    const g = calm();
    g.city.hit(0, 'ballistic', at0);
    g.finish();
    const r = g.record();
    expect(r).toMatchObject({ buildings: LOTS.length, fires: 1, kills: 0, wave: 5, guard: Math.round(g.city.guard * 100), grade: g.grade });
    const rows = Object.fromEntries(airStats(r, true));
    expect(rows).toMatchObject({ '도시 방호율': `${r.guard}%`, 등급: r.grade, '남은 건물': '12/12', 화재: '1건', 요격: '0기', '막은 파도': '5/5' });
    expect(Object.fromEntries(airStats(r, false))['막은 파도']).toBe('4/5');
  });
});

describe('한 판의 균형', () => {
  it('손을 놓고 있으면 뒤 파도에서 도시가 무너진다', () => {
    for (const s of [1, 2]) {
      const g = play(s, null);
      expect(g.state).toBe('lost');
      expect(g.wave).toBeGreaterThanOrEqual(3);
    }
  });
  it('문지기까지 끄면 더 일찍 무너진다', () => expect(play(1, null, false).wave).toBeLessThan(play(1, null).wave));
  it('서툰 손으로도 체계를 바꿔 쓰면 이기고, 한 판은 3~5분이다', () => {
    for (const s of [1, 2]) {
      const g = play(s, { skill: 0.035, think: 0.9, slew: 3.5 });
      expect(g.state).toBe('won');
      expect(g.city.guard).toBeGreaterThan(0.6);
      expect(g.time).toBeGreaterThan(170);
      expect(g.time).toBeLessThan(300);
    }
  });
  it('기관포만 고집하면 능숙해도 진다', () => expect(play(1, { skill: 0.015, think: 0.5, slew: 7, only: 'gun' }).state).toBe('lost'));
});

describe('계기와 이름표', () => {
  it('체계의 이름은 가상 명칭이고 모바일 단추와 같다', () => {
    expect(SYSTEMS.map((s) => [SYSTEM_TEXT[s].name, SYSTEM_TEXT[s].label])).toEqual([['수문장', '기관포'], ['창공의창', '미사일'], ['문지기', '근접요격']]);
    expect(THREAT_TEXT).toEqual({ hornet: '말벌', cruise: '순항', ballistic: '탄도', shell: '포탄' });
  });
  it('계기는 파도·방호율·건물·화재·남은 공습을 적는다', () => {
    const g = fresh();
    expect(panelOf(g).phase).toBe('사격 준비');
    g.jump(2);
    g.city.hit(1, 'ballistic', at0);
    const p = panelOf(g);
    expect(p.phase).toBe('파도 2/5 · 저공 침투');
    expect(p.guard.value).toBe(`${Math.round(g.city.guard * 100)}%`);
    expect(p.city).toBe('건물 12/12 · 화재 1');
    expect(p.left).toBe(`남은 공습 ${g.left}`);
    expect(p.zones.map((z) => z.name)).toEqual(['서구', '중앙', '동구']);
  });
  it('지금 앉은 체계 하나만 켜진다', () => {
    const g = fresh();
    for (const s of SYSTEMS) {
      g.swap(s);
      expect(panelOf(g).arms.filter((a) => a.on).map((a) => a.id)).toEqual([s]);
    }
  });
  it('과열·장전·자동이 글자로 보인다', () => {
    const g = fresh();
    expect(armOf(g, 'gate').value).toBe(`자동 ${AIR.gate.mag}`);
    g.gun.hot = true;
    expect(armOf(g, 'gun')).toMatchObject({ value: '과열', state: 'hot' });
    g.gun.reload = 1;
    expect(armOf(g, 'gun')).toMatchObject({ value: '장전', state: 'busy' });
    expect(armOf(g, 'missile').value).toBe('4/12');
  });
  it('레이더는 방위·거리·종류·고도를 싣고 정해진 수를 넘지 않는다', () => {
    const g = calm(3);
    g.spawn('ballistic', 5);
    g.spawn('hornet', 0);
    run(g, 1);
    const [a, b] = [...panelOf(g).dots].sort((x, y) => Number(y.high) - Number(x.high));
    expect(a).toMatchObject({ kind: 'ballistic', high: true });
    expect(b).toMatchObject({ kind: 'hornet', high: false });
    expect(b!.k).toBeCloseTo(Math.min(1, Math.hypot(g.threats[1]!.x - g.eye.x, g.threats[1]!.z - g.eye.z) / SCOPE.reach), 1);
    for (let i = 0; i < 30; i++) g.spawn('hornet', 0);
    run(g, 0.1);
    expect(panelOf(g).dots.length).toBe(SCOPE.dots);
  });
  it('오른쪽으로 돌면 레이더의 점은 왼쪽으로 간다', () => {
    const g = calm(3);
    const [f] = g.spawn('ballistic', 5);
    run(g, 1);
    const yaw = anglesTo(g.eye, f!).yaw;
    g.point(yaw, 0);
    expect(panelOf(g).dots[0]!.a).toBeCloseTo(0, 1);
    g.point(yaw - 0.5, 0);
    expect(panelOf(g).dots[0]!.a).toBeCloseTo(-0.5, 1);
  });
  it('포격이 오면 맞을 건물과 남은 시간을 경보로 띄운다', () => {
    const g = calm(3);
    g.spawn('shell', 2);
    run(g, 1);
    expect(panelOf(g).alert).toMatch(/^포격 — 중앙 학교 \d\.\d초$/);
  });
  it('락온의 진행을 글과 고리로 보인다', () => {
    const g = calm(3, 'missile');
    const [f] = g.spawn('ballistic', 5);
    run(g, 3.4, () => g.point(anglesTo(g.eye, f!).yaw, anglesTo(g.eye, f!).pitch));
    const p = panelOf(g);
    expect(p.gauge).toEqual({ k: 1, lock: true });
    expect(p.focus!.note).toBe('락온 — 발사');
    expect(p.focus!.name).toBe('탄도 · 한빛 시청');
  });
  it('무전마다 읽을 줄이 있고 건물 이름 자리가 채워질 곳에만 있다', () => {
    for (const [k, c] of Object.entries(AIR_CUES)) for (const lines of c.sets) for (const [, line] of lines) {
      expect(line.length, k).toBeLessThan(40);
      if (line.includes('{')) expect(['barrage', 'hit', 'ignite', 'spread', 'collapse']).toContain(k);
    }
  });
});

describe('작전 카드', () => {
  const html = airDefOpList();
  it('카드 하나에 약속한 이름표가 붙는다', () => {
    expect(html.match(/<button /g)).toHaveLength(1);
    expect(html).toContain('data-op="airdef-op-1"');
    expect(html).toContain('data-testid="airdef-op-1"');
    expect(html).toContain('<h3>현대전 · 도시 방공</h3>');
  });
  it('다른 섹션의 이름표를 쓰지 않는다', () => {
    expect(html).not.toContain('special-op-');
    expect(html).not.toContain('naval');
  });
  it('제 번호만 알아본다', () => {
    expect(isAirOp(AIR_OP.id)).toBe(true);
    for (const id of ['airdef-op-2', 'special-op-trench', null, undefined]) expect(isAirOp(id), String(id)).toBe(false);
  });
  it('이기고 진 까닭이 모두 적혀 있다', () => {
    expect(AIR_OP.win.length).toBeGreaterThan(10);
    expect(AIR_OP.lose).toContain('방호율');
    expect(AIR_OP.goal).toContain('40%');
  });
});
