import * as THREE from 'three';
import { clamp, damp, dirFromAngles, lerp, smooth, yawTo } from './core/math';
import { assistGain, assistPull, findAssist, type AssistAim } from './core/assist';
import { BattleRecord, missionReport, type Report } from './core/ending';
import { noFitting } from './core/attachments';
import { DDAY } from './core/environment';
import { bearing, closeShake, HEAVY_DAMAGE, Hitstop } from './core/feedback';
import { Mission } from './core/mission';
import { beachNav, buildBeach, SEA } from './core/normandy';
import { raySoldier } from './core/hit';
import { makeBody } from './core/physics';
import { BOT_VS_PLAYER, idleInput, Sim, type GameEvent, type PlayerInput, type Soldier } from './core/sim';
import { blocked, rayWorld } from './core/solids';
import { recoilKick } from './core/weapons';
import { fullscreen } from '../../src/fullscreen';
import { Sound } from './audio';
import { Coop } from './coop';
import { Input } from './input';
import { Hud } from './ui/hud';
import { MissionUi } from './ui/mission';
import { installFog, makeSky, SUN } from './view/atmosphere';
import { LOOKS, Post } from './view/post';
import { Fx } from './view/fx';
import { Governor, TIERS } from './core/quality';
import { gearColors, SoldierView } from './view/soldiers';
import { VaultHands } from '../../src/view/vaulthands';
import { arm, ViewModel } from './view/viewmodel';
import { World } from './view/world';
import { OLD_RIGS } from './view/ww2';
import { STAGES } from './normandy';

export type Phase = 'title' | 'playing' | 'paused' | 'ended';
const BASE_FOV = 75;
/** 세로 화면에서도 확보할 최소 가로 시야 비율 */
const MIN_ASPECT = 0.62;
/** 이 간격(초) 안에 이어 쏘면 같은 연사로 보고 반동 패턴을 이어 간다 */
const BURST_GAP = 0.35;
/** 임무에서 쓰러진 뒤 저장 지점으로 돌아가기까지(초) */
const RETRY = 3.2;

const KEY = 'ironfront.normandy.quality';
// 저장소가 막힌 환경(사생활 보호 모드 등)에서도 선택은 이번 접속 동안 유지된다
const load = (key: string): string | null => {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
};
const save = (key: string, value: string): void => {
  try {
    localStorage.setItem(key, value);
  } catch {
    /* 저장하지 못해도 게임은 계속된다 */
  }
};

const $ = (id: string): HTMLElement => document.getElementById(id)!;
const v1 = new THREE.Vector3();
const v2 = new THREE.Vector3();
const sunUv = new THREE.Vector2();
const right = new THREE.Vector3();
const q1 = new THREE.Quaternion();
const eul = new THREE.Euler();

const fitFov = (fov: number, aspect: number): number => {
  const t = Math.tan((fov * Math.PI) / 360) * Math.max(1, MIN_ASPECT / aspect);
  return (Math.atan(t) * 360) / Math.PI;
};

export class Game {
  phase: Phase = 'title';
  sim: Sim;
  fps = 60;
  private readonly renderer: THREE.WebGLRenderer;
  readonly camera = new THREE.PerspectiveCamera(BASE_FOV, 1, 0.08, 700);
  private readonly layout = buildBeach();
  private readonly nav = beachNav(this.layout);
  private readonly world: World;
  private readonly troops: SoldierView;
  private readonly vm = new ViewModel(OLD_RIGS);
  private readonly hands = new VaultHands(this.vm.camera, arm(false, 0.18, -0.3), arm(true, 0.18, 0.3));
  private readonly fx = new Fx();
  private readonly hud: Hud;
  readonly input: Input;
  private readonly sound = new Sound();
  private readonly missionUi = new MissionUi();
  /** 본편 로비에서 넘어온 방 */
  readonly coop = new Coop(this, $('loading'), () => this.sound.ui());
  /** 저장 지점을 오가며 쌓은 임무 시간(초) */
  private missionSec = 0;
  /** 자동 검증이 대신 넣는 입력 */
  private pilot: ((sim: Sim, dt: number) => PlayerInput) | null = null;
  private flare = 9;
  private navalT = 2;
  private readonly hitstop = new Hitstop();
  /** 이어 쏜 탄 수 */
  private burst = 0;
  private record = new BattleRecord();
  private report: Report | null = null;
  private readonly nades: THREE.InstancedMesh;

  private last = 0;
  private frameNo = 0;
  private orbit = 0;
  private eyeY = 1.6;
  private roll = 0;
  private trauma = 0;
  private punch = 0;
  private recover = 0;
  private sinceShot = 9;
  private stride = 0;
  private emitT = 0;
  private readonly governor: Governor;
  /** 조준 보조 설정. null이면 터치 기기에서만 켠다. */
  private assist: boolean | null = null;
  private aim: AssistAim | null = null;
  /** 피격으로 화면이 기우는 양 */
  private tilt = 0;
  private ghostA = 0;
  private warnT = 0;
  /** 그림자 패스까지 포함한 프레임의 렌더 통계 */
  private stats = { drawCalls: 0, triangles: 0 };
  private readonly post: Post;
  /** 총에 비치는 하늘. 프리셋이 바뀔 때만 다시 굽는다. */
  private readonly pmrem: THREE.PMREMGenerator;
  private readonly skyOnly = new THREE.Scene();

