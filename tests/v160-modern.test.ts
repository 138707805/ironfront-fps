import { describe, expect, it } from 'vitest';
import { angleOf, anglesTo, gap, sub } from '../src/core/flight';
import { dirFromAngles, mulberry32 } from '../src/core/math';
import { AAM, ACE_FLARE, beepOf, BOAT, CANNON, CAT_SPEED, DECK_LAYER, etaOf, FLARE, FOES, fooled, FUEL, HUNTER, inCone, ISLE, JET, LAND, landAt, LAUNCH, launchAt, LIMIT, PHASES, PHASE_TEXT, RESERVE, SHIP, SITES, Sortie, THEATER, type ModernEvent, type ModernPhase } from '../src/core/modern';

const DT = 1 / 60;
const at = (phase: ModernPhase, seed = 1): Sortie => {
  const g = new Sortie(mulberry32(seed));
  g.jump(phase);
  g.events.length = 0;
  return g;
};
/** sec초 동안 돌리며 사건을 모은다 */
function run(g: Sortie, sec: number, each?: (g: Sortie, t: number) => void): ModernEvent[] {
  const out: ModernEvent[] = [];
  for (let t = 0; t < sec; t += DT) {
    each?.(g, t);
    g.step(DT);
    out.push(...g.events.splice(0));
  }
  return out;
}
const of = <T extends ModernEvent['t']>(l: ModernEvent[], t: T): Extract<ModernEvent, { t: T }>[] => l.filter((e): e is Extract<ModernEvent, { t: T }> => e.t === t);
/** 적기를 치워 조용한 하늘을 만든다 */
const quiet = (phase: ModernPhase = 'intercept'): Sortie => {
  const g = at(phase);
  for (const f of g.foes) f.missiles = 0;
  return g;
};

describe('사출 시간표', () => {
  const steps = [['align', 1], ['steam', 4], ['lock', 6], ['burner', 9], ['stroke', 11], ['dip', 13.5], ['away', 20]] as const;
  it.each(steps)('%s 단계는 %s초에 걸린다', (step, t) => {
    expect(launchAt(t).step).toBe(step);
  });
  it('단계의 끝은 차례대로 늦어진다', () => {
    const l = Object.values(LAUNCH);
    expect([...l].sort((a, b) => a - b)).toEqual(l);
  });
  it('증기는 셔틀을 고정할 때까지 차오르고 갑판을 떠나면 없다', () => {
    expect(launchAt(0.5).steam).toBeLessThan(launchAt(4).steam);
    expect(launchAt(6).steam).toBe(1);
    expect(launchAt(13).steam).toBe(0);
  });
  it('셔틀은 고정 단계에서 물리고 사출 내내 물려 있다', () => {
    expect(launchAt(5).shuttle).toBe(0);
    expect(launchAt(LAUNCH.lock).shuttle).toBe(1);
    expect(launchAt(12).shuttle).toBe(1);
  });
  it('애프터버너는 사출 전에 최대가 된다', () => {
    expect(launchAt(7).burner).toBe(0);
    expect(launchAt(8.6).burner).toBeGreaterThan(0.2);
    expect(launchAt(LAUNCH.burner).burner).toBe(1);
  });
  it('시야각은 출력과 함께 넓어져 레일 끝에서 가장 넓다', () => {
    const f = [6, 10.3, 11.4, 12.29].map((t) => launchAt(t).fov);
    expect([...f].sort((a, b) => a - b)).toEqual(f);
    expect(f[3]! - f[0]!).toBeGreaterThan(25);
  });
  it('흔들림과 모션 블러도 사출에서 가장 세다', () => {
    for (const k of ['shake', 'blur'] as const) {
      expect(launchAt(5)[k]).toBe(0);
      expect(launchAt(12.2)[k]).toBeGreaterThan(launchAt(10)[k]);
    }
  });
  it('레일 위에서는 고르게 빨라지고 갑판 높이를 지킨다', () => {
    let v = -1;
    for (let t = LAUNCH.burner; t < LAUNCH.stroke; t += 0.1) {
      const p = launchAt(t);
      expect(p.speed).toBeGreaterThanOrEqual(v);
      expect(p.y).toBeCloseTo(BOAT.deck + BOAT.gear);
      v = p.speed;
    }
    expect(launchAt(LAUNCH.stroke - 1e-6).speed).toBeCloseTo(CAT_SPEED, 2);
  });
  it('갑판을 떠나면 물마루 바로 위까지 가라앉았다가 치솟는다', () => {
    const ys = Array.from({ length: 48 }, (_, i) => launchAt(LAUNCH.stroke + (i / 47) * (LAUNCH.dip - LAUNCH.stroke)).y);
    const low = Math.min(...ys);
    expect(low).toBeLessThan(BOAT.deck);
    expect(low).toBeGreaterThan(4);
    expect(ys.at(-1)!).toBeGreaterThan(low + 15);
    expect(launchAt(LAUNCH.dip).pitch).toBeGreaterThan(0.3);
  });
  it('자리가 순간 이동하지 않는다', () => {
    for (let t = 0; t < LAUNCH.dip; t += DT) {
      const [a, b] = [launchAt(t), launchAt(t + DT)];
      expect(gap(a, b), `${t}`).toBeLessThan(4);
    }
  });
  it('조종은 사출이 끝난 뒤에 넘어온다', () => {
    const g = new Sortie(mulberry32(1));
    expect(g.phase).toBe('launch');
    g.trigger = true;
    const e = run(g, LAUNCH.dip - 0.2);
    expect(of(e, 'shot')).toHaveLength(0);
    expect(g.flying).toBe(false);
    expect(of(e, 'step').map((x) => x.step)).toEqual(['steam', 'lock', 'burner', 'stroke', 'dip']);
    run(g, 0.4);
    expect(g.phase).toBe('climb');
    expect(g.flying).toBe(true);
  });
  it('건너뛰면 바로 상승이고 두 번은 안 된다', () => {
    const g = new Sortie(mulberry32(1));
    expect(g.skipLaunch()).toBe(true);
    expect(g.phase).toBe('climb');
    expect(g.skipLaunch()).toBe(false);
  });
});

