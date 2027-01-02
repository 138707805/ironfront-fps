import { clamp, type Vec3 } from './math';
import { CHAFF, DECK_GUN, REPAIR, type Strait } from './naval1';
import { ACTIVE, CHARGE, CONTACT, CONVOY, EEL, type Escort } from './naval2';
import { DEPTH, GOAL, PLUNGE, SONAR, STING, type Route } from './naval3';
import { COUNT, SLBM, type Last } from './naval4';
import { bearingOf, ECHO, far, flat, relative, yawOf, type Echoes, type Spot } from './navalop';

/**
 * 해전 HUD가 그릴 것들. 네 막의 규칙을 같은 모양의 판으로 옮긴다. DOM도 three도 모른다.
 */
export type NavalGame = Strait | Escort | Route | Last;
export interface Meter {
  name: string;
  value: string;
  k: number;
  /** 붉게 알릴 때 */
  low: boolean;
}
export type DotKind = 'foe' | 'boat' | 'frigate' | 'flag' | 'crow' | 'shot' | 'sub' | 'eel' | 'ship' | 'helo' | 'buoy' | 'boss' | 'torp' | 'decoy' | 'riser' | 'spear' | 'goal' | 'rock';
/** a: 뱃머리에서 시계 방향 각, k: 0 가운데 ~ 1 가장자리. null이면 방위만 안다. */
export interface Dot {
  a: number;
  k: number | null;
  kind: DotKind;
}
export interface Arm {
  name: string;
  value: string;
  /** 장전·과열 막대. null이면 없다. */
  k: number | null;
  state: 'ready' | 'wait' | 'empty';
}
export interface Mark {
  at: Vec3;
  label: string;
  kind: 'foe' | 'main' | 'goal' | 'danger';
}
export interface Panel {
  phase: string;
  goal: string;
  meters: Meter[];
  /** range: 바깥 고리의 거리(m), wave: 퍼지는 물결의 반지름 0..1(없으면 null), echoes: 번쩍였다가 사라지는 반향 */
  scope: { kind: 'radar' | 'sonar'; title: string; dots: Dot[]; mode: string; range?: number; wave?: number | null; echoes?: (Dot & { k: number; glow: number })[] };
  arms: Arm[];
  contact: { name: string; line: string; note: string; k: number; state: 'none' | 'weak' | 'good' };
  depth: { m: number; note: string; state: 'high' | 'low' | 'warn' | 'crush' } | null;
  count: { value: string; note: string; hot: boolean } | null;
  marks: Mark[];
  /** 앞질러 겨눌 자리와 지금 쏘면 떨어질 자리 */
  lead: Vec3 | null;
  fall: { at: Vec3; label: string } | null;
  /** 조준선 고리에 차는 것 0..1. null이면 조준선을 감춘다. */
  gauge: number | null;
  /** 급한 위협의 뱃머리 기준 각(시계 방향)과 남은 초 */
  threat: { a: number; eta: number; text: string } | null;
  /** 전투배치의 붉은 등 0..1 */
  lamp?: number;
  /** 속력 텔레그래프의 칸(0 후진 .. 3 전진)과 지금 빠르기, 선단 회피 명령 */
  helm?: { order: number; line: string; note: string; state: 'ready' | 'on' | 'wait' };
}
/** 능동 소나의 반향을 원형 화면의 점으로 옮긴다 */
const echoesOf = (me: Spot & { yaw: number }, { list }: Echoes): NonNullable<Panel['scope']['echoes']> =>
  list.filter((e) => e.wait <= 0).map((e) => ({ a: relative(me, me.yaw, e), k: Math.min(1, flat(e, me) / ECHO.range), kind: e.kind, glow: e.left / ECHO.life }));
const waveOf = (r: number): number | null => (r >= 0 && r < ECHO.range ? r / ECHO.range : null);

