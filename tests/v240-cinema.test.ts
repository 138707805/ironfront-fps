import { describe, expect, it } from 'vitest';
import { AT, CUES, DRAFT, EXIT, HATCH, IMPACT, LANDFALL, Landfall, PIVOT, SCENES, SEAT, SLOWMO, TOP, type CueId } from '../src/core/landfall';
import { CRAFT, CRAFTS, LANDING_SEC } from '../src/core/landing';
import { LANDING_ACT } from '../src/core/landingact';
import { PACE, TOUCH } from '../src/core/landingwave';
import { LANDFALL_RADIO, NOVA, SQUADS } from '../src/story';

const FPS = 60;
/** 처음부터 끝까지 돌리며 프레임마다 본다 */
const play = (see: (l: Landfall, i: number) => void = () => {}, fps = FPS): { l: Landfall; cues: CueId[]; sec: number } => {
  const l = new Landfall();
  l.start();
  const cues: CueId[] = [];
  let i = 0;
  while (l.active && i < 60 * fps) {
    see(l, i++);
    cues.push(...l.step(1 / fps).map((c) => c.id));
  }
  return { l, cues, sec: i / fps };
};
const at = (t: number): Landfall => {
  const l = new Landfall();
  l.start();
  l.seek(t);
  return l;
};

describe('접안 시네마틱의 차례', () => {
  it('정적 → 포탄 → 무전 → 접안 → 램프 유압 → 슬로모션 → 쉘쇼크로 이어진다', () => expect(SCENES).toEqual(['calm', 'shells', 'radio', 'beach', 'ramp', 'slow', 'shock']));
  it('한 프레임씩 돌려도 그 차례대로, 한 번씩만 지나간다', () => {
    const seen: string[] = [];
    play((l) => seen.at(-1) !== l.phase && seen.push(l.phase));
    expect(seen).toEqual([...SCENES]);
  });
  it('전체 길이는 15초에서 25초 사이다', () => {
    expect(AT.end).toBeGreaterThan(15);
    expect(AT.end).toBeLessThan(25);
    expect(play().sec).toBeCloseTo(AT.end, 1);
  });
  it('슬로모션은 0.5~0.6초다', () => {
    expect(LANDFALL.slow).toBeGreaterThanOrEqual(0.5);
    expect(LANDFALL.slow).toBeLessThanOrEqual(0.6);
  });
  it('쉘쇼크는 1.2~2.2초다', () => {
    expect(LANDFALL.shock).toBeGreaterThanOrEqual(1.2);
    expect(LANDFALL.shock).toBeLessThanOrEqual(2.2);
  });
  it.each(SCENES)('%s 장면은 앞 장면이 끝나는 때에 시작한다', (s) => {
    const i = SCENES.indexOf(s);
    expect(AT[s]).toBeCloseTo(SCENES.slice(0, i).reduce((n, q) => n + LANDFALL[q], 0), 9);
    expect(at(AT[s] + 1e-6).phase).toBe(s);
  });
  it('프레임이 느려도(초당 6장) 끝까지 가고 일을 빠뜨리지 않는다', () => expect(play(undefined, 6).cues).toEqual(play().cues));
  it('한 번에 크게 건너뛴 걸음도 일을 차례대로 모두 내놓는다', () => {
    const l = new Landfall();
    l.start();
    expect(l.step(99).map((c) => c.id)).toEqual([...CUES].sort((a, b) => a.at - b.at).map((c) => c.id));
    expect(l.phase).toBe('done');
  });
});

describe('시네마틱의 일들', () => {
  const { cues } = play();
  it.each(['hatch', 'near', 'shut', 'impact', 'pivot', 'park', 'hydraulic', 'open', 'blast', 'shock', 'go'] as CueId[])('%s는 한 번만 일어난다', (id) => expect(cues.filter((c) => c === id)).toHaveLength(1));
  it('먼 포탄은 여러 발이고 바다에 떨어진다', () => {
    const shells = CUES.filter((c) => c.id === 'flak');
    expect(shells.length).toBeGreaterThanOrEqual(5);
    for (const { x, at: t } of shells) {
      expect(x!).toBeLessThan(-50);
      expect(t).toBeGreaterThanOrEqual(AT.shells);
      expect(t).toBeLessThan(AT.radio);
    }
  });
  it('첫 장면에는 해치 말고 아무 일도 없다: 정적', () => expect(CUES.filter((c) => c.at < AT.shells).map((c) => c.id)).toEqual(['hatch']));
  it('무전 장면에서는 숨소리만 난다', () => expect(CUES.filter((c) => c.at >= AT.radio && c.at < AT.beach).map((c) => c.id)).toEqual(['breath', 'breath']));
  it('유압은 램프 장면에서 시작해 슬로모션이 시작되는 순간 다 열린다', () => {
    const t = (id: CueId): number => CUES.find((c) => c.id === id)!.at;
    expect(t('hydraulic')).toBeGreaterThan(AT.ramp);
    expect(t('open')).toBe(AT.slow);
    expect(t('blast')).toBeGreaterThan(AT.slow);
    expect(t('blast')).toBeLessThan(AT.shock);
    expect(t('go')).toBe(AT.end);
  });
  it('어떤 일도 누르거나 맞히라고 하지 않는다', () => expect(new Set(cues)).toEqual(new Set(['hatch', 'flak', 'near', 'shut', 'breath', 'impact', 'pivot', 'park', 'hydraulic', 'open', 'blast', 'shock', 'go'])));
});

