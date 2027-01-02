// @ts-expect-error 이 저장소에는 node 형 정의가 없다
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { Bomber, BOMB_RUN, MATES, SIGHT, type BomberEvent } from '../src/core/bomber';
import { CRISIS } from '../src/core/crisis';
import { Drop, DROP } from '../src/core/drop';
import { buildField } from '../src/core/fieldmap';
import { buildLanding } from '../src/core/landmap';
import { buildLayout, type Layout } from '../src/core/layout';
import { mulberry32 } from '../src/core/math';
import { BOX, CRIPPLED, FORMATION, MAYDAY, Mayday, type MaydayEvent } from '../src/core/mayday';
import { groundUnder, makeBody, PHYS, stepBody } from '../src/core/physics';
import { idleInput, makeNav, MAX_HP, Sim, type PlayerInput } from '../src/core/sim';
import type { Solids } from '../src/core/solids';
import { coverAt } from '../src/core/trench';
import { AT, AtKit, HeavyGun, HMG, spotOf } from '../src/core/trenchguns';
import { buildTrench, BUNKERS, BUNKER_Y, bunkerAt, COMMS, DEPTH, HMG_POSTS, inTrench, ROOFS, underRoof } from '../src/core/trenchmap';
import { Rush, RUSH, type RushEvent } from '../src/core/trenchrush';
import { shellDamage, TrenchWar } from '../src/core/trenchwar';
import { Vault, VAULT, vaultPlan } from '../src/core/vault';
import { VERSION } from '../src/mp/roomcore';
import { buildBeach } from '../normandy/src/core/normandy';
import { CAMPAIGN10 } from '../src/story';
import { APP_VERSION } from '../src/version';

const read = (p: string): string => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8') as string;
const html = read('index.html');
const css = read('src/style.css');
const game = read('src/game.ts');
const DT = 1 / 30;

/* ====================== ① 타이틀 ====================== */
describe('타이틀: 큰 단추 네 개', () => {
  const menu = html.slice(html.indexOf('id="title-menu"')).split('</nav>')[0]!.split('<dialog')[0]!;
  it.each([['title-btn-single-campaign', '싱글 캠페인'], ['title-btn-multi-campaign', '멀티 캠페인'], ['title-btn-single-battle', '싱글 대전'], ['title-btn-multi-battle', '멀티 대전']])('%s는 「%s」이고 하나뿐이다', (id, name) => {
    expect(html.split(`data-testid="${id}"`)).toHaveLength(2);
    expect(html.slice(html.indexOf(`data-testid="${id}"`)).split('</button>')[0]).toContain(name);
    expect(menu).toContain(id);
  });
  it('싱글 캠페인 창에 세 캠페인과 뒤로 단추가 있다', () => {
    const sheet = html.slice(html.indexOf('<dialog id="single-campaign"')).split('</dialog>')[0]!;
    for (const s of ['campaign-arc1', 'campaign-arc2-normandy', 'campaign-multiview', 'href="normandy/"', 'id="campaign-open"', 'id="tide-open"', 'id="single-campaign-back"', '제1전역: 최후의 불빛', '제2전역: 노르망디 상륙', '다중 시점 상륙전']) expect(sheet, s).toContain(s);
  });
  it('싱글 대전 창에 맵 카드와 PLAY가 있다', () => {
    const sheet = html.slice(html.indexOf('<dialog id="single-battle"')).split('</dialog>')[0]!;
    for (const s of ['id="modes"', 'data-testid="title-play"']) expect(sheet, s).toContain(s);
  });
  it('키 표는 처음에 접혀 있고 ? 단추로만 열린다', () => {
    const sheet = html.slice(html.indexOf('<dialog id="keys-help"')).split('</dialog>')[0]!;
    expect(sheet).toContain('data-testid="title-controls"');
    expect(html.match(/<dialog id="keys-help"[^>]*>/)![0]).not.toMatch(/\sopen/);
    expect(html).toContain('data-testid="title-keys-help"');
  });
  it('전부터 있던 이름표를 모두 지킨다', () => {
    for (const id of ['title-play', 'title-campaign', 'title-multiview', 'title-normandy', 'title-mp', 'title-briefing', 'title-codex', 'title-loadout', 'title-journal', 'title-controls', 'title-mute', 'title-aim-assist', 'title-fullscreen', 'title-version']) expect(html.split(`data-testid="${id}"`).length - 1, id).toBe(1);
  });
});