describe('비행', () => {
  it('부스트를 켜면 빨라지고 잔량과 연료가 더 준다', () => {
    const [a, b] = [quiet(), quiet()];
    b.boosting = true;
    run(a, 3);
    run(b, 3);
    expect(b.me.speed).toBeGreaterThan(a.me.speed + 40);
    expect(b.boost).toBeLessThan(0.6);
    expect(b.fuel).toBeLessThan(a.fuel);
    expect(b.burning).toBe(true);
  });
  it('부스트를 다 쓰면 꺼지고 다시 차야 켜진다', () => {
    const g = quiet();
    g.boosting = true;
    run(g, JET.burn + 0.3);
    expect(g.burning).toBe(false);
    run(g, JET.refill * 0.25);
    expect(g.burning || g.boost > 0).toBe(true);
  });
  it('스로틀이 순항 속도를 정한다', () => {
    const [a, b] = [quiet(), quiet()];
    a.throttle = 0;
    b.throttle = 1;
    run(a, 8);
    run(b, 8);
    expect(a.me.speed).toBeLessThan(JET.slow + 25);
    expect(b.me.speed).toBeGreaterThan(JET.fast - 25);
  });
  it('왼쪽으로 꺾으면 yaw가 늘고 기체가 기운다', () => {
    const g = quiet();
    run(g, 1, () => g.steer(-1, 0));
    expect(g.me.yaw).toBeGreaterThan(0.2);
    expect(Math.abs(g.me.bank)).toBeGreaterThan(0.2);
  });
  it('조준점은 한 번에 멀리 가지 못한다', () => {
    const g = quiet();
    g.point(3, 3);
    expect(Math.abs(g.aim.yaw - g.me.yaw)).toBeLessThanOrEqual(0.7001);
    expect(g.aim.pitch).toBeLessThanOrEqual(JET.climb);
  });
  it('손을 놓으면 수평을 잡고, 상승 단계에서는 계속 오른다', () => {
    const g = quiet();
    g.me.pitch = -0.4;
    run(g, 4);
    expect(Math.abs(g.me.pitch)).toBeLessThan(0.15);
    const up = at('climb');
    const y = up.me.y;
    run(up, 3);
    expect(up.me.y).toBeGreaterThan(y + 100);
  });
  it('바다로 곤두박질해도 수면에서 들어 올린다', () => {
    const g = quiet();
    g.place(0, 60, -1500);
    run(g, 5, () => g.point(g.me.yaw, -1));
    expect(g.me.y).toBeGreaterThanOrEqual(JET.floor);
    expect(g.failed).toBeNull();
  });
  it('섬 위에서는 땅보다 높이 난다', () => {
    const g = quiet('sam');
    g.place(ISLE.x, 20, ISLE.z);
    run(g, 0.2);
    expect(g.me.y).toBeGreaterThan(60);
  });
  it('싸움터를 벗어나면 기수가 저절로 돌아온다', () => {
    const g = quiet();
    g.place(0, 1200, THEATER.z - THEATER.r - 700);
    run(g, 14);
    expect(Math.hypot(g.me.x - THEATER.x, g.me.z - THEATER.z)).toBeLessThan(THEATER.r + 1400);
  });
  it('긴 프레임도 잘게 나눠 셈한다', () => {
    const [a, b] = [at('climb'), at('climb')];
    for (let i = 0; i < 8; i++) a.step(0.25);
    for (let i = 0; i < 120; i++) b.step(DT);
    expect(gap(a.me, b.me)).toBeLessThan(12);
  });
});

