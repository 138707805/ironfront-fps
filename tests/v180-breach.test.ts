import { describe, expect, it } from 'vitest';
import { blastHurt, BREACH, BREACH_METHODS, BreachMission, breachText, bulletDamage, DAMAGE_TEXT, DoorWear, isBreachMethod, MARKS, METHOD_NAME, stageOf, tempoOf, type BreachEvent } from '../src/core/breach';
import { CQB, CqbMission, Door, freshCheckpoint } from '../src/core/cqb';
import { buildDepot, DEPOT_PLAN } from '../src/core/depotmap';
import { LAMP, lampOf, signOf, SIGN_TEXT } from '../src/core/doorleaf';
import { dirFromAngles } from '../src/core/math';
import { idleInput, makeNav, Sim } from '../src/core/sim';
import type { WeaponId } from '../src/core/weapons';

const map = buildDepot();
const nav = makeNav(map);
const DT = 1 / 60;
const battle = (from = freshCheckpoint()) => {
  const m = new BreachMission(from, DEPOT_PLAN);
  const s = new Sim(map, nav, 5, false, undefined, 0, m);
  m.setup(s);
  s.player.spawnAt = -99;
  const out: BreachEvent[] = [];
  const go = (sec: number): BreachEvent[] => {
    const got: BreachEvent[] = [];
    for (let t = 0; t < sec - 1e-6; t += DT) {
      s.step(DT, { ...idleInput(), yaw: s.player.yaw, pitch: s.player.pitch });
      got.push(...m.out.splice(0));
      m.events.length = s.events.length = 0;
    }
    out.push(...got);
    return got;
  };
  /** 문 앞 dist(m)에 서서 문을 본다. off: 벽을 따라 비켜 겨누는 거리 */
  const stand = (d: Door, dist = 1.4, off = 0): void => {
    const { x, z, axis } = d.def;
    const p = s.player;
    Object.assign(p, axis === 'z' ? { x: x - dist, z: z + off } : { x: x + off, z: z - dist }, { y: 0, vx: 0, vy: 0, vz: 0, yaw: axis === 'z' ? -Math.PI / 2 : Math.PI, pitch: 0 });
  };
  /** 문에 총알을 박는다 */
  const shoot = (d: Door, weapon: WeaponId, shells: number, along = 0, y = 1.3): void => {
    const { x, z, axis } = d.def;
    for (let i = 0; i < shells; i++) {
      const at = axis === 'z' ? { x: x - 0.07, y, z: z + along, nx: -1, ny: 0, nz: 0 } : { x: x + along, y, z: z - 0.07, nx: 0, ny: 0, nz: -1 };
      s.events.push({ t: 'shot', who: s.player, weapon, impacts: Array.from({ length: weapon === 'shotgun' ? 9 : 1 }, () => ({ ...at, kind: 'metal' as const })) });
      out.push(...go(DT));
    }
  };
  const door = (id: string): Door => m.doors.find((d) => d.def.id === id)!;
  const open = m.doors.find((d) => !d.locked)!;
  const gate = m.doors.find((d) => d.def.gate === 1)!;
  return { m, s, go, stand, shoot, door, open, gate };
};

