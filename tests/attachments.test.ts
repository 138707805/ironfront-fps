import { describe, expect, it } from 'vitest';
import { ATTACHMENTS, fit, FITTABLE, noFitting, readFitting, type Fitting } from '../src/core/attachments';
import { EXPOSE_TIME, Sim } from '../src/core/sim';
import { recoilKick, scoped, WEAPONS } from '../src/core/weapons';
import { layout, nav, place, run } from './helpers';

/** 부착물을 고르고 시작한 매치. 봇은 멀리 치워 둔다. */
const armed = (over: Partial<Fitting> = {}): Sim => {
  const s = new Sim(layout, nav, 1, false, { ...noFitting(), ...over });
  for (const b of s.soldiers) if (b.brain) Object.assign(b, { alive: false, respawnT: Infinity });
  s.player.spawnAt = -9;
  return s;
};

describe('부착물', () => {
  it('기본은 없음이고, 무기 제원은 원본과 같은 객체다', () => {
    const s = armed();
    expect(s.attachment).toBeNull();
    for (const slot of s.player.loadout.slots) expect(slot.def).toBe(WEAPONS[slot.def.id]);
  });
  it('대용량 탄창은 소총을 45발로 늘리고 예비탄도 절반 더 주지만 재장전이 느려진다', () => {
    const { slot } = armed({ rifle: 'extended' }).player.loadout;
    expect([slot.mag, slot.reserve]).toEqual([45, 180]);
    expect(slot.def.reload).toBeGreaterThan(WEAPONS.rifle.reload);
    expect(slot.def.reload).toBeLessThan(WEAPONS.rifle.reload * 1.3);
    for (const id of FITTABLE) expect(fit(id, 'extended').mag).toBe(Math.round(WEAPONS[id].mag * 1.5));
  });
  it('조준경은 배율과 집탄, 반동 회복을 높이고 허리 사격은 그대로 둔다', () => {
    for (const id of FITTABLE) {
      const w = fit(id, 'scope');
      expect(w.adsFov).toBeLessThan(WEAPONS[id].adsFov);
      expect(w.spreadAds).toBeLessThan(WEAPONS[id].spreadAds);
      expect(w.recover).toBeGreaterThan(WEAPONS[id].recover);
      expect([w.damage, w.mag, w.spreadHip]).toEqual([WEAPONS[id].damage, WEAPONS[id].mag, WEAPONS[id].spreadHip]);
    }
  });
  it('조준경을 단 소총은 끝까지 조준했을 때만 조준경 화면이 된다', () => {
    const p = armed({ rifle: 'scope' }).player;
    expect(scoped(p)).toBe(false);
    p.ads = 1;
    expect(scoped(p)).toBe(true);
    expect(scoped({ ads: 1, loadout: armed().player.loadout })).toBe(false);
  });
  it('소총을 쏘면 그 자리가 드러나고, 시간이 지나면 다시 가려진다', () => {
    const s = armed();
    place(s.player, -40, 0);
    run(s, 0.1, { fire: true });
    expect(s.exposed).toBe(true);
    expect(s.noise).toMatchObject({ x: s.player.x, z: s.player.z });
    run(s, EXPOSE_TIME + 0.1);
    expect(s.exposed).toBe(false);
  });
  it('소음기를 달면 쏴도 드러나지 않고 총성 기록도 남지 않는다', () => {
    const s = armed({ rifle: 'suppressor' });
    run(s, 0.5, { fire: true });
    expect(s.player.loadout.slot.mag).toBeLessThan(30);
    expect([s.exposed, s.noise]).toEqual([false, null]);
    expect(fit('rifle', 'suppressor').damage).toBe(WEAPONS.rifle.damage);
  });
  it('총성이 들리는 거리의 적만 경계하고, 소음기에는 아무도 돌아보지 않는다', () => {
    for (const [rifle, near] of [[null, true], ['suppressor', false]] as const) {
      const s = armed({ rifle });
      s.frozen = true;
      const [a, b] = s.soldiers.filter((x) => x.team === 'enemy');
      place(s.player, -40, 0);
      place(a!, -40 + WEAPONS.rifle.noise - 5, 0);
      place(b!, -40 + WEAPONS.rifle.noise + 5, 0);
      run(s, 0.1, { fire: true, pitch: 1 });
      expect([a!.brain!.alertT > 0, b!.brain!.alertT > 0]).toEqual([near, false]);
    }
  });
  it('매치 도중에 바꾸면 지금 총은 그대로이고 다음 스폰부터 달린다', () => {
    const s = armed();
    s.fitting.rifle = 'extended';
    run(s, 0.1);
    expect([s.attachment, s.player.loadout.slot.mag]).toEqual([null, 30]);
    s.spawn(s.player);
    expect([s.attachment, s.player.loadout.slot.mag]).toEqual(['extended', 45]);
  });
  it('무기마다 따로 달리고, 산탄총과 봇에게는 달리지 않는다', () => {
    const s = armed({ smg: 'suppressor', dmr: 'extended' });
    const fitted = Object.fromEntries(s.player.loadout.slots.map((q) => [q.def.id, q.fitted]));
    expect(fitted).toEqual({ rifle: null, dmr: 'extended', shotgun: null, smg: 'suppressor' });
    for (const b of s.soldiers) if (b.brain) expect(b.loadout.def).toBe(WEAPONS[b.loadout.def.id]);
  });
  it('저장된 선택을 되살리고, 손상되거나 모르는 값은 없음으로 읽는다', () => {
    const f: Fitting = { rifle: 'scope', smg: null, dmr: 'extended' };
    expect(readFitting(JSON.stringify(f))).toEqual(f);
    for (const raw of [null, '', '{', 'null', '7', '{"rifle":"laser","smg":3}']) expect(readFitting(raw)).toEqual(noFitting());
  });
  it('고를 수 있는 것은 없음을 포함해 네 가지다', () => {
    expect(ATTACHMENTS.map((a) => a.id)).toEqual([null, 'scope', 'suppressor', 'extended']);
  });
});

describe('반동 패턴', () => {
  it('무기마다 좌우 흐름이 다르고, 이어 쏠수록 위로 더 솟는다', () => {
    const mid = (): number => 0.5;
    const yaw = (id: keyof typeof WEAPONS): number[] => Array.from({ length: 8 }, (_, i) => Math.sign(recoilKick(WEAPONS[id], 0, mid, i).yaw));
    expect(yaw('rifle')).not.toEqual(yaw('smg'));
    for (const id of ['rifle', 'smg'] as const) {
      expect(new Set(yaw(id)).size).toBeGreaterThan(1);
      expect(recoilKick(WEAPONS[id], 0, mid, 4).pitch).toBeGreaterThan(recoilKick(WEAPONS[id], 0, mid, 0).pitch);
    }
  });
});
