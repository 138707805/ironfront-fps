import { describe, expect, it } from 'vitest';
import { AA } from '../src/core/aa';
import { freshProgress, readProgress } from '../src/core/campaign';
import { CRAFTS } from '../src/core/landing';
import { mulberry32 } from '../src/core/math';
import { MODES } from '../src/core/mode';
import {
  craftAway, cutSec, cutView, FIRST_LOOK, freshTally, heading, Multiview, MUTED, readTally, START_LINE, STANDBY, totalScore, wreck, type MultiviewPhase,
} from '../src/core/multiview';
import { aimAt, NAVAL, Naval } from '../src/core/naval';
import { Sim } from '../src/core/sim';
import { CAMPAIGN, NOVA, SQUADS, TIDE } from '../src/story';
import { coast, coastNav, quietCoast } from './coast';
import { of, place, run } from './helpers';

/** 시점 1을 시작한 상태 */
const start = (): Multiview => {
  const m = new Multiview();
  m.go('naval');
  m.naval = new Naval(coast.coast!.pillboxes, coast.solids);
  return m;
};
/** 그 단계까지 순서대로 간다 */
const upTo = (phase: MultiviewPhase): Multiview => {
  const m = start();
  m.naval!.complete();
  for (const p of ['transition', 'assault', 'aa-prompt', 'aa-intro', 'aa', 'debrief'] as const) {
    if (m.phase === phase) break;
    expect(m.go(p)).toBe(true);
    if (p === 'aa') m.man(150, mulberry32(3));
  }
  return m;
};

describe('시점 전환', () => {
  it('함포 → 컷신 → 보병 → 탑승 대기 → 컷신 → 대공포 → 완료 순서로만 간다', () => {
    expect(upTo('debrief').phase).toBe('debrief');
    const m = start();
    for (const p of ['assault', 'aa-prompt', 'aa', 'debrief', 'failed'] as const) expect(m.go(p)).toBe(false);
    expect(m.phase).toBe('naval');
  });
  it('통로가 열리기 전에는 함포를 떠날 수 없다', () => {
    const m = start();
    expect(m.go('transition')).toBe(false);
    m.naval!.complete();
    expect(m.go('transition')).toBe(true);
  });
  it('쉬는 동안에는 켜져 있지 않고, 단계마다 시점 번호가 맞다', () => {
    const m = new Multiview();
    expect(m).toMatchObject({ active: false, view: 0 });
    expect(upTo('naval').view).toBe(1);
    expect(upTo('assault').view).toBe(2);
    expect(upTo('aa-prompt').view).toBe(2);
    expect(upTo('aa').view).toBe(3);
  });
  it('컷신 동안과 함포·대공포에 앉은 동안에는 병사의 눈이 아니다', () => {
    expect((['naval', 'transition', 'aa-intro', 'aa', 'debrief'] as const).every((p) => upTo(p).manned)).toBe(true);
    expect((['assault', 'aa-prompt'] as const).some((p) => upTo(p).manned)).toBe(false);
    expect(upTo('transition').cut).toBe('transition');
    expect(upTo('aa').cut).toBeNull();
  });
  it('컷신이 끝나는 순간을 알려 준다', () => {
    const m = upTo('transition');
    expect(m.step(cutSec('transition') - 0.1)).toBe(false);
    expect(m.step(0.2)).toBe(true);
    m.go('assault');
    expect(m.elapsed).toBe(0);
    expect(m.step(99)).toBe(false);
  });
  it('실패하면 실패한 시점으로만 돌아간다', () => {
    const a = upTo('assault');
    expect(a.go('failed')).toBe(true);
    expect(a).toMatchObject({ failedAt: 'assault', view: 2 });
    expect(a.go('aa')).toBe(false);
    expect(a.go('assault')).toBe(true);
    const b = upTo('aa');
    b.go('failed');
    expect(b.view).toBe(3);
    expect(b.go('assault')).toBe(false);
    expect(b.go('aa')).toBe(true);
  });
  it('완료나 실패 화면에서는 시간이 흐르지 않는다', () => {
    const m = upTo('debrief');
    const t = m.time;
    m.step(10);
    expect(m.time).toBe(t);
  });
  it('다시 하면 앞선 기록을 모두 비우고 함포부터 시작한다', () => {
    const m = upTo('debrief');
    m.assault.kills = 5;
    expect(m.go('naval')).toBe(true);
    expect(m).toMatchObject({ phase: 'naval', time: 0, naval: null, aa: null, stats: null, assault: { points: 0, kills: 0, deaths: 0 } });
  });
});