/* ====================== ② 참호전 ====================== */
const trench = buildTrench();
const trenchNav = makeNav(trench);
const war = (seed = 1): { m: TrenchWar; sim: Sim } => {
  const m = new TrenchWar(seed);
  const sim = new Sim(trench, trenchNav, seed, false, undefined, 0, m);
  m.setup(sim);
  return { m, sim };
};
const hush = (m: TrenchWar, sim: Sim): void => void (m.news.length = m.out.length = m.events.length = m.fpv.events.length = sim.events.length = 0);

describe('참호전: 병사의 움직임', () => {
  it.each([[1, -1.5, 3.6], [2, -24, -4], [3, 11, 9]])('시드 %i: 벽에 끼거나 참호를 벗어나거나 제자리에서 떨지 않는다', (seed, x, z) => {
    const { m, sim } = war(seed);
    const p = sim.player;
    Object.assign(p, { x, z });
    const bad = { out: 0, wall: 0, jitter: 0, stuck: 0, frames: 0, overlap: 0 };
    const seen = new Map<number, { x: number; z: number; len: number; want: number; t: number }>();
    for (let t = 0; t < 75; t += DT) {
      Object.assign(p, { hp: 100, alive: true });
      m.line = 100;
      sim.step(DT, idleInput());
      hush(m, sim);
      const bots = sim.soldiers.filter((s) => s.alive && s.brain);
      for (const s of bots) {
        bad.frames++;
        if (!inTrench(s.x, s.z) || s.y > 0.9) bad.out++;
        if (sim.solids.some((w) => w.y0 < s.y + 1.4 && w.y1 > s.y + PHYS.step && Math.hypot(s.x - Math.max(w.x0, Math.min(w.x1, s.x)), s.z - Math.max(w.z0, Math.min(w.z1, s.z))) < PHYS.radius - 0.06)) bad.wall++;
        for (const o of bots) if (o.id > s.id && Math.abs(o.y - s.y) < 1 && Math.hypot(o.x - s.x, o.z - s.z) < 0.55) bad.overlap++;
        const h = seen.get(s.id) ?? seen.set(s.id, { x: s.x, z: s.z, len: 0, want: 0, t: 0 }).get(s.id)!;
        h.len += Math.hypot(s.vx, s.vz) * DT;
        if (s.brain!.path.length) h.want += DT;
        if ((h.t += DT) < 2) continue;
        const d = Math.hypot(s.x - h.x, s.z - h.z);
        if (h.len > 2.5 && d < 0.5) bad.jitter++;
        if (h.want > 1.7 && d < 0.3) bad.stuck++;
        Object.assign(h, { x: s.x, z: s.z, len: 0, want: 0, t: 0 });
      }
    }
    expect(bad.frames).toBeGreaterThan(3000);
    expect([bad.out, bad.wall]).toEqual([0, 0]);
    expect(bad.overlap / bad.frames).toBeLessThan(0.01);
    expect(bad.jitter + bad.stuck).toBeLessThanOrEqual(3);
  });
});

