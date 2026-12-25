import { describe, expect, it } from 'vitest';
import { BREATH, HOLD, MAX_QUEUE, MIN_SHOW, Radio, RULES, STALE, type Toast } from '../src/core/radio';
import { idleInput, Sim } from '../src/core/sim';
import { RADIO } from '../src/story';
import { find, flat, layout, nav, place, quiet } from './helpers';

/** 시뮬레이션을 굴리며 게임과 같은 순서로 무전에 흘려보낸다 */
const listen = (s: Sim, r: Radio, sec: number, dt = 1 / 30): Toast[] => {
  const out: Toast[] = [];
  for (let t = 0; t < sec && !s.winner; t += dt) {
    s.step(dt, idleInput());
    for (const e of s.events) r.hear(e, s);
    s.events.length = 0;
    r.watch(s);
    const toast = r.update(s.time);
    if (toast) out.push(toast);
  }
  return out;
};
const foe = (s: Sim, i = 0) => s.soldiers.filter((b) => b.team === 'enemy')[i]!;

describe('무전 송출 규칙', () => {
  it('한 번에 하나씩, 2.5~3.5초 떠 있다가 숨을 고르고 다음으로 넘어간다', () => {
    expect(HOLD).toBeGreaterThanOrEqual(2.5);
    expect(HOLD).toBeLessThanOrEqual(3.5);
    const r = new Radio();
    r.say('captured', 0, 'A');
    r.say('double', 0);
    expect(r.update(0)?.kind).toBe('captured');
    expect(r.update(HOLD - 0.01)).toBeNull();
    expect(r.current?.kind).toBe('captured');
    expect(r.update(HOLD)).toBeNull();
    expect(r.current).toBeNull();
    expect(r.update(HOLD + BREATH)?.kind).toBe('double');
  });
  it('같은 종류는 쿨다운(4~8초) 안에 다시 나가지 않는다', () => {
    const r = new Radio();
    expect(r.say('contest', 0, 'A')).toBe(true);
    expect(r.say('contest', RULES.contest.gap - 0.1, 'B')).toBe(false);
    expect(r.say('contest', RULES.contest.gap, 'B')).toBe(true);
    for (const { gap } of Object.values(RULES)) if (gap !== Infinity) expect(gap >= 4 && gap <= 8).toBe(true);
  });
  it('티켓 50·연쇄 폭발·거점 상실이 일반 무전보다 먼저 나간다', () => {
    const r = new Radio();
    r.say('respawn', 0);
    r.say('captured', 0, 'B');
    r.say('lost', 0, 'A');
    expect(r.queue.map((q) => q.kind)).toEqual(['lost', 'captured', 'respawn']);
    r.say('ally50', 0);
    expect(r.queue.map((q) => q.kind)).toEqual(['ally50', 'lost', 'captured']);
    expect(r.queue).toHaveLength(MAX_QUEUE);
    for (const hot of ['ally50', 'enemy50', 'chain', 'lost'] as const) {
      for (const calm of ['captured', 'enemyCaptured', 'double', 'triple', 'contest', 'respawn', 'start'] as const) expect(RULES[hot].level).toBeGreaterThan(RULES[calm].level);
    }
  });
  it('급한 무전은 읽을 시간을 준 뒤 일반 무전을 끊고, 같은 급끼리는 끊지 않는다', () => {
    const r = new Radio();
    r.say('contest', 0, 'A');
    r.update(0);
    r.say('ally50', 0.2);
    expect(r.update(MIN_SHOW - 0.1)).toBeNull();
    expect(r.update(MIN_SHOW)?.kind).toBe('ally50');
    r.say('enemy50', MIN_SHOW);
    expect(r.update(MIN_SHOW * 2)).toBeNull();
    expect(r.update(MIN_SHOW + HOLD)).toBeNull();
    expect(r.update(MIN_SHOW + HOLD + BREATH)?.kind).toBe('enemy50');
  });
  it('오래 기다린 소식은 버리지만 한 번뿐인 티켓 알림은 남긴다', () => {
    const r = new Radio();
    r.say('respawn', 0);
    r.say('enemy100', 0);
    r.update(0);
    expect(r.current?.kind).toBe('enemy100');
    r.say('ally100', 0.1);
    expect(r.queue.map((q) => q.kind)).toEqual(['ally100', 'respawn']);
    expect(r.update(STALE + 1)?.kind).toBe('ally100');
    expect(r.queue).toHaveLength(0);
  });
  it('같은 거점의 새 소식이 오면 기다리던 옛 소식을 지운다', () => {
    const r = new Radio();
    r.say('lost', 0, 'A');
    r.say('lost', 0, 'B');
    r.say('captured', 1, 'A');
    expect(r.queue.map((q) => `${q.kind} ${q.topic}`)).toEqual(['captured A']);
    // 덜 중요한 교전 보고는 거점 소식을 밀어내지 못한다
    expect(r.say('contest', 1, 'A')).toBe(false);
    r.say('double', 1);
    r.say('triple', 2);
    expect(r.queue.map((q) => q.kind)).toEqual(['captured', 'triple']);
  });
  it('대사는 돌아가며 나오고, 쓰러진 대원은 건너뛴다', () => {
    const r = new Radio();
    const by = (t: number, ready?: (b: string) => boolean): string => {
      r.queue = [];
      r.say('chain', t, undefined, ready);
      return r.queue[0]!.by;
    };
    expect([by(0), by(10), by(20), by(30), by(40)]).toEqual(['곰', '늑대', '까치', '노바', '곰']);
    expect(by(50, (b) => b !== '늑대')).toBe('까치');
    expect(by(60, (b) => b === '노바')).toBe('노바');
  });
  it('강제 발화는 쿨다운과 대기열을 건너뛴다', () => {
    const r = new Radio();
    r.say('lost', 0, 'A');
    r.update(0);
    const t = r.force('lost', 0.1, 'C');
    expect(r.current).toBe(t);
    expect(r.last).toBe(t);
    expect(t.text).toContain('철교');
    for (const kind of Object.keys(RADIO) as (keyof typeof RADIO)[]) expect(r.force(kind, 1).text).not.toContain('{p}');
  });
});