describe('전환 컷신', () => {
  it('상륙 전환은 4~6초, 대공포 탑승은 1~2.5초다', () => {
    expect(cutSec('transition')).toBeGreaterThanOrEqual(4);
    expect(cutSec('transition')).toBeLessThanOrEqual(6);
    expect(cutSec('aa-intro')).toBeGreaterThanOrEqual(1);
    expect(cutSec('aa-intro')).toBeLessThanOrEqual(2.5);
  });
  it('첫 컷신은 상륙 오프닝의 첫 구도에서 끝난다', () => {
    const end = cutView('transition', 99);
    expect(end).toMatchObject({ x: CRAFTS[0].x - START_LINE - 9.5, y: 6.2, z: CRAFTS[0].z + 4.4 });
    expect(craftAway('transition', 99)).toBe(START_LINE);
    expect(craftAway('naval', 0)).toBe(STANDBY);
  });
  it('둘째 컷신은 대공포 좌석에서 바다 쪽을 보며 끝난다', () => {
    const end = cutView('aa-intro', 99);
    expect(Math.hypot(end.x - AA.post.x, end.y - AA.post.y - AA.seat, end.z - AA.post.z)).toBeCloseTo(0);
    expect(end.lx).toBeLessThan(end.x);
  });
  it('컷 안에서는 카메라가 튀지 않는다', () => {
    for (const p of ['transition', 'aa-intro'] as const) {
      let prev = cutView(p, 0);
      for (let t = 0.05; t < cutSec(p); t += 0.05) {
        const v = cutView(p, t);
        if (v.cut === prev.cut) expect(Math.hypot(v.x - prev.x, v.y - prev.y, v.z - prev.z)).toBeLessThan(3);
        prev = v;
      }
    }
  });
  it('방위는 북 0도, 동 90도, 서 270도다', () => {
    expect([0, -Math.PI / 2, Math.PI / 2].map(heading)).toEqual([0, 90, 270]);
    expect(heading(FIRST_LOOK.yaw)).toBe(90);
    const { pitch } = aimAt({ x: -6, y: 1.5, z: 0 });
    expect(FIRST_LOOK.pitch).toBeCloseTo(pitch);
    expect(FIRST_LOOK.pitch).toBeGreaterThan(NAVAL.pitch[0]);
  });
});

describe('함포 흔적이 보병 전장에 남는다', () => {
  it('부순 토치카는 처음부터 꺼져 있고 쏘지 않는다', () => {
    const s = quietCoast();
    wreck(s, upTo('assault').naval!.wrecks);
    expect(s.pillboxes.every((b) => !b.alive && !b.firing)).toBe(true);
    place(s.player, -40, 0);
    const ev = run(s, 8);
    expect(of(ev, 'pillshot')).toHaveLength(0);
    expect(of(ev, 'suppress')).toHaveLength(0);
    expect(s.player.hp).toBe(100);
  });
  it('부수지 못한 토치카는 그대로 살아 있다', () => {
    const m = start();
    const t = m.naval!.targets[1]!;
    m.naval!.fire(t);
    m.naval!.step(4);
    m.naval!.fire(t);
    m.naval!.step(4);
    const s = quietCoast();
    wreck(s, m.naval!.wrecks);
    expect(s.pillboxes.map((b) => b.alive)).toEqual([true, false, true]);
  });
  it('캠페인과 자유 해안의 토치카는 건드리지 않는다', () => {
    wreck(quietCoast(), upTo('assault').naval!.wrecks);
    expect(new Sim(coast, coastNav, 1).pillboxes.every((b) => b.alive)).toBe(true);
    expect(new Sim(coast, coastNav, 1, false, undefined, 1).pillboxes.every((b) => b.alive)).toBe(true);
  });
});

