import { describe, expect, it } from 'vitest';
import { mulberry32 } from '../src/core/math';
import { CHAFF, CIWS, CROW, DAWN, DECK_GUN, FOES, lay, RELOAD, STRAIT_PHASES, Strait, SWEEP, VLS, WAVES, type StraitEvent } from '../src/core/naval1';
import { flat, HULL, yawOf } from '../src/core/navalop';

const DT = 1 / 30;
const make = (seed = 3): Strait => new Strait(mulberry32(seed));
const run = (g: Strait, sec: number, each?: () => void): StraitEvent[] => {
  const out: StraitEvent[] = [];
  for (let t = 0; t < sec; t += DT) {
    each?.();
    g.step(DT);
    out.push(...g.events.splice(0));
  }
  return out;
};
const kinds = (l: StraitEvent[]): string[] => l.map((e) => e.t);
/** 정면에 배 하나만 띄운 판 */
const duel = (kind: 'boat' | 'frigate' | 'flag' = 'frigate', d = 1500): { g: Strait; foe: ReturnType<Strait['spawn']> } => {
  const g = make();
  g.phase = 'frigates';
  const foe = g.spawn(kind, 0, d);
  foe.shootT = foe.gunT = 999;
  g.events = [];
  return { g, foe };
};

describe('해전 제1막: 흐름', () => {
  it('국면은 레이더 → 고속정 → 호위함 → 기함 → 돌파의 차례다', () => expect(STRAIT_PHASES).toEqual(['sweep', 'boats', 'frigates', 'flag', 'clear']));
  it('레이더가 한 바퀴 돈 뒤 고속정 네 척이 잡힌다', () => {
    const g = make();
    run(g, SWEEP - 0.5);
    expect([g.phase, g.up.length]).toEqual(['sweep', 0]);
    const ev = run(g, 1);
    expect(g.phase).toBe('boats');
    expect(ev.filter((e) => e.t === 'contact')).toHaveLength(4);
    expect(g.up.every((f) => f.kind === 'boat')).toBe(true);
  });
  it('레이더가 돌기 전에는 화면에 점이 없다', () => {
    const g = make();
    expect(g.blips()).toEqual([]);
    g.jump('boats');
    expect(g.blips()).toHaveLength(4);
  });
  it('모든 파도가 앞쪽 반원, 미사일이 닿는 거리에서 나온다', () => {
    for (const w of Object.values(WAVES)) for (const [, slot, d] of w) {
      expect(Math.abs(slot)).toBeLessThan(1);
      expect(d).toBeLessThanOrEqual(3000);
      expect(d).toBeGreaterThan(FOES.boat.fire);
    }
  });
  it('파도를 넘기면 다음 파도가 오고 탄을 채워 준다', () => {
    const g = make();
    g.jump('boats');
    g.missiles = 2;
    g.chaffs = 1;
    for (const f of g.up) g.strike(f, 999);
    const ev = run(g, 4);
    expect(g.phase).toBe('frigates');
    expect(kinds(ev)).toContain('supply');
    expect([g.missiles, g.chaffs]).toEqual([2 + RELOAD.missiles, 1 + RELOAD.chaff]);
  });
  it('기함까지 가라앉히면 해협이 열린다', () => {
    const g = make();
    g.jump('flag');
    for (const f of g.up) g.strike(f, 999);
    const ev = run(g, 4);
    expect([g.phase, g.over, g.failed]).toEqual(['clear', true, null]);
    expect(kinds(ev)).toContain('done');
  });
  it('끝난 뒤에는 시간이 흐르지 않는다', () => {
    const g = make();
    g.jump('clear');
    const t = g.time;
    run(g, 1);
    expect(g.time).toBe(t);
  });
  it('모르는 국면으로는 건너뛰지 않는다', () => expect(make().jump('nowhere')).toBe(false));
  it('가만히 두면 1~2분 안에 진다', () => {
    const g = make();
    run(g, 150);
    expect(g.failed).toBe('hull');
    expect(g.time).toBeGreaterThan(50);
  });
});

