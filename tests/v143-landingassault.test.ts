import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { CRAFT } from '../src/core/landing';
import { LANDING_ACT, LandingAct } from '../src/core/landingact';
import {
  ASSAULT, assaultAt, BEACHHEAD, FERRIES, FLANK_GUNS, HOLD_AT, landerAt, LANDERS, landingsIn, lstRampAt, NO_ASSAULT, RAMP, rampAt, touchAt, tracersAt, TROOPERS, trooperAt,
} from '../src/core/landingassault';
import { ANCHORS, boatAt, LSTS, lstAt, PACE, SETTLED, TOUCH, WAVE_BOATS, WAVE_LOSS } from '../src/core/landingwave';
import { SHORE } from '../src/core/landmap';
import { HALF_Z } from '../src/core/layout';
import { LandingWaveView } from '../src/view/landingwave';

const LOST = WAVE_LOSS.map((l) => l.boat);
const SAFE = WAVE_BOATS.flatMap((_, i) => (LOST.includes(i) ? [] : [i]));
const ASHORE = TROOPERS.flatMap((q, i) => (q.leave < Infinity ? [i] : []));
const clockOf = (from: number, to: number, step: number): number[] => Array.from({ length: Math.floor((to - from) / step) + 1 }, (_, i) => from + i * step);

describe('상륙정: 멈추지 않고 모래까지', () => {
  it('성한 배는 모두 뱃머리를 물가에 댄다', () => {
    for (const i of SAFE) {
      const p = boatAt(i, SETTLED);
      const bow = p.x + CRAFT.len / 2;
      expect(Math.abs(bow - SHORE)).toBeLessThan(3);
      expect(Math.abs(p.z)).toBeGreaterThan(HALF_Z);
    }
  });
  it('닿을 때까지 물러서지 않고 나아가고, 닿으면 선다', () => {
    for (const i of SAFE) {
      const at = touchAt(i);
      const x = clockOf(0, at + 10, 0.5).map((t) => boatAt(i, t).x);
      for (let k = 1; k < x.length; k++) expect(x[k]!).toBeGreaterThanOrEqual(x[k - 1]!);
      expect(boatAt(i, at - 1).x).toBeLessThan(boatAt(i, at).x);
      expect(boatAt(i, at + 5).x).toBeCloseTo(boatAt(i, at).x, 9);
    }
  });
  it('항적은 바다에서 세고 모래에 닿으면 0이다', () => {
    for (const i of SAFE) {
      expect(boatAt(i, 5).wake).toBeCloseTo(1);
      expect(boatAt(i, touchAt(i) + 0.01).wake).toBe(0);
      expect(boatAt(i, SETTLED).wake).toBe(0);
    }
  });
  it('가운데 배들은 우리 배가 닿는 때를 앞뒤로 나눠 닿는다', () => {
    const at = SAFE.map(touchAt);
    expect(Math.min(...at)).toBeGreaterThan(30);
    expect(at.filter((t) => t < TOUCH).length).toBeGreaterThanOrEqual(8);
    expect(Math.max(...at)).toBeLessThan(TOUCH + 54 / PACE + 2);
  });
  it('닿기 전에 맞은 배는 끝내 닿지 못한다', () => {
    for (const { boat, at } of WAVE_LOSS) {
      const plan = TOUCH + WAVE_BOATS[boat]!.lag / PACE;
      expect(touchAt(boat)).toBe(at < plan ? Infinity : plan);
    }
    expect(LOST.filter((i) => touchAt(i) === Infinity).length).toBe(4);
  });
  it('올라앉은 배끼리 서로 뚫지 않는다', () => {
    const z = Array.from({ length: LANDERS }, (_, i) => i).filter((i) => touchAt(i) < Infinity).map((i) => landerAt(i, SETTLED).z).sort((a, b) => a - b);
    for (let i = 1; i < z.length; i++) expect(z[i]! - z[i - 1]!).toBeGreaterThan(CRAFT.wid);
  });
  it('건너는 동안에도 서로 뚫지 않는다', () => {
    for (const t of clockOf(0, 130, 0.5)) {
      const p = Array.from({ length: LANDERS }, (_, i) => landerAt(i, t)).filter((q) => !q.gone);
      for (let a = 0; a < p.length; a++) for (let b = a + 1; b < p.length; b++) {
        if (Math.abs(p[a]!.x - p[b]!.x) < CRAFT.len) expect(Math.abs(p[a]!.z - p[b]!.z), `${t}초 ${a}·${b}`).toBeGreaterThan(CRAFT.wid * 0.8);
      }
    }
  });
});