describe('기록과 저장', () => {
  const s = { naval: { fired: 6, hits: 6, destroyed: 3 }, assault: { points: 2, kills: 4, deaths: 1 }, aa: { kills: 15, total: 15, accuracy: 0.3, streak: 4, score: 5000 }, sec: 400 };
  it('잘할수록 총점이 높다', () => {
    const base = totalScore(s);
    expect(base).toBe(900 + 600 + 800 + 200 - 40 + 5000 + 300 + 500);
    expect(totalScore({ ...s, naval: { ...s.naval, fired: 12 } })).toBeLessThan(base);
    expect(totalScore({ ...s, assault: { ...s.assault, deaths: 3 } })).toBeLessThan(base);
    expect(totalScore({ ...s, sec: 300 })).toBeGreaterThan(base);
    expect(totalScore({ ...s, naval: { fired: 0, hits: 0, destroyed: 0 }, sec: 5000 })).toBeGreaterThan(0);
  });
  it('끝내면 세 시점의 기록을 모으고 최고 기록만 고친다', () => {
    const r = freshTally();
    const m = upTo('aa');
    m.aa!.complete();
    m.assault = { points: 2, kills: 7, deaths: 1 };
    m.step(120);
    const first = m.settle(r);
    expect(first).toMatchObject({ naval: { fired: 6, hits: 6, destroyed: 3 }, assault: { kills: 7 }, aa: { kills: 15, total: 15 }, sec: 120, best: true });
    expect(r).toEqual({ reached: 0, clears: 1, best: first.score, sec: 120 });
    m.assault.kills = 0;
    m.time = 300;
    expect(m.settle(r).best).toBe(false);
    expect(r).toEqual({ reached: 0, clears: 2, best: first.score, sec: 120 });
  });
  it('저장했다가 읽으면 그대로다', () => {
    const r = { reached: 3, clears: 2, best: 8123, sec: 512 };
    expect(readTally(JSON.stringify(r))).toEqual(r);
  });
  it.each([null, '', '{', 'null', '7', '"글"', '[]', '{"reached":"셋","clears":-1,"best":null,"sec":"빠름"}'])('망가진 값(%s)은 기본값으로 읽는다', (raw) => {
    expect(readTally(raw)).toEqual(freshTally());
  });
  it('칸 하나만 망가졌으면 나머지는 살린다', () => {
    expect(readTally('{"reached":99,"clears":2.7,"best":{},"sec":300}')).toEqual({ reached: 3, clears: 2, best: 0, sec: 300 });
  });
  it('캠페인 진행과 서로 읽히지 않는다', () => {
    const mine = JSON.stringify({ reached: 3, clears: 1, best: 9000, sec: 300 });
    expect(readProgress(mine)).toEqual(freshProgress());
    expect(readTally(JSON.stringify({ act: 3, cleared: [1, 2] }))).toEqual(freshTally());
  });
});

describe('기존 모드와 분리', () => {
  it('모드 카드와 캠페인 막에는 들어가지 않는다', () => {
    expect(MODES.map((m) => m.id)).toEqual(['city', 'landing']);
    expect(CAMPAIGN.acts).toHaveLength(3);
  });
  it('전용 무전의 화자는 모두 세계관의 인물이고, 한 줄은 짧다', () => {
    const cast = [NOVA, ...SQUADS.ally].map((m) => m.callsign);
    const ids = new Set(CAMPAIGN.acts.flatMap((a) => a.scenes.map((s) => s.id)));
    const lines = [...TIDE.scenes.flatMap((s) => s.lines), ...TIDE.epilogue];
    for (const [who, text] of lines) {
      expect(cast).toContain(who);
      expect(text.length).toBeLessThanOrEqual(34);
    }
    for (const s of TIDE.scenes) expect(ids.has(s.id)).toBe(false);
    for (const id of MUTED) expect(ids.has(id)).toBe(true);
    expect(new Set(TIDE.scenes.map((s) => s.id)).size).toBe(TIDE.scenes.length);
  });
});