export const PHASE_NAME: Readonly<Record<string, string>> = {
  sweep: '레이더 탐지', boats: '고속정 편대', frigates: '호위함', flag: '기함 검은닻',
  listen: '청음', hunter: '첫 번째 늪뱀', pack: '늪뱀 두 척',
  depart: '잠항', picket: '초계망', harbor: '쇠고리 만', identify: '정체 확인',
  count: '발사 저지', breach: '수면 돌파', intercept: '탄도탄 요격', reentry: '재진입',
  clear: '작전 완료',
};
const deg = (yaw: number): string => `${String(bearingOf(yaw)).padStart(3, '0')}°`;
const pct = (k: number): string => `${Math.round(k * 100)}%`;
const arm = (name: string, left: number, wait: number): Arm => ({ name, value: String(left), k: null, state: !left ? 'empty' : wait > 0 ? 'wait' : 'ready' });

function strait(g: Strait): Panel {
  const { me, body, lock, ciws, threat } = g;
  const aim = g.solution();
  const foe = g.focus;
  const target = g.trackAt(lock.track);
  const seen = target ?? foe;
  const boats = g.up.length;
  return {
    phase: PHASE_NAME[g.phase]!, goal: g.phase === 'sweep' ? '레이더가 적 함대를 찾고 있습니다' : g.phase === 'clear' ? '해협이 열렸습니다' : boats ? `적함 ${boats}척을 격침하세요` : '다음 적함이 다가옵니다',
    meters: [{ name: '선체', value: pct(g.hp / 100), k: g.hp / 100, low: g.hp <= 35 }, { name: '침수', value: pct(body.flood), k: body.flood, low: body.flood > 0.55 || body.leaks.length > 1 }, { name: '화재', value: body.fires.length ? `${body.fires.length}곳` : '없음', k: body.fires.length / 3, low: body.fires.length > 0 }],
    scope: { kind: 'radar', title: '레이더 3.2km', mode: g.phase === 'sweep' ? 'sweep' : '', dots: g.blips().map(({ a, k, kind }) => ({ a, k, kind: kind as DotKind })) },
    arms: [
      { name: `주포 ${DECK_GUN.guns}문`, value: g.salvo.left ? '사격' : g.gunT > 0 ? '장전' : '준비', k: 1 - g.gunT / DECK_GUN.reload, state: g.gunT > 0 ? 'wait' : 'ready' },
      { ...arm('대함', g.missiles, 0), k: lock.gauge, state: !g.missiles ? 'empty' : lock.gauge >= 1 ? 'ready' : 'wait' },
      { name: ciws.mode === 'auto' ? 'CIWS 자동' : 'CIWS 수동', value: ciws.hot ? '과열' : String(Math.ceil(ciws.ammo)), k: ciws.heat, state: !ciws.ammo || ciws.hot ? 'empty' : 'ready' },
      { ...arm('채프', g.chaffs, g.chaffT), k: g.chaffT ? 1 - g.chaffT / CHAFF.reload : null },
      { name: '응급수리', value: g.mendT > 0 ? '작업 중' : `${g.repairs}회`, k: g.repairT ? 1 - g.repairT / REPAIR.reload : null, state: !g.repairs && g.mendT <= 0 ? 'empty' : g.repairT > 0 || !body.broken ? 'wait' : 'ready' },
    ],
    contact: !seen ? { name: '표적 없음', line: '조준선을 적함에 맞추세요', note: '', k: 0, state: 'none' } : {
      name: target ? g.trackName(lock.track) : foe!.name, line: `${deg(yawOf(me, seen))} · ${far(flat(seen, me))}`,
      note: lock.gauge >= 1 ? '락온 완료' : target ? `락온 ${pct(lock.gauge)}` : '락온 대기', k: lock.gauge, state: lock.gauge >= 1 ? 'good' : 'weak',
    },
    depth: null, count: null,
    marks: [
      ...g.crows.filter((c) => !c.lure && c.t >= 0).map((c): Mark => ({ at: c, label: `미사일 ${far(flat(c, me))}`, kind: 'danger' })),
      ...g.up.map((f): Mark => ({ at: { x: f.x, y: f.kind === 'boat' ? 6 : 13, z: f.z }, label: `${f.name} ${far(flat(f, me))}`, kind: f === foe || f.id === target?.id ? 'main' : 'foe' })),
    ],
    lead: foe ? g.lead(foe) : null, fall: { at: { x: aim.x, y: aim.id ? 5 : 1, z: aim.z }, label: `${aim.sec.toFixed(1)}초` }, gauge: lock.gauge,
    threat: threat && { a: relative(me, g.aim.yaw, threat), eta: threat.eta, text: `적 미사일 ${deg(yawOf(me, threat))} · ${threat.eta.toFixed(1)}초` }, lamp: g.quarters.light,
  };
}