  constructor(canvas: HTMLCanvasElement) {
    installFog();
    const mobile = matchMedia('(pointer: coarse)').matches;
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
    const r = this.renderer;
    r.outputColorSpace = THREE.SRGBColorSpace;
    r.toneMapping = THREE.ACESFilmicToneMapping;
    r.shadowMap.enabled = true;
    r.shadowMap.type = THREE.PCFShadowMap;
    r.shadowMap.autoUpdate = false;
    r.autoClear = false;
    // 그림자·월드·1인칭 무기 세 패스를 한 프레임으로 합산한다
    r.info.autoReset = false;

    // 지난번에 낮춰 둔 단계보다 한 칸 높게 다시 시도한다. 터치 기기는 필름 효과 없는 단계에서 시작한다.
    const best = mobile ? TIERS.length - 2 : TIERS.length - 1;
    this.governor = new Governor(Math.min(best, Number(load(KEY) ?? best) + 1), devicePixelRatio);
    this.post = new Post();
    this.pmrem = new THREE.PMREMGenerator(r);
    this.sim = this.muster();
    this.world = new World(this.layout, [], mobile, this.layout);
    this.troops = new SoldierView('ww2', mobile);
    this.nades = new THREE.InstancedMesh(new THREE.IcosahedronGeometry(0.1, 1), new THREE.MeshLambertMaterial({ color: 0x55703a }), 16);
    this.nades.frustumCulled = false;
    this.nades.castShadow = true;
    this.skyOnly.add(makeSky(this.world.time));
    this.world.scene.add(this.fx.group, this.troops.group, this.nades);
    this.hud = new Hud(this.layout, () => {}, () => {});
    this.world.setEnvironment(DDAY);
    this.vm.setEnvironment(DDAY);
    r.toneMappingExposure = DDAY.exposure;
    this.post.setLook(LOOKS.overcast);
    this.vm.scene.environment = this.pmrem.fromScene(this.skyOnly).texture;

    this.input = new Input(canvas, {
      playing: () => this.phase === 'playing',
      zoom: () => Math.tan((this.camera.fov * Math.PI) / 360) / Math.tan((fitFov(BASE_FOV, this.camera.aspect) * Math.PI) / 360),
      pause: () => this.pause(),
      mute: () => this.toggleMute(),
      weapon: () => this.sim.player.loadout.cur,
      weapons: () => this.sim.player.loadout.slots.length,
      assist: () => assistGain(this.aim),
    });
    this.tune();
    this.resize();
    addEventListener('resize', () => this.resize());
    this.bindButtons();
    requestAnimationFrame((t) => {
      this.last = t;
      this.frame(t);
      canvas.classList.add('ready');
    });
  }

  /** 첫 화면에서 해변에 늘어선, 아직 멈춰 있는 병력 */
  private muster(): Sim {
    return new Sim(this.layout, this.nav, Date.now(), false, noFitting(), (s) => new Mission(s, this.layout));
  }

  private bindButtons(): void {
    const on = (id: string, f: () => void): void => $(id).addEventListener('click', () => {
      this.sound.start();
      this.sound.ui();
      f();
    });
    on('mission-play', () => this.startMission());
    on('again', () => void (this.coop.proceed() || this.startMission()));
    on('resume', () => this.resume());
    on('quit', () => this.toTitle());
    on('end-quit', () => this.toTitle());
    on('btn-pause', () => this.pause());
    document.querySelectorAll('.js-mute').forEach((b) => b.addEventListener('click', () => {
      this.sound.start();
      this.toggleMute();
    }));
    document.querySelectorAll('.js-assist').forEach((b) => b.addEventListener('click', () => {
      this.sound.start();
      this.sound.ui();
      this.setAssist(!this.assistOn);
    }));
    addEventListener('pointerdown', () => this.setAssist(this.assist));
    this.setAssist(null);
    // 어떤 입력이든 첫 사용자 동작에서 오디오를 깨운다
    for (const ev of ['pointerdown', 'keydown']) addEventListener(ev, () => this.sound.start(), { once: true });
  }

  private toggleMute(): void {
    this.sound.setMuted(!this.sound.muted);
    document.querySelectorAll('.js-mute').forEach((b) => b.setAttribute('aria-pressed', String(this.sound.muted)));
  }

  private get assistOn(): boolean {
    return this.assist ?? this.input.touch;
  }
  private setAssist(on: boolean | null): void {
    this.assist = on;
    document.querySelectorAll('.js-assist').forEach((b) => b.setAttribute('aria-pressed', String(this.assistOn)));
  }

  private setPhase(p: Phase): void {
    this.phase = p;
    document.body.dataset.phase = p;
    this.input.clear();
    if (p !== 'playing') {
      if (document.pointerLockElement) document.exitPointerLock();
      if (p !== 'paused') {
        $('scope').classList.remove('show');
        $('vignette').style.opacity = '0';
      }
    }
    this.view();
  }

  private deployPlayer(): void {
    this.hud.reset();
    this.trauma = this.punch = this.recover = this.roll = this.tilt = 0;
    this.aim = null;
    this.setPhase('playing');
    this.placePlayer();
    (document.activeElement as HTMLElement | null)?.blur();
    this.input.lock();
  }

  /** from: 시작할 단계. retry면 기록과 시간을 이어 간다. */
  startMission(from = 0, retry = false): void {
    const old = this.sim;
    this.sim = new Sim(this.layout, this.nav, Date.now(), false, noFitting(), (s) => new Mission(s, this.layout, from));
    if (retry) {
      this.missionSec += old.time;
      Object.assign(this.sim.player, { kills: old.player.kills, deaths: old.player.deaths });
    } else {
      this.missionSec = 0;
      this.record = new BattleRecord();
    }
    this.fx.clear();
    this.flare = 9;
    this.deployPlayer();
    this.missionUi.open(from);
  }
  pause(): void {
    if (this.phase === 'playing') this.setPhase('paused');
  }
  resume(): void {
    if (this.phase !== 'paused') return;
    this.setPhase('playing');
    if (this.sim.player.alive) this.input.lock();
  }
  toTitle(): void {
    this.coop.close();
    this.sim = this.muster();
    this.fx.clear();
    this.sound.sea(0, 0);
    this.setPhase('title');
  }

  private placePlayer(): void {
    const p = this.sim.player;
    this.input.state.yaw = p.yaw;
    this.input.state.pitch = 0;
    this.eyeY = p.y + 1.6;
    this.recover = 0;
  }

