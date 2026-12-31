import * as THREE from 'three';
import { DRONE, SPOT_TEXT } from '../core/atdrone';
import { ENGINE, ENGINE_TEXT, engineOf, FAIL_TEXT, FINALE, onEngine, isSlatPart, isSlatState, PART_TEXT, SLAT_PARTS, SLAT_STAGES, SLAT_TEXT, SLAT_WAVES, SlatMission, slatStageOf, type SlatEvent, type SlatPart, type SlatState } from '../core/atslat';
import { forwardOf, labelOf, muzzleOf, ROCKET, VEHICLES, ZONE_TEXT, type ArmorZone, type AtkEvent, type Vehicle } from '../core/antitank';
import { cues12 } from '../core/campaign12';
import { DroneGuard, GUARD, WEAR_TEXT, type GuardEvent } from '../core/counterdrone';
import { HUMAN } from '../core/droneevade';
import { roadGap } from '../core/crossmap';
import type { Dialogue } from '../core/dialogue';
import { EVENING } from '../core/environment';
import { clamp, damp, lerp, mulberry32, wrapAngle, yawTo, type Vec3 } from '../core/math';
import { CAMPAIGN12, type Line, type Scene } from '../story';
import { ATTACH_KEY } from '../input';
import { AtkUi, relabel } from '../ui/missions';
import type { ArmorView } from '../view/missions/antitank';
import { at2, r2, rnd, SkyMission } from './base';

/** 새로 나타난 차를 알리는 시간(초) */
const ALERT = 4.5;
/** 드론이 터진 뒤, 불러들인 뒤 화면이 지직거리다 몸으로 돌아오기까지(초) */
const CUT = { blast: 0.55, back: 0.18, hit: 0.16 } as const;
/** 명중하면 곁에서 터지는 모습을 지켜보는 시간(초). 아무 단추나 쏘면 넘어간다. */
const WATCH = 1.7;
const v = new THREE.Vector3();
const TOTAL = SLAT_WAVES.flat().length;
/** 국면이 바뀔 때와 최종전의 고비마다 오는 무전 */
const RADIO = {
  slat: [['곰', '저 살창 보이지? 드론이 거기 걸려서 반밖에 안 들어간다.'], ['매', '같은 면을 계속 때려. 뜯어내면 장갑이 드러난다.']],
  bare: [['매', '슬랫아머 파손, 장갑 노출! 거기야!'], ['곰', '살창이 날아갔다. 맨살을 쳐!']],
  heavy: [['매', '중장갑이다. 살창 뒤에 반응장갑까지 둘렀어.']],
  finale: [['까치', '로켓도 드론도 바닥이야. 남은 건 소이탄뿐이다!'], ['노바', '로켓 소진. 앉아서 접근해 엔진룸을 태워라.']],
  spot: [['늑대', '들켰다! 엄폐물 뒤로!'], ['매', '포탑이 돈다! 시야를 끊어!']],
  lost: [['매', '놓쳤다. 다시 숨어서 움직여.']],
  burn: [['노바', '엔진룸에 불이 붙었다. 떨어져!'], ['곰', '좋아, 물러나! 곧 터진다!']],
  next: [['노바', '한 대 남았다. 소이탄을 아껴라.']],
} as const satisfies Record<string, readonly Line[]>;

/** 제10막 장갑 저지. 몸과 엄폐는 보병 전장이, 로켓과 장갑 대열은 core/antitank가 맡는다. */
export class AntitankFront extends SkyMission<ArmorView> {
  readonly env = EVENING;
  private mission: SlatMission | null = null;
  private readonly ui = new AtkUi();
  private readonly cues = cues12<SlatMission>({
    'c12-atk-low': () => this.game.sim.player.hp < 40,
    'c12-atk-done': (m) => m.done,
    'c12-atk-dry': (m) => !m.launcher.left,
    'c12-atk-last': (m) => m.wave === SLAT_WAVES.length,
    'c12-atk-tank': (m) => m.wave === 2,
    'c12-atk-start': (m) => m.time > 1,
  });
  private readonly warned = new Set<number>();
  private alertT = 0;
  private quietT = 0;
  private smokeT = 0;
  private feeding = false;
  /** 배경 포격과 예광탄의 다음 박자 */
  private shellT = 2;
  private volleyT = 1;
  private volley = 0;
  /** 최종전 동안 바꿔 적은 단추 이름을 되돌린다 */
  private unlabel: (() => void) | null = null;
  /** 살창에 걸린 소리를 다시 낼 때 */
  private clangT = 0;
  /** 대드론 총소리를 다시 낼 때 */
  private armsT = 0;
  private readonly line = { x: 0, z: 0, ours: true };
  private pops: { x: number; z: number; t: number }[] = [];
  /** 드론의 눈으로 보고 있는지. 영상이 끊긴 뒤 몸으로 돌아올 때까지 이어진다. */
  private flying = false;
  private cutT = 0;
  /** 지켜볼 차와 카메라의 자리 */
  private shot: { at: Vec3; from: Vec3 } | null = null;
  /** 드론을 모는 동안 몸이 보고 있는 쪽 */
  body = { yaw: 0, pitch: 0 };
  /** 지난 틱에 드론에 넘긴 시선. 손이 움직인 만큼만 더하려고 남겨 둔다. */
  private sent = { yaw: 0, pitch: 0 };
  /** 드론 눈의 자리. 영상이 끊긴 뒤에는 마지막 자리에 굳는다. */
  private readonly eye = { x: 0, y: 0, z: 0, yaw: 0, pitch: 0, roll: 0, fov: 74 };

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
  get piloting(): boolean {
    return this.on && this.flying;
  }
  /** 드론 영상의 거칠기: 0 맨눈, 0.3 비행, 1 끊긴 화면 */
  get feed(): number {
    if (!this.piloting) return 0;
    const { drone } = this.mission!;
    return drone.active ? Math.max(drone.battery < 5 ? 0.5 : 0, 0.3) : this.shot && this.cutT < WATCH ? 0 : 1;
  }
  /** 조준경의 배율과 반동으로 들린 각 */
  get optic(): { zoom: number; kick: number } | null {
    return this.on ? { zoom: this.mission!.finale ? 1 : ROCKET.zoom, kick: this.mission!.kick } : null;
  }
  scene(d: Dialogue): Scene | null {
    return this.cues(this.mission!, d);
  }
  protected async load(): Promise<ArmorView> {
    return new (await import('../view/missions/antitank')).ArmorView();
  }

