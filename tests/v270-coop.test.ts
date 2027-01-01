import { describe, expect, it } from 'vitest';
import { clamp, wrapAngle, yawTo } from '../src/core/math';
import { groundUnder, PHYS } from '../src/core/physics';
import { blocked } from '../src/core/solids';
import { CHIEF_ID, COOP, COOP_IDS, COOP_NAMES, COOPS, countOf, isCoop, meritOf, mvpOf, nextCoop, reach, REVIVE, STAGES, type CoopId } from '../src/mp/coop';
import { buried } from '../src/mp/maps2';
import { buildSnap, MAX_PLAYERS, RULES, startRound, tickRound } from '../src/mp/roomcore';
import { BOT, botName, cellOf, chestOf, isBot, navFor, standAt, wayTo } from '../src/mp/squad';
import { drive, fits, makeTank, TANK } from '../src/mp/tank';
import { fieldOf, planOf } from '../src/mp/war';
import { seat, T0 } from './v250-room';
import { gapOf } from './v260-room';
import { CO3, gather, sortie, STEPS } from './v270-room';

describe('작전 셋', () => {
  it('차례와 이름', () => {
    expect(COOP_IDS).toEqual(['coast', 'town', 'armor']);
    expect(COOP_NAMES).toEqual({ coast: '해안 상륙 돌파', town: '도심 거점 탈환', armor: '적 기갑 최종 방어선' });
  });
  it.each(['coast', 'town', 'armor'])('%s는 작전이다', (v) => expect(isCoop(v)).toBe(true));
  it.each(['none', 'yard', 'beach', '', 'constructor', null, undefined, 0, {}])('%s는 작전이 아니다', (v) => expect(isCoop(v)).toBe(false));
  it.each([['coast', 'town'], ['town', 'armor'], ['armor', 'coast']] as const)('%s 다음은 %s다', (a, b) => expect(nextCoop(a)).toBe(b));
  it.each([['graceMs', 15000], ['hp', 60], ['range', 3]] as const)('부활의 %s는 %d다', (k, v) => expect(REVIVE[k]).toBe(v));
  it.each([['timeSec', 480], ['chiefHp', 260], ['bossHp', 600], ['aid', 0.3], ['bite', 1.6]] as const)('작전의 %s는 %d다', (k, v) => expect(COOP[k]).toBe(v));
  it('지휘관의 이름표는 b1-9고 병사 이름의 꼴이다', () => {
    expect(CHIEF_ID).toBe('b1-9');
    expect([isBot(CHIEF_ID), botName(CHIEF_ID)]).toEqual([true, '화살-9']);
  });
});