  private resize(): void {
    const { innerWidth: w, innerHeight: h } = window;
    this.renderer.setPixelRatio(this.governor.dpr);
    this.renderer.setSize(w, h, false);
    this.camera.aspect = this.vm.camera.aspect = w / h;
    this.view();
  }

  /** 타이틀에서는 글자가 가리지 않는 쪽으로 화면 중심을 옮긴다. */
  private view(): void {
    const { innerWidth: w, innerHeight: h } = window;
    if (this.phase === 'title') this.camera.setViewOffset(w, h, w > h ? -w * 0.13 : 0, w > h ? 0 : h * 0.17, w, h);
    else this.camera.clearViewOffset();
    this.vm.camera.fov = fitFov(56, w / h);
    this.vm.camera.updateProjectionMatrix();
    this.camera.updateProjectionMatrix();
  }

  /** 프레임 시간에 따라 해상도와 화질 단계를 맞춘다 */
  private adapt(dt: number): void {
    this.fps = lerp(this.fps, 1 / Math.max(dt, 1e-3), 0.06);
    const { level } = this.governor;
    if (!this.governor.step(dt)) return;
    if (this.governor.level !== level) {
      save(KEY, String(this.governor.level));
      this.tune();
    }
    this.resize();
  }
  /** 지금 화질 단계를 후처리와 전장에 알린다 */
  private tune(): void {
    this.post.setQuality(this.governor.tier);
    this.world.setQuality(this.governor.tier);
  }

  private readonly frame = (t: number): void => {
    requestAnimationFrame(this.frame);
    const raw = (t - this.last) / 1000;
    this.last = t;
    if (raw <= 0) return;
    this.adapt(raw);
    const paused = this.phase === 'paused';
    const step = Math.min(raw, 0.25);
    // 함께 깨는 동안에는 메뉴를 열어도 전장이 멎지 않는다
    const dt = paused ? (this.coop.link.company ? step : 0) : this.phase === 'playing' ? this.hitstop.step(step) : step;
    this.frameNo++;
    const sim = this.sim;
    this.renderer.info.reset();
    document.body.classList.toggle('dead', (this.phase === 'playing' || paused) && !sim.player.alive);
    if (dt) {
      this.aimAssist(dt);
      if (this.pilot && this.phase === 'playing') Object.assign(this.input.state, this.pilot(sim, dt));
      if (this.phase !== 'title') this.advance(dt);
    }
    if (this.phase === 'playing' || paused) this.playerCamera(dt);
    else this.overlook(dt);
    this.camera.updateMatrixWorld();
    const h = this.renderer.domElement.height;
    const focus = v2.set(0, 0, 0);
    if (this.phase === 'playing' || paused) focus.set(sim.player.x, sim.player.y, sim.player.z).addScaledVector(this.camera.getWorldDirection(v1).setY(0), 24);
    this.world.update(dt, sim, this.camera, focus, h);
    if (dt) this.ambient(dt);
    this.fx.landings(sim.grenades, sim.time);
    this.fx.update(dt, this.camera, h);
    this.troops.update(sim, dt, this.camera);
    sim.grenades.forEach((g, i) => this.nades.setMatrixAt(i, new THREE.Matrix4().makeTranslation(g.x, g.y, g.z)));
    this.nades.count = Math.min(16, sim.grenades.length);
    this.nades.visible = this.nades.count > 0;
    this.nades.instanceMatrix.needsUpdate = true;

    const r = this.renderer;
    const fresh = this.frameNo % this.governor.tier.shadowEvery === 1;
    r.shadowMap.needsUpdate = fresh;
    r.clear();
    r.render(this.world.scene, this.camera);
    if (this.phase === 'playing' || paused) {
      const s = this.input.state;
      this.vm.update(sim, dt, this.camera, this.input.look, s.sprint && s.mz > 0.3 && !s.fire && !s.ads);
      this.hands.update(sim.vault, this.camera);
      if (this.frameNo % 6 === 0) document.body.classList.toggle('vaultable', !paused && !!sim.vaultable);
      this.input.look.x = this.input.look.y = 0;
      r.clearDepth();
      r.render(this.vm.scene, this.vm.camera);
      this.hud.update(sim, dt, this.camera, { ...this.sight(), assist: !!this.aim });
      this.missionUi.update(sim, sim.mission!, dt, this.camera);
      this.coop.draw();
      const nade = sim.incoming();
      this.warnT = nade ? this.warnT - dt : 0;
      if (nade && dt && this.warnT <= 0) {
        this.warnT = 0.1 + nade.ttl * 0.16;
        this.sound.warn(nade.ttl);
      }
    }
    v1.copy(this.camera.position).addScaledVector(SUN, 1000).project(this.camera);
    this.post.render(r, this.world.time.value, v1.z < 1 ? sunUv.set(v1.x * 0.5 + 0.5, v1.y * 0.5 + 0.5) : null);
    // 그림자는 몇 프레임에 한 번 그리므로, 그린 프레임의 값(최대치)을 남긴다
    if (fresh) this.stats = { drawCalls: r.info.render.calls, triangles: r.info.render.triangles };
  };

  /** 규칙을 dt만큼 진행하고 일어난 일을 화면과 소리로 옮긴다 */
  private advance(dt: number): void {
    const { sim, coop } = this;
    coop.link.before(dt);
    sim.step(dt, this.phase === 'playing' ? this.input.state : idleInput());
    for (const e of sim.events) {
      this.record.add(e, sim);
      this.onEvent(e);
    }
    sim.events.length = 0;
    coop.link.after(dt);
    if (this.phase !== 'playing') return;
    const { player: p } = sim;
    const m = sim.mission!;
    this.sound.sea(clamp(1.1 - (p.x + 95) / 90, 0.12, 1), m.stage ? clamp(0.5 - m.t / 8, 0, 1) * (m.stage === 1 ? 1 : 0) : 1);
    if (!p.alive && sim.time - p.diedAt > RETRY) this.startMission(m.stage, true);
  }

