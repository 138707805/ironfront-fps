import * as THREE from 'three';
import { SPOT_TEXT } from '../core/atdrone';
import { AntitankMission, ARMOR_TOTAL, forwardOf, muzzleOf, ROCKET, VEHICLES, WAVES, ZONE_TEXT, type ArmorZone, type AtkEvent, type Vehicle } from '../core/antitank';
import { cues12 } from '../core/campaign12';
import type { Dialogue } from '../core/dialogue';
import { EVENING } from '../core/environment';
import { clamp, type Vec3 } from '../core/math';
import { CAMPAIGN12, type Scene } from '../story';
import { AtkUi } from '../ui/missions';
import type { ArmorView } from '../view/missions/antitank';
import { at2, r2, rnd, SkyMission } from './base';

/** 새로 나타난 차를 알리는 시간(초) */
const ALERT = 4.5;
const v = new THREE.Vector3();

/** 제10막 장갑 저지. 몸과 엄폐는 보병 전장이, 로켓과 장갑 대열은 core/antitank가 맡는다. */
export class AntitankFront extends SkyMission<ArmorView> {
  readonly env = EVENING;
  private mission: AntitankMission | null = null;
  private readonly ui = new AtkUi();
  private readonly cues = cues12<AntitankMission>({
    'c12-atk-low': () => this.game.sim.player.hp < 40,
    'c12-atk-done': (m) => m.done,
    'c12-atk-dry': (m) => !m.launcher.left,
    'c12-atk-last': (m) => m.wave === 3,
    'c12-atk-tank': (m) => m.wave === 2,
    'c12-atk-start': (m) => m.time > 1,
  });
  private readonly warned = new Set<number>();
  private alertT = 0;
  private smokeT = 0;
  private feeding = false;

  get clock(): number {
    return this.mission!.time + this.mission!.outro;
  }
  /** 두 발로 서서 쏘므로 보병 전장이 그대로 돈다 */
  override get manned(): boolean {
    return false;
  }
  /** 플레이어를 노리는 가장 가까운 차의 눈. 은폐를 잴 때 쓴다. */
  get watcher(): Vec3 | null {
    const foe = this.on ? this.mission!.nearest(this.game.sim) : null;
    return foe && { x: foe.x, y: VEHICLES[foe.kind].h + 0.45, z: foe.z };
  }
  /** 조준경의 배율과 반동으로 들린 각 */
  get optic(): { zoom: number; kick: number } | null {
    return this.on ? { zoom: ROCKET.zoom, kick: this.mission!.kick } : null;
  }
  scene(d: Dialogue): Scene | null {
    return this.cues(this.mission!, d);
  }
  protected async load(): Promise<ArmorView> {
    return new (await import('../view/missions/antitank')).ArmorView();
  }

  protected begin(): void {
    const { game } = this;
    game.deploy('crossroads', 0, () => (this.mission = new AntitankMission()), this.env);
    this.mission!.setup(game.sim);
    this.dress('antitank');
    game.placePlayer();
    game.input.state.pitch = 0.02;
    this.view?.reset();
    this.ui.reset();
    this.warned.clear();
    this.alertT = 0;
    this.feeding = false;
    game.input.lock();
    game.hud.banner('제10막 · 장갑 저지', 'ally');
  }
  override close(): void {
    this.game.vm.launcher = null;
    super.close();
  }
  zoom(): void {
    this.game.input.setAds(!this.game.input.state.ads);
  }