describe('참호전: 덮개와 대피굴과 교통호', () => {
  it('덮개마다 통나무 지붕이 실제로 머리 위를 막는다', () => {
    for (const r of ROOFS) {
      const [x, z] = [(r.x0 + r.x1) / 2, (r.z0 + r.z1) / 2];
      expect(underRoof(x, z), `${x},${z}`).toBe(true);
      expect(trench.solids.some((s) => x > s.x0 && x < s.x1 && z > s.z0 && z < s.z1 && s.y0 > 1.5 && s.y1 < 3), `${x},${z}`).toBe(true);
    }
  });
  it.each(BUNKERS)('대피굴 $id: 계단으로 걸어 내려가고 다시 올라온다', (k) => {
    const { sim } = war(3);
    const p = sim.player;
    Object.assign(p, { x: (k.well.x0 + k.well.x1) / 2, z: 1.6, y: 0 });
    const walk = (yaw: number, n: number): void => {
      for (let i = 0; i < n; i++) {
        p.hp = 100;
        sim.step(DT, { ...idleInput(), mz: 1, yaw });
      }
    };
    walk(Math.PI, 60);
    expect(p.y).toBeCloseTo(BUNKER_Y);
    expect([bunkerAt(p)?.id, coverAt(p)]).toEqual([k.id, 'roof']);
    const to = trenchNav.nearest({ x: (k.room.x0 + k.room.x1) / 2, y: BUNKER_Y, z: (k.room.z0 + k.room.z1) / 2 });
    expect(trenchNav.nodes[to]!.y).toBeCloseTo(BUNKER_Y);
    walk(0, 90);
    expect(p.y).toBeGreaterThanOrEqual(0);
  });
  it('포탄은 덮개 밑에서 가장 적게, 들판에서 가장 많이 아프다', () => {
    const [roof, ditch, open] = (['roof', 'trench', 'open'] as const).map((w) => shellDamage(w, 0)) as [number, number, number];
    expect(roof).toBeLessThan(ditch / 5);
    expect(ditch).toBeLessThan(open / 2);
  });
  it('교통호는 어디서든 길로 이어진다', () => {
    const home = trenchNav.nearest({ x: 0, y: 0, z: 0 });
    for (const c of COMMS) for (const [x, z] of c) expect(trenchNav.path(home, trenchNav.nearest({ x, y: 0, z })).length, `${x},${z}`).toBeGreaterThan(0);
  });
});

describe('참호전: 포격 → 기관총 → 돌격', () => {
  it('포격이 걷히면 그때 돌격이 시작되고, 막아야 국면이 끝난다', () => {
    const { m, sim } = war(5);
    const p = sim.player;
    Object.assign(p, { x: -1.5, z: 3.6 });
    const order: string[] = [];
    for (let t = 0; t < 120 && !order.includes('rush'); t += DT) {
      Object.assign(p, { hp: 100, alive: true });
      m.line = 100;
      sim.step(DT, idleInput());
      for (const e of m.news) if (['siren', 'lifted', 'rush'].includes(e.t) && !order.includes(e.t)) order.push(e.t);
      hush(m, sim);
    }
    expect(order).toEqual(['siren', 'lifted', 'rush']);
    expect([m.phase, m.rush.on]).toEqual(['barrage', true]);
  });
  it('돌격은 철조망을 지나 흉벽까지 오고, 두면 뛰어내려 참호선을 깎는다', () => {
    const r = new Rush(mulberry32(4));
    r.begin(RUSH.barrage);
    let worn = 0;
    const log: RushEvent[] = [];
    for (let t = 0; t < 60; t += DT) {
      worn += r.step(DT, t, { x: 0, y: 0, z: 0 }, []);
      log.push(...r.events.splice(0));
    }
    expect(r.stats.sent).toBe(RUSH.barrage.reduce((a, b) => a + b, 0));
    expect(r.stats.leaked).toBe(r.stats.sent);
    expect(worn).toBeGreaterThan(r.stats.sent * RUSH.breach);
    for (const t of ['rush', 'lob', 'leap', 'volley'] as const) expect(log.some((e) => e.t === t), t).toBe(true);
  });
  it('달리는 적끼리 포개지지 않고, 전차를 뚫고 지나가지 않는다', () => {
    const r = new Rush(mulberry32(9));
    const box = { x0: -7, x1: -3, y0: DEPTH, y1: 4, z0: -24, z1: -17, mat: 'metal' as const };
    r.begin([16]);
    let inside = 0;
    for (let t = 0; t < 12; t += DT) {
      r.step(DT, t, { x: -5, y: 0, z: 0 }, [box]);
      for (const c of r.alive) if (c.x > box.x0 && c.x < box.x1 && c.z > box.z0 && c.z < box.z1) inside++;
    }
    expect(inside).toBe(0);
  });
  it('기관총은 곁에서만 잡히고, 오래 당기면 잠겼다가 식고, 탄띠가 비면 갈아야 한다', () => {
    const g = new HeavyGun();
    expect(g.mount({ x: 0, z: 12 })).toBe(false);
    expect(g.mount(HMG_POSTS[1]!)).toBe(true);
    let [t, shots] = [0, 0];
    while (!g.jamT && t < 30) shots += g.step(DT, true, (t += DT));
    expect(shots).toBeGreaterThan(60);
    expect(shots).toBeLessThan(HMG.belt);
    expect(g.step(DT, true, t)).toBe(0);
    for (let i = 0; i < (HMG.lock + 0.2) / DT; i++) g.step(DT, false, (t += DT));
    expect([g.jamT, g.heat < 60]).toEqual([0, true]);
    // 끊어 쏘면 잠기지 않고 탄띠를 비운다
    for (let i = 0; g.ammo && !g.reloadT && i < 4000; i++) g.step(DT, i % 45 < 15, (t += DT));
    expect(g.reloadT).toBeGreaterThan(0);
    for (let i = 0; i < (HMG.reload + 0.1) / DT; i++) g.step(DT, false, (t += DT));
    expect([g.ammo, g.belts]).toEqual([HMG.belt, HMG.belts - 1]);
  });
  it('기관총으로 들판의 돌격을 쓰러뜨린다', () => {
    const { m, sim } = war(6);
    m.enterPhase('barrage');
    m.rush.begin([12]);
    const p = sim.player;
    Object.assign(p, HeavyGun.stand(1));
    expect(m.hmg.mount(p)).toBe(true);
    for (let t = 0; t < 14; t += DT) {
      Object.assign(p, { hp: 100, alive: true });
      const eye = sim.eye(p);
      const c = m.rush.alive.sort((a, b) => b.z - a.z)[0];
      const input: PlayerInput = { ...idleInput(), fire: !!c && m.hmg.heat < 85, ...(c && { yaw: Math.atan2(-(c.x - p.x), -(c.z - p.z)), pitch: Math.atan2(c.y + 0.9 - eye.y, Math.hypot(c.x - p.x, c.z - p.z)) }) };
      sim.step(DT, m.hands(sim, input));
      hush(m, sim);
    }
    expect(m.rush.stats.felled).toBeGreaterThanOrEqual(8);
  });
});

