import { CUAS } from './cuas';
import { clamp, lerp } from './math';

/** 끊기지 않는 소리라, 바로 옆에서도 총성보다 작게 들리도록 가까움을 여기까지만 올린다 */
export const LOUDEST = 0.7;
/** 드론까지의 거리(m)를 Sound.fpvProp이 받는 가까움으로 바꾼다. 음향 탐지가 닿는 거리 밖은 0이다. */
export const closeness = (dist: number): number => LOUDEST * clamp(1 - dist / CUAS.acoustic, 0, 1);

/** 닿기 이만큼(초) 전부터 경보가 울리고, 울리는 간격(초)은 먼 쪽에서 가까운 쪽으로 좁아진다 */
export const BEAT = { from: 2.5, slow: 0.5, fast: 0.18 } as const;
/** 충돌 경보의 박자. 프레임마다 물어도 정해진 간격에 한 번만 답한다. */
export class AlarmBeat {
  private next = 0;
  /** 지금 울려야 하면 다급함 0..1, 아니면 null. eta가 null이면 다가오는 것이 없다. */
  at(time: number, eta: number | null): number | null {
    if (eta === null || eta > BEAT.from) {
      this.next = 0;
      return null;
    }
    if (time < this.next) return null;
    const k = clamp(1 - eta / BEAT.from, 0, 1);
    this.next = time + lerp(BEAT.slow, BEAT.fast, k);
    return k;
  }
}
