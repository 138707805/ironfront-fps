import { describe, expect, it } from 'vitest';
import { centerOf, CHAIN_DELAY, COVER_HP, gapTo, restsOn, stageOf } from '../src/core/covers';
import { BARREL_BLAST, blastDamage, GRENADE } from '../src/core/explosion';
import { yawTo } from '../src/core/math';
import { Sim } from '../src/core/sim';
import { rayWorld } from '../src/core/solids';
import { WEAPONS } from '../src/core/weapons';
import { find, flat, layout, nav, of, place, quiet, run } from './helpers';

describe('파괴 가능한 엄폐물', () => {
  it('상자 80 · 모래주머니 120 · 드럼통 45의 내구도로 시작한다', () => {
    const s = quiet();
    expect(COVER_HP).toEqual({ crate: 80, sandbag: 120, barrel: 45 });
    expect(new Set(s.covers.map((c) => c.def.kind))).toEqual(new Set(['crate', 'sandbag', 'barrel']));
    for (const c of s.covers) expect(c.hp).toBe(COVER_HP[c.def.kind]);
  });

  it('피해가 쌓이면 멀쩡함 → 금 감 → 부서지기 직전 → 파괴 단계를 거친다', () => {
    const s = quiet();
    const c = find(s, 'crate');
    const seen = [stageOf(c)];
    for (let i = 0; i < 3; i++) {
      s.damageCover(c, 30, s.player, centerOf(c.def.solid));
      seen.push(stageOf(c));
    }
    expect(seen).toEqual([0, 1, 2, 3]);
  });

  it('부서지면 충돌 입체가 사라져 총알이 통과한다', () => {
    const s = quiet();
    const c = find(s, 'crate', (o) => !s.covers.some((n) => n !== o && flat(n, o) < 3));
    const m = centerOf(c.def.solid);
    const o = { x: m.x, y: 30, z: m.z };
    const down = { x: 0, y: -1, z: 0 };
    expect(rayWorld(o, down, 60, s.solids)?.solid).toBe(c.def.solid);
    s.damageCover(c, 999, s.player, m);
    expect(s.solids).not.toContain(c.def.solid);
    expect(rayWorld(o, down, 60, s.solids)?.solid).not.toBe(c.def.solid);
  });

  it('부서진 엄폐물은 다시 피해를 받지 않고 파괴 이벤트도 한 번만 낸다', () => {
    const s = quiet();
    const c = find(s, 'sandbag');
    const n = s.solids.length;
    s.damageCover(c, 999, s.player, centerOf(c.def.solid));
    s.damageCover(c, 999, s.player, centerOf(c.def.solid));
    expect(of(s.events, 'cover').filter((e) => e.broke && e.cover === c)).toHaveLength(1);
    expect(s.solids).toHaveLength(n - 1);
  });

  it('아래 상자가 부서지면 위에 얹힌 상자도 함께 무너진다', () => {
    const s = quiet();
    const top = find(s, 'crate', (t) => s.covers.some((b) => b !== t && restsOn(t.def.solid, b.def.solid)));
    const base = s.covers.find((b) => b !== top && restsOn(top.def.solid, b.def.solid))!;
    s.damageCover(base, 999, s.player, centerOf(base.def.solid));
    expect(top.broken).toBe(true);
    expect(s.solids).not.toContain(top.def.solid);
  });

  it('플레이어의 총격으로 상자를 부술 수 있다', () => {
    const s = quiet();
    const c = find(s, 'crate', (o) => o.def.y === 0);
    const m = centerOf(c.def.solid);
    // 가려지지 않은 방향을 골라 2.5m 앞에서 쏜다
    const spot = [0, 1, 2, 3, 4, 5, 6, 7].map((k) => ({ x: m.x + Math.sin(k * 0.785) * 2.5, z: m.z + Math.cos(k * 0.785) * 2.5 }))
      .find((p) => {
        const d = { x: m.x - p.x, y: m.y - 1.6, z: m.z - p.z };
        const l = Math.hypot(d.x, d.y, d.z);
        return rayWorld({ ...p, y: 1.6 }, { x: d.x / l, y: d.y / l, z: d.z / l }, 9, s.solids)?.solid === c.def.solid;
      })!;
    place(s.player, spot.x, spot.z);
    const aim = { yaw: yawTo(m.x - spot.x, m.z - spot.z), pitch: Math.atan2(m.y - 1.6, 2.5) };
    const ev = run(s, 1.2, { ...aim, fire: true });
    expect(of(ev, 'cover').some((e) => e.cover === c && !e.broke)).toBe(true);
    expect(c.broken).toBe(true);
  });

  it('봇의 총격도 엄폐물에 피해를 준다', () => {
    const s = new Sim(layout, nav, 5);
    let bots = 0;
    for (let i = 0; i < 40 && !bots; i++) {
      run(s, 1);
      bots = s.covers.filter((c) => c.broken || c.hp < COVER_HP[c.def.kind]).length;
    }
    expect(bots).toBeGreaterThan(0);
  });

  it('수류탄 폭발은 반경 안의 엄폐물만 해친다', () => {
    const s = quiet();
    const c = find(s, 'sandbag');
    const m = centerOf(c.def.solid);
    s.explode({ x: m.x, y: 1.4, z: m.z }, s.player, 'grenade');
    expect(c.broken).toBe(true);
    for (const o of s.covers) {
      if (gapTo({ x: m.x, y: 1.65, z: m.z }, o.def.solid) > GRENADE.radius + BARREL_BLAST.radius * 3) expect(o.hp).toBe(COVER_HP[o.def.kind]);
    }
  });

  it('다시 시작하면 모든 엄폐물과 충돌 입체가 돌아온다', () => {
    const s = quiet();
    for (const c of s.covers) s.damageCover(c, 999, s.player, centerOf(c.def.solid));
    run(s, 0.5);
    expect(s.covers.every((c) => c.broken)).toBe(true);
    expect(s.solids).toHaveLength(layout.solids.length - layout.covers.length);
    const again = new Sim(layout, nav, 1);
    expect(again.covers.every((c) => !c.broken && c.hp === COVER_HP[c.def.kind])).toBe(true);
    for (const c of again.covers) expect(again.solids).toContain(c.def.solid);
  });
});

