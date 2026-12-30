import { describe, expect, it } from 'vitest';
import { CLIFF, SHORE } from '../src/core/landmap';
import { HALF_X, HALF_Z } from '../src/core/layout';
import {
  aimAt, flatDist, flightTime, groundAt, impactAt, levelAt, MAX_CRATERS, missBy, NAVAL, Naval, navalDamage, shellAt, spotting, type NavalEvent,
} from '../src/core/naval';
import { coast } from './coast';

const defs = coast.coast!.pillboxes;
const make = (): Naval => Object.assign(new Naval(defs, coast.solids), { calm: true });
const by = (n: Naval, id: string) => n.targets.find((t) => t.id === id)!;
/** sec초를 굴리며 일어난 일을 모은다 */
const roll = (n: Naval, sec: number): NavalEvent[] => {
  for (let i = 0; i < Math.round(sec * 60); i++) n.step(1 / 60);
  return n.events.splice(0);
};
/** 그 자리에 쏘고 탄착과 재장전까지 기다린다 */
const shoot = (n: Naval, x: number, z: number): NavalEvent[] => (n.fire({ x, z }), roll(n, NAVAL.reload + 0.1));
const impactOf = (ev: NavalEvent[]) => ev.find((e): e is Extract<NavalEvent, { t: 'impact' }> => e.t === 'impact')!;

describe('함포 재장전', () => {
  it('한 번에 한 발, 3.2초 뒤에야 다시 쏜다', () => {
    const n = make();
    expect(n.ready).toBe(true);
    expect(n.fire()).toBe(true);
    expect(n.reload).toBe(3.2);
    expect(n.fire()).toBe(false);
    roll(n, 3.1);
    expect(n.fire()).toBe(false);
    roll(n, 0.2);
    expect(n.fire()).toBe(true);
    expect(n.fired).toBe(2);
  });
  it('장전이 끝나는 순간을 한 번만 알린다', () => {
    const n = make();
    n.fire({ x: -100, z: 0 });
    expect(roll(n, 6).filter((e) => e.t === 'ready')).toHaveLength(1);
  });
});

describe('함포 비행 시간', () => {
  it('0.55초에서 0.9초 사이에서 거리에 비례한다', () => {
    const [near, far] = NAVAL.range;
    expect(flightTime(near)).toBeCloseTo(0.55);
    expect(flightTime(far)).toBeCloseTo(0.9);
    expect(flightTime((near + far) / 2)).toBeCloseTo(0.725);
    expect(flightTime(10)).toBeCloseTo(0.55);
    expect(flightTime(999)).toBeCloseTo(0.9);
  });
  it('가까운 토치카가 절벽 위 토치카보다 먼저 맞는다', () => {
    const n = make();
    const sec = (id: string): number => flightTime(flatDist(NAVAL.eye, by(n, id)));
    expect(sec('P1')).toBeLessThan(sec('P3'));
    for (const id of ['P1', 'P2', 'P3']) expect(sec(id)).toBeGreaterThan(0.55);
  });
  it('그 시간이 지나야 탄착한다', () => {
    const n = make();
    n.fire({ x: -30, z: 0 });
    const { total } = n.shells[0]!;
    expect(roll(n, total - 0.1).some((e) => e.t === 'impact')).toBe(false);
    expect(n.shells).toHaveLength(1);
    expect(roll(n, 0.2).some((e) => e.t === 'impact')).toBe(true);
    expect(n.shells).toHaveLength(0);
  });
  it('포탄은 포구에서 솟아 탄착점에 내려앉는 포물선을 그린다', () => {
    const s = { x: -5, y: 0, z: 20, ground: 'dirt', left: 0.7, total: 0.7 } as const;
    expect(shellAt(s)).toMatchObject(NAVAL.muzzle);
    const mid = shellAt({ ...s, left: 0.35 });
    expect(mid.y).toBeGreaterThan(NAVAL.muzzle.y);
    const end = shellAt({ ...s, left: 0 });
    expect([end.x, end.y, end.z]).toEqual([-5, 0, 20]);
  });
});

