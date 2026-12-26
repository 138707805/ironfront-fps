import type { PointId } from './core/conquest';
import { STAGES } from './core/frontline';
import { POINT_DEFS } from './core/layout';
import type { Team } from './core/math';
import { WEAPONS, type WeaponId } from './core/weapons';

/**
 * 솔바크(SOLVAK) 세계관. 화면·무전·코덱스·엔딩의 글은 모두 여기에서 나온다.
 * DOM·three.js 없는 순수 데이터이며, 등장하는 도시·진영·인물·무기는 전부 허구다.
 */
export const TAGLINE = '솔바크 대정전까지 20분. 남은 중계 거점은 셋.';

/* ---------- 진영과 분대원 ---------- */
export interface Member {
  callsign: string;
  role: string;
  /** 전장에서 실제로 드는 총. 지휘관은 전장에 나오지 않는다. */
  gun?: WeaponId;
  elite?: boolean;
  bio: string;
}
export const NOVA: Member = {
  callsign: '노바', role: '지휘관',
  bio: '모두가 침묵한 뒤에도 무전을 놓지 않은 목소리. 짧게 말하고, 먼저 판단하고, 끝까지 기다립니다.',
};
/** 전장에 나오는 순서 그대로다. Sim이 이 명단으로 봇의 이름과 총을 정한다. */
export const SQUADS: Record<Team, readonly (Member & { gun: WeaponId })[]> = {
  ally: [
    { callsign: '매', role: '정찰', gun: 'rifle', bio: '가장 먼저 보고 가장 먼저 알립니다. 말끝이 늘 짧고 정확합니다.' },
    { callsign: '여우', role: '돌파', gun: 'rifle', bio: '모퉁이를 좋아합니다. 농담이 멎으면 곧 총성이 들린다는 뜻입니다.' },
    { callsign: '곰', role: '방벽', gun: 'shotgun', bio: '맨 앞이 가장 편하다고 말합니다. 정면은 곰에게 맡기면 됩니다.' },
    { callsign: '늑대', role: '돌격', gun: 'smg', bio: '말보다 발이 빠릅니다. 혼자 앞서는 듯해도 늘 뒤를 확인합니다.' },
    { callsign: '수달', role: '엄호', gun: 'dmr', bio: '물가와 철교를 훤히 압니다. 숨을 고르고 한 발로 끝냅니다.' },
    { callsign: '까치', role: '통신', gun: 'rifle', bio: '끊긴 신호를 이어 붙이는 재주꾼. 분대에서 무전이 가장 잦습니다.' },
  ],
  enemy: [
    { callsign: '코브라', role: '선봉', gun: 'rifle', elite: true, bio: '기다렸다가 먼저 칩니다. 감청되는 무전 대부분이 이 목소리입니다.' },
    { callsign: '전갈', role: '매복', gun: 'rifle', bio: '지나간 길을 다시 노립니다. 뒤를 비워 두면 반드시 나타납니다.' },
    { callsign: '까마귀', role: '돌입', gun: 'shotgun', bio: '좁은 통로만 골라 다닙니다. 야적장에서 특히 위험합니다.' },
    { callsign: '자칼', role: '추격', gun: 'smg', bio: '등을 보인 상대를 놓치지 않습니다. 물러날 때 가장 조심할 이름입니다.' },
    { callsign: '살모사', role: '사수', gun: 'dmr', elite: true, bio: '좀처럼 서두르지 않습니다. 총성이 들렸다면 이미 빗나간 뒤입니다.' },
    { callsign: '하이에나', role: '교란', gun: 'rifle', bio: '한 곳에 오래 머물지 않습니다. 혼란한 자리에는 늘 끼어 있습니다.' },
    { callsign: '독수리', role: '강습', gun: 'smg', bio: '거점이 비는 순간을 노려 단숨에 뛰어듭니다.' },
    { callsign: '들개', role: '파쇄', gun: 'shotgun', bio: '엄폐물째 부수고 들어옵니다. 드럼통 곁에서는 만나지 마세요.' },
  ],
};
export const FACTIONS = [
  {
    team: 'ally', name: '블루가드', en: 'BLUEGUARD', lead: NOVA,
    about: '솔바크의 불빛과 신호를 지키려고 모인 방어대. 푸른 장비를 쓰고, 흩어진 거점을 하나로 잇는 싸움에 강합니다.',
  },
  {
    team: 'enemy', name: '아이언크라운', en: 'IRONCROWN', lead: null,
    about: '도시를 어둠에 가둔 뒤 통째로 차지하려는 무리. 붉은 장비를 쓰고, 한 명 더 많은 머릿수로 밀어붙입니다.',
  },
] as const satisfies readonly { team: Team; name: string; en: string; lead: Member | null; about: string }[];