  /** 조준 보조: 원뿔 안의 적 쪽으로 시점을 아주 조금 당긴다. 감속은 입력 쪽에서 적용된다. */
  private aimAssist(dt: number): void {
    const { sim } = this;
    const i = this.input.state;
    const on = this.phase === 'playing' && this.assistOn && sim.player.alive;
    this.aim = on ? findAssist(sim.eye(sim.player), i.yaw, i.pitch, sim.soldiers.filter((s) => s.alive && s.team === 'enemy'), sim.solids) : null;
    const pull = assistPull(this.aim, i.fire || i.ads, dt);
    i.yaw += pull.yaw;
    i.pitch = clamp(i.pitch + pull.pitch, -1.5, 1.5);
  }

  private setFov(deg: number): void {
    const fov = fitFov(deg, this.camera.aspect);
    if (Math.abs(this.camera.fov - fov) < 0.01) return;
    this.camera.fov = fov;
    this.camera.updateProjectionMatrix();
  }

  /** 첫 화면과 임무를 마친 뒤: 절벽 위에서 배가 들어오는 해변을 내려다본다 */
  private overlook(dt: number): void {
    this.orbit += dt * 0.03;
    this.camera.position.set(34, 21 + Math.sin(this.orbit) * 1.5, 34 - Math.sin(this.orbit * 0.7) * 6);
    this.camera.up.set(0, 1, 0);
    this.camera.lookAt(-78, 1, -12);
    this.setFov(56);
  }

  /** 뛰어넘기: 넘을 수 있는지, 넘는 중이면 어디까지 왔는지 */
  vaultState() {
    const { vault, vaultable: plan } = this.sim;
    const live = vault?.plan ?? plan;
    return { available: !!plan, active: !!vault, progress: vault?.progress ?? 0, retreating: !!vault?.back, kind: live?.kind ?? null, height: live ? live.edge.y - live.from.y : 0, to: live && { ...live.to } };
  }
  private playerCamera(dt: number): void {
    const p = this.sim.player;
    const i = this.input.state;
    const c = this.camera;
    const speed = Math.hypot(p.vx, p.vz);
    if (!p.alive) return this.ghostCamera(dt);

    // 연사가 끝나면 반동의 일부를 되돌린다
    this.sinceShot += dt;
    if (this.sinceShot > 0.1 && this.recover > 0) {
      const back = this.recover * damp(9 * p.loadout.def.recover, dt);
      this.recover -= back;
      i.pitch -= back;
    }
    this.punch *= Math.exp(-dt * 14);
    this.trauma = Math.max(0, this.trauma - dt * 1.5);
    this.tilt *= Math.exp(-dt * 6);

    const want = p.y + p.height - 0.2;
    this.eyeY = Math.abs(want - this.eyeY) > 2.2 ? want : lerp(this.eyeY, want, damp(p.grounded ? 15 : 40, dt));
    const strafe = i.mx * speed * 0.0026;
    const rock = this.sim.mission?.riding ? Math.sin(this.sim.time * 1.3) * 0.03 : 0;
    this.roll = lerp(this.roll, -strafe + rock + (p.slideT > 0 ? 0.055 : 0), damp(8, dt));

    const sh = this.trauma * this.trauma;
    const t = this.sim.time * 38;
    c.position.set(p.x + Math.sin(t * 0.91) * sh * 0.05, this.eyeY + Math.sin(t * 1.19 + 1) * sh * 0.06, p.z);
    c.rotation.set(
      i.pitch + this.punch + Math.sin(t * 1.1) * sh * 0.05,
      i.yaw + Math.sin(t * 0.83 + 2) * sh * 0.04,
      this.roll + this.tilt + Math.sin(t * 1.27 + 4) * sh * 0.06,
      'YXZ',
    );

    // 창틀을 짚을 때 내려다보며 한쪽 어깨를 기울인다
    const grip = this.sim.vault?.grip ?? 0;
    c.rotation.x -= grip * 0.3;
    c.rotation.z += grip * 0.07;

    const g = p.loadout.def;
    const k = smooth(0, 1, p.ads);
    const running = i.sprint && speed > 6 && p.ads < 0.1;
    const base = lerp(BASE_FOV + (running ? 6 : 0) + (p.slideT > 0 ? 4 : 0), g.adsFov, k);
    const target = fitFov(base, c.aspect);
    const fov = lerp(c.fov, target, p.ads > 0 ? 1 : damp(12, dt));
    if (Math.abs(fov - c.fov) > 0.01) {
      c.fov = fov;
      c.updateProjectionMatrix();
    }
    if (!dt) return;

    // 발소리, 질주 먼지
    if (p.grounded && p.slideT <= 0 && speed > 2) {
      this.stride += speed * dt;
      const run = speed > 6;
      if (this.stride > (run ? 2.7 : 2.1)) {
        this.stride = 0;
        const wet = p.y < SEA;
        this.sound.step(run, false);
        if (wet) for (let k = 0; k < 9; k++) this.fx.emit({ x: p.x, y: SEA, z: p.z, vx: (Math.random() - 0.5) * 3 + p.vx * 0.3, vy: 1.4 + Math.random() * 1.6, vz: (Math.random() - 0.5) * 3 + p.vz * 0.3, life: 0.5, size: 0.09, color: 0xdde6e6, alpha: 0.8, gravity: 9 });
        else if (run) this.fx.emit({ x: p.x, y: p.y + 0.08, z: p.z, vy: 0.4, life: 0.6, size: 0.3, grow: 1.5, color: 0xc7a87c, alpha: 0.22, drag: 2 });
      }
    }
    if (p.slideT > 0) {
      this.fx.emit({ x: p.x + p.vx * 0.05, y: p.y + 0.1, z: p.z + p.vz * 0.05, vx: p.vx * 0.3, vy: 0.7, vz: p.vz * 0.3, life: 0.6, size: 0.35, grow: 1.8, color: 0xcbad80, alpha: 0.3, drag: 3 });
    }
  }

