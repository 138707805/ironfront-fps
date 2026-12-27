import { describe, expect, it } from 'vitest';
import { AA, AntiAir, leadPoint, PLANES, streakBonus, velocityOf, WAVES, type AAEvent, type Plane } from '../src/core/aa';
import { buildLanding } from '../src/core/landmap';
import { mulberry32, yawTo } from '../src/core/math';
import { START_TICKETS } from '../src/core/conquest';

const make = (tickets = 200, seed = 7): AntiAir => new AntiAir(tickets, mulberry32(seed));
const roll = (a: AntiAir, sec: number, each?: () => void): AAEvent[] => {
  const out: AAEvent[] = [];
  for (let i = 0; i < Math.round(sec * 60); i++) {
    each?.();
    a.step(1 / 60);
    out.push(...a.events.splice(0));
  }
  return out;
};
const count = (ev: AAEvent[], t: AAEvent['t']): number => ev.filter((e) => e.t === t).length;
/** 마지막 편대까지 지난 것으로 쳐, 직접 띄운 기체만 본다 */
const range = (): AntiAir => Object.assign(make(), { wave: WAVES.length, rest: 1e9 });
/** 표적의 예측점을 겨눈다 */
const track = (a: AntiAir): void => {
  const p = a.focus;
  const l = p && a.leadOf(p);
  const e = a.eye;
  if (l) a.aim(yawTo(l.x - e.x, l.z - e.z), Math.atan2(l.y - e.y, Math.hypot(l.x - e.x, l.z - e.z)));
  // 과열 직전에 손을 떼고, 충분히 식으면 다시 쏜다
  a.trigger = !!l && l.t < AA.life && (a.trigger ? a.heat < 90 : a.heat < 40);
};

describe('대공포 연사와 과열', () => {
  it('초당 10발을 두 총열로 번갈아 쏜다', () => {
    const a = range();
    a.trigger = true;
    const ev = roll(a, 1).filter((e) => e.t === 'shot');
    expect(ev.length).toBeGreaterThanOrEqual(10);
    expect(ev.length).toBeLessThanOrEqual(11);
    ev.slice(1).forEach((e, i) => expect(e.side).toBe(-ev[i]!.side));
    expect(a.shotsFired).toBe(ev.length);
  });
  it('쏘는 동안 오르고, 쉬면 0까지 식는다', () => {
    const a = range();
    a.trigger = true;
    roll(a, 2);
    const hot = a.heat;
    expect(hot).toBeGreaterThan(30);
    a.trigger = false;
    roll(a, 0.5);
    expect(a.heat).toBeCloseTo(hot - AA.cool / 2, 0);
    roll(a, 5);
    expect(a.heat).toBe(0);
  });
  it('100%에 닿으면 2.5초 동안 쏘지 못하고, 식은 뒤 다시 쏜다', () => {
    const a = range();
    a.trigger = true;
    let sec = 0;
    while (!a.overheated && sec < 20) (roll(a, 0.1), (sec += 0.1));
    expect(sec).toBeGreaterThan(3);
    expect(sec).toBeLessThan(6);
    expect(a.firing).toBe(false);
    const shots = a.shotsFired;
    expect(count(roll(a, 2.3), 'shot')).toBe(0);
    expect(a.shotsFired).toBe(shots);
    const ev = roll(a, 0.5);
    expect(count(ev, 'cooled')).toBe(1);
    expect(count(ev, 'shot')).toBeGreaterThan(0);
  });
  it('과열은 한 번만 알린다', () => {
    const a = range();
    a.trigger = true;
    expect(count(roll(a, 6), 'overheat')).toBe(1);
  });
  it('위아래 5°~85°에서 멈추고 옆으로는 한 바퀴를 돈다', () => {
    const a = make();
    a.aim(0, 9);
    expect(a.pitch).toBeCloseTo((85 * Math.PI) / 180);
    a.aim(0, -9);
    expect(a.pitch).toBeCloseTo((5 * Math.PI) / 180);
    a.aim(Math.PI * 1.5, 1);
    expect(a.yaw).toBeCloseTo(-Math.PI / 2);
  });
});