describe('전장 상황 → 무전', () => {
  it('아군이 점령하면 확보, 빼앗기면 상실, 적이 점령하면 장악 무전이 온다', () => {
    const s = quiet();
    const r = new Radio();
    place(s.player, -36, -33);
    expect(listen(s, r, 9)).toMatchObject([{ kind: 'captured', topic: 'A', text: expect.stringContaining('야적장') }]);
    place(s.player, -70, 0);
    const e = foe(s);
    place(e, -36, -33);
    s.frozen = true;
    expect(listen(s, r, 16).map((t) => t.kind)).toEqual(['lost', 'enemyCaptured']);
  });
  it('적 거점이 중립이 되는 것은 상실로 치지 않는다', () => {
    const s = quiet();
    const r = new Radio();
    const a = s.points[0]!;
    r.hear({ t: 'point', point: a, ev: { kind: 'lost', team: 'enemy' } }, s);
    expect(r.queue).toHaveLength(0);
    r.hear({ t: 'point', point: a, ev: { kind: 'lost', team: 'ally' } }, s);
    expect(r.queue).toHaveLength(1);
  });
  it('교전은 시작되는 순간 한 번만 알린다', () => {
    const s = quiet();
    const r = new Radio();
    s.frozen = true;
    place(s.player, 0, 3, 0.35);
    s.player.spawnAt = Infinity;
    place(foe(s), 0, -3, 0.35);
    const heard = listen(s, r, 20);
    expect(heard.map((t) => [t.kind, t.topic])).toEqual([['contest', 'B']]);
  });
  it('이웃한 드럼통이 이어 터져야 연쇄 폭발이다', () => {
    const s = quiet();
    const r = new Radio();
    place(s.player, 70, -50);
    const a = find(s, 'barrel', (c) => s.covers.some((o) => o !== c && o.def.kind === 'barrel' && flat(o, c) < 1.5));
    s.damageCover(a, 999, s.player, { x: 0, y: 0, z: 0 });
    expect(listen(s, r, 1).map((t) => t.kind)).toEqual(['chain']);
    const lone = new Radio();
    const boom = (x: number) => ({ t: 'explosion', x, y: 0, z: 0, big: true }) as const;
    lone.hear(boom(0), s);
    lone.hear(boom(60), s);
    lone.hear({ ...boom(60), big: false }, s);
    expect(lone.queue).toHaveLength(0);
  });
  it('연속 처치 2·3·5명에 더블·트리플·에이스 무전이 온다', () => {
    const s = quiet();
    const heard = [1, 2, 3, 4, 5, 6].map((count) => {
      const r = new Radio();
      r.hear({ t: 'streak', count }, s);
      return r.queue[0]?.kind;
    });
    expect(heard).toEqual([undefined, 'double', 'triple', undefined, 'ace', undefined]);
  });
  it('티켓 100과 50은 팀마다 한 번씩만 알린다', () => {
    const s = quiet();
    const r = new Radio();
    s.tickets.enemy = 100;
    s.tickets.ally = 101;
    expect(listen(s, r, 12).map((t) => t.kind)).toEqual(['enemy100']);
    s.tickets.enemy = 50;
    expect(listen(s, r, 12).map((t) => t.kind)).toEqual(['enemy50']);
    // 100을 건너뛰고 바로 50 아래로 떨어지면 50만 알린다
    s.tickets.ally = 20;
    expect(listen(s, r, 12).map((t) => t.kind)).toEqual(['ally50']);
  });
  it('플레이어의 부활만 알리고, 쓰러진 대원 대신 다른 사람이 말한다', () => {
    const s = quiet();
    const r = new Radio();
    s.damage(s.player, 999, foe(s), false, 'rifle');
    const heard = listen(s, r, 5);
    expect(heard.map((t) => t.kind)).toEqual(['respawn']);
    r.hear({ t: 'spawn', who: foe(s) }, s);
    expect(r.queue).toHaveLength(0);
    // quiet()에서는 봇이 모두 쓰러져 있으므로 언제나 노바가 응답한다
    s.time += 60;
    r.hear({ t: 'explosion', x: 0, y: 0, z: 0, big: true }, s);
    r.hear({ t: 'explosion', x: 1, y: 0, z: 0, big: true }, s);
    expect(r.queue[0]).toMatchObject({ kind: 'chain', by: '노바' });
  });
  it('봇 매치 한 판 내내 도배하지 않고 상황을 고루 전한다', () => {
    const s = new Sim(layout, nav, 11);
    s.tickets.ally = s.tickets.enemy = 106;
    const r = new Radio();
    r.say('start', 0);
    const heard = listen(s, r, 100);
    for (let i = 1; i < heard.length; i++) expect(heard[i]!.at - heard[i - 1]!.at).toBeGreaterThanOrEqual(MIN_SHOW - 1e-6);
    expect(heard.length / (s.time / 60)).toBeLessThan(18);
    const kinds = heard.map((t) => t.kind);
    expect(kinds[0]).toBe('start');
    for (const once of ['start', 'ally100', 'enemy100', 'ally50', 'enemy50'] as const) expect(kinds.filter((k) => k === once).length).toBeLessThanOrEqual(1);
    expect(kinds).toEqual(expect.arrayContaining(['captured', 'contest', 'enemy100', 'ally100']));
    for (let i = 1; i < heard.length; i++) expect(heard[i]!.text).not.toBe(heard[i - 1]!.text);
  });
});