describe('해전 제1막: 배', () => {
  it('배는 북쪽으로 나아가고, 키를 꺾으면 옆으로 흐른다', () => {
    const g = make();
    run(g, 5);
    expect(g.me.z).toBeCloseTo(-DAWN.speed * 5, -0.5);
    expect(g.me.x).toBeCloseTo(0, 5);
    g.me.helm = 1;
    run(g, 5);
    expect(g.me.x).toBeGreaterThan(3);
  });
  it('키를 끝까지 꺾어도 정해진 각을 넘지 않는다', () => {
    const g = make();
    g.me.helm = -1;
    run(g, 5);
    expect(g.me.yaw).toBeCloseTo(DAWN.helm, 3);
  });
  it('구멍이 나면 물이 차고, 막히면 퍼낸다', () => {
    const g = make();
    g.body.hit(10, 2);
    run(g, 5);
    const at = g.body.flood;
    expect(at).toBeGreaterThan(0.08);
    run(g, HULL.seal);
    expect(g.body.leaks).toHaveLength(0);
    const top = g.body.flood;
    run(g, 5);
    expect(g.body.flood).toBeLessThan(top);
  });
  it('물이 가득 차면 침수로 진다', () => {
    const g = make();
    g.body.hit(1, 12);
    const ev = run(g, 12);
    expect(g.failed).toBe('flood');
    expect(ev.at(-1)).toEqual({ t: 'fail', why: 'flood' });
  });
  it('내구도가 0이면 선체로 진다', () => {
    const g = make();
    g.damage(100);
    run(g, 0.1);
    expect(g.failed).toBe('hull');
  });
});

describe('해전 제1막: 주포', () => {
  it('멀수록 더 들어 올리고 더 오래 난다', () => {
    const [a, b] = [lay(800), lay(2400)];
    expect(b.pitch).toBeGreaterThan(a.pitch);
    expect(b.sec).toBeGreaterThan(a.sec * 2);
    expect(a.sec).toBeCloseTo(800 / DECK_GUN.speed, 1);
  });
  it('조준선 곁에 배가 있으면 레이더가 거리를 맞춰 준다', () => {
    const { g, foe } = duel();
    g.point(yawOf(g.me, foe) + 0.05, 0);
    const s = g.solution();
    expect(s.id).toBe(foe.id);
    expect(Math.abs(s.dist - flat(foe, g.gun()))).toBeLessThan(60);
  });
  it('빈 바다를 겨누면 눈높이로 거리를 잰다', () => {
    const g = make();
    g.point(0, -Math.atan2(DAWN.eye, 900));
    expect(g.solution().id).toBeNull();
    expect(flat(g.solution(), g.me)).toBeCloseTo(900, 0);
  });
  it('사거리를 넘겨 쏘지 않는다', () => {
    const g = make();
    g.point(0, 0.3);
    expect(flat(g.solution(), g.me)).toBeLessThanOrEqual(DECK_GUN.max + 1);
  });
  it('장전하는 동안에는 쏘지 못한다', () => {
    const { g } = duel();
    expect(g.fire()).toBe(true);
    expect(g.fire()).toBe(false);
    run(g, DECK_GUN.reload + 0.1);
    expect(g.fire()).toBe(true);
  });
  it('포탄은 짐작한 시간 뒤 짐작한 자리에 떨어진다', () => {
    const g = make();
    g.point(0.3, -Math.atan2(DAWN.eye, 1200));
    const s = g.solution();
    g.fire();
    const at = g.time;
    const ev = run(g, s.sec + 1);
    const hit = ev.find((e) => e.t === 'splash') as Extract<StraitEvent, { t: 'splash' }>;
    expect(flat(hit.at, s)).toBeLessThan(DECK_GUN.spread * 1.6 + 16);
    expect(g.time - at).toBeGreaterThan(s.sec);
  });
  it('앞질러 겨누면 가로지르는 배를 맞힌다', () => {
    const { g, foe } = duel('frigate', 1700);
    let hits = 0;
    const ev = run(g, 14, () => {
      const l = g.lead(foe);
      g.point(yawOf(g.me, l), 0);
      g.fire();
    });
    hits = ev.filter((e) => e.t === 'burst').length;
    expect(hits).toBeGreaterThanOrEqual(5);
    expect(foe.hp).toBeLessThan(foe.max);
    expect(foe.fire).toBeGreaterThan(0);
  });
  it('빗나가도 곁에서 근접 신관이 터진다', () => {
    const { g, foe } = duel('boat', 900);
    const r = FOES.boat.r;
    g.shells.push({ x: foe.x + r + 6, y: 2, z: foe.z, vx: 0, vy: -10, vz: 0, t: 0 });
    const ev = run(g, 0.2);
    const b = ev.find((e) => e.t === 'burst') as Extract<StraitEvent, { t: 'burst' }>;
    expect(b.direct).toBe(false);
    expect(foe.max - foe.hp).toBe(DECK_GUN.near);
  });
  it('신관이 닿지 않으면 물기둥만 선다', () => {
    const { g, foe } = duel('boat', 900);
    g.shells.push({ x: foe.x + 90, y: 2, z: foe.z, vx: 0, vy: -10, vz: 0, t: 0 });
    expect(kinds(run(g, 0.5))).toContain('splash');
    expect(foe.hp).toBe(foe.max);
  });
  it('직격이 근접 폭발보다 아프다', () => expect(DECK_GUN.hit).toBeGreaterThan(DECK_GUN.near * 2 - 1));
});

