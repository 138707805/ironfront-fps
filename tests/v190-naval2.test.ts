import { describe, expect, it } from 'vitest';
import { mulberry32, wrapAngle } from '../src/core/math';
import { ACTIVE, CHARGE, CONTACT, CONVOY, EEL, Escort, ESCORT_PHASES, FISH, HELO, NOISE, PASSIVE, SHIP, VIPER, type EscortEvent, type Viper } from '../src/core/naval2';
import { ahead, flat, yawOf } from '../src/core/navalop';

const DT = 1 / 30;
const make = (seed = 3): Escort => new Escort(mulberry32(seed));
const run = (g: Escort, sec: number, each?: () => void): EscortEvent[] => {
  const out: EscortEvent[] = [];
  for (let t = 0; t < sec; t += DT) {
    each?.();
    g.step(DT);
    out.push(...g.events.splice(0));
  }
  return out;
};
const kinds = (l: EscortEvent[]): string[] => l.map((e) => e.t);
/** 잠수함 하나만 구축함 앞 d(m)에 둔 판. 스스로 쏘지는 않는다. */
const hunt = (d = 700, side = 0): { g: Escort; sub: Viper } => {
  const g = make();
  g.phase = 'hunter';
  g.steer(0, 0.2);
  const sub = g.spawn(-1, 0);
  Object.assign(sub, ahead(g.me, side, d), { fireT: 999, y: 100 });
  g.events = [];
  return { g, sub };
};

describe('해전 제2막: 흐름', () => {
  it('국면은 청음 → 한 척 → 두 척 → 끝의 차례다', () => expect(ESCORT_PHASES).toEqual(['listen', 'hunter', 'pack', 'clear']));
  it('4초 뒤 첫 잠수함이 파고든다', () => {
    const g = make();
    run(g, 3.5);
    expect(g.subs).toHaveLength(0);
    run(g, 1);
    expect([g.phase, g.alive.length]).toEqual(['hunter', 1]);
  });
  it('첫 잠수함을 잡으면 두 척이 함께 온다', () => {
    const g = make();
    g.jump('hunter');
    g.wound(g.alive[0]!, 999, { x: 0, y: 0, z: 0 });
    run(g, 4.2);
    expect([g.phase, g.alive.length]).toEqual(['pack', 2]);
  });
  it('세 척을 다 잡으면 끝난다', () => {
    const g = make();
    g.jump('pack');
    for (const s of g.alive) g.wound(s, 999, { x: 0, y: 0, z: 0 });
    const ev = run(g, 4.2);
    expect([g.phase, g.over]).toEqual(['clear', true]);
    expect(kinds(ev)).toContain('done');
  });
  it('모르는 국면으로는 건너뛰지 않는다', () => expect(make().jump('x')).toBe(false));
  it('가만히 두면 수송선을 잃고 진다', () => {
    const g = make();
    run(g, 220);
    expect(g.failed).toBe('convoy');
    expect(g.afloat.length).toBe(4 - CONVOY.lose);
  });
});

describe('해전 제2막: 구축함과 선단', () => {
  it('선단은 정해진 빠르기로 북쪽으로 간다', () => {
    const g = make();
    const z = g.ships.map((s) => s.z);
    run(g, 10);
    g.ships.forEach((s, i) => expect(z[i]! - s.z).toBeCloseTo(CONVOY.speed * 10, -1));
  });
  it('선단은 네 척이고 두 척을 잃으면 진다', () => {
    const g = make();
    expect(g.ships).toHaveLength(4);
    expect(new Set(g.ships.map((s) => s.name)).size).toBe(4);
    g.ships[0]!.sink = 0;
    run(g, 0.1);
    expect(g.failed).toBeNull();
    g.ships[1]!.sink = 0;
    run(g, 0.1);
    expect(g.failed).toBe('convoy');
  });
  it('속도 손잡이로 빨라지고, 키는 빠를수록 잘 듣는다', () => {
    const [a, b] = [make(), make()];
    a.steer(1, 0);
    b.steer(1, 1);
    run(a, 8);
    run(b, 8);
    expect(b.me.v).toBeCloseTo(SHIP.fast, 1);
    expect(a.me.v).toBeCloseTo(SHIP.slow, 1);
    expect(Math.abs(wrapAngle(b.me.yaw))).toBeGreaterThan(Math.abs(wrapAngle(a.me.yaw)));
  });
  it('D(오른쪽)를 주면 시계 방향으로 돈다', () => {
    const g = make();
    g.steer(1, 0.6);
    run(g, 2);
    expect(g.me.yaw).toBeLessThan(0);
  });
  it('느릴수록 조용히 들린다', () => {
    const g = make();
    g.me.v = SHIP.quiet;
    expect(g.hush).toBe(1);
    g.me.v = SHIP.fast;
    expect(g.hush).toBeCloseTo(0.2, 5);
  });
});

