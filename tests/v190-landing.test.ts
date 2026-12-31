import { describe, expect, it } from 'vitest';
import html from '../index.html?raw';
import audio from '../src/audio.ts?raw';
import game from '../src/game.ts?raw';
import { CRAFTS } from '../src/core/landing';
import { LANDING_ACT, LandingAct } from '../src/core/landingact';
import { DUCK } from '../src/core/landingduck';
import { coverSpot, etaAt, farther, goOf, LandingRush, nearestSteel, paceAt, RUSH, Storm, STORM, type RushEvent, type StormEvent } from '../src/core/landingrush';
import { WAVE_BOATS, WAVE_LOSS } from '../src/core/landingwave';
import { mulberry32, type Vec3 } from '../src/core/math';

const DT = 1 / 60;
/** 대본과 버티기를 함께 흘린다 (landingfront의 순서) */
function sail(o: { duck?: (a: LandingAct) => boolean; pump?: boolean; sec?: number } = {}) {
  const [act, rush] = [new LandingAct(), new LandingRush()];
  act.start();
  act.stretch = RUSH.stretch;
  const out: { e: RushEvent; at: number }[] = [];
  let real = 0;
  while (act.active && !act.landed && real < (o.sec ?? 200)) {
    real += DT;
    if (o.duck) act.duck.toggle(o.duck(act));
    const ev: RushEvent[] = [];
    for (const e of act.step(rush.scripted(DT, act.t))) if (e.t === 'shot') ev.push(...rush.shot(e.blocked));
    ev.push(...rush.step(DT, act.t, goOf(act.away, act.qte.speed)));
    if (o.pump && act.qte.window && act.pump() === 'hit') {
      const e = rush.pump();
      if (e) ev.push(e);
    }
    out.push(...ev.map((e) => ({ e, at: real })));
  }
  return { act, rush, out, real, of: <T extends RushEvent['t']>(t: T) => out.filter((q) => q.e.t === t) as { e: Extract<RushEvent, { t: T }>; at: number }[] };
}
const dry = sail();
const good = sail({ duck: (a) => a.duck.warn, pump: true });

describe('고속 상륙', () => {
  it('램프까지 걸리는 시간이 85초에서 한 시간의 3분의 2 아래로 준다', () => {
    expect(etaAt(0)).toBeLessThan(LANDING_ACT.ramp * 0.65);
    expect(dry.real).toBeCloseTo(etaAt(0), 0);
  });
  it('배는 예전보다 네 배 넘게 빠르다', () => {
    const was = LANDING_ACT.far / LANDING_ACT.ramp;
    expect((LANDING_ACT.far * RUSH.stretch) / dry.real / was).toBeGreaterThan(4);
  });
  it('대본의 시각과 사건은 그대로다', () => {
    const a = new LandingAct();
    a.start();
    expect([a.stretch, a.off(0), a.rock(0)]).toEqual([1, LANDING_ACT.far, { y: 0, pitch: 0 }]);
    expect(LANDING_ACT.sec).toBe(90);
  });
  it('바다를 넓혀도 닿는 자리와 맞은 배의 간격은 같다', () => {
    const a = new LandingAct();
    a.start();
    a.stretch = 3;
    expect(a.off(0)).toBe(600);
    expect(a.off(0) - a.off(1)).toBeCloseTo(LANDING_ACT.boat.lead);
    a.seek(12);
    const stop = a.off(1);
    a.seek(30);
    expect(a.off(1)).toBe(stop);
    a.seek(88);
    expect(a.off(0)).toBe(0);
  });
  it('물가 안쪽은 늘어나지 않고 바다 쪽만 늘어난다', () => {
    expect([farther(-30, 3), farther(RUSH.shore, 3), farther(-67, 3), farther(-67, 1)]).toEqual([-30, RUSH.shore, -87, -67]);
  });
  it('시계의 배율은 램프가 내려오면 1로 돌아온다', () => {
    expect([paceAt(0), paceAt(40), paceAt(86)]).toEqual([2.2, 1.45, 1]);
    expect(etaAt(LANDING_ACT.ramp + 2)).toBe(0);
  });
  it('펌프 창은 빨라진 시계에서도 반응할 만큼 길다', () => {
    expect(0.85 / paceAt(40)).toBeGreaterThan(0.55);
  });
  it('달리는 뱃머리는 들리고 위아래로 흔들리며, 멈추면 잠잠하다', () => {
    const r = new LandingRush();
    const y: number[] = [];
    for (let i = 0; i < 300; i++) {
      r.step(DT, 1, 1);
      y.push(r.heave(1).y);
    }
    expect(Math.max(...y) - Math.min(...y)).toBeGreaterThan(0.4);
    expect(r.heave(0)).toEqual({ y: 0, pitch: 0 });
    expect(r.heave(1, 2)).not.toEqual(r.heave(1));
  });
  it('뱃머리가 물을 때리는 박자가 이어지고, 바닥에 닿을 무렵 멎는다', () => {
    const slams = dry.of('slam');
    expect(slams.length).toBeGreaterThan(25);
    expect(goOf(0, 1.4)).toBe(0);
  });
});

