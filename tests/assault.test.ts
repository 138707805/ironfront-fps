import { describe, expect, it } from 'vitest';
import { ASSAULT, Barrage, BARRAGE, GUARD, guardOf, PIN, POSTS, Pressure } from '../src/core/assault';
import { Radio } from '../src/core/radio';
import { makeScoreboard } from '../src/core/scoreboard';
import { BattleRecord } from '../src/core/ending';
import { BOT_RESPAWN, Sim } from '../src/core/sim';
import { DAWN } from '../src/story';
import { coast, coastNav, quietCoast } from './coast';
import { layout, nav, of, run } from './helpers';

const foes = (s: Sim) => s.soldiers.filter((b) => b.team === 'enemy');
const shoot = (s: Sim, dmg: number): void => s.damage(s.player, dmg, foes(s)[0]!, false, 'rifle');

describe('상륙 직후의 보호', () => {
  it('처음 2초는 무적이고 10초에 걸쳐 제값으로 돌아온다', () => {
    expect([0, 1, GUARD.shield - 0.01].map(guardOf)).toEqual([0, 0, 0]);
    expect(guardOf(GUARD.shield)).toBeCloseTo(GUARD.floor);
    expect(guardOf(GUARD.until)).toBe(1);
    expect(guardOf(99)).toBe(1);
    for (let t = GUARD.shield; t < GUARD.until; t += 0.5) expect(guardOf(t + 0.5)).toBeGreaterThan(guardOf(t));
  });
  it('해변에서는 첫 10초 안에 무엇을 맞아도 쓰러지지 않는다', () => {
    const s = quietCoast();
    Object.assign(s.player, { spawnAt: s.time - 5 });
    shoot(s, 9999);
    expect([s.player.alive, s.player.hp]).toEqual([true, 1]);
  });
  it('10초가 지나면 평소처럼 쓰러진다', () => {
    const s = quietCoast();
    Object.assign(s.player, { spawnAt: s.time - GUARD.until });
    shoot(s, 9999);
    expect(s.player.alive).toBe(false);
  });
  it('방벽을 넘은 뒤와 시가전에는 이 보호가 없다', () => {
    const s = quietCoast();
    s.captureStage(1);
    const city = new Sim(layout, nav, 1);
    for (const q of [s, city]) {
      q.player.spawnAt = q.time - 5;
      shoot(q, 9999);
      expect(q.player.alive).toBe(false);
    }
  });
  it('막 내린 동안에는 토치카가 플레이어를 겨누지 않는다', () => {
    const s = quietCoast();
    expect(s.sheltered).toBe(false);
    s.player.spawnAt = s.time;
    expect(s.sheltered).toBe(true);
    s.player.spawnAt = s.time - GUARD.shelter;
    expect(s.sheltered).toBe(false);
  });
  it('해변에서는 앞에 엄폐물이 있는 자리에 내린다', () => {
    const seeds = Array.from({ length: 12 }, (_, i) => new Sim(coast, coastNav, i + 1));
    expect(seeds.filter((s) => s.screened(s.player)).length).toBeGreaterThanOrEqual(11);
  });
  it('가만히 서 있어도 첫 10초를 살아서 넘긴다', () => {
    for (const seed of [1, 2, 3, 4]) expect(of(run(new Sim(coast, coastNav, seed), 9.9), 'kill').some((e) => !e.victim.brain)).toBe(false);
  }, 30000);
});