describe('해전 제2막: 소나', () => {
  it('수동 소나로는 방위부터 잡힌다', () => {
    const { g } = hunt(900);
    const ev = run(g, 1);
    expect(kinds(ev)).toContain('whisper');
    expect(g.contact!.by).toBe('passive');
    expect(g.contact!.ranged).toBe(false);
    expect(g.blips().find((b) => b.kind === 'sub')!.k).toBeNull();
  });
  it('오래 들으면 신뢰도가 올라 거리도 짐작한다', () => {
    const { g } = hunt(900);
    run(g, 9);
    expect(g.contact!.conf).toBeGreaterThan(PASSIVE.guess);
    expect(g.contact!.ranged).toBe(true);
  });
  it('수동 소나만으로는 신뢰도에 끝이 있다', () => {
    const { g, sub } = hunt(700);
    run(g, 40, () => Object.assign(sub, ahead(g.me, 0, 700)));
    expect(g.contact!.conf).toBeLessThanOrEqual(PASSIVE.cap + 1e-9);
    expect(g.contact!.conf).toBeGreaterThan(CONTACT.solid);
  });
  it('빨리 달리면 덜 들린다', () => {
    const [a, b] = [hunt(1000), hunt(1000)];
    run(a.g, 6, () => Object.assign(a.sub, ahead(a.g.me, 0, 1000)));
    run(b.g, 6, () => {
      b.g.steer(0, 1);
      Object.assign(b.sub, ahead(b.g.me, 0, 1000));
    });
    expect(b.g.contact!.conf).toBeLessThan(a.g.contact!.conf);
  });
  it('너무 멀면 들리지 않는다', () => {
    const { g, sub } = hunt(PASSIVE.range + 200);
    run(g, 5, () => Object.assign(sub, ahead(g.me, 0, PASSIVE.range + 200)));
    expect(g.contact).toBeNull();
  });
  it('능동 소나는 거리까지 바로 짚는다', () => {
    const { g, sub } = hunt(900);
    expect(g.ping()).toBe(true);
    const ev = g.events.splice(0);
    expect(ev.find((e) => e.t === 'ping')).toMatchObject({ n: 1 });
    run(g, 1.5);
    expect(g.mode).toBe('active');
    expect(g.contact!.conf).toBeGreaterThan(0.9);
    expect(flat(g.contact!.at, sub)).toBeLessThan(60);
  });
  it('능동 소나를 쏘면 자리가 드러나고 가까운 적이 되쏜다', () => {
    const { g, sub } = hunt(800);
    sub.fireT = 2;
    g.ping();
    expect(g.exposed).toBe(ACTIVE.exposed);
    expect(sub.state).toBe('flee');
    expect(kinds(g.events)).toContain('hostile');
    expect(g.eels[0]!.target).toBe(0);
  });
  it('능동 소나는 식을 때까지 다시 쏘지 못한다', () => {
    const { g } = hunt(900);
    g.ping();
    expect(g.ping()).toBe(false);
    run(g, ACTIVE.reload + 0.1);
    expect(g.ping()).toBe(true);
  });
  it('닿지 않는 거리에는 반향이 없다', () => {
    const { g } = hunt(ACTIVE.range + 100);
    g.ping();
    expect(g.events.find((e) => e.t === 'ping')).toMatchObject({ n: 0, dist: 0 });
  });
  it('수동으로 되돌리면 알린다', () => {
    const { g } = hunt();
    g.ping();
    g.events = [];
    g.listen();
    g.listen();
    expect(g.events).toEqual([{ t: 'mode', mode: 'passive' }]);
  });
  it('놓치면 신뢰도가 차츰 빠지고 접촉이 사라진다', () => {
    const { g, sub } = hunt(600);
    g.reveal();
    Object.assign(sub, ahead(g.me, 0, 5000));
    run(g, 5);
    expect(g.contact!.conf).toBeCloseTo(1 - CONTACT.fade * 5, 1);
    run(g, 1 / CONTACT.fade);
    expect(g.contact).toBeNull();
  });
  it('신뢰도가 낮을수록 추정 자리가 더 어긋난다', () => {
    const { g, sub } = hunt(900);
    run(g, 2);
    const wide = flat(g.contact!.at, sub);
    g.reveal();
    run(g, 0.3);
    expect(flat(g.contact!.at, sub)).toBeLessThan(wide * 0.5);
  });
});

