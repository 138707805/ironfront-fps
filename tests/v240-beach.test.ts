import { describe, expect, it } from 'vitest';
import { Beachhead, LANDOP, muzzleOf, nextShelter, shielded, STEPS, type BeachEvent } from '../src/core/beachhead';
import { noFitting } from '../src/core/attachments';
import { EXIT } from '../src/core/landfall';
import { BREAKERS, MORTAR, SHORE, WALL, WRECKS } from '../src/core/landmap';
import { NESTS } from '../src/core/resistance';
import { idleInput, Sim } from '../src/core/sim';
import { wayTo } from '../src/ui/landfall';
import { coast, coastNav } from './coast';
import { place, run } from './helpers';

const war = (seed = 1): { s: Sim; m: Beachhead } => {
  const m = new Beachhead();
  const s = new Sim(coast, coastNav, seed, false, noFitting(), 0, m);
  Object.assign(s.player, EXIT, { yaw: -Math.PI / 2, spawnAt: -9 });
  return { s, m };
};
/** 봇을 모두 재워 두고 플레이어와 규칙만 본다 */
const calm = (seed = 1): { s: Sim; m: Beachhead } => {
  const w = war(seed);
  w.m.muster(w.s);
  for (const b of w.s.soldiers) if (b.brain) Object.assign(b, { alive: false, respawnT: Infinity, diedAt: Infinity });
  for (const p of w.s.pillboxes) Object.assign(p, { hp: 0, alive: false });
  w.s.step(1 / 60, idleInput());
  w.m.events.length = 0;
  w.m.suppression = 0;
  return w;
};
const tick = (s: Sim, m: Beachhead, sec: number): BeachEvent[] => {
  const out: BeachEvent[] = [];
  for (let i = 0; i < sec * 60; i++) {
    m.step(s, 1 / 60);
    out.push(...m.events.splice(0));
  }
  return out;
};

describe('목표 사슬', () => {
  it('해변 하선 → 첫 엄폐물 → 방파제 돌파 → 해안 벙커 소탕의 네 단계다', () => {
    expect(STEPS.map((s) => s.id)).toEqual(['ashore', 'cover', 'seawall', 'bunker']);
    expect(STEPS.map((s) => s.name)).toEqual(['해변 하선', '첫 엄폐물', '방파제 돌파', '해안 벙커 소탕']);
  });
  it('물가를 벗어나면 하선이 끝난다', () => {
    const { s, m } = calm();
    tick(s, m, 0.1);
    expect(m.current!.id).toBe('ashore');
    place(s.player, LANDOP.ashore + 0.2, 0);
    expect(tick(s, m, 0.1)).toContainEqual({ t: 'step', id: 'cover', no: 2 });
  });
  it('엄폐물 뒤에 붙으면 다음 목표가 방파제다', () => {
    const { s, m } = calm();
    m.at = 1;
    const spot = nextShelter({ x: LANDOP.ashore + 1, y: 0, z: 0 }, s.solids)!;
    place(s.player, spot.x, spot.z);
    m.guns = [];
    expect(tick(s, m, 0.2)).toContainEqual({ t: 'step', id: 'seawall', no: 3 });
  });
  it('엄폐물을 지나쳐 깊이 들어가도 막히지 않는다', () => {
    const { s, m } = calm();
    m.at = 1;
    place(s.player, LANDOP.inland + 0.2, 0);
    tick(s, m, 0.1);
    expect(m.current!.id).toBe('seawall');
  });
  it('기관총을 제압하기 전에는 돌파구를 지나도 방파제가 끝나지 않는다', () => {
    const { s, m } = calm();
    for (const b of s.soldiers.slice(-2)) b.respawnT = Infinity;
    m.at = 2;
    place(s.player, LANDOP.through + 1, 0);
    tick(s, m, 0.1);
    expect([m.gate, m.current!.id]).toEqual([false, 'seawall']);
    m.suppression = m.need;
    const ev = tick(s, m, 0.1);
    expect(ev).toContainEqual({ t: 'gate' });
    expect(ev).toContainEqual({ t: 'step', id: 'bunker', no: 4 });
    expect(s.front!.stage).toBe(2);
  });
  it('다음 전선으로 넘어가면 제압을 새로 센다', () => {
    const { s, m } = calm();
    m.at = 2;
    m.suppression = m.need;
    place(s.player, LANDOP.through + 1, 0);
    tick(s, m, 0.2);
    expect([m.suppression, m.gate, m.need]).toEqual([0, false, LANDOP.gate.need[1]]);
  });
  it('마지막 거점을 잡으면 작전이 끝나고 아군이 이긴다', () => {
    const { s, m } = war();
    while (!m.done) {
      expect(m.advance(s)).toBe(true);
      run(s, 0.4);
    }
    expect(m.done).toBe(true);
    expect(m.judge(s)).toBe('ally');
    expect(m.state(s)).toMatchObject({ id: 'done', name: '작전 성공', goal: null });
    expect(m.advance(s)).toBe(false);
  });
  it('플레이어가 쓰러져 있어도 동료가 끝내면 사슬도 끝난다', () => {
    const { s, m } = war();
    run(s, 0.1);
    Object.assign(s.player, { alive: false, respawnT: 99 });
    s.captureStage(1);
    s.captureStage(2);
    s.captureStage(3);
    run(s, 0.1);
    expect([m.done, m.judge(s)]).toEqual([true, 'ally']);
  });
  it('증원이 바닥나면 진다', () => {
    const { s, m } = calm();
    s.tickets.ally = 0;
    expect(m.judge(s)).toBe('enemy');
  });
  it('새로 만든 임무는 늘 처음부터다', () => {
    const { s, m } = war();
    m.advance(s);
    run(s, 0.3);
    const again = new Beachhead();
    expect([again.at, again.t, again.suppression, again.drone, again.shells, again.downed, again.gate]).toEqual([0, 0, 0, null, 0, 0, false]);
  });
});

