/** 화면 아래 한 줄 키 안내와 첫 진입 팁. 화면(DOM)을 모르고 문구와 고르는 규칙만 안다. */

/** 지금 어디에 있는지: 문서(body)의 표시 그대로 */
export interface Where {
  /** 상륙정이 바다에 떠 있는 동안 */
  afloat?: boolean;
  sky?: string;
  view?: string;
  sub?: string;
  /** 산악 작전의 국면 */
  mountain?: string;
  /** 고고도 강하의 국면: 기내, 자유 낙하, 찢긴 낙하산 */
  halo?: string;
}
export type GuideId =
  | 'infantry' | 'boat' | 'naval' | 'aa' | 'tank' | 'airdrop' | 'aagun' | 'bomber' | 'drop' | 'ground' | 'dogfight' | 'modern' | 'antitank' | 'atkdrone' | 'atkfinale'
  | 'cqb' | 'ct' | 'trench' | 'fpv' | 'defense' | 'strike-1' | 'strike-2' | 'strike-3' | 'special-op-stealth' | 'special-op-tel' | 'mountain-drop' | 'halo-cabin' | 'halo-fall' | 'car-exfil' | 'helo-gun'
  | 'naval-op-1' | 'naval-op-2' | 'naval-op-3' | 'naval-op-4' | 'naval-op-sky' | 'airdef';

const FOOT = 'WASD 이동 · Shift 달리기 · C 숙이기 · Space 점프 · R 재장전';
const THROW = 'G 수류탄 · 5 투척 선택';
/** W·A·S·D를 두 번 두드려도 달린다 (core/dash) */
const DASH = 'WASD 두 번 질주';
const DOOR = `${FOOT} · E 문/탑승 · ${THROW} · Q 문 당기기 · F 브리칭 · B 발차기 · ${DASH}`;
/** 산악 작전의 땅: 손으로 하는 일은 작전마다 다르고 도구는 같다 */
const raider = (hands: string): string => `WASD 이동 · ${DASH} · C 숙이기 · 우클릭 표식 · E 제압/${hands} · F 시체 숨기기 · V 드론 · L 돌 · N 열상 · O 기폭 방식 · Z 우회 · G 수류탄`;
const SIGHT = '조준 마우스 · 발사 좌클릭/Space · 쌍안경 우클릭 · Esc 일시정지';
/** 자리마다의 한 줄. 그 자리에서 듣는 글쇠만 적는다. */
export const GUIDES: Readonly<Record<GuideId, string>> = {
  infantry: `${FOOT} · ${THROW} · X 분대 명령 · V 정찰 드론 · F 지원/탑승 · ${DASH}`,
  boat: '램프가 열리면 WASD 돌격 · 건너뛰기 Enter/Esc',
  naval: '조준 마우스 · 발사 좌클릭/Space · 확대 우클릭 · Esc 일시정지',
  aa: '조준 마우스 · 연사 좌클릭/Space · Esc 일시정지',
  tank: '전진·후진 W S · 회전 A D · 주포 좌클릭/Space · 망원+기관총 우클릭 · 기관총 E · Esc 일시정지',
  airdrop: `${FOOT} · ${THROW} · E 대공포 탑승 · ${DASH}`,
  aagun: '탑승 E · 발사 좌클릭/Space · 내리기 E · 조준 마우스 · Esc 일시정지',
  bomber: '조준 마우스 · 연사 좌클릭/Space · 투하 지점에서 폭탄 투하 Space/F · Esc 일시정지',
  drop: '강하 Space · 낙하산 WASD · 둘러보기 마우스 · Esc 일시정지',
  ground: `${FOOT} · ${THROW} · 1~4 무기 · ${DASH}`,
  dogfight: '기총 좌클릭/Space · 속도 W S · 선회 A D · 부스트 Shift · 감속 C · Esc 일시정지',
  modern: '기총 Space · 미사일 E · 플레어 F · 부스트 Shift · Esc 일시정지',
  antitank: '로켓 좌클릭 · 조준경 우클릭/V · 재장전 R · 자폭 드론 6 · 지뢰 7 · 투척 G · Shift 달리기 · WASD 두 번 질주 · C 숙이기',
  atkfinale: '소이탄 투척 좌클릭 · 은밀(숙이기) C · 엔진룸 부착 E 누르기 · 투척무기 5 · 투척 G · Shift 달리기',
  atkdrone: '조종 마우스 · 돌진 좌클릭/Space · 복귀 6 · Esc 일시정지',
  cqb: DOOR,
  ct: `${DOOR.replace(' · 5 투척 선택', '')} · T 섬광 · Y 연막 · N 투시경`,
  trench: '기관총 E · 대피 Q · 대전차 F · 지뢰 7 · 명령 B · 재장전 R · 포격 H · 공격 드론 V · 산탄총 4 · 넷건 3 · 재머 J · 요격기 T · 방어포 K · C 숙임 · Shift 달리기 · WASD 두 번 질주',
  fpv: '조종 WASD/마우스 · 기폭 Space · Esc 일시정지',
  defense: '연사 좌클릭/Space · 엄폐 E · 요격탄 Q · 철우산 R · 자동 전환 T · Esc 일시정지',
  'strike-1': SIGHT,
  'strike-2': SIGHT,
  'strike-3': SIGHT.replace('발사', '일제 발사'),
  'special-op-stealth': raider('설치/기폭'),
  'special-op-tel': raider('설치/레이저'),
  'mountain-drop': '활공 WASD · 감속 Space · 둘러보기 마우스 · Esc 일시정지',
  'halo-cabin': '강하 Space(초록 불) · 둘러보기 마우스 · Esc 일시정지',
  'halo-fall': '이동 WASD · 산개 Space · 예비산개 X · 둘러보기 마우스 · Esc 일시정지',
  'car-exfil': '조준 마우스 · 사격 좌클릭/Space · 연막 E · Esc 일시정지',
  'helo-gun': '조준 마우스 · 사격 좌클릭/Space · 거치 총/개인화기 E · 열상 N · Esc 일시정지',
  'naval-op-1': '주포 일제사격 좌클릭/Space · 대함 E · CIWS 자동/수동 R · 채프 F · 응급수리 Q · 키 A D · 쌍안경 우클릭 · Esc 일시정지',
  'naval-op-2': '속력 단계 W S · 키 A D · 수동소나 Q · 능동소나 R · 어뢰/폭뢰 E · 헬기 T · 기만 F · 로켓 Space · 선단회피 C · Esc 일시정지',
  'naval-op-3': '속력 W S · 키 A D · 잠항 C · 부상 Space · 긴급잠항 V · 능동소나 R(들킴) · 어뢰 E(보는 쪽 유도) · 기만 F · Esc 일시정지',
  'naval-op-4': '어뢰 E · 유도 마우스 · 키 A D · 속력 W S · 기만 F · Esc 일시정지',
  'naval-op-sky': '조준 마우스 · 요격 Space/좌클릭 · Esc 일시정지',
  airdef: '조준 마우스 · 발사 좌클릭/Space · 체계전환 Q/Tab · 기관포 1 · 미사일 2 · 근접요격 3 · 장전 R · 확대 우클릭 · Esc 일시정지',
};
export const GUIDE_IDS = Object.keys(GUIDES) as GuideId[];
const VIEWS: Readonly<Record<string, GuideId>> = { naval: 'naval', aa: 'aa', tank: 'tank', aagun: 'aagun', bomber: 'bomber', drop: 'drop', dogfight: 'dogfight', modern: 'modern', drone: 'atkdrone', fpv: 'fpv', airdef: 'airdef' };
const SKIES: Readonly<Record<string, GuideId>> = { airdrop: 'airdrop', antitank: 'antitank', cqb: 'cqb', ground: 'ground' };
const isGuide = (v: string | undefined): v is GuideId => !!v && v in GUIDES;

