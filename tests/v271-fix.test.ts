import { describe, expect, it } from 'vitest';
import viewmodel from '../src/view/viewmodel.ts?raw';
import telview from '../src/view/missions/infil.ts?raw';
import { mulberry32, wrapAngle } from '../src/core/math';
import { MountainStealth, MountainTel, type MountainOp, type MountEvent } from '../src/core/mountain';
import { buildMountain, massif, SITE } from '../src/core/mountmap';
import { TAKE, TAKE_ORDER, TAMPER, TAMPER_ORDER, IDLE_MOTION, PLANT, PLANT_NAME, PLANT_ORDER, plantMotion, plantSteps, workGaze, workMotion, workNames, workPhaseIndex, workSink, workSound, workSteps, type PlantMotion } from '../src/core/plantmotion';
import { Raid, RAID, type SiteId } from '../src/core/raid';
import { makeNav, Sim } from '../src/core/sim';
import { TEL } from '../src/core/tel';
import { APP_VERSION } from '../src/version';

const DT = 1 / 30;
const land = massif();
const layout = buildMountain();
const nav = makeNav(layout);
type Kind = 'stealth' | 'tel';
/** 내려선 자리에서 시작하는 복합 임무. v220-raid의 틀을 줄여 쓴다 */
const start = <K extends Kind>(op: K, seed = 7) => {
  const rng = mulberry32(seed);
  const m = (op === 'stealth' ? new MountainStealth(land, layout.lamps, rng) : new MountainTel(land, layout.lamps, rng)) as K extends 'stealth' ? MountainStealth : MountainTel;
  const sim = new Sim({ ...layout, solids: Object.assign([...layout.solids], { land }) }, nav, 7, false, undefined, 0, m);
  m.setup(sim);
  sim.player.spawnAt = -99;
  const raid = new Raid(op, land, mulberry32(seed + 1));
  m.brief(raid, sim);
  const log: MountEvent[] = [];
  const f = {
    m: m as MountainOp & { plant?: number; stage?: string }, own: m, sim, raid, log,
    put: (x: number, z: number): void => void Object.assign(sim.player, { x, y: land.height(x, z), z, yaw: 0, pitch: 0, vx: 0, vy: 0, vz: 0 }),
    at: (id: SiteId, off = 1.7): void => {
      const s = raid.site(id)!;
      f.put(s.x - off, s.z);
    },
    run: (sec: number, each?: () => void | boolean): MountEvent[] => {
      const from = log.length;
      for (let t = 0; t < sec - 1e-6; t += DT) {
        if (each?.() === false) break;
        sim.time += DT;
        if (m.aloft) m.fly(sim, DT);
        else m.step(sim, DT);
        log.push(...m.events.splice(0));
      }
      return log.slice(from);
    },
    step: (): void => {
      sim.time += DT;
      if (m.aloft) m.fly(sim, DT);
      else m.step(sim, DT);
      log.push(...m.events.splice(0));
    },
    calm: (): void => m.watch.guards.forEach((g, i) => {
      Object.assign(g.who, { x: -80 + i, z: -60, y: land.height(-80 + i, -60) });
      Object.assign(g, { route: [[-80 + i, -60]], leg: 0 });
    }),
    land: (): void => {
      while (m.phase === 'drop') {
        Object.assign(m, { x: SITE.drop.x, z: SITE.drop.z });
        f.run(1);
      }
      f.put(SITE.drop.x, SITE.drop.z);
      sim.player.hp = 100;
    },
    to: (stage: 'recon' | 'sabotage' | 'strike'): void => {
      if (m.phase === 'drop') f.land();
      f.calm();
      while (!['strike', stage].includes(raid.stage) && raid.skip(m));
      f.run(DT);
    },
  };
  return f;
};

