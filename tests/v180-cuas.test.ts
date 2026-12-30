import { describe, expect, it } from 'vitest';
import {
  acousticOf, AntiDroneShotgun, CAGE, cageDamage, CloseDefense, contactOf, CUAS, Cuas, idleCuas, IMMUNE_TEXT, inCone, Interceptors, isEarly, isKind, JammerGun, KIND_NAME, LAYERS, NetGun, Radar, scatterDamage, SiteJammer, strayOf,
  type DroneKind, type Layer, type Uav,
} from '../src/core/cuas';
import { anglesTo } from '../src/core/flight';
import { mulberry32, type Vec3 } from '../src/core/math';
import cuasSrc from '../src/core/cuas.ts?raw';
import fpvSrc from '../src/core/fpvdroner.ts?raw';
import raidSrc from '../src/core/trenchcuas.ts?raw';

const DT = 1 / 30;
const EYE = { x: 0, y: 1.6, z: 0 };
let no = 0;
const uav = (at: Partial<Vec3>, kind: DroneKind = 'wireless', hp = 2): Uav => ({ id: no++, kind, x: 0, y: 6, z: -20, ...at, vx: 0, vy: 0, vz: 0, hp, hot: true, link: 0, spoof: 0 });
const aimAt = (d: Vec3) => ({ eye: EYE, ...anglesTo(EYE, d) });
const net = (list: Uav[] = []): { c: Cuas; downs: { id: number; by: Layer; how: string }[]; run: (sec: number, aim?: ReturnType<typeof aimAt>, jam?: boolean) => void } => {
  const downs: { id: number; by: Layer; how: string }[] = [];
  const c = new Cuas(mulberry32(3), (d, by, how) => void downs.push({ id: d.id, by, how }));
  return { c, downs, run: (sec, aim = { eye: EYE, yaw: 0, pitch: 0 }, jam = false) => { for (let t = 0; t < sec - 1e-9; t += DT) c.step(DT, list, { aim, jam }); } };
};

describe('① 레이더', () => {
  it('한 바퀴 안에 500m 안의 드론을 모두 찍는다', () => {
    const list = [uav({ x: 100, z: 0 }), uav({ x: -300, z: 200 }, 'fiber'), uav({ x: 490, z: 0 }), uav({ x: 520, z: 0 })];
    const r = new Radar();
    let pings = 0;
    for (let t = 0; t < CUAS.radar.sweep; t += DT) pings += r.step(DT, EYE, list).length;
    expect(r.contacts.map((c) => c.id).sort()).toEqual(list.slice(0, 3).map((d) => d.id).sort());
    expect(pings).toBe(3);
  });
  it('방위·거리·고도를 준다', () => {
    const c = contactOf(EYE, uav({ x: 30, y: 12, z: -40 }));
    expect(c.dist).toBeCloseTo(50);
    expect(c.alt).toBe(12);
    expect(c.bearing).toBe(37);
  });
  it('전파 서명으로 무선과 광섬유를 가린다', () => {
    expect(contactOf(EYE, uav({}, 'fiber')).kind).toBe('fiber');
    expect(KIND_NAME.fiber).toBe('광섬유(재밍 면역)');
    expect(isKind('fiber') && isKind('wireless')).toBe(true);
    expect(isKind('laser')).toBe(false);
  });
  it('다음 바퀴까지는 마지막에 본 자리가 남고, 떨어지면 지워진다', () => {
    const d = uav({ x: 100, z: 0 });
    const r = new Radar();
    for (let t = 0; t < 2.3; t += DT) r.step(DT, EYE, [d]);
    d.x = 90;
    r.step(DT, EYE, [d]);
    expect(r.contacts[0]!.x).toBe(100);
    d.hot = false;
    r.step(DT, EYE, [d]);
    expect(r.contacts).toHaveLength(0);
  });
});