describe('기관포', () => {
  it('탄약 450발로 시작하고 초당 20발이 나간다', () => {
    const g = quiet();
    expect(g.ammo).toBe(450);
    g.trigger = true;
    const e = run(g, 1);
    expect(of(e, 'shot').length).toBeGreaterThanOrEqual(CANNON.rate - 1);
    expect(of(e, 'shot').length).toBeLessThanOrEqual(CANNON.rate + 1);
    expect(g.ammo).toBe(450 - g.shots);
  });
  it('계속 쏘면 과열되어 멎고, 식으면 다시 나간다', () => {
    const g = quiet();
    g.trigger = true;
    const e = run(g, 1.05 / CANNON.heat / CANNON.rate);
    expect(of(e, 'hot')).toHaveLength(1);
    expect(g.firing).toBe(false);
    run(g, (1 - CANNON.resume) / CANNON.cool + 0.1);
    expect(g.firing).toBe(true);
  });
  it('놓고 있으면 식는다', () => {
    const g = quiet();
    g.heat = 0.5;
    run(g, 1);
    expect(g.heat).toBeCloseTo(0.5 - CANNON.cool, 1);
  });
  it('탄약이 없으면 빈 소리만 난다', () => {
    const g = quiet();
    g.ammo = 0;
    g.trigger = true;
    const e = run(g, 0.5);
    expect(of(e, 'dry')).toHaveLength(1);
    expect(of(e, 'shot')).toHaveLength(0);
  });
  it('조준선에 든 적기를 맞혀 떨어뜨린다', () => {
    const g = quiet();
    const f = g.foes[0]!;
    g.foes = [f];
    g.trigger = true;
    const e = run(g, 6, () => {
      const d = dirFromAngles(g.me.yaw, g.me.pitch);
      if (f.hp > 0) Object.assign(f, { x: g.me.x + d.x * 400, y: g.me.y + d.y * 400, z: g.me.z + d.z * 400, vx: g.me.vx, vy: g.me.vy, vz: g.me.vz });
    });
    expect(of(e, 'kill')[0]!.by).toBe('gun');
    expect(g.gunKills).toBe(1);
    expect(g.shotsHit).toBeGreaterThanOrEqual(Math.ceil(FOES.raider.hp / CANNON.damage));
  });
});

describe('락온', () => {
  it.each([[0, 0], [0.1, 1], [0.5, 2], [0.8, 3], [1, 4]])('게이지 %s에서 비프는 %s단계다', (g, stage) => {
    expect(beepOf(g).stage).toBe(stage);
  });
  it('찰수록 잦고 높아지고, 다 차면 이어지는 소리다', () => {
    const l = [0.1, 0.5, 0.8, 1].map(beepOf);
    for (let i = 1; i < 4; i++) {
      expect(l[i]!.freq).toBeGreaterThan(l[i - 1]!.freq);
      expect(l[i]!.every).toBeLessThan(l[i - 1]!.every);
    }
  });
  it('원뿔 밖, 너무 먼 곳, 너무 가까운 곳은 잡지 못한다', () => {
    const { me } = quiet();
    const on = (off: number, d: number): boolean => {
      const v = dirFromAngles(me.yaw + off, me.pitch);
      return inCone(me, { x: me.x + v.x * d, y: me.y + v.y * d, z: me.z + v.z * d });
    };
    expect(on(0, 1000)).toBe(true);
    expect(on(AAM.cone + 0.05, 1000)).toBe(false);
    expect(on(0, AAM.range + 50)).toBe(false);
    expect(on(0, AAM.min - 20)).toBe(false);
  });
  /** 적기 하나를 기수 앞 d(m)에 묶어 둔다 */
  const pinned = (d = 1200) => {
    const g = quiet();
    const f = g.foes[0]!;
    g.foes = [f];
    const hold = (off = 0): void => {
      const v = dirFromAngles(g.me.yaw + off, g.me.pitch);
      Object.assign(f, { x: g.me.x + v.x * d, y: g.me.y + v.y * d, z: g.me.z + v.z * d, vx: g.me.vx, vy: g.me.vy, vz: g.me.vz });
    };
    hold();
    return { g, f, hold };
  };
  it('겨누고 있으면 1.5초에 다 차고 비프가 단계대로 오른다', () => {
    const { g, hold } = pinned();
    const e = run(g, AAM.up + 0.15, () => hold());
    expect(g.lock.gauge).toBe(1);
    expect(of(e, 'locked')).toHaveLength(1);
    const st = of(e, 'beep').map((b) => b.stage);
    expect([...st].sort()).toEqual(st);
    expect(new Set(st)).toEqual(new Set([1, 2, 3, 4]));
  });
  it('놓치면 게이지가 줄어 0이 된다', () => {
    const { g, hold } = pinned();
    run(g, 1, () => hold());
    const was = g.lock.gauge;
    run(g, 0.4, () => hold(0.6));
    expect(g.lock.gauge).toBeLessThan(was);
    run(g, 1.2, () => hold(0.6));
    expect(g.lock.gauge).toBe(0);
    expect(g.lock.id).toBeNull();
  });
  it('다 차기 전에는 미사일이 나가지 않는다', () => {
    const { g, hold } = pinned();
    run(g, 0.8, () => hold());
    expect(g.fire()).toBeNull();
    expect(g.missilesLeft).toBe(AAM.count);
  });
  it('미사일이 떨어지면 락온도 없다', () => {
    const { g, hold } = pinned();
    g.missilesLeft = 0;
    run(g, 2, () => hold());
    expect(g.lock.gauge).toBe(0);
  });
  it('검증 훅은 표적을 앞에 두고 게이지를 채운다', () => {
    const g = quiet();
    const id = g.lockOn(g.foes[2]!.id);
    expect(id).toBe(g.foes[2]!.id);
    expect(g.lock).toEqual({ id, gauge: 1 });
    expect(inCone(g.me, g.foes[2]!)).toBe(true);
    expect(g.lockOn(12345)).toBeNull();
  });
});