describe('함포 조준', () => {
  it('구축함은 해안선에서 130~170m 떨어진 바다 위, 수면에서 14~18m 높이다', () => {
    expect(SHORE - NAVAL.eye.x).toBeGreaterThanOrEqual(130);
    expect(SHORE - NAVAL.eye.x).toBeLessThanOrEqual(170);
    expect(NAVAL.eye.y).toBeGreaterThanOrEqual(14);
    expect(NAVAL.eye.y).toBeLessThanOrEqual(18);
  });
  it('정동을 중심으로 정해진 폭 안에서만 돈다', () => {
    const n = make();
    n.aim(9, 9);
    expect(n.yaw).toBeLessThanOrEqual(-Math.PI / 2 + NAVAL.yaw + 1e-9);
    expect(n.pitch).toBe(NAVAL.pitch[1]);
    n.aim(-Math.PI / 2 - 1, -9);
    expect(n.yaw).toBeCloseTo(-Math.PI / 2 - NAVAL.yaw);
    expect(n.pitch).toBe(NAVAL.pitch[0]);
  });
  it.each(['P1', 'P2', 'P3'])('%s는 조준 범위 안이고, 똑바로 겨누면 직격 거리에 떨어진다', (id) => {
    const n = make();
    const t = by(n, id);
    const a = aimAt(t);
    n.aim(a.yaw, a.pitch);
    expect(n.yaw).toBeCloseTo(a.yaw);
    expect(n.pitch).toBeCloseTo(a.pitch);
    expect(missBy(t, n.impact)).toBeLessThanOrEqual(NAVAL.direct.r);
  });
  it('바다 경계의 보이지 않는 벽에 걸리지 않고 해변까지 닿는다', () => {
    const a = aimAt({ x: -47, y: 0, z: 9 });
    const p = impactAt(a.yaw, a.pitch, make()['solids']);
    expect(p.x).toBeCloseTo(-47, 0);
    expect(p.ground).toBe('sand');
  });
  it('하늘을 겨누면 사거리 끝에 떨어진다', () => {
    const p = impactAt(-Math.PI / 2, 0.03, []);
    expect(flatDist(NAVAL.eye, p)).toBeCloseTo(NAVAL.range[1]);
    expect(p.y).toBe(CLIFF.y);
  });
  it('요동은 1.5m 안에서만 탄착점을 흔든다', () => {
    const n = new Naval(defs, coast.solids);
    const a = aimAt(by(n, 'P1'));
    n.aim(a.yaw, a.pitch);
    const hits = Array.from({ length: 200 }, () => (n.step(0.05), missBy(by(n, 'P1'), n.impact)));
    expect(Math.max(...hits)).toBeLessThanOrEqual(NAVAL.direct.r);
  });
  it('바다·모래·흙과 절벽 위 높이를 가린다', () => {
    expect([-100, -30, 10].map(groundAt)).toEqual(['water', 'sand', 'dirt']);
    expect([levelAt(0), levelAt(CLIFF.x + 5)]).toEqual([0, CLIFF.y]);
  });
  it('빗나간 만큼 멀리와 오른쪽을 재서 알려 준다', () => {
    const n = make();
    const t = by(n, 'P1');
    expect(spotting(t, { x: t.x + 12, z: t.z }).over).toBeGreaterThan(10);
    expect(spotting(t, { x: t.x - 12, z: t.z }).over).toBeLessThan(-10);
    // 동쪽을 볼 때 오른쪽은 남쪽(+z)이다
    expect(spotting(t, { x: t.x, z: t.z + 12 }).right).toBeGreaterThan(10);
  });
});