describe('참호전: 대전차 무기와 피아 식별', () => {
  it('옆·뒤·궤도가 정면보다 아프고 약점으로 센다', () => {
    const shot = (x: number, z: number, high: number) => spotOf({ x, y: 0, z }, Math.PI, high);
    const front = shot(0, -1, 2);
    const side = shot(1, 0, 2);
    const rear = shot(0, 1, 2);
    const track = shot(1, 0, 0.4);
    expect([front.zone, side.zone, rear.zone]).toEqual(['front', 'side', 'rear']);
    expect([front.weak, side.weak, rear.weak]).toEqual([false, true, true]);
    expect([side.k > front.k, rear.k > side.k, track.track, track.k > side.k]).toEqual([true, true, true, true]);
  });
  it('무기마다 탄 수와 장전과 걸음이 다르고, 장전이 끝나야 다시 나간다', () => {
    const k = new AtKit();
    expect(k.fire({ x: 0, y: 0, z: 0 }, 0, 0)).toBeNull();
    k.pick('recoilless');
    expect(k.pace).toBeLessThan(AT.rocket.pace);
    expect(k.fire({ x: 0, y: 0, z: 0 }, 0, 0)).not.toBeNull();
    expect([k.ready, k.ammo.recoilless]).toEqual([false, AT.recoilless.carry - 1]);
    for (let t = 0; t < AT.recoilless.reload + 0.1; t += DT) k.step(DT);
    expect(k.ready).toBe(true);
  });
  it('전차는 저마다 편이 적혀 있고, 뒤를 맞힌 무반동총 한 발에 부서져 전과로 남는다', () => {
    const { m, sim } = war(8);
    m.enterPhase('armor');
    for (let t = 0; t < 4; t += DT) {
      Object.assign(sim.player, { hp: 100, alive: true });
      sim.step(DT, idleInput());
    }
    const report = m.report(sim.player);
    expect(m.armor.length).toBeGreaterThan(0);
    expect(report.tanks.every((t: { allegiance: string }) => t.allegiance === 'enemy')).toBe(true);
    expect(report.allyTanks.every((t: { allegiance: string }) => t.allegiance === 'ally')).toBe(true);
    const { foe } = m.armor[0]!;
    Object.assign(sim.player, makeBody(foe.x, DEPTH, foe.z - 12), { hp: 100 });
    expect(m.takeAt('recoilless')).toBe('recoilless');
    expect(m.fireAt(sim, Math.PI, -0.02)).toBe(true);
    for (let t = 0; t < 1; t += DT) {
      Object.assign(sim.player, { hp: 100, alive: true });
      sim.step(DT, { ...idleInput(), yaw: Math.PI });
    }
    expect(m.at).toMatchObject({ kills: 1, weakHits: 1 });
  });
  it('상태에 대피·기관총·대전차 칸이 있다', () => {
    const { m, sim } = war(2);
    const r = m.report(sim.player);
    expect(r.hmg).toMatchObject({ mounted: false, heat: 0, ammo: HMG.belt, reloading: false });
    expect(r.at).toMatchObject({ weapon: null, kills: 0, weakHits: 0 });
    for (const k of ['roof', 'dugout', 'rush', 'allyTanks']) expect(r, k).toHaveProperty(k);
  });
  it.each(['trenchWarMountHmg', 'trenchWarLeaveHmg', 'trenchWarAt', 'trenchWarFireAt', 'trenchWarShelter', 'bomberDrop', 'bomberMayday', 'bomberState', 'dropState', 'dropCrash', 'vaultState', 'vault'])('검증 훅 %s가 있다', (k) => expect(game.split(new RegExp(`\\n {4}${k}: \\(`))).toHaveLength(2));
  it('손가락 단추의 이름표가 하나씩 있다', () => {
    for (const id of ['t-hmg', 't-at', 't-shelter', 't-bomb-drop', 't-vault']) expect(html.split(` id="${id}"`), id).toHaveLength(2);
  });
});

