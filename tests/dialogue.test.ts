import { describe, expect, it } from 'vitest';
import { ACTS, SCENES, WHEN } from '../src/core/campaign';
import { Dialogue, LINE_SEC, lineSec, SCENE_GAP } from '../src/core/dialogue';
import { NOVA, SQUADS, teamOf, type Scene } from '../src/story';

const scene = (id: string, major = false): Scene => ({ ...SCENES[0]!, id, major, lines: [['매', '하나'], ['코브라', '둘'], ['곰', '셋']] });
const LINE = lineSec('하나');

describe('대화 재생', () => {
  it('한 줄에 2.4~3초씩 차례로 뜨고 끝나면 닫힌다', () => {
    const d = new Dialogue();
    expect(d.play(scene('x'), 10)).toBe(true);
    expect(d.state()).toMatchObject({ active: true, scene: 'x', line: 1, by: '매', text: '하나', total: 3 });
    d.update(10 + LINE - 0.01);
    expect(d.state().line).toBe(1);
    d.update(10 + LINE);
    expect(d.state()).toMatchObject({ line: 2, by: '코브라' });
    d.update(10 + LINE * 2);
    expect(d.state().line).toBe(3);
    d.update(10 + LINE * 3 + 0.01);
    expect(d.state()).toMatchObject({ active: false, scene: null, line: 0, by: null, text: null, total: 0, played: ['x'] });
  });
  it('긴 프레임 뒤에도 줄 순서가 밀리지 않는다', () => {
    const d = new Dialogue();
    d.play(scene('x'), 0);
    d.update(LINE * 2 + 0.1);
    expect(d.state().line).toBe(3);
    d.update(500);
    expect(d.scene).toBeNull();
  });
  it('같은 장면은 다시 나오지 않는다', () => {
    const d = new Dialogue();
    d.play(scene('x'), 0);
    d.update(100);
    expect(d.play(scene('x'), 200)).toBe(false);
    expect(d.played).toEqual(['x']);
  });
  it('보통 장면은 하던 말이 끝나고 숨을 고른 뒤에 나온다', () => {
    const d = new Dialogue();
    d.play(scene('x'), 0);
    expect(d.play(scene('y'), 1)).toBe(false);
    d.stop(2);
    expect(d.play(scene('y'), 2 + SCENE_GAP - 0.1)).toBe(false);
    expect(d.play(scene('y'), 2 + SCENE_GAP)).toBe(true);
  });
  it('중요한 장면은 보통 장면을 끊지만 다른 중요한 장면은 끊지 않는다', () => {
    const d = new Dialogue();
    d.play(scene('x'), 0);
    expect(d.play(scene('big', true), 1)).toBe(true);
    expect(d.scene?.id).toBe('big');
    expect(d.play(scene('big2', true), 1.5)).toBe(false);
  });
  it('장면을 건너뛰면 바로 닫히고 끝난 시각이 남는다', () => {
    const d = new Dialogue();
    d.play(scene('x'), 0);
    expect(d.since('x', 1)).toBe(-1);
    d.stop(4);
    expect(d.line).toBeNull();
    expect(d.since('x', 9)).toBe(5);
  });
  it('검증용 force는 들은 장면도 다시 틀지만 기록은 한 번뿐이다', () => {
    const d = new Dialogue();
    d.play(scene('x'), 0);
    d.force(scene('x'), 1);
    expect(d.state()).toMatchObject({ scene: 'x', line: 1, played: ['x'] });
  });
  it('말하는 사람에 따라 표시등의 진영이 바뀐다', () => {
    const d = new Dialogue();
    expect(d.team).toBe('ally');
    d.play(scene('x'), 0);
    d.update(LINE);
    expect(d.team).toBe('enemy');
  });
});

describe('대화 글', () => {
  const names = new Set([NOVA, ...SQUADS.ally, ...SQUADS.enemy].map((m) => m.callsign));
  it('막마다 다섯 장면이 넘고 1막이 가장 촘촘하다', () => {
    const n = ACTS.map((a) => a.scenes.length);
    expect(Math.min(...n)).toBeGreaterThanOrEqual(5);
    expect(Math.max(...n)).toBe(n[0]);
    expect(SCENES.length).toBeGreaterThanOrEqual(15);
  });
  it('장면마다 2~4줄이고, 아는 사람이 말하며, 빈 줄이 없다', () => {
    for (const s of SCENES) {
      expect(s.title.trim(), s.id).toBeTruthy();
      expect(s.lines.length, s.id).toBeGreaterThanOrEqual(2);
      expect(s.lines.length, s.id).toBeLessThanOrEqual(4);
      for (const [by, text] of s.lines) {
        expect(names.has(by), `${s.id} ${by}`).toBe(true);
        expect(text.trim(), s.id).toBeTruthy();
      }
    }
  });
  it('한 줄은 휴대폰 자막 두 줄에 들어갈 만큼 짧다', () => {
    for (const s of SCENES) for (const [, text] of s.lines) expect(text.length, text).toBeLessThanOrEqual(32);
  });
  it('모든 줄의 시간이 2.4~3초 안이다', () => {
    for (const s of SCENES) for (const [, text] of s.lines) {
      expect(lineSec(text)).toBeGreaterThanOrEqual(LINE_SEC[0]);
      expect(lineSec(text)).toBeLessThanOrEqual(LINE_SEC[1]);
    }
  });
  it('id가 겹치지 않고, 모든 장면에 나오는 때가 하나씩 있다', () => {
    const ids = SCENES.map((s) => s.id);
    expect(new Set(ids).size).toBe(ids.length);
    expect(Object.keys(WHEN).sort()).toEqual([...ids].sort());
  });
  it('적 지휘관도 막마다 한 번은 끼어든다', () => {
    for (const a of ACTS) expect(a.scenes.some((s) => s.lines.some(([by]) => teamOf(by) === 'enemy')), a.title).toBe(true);
  });
});
