import { describe, expect, it } from 'vitest';
import { FOE_NAME } from '../src/core/fpvdroner';
import { idleInput, makeNav, Sim, type PlayerInput } from '../src/core/sim';
import { PATH, pathOf, TrenchDefense } from '../src/core/trenchcuas';
import { groundOf, isWarPhase, salvoDamage, shellDamage, TrenchWar, WAR, WAR_GOAL, WAR_NAME, WAR_PHASES, type WarEvent, type WarPhase } from '../src/core/trenchwar';
import { buildTrench, DEPTH, inTrench } from '../src/core/trenchmap';

const layout = buildTrench();
const nav = makeNav(layout);
const DT = 1 / 30;
interface Field {
  m: TrenchWar;
  sim: Sim;
  go(sec: number, input?: Partial<PlayerInput>, each?: () => void): WarEvent[];
}
/** 참호선. tough면 플레이어가 쓰러지지 않아 규칙만 볼 수 있다. */
function field(phase: WarPhase | null = null, seed = 5, tough = true): Field {
  const m = new TrenchWar(seed);
  const sim = new Sim(layout, nav, seed, false, undefined, 0, m);
  m.setup(sim);
  sim.player.spawnAt = -99;
  if (phase) m.enterPhase(phase);
  const go: Field['go'] = (sec, input = {}, each = () => {}) => {
    const log: WarEvent[] = [];
    for (let t = 0; t < sec - 1e-6; t += DT) {
      if (tough) sim.player.hp = 100;
      sim.step(DT, { ...idleInput(), yaw: sim.player.yaw, pitch: sim.player.pitch, ...input });
      log.push(...m.news.splice(0));
      m.events.length = 0;
      each();
    }
    return log;
  };
  return { m, sim, go };
}
const has = <T extends WarEvent['t']>(log: readonly WarEvent[], t: T): Extract<WarEvent, { t: T }>[] => log.filter((e): e is Extract<WarEvent, { t: T }> => e.t === t);
const put = (sim: Sim, x: number, z: number, y = 0): void => void Object.assign(sim.player, { x, y, z, vx: 0, vy: 0, vz: 0 });

describe('국면', () => {
  it('포격 → 전차 → 침투 → 드론 → 총공세 차례다', () => expect(WAR_PHASES).toEqual(['barrage', 'armor', 'infiltrate', 'swarm', 'clear']));
  it.each(WAR_PHASES)('%s에 이름과 할 일이 있다', (p) => {
    expect(WAR_NAME[p]).toMatch(/^[가-힣 ]{4,9}$/);
    expect(WAR_GOAL[p].length).toBeLessThan(36);
    expect(isWarPhase(p)).toBe(true);
  });
  it('모르는 국면은 거절한다', () => expect([isWarPhase('storm'), isWarPhase(1), isWarPhase(undefined)]).toEqual([false, false, false]));
  it('첫 국면은 포격이고 참호선은 가득하다', () => {
    const { m, go } = field();
    const log = go(0.2);
    expect(has(log, 'phase')).toEqual([{ t: 'phase', phase: 'barrage', no: 1 }]);
    expect([m.line, m.stageNo, m.why]).toEqual([WAR.line, 1, null]);
  });
  it('skip으로 다섯 국면을 차례로 넘기면 참호를 지켜 낸다', () => {
    const { m, go } = field();
    const seen: WarPhase[] = [];
    for (let i = 0; i < 5; i++) {
      go(0.1);
      seen.push(m.phase);
      m.skip();
    }
    go(0.2);
    expect(seen).toEqual([...WAR_PHASES]);
    expect(m.done).toBe(true);
    expect(m.reason).toContain('다섯 국면');
  });
  it('국면 사이에 숨을 고르며 드론과 포격과 참호선을 채운다', () => {
    const { m, go } = field('infiltrate');
    go(0.1);
    m.line = 50;
    const [drones, calls] = [m.fpv.available, m.battery.left];
    for (const s of m.raiders) Object.assign(s, { alive: false, hp: 0 });
    const log = go(0.1);
    expect(has(log, 'cleared')).toEqual([{ t: 'cleared', what: 'infiltrate' }]);
    expect(has(log, 'rest')).toEqual([{ t: 'rest', phase: 'swarm' }]);
    expect(m.resting).toBe(true);
    expect([m.fpv.available, m.battery.left]).toEqual([drones + 2, calls + 1]);
    expect(m.line).toBeCloseTo(50 + WAR.mend, 0);
    expect(has(go(WAR.rest + 0.1), 'phase')[0]).toMatchObject({ phase: 'swarm', no: 4 });
  });
  it('진행도는 0에서 1 사이이고 적을 줄이면 오른다', () => {
    const { m, go } = field('infiltrate');
    go(0.1);
    expect(m.progress).toBe(0);
    Object.assign(m.raiders[0]!, { alive: false, hp: 0 });
    expect(m.progress).toBeCloseTo(1 / WAR.foot.count);
  });
  it('참호선이 다 깎이면 그 까닭으로 진다', () => {
    const { m, go } = field('armor');
    go(0.2);
    m.wear(1000);
    go(0.1);
    expect([m.failed, m.why, m.line]).toEqual([true, 'line', 0]);
    expect(m.reason).toContain('참호선');
  });
  it('플레이어가 쓰러져도 진다', () => {
    const { m, sim, go } = field('barrage', 5, false);
    go(0.2);
    sim.damage(sim.player, 9999, sim.soldiers.find((s) => s.team === 'enemy')!, false, 'grenade', sim.player);
    go(0.2);
    expect([m.failed, m.why]).toEqual([true, 'down']);
    expect(m.reason).toContain('휘슬');
  });
  it('기존 참호 규칙을 물려받는다', () => expect(new TrenchWar()).toBeInstanceOf(TrenchDefense));
});