describe('① 음향 탐지와 조기경보', () => {
  it('가까울수록 정확하다', () => {
    const [near, far] = [acousticOf(EYE, [uav({ z: -15, y: 2 })])!, acousticOf(EYE, [uav({ z: -70, y: 2 })])!];
    expect(near.confidence).toBeGreaterThan(far.confidence);
    const worst = (z: number): number => Math.max(...Array.from({ length: 60 }, (_, i) => ((b) => Math.min(b, 360 - b))(acousticOf(EYE, [uav({ z, y: 2 })], i * 0.2)!.bearing)));
    expect(worst(-10)).toBeLessThan(worst(-70));
    expect(worst(-70)).toBeLessThan(26);
  });
  it('멀면 거리를 10m 단위로만 짐작한다', () => {
    expect(acousticOf(EYE, [uav({ z: -73, y: 1.6 })])!.dist % 10).toBe(0);
    expect(acousticOf(EYE, [uav({ z: -13, y: 1.6 })])!.dist).toBe(13);
  });
  it('들리지 않으면 비운다', () => {
    expect(acousticOf(EYE, [])).toBeNull();
    expect(acousticOf(EYE, [uav({ z: -200 })])).toBeNull();
  });
  it('여럿이면 가장 가까운 소리를 고른다', () => {
    expect(acousticOf(EYE, [uav({ z: -60 }), uav({ x: 12, y: 1.6, z: 0 })])!.bearing).toBeGreaterThan(70);
  });
  it('조기경보는 닿기 10초 전부터다', () => {
    expect(isEarly(CUAS.early.max)).toBe(true);
    expect(isEarly(CUAS.early.max + 0.1)).toBe(false);
    expect(CUAS.early.min).toBe(6);
  });
});

describe('② 휴대용 재머 건', () => {
  const hold = (d: Uav, sec: number, held = true, off = 0, hidden?: () => boolean): { g: JammerGun; cut: number; immune: number } => {
    const g = new JammerGun();
    let cut = 0;
    let immune = 0;
    const aim = aimAt(d);
    aim.yaw += off;
    for (let t = 0; t < sec - 1e-9; t += DT) {
      const r = g.step(DT, held, aim, [d], hidden);
      cut += r.cut.length;
      immune += r.immune.length;
      if (r.cut.length) d.hot = false;
    }
    return { g, cut, immune };
  };
  it('원뿔 안에 1.2초 잡아 두면 끊긴다', () => {
    expect(hold(uav({ z: -100 }), 1.1).cut).toBe(0);
    expect(hold(uav({ z: -100 }), 1.3).cut).toBe(1);
  });
  it.each([['180m 밖', { z: -190 }, 0], ['원뿔 밖', { z: -100 }, 0.3]] as const)('%s은 끊지 못한다', (_, at, off) => {
    expect(hold(uav(at), 3, true, off).cut).toBe(0);
  });
  it('원뿔은 12도다', () => {
    const d = uav({ z: -100, y: 1.6 });
    const rad = (deg: number): number => (deg * Math.PI) / 180;
    expect(inCone({ eye: EYE, yaw: rad(11.9), pitch: 0 }, d, CUAS.gun.deg, CUAS.gun.range)).toBe(true);
    expect(inCone({ eye: EYE, yaw: rad(12.1), pitch: 0 }, d, CUAS.gun.deg, CUAS.gun.range)).toBe(false);
  });
  it('흙벽에 가리면 닿지 않는다', () => {
    expect(hold(uav({ z: -50 }), 2, true, 0, () => true).cut).toBe(0);
  });
  it('광섬유 유선 드론은 아무리 쏘아도 끊기지 않는다', () => {
    const d = uav({ z: -60 }, 'fiber');
    const { cut, immune } = hold(d, 6);
    expect(cut).toBe(0);
    expect(immune).toBeGreaterThan(0);
    expect(d.link).toBe(0);
    expect(IMMUNE_TEXT).toBe('재밍 무효 — 광섬유 유선');
  });
  it('쓰면 배터리가 닳고 놓으면 찬다', () => {
    const g = new JammerGun();
    const aim = { eye: EYE, yaw: 0, pitch: 0 };
    for (let t = 0; t < 3; t += DT) g.step(DT, true, aim, []);
    const used = g.battery;
    expect(used).toBeLessThan(65);
    for (let t = 0; t < 2; t += DT) g.step(DT, false, aim, []);
    expect(g.battery).toBeGreaterThan(used + 10);
  });
  it('다 쓰면 조금 찰 때까지 켜지지 않는다', () => {
    const g = new JammerGun();
    const aim = { eye: EYE, yaw: 0, pitch: 0 };
    for (let t = 0; t < 8; t += DT) g.step(DT, true, aim, []);
    expect(g.on).toBe(false);
    for (let t = 0; t < 0.7; t += DT) g.step(DT, true, aim, []);
    expect(g.on, '아직').toBe(false);
    for (let t = 0; t < 0.6; t += DT) g.step(DT, true, aim, []);
    expect(g.on, '12를 넘겨 다시 켜졌다').toBe(true);
  });
  it('떼면 끊기던 신호가 되살아난다', () => {
    const d = uav({ z: -60 });
    const g = new JammerGun();
    for (let t = 0; t < 0.9; t += DT) g.step(DT, true, aimAt(d), [d]);
    expect(d.link).toBeGreaterThan(0.6);
    for (let t = 0; t < 1.5; t += DT) g.step(DT, false, aimAt(d), [d]);
    expect(d.link).toBe(0);
  });
});