describe('두 손의 몸짓은 하는 일의 갈래마다 다르다', () => {
  it('폭탄 설치(bomb)만 무릎을 꿇고 가방·선·등을 다룬다', () => {
    for (const p of [0.05, 0.3, 0.6, 0.9, 1]) expect(workMotion('bomb', p, true, false)).toEqual(plantMotion(p, true, false));
    const m = plantMotion(0.9, true, false, 0.05);
    expect(m).toMatchObject({ kind: 'bomb', phase: 'arm', kneeling: true, vulnerable: true });
    expect(m.led).toBe(true);
    expect(workNames('bomb')).toEqual(['무릎', '거치', '결선', '점등']);
    expect(workNames('bomb')).toEqual([...PLANT_ORDER.map((k) => PLANT_NAME[k])]);
  });
  it.each(['tamper', 'take'] as const)('%s는 폭탄 설치 자세를 하나도 쓰지 않는다', (kind) => {
    const order = kind === 'tamper' ? TAMPER_ORDER : TAKE_ORDER;
    const seen = new Set<string>();
    for (let i = 0; i <= 200; i++) {
      const m = workMotion(kind, i / 200, true, false, i / 30);
      seen.add(m.phase);
      expect(m.kind).toBe(kind);
      expect(order).toContain(m.phase as string);
      expect(PLANT_ORDER).not.toContain(m.phase as string);
      expect(m).toMatchObject({ vulnerable: true, kneeling: false, led: false });
      expect(m.t < 0 || m.t <= 1).toBe(true);
    }
    expect([...seen].sort()).toEqual([...order].sort());
  });
  it('무력화는 서서 패널을 열고 끊고 뽑고 확인한다', () => {
    expect(workNames('tamper')).toEqual(['패널', '절단', '분리', '확인']);
    expect(workNames('tamper')).not.toEqual(workNames('bomb'));
    expect([0.1, 0.4, 0.7, 0.95].map((p) => workMotion('tamper', p, true, false).phase)).toEqual(['open', 'cut', 'pull', 'check']);
    expect(TAMPER.sink).toBeLessThan(PLANT.sink);
    const deep = workMotion('tamper', 1, true, false);
    expect(workSink(deep)).toBeCloseTo(TAMPER.sink, 6);
    expect(workSink(deep)).toBeLessThan(PLANT.sink);
    expect(workGaze(deep)).toBe(TAMPER.gaze);
    expect(workSteps(workMotion('tamper', 0.3, true, false))).toEqual(['done', 'on', '', '']);
    expect(workPhaseIndex(workMotion('tamper', 0.95, true, false))).toBe(3);
    expect([0.1, 0.4, 0.7, 0.95].map((p) => workSound(workMotion('tamper', p, true, false)))).toEqual([0, 2, 1, 3]);
  });
  it('확보는 지도를 집어 들어 접어 품에 넣는다', () => {
    expect(workNames('take')).toEqual(['집기', '들기', '접기', '넣기']);
    expect([0.1, 0.45, 0.7, 0.95].map((p) => workMotion('take', p, true, false).phase)).toEqual(['reach', 'lift', 'fold', 'stow']);
    expect(TAKE.sink).toBeLessThan(TAMPER.sink);
    expect(workSink(workMotion('take', 1, true, false))).toBeCloseTo(TAKE.sink, 6);
    expect(workSteps(workMotion('take', 0.95, true, false))).toEqual(['done', 'done', 'done', 'on']);
  });
  it('손을 떼면 갈래는 남고 몸짓만 멈춘다', () => {
    const m = workMotion('tamper', 0.5, false, false);
    expect(m).toEqual({ ...IDLE_MOTION, kind: 'tamper', progress: 0.5 });
    expect([m.vulnerable, m.kneeling, m.sink, m.led]).toEqual([false, false, 0, false]);
  });
  it('폭탄 설치의 두 칸 표시와 소리 차례는 예전 그대로다', () => {
    expect(plantSteps(plantMotion(0.1, true, false))).toEqual(['on', '', '', '']);
    expect(plantSteps(plantMotion(1, false, true))).toEqual(['done', 'done', 'done', 'done']);
    expect([0.1, 0.3, 0.6, 0.9].map((p) => workSound(plantMotion(p, true, false)))).toEqual([0, 1, 2, 3]);
    expect(workSound(plantMotion(1, false, true))).toBe(-1);
  });
});

/** 발사대가 조금씩 손을 대는 동안의 몸짓을 모은다 */
const phasesAt = (f: ReturnType<typeof start>, sec: number): PlantMotion[] => {
  const out: PlantMotion[] = [];
  f.run(sec, () => {
    f.m.holding = true;
    out.push(f.raid.motion(f.m, f.sim));
  });
  f.m.holding = false;
  return out;
};