describe('공대공 미사일', () => {
  it('락온한 적기를 쫓아가 떨어뜨리고 연기를 남길 자취가 이어진다', () => {
    const g = quiet();
    g.lockOn(g.foes[0]!.id);
    const m = g.fire()!;
    expect(m.target).toBe(g.foes[0]!.id);
    const e = run(g, AAM.life);
    expect(of(e, 'hit')[0]!.by).toBe('missile');
    expect(of(e, 'kill').some((k) => k.who.id === m.target && k.by === 'missile')).toBe(true);
    expect([g.missileHits, g.missilesFired, g.missilesLeft]).toEqual([1, 1, AAM.count - 1]);
  });
  it('피해는 공격기를 한 발에, 에이스를 두 발에 잡는 만큼이다', () => {
    expect(AAM.damage).toBeGreaterThanOrEqual(FOES.raider.hp);
    expect(AAM.damage).toBeLessThan(FOES.ace.hp);
    expect(AAM.damage * 2).toBeGreaterThanOrEqual(Math.max(FOES.ace.hp, SHIP.hp));
  });
  it('쏘고 나면 게이지가 줄고 잠깐 쉬어야 다시 나간다', () => {
    const g = quiet();
    g.lockOn();
    expect(g.fire()).not.toBeNull();
    expect(g.lock.gauge).toBeLessThan(1);
    g.lock.gauge = 1;
    expect(g.fire()).toBeNull();
  });
  it('여섯 발을 다 쓰면 끝이다', () => {
    const g = quiet();
    for (let i = 0; i < AAM.count; i++) {
      g.lockOn();
      expect(g.fire(), `${i}`).not.toBeNull();
      run(g, AAM.gap + 0.05);
    }
    expect(g.lockOn()).toBeNull();
    expect(g.missilesLeft).toBe(0);
  });
  it('표적이 사라지면 곧게 가다 스스로 터진다', () => {
    const g = quiet();
    g.lockOn();
    const m = g.fire()!;
    g.kill(m.target);
    const e = run(g, 1.6);
    expect(g.missiles).not.toContain(m);
    expect(of(e, 'burst').length + of(e, 'splash').length).toBeGreaterThan(0);
    expect(g.missileHits).toBe(0);
  });
  it('에이스는 멀리서 쏜 미사일을 두 번까지 플레어로 흘린다', () => {
    const g = at('ace', 3);
    const ace = g.ace!;
    expect(ace.flares).toBe(ACE_FLARE.sets);
    g.foes = [ace];
    ace.missiles = 0;
    g.lockOn(ace.id);
    g.fire();
    const e = run(g, 6);
    expect(of(e, 'foeflare').length).toBeGreaterThan(0);
    expect(ace.flares).toBeLessThan(ACE_FLARE.sets);
  });
});