/* ====================== ③ 공수와 폭격기 ====================== */
describe('공수: 뛰지 않으면 함께 떨어진다', () => {
  const run = (d: Drop, sec: number): string[] => {
    const log: string[] = [];
    for (let t = 0; t < sec; t += DT) {
      d.step(DT);
      log.push(...d.events.splice(0).map((e) => e.t));
    }
    return log;
  };
  it('초록 불 뒤로 제한 시간을 세고, 넘기면 기체가 무너져 땅에 부딪힌다', () => {
    const d = new Drop(mulberry32(1), CRISIS.drop);
    expect(d.left).toBeNull();
    run(d, CRISIS.drop.green + 0.1);
    expect(d.left!).toBeGreaterThan(5);
    const log = run(d, d.left! + 0.2);
    expect([d.phase, d.left, log.includes('doom'), log.includes('jump')]).toEqual(['crash', null, true, false]);
    expect(d.jump()).toBe(false);
    const alt = d.alt;
    const end = run(d, 14);
    expect([end.includes('wreck'), end.includes('land'), d.wrecked]).toEqual([true, false, true]);
    expect(d.alt).toBeLessThan(alt);
    expect(Math.abs(d.spin.roll)).toBeGreaterThan(0.5);
  });
  it('제한 안에 뛰면 예전처럼 땅에 내린다', () => {
    const d = new Drop(mulberry32(1));
    run(d, DROP.green + 1);
    expect(d.jump()).toBe(true);
    expect(run(d, 90)).toContain('land');
  });
});

