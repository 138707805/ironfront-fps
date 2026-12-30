import { describe, expect, it } from 'vitest';
import { anglesTo } from '../src/core/flight';
import { boomDamage, distTo, FOE_NAME, FPV, FpvDroner, makeFoes, signalOf, type FpvEvent, type FpvStick } from '../src/core/fpvdroner';
import { mulberry32 } from '../src/core/math';
import { buildTrench, DEPTH, inTrench } from '../src/core/trenchmap';

const solids = buildTrench().solids;
const DT = 1 / 30;
const HOME = { x: -45, y: 1.6, z: 9 };
const IDLE: FpvStick = { mx: 0, mz: 0, sprint: false };
const make = (seed = 3): FpvDroner => new FpvDroner(mulberry32(seed));
const run = (d: FpvDroner, sec: number, stick: Partial<FpvStick> = {}, each: () => void = () => {}): FpvEvent[] => {
  const log: FpvEvent[] = [];
  for (let t = 0; t < sec; t += DT) {
    each();
    d.step(DT, { ...IDLE, ...stick }, solids);
    log.push(...d.events.splice(0));
  }
  return log;
};
const kinds = (log: FpvEvent[]): string[] => [...new Set(log.map((e) => e.t))];

describe('적 진지', () => {
  it('참호 너머 북쪽에 기관총좌 셋과 보병, 전차가 있다', () => {
    const foes = makeFoes();
    expect(foes.filter((f) => f.kind === 'nest')).toHaveLength(3);
    expect(foes.filter((f) => f.kind === 'squad').length).toBeGreaterThanOrEqual(6);
    expect(foes.filter((f) => f.kind === 'tank')).toHaveLength(1);
    for (const f of foes) {
      expect(f.z).toBeLessThan(-31);
      expect(inTrench(f.x, f.z)).toBe(false);
      expect(f.y).toBe(DEPTH);
      expect(FOE_NAME[f.kind]).toBeTruthy();
    }
  });
});

describe('발사와 조종', () => {
  it('두 대로 시작하고 띄우면 하나가 준다', () => {
    const d = make();
    expect(d.report()).toMatchObject({ available: 2, state: 'ready', kills: 0, target: null });
    expect(d.launch(HOME, 0)).toBe(true);
    expect(d.available).toBe(1);
    expect(d.state).toBe('flying');
    expect(d.launch(HOME, 0), '나는 동안에는 또 띄우지 못한다').toBe(false);
  });
  it('띄우면 먼저 참호 위로 솟는다', () => {
    const d = make();
    d.launch(HOME, 0);
    run(d, 1);
    expect(d.y).toBeGreaterThan(DEPTH + 1.5);
  });
  it('보는 쪽으로 나아가고 옆으로 민다', () => {
    const d = make();
    d.launch(HOME, 0);
    run(d, 1);
    const from = d.at;
    run(d, 1.5, { mz: 1 });
    expect(d.z).toBeLessThan(from.z - 15);
    expect(Math.abs(d.x - from.x)).toBeLessThan(1);
    const mid = d.at;
    run(d, 1, { mx: 1 });
    expect(d.x).toBeGreaterThan(mid.x + 4);
  });
  it('Shift로 서두르면 더 빠르다', () => {
    const top = (sprint: boolean): number => {
      const d = make();
      d.launch(HOME, Math.PI);
      run(d, 1.6, { mz: 1, sprint });
      return d.speed;
    };
    expect(top(false)).toBeGreaterThan(14);
    expect(top(true)).toBeGreaterThan(top(false) + 5);
  });
  it('기수를 들면 오르고 천장을 넘지 않는다', () => {
    const d = make();
    d.launch(HOME, 0);
    d.pitch = 1.2;
    run(d, 6, { mz: 1 }, () => (d.pitch = 1.2));
    expect(d.y).toBeGreaterThan(20);
    expect(d.y).toBeLessThanOrEqual(FPV.ceiling);
  });
  it('참호 벽에 세게 박으면 부서진다', () => {
    const d = make();
    d.launch({ x: -61, y: 1, z: 0 }, 0);
    run(d, 1);
    Object.assign(d, { x: -60, y: 0.8, z: 0.9, vx: 0, vy: 0, vz: -20, t: 2 });
    const log = run(d, 1, { mz: 1, sprint: true });
    expect(log.find((e) => e.t === 'down')).toMatchObject({ why: 'wall' });
  });
});

