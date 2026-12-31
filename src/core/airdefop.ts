import { CITY, ZONES, type ThreatKind, type Zone } from './aircity';
import { AIR, AIR_WAVES, FOES, SYSTEM_TEXT, SYSTEMS, THREAT_TEXT, type AirDefense, type SystemId, type Threat } from './airdef';
import { angleOf, gap, sub } from './flight';
import { dirFromAngles, wrapAngle, type Vec3 } from './math';
import type { Cue } from './modernradio';

/** 현대전 · 도시 방공. 한 판이고 기록은 남기지 않는다. */
export const AIR_OP = {
  id: 'airdef-op-1', no: '작전', span: '3~5분', title: '한빛의 지붕', place: '한빛시 · 남쪽 언덕과 방공탑',
  about: '말벌 편대, 순항·탄도 미사일, 포격이 섞인 다섯 파도에서 도시를 지킵니다. 기관포·미사일·근접요격을 바꿔 가며 막으세요.',
  brief: [
    '아이언크라운이 한빛시에 복합 공습을 시작했습니다. 다섯 파도가 잇달아 옵니다.',
    '언덕의 기관포 「수문장」은 말벌과 순항 미사일에 강합니다. 앞질러 겨누고 길게 뿌리세요. 미사일 「창공의창」은 락온을 채워 쏘며 순항·탄도 미사일을 떨어뜨립니다. 도시 한가운데의 「문지기」는 포탄과 새는 것을 막습니다. 비워 두면 스스로 쏩니다.',
    '맞은 건물은 외벽이 깨지고, 불이 붙어 옆으로 번지고, 끝내 무너집니다. 병원과 발전소가 가장 무겁습니다.',
  ],
  goal: `다섯 파도를 막고 도시 방호율을 ${CITY.lost * 100}% 위로 지키기`,
  win: '하늘이 비었습니다. 한빛시는 아직 서 있습니다.',
  lose: '도시 방호율이 무너졌습니다. 탄도는 미사일로, 포탄은 근접요격으로 — 체계를 더 자주 바꾸세요.',
} as const;
export type AirOpId = typeof AIR_OP.id;
export const isAirOp = (id: string | null | undefined): id is AirOpId => id === AIR_OP.id;

/* ---------- 무전 ---------- */
export const AIR_VOICES = { cmd: '방공 지휘소', radar: '감시소', fire: '소방대' } as const;
export type AirVoice = keyof typeof AIR_VOICES;
type C = Cue<AirVoice>;
const one = (rank: C['rank'], ...lines: (readonly [AirVoice, string])[]): C => ({ rank, sets: [lines] });
const turns = (rank: C['rank'], gap: number, ...lines: (readonly [AirVoice, string])[]): C => ({ rank, gap, sets: lines.map((l) => [l]) });
export const AIR_CUES = {
  open: one(2, ['cmd', '전 포대, 사격 준비. 도시가 뒤에 있다.'], ['radar', '북쪽 하늘에 점이 뜬다. 많다.']),
  wave1: one(3, ['radar', '말벌 떼! 낮게 온다!']),
  wave2: one(3, ['radar', '순항 미사일 접근! 저고도다!'], ['cmd', '창공의창, 락온하는 대로 쏴라.']),
  wave3: one(3, ['radar', '포격이 온다! 말벌도 섞였다!'], ['cmd', '문지기를 믿어라. 포탄은 거기서 막는다.']),
  wave4: one(3, ['radar', '탄도 미사일! 머리 위다!'], ['cmd', '미사일로 받아쳐라. 기관포는 안 듣는다.']),
  wave5: one(3, ['radar', '전부 온다! 셀 수가 없다!'], ['cmd', '마지막이다. 도시를 내주지 마라!']),
  clear: turns(2, 4, ['cmd', '파도를 막았다. 탄을 채워라.'], ['cmd', '좋다. 숨 돌리고 다음을 봐라.']),
  barrage: turns(3, 6, ['radar', '{name}에 포격! 문지기!'], ['radar', '포탄 셋, {name} 쪽이다!']),
  ballistic: turns(3, 7, ['radar', '탄도 미사일 강하! 위를 봐라!'], ['radar', '높은 데서 하나 더 꽂힌다!']),
  hit: turns(2, 6, ['radar', '{name} 피격!'], ['radar', '{name}, 맞았다!']),
  ignite: turns(2, 8, ['fire', '{name}에 불이 났다. 출동한다.'], ['fire', '{name} 화재! 물을 대라!']),
  spread: turns(3, 8, ['fire', '불이 {name}까지 번졌다!'], ['fire', '바람을 탔다! {name}도 탄다!']),
  collapse: turns(3, 3, ['radar', '{name} 붕괴!'], ['cmd', '{name}이 무너졌다. 남은 것을 지켜라!']),
  half: one(3, ['cmd', '방호율이 60% 아래다. 더는 안 된다!']),
  won: one(3, ['radar', '하늘이 비었다. 접촉 없음.'], ['cmd', '도시가 서 있다. 잘했다.']),
  lost: one(3, ['cmd', '도시가 무너진다… 사격 중지.']),
} as const satisfies Record<string, C>;
export type AirCue = keyof typeof AIR_CUES;

