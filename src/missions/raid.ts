import { HELO } from '../core/heloguns';
import type { MountainOp } from '../core/mountain';
import { IDLE_MOTION, type PlantMotion } from '../core/plantmotion';
import { lookout, RAID_STAGES, STAGE_NAME, type Objective, type RaidStage, type SiteId } from '../core/raid';
import type { Sim } from '../core/sim';
import { C4, LURE, MARK, SCOUT, THERMAL, type C4Mode } from '../core/tactics';
import type { SpecialHud } from '../ui/missions';
import { r2 } from './base';

/** 늘린 임무의 글과 상태. 규칙(core/raid)을 읽기만 한다. */
const VERB: Record<SiteId, string> = { relay: '해킹', generator: '교란기 부착', radar: '해킹·폭약 연결', intel: '확보', aa1: '신관 제거', aa2: '신관 제거' };
const pct = (k: number): string => `${Math.round(k * 100)}%`;
type Own = Omit<SpecialHud, 'time' | 'goal' | 'stage'> & { goal: string };

/** 손으로 하는 일 한 줄: 안내, 진행, 터치 단추 이름 */
export function chore(m: MountainOp, sim: Sim, touch: boolean): Pick<SpecialHud, 'hint' | 'progress' | 'a'> {
  const r = m.raid;
  const key = touch ? '' : 'E ';
  if (!r || m.over) return { hint: '', a: null };
  if (r.bodies.hold > 0) return { hint: `시체 숨기는 중 ${pct(r.bodies.hold)}`, progress: r.bodies.hold, a: null };
  const s = r.reach(sim.player);
  if (s) return { hint: r.stun > 0 ? '손을 놓쳤습니다 — 엄폐하세요' : `${key}누르기 — ${s.name} ${VERB[s.id]} ${pct(s.work)}`, progress: s.work, a: s.how === 'charge' ? '설치' : '공작' };
  if (m.watch.prey(sim)) return { hint: `${key}제압`, a: '제압' };
  if (r.canBlow(sim.player)) return { hint: `${key}기폭`, a: '기폭' };
  if (!m.watch.alarm && r.bodies.near(sim.player)) return { hint: touch ? '은닉 단추를 눌러 시체 숨기기' : 'F 누르기 — 시체 숨기기', a: null };
  return { hint: '', a: null };
}
/** 주표적이 열리기 전(정찰, 교란 공작)과 역습의 칸 */
export function raidPanel(m: MountainOp, sim: Sim, touch: boolean): Own {
  const r = m.raid!;
  const p = sim.player;
  const far = (q: { x: number; z: number }): number => Math.round(Math.hypot(q.x - p.x, q.z - p.z));
  const pin = (at: { x: number; y: number; z: number }, name: string) => ({ at: { x: at.x, y: at.y + 2, z: at.z }, label: `${name} ${far(at)}m` });
  const work = chore(m, sim, touch);
  const count = m.watch.alarm ? `적 ${r.hunters(m).length}` : `보초 ${m.watch.left}`;
  const open = r.sites.filter((s) => !s.done && s.fuse < 0);
  if (r.stage === 'counter') {
    return { ...work, count: `적 ${r.hunters(m).length} · 물결 ${r.spawned}/${r.waves}`, goal: '역습을 꺾거나 따돌리세요', goals: open.filter((s) => s.id.startsWith('aa')).map((s) => pin(s, '대공 진지')) };
  }
  if (r.stage === 'recon') {
    const at = lookout(m.land);
    const seen = open.filter((s) => r.marks.has(s.id)).map((s) => pin(s, s.name)).slice(0, 3);
    return { ...work, count, goal: `${touch ? '조준하거나 드론으로' : '우클릭이나 V 드론으로'} 표식 ${r.marked}/${MARK.need}`, goals: [...(far(at) > 8 ? [pin(at, '감시 자리')] : []), ...seen] };
  }
  const { charge: c } = r;
  const next = r.next(p);
  const goal = c ? (far(c) < C4.near ? `${c.name} 폭약 — ${C4.near - far(c)}m 더 물러나세요` : r.c4.mode === 'remote' ? (r.c4.reaches(far(c)) ? '기폭하세요' : `원격 신호 밖 — ${far(c) - C4.range}m 다가가세요`) : `${c.name} 폭발 ${Math.ceil(c.fuse)}초`) : next ? `${next.name} ${VERB[next.id]} — ${far(next)}m` : '';
  return { ...work, count, goal, goals: [...(c ? [pin(c, '폭약')] : []), ...open.filter((s) => !s.id.startsWith('aa')).map((s) => pin(s, s.optional ? `${s.name}(선택)` : s.name))].slice(0, 4) };
}