describe('리드 계산', () => {
  const o = { x: 0, y: 0, z: 0 };
  it('멈춘 표적은 그 자리를 겨눈다', () => {
    expect(leadPoint(o, { x: 190, y: 0, z: 0 }, o, 190)).toEqual({ x: 190, y: 0, z: 0, t: 1 });
  });
  it('탄과 표적이 같은 때 같은 자리에 닿는다', () => {
    const p = { x: 120, y: 60, z: -80 };
    const v = { x: -40, y: -6, z: 30 };
    const l = leadPoint(o, p, v, AA.speed)!;
    expect(Math.hypot(l.x, l.y, l.z) / AA.speed).toBeCloseTo(l.t);
    expect(l.x).toBeCloseTo(p.x + v.x * l.t);
  });
  it('가로지르는 표적은 앞을, 다가오는 표적은 가까운 쪽을 겨눈다', () => {
    expect(leadPoint(o, { x: 100, y: 0, z: 0 }, { x: 0, y: 0, z: 50 }, 190)!.z).toBeGreaterThan(20);
    expect(leadPoint(o, { x: 100, y: 0, z: 0 }, { x: -50, y: 0, z: 0 }, 190)!.x).toBeLessThan(100);
  });
  it('탄보다 빨리 달아나는 표적은 답이 없다', () => {
    expect(leadPoint(o, { x: 100, y: 0, z: 0 }, { x: 200, y: 0, z: 0 }, 190)).toBeNull();
  });
  it('화면 가운데에 가까운 기체를 고르되, 내리꽂는 기체를 앞세운다', () => {
    const a = range();
    const [near, off] = [a.spawn('raider'), a.spawn('diver')];
    Object.assign(near, { x: -120, y: 40, z: 0 });
    Object.assign(off, { x: -120, y: 40, z: -30 });
    a.aim(Math.PI / 2, 0.3);
    expect(a.focus).toBe(near);
    off.state = 'dive';
    expect(a.focus).toBe(off);
    expect(a.diving).toBe(off);
  });
});

describe('적 공격기의 비행', () => {
  it('편대는 4, 5, 6기이고 모두 15기다', () => {
    expect(WAVES.map((w) => w.planes.length)).toEqual([4, 5, 6]);
    expect(make().total).toBe(15);
  });
  it('편대마다 급강하 폭격기가 1~2기 섞인다', () => {
    for (const w of WAVES) {
      const n = w.planes.filter((k) => k === 'diver').length;
      expect(n).toBeGreaterThanOrEqual(1);
      expect(n).toBeLessThanOrEqual(2);
    }
  });
  it('먼 바다 위에서 나타나 진지 쪽으로 날아온다', () => {
    const a = make();
    const ev = roll(a, 1);
    expect(ev.find((e) => e.t === 'wave')).toMatchObject({ no: 1, count: 4 });
    const far = (p: Plane): number => Math.hypot(p.x - AA.post.x, p.z - AA.post.z);
    const before = a.planes.map(far);
    expect(Math.min(...before)).toBeGreaterThan(300);
    expect(a.planes.every((p) => p.x < -200 && p.y > 40)).toBe(true);
    roll(a, 3);
    a.planes.forEach((p, i) => expect(far(p)).toBeLessThan(before[i]!));
  });
  it('속도와 고도를 지키며 전장 위를 떠나지 않는다', () => {
    const a = make(1e6);
    roll(a, 90, () => {
      for (const p of a.alive) {
        expect(p.y).toBeGreaterThan(8);
        expect(Math.hypot(p.x - AA.post.x, p.z - AA.post.z)).toBeLessThan(470);
        if (p.state === 'cruise') expect(Math.hypot(p.vx, p.vy, p.vz)).toBeCloseTo(PLANES[p.kind].speed, 0);
      }
    });
  });
  it('폭격기만 내리꽂고, 폭탄을 놓은 뒤 다시 솟는다', () => {
    const a = range();
    const [d, r] = [a.spawn('diver'), a.spawn('raider')];
    const ev = roll(a, 12);
    expect(ev.find((e) => e.t === 'dive')).toMatchObject({ plane: d });
    expect(count(ev, 'release')).toBeGreaterThanOrEqual(1);
    expect(r.bombs).toBe(0);
    expect(d.bombs).toBeLessThan(PLANES.diver.bombs);
    expect(d.y).toBeGreaterThan(30);
  });
  it('경고와 폭탄이 터질 때까지 3초 넘는 틈이 있다', () => {
    const a = range();
    a.spawn('diver');
    let [dive, bomb] = [0, 0];
    roll(a, 12, () => {
      if (!dive && a.planes[0]!.state === 'dive') dive = a.time;
      if (!bomb && a.tickets < 200) bomb = a.time;
    });
    expect(bomb - dive).toBeGreaterThan(3);
  });
});

