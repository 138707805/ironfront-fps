/**
 * 노르망디 임무의 글. 배경과 순서는 1944년 6월 6일 오마하 해변의 기록을 따르고,
 * 분대원과 대사는 모두 지어낸 것이다. 실존 인물의 말은 싣지 않는다.
 */
export const SQUAD = [
  { name: '헤이스 하사', role: '분대장', gun: 'thompson' },
  { name: '오코너 상병', role: '공병', gun: 'garand' },
  { name: '마르티네스 일병', role: '소총수', gun: 'garand' },
  { name: '코언 일병', role: '위생병', gun: 'garand' },
] as const;
export type Speaker = (typeof SQUAD)[number]['name'];
const [HAYES, OCONNOR, MARTINEZ, COHEN] = SQUAD.map((m) => m.name) as [Speaker, Speaker, Speaker, Speaker];

export const TITLE = {
  name: '새벽 6시 30분',
  date: '1944년 6월 6일 오전 6시 30분',
  place: '프랑스 노르망디, 오마하 해변 이지 레드 구역',
  unit: '미 제1보병사단 제16보병연대 · 리드 일병',
};

export type StageId = 'boat' | 'beach' | 'wire' | 'nests' | 'bunker' | 'hold';
export const STAGES: readonly { id: StageId; name: string; tip: string }[] = [
  { id: 'boat', name: '상륙정', tip: '' },
  { id: 'beach', name: '피의 갯벌', tip: '기관총이 쏘는 동안에는 장애물 뒤에 붙고, 멎는 순간 다음 장애물로 달리세요.' },
  { id: 'wire', name: '철조망', tip: '연막이 피어오른 다음에 철조망으로 올라가세요.' },
  { id: 'nests', name: '기관총 진지', tip: '멀리서 사수를 쏘면 다른 병사가 이어받습니다. 옆으로 돌아 가까이 붙거나 수류탄을 던지세요.' },
  { id: 'bunker', name: '벙커', tip: '참호 모퉁이마다 멈춰서 조준한 채로 도세요. 폭약을 설치하면 바로 벗어나야 합니다.' },
  { id: 'hold', name: '반격', tip: '모래주머니 뒤에 앉아 있으면 맞지 않습니다. 탄약 상자 옆에서 총알이 채워집니다.' },
];

export type Line = readonly [by: Speaker, text: string];
/** 상황마다 분대가 하는 말 */
export const LINES = {
  ride: [
    [HAYES, '30초 남았다! 램프가 내려가면 둑까지 쉬지 말고 뛴다!'],
    [COHEN, '파도 때문에 속이 다 뒤집혔어. 차라리 빨리 닿았으면 좋겠어.'],
    [MARTINEZ, '폭격이 해변을 쓸어 놨다면서요. 그런데 왜 저렇게 쏴 대죠?'],
    [HAYES, '붙어 있지 마라. 뭉치면 한꺼번에 당한다. 총 안전장치 풀어!'],
  ],
  ramp: [[HAYES, '램프 내린다! 나가! 나가! 나가!']],
  beach: [[HAYES, '여기 있으면 죽는다! 장애물 뒤로 붙어서 둑까지 간다!']],
  pinned: [[OCONNOR, '기관총이 멎었어! 지금 뛰어!'], [MARTINEZ, '장전 중이야! 다음 장애물로!'], [HAYES, '멈췄다! 움직여!']],
  linger: [[HAYES, '리드! 한곳에 있지 마라! 포탄이 자리를 잡고 있다!'], [COHEN, '거기서 나와! 포가 이쪽을 겨누고 있어!']],
  bank: [
    [HAYES, '둑이다! 머리 숙여! 살아남은 사람은 이쪽으로 모여!'],
    [OCONNOR, '폭약통을 지고 오던 공병이 저기 쓰러졌어. 누가 좀 가져다줘!'],
  ],
  charge: [[HAYES, '좋아, 연막 던진다! 연기가 차면 철조망에 밀어 넣어!']],
  lit: [[OCONNOR, '불붙었다! 엎드려!']],
  gap: [[HAYES, '길이 열렸다! 흰 띠 안쪽으로만 달려! 밖은 전부 지뢰다!']],
  nests: [[MARTINEZ, '비탈 양쪽에 기관총이 하나씩 있어! 정면으로는 못 올라가!']],
  nest1: [[HAYES, '하나 잡았다! 남은 하나도 조용하게 만들어!']],
  nest2: [[HAYES, '기관총 둘 다 멎었다! 참호로 들어가! 저 벙커의 포가 아직 배를 쏘고 있다!']],
  door: [[OCONNOR, '벙커 뒷문이 열려 있어! 폭약은 내가 줄게, 포 밑에 붙여!']],
  fuse: [[OCONNOR, '도화선에 불붙었어! 나와! 당장 나와!']],
  boom: [[COHEN, '포가 멎었어. 배들이 들어온다!'], [HAYES, '아직 안 끝났다. 반격이 올 거다. 길목을 막는다!']],
  hold: [[HAYES, '생울타리 쪽이다! 온다! 모래주머니 뒤에 자리 잡아!']],
  wave: [[MARTINEZ, '더 온다! 울타리 왼쪽!'], [OCONNOR, '계속 밀려와! 탄약 아껴!'], [HAYES, '버텨라! 뒤에 우리 편이 올라오고 있다!']],
  over: [[HAYES, '물러난다! 적이 물러나! 리드, 신호탄을 쏴라. 길이 열렸다고 알려!']],
  flare: [[COHEN, '저기 봐. 해변에서 다들 올라오고 있어.'], [HAYES, '잘했다, 리드. 이제 내륙으로 간다.']],
  relieve: [[MARTINEZ, '사수를 잡았는데 다른 놈이 붙었어! 가까이 가서 끝내야 해!']],
  mine: [[OCONNOR, '지뢰야! 흰 띠 안으로 돌아와!']],
} as const satisfies Record<string, readonly Line[]>;
export type Cue = keyof typeof LINES;

export const GOALS = {
  ride: '상륙할 때까지 버티기',
  beach: '자갈 둑까지 달리기',
  charge: '쓰러진 공병의 폭약통 챙기기',
  smoke: '연막이 찰 때까지 둑 아래에서 기다리기',
  wire: '철조망에 폭약통 밀어 넣기',
  back: '폭발에서 떨어지기',
  nests: '비탈의 기관총 진지 제압하기',
  door: '참호를 따라 벙커로 들어가기',
  gun: '포에 폭약 설치하기',
  out: '벙커에서 벗어나기',
  rally: '절벽 위 집결지로 가기',
  hold: '반격 막아 내기',
  flare: '신호탄 쏘기',
} as const;
export const PROMPTS = { charge: '폭약통 챙기기', wire: '폭약통 밀어 넣기', gun: '폭약 설치', flare: '신호탄 쏘기', skip: '건너뛰기' } as const;

/** 엔딩에 싣는 기록. 숫자는 미국 국립 제2차 세계대전 박물관의 디데이 자료를 따른다. */
export const EPILOGUE = {
  win: '이날 미군 3만 4천여 명이 오마하 해변에 내렸고, 연합군 약 2천 4백 명이 죽거나 다치거나 실종되었습니다. 작은 무리들이 비탈을 하나씩 오르면서 길이 열렸습니다.',
  source: '분대원과 대사는 지어낸 것이고, 날짜와 장소, 상륙 순서와 장애물은 실제 기록을 따랐습니다.',
};