describe('문의 내구도', () => {
  it('단계는 멀쩡함, 흠집, 균열, 박살 차례다', () => {
    expect([100, 99, 51, 50, 1, 0, -5].map(stageOf)).toEqual([0, 1, 1, 2, 2, 3, 3]);
    expect(Object.values(DAMAGE_TEXT)).toEqual(['멀쩡함', '흠집', '균열 · 손잡이 파손', '박살']);
  });
  it('doorDamage는 새로 넘어선 단계만 알린다', () => {
    const w = new DoorWear(new Door(DEPOT_PLAN.doors[0]!));
    expect([w.doorDamage(10), w.doorDamage(10), w.doorDamage(35), w.doorDamage(5), w.doorDamage(999), w.doorDamage(5)]).toEqual([1, null, 2, null, 3, null]);
    expect(w).toMatchObject({ hp: 0, destroyed: true, damaged: true, stage: 3 });
  });
  it('0이나 음수, NaN은 피해가 아니다', () => {
    const w = new DoorWear(new Door(DEPOT_PLAN.doors[0]!));
    for (const n of [0, -4, NaN]) expect(w.doorDamage(n)).toBeNull();
    expect(w.hp).toBe(BREACH.hp);
  });
  it('산탄총은 코앞에서 가장 세고 멀어지면 1/4이 된다', () => {
    expect(bulletDamage('shotgun', 2) * 9).toBeGreaterThan(bulletDamage('dmr', 2) * 2);
    expect(bulletDamage('shotgun', 30)).toBeCloseTo(BREACH.bullet.shotgun / 4);
    expect(bulletDamage('rifle', 30)).toBe(BREACH.bullet.rifle);
    expect(bulletDamage('smg', 2)).toBeLessThan(bulletDamage('rifle', 2));
  });
  it('소총으로 쏘면 탄흔이 남고, 금이 가고, 부서져 열린다', () => {
    const { m, s, shoot, stand, open } = battle();
    stand(open, 3);
    const w = m.wearOf(open);
    shoot(open, 'rifle', 1);
    expect(w).toMatchObject({ stage: 1, hp: 93 });
    expect(w.marks).toHaveLength(1);
    expect(s.solids).toContain(open.solid);
    shoot(open, 'rifle', 7);
    expect(w.stage).toBe(2);
    expect(open.passable).toBe(false);
    shoot(open, 'rifle', 7);
    expect(w).toMatchObject({ destroyed: true, breach: 'shot' });
    expect(open.passable).toBe(true);
    expect(s.solids).not.toContain(open.solid);
  });
  it('흠집, 균열, 박살이 사건으로 나온다', () => {
    const { m, go, stand, open } = battle();
    stand(open, 3);
    m.harm({ ...m, solids: [], player: { x: -50, z: 0 } } as unknown as Sim, open, 60);
    m.harm({ ...m, solids: [], player: { x: -50, z: 0 } } as unknown as Sim, open, 60);
    expect(m.out.map((e) => e.t)).toEqual(['mark', 'crack', 'mark', 'smash']);
    go(DT);
  });
  it('잠긴 관문도 쏘면 부서져 열린다', () => {
    const { m, shoot, stand, gate } = battle();
    stand(gate, 3);
    expect(gate.locked).toBe(true);
    expect(signOf(gate)).toBe('locked');
    shoot(gate, 'dmr', 6);
    expect(m.wearOf(gate).destroyed).toBe(true);
    expect([gate.locked, gate.passable, signOf(gate)]).toEqual([false, true, 'open']);
  });
  it('실제로 방아쇠를 당겨도 문이 닳는다', () => {
    const { m, s, stand, open } = battle();
    stand(open, 1.6);
    for (let i = 0; i < 60; i++) {
      s.step(DT, { ...idleInput(), yaw: s.player.yaw, pitch: 0, fire: true });
      s.events.length = 0;
    }
    expect(m.wearOf(open).hp).toBeLessThan(80);
    expect(dirFromAngles(s.player.yaw, 0).x).toBeCloseTo(1);
  });
  it('적이 쏜 총알과 벽에 맞은 총알은 세지 않는다', () => {
    const { m, s, go, open } = battle();
    const at = { x: open.def.x, y: 1.2, z: open.def.z, nx: -1, ny: 0, nz: 0 };
    s.events.push({ t: 'shot', who: m.foes[0]!.who, weapon: 'rifle', impacts: [{ ...at, kind: 'metal' }] });
    s.events.push({ t: 'shot', who: s.player, weapon: 'rifle', impacts: [{ ...at, x: at.x + 3, kind: 'metal' }, { ...at, kind: 'flesh' }] });
    go(DT);
    expect(m.wearOf(open).hp).toBe(BREACH.hp);
  });
  it('탄흔은 문마다 정해진 수까지만 남는다', () => {
    const { m, shoot, stand, open } = battle();
    stand(open, 9);
    shoot(open, 'shotgun', 5, 0);
    expect(m.wearOf(open).marks.length).toBeLessThanOrEqual(MARKS);
  });
  it('부서진 문은 다시 닫을 수 없고 안내도 뜨지 않는다', () => {
    const { m, s, stand, open, go } = battle();
    stand(open);
    expect(m.doorNear(s.player)).toBe(open);
    m.harm(s, open, 999);
    go(1);
    expect(m.doorNear(s.player)).toBeNull();
    expect(m.use(s)).toBe(false);
    expect(open.t).toBe(1);
  });
});