/* ---------- 작전 개요 ---------- */
export const OVERVIEW = [
  '솔바크(SOLVAK)는 바다와 내륙을 잇는 항구·철도 중계 도시입니다. 부두에 내린 화물은 철교를 건너고, 도시의 모든 신호는 시계탑을 지나갑니다.',
  '해 질 녘, 아이언크라운이 차단파를 일으켰습니다. 20분 뒤 차단파가 닿으면 전력과 전파가 한꺼번에 끊기는 대정전이 시작됩니다.',
  '아직 살아 있는 중계 거점은 셋뿐입니다. 셋을 다시 이으면 솔바크는 차단파를 버텨 냅니다. 블루가드의 마지막 작전입니다.',
] as const;

export interface Place {
  id: PointId;
  name: string;
  /** 무전에서 부르는 짧은 이름 */
  short: string;
  role: string;
  about: string;
}
const placeName = (id: PointId): string => POINT_DEFS.find((p) => p.id === id)!.name;
export const PLACES: readonly Place[] = [
  {
    id: 'A', name: placeName('A'), short: '야적장', role: '전력',
    about: '거대한 크레인 아래 컨테이너 속에 비상 발전기가 숨어 있습니다. 통로가 좁고 모퉁이가 많아 근거리 교전이 잦습니다.',
  },
  {
    id: 'B', name: placeName('B'), short: '시계탑', role: '신호',
    about: '시계탑 꼭대기의 안테나가 세 거점의 신호를 하나로 묶습니다. 사방이 트여 있어 모래주머니와 창가를 먼저 잡는 쪽이 유리합니다.',
  },
  {
    id: 'C', name: placeName('C'), short: '철교', role: '연결',
    about: '철교를 따라 놓인 중계선이 솔바크와 바깥을 잇습니다. 다리 위와 아래, 두 층에서 동시에 싸우게 됩니다.',
  },
];

/* ---------- 무기 ---------- */
export const ARMORY: Record<WeaponId, { role: string; idea: string; about: string }> = {
  rifle: {
    role: '중거리 주력', idea: '어디서 싸우게 될지 모를 때 드는 총',
    about: `자동 사격과 ${WEAPONS.rifle.mag}발 탄창으로 어느 거리에서나 제 몫을 합니다. 멀리서는 짧게 끊어 쏘세요.`,
  },
  dmr: {
    role: '장거리 견제', idea: '한 발의 값을 가장 크게 만든 총',
    about: '반자동이라 느리지만 고배율 조준경이 달려 있습니다. 중앙로와 철교처럼 길게 트인 곳에서 머리를 맞히면 한 발로 끝납니다.',
  },
  shotgun: {
    role: '근거리 돌입', idea: '모퉁이 하나를 확실히 여는 총',
    about: `한 번에 ${WEAPONS.shotgun.pellets}발을 뿌려 코앞의 적을 멈춰 세웁니다. ${WEAPONS.shotgun.falloffStart}m를 넘으면 힘이 빠지기 시작합니다.`,
  },
  smg: {
    role: '근거리 돌격', idea: '멈추지 않으려고 덜어 낸 총',
    about: `네 무기 중 가장 빨리 쏘고 가장 빨리 재장전합니다. 들고 있으면 ${Math.round((WEAPONS.smg.pace - 1) * 100)}% 빨리 움직이지만 멀어질수록 급격히 약해집니다.`,
  },
};
/** 코덱스에 적는 제원. 실제 무기 수치에서 만들어 글과 어긋나지 않는다. */
export function weaponSpec(id: WeaponId): string {
  const w = WEAPONS[id];
  const mode = w.auto ? '자동' : id === 'shotgun' ? '펌프' : '반자동';
  const damage = w.pellets > 1 ? `${w.damage}×${w.pellets}` : w.damage;
  return `${mode} · 분당 ${w.rpm}발 · ${w.mag}/${w.reserve}발 · 피해 ${damage} · 재장전 ${w.reload}초`;
}