describe('교차 포격', () => {
  it('떨어지기 전에 휘슬이 먼저 들린다', () => {
    const { go } = field('barrage');
    const log = go(12);
    const [whistle, shell] = [log.findIndex((e) => e.t === 'whistle'), log.findIndex((e) => e.t === 'shell')];
    expect(whistle).toBeGreaterThanOrEqual(0);
    expect(whistle).toBeLessThan(shell);
    expect(has(log, 'whistle')[0]!.sec).toBeGreaterThan(1.4);
  });
  it('첫 포탄까지 숨을 틈이 있다', () => {
    const { m, go } = field('barrage');
    let first = 0;
    go(12, {}, () => (first ||= m.war.impacts ? m.phaseT : 0));
    expect(first).toBeGreaterThan(5);
  });
  it('한 줄은 일곱 발이 걸어 들어오고, 다음 줄은 가로질러 온다', () => {
    const { m } = field('barrage');
    const spread = (along: boolean): [number, number] => {
      m.shells.length = 0;
      m.rake({ x: 0, y: 0, z: 0 }, along);
      const [xs, zs] = [m.shells.map((s) => s.x), m.shells.map((s) => s.z)];
      expect(m.shells.map((s) => s.eta)).toEqual([...m.shells.map((s) => s.eta)].sort((a, b) => a - b));
      return [Math.max(...xs) - Math.min(...xs), Math.max(...zs) - Math.min(...zs)];
    };
    const [a, b] = [spread(true), spread(false)];
    expect(m.shells).toHaveLength(WAR.rake.shells);
    expect(a[0]).toBeGreaterThan(a[1] * 3);
    expect(b[1]).toBeGreaterThan(b[0]);
  });
  it('들판에 떨어지면 구덩이가 남고, 참호에 떨어지면 참호선이 깎인다', () => {
    const { m, go } = field('barrage');
    const was = m.craters.length;
    const log = go(25);
    const shells = has(log, 'shell');
    expect(m.craters.length).toBe(Math.min(48, was + shells.filter((e) => !e.deep).length));
    expect(WAR.line - m.line).toBeGreaterThanOrEqual(shells.filter((e) => e.deep).length * WAR.shell.line - 1e-6);
  });
  it('구덩이는 정해진 수를 넘지 않는다', () => {
    const { m, go } = field('barrage');
    for (let i = 0; i < 12; i++) m.rake({ x: 0, y: 0, z: -30 }, true);
    go(6);
    expect(m.craters.length).toBeLessThanOrEqual(48);
  });
  it('덮개 < 참호 < 들판 차례로 아프고, 숙이면 반으로 준다', () => {
    const [roof, trench, open] = (['roof', 'trench', 'open'] as const).map((w) => shellDamage(w, 2));
    expect(roof!).toBeLessThan(trench! / 5);
    expect(trench!).toBeLessThan(open! / 3);
    expect(shellDamage('trench', 2, { low: true })).toBeCloseTo(trench! / 2);
  });
  it('들판에서 바로 맞으면 치명적이고 참호에서는 한 발에 쓰러지지 않는다', () => {
    expect(shellDamage('open', 0)).toBeGreaterThanOrEqual(100);
    expect(shellDamage('trench', 0)).toBeLessThan(50);
  });
  it('꺾인 모퉁이와 흙둑이 폭발을 막고, 멀면 닿지 않는다', () => {
    expect(shellDamage('trench', 2, { corners: 1 })).toBeLessThan(shellDamage('trench', 2) / 2);
    expect(shellDamage('trench', 2, { berm: true })).toBeLessThan(shellDamage('trench', 2));
    expect(shellDamage('open', WAR.shell.blast)).toBe(0);
  });
  it('들판에서는 숙여도 소용없다', () => expect(shellDamage('open', 2, { low: true, corners: 1, berm: true })).toBe(shellDamage('open', 2)));
  it('적 포진지를 부수면 포격이 뜸해진다', () => {
    const rakes = (kill: boolean): number => {
      const { m, go } = field('barrage');
      if (kill) for (const f of m.fpv.foes) if (f.kind === 'battery') f.hp = 0;
      go(16);
      return m.war.salvos;
    };
    expect(rakes(true)).toBeLessThan(rakes(false));
    expect(FOE_NAME.battery).toBe('포진지');
  });
  it('일곱 줄을 버티면 국면이 끝난다', () => {
    const { m, go } = field('barrage');
    // v0.30.0: 포격이 걷히면 돌격이 이어지고, 그것까지 막아야 국면이 끝난다
    const log = go(45);
    expect(has(log, 'lifted')).toHaveLength(1);
    expect(has(log, 'cleared')).toHaveLength(0);
    m.rush.clear();
    log.push(...go(0.5));
    expect(has(log, 'cleared')[0]).toEqual({ t: 'cleared', what: 'barrage' });
    expect(m.war.salvos).toBeGreaterThanOrEqual(WAR.rake.salvos);
  });
  it('덮개 밑에 숨으면 앉아 있는 것보다 덜 다친다', () => {
    const lost = (where: 'roof' | 'open'): number => {
      const { m, sim, go } = field('barrage');
      let sum = 0;
      if (where === 'open') put(sim, 0, -20, DEPTH);
      const log = go(30, {}, () => where === 'open' && put(sim, 0, -20, DEPTH));
      for (const e of has(log, 'struck')) sum += where === 'roof' ? shellDamage('roof', Math.hypot(e.at.x - sim.player.x, e.at.z - sim.player.z)) : e.n;
      expect(m.war.shellHits).toBe(has(log, 'struck').length);
      return sum;
    };
    expect(lost('open')).toBeGreaterThan(lost('roof') * 3);
  });
});