describe('전장 셋', () => {
  it.each([['coast', 56, '새벽 해안'], ['town', 60, '흐린 낮 도심'], ['armor', 64, '황혼 기갑 방어선']] as const)('%s는 한 변 %dm의 %s다', (id, size, name) => {
    const { field, note } = COOPS[id];
    expect([field.half * 2, field.name]).toEqual([size, name]);
    expect(note.startsWith(`${size}×${size}m · ${name} · `)).toBe(true);
  });
  it.each(CO3)('%s: 둘레가 빈틈없이 막혀 있다', (id) => {
    const { half, solids } = COOPS[id].field;
    for (let k = -half; k <= half; k += 0.5) for (const [x, z] of [[-half - 0.2, k], [half + 0.2, k], [k, -half - 0.2], [k, half + 0.2]] as const) expect(solids.some((s) => x >= s.x0 && x <= s.x1 && z >= s.z0 && z <= s.z1 && s.y1 - s.y0 >= 4), `${x},${z}`).toBe(true);
  });
  it.each(CO3)('%s: 시작 자리는 넷이고 서로 2m 넘게 떨어져 있다', (id) => {
    const { spawns } = COOPS[id];
    expect(spawns).toHaveLength(MAX_PLAYERS);
    spawns.forEach((a, i) => spawns.slice(i + 1).forEach((b) => expect(gapOf(a, b)).toBeGreaterThan(2)));
  });
  it.each(CO3)('%s: 시작 자리에서 몸이 묻히지 않고 전차와도 겹치지 않는다', (id) => {
    const { spawns, allies, tanks, field: { solids, half } } = COOPS[id];
    for (const s of [...spawns, ...allies]) {
      expect(buried(solids, s.x, groundUnder(s.x, s.z, 1, solids), s.z), `${s.x},${s.z}`).toBe(false);
      expect(Math.max(Math.abs(s.x), Math.abs(s.z))).toBeLessThan(half - 1);
      for (const t of tanks) expect(gapOf(s, t)).toBeGreaterThan(2.5);
    }
  });
  it.each(CO3)('%s: 시작 자리와 거점과 길목과 적의 자리가 걸어서 이어진다', (id) => {
    const { spawns, allies, stages, field } = COOPS[id];
    const nav = navFor(field);
    const way = wayTo(nav, cellOf(nav, spawns[0]!.x, spawns[0]!.z));
    for (const s of [...spawns, ...allies, ...stages.flatMap((g) => [...g.lanes.flat(), ...g.foes, g.zone, g.base])]) {
      const cell = standAt(nav, stages[0], s.x, s.z);
      expect(way[cell], `${s.x},${s.z}`).toBeLessThan(250);
    }
  });
  it.each(CO3)('%s: 시작하면서 보는 쪽에 첫 거점이 있다', (id) => {
    const { spawns, yaw, stages } = COOPS[id];
    for (const s of spawns) expect(Math.abs(wrapAngle(yaw - yawTo(stages[0].zone.x - s.x, stages[0].zone.z - s.z)))).toBeLessThan(1);
  });
  it.each(CO3)('%s: 첫 거점의 적은 시작 자리에서 20m 넘게 떨어져 있다', (id) => {
    for (const s of COOPS[id].spawns) for (const f of COOPS[id].stages[0].foes) expect(gapOf(s, f)).toBeGreaterThan(18);
  });
  it.each(CO3)('%s: 전장과 단계는 글자로 적을 수 있는 평범한 값이다', (id) => expect(JSON.parse(JSON.stringify(COOPS[id]))).toEqual(COOPS[id]));
  it('셋의 지형이 서로 다르다', () => {
    const kinds = CO3.map((id) => new Set(COOPS[id].field.solids.map((s) => s.prop)));
    for (const [i, want] of [['boat', 'seawall', 'bunker', 'wire', 'bags'], ['slab', 'stair', 'barrier', 'rubble'], ['ridge', 'trench', 'teeth', 'wall']].entries()) for (const p of want) expect(kinds[i]!.has(p as never), `${CO3[i]} ${p}`).toBe(true);
    expect([kinds[1]!.has('boat'), kinds[2]!.has('seawall'), kinds[0]!.has('teeth')]).toEqual([false, false, false]);
  });
  it('도심의 지붕에는 계단으로 걸어 오른다', () => {
    const { solids } = COOPS.town.field;
    for (const [x, z, way] of [[-1.2, -14, -1], [1.2, 16, 1]] as const) {
      let y = 0;
      for (let d = 0; d < 8; d += 0.1) {
        const next = groundUnder(x + d * way, z, y + PHYS.step, solids);
        expect(Math.abs(next - y), `${x + d * way}`).toBeLessThanOrEqual(PHYS.step);
        y = next;
      }
      expect(y).toBeCloseTo(3.3, 5);
    }
  });
  it('해안의 물은 깊어지기 전까지만 전차가 들어간다', () => {
    const s = COOPS.coast.stages[0];
    expect([COOPS.coast.shore, s.deep]).toEqual([15, 25]);
    const t = makeTank(s.tanks[0]!, 0, 0);
    expect([24.8, 25.2].map((x) => fits(s, t, { ...t, x }, []))).toEqual([true, false]);
  });
});

