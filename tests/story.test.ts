import { describe, expect, it } from 'vitest';
import { Briefing, BRIEFING_SEC } from '../src/core/briefing';
import { POINT_DEFS } from '../src/core/layout';
import { ALLY_BOTS, ENEMY_BOTS, idleInput, Sim } from '../src/core/sim';
import { damageAt, WEAPON_ORDER, WEAPONS } from '../src/core/weapons';
import {
  ARMORY, BRIEFING, CODEX_TABS, ENDINGS, FACTIONS, NOVA, OVERVIEW, PLACES, RADIO, SQUADS, TAGLINE, teamOf, weaponSpec,
} from '../src/story';
import { layout, nav } from './helpers';

const strings = (v: unknown): string[] => (typeof v === 'string' ? [v] : v && typeof v === 'object' ? Object.values(v).flatMap(strings) : []);
const cast = [NOVA, ...SQUADS.ally, ...SQUADS.enemy];

describe('세계관 데이터', () => {
  it('분대원 명단이 실제 전장의 이름·팀·총과 같다', () => {
    const s = new Sim(layout, nav, 1);
    const bots = (t: string): string[] => s.soldiers.filter((b) => b.brain && b.team === t).map((b) => `${b.name} ${b.loadout.def.id}`);
    for (const t of ['ally', 'enemy'] as const) expect(bots(t)).toEqual(SQUADS[t].map((m) => `${m.callsign} ${m.gun}`));
    expect([ALLY_BOTS, ENEMY_BOTS]).toEqual([6, 8]);
  });
  it('콜사인은 겹치지 않고 모두 역할과 소개가 있다', () => {
    expect(new Set(cast.map((m) => m.callsign)).size).toBe(cast.length);
    for (const m of cast) expect(m.role.length * m.bio.length).toBeGreaterThan(0);
    expect(SQUADS.ally.map((m) => m.callsign)).toEqual(expect.arrayContaining(['여우', '매', '늑대']));
    expect(SQUADS.enemy.filter((m) => m.elite).map((m) => m.callsign)).toEqual(['코브라', '살모사']);
    expect(NOVA.gun).toBeUndefined();
  });
  it('거점 설명이 맵의 A·B·C와 이름까지 같다', () => {
    expect(PLACES.map(({ id, name }) => [id, name])).toEqual(POINT_DEFS.map(({ id, name }) => [id, name]));
    expect(PLACES.map((p) => p.name)).toEqual(['컨테이너 야적장', '시계탑 광장', '철교']);
  });
  it('외부 주소가 없고, 영문 표기는 가상의 고유명사뿐이다', () => {
    const all = strings([TAGLINE, OVERVIEW, PLACES, FACTIONS.map((f) => [f.name, f.en, f.about]), cast.map((m) => [m.callsign, m.role, m.bio]), ARMORY, BRIEFING, RADIO, ENDINGS]);
    expect(all.length).toBeGreaterThan(100);
    const known = new Set(['SOLVAK', 'BLUEGUARD', 'IRONCROWN', 'A', 'B', 'C', 'm', 'p']);
    for (const s of all) for (const word of s.match(/[A-Za-z]+/g) ?? []) expect(known, s).toContain(word);
  });
  it('엔딩은 승리와 패배가 서로 다른 헤드라인과 에필로그를 갖는다', () => {
    expect(ENDINGS.win.headline).toMatch(/시계탑.*복구.*철교.*확보/);
    expect(ENDINGS.lose.headline).toMatch(/차단파.*철수/);
    expect(new Set(strings(ENDINGS)).size).toBe(4);
  });
});

describe('작전 기록(코덱스)', () => {
  it('세 갈래로 나뉘고 두 진영과 무기 4종을 빠짐없이 담는다', () => {
    expect(CODEX_TABS.map((t) => t.id)).toEqual(['ops', 'factions', 'weapons']);
    expect(FACTIONS.map((f) => [f.team, f.name])).toEqual([['ally', '블루가드'], ['enemy', '아이언크라운']]);
    expect(Object.keys(ARMORY).sort()).toEqual([...WEAPON_ORDER].sort());
  });
  it('무기 제원은 실제 수치에서 나온다', () => {
    expect(weaponSpec('rifle')).toBe('자동 · 분당 690발 · 30/120발 · 피해 27 · 재장전 2.1초');
    expect(weaponSpec('shotgun')).toBe('펌프 · 분당 82발 · 7/35발 · 피해 17×9 · 재장전 2.7초');
    for (const id of WEAPON_ORDER) expect(weaponSpec(id)).toContain(`${WEAPONS[id].mag}/${WEAPONS[id].reserve}발`);
  });
  it('무기 설명의 주장이 실제 수치와 맞는다', () => {
    const { smg, dmr, shotgun } = WEAPONS;
    const others = WEAPON_ORDER.filter((id) => id !== 'smg').map((id) => WEAPONS[id]);
    // "가장 빨리 쏘고 가장 빨리 재장전", "12% 빨리 움직이지만"
    expect(others.every((w) => w.rpm < smg.rpm && w.reload > smg.reload && w.pace < smg.pace)).toBe(true);
    expect(ARMORY.smg.about).toContain('12%');
    // "머리를 맞히면 한 발로": 가장 먼 거리에서도 성립한다
    expect(damageAt(dmr, 220, 'head')).toBeGreaterThanOrEqual(100);
    expect(WEAPON_ORDER.every((id) => WEAPONS[id].damage <= dmr.damage)).toBe(true);
    expect(ARMORY.shotgun.about).toContain(`${shotgun.falloffStart}m`);
  });
});