describe('연출 시계와 세상의 빠르기', () => {
  it('슬로모션 밖에서는 세상이 제 빠르기로 흐른다', () => play((l) => l.phase !== 'slow' && expect(l.tempo).toBe(1)));
  it('슬로모션 동안 세상은 느려지지만 멈추지 않는다', () => {
    let low = 1;
    play((l) => {
      expect(l.tempo).toBeGreaterThan(0.1);
      low = Math.min(low, l.tempo);
    });
    expect(low).toBeCloseTo(SLOWMO, 2);
  });
  it('느려진 정도와 상관없이 연출 시계는 실제 시간을 따른다', () => {
    const l = at(AT.slow + 0.1);
    const t = l.t;
    l.step(0.1);
    expect(l.t - t).toBeCloseTo(0.1, 9);
  });
  it('끝나거나 시작 전이면 빠르기는 1이다', () => {
    expect(new Landfall().tempo).toBe(1);
    expect(play().l.tempo).toBe(1);
  });
  it('0이나 음수, NaN 걸음은 아무것도 바꾸지 않는다', () => {
    const l = at(3);
    for (const dt of [0, -1, NaN]) expect(l.step(dt)).toEqual([]);
    expect(l.t).toBe(3);
  });
});

describe('시작·건너뛰기·초기화', () => {
  it('부르기 전에는 쉬고 있다', () => {
    const l = new Landfall();
    expect([l.active, l.phase, l.wave, l.sealed, l.inside]).toEqual([false, 'idle', null, false, false]);
    expect(l.step(1)).toEqual([]);
    expect(l.skip()).toBe(false);
    expect(l.seek(3)).toBe(false);
  });
  it('건너뛰면 바로 끝나고 두 번은 되지 않는다', () => {
    const l = at(5);
    expect(l.skip()).toBe(true);
    expect([l.active, l.phase, l.skip()]).toEqual([false, 'skipped', false]);
    expect(l.elapsed).toBe(LANDING_SEC);
  });
  it.each([0, 5, 14, 19.9, 21])('%d초에 그만두고 다시 시작하면 처음부터다', (t) => {
    const l = at(t);
    l.reset();
    expect([l.phase, l.t, l.active]).toEqual(['idle', 0, false]);
    l.start();
    expect([l.phase, l.t, l.ramp]).toEqual(['calm', 0, 0]);
    expect(l.step(HATCH.up + 0.01).map((c) => c.id)).toEqual(['hatch']);
  });
  it('다 본 뒤에 다시 시작해도 같은 장면이다', () => {
    const { l, cues } = play();
    l.start();
    const again: CueId[] = [];
    while (l.active) again.push(...l.step(1 / FPS).map((c) => c.id));
    expect(again).toEqual(cues);
  });
  it('옮겨 가기는 범위를 벗어나지 않고, 엉뚱한 값은 받지 않는다', () => {
    const l = at(0);
    expect(l.seek(-9)).toBe(true);
    expect(l.t).toBe(0);
    l.seek(999);
    expect(l.t).toBeLessThan(AT.end);
    expect(l.active).toBe(true);
    expect(l.seek(NaN)).toBe(false);
  });
});