describe('대형 상륙함: 얕은 물에 닻을 내린다', () => {
  it('해안에서 50~70m 떨어진 곳까지 다가와 선다', () => {
    LSTS.forEach((s, i) => {
      expect(lstAt(i, 0).x).toBeCloseTo(s.x);
      const end = lstAt(i, SETTLED);
      expect(end.x).toBeGreaterThanOrEqual(-120);
      expect(end.x).toBeLessThanOrEqual(-100);
      expect(end.speed).toBe(0);
    });
  });
  it('천천히, 뒤로 가지 않고 온다', () => {
    LSTS.forEach((_, i) => {
      for (const t of clockOf(0, 100, 1)) {
        expect(lstAt(i, t + 1).x).toBeGreaterThanOrEqual(lstAt(i, t).x);
        expect(lstAt(i, t).speed).toBeLessThan(3);
      }
    });
  });
  it('닻을 내린 뒤에야 뱃머리 문이 열리고, 다 열린 뒤에 소형정이 나온다', () => {
    ANCHORS.forEach((a, i) => {
      expect(lstRampAt(i, a.at)).toBe(0);
      expect(lstRampAt(i, a.at + RAMP.wait + RAMP.big)).toBe(1);
      const f = FERRIES[i]!;
      expect(f.at).toBeGreaterThan(a.at + RAMP.wait + RAMP.big);
      expect(landerAt(WAVE_BOATS.length + i, f.at - 0.1).gone).toBe(true);
      expect(landerAt(WAVE_BOATS.length + i, f.at + 0.1).gone).toBe(false);
    });
  });
});

describe('램프', () => {
  it('닿고 0.5초 뒤부터 1.4초에 걸쳐 내려온다', () => {
    for (const i of SAFE) {
      const at = touchAt(i);
      expect(rampAt(i, at + RAMP.wait)).toBe(0);
      expect(rampAt(i, at + RAMP.wait + RAMP.sec / 2)).toBeCloseTo(0.5);
      expect(rampAt(i, at + RAMP.wait + RAMP.sec)).toBe(1);
    }
  });
  it('바다에서는 닫혀 있고 닿지 못한 배는 끝까지 닫혀 있다', () => {
    for (let i = 0; i < LANDERS; i++) expect(rampAt(i, 10)).toBe(0);
    for (const i of LOST.filter((n) => touchAt(n) === Infinity)) expect(rampAt(i, SETTLED)).toBe(0);
  });
  it('닿은 자리는 시각마다 한 번씩만 알린다', () => {
    const list = clockOf(0, 129.9, 0.1).flatMap((t) => landingsIn(t, t + 0.1));
    expect(list).toHaveLength(assaultAt(SETTLED).landed);
    expect(landingsIn(SETTLED, SETTLED + 60)).toEqual([]);
  });
});