  /** 유령 상태: 쓰러진 자리에서 떠올라 시신과 전장을 천천히 돌며 비춘다 */
  private ghostCamera(dt: number): void {
    const { sim, camera: c } = this;
    const p = sim.player;
    const i = this.input.state;
    const k = smooth(0, 0.9, sim.time - p.diedAt);
    this.ghostA += dt * 0.2;
    this.trauma = Math.max(0, this.trauma - dt * 1.5);
    const from = { x: p.x, y: p.y + 0.9, z: p.z };
    const d = v1.set(Math.sin(this.ghostA), 0.62, Math.cos(this.ghostA)).normalize();
    // 벽 속으로 들어가지 않게 당긴다
    const reach = Math.max(1.3, (rayWorld(from, d, 7, sim.solids)?.t ?? 7) - 0.35);
    c.position.set(p.x, this.eyeY, p.z).lerp(v2.set(from.x, from.y, from.z).addScaledVector(d, reach), k);
    c.up.set(0, 1, 0);
    c.lookAt(p.x, p.y + 0.5, p.z);
    q1.setFromEuler(eul.set(i.pitch, i.yaw, this.tilt * 2, 'YXZ'));
    c.quaternion.slerpQuaternions(q1, c.quaternion.clone(), k);
    c.rotateZ(Math.sin(sim.time * 41) * this.trauma * this.trauma * 0.05);
    const fov = lerp(c.fov, fitFov(BASE_FOV, c.aspect), damp(8, dt));
    if (Math.abs(fov - c.fov) < 0.01) return;
    c.fov = fov;
    c.updateProjectionMatrix();
  }

  /** 조준선이 닿는 거리와, 적을 겨눴다면 그 적까지의 거리(-1 = 없음) */
  private sight(): { foe: number; range: number } {
    const p = this.sim.player;
    if (!p.alive) return { foe: -1, range: 999 };
    const o = this.sim.eye(p);
    const d = dirFromAngles(p.yaw, p.pitch);
    let range = rayWorld(o, d, 220, this.sim.solids)?.t ?? 999;
    let foe = -1;
    for (const e of this.sim.soldiers) {
      if (!e.alive || e.team === 'ally') continue;
      const h = raySoldier(o, d, e, Math.min(120, range));
      if (h) range = foe = h.t;
    }
    return { foe, range };
  }

  /** 불씨와 연기 기둥 */
  private ambient(dt: number): void {
    const rnd = (a: number): number => (Math.random() * 2 - 1) * a;
    this.emitT += dt;
    if (this.emitT < 0.11) return;
    this.emitT = 0;
    if (this.phase !== 'title') this.battle(this.sim.mission!, rnd);
    for (const s of this.layout.smokes) {
      if (s.kind === 0 && Math.random() > 0.22) continue;
      if (s.kind === 1 && Math.random() > 0.6) continue;
      const far = s.kind === 0;
      this.fx.emit({ x: s.x + rnd(0.4 * s.s), y: s.y, z: s.z + rnd(0.4 * s.s), vx: far ? 1.9 : 0.55, vy: (far ? 3.4 : 1.5) + Math.random() * 0.6, vz: rnd(0.2), life: far ? 11 : 3.4, size: 0.75 * s.s, grow: far ? 2.4 : 1.7, color: Math.random() < 0.5 ? 0x3c3638 : 0x55494a, alpha: far ? 0.42 : 0.34 });
      if (!far) {
        this.fx.emit({ x: s.x + rnd(0.35), y: s.y - 0.5, z: s.z + rnd(0.35), vy: 1.6, life: 0.55, size: 0.7 * s.s, grow: -0.35, color: Math.random() < 0.5 ? 0xff7a22 : 0xffb544, alpha: 0.65, add: 1 });
        if (Math.random() < 0.3) this.fx.emit({ x: s.x + rnd(0.4), y: s.y, z: s.z + rnd(0.4), vx: rnd(0.9), vy: 2.4, vz: rnd(0.9), life: 1.7, size: 0.05, color: 0xffa040, add: 1, drag: 0.4 });
      }
    }
  }

  /** 임무의 연기와 포성: 연막, 부서진 벙커, 신호탄, 수평선의 함포 */
  private battle(m: Mission, rnd: (a: number) => number): void {
    const { fx, sim } = this;
    for (const s of m.smokes) {
      if (sim.time < s.from || sim.time > s.until - 3) continue;
      for (let i = 0; i < 2; i++) fx.emit({ x: s.x + rnd(s.r * 0.75), y: s.y - 1 + Math.random() * 2, z: s.z + rnd(s.r * 0.75), vx: rnd(0.4), vy: 0.35 + Math.random() * 0.4, vz: 0.3 + rnd(0.3), life: 4.4, size: 3, grow: 0.7, color: Math.random() < 0.5 ? 0xd6d8d6 : 0xc2c6c6, alpha: 0.5 });
    }
    if (m.wrecked) fx.emit({ x: 32.6, y: 11.2 + rnd(0.4), z: -22 + rnd(2.4), vx: -0.6, vy: 1.6 + Math.random(), vz: 0.4, life: 4, size: 1.4, grow: 1.8, color: 0x2c2826, alpha: 0.5 });
    if (m.fuse) fx.emit({ x: m.fuse.x - 0.9, y: m.fuse.y + 0.2, z: m.fuse.z, vx: rnd(1.4), vy: 1.6, vz: rnd(1.4), life: 0.35, size: 0.06, color: 0xffc65a, add: 1, gravity: 7 });
    // 신호탄: 치솟아 붉게 타다가 천천히 내려온다
    if ((this.flare += 0.11) < 9) {
      const t = this.flare;
      const y = 12.5 + 34 * (1 - Math.exp(-t * 1.5)) - Math.max(0, t - 2.5) * 1.6;
      fx.emit({ x: 62 - t * 0.8, y, z: t * 0.5, life: 0.16, size: 3.4, color: 0xff5a3a, add: 1 });
      fx.emit({ x: 62 - t * 0.8, y, z: t * 0.5, vx: rnd(0.5), vy: 0.4, vz: rnd(0.5), life: 3, size: 0.6, grow: 2, color: 0xc7a49a, alpha: 0.4 });
    }
    if ((this.navalT -= 0.11) > 0) return;
    this.navalT = 1.4 + Math.random() * 3.2;
    const z = rnd(260);
    fx.emit({ x: -300, y: 9, z, life: 0.2, size: 15, color: 0xffc58a, add: 1 });
    fx.emit({ x: -300, y: 10, z, vx: 2, vy: 1, life: 5, size: 9, grow: 0.8, color: 0x8b8f92, alpha: 0.4 });
    this.sound.boom(0.22);
  }