describe('신호', () => {
  it('멀수록 약해지고 낮게 깔리면 더 약하다', () => {
    expect(signalOf(HOME, { ...HOME, y: 8 })).toBe(1);
    expect(signalOf(HOME, { x: 15, y: 8, z: 9 })).toBeLessThan(0.75);
    expect(signalOf(HOME, { x: 15, y: 1.6, z: 9 })).toBeLessThan(signalOf(HOME, { x: 15, y: 8, z: 9 }));
    expect(signalOf(HOME, HOME, 0)).toBe(0);
  });
  it('약해지면 스스로 돌아온다', () => {
    const d = make();
    d.foes.forEach((f) => (f.hp = 0));
    d.launch(HOME, -Math.PI / 2);
    run(d, 1);
    Object.assign(d, { x: 72, y: 14, z: 9 });
    const log = run(d, 0.2, { mz: 1 });
    expect(kinds(log)).toContain('weak');
    expect(d.homing).toBe(true);
    run(d, 4, { mz: 1 });
    expect(d.x).toBeLessThan(50);
    run(d, 3, { mz: 0 });
    expect(d.homing, '세지면 조종을 돌려준다').toBe(false);
  });
  it('배터리가 다하면 신호가 0이 되어 떨어진다', () => {
    const d = make();
    d.foes.forEach((f) => (f.hp = 0));
    d.launch(HOME, 0);
    run(d, 2);
    d.battery = 0.05;
    const log = run(d, 5);
    expect(log.find((e) => e.t === 'down')).toMatchObject({ why: 'signal' });
    expect(kinds(log)).toContain('crash');
    expect(d.state).toBe('cooldown');
  });
});

describe('표적과 기폭', () => {
  const beside = (kind: 'nest' | 'squad' | 'tank', off = 3): { d: FpvDroner; f: ReturnType<typeof makeFoes>[number] } => {
    const d = make();
    const f = d.foes.find((q) => q.kind === kind)!;
    d.launch(HOME, 0);
    run(d, 0.5);
    Object.assign(d, { x: f.x, y: f.y + 1, z: f.z + off, vx: 0, vy: 0, vz: 0 }, anglesTo({ x: f.x, y: f.y + 1, z: f.z + off }, { x: f.x, y: f.y + 0.9, z: f.z }));
    d.step(DT, IDLE, solids);
    return { d, f };
  };
  it('기수 앞의 가까운 적을 표적으로 잡고 거리를 준다', () => {
    const { d, f } = beside('nest', 20);
    expect(d.target).toBeTruthy();
    expect(distTo(d, f)).toBeCloseTo(20, 0);
    expect(d.report().dist).toBeGreaterThan(0);
  });
  it('뒤에 있는 적은 잡지 않는다', () => {
    const { d } = beside('nest', 20);
    d.yaw += Math.PI;
    d.step(DT, IDLE, solids);
    expect(d.target).toBeNull();
  });
  it('8m 안에서 기폭하면 보병이 쓰러지고 가까우면 기관총좌도 부서진다', () => {
    const { d, f } = beside('nest');
    const n = d.detonate()!;
    expect(f.hp).toBe(0);
    expect(n).toBeGreaterThanOrEqual(2);
    expect(d.kills).toBe(n);
    expect(d.state).toBe('boom');
    expect(d.events.filter((e) => e.t === 'kill')).toHaveLength(n);
  });
  it('전차는 바짝 붙여 두 번 터뜨려야 한다', () => {
    const { d, f } = beside('tank', 1);
    d.detonate();
    expect(f.hp).toBeGreaterThan(0);
    run(d, FPV.boom + FPV.cooldown + 0.3);
    d.launch(HOME, 0);
    Object.assign(d, { x: f.x, y: f.y + 1, z: f.z + 1 });
    d.detonate();
    expect(f.hp).toBe(0);
  });
  it('피해는 거리에 따라 줄고 폭발 밖은 0이다', () => {
    expect(boomDamage(0)).toBe(FPV.damage);
    expect(boomDamage(7)).toBeGreaterThan(30);
    expect(boomDamage(7)).toBeLessThan(boomDamage(4));
    expect(boomDamage(FPV.blast)).toBe(0);
  });
  it('날고 있지 않으면 기폭하지 못한다', () => {
    const d = make();
    expect(d.detonate()).toBeNull();
    d.launch(HOME, 0);
    d.detonate();
    expect(d.detonate()).toBeNull();
  });
});

