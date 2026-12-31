import { describe, expect, it } from 'vitest';
import { Bomber, BOMBER_TOTAL, crosses, FRIENDLY, MATES, type BomberEvent } from '../src/core/bomber';
import { recordRows10, record10, stageScore10 } from '../src/core/campaign10';
import { angleOf, gap, leadOf } from '../src/core/flight';
import { POSTS, WING, WingGunners, type WingEvent } from '../src/core/gunners';
import { dirFromAngles, mulberry32, wrapAngle, type Vec3 } from '../src/core/math';
import html from '../index.html?raw';
import front from '../src/missions/bomber.ts?raw';

const armed = (seed = 1): { b: Bomber; w: WingGunners } => {
  const b = new Bomber(mulberry32(seed));
  const w = (b.gunners = new WingGunners(mulberry32(seed + 40)));
  return { b, w };
};
const run = (b: Bomber, sec: number, each: (wing: WingEvent[], ev: BomberEvent[]) => void = () => {}): void => {
  for (let i = 0; i < sec * 30 && !b.over; i++) {
    b.step(1 / 30);
    each(b.gunners?.events.splice(0) ?? [], b.events.splice(0));
  }
};

describe('동료 폭격기의 사수', () => {
  it('기체마다 상부·꼬리·좌우 네 총좌, 모두 열여섯 자리다', () => {
    const { w } = armed();
    expect(POSTS.map((p) => p.name)).toEqual(['상부', '꼬리', '왼쪽', '오른쪽']);
    expect(w.crew).toHaveLength(MATES.length * POSTS.length);
  });
  it('붙이지 않으면 예전처럼 나만 쏜다', () => {
    const b = new Bomber(mulberry32(1));
    run(b, 30);
    expect([b.gunners, b.wingKills]).toEqual([null, 0]);
  });
  it('모든 동료의 네 총좌가 실제로 반격한다', () => {
    const { b, w } = armed(3);
    b.formation = 1e6;
    run(b, 90);
    for (let m = 0; m < MATES.length; m++) expect(w.crew.filter((g) => g.mate === m).reduce((n, g) => n + g.shots, 0), `${m}`).toBeGreaterThan(20);
    for (let p = 0; p < POSTS.length; p++) expect(w.crew.filter((g) => g.post === p).reduce((n, g) => n + g.shots, 0), POSTS[p]!.name).toBeGreaterThan(0);
  });
  it('적기 일부를 떨어뜨리지만, 맡겨 두기만 해서는 편대를 지키지 못한다', () => {
    for (const seed of [1, 4, 7]) {
      const { b } = armed(seed);
      run(b, 300);
      expect(b.wingKills, `${seed}`).toBeGreaterThan(3);
      expect(b.wingKills).toBeLessThan(BOMBER_TOTAL);
      expect([b.done, b.failed]).toEqual([false, true]);
    }
  });
  it('탄은 쏜 총좌의 총구에서 나가고, 총구는 제 기체에 붙어 있다', () => {
    const { b, w } = armed(2);
    let n = 0;
    run(b, 25, (ev) => {
      for (const e of ev) if (e.t === 'wingshot') {
        n++;
        const g = w.crew.find((c) => c.mate === e.mate && c.post === e.post)!;
        expect(gap(e.from, w.muzzle(g))).toBeLessThan(1e-6);
        expect(gap(e.from, w.pivot(g))).toBeCloseTo(POSTS[e.post]!.barrel, 5);
        expect(gap(e.from, MATES[e.mate]!)).toBeLessThan(18);
      }
    });
    expect(n).toBeGreaterThan(50);
  });
  it('화면이 준 자리에서 쏜다: 기체가 오르내리면 총구도 따라간다', () => {
    const { b, w } = armed(2);
    const lift = (id: number): Vec3 => ({ ...MATES[id]!, y: MATES[id]!.y + 1.5 });
    w.place = lift;
    expect(w.pivot(w.crew[0]!).y).toBeCloseTo(MATES[0]!.y + 1.5 + POSTS[0]!.at.y, 6);
    run(b, 12, (ev) => ev.forEach((e) => e.t === 'wingshot' && expect(gap(e.from, lift(e.mate))).toBeLessThan(18)));
  });
  it('총열은 표적의 앞을 겨눈 뒤에만 쏘고, 총좌가 도는 한계를 지킨다', () => {
    const { b, w } = armed(5);
    run(b, 30, (ev) => {
      for (const g of w.crew) {
        const p = POSTS[g.post]!;
        expect(Math.abs(wrapAngle(g.yaw - p.face))).toBeLessThanOrEqual(p.side + 1e-9);
        expect(g.pitch).toBeGreaterThanOrEqual(p.pitch[0] - 1e-9);
        expect(g.pitch).toBeLessThanOrEqual(p.pitch[1] + 1e-9);
      }
      for (const e of ev) if (e.t === 'wingshot') {
        const g = w.crew.find((c) => c.mate === e.mate && c.post === e.post)!;
        const t = b.raiders.find((r) => r.id === g.target);
        const lead = t && leadOf(w.pivot(g), t, WING.speed);
        if (!lead) continue;
        const [at, d] = [w.pivot(g), dirFromAngles(g.yaw, g.pitch)];
        expect(angleOf(d, { x: lead.x - at.x, y: lead.y - at.y, z: lead.z - at.z })).toBeLessThan(WING.lined * 2.5);
      }
    });
  });
  it('사선에 아군기가 들면 쏘지 않는다', () => {
    const { b, w } = armed(6);
    run(b, 40, (ev) => {
      for (const e of ev) if (e.t === 'wingshot') {
        const g = w.crew.find((c) => c.mate === e.mate && c.post === e.post)!;
        const d = dirFromAngles(g.yaw, g.pitch);
        const out = { x: e.from.x + d.x * 40, y: e.from.y + d.y * 40, z: e.from.z + d.z * 40 };
        // 표적까지의 사선을 겨눈 방향으로 본다. 내 기체를 곧장 꿰뚫는 발은 없다.
        expect(crosses(e.from, out, { x: 0, y: 0, z: 0 }) && gap(e.from, { x: 0, y: 0, z: 0 }) < 12).toBe(false);
      }
    });
    expect(b.friendly.hits).toBe(0);
  });
  it('떨어진 동료의 사수는 쏘지 않는다', () => {
    const { b, w } = armed(3);
    b.gone.add(1);
    b.formation = 1e6;
    run(b, 40);
    expect(w.crew.filter((g) => g.mate === 1).every((g) => !g.shots && g.target === null)).toBe(true);
    expect(w.shots).toBeGreaterThan(50);
  });
  it('내 격추와 사수의 격추를 따로 세고, 합은 적기 수와 같다', () => {
    const { b, w } = armed(8);
    b.formation = 1e6;
    let [mine, theirs] = [0, 0];
    run(b, 400, (_, ev) => ev.forEach((e) => e.t === 'kill' && (e.by === undefined ? mine++ : theirs++)));
    expect(b.done).toBe(true);
    expect([b.kills, b.wingKills]).toEqual([mine, theirs]);
    expect(b.kills + b.wingKills).toBe(BOMBER_TOTAL);
    expect(w.total).toBe(b.wingKills);
  });
  it('내가 끝내면 남은 적기는 0으로 셈한다', () => {
    const { b } = armed(2);
    run(b, 45);
    b.complete();
    expect(b.kills + b.wingKills).toBe(BOMBER_TOTAL);
    expect(b.events.filter((e) => e.t === 'kill').at(-1)).toMatchObject({ left: 0 });
  });
  it('임무가 끝나면 사수도 멈춘다', () => {
    const { b, w } = armed(1);
    b.wound(0, FRIENDLY.max);
    const was = w.shots;
    run(b, 5);
    expect([b.failed, w.shots - was]).toEqual([true, 0]);
  });
  it('쏜 수와 맞힌 수가 총좌마다 남는다', () => {
    const { b, w } = armed(9);
    run(b, 40);
    expect(w.shots).toBe(w.crew.reduce((n, g) => n + g.shots, 0));
    expect(w.hits).toBeGreaterThan(0);
    expect(w.hits).toBeLessThan(w.shots * 0.6);
  });
});

describe('기록과 화면', () => {
  it('편대 사수의 격추가 기록에 남고, 점수는 내 격추만 센다', () => {
    const r = { kills: 17, total: 24, formation: 80, accuracy: 0.3, sec: 90, wing: 7 };
    expect(record10(6, r).wing).toBe(7);
    expect(recordRows10(6, r)).toContainEqual(['편대 사수', '7기']);
    expect(stageScore10(6, r)).toBe(stageScore10(6, { ...r, wing: 0 }));
  });
  it('옛 기록에는 사수 줄이 없다', () => expect(recordRows10(6, { kills: 24, total: 24, formation: 80, accuracy: 0.3, sec: 90 }).map(([k]) => k)).not.toContain('편대 사수'));
  it('HUD에 사수의 격추 칸이 하나 있고, 미션이 사수를 붙인다', () => {
    expect(html.match(/data-testid="bomber-wing"/g)).toHaveLength(1);
    expect(front).toContain('new WingGunners(');
    expect(front).toContain('gunners.place = (id)');
  });
});