describe('시설마다 맞는 몸짓을 쓴다', () => {
  it('폭탄 설치 작전(tel)의 무력화 시설은 폭탄 설치 몸짓을 하지 않는다', () => {
    const f = start('tel');
    f.to('sabotage');
    f.at('relay');
    const motion = phasesAt(f, RAID.work + 0.2);
    const working = motion.filter((m) => m.vulnerable);
    expect(working.length).toBeGreaterThan(30);
    expect(working.every((m) => m.kind === 'tamper')).toBe(true);
    expect(motion.some((m) => m.phase === 'kneel')).toBe(false);
    expect(motion.some((m) => m.led || m.kneeling)).toBe(false);
    expect(new Set(working.map((m) => m.phase))).toEqual(new Set(['open', 'cut', 'pull', 'check']));
  });
  it('tel 작전의 지도는 확보 몸짓이다', () => {
    const f = start('tel');
    f.to('sabotage');
    f.at('intel');
    const motion = phasesAt(f, RAID.work * 0.6);
    expect(motion.some((m) => m.kind === 'take' && m.vulnerable && m.phase === 'reach')).toBe(true);
    expect(motion.some((m) => m.kind === 'take' && m.vulnerable && m.phase === 'lift')).toBe(true);
    expect(motion.some((m) => m.vulnerable && (m.kind === 'bomb' || m.phase === 'kneel'))).toBe(false);
  });
  it('폭약을 붙이는 레이더만 폭탄 설치 몸짓이다', () => {
    const f = start('tel');
    f.to('sabotage');
    f.at('radar', 2.2);
    const motion = phasesAt(f, RAID.work + 0.2);
    expect(motion.some((m) => m.kind === 'bomb' && m.phase === 'kneel' && m.kneeling)).toBe(true);
    expect(motion.some((m) => m.kind === 'bomb' && m.phase === 'wire')).toBe(true);
    expect(motion.some((m) => m.kind === 'bomb' && m.led)).toBe(true);
    expect(motion.some((m) => m.kind === 'tamper' || m.kind === 'take')).toBe(false);
    expect(f.raid.site('radar')!.fuse).toBeGreaterThanOrEqual(0);
  });
  it('폭탄 설치 작전(stealth)에서도 무력화 시설은 다른 몸짓이다', () => {
    const f = start('stealth');
    f.to('sabotage');
    for (const id of ['relay', 'generator'] as const) {
      f.at(id);
      const motion = phasesAt(f, RAID.work * 0.5);
      expect(motion.some((m) => m.kind === 'tamper' && m.vulnerable), id).toBe(true);
      expect(motion.some((m) => m.vulnerable && m.kind !== 'tamper'), id).toBe(false);
      expect(motion.some((m) => m.phase === 'kneel'), id).toBe(false);
    }
  });
  it('탄약고 폭탄(stealth 주표적)만 폭탄 설치 몸짓이다', () => {
    const f = start('stealth');
    f.to('strike');
    f.put(f.own.at.x - 1.5, f.own.at.z);
    const motion = phasesAt(f, 1.5);
    expect(motion.some((m) => m.kind === 'bomb' && m.phase === 'kneel' && m.kneeling)).toBe(true);
    expect(motion.some((m) => m.kind === 'bomb' && m.vulnerable && m.sink > 0)).toBe(true);
  });
  it('tel 작전에는 탄약고 폭탄 몸짓이 없다', () => {
    const f = start('tel');
    f.to('strike');
    const motion = phasesAt(f, 0.5);
    expect(motion.some((m) => m.vulnerable)).toBe(false);
    expect(motion.every((m) => m.kind !== 'tamper' && m.kind !== 'take')).toBe(true);
  });
});

