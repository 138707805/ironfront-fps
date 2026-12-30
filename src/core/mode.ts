/** field(들판)·bunker(벙커)·crossroads(교차로)는 캠페인, depot(창고 건물)·trench(참호)·camp(적 진영)·launch(발사 진지)·mountain(산악)은 특수작전에서만 쓰는 맵이라 타이틀 카드에는 없다 */
export type Mode = 'city' | 'landing' | 'field' | 'bunker' | 'crossroads' | 'depot' | 'trench' | 'camp' | 'launch' | 'mountain';

/** 타이틀의 모드 카드. 순서대로 놓이고, 첫 번째가 기본이다. */
export const MODES = [
  { id: 'city', name: '솔바크 시가전', badge: '', about: 'A·B·C 거점을 뺏어 적 티켓 200장을 먼저 0으로' },
  { id: 'landing', name: '해안 상륙작전', badge: 'OPERATION DAWN', about: '해변, 방벽, 절벽. 전선 3단계를 차례로 돌파' },
] as const satisfies readonly { id: Mode; name: string; badge: string; about: string }[];

/** 저장된 값이나 자동 검증에서 온 이름. 모르는 이름이면 시가전이다. */
export const readMode = (raw: unknown): Mode => MODES.find((m) => m.id === raw)?.id ?? 'city';