/* ---------- 계기 ---------- */
export type ArmState = 'ready' | 'busy' | 'hot' | 'empty';
export interface Arm {
  id: SystemId;
  name: string;
  value: string;
  k: number;
  state: ArmState;
  on: boolean;
}
export interface AirDot {
  /** 보는 쪽이 위인 방위(라디안, 오른쪽이 +)와 거리 0..1 */
  a: number;
  k: number;
  kind: ThreatKind;
  /** 고도 높음: 위에서 꽂히는 것 */
  high: boolean;
}
export interface AirPanel {
  phase: string;
  goal: string;
  guard: { k: number; value: string; low: boolean };
  zones: readonly { zone: Zone; name: string; k: number }[];
  city: string;
  left: string;
  arms: readonly Arm[];
  dots: readonly AirDot[];
  /** 겨눈 위협: 종류·거리·고도 */
  focus: { name: string; line: string; note: string; k: number } | null;
  /** 조준 고리: 락온이나 과열 0..1 */
  gauge: { k: number; lock: boolean } | null;
  lead: Vec3 | null;
  marks: readonly { at: Vec3; label: string; danger: boolean }[];
  alert: string | null;
}
/** 레이더의 바깥 반지름(m)과 원점 */
export const SCOPE = { reach: 900, dots: 18 } as const;
const MARKS = 7;
const farText = (m: number): string => (m >= 1000 ? `${(m / 1000).toFixed(1)}km` : `${Math.round(m)}m`);

export function armOf(g: AirDefense, id: SystemId): Arm {
  const { label } = SYSTEM_TEXT[id];
  const on = g.mode === id;
  if (id === 'missile') {
    const m = g.missile;
    const state: ArmState = m.ready ? 'ready' : m.stock ? 'busy' : 'empty';
    return { id, name: label, value: m.ready || m.stock ? `${m.ready}/${m.stock}` : '없음', k: m.reload > 0 ? 1 - m.reload / AIR.missile.reload : m.ready / AIR.missile.tubes, state, on };
  }
  const b = g[id];
  const full = AIR[id].reload;
  if (b.reload > 0) return { id, name: label, value: '장전', k: 1 - b.reload / full, state: 'busy', on };
  if (!b.mag) return { id, name: label, value: '없음', k: 0, state: 'empty', on };
  // 과열은 막대가, 남은 탄은 숫자가 말한다
  return { id, name: label, value: b.hot ? '과열' : id === 'gun' ? `${b.mag}/${g.gun.stock}` : on || !g.auto ? `${b.mag}` : `자동 ${b.mag}`, k: b.heat / 100, state: b.hot ? 'hot' : 'ready', on };
}
const urgent = (g: AirDefense): Threat[] => g.threats.filter((f) => f.t >= 0).sort((a, b) => g.eta(a) - g.eta(b));