describe('이동식 발사대는 바퀴로 굴러간다', () => {
  const moving = () => {
    const f = start('tel');
    f.land();
    f.calm();
    return f;
  };
  it('길 모퉁이에서 홱 돌지 않고 최대 TEL.turn 빠르기로 돈다', () => {
    const f = moving();
    const m = f.own as MountainTel;
    let maxTurn = 0;
    let maxLag = 0;
    let corner = 0;
    let prevYaw = m.yaw;
    let prevHeading = m.heading;
    for (let i = 0; i < 90 * 30; i++) {
      f.step();
      const jump = Math.abs(wrapAngle(m.yaw - prevYaw));
      if (jump > 0.1) corner = Math.max(corner, jump);
      maxLag = Math.max(maxLag, Math.abs(wrapAngle(m.yaw - m.heading)));
      maxTurn = Math.max(maxTurn, Math.abs(wrapAngle(m.heading - prevHeading)));
      prevYaw = m.yaw;
      prevHeading = m.heading;
    }
    expect(corner).toBeGreaterThan(0.3);
    expect(maxLag).toBeGreaterThan(0.15);
    expect(maxTurn).toBeLessThanOrEqual(TEL.turn * DT + 1e-6);
    expect(maxTurn).toBeGreaterThan(TEL.turn * DT * 0.5);
  });
  it('멈춰 있을 때는 바퀴가 굴러간 거리가 늘지 않고 차체가 길에 정면을 맞춘다', () => {
    const f = moving();
    const m = f.own as MountainTel;
    let seen = false;
    f.run(120, () => {
      if (m.moving) seen = true;
      return !(seen && !m.moving);
    });
    expect([seen, m.moving]).toEqual([true, false]);
    const at = m.traveled;
    const log = f.run(2);
    expect(log.some((e) => e.t === 'moving')).toBe(false);
    expect(m.traveled).toBe(at);
    expect(m.heading).toBeCloseTo(m.yaw, 6);
  });
  it('움직이면 굴러간 거리가 늘고, 멈추면 선다', () => {
    const f = moving();
    const m = f.own as MountainTel;
    const log = f.run(60);
    expect(log.some((e) => e.t === 'moving' && e.on)).toBe(true);
    expect(log.some((e) => e.t === 'moving' && !e.on)).toBe(true);
    expect(m.traveled).toBeGreaterThan(10);
    const stopLog = f.run(TEL.hide + 30);
    expect(stopLog.some((e) => e.t === 'moving' && !e.on)).toBe(true);
    expect(m.moving).toBe(false);
    expect(Math.abs(m.traveled - Math.round(m.traveled))).toBeLessThan(1);
    expect(m.heading).toBeCloseTo(m.yaw, 3);
  });
  it('발사관을 세우면 더 굴러가지 않는다', () => {
    const f = moving();
    const m = f.own as MountainTel;
    f.run(TEL.hide + 2);
    m.countdown = TEL.erect / 2;
    const at = m.traveled;
    f.run(1);
    expect(m.moving).toBe(false);
    expect(m.traveled).toBe(at);
    expect(m.erect).toBeGreaterThan(0.4);
  });
  it('화면은 출렁이는 사람 걸음을 쓰지 않고 바퀴와 조향과 발사관 조준으로 그린다', () => {
    expect(telview).not.toContain('Math.abs(Math.sin(time * 13))');
    for (const s of ['InstancedMesh', 'traveled', 'heading', 'turret', 'm.erect * (Math.PI / 2 - 0.06)']) expect(telview, s).toContain(s);
    expect(telview).not.toContain('-m.erect');
    expect(telview).toContain('this.wheels.setMatrixAt');
    expect(telview).toContain('-traveled / TEL_RIG.r');
    expect(telview).toContain('wantSteer');
    expect(telview).toContain('Math.cos(a) * 0.56');
  });
});

describe('화면의 두 손도 갈래를 따로 그린다', () => {
  it('폭탄 설치의 가방·선·등은 bomb에서만, 니퍼·패널은 tamper, 지도는 take에서만 보인다', () => {
    expect(viewmodel).toContain("bag.visible = kind === 'bomb'");
    expect(viewmodel).toContain("box.visible = kind === 'tamper'");
    expect(viewmodel).toContain("paper.visible = kind === 'take'");
    expect(viewmodel).toContain("cutter.visible = kind === 'tamper'");
    expect(viewmodel).toContain("lamp.visible = false");
    expect(viewmodel).not.toContain('charge: boolean');
    expect(viewmodel).not.toMatch(/charge\)/);
  });
  it('판 번호는 0.27.1이다', () => expect(APP_VERSION).toBe('0.27.1'));
});
