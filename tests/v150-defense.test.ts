import { describe, expect, it } from 'vitest';
import { DEF, Defense, FOE, WAVES, type DefenseEvent, type WaveNo } from '../src/core/defense';
import { mulberry32 } from '../src/core/math';

const DT = 1 / 30;
function run(d: Defense, until: () => boolean, max = 60, each: () => void = () => {}): DefenseEvent[] {
  const log: DefenseEvent[] = [];
  for (let t = 0; t < max && !until(); t += DT) {
    each();
    d.step(DT);
    log.push(...d.events.splice(0));
  }
  return log;
}
/** 급한 표적의 앞을 겨눠 쏘고, 포탄이 떨어질 때는 숨는다 */
function gunner(seed: number, play: { shoot?: boolean; hide?: boolean; sam?: boolean }): Defense {
  const d = new Defense(mulberry32(seed));
  run(d, () => d.over, 200, () => {
    const f = d.focus;
    const lead = f && d.lead(f);
    if (lead) d.aim(Math.atan2(-lead.x, -lead.z), Math.atan2(lead.y - DEF.eye.y, Math.hypot(lead.x, lead.z)));
    d.trigger = !!play.shoot && !!lead;
    d.hide(!!play.hide && !!f && f.flight - f.t < 1 && Math.hypot(f.to.x, f.to.z) < DEF.near);
    if (play.sam && d.wave === 2 && f && f.kind === 'ballistic') d.intercept();
  });
  return d;
}

describe('공습 방어: 세 파도', () => {
  it('포탄, 미사일, 드론 편대가 차례로 온다', () => {
    expect(WAVES.map((w) => w.name)).toEqual(['포탄', '미사일', '자폭 드론 편대']);
    expect(new Set(WAVES[1].kinds)).toEqual(new Set(['cruise', 'ballistic']));
    expect(WAVES[2].kinds.every((k) => k === 'drone')).toBe(true);
  });
  it('첫 파도와 함께 사이렌이 한 번 울린다', () => {
    const d = new Defense(mulberry32(1));
    const log = run(d, () => d.wave === 1, 5);
    expect(log.map((e) => e.t)).toEqual(expect.arrayContaining(['siren', 'wave']));
    d.jump(2);
    expect(run(d, () => d.wave === 2, 5).some((e) => e.t === 'siren')).toBe(false);
    expect(d.siren).toBe(true);
  });
  it.each([1, 2, 3] as const)('%i파도부터 시작할 수 있다', (no) => {
    const d = new Defense(mulberry32(2), no);
    run(d, () => d.state === 'wave', 5);
    expect(d.wave).toBe(no);
    expect(d.left).toBe(WAVES[no - 1]!.kinds.length);
  });
  it('막아 내면 쉬었다가 다음 파도가 오고, 셋을 막으면 이긴다', () => {
    const d = new Defense(mulberry32(3));
    const cleared: WaveNo[] = [];
    for (let i = 0; i < 3; i++) {
      run(d, () => d.state === 'wave', 10);
      d.clearWave();
      cleared.push(...d.events.splice(0).flatMap((e) => (e.t === 'clear' ? [e.no] : [])));
    }
    expect(cleared).toEqual([1, 2, 3]);
    expect([d.state, d.siren, d.results]).toEqual(['won', false, ['won', 'won', 'won']]);
    expect(d.clearWave()).toBe(false);
  });
  it('쉬는 동안 몸을 추스르고 요격탄을 채운다', () => {
    const d = new Defense(mulberry32(4));
    run(d, () => d.state === 'wave', 5);
    d.hurt(60);
    d.sams = 1;
    d.clearWave();
    expect([d.hp, d.sams]).toEqual([65, 3]);
  });
});

