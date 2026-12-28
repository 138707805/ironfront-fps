import { NOVA, PLACES, RADIO, teamOf, type Place, type RadioKind } from '../story';
import type { PointId } from './conquest';
import { BARREL_BLAST } from './explosion';
import type { Team } from './math';
import type { GameEvent, Sim } from './sim';

/** 토스트 하나가 떠 있는 시간과, 다음 토스트까지의 숨 고르기 (초) */
export const HOLD = 3;
export const BREATH = 0.35;
/** 더 급한 무전도 이만큼은 읽게 둔 뒤에 끼어든다 */
export const MIN_SHOW = 1.5;
/** 이보다 오래 기다린 무전은 이미 지난 일이라 버린다 */
export const STALE = 5;
export const MAX_QUEUE = 3;
/** 드럼통 폭발이 이 시간 안에 이웃에서 이어지면 연쇄로 본다 */
const CHAIN_WINDOW = 0.5;

/** level이 높을수록 먼저 나간다. gap은 같은 종류의 재방송 간격(초)이고, Infinity면 라운드에 한 번뿐이다. */
export const RULES: Record<RadioKind, { level: 0 | 1 | 2 | 3; gap: number }> = {
  ally50: { level: 3, gap: Infinity },
  enemy50: { level: 3, gap: Infinity },
  chain: { level: 2, gap: 8 },
  lost: { level: 2, gap: 5 },
  ace: { level: 2, gap: 8 },
  ally100: { level: 2, gap: Infinity },
  enemy100: { level: 2, gap: Infinity },
  start: { level: 1, gap: Infinity },
  captured: { level: 1, gap: 5 },
  enemyCaptured: { level: 1, gap: 5 },
  triple: { level: 1, gap: 6 },
  double: { level: 1, gap: 6 },
  contest: { level: 0, gap: 8 },
  respawn: { level: 0, gap: 8 },
  orderFollow: { level: 2, gap: 4 },
  orderAttack: { level: 2, gap: 4 },
  orderDefend: { level: 2, gap: 4 },
  droneUp: { level: 2, gap: 4 },
  droneDown: { level: 0, gap: 4 },
  winstreak: { level: 1, gap: 8 },
  ashore: { level: 1, gap: Infinity },
  breachOpen: { level: 3, gap: Infinity },
  cliffOpen: { level: 3, gap: Infinity },
  pillboxDown: { level: 2, gap: 6 },
  pinned: { level: 3, gap: 8 },
  boatDown: { level: 2, gap: Infinity },
  manDown: { level: 1, gap: 8 },
  holdout: { level: 2, gap: Infinity },
};

const ORDER_KIND = { follow: 'orderFollow', attack: 'orderAttack', defend: 'orderDefend' } as const;

export interface Toast {
  kind: RadioKind;
  by: string;
  team: Team;
  text: string;
  /** 같은 주제의 새 소식이 오면 기다리던 옛 소식을 대신한다 */
  topic: string;
  /** 접수된 시각, 화면에 뜨면 뜬 시각 */
  at: number;
}

/** 전투 상황을 듣고 한 번에 하나씩 내보내는 무전. 시계는 매치 시간이라 일시정지하면 함께 멈춘다. */
export class Radio {
  current: Toast | null = null;
  last: Toast | null = null;
  queue: Toast[] = [];
  private freeAt = 0;
  private readonly aired = new Map<RadioKind, number>();
  private readonly line = new Map<RadioKind, number>();
  private readonly fights = new Set<PointId>();
  private blast = { x: 0, z: 0, at: -9 };

  /** places: {p} 자리에 부를 거점 이름 */
  constructor(private readonly places: readonly Place[] = PLACES) {}

  /** 접수되면 true. ready로 지금 말할 수 있는 사람인지 거른다. */
  say(kind: RadioKind, time: number, point?: PointId, ready: (by: string) => boolean = () => true): boolean {
    const { level, gap } = RULES[kind];
    if (time - (this.aired.get(kind) ?? -Infinity) < gap) return false;
    const toast = this.compose(kind, time, point, ready);
    if (this.queue.some((q) => q.topic === toast.topic)) {
      if (!level) return false;
      this.queue = this.queue.filter((q) => q.topic !== toast.topic);
    }
    this.aired.set(kind, time);
    // 급한 것부터, 같은 급이면 먼저 온 것부터
    this.queue.push(toast);
    this.queue.sort((a, b) => RULES[b.kind].level - RULES[a.kind].level);
    if (this.queue.length > MAX_QUEUE) this.queue.pop();
    return true;
  }

  /** 규칙을 건너뛰고 바로 띄운다 (자동 검증용) */
  force(kind: RadioKind, time: number, point: PointId = 'A'): Toast {
    this.aired.set(kind, time);
    return this.air(this.compose(kind, time, point, () => true), time);
  }