describe('제압과 남은 적', () => {
  it('플레이어의 처치는 1, 동료의 처치는 그보다 적게 센다', () => {
    const { s, m } = calm();
    const foe = s.soldiers.find((q) => q.team === 'enemy')!;
    foe.deaths++;
    tick(s, m, 1 / 60);
    const mate = m.suppression;
    foe.deaths++;
    s.player.kills++;
    tick(s, m, 1 / 60);
    expect(mate).toBeCloseTo(LANDOP.gate.mate, 9);
    expect(m.suppression - mate).toBeCloseTo(LANDOP.gate.kill, 9);
  });
  it('방벽 위 기관총이 꺼질 때마다 한 번만 센다', () => {
    const { s, m } = calm();
    const guns = NESTS.map((at) => ({ at, downT: 0 }));
    m.watch(guns);
    guns[0]!.downT = 5;
    tick(s, m, 0.5);
    expect(m.suppression).toBeCloseTo(LANDOP.gate.nest, 9);
  });
  it('첫 적은 램프가 열리기 전에 이미 진지에 서 있다', () => {
    const { s, m } = war();
    m.muster(s);
    const up = s.soldiers.filter((q) => q.team === 'enemy' && q.alive);
    expect(up.length).toBeGreaterThanOrEqual(5);
    for (const q of up) expect(q.x).toBeGreaterThan(WALL.x0 - 12);
    expect(m.left(s)).toBe(LANDOP.foes[0]);
    expect(m.mortarUp).toBe(true);
  });
  it('두 번 불러도 한 번만 세운다', () => {
    const { s, m } = war();
    m.muster(s);
    const at = s.soldiers.map((q) => `${q.x},${q.z}`);
    m.muster(s);
    expect(s.soldiers.map((q) => `${q.x},${q.z}`)).toEqual(at);
  });
  it('남은 적은 줄기만 하고 한꺼번에 서 있는 수에 한도가 있다', () => {
    const { s, m } = war(2);
    let last = Infinity;
    for (let i = 0; i < 20 && s.front!.stage === 1; i++) {
      run(s, 1);
      const left = m.left(s);
      if (s.front!.stage !== 1) break;
      expect(left).toBeLessThanOrEqual(last);
      expect(s.soldiers.filter((q) => q.team === 'enemy' && q.alive).length).toBeLessThanOrEqual(LANDOP.cap);
      last = left;
    }
    expect(last).toBeLessThan(LANDOP.foes[0]);
  });
});