/** 지금 자리의 안내. 장면이 넘어가는 중이라 손댈 것이 없으면 null. */
export function guideOf({ afloat, sky, view, sub, mountain, halo }: Where, ct = false): GuideId | null {
  if (afloat) return 'boat';
  if (view === 'transition' || view === 'debrief' || view === 'failed' || view?.endsWith('-intro')) return null;
  if (view === 'navalop') return isGuide(sub) ? sub : null;
  if (mountain === 'drop') return halo === 'cabin' ? 'halo-cabin' : halo && halo !== 'canopy' ? 'halo-fall' : 'mountain-drop';
  if (mountain === 'ride') return 'car-exfil';
  if (mountain === 'gunner') return 'helo-gun';
  if (view && view !== 'special' && VIEWS[view]) return VIEWS[view]!;
  if (sky === 'special') return isGuide(sub) ? sub : null;
  if (sky === 'cqb' && ct) return 'ct';
  if (sky === 'antitank' && sub === 'antitank-finale') return 'atkfinale';
  return (sky && SKIES[sky]) || 'infantry';
}

/* ---------- 첫 진입 팁 ---------- */
export interface Tip {
  pc: string;
  touch: string;
}
const same = (text: string): Tip => ({ pc: text, touch: text });
const keyed = (when: string, pc: string, touch: string): Tip => ({ pc: `${when} → ${pc}`, touch: `${when} → ${touch}` });
/** 자리마다 딱 한 번, 언제 무엇을 할지 */
export const TIPS: Readonly<Partial<Record<GuideId, Tip>>> = {
  infantry: same('수류탄 경고가 뜨면 → 달려서 벗어나기'),
  boat: same('램프가 열리면 → 첫 엄폐물까지 달리기'),
  naval: keyed('표적이 작으면', '[우클릭] 확대', '[확대]'),
  aa: same('노란 고리에 겹치면 → 발사'),
  tank: keyed('장전이 끝나면', '[좌클릭] 주포', '[주포]'),
  airdrop: same('수송기 1km → 대공포 교전'),
  aagun: same('청록 고리에 겹치면 → 발사'),
  bomber: same('총열이 달아오르면 → 잠깐 손 떼기'),
  drop: keyed('초록 불이 켜지면', '[Space] 강하', '[강하]'),
  dogfight: keyed('적이 멀어지면', '[Shift] 부스트', '[부스트]'),
  modern: same('미사일 1.5km 이내 → [플레어]'),
  antitank: same('전차가 옆을 보이면 → 측면에 로켓'),
  atkfinale: keyed('호위가 앞을 보면', '뒤로 돌아 [E] 부착', '뒤로 돌아 [부착]'),
  cqb: keyed('문 앞', '[F] 브리칭', '[브리칭]'),
  ct: keyed('문 앞', '[F] 브리칭', '[브리칭]'),
  trench: same('드론이 2.5초 안에 오면 → 덮개로'),
  fpv: keyed('표적 8m 안', '[Space] 기폭', '[기폭]'),
  defense: keyed('포탄 경보가 울리면', '[E] 엄폐', '[엄폐]'),
  'strike-1': same('첫 발이 떨어지면 → 고친 뒤 집중 사격'),
  'strike-2': same('표적을 겨눈 뒤 → 미사일 발사'),
  'strike-3': keyed('표적을 정한 뒤', '[좌클릭] 일제 발사', '[일제 발사]'),
  'special-op-stealth': keyed('경계가 오르면', '[C] 숙이고 기다리기', '[숙이기]'),
  'special-op-tel': same('발사대가 보이면 → 조준선에 두고 레이저'),
  'mountain-drop': keyed('땅이 가까우면', '[Space] 감속', '[감속]'),
  'halo-cabin': keyed('초록 불이 켜지면', '[Space] 강하', '[강하]'),
  'halo-fall': keyed('고도계 초록 띠', '[Space] 산개', '[산개]'),
  'car-exfil': keyed('추격차가 붙으면', '[E] 연막', '[연막]'),
  'helo-gun': same('예광탄이 솟는 곳 → 짧게 끊어 제압'),
  'naval-op-1': keyed('적 미사일 경보가 뜨면', '[F] 채프', '[채프]'),
  'naval-op-2': keyed('방위만 잡히면', '[T] 헬기로 확인', '[헬기]로 확인'),
  'naval-op-3': keyed('들키면', '[V] 긴급잠항', '[긴급잠항]'),
  'naval-op-4': keyed('적 어뢰가 오면', '[F] 기만', '[기만]'),
  'naval-op-sky': keyed('고리에 겹치면', '[Space] 요격', '[요격]'),
  airdef: keyed('탄도가 뜨면', '[2] 미사일 락온', '[미사일] 락온'),
};
/** 팁이 떠 있는 시간(초)과 「본 팁」을 적어 두는 열쇠. 다른 저장과 섞이지 않는다. */
export const TIP_SEC = 5;
export const TIPS_KEY = 'ironfront.tips.v1';
/** 저장된 「본 팁」. 망가진 값은 버린다. */
export function readTips(raw: string | null): Set<GuideId> {
  try {
    const list: unknown = JSON.parse(raw ?? '[]');
    return new Set(Array.isArray(list) ? list.filter((v): v is GuideId => typeof v === 'string' && isGuide(v)) : []);
  } catch {
    return new Set();
  }
}
/** 어느 팁을 띄울지 센다. 자리마다 한 번이고, 화면이 바쁘면(배너) 기다린다. */
export class TipClock {
  id: GuideId | null = null;
  left = 0;
  constructor(readonly seen: Set<GuideId>, private readonly keep: (raw: string) => void) {}
  step(dt: number, at: GuideId | null, busy: boolean): boolean {
    if (this.id && at !== this.id) this.left = 0;
    if (this.left <= 0) this.id = null;
    if (!busy && !this.id && at && TIPS[at] && !this.seen.has(at)) {
      Object.assign(this, { id: at, left: TIP_SEC });
      this.seen.add(at);
      this.keep(JSON.stringify([...this.seen]));
    }
    if (!busy && this.id) this.left -= dt;
    return !!this.id && !busy;
  }
}
