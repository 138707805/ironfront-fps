import { clamp, lerp, type Rng } from './math';

/** 상륙 저항. 해안 맵의 1단계(해변)에서만 돈다. */
export const ASSAULT = {
  /** 첫 파도가 이어지는 시간(초). 이동안 수비병이 채워지고 적의 재투입이 빠르다. 버티면 숨통이 트인다. */
  surge: 35,
  /** 해변에만 있는 수비병 */
  garrison: 3,
  /** 첫 파도 동안 적의 재투입 시간(초). 그 밖에는 BOT_RESPAWN이다. */
  respawn: 3.2,
} as const;
/** 처음부터 교두보 뒤에 나와 있는 적의 자리. 수비병이 먼저 서고, 남는 자리는 본대가 채운다. */
export const POSTS = [[-17, -7], [-17, 7], [-12.5, 0], [-13, -14], [-13, 14]] as const;

/**
 * 해변에 막 내린 플레이어를 지키는 시간(초). shield까지는 무적이고, until까지 피해가 서서히 제값이 되며 쓰러지지는 않는다.
 * shelter까지는 토치카가 겨누지 않고 봇도 다른 표적을 먼저 고른다.
 */
export const GUARD = { shield: 2, shelter: 8, until: 10, floor: 0.2 } as const;
/** 스폰하고 지난 시간에 따른 피해 배율 */
export const guardOf = (age: number): number =>
  age < GUARD.shield ? 0 : lerp(GUARD.floor, 1, clamp((age - GUARD.shield) / (GUARD.until - GUARD.shield), 0, 1));

/** 제압사격: 표적을 못 본 토치카가 모래밭을 훑는다. 소리와 착탄뿐이고 아무도 다치지 않는다. */
export const BARRAGE = { burst: 6, rate: 0.1, rest: [0.8, 2] as const, miss: [1.6, 5] as const } as const;
export class Barrage {
  private left = 0;
  private wait: number;
  constructor(wait = 0.3) {
    this.wait = wait;
  }
  /** 이번 틱에 한 발 나가면 true */
  step(dt: number, rng: Rng): boolean {
    if ((this.wait -= dt) > 0) return false;
    if (this.left <= 0) this.left = BARRAGE.burst;
    this.wait = --this.left > 0 ? BARRAGE.rate : lerp(...BARRAGE.rest, rng());
    return true;
  }
}

/** 화력이 몰렸다고 보는 기준: 이 시간(초) 안에 이만큼 가까이 떨어지면 무전으로 알린다 */
export const PIN = { window: 2, need: 5, near: 4, gap: 14 } as const;
/** 플레이어 둘레에 떨어진 탄을 세어, 몰리면 한 번 알린다 */
export class Pressure {
  at = -Infinity;
  private hits: number[] = [];

  /** 이번 탄으로 기준을 넘었으면 true. 한 번 알리면 gap초 동안 쉰다. */
  add(time: number): boolean {
    this.hits = this.hits.filter((t) => time - t < PIN.window);
    this.hits.push(time);
    if (this.hits.length < PIN.need || time - this.at < PIN.gap) return false;
    this.at = time;
    return true;
  }
}