describe('해전 제1막: 락온과 수직 발사', () => {
  it('조준선에 두면 락온 게이지가 차고 소리가 난다', () => {
    const { g, foe } = duel();
    const ev = run(g, VLS.lock + 0.2, () => g.point(yawOf(g.me, foe), 0));
    expect(g.lock.gauge).toBe(1);
    expect(kinds(ev)).toContain('locked');
    expect(ev.filter((e) => e.t === 'beep').length).toBeGreaterThan(3);
  });
  it('다 차기 전에는 쏘지 못한다', () => {
    const { g, foe } = duel();
    run(g, VLS.lock * 0.5, () => g.point(yawOf(g.me, foe), 0));
    expect(g.launch()).toBe(false);
  });
  it('조준선을 떼면 락온이 풀린다', () => {
    const { g } = duel();
    g.ready();
    run(g, 0.2, () => g.point(2, 0));
    expect(g.lock.track).toBeNull();
    expect(g.lock.gauge).toBe(0);
  });
  it('미사일은 곧게 솟은 뒤 눕는다', () => {
    const { g } = duel();
    g.ready();
    expect(g.launch()).toBe(true);
    const m = g.shots[0]!;
    const x = m.x;
    run(g, VLS.rise * 0.9);
    expect([m.stage, m.x]).toEqual(['rise', x]);
    expect(m.y).toBeGreaterThan(40);
    run(g, 2.4);
    expect(m.stage).toBe('cruise');
    expect(Math.hypot(m.vx, m.vz)).toBeGreaterThan(m.vy);
  });
  it('연달아 쏘면 남은 락온에서 이어 찬다', () => {
    const { g } = duel();
    g.ready();
    g.launch();
    expect(g.lock.gauge).toBe(VLS.keep);
    expect(g.launch()).toBe(false);
  });
  it('고속정은 한 발에 가라앉는다', () => {
    const { g, foe } = duel('boat', 1200);
    g.ready();
    g.launch();
    const ev = run(g, 12);
    expect(kinds(ev)).toContain('sunk');
    expect(foe.state).not.toBe('up');
  });
  it('호위함의 근접포는 외톨이 미사일을 막는다', () => {
    const { g, foe } = duel('frigate', 1500);
    g.ready();
    g.launch();
    const ev = run(g, 14);
    expect(kinds(ev)).toContain('stopped');
    expect(foe.hp).toBe(foe.max);
  });
  it('함께 쏘면 근접포를 뚫는다', () => {
    const { g, foe } = duel('frigate', 1500);
    run(g, 16, () => {
      if (g.tally.missiles < 3) {
        g.point(yawOf(g.me, foe), 0);
        g.launch();
      }
    });
    expect(g.tally.struck).toBeGreaterThanOrEqual(1);
    expect(foe.hp).toBeLessThan(foe.max);
  });
  it('탄이 떨어지면 알려 준다', () => {
    const { g } = duel();
    g.ready();
    g.missiles = 0;
    expect(g.launch()).toBe(false);
    expect(g.events.at(-1)).toEqual({ t: 'dry', what: 'missile' });
  });
  it('다가오는 적 미사일도 락온해 떨어뜨린다', () => {
    const { g, foe } = duel('frigate', 2200);
    const c = g.sting(foe);
    run(g, 1.6, () => g.point(yawOf(g.me, c), 0));
    expect(g.lock.track?.at).toBe('crow');
    expect(g.trackName(g.lock.track)).toBe('적 미사일');
    expect(g.launch()).toBe(true);
    const ev = run(g, 9);
    expect(ev.some((e) => e.t === 'splashed' && e.by === 'missile')).toBe(true);
    expect(g.hp).toBe(100);
  });
});