/** getState().mountain.heloCombat과 debug.heloState() */
export const idleHelo = () => ({
  aboard: false, phase: 'none' as string, resistance: 0, threats: [] as { id: number; x: number; z: number; kind: 'aa' | 'rifle'; alive: boolean }[], heloHp: HELO.hp as number,
  gun: { mounted: false, ammo: HELO.gun.ammo as number, heat: 0, jam: false, mag: HELO.arm.mag as number }, kills: 0, suppressed: 0,
});
export function heloState(m: MountainOp): ReturnType<typeof idleHelo> {
  const f = m.raid?.fight;
  const aboard = m.aboard && !m.riding;
  if (!f) return { ...idleHelo(), aboard, phase: m.helo };
  return {
    aboard, phase: f.phase, resistance: r2(f.resistance), threats: f.threats.map(({ id, x, z, kind, alive }) => ({ id, x: r2(x), z: r2(z), kind, alive })), heloHp: r2(f.hp),
    gun: { mounted: f.mounted, ammo: f.ammo, heat: r2(f.heat), jam: f.jam, mag: f.mag }, kills: f.kills, suppressed: f.suppressed,
  };
}
/** getState().mountain에 더하는 값. 산악 작전이 아닐 때도 모양은 같다. */
export const idleRaid = () => ({
  stage: { id: 'idle' as RaidStage | 'idle', name: '', no: 0, total: RAID_STAGES.length as number }, objectives: [] as Objective[], heloCombat: idleHelo(), plantMotion: IDLE_MOTION as PlantMotion,
  thermal: { on: false, battery: THERMAL.battery as number }, drone: { up: false, marks: 0, left: SCOUT.flights as number, ready: false }, lure: { left: LURE.stones as number, ready: false },
  bodies: { total: 0, hidden: 0, hold: 0 }, c4: { mode: 'delay' as C4Mode, delay: C4.delays[1] as number, pending: null as SiteId | null, ready: false }, detour: true, wave: { no: 0, of: 0, hunters: 0 },
});
export function raidState(m: MountainOp, sim: Sim, plantMotion: PlantMotion): ReturnType<typeof idleRaid> {
  const r = m.raid;
  if (!r) return idleRaid();
  const { thermal, scout, lures, bodies, c4 } = r;
  return {
    stage: { id: r.stage, name: STAGE_NAME[r.stage], no: r.no, total: RAID_STAGES.length }, objectives: r.objectives, heloCombat: heloState(m), plantMotion,
    thermal: { on: thermal.on, battery: r2(thermal.battery) }, drone: { up: scout.up, marks: r.marked, left: scout.left, ready: scout.ready }, lure: { left: lures.left, ready: lures.ready },
    bodies: { total: bodies.list.length, hidden: bodies.hidden, hold: r2(bodies.hold) }, c4: { mode: c4.mode, delay: c4.delay, pending: r.charge?.id ?? null, ready: r.canBlow(sim.player) }, detour: r.detour,
    wave: { no: r.spawned, of: r.waves, hunters: r.stage === 'counter' ? r.hunters(m).length : 0 },
  };
}
