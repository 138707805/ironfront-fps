import { describe, expect, it } from 'vitest';
import { HALL, NEST, NO_POINTS } from '../src/core/bunkermap';
import { stageScore12 } from '../src/core/campaign12';
import { buildBunker, CQB, CQB_TOTAL, CqbMission, Door, DOORS, freshCheckpoint, sectorAt, SECTORS, type Checkpoint, type CqbEvent } from '../src/core/cqb';
import { clamp, wrapAngle, yawTo } from '../src/core/math';
import { idleInput, makeNav, Sim, type PlayerInput } from '../src/core/sim';
import { SMOKE } from '../src/core/smoke';
import { blocked } from '../src/core/solids';

const map = buildBunker();
const nav = makeNav(map);
const DT = 1 / 30;
const battle = (from?: Checkpoint, seed = 5): { m: CqbMission; s: Sim; go: (sec: number, input?: Partial<PlayerInput>) => CqbEvent[] } => {
  const m = new CqbMission(from);
  const s = new Sim(map, nav, seed, false, undefined, 0, m);
  const go = (sec: number, input: Partial<PlayerInput> = {}): CqbEvent[] => {
    const out: CqbEvent[] = [];
    for (let t = 0; t < sec - 1e-6; t += DT) {
      s.step(DT, { ...idleInput(), yaw: s.player.yaw, ...input });
      out.push(...m.events.splice(0));
      s.events.length = 0;
    }
    return out;
  };
  m.setup(s);
  return { m, s, go };
};
const put = (s: Sim, x: number, z: number, yaw = -Math.PI / 2): void => void Object.assign(s.player, { x, z, yaw, vx: 0, vz: 0, spawnAt: -99 });
const calm = (m: CqbMission): void => {
  for (const f of m.foes) f.who.alive = false;
};
const door = (m: CqbMission, id: string): Door => m.doors.find((d) => d.def.id === id)!;

describe('벙커 맵', () => {
  it('네 구역에 적 18~24명, 구역마다 4~6명이다', () => {
    expect(SECTORS.map((q) => q.name)).toEqual(['진입 통로', '통제실', '중앙 통로와 병영', '지휘실']);
    expect(CQB_TOTAL).toBeGreaterThanOrEqual(18);
    expect(CQB_TOTAL).toBeLessThanOrEqual(24);
    for (const q of SECTORS) expect(q.foes.length >= 4 && q.foes.length <= 6, q.name).toBe(true);
  });
  it('모든 적과 시작 자리는 걸어서 닿고, 벽이나 가구 속에 있지 않다', () => {
    const from = nav.nearest(map.bases.ally);
    for (const q of SECTORS) {
      for (const p of [...q.foes, q.start]) {
        const n = nav.nearest({ x: p.x, y: 0, z: p.z });
        const at = nav.nodes[n]!;
        expect(Math.hypot(at.x - p.x, at.z - p.z), `${q.name} ${p.x},${p.z}`).toBeLessThan(0.8);
        expect(nav.path(from, n).length).toBeGreaterThan(0);
      }
    }
  });
  it('적은 저마다 자기 구역 안에 선다', () => {
    for (const q of SECTORS) for (const f of q.foes) expect(sectorAt(f)?.no).toBe(q.no);
    expect(sectorAt({ x: -55, z: 0 })).toBeNull();
  });
  it('통로의 폭은 2.4~3m이고, 천장이 덮여 있으며 낮은 곳도 있다', () => {
    const wall = (z: number): boolean => map.solids.some((q) => q.y1 >= 3 && q.y0 < 1 && -40 > q.x0 && -40 < q.x1 && z > q.z0 && z < q.z1);
    let wide = 0;
    for (let z = -1.6; z < 1.6; z += 0.05) if (!wall(z)) wide += 0.05;
    expect(wide).toBeGreaterThanOrEqual(2.4);
    expect(wide).toBeLessThanOrEqual(3);
    const roof = (x: number, z: number): number => Math.min(...map.solids.filter((q) => q.y0 > 2 && x > q.x0 && x < q.x1 && z > q.z0 && z < q.z1).map((q) => q.y0));
    expect(roof(-40, 0)).toBe(3);
    expect(roof(20, 12)).toBeLessThan(2.6);
  });
  it('문마다 벽에 뚫린 자리가 있고, 세 구역의 경계는 잠긴 문이다', () => {
    for (const d of DOORS) {
      const at = nav.nodes[nav.nearest({ x: d.x, y: 0, z: d.z })]!;
      expect(Math.hypot(at.x - d.x, at.z - d.z), d.id).toBeLessThan(0.8);
    }
    expect(DOORS.flatMap((d) => d.gate ?? [])).toEqual([1, 2, 3]);
    expect(new Set(DOORS.map((d) => d.id)).size).toBe(DOORS.length);
  });
  it('작업등과 붉은 비상등이 있고, 거점 표시는 땅 밑에 숨는다', () => {
    expect(map.lamps.filter((l) => l.kind === 0).length).toBeGreaterThanOrEqual(12);
    expect(map.lamps.filter((l) => l.kind === 1)).toHaveLength(3);
    expect(NO_POINTS.every((p) => p.y < -20)).toBe(true);
  });
});