  private distPan(x: number, y: number, z: number): [number, number] {
    v1.set(x, y, z).sub(this.camera.position);
    const d = v1.length();
    right.setFromMatrixColumn(this.camera.matrixWorld, 0);
    return [d, d > 0.1 ? (v1.dot(right) / d) * 0.85 : 0];
  }

  private onEvent(e: GameEvent): void {
    const { sim, fx, sound, hud } = this;
    const me = sim.player;
    const live = !sim.demo;
    switch (e.t) {
      case 'shot':
        this.onShot(e.who, e, live);
        break;
      case 'hit':
        if (e.by === me && e.victim !== me) {
          hud.hit(e.head, e.lethal);
          sound.hit(e.head);
          this.hitstop.add(e.lethal);
          this.trauma = Math.max(this.trauma, closeShake(Math.hypot(e.victim.x - me.x, e.victim.z - me.z)));
        }
        if (e.victim === me && live) {
          const heavy = e.head || e.damage >= HEAVY_DAMAGE;
          hud.hurt(me, e.from, e.damage, e.head, sim.time);
          sound.hurt(heavy);
          // 맞은 쪽 반대로 고개가 꺾인다. 급소일수록 크게.
          const side = Math.sin((bearing(me.yaw, e.from.x - me.x, e.from.z - me.z) * Math.PI) / 180);
          this.punch += heavy ? 0.04 : 0.014;
          this.tilt += (side || 0.4) * (heavy ? 0.13 : 0.035);
          this.trauma = Math.min(1, this.trauma + (heavy ? 0.5 : 0.18));
        }
        break;
      case 'kill':
        if (e.victim !== me) fx.gear(e.victim.x, e.victim.y + 1.15, e.victim.z, e.victim.y, gearColors(e.victim.team, 'ww2'));
        if (!live) break;
        if (e.by === me && e.victim !== me) {
          sound.kill(e.head);
          sound.ping();
        }
        if (e.victim === me) {
          this.missionUi.fail(sim.mission!.stage);
          this.ghostA = me.yaw;
          this.input.clear();
        }
        break;
      case 'streak':
        hud.streak(e.count);
        if (e.count >= 2) sound.streak(e.count);
        break;
      case 'cover': {
        fx.cover(e.cover, e.at, e.broke);
        if (live) sound.cover(e.cover.def.kind, e.broke, ...this.distPan(e.at.x, e.at.y, e.at.z));
        break;
      }
      case 'shout':
        if (!live) break;
        hud.callout(e.who, '수류탄!', sim.time);
        sound.shout(...this.distPan(e.who.x, e.who.y + 1.6, e.who.z), e.who.team === 'enemy');
        break;
      case 'explosion': {
        // 드럼통은 중심이 허리 높이라 그만큼 내려서 바닥 여부를 본다
        const floor = e.big && !e.shell ? e.y - 0.45 : e.y;
        const [d, pan] = this.distPan(e.x, e.y, e.z);
        if (e.shell) {
          fx.shell(e.x, floor, e.z, sim.mission!.riding || floor < SEA + 0.05);
          this.trauma = Math.min(1, this.trauma + clamp(1 - d / 34, 0, 1));
          sound.explosion(d * 0.7, pan, false);
          this.shower(clamp(1 - d / 15, 0, 1));
          break;
        }
        fx.explosion(e.x, floor, e.z, floor < 0.4 || Math.abs(floor - 4) < 0.3, e.big);
        this.trauma = Math.min(1, this.trauma + clamp(1 - d / (e.big ? 48 : 38), 0, 1) * (e.big ? 1.15 : 1));
        if (live) {
          sound.explosion(d, pan, e.big);
          this.shower(clamp(1 - d / 18, 0, 1));
        }
        break;
      }
      case 'spawn':
        if (e.who !== me) break;
        this.placePlayer();
        if (this.phase === 'playing') this.input.lock();
        break;
      case 'land':
        this.vm.landed(e.speed);
        this.punch -= Math.min(0.03, e.speed * 0.003);
        sound.land();
        break;
      case 'end':
        this.finish();
        break;
      case 'reload':
        if (me.loadout.def.id === 'garand' && me.loadout.slot.mag === 0) sound.clip();
        sound.reload(me.loadout.def.id, me.loadout.def.reload);
        break;
      case 'switch':
        sound.swap();
        break;
      case 'throw':
        sound.throwIt();
        this.vm.threw();
        break;
      case 'vault':
        return sound.slide();
      case 'dry':
      case 'jump':
      case 'slide':
      case 'bounce':
        sound[e.t]();
        break;
      case 'melee':
        sound.melee(e.hit);
        this.vm.struck();
        this.punch -= 0.012;
        if (e.hit) this.trauma = Math.max(this.trauma, 0.4);
        break;
      case 'say':
      case 'goal':
      case 'stage':
        this.missionUi.event(e);
        if (e.t === 'goal') sound.order();
        break;
      case 'whistle':
        sound.whistle(e.eta, ...this.distPan(e.at.x, e.at.y, e.at.z));
        break;
      case 'cannon': {
        fx.muzzle(v1.set(32.8, 11.15, -22), 5, 0);
        const [d] = this.distPan(33, 11, -22);
        sound.boom(clamp(1 - d / 220, 0.25, 0.9));
        break;
      }
      case 'ramp':
        sound.ramp();
        this.trauma = Math.max(this.trauma, 0.55);
        break;
      case 'charge':
        sound.swap();
        break;
      case 'smoke':
        sound.slide();
        break;
      case 'crew':
        sound.captured();
        break;
      case 'flare':
        this.flare = 0;
        sound.flare();
        break;
      case 'point':
      case 'winstreak':
      case 'order':
      case 'drone':
      case 'wire':
      case 'reloaded':
      case 'lob':
        break;
    }
  }