  protected tick(dt: number): void {
    const { game } = this;
    const m = this.mission!;
    const { state: s, pressed } = game.input;
    const { launcher } = m;
    for (const e of m.events.splice(0)) this.on10(e);
    game.vm.launcher = { loaded: launcher.loaded, reload: launcher.reloadT > 0 ? 1 - launcher.reloadT / ROCKET.reload : 0 };
    if (game.phase !== 'playing') return;
    // Space는 이 막에서 뛰는 대신 쏜다
    if (game.input.held('Space')) s.jump = false;
    if (pressed.fire) m.fire(game.sim);
    if (s.reload) m.reload();
    if (pressed.drone) m.useDrone(game.sim);
    if (pressed.mine) m.placeMine(game.sim);
    pressed.fire = s.reload = pressed.drone = pressed.mine = false;
    if (launcher.reloadT > 0 && !this.feeding) game.sound.breech();
    this.feeding = launcher.reloadT > 0;
    this.trails(m, dt);
    this.motors(m);
    this.hover(m, dt);
    const next = m.approach;
    if (next && !this.warned.has(next.v.id)) {
      this.warned.add(next.v.id);
      this.alertT = ALERT;
    }
    if (next && (this.alertT -= dt) > 0) this.ui.warn(`${VEHICLES[next.v.kind].label} 접근 · 도로 ${next.range}m`, m.time, 0.3);
  }
  /** 로켓 꼬리의 연기, 잔해의 연기 기둥, 달리는 차의 흙먼지 */
  private trails(m: AntitankMission, dt: number): void {
    const { fx } = this.game;
    for (const r of m.rockets) {
      const n = Math.max(1, Math.round((ROCKET.speed * dt) / 1.1));
      for (let i = 0; i < n; i++) {
        const back = (i / n) * dt;
        fx.emit({ x: r.x - r.vx * back, y: r.y - r.vy * back, z: r.z - r.vz * back, vx: rnd(0.5), vy: 0.3 + rnd(0.3), vz: rnd(0.5), life: 1 + Math.random() * 0.8, size: 0.28, grow: 0.8, color: 0xd8d6d2, alpha: 0.5, drag: 1 });
      }
      fx.emit({ x: r.x, y: r.y, z: r.z, life: 0.07, size: 0.7, color: 0xffb24e, add: 1 });
    }
    if ((this.smokeT -= dt) > 0) return;
    this.smokeT = 0.11;
    for (const q of m.vehicles) {
      if (q.alive) {
        // 엔진이 타는 차에서는 뒤쪽 상판에서 불길이 샌다
        if (q.burnT > 0) {
          const f = forwardOf(q.heading);
          const { l, h } = VEHICLES[q.kind];
          for (let i = 0; i < 3; i++) fx.emit({ x: q.x - f.x * l * 0.6 + rnd(0.7), y: h, z: q.z - f.z * l * 0.6 + rnd(0.7), vx: rnd(0.5), vy: 1.6 + Math.random(), vz: rnd(0.5), life: 0.5, size: 0.6, grow: -0.4, color: i % 2 ? 0xff8a2a : 0xf0501a, alpha: 0.8, add: 0.45 });
          this.puff({ x: q.x - f.x * l * 0.6, y: h + 0.4, z: q.z - f.z * l * 0.6 }, 0.8, true, false, 0, 1.6);
        }
        if (q.speed < 2) continue;
        const f = forwardOf(q.heading);
        fx.emit({ x: q.x - f.x * 3 + rnd(1.2), y: 0.3, z: q.z - f.z * 3 + rnd(1.2), vx: rnd(0.7), vy: 0.8, vz: rnd(0.7), life: 1.9, size: 1, grow: 1.7, color: 0xb99a6c, alpha: 0.34, drag: 1 });
      } else this.puff({ x: q.x, y: 1.9, z: q.z }, 1.5, true, m.time - q.diedAt < 14, 0, 4.2);
    }
  }
  private motors(m: AntitankMission): void {
    const { sound, camera } = this.game;
    let best: Vehicle | null = null;
    let far = 230;
    for (const q of m.alive) {
      const d = Math.hypot(q.x - camera.position.x, q.z - camera.position.z);
      if (d < far) [best, far] = [q, d];
    }
    if (best) sound.engine(best.speed / VEHICLES[best.kind].speed, (1 - far / 230) ** 2 * (best.kind === 'tank' ? 1.5 : 1.1));
    else sound.engine(null);
  }
  /** 떠 있는 공격 드론의 모터 소리와 돌진할 때 뒤로 남는 실 같은 연기 */
  private hover({ drone: q, over }: AntitankMission, dt: number): void {
    const { sound, camera, fx } = this.game;
    if (!q.active || over) return sound.rotor(null);
    sound.rotor(q.phase === 'dive' ? 1 : 0.35, 1 / (1 + camera.position.distanceTo(v.set(q.x, q.y, q.z)) * 0.03));
    if (q.phase === 'dive' && dt) fx.emit({ x: q.x, y: q.y, z: q.z, vy: 0.3, life: 0.5, size: 0.14, grow: 0.6, color: 0xd8d6d2, alpha: 0.4 });
  }
  private boom(p: Vec3, big: boolean): void {
    const { game } = this;
    const [d, pan] = game.distPan(p.x, p.y, p.z);
    game.fx.explosion(p.x, Math.max(0, p.y - 0.4), p.z, p.y < 1, big);
    game.sound.explosion(d, pan, big);
    this.jolt(clamp((big ? 1 : 0.7) - d / 55, 0, 0.8));
  }
  private on10(e: AtkEvent): void {
    const { game, ui } = this;
    const { sound, fx, hud } = game;
    const m = this.mission!;
    switch (e.t) {
      case 'wave':
        hud.banner(`파도 ${e.no}/${WAVES.length} · ${e.tank ? '전차가 섞였다' : `장갑차 ${e.count}대`}`, 'enemy');
        return sound.siren();
      case 'fire': {
        const { from, dir } = e;
        sound.rocket();
        game.vm.blasted();
        this.jolt(0.55);
        // 뒤로 뿜는 연기와 불길
        for (let i = 0; i < 22; i++) {
          const k = 5 + Math.random() * 11;
          fx.emit({ x: from.x - dir.x * 1.1, y: from.y - 0.1, z: from.z - dir.z * 1.1, vx: -dir.x * k + rnd(2.4), vy: rnd(1.6) + 0.5, vz: -dir.z * k + rnd(2.4), life: 0.9 + Math.random() * 1.1, size: 0.6, grow: 2.2, color: i % 3 ? 0xcfc8bd : 0xa99c88, alpha: 0.5, drag: 3 });
        }
        // 앞에 남는 옅은 연기. 짙으면 다음 조준을 가린다.
        for (let i = 0; i < 7; i++) fx.emit({ x: from.x + dir.x * 1.8 + rnd(0.3), y: from.y - 0.25 + rnd(0.2), z: from.z + dir.z * 1.8 + rnd(0.3), vx: dir.x * 3 + rnd(1), vy: 0.5, vz: dir.z * 3 + rnd(1), life: 0.5, size: 0.4, grow: 1.6, color: 0xd8d2c8, alpha: 0.24, drag: 2 });
        return fx.muzzle(v.set(from.x + dir.x * 1.2, from.y, from.z + dir.z * 1.2), 0, 60);
      }
      case 'loaded':
        return sound.breech();
      case 'dry':
        ui.say(m.launcher.left ? '재장전이 끝나면 쏠 수 있습니다' : '로켓이 없습니다', m.time, 1.4);
        return sound.dry();
      case 'empty':
        return ui.say('로켓 소진 — 보급을 기다리세요', m.time, 3);
      case 'supply':
        ui.say(`로켓 보급 · ${e.n}발`, m.time, 3);
        return sound.captured();
      case 'hit': {
        const [d, pan] = game.distPan(e.at.x, e.at.y, e.at.z);
        ui.strike(e.zone, e.killed, m.time);
        this.sparks(e.at, e.zone === 'front' ? 26 : 12);
        if (e.zone === 'front') {
          sound.ricochet(d, pan);
          fx.muzzle(v.set(e.at.x, e.at.y, e.at.z), 3.4, 30);
          for (let i = 0; i < 8; i++) this.puff(e.at, 0.8, false, false, 0, 1.1);
          return this.chat(CAMPAIGN12.lines.bounce);
        }
        sound.pierce(d, pan);
        this.boom(e.killed ? { x: e.v.x, y: 0.9, z: e.v.z } : e.at, e.killed);
        if (e.killed && m.left) this.chat(CAMPAIGN12.lines.kill);
        return;
      }
      case 'burst':
        return this.boom(e.at, false);
      case 'cannon': {
        sound.cannon(...game.distPan(e.from.x, e.from.y, e.from.z));
        return fx.muzzle(v.set(e.from.x, e.from.y, e.from.z), 5, 60);
      }
      case 'mg': {
        const { x, y, z, nx, ny, nz, kind } = e.impact;
        const from = muzzleOf(e.v);
        sound.pillbox(...game.distPan(from.x, from.y, from.z));
        fx.muzzle(v.set(from.x, from.y, from.z), 1.5, 0);
        fx.tracerLine(v, e.impact, 0xff8a58);
        return fx.impact(x, y, z, nx, ny, nz, kind);
      }
      case 'splash':
        return this.boom(e.at, e.near);
      case 'drone': {
        if (e.ev === 'hit') {
          ui.note(`드론 명중 · ${SPOT_TEXT[e.spot]}`, e.spot === 'top' ? 'rear' : e.spot, e.killed, m.time);
          this.sparks(e.at, 14);
          // 부서졌으면 'wreck'이 더 크게 터뜨린다
          if (!e.killed) this.boom(e.at, false);
          return;
        }
        if (e.ev === 'launch') {
          ui.say(m.drone.target ? '다시 누르면 약점으로 돌진' : '표적이 오면 따라붙습니다', m.time, 3);
          return sound.drone(true);
        }
        if (e.ev === 'dive') return sound.dive(game.distPan(e.at.x, e.at.y, e.at.z)[1]);
        if (e.ev === 'expire') {
          ui.say('드론을 잃었습니다', m.time, 1.8);
          this.puff(e.at, 0.7, true, false, 0, 1.2);
          return sound.drone(false);
        }
        ui.say(m.drone.active ? '드론이 표적을 찾는 중입니다' : '남은 드론이 없습니다', m.time, 1.8);
        return sound.dry();
      }
      case 'mine':
        if (e.ev === 'place') {
          for (let i = 0; i < 6; i++) this.puff({ x: e.at.x, y: e.at.y + 0.1, z: e.at.z }, 0.4, false, false, 0, 0.9);
          return sound.bury();
        }
        if (e.ev === 'armed') {
          ui.say('지뢰 장전됨 — 물러나세요', m.time, 1.8);
          return sound.armed();
        }
        if (e.ev === 'blast') {
          if (e.v) ui.note(`지뢰 폭발 · ${e.v.kind === 'tank' ? '궤도 파손' : '차체 파괴'}`, 'side', e.killed, m.time);
          if (!e.killed) this.boom(e.at, true);
          return;
        }
        ui.say(e.ev === 'bad' ? '이 자리에는 묻을 수 없습니다' : '남은 지뢰가 없습니다', m.time, 1.8);
        return sound.dry();
      case 'wreck':
        // 로켓이 아닌 것으로 부서진 차도 로켓 격파와 똑같이 터지고 무전이 온다
        if (e.by === 'fire') ui.note('엔진 화재', 'rear', true, m.time);
        this.boom({ x: e.v.x, y: 0.9, z: e.v.z }, true);
        if (m.left) this.chat(CAMPAIGN12.lines.kill);
        return;
      case 'done':
        hud.banner('교차로 사수!', 'ally');
        sound.captured();
        this.won = true;
        return this.end.won(this.record());
      case 'fail':
        return sound.lost();
    }
  }

