import type { Cue, Say } from './modernradio';
import { clamp, wrapAngle } from './math';

/**
 * 현대전 해전 「심연의 봉쇄선」 네 막의 공통부: 막의 이름표와 이야기, 방위, 배의 내구, 어뢰의 키.
 * 배·무기·지명은 모두 이 세계의 것이다. 규칙은 막마다 naval1~naval4에 있다.
 */
export const NAVAL_TITLE = '심연의 봉쇄선';
export type NavalAct = 1 | 2 | 3 | 4;
export type NavalId = `naval-op-${NavalAct}`;
export interface NavalOp {
  act: NavalAct;
  id: NavalId;
  no: string;
  title: string;
  /** 때와 자리, 걸리는 시간 */
  place: string;
  span: string;
  /** 카드의 한 줄 */
  about: string;
  brief: readonly string[];
  goal: string;
  /** 이겼을 때와, 진 까닭마다의 한 줄 */
  win: string;
  lose: Readonly<Record<string, string>>;
}
export const NAVAL_OPS: readonly NavalOp[] = [
  {
    act: 1, id: 'naval-op-1', no: '해전 제1막', title: '해협 돌파', place: '새벽 · 검은목 해협', span: '3~4분',
    about: '구축함 「새벽별」의 함교에서 주포와 대함 미사일로 봉쇄 함대를 뚫습니다.',
    brief: ['아이언크라운 함대가 검은목 해협을 막았습니다. 연료를 실은 수송선단은 이 길로만 지나갑니다.', '구축함 「새벽별」이 앞장서 고속정과 호위함을 걷어 내고, 봉쇄 기함 「검은닻」을 물리칩니다.', '레이더로 찾고, 락온하고, 여러 발을 함께 쏘세요. 적 미사일은 근접포와 채프로 막습니다.'],
    goal: '봉쇄 함대를 걷어 내고 해협을 빠져나가세요', win: '검은닻이 가라앉았습니다. 수송선단이 해협으로 들어옵니다. 그런데 물 밑에서 낯선 소리가 잡힙니다.',
    lose: { hull: '「새벽별」을 잃었습니다. 미사일이 오면 채프부터 뿌리세요.', flood: '물이 차올라 배가 기울었습니다. 연달아 맞지 않게 막으세요.' },
  },
  {
    act: 2, id: 'naval-op-2', no: '해전 제2막', title: '물 밑의 그림자', place: '한낮 · 갈매기 여울 앞바다', span: '3~4분',
    about: '수송선단 밑으로 파고드는 적 잠수함을 소나와 헬기로 찾아 가라앉힙니다.',
    brief: ['선단이 해협을 지나자 아이언크라운 잠수함 「늪뱀」 세 척이 뒤따라 들어왔습니다.', '수동 소나는 들키지 않지만 방위만 알려 줍니다. 능동 소나는 거리까지 짚지만 내 자리도 드러납니다.', '접촉의 신뢰도가 차면 어뢰를 쏘고, 바로 위에서는 폭뢰를 떨어뜨리세요. 헬기의 물속 소나가 가장 정확합니다.'],
    goal: '적 잠수함 세 척을 가라앉혀 수송선단을 지키세요', win: '세 척을 모두 잡았습니다. 마지막 잠수함의 항해 기록에 전략잠수함의 정박지가 적혀 있었습니다.',
    lose: { convoy: '수송선 두 척을 잃어 선단이 흩어졌습니다. 선단 곁을 지키며 소나를 쓰세요.', hull: '「새벽별」을 잃었습니다. 어뢰가 오면 기만기를 던지고 크게 꺾으세요.' },
  },
  {
    act: 3, id: 'naval-op-3', no: '해전 제3막', title: '소리 없는 항로', place: '밤 · 쇠고리 만, 물 밑 120m', span: '3~4분',
    about: '잠수함 「은빛고래」로 초계망을 지나 적 전략잠수함을 찾아냅니다.',
    brief: ['정박지는 쇠고리 만 안쪽입니다. 수상함이 갈 수 없어 잠수함 「은빛고래」가 홀로 들어갑니다.', '잠망경 깊이 밑으로 내려가면 앞이 거의 보이지 않습니다. 수동 소나의 방위선을 따라가고, 거리가 필요하면 능동 소나를 쏘세요. 대신 적도 그 소리를 듣고 어뢰를 쏩니다.', '느리게, 깊게 가세요. 120m의 수온약층 밑에서는 위의 소나가 잘 듣지 못합니다. 260m보다 깊으면 선체가 찌그러집니다.', '들키면 폭뢰가 떨어집니다. 긴급잠항으로 깊이를 바꾸고, 기만기로 따돌리고, 길을 막는 구축함은 유선 어뢰로 잡으세요.'],
    goal: '쇠고리 만의 전략잠수함을 찾아 정체를 확인하세요', win: '전략잠수함 「깊은왕관」을 확인했습니다. 발사관이 열리고 있습니다. 남은 시간이 없습니다.',
    lose: { hull: '「은빛고래」가 돌아오지 못했습니다. 폭뢰가 떨어지면 깊이부터 바꾸세요.', crush: '압괴 심도를 넘어 선체가 찌그러졌습니다. 260m보다 얕게 머무르세요.', power: '전지가 바닥나 멈춰 섰습니다. 속도를 줄이고, 얕은 곳에서 충전하세요.' },
  },
  {
    act: 4, id: 'naval-op-4', no: '해전 제4막', title: '마지막 카운트다운', place: '새벽 · 쇠고리 만', span: '2~3분',
    about: '잠수함발사탄도미사일(SLBM)을 물속에서 막고, 놓치면 하늘에서 요격합니다.',
    brief: ['「깊은왕관」이 잠수함발사탄도미사일(SLBM) 세 발을 쏘려 합니다. 발사까지 90초입니다.', '「은빛고래」의 유선 어뢰로 발사관을 부수세요. 한 발에 하나씩 멈춥니다. 셋을 다 부수면 끝입니다.', '남은 탄은 물 밖으로 솟습니다. 방공 구축함 「하늘방패」가 요격 미사일 「번개창」으로 올라가는 탄을 떨어뜨립니다.'],
    goal: '발사를 막고, 떠오른 탄은 모두 요격하세요', win: '마지막 탄까지 멈췄습니다. 봉쇄선은 무너졌고, 수송선단은 새벽 항구에 닿았습니다.',
    lose: { impact: '탄두가 떨어졌습니다. 물 위로 솟은 직후, 올라가는 동안에 쏘세요.', hull: '「은빛고래」를 잃었습니다. 어뢰가 오면 기만기부터 쓰세요.' },
  },
];
export const isNavalId = (id: string | null | undefined): id is NavalId => NAVAL_OPS.some((o) => o.id === id);
export const navalOf = (act: NavalAct): NavalOp => NAVAL_OPS[act - 1]!;
export const nextNaval = (act: NavalAct): NavalAct | null => (act < 4 ? ((act + 1) as NavalAct) : null);