describe('도어 브리칭', () => {
  it('방법은 셋이다', () => {
    expect(BREACH_METHODS.map((k) => METHOD_NAME[k])).toEqual(['폭약', '샷건', '발차기']);
    expect(isBreachMethod('kick')).toBe(true);
    expect(isBreachMethod('ram')).toBe(false);
  });
  it('닫힌 문 앞에서만 안내가 뜬다', () => {
    const { m, s, stand, open, gate } = battle();
    stand(open, 6);
    expect(m.breachPrompt(s, false)).toBeNull();
    stand(open);
    expect(m.breachPrompt(s, false)).toMatchObject({ id: open.def.id, locked: false, methods: ['charge', 'kick', 'shotgun'] });
    stand(gate);
    expect(m.breachPrompt(s, false)).toMatchObject({ id: gate.def.id, locked: true, methods: ['charge', 'shotgun'] });
  });
  it('안내 글에는 PC에서만 글쇠가 붙는다', () => {
    expect(breachText(false, false)).toContain('F 브리칭 · B 발차기');
    expect(breachText(true, false)).not.toContain('발차기');
    expect(breachText(false, true)).toMatch(/^브리칭 · 발차기/);
  });
  it('폭약은 1.4초 뒤에 터지고 문을 부순다', () => {
    const { m, s, stand, open, go } = battle();
    stand(open);
    expect(m.breach(s, 'charge')).toBe(true);
    expect(m.breachState(s)).toMatchObject({ near: null, method: 'charge', t: 1.4 });
    go(1.3);
    expect(open.passable).toBe(false);
    const ev = go(0.2);
    expect(ev.map((e) => e.t)).toEqual(['smash', 'blast']);
    expect(m.wearOf(open)).toMatchObject({ destroyed: true, breach: 'charge' });
    expect(m.window).toBeGreaterThan(1);
  });
  it('폭약은 한 번에 하나만 붙인다', () => {
    const { m, s, stand, open, gate } = battle();
    stand(open);
    m.breach(s, 'charge');
    stand(gate);
    expect(m.breach(s, 'charge')).toBe(false);
  });
  it('폭약은 잠긴 관문도 뚫는다', () => {
    const { m, s, stand, gate, go } = battle();
    stand(gate);
    m.breach(s, 'charge');
    go(1.5);
    expect(gate.passable).toBe(true);
    expect(m.wearOf(gate).breach).toBe('charge');
  });
  it('폭약은 문 너머의 적을 2.5초 얼린다', () => {
    const { m, s, stand, open, go } = battle();
    const { who } = m.foes[0]!;
    stand(open);
    const [x, z] = [open.def.x + 2.5, open.def.z];
    Object.assign(who, { x, z });
    m.breach(s, 'charge');
    for (let t = 0; t < 1.45; t += DT) {
      Object.assign(who, { x, z });
      go(DT);
    }
    expect(m.stunOf(who)).toBeGreaterThan(2.3);
    expect(m.breachState(s).stunned).toBeGreaterThan(0);
    const hp = s.player.hp;
    go(2);
    expect(who.brain).toMatchObject({ target: null, visible: false, burst: 0 });
    expect(s.player.hp).toBeGreaterThanOrEqual(hp);
    go(0.7);
    expect(m.stunOf(who)).toBe(0);
  });
  it('문 이쪽에 있거나 멀리 있는 적은 얼지 않는다', () => {
    const { m, s, stand, open, go } = battle();
    const { who } = m.foes[0]!;
    stand(open);
    m.breach(s, 'charge');
    for (let t = 0; t < 1.45; t += DT) {
      Object.assign(who, { x: open.def.x - 3, z: open.def.z });
      go(DT);
    }
    expect(m.stunOf(who)).toBe(0);
  });
  it('폭약에 붙어 있으면 조금 다치고, 물러나면 멀쩡하며, 쓰러지지는 않는다', () => {
    expect([0.5, 1.2, 2.4, 5].map(blastHurt)).toEqual([26, 17, 0, 0]);
    const run = (dist: number, hp: number): number => {
      const { m, s, stand, open, go } = battle();
      stand(open);
      m.breach(s, 'charge');
      for (const f of m.foes) f.who.alive = false;
      stand(open, dist);
      m.foes[0]!.who.alive = true;
      s.player.hp = hp;
      Object.assign(s.player, { hurtAt: s.time });
      go(1.45);
      return s.player.hp;
    };
    expect(run(0.8, 100)).toBeLessThan(80);
    expect(run(3.5, 100)).toBe(100);
    expect(run(0.8, 5)).toBe(1);
  });
  it('폭약 뒤 0.9초 동안 화면이 느려졌다 풀린다', () => {
    const { m, s, stand, open, go } = battle();
    stand(open);
    m.breach(s, 'charge');
    go(1.42);
    expect(m.tempo).toBeCloseTo(BREACH.tempo);
    let real = 0;
    while (m.slow > 0 && real < 3) {
      const step = DT * m.tempo;
      s.step(step, idleInput());
      real += DT;
    }
    expect(real).toBeGreaterThan(0.75);
    expect(real).toBeLessThan(1);
    expect(m.tempo).toBe(1);
  });
  it('빠르기는 끝 무렵에 매끄럽게 돌아온다', () => {
    expect(tempoOf(0)).toBe(1);
    expect(tempoOf(0.9)).toBe(BREACH.tempo);
    expect(tempoOf(0.12)).toBeGreaterThan(tempoOf(0.2));
  });
  it('발차기는 보통보다 훨씬 빨리 열리고 문은 남는다', () => {
    const { m, s, stand, open, go } = battle();
    stand(open);
    expect(m.breach(s, 'kick')).toBe(true);
    go(CQB.swing / 3);
    expect(open.t).toBe(1);
    expect(m.wearOf(open)).toMatchObject({ destroyed: false, breach: 'kick' });
    expect(m.slow).toBe(0);
    expect(m.window).toBeGreaterThan(0.9);
  });
  it('잠긴 문은 발로 열리지 않는다', () => {
    const { m, s, stand, gate } = battle();
    stand(gate);
    expect(m.breach(s, 'kick')).toBe(false);
    expect(m.out.map((e) => e.t)).toEqual(['solid']);
    expect(gate.state).toBe('closed');
  });
  it('산탄 두 발을 경첩에 넣으면 날아간다', () => {
    const { m, stand, shoot, gate } = battle();
    stand(gate, 1.5);
    const hinge = (gate.hinge * gate.def.w) / 2 - gate.hinge * 0.2;
    shoot(gate, 'shotgun', 1, hinge);
    expect(gate.passable).toBe(false);
    shoot(gate, 'shotgun', 1, hinge);
    expect(gate.passable).toBe(true);
    expect(m.wearOf(gate).breach).toBe('shotgun');
    expect(m.method).toBe('shotgun');
  });
  it('경첩이 아닌 곳은 두 발로 뚫은 것이 아니다', () => {
    const { m, stand, shoot, gate } = battle();
    stand(gate, 1.5);
    shoot(gate, 'shotgun', 2, (-gate.hinge * gate.def.w) / 2 + gate.hinge * 0.2);
    expect(m.wearOf(gate).breach).not.toBe('shotgun');
  });
  it('진입 기회는 1.2초다', () => {
    const { m, s, stand, open, go } = battle();
    stand(open);
    m.breach(s, 'kick');
    expect(m.window).toBe(1.2);
    go(1.25);
    expect(m.window).toBe(0);
  });
  it('총으로 부순 문에는 진입 기회가 없다', () => {
    const { m, s, open } = battle();
    m.harm(s, open, 999);
    expect(m.window).toBe(0);
  });
  it('이미 열린 문이나 부서진 문은 뚫지 않는다', () => {
    const { m, s, stand, open, go } = battle();
    stand(open);
    m.use(s);
    go(1);
    expect(m.breach(s, 'kick', open)).toBe(false);
    m.harm(s, open, 999);
    expect(m.breach(s, 'charge', open)).toBe(false);
  });
});

