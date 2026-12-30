import { describe, expect, it } from 'vitest';
import { Blackout, BLACKOUT } from '../src/core/blackout';
import { OFFICE, OUTAGE, UNDERGROUND } from '../src/core/environment';
import { NVG_KEY } from '../src/input';
import { nvgText } from '../src/ui/opshud';
// @ts-expect-error node의 형식 정의는 이 저장소에 없다. 파일을 읽는 데만 쓴다.
import { readFileSync } from 'node:fs';

const read = (p: string): string => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8') as string;
const run = (g: Blackout, sec: number, secured = 0, inside = true): void => {
  for (let t = 0; t < sec - 1e-6; t += 1 / 60) g.step(1 / 60, secured, inside);
};

describe('정전이 오는 때', () => {
  it('처음에는 전기가 들어와 있고 투시경은 잠겨 있다', () => {
    const g = new Blackout();
    expect([g.out, g.available, g.on, g.exposure, g.tube]).toEqual([false, false, false, 1, 0]);
  });
  it('첫 구역을 비우면 잠시 뒤 나간다', () => {
    const g = new Blackout();
    run(g, 20);
    expect(g.out).toBe(false);
    run(g, BLACKOUT.delay - 0.3, 1);
    expect(g.out).toBe(false);
    run(g, 0.5, 1);
    expect(g.out).toBe(true);
    expect(g.events).toEqual(['out']);
  });
  it('구역을 못 비워도 건물 안에서 오래 버티면 나간다', () => {
    const g = new Blackout();
    run(g, BLACKOUT.inside + 0.2);
    expect(g.out).toBe(true);
  });
  it('건물 밖에서 기다리는 시간은 세지 않는다', () => {
    const g = new Blackout();
    run(g, BLACKOUT.inside * 2, 0, false);
    expect(g.out).toBe(false);
  });
  it('한 번만 끊기고 지난 시간을 센다', () => {
    const g = new Blackout();
    expect([g.cut(), g.cut()]).toEqual([true, false]);
    run(g, 3);
    expect(g.sec).toBeCloseTo(3, 1);
    expect(g.events).toEqual(['out']);
  });
  it('구역을 확보하고 다시 들어온 판은 처음부터 어둡고, 정전 연출은 되풀이하지 않는다', () => {
    const g = new Blackout(true);
    run(g, 5, 1);
    expect([g.out, g.available]).toEqual([true, true]);
    expect(g.events).toEqual([]);
    expect(g.exposure).toBe(1);
  });
});

describe('야간투시경', () => {
  it('정전 전에는 켜지지 않고 잠겼다고 알린다', () => {
    const g = new Blackout();
    expect(g.toggle()).toBe(false);
    expect(g.toggle(true)).toBe(false);
    expect(g.on).toBe(false);
    expect(g.events).toEqual(['locked', 'locked']);
  });
  it('정전 뒤에는 켜고 끈다', () => {
    const g = new Blackout();
    g.cut();
    expect([g.toggle(), g.on, g.toggle(), g.on]).toEqual([true, true, true, false]);
    expect(g.events).toEqual(['out', 'on', 'off']);
  });
  it('같은 상태로 다시 부르면 소리도 내지 않는다', () => {
    const g = new Blackout();
    g.cut();
    g.toggle(true);
    g.toggle(true);
    expect(g.events).toEqual(['out', 'on']);
  });
  it('인광은 켜는 동안 차오르고, 벗으면 바로 사라진다', () => {
    const g = new Blackout();
    g.cut();
    run(g, 2);
    g.toggle(true);
    expect(g.tube).toBe(0);
    run(g, BLACKOUT.warm / 2);
    expect(g.tube).toBeGreaterThan(0.2);
    expect(g.tube).toBeLessThan(0.8);
    run(g, BLACKOUT.warm);
    expect(g.tube).toBe(1);
    g.toggle(false);
    expect(g.tube).toBe(0);
  });
  it('쓰면 빛이 크게 늘고 벗으면 원래 어둠으로 돌아온다', () => {
    const g = new Blackout();
    g.cut();
    run(g, BLACKOUT.flicker + BLACKOUT.adapt + 1);
    expect(g.exposure).toBe(1);
    g.toggle(true);
    run(g, 2);
    expect(g.exposure).toBe(BLACKOUT.gain);
    g.toggle(false);
    expect(g.exposure).toBe(1);
  });
  it('켜는 순간에는 잠깐 더 눈부시다', () => {
    const g = new Blackout();
    g.cut();
    g.toggle(true);
    run(g, BLACKOUT.warm);
    expect(g.exposure).toBeGreaterThan(BLACKOUT.gain);
  });
  it('전등은 깜빡이다 죽고, 눈은 천천히 어둠에 익는다', () => {
    const g = new Blackout();
    g.cut();
    const flicker = new Set<number>();
    for (let t = 0; t < BLACKOUT.flicker - 0.03; t += 1 / 60) {
      g.step(1 / 60, 1, true);
      flicker.add(g.exposure);
    }
    expect(flicker.size).toBe(2);
    run(g, 0.2, 1);
    const early = g.exposure;
    run(g, BLACKOUT.adapt, 1);
    expect(early).toBeLessThan(0.6);
    expect(g.exposure).toBe(1);
  });
  it('칸의 글자는 잠김, 꺼짐, 켜짐을 가른다', () => {
    const g = new Blackout();
    expect(nvgText(g, false)).toBe('NVG 잠김');
    g.cut();
    expect([nvgText(g, false), nvgText(g, true)]).toEqual(['NVG 꺼짐 · N', 'NVG 꺼짐']);
    g.toggle();
    expect(nvgText(g, false)).toBe('NVG 켜짐 · N');
  });
});