describe('함포 피해', () => {
  it('직격 4.5m는 60, 근접 9m는 30, 그 밖은 0이다', () => {
    expect([0, 4.5, 4.6, 9, 9.1].map(navalDamage)).toEqual([60, 60, 30, 30, 0]);
  });
  it('토치카는 셋, 맵의 자리 그대로이고 저마다 체력 100이다', () => {
    const n = make();
    expect(n.targets.map((t) => t.id)).toEqual(['P1', 'P2', 'P3']);
    n.targets.forEach((t, i) => {
      const { solid } = defs[i]!;
      expect(t).toMatchObject({ hp: 100, destroyed: false, x: (solid.x0 + solid.x1) / 2, z: (solid.z0 + solid.z1) / 2 });
    });
  });
  it('직격 두 발이면 부서진다', () => {
    const n = make();
    const t = by(n, 'P1');
    expect(impactOf(shoot(n, t.x, t.z))).toMatchObject({ direct: true, broke: false });
    expect(t).toMatchObject({ hp: 40, hits: 1, destroyed: false });
    expect(impactOf(shoot(n, t.x, t.z))).toMatchObject({ direct: true, broke: true });
    expect(t).toMatchObject({ hp: 0, hits: 2, destroyed: true });
  });
  it('근접탄은 네 발이 든다', () => {
    const n = make();
    const t = by(n, 'P2');
    for (let i = 0; i < 3; i++) expect(impactOf(shoot(n, t.x - 7, t.z)).direct).toBe(false);
    expect(t.hp).toBe(10);
    shoot(n, t.x - 7, t.z);
    expect(t.destroyed).toBe(true);
  });
  it('빗나가면 아무도 다치지 않고 명중으로 세지 않는다', () => {
    const n = make();
    expect(impactOf(shoot(n, 10, 0)).target).toBeNull();
    expect(n).toMatchObject({ fired: 1, hits: 0 });
    expect(n.targets.every((t) => t.hp === 100)).toBe(true);
  });
  it('이미 부서진 토치카는 명중으로 세지 않는다', () => {
    const n = make();
    const t = by(n, 'P1');
    for (let i = 0; i < 3; i++) shoot(n, t.x, t.z);
    expect(n).toMatchObject({ fired: 3, hits: 2 });
  });
  it('절벽 아래를 때리면 위에 있는 토치카까지는 닿지 않는다', () => {
    const t = by(make(), 'P3');
    expect(missBy(t, { x: 39.9, y: 0, z: t.z })).toBeGreaterThan(missBy(t, { x: 40, y: 6, z: t.z }));
  });
});

describe('통로 개방', () => {
  it('셋이 모두 부서져야 열리고, 한 번만 알린다', () => {
    const n = make();
    const all: NavalEvent[] = [];
    for (const t of n.targets) {
      expect(n.corridorOpen).toBe(false);
      for (let i = 0; i < 2; i++) all.push(...shoot(n, t.x, t.z));
    }
    expect(n.corridorOpen).toBe(true);
    expect(n.left).toBe(0);
    all.push(...shoot(n, 0, 0));
    expect(all.filter((e) => e.t === 'open')).toHaveLength(1);
  });
  it('한 번에 끝내는 훅도 같은 규칙으로 부순다', () => {
    const n = make();
    n.complete();
    expect(n).toMatchObject({ corridorOpen: true, fired: 6, hits: 6 });
    expect(n.events.filter((e) => e.t === 'open')).toHaveLength(1);
    expect(n.craters).toHaveLength(6);
  });
});

describe('탄흔과 잔해', () => {
  it('땅에 떨어진 자리만 탄흔으로 남기고 땅의 종류를 적는다', () => {
    const n = make();
    shoot(n, -90, 5);
    expect(n.craters).toHaveLength(0);
    shoot(n, -30, 6);
    shoot(n, 12, -4);
    expect(n.craters).toMatchObject([{ x: -30, z: 6, kind: 'sand' }, { x: 12, z: -4, kind: 'dirt' }]);
    expect(n.craters.every((c) => c.r > 1)).toBe(true);
  });
  it('맵 밖에는 남기지 않는다', () => {
    const n = make();
    shoot(n, HALF_X + 5, 0);
    shoot(n, 0, HALF_Z + 5);
    expect(n.craters).toHaveLength(0);
  });
  it('오래된 것부터 지워 정해진 수를 넘지 않는다', () => {
    const n = make();
    for (let i = 0; i < MAX_CRATERS + 3; i++) shoot(n, -30 + i * 0.5, 0);
    expect(n.craters).toHaveLength(MAX_CRATERS);
    expect(n.craters[0]!.x).toBeCloseTo(-28.5);
  });
  it('보병 전장에 넘기는 잔해는 토치카마다 하나, 부순 것만 표시한다', () => {
    const n = make();
    const t = by(n, 'P2');
    shoot(n, t.x, t.z);
    shoot(n, t.x, t.z);
    expect(n.wrecks).toEqual(n.targets.map(({ id, x, z }) => ({ id, x, z, destroyed: id === 'P2' })));
  });
});
