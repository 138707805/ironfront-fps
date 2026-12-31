import { describe, expect, it } from 'vitest';
import { yawTo } from '../src/core/math';
import { idleInput, makeNav, Sim, type PlayerInput } from '../src/core/sim';
import { blocked } from '../src/core/solids';
import { buildTrench } from '../src/core/trenchmap';
import { TrenchWar, WAR, WAR_PHASES, type WarPhase } from '../src/core/trenchwar';

const layout = buildTrench();
const nav = makeNav(layout);
const DT = 1 / 30;
/** 한 판을 처음부터 끝까지, 건너뛰지 않고 돌린다 */
function play(seed: number, who: '사수' | '숨은 사람' | '멍하니 선 사람', limit = 400) {
  const m = new TrenchWar(seed);
  const sim = new Sim(layout, nav, seed, false, undefined, 0, m);
  m.setup(sim);
  sim.player.spawnAt = -99;
  const p = sim.player;
  if (who !== '멍하니 선 사람') Object.assign(p, { x: -1.5, z: 3.6 });
  const seen: WarPhase[] = [];
  let [yaw, pitch, react, t] = [0, 0, 0, 0];
  let lock: unknown = null;
  for (; t < limit && !m.over; t += DT) {
    const input: Partial<PlayerInput> = {};
    if (who === '사수') {
      // 덮개 안에서 보이는 보병을 사람의 빠르기로 겨눠 쏘고, 전차에는 포격을 부른다
      const eye = sim.eye(p);
      const far = (s: { x: number; z: number }): number => Math.hypot(s.x - p.x, s.z - p.z);
      const foe = m.raiders.filter((s) => s.alive && !blocked(eye, { x: s.x, y: s.y + 1.2, z: s.z }, sim.solids)).sort((a, b) => far(a) - far(b))[0];
      if (foe !== lock) [lock, react] = [foe, 0];
      if (foe) {
        react += DT;
        const want = yawTo(foe.x - p.x, foe.z - p.z) - yaw;
        const turn = Math.atan2(Math.sin(want), Math.cos(want));
        yaw += Math.max(-6 * DT, Math.min(6 * DT, turn));
        pitch = Math.atan2(foe.y + 1.15 - eye.y, far(foe));
        Object.assign(input, { ads: true, fire: react > 0.45 && Math.abs(turn) < 0.05 && Math.floor(t * 3) % 3 !== 2 });
      } else if (p.loadout.slot.mag < 6) input.reload = true;
      const { left, called, cooldown } = m.battery;
      const tank = m.armor[0]?.foe;
      if (tank && left && !called && !cooldown && m.phaseT > 3) m.call(p, m.plot(eye, yawTo(tank.x - p.x, tank.z - p.z), 0.1).at);
    }
    if (seen.at(-1) !== m.phase) seen.push(m.phase);
    sim.step(DT, { ...idleInput(), yaw, pitch, ...input });
    m.news.length = m.out.length = m.events.length = m.fpv.events.length = sim.events.length = 0;
  }
  return { m, sim, seen, sec: t };
}

describe('건너뛰지 않은 한 판', () => {
  const wins = [1, 2, 3, 4, 5, 6].map((seed) => ({ seed, run: play(seed, '사수') }));
  it.each(wins)('씨앗 $seed: 끝까지 간다', ({ run }) => expect(run.m.over).toBe(true));
  it('덮개를 지키며 싸우면 넷 이상 이긴다', () => expect(wins.filter((w) => w.run.m.done).length).toBeGreaterThanOrEqual(4));
  it('이긴 판은 다섯 국면을 차례로 지난다', () => {
    for (const { run } of wins.filter((w) => w.run.m.done)) expect(run.seen).toEqual([...WAR_PHASES]);
  });
  it('이긴 판의 전과는 온 적의 수와 같다', () => {
    const { tank, foot } = WAR;
    for (const { run } of wins.filter((w) => w.run.m.done)) {
      expect(run.m.war.infantry).toBe(foot.count + foot.clear);
      expect(run.m.war.armor).toBeGreaterThanOrEqual(tank.waves.reduce((a, b) => a + b, 0));
    }
  });
  it('한 판은 3분에서 6분 사이다', () => {
    for (const { run } of wins.filter((w) => w.run.m.done)) {
      expect(run.sec).toBeGreaterThan(180);
      expect(run.sec).toBeLessThan(360);
    }
  });
});

describe('아무것도 하지 않아도 판은 끝난다', () => {
  it.each([1, 2, 3])('씨앗 %d: 덮개에 숨기만 하면 참호선이 무너지거나 쓰러진다', (seed) => {
    const { m } = play(seed, '숨은 사람');
    expect([m.done, m.failed]).toEqual([false, true]);
    expect(['line', 'down']).toContain(m.why);
    expect(m.reason.length).toBeGreaterThan(10);
  });
  it.each([1, 2, 3])('씨앗 %d: 참호 가운데 서 있으면 포격에 쓰러지고, 그 까닭이 남는다', (seed) => {
    const { m, sec } = play(seed, '멍하니 선 사람');
    expect([m.failed, m.why]).toEqual([true, 'down']);
    expect(sec).toBeGreaterThan(8);
  });
});