/* ---------- 방위 ---------- */
export interface Spot {
  x: number;
  z: number;
}
/** 뱃머리가 yaw일 때 앞으로 d만큼 */
export const ahead = (p: Spot, yaw: number, d: number): Spot => ({ x: p.x - Math.sin(yaw) * d, z: p.z - Math.cos(yaw) * d });
export const flat = (a: Spot, b: Spot): number => Math.hypot(a.x - b.x, a.z - b.z);
/** from에서 to를 보는 각 (yaw와 같은 기준) */
export const yawOf = (from: Spot, to: Spot): number => Math.atan2(from.x - to.x, from.z - to.z);
/** 북쪽을 0으로 시계 방향 0..359도. 레이더와 소나의 눈금. */
export const bearingOf = (yaw: number): number => (Math.round((-yaw * 180) / Math.PI) % 360 + 360) % 360;
/** 뱃머리에서 본 시계 방향 각. 원형 화면의 점을 놓을 때 쓴다. */
export const relative = (from: Spot, heading: number, to: Spot): number => -wrapAngle(yawOf(from, to) - heading);
export const far = (m: number): string => (m >= 1000 ? `${(m / 1000).toFixed(1)}km` : `${Math.round(m)}m`);
/** want 쪽으로 한 번에 max(라디안)까지만 튼다 */
export const swing = (yaw: number, want: number, max: number): number => wrapAngle(yaw + clamp(wrapAngle(want - yaw), -max, max));