describe('무전 대사', () => {
  const rows = Object.entries(RADIO).flatMap(([kind, lines]) => lines.map(([by, line]) => ({ kind, by, line })));
  const located = ['captured', 'enemyCaptured', 'lost', 'contest'];

  it('말하는 사람은 모두 명단에 있고, 모든 상황에 노바의 대사가 있다', () => {
    for (const r of rows) expect(cast.some((m) => m.callsign === r.by), r.line).toBe(true);
    for (const [kind, lines] of Object.entries(RADIO)) expect(lines.some(([by]) => by === '노바'), kind).toBe(true);
    expect([teamOf('노바'), teamOf('여우'), teamOf('코브라')]).toEqual(['ally', 'ally', 'enemy']);
    expect(new Set(rows.map((r) => r.line)).size).toBe(rows.length);
  });
  it('좁은 화면 두 줄에 들어가고, 거점 이름 뒤에 조사가 붙지 않는다', () => {
    for (const r of rows) {
      expect(r.line.replace('{p}', '시계탑').length, r.line).toBeLessThanOrEqual(26);
      expect(r.line.includes('{p}'), r.line).toBe(located.includes(r.kind));
      expect(r.line, r.line).not.toMatch(/\{p\}[^ ]/);
    }
  });
});

describe('작전 브리핑', () => {
  it('3컷, 컷당 2.5~3.5초, 모두 8~10초', () => {
    expect(BRIEFING).toHaveLength(3);
    for (const c of BRIEFING) {
      expect(c.sec).toBeGreaterThanOrEqual(2.5);
      expect(c.sec).toBeLessThanOrEqual(3.5);
    }
    expect(BRIEFING_SEC).toBeGreaterThanOrEqual(8);
    expect(BRIEFING_SEC).toBeLessThanOrEqual(10);
  });
  it('시간에 따라 컷이 넘어가고 자막이 타자되다가 끝난다', () => {
    const b = new Briefing();
    expect(b.state).toBe('idle');
    b.step(5);
    expect(b.time).toBe(0);
    b.start();
    const cuts = new Set<number>();
    let typed = '';
    while (b.state === 'playing') {
      const { cut } = b.at();
      if (cuts.has(cut)) expect(b.typed().startsWith(typed)).toBe(true);
      cuts.add(cut);
      typed = b.typed();
      expect(BRIEFING[cut]!.text.startsWith(typed)).toBe(true);
      b.step(1 / 30);
    }
    expect([...cuts]).toEqual([0, 1, 2]);
    expect(b).toMatchObject({ state: 'done', time: BRIEFING_SEC });
    expect(b.typed()).toBe(BRIEFING[2]!.text);
    b.step(1);
    expect(b.time).toBe(BRIEFING_SEC);
  });
  it('컷이 끝나기 전에 자막을 다 읽을 여유가 있다', () => {
    const b = new Briefing();
    b.start();
    b.step(BRIEFING[0]!.sec * 0.6);
    expect(b.at().cut).toBe(0);
    expect(b.typed()).toBe(BRIEFING[0]!.text);
  });
  it('재생 중에만 건너뛸 수 있고, 다시 보면 처음부터다', () => {
    const b = new Briefing();
    b.skip();
    expect(b.state).toBe('idle');
    b.start();
    b.step(4);
    b.skip();
    expect(b.state).toBe('skipped');
    b.step(4);
    expect(b.time).toBe(4);
    b.start();
    expect(b).toMatchObject({ state: 'playing', time: 0 });
    b.step(99);
    b.skip();
    expect(b.state).toBe('done');
  });
  it('카메라가 건물이나 땅을 뚫지 않고, 두 번째 컷은 A에서 C로 간다', () => {
    // 맵 둘레의 보이지 않는 높은 벽은 빼고 본다
    const solids = layout.solids.filter((s) => s.y1 < 40);
    const b = new Briefing();
    b.start();
    while (b.state === 'playing') {
      const { x, y, z } = b.view();
      expect(y).toBeGreaterThan(1.5);
      expect(solids.some((s) => x > s.x0 && x < s.x1 && y > s.y0 && y < s.y1 && z > s.z0 && z < s.z1)).toBe(false);
      b.step(0.1);
    }
    const near = (v: { lx: number; lz: number }): string => PLACES[POINT_DEFS.map((p, i) => [Math.hypot(p.x - v.lx, p.z - v.lz), i] as const).sort((p, q) => p[0] - q[0])[0]![1]]!.id;
    expect([near(BRIEFING[1]!.from), near(BRIEFING[1]!.to)]).toEqual(['A', 'C']);
  });
  it('브리핑 배경에서는 봇도 티켓도 거점도 움직이지 않는다', () => {
    const s = new Sim(layout, nav, 3, true);
    s.frozen = true;
    const where = s.soldiers.map(({ x, z }) => [x, z]);
    for (let i = 0; i < BRIEFING_SEC * 30; i++) s.step(1 / 30, idleInput());
    expect(s.soldiers.map(({ x, z }) => [x, z])).toEqual(where);
    expect(s.tickets).toEqual({ ally: 200, enemy: 200 });
    expect(s.points.every((p) => p.owner === 'neutral' && p.value === 0)).toBe(true);
    expect(s.events).toHaveLength(0);
  });
});