describe('포격 지원 요청', () => {
  const target = { x: 5, y: DEPTH, z: -35 };
  it('부르면 방위와 거리를 되읽고 셋을 센 뒤 떨어진다', () => {
    const { m, sim, go } = field('armor');
    go(0.1);
    expect(m.call(sim.player, target)).toBe('ok');
    const log = go(WAR.call.delay + 0.2);
    expect(has(log, 'call')[0]!.dist).toBeCloseTo(Math.hypot(target.x - sim.player.x, target.z - sim.player.z), 0);
    expect(has(log, 'count').map((e) => e.n)).toEqual([3, 2, 1]);
    expect(has(log, 'salvo')).toHaveLength(1);
    expect(m.shells.filter((s) => !s.foe)).toHaveLength(WAR.call.shells);
  });
  it('떨어지는 중이거나 식는 동안, 그리고 다 쓰면 거절한다', () => {
    const { m, sim, go } = field('armor');
    m.call(sim.player, target);
    expect(m.call(sim.player, target)).toBe('busy');
    go(WAR.call.delay + 1);
    expect(m.battery.cooldown).toBeGreaterThan(0);
    expect(m.call(sim.player, target)).toBe('busy');
    Object.assign(m.battery, { cooldown: 0, left: 0 });
    expect(m.call(sim.player, target)).toBe('empty');
    expect(m.war.calls).toBe(1);
  });
  it('겨눈 자리 둘레에 모여 떨어진다', () => {
    const { m, sim, go } = field('armor');
    m.call(sim.player, target);
    go(WAR.call.delay + 0.1);
    for (const s of m.shells.filter((q) => !q.foe)) expect(Math.hypot(s.x - target.x, s.z - target.z)).toBeLessThanOrEqual(WAR.call.spread + 1e-6);
  });
  it('적 진지와 보병을 쓸어버린다', () => {
    const { m, sim, go } = field('armor');
    const f = m.fpv.foes.find((q) => q.kind === 'nest')!;
    m.call(sim.player, f);
    go(WAR.call.delay + 4);
    expect(f.hp).toBe(0);
  });
  it('전차를 겨누면 가 있을 자리로 앞질러 잡고, 맞으면 부서지거나 크게 다친다', () => {
    const { m, sim, go } = field('armor', 7);
    for (const a of m.allies) a.gunT = 999;
    const log = go(0.2);
    const [t] = m.tanks;
    const dir = Math.atan2(-(t!.foe.x - sim.player.x), -(t!.foe.z - sim.player.z));
    const p = m.plot(sim.eye(sim.player), dir, 0.3);
    expect(p.tank).toBe(true);
    expect(p.at.z).toBeGreaterThan(t!.foe.z + 8);
    m.call(sim.player, p.at);
    log.push(...go(WAR.call.delay + 4));
    expect(t!.foe.hp).toBeLessThan(WAR.tank.hp / 2);
  });
  it('폭발은 멀수록 약하고 범위 밖에는 닿지 않는다', () => {
    expect(salvoDamage(0)).toBe(WAR.call.damage);
    expect(salvoDamage(3)).toBeGreaterThan(salvoDamage(7));
    expect(salvoDamage(WAR.call.blast)).toBe(0);
  });
  it('보는 쪽의 들판을 짚고, 올려다볼수록 멀다', () => {
    const eye = { x: 0, y: 1.6, z: 0 };
    const near = groundOf(eye, 0, -0.1);
    const far = groundOf(eye, 0, 0.2);
    expect(near.z).toBeLessThan(0);
    expect(far.z).toBeLessThan(near.z);
    expect(Math.abs(groundOf(eye, 0, 0.1).x)).toBeLessThan(1e-6);
    expect(groundOf(eye, -Math.PI / 2, 0.1).x).toBeGreaterThan(10);
  });
  it('들판의 끝을 넘지 않는다', () => {
    for (let a = 0; a < 6.3; a += 0.4) {
      const p = groundOf({ x: 60, y: 1.6, z: 30 }, a, 0.5);
      expect(Math.abs(p.x)).toBeLessThanOrEqual(76);
      expect(Math.abs(p.z)).toBeLessThanOrEqual(54);
    }
  });
});