/* ---------- 배의 몸 ---------- */
export const HULL = {
  max: 100,
  /** 구멍 하나가 1초에 들이는 물, 막는 데 걸리는 시간, 다 막은 뒤 퍼내는 빠르기 */
  leak: 0.012, seal: 15, pump: 0.007,
  /** 불 하나가 스스로 꺼지기까지, 번지기 전의 여유(초), 번진 뒤 1초에 갉는 선체 */
  blaze: 26, smolder: 6, burn: 0.4,
} as const;
/** 내구도와 침수, 화재. 물이 1까지 차도 가라앉는다. */
export class Body {
  hp: number = HULL.max;
  flood = 0;
  /** 구멍마다 막힐 때까지 남은 시간 */
  leaks: number[] = [];
  /** 불마다 스스로 꺼질 때까지 남은 시간 */
  fires: number[] = [];
  hit(n: number, holes = 0, fires = 0): void {
    this.hp = Math.max(0, this.hp - n);
    for (let i = 0; i < holes; i++) this.leaks.push(HULL.seal);
    for (let i = 0; i < fires; i++) this.fires.push(HULL.blaze);
  }
  /** 손볼 곳이 있는지 */
  get broken(): boolean {
    return this.fires.length + this.leaks.length > 0 || this.flood > 0 || this.hp < HULL.max;
  }
  step(dt: number): void {
    this.hp = Math.max(0, this.hp - this.fires.filter((t) => t < HULL.blaze - HULL.smolder).length * HULL.burn * dt);
    this.fires = this.fires.map((t) => t - dt).filter((t) => t > 0);
    this.flood = clamp(this.flood + (this.leaks.length ? this.leaks.length * HULL.leak : -HULL.pump) * dt, 0, 1);
    this.leaks = this.leaks.map((t) => t - dt).filter((t) => t > 0);
  }
  get lost(): 'hull' | 'flood' | null {
    return this.hp <= 0 ? 'hull' : this.flood >= 1 ? 'flood' : null;
  }
}

/* ---------- 전투배치 ---------- */
/** 붉은 등이 가라앉는 시간(초)과 발령 중에 남는 밝기, 경종을 다시 울리기까지 */
export const QUARTERS = { fade: 8, rest: 0.14, again: 12 } as const;
/** 전투배치: 첫 접촉과 피격 때 경종이 울리고 붉은 등이 켜졌다가 서서히 가라앉는다 */
export class Quarters {
  on = false;
  /** 마지막으로 발령한 때. 아직이면 -1 */
  at = -1;
  /** 붉은 등의 밝기 0..1 */
  light = 0;
  /** 발령한다. 방금 울렸으면 등만 다시 켜고 false. */
  call(time: number): boolean {
    this.light = 1;
    if (this.on && time - this.at < QUARTERS.again) return false;
    Object.assign(this, { on: true, at: time });
    return true;
  }
  step(dt: number): void {
    this.light = Math.max(this.on ? QUARTERS.rest : 0, this.light - dt / QUARTERS.fade);
  }
  /** 배치를 푼다 */
  stand(): void {
    Object.assign(this, { on: false, light: 0 });
  }
}

/* ---------- 능동 소나의 반향 ---------- */
/** 반향이 번쩍였다가 사라지기까지(초). 원형 화면의 바깥 고리(m)는 500·1000·1500m 세 고리의 끝이다. */
export const ECHO = { life: 7, range: 1500 } as const;
export type EchoKind = 'sub' | 'eel' | 'ship' | 'foe' | 'buoy' | 'boss' | 'rock';
export interface Echo extends Spot {
  kind: EchoKind;
  name?: string;
  /** 물결이 닿기까지, 닿은 뒤 남은 밝기의 시간 */
  wait: number;
  left: number;
}
/** 능동 소나의 물결이 닿은 것들. 닿은 그때의 자리만 남고 서서히 흐려진다. */
export class Echoes {
  list: Echo[] = [];
  /** speed: 물결의 빠르기, range: 닿는 거리 */
  ping(from: Spot, speed: number, range: number, things: readonly (Spot & { kind: EchoKind; name?: string })[]): void {
    this.list = things.map(({ x, z, kind, name }) => ({ x, z, kind, name, wait: flat(from, { x, z }) / speed, left: ECHO.life })).filter((e) => e.wait * speed <= range);
  }
  /** 이번에 물결이 닿은 것들을 돌려준다 */
  step(dt: number): Echo[] {
    const lit = this.list.filter((e) => e.wait > 0 && (e.wait -= dt) <= 0);
    this.list = this.list.filter((e) => e.wait > 0 || (e.left -= dt) > 0);
    return lit;
  }
}