function escort(g: Escort): Panel {
  const { me, body, contact, incoming, helo, convoy } = g;
  const afloat = g.afloat.length;
  const solid = !!contact && contact.conf >= CONTACT.solid;
  const near = !!contact && flat(contact.at, me) < CHARGE.reach && g.racks > 0;
  return {
    phase: PHASE_NAME[g.phase]!, goal: g.phase === 'clear' ? '선단이 안전합니다' : incoming ? '어뢰를 막으세요 · 기만 로켓 회피' : solid ? (near ? '바로 아래입니다. 폭뢰를 떨어뜨리세요' : '접촉이 잡혔습니다. 어뢰를 쏘세요') : contact ? '헬기나 능동 소나로 위치를 좁히세요' : '속도를 줄이고 물속 소리를 들으세요',
    meters: [{ name: '선체', value: pct(g.hp / 100), k: g.hp / 100, low: g.hp <= 35 }, { name: '침수', value: pct(body.flood), k: body.flood, low: body.flood > 0.55 || body.leaks.length > 1 }, { name: '선단', value: `${afloat}/${CONVOY.slots.length}척`, k: afloat / CONVOY.slots.length, low: afloat < CONVOY.slots.length }],
    scope: { kind: 'sonar', title: g.mode === 'passive' ? '수동 소나 · 은신' : g.exposed > 0 ? `위치 노출 ${Math.ceil(g.exposed)}초` : '능동 소나', mode: g.mode, range: ECHO.range, wave: waveOf(g.wave), echoes: echoesOf(me, g.echoes), dots: g.blips().map(({ a, k, kind }) => ({ a, k, kind: kind as DotKind })) },
    arms: [
      { name: '어뢰·폭뢰', value: `${g.torps}·${g.racks}`, k: null, state: !g.torps && !g.racks ? 'empty' : solid && (near || g.torps) ? 'ready' : 'wait' },
      { ...arm('로켓', g.rockets, g.rocketT), state: !g.rockets ? 'empty' : g.rocketT <= 0 && (g.incoming || solid) ? 'ready' : 'wait' },
      { name: '헬기', value: { deck: helo.t > 0 ? '정비' : `${helo.trips}회`, out: '출격', dip: '청음', back: '복귀' }[helo.step], k: null, state: !helo.trips && helo.step === 'deck' ? 'empty' : helo.step === 'deck' && helo.t <= 0 ? 'ready' : 'wait' },
      arm('기만', g.decoys, 0),
      { name: '능동소나', value: g.pingT > 0 ? '충전' : '준비', k: 1 - g.pingT / ACTIVE.reload, state: g.pingT > 0 ? 'wait' : 'ready' },
    ],
    contact: !contact ? { name: '접촉 없음', line: '물속 소리를 듣는 중', note: g.hush > 0.8 ? '조용함' : '내 소음이 큽니다', k: 0, state: 'none' } : {
      name: contact.name, line: `${deg(yawOf(me, contact.at))} · ${contact.ranged ? `${solid ? '' : '약 '}${far(flat(contact.at, me))}` : '거리 모름'}`,
      note: `신뢰도 ${pct(contact.conf)}`, k: contact.conf, state: solid ? 'good' : 'weak',
    },
    depth: null, count: null,
    marks: [
      ...g.eels.filter((e) => !e.lure).slice(0, 3).map((e): Mark => ({ at: { x: e.x, y: 2, z: e.z }, label: `어뢰 ${far(flat(e, me))}`, kind: 'danger' })),
      ...[...g.contacts.values()].filter((c) => c.ranged).map((c): Mark => ({ at: { x: c.at.x, y: 3, z: c.at.z }, label: `${c.name} ${pct(c.conf)}`, kind: c === contact ? 'main' : 'foe' })),
      ...(flat(g.station, me) > 260 && g.phase !== 'clear' ? [{ at: { x: g.station.x, y: 4, z: g.station.z }, label: `호위 위치 ${far(flat(g.station, me))}`, kind: 'goal' } as Mark] : []),
      ...g.ships.filter((s) => s.sink < 0 && s.hp < CONVOY.hp).map((s): Mark => ({ at: { x: s.x, y: 24, z: s.z }, label: `${s.name} 손상`, kind: 'goal' })),
    ],
    lead: null, fall: null, gauge: null,
    threat: incoming && { a: relative(me, g.aim.yaw, incoming), eta: incoming.gap / EEL.speed, text: `어뢰 접근! ${deg(yawOf(me, incoming))} · ${incoming.name} ${far(incoming.gap)}` },
    lamp: g.quarters.light,
    helm: { order: g.order, line: `${Math.round(me.v * 1.94)}노트`, note: convoy.evade ? `선단 회피 ${Math.ceil(convoy.evade)}초` : convoy.wait ? `회피 대기 ${Math.ceil(convoy.wait)}초` : '선단 회피 준비', state: convoy.evade ? 'on' : convoy.wait ? 'wait' : 'ready' },
  };
}