describe('문', () => {
  it('닫힘 → 여는 중 → 열림 → 닫는 중 → 닫힘으로 돈다', () => {
    const d = new Door(DOORS[0]!);
    const seen = [d.state];
    const swing = (): void => {
      for (let t = 0; t <= CQB.swing + DT; t += DT) {
        d.step(DT);
        if (seen.at(-1) !== d.state) seen.push(d.state);
      }
    };
    expect(d.set(true)).toBe(true);
    seen.push(d.state);
    swing();
    expect(d.set(true)).toBe(false);
    d.set(false);
    seen.push(d.state);
    swing();
    expect(seen).toEqual(['closed', 'opening', 'open', 'closing', 'closed']);
  });
  it('반쯤 열려야 지나갈 수 있고, 잠긴 문은 움직이지 않는다', () => {
    const d = new Door(DOORS[0]!);
    d.set(true);
    d.step(CQB.swing * 0.3);
    expect(d.passable).toBe(false);
    d.step(CQB.swing * 0.3);
    expect(d.passable).toBe(true);
    const gate = new Door(DOORS.find((q) => q.gate)!);
    expect(gate.set(true)).toBe(false);
    expect(gate.state).toBe('closed');
  });
  it('문간에 사람이 있으면 닫다가 도로 연다', () => {
    const d = new Door(DOORS[0]!);
    d.set(true);
    d.step(9);
    d.set(false);
    d.step(CQB.swing * 0.3);
    d.step(DT, true);
    expect(d.state).toBe('opening');
  });
  it('닫힌 문은 몸과 시선과 연기를 막고, 열면 통한다', () => {
    const { m, s, go } = battle();
    calm(m);
    const [a, b] = [{ x: -48.5, y: 1.4, z: 0 }, { x: -44, y: 1.4, z: 0 }];
    expect(blocked(a, b, s.solids)).toBe(true);
    s.smoke.add({ x: a.x, y: 0, z: 0 });
    put(s, -48.5, 0);
    m.foes[0]!.who.alive = true;
    Object.assign(m.foes[0]!.who, { x: -41.5, z: -8 });
    go(1.5, { mz: 1 });
    expect(s.player.x).toBeLessThan(-46.5);
    expect(s.smoke.conceal(b)).toBe(0);
    expect(m.use(s)).toBe(true);
    go(1.2);
    expect(door(m, 'entry').state).toBe('open');
    expect(blocked(a, b, s.solids)).toBe(false);
    expect(s.smoke.conceal(b)).toBeGreaterThan(0.3);
    go(1.2, { mz: 1 });
    expect(s.player.x).toBeGreaterThan(-46);
  });
  it('총과 수류탄으로는 열리지도 부서지지도 않는다', () => {
    const { m, s, go } = battle();
    put(s, -49, 0);
    s.launch(s.player, { x: -47.5, y: 1, z: 0, vx: 0, vy: 0, vz: 0, fuse: 0.1 });
    go(1.5, { fire: true });
    expect(door(m, 'entry').state).toBe('closed');
    expect(s.solids).toContain(door(m, 'entry').solid);
  });
  it('바라보는 문만 손에 잡히고, 잠긴 문은 덜컥거리기만 한다', () => {
    const { m, s } = battle();
    put(s, -48, 0);
    expect(m.doorNear(s.player)?.def.id).toBe('entry');
    s.player.yaw = Math.PI / 2;
    expect(m.doorNear(s.player)).toBeNull();
    put(s, -26.8, 10);
    expect(m.doorNear(s.player)?.def.id).toBe('gate-1');
    expect(m.use(s)).toBe(false);
    expect(m.events.at(-1)).toMatchObject({ t: 'locked' });
  });
  it('openDoor는 가장 가까운 닫힌 문이나 이름을 댄 문을 연다', () => {
    const { m, s } = battle();
    expect(m.openDoor(s)?.def.id).toBe('entry');
    expect(m.openDoor(s, 'store')?.def.id).toBe('store');
    expect(m.openDoor(s, 'gate-2')).toBeNull();
    expect(m.openDoor(s, 'nowhere')).toBeNull();
  });
});

