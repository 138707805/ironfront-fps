import { describe, expect, it } from 'vitest';
import { mulberry32 } from '../src/core/math';
import { MP_HTTP, MP_WS } from '../src/mp/config';
import { DELAY_MS, EXTRA_MS, lerpAngle, push, sample, type Frame } from '../src/mp/interp';
import { decode, encode, isRoomInfo, linkCode, normalizeCode, shareLink, TEAM_NAMES } from '../src/mp/protocol';
import { isValidCode, makeCode, validateMsg } from '../src/mp/roomcore';

describe('공유 링크와 코드', () => {
  it.each([['abcd', 'ABCD'], [' ab-cd ', 'ABCD'], ['AB0CD', 'ABCD'], ['ABCDEF', 'ABCD'], ['참호AB', 'AB'], ['', ''], ['i1o0', '']])('%j → %j', (raw, want) => expect(normalizeCode(raw)).toBe(want));
  it('다듬은 네 글자는 늘 옳은 코드다', () => {
    const r = mulberry32(4);
    for (let i = 0; i < 100; i++) expect(isValidCode(normalizeCode(makeCode(r).toLowerCase()))).toBe(true);
  });
  it('링크는 주소와 길에 해시를 붙인 것이다', () => {
    expect(shareLink('ABCD', { origin: MP_HTTP, pathname: '/' })).toBe(`${MP_HTTP}/#mp=ABCD`);
    expect(shareLink('2345', { origin: MP_HTTP, pathname: '/game/' })).toBe(`${MP_HTTP}/game/#mp=2345`);
  });
  it.each([['#mp=ABCD', 'ABCD'], ['#mp=abcd', 'ABCD'], ['#MP=AB23', 'AB23'], ['#mp=ABC', null], ['#mp=AB0D', null], ['#mp=ABCDE', null], ['#tide', null], ['', null], ['#x&mp=ABCD', null], ['#mp=ABCD&x=1', null]])('%j → %j', (hash, want) => expect(linkCode(hash)).toBe(want));
  it('만든 링크를 읽으면 그 코드다', () => {
    const r = mulberry32(8);
    for (let i = 0; i < 50; i++) {
      const code = makeCode(r);
      expect(linkCode(new URL(shareLink(code, { origin: MP_HTTP, pathname: '/' })).hash)).toBe(code);
    }
  });
  it('팀 이름은 둘이다', () => expect(TEAM_NAMES).toEqual(['블루가드', '아이언크라운']));
  it('서버 주소는 하나고 HTTP와 WS가 같은 곳이다', () => {
    expect(new URL(MP_HTTP).protocol).toBe('https:');
    expect(new URL(MP_WS).protocol).toBe('wss:');
    expect(new URL(MP_HTTP).host).toBe('ironfront-mp.orbital-watch-push.workers.dev');
    expect(new URL(MP_WS).host).toBe(new URL(MP_HTTP).host);
  });
});

describe('풀고 묶기', () => {
  it('보낸 것이 서버의 검사를 그대로 지난다', () => {
    for (const m of [{ t: 'state', x: 1.5, z: -2, yaw: 0.25, pitch: 0 }, { t: 'hit', to: 'a', dmg: 34 }, { t: 'ping', c: 12.5, ms: 30 }, { t: 'leave' }] as const) expect(validateMsg(encode(m))).toEqual(m);
  });
  it.each([['{'], ['null'], ['[]'], ['7'], ['{"t":3}'], [undefined]])('%j는 버린다', (raw) => expect(decode(raw)).toBeNull());
  it('서버의 글을 푼다', () => expect(decode('{"t":"left","id":"a"}')).toEqual({ t: 'left', id: 'a' }));
  it.each([[{ ok: true, exists: false }, true], [{ ok: true, exists: true, players: [], max: 4 }, true], [{ ok: true, exists: true }, false], [{ ok: false }, false], [null, false], ['<html>', false]])('방 정보 %j → %s', (r, ok) => expect(isRoomInfo(r)).toBe(ok));
});