/* ---------- 작전 기록(코덱스) ---------- */
export type CodexTab = 'ops' | 'factions' | 'weapons';
export const CODEX_TABS: readonly { id: CodexTab; label: string }[] = [
  { id: 'ops', label: '작전 개요' },
  { id: 'factions', label: '진영·분대원' },
  { id: 'weapons', label: '무기' },
];

/* ---------- 오프닝 브리핑 ---------- */
/** 카메라 위치(x, y, z)와 바라보는 곳(lx, ly, lz) */
export interface View {
  x: number;
  y: number;
  z: number;
  lx: number;
  ly: number;
  lz: number;
}
export interface Cut {
  title: string;
  text: string;
  sec: number;
  from: View;
  to: View;
}
export const BRIEFING: readonly Cut[] = [
  {
    title: '솔바크 항구', text: '남은 시간 20분. 차단파가 닿으면 솔바크는 어둠에 잠긴다.', sec: 3,
    from: { x: -80, y: 27, z: 6, lx: -34, ly: 9, lz: -40 },
    to: { x: -66, y: 21, z: -4, lx: -26, ly: 10, lz: -40 },
  },
  {
    title: '중계 거점 A · B · C', text: '야적장, 시계탑, 철교. 아직 살아 있는 거점은 이 셋뿐이다.', sec: 3.5,
    from: { x: -58, y: 25, z: -14, lx: -36, ly: 3, lz: -36 },
    to: { x: 14, y: 26, z: 58, lx: 36, ly: 4, lz: 36 },
  },
  {
    title: '출격', text: '여기는 노바. 셋을 이어 불빛을 지켜라. 블루가드, 출격.', sec: 3,
    from: { x: -79, y: 3, z: 6, lx: -66, ly: 1, lz: 0 },
    to: { x: -78.5, y: 5, z: 4, lx: -48, ly: 2.5, lz: -1 },
  },
];