describe('전차 돌파', () => {
  it('두 차례에 걸쳐 세 대가 온다', () => {
    const { m, go } = field('armor');
    for (const a of m.allies) a.gunT = 999;
    expect(has(go(0.2), 'armor')).toEqual([{ t: 'armor', n: 2 }]);
    go(15);
    m.batter(m.tanks[0]!.foe, 999);
    expect(has(go(1), 'armor')).toEqual([{ t: 'armor', n: 1 }]);
    expect(m.tanks).toHaveLength(3);
  });
  it('참호 앞까지 밀고 와서 멈추고, 멈추면 참호선이 계속 깎인다', () => {
    const { m, go } = field('armor');
    for (const a of m.allies) a.gunT = 999;
    const log = go(30);
    const [t] = m.tanks;
    expect(t!.foe.z).toBeCloseTo(TrenchWar.stopAt(t!.lane), 1);
    expect(inTrench(t!.foe.x, t!.foe.z)).toBe(false);
    expect(has(log, 'breach').length).toBeGreaterThan(0);
    const was = m.line;
    go(2);
    expect(was - m.line).toBeGreaterThan(WAR.tank.crush * 1.5);
  });
  it('쏘기 전에 겨눔을 알려 숙일 틈을 준다', () => {
    const { go } = field('armor');
    const log = go(20);
    const [sight, cannon] = [log.findIndex((e) => e.t === 'sight'), log.findIndex((e) => e.t === 'cannon' && e.foe)];
    expect(sight).toBeGreaterThanOrEqual(0);
    expect(sight).toBeLessThan(cannon);
    expect(WAR.tank.aim).toBeGreaterThan(1);
  });
  it('아군 전차가 뒤에서 거든다', () => {
    const { m, go } = field('armor');
    const log = go(30);
    const shots = has(log, 'cannon').filter((e) => !e.foe);
    expect(shots.length).toBeGreaterThan(2);
    expect(has(log, 'tankhit').length + m.war.armor).toBeGreaterThan(0);
  });
  it('부서지면 알리고 전과로 센다', () => {
    const { m, go } = field('armor');
    go(0.2);
    m.batter(m.tanks[0]!.foe, 50);
    expect(has(m.news, 'tankhit')[0]!.hp).toBe(WAR.tank.hp - 50);
    m.batter(m.tanks[0]!.foe, 999);
    expect(has(go(0.1), 'tankdown')[0]!.left).toBe(1);
    expect(m.war.armor).toBe(1);
  });
  it('드론으로 전차를 부술 수 있다', () => {
    const { m, sim, go } = field('armor');
    for (const a of m.allies) a.gunT = 999;
    go(0.2);
    const { foe } = m.tanks[0]!;
    m.fpv.launch({ x: sim.player.x, y: 3, z: sim.player.z }, 0);
    Object.assign(m.fpv, { x: foe.x, y: foe.y + 2, z: foe.z });
    m.fpv.detonate();
    go(0.3);
    expect(foe.hp).toBeLessThan(WAR.tank.hp / 2);
  });
  it('모두 부수면 다음 국면으로 간다', () => {
    const { m, go } = field('armor');
    go(15);
    for (let i = 0; i < 2; i++) {
      for (const t of m.armor) m.batter(t.foe, 999);
      go(1);
    }
    expect(m.phase).toBe('infiltrate');
  });
});