describe('② 거점 재머', () => {
  const site = (list: Uav[], sec: number, set: (j: SiteJammer) => void = (j) => j.toggle(true)): { j: SiteJammer; cut: Uav[]; immune: Set<number> } => {
    const j = new SiteJammer();
    set(j);
    const cut: Uav[] = [];
    const immune = new Set<number>();
    for (let t = 0; t < sec - 1e-9; t += DT) {
      const r = j.step(DT, list);
      for (const d of r.cut) if (d.hot) {
        d.hot = false;
        cut.push(d);
      }
      for (const d of r.immune) immune.add(d.id);
    }
    return { j, cut, immune };
  };
  it('반경 120m 안의 무선 드론은 몇 초 만에 길을 잃는다', () => {
    const [inside, outside] = [uav({ x: CUAS.site.x + 100, z: CUAS.site.z }), uav({ x: CUAS.site.x + 125, z: CUAS.site.z })];
    const { cut } = site([inside, outside], 3.2);
    expect(cut).toEqual([inside]);
    expect(CUAS.site.radius).toBe(120);
  });
  it('유선 드론은 반경 안에서도 그대로 온다', () => {
    const d = uav({ x: 0, z: 0 }, 'fiber');
    const { cut, immune } = site([d], 8);
    expect(cut).toHaveLength(0);
    expect(immune.has(d.id)).toBe(true);
    expect(d.spoof).toBe(0);
  });
  it('힘이 다하면 꺼지고 쉬면서 찬다', () => {
    const { j } = site([uav({}, 'fiber')], 16);
    expect(j.on).toBe(false);
    const low = j.power;
    for (let t = 0; t < 5; t += DT) j.step(DT, []);
    expect(j.power).toBeGreaterThan(low + 15);
  });
  it('자동이면 무선 드론이 반경에 들 때 스스로 켜고 비면 끈다', () => {
    const d = uav({ x: 0, z: 0 });
    const { j } = site([d], DT, (q) => (q.auto = true));
    expect(j.on).toBe(true);
    d.hot = false;
    j.step(DT, [d]);
    expect(j.on).toBe(false);
    expect(site([uav({}, 'fiber')], 1, (q) => (q.auto = true)).j.on, '유선만으로는 켜지 않는다').toBe(false);
  });
  it('속은 드론의 길은 갈수록 크게 휘고 왼쪽 오른쪽이 갈린다', () => {
    expect(Math.abs(strayOf(3, 1).turn)).toBeGreaterThan(1.5);
    expect(Math.sign(strayOf(4, 1).turn)).toBe(-Math.sign(strayOf(4, 2).turn));
  });
});