describe('해전 제2막: 헬기', () => {
  it('접촉 자리로 날아가 소나를 담그면 정확히 잡힌다', () => {
    const { g, sub } = hunt(700);
    run(g, 9);
    expect(g.sendHelo()).toBe(true);
    const steps: string[] = [];
    run(g, 22, () => {
      if (steps.at(-1) !== g.helo.step) steps.push(g.helo.step);
      if (g.helo.step === 'dip') expect(g.contact!.by === 'dip' || g.contact!.conf < 1).toBe(true);
    });
    expect(steps.slice(0, 2)).toEqual(['out', 'dip']);
    expect(g.tally.dips).toBe(1);
    expect(sub.state).not.toBe('sunk');
  });
  it('담그는 동안 신뢰도가 가득하다', () => {
    const { g, sub } = hunt(600);
    g.reveal();
    g.sendHelo();
    run(g, 13, () => {
      if (g.helo.step === 'dip') Object.assign(sub, { x: g.helo.x + 40, z: g.helo.z });
    });
    expect(g.helo.step === 'dip' || g.helo.step === 'back').toBe(true);
    expect(g.contact!.conf).toBeGreaterThan(0.9);
  });
  it('일을 마치면 갑판으로 돌아와 쉬고 다시 나간다', () => {
    const { g } = hunt(500);
    g.reveal();
    g.sendHelo();
    expect(g.sendHelo()).toBe(false);
    run(g, 45);
    expect(g.helo.step).toBe('deck');
    expect(g.sendHelo()).toBe(true);
    expect(g.helo.trips).toBe(HELO.trips - 2);
  });
  it('나갈 수를 다 쓰면 알려 준다', () => {
    const { g } = hunt();
    g.helo.trips = 0;
    expect(g.sendHelo()).toBe(false);
    expect(g.events.at(-1)).toEqual({ t: 'dry', what: 'helo' });
  });
  it('접촉이 없으면 선단 앞을 살핀다', () => {
    const g = make();
    g.sendHelo();
    expect(g.helo.to.z).toBeLessThan(g.convoy.z);
  });
});

describe('해전 제2막: 공격', () => {
  it('신뢰도가 모자라면 쏘지 않고 까닭을 알린다', () => {
    const { g } = hunt();
    run(g, 0.5);
    expect(g.attack()).toBeNull();
    expect(kinds(g.events)).toContain('nofix');
    expect(g.torps).toBe(FISH.ammo);
  });
  it('멀면 어뢰, 바로 위면 폭뢰를 쓴다', () => {
    const a = hunt(800);
    a.g.reveal();
    expect(a.g.attack()).toBe('torp');
    const b = hunt(CHARGE.reach - 60);
    b.g.reveal();
    expect(b.g.attack()).toBe('charge');
    expect(b.g.charges).toHaveLength(CHARGE.n);
  });
  it('첫 어뢰는 기만기에 속고, 두 번째가 잡는다', () => {
    const { g, sub } = hunt(700);
    g.reveal();
    g.attack();
    const one = run(g, 20, () => void g.reveal());
    expect(kinds(one)).toContain('foiled');
    expect(sub.state).not.toBe('sunk');
    g.attack();
    const two = run(g, 45, () => void g.reveal());
    expect(kinds(two)).toContain('subdown');
    expect(g.tally.sunk).toBe(1);
  });
  it('헬기가 이끄는 어뢰는 속지 않는다', () => {
    const { g, sub } = hunt(700);
    g.reveal();
    g.attack();
    const ev = run(g, 30, () => {
      Object.assign(g.helo, { step: 'dip', t: 0, x: sub.x, z: sub.z });
    });
    expect(kinds(ev)).not.toContain('foiled');
    expect(kinds(ev)).toContain('subdown');
  });
  it('폭뢰는 깊이에 맞춰 터지고 가까운 잠수함을 다치게 한다', () => {
    const { g, sub } = hunt(120);
    g.reveal();
    g.attack();
    const ev = run(g, 10);
    expect(ev.filter((e) => e.t === 'deep')).toHaveLength(CHARGE.n);
    expect(sub.hp).toBeLessThan(VIPER.hp);
  });
  it('어뢰가 떨어지면 알려 준다', () => {
    const { g } = hunt(900);
    g.reveal();
    g.torps = 0;
    expect(g.attack()).toBeNull();
    expect(g.events.at(-1)).toEqual({ t: 'dry', what: 'torp' });
  });
  it('쏜 뒤에는 장전을 기다린다', () => {
    const { g } = hunt(900);
    g.reveal();
    g.attack();
    expect(g.attack()).toBeNull();
    run(g, FISH.reload + 0.1, () => void g.reveal());
    expect(g.attack()).toBe('torp');
  });
  it('가라앉은 잠수함은 접촉에서 사라지고 깊이 내려간다', () => {
    const { g, sub } = hunt();
    g.reveal();
    g.wound(sub, 999, { x: 0, y: 0, z: 0 });
    expect(g.contact).toBeNull();
    const y = sub.y;
    run(g, 2);
    expect(sub.y).toBeGreaterThan(y + 10);
  });
});