describe('경보와 플레어', () => {
  it('쫓는 미사일이 없으면 꺼져 있다', () => {
    expect(quiet().rwr).toEqual({ on: false, threat: null, dist: 0, eta: 0, dir: 0, source: '', bearing: 0 });
  });
  it.each([['sam', 'sam', '방공미사일'], ['enemy', 'missile', '공격기 약탈자'], ['ace', 'missile', '검은 갈매기']] as const)('%s 위협에는 이름·방향·거리·남은 시간이 뜬다', (kind, threat, source) => {
    const g = quiet('sam');
    expect(g.threat(kind)).not.toBeNull();
    const { rwr } = g;
    expect(rwr).toMatchObject({ on: true, threat, source });
    expect(rwr.dist).toBeGreaterThan(200);
    expect(rwr.eta).toBeGreaterThan(0);
    expect(rwr.dir).toBeGreaterThanOrEqual(1);
    expect(rwr.dir).toBeLessThanOrEqual(12);
  });
  it('가장 먼저 닿을 것을 알린다', () => {
    const g = quiet('sam');
    g.threat('enemy');
    g.threat('sam');
    expect(g.rwr.eta).toBeCloseTo(Math.min(...g.hunters.map((m) => etaOf(m, g.me))), 5);
  });
  it('다가올수록 거리와 시간이 준다', () => {
    const g = quiet();
    g.threat('enemy');
    run(g, 0.8);
    const a = g.rwr;
    run(g, 0.6);
    expect(g.rwr.dist).toBeLessThan(a.dist);
    expect(g.rwr.eta).toBeLessThan(a.eta);
  });
  it('남은 시간은 거리 나누기 다가오는 빠르기고, 멀어지면 99다', () => {
    const still = { x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0 };
    expect(etaOf({ x: 0, y: 0, z: -400, vx: 0, vy: 0, vz: 100 }, still)).toBeCloseTo(4);
    expect(etaOf({ x: 0, y: 0, z: -400, vx: 0, vy: 0, vz: -100 }, still)).toBe(99);
  });
  it('가만히 있으면 맞는다', () => {
    const g = quiet();
    g.threat('enemy');
    const e = run(g, HUNTER.missile.life);
    expect(of(e, 'hurt').some((h) => h.by === 'missile')).toBe(true);
    expect(g.hull).toBeLessThanOrEqual(JET.hull - HUNTER.missile.damage);
  });
  it('플레어는 한 묶음에 여덟 발이 차례로 흩어진다', () => {
    const g = quiet();
    expect(g.flare()).toBe(true);
    run(g, 0.2);
    const few = g.flares.length;
    run(g, FLARE.each * FLARE.every);
    expect(few).toBeGreaterThan(0);
    expect(few).toBeLessThan(FLARE.each);
    expect(g.flares).toHaveLength(FLARE.each);
    expect(g.decoys).toBe(FLARE.each);
    const side = g.flares.map((f) => f.x - g.me.x);
    expect(Math.min(...side)).toBeLessThan(0);
    expect(Math.max(...side)).toBeGreaterThan(0);
  });
  it('네 묶음뿐이고 연달아 뿌리지 못한다', () => {
    const g = quiet();
    expect(FLARE.sets).toBe(4);
    expect(g.flare()).toBe(true);
    expect(g.flare()).toBe(false);
    for (let i = 1; i < FLARE.sets; i++) {
      run(g, FLARE.gap + 0.05);
      expect(g.flare()).toBe(true);
    }
    run(g, FLARE.gap + 0.05);
    expect(g.flare()).toBe(false);
    expect(of(g.events, 'noflare')).toHaveLength(1);
  });
  it('기만 규칙: 타는 열원이 있고, 거리 안이고, 코앞이 아니어야 한다', () => {
    expect(fooled(800, 2, 1)).toBe(true);
    expect(fooled(800, 2, 0)).toBe(false);
    expect(fooled(FLARE.reach + 1, 5, 8)).toBe(false);
    expect(fooled(60, FLARE.late - 0.05, 8)).toBe(false);
  });
  it('때맞춰 뿌리면 미사일이 열원으로 끌려가 빗나간다', () => {
    const g = quiet();
    g.threat('enemy');
    let used = false;
    const e = run(g, 6, () => {
      if (!used && g.rwr.on && g.rwr.eta < 1.6) used = g.flare();
    });
    expect(used).toBe(true);
    expect(of(e, 'decoyed')).toHaveLength(1);
    expect(g.deceived).toBe(1);
    expect(of(e, 'hurt').filter((h) => h.by === 'missile')).toHaveLength(0);
    expect(g.rwr.on).toBe(false);
  });
  it('방공미사일도 같은 규칙으로 속는다', () => {
    const g = quiet('sam');
    g.threat('sam');
    let used = false;
    run(g, 9, () => {
      if (!used && g.rwr.on && g.rwr.eta < 1.8) used = g.flare();
    });
    expect(g.deceived).toBeGreaterThan(0);
  });
  it('다 타 버린 열원은 속이지 못한다', () => {
    const g = quiet();
    g.flare();
    run(g, FLARE.burn + FLARE.each * FLARE.every + 0.2);
    expect(g.flares).toHaveLength(0);
    g.threat('enemy');
    run(g, 1);
    expect(g.deceived).toBe(0);
  });
  /** eta가 react초가 되면 부스트를 켜고 side 쪽으로 꺾는다 (-1 왼쪽) */
  const breakTo = (kind: 'enemy' | 'sam', side: number, react = 1.1): Sortie => {
    const g = quiet();
    g.foes = [];
    g.threat(kind);
    run(g, 12, () => {
      const near = g.rwr.on && g.rwr.eta < react;
      g.boosting = near;
      g.steer(near ? side : 0, near ? 0.6 : 0);
    });
    return g;
  };
  it.each(['enemy', 'sam'] as const)('%s: 오는 쪽으로 막판에 꺾으면 지나치고, 등을 보이면 맞는다', (kind) => {
    const side = quiet().me.yaw >= 0 ? -1 : 1;
    const into = breakTo(kind, side);
    expect([into.evaded, into.hitCount]).toEqual([1, 0]);
    const away = breakTo(kind, -side);
    expect([away.evaded, away.hitCount]).toEqual([0, 1]);
  });
});