/* ---------- 전술 무전 ---------- */
/** {p}는 거점의 짧은 이름으로 바뀐다. 조사가 어긋나지 않게 {p} 뒤에는 조사를 붙이지 않는다. 모든 상황에 노바의 대사가 하나는 있어야 한다. */
export const RADIO = {
  start: [
    ['노바', '여기는 노바. 세 거점을 하나로 잇는다.'],
    ['노바', '20분 남았다. 블루가드, 움직여.'],
  ],
  respawn: [
    ['노바', '다시 연결됐다. 전선으로 복귀해.'],
    ['늑대', '돌아왔네. 앞쪽은 내가 열게.'],
    ['까치', '신호 잡혔어. 다시 붙자.'],
  ],
  captured: [
    ['노바', '{p} 확보. 신호가 돌아온다.'],
    ['여우', '{p} 접수 완료. 다음은 어디야?'],
    ['매', '{p} 깃발 올렸다. 주변 이상 없어.'],
  ],
  enemyCaptured: [
    ['코브라', '{p} 장악. 다음 불빛을 꺼라.'],
    ['노바', '{p} 넘어갔다. 되찾아야 한다.'],
    ['살모사', '{p} 끝났다. 신호를 끊어.'],
  ],
  lost: [
    ['노바', '{p} 신호가 끊겼다. 되찾아!'],
    ['까치', '{p} 응답 없음! 지원 바란다!'],
    ['곰', '{p} 밀렸다. 같이 들어가자.'],
  ],
  contest: [
    ['매', '{p} 교전 시작. 적이 붙었다.'],
    ['여우', '{p} 시끄러워졌어. 갈 사람?'],
    ['수달', '{p} 쪽은 내가 엄호할게.'],
    ['노바', '{p} 교전 보고. 가까운 대원은 붙어.'],
  ],
  chain: [
    ['곰', '드럼통이 줄줄이 터진다! 물러서!'],
    ['늑대', '연쇄 폭발! 길이 열렸다!'],
    ['까치', '방금 그거 전부 드럼통이야?!'],
    ['노바', '연쇄 폭발 감지. 엄폐물을 옮겨라.'],
  ],
  double: [
    ['여우', '연속 둘! 감 좋은데?'],
    ['매', '둘 쓰러진 것 확인.'],
    ['노바', '연속 둘 확인. 좋은 흐름이다.'],
  ],
  triple: [
    ['늑대', '셋째까지! 그대로 밀어!'],
    ['수달', '연속 셋. 깔끔하다.'],
    ['노바', '연속 셋 확인. 계속 밀어붙여.'],
  ],
  ace: [
    ['노바', '에이스! 전선이 네 뒤를 따른다.'],
    ['코브라', '저 녀석부터 막아! 당장!'],
  ],
  ally100: [
    ['까치', '아군 티켓 100. 더 내주면 위험해.'],
    ['노바', '아군 티켓 100. 거점부터 지켜.'],
  ],
  ally50: [['노바', '아군 티켓 50! 물러설 곳이 없다!']],
  enemy100: [
    ['매', '적 티켓 100. 흔들리기 시작했다.'],
    ['노바', '적 티켓 100. 이대로 조여 가자.'],
  ],
  enemy50: [['노바', '적 티켓 50! 지금 몰아붙여!']],
  orderFollow: [
    ['매', '분대 집결. 네 옆에 붙는다.'],
    ['노바', '집결 명령 전달. 함께 움직여.'],
    ['늑대', '바로 뒤에 있어. 앞장서!'],
  ],
  orderAttack: [
    ['여우', '목표 확인. 우리가 먼저 간다!'],
    ['노바', '공격 명령 전달. 거점을 빼앗아.'],
    ['곰', '정면은 내가 연다. 따라와!'],
  ],
  orderDefend: [
    ['수달', '자리 잡았다. 여기서 막는다.'],
    ['노바', '방어 명령 전달. 한 발도 내주지 마.'],
    ['까치', '방어선 연결. 빈틈 없이 지킬게.'],
  ],
  droneUp: [
    ['노바', '정찰 드론 투입. 적 위치를 보낸다.'],
    ['까치', '드론 떴어! 화면에 전부 보여!'],
  ],
  droneDown: [
    ['까치', '드론 신호 끊겼어. 이제 눈으로 봐.'],
    ['노바', '정찰 종료. 다음 드론을 준비한다.'],
  ],
  winstreak: [
    ['노바', '연승이다. 아무도 너를 못 멈춘다.'],
    ['매', '연승 확인. 적이 너를 피해 다닌다.'],
  ],
  // 해안 상륙작전
  ashore: [
    ['노바', '해변이다! 멈추지 말고 뛰어!'],
    ['곰', '발 젖는 건 잠깐이다. 따라와!'],
  ],
  breachOpen: [['노바', '교두보 확보! 방벽 돌파구로 전진.']],
  cliffOpen: [['노바', '방벽이 뚫렸다! 절벽 관측소로 전진.']],
  pillboxDown: [
    ['노바', '토치카 침묵. 그 틈으로 전진해.'],
    ['여우', '기관총이 멎었다! 지금이야!'],
  ],
} as const satisfies Record<string, readonly (readonly [by: string, line: string])[]>;
export type RadioKind = keyof typeof RADIO;