describe('③ 산탄총 「파수꾼」', () => {
  it('25m 안의 드론을 넓게 때리고 가까우면 한 발에 떨어뜨린다', () => {
    expect(scatterDamage(8)).toBe(3);
    expect(scatterDamage(20)).toBe(2);
    expect(scatterDamage(26)).toBe(0);
    const g = new AntiDroneShotgun();
    const [a, b, far] = [uav({ z: -10 }), uav({ z: -11, x: 0.6 }), uav({ z: -40, y: 15 })];
    expect(g.fire(aimAt(a), [a, b, far])!.map((h) => h.d)).toEqual([a, b]);
  });
  it('여덟 발을 쏘면 스스로 다시 채운다', () => {
    const g = new AntiDroneShotgun();
    const aim = { eye: EYE, yaw: 0, pitch: 0 };
    for (let i = 0; i < CUAS.shotgun.ammo; i++) {
      expect(g.fire(aim, [])).toEqual([]);
      expect(g.fire(aim, []), '연달아 쏘지 못한다').toBeNull();
      g.step(CUAS.shotgun.gap);
    }
    expect(g.ammo).toBe(0);
    expect(g.ready).toBe(false);
    for (let t = 0; t < CUAS.shotgun.reload; t += DT) g.step(DT);
    expect(g.ammo).toBe(8);
    expect(g.ready).toBe(true);
  });
  it('덜 쓴 탄창도 손으로 채울 수 있다', () => {
    const g = new AntiDroneShotgun();
    expect(g.fill()).toBe(false);
    g.fire({ eye: EYE, yaw: 0, pitch: 0 }, []);
    expect(g.fill()).toBe(true);
    expect(g.ready).toBe(false);
  });
  it('벽 너머는 맞지 않는다', () => {
    const d = uav({ z: -10 });
    expect(new AntiDroneShotgun().fire(aimAt(d), [d], () => true)).toEqual([]);
  });
});

describe('③ 넷건 「그물포」', () => {
  const shoot = (d: Uav, sec = 1): { g: NetGun; caught: Uav[] } => {
    const g = new NetGun();
    g.fire(aimAt(d));
    const caught: Uav[] = [];
    for (let t = 0; t < sec; t += DT) caught.push(...g.step(DT, [d]));
    return { g, caught };
  };
  it('20m 안의 드론을 싸고, 밖은 닿지 않는다', () => {
    expect(shoot(uav({ z: -16, y: 5 })).caught).toHaveLength(1);
    const far = shoot(uav({ z: -26, y: 5 }));
    expect(far.caught).toHaveLength(0);
    expect(far.g.shots).toHaveLength(0);
  });
  it('유선도 싸고, 두 발뿐이다', () => {
    const { g, caught } = shoot(uav({ z: -9 }, 'fiber'));
    expect(caught).toHaveLength(1);
    expect(g.charges).toBe(1);
    expect(g.fire(aimAt({ x: 0, y: 5, z: -9 }))).toBe(true);
    g.step(2, []);
    expect(g.fire(aimAt({ x: 0, y: 5, z: -9 }))).toBe(false);
  });
});