describe('건물의 빛', () => {
  it('처음에는 벙커보다 밝고, 정전되면 스무 배 넘게 어두워진다', () => {
    expect(OFFICE.ambient.power).toBeGreaterThan(UNDERGROUND.ambient.power);
    expect(OFFICE.street / OUTAGE.street).toBeGreaterThan(5);
    expect(OFFICE.sky.power / OUTAGE.sky.power).toBeGreaterThan(10);
    expect(OUTAGE.roofed).toBe(true);
  });
  it('비상등은 남는다', () => {
    expect(OUTAGE.lamp).toBeGreaterThan(0);
    expect(OUTAGE.street).toBeGreaterThan(0);
  });
  it('제9막의 벙커는 그대로다', () => {
    expect(UNDERGROUND).toMatchObject({ label: '지하 벙커', exposure: 1.1, lamp: 1, street: 0.22 });
  });
});

describe('화면과 배선', () => {
  const post = read('src/view/post.ts');
  const ct = read('src/missions/ct.ts');
  it('셰이더는 투시경 세기를 받아 인광·잡음·주사선·둥근 렌즈를 그린다', () => {
    expect(post).toMatch(/uniform float uNvg/);
    expect(post).toMatch(/if \(uNvg > 0\.0\)/);
    expect(post).toMatch(/uNvg!\.value = nvg/);
    // 쓰는 막이 프레임마다 적지 않으면 저절로 꺼진다
    expect(post).toMatch(/this\.nvg = 0;/);
  });
  it('대테러 작전만 손전등을 끄고, 제9막은 켠 채다', () => {
    expect(ct).toMatch(/get torch\(\): boolean \{\s*return false;/);
    expect(read('src/missions/cqb.ts')).toMatch(/get torch\(\): boolean \{\s*return true;/);
    expect(ct).toMatch(/flashlight: false/);
  });
  it('N 키로 켜고, 나갈 때 전기와 화면을 되돌린다', () => {
    expect(NVG_KEY).toBe('KeyN');
    expect(ct).toMatch(/taps\.has\(NVG_KEY\)/);
    expect(ct).toMatch(/world\.power\(true\)/);
    expect(ct).toMatch(/delete document\.body\.dataset\.ct/);
  });
  it('무전과 배너의 말이 정해진 대로다', () => {
    expect(ct).toContain("['매-1', '전원이 끊겼다! 야간투시경 켜!']");
    expect(read('src/ui/opshud.ts')).toContain('정전 — NVG 전환');
  });
  it.each(['ct-blackout', 'ct-nvg', 'ct-nvg-overlay', 'touch-nvg'])('%s가 틀에 있다', (id) => {
    expect(read('index.html')).toContain(`data-testid="${id}"`);
  });
  it('투시경 단추는 정전 전까지 눌리지 않는다', () => {
    expect(read('index.html')).toMatch(/<button id="t-nvg"[^>]*aria-pressed="false" disabled>/);
  });
});