describe('소리에 반응하는 적', () => {
  it('문을 열면 가까운 적이 알아채고 소리친다', () => {
    const { m, s, go } = battle();
    put(s, -39, 0.4, 0);
    door(m, 'guard').set(false);
    m.events.length = 0;
    expect(m.openDoor(s, 'guard')?.def.id).toBe('guard');
    expect(m.events.some((e) => e.t === 'heard')).toBe(true);
    go(0.1);
    expect(m.foes.some((f) => f.wakeT > 0 || f.huntT > 0)).toBe(true);
  });
  it('벽 너머 먼 적은 듣지 못한다', () => {
    const { m, s } = battle({ ...freshCheckpoint(), secured: 3 });
    put(s, 9, 12);
    m.openDoor(s, 'gate-3');
    expect(m.foes.filter((f) => f.wakeT > 0)).toHaveLength(0);
  });
  it('자리를 지키는 적은 뒤지러 나오지 않고, 나머지는 소리 난 곳으로 온다', () => {
    const { m, s, go } = battle();
    put(s, -39.5, 0);
    s.player.hp = 1e6;
    m.openDoor(s, 'guard');
    m.openDoor(s, 'store');
    go(2.5);
    const moved = m.foes.filter((f) => f.huntT > 0);
    expect(moved.length).toBeGreaterThan(0);
    expect(moved.every((f) => !f.def.hold)).toBe(true);
    expect(m.foes.filter((f) => f.def.hold && f.who.alive).every((f) => Math.hypot(f.who.x - f.def.x, f.who.z - f.def.z) < 3)).toBe(true);
  });
  it('뛰는 발소리는 걷는 발소리보다 멀리 들린다', () => {
    expect(CQB.hear.run).toBeGreaterThan(CQB.hear.walk);
    expect(CQB.hear.shot).toBeGreaterThan(CQB.hear.door);
  });
});

describe('구역 확보와 체크포인트', () => {
  it('구역의 적을 모두 쓰러뜨려야 확보되고, 다음 문이 풀리고, 탄약과 연막이 찬다', () => {
    const { m, s, go } = battle();
    s.smokeCount = 0;
    s.player.loadout.slot.mag = 1;
    expect(m.kill(s, 4)).toBe(4);
    expect(go(0.1).some((e) => e.t === 'secured')).toBe(false);
    expect([m.secured, m.left, door(m, 'gate-1').locked]).toEqual([0, 1, true]);
    m.kill(s, 9);
    const e = go(0.1).find((q) => q.t === 'secured');
    expect(e).toMatchObject({ sector: { no: 1 } });
    expect([m.secured, m.sector.no, m.left, door(m, 'gate-1').locked]).toEqual([1, 2, 6, false]);
    expect(s.smokeCount).toBe(SMOKE.count);
    expect(s.player.loadout.slot.mag).toBe(s.player.loadout.def.mag);
  });
  it('확보할 때마다 체크포인트가 남는다', () => {
    const { m, s, go } = battle();
    go(2);
    m.skip(s);
    expect(m.saved).toMatchObject({ secured: 1, kills: 5 });
    expect(m.saved.sec).toBeCloseTo(2, 0);
    m.kill(s, 3);
    go(0.1);
    expect(m.saved.kills).toBe(5);
  });
  it('쓰러진 뒤 다시 하면 마지막으로 확보한 구역 다음에서, 기록을 이어 시작한다', () => {
    const first = battle();
    first.m.skip(first.s);
    first.m.skip(first.s);
    first.go(2);
    first.s.damage(first.s.player, 1e6, first.m.foes[0]!.who, false, 'rifle');
    first.go(0.2);
    expect(first.m.failed).toBe(true);
    const { m, s } = battle({ ...first.m.saved, retries: 1 });
    expect([m.sector.no, m.left]).toEqual([3, 6]);
    expect(s.player).toMatchObject(SECTORS[2]!.start);
    expect(door(m, 'gate-2').locked).toBe(false);
    expect(door(m, 'gate-3').locked).toBe(true);
    expect(m.record()).toMatchObject({ sectors: 2, kills: 11, retries: 1 });
  });
  it('확보한 구역이 없으면 처음부터다', () => {
    const { m, s } = battle(freshCheckpoint());
    expect(m.sector.no).toBe(1);
    expect(s.player.x).toBeCloseTo(SECTORS[0]!.start.x);
  });
  it('한 번에 살아 있는 적은 지금 구역의 것뿐이고, 분대는 밖에 남는다', () => {
    const { m, s, go } = battle();
    go(0.5);
    expect(s.soldiers.filter((q) => q.alive && q.team === 'enemy')).toHaveLength(5);
    expect(s.soldiers.filter((q) => q.alive && q.brain && q.team === 'ally')).toHaveLength(0);
    m.skip(s);
    go(0.5);
    expect(s.soldiers.filter((q) => q.alive && q.team === 'enemy')).toHaveLength(6);
  });
});