describe('바다에서 모래까지', () => {
  it('궤도가 닿는 순간까지 남은 거리는 줄기만 한다', () => {
    let last = Infinity;
    play((l) => {
      expect(l.off()).toBeLessThanOrEqual(last + 1e-9);
      last = l.off();
    });
    expect(last).toBe(0);
  });
  it('물결의 다른 배들과 같은 빠르기로 물을 가른다', () => {
    const [a, b] = [at(4).off(), at(5).off()];
    const [p, q] = [at(4).wave!, at(5).wave!];
    expect((a - b) / (q - p)).toBeCloseTo(PACE, 6);
  });
  it('닿는 때의 물결 시계가 옛 대본의 접안 시각과 맞는다', () => expect(at(IMPACT).wave).toBeCloseTo(TOUCH, 6));
  it('끝나는 때의 물결 시계는 옛 대본의 끝과 맞아, 이어지는 매치에서 배가 튀지 않는다', () => {
    const l = at(0);
    l.t = AT.end;
    l.phase = 'shock';
    expect(l.wave).toBeCloseTo(LANDING_ACT.sec, 6);
  });
  it('물결 시계는 뒤로 가지 않는다', () => {
    let last = -Infinity;
    play((l) => {
      expect(l.wave!).toBeGreaterThanOrEqual(last);
      last = l.wave!;
    });
  });
  it('물 위에서는 잠겨 있고 흔들리며, 다 오르면 제자리에 반듯이 선다', () => {
    const sea = Array.from({ length: 60 }, (_, i) => at(3).pose(0, i / 5));
    const range = (k: 'y' | 'pitch' | 'roll'): number => Math.max(...sea.map((p) => p[k])) - Math.min(...sea.map((p) => p[k]));
    expect(sea.every((p) => p.y < 0 && p.y > -DRAFT * 2 && p.afloat === 1)).toBe(true);
    for (const k of ['y', 'pitch', 'roll'] as const) expect(range(k), k).toBeGreaterThan(0.05);
    const l = at(AT.end);
    const p = l.pose(0, 7);
    expect([p.x, p.z, p.yaw]).toEqual([CRAFTS[0].x, CRAFTS[0].z, Math.PI].map((n) => expect.closeTo(n, 3)));
    expect(Math.abs(p.pitch) + Math.abs(p.roll) + Math.abs(p.y)).toBeLessThan(0.02);
  });
  it('물 위에서는 뱃머리가 해변을 보고, 멈춘 뒤에도 돌지 않는다: 후방 램프는 바다 쪽으로 열린다', () => {
    expect(at(3).pose(0, 0).yaw).toBeCloseTo(Math.PI, 1);
    expect(at(PIVOT[0]).pose(0, 0).yaw).toBeCloseTo(Math.PI, 1);
    expect(at(PIVOT[1] + 0.01).pose(0, 0).yaw).toBeCloseTo(Math.PI, 2);
    expect(at(AT.shock).pose(0, 0).yaw).toBeCloseTo(Math.PI, 2);
  });
  it('모래에 닿으면 앞뒤로 크게 흔들린다', () => {
    const swing = Array.from({ length: 30 }, (_, i) => Math.abs(at(IMPACT + i / 30).pose(0, 3).pitch));
    expect(Math.max(...swing)).toBeGreaterThan(0.05);
  });
  it('옆의 두 대는 먼저 닿아 있다', () => {
    const l = at(IMPACT - 1);
    expect(l.off(1)).toBeLessThan(l.off(0));
    expect(at(IMPACT).off(1)).toBe(0);
  });
  it('움직임을 줄이면 흔들림이 1/3 아래로 준다', () => {
    const span = (still: boolean): number => {
      const y = Array.from({ length: 80 }, (_, i) => at(3).pose(0, i / 5, undefined, still).roll);
      return Math.max(...y) - Math.min(...y);
    };
    expect(span(true)).toBeLessThan(span(false) / 3);
  });
});

