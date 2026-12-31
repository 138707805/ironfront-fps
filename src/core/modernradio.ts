import type { ModernPhase } from './modern';

/** 현대전 무전의 화자. 매-1은 나, 하늘눈은 조기경보기, 철벽 지휘는 항모의 통제실이다. */
export const VOICES = { me: '매-1', eye: '하늘눈', deck: '철벽 지휘' } as const;
export type Voice = keyof typeof VOICES;
export interface Say<V extends string = Voice> {
  by: V;
  text: string;
}
/** 급한 정도. 큰 것이 작은 것을 끊고 들어온다. */
type Rank = 1 | 2 | 3;
export interface Cue<V extends string = Voice> {
  rank: Rank;
  /** 돌아가며 쓰는 대사. 한 묶음은 이어서 말한다. */
  sets: readonly (readonly (readonly [V, string])[])[];
  /** 같은 말을 되풀이하지 않는 간격(초) */
  gap?: number;
}
/** {clock} 방향, {n} 수, {name} 이름은 부를 때 채운다 */
export const CUES = {
  scramble: { rank: 2, sets: [[['deck', '긴급 출격. 미확인 편대가 함대로 접근 중이다.'], ['me', '매-1, 갑판 정렬.']]] },
  steam: { rank: 2, sets: [[['deck', '1번 캐터펄트, 증기압 정상.']]] },
  lock: { rank: 2, sets: [[['deck', '셔틀 고정. 갑판 비워라.'], ['me', '계기 정상. 준비 끝.']]] },
  burner: { rank: 3, sets: [[['deck', '애프터버너 최대. 셋, 둘, 하나…']]] },
  away: { rank: 3, sets: [[['deck', '사출!']]] },
  climb: { rank: 2, sets: [[['me', '매-1, 이함했다.'], ['eye', '매-1, 여기는 하늘눈. 구름 위로 올라와라.']]] },
  cloud: { rank: 2, sets: [[['me', '구름층 진입. 앞이 안 보인다.'], ['eye', '레이다로 보고 있다. 그대로 올라와라.']]] },
  clear: { rank: 2, sets: [[['me', '구름 위로 나왔다. 하늘이 열렸다.']]] },
  contact: { rank: 2, sets: [[['eye', '레이다 접촉, {clock}시 방향, {n}기.'], ['me', '확인. 교전한다.']]] },
  locked: { rank: 1, gap: 7, sets: [[['me', '락온 완료.']], [['me', '{name}, 잡았다.']], [['me', '조준 고정.']]] },
  fire: { rank: 2, gap: 2, sets: [[['me', '미사일 발사!']], [['me', '하나 나갔다!']], [['me', '발사! 따라붙어라.']]] },
  kill: { rank: 2, gap: 2, sets: [[['eye', '격추 확인. 남은 표적 {n}.']], [['me', '하나 떨어뜨렸다.']], [['eye', '표적 소실. 잘했다.']]] },
  gunkill: { rank: 2, gap: 2, sets: [[['me', '기총으로 잡았다!']], [['eye', '기총 격추 확인. 남은 표적 {n}.']]] },
  sam: { rank: 3, gap: 5, sets: [[['eye', '방공미사일 접근! 플레어!']], [['eye', '{clock}시 방향, 미사일! 플레어 뿌려!']], [['eye', '또 올라온다! {clock}시, 꺾어라!']]] },
  missile: { rank: 3, gap: 5, sets: [[['eye', '적 미사일! {clock}시 방향!']], [['eye', '미사일 경보! 플레어!']]] },
  flare: { rank: 1, gap: 4, sets: [[['me', '플레어 투하!']], [['me', '플레어, 플레어!']]] },
  decoyed: { rank: 2, gap: 3, sets: [[['me', '빗나갔다. 플레어를 물었다.']], [['eye', '미사일 유인 확인. 계속 가라.']]] },
  evaded: { rank: 2, gap: 3, sets: [[['me', '피했다!']], [['eye', '미사일이 지나쳤다. 살아 있다.']]] },
  foeflare: { rank: 3, gap: 20, sets: [[['eye', '저쪽도 플레어를 쓴다. 붙어서 쏴라.']]] },
  noflare: { rank: 2, gap: 8, sets: [[['me', '플레어가 떨어졌다.']]] },
  wake: { rank: 3, sets: [[['eye', '해안 발사대와 발사함이 켜졌다.'], ['me', '경보가 울린다. 플레어 준비.']]] },
  ace: { rank: 3, sets: [[['eye', '적 증원, {clock}시. 검은 갈매기다.'], ['me', '에이스인가. 내가 맡는다.']]] },
  rearm: { rank: 1, sets: [[['me', '예비 무장창을 연다.']]] },
  acekill: { rank: 3, sets: [[['eye', '검은 갈매기 격추! 확인했다.']]] },
  sunk: { rank: 3, sets: [[['eye', '발사함 침묵. 방공망이 꺼졌다.']]] },
  hurt: { rank: 2, gap: 6, sets: [[['me', '맞았다! 아직 난다.']], [['me', '피격, 피격!']], [['eye', '매-1, 연기가 보인다.']]] },
  lowhull: { rank: 3, sets: [[['me', '기체가 떨린다. 오래 못 버틴다.']]] },
  back: { rank: 3, sets: [[['me', '목표 격파. 연료가 샌다. 연기도 난다.'], ['deck', '매-1, 철벽으로 돌아와라. 갑판을 비웠다.'], ['eye', '방위를 보낸다. 표식을 따라가라.']]] },
  lowfuel: { rank: 3, sets: [[['me', '연료 경고. 얼마 안 남았다.'], ['deck', '부스트를 꺼라. 곧장 들어와라.']]] },
  time: { rank: 2, sets: [[['eye', '매-1, 시간이 없다. 서둘러라.']]] },
  approach: { rank: 3, sets: [[['deck', '활주로 정렬. 그대로 내려와라.'], ['me', '갑판이 보인다.']]] },
  trap: { rank: 3, sets: [[['deck', '줄에 걸렸다. 정지.'], ['me', '매-1, 돌아왔다.'], ['deck', '잘 왔다. 철벽은 무사하다.']]] },
  lost: { rank: 3, sets: [[['eye', '매-1, 응답하라. 매-1!']]] },
} as const satisfies Record<string, Cue>;
export type CueId = keyof typeof CUES;
/** 단계가 바뀔 때의 무전 */
export const PHASE_CUE: Partial<Record<ModernPhase, CueId>> = { launch: 'scramble', climb: 'climb', cloud: 'cloud', sam: 'wake', return: 'back', ending: 'approach' };