const LANES: Readonly<Record<string, string>> = { depart: '조용히 북쪽으로 나아가세요', picket: '초계망을 지나 만으로 들어가세요', harbor: '전략잠수함을 찾으세요', identify: '뱃머리를 향한 채 천천히 다가가세요', clear: '전략잠수함을 확인했습니다' };
function route(g: Route): Panel {
  const { me } = g;
  const { y } = me;
  const hunter = g.active.map((h) => ({ h, d: flat(h, me) })).sort((a, b) => a.d - b.d)[0];
  // 앞이 안 보이는 물속: 적함의 자리는 반향이 남아 있는 동안에만 안다
  const lit = g.echoes.list.filter((e) => e.wait <= 0 && (e.kind === 'foe' || e.kind === 'eel'));
  const fix = lit.find((e) => e.name === hunter?.h.name);
  const { danger } = g;
  const seek = g.phase === 'harbor' || g.phase === 'identify';
  const hot = g.active.find((h) => h.state === 'hunt');
  return {
    phase: PHASE_NAME[g.phase]!, goal: LANES[g.phase]!,
    meters: [{ name: '선체', value: pct(g.hp / 100), k: g.hp / 100, low: g.hp <= 35 }, { name: '전지', value: pct(g.battery / 100), k: g.battery / 100, low: g.battery < 25 }, { name: '발각', value: pct(g.detect / 100), k: g.detect / 100, low: g.detect > 60 }],
    scope: { kind: 'sonar', title: g.exposed > 0 ? `위치 노출 ${Math.ceil(g.exposed)}초` : g.crash.left ? '긴급 잠항' : g.quiet ? '수동 소나 · 무음' : '수동 소나 · 소음', mode: g.exposed > 0 ? 'active' : 'passive', range: ECHO.range, wave: waveOf(g.wave), echoes: echoesOf(me, g.echoes), dots: [...g.blips(ECHO.range).map(({ a, k, kind }) => ({ a, k, kind: kind as DotKind })), { a: relative(me, me.yaw, g.goal), k: Math.min(1, flat(g.goal, me) / ECHO.range), kind: 'goal' }] },
    arms: [
      { ...arm('어뢰', g.torps, 0), state: !g.torps ? 'empty' : g.led ? 'wait' : 'ready' },
      arm('기만', g.puppetsLeft, 0),
      { name: '긴급잠항', value: g.crash.left ? '잠항' : g.crash.reload > 0 ? '충전' : '준비', k: 1 - g.crash.reload / PLUNGE.reload, state: g.crash.reload > 0 ? 'wait' : 'ready' },
      { name: '속력', value: `${Math.round(me.v * 1.94)}노트`, k: g.noise, state: g.quiet ? 'ready' : 'empty' },
      { name: '능동소나', value: g.pingT > 0 ? '충전' : '준비', k: 1 - g.pingT / SONAR.reload, state: g.pingT > 0 ? 'wait' : 'ready' },
    ],
    contact: seek ? { name: '전략잠수함', line: `${deg(yawOf(me, GOAL.boss))} · ${far(flat(GOAL.boss, me))}`, note: `정체 확인 ${pct(g.scan)}`, k: g.scan, state: g.sighting ? 'good' : 'weak' }
      : hunter && hunter.d < 1100 ? { name: hunter.h.name, line: `${deg(yawOf(me, fix ?? hunter.h))} · ${fix ? far(flat(fix, me)) : '거리 모름'}`, note: hunter.h.state === 'hunt' ? '추적 중' : '초계 중', k: clamp(1 - hunter.d / 1100, 0, 1), state: hunter.h.state === 'hunt' ? 'good' : 'weak' }
        : { name: '접촉 없음', line: `목표까지 ${far(flat(g.goal, me))}`, note: '', k: 0, state: 'none' },
    depth: { m: Math.round(y), note: y > DEPTH.crush ? '압괴 심도' : y > DEPTH.warn ? '한계 접근' : g.below ? '약층 아래' : y < DEPTH.snorkel ? '충전 중' : '약층 위', state: y > DEPTH.crush ? 'crush' : y > DEPTH.warn ? 'warn' : g.below ? 'low' : 'high' },
    count: null,
    marks: [
      ...lit.slice(0, 6).map((e): Mark => ({ at: { x: e.x, y: e.kind === 'eel' ? -y : -3, z: e.z }, label: `${e.name} ${far(flat(e, me))}`, kind: e.kind === 'eel' ? 'danger' : 'main' })),
      { at: seek ? { ...g.goal, y: -GOAL.boss.y + 14 } : { x: g.goal.x, y: -y, z: g.goal.z }, label: `${seek ? '정박지' : '항로'} ${far(flat(g.goal, me))}`, kind: 'goal' },
    ],
    lead: null, fall: null, gauge: g.phase === 'identify' ? g.scan : 0,
    threat: danger ? { a: relative(me, g.aim.yaw, danger), eta: danger.dist / STING.speed, text: `어뢰 접근! ${deg(yawOf(me, danger))} · ${far(danger.dist)}` } : hot ? { a: relative(me, g.aim.yaw, hot), eta: 9, text: `${hot.name} 추적 중 · ${deg(yawOf(me, hot))}` } : g.charges.length ? { a: 0, eta: 4, text: '폭뢰 투하 · 깊이를 바꾸세요' } : null, lamp: g.quarters.light,
  };
}