describe('먼저 연 관문', () => {
  it('구역을 비우기 전에 부수면 다음 구역의 적이 미리 서고, 다 비우면 두 구역이 함께 확보된다', () => {
    const { m, s, go, gate } = battle();
    const before = m.left;
    m.harm(s, gate, 999);
    expect(m.left).toBeGreaterThan(before);
    expect(new Set(m.foes.map((f) => f.who)).size).toBe(m.foes.length);
    m.kill(s, 99);
    go(0.1);
    expect(m.secured).toBe(2);
    expect(m.sector.no).toBe(3);
    expect(m.left).toBeGreaterThan(0);
  });
  it('제 차례에 열린 관문은 원래대로 한 구역씩 나아간다', () => {
    const { m, s, go } = battle();
    m.kill(s, 99);
    go(0.05);
    expect(m.secured).toBe(1);
  });
});

describe('기존 문의 규칙', () => {
  it('Door와 CqbMission은 그대로 총알에 끄떡없다', () => {
    const m = new CqbMission(freshCheckpoint(), DEPOT_PLAN);
    const s = new Sim(map, nav, 5, false, undefined, 0, m);
    m.setup(s);
    const d = m.doors[0]!;
    s.events.push({ t: 'shot', who: s.player, weapon: 'dmr', impacts: Array.from({ length: 40 }, () => ({ x: d.def.x, y: 1.2, z: d.def.z, nx: -1, ny: 0, nz: 0, kind: 'metal' as const })) });
    s.step(DT, idleInput());
    expect(d.state).toBe('closed');
    expect('hp' in d).toBe(false);
  });
  it('여닫는 법과 표시, 램프는 BreachMission에서도 같다', () => {
    const { m, s, stand, open, go } = battle();
    stand(open);
    expect(m.use(s, 'pull')).toBe(true);
    go(CQB.swing + 0.1);
    expect([open.state, signOf(open), lampOf(open)]).toEqual(['open', 'open', LAMP.open]);
    expect(Object.keys(SIGN_TEXT)).toHaveLength(3);
    expect(m.use(s)).toBe(true);
  });
  it('상태에는 문마다 여덟 값이 실린다', () => {
    const { m, s, gate } = battle();
    m.harm(s, gate, 30);
    expect(m.doorState().find((d) => d.id === gate.def.id)).toEqual({ id: gate.def.id, sign: 'locked', locked: true, hp: 70, maxHp: 100, damaged: true, destroyed: false, stage: 1, breach: null });
    expect(m.doorState()).toHaveLength(DEPOT_PLAN.doors.length);
  });
});