describe('해전 제1막: 근접포와 채프', () => {
  it('저절로 쏠 때는 가까운 것만 쏘고, 손으로는 더 멀리 더 세게 쏜다', () => {
    expect(CIWS.manual).toBeGreaterThan(CIWS.auto);
    expect(CIWS.hand).toBeGreaterThan(CIWS.work * 2);
  });
  it('손으로 돌리면 방아쇠를 당겨야 쏜다', () => {
    const g = make();
    expect(g.toggleCiws()).toBe('manual');
    run(g, 0.3);
    expect(g.ciws.firing).toBe(false);
    g.trigger = true;
    run(g, 0.3);
    expect(g.ciws.firing).toBe(true);
    expect(g.ciws.ammo).toBeLessThan(CIWS.ammo);
    expect(g.toggleCiws()).toBe('auto');
    expect(g.trigger).toBe(false);
  });
  it('계속 쏘면 과열되어 멈췄다가 식으면 돌아온다', () => {
    const g = make();
    g.toggleCiws();
    g.trigger = true;
    const ev = run(g, 1 / CIWS.heat + 0.2);
    expect(kinds(ev)).toContain('hot');
    expect(g.ciws.firing).toBe(false);
    run(g, (1 - CIWS.ready) / CIWS.cool + 0.3);
    expect(g.ciws.hot).toBe(false);
  });
  it('손으로 잘 겨누면 다가오는 미사일을 떨어뜨린다', () => {
    const { g, foe } = duel('frigate', 1500);
    const c = g.sting(foe);
    g.toggleCiws();
    const ev = run(g, 10, () => {
      const d = flat(c, g.me);
      g.point(yawOf(g.me, c), Math.atan2(c.y - DAWN.eye, d));
      g.trigger = d < CIWS.manual;
    });
    expect(ev.some((e) => e.t === 'splashed' && e.by === 'ciws')).toBe(true);
    expect(g.hp).toBe(100);
  });
  it('채프는 알맞은 거리에서 미사일을 꾄다', () => {
    const { g, foe } = duel('frigate', 1500);
    const c = g.sting(foe);
    run(g, 5);
    expect(flat(c, g.me)).toBeLessThan(CHAFF.far);
    expect(g.chaff()).toBe(true);
    const ev = [...g.events.splice(0), ...run(g, 8)];
    expect(kinds(ev)).toContain('decoyed');
    expect(g.hp).toBe(100);
  });
  it('너무 일찍 뿌리면 구름이 먼저 사라진다', () => {
    const { g, foe } = duel('frigate', 2400);
    g.ciws.ammo = 0;
    g.sting(foe);
    g.chaff();
    const ev = run(g, 20);
    expect(kinds(ev)).not.toContain('decoyed');
    expect(g.hp).toBe(100 - CROW.damage);
  });
  it('채프는 한 번 쏘고 나면 기다려야 하고, 다 쓰면 알려 준다', () => {
    const g = make();
    g.chaff();
    expect(g.chaff()).toBe(false);
    g.chaffs = 0;
    run(g, CHAFF.reload + 0.1);
    g.chaff();
    expect(g.events.at(-1)).toEqual({ t: 'dry', what: 'chaff' });
  });
  it('막지 못한 미사일은 구멍을 낸다', () => {
    const { g, foe } = duel('frigate', 1000);
    g.ciws.ammo = 0;
    g.sting(foe);
    const ev = run(g, 9);
    expect(ev.some((e) => e.t === 'hurt' && e.by === 'missile')).toBe(true);
    expect(g.body.leaks).toHaveLength(CROW.holes);
  });
  it('가장 가까운 미사일을 위협으로 꼽는다', () => {
    const { g, foe } = duel('frigate', 2000);
    const far = g.sting(foe);
    const near = g.sting(foe);
    near.x = foe.x / 2;
    near.z = foe.z / 2;
    expect(g.threat?.id).toBe(near.id);
    expect(g.threat!.eta).toBeLessThan(flat(far, g.me) / CROW.speed);
  });
});

