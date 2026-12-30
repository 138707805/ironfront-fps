/** 특수작전(베타) 여덟 개. 캠페인의 진행·저장과 얽히지 않고, 고르는 즉시 시작한다. */
export const OPS = [
  { id: 'special-op-airstrike-1', no: '공습 1단계', title: '곡사포 포격', time: '해질 녘 · 관측 고지', about: '표적을 겨누고 쏘면 포대가 집중 사격합니다. 오차는 관측반이 고칩니다.', goal: '표적을 겨누고 집중 사격으로 모두 격파', stage: 1 },
  { id: 'special-op-airstrike-2', no: '공습 2단계', title: '미사일 공습', time: '밤 · 관측 고지', about: '표적을 겨누고 쏘면 미사일이 스스로 찾아갑니다. 일부는 요격당합니다.', goal: '표적을 겨누고 미사일로 모두 격파', stage: 2 },
  { id: 'special-op-airstrike-3', no: '공습 3단계', title: '자폭 드론 편대', time: '새벽 · 관측 고지', about: '표적만 정하면 「말벌」 여섯 대가 스스로 파고듭니다.', goal: '표적을 정하고 편대를 일제 발사', stage: 3 },
  { id: 'special-op-defense', no: '공습 방어', title: '세 파도', time: '새벽 · 대공 진지', about: '포탄, 미사일, 드론 편대가 차례로 옵니다. 쏘고, 숨습니다.', goal: '포탄은 철우산과 엄폐, 나머지는 대공포와 요격탄', stage: 1 },
  { id: 'special-op-trench', no: '참호 · 드론전', title: '지그재그 참호', time: '흐린 낮 · 전방 참호', about: '드론 아래에서 네 가지 반응이 벌어집니다. 덮개 밑만 안전합니다.', goal: '참호를 따라 동쪽 엄폐호까지', stage: 1 },
  { id: 'special-op-ct', no: '대테러 작전', title: '창고 사무동', time: '밤 · 점거된 건물', about: '문을 하나씩 열고 네 구역을 비웁니다.', goal: '방마다 문을 열고 테러범 제압', stage: 1 },
  { id: 'special-op-stealth', no: '은밀 침투', title: '폭탄 설치', time: '한밤 · 적 진영', about: '들키지 않고 들어가 설치하고, 터뜨리고, 빠져나옵니다.', goal: '경계를 피해 탄약고에 폭탄 설치', stage: 1 },
  { id: 'special-op-tel', no: '정찰 · 화력 유도', title: '이동식 발사대', time: '달밤 · 숲속 발사 진지', about: '발사대를 찾아 레이저로 비추면 항공기가 때립니다.', goal: '이동식 발사대를 찾아 레이저로 지시', stage: 1 },
] as const;
export type SpecialId = (typeof OPS)[number]['id'];
export type SpecialOp = (typeof OPS)[number];
export const isOp = (v: unknown): v is SpecialId => OPS.some((o) => o.id === v);
export const opOf = (id: SpecialId): SpecialOp => OPS.find((o) => o.id === id)!;
/** 공습 1 → 2 → 3은 이어서 할 수 있다. 다른 작전은 저마다 한 판이다. */
export const nextOp = (id: SpecialId): SpecialId | null => {
  const m = /^special-op-airstrike-([12])$/.exec(id);
  return m ? (`special-op-airstrike-${Number(m[1]) + 1}` as SpecialId) : null;
};