describe('병력', () => {
  it('상륙정마다 여덟, 소형정마다 넷이 탄다', () => {
    expect(TROOPERS).toHaveLength(18 * ASSAULT.squad + 3 * ASSAULT.ferry);
    expect(ASHORE).toHaveLength(120);
  });
  it('램프가 내려오기 전에는 아무도 내리지 않는다', () => {
    for (const i of ASHORE) {
      const { lander, leave } = TROOPERS[i]!;
      expect(leave).toBeGreaterThan(touchAt(lander) + RAMP.wait);
      expect(rampAt(lander, leave)).toBeGreaterThan(0.85);
      expect(trooperAt(i, leave - 0.01).state).toBe('aboard');
      expect(trooperAt(i, leave + 0.01).state).toBe('charge');
    }
  });
  it('배에서 나와 뭍 쪽으로만 뛰고, 순간이동하지 않는다', () => {
    for (const i of ASHORE.filter((_, k) => k % 7 === 0)) {
      const { leave } = TROOPERS[i]!;
      let last = trooperAt(i, leave);
      for (const t of clockOf(leave, leave + 25, 0.1)) {
        const p = trooperAt(i, t);
        expect(p.x).toBeGreaterThanOrEqual(last.x - 1e-9);
        expect(Math.hypot(p.x - last.x, p.z - last.z)).toBeLessThanOrEqual(ASSAULT.run * 0.1 + 1e-6);
        last = p;
      }
      expect(last.state).toBe('fire');
    }
  });
  it('돌격하다 첫 엄폐에서 엎드려 쏘고, 다시 뛰어 사격선에 선다', () => {
    for (const i of ASHORE) {
      const { leave } = TROOPERS[i]!;
      const seq = clockOf(leave + 0.01, leave + 25, 0.05).map((t) => trooperAt(i, t).state).filter((s, k, a) => s !== a[k - 1]);
      expect(seq).toEqual(['charge', 'fire', 'charge', 'fire']);
    }
  });
  it('싸움터(±56) 안으로는 한 번도 들어오지 않고 비탈의 진지 앞에서 멈춘다', () => {
    for (const t of clockOf(30, 130, 1)) for (const i of ASHORE) {
      const p = trooperAt(i, t);
      expect(Math.abs(p.z)).toBeGreaterThan(HALF_Z);
      if (p.state !== 'aboard') expect(p.x).toBeLessThanOrEqual(BEACHHEAD.x + 1e-9);
    }
  });
  it('사격선에서는 두 사람이 같은 자리에 서지 않는다', () => {
    const p = ASHORE.map((i) => trooperAt(i, SETTLED));
    for (let a = 0; a < p.length; a++) for (let b = a + 1; b < p.length; b++) expect(Math.hypot(p[a]!.x - p[b]!.x, p[a]!.z - p[b]!.z)).toBeGreaterThan(0.4);
  });
});

describe('사격', () => {
  it('병력과 토치카가 서로 쏘고, 풀의 한도를 넘지 않는다', () => {
    const all = clockOf(60, 200, 0.7).flatMap((t) => {
      const list = tracersAt(t, t);
      expect(list.length).toBeLessThanOrEqual(ASSAULT.shots);
      return list;
    });
    expect(all.some((s) => s.foe)).toBe(true);
    expect(all.some((s) => !s.foe)).toBe(true);
    for (const s of all) expect(s.k >= 0 && s.k < 1).toBe(true);
  });
  it('아군의 탄은 비탈의 토치카로, 적의 탄은 모래밭으로 간다', () => {
    for (const s of tracersAt(SETTLED, 12.3)) {
      if (s.foe) expect(FLANK_GUNS).toContainEqual(s.from);
      else expect(FLANK_GUNS.some((g) => Math.abs(g.x - s.to.x) < 0.1 && Math.abs(g.z - s.to.z) < 3)).toBe(true);
      expect(Math.abs(s.from.z)).toBeGreaterThan(HALF_Z);
      expect(Math.abs(s.to.z)).toBeGreaterThan(HALF_Z);
    }
  });
  it('탐조등이 켜지기 전에는 조용하다', () => {
    for (const t of clockOf(0, 24, 1)) expect(tracersAt(t, t)).toEqual([]);
  });
});

