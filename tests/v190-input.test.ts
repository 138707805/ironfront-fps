import { describe, expect, it, vi } from 'vitest';
import html from '../index.html?raw';
import { Dash, DASH_KEYS, DASH_MS } from '../src/core/dash';
import { GUIDES } from '../src/core/guide';
import { PHYS } from '../src/core/physics';
import game from '../src/game.ts?raw';
import input from '../src/input.ts?raw';
import { BRAKE_KEY } from '../src/input';
import { FULL_KEY, KeyLock, LOCK_KEYS, type LockEnv } from '../src/keylock';
import duel from '../src/missions/dogfight.ts?raw';
import modern from '../src/missions/modern.ts?raw';
import { APP_VERSION } from '../src/version';
import { place, quiet, run } from './helpers';

describe('W·A·S·D 두 번 연타 질주', () => {
  it.each(DASH_KEYS)('%s를 250ms 안에 두 번 누르면 바로 달린다', (k) => {
    const d = new Dash();
    expect(d.press(k, 1000)).toBe(false);
    d.release(k);
    expect(d.press(k, 1000 + DASH_MS)).toBe(true);
    expect(d.on).toBe(true);
  });
  it('250ms를 넘기면 달리지 않는다', () => {
    const d = new Dash();
    d.press('KeyW', 0);
    expect(d.press('KeyW', DASH_MS + 1)).toBe(false);
    expect(d.on).toBe(false);
  });
  it('늦은 두 번째는 다음 연타의 첫 번째가 된다', () => {
    const d = new Dash();
    d.press('KeyW', 0);
    d.press('KeyW', 400);
    expect(d.press('KeyW', 600)).toBe(true);
  });
  it('다른 글쇠가 끼면 연타가 아니다', () => {
    const d = new Dash();
    d.press('KeyW', 0);
    d.press('KeyA', 80);
    expect(d.press('KeyW', 160)).toBe(false);
  });
  it('붙들던 글쇠를 떼면 풀리고, 다른 글쇠를 떼는 것은 상관없다', () => {
    const d = new Dash();
    d.press('KeyW', 0);
    d.press('KeyW', 100);
    d.release('KeyD');
    expect(d.on).toBe(true);
    d.release('KeyW');
    expect(d.on).toBe(false);
  });
  it('세 번 두드려도 셋째가 새 연타로 세어지지 않는다', () => {
    const d = new Dash();
    d.press('KeyD', 0);
    d.press('KeyD', 100);
    d.release('KeyD');
    expect(d.press('KeyD', 200)).toBe(false);
  });
  it('이동 글쇠가 아니면 듣지 않는다', () => {
    const d = new Dash();
    for (const k of ['KeyE', 'Space', 'ShiftLeft', 'ArrowUp']) {
      d.press(k, 0);
      expect(d.press(k, 50), k).toBe(false);
    }
  });
  it('걷으면 붙들던 질주도 누르던 기록도 지운다', () => {
    const d = new Dash();
    d.press('KeyW', 0);
    d.clear();
    expect(d.press('KeyW', 50)).toBe(false);
  });
  it('달리는 빠르기까지 오르고, 옆과 뒤로도 달린다', () => {
    for (const [mx, mz] of [[0, 1], [1, 0], [-1, 0], [0, -1]] as const) {
      const s = quiet();
      place(s.player, -10, -43);
      run(s, 0.8, { mx, mz, sprint: true, dash: true });
      expect(Math.hypot(s.player.vx, s.player.vz), `${mx},${mz}`).toBeGreaterThan(PHYS.walk + 1);
    }
  });
  it('Shift로 달리기는 전과 같이 앞으로만 듣는다', () => {
    const s = quiet();
      place(s.player, -10, -43);
    run(s, 0.8, { mx: 1, mz: 0, sprint: true });
    expect(Math.hypot(s.player.vx, s.player.vz)).toBeLessThanOrEqual(PHYS.walk + 0.1);
  });
  it('저절로 되풀이되는 누름과 멈춘 동안의 누름은 세지 않고, 걷을 때 함께 지운다', () => {
    const down = input.slice(input.indexOf("addEventListener('keydown'"), input.indexOf("addEventListener('keyup'"));
    expect(down.indexOf('if (!this.hooks.playing()) return;')).toBeLessThan(down.indexOf('this.dash.press('));
    expect(down.indexOf('if (!e.repeat) {')).toBeLessThan(down.indexOf('this.dash.press('));
    expect(input).toMatch(/clear\(\): void \{[\s\S]*?this\.dash\.clear\(\);/);
    expect(input).toContain("this.keys.has('ShiftLeft') || this.keys.has('ShiftRight')");
  });
  it('걷는 자리의 키 안내에 적는다', () => {
    for (const id of ['infantry', 'ground', 'airdrop', 'antitank', 'trench', 'cqb', 'ct', 'special-op-stealth', 'special-op-tel'] as const) expect(GUIDES[id], id).toContain('WASD 두 번 질주');
    for (const id of ['tank', 'modern', 'dogfight', 'bomber', 'aagun'] as const) expect(GUIDES[id], id).not.toContain('질주');
  });
});

describe('Ctrl+W 첫째 겹: 나가기 전 확인', () => {
  it('전투 중이면 누른 글쇠와 상관없이 묻는다', () => {
    const at = input.slice(input.indexOf("addEventListener('beforeunload'"), input.indexOf('private mouse()'));
    expect(at).toContain('if (!this.hooks.fighting()) return;');
    expect(at).toContain('e.preventDefault();');
    expect(at).toContain("e.returnValue = '';");
    expect(at).not.toContain('Control');
    expect(game).toContain("fighting: () => this.phase === 'playing'");
  });
});

describe('Ctrl+W 둘째 겹: 앉기와 감속에서 Ctrl을 뺐다', () => {
  it('감속은 C다', () => {
    expect(BRAKE_KEY).toBe('KeyC');
    for (const f of [duel, modern]) {
      expect(f).toContain("held('KeyS', 'ArrowDown', BRAKE_KEY)");
      expect(f).not.toContain('Control');
    }
  });
  it('앉기도 C만 듣는다', () => {
    expect(input).toContain("else if (e.code === 'KeyC') s.slide = true;");
    expect(input).not.toContain("'ControlLeft'");
  });
  it('안내에 Ctrl이 남아 있지 않다', () => {
    for (const [id, line] of Object.entries(GUIDES)) expect(line, id).not.toContain('Ctrl');
    expect(html).not.toMatch(/<kbd>[^<]*Ctrl/);
    expect(GUIDES.dogfight).toContain('감속 C');
    expect(html.match(/<kbd>C 누르기<\/kbd><span>감속<\/span>/g)).toHaveLength(2);
  });
});

describe('Ctrl+W 셋째 겹: 전체화면과 자판 잠금', () => {
  const env = (over: Partial<LockEnv> = {}): LockEnv & { on: boolean } => {
    const e: LockEnv & { on: boolean } = { on: false, keyboard: { lock: vi.fn(async () => {}), unlock: vi.fn() }, full: () => e.on, enter: vi.fn(async () => void (e.on = true)), leave: vi.fn(async () => void (e.on = false)), ...over };
    return e;
  };
  it('전체화면을 연 뒤 W를 포함한 글쇠를 잠근다', async () => {
    const e = env();
    const k = new KeyLock(true, e);
    expect(await k.hold()).toBe(true);
    expect(e.enter).toHaveBeenCalledOnce();
    expect(e.keyboard!.lock).toHaveBeenCalledWith(LOCK_KEYS);
    expect(LOCK_KEYS).toContain('KeyW');
    expect(LOCK_KEYS).toContain('ControlLeft');
    expect(k.state).toBe('on');
  });
  it('Esc는 잠그지 않아 언제든 빠져나온다', () => expect(LOCK_KEYS as readonly string[]).not.toContain('Escape'));
  it.each([['keyboard가 없는 브라우저', { keyboard: undefined }], ['lock이 없는 브라우저', { keyboard: {} }]])('%s에서는 예외 없이 넘어가고 전체화면도 열지 않는다', async (_, over) => {
    const e = env(over);
    const k = new KeyLock(true, e);
    expect(await k.hold()).toBe(false);
    expect(k.state).toBe('unsupported');
    expect(e.enter).not.toHaveBeenCalled();
    await expect(k.free()).resolves.toBeUndefined();
  });
  it('전체화면이나 잠금을 거절당해도 예외가 새지 않는다', async () => {
    const no = async (): Promise<void> => {
      throw new Error('거절');
    };
    expect(await new KeyLock(true, env({ enter: no })).hold()).toBe(false);
    expect(await new KeyLock(true, env({ keyboard: { lock: no } })).hold()).toBe(false);
    const k = new KeyLock(true, env({ leave: no }));
    await k.hold();
    await expect(k.free()).resolves.toBeUndefined();
  });
  it('이미 걸려 있으면 다시 걸지 않는다', async () => {
    const e = env();
    const k = new KeyLock(true, e);
    await k.hold();
    await k.hold();
    expect(e.keyboard!.lock).toHaveBeenCalledOnce();
  });
  it('끄면 아무것도 하지 않는다', async () => {
    const e = env();
    expect(await new KeyLock(false, e).hold()).toBe(false);
    expect(e.enter).not.toHaveBeenCalled();
  });
  it('나갈 때 우리가 연 전체화면만 닫는다', async () => {
    const e = env();
    const k = new KeyLock(true, e);
    await k.hold();
    await k.free();
    expect(e.leave).toHaveBeenCalledOnce();
    expect(e.keyboard!.unlock).toHaveBeenCalled();
    const mine = env();
    mine.on = true;
    const other = new KeyLock(true, mine);
    await other.hold();
    await other.free();
    expect(mine.leave).not.toHaveBeenCalled();
  });
  it('타이틀로 돌아가면 풀고, 켜고 끄기는 제 열쇠에 적는다', () => {
    expect(game).toMatch(/toTitle\(\): void \{\n    void this\.keylock\.free\(\);/);
    expect(FULL_KEY).toBe('ironfront.fullscreen');
    expect(html.split('data-testid="title-fullscreen"')).toHaveLength(2);
  });
});

it('판 번호는 0.25.0이다', () => expect(APP_VERSION).toBe('0.25.0'));