describe('참호 침투', () => {
  it('여덟이 참호 양쪽 끝에서 들어온다', () => {
    const { m, sim, go } = field('infiltrate');
    const log = go(0.1);
    expect(has(log, 'raiders')).toEqual([{ t: 'raiders', n: WAR.foot.count }]);
    const me = pathOf(sim.player.x, sim.player.z).s;
    const at = m.raiders.map((s) => pathOf(s.x, s.z).s - me);
    expect(at.some((d) => d > 20)).toBe(true);
    expect(at.some((d) => d < -20)).toBe(true);
    for (const s of m.raiders) expect(inTrench(s.x, s.z), `${s.id}`).toBe(true);
    expect(PATH).toBeGreaterThan(WAR.foot.off * 2);
  });
  it('참호 길을 따라 다가와 총격전을 건다', () => {
    const { m, sim, go } = field('infiltrate', 9);
    go(0.1);
    const start = Math.min(...m.raiders.map((s) => Math.hypot(s.x - sim.player.x, s.z - sim.player.z)));
    let near = Infinity;
    let hurt = 0;
    go(25, {}, () => {
      near = Math.min(near, ...m.raiders.filter((s) => s.alive).map((s) => Math.hypot(s.x - sim.player.x, s.z - sim.player.z)));
      hurt = Math.max(hurt, 100 - sim.player.hp);
    });
    expect(near).toBeLessThan(start - 10);
    expect(hurt).toBeGreaterThan(0);
  });
  it('내 총으로 쓰러뜨리면 제압으로 센다', () => {
    const { m, sim, go } = field('infiltrate');
    go(0.1);
    sim.damage(m.raiders[0]!, 999, sim.player, true, 'rifle', sim.player);
    go(0.1);
    expect(m.war.infantry).toBe(1);
    expect(m.afoot).toBe(WAR.foot.count - 1);
  });
  it('쓰러진 적은 되살아나지 않는다', () => {
    const { m, sim, go } = field('infiltrate');
    go(0.1);
    const [s] = m.raiders;
    sim.damage(s!, 999, sim.player, true, 'rifle', sim.player);
    go(12);
    expect(s!.alive).toBe(false);
  });
  it('살아 있는 동안 참호선이 흔들리고, 줄어들수록 덜하다', () => {
    const drain = (left: number): number => {
      const { m, go } = field('infiltrate');
      go(0.05);
      m.raiders.slice(left).forEach((s) => Object.assign(s, { alive: false, hp: 0 }));
      const was = m.line;
      go(1);
      return was - m.line;
    };
    expect(drain(8)).toBeGreaterThan(drain(1) * 2);
  });
  it('아군 셋이 곁을 지킨다', () => {
    const { sim } = field('infiltrate');
    const near = sim.soldiers.filter((s) => s.team === 'ally' && s.alive && s !== sim.player && inTrench(s.x, s.z));
    expect(near.length).toBeGreaterThanOrEqual(WAR.mates.length);
  });
});