export const teamOf = (callsign: string): Team => (SQUADS.enemy.some((m) => m.callsign === callsign) ? 'enemy' : 'ally');

/* ---------- 엔딩 ---------- */
export const ENDINGS = {
  win: {
    headline: '시계탑 중계 복구, 철교 확보',
    epilogue: '차단파가 지나갔다. 솔바크의 불빛은 그대로야. 모두 잘 버텼다. 이제 돌아와.',
  },
  lose: {
    headline: '차단파 진입, 블루가드 철수',
    epilogue: '시계탑이 멎었다. 전원 철교 밖으로 물러나. 신호는 끊겨도, 우리는 다시 잇는다.',
  },
} as const;

/* ---------- 해안 상륙작전 ---------- */
/** 해안 모드의 글. 시가전과 같은 자리에 같은 모양으로 쓰인다. */
export const DAWN = {
  tagline: '동트기 전의 솔바크 해안. 절벽 위 관측소까지, 전선은 셋.',
  brief: '상륙정에서 뛰어내려 해변, 방벽, 절벽을 차례로 점령하세요. 절벽 관측소를 잡으면 승리합니다.',
  overview: '아이언크라운이 솔바크의 바닷길에 방벽을 세웠습니다. 블루가드는 상륙정 세 척으로 해변에 돌아옵니다. 세 전선은 앞에서부터 차례로만 열리고, 하나를 넘을 때마다 양쪽의 증원 지점이 앞으로 옮겨 갑니다.',
  places: ([
    { short: '교두보', role: '전선 1', about: '물가에서 이어지는 모래밭입니다. 토치카의 사선이 겹치니 삼각 장애물과 모래주머니를 징검다리로 삼으세요. 철조망에 걸리면 느려집니다.' },
    { short: '돌파구', role: '전선 2', about: '무너진 방벽 뒤의 보급 진지입니다. 가운데가 막히면 남북의 배수문으로 돌아 들어갈 수 있습니다.' },
    { short: '관측소', role: '전선 3', about: '바다를 내려다보는 절벽 위의 관측소입니다. 오르는 길은 셋이고, 이곳을 잡으면 작전이 끝납니다.' },
  ] as const).map((p, i): Place => ({ ...p, id: STAGES[i]!.point, name: STAGES[i]!.place })),
  briefing: [
    {
      title: '솔바크 해안', text: '아이언크라운이 바닷길을 막았다. 우리는 파도를 타고 돌아간다.', sec: 3.2,
      from: { x: -92, y: 13, z: 30, lx: -40, ly: 4, lz: -2 },
      to: { x: -80, y: 9, z: 20, lx: -34, ly: 5, lz: -4 },
    },
    {
      title: '전선 1 · 2 · 3', text: '해변 교두보, 방벽 돌파구, 절벽 관측소. 반드시 이 순서다.', sec: 3.5,
      from: { x: -44, y: 24, z: 40, lx: -8, ly: 2, lz: -4 },
      to: { x: 8, y: 30, z: 46, lx: 34, ly: 4, lz: -6 },
    },
    {
      title: '상륙', text: '여기는 노바. 램프가 열리면 뛰어라. 블루가드, 상륙 개시.', sec: 3,
      from: { x: -69, y: 5.4, z: 4.5, lx: -40, ly: 1.5, lz: 0 },
      to: { x: -66, y: 4.4, z: 1.5, lx: -36, ly: 2, lz: 0 },
    },
  ] as readonly Cut[],
  endings: {
    win: {
      headline: '절벽 관측소 점령, 바닷길 개방',
      epilogue: '해가 떴다. 관측소에 푸른 깃발이 보여. 해변부터 절벽까지, 전부 너희가 열었다.',
    },
    lose: {
      headline: '상륙 저지, 블루가드 철수',
      epilogue: '파도가 높아진다. 전원 상륙정으로. 길은 이제 눈에 익었다. 다음 새벽에 다시 온다.',
    },
  },
} as const;