describe('폭격기: 편대와 메이데이와 투하', () => {
  const step = (m: Mayday, sec: number): MaydayEvent[] => {
    const log: MaydayEvent[] = [];
    for (let t = 0; t < sec; t += DT) log.push(...m.step(DT));
    return log;
  };
  it('편대는 열여덟 대이고 서로 25m 넘게 떨어져 난다', () => {
    const all = [{ x: 0, y: 0, z: 0 }, ...MATES, ...BOX];
    expect([all.length, FORMATION]).toEqual([18, 18]);
    BOX.forEach((a, i) => all.forEach((b, j) => i + MATES.length + 1 !== j && expect(Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z), `${i}-${j}`).toBeGreaterThan(25)));
  });
  it('구조 요청의 글은 정해진 그대로다', () => expect(MAYDAY.text).toBe('메이데이! 메이데이! 메이데이! 고도가 내려가고 있다! 구조대 지원 바람!'));
  it('맞은 기체는 메이데이를 부르며 가라앉고, 더러는 떨어지고 더러는 버틴다', () => {
    const m = new Mayday();
    const log = step(m, 170);
    for (const c of CRIPPLED) {
      const own = log.filter((e) => e.id === c.id).map((e) => e.t);
      expect(own, `${c.id}`).toEqual(c.fall ? ['hit', 'mayday', 'fall', 'blast'] : ['hit', 'mayday']);
      const pose = m.tumble(c.id)!;
      expect(m.down(c.id)).toBe(!!c.fall);
      if (!c.fall) expect(pose.y).toBeCloseTo(-c.sink, 0);
      expect(pose.y).toBeLessThan(-c.sink * 0.9);
    }
    expect(m.calls).toBe(CRIPPLED.length);
    expect(m.sinking.map(({ id }) => id).sort()).toEqual(CRIPPLED.filter((c) => !c.fall).map((c) => c.id).sort());
  });
  it('가라앉는 기체는 다른 기체를 뚫고 지나가지 않는다', () => {
    const m = new Mayday();
    const seat = (id: number) => (id < MATES.length ? MATES[id]! : BOX[id - MATES.length]!);
    const still = [{ x: 0, y: 0, z: 0 }, ...[...MATES, ...BOX].filter((_, id) => !CRIPPLED.some((c) => c.id === id))];
    for (let t = 0; t < 130; t += 0.1) {
      m.step(0.1);
      for (const c of CRIPPLED) {
        const q = m.tumble(c.id);
        if (!q || q.stage === 'gone') continue;
        const at = seat(c.id);
        for (const o of still) expect(Math.hypot(at.x + q.x - o.x, at.y + q.y - o.y, at.z + q.z - o.z), `${c.id} ${t.toFixed(1)}`).toBeGreaterThan(11);
      }
    }
  });
  /** 네 번째 파도까지 막은 폭격기 */
  const atRun = (): { b: Bomber; go: (sec: number) => BomberEvent[] } => {
    const b = new Bomber(mulberry32(1));
    const go = (sec: number): BomberEvent[] => {
      const log: BomberEvent[] = [];
      for (let t = 0; t < sec; t += DT) {
        b.step(DT);
        log.push(...b.events.splice(0));
      }
      return log;
    };
    for (let i = 0; i < 3000 && !b.sight; i++) {
      b.shootDown(9);
      if (!b.sight) go(DT);
    }
    b.events.length = 0;
    return { b, go };
  };
  it('지점에 닿기 전에는 떨어지지 않고, 열리면 한 번만 떨어진다', () => {
    const { b, go } = atRun();
    expect([b.wave, b.sight!.stage, b.dropWindow.open, b.drop(), b.bombed]).toEqual([BOMB_RUN, 'approach', false, false, false]);
    expect(go(SIGHT.lead + 0.1).map((e) => e.t)).toContain('open');
    go(SIGHT.open / 2 - 0.1);
    expect(Math.abs(b.dropWindow.mark)).toBeLessThan(0.1);
    expect([b.drop(), b.bombed, b.precision > 0.9, b.drop()]).toEqual([true, true, true, false]);
  });
  it('지나치면 기회를 잃고 편대가 상하지만 지지는 않는다', () => {
    const { b, go } = atRun();
    b.formation = 5;
    const log = go(SIGHT.lead + SIGHT.open + 0.2).map((e) => e.t);
    expect([log.includes('missed'), log.includes('bombs'), b.bombed, b.drop(), b.failed]).toEqual([true, false, false, false, false]);
    expect(b.formation).toBe(1);
    go(20);
    expect(b.wave).toBeGreaterThan(BOMB_RUN);
  });
  it('활주로 위를 지나는 동안에는 다음 파도가 오지 않는다', () => {
    const { b, go } = atRun();
    go(SIGHT.lead + SIGHT.open - 0.3);
    expect(b.wave).toBe(BOMB_RUN);
  });
  it('출격 카드의 편대 수가 규칙과 같다', () => expect(JSON.stringify(CAMPAIGN10)).toContain(`아군 편대 폭격기 ${FORMATION}대`));
});