describe('방공망', () => {
  it('해안 발사대는 섬의 뭍에, 발사함은 바다에 있다', () => {
    for (const s of SITES) expect(s.y).toBeGreaterThan(3);
    expect(Math.hypot(SHIP.x - ISLE.x, SHIP.z - ISLE.z)).toBeGreaterThan(ISLE.r);
  });
  it('요격이 끝나면 깨어나 저절로 쏘고 경보가 울린다', () => {
    const g = at('intercept');
    for (const f of [...g.alive]) g.kill(f.id);
    const e = run(g, 7);
    expect(of(e, 'phase')[0]!.phase).toBe('sam');
    expect(of(e, 'sam').length).toBeGreaterThan(0);
    expect(of(e, 'incoming').length).toBeGreaterThan(0);
    expect(g.samsFired).toBeGreaterThan(0);
  });
  it('한꺼번에 둘까지만 뜬다', () => {
    const g = at('sam');
    let most = 0;
    run(g, 20, () => {
      most = Math.max(most, g.samsUp);
      g.hull = JET.hull;
    });
    expect(most).toBeGreaterThan(0);
    expect(most).toBeLessThanOrEqual(2);
  });
  it('발사함은 요격 단계에서는 표적이 아니고, 방공망부터 잡을 수 있다', () => {
    expect(at('intercept').marks.some((m) => m.id === SHIP.id)).toBe(false);
    const g = at('sam');
    expect(g.lockOn(SHIP.id)).toBe(SHIP.id);
    g.kill(SHIP.id);
    expect(g.ship.state).toBe('sunk');
    expect(of(g.events, 'sunk')).toHaveLength(1);
  });
});

describe('적기', () => {
  it('요격 편대는 넷이고 12시에서 들어온다', () => {
    const g = new Sortie(mulberry32(5));
    g.jump('intercept');
    const c = of(g.events, 'contact')[0]!;
    expect(c).toMatchObject({ n: 4, role: 'raider' });
    expect([11, 12, 1]).toContain(c.clock);
    expect(g.alive).toHaveLength(4);
  });
  it('나를 쫓아 거리를 좁히고 기총을 쏜다', () => {
    const g = at('intercept');
    const was = gap(g.foes[0]!, g.me);
    const e = run(g, 40, (_, t) => {
      g.hull = JET.hull;
      g.steer(Math.sin(t * 0.4) * 0.5, 0);
    });
    expect(Math.min(...g.alive.map((f) => gap(f, g.me)))).toBeLessThan(was);
    expect(of(e, 'gun').length).toBeGreaterThan(0);
  });
  it('미사일도 쏜다', () => {
    let n = 0;
    for (let s = 1; s <= 4; s++) {
      const g = at('intercept', s);
      n += of(run(g, 25, () => {
        g.hull = JET.hull;
      }), 'incoming').length;
    }
    expect(n).toBeGreaterThan(1);
  });
  it('내 미사일이 붙으면 꺾어 피한다', () => {
    const g = quiet();
    const f = g.foes[0]!;
    g.foes = [f];
    g.lockOn(f.id);
    g.fire();
    let evade = false;
    run(g, 4, () => {
      evade ||= f.state === 'evade';
    });
    expect(evade).toBe(true);
  });
  it('쫓기·꺾기·벗어나기를 오간다', () => {
    const g = at('intercept');
    const seen = new Set<string>();
    run(g, 40, () => {
      g.hull = JET.hull;
      g.phaseT = Math.min(g.phaseT, 50);
      for (const f of g.foes) seen.add(f.state);
    });
    for (const s of ['chase', 'extend']) expect(seen).toContain(s);
  });
  it('맞아 죽으면 떨어지다 물에 빠져 사라진다', () => {
    const g = quiet();
    const { id } = g.foes[0]!;
    expect(g.kill(id)).toBe(true);
    expect(g.foes[0]!.state).toBe('falling');
    run(g, 13);
    expect(g.foes.some((f) => f.id === id)).toBe(false);
    expect(g.kills).toBe(1);
  });
  it('에이스는 공격기보다 단단하고 빠르고 잘 돈다', () => {
    for (const k of ['hp', 'speed', 'turn', 'missiles', 'hit'] as const) expect(FOES.ace[k]).toBeGreaterThan(FOES.raider[k]);
    expect(FOES.ace.turn).toBeLessThan(JET.yawRate);
  });
});