describe('엄폐', () => {
  const { solids } = coast;
  it.each([...WRECKS.map((w) => ['멈춰 선 장갑차', w.x - 7.7, w.z] as const), ...BREAKERS.map((b) => ['방파제 블록', b.x - 1.85, b.z] as const)])('%s 뒤(%d, %d)에 붙으면 가려진다', (_, x, z) => expect(shielded({ x, y: 0, z }, solids)).toBe(true));
  it('탁 트인 모래밭은 가려지지 않는다', () => {
    let open = 0;
    for (let x = -49; x < -32; x += 1) for (let z = -16; z <= 16; z += 2) if (!shielded({ x, y: 0, z }, solids)) open++;
    expect(open).toBeGreaterThan(100);
  });
  it('엄폐물의 적 쪽에 서면 가려지지 않는다', () => {
    const b = BREAKERS[0]!;
    expect(shielded({ x: b.x + 1.6, y: 0, z: b.z }, solids)).toBe(false);
  });
  it('다음 엄폐물은 늘 앞에 있고, 붙으면 정말 가려지며, 몸이 박히지 않는다', () => {
    for (let x = SHORE; x < WALL.x0 - 6; x += 2) for (let z = -14; z <= 14; z += 4) {
      const n = nextShelter({ x, y: 0, z }, solids, WALL.x0);
      if (!n) continue;
      expect(n.x).toBeGreaterThan(x);
      expect(n.x).toBeLessThan(WALL.x0);
      expect(shielded(n, solids)).toBe(true);
      expect(solids.some((q) => !q.ramp && n.x > q.x0 - 0.3 && n.x < q.x1 + 0.3 && n.z > q.z0 - 0.3 && n.z < q.z1 + 0.3 && q.y0 < 0.4 && q.y1 > 0.6), `${n.x},${n.z}`).toBe(false);
    }
  });
  it('내리자마자 가운데에서 다음 엄폐물이 16m 안에 있다', () => {
    const n = nextShelter({ x: LANDOP.ashore, y: 0, z: 0 }, solids)!;
    expect(Math.hypot(n.x - LANDOP.ashore, n.z)).toBeLessThan(16);
    expect(n.name.length).toBeGreaterThan(1);
  });
  it('해변을 건너는 길에 엄폐물이 끊이지 않는다: 하나에서 다음까지 16m를 넘지 않는다', () => {
    let at = { x: LANDOP.ashore, y: 0, z: 0 };
    let hops = 0;
    while (at.x < WALL.x0 - 4) {
      const n = nextShelter(at, solids, WALL.x0);
      if (!n) break;
      expect(Math.hypot(n.x - at.x, n.z - at.z)).toBeLessThan(16);
      at = n;
      hops++;
    }
    expect(hops).toBeGreaterThanOrEqual(3);
    expect(at.x).toBeGreaterThan(WALL.x0 - 14);
  });
  it('화망에 드러난 채 머물면 맞고, 엄폐물 뒤에서는 맞지 않는다', () => {
    const bare = calm();
    // 돌파구 정면의 탁 트인 자리를 찾는다
    let spot: { x: number; z: number } | null = null;
    for (let x = -30; x < -22 && !spot; x += 0.5) for (let z = -12; z <= 12 && !spot; z += 1) {
      place(bare.s.player, x, z);
      tick(bare.s, bare.m, 1 / 60);
      if (bare.m.cover === 'hot') spot = { x, z };
    }
    expect(spot).not.toBeNull();
    bare.s.player.hp = 100;
    const mg = tick(bare.s, bare.m, LANDOP.mg.warm + 1).filter((e) => e.t === 'mg');
    expect(mg.length).toBeGreaterThan(0);
    expect(bare.s.player.hp).toBeLessThan(100);

    const safe = calm();
    const w = WRECKS[1]!;
    place(safe.s.player, w.x - 7.6, w.z);
    const ev = tick(safe.s, safe.m, 4).filter((e) => e.t === 'mg');
    expect([safe.m.cover, ev.length]).toEqual(['safe', 0]);
  });
  it('드러나자마자 맞지는 않는다: 1초 넘게 숨을 틈을 준다', () => expect(LANDOP.mg.warm).toBeGreaterThan(1));
  it('방벽 위 총구는 기관총 자리의 앞쪽 위다', () => {
    const at = NESTS[0]!;
    const o = muzzleOf({ at, downT: 0 });
    expect(o.x).toBeLessThan(at.x);
    expect(o.y).toBeGreaterThan(at.y);
  });
});