describe('적 사격과 추락', () => {
  it('진지 앞에 머물면 맞아 떨어진다', () => {
    const d = make();
    d.launch(HOME, 0);
    run(d, 1.3);
    const log = run(d, 20, {}, () => d.flying && Object.assign(d, { x: 6, y: 5, z: -30, vx: 0, vy: 0, vz: 0 }));
    expect(kinds(log)).toEqual(expect.arrayContaining(['shot', 'hit', 'down', 'crash']));
    expect(log.find((e) => e.t === 'down')).toMatchObject({ why: 'fire' });
  });
  it('참호 위에 있으면 쏘지 않는다', () => {
    const d = make();
    d.launch(HOME, 0);
    expect(kinds(run(d, 4))).not.toContain('shot');
  });
  it('세 번 맞으면 비틀거리며 떨어져 땅에서 터진다', () => {
    const d = make();
    d.launch(HOME, 0);
    run(d, 1);
    d.y = 9;
    d.damage(2);
    expect(d.state).toBe('flying');
    d.damage(1);
    expect(d.state).toBe('crash');
    expect(d.watching, '떨어지는 동안 화면은 드론에 있다').toBe(true);
    const log = run(d, 3);
    const crash = log.find((e) => e.t === 'crash')!;
    expect(crash).toBeTruthy();
    expect((crash as { at: { y: number } }).at.y).toBeLessThan(DEPTH + 0.3);
  });
});

describe('다시 띄우기', () => {
  it('기폭하고 8초를 쉰 뒤에 다시 띄운다', () => {
    const d = make();
    d.launch(HOME, 0);
    run(d, 1);
    d.detonate();
    run(d, FPV.boom + 0.1);
    expect(d.state).toBe('cooldown');
    expect(d.cooldown).toBeGreaterThan(7.5);
    expect(d.launch(HOME, 0)).toBe(false);
    const log = run(d, FPV.cooldown + 0.1);
    expect(kinds(log)).toContain('ready');
    expect(d.launch(HOME, 0)).toBe(true);
    expect(d.available).toBe(0);
  });
  it('두 대를 다 쓰면 더 띄우지 못한다', () => {
    const d = make();
    for (let i = 0; i < 2; i++) {
      expect(d.launch(HOME, 0)).toBe(true);
      d.detonate();
      run(d, FPV.boom + FPV.cooldown + 0.3);
    }
    expect(d.state).toBe('ready');
    expect(d.launch(HOME, 0)).toBe(false);
  });
  it('getState에 싣는 칸이 모두 있다', () => {
    expect(Object.keys(make().report())).toEqual(expect.arrayContaining(['available', 'state', 'x', 'y', 'z', 'dist', 'hp', 'signal', 'cooldown', 'kills', 'target']));
  });
  it.each(['ready', 'flying', 'boom', 'cooldown'])('상태 %s를 거친다', (want) => {
    const d = make();
    const seen = new Set<string>([d.state]);
    d.launch(HOME, 0);
    run(d, 1, {}, () => seen.add(d.state));
    d.detonate();
    run(d, FPV.boom + 1, {}, () => seen.add(d.state));
    expect(seen.has(want)).toBe(true);
  });
});