describe('해전 제1막: 적과 기록', () => {
  it('적 배는 머무는 거리로 다가와 앞을 가로지른다', () => {
    const g = make();
    g.phase = 'boats';
    const f = g.spawn('boat', 0.5, 2600);
    f.shootT = 999;
    run(g, 75);
    expect(Math.abs(flat(f, g.me) - FOES.boat.hold)).toBeLessThan(330);
    expect(Math.abs(f.slot)).toBeLessThan(1);
  });
  it('기함은 세 발씩, 호위함은 두 발씩 쏜다', () => {
    expect([FOES.boat.salvo, FOES.frigate.salvo, FOES.flag.salvo]).toEqual([1, 2, 3]);
    const { g, foe } = duel('flag', 1800);
    foe.shootT = 0.1;
    expect(run(g, 0.3).filter((e) => e.t === 'inbound')).toHaveLength(3);
  });
  it('가라앉은 배는 시간이 지나면 사라진다', () => {
    const { g, foe } = duel('boat', 900);
    g.strike(foe, 999);
    expect(foe.state).toBe('sinking');
    run(g, 2);
    g.phase = 'boats';
    for (let i = 0; i < 400; i++) (g as unknown as { crew(f: typeof foe, dt: number): void }).crew(foe, DT);
    expect(foe.state).toBe('gone');
  });
  it('레이더의 점은 뱃머리를 위로 두고 시계 방향이다', () => {
    const { g } = duel('frigate', 1600);
    const right = g.spawn('boat', -Math.PI / 2 + 0.01, 1600);
    const b = g.blips(3200);
    expect(b[0]!.a).toBeCloseTo(0, 5);
    expect(b[1]!.a).toBeCloseTo(Math.PI / 2, 1);
    expect(b[1]!.k).toBeCloseTo(0.5, 2);
    expect(right.x).toBeGreaterThan(0);
  });
  it('보통 솜씨면 세 파도를 넘긴다', () => {
    for (const seed of [1, 2, 3]) {
      const g = make(seed);
      const r = mulberry32(seed + 99);
      let think = 0;
      run(g, 320, () => {
        if (g.over || (think -= DT) > 0) return;
        think = 0.4;
        const t = g.up.sort((a, b) => flat(a, g.me) - flat(b, g.me))[0];
        if (t) {
          g.point(yawOf(g.me, g.lead(t)) + (r() - 0.5) * 0.06, 0);
          if (flat(t, g.me) < 2000) g.fire();
          if (t.kind !== 'boat') g.launch();
        }
        if (g.threat && g.threat.dist < 700) g.chaff();
      });
      expect(g.phase).toBe('clear');
      expect(g.time).toBeLessThan(260);
      expect(g.record().sunk).toBe(9);
    }
  });
  it('기록에 명중률과 남은 내구가 남는다', () => {
    const g = make();
    expect(g.record()).toMatchObject({ fired: 0, accuracy: 0, hp: 100, flood: 0 });
    g.tally.fired = 4;
    g.tally.hits = 1;
    expect(g.record().accuracy).toBe(0.25);
  });
});
