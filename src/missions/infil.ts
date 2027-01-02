import { MOONLIT, type Environment } from '../core/environment';
import type { Layout } from '../core/layout';
import type { Rng, Vec3 } from '../core/math';
import { MountainStealth, MountainTel, type MountEvent } from '../core/mountain';
import { SITE, TEL_TRAIL, TRAIL_HIDES } from '../core/mountmap';
import { BOMB } from '../core/stealth';
import { C4 } from '../core/tactics';
import { TEL } from '../core/tel';
import type { SpecialHud } from '../ui/missions';
import { at2, r2 } from './base';
import { MountainFront } from './mountain';

const NIGHT: Environment = { ...MOONLIT, label: '한밤 산악', fog: 0.0026, lowFog: 0.02, mist: 0.3, rain: 0, stars: 1, sun: { ...MOONLIT.sun, power: 2.5 }, sky: { ...MOONLIT.sky, power: 1.9 } };
const MOON: Environment = { ...MOONLIT, label: '달밤 산악', fog: 0.0021, lowFog: 0.016, mist: 0.3, rain: 0, stars: 1 };
const mmss = (s: number): string => `${Math.floor(Math.max(0, s) / 60)}:${String(Math.floor(Math.max(0, s) % 60)).padStart(2, '0')}`;

/** 은밀 침투 · 폭탄 설치: 산속 탄약고를 날리고 헬기로 빠져나온다 */
export class StealthFront extends MountainFront<MountainStealth> {
  readonly env = NIGHT;
  protected readonly op = 'stealth';
  protected make(layout: Layout, rng: Rng): MountainStealth {
    return new MountainStealth(layout.land!, layout.lamps, rng);
  }
  protected onOp(e: MountEvent, m: MountainStealth): void {
    const { game, ui } = this;
    if (e.t === 'planting') return game.sound.breech();
    if (e.t === 'planted') {
      ui.say(`설치 완료 — ${BOMB.safe}m 밖에서 ${game.input.touch ? '' : 'E로 '}폭파`, this.clock, 5);
      game.hud.banner('폭탄 설치 완료 · 물러나세요', 'ally');
      return game.sound.captured();
    }
    if (e.t !== 'blown') return;
    this.boom({ ...m.at }, 1.6);
    this.fires.push({ ...m.at, y: m.at.y + 1.5, left: 60, big: 1.7 });
  }
  protected hud(m: MountainStealth): Omit<SpecialHud, 'time'> {
    const { sim, input } = this.game;
    const key = input.touch ? '' : 'E ';
    const away = m.away(sim.player);
    const [plant, blow, prey] = [m.canPlant(sim), m.canBlow(sim), !m.over && !!m.watch.prey(sim)];
    const armed = m.stage === 'armed';
    const { c4 } = m.raid ?? {};
    const remote = c4?.mode === 'remote';
    return {
      stage: '은밀 침투', count: armed ? (remote ? '원격 대기' : `폭발 ${Math.ceil(m.fuse)}초`) : m.watch.alarm ? `봉쇄 ${Math.ceil(m.lockdown)}초` : `보초 ${m.watch.left}`,
      goal: !armed ? `탄약고에 폭탄 설치 — ${Math.round(away)}m` : blow ? '폭파하세요' : away > BOMB.safe ? `원격 신호 밖 — ${Math.ceil(away - C4.range)}m 다가가세요` : `물러나세요 — ${Math.ceil(BOMB.safe - away)}m 더`,
      hint: plant ? `${key}누르기 — 폭탄 설치 ${Math.round(m.plant * 100)}%` : prey ? `${key}제압` : blow ? `${key}폭파` : '', progress: plant ? m.plant : undefined,
      goals: [{ at: { ...m.at, y: m.at.y + 1.4 }, label: `${Math.round(away)}m` }], a: plant ? '설치' : prey ? '제압' : blow ? '폭파' : null,
    };
  }
  protected achieve(m: MountainStealth): void {
    const { sim } = this.game;
    this.put(SITE.depot.x - 9, SITE.depot.z - 3, -Math.PI / 2);
    m.arm();
    // 폭풍에 휘말리지 않게 마당 밖에서 터뜨린다
    this.put(SITE.overlook.x, SITE.overlook.z, -Math.PI / 2);
    m.blow(sim);
  }
  override record(): object {
    const m = this.mission!;
    return { sec: r2(m.time), landing: r2(m.error), peak: Math.round(m.watch.peak), alarm: m.watch.alarm, takedowns: m.watch.takedowns };
  }
  state() {
    const m = this.on ? this.mission : null;
    if (!m) return { state: 'idle' };
    return { ...this.common(m), plant: r2(m.plant), fuse: r2(m.fuse), lockdown: r2(m.lockdown), bomb: at2(m.at), goal: at2(m.goal), raid: this.brief(m) };
  }
}