describe('거센 저항', () => {
  it('해안에는 수비병이 더 있고 시가전에는 없다', () => {
    expect(foes(new Sim(coast, coastNav, 1))).toHaveLength(8 + ASSAULT.garrison);
    expect(foes(new Sim(layout, nav, 1))).toHaveLength(8);
  });
  it('램프가 열릴 때 이미 교두보 뒤 진지에 적이 서 있다', () => {
    const s = new Sim(coast, coastNav, 1);
    const a = s.points[0]!;
    expect(foes(s).filter((b) => Math.hypot(b.x - a.x, b.z - a.z) < 22).length).toBeGreaterThanOrEqual(POSTS.length);
  });
  it('첫 파도 동안 적의 재투입이 빠르고, 지나면 평소대로다', () => {
    const s = new Sim(coast, coastNav, 1);
    const [a, b] = foes(s);
    s.damage(a!, 9999, s.player, false, 'rifle');
    expect(a!.respawnT).toBe(ASSAULT.respawn);
    s.time = ASSAULT.surge;
    expect(s.surging).toBe(false);
    s.damage(b!, 9999, s.player, false, 'rifle');
    expect(b!.respawnT).toBe(BOT_RESPAWN);
  });
  it('A를 점령하면 첫 파도가 끝나고 수비병은 돌아오지 않는다', () => {
    const s = new Sim(coast, coastNav, 1);
    s.captureStage(1);
    expect(s.surging).toBe(false);
    for (const g of foes(s).filter((b) => b.garrison)) Object.assign(g, { alive: false, respawnT: 0 });
    run(s, 1);
    expect(foes(s).filter((b) => b.garrison && b.alive)).toHaveLength(0);
  });
  it('수비병은 점수판에 이름을 올리지 않는다', () => {
    expect(JSON.stringify(makeScoreboard(new Sim(coast, coastNav, 1), new BattleRecord()))).not.toContain('수비병');
  });
  it('표적이 없는 토치카는 모래밭을 훑고, 그 탄에는 아무도 다치지 않는다', () => {
    const s = quietCoast();
    s.player.spawnAt = s.time;
    const ev = run(s, 6);
    expect(of(ev, 'suppress').length).toBeGreaterThan(20);
    expect(of(ev, 'hit')).toHaveLength(0);
    expect(s.player.hp).toBe(100);
  });
  it('제압사격은 여섯 발씩 끊어 쏜다', () => {
    const b = new Barrage(0);
    const at: number[] = [];
    for (let i = 0; i < 600; i++) if (b.step(0.01, () => 0.5)) at.push(i / 100);
    const gaps = at.slice(1).map((t, i) => t - at[i]!);
    expect(gaps.slice(0, BARRAGE.burst - 1).every((g) => g < 0.15)).toBe(true);
    expect(gaps[BARRAGE.burst - 1]).toBeGreaterThan(BARRAGE.rest[0]);
  });
});

describe('화력 집중 경고', () => {
  it('2초 안에 다섯 발이 가까이 떨어지면 한 번 알린다', () => {
    const p = new Pressure();
    expect([0, 0.4, 0.8, 1.2].map((t) => p.add(t))).toEqual([false, false, false, false]);
    expect(p.add(1.6)).toBe(true);
    expect(p.at).toBe(1.6);
    expect(p.add(1.7)).toBe(false);
  });
  it('드문드문 떨어지면 알리지 않는다', () => {
    const p = new Pressure();
    for (let t = 0; t < 20; t += 0.6) expect(p.add(t)).toBe(false);
  });
  it('쉬는 시간이 지나면 다시 알린다', () => {
    const p = new Pressure();
    for (let i = 0; i < PIN.need; i++) p.add(i * 0.1);
    const later = p.at + PIN.gap;
    for (let i = 0; i < PIN.need - 1; i++) p.add(later + i * 0.1);
    expect(p.add(later + 0.5)).toBe(true);
  });
  it('해변에서 화력이 몰리면 그 순간 노바가 엄폐하라고 외친다', () => {
    const s = new Sim(coast, coastNav, 3);
    const r = new Radio(DAWN.places);
    r.say('ashore', 0);
    r.update(0);
    r.hear({ t: 'pinned' }, s);
    const t = r.update(s.time);
    expect(t).toMatchObject({ kind: 'pinned', by: '노바' });
    expect(t!.text).toContain('고개 숙여');
  });
  it('실제 상륙에서 경고가 10초 안에 나온다', () => {
    const at = [1, 2, 3, 4, 5].map((seed) => {
      const s = new Sim(coast, coastNav, seed);
      run(s, 10);
      return s.pinnedAt;
    });
    expect(at.filter((t) => t > 0 && t < 10).length).toBeGreaterThanOrEqual(3);
  }, 30000);
});