describe('③ 요격 드론 「송곳」', () => {
  it('초속 28m로 움직이는 드론을 쫓아 들이받는다', () => {
    const d = Object.assign(uav({ x: 60, y: 14, z: -50 }), { vx: -10, vz: 6 });
    const q = new Interceptors();
    expect(q.launch(EYE, [d])).toBe(true);
    let t = 0;
    let hit = 0;
    let was = { ...q.live[0]! };
    for (; t < 10 && !hit; t += DT) {
      d.x += d.vx * DT;
      d.z += d.vz * DT;
      hit = q.step(DT, [d]).length;
      if (!hit) {
        const at = q.live[0]!;
        expect(Math.hypot(at.x - was.x, at.y - was.y, at.z - was.z)).toBeLessThanOrEqual(28 * DT + 0.01);
        was = { ...at };
      }
    }
    expect(hit).toBe(1);
    expect(t).toBeLessThan(7);
  });
  it('두 대뿐이고 쫓을 드론이 없으면 띄우지 않는다', () => {
    const q = new Interceptors();
    expect(q.launch(EYE, [])).toBe(false);
    expect(q.left).toBe(2);
    const d = uav({});
    q.launch(EYE, [d]);
    q.launch(EYE, [d]);
    expect(q.launch(EYE, [d])).toBe(false);
  });
  it('두 대는 서로 다른 드론을 고른다', () => {
    const list = [uav({ x: 40, z: -40 }), uav({ x: -40, z: -40 })];
    const q = new Interceptors();
    q.launch(EYE, list);
    q.launch(EYE, list);
    q.step(DT, list);
    expect(new Set(q.live.map((o) => o.target)).size).toBe(2);
  });
});

describe('③ 근접 자동 방어포 「문지기」', () => {
  const fire = (d: Uav, sec: number, on = true): { g: CloseDefense; hits: number; shots: number } => {
    const g = new CloseDefense();
    if (on) g.toggle(true);
    const rng = mulberry32(4);
    let hits = 0;
    let shots = 0;
    for (let t = 0; t < sec; t += DT) for (const s of g.step(DT, [d], rng)) {
      shots++;
      if (s.hit) hits++;
    }
    return { g, hits, shots };
  };
  const { x, z } = CUAS.cdef;
  it('켜면 80m 안의 드론을 스스로 쏘아 맞힌다', () => {
    const r = fire(uav({ x: x + 40, y: 13, z }), 5);
    expect(r.hits).toBeGreaterThanOrEqual(2);
    expect(r.g.ammo).toBe(CUAS.cdef.ammo - r.shots);
  });
  it.each([['꺼 두면', { x: x + 40, y: 13, z }, false], ['80m 밖이면', { x: x + 82, y: 13, z }, true], ['참호 안에 숨은 드론은', { x: x + 20, y: 1.5, z }, true]] as const)('%s 쏘지 않는다', (_, at, on) => {
    expect(fire(uav(at), 3, on).shots).toBe(0);
  });
  it('계속 쏘면 뜨거워져 쉬고 탄이 다하면 꺼진다', () => {
    const g = new CloseDefense();
    g.toggle(true);
    const d = uav({ x: x + 70, y: 14, z });
    let hot = false;
    for (let t = 0; t < 60; t += DT) {
      g.step(DT, [d], mulberry32(1));
      hot ||= g.hot;
    }
    expect(hot).toBe(true);
    expect(g.ammo).toBe(0);
    expect(g.on).toBe(false);
    expect(g.toggle(true), '탄이 없으면 켜지지 않는다').toBe(false);
  });
  it('켜고 끈다', () => {
    const g = new CloseDefense();
    expect(g.toggle()).toBe(true);
    expect(g.toggle()).toBe(false);
  });
});

describe('④ 케이지 아머', () => {
  it('우리가 남아 있으면 82%를 걷어 내고, 다 떨어지면 장갑만 남는다', () => {
    expect(cageDamage(100, 3)).toBeCloseTo(18);
    expect(cageDamage(100, 0)).toBeCloseTo(65);
    expect(CAGE.panels).toBe(3);
  });
});