const f = (seq: number, at: number, x = 0, yaw = 0, z = 0, pitch = 0): Frame => ({ seq, at, x, z, yaw, pitch });
const stack = (...list: Frame[]): Frame[] => list.reduce<Frame[]>((b, q) => (push(b, q), b), []);
describe('보간', () => {
  it('100ms 늦은 때를 그린다', () => {
    const b = stack(f(1, 0, 0), f(2, 100, 10), f(3, 200, 20));
    expect(DELAY_MS).toBe(100);
    expect(sample(b, 200)!.x).toBeCloseTo(10);
    expect(sample(b, 250)!.x).toBeCloseTo(15);
    expect(sample(b, 300)!.x).toBeCloseTo(20);
  });
  it('네 값을 모두 섞는다', () => {
    const p = sample(stack(f(1, 0, 0, 0, 0, 0), f(2, 100, 2, 1, -4, 0.5)), 150)!;
    expect([p.x, p.yaw, p.z, p.pitch].map((v) => +v.toFixed(6))).toEqual([1, 0.5, -2, 0.25]);
  });
  it('간격이 들쭉날쭉해도 시각대로 간다', () => {
    const b = stack(f(1, 0, 0), f(2, 80, 8), f(3, 240, 24));
    expect(sample(b, 260)!.x).toBeCloseTo(16);
  });
  it('비었으면 null, 하나뿐이면 그 자리다', () => {
    expect(sample([], 0)).toBeNull();
    expect(sample(stack(f(1, 500, 7)), 520)!.x).toBe(7);
    expect(sample(stack(f(1, 500, 7)), 9000)!.x).toBe(7);
  });
  it('가진 것보다 옛날이면 첫 장이다', () => expect(sample(stack(f(1, 500, 7), f(2, 600, 9)), 520)!.x).toBe(7));
  it('차례가 뒤집히거나 되풀이된 것은 버린다', () => {
    const b = stack(f(5, 0, 1), f(6, 100, 2));
    expect(push(b, f(5, 120, 99))).toBe(false);
    expect(push(b, f(6, 120, 99))).toBe(false);
    expect(push(b, f(7, 200, 3))).toBe(true);
    expect(b.map((q) => q.seq)).toEqual([5, 6, 7]);
  });
  it('소식이 끊기면 150ms까지만 앞으로 밀고 멈춘다', () => {
    const b = stack(f(1, 0, 0), f(2, 100, 1));
    expect(EXTRA_MS).toBe(150);
    expect(sample(b, 300)!.x).toBeCloseTo(2);
    expect(sample(b, 350)!.x).toBeCloseTo(2.5);
    expect(sample(b, 400)!.x).toBeCloseTo(2.5);
    expect(sample(b, 60_000)!.x).toBeCloseTo(2.5);
  });
  it('같은 때에 두 장이 와도 튀지 않는다', () => expect(sample(stack(f(1, 100, 3), f(2, 100, 5)), 400)!.x).toBe(5));
  it('쌓아 두는 수에 끝이 있다', () => {
    const b: Frame[] = [];
    for (let i = 0; i < 500; i++) push(b, f(i, i * 100));
    expect(b.length).toBeLessThanOrEqual(12);
    expect(b.at(-1)!.seq).toBe(499);
  });
  it.each([[3, -3, 0.5, Math.PI], [-3, 3, 0.5, Math.PI], [0, 1, 0.25, 0.25], [Math.PI / 2, -Math.PI / 2 + 0.2, 0.5, 0.1]])('각 %f → %f의 %f는 짧은 쪽으로 돈다', (a, b, k, want) => expect(Math.abs(lerpAngle(a, b, k))).toBeCloseTo(Math.abs(want), 5));
  it('180도를 넘나드는 시점도 한 바퀴 돌지 않는다', () => {
    const b = stack(f(1, 0, 0, 3.1), f(2, 100, 0, -3.1));
    for (let t = 100; t <= 200; t += 10) expect(Math.abs(sample(b, t)!.yaw)).toBeGreaterThan(3.05);
  });
  it('잰 간격이 흔들려도 10Hz의 직선 달리기가 매끄럽다', () => {
    const r = mulberry32(77);
    const b: Frame[] = [];
    let [last, worst, seq] = [0, 0, 0];
    for (let t = 0; t < 4000; t += 16) {
      while (seq * 100 + 40 * (0.5 + r() * 0.5) < t) push(b, f(seq, t, seq++ * 0.6));
      const p = sample(b, t);
      if (p && t > 600) worst = Math.max(worst, Math.abs(p.x - last));
      if (p) last = p.x;
    }
    // 초속 6m면 16ms에 0.096m다. 흔들려도 그 세 배를 넘게 튀지 않는다.
    expect(worst).toBeLessThan(0.3);
  });
});