describe('단계 아홉', () => {
  const TABLE = [
    ['coast', 0, '해안 거점 점령', 'hold', 4, 10], ['coast', 1, '적 증원 격퇴', 'wave', 6, 10], ['coast', 2, '적 지휘관 격파', 'chief', 3, 10],
    ['town', 0, '외곽 거점 점령', 'hold', 4, 10], ['town', 1, '적 증원 격퇴', 'wave', 8, 10], ['town', 2, '최후 거점 점령', 'hold', 4, 12],
    ['armor', 0, '방어선 거점 점령', 'hold', 4, 10], ['armor', 1, '적 전차 격파', 'tanks', 2, 10], ['armor', 2, '지휘 전차 격파', 'chief', 3, 10],
  ] as const;
  it.each(TABLE)('%s의 %d단계는 %s(%s)고 적 병사는 %d명이다', (id, i, name, kind, foes, sec) => {
    const s = COOPS[id].stages[i];
    expect([s.name, s.kind, s.foes.length, s.holdSec, s.zone.r]).toEqual([name, kind, foes, sec, 6]);
  });
  it('단계는 작전마다 셋이다', () => expect([STAGES, ...CO3.map((id) => COOPS[id].stages.length)]).toEqual([3, 3, 3, 3]));
  it.each(STEPS)('%s의 %d단계: 적의 번호가 겹치지 않고 거점은 전장 안에 있다', (id, _, s) => {
    expect(new Set(s.foes.map((f) => f.no)).size).toBe(s.foes.length);
    for (const f of s.foes) expect(isBot(`b1-${f.no}`)).toBe(true);
    expect(Math.max(Math.abs(s.zone.x), Math.abs(s.zone.z)) + s.zone.r).toBeLessThanOrEqual(COOPS[id].field.half);
  });
  it.each(STEPS)('%s의 %d단계: 적이 묻히지 않고 서로 떨어져 선다', (id, _, s) => {
    const { solids } = COOPS[id].field;
    s.foes.forEach((a, i) => {
      expect(buried(solids, a.x, groundUnder(a.x, a.z, 1.3, solids), a.z), `${a.x},${a.z}`).toBe(false);
      s.foes.slice(i + 1).forEach((b) => expect(gapOf(a, b)).toBeGreaterThan(2));
    });
  });
  it.each(STEPS)('%s의 %d단계: 싸우는 병사는 모두 열한 명을 넘지 않는다', (id, _, s) => expect(s.foes.length + COOPS[id].allies.length).toBeLessThanOrEqual(11));
  it('지휘관은 해안의 마지막과 도심의 마지막에 있다', () => expect(STEPS.filter(([, , s]) => s.foes.some((f) => f.no === 9)).map(([id, i]) => `${id}${i}`)).toEqual(['coast2', 'town2']));
  it('적 전차는 기갑 방어선에만 있고 둘, 하나의 차례로 떠난다', () => {
    expect(CO3.map((id) => COOPS[id].tanks.filter((t) => t.team).length)).toEqual([0, 0, 3]);
    expect(COOPS.armor.stages.map((s) => s.hulls)).toEqual([[], [1, 2], [3]]);
  });
  it.each(CO3)('%s: 우리 전차는 한 대고 차례는 t0다', (id) => expect(COOPS[id].tanks.map((t) => t.team).indexOf(0)).toBe(0));
  it.each(CO3)('%s: 수류탄이 전차에 주는 피해는 전술 모드의 값과 같다', (id) => expect(COOPS[id].stages.map((s) => s.nade)).toEqual(Array(3).fill(id === 'armor' ? 120 : 100)));
  it.each(STEPS)('%s의 %d단계: 전차가 길의 끝까지 갈 수 있다', (_, __, s) => {
    s.tanks.forEach((spawn, i) => {
      const t = makeTank(spawn, i, 0);
      expect(fits(s, t, t, [])).toBe(true);
      for (let n = 0; n < 900 && t.leg < spawn.lane!.length; n++) {
        const to = spawn.lane![t.leg]!;
        if (gapOf(to, t) < 1.5) {
          t.leg++;
          continue;
        }
        const off = wrapAngle(yawTo(to.x - t.x, to.z - t.z) - t.yaw);
        Object.assign(t, { r: clamp(-off * 2, -1, 1), f: Math.abs(off) < 0.35 ? TANK.crewPace * 2 : 0 });
        drive(s, t, [t], 0.1);
      }
      expect(t.leg, `t${i} ${t.x.toFixed(1)},${t.z.toFixed(1)}`).toBe(spawn.lane!.length);
    });
  });
  it('지휘 전차와 적 전차는 시작 자리에서 바로 쏠 수 없다', () => {
    const { spawns, tanks, field } = COOPS.armor;
    for (const t of tanks.slice(1)) for (const s of spawns) expect(gapOf(s, t) > BOT.range || blocked({ x: t.x, y: TANK.eye, z: t.z }, chestOf(s), field.solids), `${t.z} ${s.z}`).toBe(true);
  });
});