/** 계기판이 적을 것 전부. 화면은 이것만 옮긴다. */
export function panelOf(g: AirDefense): AirPanel {
  const { city, eye, want } = g;
  const near = urgent(g);
  const focus = g.tracked ?? (g.missile.lock ? g.find(g.missile.lock.id) : null) ?? g.focus;
  const wave = AIR_WAVES[g.wave - 1];
  const look = dirFromAngles(want.yaw, want.pitch);
  const marks = [...near].sort((a, b) => (a === focus ? -1 : b === focus ? 1 : 0)).slice(0, MARKS);
  const shell = near.filter((f) => f.kind === 'shell');
  const first = near[0];
  const lock = g.missile.lock?.k ?? 0;
  return {
    phase: g.state === 'won' ? '방호 완료' : g.state === 'lost' ? '방호 실패' : wave && g.state === 'wave' ? `파도 ${wave.no}/${AIR_WAVES.length} · ${wave.name}` : g.wave ? '파도 사이 · 탄 보급' : '사격 준비',
    goal: wave && g.state === 'wave' ? wave.hint : g.wave ? `다음 파도까지 숨을 고르세요 — ${AIR_WAVES[g.wave]?.name ?? ''}` : '북쪽 하늘을 보세요',
    guard: { k: city.guard, value: `${Math.round(city.guard * 100)}%`, low: city.guard < 0.6 },
    zones: (Object.keys(ZONES) as Zone[]).map((zone) => ({ zone, name: ZONES[zone].name, k: city.zone(zone) })),
    city: `건물 ${city.standing}/${city.buildings.length} · 화재 ${city.fires}`,
    left: `남은 공습 ${g.left}`,
    arms: SYSTEMS.map((id) => armOf(g, id)),
    dots: near.slice(0, SCOPE.dots).map((f) => ({ a: -wrapAngle(Math.atan2(eye.x - f.x, eye.z - f.z) - want.yaw), k: Math.min(1, Math.hypot(f.x - eye.x, f.z - eye.z) / SCOPE.reach), kind: f.kind, high: f.y > 160 })),
    focus: focus && {
      name: `${THREAT_TEXT[focus.kind]} · ${city.buildings[focus.goal]!.lot.name}`, line: `${farText(gap(focus, eye))} · 고도 ${Math.round(focus.y)}m`,
      note: g.mode === 'missile' ? (g.missile.lock?.id !== focus.id ? '락온 불가' : lock >= 1 ? '락온 — 발사' : `락온 ${Math.round(lock * 100)}%`) : g.lead(focus) ? (g.mode === 'gate' ? '포신 추적 중' : '고리를 겨누세요') : '사거리 밖',
      k: focus.hp / FOES[focus.kind].hp,
    },
    gauge: g.mode === 'missile' ? { k: lock, lock: lock >= 1 } : { k: g[g.mode].heat / 100, lock: g[g.mode].hot },
    lead: focus && g.mode !== 'missile' && angleOf(sub(focus, eye), look) < 0.7 ? g.lead(focus) : null,
    marks: marks.map((f) => ({ at: { x: f.x, y: f.y, z: f.z }, label: `${THREAT_TEXT[f.kind]} ${farText(gap(f, eye))}`, danger: f === focus })),
    alert: shell.length ? `포격 — ${city.buildings[shell[0]!.goal]!.lot.name} ${g.eta(shell[0]!).toFixed(1)}초` : first && g.eta(first) < 4 ? `${THREAT_TEXT[first.kind]} — ${city.buildings[first.goal]!.lot.name} ${g.eta(first).toFixed(1)}초` : null,
  };
}
/** 결과 카드의 줄 */
export function airStats(r: ReturnType<AirDefense['record']>, won: boolean): readonly (readonly [string, string])[] {
  const time = `${Math.floor(r.sec / 60)}분 ${String(Math.floor(r.sec % 60)).padStart(2, '0')}초`;
  return [
    ['도시 방호율', `${r.guard}%`], ['등급', r.grade], ['남은 건물', `${r.standing}/${r.buildings}`], ['화재', `${r.fires}건`], ['요격', `${r.kills}기`], ['막지 못함', `${r.leaked}기`],
    ['말벌 · 순항', `${r.hornet} · ${r.cruise}`], ['탄도 · 포탄', `${r.ballistic} · ${r.shell}`], ['체계별 요격', `${r.gun}/${r.missile}/${r.gate}`], ['막은 파도', `${won ? r.wave : Math.max(0, r.wave - 1)}/${AIR_WAVES.length}`], ['소요 시간', time],
  ];
}