  /** 매 프레임 호출. 새로 뜬 무전이 있으면 돌려준다. floor보다 덜 급한 소식은 기다린다. */
  update(time: number, floor = 0): Toast | null {
    const { current } = this;
    if (current && time - current.at >= HOLD) {
      this.current = null;
      this.freeAt = current.at + HOLD + BREATH;
    }
    this.queue = this.queue.filter((q) => RULES[q.kind].gap === Infinity || time - q.at < STALE);
    const next = this.queue[0];
    if (!next || RULES[next.kind].level < floor) return null;
    const free = this.current
      ? RULES[next.kind].level > RULES[this.current.kind].level && time - this.current.at >= MIN_SHOW
      : time >= this.freeAt;
    if (!free) return null;
    this.queue.shift();
    return this.air(next, time);
  }

  /** 매치 이벤트를 무전거리로 옮긴다 */
  hear(e: GameEvent, sim: Sim): void {
    const say = (kind: RadioKind, point?: PointId): boolean => this.say(kind, sim.time, point, canTalk(sim));
    if (e.t === 'stage') {
      // 캠페인에서는 대화 장면이 전선 소식을 대신한다
      if (!e.done && !sim.act) say(e.stage === 2 ? 'breachOpen' : 'cliffOpen');
    } else if (e.t === 'pillbox') {
      if (e.broke) say('pillboxDown');
    } else if (e.t === 'pinned') {
      // 늦으면 소용없는 경고라, 떠 있던 말을 끊고 바로 내보낸다
      if (say('pinned') && this.current) {
        this.current = null;
        this.freeAt = sim.time;
      }
    } else if (e.t === 'point') {
      // 해안에서 거점을 얻은 소식은 전선 무전이 대신한다
      if (sim.front && e.ev.kind === 'captured' && e.ev.team === 'ally') return;
      if (e.ev.kind === 'captured') say(e.ev.team === 'ally' ? 'captured' : 'enemyCaptured', e.point.id);
      else if (e.ev.team === 'ally') say('lost', e.point.id);
    } else if (e.t === 'streak') {
      if (e.count === 2) say('double');
      else if (e.count === 3) say('triple');
      else if (e.count === 5) say('ace');
    } else if (e.t === 'explosion' && e.big) {
      const b = this.blast;
      if (sim.time - b.at <= CHAIN_WINDOW && Math.hypot(e.x - b.x, e.z - b.z) <= BARREL_BLAST.radius) say('chain');
      this.blast = { x: e.x, z: e.z, at: sim.time };
    } else if (e.t === 'spawn' && e.who === sim.player) say('respawn');
    else if (e.t === 'order') say(ORDER_KIND[e.order.type]);
    else if (e.t === 'drone') say(e.on ? 'droneUp' : 'droneDown');
    else if (e.t === 'winstreak') say('winstreak');
  }

  /** 이벤트로 오지 않는 상황: 교전 시작과 티켓 고비 */
  watch(sim: Sim): void {
    for (const p of sim.points) {
      if (!p.contested) this.fights.delete(p.id);
      else if (!this.fights.has(p.id)) {
        this.fights.add(p.id);
        this.say('contest', sim.time, p.id, canTalk(sim));
      }
    }
    if (sim.act) return;
    for (const t of ['ally', 'enemy'] as const) {
      const left = sim.tickets[t];
      if (left <= 50) {
        // 한꺼번에 50까지 내려갔다면 100 알림은 이미 늦은 소식이다
        this.aired.set(`${t}100`, sim.time);
        this.say(`${t}50`, sim.time, undefined, canTalk(sim));
      } else if (left <= 100) this.say(`${t}100`, sim.time, undefined, canTalk(sim));
    }
  }

  private air(t: Toast, time: number): Toast {
    return (this.current = this.last = { ...t, at: time });
  }

  /** 말할 수 있는 사람의 대사 중 지난번 다음 것. 모든 상황에 노바의 대사가 있어 반드시 하나는 나온다. */
  private compose(kind: RadioKind, time: number, point: PointId | undefined, ready: (by: string) => boolean): Toast {
    const lines = RADIO[kind];
    const prev = this.line.get(kind) ?? -1;
    const order = lines.map((_, i) => (prev + 1 + i) % lines.length);
    const pick = order.find((i) => ready(lines[i]![0]))!;
    this.line.set(kind, pick);
    const [by, line] = lines[pick]!;
    const streak = kind === 'double' || kind === 'triple' || kind === 'ace';
    return {
      kind, by, team: teamOf(by), at: time, topic: point ?? (streak ? 'streak' : kind.startsWith('order') ? 'order' : kind),
      text: line.replace('{p}', this.places.find((p) => p.id === point)?.short ?? ''),
    };
  }
}

/** 쓰러진 대원은 무전을 치지 못한다. 노바는 전장 밖에 있어 늘 응답한다. */
const canTalk = (sim: Sim) => (by: string): boolean => by === NOVA.callsign || sim.soldiers.some((s) => s.name === by && s.alive);