describe('방에서 쓰는 표', () => {
  it.each(CO3)('%s: 방의 전장과 임무 표가 그 작전의 것이다', (id) => {
    const { room } = sortie(id);
    expect(fieldOf(room)).toBe(COOPS[id].field);
    for (const stage of [0, 1, 2]) expect(planOf({ ...room, stage })).toBe(COOPS[id].stages[stage]);
  });
  it.each(CO3.flatMap((id) => [1, 2, 3, 4].map((n) => [id, n] as [CoopId, number])))('%s: %d명이 저마다의 시작 자리에 선다', (id, n) => {
    const { p } = sortie(id, n);
    expect(p.map((q) => [q.team, q.slot, q.x, q.z, q.yaw])).toEqual(p.map((_, i) => [0, i, COOPS[id].spawns[i]!.x, COOPS[id].spawns[i]!.z, COOPS[id].yaw]));
  });
  it.each(CO3)('%s: 혼자여도 판은 돈다', (id) => {
    const s = gather(id, 1);
    expect(startRound(s.room, T0).length).toBeGreaterThan(0);
    expect(s.room.phase).toBe('playing');
    expect(() => tickRound(s.room, T0 + 100)).not.toThrow();
    expect(buildSnap(s.room, T0 + 100).obj).toMatchObject({ stage: 0, name: COOPS[id].stages[0].name });
  });
  it.each(CO3)('%s: 제한 시간은 480초다', (id) => {
    const { room } = sortie(id);
    expect([room.roundSec, room.roundEnd - T0]).toEqual([480, 480_000]);
  });
  it('맵을 고르지 않은 방이면 맵 칸을 참호 마당으로 채운다', () => {
    expect(gather('town').room.map).toBe('yard');
    const s = seat(2, 'cross');
    s.say(0, { t: 'coop', coop: 'town' }, T0);
    expect(s.room.map).toBe('cross');
  });
});

describe('셈', () => {
  const at = (id: CoopId, i: 0 | 1 | 2, prog: number): string => countOf(COOPS[id].stages[i], prog);
  it.each([['coast', 0, 42, '점유 42%'], ['coast', 1, 50, '증원 3/6'], ['coast', 1, 16, '증원 1/6'], ['coast', 1, 83, '증원 5/6'], ['town', 1, 12, '증원 1/8'], ['town', 1, 87, '증원 7/8'], ['coast', 2, 0, '지휘관 체력 100%'], ['armor', 1, 0, '전차 0/2'], ['armor', 1, 50, '전차 1/2'], ['armor', 2, 27, '지휘 전차 체력 73%']] as const)('%s의 %d단계가 %d%%면 「%s」', (id, i, prog, text) => expect(at(id, i, prog)).toBe(text));
  it.each([6, 8])('%d명의 웨이브는 어느 때나 수가 맞게 적힌다', (n) => {
    const s = COOPS[n === 6 ? 'coast' : 'town'].stages[1];
    for (let k = 0; k <= n; k++) expect(countOf(s, Math.floor((k / n) * 100))).toBe(`증원 ${k}/${n}`);
  });
  it('기여는 킬 1점, 전차 3점, 부활 2점이다', () => expect([meritOf({ kills: 4 }), meritOf({ kills: 1, wrecks: 2, revives: 3 })]).toEqual([4, 13]));
  it.each([
    ['기여가 큰 쪽', [{ kills: 5 }, { kills: 1, wrecks: 2 }], 1],
    ['같으면 킬이 많은 쪽', [{ kills: 1, revives: 1 }, { kills: 3 }], 1],
    ['그래도 같으면 먼저 온 쪽', [{ kills: 2 }, { kills: 2 }], 0],
    ['부활도 셈에 든다', [{ kills: 3 }, { kills: 0, revives: 2 }], 1],
  ] as [string, { kills: number; wrecks?: number; revives?: number }[], number][])('MVP는 %s이다', (_, list, i) => expect(mvpOf(list)).toBe(list[i]));
  it('아무도 없으면 MVP도 없다', () => expect(mvpOf([])).toBe(null));
  it('거리는 높이까지 셈한다', () => expect(reach({ x: 0, y: 0, z: 0 }, { x: 2, y: 2, z: 1 })).toBe(3));
  it('옛 규칙의 수는 그대로다', () => expect([RULES.target, RULES.roundSec, RULES.respawnMs, MAX_PLAYERS]).toEqual([15, 180, 3000, 4]));
});