describe('한데 묶은 방어망', () => {
  it('재머 건을 켜고 겨누면 무선은 끊기고 유선은 면역이라고 한 번 알린다', () => {
    const [w, f] = [uav({ z: -60 }), uav({ z: -60, x: 1 }, 'fiber')];
    const { c, downs, run } = net([w, f]);
    run(3, aimAt(w), true);
    expect(downs).toEqual([{ id: w.id, by: 'jam', how: 'gun' }]);
    expect(f.hot).toBe(true);
    expect(c.events.filter((e) => e.t === 'immune')).toHaveLength(1);
    expect(c.events.some((e) => e.t === 'cut' && e.how === 'gun')).toBe(true);
    expect(c.kills.jam).toBe(1);
  });
  it('산탄총·넷건·요격기·총포가 저마다의 칸에 쌓이고 합이 맞는다', () => {
    const list = [uav({ z: -8 }), uav({ z: -14, x: 6 }), uav({ z: -30, x: -20, y: 9 }), uav({ x: CUAS.cdef.x + 30, y: 12, z: CUAS.cdef.z })];
    const { c, run } = net(list);
    c.fireShotgun(aimAt(list[0]!), list);
    c.fireNet(aimAt(list[1]!));
    run(1);
    c.launch(EYE, [list[2]!]);
    for (let t = 0; t < 4; t += DT) c.step(DT, [list[2]!], { aim: aimAt(list[2]!), jam: false });
    c.cdef.toggle(true);
    run(6);
    expect(c.kills).toEqual({ jam: 0, net: 1, shotgun: 1, interceptor: 1, guns: 1 });
    expect(c.total).toBe(4);
    expect(LAYERS.reduce((n, k) => n + c.kills[k], 0)).toBe(c.total);
  });
  it('이미 떨어진 드론은 두 번 세지 않는다', () => {
    const d = uav({});
    const { c, downs } = net([d]);
    c.kill(d, 'guns');
    c.kill(d, 'jam');
    c.hurt(d, 5, 'shotgun');
    expect(downs).toHaveLength(1);
    expect(c.total).toBe(1);
  });
  it('getState의 모양', () => {
    const d = uav({ x: 30, z: -30 }, 'fiber');
    const { c, run } = net([d]);
    run(3);
    const s = c.state({ net: 5, dugout: 8, cage: 3 });
    expect(Object.keys(s)).toEqual(['radar', 'acoustic', 'jammer', 'hard', 'passive', 'kills', 'total']);
    expect(Object.keys(s.radar.contacts[0]!)).toEqual(['id', 'kind', 'x', 'z', 'dist', 'alt', 'bearing']);
    expect(s.acoustic).toMatchObject({ bearing: expect.any(Number), dist: expect.any(Number), confidence: expect.any(Number) });
    expect(s.jammer.gun).toEqual({ on: false, battery: 100 });
    expect(s.jammer.site).toMatchObject({ on: false, radius: 120 });
    expect(s.hard).toEqual({ shotgun: { ammo: 8 }, netgun: { charges: 2 }, interceptor: { left: 2 }, cdef: { on: false, ammo: CUAS.cdef.ammo, heat: 0 } });
    expect(s.passive).toEqual({ net: 5, dugout: 8, cage: 3 });
    expect(Object.keys(s.kills)).toEqual(['jam', 'net', 'shotgun', 'interceptor', 'guns']);
  });
  it('미션 밖에서도 같은 모양의 빈 상태를 준다', () => {
    const s = idleCuas();
    expect(s.total).toBe(0);
    expect(s.radar.contacts).toEqual([]);
    expect(s.passive).toEqual({ net: 0, dugout: 0, cage: 0 });
  });
});

describe('규칙은 화면을 모른다', () => {
  it.each([['cuas', cuasSrc], ['trenchcuas', raidSrc], ['fpvdroner', fpvSrc]])('src/core/%s.ts는 DOM도 three도 쓰지 않는다', (_, src) => {
    expect(src).not.toMatch(/from 'three'|\bdocument\.|\bwindow\.|Math\.random/);
  });
});