  /** 가까운 폭발: 렌즈 번짐 + 눈앞에 쏟아지는 흙먼지 */
  private shower(k: number): void {
    if (k <= 0) return;
    this.hud.blast(k);
    const c = this.camera.position;
    const rnd = (a: number): number => (Math.random() * 2 - 1) * a;
    for (let i = 0; i < k * 26; i++) {
      this.fx.emit({ x: c.x + rnd(3.4), y: c.y + 0.6 + Math.random() * 1.8, z: c.z + rnd(3.4), vx: rnd(1.2), vy: rnd(0.6), vz: rnd(1.2), life: 0.7 + Math.random() * 0.8, size: 0.035 + Math.random() * 0.03, color: 0x9a7b55, alpha: 0.9, gravity: 5 });
    }
  }

  private onShot(who: Soldier, e: Extract<GameEvent, { t: 'shot' }>, live: boolean): void {
    const { fx, sound } = this;
    const mine = !who.brain;
    if (mine) {
      this.burst = this.sinceShot < BURST_GAP ? this.burst + 1 : 0;
      const quiet = who.loadout.slot.fitted === 'suppressor';
      const kick = recoilKick(who.loadout.def, who.ads, Math.random, this.burst);
      this.input.state.pitch = clamp(this.input.state.pitch + kick.pitch, -1.5, 1.5);
      this.input.state.yaw += kick.yaw;
      this.recover += kick.pitch * 0.62;
      this.punch += kick.pitch * 0.45;
      this.sinceShot = 0;
      this.vm.fired(e.weapon);
      sound.gun(e.weapon, 0, 0, quiet);
      sound.casing(e.weapon);
      this.vm.muzzleWorld(this.camera, who.ads, e.weapon, v1);
      right.setFromMatrixColumn(this.camera.matrixWorld, 0);
      // 배출구: 화면 오른쪽 아래, 조준 중에는 눈 바로 옆
      this.camera.getWorldDirection(v2).multiplyScalar(0.42).add(this.camera.position).addScaledVector(right, lerp(0.17, 0.05, who.ads));
      v2.y -= lerp(0.13, 0.07, who.ads);
      fx.casing(e.weapon, v2, right, who, who.y);
    } else {
      this.troops.muzzle(who, v1);
      if (live) sound.gun(e.weapon, Math.max(1, v1.distanceTo(this.camera.position)), this.distPan(v1.x, v1.y, v1.z)[1]);
    }
    const from = v1.clone();
    const near = from.distanceTo(this.camera.position) < 26;
    if (mine) fx.muzzle(from, 0, who.loadout.slot.fitted === 'suppressor' ? 5 : e.weapon === 'smg' ? 22 : 34);
    else fx.muzzle(from, e.weapon === 'shotgun' ? 1.5 : e.weapon === 'smg' ? 0.8 : 1.05, near ? 20 : 0);
    const col = who.team === 'ally' ? 0xffd884 : 0xff8a58;
    if (!mine && who.team === 'enemy') this.whiz(from, e.impacts[0]!);
    // 기관총은 세 발에 하나만 예광탄이다
    const plain = e.weapon === 'mg42' && who.loadout.slot.mag % 3 > 0;
    e.impacts.forEach((q, i) => {
      if (i % 2 === 0 && !plain) fx.tracerLine(from, q, col);
      fx.impact(q.x, q.y, q.z, q.nx, q.ny, q.nz, q.kind);
    });
  }

  /** 총알이 곁을 스치면 귓가에 파열음이 나고 화면이 움찔한다 */
  private whiz(from: THREE.Vector3, to: { x: number; y: number; z: number }): void {
    const c = this.camera.position;
    const d = v2.set(to.x, to.y, to.z).sub(from);
    const len = d.length() || 1;
    const k = clamp(right.copy(c).sub(from).dot(d) / (len * len), 0, 1);
    const near = right.copy(from).addScaledVector(d, k);
    if (len < 8 || k < 0.1 || near.distanceTo(c) > 2.4) return;
    this.sound.crack(this.distPan(near.x, near.y, near.z)[1]);
    this.trauma = Math.max(this.trauma, 0.3);
  }

  private finish(win = true): void {
    // 함께 깨는 판의 승패는 방이 정한다
    if (!this.coop.settle(win)) return;
    this.setPhase('ended');
    const r = (this.report = missionReport(this.sim, this.record, this.missionSec + this.sim.time));
    $('end-title').textContent = r.title;
    $('end-ending').textContent = r.headline;
    $('end-epilogue').textContent = r.epilogue;
    $('end-stats').innerHTML = r.stats.map(([k, n]) => `<div><dt>${k}</dt><dd>${n}</dd></div>`).join('');
    $('again').textContent = this.coop.joined && win ? '방으로' : '다시 시작';
    if (!win) {
      $('end-title').textContent = '작전 실패';
      $('end-ending').textContent = '분대가 모두 쓰러졌습니다';
      $('end-epilogue').textContent = STAGES[this.sim.mission!.stage]!.tip;
      return;
    }
    this.sound.win();
  }