function last(g: Last): Panel {
  const { me, boss, prey } = g;
  if (g.under) {
    const eel = g.eels.filter((e) => !e.lure).sort((a, b) => flat(a, me) - flat(b, me))[0];
    const { led } = g;
    return {
      phase: PHASE_NAME[g.phase]!, goal: `발사관 ${g.tubesLeft}문을 어뢰로 부수세요`,
      meters: [{ name: '선체', value: pct(g.hp / 100), k: g.hp / 100, low: g.hp <= 35 }, { name: '발사관', value: `${g.tubesLeft}/3문`, k: g.tubesLeft / 3, low: true }],
      scope: { kind: 'sonar', title: '소나 900m', mode: 'passive', dots: g.blips().map(({ a, k, kind }) => ({ a, k, kind: kind as DotKind })) },
      arms: [{ ...arm('어뢰', g.torps, 0), state: !g.torps ? 'empty' : led ? 'wait' : 'ready' }, arm('기만', g.luresLeft, 0)],
      contact: { name: '깊은왕관', line: `${deg(yawOf(me, boss))} · ${far(flat(boss, me))}`, note: led ? `어뢰 유도 ${far(flat(led, boss))}` : '발사관까지 유도하세요', k: led ? clamp(1 - flat(led, boss) / 700, 0, 1) : 0, state: led ? 'good' : 'weak' },
      depth: { m: Math.round(me.y), note: '발사 심도', state: 'high' },
      count: { value: `${String(Math.floor(Math.ceil(g.left) / 60)).padStart(2, '0')}:${String(Math.ceil(g.left) % 60).padStart(2, '0')}`, note: 'SLBM 발사까지', hot: g.left <= COUNT.half },
      marks: [...(eel ? [{ at: eel, label: `어뢰 ${far(flat(eel, me))}`, kind: 'danger' } as Mark] : []), ...[0, 1, 2].filter((i) => boss.tubes[i]).map((i): Mark => ({ at: g.tube(i), label: `발사관 ${i + 1}`, kind: i === boss.tubes.indexOf(true) ? 'main' : 'foe' }))],
      lead: null, fall: null, gauge: 0,
      threat: eel && flat(eel, me) < 620 ? { a: relative(me, me.yaw, eel), eta: flat(eel, me) / 27, text: `적 어뢰 · ${far(flat(eel, me))} · 기만기` } : null, lamp: g.quarters.light,
    };
  }
  const lead = prey && g.lead(prey);
  const falling = g.phase === 'reentry';
  const open = prey ? Math.max(0, SLBM.out - prey.t) : 0;
  return {
    phase: PHASE_NAME[g.phase]!, goal: { breach: '수면을 뚫고 솟습니다. 조준을 준비하세요', intercept: `떠오르는 탄 ${g.flying.length}발을 요격하세요`, reentry: '탄두가 떨어지고 있습니다' }[g.phase as string] ?? '모두 막았습니다',
    meters: [{ name: '요격 제원', value: pct(g.track.k), k: g.track.k, low: false }, { name: '남은 탄', value: `${g.flying.length}발`, k: g.risers.length ? g.flying.length / g.risers.length : 0, low: g.flying.length > 0 }],
    scope: { kind: 'radar', title: '방공 레이더', mode: '', dots: g.blips().map(({ a, k, kind }) => ({ a, k, kind: kind as DotKind })) },
    arms: [{ ...arm('요격', g.spearsLeft, 0), k: g.track.k, state: !g.spearsLeft ? 'empty' : g.track.k >= 0.72 ? 'ready' : 'wait' }],
    contact: prey ? { name: `탄도탄 ${prey.id}`, line: `${prey.state === 'boost' ? '추진 단계' : '중간 단계'} · 고도 ${far(prey.y)}`, note: lead ? `명중까지 ${lead.eta.toFixed(1)}초` : '요격 창이 닫혔습니다', k: g.track.k, state: g.track.k >= 0.72 ? 'good' : 'weak' } : { name: falling ? '탄두' : '표적 없음', line: falling ? '재진입 · 요격 창이 닫혔습니다' : '수평선을 살피세요', note: '', k: 0, state: 'none' },
    depth: null,
    count: prey ? { value: `${open.toFixed(1)}초`, note: '요격 창', hot: open < 7 } : null,
    marks: g.risers.filter((r) => !falling && (r.state === 'boost' || r.state === 'mid')).map((r): Mark => ({ at: r, label: `탄도탄 ${far(r.y)}`, kind: r === prey ? 'main' : 'foe' })),
    lead: lead ?? null, fall: null, gauge: g.track.k, threat: null, lamp: g.quarters.light,
  };
}
export const panelOf = (g: NavalGame): Panel => (g.act === 1 ? strait(g) : g.act === 2 ? escort(g) : g.act === 3 ? route(g) : last(g));
