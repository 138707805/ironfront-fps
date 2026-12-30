import { describe, expect, it } from 'vitest';
import { PHASES } from '../src/core/modern';
import { CUES, PHASE_CUE, Radio, readSec, VOICES, type CueId } from '../src/core/modernradio';

const IDS = Object.keys(CUES) as CueId[];
/** sec초 동안 돌려 나온 줄을 모은다 */
const talk = (r: Radio, sec: number): string[] => {
  const out: string[] = [];
  for (let t = 0; t < sec; t += 0.05) {
    const s = r.step(0.05);
    if (s) out.push(`${VOICES[s.by]}: ${s.text}`);
  }
  return out;
};

describe('무전 대본', () => {
  const lines = IDS.flatMap((id) => CUES[id].sets.flatMap((set) => set.map(([by, text]) => ({ id, by, text }))));
  it('화자는 매-1·하늘눈·철벽 지휘 셋이고 모두 말한다', () => {
    expect(Object.values(VOICES)).toEqual(['매-1', '하늘눈', '철벽 지휘']);
    expect(new Set(lines.map((l) => l.by))).toEqual(new Set(['me', 'eye', 'deck']));
  });
  it('대사는 한 숨에 읽힐 만큼 짧다', () => {
    for (const l of lines) {
      expect(l.text.length, l.text).toBeLessThanOrEqual(32);
      expect(readSec(l.text)).toBeLessThan(3.6);
    }
  });
  it('요청한 때마다 부를 말이 있다', () => {
    for (const id of ['burner', 'away', 'cloud', 'clear', 'contact', 'locked', 'fire', 'sam', 'missile', 'ace', 'kill', 'acekill', 'sunk', 'lowfuel', 'back', 'trap'] as const) expect(IDS).toContain(id);
    expect(lines.some((l) => l.text.includes('레이다 접촉'))).toBe(true);
    expect(lines.some((l) => l.text === '방공미사일 접근! 플레어!')).toBe(true);
    expect(lines.some((l) => l.text === '사출!')).toBe(true);
  });
  it('단계에 물린 무전은 모두 대본에 있다', () => {
    for (const p of PHASES) if (PHASE_CUE[p]) expect(IDS).toContain(PHASE_CUE[p]);
    expect(Object.keys(PHASE_CUE).length).toBeGreaterThanOrEqual(6);
  });
  it('자주 나오는 말은 돌려 쓸 대사가 둘 이상이다', () => {
    for (const id of ['locked', 'fire', 'kill', 'sam', 'missile', 'hurt'] as const) expect(CUES[id].sets.length, id).toBeGreaterThan(1);
  });
});

describe('무전망', () => {
  it('한 묶음은 차례로, 한 번에 한 사람씩 말한다', () => {
    const r = new Radio();
    r.say('scramble');
    expect(r.step(0.05)!.by).toBe('deck');
    expect(r.step(0.05)).toBeNull();
    expect(r.state.speaker).toBe('철벽 지휘');
    expect(talk(r, 5)).toEqual(['매-1: 매-1, 갑판 정렬.']);
  });
  it('방향과 수를 채워 말한다', () => {
    const r = new Radio();
    r.say('contact', { clock: 12, n: 4 });
    expect(r.step(0.05)!.text).toBe('레이다 접촉, 12시 방향, 4기.');
  });
  it('채우지 않은 칸이 남지 않는다', () => {
    for (const id of IDS) {
      const r = new Radio();
      r.say(id);
      expect(talk(r, 12).join(), id).not.toMatch(/[{}]|undefined/);
    }
  });
  it('급한 말은 덜 급한 말을 끊고 들어온다', () => {
    const r = new Radio();
    r.say('climb');
    r.step(0.05);
    r.say('sam');
    expect(r.step(0.05)!.text).toBe('방공미사일 접근! 플레어!');
    expect(talk(r, 6)).toEqual([]);
  });
  it('덜 급한 말은 끼어들지 못하고 기다린다', () => {
    const r = new Radio();
    r.say('wake');
    r.step(0.05);
    r.say('locked');
    expect(r.step(0.05)).toBeNull();
    expect(talk(r, 6).at(-1)).toBe('매-1: 락온 완료.');
  });
  it('때를 놓친 말은 버린다', () => {
    const r = new Radio();
    r.say('back');
    r.step(0.05);
    r.say('evaded');
    const all = talk(r, 20);
    expect(all).toHaveLength(2);
    expect(all.join()).not.toContain('피했다');
  });
  it('같은 말을 연달아 하지 않고 대사를 돌려 쓴다', () => {
    const r = new Radio();
    expect(r.say('fire')).toBe(true);
    expect(r.say('fire')).toBe(false);
    const a = talk(r, 3);
    expect(r.say('fire')).toBe(true);
    expect(talk(r, 3)).not.toEqual(a);
  });
  it('이력에는 화자·대사·때가 남고 끝없이 늘지 않는다', () => {
    const r = new Radio();
    for (let i = 0; i < 30; i++) {
      r.say('fire');
      talk(r, 3);
    }
    const { log } = r.state;
    expect(log).toHaveLength(14);
    for (const l of log) expect(l).toEqual({ speaker: '매-1', line: expect.any(String), sec: expect.any(Number) });
    expect(log.at(-1)!.sec).toBeGreaterThan(log[0]!.sec);
  });
  it('조용할 때는 화자와 대사가 비어 있다', () => {
    const r = new Radio();
    expect(r.state).toEqual({ speaker: '', line: '', log: [] });
    r.say('evaded');
    talk(r, 4);
    expect(r.state.speaker).toBe('');
  });
});