/** 읽는 데 걸리는 시간(초) */
export const readSec = (text: string): number => 0.9 + text.length * 0.075;
/** 이만큼 밀린 말은 버린다(초) */
const STALE = 7;
const LOG = 14;

/** 무전망: 한 번에 한 사람만 말한다. 급한 말은 끼어들고, 때를 놓친 말은 버린다. 대사표와 화자는 판마다 다르다. */
export class Net<K extends string, V extends string> {
  time = 0;
  now: (Say<V> & { until: number; rank: Rank }) | null = null;
  readonly log: (Say<V> & { sec: number })[] = [];
  private queue: (Say<V> & { rank: Rank; at: number })[] = [];
  private readonly last = new Map<K, number>();
  private readonly turn = new Map<K, number>();
  constructor(private readonly cues: Readonly<Record<K, Cue<V>>>, private readonly voices: Readonly<Record<V, string>>) {}

  /** 말할 거리를 넣는다. 방금 한 말이면 false. */
  say(id: K, fill: Record<string, string | number> = {}): boolean {
    const cue = this.cues[id];
    if (this.time - (this.last.get(id) ?? -Infinity) < (cue.gap ?? 0)) return false;
    this.last.set(id, this.time);
    const no = this.turn.get(id) ?? 0;
    this.turn.set(id, no + 1);
    const lines = cue.sets[no % cue.sets.length]!.map(([by, text]) => ({ by, text: text.replace(/\{(\w+)\}/g, (_, k: string) => String(fill[k] ?? '')), rank: cue.rank, at: this.time }));
    // 급한 말이 오면 덜 급한 말은 끊긴다
    if (this.now && this.now.rank < cue.rank) this.now = null;
    this.queue = this.queue.filter((q) => q.rank >= cue.rank);
    this.queue.push(...lines);
    return true;
  }
  /** 새 줄이 시작되면 그 줄을 돌려준다 */
  step(dt: number): Say<V> | null {
    this.time += dt;
    if (this.now && this.time < this.now.until) return null;
    this.now = null;
    this.queue = this.queue.filter((q) => this.time - q.at < STALE || q.rank === 3);
    const next = this.queue.shift();
    if (!next) return null;
    this.now = { by: next.by, text: next.text, rank: next.rank, until: this.time + readSec(next.text) };
    this.log.push({ by: next.by, text: next.text, sec: this.time });
    if (this.log.length > LOG) this.log.shift();
    return next;
  }
  get state() {
    return { speaker: this.now ? this.voices[this.now.by] : '', line: this.now?.text ?? '', log: this.log.map((l) => ({ speaker: this.voices[l.by], line: l.text, sec: Math.round(l.sec * 10) / 10 })) };
  }
}
/** 항모 출격의 무전망 */
export class Radio extends Net<CueId, Voice> {
  constructor() {
    super(CUES, VOICES);
  }
}