describe('단계의 흐름', () => {
  it('여덟 단계가 약속한 차례고 이름이 있다', () => {
    expect(PHASES).toEqual(['launch', 'climb', 'cloud', 'intercept', 'sam', 'ace', 'return', 'ending']);
    for (const p of PHASES) expect(PHASE_TEXT[p].length).toBeGreaterThan(1);
  });
  it('어느 단계로든 바로 들어간다', () => {
    for (const p of PHASES) {
      const g = new Sortie(mulberry32(2));
      g.jump(p);
      expect(g.phase).toBe(p);
      g.step(DT);
      expect(g.failed).toBeNull();
    }
  });
  it('구름층을 뚫는 동안 속에 들었다가 위에서 벗어나면 편대를 만난다', () => {
    const g = at('climb');
    const e = run(g, 25);
    expect(of(e, 'phase').map((p) => p.phase).slice(0, 2)).toEqual(['cloud', 'intercept']);
    expect(of(e, 'inside').slice(0, 2).map((i) => i.on)).toEqual([true, false]);
    expect(g.me.y).toBeGreaterThan(DECK_LAYER.top);
  });
  it('방공망에서 두 발을 따돌리면 에이스가 온다', () => {
    const g = at('sam');
    g.evaded += 2;
    const e = run(g, 15, () => {
      g.hull = JET.hull;
    });
    expect(of(e, 'phase').map((p) => p.phase)).toContain('ace');
    expect(g.ace).not.toBeNull();
    expect(of(e, 'contact').at(-1)!.role).toBe('ace');
  });
  it('증원과 함께 예비 무장창이 열린다', () => {
    const g = new Sortie(mulberry32(4));
    Object.assign(g, { missilesLeft: 0, flaresLeft: 0, ammo: 10 });
    g.jump('ace');
    expect([g.missilesLeft, g.flaresLeft, g.ammo]).toEqual([RESERVE.missiles, RESERVE.flares, RESERVE.ammo]);
    expect(of(g.events, 'rearm')).toHaveLength(1);
  });
  it('에이스 단계에서 다 쏴 버려도 빈손으로 남지 않는다', () => {
    const g = at('ace');
    Object.assign(g, { missilesLeft: 0, ammo: 0 });
    run(g, RESERVE.after + 0.3, () => {
      g.hull = JET.hull;
    });
    expect(g.missilesLeft).toBe(RESERVE.more.missiles);
    expect(g.ammo).toBe(RESERVE.more.ammo);
  });
  it('에이스만, 또는 발사함만 잡아서는 끝나지 않는다', () => {
    const a = at('ace');
    a.kill(a.ace!.id);
    a.step(DT);
    expect(a.phase).toBe('ace');
    const b = at('ace');
    b.kill(SHIP.id);
    b.step(DT);
    expect(b.phase).toBe('ace');
    b.kill(b.ace!.id);
    b.step(DT);
    expect(b.phase).toBe('return');
  });
  it('돌아가는 길에는 연료가 새고 기체가 상해 있고 남은 적은 물러난다', () => {
    const g = at('ace');
    g.kill(SHIP.id);
    g.kill(g.ace!.id);
    g.step(DT);
    expect(g.fuel).toBeLessThanOrEqual(FUEL.left);
    expect(g.hull).toBeLessThanOrEqual(62);
    expect(g.alive).toHaveLength(0);
    expect(g.foes.some((f) => f.state === 'leave')).toBe(true);
    expect(g.hunters).toHaveLength(0);
  });
  it('손을 놓아도 항모로 돌아와 착함하고 이긴다', () => {
    const g = at('return');
    const e = run(g, 60);
    // 연료 경고는 착함 유도로 넘어가기 전에 울린다
    expect(e.findIndex((x) => x.t === 'lowfuel')).toBeGreaterThan(-1);
    expect(e.findIndex((x) => x.t === 'lowfuel')).toBeLessThan(e.findIndex((x) => x.t === 'phase'));
    expect(of(e, 'phase').map((p) => p.phase)).toEqual(['ending']);
    expect(of(e, 'land').map((l) => l.step)).toEqual(['veil', 'approach', 'arrest', 'park']);
    expect(g.done).toBe(true);
    expect(g.failed).toBeNull();
  });
});

describe('착함', () => {
  it('내려올수록 낮아지고 줄에 걸려 선다', () => {
    expect(landAt(2).y).toBeGreaterThan(landAt(5).y);
    expect(landAt(LAND.touch).y).toBeCloseTo(BOAT.deck + BOAT.gear, 1);
    expect(landAt(LAND.stop).speed).toBe(0);
    expect(landAt(LAND.end)).toMatchObject({ step: 'park', speed: 0 });
  });
  it('멈추는 자리가 갑판 안이다', () => {
    const p = landAt(LAND.end);
    expect(p.z).toBeGreaterThan(BOAT.bow);
    expect(p.z).toBeLessThan(BOAT.stern);
    expect(Math.abs(p.x)).toBeLessThan(36);
  });
  it('구름으로 덮는 동안 자리를 옮긴다', () => {
    expect(landAt(LAND.veil).mist).toBeGreaterThan(0.95);
    expect(landAt(4).mist).toBe(0);
  });
});