describe('카운트다운 무전', () => {
  it('30초, 10초, 5초를 정말 그만큼 남았을 때 한 번씩 외친다', () => {
    const calls = dry.of('call');
    expect(calls.map((c) => c.e.say)).toEqual(['30초!', '10초!', '5초! 숙여!']);
    for (const c of calls) expect(dry.real - c.at).toBeCloseTo(c.e.sec, 0);
  });
  it('마지막 외침은 마지막 사격 구간에 걸린다', () => {
    const t = LANDING_ACT.ramp - 5 * paceAt(80);
    const [a, b] = DUCK.fire.at(-1)!;
    expect(t).toBeGreaterThan(a - 0.5);
    expect(t).toBeLessThan(b);
  });
  it('건너뛴 카운트다운은 다시 외치지 않는다', () => {
    const r = new LandingRush();
    r.seek(80);
    expect(r.step(DT, 80.01, 1).filter((e) => e.t === 'call')).toEqual([]);
  });
});

describe('접안 전 버티기', () => {
  it('숙이고 버틴 배는 멀쩡에 가깝고, 서 있던 배는 바닥까지 깎인다', () => {
    expect(good.rush.hull).toBeGreaterThan(55);
    expect(dry.rush.hull).toBeLessThan(5);
  });
  it('숙이면 한 발의 피해가 4분의 1이다', () => {
    const [a, b] = [new LandingRush(), new LandingRush()];
    a.shot(false);
    b.shot(true);
    expect((100 - b.hull) / (100 - a.hull)).toBe(0.25);
  });
  it('문턱을 넘을 때마다 뱃전이 뚫리고, 뚫린 채로 또 뚫리지는 않는다', () => {
    const r = new LandingRush();
    expect(r.set(69).map((e) => e.t)).toEqual(['breach']);
    expect(r.set(44)).toEqual([]);
    r.pump(), r.pump();
    expect(r.pump()).toEqual({ t: 'sealed' });
    expect(r.set(19).map((e) => e.t)).toEqual(['breach']);
  });
  it('뚫리면 물이 차고, 박자 세 번에 막히고, 막으면 물이 빠진다', () => {
    const r = new LandingRush();
    r.tear();
    for (let i = 0; i < 300; i++) r.step(DT, 1, 1);
    const wet = r.flood;
    expect(wet).toBeCloseTo(RUSH.patch.flood * 5, 2);
    expect([r.pump(), r.pump(), r.pump()]).toEqual([null, null, { t: 'sealed' }]);
    r.tear(), r.pump(), r.pump(), r.pump();
    for (let i = 0; i < 600; i++) r.step(DT, 1, 1);
    expect(r.flood).toBe(0);
    expect(r.sealed).toBe(2);
  });
  it('물이 가득 차면 선체가 더 깎이고, 배가 물에 잠긴 만큼 가라앉는다', () => {
    const r = new LandingRush();
    r.tear();
    const ev: RushEvent[] = [];
    for (let i = 0; i < 60 * 21; i++) ev.push(...r.step(DT, 1, 1));
    expect(ev.filter((e) => e.t === 'drown')).toHaveLength(1);
    expect(r.hull).toBe(100 - RUSH.hull.drown);
    expect(r.heave(0).y).toBeLessThan(-0.15);
  });
  it('잘 숙여도 지근탄 한 발은 배수 미니 플레이를 연다', () => {
    expect(good.of('near')).toHaveLength(1);
    expect(good.of('breach').length).toBeGreaterThanOrEqual(1);
    expect(good.of('sealed').length).toBeGreaterThanOrEqual(1);
    expect(good.rush.breach).toBe(0);
  });
  it('펌프를 밟지 않으면 물이 차오른다', () => {
    expect(dry.rush.breach).toBeGreaterThan(0);
    expect(dry.rush.flood).toBeGreaterThan(good.rush.flood);
  });
  it('버틴 만큼의 체력으로 내린다. 가장 나빠도 60이다', () => {
    expect(new LandingRush().hp).toBe(100);
    const r = new LandingRush();
    r.set(0);
    expect(r.hp).toBe(RUSH.hp);
    expect(good.rush.hp).toBeGreaterThan(dry.rush.hp);
  });
  it('다시 시작하면 깨끗하다', () => {
    const r = new LandingRush();
    r.set(10);
    r.reset();
    expect(r.state()).toMatchObject({ hull: 100, flood: 0, breach: 0, sealed: 0, call: '' });
  });
});