  protected begin(): void {
    const { game } = this;
    game.deploy('crossroads', 0, () => (this.mission = new SlatMission()), this.env);
    this.mission!.setup(game.sim);
    this.mission!.guard = new DroneGuard(mulberry32(Date.now() % 1e6), HUMAN);
    this.armsT = this.clangT = 0;
    this.dress('antitank');
    game.placePlayer();
    game.input.state.pitch = 0.02;
    this.view?.reset();
    this.ui.reset();
    this.warned.clear();
    this.alertT = 0;
    this.feeding = this.flying = false;
    this.pops = [];
    // 수류탄은 장갑을 뚫지 못하니 전차를 태우는 것부터 쥐여 준다
    game.sim.throwable = 'incendiary';
    game.input.lock();
    game.hud.banner('제10막 · 장갑 저지', 'ally');
  }
  override close(): void {
    this.game.vm.launcher = this.game.vm.flask = null;
    this.flying = false;
    this.unlabel?.();
    this.unlabel = null;
    delete document.body.dataset.sub;
    super.close();
  }
  zoom(): void {
    if (this.flying || this.mission!.finale) return;
    this.game.input.setAds(!this.game.input.state.ads);
  }

  protected tick(dt: number): void {
    const { game } = this;
    const m = this.mission!;
    const { state: s, pressed } = game.input;
    const { launcher } = m;
    for (const e of m.events.splice(0)) this.on10(e);
    for (const e of m.news.splice(0)) this.onSlat(e, m);
    game.vm.launcher = m.finale ? null : { loaded: launcher.loaded, reload: launcher.reloadT > 0 ? 1 - launcher.reloadT / ROCKET.reload : 0 };
    game.vm.flask = m.finale ? (m.flasks ? m.holdT / ENGINE.hold : -1) : null;
    m.holding = m.finale && game.phase === 'playing' && game.input.held(ATTACH_KEY);
    if (game.phase !== 'playing') return;
    if (this.flying) this.steer(m, dt);
    else if (m.finale) {
      // 로켓이 없으니 방아쇠가 곧 투척이다
      if (pressed.fire && !game.sim.throwIncendiary()) this.ui.say(m.flasks ? '숨을 고르는 중입니다' : '소이탄이 없습니다', m.time, 1.2);
      else if (pressed.fire) game.vm.threw();
    } else {
      if (pressed.fire) m.fire(game.sim);
      if (s.reload) m.reload();
      if (pressed.mine) m.placeMine(game.sim);
    }
    if (pressed.drone && (m.drone.active || !this.flying)) m.useDrone(game.sim);
    if (m.drone.active && !this.flying) this.takeOff(m);
    pressed.fire = s.reload = pressed.drone = pressed.mine = false;
    if (launcher.reloadT > 0 && !this.feeding) game.sound.breech();
    this.feeding = launcher.reloadT > 0;
    this.trails(m, dt);
    this.barrage(m, dt);
    this.cookOff(dt);
    this.motors(m);
    this.hover(m, dt);
    const next = m.approach;
    if (next && !this.warned.has(next.v.id)) {
      this.warned.add(next.v.id);
      this.alertT = ALERT;
    }
    // 파도를 알리는 배너가 걷힌 뒤에 경고를 띄운다
    if ((this.quietT -= dt) <= 0 && next && (this.alertT -= dt) > 0) this.ui.warn(`${labelOf(next.v)} 접근 · 도로 ${next.range}m`, m.time, 0.3);
  }
  /** 몸에서 드론의 눈으로 옮겨 간다 */
  private takeOff({ drone: q }: SlatMission): void {
    const { input } = this.game;
    const { state: s } = input;
    this.body = { yaw: s.yaw, pitch: s.pitch };
    input.setAds(false);
    s.fire = false;
    this.sent = { yaw: (s.yaw = q.yaw), pitch: (s.pitch = q.pitch) };
    Object.assign(this.eye, { roll: 0, fov: 74 });
    this.flying = true;
    this.cutT = 0;
    this.shot = null;
    this.dress('antitank', 'drone');
  }
  /** 손의 움직임을 드론에 넘긴다. 드론이 사라졌으면 잠시 지직거리다 몸으로 돌아온다. */
  private steer(m: SlatMission, dt: number): void {
    const { input } = this.game;
    const { state: s, pressed } = input;
    const { drone: q } = m;
    if (q.active) {
      // 돌진하는 동안 기수가 표적 쪽으로 끌려가므로, 시선을 덮어쓰지 않고 손이 움직인 만큼만 더한다
      q.yaw = wrapAngle(q.yaw + wrapAngle(s.yaw - this.sent.yaw));
      q.pitch = clamp(q.pitch + s.pitch - this.sent.pitch, -1.45, 1.45);
      this.sent = { yaw: (s.yaw = q.yaw), pitch: (s.pitch = q.pitch) };
      m.stick = { mx: s.mx, mz: s.mz, sprint: s.sprint };
      if (pressed.fire) m.dive();
    } else if ((this.cutT -= dt) <= 0 || (pressed.fire && this.shot && this.cutT < WATCH)) {
      this.flying = false;
      this.shot = null;
      m.stand(this.game.sim);
      Object.assign(s, this.body);
      this.dress('antitank');
    }
    // 드론을 모는 동안 누른 것이 돌아온 뒤에 한꺼번에 나가지 않게 한다
    Object.assign(s, { jump: false, slide: false, throw: false, smoke: false, grenade: false, weapon: -1 });
  }
  /** 드론이 터진 쪽으로 몸을 돌려 세워, 돌아오면 불길이 보이게 한다 */
  private faceTo(at: Vec3): void {
    const p = this.game.sim.player;
    const [dx, dz] = [at.x - p.x, at.z - p.z];
    this.body = { yaw: yawTo(dx, dz), pitch: Math.atan2(at.y + 2 - 1.6, Math.hypot(dx, dz)) };
    this.cutT = CUT.blast;
  }
  /** 로켓 꼬리의 연기, 잔해의 연기 기둥, 달리는 차의 흙먼지 */
  private trails(m: SlatMission, dt: number): void {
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
      } else {
        const age = m.time - q.diedAt;
        this.puff({ x: q.x, y: 1.9, z: q.z }, 1.7, true, age < 14, 0, 5);
        // 탄약이 타는 동안 해치로 불기둥이 솟구친다
        if (q.kind === 'tank' && age < 3.2) for (let i = 0; i < 7; i++) fx.emit({ x: q.x + rnd(0.3), y: 1.7, z: q.z + rnd(0.3), vx: rnd(0.8), vy: 9 + Math.random() * 6, vz: rnd(0.8), life: 0.5 + Math.random() * 0.4, size: 1, grow: 1.2, color: i % 2 ? 0xff8a2a : 0xffb84e, alpha: 0.9, add: 0.4, drag: 1.4 });
      }
    }
  }
  private motors(m: SlatMission): void {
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
  private hover({ drone: q, over }: SlatMission, dt: number): void {
    const { sound, camera, fx } = this.game;
    if (!q.active || over) return sound.rotor(null);
    // 총에 맞은 기체는 연기를 끌고, 반파되면 불똥까지 튄다
    const { wear } = this.mission!.guard!;
    if (dt && wear !== 'ok' && this.flying) {
      if (wear === 'cripple' && Math.random() < 0.12) this.sparks({ x: q.x + rnd(0.5), y: q.y - 0.2, z: q.z + rnd(0.5) }, 3);
    } else if (dt && wear !== 'ok') this.puff({ x: q.x - q.vx * 0.05, y: q.y + 0.25, z: q.z - q.vz * 0.05 }, wear === 'cripple' ? 0.5 : 0.3, wear === 'cripple', false, 0, 0.7);
    sound.rotor(q.phase === 'dive' ? 1 : 0.35, 1 / (1 + camera.position.distanceTo(v.set(q.x, q.y, q.z)) * 0.03));
    if (q.phase === 'dive' && dt) fx.emit({ x: q.x, y: q.y, z: q.z, vy: 0.3, life: 0.5, size: 0.14, grow: 0.6, color: 0xd8d6d2, alpha: 0.4 });
  }
  /** 보병과 승무원의 대드론 사격: 총구에서 드론으로 뻗는 예광탄, 드론에 박히는 소리와 흔들림, 추락 */
  private resist(e: GuardEvent): void {
    const { game, ui } = this;
    const { fx, sound } = game;
    const m = this.mission!;
    switch (e.t) {
      case 'alert':
        return ui.warn('적 대드론 사격! 맴돌지 말고 내리꽂아라', m.time, 2.6);
      case 'shot': {
        const from = v.set(e.from.x, e.from.y, e.from.z);
        fx.muzzle(from, e.by.kind === 'gun' ? 0.9 : 0.6, 0);
        fx.tracerLine(from, e.to, e.by.kind === 'gun' ? 0xff8a58 : 0xffb07a, 0.8);
        if (m.time < this.armsT) return;
        this.armsT = m.time + 0.17;
        return sound.smallArms(...game.distPan(e.from.x, e.from.y, e.from.z), e.by.kind === 'gun');
      }
      case 'hit':
        this.sparks(e.at, 5);
        if (!this.flying) return;
        sound.droneTick();
        ui.shot();
        return this.jolt(0.3);
      case 'wear':
        if (e.wear !== 'down') return ui.say(e.wear === 'smoke' ? '드론 피탄 — 연기가 난다' : '드론 반파 — 조종이 듣지 않는다', m.time, 2);
        this.faceTo(e.at);
        this.cutT = CUT.blast + 0.6;
        sound.droneFall();
        sound.signalLost();
        this.sparks(e.at, 18);
        this.puff(e.at, 1.2, true, true, 0, 1.6);
        return ui.say(m.drone.count ? `드론 격추당함 — 6으로 다시 띄우기 · 남은 ${m.drone.count}기` : '드론 격추당함 — 다음 보급까지 로켓으로 버텨라', m.time, 3.4);
    }
  }
  /** 드론이 온 쪽의 낮은 자리에서 터지는 차를 지켜본다 */
  private replay({ x, z }: Vehicle, at: Vec3): void {
    const { yaw } = this.eye;
    const [s, c] = [Math.sin(yaw), Math.cos(yaw)];
    this.shot = { at: { x, y: at.y, z }, from: { x: x + s * 12 + c * 6, y: 2, z: z + c * 12 - s * 6 } };
    this.cutT = CUT.hit + WATCH;
  }
  /** 먼 들판에 떨어지는 포탄과 오가는 예광탄. 아무도 다치지 않는 배경이다. */
  private barrage(m: SlatMission, dt: number): void {
    const { fx, sound, sim } = this.game;
    if (m.over || !m.wave) return;
    const { x: px, z: pz } = sim.player;
    if ((this.shellT -= dt) <= 0) {
      this.shellT = 1.8 + Math.random() * 4;
      const [a, r] = [rnd(1.05), 55 + Math.random() * 95];
      const [x, z] = [px + Math.cos(a) * r, pz + Math.sin(a) * r];
      const gap = roadGap(x, z);
      if (gap > 15 && gap < 64) {
        fx.explosion(x, 0, z, true, false, 2.1);
        sound.shell(...this.game.distPan(x, 2, z));
        this.jolt(clamp(0.34 - r / 420, 0, 0.3));
      }
    }
    if ((this.volleyT -= dt) > 0) return;
    this.volleyT = this.volley > 0 ? 0.09 : 1.6 + Math.random() * 3.4;
    if (this.volley-- <= 0) {
      this.volley = 3 + Math.floor(Math.random() * 6);
      const side = Math.random() < 0.5 ? -1 : 1;
      Object.assign(this.line, { x: px + 30 + Math.random() * 60, z: side * (48 + Math.random() * 40), ours: Math.random() < 0.5 });
      sound.farGun(side * 0.7);
    }
    const { x, z, ours } = this.line;
    const run = ours ? 95 : -95;
    fx.tracerLine(v.set(x - run / 2, 2.5, z), { x: x + run / 2, y: 3 + Math.random() * 7, z: z + rnd(9) }, ours ? 0xffd27a : 0xff7a4a, 0.5);
  }
  private torch({ kind, x, z }: Vehicle): void {
    for (const t of kind === 'tank' ? [0.55, 1.05, 1.3, 2.4] : [0.9]) this.pops.push({ x, z, t: t + Math.random() * 0.3 });
  }
  /** 부서진 전차의 남은 탄이 뒤늦게 터진다 */
  private cookOff(dt: number): void {
    const { fx, sound } = this.game;
    this.pops = this.pops.filter((p) => {
      if ((p.t -= dt) > 0) return true;
      const at = { x: p.x + rnd(0.8), y: 1.6, z: p.z + rnd(0.8) };
      fx.explosion(at.x, at.y, at.z, false, false, 0.8);
      this.sparks(at, 22);
      const [d, pan] = this.game.distPan(at.x, at.y, at.z);
      sound.explosion(d * 1.6, pan);
      this.jolt(clamp(0.4 - d / 90, 0, 0.35));
      return false;
    });
  }
  private boom(p: Vec3, big: boolean): void {
    const { game } = this;
    const [d, pan] = game.distPan(p.x, p.y, p.z);
    game.fx.explosion(p.x, Math.max(0, p.y - 0.4), p.z, p.y < 1, big);
    game.sound.explosion(d, pan, big);
    this.jolt(clamp((big ? 1 : 0.7) - d / 55, 0, 0.8));
    if (!this.flying) game.shower(clamp(1 - d / (big ? 22 : 17), 0, 1));
  }
  private on10(e: AtkEvent): void {
    const { game, ui } = this;
    const { sound, fx, hud } = game;
    const m = this.mission!;
    switch (e.t) {
      case 'wave':
        this.quietT = 2.8;
        hud.banner(m.finale ? '최종전 · 소이탄 은밀 접근' : `파도 ${e.no}/${m.waves.length} · ${e.tank ? '전차가 섞였다' : `장갑차 ${e.count}대`}`, 'enemy');
        return sound.siren();
      case 'stage': {
        const { alert } = slatStageOf(m.act);
        ui.brief(m.time);
        if (!alert) return;
        ui.warn(alert, m.time, 2.8);
        if (m.act < 4) this.chat(m.act === 2 ? RADIO.slat : RADIO.heavy);
        return sound.plate();
      }
      case 'era':
        // 벽돌처럼 붙은 상자가 터져 나가며 불티와 파편을 뿌린다
        for (let i = 0; i < 4; i++) this.sparks({ x: e.v.x + rnd(1.6), y: 1.1 + Math.random(), z: e.v.z + rnd(1.6) }, 7);
        this.puff({ x: e.v.x, y: 1.6, z: e.v.z }, 1.4, false, false, 0, 1.2);
        // 로켓과 드론은 맞힌 결과 줄이 이미 알려 준다
        return void (e.by === 'fire' && ui.say('반응장갑이 타 없어졌습니다', m.time, 2.4));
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
        if (e.absorbed) ui.note(`${ZONE_TEXT[e.zone].split(' · ')[0]} · 반응장갑이 흡수`, 'front', e.killed, m.time);
        else if (e.zone !== 'front' && this.caged === e.v.id) ui.note(`${ZONE_TEXT[e.zone].split(' · ')[0]} · 슬랫아머가 반감`, 'front', e.killed, m.time);
        else ui.strike(e.zone, e.killed, m.time);
        this.sparks(e.at, e.zone === 'front' ? 26 : 12);
        if (e.zone === 'front') {
          sound.ricochet(d, pan);
          fx.muzzle(v.set(e.at.x, e.at.y, e.at.z), 3.4, 30);
          for (let i = 0; i < 8; i++) this.puff(e.at, 0.8, false, false, 0, 1.1);
          return this.chat(CAMPAIGN12.lines.bounce);
        }
        sound.pierce(d, pan);
        this.boom(e.killed ? { x: e.v.x, y: 0.9, z: e.v.z } : e.at, e.killed);
        if (e.killed) this.torch(e.v);
        if (e.killed && m.left) this.chat(CAMPAIGN12.lines.kill);
        return;
      }
      case 'burst':
        return this.boom(e.at, false);
      case 'cannon': {
        const [d, pan] = game.distPan(e.from.x, e.from.y, e.from.z);
        sound.cannon(d, pan);
        this.jolt(clamp(0.5 - d / 160, 0, 0.45));
        // 포구 바람에 차 앞의 흙먼지가 인다
        for (let i = 0; i < 12; i++) fx.emit({ x: e.from.x + rnd(1.6), y: 0.4, z: e.from.z + rnd(1.6), vx: rnd(4), vy: 0.8 + Math.random(), vz: rnd(4), life: 1.2 + Math.random() * 0.8, size: 0.8, grow: 1.8, color: 0xb99a6c, alpha: 0.45, drag: 2 });
        return fx.muzzle(v.set(e.from.x, e.from.y, e.from.z), 5, 60);
      }
      case 'mg': {
        const { x, y, z, nx, ny, nz, kind } = e.impact;
        const from = muzzleOf(e.v);
        sound.pillbox(...game.distPan(from.x, from.y, from.z));
        fx.muzzle(v.set(from.x, from.y, from.z), 1.5, 0);
        fx.tracerLine(v, e.impact, 0xff8a58);
        // 머리 곁을 스친 총알은 소리로 엎드리게 한다
        const near = Math.hypot(x - game.sim.player.x, z - game.sim.player.z);
        if (near < 5 && !this.flying) {
          sound.whiz(near, game.distPan(x, y, z)[1]);
          game.splat(e.impact);
          this.jolt(0.24);
        }
        return fx.impact(x, y, z, nx, ny, nz, kind);
      }
      case 'splash':
        return this.boom(e.at, e.near);
      case 'ignite':
        ui.note(m.finale && onEngine(e.v, e.at) ? '엔진룸 명중 · 불이 번진다' : m.slat(e.v) ? `소이탄 직격 · ${m.finale ? '엔진룸을 노리세요' : '슬랫아머가 반감'}` : '소이탄 직격 · 유효타', m.finale && !onEngine(e.v, e.at) ? 'front' : 'side', e.v.hp <= 0, m.time);
        this.sparks(e.at, 16);
        return fx.muzzle(v.set(e.at.x, e.at.y, e.at.z), 4.5, 60);
      case 'guard':
        return this.resist(e.e);
      case 'drone': {
        const pan = game.distPan(e.at.x, e.at.y, e.at.z)[1];
        switch (e.ev) {
          case 'launch':
            return sound.drone(true);
          case 'back':
            this.cutT = CUT.back;
            return sound.drone(false);
          case 'dive':
            return sound.dive(pan);
          case 'empty':
            ui.say('남은 드론이 없습니다', m.time, 1.8);
            return sound.dry();
          case 'expire':
            this.faceTo(e.at);
            ui.say('배터리 소진 — 드론을 잃었습니다', m.time, 2.4);
            this.puff(e.at, 0.7, true, false, 0, 1.2);
            return sound.drone(false);
          case 'crash':
            this.faceTo(e.at);
            sound.signalLost();
            ui.say('표적을 빗나갔습니다', m.time, 2.4);
            return this.boom(e.at, false);
          case 'hit':
            this.faceTo(e.at);
            this.replay(e.v, e.at);
            sound.signalLost();
            // 막힌 명중은 튕겨 난 정면처럼 회색으로 적는다
            if (e.damage < DRONE.damage) ui.note(`드론 명중 · ${e.spot === 'front' ? '정면 장갑' : '슬랫아머'}에 막혀 반감`, 'front', e.killed, m.time);
            else ui.note(`드론 명중 · ${SPOT_TEXT[e.spot]}`, e.spot === 'top' ? 'rear' : e.spot, e.killed, m.time);
            this.sparks(e.at, 14);
            // 부서졌으면 'wreck'이 더 크게 터뜨린다
            if (!e.killed) this.boom(e.at, false);
        }
        return;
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
        this.torch(e.v);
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

  /** 이번 틱에 살창에 걸린 로켓의 차 */
  private get caged(): number | null {
    for (const e of this.mission!.news) if (e.t === 'dull' && e.by === 'rocket') return e.v.id;
    return null;
  }
  /** 살창과 최종전의 일 */
  private onSlat(e: SlatEvent, m: SlatMission): void {
    const { game, ui } = this;
    const { sound, fx } = game;
    const pan = (q: Vec3): [number, number] => game.distPan(q.x, q.y, q.z);
    switch (e.t) {
      case 'dull':
        this.sparks(e.at, 14);
        if (m.time < this.clangT) return;
        this.clangT = m.time + 0.12;
        ui.say(`슬랫아머 — 피해 반감 · ${PART_TEXT[e.part]}`, m.time, 1.8);
        return sound.slatHit(...pan(e.at));
      case 'slat': {
        const at = { x: e.at.x, y: Math.max(1, e.at.y), z: e.at.z };
        this.view?.tear(e.v, e.part, at, e.state === 'crack' ? 3 : 8);
        this.sparks(at, e.state === 'crack' ? 12 : 26);
        if (e.state === 'crack') return ui.warn(`슬랫아머 균열 · ${PART_TEXT[e.part]}`, m.time, 1.6);
        this.puff(at, 0.9, true, false, 0, 1.4);
        sound.slatTear(...pan(at));
        if (e.state === 'torn') return ui.warn(`슬랫아머 이탈 · ${PART_TEXT[e.part]}`, m.time, 2);
        this.chat(RADIO.bare);
        return ui.warn(`슬랫아머 파손 · 장갑 노출 · ${PART_TEXT[e.part]}`, m.time, 2.6);
      }
      case 'finale':
        document.body.dataset.sub = 'antitank-finale';
        this.unlabel ??= relabel({ 't-atk-fire': '소이탄', 't-slide': '은밀' });
        game.input.setAds(false);
        this.chat(RADIO.finale);
        return sound.farAlert();
      case 'spot':
        this.chat(RADIO.spot);
        ui.warn('발각! 엄폐물 뒤로', m.time, 2.4);
        return sound.spotted();
      case 'lost':
        this.chat(RADIO.lost);
        ui.say('적이 놓쳤습니다 · 다시 숨어서 접근하세요', m.time, 2.4);
        return sound.squelch();
      case 'rifle':
      case 'coax': {
        const from = e.t === 'rifle' ? { x: e.by.x, y: e.by.y, z: e.by.z } : { x: e.v.x, y: VEHICLES[e.v.kind].h + 0.45, z: e.v.z };
        const { x, y, z, nx, ny, nz, kind } = e.impact;
        fx.muzzle(v.set(from.x, from.y, from.z), e.t === 'rifle' ? 0.8 : 1.4, 0);
        fx.tracerLine(v, e.impact, 0xff8a58);
        if (e.t === 'rifle') sound.smallArms(...pan(from), false);
        else sound.pillbox(...pan(from));
        const near = Math.hypot(x - game.sim.player.x, z - game.sim.player.z);
        if (near < 4) sound.whiz(near, pan(e.impact)[1]);
        return fx.impact(x, y, z, nx, ny, nz, kind);
      }
      case 'engine':
        switch (e.ev) {
          case 'hit':
            return this.sparks(e.at, 18);
          case 'attach':
            ui.note('엔진룸 부착 · 물러나세요', 'rear', false, m.time);
            game.vm.threw();
            return sound.attach();
          case 'fire':
            this.chat(RADIO.burn);
            ui.warn('엔진룸 화재 — 물러나세요', m.time, 2.6);
            return fx.muzzle(v.set(e.at.x, e.at.y, e.at.z), 5, 60);
          case 'stop':
            ui.say('엔진 정지 — 곧 유폭합니다', m.time, 2.2);
            return sound.engineDie(...pan(e.at));
          case 'blast':
            for (let i = 0; i < 5; i++) this.puff({ x: e.at.x + rnd(1.2), y: e.at.y + 0.4, z: e.at.z + rnd(1.2) }, 2, true, true, 0, 4);
            if (m.left === 1) this.chat(RADIO.next);
        }
        return;
      case 'out':
        if (e.why !== 'down') ui.warn(e.why === 'dry' ? '소이탄 소진 — 작전 실패' : '시간 초과 — 방어선이 뚫렸다', m.time, 4);
    }
  }

  /** 드론의 눈. 두 발로 선 동안의 눈은 Game이 맡는다. */
  camera(dt: number): void {
    const { camera: c, world, still } = this.game;
    const { drone: q } = this.mission!;
    const { eye } = this;
    if (!q.active && this.shot && this.cutT < WATCH) {
      const { at, from } = this.shot;
      const k = this.shake(dt) * 0.3;
      const t = 1 - this.cutT / WATCH;
      c.position.set(from.x + rnd(k), from.y + t * 0.9 + rnd(k), from.z + rnd(k));
      c.lookAt(at.x, 2.2 + t * 1.4, at.z);
      return this.game.setFov(50);
    }
    const ram = q.phase === 'dive';
    if (q.active) {
      const { x, y, z, yaw, pitch } = q;
      // 옆으로 미는 만큼 기체가 기운다
      const slip = q.vx * Math.cos(yaw) - q.vz * Math.sin(yaw);
      Object.assign(eye, { x, y, z, yaw, pitch, roll: lerp(eye.roll, clamp(-slip * 0.022, -0.4, 0.4), damp(7, dt)), fov: lerp(eye.fov, ram ? 92 : 74 + Math.min(8, q.speed * 0.3), damp(ram ? 5 : 3, dt)) });
    }
    const sh = this.shake(dt) * 0.05 + (still.matches || !q.active ? 0 : ram ? 0.006 : 0.0016);
    const t = world.time.value * 60;
    c.position.set(eye.x, eye.y + 0.12, eye.z);
    c.rotation.set(eye.pitch + Math.sin(t * 1.1) * sh, eye.yaw + Math.sin(t * 0.83 + 2) * sh, eye.roll + Math.sin(t * 1.27 + 4) * sh, 'YXZ');
    this.game.setFov(eye.fov);
  }
  focus(out: THREE.Vector3): void {
    out.set(-20, 0, 0);
  }
  draw(dt: number): void {
    const { game } = this;
    const m = this.mission!;
    const p = game.sim.player;
    this.view?.update(m, dt, game.world.time.value);
    this.ui.update(m, p.hp, p.alive && !m.over && !this.flying && !m.finale ? m.sight(game.sim) : null, game.camera, p.alive ? p.ads : 0, this.feed, game.sim.throwCounts.incendiary > 0);
    if (m.finale) this.ui.stealth(m, m.engineGap(game.sim), !!m.reach(game.sim), game.camera);
  }

  record() {
    return { ...this.mission!.record(), ...(this.reason && { why: this.reason }) };
  }
  override get reason(): string {
    return this.mission ? FAIL_TEXT[this.mission.why] : '';
  }
  /* ---------- 자동 검증용 ---------- */
  aim(zone: ArmorZone): boolean {
    const { game } = this;
    if (!this.on || !(zone in ZONE_TEXT) || !this.mission!.aimZone(game.sim, zone)) return false;
    Object.assign(game.input.state, { yaw: game.sim.player.yaw, pitch: game.sim.player.pitch });
    return true;
  }
  /** 떠 있는 드론을 총알 n발만큼 깎는다. 비우면 떨어질 때까지. */
  shootDrone(n = Infinity): boolean {
    const m = this.mission;
    if (!this.on || !m?.guard || !m.drone.active) return false;
    m.guard.hurt(m.drone, n * GUARD.rifle.damage);
    for (const e of m.guard.events.splice(0)) this.resist(e);
    return true;
  }
  /** 대드론 사수들의 지금 */
  guard() {
    const g = this.on ? this.mission!.guard : null;
    return { active: !!g, shooters: g?.alive.length ?? 0, firing: g?.firing ?? 0, shots: g?.shots ?? 0, hits: g?.hits ?? 0, downs: g?.downs ?? 0, hp: Math.ceil(g?.hp ?? 0), wear: (g?.wear ?? 'ok') as string, label: WEAR_TEXT[g?.wear ?? 'ok'] };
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
    if (!this.on) return false;
    const m = this.mission!;
    const gap = (o: Vec3): number => Math.hypot(o.x - m.drone.x, o.z - m.drone.z);
    return m.dive(m.alive.sort((a, b) => gap(a) - gap(b))[0]);
  }
  placeMine(x?: number, z?: number): number | null {
    if (!this.on || ![x ?? 0, z ?? 0].every(Number.isFinite)) return null;
    return this.mission!.placeMine(this.game.sim, x === undefined || z === undefined ? undefined : { x, z })?.id ?? null;
  }
  blastMine(id?: number): number | null {
    return this.on ? (this.mission!.blastMine(this.game.sim, id)?.id ?? null) : null;
  }
  /** 살창과 최종전의 형편 */
  slat() {
    const m = this.on ? this.mission : null;
    const sim = this.game.sim;
    const near = m?.engineGap(sim) ?? null;
    return {
      active: !!m, stage: m?.act ?? 1, stages: SLAT_STAGES.length, label: slatStageOf(m?.act ?? 1).label, finale: m?.finale ?? false, why: (m?.why ?? '') as string, reason: this.reason,
      tanks: (m?.vehicles ?? []).filter((q) => m!.slats.has(q.id)).map((q) => ({
        id: q.id, alive: q.alive, hp: Math.ceil(q.hp), heavy: q.heavy, era: r2(q.era),
        parts: Object.fromEntries(SLAT_PARTS.map((k) => [k, { hp: Math.round(m!.slat(q)!.hp[k]), state: m!.slat(q)!.state(k) as string, label: SLAT_TEXT[m!.slat(q)!.state(k)] }])),
        engine: { ...m!.engine(q), heat: r2(m!.engine(q).heat), t: r2(m!.engine(q).t), label: ENGINE_TEXT[m!.engine(q).state] },
      })),
      stealth: { level: r2(m?.stealth.level ?? 0), spotted: m?.stealth.spotted ?? false, times: m?.stealth.times ?? 0, seen: r2(m?.seen ?? 0), shade: m?.shaded ?? false, crouch: sim.player.crouch },
      flasks: m?.flasks ?? 0, attached: m?.attached ?? 0, hold: r2((m?.holdT ?? 0) / ENGINE.hold), reach: !!m?.reach(sim), range: near && Math.round(near.range), left: Math.ceil(m?.timeLeft ?? FINALE.sec), sentries: m?.finale ? m.sentries.length : 0,
    };
  }
  /** 살창을 가진 가장 가까운 전차. 없으면 전차가 나오는 파도까지 넘긴다. */
  private get caged10(): Vehicle | null {
    const m = this.mission!;
    const { sim } = this.game;
    const find = (): Vehicle | null => m.alive.filter((q) => m.slats.has(q.id)).sort((a, b) => Math.hypot(a.x - sim.player.x, a.z - sim.player.z) - Math.hypot(b.x - sim.player.x, b.z - sim.player.z))[0] ?? null;
    for (let i = 0; i < 4 && !find() && !m.over; i++) {
      m.rouse(sim);
      if (!find()) m.kill(sim, 1);
    }
    return find();
  }
  /** 그 면(비우면 네 면 모두)을 그 단계로 둔다 */
  slatSet(state: SlatState = 'torn', part?: SlatPart): boolean {
    const q = this.on && isSlatState(state) && (part === undefined || isSlatPart(part)) ? this.caged10 : null;
    if (!q) return false;
    const m = this.mission!;
    for (const k of part ? [part] : SLAT_PARTS) {
      if (m.slat(q)!.state(k) === state) continue;
      m.slat(q)!.set(k, state);
      const f = forwardOf(q.heading);
      const { w, l, h } = VEHICLES[q.kind];
      const [side, back] = k === 'left' ? [-w, 0] : k === 'right' ? [w, 0] : k === 'rear' ? [0, l] : [0, 0];
      m.news.push({ t: 'slat', v: q, part: k, state, at: { x: q.x - f.z * side - f.x * back, y: k === 'top' ? h + 1.4 : 1.1, z: q.z + f.x * side - f.z * back } });
    }
    return true;
  }
  /** 가장 가까운 전차의 그 면을 드론이나 로켓으로 한 번 때리고, 깎인 체력과 그 면의 단계를 돌려준다 */
  slatStrike(part: SlatPart = 'rear', by: 'drone' | 'rocket' = 'drone'): { id: number; damage: number; state: string; hp: number } | null {
    const q = this.on && isSlatPart(part) && (by === 'drone' || by === 'rocket') ? this.caged10 : null;
    return q && this.mission!.pound(this.game.sim, q, part, by);
  }
  /** 은밀 접근의 형편을 읽는다. 게이지(0..1)를 주면 그만큼 채우고, 1이면 들킨다. 최종전이 아니면 최종전부터 연다. */
  sneak(level?: number) {
    if (!this.on) return null;
    const m = this.mission!;
    if (level !== undefined && Number.isFinite(level)) {
      m.skip(this.game.sim);
      if (level >= 1) m.news.push({ t: m.stealth.alarm() });
      else Object.assign(m.stealth, { level: clamp(level, 0, 1), spotted: false });
    }
    return this.slat().stealth;
  }
  /** 남은 소이탄. n을 주면 최종전을 열고 그만큼 쥐여 준다. */
  incendiary(n?: number): number {
    if (!this.on) return 0;
    const m = this.mission!;
    const { sim } = this.game;
    if (n === undefined || !Number.isFinite(n)) return m.finale ? m.flasks : sim.incendiaryCount;
    m.skip(sim);
    m.step(sim, 1 / 60);
    return (m.flasks = sim.incendiaryCount = Math.round(clamp(n, 0, 9)));
  }
  /** 가장 가까운 엔진룸 뒤로 옮겨 선다. now면 그 자리에서 바로 붙인다. */
  attach(now = true): boolean {
    if (!this.on) return false;
    const m = this.mission!;
    const { sim, input } = this.game;
    m.skip(sim);
    const near = m.engineGap(sim)?.v;
    if (!near || m.over) return false;
    const f = forwardOf(near.heading);
    const e = engineOf(near);
    Object.assign(sim.player, { x: e.x - f.x * 1.6, z: e.z - f.z * 1.6, y: 0, vx: 0, vz: 0, crouch: true, yaw: near.heading, pitch: 0 });
    Object.assign(input.state, { yaw: near.heading, pitch: 0 });
    return !now || m.attach(sim, near);
  }
  /** 전술 단계를 읽는다. n을 주면 파도는 그대로 두고 단계만 그리로 옮기고, 서 있는 전차의 장갑도 맞춘다. 4는 최종전을 연다. */
  stage(n?: number): ReturnType<AntitankFront['state']>['escalation'] | null {
    if (!this.on) return null;
    if (n !== undefined && Number.isFinite(n)) {
      if (n >= SLAT_STAGES.length) this.mission!.skip(this.game.sim);
      else this.mission!.force(n);
    }
    return this.state().escalation;
  }
  complete(): boolean {
    const m = this.mission!;
    if (!this.on || m.over) return false;
    m.kill(this.game.sim, m.total);
    // 규칙이 한 틱 돌아야 승리가 선언된다
    m.step(this.game.sim, 1 / 60);
    for (const e of m.events.splice(0)) this.on10(e);
    return true;
  }
  state() {
    const m = this.on ? this.mission : null;
    if (!m) {
      return { active: false, wave: 0, waves: SLAT_WAVES.length, rockets: 0, loaded: false, reload: 0, hp: 0, left: 0, killed: 0, total: TOTAL, fired: 0, done: false, failed: false, sec: 0, hits: { front: 0, side: 0, rear: 0 }, sight: null, vehicles: [], flying: 0, drone: { count: 0, active: false, phase: 'idle', battery: 0, targetId: null, spot: null, dives: 0, kills: 0 }, mines: [], minesLeft: 0, fires: [], escalation: this.escalation(null) };
    }
    const { sim } = this.game;
    const sight = m.over ? null : m.sight(sim);
    const { drone: q } = m;
    return {
      active: true, wave: m.wave, waves: m.waves.length, rockets: m.launcher.left, loaded: m.launcher.loaded, reload: r2(m.launcher.reloadT), hp: Math.max(0, Math.ceil(sim.player.hp)),
      left: m.left, killed: m.killed, total: m.total, fired: m.fired, done: m.done, failed: m.failed || !sim.player.alive, sec: r2(m.time), zoomed: sim.player.ads > 0.6, kick: r2(m.kick),
      hits: { ...m.hits }, kills: { ...m.kills }, approach: m.approach?.range ?? null,
      sight: sight && { id: sight.v.id, kind: sight.v.kind as string, zone: sight.zone as string, hit: sight.hit, range: Math.round(sight.range) },
      vehicles: m.vehicles.map((q) => ({ id: q.id, kind: q.kind as string, hp: Math.ceil(q.hp), alive: q.alive, ...at2(q), heading: r2(q.heading), speed: r2(q.speed), sees: q.sees, zone: q.zone as string | null, burn: r2(q.burnT), trackedT: r2(q.trackedT), heavy: q.heavy, era: r2(q.era) })),
      flying: m.rockets.length,
      drone: { count: q.count, active: q.active, phase: q.phase as string, battery: r2(q.battery), targetId: q.target?.id ?? null, spot: q.active ? (q.spot as string) : null, dives: q.dives, kills: q.kills, piloting: this.piloting, x: r2(q.x), y: r2(q.y), z: r2(q.z), yaw: q.yaw, pitch: q.pitch, speed: r2(q.speed) },
      mines: m.mines.mines.map((b) => ({ id: b.id, ...at2(b), state: b.state as string, armed: b.armed })), minesLeft: m.mines.left,
      fires: sim.fire.zones.map((f) => ({ ...at2(f), r: r2(f.r), life: r2(f.life), age: r2(f.age) })),
      escalation: this.escalation(m), guard: this.guard(),
    };
  }
  private escalation(m: SlatMission | null) {
    const { no, label, tactic } = slatStageOf(m?.act ?? 1);
    return { stage: no, stages: SLAT_STAGES.length, label, tactic, jam: 0, droneDamage: DRONE.damage, heavy: m?.alive.filter((q) => q.heavy).length ?? 0, era: m?.alive.filter((q) => q.era > 0).length ?? 0 };
  }
}