describe('폭탄과 실패', () => {
  it('한 발에 아군 티켓 10~15장을 잃는다', () => {
    const a = range();
    a.spawn('diver');
    const ev = roll(a, 40).filter((e) => e.t === 'bomb');
    expect(ev).toHaveLength(PLANES.diver.bombs);
    for (const e of ev) {
      expect(e.loss).toBeGreaterThanOrEqual(10);
      expect(e.loss).toBeLessThanOrEqual(15);
    }
    expect(a.tickets).toBe(200 - ev.reduce((n, e) => n + e.loss, 0));
  });
  it('손을 놓고 있어도 받은 피해는 200을 넘지 못한다', () => {
    const most = WAVES.flatMap((w) => w.planes).reduce((n, k) => n + PLANES[k].bombs * AA.bomb[1], 0);
    expect(most).toBeLessThan(START_TICKETS);
  });
  it('적게 남은 채로 앉으면 최소한은 채워 준다', () => {
    expect(make(3).tickets).toBe(AA.floor);
    expect(make(120).tickets).toBe(120);
  });
  it('티켓이 0이 되면 실패하고 총이 멈춘다', () => {
    const a = Object.assign(range(), { tickets: 9, trigger: true });
    a.spawn('diver');
    const ev = roll(a, 14);
    expect(count(ev, 'fail')).toBe(1);
    expect(a).toMatchObject({ failed: true, done: false, tickets: 0, firing: false });
  });
});