/** 이동식 발사대 정찰 · 항공화력 유도: 계곡 길을 도는 발사대를 능선에서 비춘다 */
export class TelFront extends MountainFront<MountainTel> {
  readonly env = MOON;
  protected readonly op = 'tel';
  private beepT = 0;
  protected make(layout: Layout, rng: Rng): MountainTel {
    this.beepT = 0;
    return new MountainTel(layout.land!, layout.lamps, rng);
  }
  protected override tick(dt: number): void {
    super.tick(dt);
    const m = this.mission!;
    const { game } = this;
    const { sound } = game;
    const tail = this.view?.plume;
    if (tail) for (let i = 0; i < 3; i++) this.puff({ x: tail.x, y: tail.y - 4 - i, z: tail.z }, 2.6, false, true, 0, 3);
    if (game.phase !== 'playing' || m.phase !== 'infil') return;
    const coming = m.stage === 'inbound' ? 1 - m.eta / TEL.inbound : m.stage === 'bomb' ? 1 : 0;
    if (coming > 0.45) sound.rush((coming - 0.45) * 1.6, 0.5);
    if (m.lasing && (this.beepT -= dt) <= 0) {
      this.beepT = 0.55 - m.lock * 0.38;
      sound.ui();
    }
  }
  protected onOp(e: MountEvent, m: MountainTel): void {
    const { game, ui } = this;
    const { sound, hud } = game;
    switch (e.t) {
      case 'found':
        // 레이더가 살아 있으면 항공기를 부를 수 없다
        if (m.raid && !m.raid.open) {
          hud.banner('발사대 발견 · 레이더부터 끄세요', 'ally');
          return sound.captured();
        }
        hud.banner('발사대 발견 · 레이저로 비추세요', 'ally');
        ui.say(game.input.touch ? '레이저 단추를 누른 채 발사대를 겨누세요' : 'E를 누른 채 발사대를 겨누세요', this.clock, 5);
        return sound.captured();
      case 'moving':
        return m.stage === 'search' ? undefined : ui.say(e.on ? '발사대가 움직입니다' : '발사대가 멈췄습니다', this.clock, 2.6);
      case 'lock':
        return sound.order();
      case 'inbound':
        return ui.say(`항공기 진입 — ${TEL.inbound}초 동안 비추세요`, this.clock, 5);
      case 'abort':
        ui.warn(`조준을 놓쳐 항공기가 돌아갑니다 · 남은 출격 ${e.left}`, this.clock, 3);
        return sound.lost();
      case 'drop':
        ui.say('투하 — 엎드리세요', this.clock, 2);
        return sound.dive(game.distPan(m.at.x, m.at.y + 20, m.at.z)[1]);
      case 'hit':
        this.boom({ ...e.at, y: e.at.y - 1.7 }, 1.7);
        this.fires.push({ ...e.at, left: 60, big: 1.4 });
        // 도망치는 차는 이 잔해를 비켜 간다
        if (m.wheels) m.wheels.wreck = { x: m.at.x, z: m.at.z };
        return;
      case 'launch':
        this.boom({ ...e.at, y: e.at.y - 1.7 }, 0.7);
        ui.warn('발사를 막지 못했습니다', this.clock, 4);
        return sound.rocket();
    }
  }
  protected hud(m: MountainTel): Omit<SpecialHud, 'time'> {
    const { sim, input } = this.game;
    const key = input.touch ? '' : 'E ';
    const prey = !m.over && !!m.watch.prey(sim);
    // 시설 앞에서 누르는 E는 공작이라 레이저 안내를 거둔다
    const lase = (m.stage === 'mark' || m.stage === 'inbound') && !m.raid?.reach(sim.player);
    const d = Math.round(m.dist(sim));
    const why = !lase ? '' : d >= TEL.range ? '더 다가가세요' : m.off(sim) >= TEL.aim ? '발사대를 겨누세요' : !m.open(sim) ? '시야가 가렸습니다' : `${key}누르기 — 레이저`;
    return {
      stage: '정찰 · 화력 유도', count: m.destroyed ? '격파' : `발사 ${mmss(m.countdown)}`,
      goal: { search: '능선에서 이동식 발사대를 찾으세요', mark: `레이저로 비추세요 — ${d}m`, inbound: `항공기 도착 ${Math.ceil(m.eta)}초 — 계속 비추세요`, bomb: '투하', clear: '격파' }[m.stage],
      hint: lase ? (m.lasing ? `레이저 조준 ${Math.round(m.lock * 100)}%` : why) : prey ? `${key}제압` : '', progress: lase ? m.lock : undefined,
      warn: m.erect > 0 && !m.destroyed ? '발사관이 서고 있습니다' : null,
      goals: m.stage === 'search' ? TRAIL_HIDES.map((i) => ({ at: { x: TEL_TRAIL[i]![0], y: TEL_TRAIL[i]![2] + 2, z: TEL_TRAIL[i]![1] }, label: '의심 지점' })) : [{ at: m.at, label: `${d}m` }],
      a: lase ? '레이저' : prey ? '제압' : null,
    };
  }
  protected override lead(m: MountainTel): Vec3 | null {
    return m.phase === 'infil' && m.stage === 'search' && (!m.raid || m.raid.open) ? SITE.overlook : super.lead(m);
  }
  protected achieve(m: MountainTel): void {
    m.strike();
  }
  override record(): object {
    const m = this.mission!;
    return { sec: r2(m.time), landing: r2(m.error), left: Math.round(m.countdown), sorties: TEL.sorties - m.sorties, peak: Math.round(m.watch.peak), alarm: m.watch.alarm };
  }
  state() {
    const m = this.on ? this.mission : null;
    if (!m) return { state: 'idle' };
    const { sim } = this.game;
    return {
      ...this.common(m), tel: { ...at2(m.at), stage: m.stage, moving: m.moving, erect: r2(m.erect), destroyed: m.destroyed, dist: Math.round(m.dist(sim)), clear: m.open(sim), yaw: r2(m.yaw), heading: r2(m.heading), traveled: r2(m.traveled) },
      laser: { on: m.lasing, beam: m.beam, lock: r2(m.lock) }, eta: m.stage === 'inbound' || m.stage === 'bomb' ? r2(m.eta) : null, sorties: m.sorties, countdown: Math.round(m.countdown), raid: this.brief(m),
    };
  }
  /** 발사대가 있는 쪽을 겨눈다 (자동 검증용) */
  aimAt(): boolean {
    const m = this.live;
    if (!m) return false;
    const { sim } = this.game;
    const p = sim.player;
    const eye = sim.eye(p);
    const [dx, dy, dz] = [m.at.x - eye.x, m.at.y - eye.y, m.at.z - eye.z];
    Object.assign(p, { yaw: Math.atan2(-dx, -dz), pitch: Math.atan2(dy, Math.hypot(dx, dz)) });
    Object.assign(this.game.input.state, { yaw: p.yaw, pitch: p.pitch });
    return true;
  }
}