describe('승패', () => {
  it('내구가 0이면 진다', () => {
    const g = quiet();
    g.damage(70);
    expect(of(g.events, 'lowhull')).toHaveLength(1);
    g.damage(70);
    expect(g.failed).toBe('hull');
    expect(g.hull).toBe(0);
    expect(g.over).toBe(true);
    expect(g.flare() || !!g.fire()).toBe(false);
  });
  it('연료가 떨어지면 진다', () => {
    const g = quiet();
    g.fuel = 0.05;
    run(g, 2);
    expect(g.failed).toBe('fuel');
  });
  it('싸움터 끝에서 부스트를 켜고 돌아와도 연료가 남는다', () => {
    const g = at('return');
    g.place(0, 1200, THEATER.z - THEATER.r);
    g.throttle = 1;
    run(g, 80, () => {
      g.boosting = true;
    });
    expect(g.failed).toBeNull();
    expect(g.done).toBe(true);
    expect(g.fuel).toBeGreaterThan(1);
  });
  it('제한 시간을 넘기면 지고 1분 전에 알린다', () => {
    const g = quiet();
    g.time = LIMIT - 60.1;
    expect(of(run(g, 0.3), 'time')).toHaveLength(1);
    g.time = LIMIT - 0.05;
    run(g, 0.2);
    expect(g.failed).toBe('time');
  });
  it('갑판 위와 착함 중에는 다치지 않는다', () => {
    const g = new Sortie(mulberry32(1));
    g.damage(50);
    expect(g.hull).toBe(100);
    const l = at('ending');
    const { hull } = l;
    l.damage(50);
    expect(l.hull).toBe(hull);
  });
  it('완료 훅은 남은 목표를 모두 치우고 이긴다', () => {
    const g = at('ace');
    g.complete();
    expect(g.done).toBe(true);
    expect(g.ship.state).toBe('sunk');
    expect(g.kills).toBe(3);
  });
  it('같은 씨앗, 같은 조작이면 같은 판이다', () => {
    const play = (): object => {
      const g = at('intercept', 9);
      g.trigger = true;
      run(g, 12, (_, t) => g.steer(Math.sin(t), 0.1));
      return { ...g.record(), x: g.me.x, z: g.me.z };
    };
    expect(play()).toEqual(play());
  });
});

/** 표적을 겨누고, 락온되면 쏘고, 경보가 울리면 플레어를 뿌리는 조종사 */
function pilot(seed: number, wobble: number, react: number): Sortie {
  const g = new Sortie(mulberry32(seed));
  g.throttle = 0.7;
  for (let t = 0; t < LIMIT + 20 && !g.over; t += DT) {
    const f = g.marks.find((m) => m.id === g.lock.id) ?? g.focus;
    if (f && ['intercept', 'sam', 'ace'].includes(g.phase)) {
      const a = anglesTo(g.me, gap(f, g.me) < 900 ? g.lead(f) ?? f : f);
      g.point(a.yaw + Math.sin(t * 1.3) * wobble, a.pitch + Math.cos(t * 1.7) * wobble);
      g.trigger = gap(f, g.me) < 850 && Math.sin(t * 1.4) > -0.4;
      if (g.lock.gauge >= 1 && !g.missiles.some((m) => m.from === 'me' && m.target === f.id)) g.fire();
    } else g.steer(0, 0);
    if (g.rwr.on && g.rwr.eta < react && !g.flares.length) g.flare();
    if (g.flying) g.throttle = 0.7;
    g.step(DT);
    g.events.length = 0;
  }
  return g;
}
describe('한 판', () => {
  it.each([1, 2, 3, 4, 5, 6])('씨앗 %s: 겨누고 쏘고 뿌리면 사출부터 착함까지 이긴다', (seed) => {
    const g = pilot(seed, 0.07, 2);
    expect(g.failed).toBeNull();
    expect(g.done).toBe(true);
    expect(g.time).toBeLessThan(LIMIT);
    expect(g.time).toBeGreaterThan(90);
    expect(g.kills).toBeGreaterThanOrEqual(1);
    expect(g.samsFired).toBeGreaterThan(0);
  });
  it('아무것도 하지 않으면 진다', () => {
    const g = new Sortie(mulberry32(7));
    run(g, LIMIT + 5);
    expect(g.failed).not.toBeNull();
  });
  it('자리와 속도에 숫자 아닌 값이 나오지 않는다', () => {
    const g = pilot(11, 0.1, 1.5);
    for (const v of [g.me.x, g.me.y, g.me.z, g.me.yaw, g.me.pitch, g.me.bank, g.fuel, g.hull]) expect(Number.isFinite(v)).toBe(true);
    expect(angleOf(sub(g.me, { x: 0, y: 0, z: 0 }), g.me)).toBeCloseTo(0, 3);
  });
});