/** 네 막의 규칙이 함께 갖추는 모양. 화면과 검증 훅은 이것만 안다. */
export interface NavalRules {
  readonly act: NavalAct;
  time: number;
  phase: string;
  failed: string | null;
  readonly over: boolean;
  hp: number;
  events: { t: string }[];
  step(dt: number): void;
  damage(n: number): void;
  /** 국면을 건너뛴다. 모르는 이름이면 false. */
  jump(phase: string): boolean;
  record(): Record<string, number>;
}

/* ---------- 무전 ---------- */
/** 화자: 함장(나), 전투정보실, 소나실, 헬기, 함대 지휘 */
export const NAVAL_VOICES = { me: '함장', cic: '전투정보실', sonar: '소나실', helo: '쇠제비', fleet: '함대 지휘' } as const;
export type NavalVoice = keyof typeof NAVAL_VOICES;
export type NavalSay = Say<NavalVoice>;
type C = Cue<NavalVoice>;
const one = (rank: C['rank'], ...lines: (readonly [NavalVoice, string])[]): C => ({ rank, sets: [lines] });
const turns = (rank: C['rank'], gap: number, ...lines: (readonly [NavalVoice, string])[]): C => ({ rank, gap, sets: lines.map((l) => [l]) });
/** {b} 방위, {r} 거리, {n} 수, {name} 이름은 부를 때 채운다 */
export const NAVAL_CUES = {
  /* 1막 */
  strait: one(2, ['fleet', '새벽별, 해협 입구다. 선단이 뒤에 있다.'], ['me', '새벽별, 전투 배치. 앞장선다.']),
  sweep: one(2, ['cic', '레이더 접촉. 방위 {b}, 거리 {r}.']),
  quarters: turns(3, 8, ['me', '전투배치! 전 승조원 전투배치!'], ['cic', '전투배치! 손상 통제반 대기!']),
  boats: one(3, ['cic', '고속정 네 척, 빠르게 다가온다!'], ['me', '주포 준비. 앞을 보고 쏴라.']),
  frigates: one(3, ['cic', '호위함 두 척. 근접포가 있다.'], ['me', '한 발로는 안 된다. 함께 쏜다.']),
  flag: one(3, ['cic', '봉쇄 기함 검은닻이다!'], ['me', '남은 것을 다 쏟아부어라.']),
  inbound: turns(3, 5, ['cic', '적 미사일! 방위 {b}!'], ['cic', '또 온다! 방위 {b}! 채프!'], ['cic', '미사일 접근! 근접포 사격!']),
  locked: turns(1, 6, ['cic', '락온. {name}.'], ['cic', '사격 제원 끝. 쏠 수 있다.']),
  fired: turns(1, 3, ['me', '대함 미사일 발사!'], ['me', '한 발 더!']),
  stopped: turns(2, 6, ['cic', '우리 미사일이 막혔다. 함께 쏴라.'], ['cic', '적 근접포에 걸렸다!']),
  decoyed: turns(2, 4, ['cic', '채프를 물었다. 빗나간다.'], ['cic', '미사일이 헛것을 쫓는다.']),
  splashed: turns(2, 4, ['cic', '적 미사일 격추!'], ['cic', '하나 떨어뜨렸다.']),
  sunk: turns(2, 2, ['cic', '{name} 침몰. 남은 배 {n}.'], ['cic', '명중! {name} 가라앉는다.']),
  hit: turns(3, 4, ['cic', '피격! 손상 통제반 앞으로!'], ['cic', '물이 샌다! 구멍을 막아라!']),
  ablaze: turns(3, 6, ['cic', '화재 발생! 불을 꺼라!'], ['cic', '격실에 불과 물! 응급수리반!']),
  mending: turns(2, 3, ['me', '응급수리반 투입. 불부터 꺼라.'], ['cic', '펌프 돌립니다. 물을 뺍니다.']),
  mended: turns(2, 3, ['cic', '불 껐습니다. 구멍도 막았습니다.'], ['cic', '응급수리 끝. 계속 싸울 수 있다.']),
  strait_clear: one(3, ['cic', '검은닻 침묵. 해협이 열렸다.'], ['fleet', '선단, 해협 진입. 잘했다.'], ['sonar', '함장님, 물 밑에서 소리가 납니다.']),
  /* 2막 */
  escort: one(2, ['sonar', '소나실, 듣고 있습니다.'], ['fleet', '선단은 속도를 못 낸다. 곁을 지켜라.']),
  whisper: turns(2, 8, ['sonar', '방위 {b}, 스크루 소리.'], ['sonar', '희미한 접촉. 방위 {b}.']),
  ping: turns(2, 5, ['sonar', '능동 소나 쏩니다. 들킵니다!'], ['sonar', '반향 확인! 거리 {r}.']),
  noping: turns(1, 6, ['sonar', '반향 없습니다. 더 가까이 가야 합니다.']),
  helo: turns(2, 3, ['helo', '쇠제비, 이함. 접촉점으로 간다.'], ['helo', '쇠제비, 다시 나간다.']),
  dip: turns(2, 3, ['helo', '소나 내린다. 조용히.'], ['helo', '호버링. 소나 내렸다.']),
  fix: turns(3, 6, ['helo', '바로 밑에 있다! 유도한다!'], ['helo', '잡았다. 어뢰 보내라!']),
  nofix: turns(1, 6, ['helo', '여기엔 없다. 돌아간다.']),
  torp: turns(1, 3, ['me', '어뢰 발사!'], ['me', '어뢰, 보내라.']),
  foiled: turns(2, 4, ['sonar', '적이 기만기를 썼습니다. 어뢰가 헛돕니다.'], ['sonar', '빗나갔습니다. 헬기로 이끌어야 합니다.']),
  charges: turns(1, 3, ['me', '폭뢰 투하!'], ['me', '바로 밑이다. 폭뢰!']),
  hostile: turns(3, 5, ['sonar', '어뢰 음 청취! 방위 {b}!'], ['sonar', '적 어뢰! 방위 {b}, 회피!']),
  exposed: turns(3, 6, ['sonar', '핑을 쐈습니다. 적도 우리를 들었습니다!'], ['sonar', '위치가 드러났습니다. 어뢰를 조심하세요!']),
  rocket: turns(2, 3, ['me', '대잠 로켓 발사!'], ['me', '로켓, 어뢰 앞을 막아라!']),
  stopfish: turns(3, 3, ['sonar', '어뢰 음 소멸. 요격했습니다!'], ['sonar', '적 어뢰 폭발! 하나 막았습니다!']),
  evade: turns(3, 3, ['me', '선단, 지그재그로 흩어져라!'], ['fleet', '선단 회피 기동. 꽉 잡아라!']),
  evaded: turns(2, 4, ['fleet', '어뢰가 배꼬리로 지나갔다!'], ['fleet', '피했다! 아슬아슬했다!']),
  lured: turns(2, 4, ['sonar', '어뢰가 기만기를 쫓습니다.'], ['sonar', '빗나갔습니다!']),
  shiphit: turns(3, 3, ['fleet', '수송선 피격! 아직 떠 있다!'], ['fleet', '선단이 맞고 있다! 막아라!']),
  shiplost: turns(3, 2, ['fleet', '수송선을 잃었다…']),
  subdown: turns(3, 2, ['sonar', '압괴음 청취. 격침입니다. 남은 {n}척.'], ['sonar', '선체 깨지는 소리. 잡았습니다.']),
  pack: one(3, ['sonar', '접촉 둘 더! 선단을 끼고 있습니다!'], ['me', '쇠제비 준비. 하나씩 잡는다.']),
  escort_clear: one(3, ['sonar', '바다가 조용합니다. 접촉 없음.'], ['fleet', '잠수함 잔해에서 해도를 건졌다.'], ['fleet', '은빛고래, 네 차례다.']),
  /* 3막 */
  slip: one(2, ['fleet', '은빛고래, 여기서부터는 교신이 없다.'], ['me', '무음 항해. 숨소리도 죽여라.']),
  picket: one(2, ['sonar', '초계 구축함입니다. 능동 소나를 씁니다.'], ['me', '약층 밑으로 내려간다.']),
  plane: turns(2, 6, ['sonar', '초계기 소리. 청음 부표가 떨어집니다.'], ['sonar', '머리 위에 초계기입니다.']),
  layer: turns(1, 15, ['sonar', '수온약층 통과. 위가 조용해졌습니다.']),
  loud: turns(2, 7, ['sonar', '우리 소리가 큽니다. 속도를 줄이세요.'], ['sonar', '위에서 듣고 있습니다.']),
  caught: turns(3, 4, ['sonar', '들켰습니다! 구축함이 옵니다!'], ['sonar', '폭뢰 투하음! 깊이를 바꾸세요!']),
  crash: turns(3, 3, ['me', '긴급 잠항! 꽉 잡아라!']),
  deep: turns(3, 6, ['cic', '압괴 심도에 가깝습니다!'], ['cic', '선체가 비명을 지릅니다!']),
  battery: turns(2, 20, ['cic', '전지가 얼마 없습니다.']),
  wire: turns(1, 3, ['me', '유선 어뢰 발사. 내가 이끈다.']),
  cut: turns(1, 5, ['sonar', '유도선이 끊겼습니다. 스스로 찾습니다.']),
  killed: turns(3, 3, ['sonar', '명중음. 구축함이 가라앉습니다.']),
  harbor: one(2, ['sonar', '큰 스크루 소리. 아주 큽니다.'], ['me', '저것이다. 천천히 다가가라.']),
  identify: one(2, ['cic', '윤곽을 맞춰 보고 있습니다. 그대로.']),
  found: one(3, ['cic', '맞습니다. 전략잠수함 깊은왕관입니다.'], ['sonar', '발사관 덮개가 열립니다!'], ['me', '막아야 한다. 어뢰 준비.']),
  /* 4막 */
  count: one(3, ['cic', '발사 징후! 90초 남았습니다!'], ['me', '발사관을 노린다. 하나씩.']),
  tubehit: turns(3, 2, ['cic', '발사관 파괴! 남은 {n}기!'], ['cic', '또 하나 막았습니다!']),
  chaffed: turns(2, 5, ['sonar', '적이 기만기를 뿌렸습니다. 직접 이끄세요!']),
  half: one(2, ['cic', '30초 남았습니다!']),
  ten: one(3, ['cic', '10초! 물이 끓습니다!']),
  breach: one(3, ['cic', '솟구친다! 탄이 물 밖으로 나온다!'], ['fleet', '하늘방패, 맡아라!'], ['me', '하늘방패, 추적 시작.']),
  spear: turns(1, 2, ['me', '번개창 발사! 놓치지 마라.']),
  early: turns(2, 5, ['cic', '추적이 모자랍니다. 더 겨누세요.']),
  killup: turns(3, 1, ['cic', '요격 성공! 남은 탄 {n}!'], ['cic', '하늘에서 터졌습니다!']),
  missed: turns(3, 2, ['cic', '빗나갔다! 다시!']),
  stage: turns(2, 6, ['cic', '분리 확인. 중간 단계다. 서둘러라!']),
  prevented: one(3, ['cic', '발사관 셋 모두 침묵!'], ['fleet', '해냈다. 깊은왕관이 가라앉는다.'], ['me', '은빛고래, 집으로 간다.']),
  victory: one(3, ['cic', '하늘이 비었습니다. 모두 떨어뜨렸습니다.'], ['fleet', '봉쇄선이 무너졌다. 잘했다.'], ['me', '돌아가자. 새벽이다.']),
  impact: one(3, ['cic', '재진입… 막지 못했습니다.']),
  lost: one(3, ['fleet', '응답하라. 들리는가!']),
} as const satisfies Record<string, C>;
export type NavalCue = keyof typeof NAVAL_CUES;
