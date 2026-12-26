import { describe, expect, it } from 'vitest';
import { MODES, readMode } from '../src/core/mode';

describe('모드 선택', () => {
  it('저장된 것이 없으면 시가전이 기본이다', () => {
    expect(readMode(null)).toBe('city');
    expect(readMode(undefined)).toBe('city');
    expect(MODES[0].id).toBe('city');
  });
  it('저장된 모드를 그대로 되살린다', () => {
    for (const { id } of MODES) expect(readMode(JSON.parse(JSON.stringify(id)))).toBe(id);
  });
  it('망가진 저장값은 시가전으로 읽는다', () => {
    for (const bad of ['', 'LANDING', 'beach', 0, {}, 'constructor', '__proto__']) expect(readMode(bad)).toBe('city');
  });
  it('카드 두 장: 해안 상륙작전에만 OPERATION DAWN 배지가 있다', () => {
    expect(MODES.map((m) => [m.name, m.badge])).toEqual([['솔바크 시가전', ''], ['해안 상륙작전', 'OPERATION DAWN']]);
  });
});