describe('박격포와 드론', () => {
  it('박격포는 살아 있는 동안에만, 플레이어를 빗겨 떨어진다', () => {
    const { s, m } = war(3);
    m.muster(s);
    place(s.player, -40, 0);
    const ev = tick(s, m, LANDOP.mortar.first + 0.5).filter((e) => e.t === 'mortar');
    expect(ev).toHaveLength(1);
    const [e] = ev;
    const d = Math.hypot(e!.to.x + 40, e!.to.z);
    expect(d).toBeGreaterThan(LANDOP.mortar.miss[0] - 0.6);
    expect(d).toBeLessThan(LANDOP.mortar.miss[1] + 0.6);
    expect(e!.from.x).toBeCloseTo(MORTAR.x - 0.6, 6);
  });
  it('다루는 적을 쓰러뜨리면 박격포가 멎는다', () => {
    const { s, m } = war(3);
    m.muster(s);
    for (const q of s.soldiers) if (q.team === 'enemy') q.alive = false;
    expect(m.mortarUp).toBe(false);
    expect(tick(s, m, 20).filter((e) => e.t === 'mortar')).toHaveLength(0);
  });
  it('드론은 정해진 때에 와서 폭탄을 다 떨구면 떠난다', () => {
    const { s, m } = calm();
    place(s.player, -40, 0);
    m.t = LANDOP.drone.at[0];
    let drops = 0;
    let came = false;
    for (let i = 0; i < 90; i++) {
      s.player.hp = 100;
      const ev = tick(s, m, 1);
      came ||= ev.some((e) => e.t === 'drone' && e.ev === 'in');
      drops += ev.filter((e) => e.t === 'drone' && e.ev === 'drop').length;
      s.grenades.length = 0;
    }
    expect([came, drops, m.drone]).toEqual([true, LANDOP.drone.loads, null]);
  });
  it('총으로 세 발 맞히면 떨어지고 사라진다', () => {
    const { s, m } = calm();
    expect(m.scramble()).toBe(true);
    tick(s, m, 1 / 60);
    const eye = { x: s.player.x, y: 1.6, z: s.player.z };
    const aim = (): boolean => m.struck(eye, { x: eye.x + (m.drone!.x - eye.x) * 2, y: eye.y + (m.drone!.y - eye.y) * 2, z: eye.z + (m.drone!.z - eye.z) * 2 });
    expect([aim(), aim(), aim()]).toEqual([true, true, true]);
    expect(m.drone!.hp).toBe(0);
    expect(m.events.map((e) => e.t === 'drone' && e.ev)).toEqual(['hit', 'hit', 'down']);
    expect(aim()).toBe(false);
    expect(tick(s, m, 6).some((e) => e.t === 'drone' && e.ev === 'crash')).toBe(true);
    expect(m.drone).toBeNull();
  });
  it('빗나간 총알과 드론에 못 미친 총알은 세지 않는다', () => {
    const { s, m } = calm();
    m.scramble();
    tick(s, m, 1 / 60);
    const eye = { x: s.player.x, y: 1.6, z: s.player.z };
    const d = m.drone!;
    expect(m.struck(eye, { x: d.x, y: d.y - 4, z: d.z })).toBe(false);
    expect(m.struck(eye, { x: eye.x + (d.x - eye.x) * 0.5, y: eye.y + (d.y - eye.y) * 0.5, z: eye.z + (d.z - eye.z) * 0.5 })).toBe(false);
  });
  it('드론은 한 번에 한 대다', () => {
    const { s, m } = calm();
    m.scramble();
    tick(s, m, 1 / 60);
    expect(m.scramble()).toBe(false);
  });
});