describe('중앙 통로와 연막', () => {
  const cross = (smoke: boolean, seed: number): { hurt: number; m: CqbMission } => {
    const b = battle({ ...freshCheckpoint(), secured: 2 }, seed);
    for (const f of b.m.foes) if (!f.def.gunner) f.who.alive = false;
    put(b.s, -8, 12);
    let hurt = 0;
    for (let i = 0; i < 30 * 5; i++) {
      if (smoke && b.s.smoke.idle) b.s.smoke.add({ x: 1, y: 0, z: 12 });
      const { hp } = b.s.player;
      b.go(DT);
      hurt += Math.max(0, hp - b.s.player.hp);
      b.s.player.hp = 100;
    }
    return { hurt, m: b.m };
  };
  it('기관총 앞을 맨몸으로 지나면 크게 다치고, 연막이 끼면 훨씬 덜 다친다', () => {
    const sum = (smoke: boolean): number => [1, 2, 3].reduce((n, seed) => n + cross(smoke, seed).hurt, 0);
    const [bare, veiled] = [sum(false), sum(true)];
    expect(bare / 3).toBeGreaterThan(100);
    expect(veiled).toBeLessThan(bare * 0.4);
  });
  it('사수가 쓰러지면 기관총은 멎는다', () => {
    const { m, s, go } = battle({ ...freshCheckpoint(), secured: 2 });
    put(s, -8, 12);
    s.player.hp = 1e6;
    expect(go(2.5).some((e) => e.t === 'mg')).toBe(true);
    m.gunner!.alive = false;
    expect(m.gunner).toBeNull();
    expect(go(2).some((e) => e.t === 'mg')).toBe(false);
  });
  it('연기에 가려 건너면 돌파로 남고, 맨몸으로 건너면 남지 않는다', () => {
    for (const smoke of [true, false]) {
      const { m, s, go } = battle({ ...freshCheckpoint(), secured: 2 });
      for (const f of m.foes) if (!f.def.gunner) f.who.alive = false;
      put(s, 0, 12);
      s.player.hp = 1e6;
      if (smoke) {
        s.smoke.add({ x: 5, y: 0, z: 12 });
        s.smoke.clouds[0]!.age = 3;
      }
      go(0.2);
      put(s, 7, 14);
      const ev = go(0.2);
      expect(ev.some((e) => e.t === 'crossed'), String(smoke)).toBe(smoke);
      expect(m.record().crossed).toBe(smoke ? 1 : 0);
    }
  });
  it('통로는 넓고 길며, 기관총이 그 끝에서 서쪽을 본다', () => {
    expect(HALL.x1 - HALL.x0).toBeGreaterThan(20);
    expect(HALL.z1 - HALL.z0).toBeGreaterThan(6);
    expect(NEST.x).toBeGreaterThan(HALL.x1 - 6);
    expect(blocked(NEST, { x: -9, y: 1.1, z: 12 }, map.solids)).toBe(false);
  });
  it('숙소로 돌아가면 기관총을 만나지 않고 옆에서 닿는다', () => {
    const at = nav.nearest({ x: 9, y: 0, z: 6 });
    expect(nav.path(nav.nearest({ x: -7, y: 0, z: 6 }), at).length).toBeGreaterThan(0);
    expect(blocked(NEST, { x: -4, y: 1.1, z: 4 }, map.solids)).toBe(true);
  });
});