describe('해전 제2막: 적 어뢰', () => {
  it('구축함을 맞히면 내구가 깎이고 물이 샌다', () => {
    const { g, sub } = hunt(500);
    g.bite(sub, 0);
    run(g, 25);
    expect(g.hp).toBe(100 - EEL.damage);
    expect(g.body.leaks.length + g.body.flood).toBeGreaterThan(0);
  });
  it('기만기를 던지면 어뢰가 그쪽으로 간다', () => {
    const { g, sub } = hunt(600);
    g.bite(sub, 0);
    let thrown = false;
    const ev = run(g, 28, () => {
      if (!thrown && g.danger && g.danger.dist < 400) thrown = g.decoy();
    });
    expect(kinds(ev)).toContain('lured');
    expect(g.hp).toBe(100);
  });
  it('기만기는 다시 던질 때까지 기다리고, 다 쓰면 알린다', () => {
    const { g } = hunt();
    expect(g.decoy()).toBe(true);
    expect(g.decoy()).toBe(false);
    g.decoys = 0;
    run(g, NOISE.reload + 0.1);
    g.decoy();
    expect(g.events.at(-1)).toEqual({ t: 'dry', what: 'noise' });
  });
  it('수송선은 두 발을 맞아야 가라앉는다', () => {
    const { g } = hunt();
    const ship = g.ships[0]!;
    const near = { x: ship.x + 160, z: ship.z };
    g.bite(near, 1);
    const one = run(g, 10);
    expect(kinds(one)).toContain('cargohit');
    g.bite({ x: ship.x + 160, z: ship.z }, 1);
    const two = run(g, 10);
    expect(kinds(two)).toContain('cargolost');
    expect(g.afloat).toHaveLength(3);
  });
  it('다가오는 어뢰를 위험으로 꼽고, 방위로 알린다', () => {
    const { g, sub } = hunt(700, 0.6);
    g.bite(sub, 0);
    const e = g.events.find((x) => x.t === 'hostile') as Extract<EscortEvent, { t: 'hostile' }>;
    expect(e.yaw).toBeCloseTo(yawOf(g.me, sub), 5);
    expect(g.danger!.dist).toBeCloseTo(700, 0);
  });
  it('기만기를 쫓는 어뢰는 위험에서 빠진다', () => {
    const { g, sub } = hunt(300);
    g.bite(sub, 0).lure = { x: 0, y: 0, z: 0 };
    expect(g.danger).toBeNull();
  });
});

describe('해전 제2막: 판 하나', () => {
  it('소나와 헬기를 섞어 쓰면 이길 수 있다', () => {
    let won = 0;
    for (const seed of [1, 2, 3, 4, 5]) {
      const g = make(seed);
      let think = 0;
      run(g, 300, () => {
        if (g.over || (think -= DT) > 0) return;
        think = 0.5;
        const c = g.contact;
        const dg = g.danger;
        const want = c?.ranged ? yawOf(g.me, c.at) : yawOf(g.me, { x: 0, z: g.convoy.z - 200 });
        g.steer(dg && dg.dist < 500 ? 1 : -wrapAngle(want - g.me.yaw) * 2, c && c.conf > 0.5 ? 0.8 : 0.4);
        if (dg && dg.dist < 520) g.decoy();
        if (c && c.conf > 0.3 && c.conf < 0.62) g.sendHelo();
        if (c && c.conf >= 0.55) g.attack();
        if (g.pingT <= 0) g.listen();
      });
      if (g.phase === 'clear') won++;
    }
    expect(won).toBeGreaterThanOrEqual(3);
  });
  it('기록에 건진 배와 잡은 수가 남는다', () => {
    const g = make();
    expect(g.record()).toMatchObject({ saved: 4, sunk: 0, hp: 100 });
    g.jump('clear');
    expect(g.record().sunk).toBe(3);
  });
  it('소나 화면에는 접촉·어뢰·선단·헬기가 뜬다', () => {
    const { g, sub } = hunt(500);
    g.reveal();
    g.bite(sub, 0);
    g.sendHelo();
    expect(new Set(g.blips().map((b) => b.kind))).toEqual(new Set(['sub', 'eel', 'ship', 'helo']));
  });
  it('검증용 준비는 장전과 접촉을 채운다', () => {
    const { g } = hunt(600);
    expect(g.ready()).toBe(true);
    expect(g.contact!.conf).toBe(1);
    expect(g.attack()).toBe('torp');
  });
});