  camera(): void {
    /* 보병의 눈은 Game이 맡는다 */
  }
  focus(out: THREE.Vector3): void {
    out.set(-20, 0, 0);
  }
  draw(dt: number): void {
    const { game } = this;
    const m = this.mission!;
    const p = game.sim.player;
    this.view?.update(m, dt, game.world.time.value);
    this.ui.update(m, p.hp, p.alive && !m.over ? m.sight(game.sim) : null, game.camera, p.alive ? p.ads : 0);
  }

  record() {
    return this.mission!.record();
  }
  /* ---------- 자동 검증용 ---------- */
  aim(zone: ArmorZone): boolean {
    const { game } = this;
    if (!this.on || !(zone in ZONE_TEXT) || !this.mission!.aimZone(game.sim, zone)) return false;
    Object.assign(game.input.state, { yaw: game.sim.player.yaw, pitch: game.sim.player.pitch });
    return true;
  }
  fire(): boolean {
    return this.on && this.mission!.fire(this.game.sim);
  }
  finishReload(): boolean {
    return this.on && this.mission!.launcher.finish();
  }
  kill(n = 1): number {
    return this.on ? this.mission!.kill(this.game.sim, n) : 0;
  }
  launch(): boolean {
    if (!this.on) return false;
    // 파도 사이라면 다음 차를 바로 불러 노릴 것이 있게 한다
    this.mission!.rouse(this.game.sim);
    return this.mission!.launch(this.game.sim);
  }
  dive(): boolean {
    return this.on && this.mission!.dive();
  }
  placeMine(x?: number, z?: number): number | null {
    if (!this.on || ![x ?? 0, z ?? 0].every(Number.isFinite)) return null;
    return this.mission!.placeMine(this.game.sim, x === undefined || z === undefined ? undefined : { x, z })?.id ?? null;
  }
  blastMine(id?: number): number | null {
    return this.on ? (this.mission!.blastMine(this.game.sim, id)?.id ?? null) : null;
  }
  complete(): boolean {
    const m = this.mission!;
    if (!this.on || m.over) return false;
    m.kill(this.game.sim, ARMOR_TOTAL);
    // 규칙이 한 틱 돌아야 승리가 선언된다
    m.step(this.game.sim, 1 / 60);
    for (const e of m.events.splice(0)) this.on10(e);
    return true;
  }
  state() {
    const m = this.on ? this.mission : null;
    if (!m) {
      return { active: false, wave: 0, waves: WAVES.length, rockets: 0, loaded: false, reload: 0, hp: 0, left: 0, killed: 0, total: ARMOR_TOTAL, fired: 0, done: false, failed: false, sec: 0, hits: { front: 0, side: 0, rear: 0 }, sight: null, vehicles: [], flying: 0, drone: { count: 0, active: false, phase: 'idle', battery: 0, targetId: null, spot: null, dives: 0, kills: 0 }, mines: [], minesLeft: 0, fires: [] };
    }
    const { sim } = this.game;
    const sight = m.over ? null : m.sight(sim);
    const { drone: q } = m;
    return {
      active: true, wave: m.wave, waves: WAVES.length, rockets: m.launcher.left, loaded: m.launcher.loaded, reload: r2(m.launcher.reloadT), hp: Math.max(0, Math.ceil(sim.player.hp)),
      left: m.left, killed: m.killed, total: ARMOR_TOTAL, fired: m.fired, done: m.done, failed: m.failed || !sim.player.alive, sec: r2(m.time), zoomed: sim.player.ads > 0.6, kick: r2(m.kick),
      hits: { ...m.hits }, kills: { ...m.kills }, approach: m.approach?.range ?? null,
      sight: sight && { id: sight.v.id, kind: sight.v.kind as string, zone: sight.zone as string, hit: sight.hit, range: Math.round(sight.range) },
      vehicles: m.vehicles.map((q) => ({ id: q.id, kind: q.kind as string, hp: Math.ceil(q.hp), alive: q.alive, ...at2(q), heading: r2(q.heading), speed: r2(q.speed), sees: q.sees, zone: q.zone as string | null, burn: r2(q.burnT), trackedT: r2(q.trackedT) })),
      flying: m.rockets.length,
      drone: { count: q.count, active: q.active, phase: q.phase as string, battery: r2(q.battery), targetId: q.target?.id ?? null, spot: q.active ? (q.spot as string) : null, dives: q.dives, kills: q.kills },
      mines: m.mines.mines.map((b) => ({ id: b.id, ...at2(b), state: b.state as string, armed: b.armed })), minesLeft: m.mines.left,
      fires: sim.fire.zones.map((f) => ({ ...at2(f), r: r2(f.r), life: r2(f.life), age: r2(f.age) })),
    };
  }
}