describe('격추와 점수', () => {
  it('맞히면 25점, 떨어뜨리면 100점을 더한다', () => {
    const a = range();
    const p = a.spawn('raider');
    a.hurt(p, 20);
    expect(a.score).toBe(25);
    expect(p).toMatchObject({ hp: 40, alive: true });
    a.hurt(p, 40);
    expect(a.score).toBe(25 + 25 + 100);
    expect(p).toMatchObject({ hp: 0, alive: false, state: 'falling' });
    a.hurt(p, 40);
    expect(a.score).toBe(150);
  });
  it('이어서 떨어뜨리면 단계마다 보너스가 붙고, 틈이 길면 끊긴다', () => {
    expect([1, 2, 3, 4].map(streakBonus)).toEqual([0, 50, 100, 150]);
    const a = range();
    for (let i = 0; i < 4; i++) a.spawn();
    a.shootDown(3);
    expect(a).toMatchObject({ streak: 3, bestStreak: 3, score: 3 * 125 + 150 });
    roll(a, AA.streak.gap + 0.5);
    a.shootDown(1);
    expect(a).toMatchObject({ streak: 1, bestStreak: 3 });
  });
  it('내리꽂던 기체를 떨어뜨리면 구해 냈다고 알린다', () => {
    const a = range();
    const p = a.spawn('diver');
    while (p.state !== 'dive') a.step(1 / 60);
    a.events.length = 0;
    a.shootDown();
    expect(a.events.find((e) => e.t === 'kill')).toMatchObject({ saved: true, streak: 1 });
    expect(count(roll(a, 10), 'bomb')).toBe(0);
  });
  it('떨어지는 기체는 돌며 내려가 물이나 땅에 부딪힌다', () => {
    const a = range();
    const p = a.spawn();
    const v = { ...velocityOf(p) };
    a.shootDown();
    roll(a, 0.5);
    expect(yawTo(p.vx, p.vz)).not.toBeCloseTo(yawTo(v.x, v.z), 1);
    const crash = roll(a, 8).find((e) => e.t === 'crash')!;
    expect(crash).toMatchObject({ water: p.x < -50 });
    expect(p.state).toBe('gone');
  });
  it('예측점을 겨눠 쏘면 실제로 맞는다', () => {
    const a = range();
    a.spawn('raider');
    roll(a, 8, () => track(a));
    expect(a.kills).toBe(1);
    expect(a.accuracy).toBeGreaterThan(0.1);
  });
  it('기체의 지금 자리를 겨누면 거의 맞지 않는다', () => {
    const a = range();
    const p = a.spawn('raider');
    // 가로지르게 세운다
    Object.assign(p, { x: -140, y: 50, z: -100, vx: 0, vy: 0, vz: 52, tx: -140, ty: 50, tz: 900 });
    a.trigger = true;
    roll(a, 2, () => a.aim(yawTo(p.x - a.eye.x, p.z - a.eye.z), Math.atan2(p.y - a.eye.y, Math.hypot(p.x - a.eye.x, p.z - a.eye.z))));
    expect(a.kills).toBe(0);
  });
});

describe('편대 진행', () => {
  it('편대가 비면 2초 뒤에 다음 편대가 온다', () => {
    const a = make();
    roll(a, 1);
    a.shootDown(9);
    expect(a.kills).toBe(4);
    expect(count(roll(a, 1.8), 'wave')).toBe(0);
    expect(roll(a, 0.5).find((e) => e.t === 'wave')).toMatchObject({ no: 2, count: 5 });
  });
  it('세 편대를 모두 떨어뜨리면 끝난다', () => {
    const a = make();
    const ev = roll(a, 30, () => a.shootDown(9));
    expect(ev.filter((e) => e.t === 'wave').map((e) => e.no)).toEqual([1, 2, 3]);
    expect(count(ev, 'done')).toBe(1);
    expect(a).toMatchObject({ done: true, failed: false, kills: 15 });
  });
  it('한 번에 끝내는 훅도 열다섯 기를 모두 센다', () => {
    const a = make();
    a.complete();
    expect(a).toMatchObject({ done: true, kills: 15, wave: 3 });
  });
  it('사람만큼 겨누는 사수면 티켓을 남기고 이긴다', () => {
    const a = make(150);
    roll(a, 240, () => !a.over && track(a));
    expect(a.done).toBe(true);
    expect(a.tickets).toBeGreaterThan(60);
  });
  it('끝난 뒤에는 폭탄도 편대도 더 오지 않는다', () => {
    const a = make();
    a.complete();
    a.events.length = 0;
    const ev = roll(a, 10);
    expect(count(ev, 'wave') + count(ev, 'bomb') + count(ev, 'shot')).toBe(0);
  });
});

describe('대공포 진지', () => {
  it('둘레 5m 안에 다른 구조물이나 철조망이 없다', () => {
    const map = buildLanding();
    const gap = (q: { x0: number; x1: number; z0: number; z1: number }): number =>
      Math.hypot(Math.max(q.x0 - AA.post.x, 0, AA.post.x - q.x1), Math.max(q.z0 - AA.post.z, 0, AA.post.z - q.z1));
    expect(Math.min(...[...map.solids.filter((s) => s.y1 < 40), ...map.coast!.wires].map(gap))).toBeGreaterThan(5);
  });
});