describe('승패와 점수', () => {
  it('체력이 다하면 바로 진다', () => {
    const { m, s, go } = battle();
    go(2);
    s.damage(s.player, 1e6, m.foes[0]!.who, false, 'rifle');
    const ev = go(0.2);
    expect(s.winner).toBe('enemy');
    expect(m.failed || ev.some((e) => e.t === 'fail') || !s.player.alive).toBe(true);
  });
  it('네 구역을 모두 비우면 숨을 고른 뒤 이긴다', () => {
    const { m, s, go } = battle();
    for (let i = 0; i < 4; i++) expect(m.skip(s)).toBe(true);
    expect(m.skip(s)).toBe(false);
    expect([m.done, m.secured, m.record().kills]).toEqual([true, 4, CQB_TOTAL]);
    go(1);
    expect(s.winner).toBeNull();
    go(CQB.outro);
    expect(s.winner).toBe('ally');
  });
  it('명중률은 이 막에서 쏜 것만 센다', () => {
    const { m, s, go } = battle();
    put(s, -50, 0, Math.PI / 2);
    go(1, { fire: true });
    expect(m.record().accuracy).toBe(0);
    m.skip(s);
    expect(m.saved.shots).toBeGreaterThan(0);
  });
  it('구역·정확도·시간·연막 활용이 모두 점수가 된다', () => {
    const base = { sectors: 4, kills: 22, accuracy: 0.4, smokes: 1, crossed: 0, retries: 1, sec: 300 };
    const more = (o: Partial<typeof base>): number => stageScore12(9, { ...base, ...o }) - stageScore12(9, base);
    expect(more({ sectors: 3 })).toBeLessThan(0);
    expect(more({ accuracy: 0.6 })).toBeGreaterThan(0);
    expect(more({ sec: 200 })).toBeGreaterThan(0);
    expect(more({ crossed: 1 })).toBeGreaterThan(0);
    expect(more({ retries: 3 })).toBeLessThan(0);
  });
  it('문을 열고 모퉁이를 도는 사람 흉내로 첫 문에서 지휘실까지 비울 수 있다', () => {
    let from = freshCheckpoint();
    let won = false;
    for (let seed = 1; seed < 40 && !won; seed++) {
      const { m, s } = battle(from, seed);
      sweep(m, s);
      won = s.winner === 'ally';
      from = { ...m.saved, retries: from.retries + 1 };
    }
    expect(won).toBe(true);
  });
});

/** 가장 가까운 적에게 걸어가며 문을 열고, 보이면 멈춰 쏜다 */
function sweep(m: CqbMission, s: Sim): void {
  const p = s.player;
  let react = 0;
  for (let t = 0; t < 90 && !s.winner; t += DT) {
    const i = { ...idleInput(), yaw: p.yaw, pitch: p.pitch };
    const eye = s.eye(p);
    const near = m.foes.filter((f) => f.who.alive).map((f) => f.who).sort((a, b) => Math.hypot(a.x - p.x, a.z - p.z) - Math.hypot(b.x - p.x, b.z - p.z));
    const foe = near.find((e) => !blocked(eye, { x: e.x, y: 1.2, z: e.z }, s.solids));
    const face = (x: number, z: number, k: number): number => {
      const off = wrapAngle(yawTo(x - p.x, z - p.z) - p.yaw);
      i.yaw = wrapAngle(p.yaw + clamp(off, -k * DT, k * DT));
      return Math.abs(off);
    };
    if (foe) {
      react += DT;
      i.fire = face(foe.x, foe.z, 7) < 0.05 && react > 0.25;
      i.pitch = Math.atan2(1.25 - eye.y, Math.hypot(foe.x - p.x, foe.z - p.z));
      i.ads = true;
    } else {
      react = 0;
      i.pitch = 0;
      i.reload = p.loadout.slot.mag < 12;
      if (near[0] && (p.hp > 80 || s.time - p.hurtAt > 6)) {
        const path = nav.path(nav.nearest(p), nav.nearest(near[0]));
        const to = path.find((q) => Math.hypot(q.x - p.x, q.z - p.z) > 0.5);
        if (to && face(to.x, to.z, 8) < 0.5) i.mz = 1;
        if (m.doorNear(p)?.state === 'closed') m.use(s);
      }
    }
    s.step(DT, i);
    s.events.length = m.events.length = 0;
  }
}