describe('램프와 눈', () => {
  it('램프는 유압이 울린 뒤에야 움직이고, 뒤로 가지 않으며, 다 열린다', () => {
    let last = 0;
    play((l) => {
      if (l.t < AT.ramp) expect(l.ramp).toBe(0);
      expect(l.ramp).toBeGreaterThanOrEqual(last - 1e-9);
      last = l.ramp;
    });
    expect(last).toBeCloseTo(1, 6);
    expect(at(AT.shock).ramp).toBeCloseTo(1, 6);
  });
  it('빗장이 풀리며 조금 벌어진 틈으로 먼저 빛이 샌다', () => {
    const r = at(AT.ramp + 0.45).ramp;
    expect(r).toBeGreaterThan(0.02);
    expect(r).toBeLessThan(0.1);
  });
  it('해치 밖을 보는 동안이 아니면 차 안이다', () => {
    expect([at(0.5).inside, at(4).inside, at(HATCH.shut + 0.1).inside]).toEqual([true, false, true]);
    expect([at(0.5).sealed, at(4).sealed, at(12).sealed, at(AT.ramp + 0.5).sealed]).toEqual([true, false, true, false]);
  });
  it('차 안의 눈은 늘 차체 안에 있다', () => {
    for (const [p, y1] of [[SEAT, 2.7], [TOP, 5]] as const) {
      expect(Math.abs(p.z)).toBeLessThan(CRAFT.wid / 2);
      expect(Math.abs(p.x)).toBeLessThan(CRAFT.len / 2);
      expect(p.y).toBeLessThan(y1);
    }
    expect(SEAT.y).toBeGreaterThan(CRAFT.deck);
    expect(TOP.y).toBeGreaterThan(3);
  });
  it('카메라는 어느 프레임에서도 수다', () => play((l, i) => expect(Object.values(l.camera(i / FPS)).every(Number.isFinite)).toBe(true)));
  it('카메라는 해치의 섬광과 어둠 밖에서는 한 프레임에 0.6m 넘게 튀지 않는다', () => {
    let was: { x: number; y: number; z: number; t: number } | null = null;
    play((l, i) => {
      const q = l.camera(i / FPS);
      const cut = [HATCH.up, HATCH.shut].some((c) => was && was.t < c && l.t >= c);
      if (was && !cut) expect(Math.hypot(q.x - was.x, q.y - was.y, q.z - was.z), `${l.t.toFixed(2)}초`).toBeLessThan(0.6);
      was = { ...q, t: l.t };
    });
  });
  it('마지막 화면은 조작이 시작되는 눈과 정확히 겹친다', () => {
    const { l } = play();
    expect(l.camera(9)).toEqual({ x: EXIT.x, y: EXIT.y + 1.6, z: EXIT.z, yaw: Math.PI / 2, pitch: 0, roll: 0, fov: 75 });
    const before = at(AT.end - 0.02).camera(9);
    expect(Math.hypot(before.x - EXIT.x, before.y - EXIT.y - 1.6, before.z - EXIT.z)).toBeLessThan(0.02);
    expect(before.fov).toBeCloseTo(75, 1);
  });
  it('조작은 램프 문턱 안쪽의 갑판에서 시작한다', () => {
    expect(EXIT.y).toBe(CRAFT.deck);
    expect(EXIT.x).toBeLessThan(CRAFTS[0].x + CRAFT.len / 2);
    expect(EXIT.z).toBe(CRAFTS[0].z);
  });
  it('분대가 뛰어나가는 박자는 램프가 열린 뒤 0에서 1로 간다', () => {
    expect(at(AT.slow).rush).toBe(0);
    expect(at(AT.shock).rush).toBeLessThan(0.15);
    expect(play().l.rush).toBe(1);
  });
});

describe('화면에 넘기는 상태', () => {
  it('옛 상태의 열쇠를 그대로 지킨다', () => expect(Object.keys(at(3).state())).toEqual(['active', 'phase', 'elapsed', 'duration', 'ramp', 'craft']));
  it('시작 전·도중·끝의 값', () => {
    expect(new Landfall().state()).toMatchObject({ active: false, phase: 'idle', elapsed: 0, duration: AT.end });
    expect(at(3).state()).toMatchObject({ active: true, phase: 'calm', elapsed: 3 });
    expect(play().l.state()).toMatchObject({ active: false, phase: 'done', elapsed: AT.end, ramp: 1, craft: { x: CRAFTS[0].x, z: CRAFTS[0].z } });
  });
});

describe('차 안의 무전', () => {
  const names = [NOVA, ...SQUADS.ally].map((s) => s.callsign);
  it.each(Object.entries(LANDFALL_RADIO))('%s: 때가 차례대로고 장면 안에 든다', (_, list) => {
    expect(list.length).toBeGreaterThanOrEqual(8);
    list.forEach((r, i) => i && expect(r.at - list[i - 1]!.at).toBeGreaterThan(0.3));
    expect(list[0]!.at).toBeGreaterThan(1);
    expect(list.at(-1)!.at).toBeLessThan(AT.end);
  });
  it.each(Object.entries(LANDFALL_RADIO))('%s: 아는 목소리만 짧게 말하고 로마자를 쓰지 않는다', (_, list) => {
    for (const { line: [who, body] } of list) {
      expect(names, who).toContain(who);
      expect(body.length, body).toBeLessThanOrEqual(26);
      expect(body).not.toMatch(/[A-Za-z]/);
    }
  });
  it('슬로모션과 폭발의 순간에는 아무도 말하지 않는다', () => {
    for (const list of Object.values(LANDFALL_RADIO)) expect(list.filter((r) => r.at >= AT.slow && r.at < AT.shock + 0.5)).toEqual([]);
  });
});