describe('상태와 규칙', () => {
  it('바다 → 돌격 → 교전으로 한 방향으로만 넘어간다', () => {
    const seq = clockOf(0, 200, 1).map((t) => assaultAt(t).phase).filter((s, k, a) => s !== a[k - 1]);
    expect(seq).toEqual(['approach', 'assault', 'hold']);
    expect(assaultAt(0)).toEqual(NO_ASSAULT);
  });
  it('병력 = 뛰는 병력 + 쏘는 병력이고, 수는 줄지 않는다', () => {
    let last = NO_ASSAULT;
    for (const t of clockOf(0, 140, 1)) {
      const s = assaultAt(t);
      expect(s.troops).toBe(s.charging + s.firing);
      for (const k of ['landed', 'ramps', 'anchored', 'troops'] as const) expect(s[k]).toBeGreaterThanOrEqual(last[k]);
      last = s;
    }
  });
  it('매치가 시작될 때 이미 예순 명 넘게 싸우고 있다', () => {
    const s = assaultAt(LANDING_ACT.sec);
    expect(s.landed).toBeGreaterThanOrEqual(10);
    expect(s.troops).toBeGreaterThanOrEqual(60);
  });
  it('90초가 지나도 걷히지 않고, 모두 사격선에 붙어 매치 내내 쏜다', () => {
    expect(HOLD_AT).toBeGreaterThan(LANDING_ACT.sec);
    expect(HOLD_AT).toBeLessThan(LANDING_ACT.sec + 40);
    for (const t of [HOLD_AT, 300, 900, SETTLED]) expect(assaultAt(t)).toEqual({ phase: 'hold', landed: 17, ramps: 17, anchored: 3, troops: 120, charging: 0, firing: 120 });
  });
  it('같은 시각이면 언제 물어도 같은 답이다', () => {
    const snap = () => JSON.stringify([assaultAt(77), TROOPERS.map((_, i) => trooperAt(i, 77)), tracersAt(77, 5)]);
    const a = snap();
    assaultAt(120);
    expect(snap()).toBe(a);
  });
  it('시각마다 0에서 90초까지 바뀌지 않은 일정: 침몰 셋과 기움 둘', () => {
    expect(WAVE_LOSS.map((l) => l.at)).toEqual([12.5, 33, 44, 53, 76]);
    expect(WAVE_LOSS.filter((l) => l.sinks).every((l) => boatAt(l.boat, SETTLED).gone)).toBe(true);
    expect(WAVE_LOSS.filter((l) => !l.sinks).some((l) => boatAt(l.boat, SETTLED).gone)).toBe(false);
  });
});

describe('돌아보는 카메라', () => {
  const act = (t: number, calm = false): LandingAct => Object.assign(Object.create(LandingAct.prototype) as LandingAct, { t, calm });
  it('왼쪽과 오른쪽 모래밭을 한 번씩 보고 앞으로 돌아온다', () => {
    expect(act(41.5).aside).toBeCloseTo(-1);
    expect(act(73).aside).toBeCloseTo(1);
    for (const t of [0, 30, 39.6, 43.8, 60, 70, 76.6, 85]) expect(act(t).aside).toBeCloseTo(0);
  });
  it('움직임 줄이기에서는 돌아보지 않는다', () => {
    for (const t of [41.5, 73]) expect(act(t, true).aside).toBe(0);
  });
});

describe('화면', () => {
  const make = (): LandingWaveView => {
    const g = new THREE.BoxGeometry();
    g.setAttribute('aLife', new THREE.InstancedBufferAttribute(new Float32Array(36), 2));
    return new LandingWaveView({ value: 0 }, new THREE.InstancedMesh(g, new THREE.MeshBasicMaterial(), 18));
  };
  const meshes = (v: LandingWaveView): THREE.Mesh[] => v.shore.children as THREE.Mesh[];
  it('램프, 병력, 예광탄, 적진을 드로우콜 넷으로 그린다', () => {
    const v = make();
    expect(meshes(v)).toHaveLength(4);
    expect(meshes(v).filter((m) => m instanceof THREE.InstancedMesh)).toHaveLength(3);
  });
  it('상태는 규칙의 것과 같고, 옛 상태의 키는 그대로다', () => {
    const v = make();
    v.update(84, 0, true);
    expect(v.assault).toEqual(assaultAt(84));
    expect(Object.keys(v.counts)).toEqual(['boats', 'lst', 'farShips', 'splashes', 'smoke']);
  });
  it('타이틀의 해변에서도 병력이 싸우고 있다', () => {
    const v = make();
    v.update(SETTLED, 3, false);
    expect(v.assault).toMatchObject({ phase: 'hold', troops: 120 });
  });
  it('화면 밖의 병력은 그리지 않지만 상태에는 남는다', () => {
    const v = make();
    const cam = new THREE.PerspectiveCamera(50, 1.6, 0.1, 700);
    cam.position.set(0, 3, 0);
    cam.lookAt(60, 3, 0);
    cam.updateMatrixWorld();
    const troops = meshes(v)[1] as THREE.InstancedMesh;
    v.update(SETTLED, 0, false);
    const all = troops.count;
    v.update(SETTLED, 0, false, cam);
    expect(all).toBeGreaterThanOrEqual(120);
    expect(troops.count).toBe(0);
    expect(v.assault.troops).toBe(120);
  });
});