/* ====================== ④ 뛰어넘기 ====================== */
describe('창문 뛰어넘기', () => {
  const city = buildLayout();
  const nav = makeNav(city);
  const solidsOf = (l: Pick<Layout, 'solids'> & Partial<Layout>): Solids => Object.assign([...l.solids], { pits: l.pits, land: l.land });
  /** 시가전 건물의 1층 창문 앞 */
  const WINDOW = { x: -15.8, y: 0, z: -20.5 };
  const before = (): Sim => {
    const sim = new Sim(city, nav, 1);
    Object.assign(sim.player, makeBody(WINDOW.x, WINDOW.y, WINDOW.z), { spawnAt: -99, yaw: Math.PI });
    sim.frozen = true;
    return sim;
  };
  const press = (over: Partial<PlayerInput> = {}): PlayerInput => ({ ...idleInput(), yaw: Math.PI, ...over });

  it('Space로 창틀을 넘어 안쪽 바닥에 선다', () => {
    const sim = before();
    const p = sim.player;
    expect(sim.vaultable).toMatchObject({ kind: 'over', dz: 1 });
    sim.step(DT, press({ jump: true }));
    expect(sim.events.some((e) => e.t === 'vault')).toBe(true);
    expect(sim.events.some((e) => e.t === 'jump')).toBe(false);
    let peak = 0;
    for (let i = 0; i < 40 && sim.vault; i++) {
      sim.step(DT, press({ fire: true }));
      peak = Math.max(peak, p.y);
    }
    expect(sim.vault).toBeNull();
    expect(peak).toBeGreaterThan(1.05);
    expect(p.z).toBeGreaterThan(-19.6);
    for (let i = 0; i < 15; i++) sim.step(DT, press());
    expect([p.y, p.grounded, p.height]).toEqual([0, true, PHYS.height]);
    expect(p.loadout.slot.mag).toBe(p.loadout.def.mag);
  });
  it('벽을 보거나 비스듬히 서거나 멀면 평소처럼 뛴다', () => {
    for (const [x, z, yaw] of [[-17.9, -20.5, Math.PI], [WINDOW.x, WINDOW.z, Math.PI * 0.75], [WINDOW.x, -22.5, Math.PI], [WINDOW.x, WINDOW.z, 0]] as const) {
      const sim = before();
      Object.assign(sim.player, { x, z, yaw });
      sim.step(DT, { ...idleInput(), yaw, jump: true });
      expect([sim.vault, sim.events.some((e) => e.t === 'jump')], `${x},${z}`).toEqual([null, true]);
    }
  });
  it('앞 절반에서 맞거나 뒤로 당기면 떠난 자리로 돌아오고, 뒤 절반이면 끝까지 넘는다', () => {
    for (const [half, by, home] of [[0.25, 'hurt', true], [0.25, 'pull', true], [0.7, 'hurt', false]] as const) {
      const sim = before();
      const p = sim.player;
      sim.step(DT, press({ jump: true }));
      while (sim.vault!.progress < half) sim.step(DT, press());
      if (by === 'hurt') p.hurtAt = sim.time;
      for (let i = 0; i < 40 && sim.vault; i++) sim.step(DT, press(by === 'pull' ? { mz: -1 } : {}));
      expect(sim.vault).toBeNull();
      if (home) expect(Math.hypot(p.x - WINDOW.x, p.z - WINDOW.z), by).toBeLessThan(0.3);
      else expect(p.z).toBeGreaterThan(-19.6);
      expect(p.hp).toBeLessThanOrEqual(MAX_HP);
    }
  });
  it('쓰러지면 놓아주고, 순간이동은 그 자리를 지킨다', () => {
    const sim = before();
    sim.step(DT, press({ jump: true }));
    sim.step(DT, press());
    Object.assign(sim.player, { x: -40, z: 0 });
    sim.step(DT, press());
    sim.step(DT, press());
    expect([sim.vault, Math.round(sim.player.x)]).toEqual([null, -40]);
  });
  it('2층 창문에서는 밖으로 나가 땅까지 떨어진다', () => {
    const sim = before();
    const p = sim.player;
    Object.assign(p, makeBody(-15.8, 3.2, -19.1));
    sim.step(DT, { ...idleInput(), jump: true });
    for (let i = 0; i < 60; i++) sim.step(DT, idleInput());
    expect([sim.vault, p.y, p.grounded]).toEqual([null, 0, true]);
    expect(p.z).toBeLessThan(-20);
  });
  it('참호 바닥에서 흉벽을 짚고 올라선다', () => {
    const plan = vaultPlan({ x: 20, y: 0.45, z: -1 }, 0, solidsOf(trench))!;
    expect(plan.to.y).toBeCloseTo(DEPTH);
    expect(plan.to.z).toBeLessThan(-1.9);
  });
  it.each([['시가전', city, 60, 50], ['평원', buildField(), 60, 50], ['참호', trench, 62, 14], ['해안', buildLanding(), 75, 50], ['1944년 해변', buildBeach(), 100, 50]] as const)('%s: 어디서 넘어도 벽에 끼거나 떨어져 나가지 않는다', (name, l, hx, hz) => {
    const solids = solidsOf(l as Layout);
    const rng = mulberry32(7);
    const rest = { dirX: 0, dirZ: 0, sprint: false, ads: false, jump: false, slide: false };
    let done = 0;
    for (let i = 0; i < 6000; i++) {
      const [x, z] = [(rng() * 2 - 1) * hx, (rng() * 2 - 1) * hz];
      const b = makeBody(x, groundUnder(x, z, [0.3, 1.9, 3.6, 11][i % 4]!, solids), z);
      if (solids.some((s) => x > s.x0 - 0.36 && x < s.x1 + 0.36 && z > s.z0 - 0.36 && z < s.z1 + 0.36 && s.y1 > b.y + PHYS.step && s.y0 < b.y + PHYS.height)) continue;
      const plan = vaultPlan(b, rng() * Math.PI * 2, solids);
      if (!plan) continue;
      done++;
      const v = new Vault(plan);
      let n = 0;
      while (!v.step(b, DT, solids) && n < 60) n++;
      for (let k = 0; k < 40; k++) stepBody(b, rest, DT, solids);
      const at = `${name} ${x.toFixed(1)},${z.toFixed(1)}`;
      expect(n, at).toBeLessThan(VAULT.time / DT + 2);
      expect([b.grounded, Math.hypot(b.x - plan.to.x, b.z - plan.to.z) < 0.95, Math.abs(b.y - plan.to.y) < 0.3], at).toEqual([true, true, true]);
    }
    expect(done).toBeGreaterThan(10);
  });
  it('본편과 1944년 편에 단추와 안내가 있고, 단추는 점프 자리를 이어받는다', () => {
    for (const page of [html, read('normandy/index.html')]) for (const id of ['t-vault', 'vault-tip']) expect(page.split(`data-testid="${id}"`), id).toHaveLength(2);
    for (const sheet of [css, read('normandy/src/style.css')]) {
      expect(sheet).toContain('\n:is(#t-jump, #t-vault) {');
      expect(sheet).toContain('.vaultable #touch #t-jump {');
    }
  });
  it('여럿이 하는 대전의 몸놀림은 건드리지 않는다', () => expect(read('src/mp/motion.ts') + read('src/mp/game.ts')).not.toContain('vault'));
});