describe('드럼통 연쇄 폭발', () => {
  it('부서지면 큰 폭발을 일으키고 범위 피해가 거리에 따라 줄어든다', () => {
    const s = quiet();
    const b = find(s, 'barrel');
    s.damageCover(b, 45, s.player, centerOf(b.def.solid));
    expect(of(s.events, 'explosion')).toMatchObject([{ big: true }]);
    expect(blastDamage(0, false, BARREL_BLAST)).toBe(130);
    expect(blastDamage(4, false, BARREL_BLAST)).toBeLessThan(blastDamage(2, false, BARREL_BLAST));
    expect(blastDamage(BARREL_BLAST.radius, false, BARREL_BLAST)).toBe(0);
  });

  it('이웃한 드럼통이 한 박자 늦게 연쇄로 터진다', () => {
    const s = quiet();
    const a = find(s, 'barrel', (o) => s.covers.some((n) => n !== o && n.def.kind === 'barrel' && flat(n, o) < 2.5));
    const near = s.covers.filter((n) => n !== a && n.def.kind === 'barrel' && flat(n, a) < 2.5);
    s.damageCover(a, 45, s.player, centerOf(a.def.solid));
    expect(near.some((n) => n.fuse > 0 && !n.broken)).toBe(true);
    const ev = run(s, CHAIN_DELAY + 0.05);
    expect(near.every((n) => n.broken)).toBe(true);
    expect(of(ev, 'explosion').length).toBeGreaterThanOrEqual(1);
  });

  it('연쇄는 엄폐물·봇·플레이어를 함께 휩쓴다', () => {
    const s = quiet();
    const b = find(s, 'barrel', (o) => s.covers.some((n) => n.def.kind !== 'barrel' && flat(n, o) < 2.5));
    const m = centerOf(b.def.solid);
    const near = s.covers.filter((n) => n.def.kind !== 'barrel' && flat(n, b) < 2.5);
    const foe = s.soldiers.find((x) => x.team === 'enemy')!;
    const pal = s.soldiers.find((x) => x.team === 'ally' && x.brain)!;
    // 시야가 막히지 않게 드럼통 바로 위 높이에 세운다
    place(foe, m.x + 1, m.z, 1.2);
    place(pal, m.x - 1, m.z, 1.2);
    place(s.player, m.x, m.z + 1, 1.2);
    s.damageCover(b, 45, foe, m);
    run(s, 0.4);
    expect(near.some((n) => n.hp < COVER_HP[n.def.kind])).toBe(true);
    for (const v of [foe, pal, s.player]) expect(v.hp).toBeLessThan(100);
  });

  it('수류탄 하나로 시작한 연쇄가 던진 사람의 처치로 기록된다', () => {
    const s = quiet();
    const b = find(s, 'barrel');
    const m = centerOf(b.def.solid);
    const foe = s.soldiers.find((x) => x.team === 'enemy')!;
    place(foe, m.x + 0.8, m.z, 1.2);
    foe.hp = 20;
    place(s.player, m.x + 60, m.z);
    s.damageCover(b, 45, s.player, m, true);
    expect(b.broken).toBe(false);
    const kill = of(run(s, 0.4), 'kill');
    expect(kill).toMatchObject([{ cause: 'barrel' }]);
    expect(kill[0]!.by).toBe(s.player);
  });

  it('멀리 있는 드럼통은 연쇄에 휘말리지 않는다', () => {
    const s = quiet();
    const a = find(s, 'barrel');
    const far = s.covers.filter((n) => n.def.kind === 'barrel' && flat(n, a) > 40);
    s.damageCover(a, 45, s.player, centerOf(a.def.solid));
    run(s, 2);
    expect(far.length).toBeGreaterThan(0);
    expect(far.every((n) => !n.broken)).toBe(true);
  });

  it('소총 두 발이면 드럼통이 터진다', () => {
    expect(Math.ceil(COVER_HP.barrel / WEAPONS.rifle.damage)).toBe(2);
  });
});