  /** 자동 검증용 상태 */
  getState() {
    const { sim } = this;
    const p = sim.player;
    const m = sim.mission!;
    return {
      phase: this.phase, fps: Math.round(this.fps),
      player: {
        x: p.x, y: p.y, z: p.z, yaw: p.yaw, pitch: p.pitch, hp: Math.ceil(p.hp), dead: !p.alive, crouch: p.crouch, ads: p.ads > 0.5,
        weapon: p.loadout.def.id, ammo: p.loadout.slot.mag, reserve: p.loadout.slot.reserve, grenades: sim.grenadeCount, kills: p.kills, deaths: p.deaths,
      },
      mission: {
        stage: m.stage, id: m.id, time: m.t, goal: m.goal, marks: m.marks.map((q) => ({ ...q })),
        prompt: m.prompt && { ...m.prompt }, timer: m.timer, soldiers: sim.soldiers.length, foes: sim.soldiers.filter((s) => s.alive && s.team === 'enemy').length,
      },
      aimAssist: { enabled: this.assistOn, targetAngle: this.aim ? this.aim.angle : null },
      render: { ...this.stats, quality: this.governor.level, dpr: this.governor.dpr },
      ending: this.phase === 'ended' ? this.report : null,
      vault: this.vaultState(),
      mp: this.coop.state(),
      fullscreen: fullscreen.state(),
    };
  }

  /** 자동 검증용 조작. 임무 중에만 동작한다. */
  readonly debug = {
    /** 시선 기준 angleDeg(0 앞, 90 오른쪽) 10m 밖의 적에게 dmg만큼 맞는다 */
    hitPlayer: (angleDeg: number, dmg: number): boolean => {
      const { sim } = this;
      const p = sim.player;
      if (this.phase !== 'playing' || !p.alive) return false;
      const d = dirFromAngles(p.yaw - (angleDeg * Math.PI) / 180, 0);
      p.spawnAt = -9; // 시작 직후 무적 시간을 건너뛴다
      this.coop.link.aloud(() => sim.damage(p, dmg / BOT_VS_PLAYER, sim.soldiers.find((s) => s.team === 'enemy')!, false, 'kar98k', { x: p.x + d.x * 10, y: p.y + 1.2, z: p.z + d.z * 10 }));
      return true;
    },
    killPlayer: (): boolean => this.debug.hitPlayer(0, 999),
    heal: (): boolean => this.phase === 'playing' && this.sim.player.alive && !!(this.sim.player.hp = 100),
    /** 방 없이 그 단계를 바로 연다 (본편과 같은 이름). 제1전역은 본편에 있다. */
    coopSoloStart: (arc: string, act: number): boolean => arc === 'normandy' && this.coop.start(act),
    vaultState: () => this.vaultState(),
    /** 정면의 창문이나 담장을 넘는다 (Space와 같다). 넘을 것이 없으면 false. */
    vault: (): boolean => this.phase === 'playing' && !!this.sim.vaultable && (this.input.state.jump = true),
    /** 가장 가까운 적(보이는 적 우선)의 가슴을 겨눈다 */
    aimAtNearestEnemy: (): boolean => {
      const { sim } = this;
      const e = this.nearestEnemy();
      if (!e) return false;
      const o = sim.eye(sim.player);
      this.input.state.yaw = yawTo(e.x - o.x, e.z - o.z);
      this.input.state.pitch = Math.atan2(e.y + e.height * 0.72 - o.y, Math.hypot(e.x - o.x, e.z - o.z));
      return true;
    },
    /** yaw(라디안, 0 = 북쪽 -z)를 주면 시선도 함께 돌린다 */
    teleport: (x: number, y: number, z: number, yaw?: number): boolean => {
      const p = this.sim.player;
      if (this.phase !== 'playing' || !p.alive) return false;
      Object.assign(p, makeBody(x, y, z));
      this.eyeY = y + 1.6;
      if (yaw !== undefined) Object.assign(this.input.state, { yaw, pitch: 0 });
      return true;
    },
    /** 임무를 그 단계(0~5)부터 시작한다 */
    startMission: (from = 0): void => this.startMission(clamp(Math.floor(from), 0, 5)),
    /** 입력을 대신 정하는 함수를 단다. null이면 뗀다. */
    autopilot: (f: ((sim: Sim, dt: number) => PlayerInput) | null): void => {
      this.pilot = f;
    },
    killNearestEnemy: (): boolean => {
      const e = this.nearestEnemy();
      if (e) this.sim.damage(e, 9999, this.sim.player, false, this.sim.player.loadout.def.id);
      return !!e;
    },
    /** 화면을 그리지 않고 sec초를 진행한다. 느린 소프트웨어 렌더러에서 임무를 끝까지 돌려 볼 때 쓴다. */
    skip: (sec: number): void => {
      for (let i = 0; i < sec * 30 && this.phase === 'playing'; i++) {
        if (this.pilot) Object.assign(this.input.state, this.pilot(this.sim, 1 / 30));
        this.advance(1 / 30);
        this.missionUi.tick(1 / 30);
      }
    },
    freezeBots: (on: boolean): void => {
      this.sim.frozen = on;
    },
  };

  private nearestEnemy(): Soldier | undefined {
    const { sim } = this;
    const p = sim.player;
    if (this.phase !== 'playing' || !p.alive) return undefined;
    const o = sim.eye(p);
    const cost = (e: Soldier): number => Math.hypot(e.x - p.x, e.z - p.z) + (blocked(o, { x: e.x, y: e.y + 1.3, z: e.z }, sim.solids) ? 500 : 0);
    return sim.soldiers.filter((s) => s.alive && s.team === 'enemy').sort((a, b) => cost(a) - cost(b))[0];
  }
}