describe('표식', () => {
  it.each([['앞', 0, -10, 0, '↑'], ['뒤', 0, 10, 0, '↓'], ['오른쪽', 10, 0, 0, '→'], ['왼쪽', -10, 0, 0, '←'], ['돌아서면 앞', 10, 0, -Math.PI / 2, '↑']] as const)('%s의 목표는 그쪽 화살표와 미터로 적는다', (_, dx, dz, yaw, arrow) => expect(wayTo('방파제 블록', dx, dz, yaw)).toBe(`${arrow} 방파제 블록 10m`));
  it('바로 앞이어도 0m라고 적지 않는다', () => expect(wayTo('모래밭', 0.1, 0, 0)).toMatch(/ 1m$/));
  it('단계마다 갈 곳과 이름이 있고 거리가 맞다', () => {
    const { s, m } = war();
    m.muster(s);
    for (const name of [/모래밭/, /./, /기관총 진지|적 보병|방파제 돌파구/, /해안 벙커|지휘 진지/]) {
      run(s, 0.3);
      const st = m.state(s);
      expect(st.goal!.name).toMatch(name);
      const g = m.goal(s);
      expect(st.goal!.dist).toBeCloseTo(Math.hypot(g.x - s.player.x, g.z - s.player.z), 6);
      expect(st.foes).toBeGreaterThan(0);
      m.advance(s);
      run(s, 0.3);
    }
  });
  it('상태에 NaN이나 undefined가 없다', () => {
    const { s, m } = war(4);
    for (let i = 0; i < 12; i++) {
      run(s, 1);
      const flat = JSON.stringify(m.state(s), (_, v) => (typeof v === 'number' && !Number.isFinite(v) ? 'NaN!' : v === undefined ? 'undef!' : v));
      expect(flat).not.toMatch(/NaN!|undef!/);
    }
  });
});

describe('분대와 소프트락', () => {
  it('램프 앞에 선 분대원은 5초 안에 모두 움직이고 물가를 벗어난다', () => {
    const { s } = war(1);
    const mates = s.soldiers.filter((q) => q.team === 'ally' && q.brain);
    const from = mates.map((q) => ({ x: q.x, z: q.z }));
    run(s, 5);
    mates.forEach((q, i) => expect(Math.hypot(q.x - from[i]!.x, q.z - from[i]!.z), q.name).toBeGreaterThan(2));
  });
  it('아군의 총은 아군을 다치게 하지 않는다', () => {
    const { s } = war(2);
    const ev = run(s, 25);
    const friendly = ev.filter((e) => e.t === 'hit' && e.victim.team === 'ally' && e.by && e.by !== e.victim && e.by.team === 'ally');
    expect(friendly).toHaveLength(0);
  });
  it.each([1, 2])('씨앗 %d: 플레이어가 가만히 있어도 판은 끝난다', (seed) => {
    const { s, m } = war(seed);
    let t = 0;
    while (!s.winner && t < 420) {
      run(s, 5);
      t += 5;
      m.events.length = 0;
    }
    expect(s.winner).not.toBeNull();
  }, 40000);
});