describe('대공포', () => {
  it('포신은 겨눈 곳으로 돌아가되 순간이동하지 않는다', () => {
    const d = new Defense(mulberry32(1));
    d.aim(1, 0.8);
    d.step(DT);
    expect(d.yaw).toBeGreaterThan(0);
    expect(d.yaw).toBeLessThan(0.5);
    run(d, () => d.time > 1.5);
    expect(d.yaw).toBeCloseTo(1, 2);
  });
  it('돌아가는 각과 고각에 한도가 있다', () => {
    const d = new Defense(mulberry32(1));
    d.aim(3, 3);
    expect(d.want).toEqual({ yaw: DEF.yaw, pitch: DEF.pitch.max });
  });
  it('오래 쏘면 과열돼 멈추고, 식으면 다시 쏜다', () => {
    const d = new Defense(mulberry32(2));
    d.trigger = true;
    expect(run(d, () => d.overheated, 20).some((e) => e.t === 'overheat')).toBe(true);
    const { shots } = d;
    d.step(DT);
    expect(d.shots).toBe(shots);
    expect(run(d, () => !d.overheated, 20).some((e) => e.t === 'cooled')).toBe(true);
    run(d, () => d.shots > shots, 1);
    expect(d.shots).toBeGreaterThan(shots);
  });
  it('앞을 겨눠 쏘면 표적이 떨어진다', () => {
    const d = gunner(5, { shoot: true, hide: true, sam: true });
    expect(d.downed).toBeGreaterThan(20);
    expect(d.shots).toBeGreaterThan(100);
  });
});

describe('요격탄', () => {
  it('노리는 것이 없으면 쏘지 않고, 쏘면 하나 준다', () => {
    const d = new Defense(mulberry32(1), 2);
    expect(d.intercept()).toBe(false);
    run(d, () => d.foes.length > 0, 6);
    expect(d.intercept()).toBe(true);
    expect(d.sams).toBe(DEF.sam.count - 1);
    expect(d.intercept()).toBe(false);
  });
  it('쏜 요격탄이 미사일을 잡는다', () => {
    const d = new Defense(mulberry32(2), 2);
    run(d, () => d.foes.length > 0, 6);
    d.intercept();
    run(d, () => d.bySam > 0, 8);
    expect(d.bySam).toBe(1);
  });
});

describe('엄폐', () => {
  it('들어가는 데 시간이 걸리고, 숨은 동안에는 쏘지 못한다', () => {
    const d = new Defense(mulberry32(1));
    d.trigger = true;
    d.hide(true);
    d.step(DT);
    expect(d.covered).toBe(false);
    run(d, () => d.covered, 2);
    expect(d.covered).toBe(true);
    const { shots } = d;
    run(d, () => d.time > 2);
    expect(d.shots).toBe(shots);
  });
  it('곁에 떨어지면 다치고, 숨어 있으면 거의 다치지 않는다', () => {
    const hurt = (cover: boolean): number => {
      let sum = 0;
      for (const seed of [1, 2, 3, 4]) {
        const d = new Defense(mulberry32(seed));
        d.hide(cover);
        run(d, () => d.state === 'rest' || d.over, 40);
        sum += DEF.hp - d.hp;
      }
      return sum;
    };
    const [open, hidden] = [hurt(false), hurt(true)];
    expect(open).toBeGreaterThan(60);
    expect(hidden).toBeLessThan(open * 0.2);
  });
  it('떨어진 자리에 구덩이가 남는다', () => {
    const d = new Defense(mulberry32(6));
    d.hide(true);
    const log = run(d, () => d.leaked >= 5, 40);
    expect(d.craters.length).toBe(5);
    expect(log.filter((e) => e.t === 'impact')).toHaveLength(5);
  });
});

describe('방어의 승패', () => {
  it('아무것도 하지 않으면 진다', () => {
    for (const seed of [1, 2, 3, 4, 5]) expect(gunner(seed, {}).state).toBe('lost');
  });
  it('쏘고 숨고 요격하면 대부분 이긴다', () => {
    const won = Array.from({ length: 10 }, (_, i) => gunner(60 + i, { shoot: true, hide: true, sam: true }).state).filter((s) => s === 'won').length;
    expect(won).toBeGreaterThanOrEqual(8);
  });
  it('안내대로 숨어서 포탄을 넘기면 진지가 넉넉히 남는다', () => {
    const d = new Defense(mulberry32(3));
    d.hide(true);
    run(d, () => d.state === 'rest' || d.over, 40);
    expect(d.state).toBe('rest');
    expect(d.base).toBeGreaterThan(80);
  });
  it('표적은 모두 피해를 주고, 미사일이 가장 아프다', () => {
    expect(Object.values(FOE).every((f) => f.base > 0 && f.body > 0)).toBe(true);
    expect(FOE.ballistic.base).toBeGreaterThan(FOE.drone.base);
  });
});