/* ====================== 판과 안내문 ====================== */
describe('판과 안내문', () => {
  it('화면과 서버는 0.31.0이고 꾸러미는 그대로다', () => {
    const pkg = JSON.parse(read('package.json')) as { version: string; dependencies: object };
    expect([APP_VERSION, VERSION, pkg.version, Object.keys(pkg.dependencies)]).toEqual(['0.31.0', '0.31.0', '0.16.0', ['three']]);
  });
  it('README의 새 절이 맨 끝에 하나 있다', () => {
    const readme = read('README.md');
    const HEAD = 'v0.30.0에서 바뀐 것\n------------------\n';
    expect(readme.split(HEAD)).toHaveLength(2);
    const section = readme.slice(readme.indexOf(HEAD), readme.indexOf('v0.31.0에서 바뀐 것\n'));
    expect(section.match(/에서 바뀐 것\n-{10,}/g)).toHaveLength(1);
    for (const s of ['**배포하지 않았습니다.**', '### 이번 판의 한계']) expect(section).toContain(s);
    expect(section).not.toMatch(/https?:\/\/|^ {0,3}## /m);
  });
  it('새 규칙 파일은 시드로만 굴러간다', () => {
    for (const f of ['mayday', 'trenchguns', 'trenchrush', 'vault']) expect(read(`src/core/${f}.ts`), f).not.toContain('Math.random');
  });
});
