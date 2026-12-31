import { describe, expect, it } from 'vitest';
import { CUAS } from '../src/core/cuas';
import { AlarmBeat, BEAT, closeness, LOUDEST } from '../src/core/dronesound';
import { makeNav, Sim } from '../src/core/sim';
import { RAID, TrenchDefense } from '../src/core/trenchcuas';
import { buildTrench } from '../src/core/trenchmap';
import { TrenchFront } from '../src/missions/trench';

const layout = buildTrench();
const nav = makeNav(layout);

/** 진짜 규칙으로 드론 한 대를 끝까지 날리며, 화면 쪽이 Sound에 부른 것을 적는다 */
function listen(fps: number): { props: (number | null)[]; beeps: number[] } {
  const m = new TrenchDefense(11);
  const sim = new Sim(layout, nav, 7, false, undefined, 0, m);
  m.setup(sim);
  m.waves = false;
  m.nets.fill(false);
  const { player: p } = sim;
  p.spawnAt = -99;
  Object.assign(p, { x: -10, y: 0, z: -4, vx: 0, vy: 0, vz: 0 });
  const props: (number | null)[] = [];
  const beeps: number[] = [];
  const sound = { fpvProp: (n: number | null) => void props.push(n), droneAlarm: (k: number) => void beeps.push(k), jammerGun: () => {}, fpvMotor: () => {} };
  const game = { sound, sim, camera: { position: { x: p.x, y: 1.6, z: p.z } }, distPan: () => [0, 0] };
  const front = { game, flying: false, beat: new AlarmBeat(), jolt: () => {} };
  const hum = (TrenchFront.prototype as unknown as { hum(this: typeof front, m: TrenchDefense): void }).hum;
  hum.call(front, m);
  m.spawn(p, 'wireless', 'player');
  for (let t = 0; t < 18; t += 1 / fps) {
    p.hp = 100;
    m.step(sim, 1 / fps);
    m.events.length = m.out.length = sim.events.length = 0;
    hum.call(front, m);
  }
  return { props, beeps };
}

describe('드론의 가까움', () => {
  it('미터를 0..LOUDEST로 바꾸고 가까울수록 커진다', () => {
    const list = [RAID.from, CUAS.acoustic, 60, 30, 10, 0].map(closeness);
    expect(list.slice(0, 2)).toEqual([0, 0]);
    expect(list.at(-1)).toBe(LOUDEST);
    for (let i = 2; i < list.length; i++) expect(list[i]!).toBeGreaterThan(list[i - 1]!);
  });
});

describe('충돌 경보의 박자', () => {
  it('다가오는 것이 없거나 아직 멀면 울리지 않는다', () => {
    const beat = new AlarmBeat();
    expect(beat.at(0, null)).toBeNull();
    expect(beat.at(1, BEAT.from + 0.01)).toBeNull();
  });
  it('첫 순간에 울리고, 가까울수록 잦아진다', () => {
    const gapAt = (eta: number): number => {
      const beat = new AlarmBeat();
      expect(beat.at(0, eta)).not.toBeNull();
      let t = 0;
      while (beat.at((t += 0.01), eta) === null);
      return t;
    };
    expect(gapAt(BEAT.from)).toBeCloseTo(BEAT.slow, 1);
    expect(gapAt(0)).toBeCloseTo(BEAT.fast, 1);
  });
  it('위험이 지나가면 다음 드론에서 곧바로 다시 울린다', () => {
    const beat = new AlarmBeat();
    beat.at(100, 2);
    beat.at(100.1, null);
    expect(beat.at(0, 2), '시계가 되감긴 새 판').not.toBeNull();
  });
});

describe('참호 드론전이 소리에 넘기는 값', () => {
  it.each([30, 60, 144])('%d프레임에서도 프로펠러는 0..1이고 경보는 몇 번만 울린다', (fps) => {
    const { props, beeps } = listen(fps);
    expect(props[0], '드론이 없으면 끈다').toBeNull();
    const heard = props.filter((n) => n !== null);
    expect(heard.length).toBeGreaterThan(fps * 10);
    expect(Math.min(...heard)).toBeGreaterThanOrEqual(0);
    expect(Math.max(...heard)).toBeLessThanOrEqual(LOUDEST);
    expect(Math.max(...heard), '코앞에서는 또렷하다').toBeGreaterThan(LOUDEST * 0.9);
    expect(props.at(-1), '터진 뒤에는 남지 않는다').toBeNull();
    expect(beeps.length).toBeGreaterThanOrEqual(4);
    expect(beeps.length).toBeLessThanOrEqual(12);
  });
});