describe('맞는 옆 배', () => {
  it('좌우의 배가 차례로 맞고 4초 뒤 탄약이 다시 터진다', () => {
    const s = dry.of('scar');
    expect(s.filter((q) => !q.e.again).map((q) => q.e.i)).toEqual(RUSH.scars.map((_, i) => i));
    expect(s.filter((q) => q.e.again)).toHaveLength(RUSH.scars.length);
  });
  it('물결 대본에서 이미 가라앉는 배와 겹치지 않는다', () => {
    for (const s of RUSH.scars) {
      if ('craft' in s) expect(CRAFTS[s.craft]).toBeDefined();
      else {
        expect(WAVE_LOSS.some((l) => l.boat === s.wave)).toBe(false);
        expect(WAVE_BOATS[s.wave]).toBeDefined();
      }
    }
  });
});

describe('램프 앞의 탄막', () => {
  const me: Vec3 = { x: -47, y: 1, z: 0 };
  const wall: Vec3 = { x: -45, y: 0, z: 0 };
  const run = (sec: number, hidden: (t: number) => boolean, at: Vec3 = me) => {
    const s = new Storm(mulberry32(7));
    s.start(3);
    const ev: StormEvent[] = [];
    for (let i = 0; i < sec / DT && s.active; i++) for (const e of s.step(DT, at, hidden(s.t), wall)) {
      ev.push(e);
      if (e.t === 'hurt') s.took(STORM.damage);
    }
    return { s, ev };
  };
  it('세 진지가 쉴 새 없이 쏜다', () => {
    const { ev } = run(4, () => false);
    expect(ev.filter((e) => e.t === 'fire').length).toBeGreaterThan(50);
    expect(new Set(ev.flatMap((e) => (e.t === 'fire' ? [e.gun] : []))).size).toBe(3);
  });
  it('드러나 있으면 잠시 뒤부터 맞지만 정해진 만큼에서 그친다', () => {
    expect(run(STORM.grace - 0.1, () => false).ev.some((e) => e.t === 'hurt')).toBe(false);
    const { s } = run(17, () => false);
    expect(s.dealt).toBeGreaterThan(20);
    expect(s.dealt).toBeLessThan(STORM.cap + STORM.damage);
  });
  it('숨으면 맞지 않고, 잠시 버티면 탄막이 지나간다', () => {
    const { s, ev } = run(20, (t) => t > 1);
    expect(ev.some((e) => e.t === 'hurt')).toBe(false);
    expect(s.how).toBe('cover');
    expect(s.t).toBeGreaterThanOrEqual(STORM.min);
    expect(s.t).toBeLessThan(STORM.min + 0.1);
  });
  it('엄폐물에서 나오면 버틴 시간을 처음부터 다시 센다', () => {
    const { s } = run(9, (t) => t % 2 < 1.7);
    expect(s.active).toBe(true);
  });
  it('돌파하거나 시간이 다 되어도 끝난다', () => {
    expect(run(20, () => false, { ...me, x: STORM.past + 1 }).s.how).toBe('past');
    expect(run(20, () => false).s.how).toBe('time');
  });
  it('숨은 동안에는 총알이 장애물을 두드린다', () => {
    const { ev } = run(5, () => true);
    const near = ev.filter((e) => e.t === 'fire' && Math.hypot(e.to.x - wall.x, e.to.z - wall.z) < 0.8);
    expect(near.length).toBeGreaterThan(15);
  });
  it('가까운 철재 장애물 가운데 앞쪽 것을 고르고, 몸은 바다 쪽에 붙인다', () => {
    const steel = [{ x: -49, y: 0, z: 1 }, { x: -43, y: 0, z: 2 }, { x: -30, y: 0, z: 0 }];
    expect(nearestSteel(me, steel)).toBe(steel[1]);
    expect(nearestSteel(me, [])).toBeNull();
    expect(coverSpot(steel[1]!).x).toBeLessThan(-43);
  });
});

describe('화면과 훅', () => {
  it.each(['landing-hull', 'landing-call', 'landing-cover', 'landing-count', 'landing-duck-warn'])('%s가 하나씩 있다', (id) => {
    expect(html.split(`data-testid="${id}"`)).toHaveLength(2);
  });
  it.each(['landingHull', 'landingBreach', 'landingStorm', 'landingSeek', 'landingDuck', 'landingQte'])('debug.%s가 있다', (k) => {
    expect(game).toMatch(new RegExp(`\\n    ${k}: \\(`));
  });
  it('상태에 rush가 더해지고 기존 상륙 열쇠는 남는다', () => {
    expect(game).toContain('rush: this.boat.rushState()');
    expect(game).toMatch(/\n {6}landingAct: /);
  });
  it('뱃머리가 물을 때리는 소리를 합성한다', () => {
    expect(audio).toMatch(/\n {2}slam\(k: number\)/);
  });
});