describe('드론 떼와 총공세', () => {
  it('막을 도구를 채워 주고 파도를 연다', () => {
    const { m, go } = field('swarm');
    Object.assign(m.cuas.netgun, { charges: 0 });
    m.cuas.interceptors.left = 0;
    go(0.1);
    expect([m.cuas.netgun.charges, m.cuas.interceptors.left]).toEqual([WAR.swarm.net, WAR.swarm.awl]);
    go(6);
    expect(m.raid.length).toBeGreaterThan(0);
  });
  it('드론은 기존보다 빠르고 길에서 벗어나며 꺾는다', () => {
    for (const k of ['approach', 'chase', 'strike'] as const) expect(WAR.pace[k]!).toBeGreaterThan(1.1);
    const { m, sim, go } = field('swarm');
    m.spawn(sim.player, 'wireless');
    const d = m.raid.at(-1)!;
    const turns: number[] = [];
    let was = 0;
    go(3, {}, () => {
      const yaw = Math.atan2(d.vx, d.vz);
      if (was) turns.push(Math.abs(yaw - was));
      was = yaw;
    });
    expect(turns.filter((a) => a > 0.02).length).toBeGreaterThan(turns.length / 4);
  });
  it('산탄총으로 코앞의 드론을 떨어뜨린다', () => {
    const { m, sim } = field('swarm');
    const d = m.spawn(sim.player, 'wireless');
    const eye = sim.eye(sim.player);
    Object.assign(d, { x: eye.x, y: eye.y, z: eye.z - 5 });
    expect(m.cuas.fireShotgun({ eye, yaw: 0, pitch: 0 }, m.raid)).toBe(true);
    expect(d.hot).toBe(false);
    expect(m.cuas.kills.shotgun).toBe(1);
  });
  it('소총탄은 총의 퍼짐대로 날아가고, 몸에 닿아야 다친다', () => {
    const { m, sim, go } = field('swarm');
    m.waves = false;
    go(0.1);
    const d = m.spawn(sim.player, 'wireless');
    const hp = d.hp;
    go(1.5, { fire: true, yaw: Math.PI, pitch: 0.2 });
    expect(m.war.rounds).toBeGreaterThan(5);
    expect(m.rounds.fired).toBe(m.war.rounds);
    expect([d.hp, m.war.rifleHits]).toEqual([hp, 0]);
  });
  it('총공세에는 전차·보병·포격이 함께 온다', () => {
    const { m, go } = field('clear');
    const log = go(14);
    expect(has(log, 'armor')[0]!.n).toBe(1);
    expect(has(log, 'raiders')[0]!.n).toBe(WAR.foot.clear);
    expect(has(log, 'shell').some((e) => e.foe)).toBe(true);
    expect(m.war.salvos).toBeLessThanOrEqual(WAR.rake.last);
  });
  it('총공세를 모두 막으면 끝난다', () => {
    const { m, go } = field('clear');
    // v0.30.0: 총공세에도 포격 뒤의 돌격이 있다
    for (let i = 0; i < 40 && !m.lifted; i++) go(1);
    for (const t of m.armor) m.batter(t.foe, 999);
    for (const s of m.raiders) Object.assign(s, { alive: false, hp: 0 });
    for (const d of m.raid) d.mode = 'gone';
    expect(m.rush.on).toBe(true);
    m.rush.clear();
    go(0.3);
    expect(m.done).toBe(true);
  });
});

describe('상태', () => {
  it('report가 국면·참호선·전차·보병·포격 요청을 한 번에 준다', () => {
    const { m, sim, go } = field('armor');
    go(0.2);
    m.call(sim.player, { x: 0, y: DEPTH, z: -30 });
    const r = m.report(sim.player);
    expect(r).toMatchObject({ phase: 'armor', no: 2, name: '전차 돌파', why: null, resting: false, batteries: 2 });
    expect(r.tanks).toHaveLength(2);
    expect(r.strike).toMatchObject({ left: WAR.call.count - 1, called: { x: 0, z: -30 } });
    expect(Object.keys(r)).toEqual(expect.arrayContaining(['shells', 'craters', 'raiders', 'salvos', 'impacts', 'armor', 'infantry', 'calls', 'rounds', 'rifleHits']));
  });
  it('같은 씨앗이면 같은 싸움이다', () => {
    const [a, b] = [field('barrage', 11), field('barrage', 11)];
    a.go(8);
    b.go(8);
    expect(a.m.craters).toEqual(b.m.craters);
    expect(a.m.line).toBe(b.m.line);
  });
});
