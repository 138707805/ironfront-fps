import * as THREE from 'three';
import type { BreachMethod } from './core/breach';
import { readTips, TipClock, TIPS_KEY } from './core/guide';
import { GuideUi } from './ui/guide';
import { APP_VERSION } from './version';
import { BackGuard, type BackKind } from './back';
import { Briefing } from './core/briefing';
import { Ambient } from './core/ambient';
import { ACTS, actOf, clearAct, freshProgress, hearScene, JOURNAL, nextScene, objectives, readProgress, SCENES, unlockAll, type Progress } from './core/campaign';
import { Dialogue } from './core/dialogue';
import { STAGES } from './core/frontline';
import { JAMMERS } from './core/jammer';
import { Beachhead } from './core/beachhead';
import { AT, HATCH, Landfall } from './core/landfall';
import { buildField } from './core/fieldmap';
import { NO_ASSAULT } from './core/landingassault';
import { buildLanding, CLIFF, SHORE } from './core/landmap';
import { buildLayout, type Layout } from './core/layout';
import { MODES, readMode, type Mode } from './core/mode';
import type { MultiviewPhase } from './core/multiview';
import type { PlaneKind } from './core/aa';
import type { AaKind } from './core/aaplayer';
import type { ThreatKind } from './core/aircity';
import { clamp, damp, dirFromAngles, fitFov, lerp, mulberry32, smooth, yawTo, type Team, type Vec3 } from './core/math';
import { assistGain, assistPull, autoFire, findAssist, type AssistAim } from './core/assist';
import type { Owner, PointId } from './core/conquest';
import { BattleRecord, makeReport, type Report } from './core/ending';
import { GRENADE } from './core/explosion';
import { gapTo } from './core/covers';
import { readFitting, type Attachment, type Fittable } from './core/attachments';
import { DRONE_FULL } from './core/drone';
import { ENVIRONMENTS, readEnv, type Air, type Environment, type EnvId, type Rgb } from './core/environment';
import { gradingState, LOOKS, type Look } from './core/grading';
import { HDRI, iblOf } from './core/hdri';
import { ARC_TIME, bearing, closeShake, HEAVY_DAMAGE, Hitstop, streakLabel, winLabel } from './core/feedback';
import type { Nav } from './core/nav';
import { raySoldier } from './core/hit';
import { makeBody, type Body } from './core/physics';
import { Radio } from './core/radio';
import { BOT_VS_PLAYER, idleInput, makeNav, Sim, type GameEvent, type Mission, type Soldier, type SpawnId } from './core/sim';
import { blocked, rayWorld } from './core/solids';
import { makeScoreboard } from './core/scoreboard';
import { squadOf, type OrderType } from './core/squad';
import { recoilKick } from './core/weapons';
import { Sound } from './audio';
import { Input } from './input';
import { FULL_KEY, KeyLock } from './keylock';
import { BRIEFING, DAWN, FIELD_PLACES, PLACES, RADIO, TAGLINE, type ActNo, type CodexTab, type Place, type RadioKind, type Stage12No } from './story';
import { CampaignUi, JOURNAL_TABS, type JournalTab } from './ui/campaign';
import type { CampaignTab } from './ui/campaign12';
import { Hud } from './ui/hud';
import { Panels } from './ui/panels';
import { hudLayout, hudReport, RotateTip, Solids } from './ui/hudsafe';
import { tap } from './ui/tap';
import { StoryUi } from './ui/story';
import { TitleUi } from './ui/title';
import { Beach } from './beach';
import { LandfallFront } from './landfallfront';
import { RopeFront } from './ropefront';
import { Airlift } from './airlift';
import type { CabinLight } from './view/assaultcar';
import { fault, GlGuard, openRenderer } from './glguard';
import { LandingFront } from './landingfront';
import { LastLight } from './campaign12';
import { isSky, STAGES10 } from './core/campaign10';
import { buildBunker, type DoorDir } from './core/cqb';
import { CARRIER_OP, PHASES, type ModernPhase, type Threat } from './core/modern';
import { isOp } from './core/special';
import { Perf } from './core/perf';
import type { Reaction } from './core/trench';
import { isTactic } from './core/trenchops';
import { buildCrossroads, type ArmorZone } from './core/antitank';
import type { SlatPart, SlatState } from './core/atslat';
import { buildDepot } from './core/depotmap';
import { buildCamp, buildLaunch } from './core/opsmap';
import { buildMountain } from './core/mountmap';
import { buildTrench } from './core/trenchmap';
import { STAGES12 } from './core/campaign12';
import { Tide } from './multiview';
import { graphics, type GraphicsPatch } from './render/graphics';
import { gradeBy } from './render/postfx';
import { installFog, makeSky, setAir, SUN } from './view/atmosphere';
import { HdriSky } from './view/hdri';
import { Post } from './view/post';
import { Fx, type Emit } from './view/fx';
import { SmokeView } from './view/smoke';
import { cloudDensity, cloudRadius, SMOKE } from './core/smoke';
import { inView, markersOf, scan, toScreen, type Dot, type Marker, type Pip } from './core/threat';
import { cycleThrowable, isThrowable, THROWABLES, WHEEL_SEC, type ThrowableId } from './core/throwables';
import { r2 } from './missions/base';
import type { CqbFront } from './missions/cqb';
import { CampaignField } from './campaignfield';
import { fullscreen } from './fullscreen';
import type { ArcId } from './mp/camp';
import { MpSession } from './mp/session';
import { JammerView, LAMP_Y } from './view/jammers';
import { gearColors, SoldierView } from './view/soldiers';
import { Tactics } from './view/tactics';
import { VaultHands } from './view/vaulthands';
import { arm, ViewModel } from './view/viewmodel';
import { World } from './view/world';

export type Phase = 'title' | 'briefing' | 'playing' | 'paused' | 'ended';
const BASE_FOV = 75;
/** 접안 시네마틱을 여는 때(초): 해치를 여는 섬광이 걷혀 바다와 해변이 다 보이는 첫 순간 */
const OPENING = HATCH.up + 0.9;
/** 닫힌 차 안에서도 휴대전화 화면으로 읽히게 더하는 빛: 실내등의 배율과, 해치 틈·램프 틈의 낮빛 */
const CABIN = { red: 2.2, hatch: 1.2, door: 0.7 } as const;
/** 바닥이 단단해 미끄러지면 불티가 튀는 맵 */
const HARD: readonly Mode[] = ['city', 'bunker', 'crossroads', 'depot'];
const MAX_DPR = 1.5;
/** 해상도를 되돌려 올리는 횟수 제한: 올림↔내림이 반복되며 출렁이는 것을 막는다 */
const MAX_RAISES = 3;
/** 많이 밀릴 때 내려갈 수 있는 가장 낮은 해상도 배율 */
const DEEP_DPR = 0.6;
/** 이 간격(초) 안에 이어 쏘면 같은 연사로 보고 반동 패턴을 이어 간다 */
const BURST_GAP = 0.35;
/** 장비 설정을 만지는 동안 부활을 붙잡아 두는 남은 시간(초) */
const HOLD_RESPAWN = 0.6;
/** 대화 장면이 도는 동안에는 이보다 덜 급한 상황 무전을 미룬다 */
const URGENT_LEVEL = 2;

const KEY = { fitting: 'ironfront.fitting', env: 'ironfront.env', mode: 'ironfront.mode', campaign: 'ironfront.campaign', multiview: 'ironfront.multiview', campaign6: 'ironfront.campaign6', campaign10: 'ironfront.campaign10', campaign12: 'ironfront.campaign12', autoFire: 'ironfront.autofire', tip: 'ironfront.rotatetip' } as const;
const PLACES_OF: Record<Mode, readonly Place[]> = { city: PLACES, landing: DAWN.places, field: FIELD_PLACES, bunker: FIELD_PLACES, crossroads: FIELD_PLACES, depot: FIELD_PLACES, trench: FIELD_PLACES, camp: FIELD_PLACES, launch: FIELD_PLACES, mountain: FIELD_PLACES };
/** 열 막, 여섯 막이던 때의 번호를 지금의 번호로 */
const from10 = (n: number): number => STAGES12.find((s) => s.old === n)?.id ?? -1;
const from6 = (n: number): number => from10(STAGES10.find((s) => s.old === n)?.id ?? -1);
const MAPS: Record<Mode, () => Layout> = { city: buildLayout, landing: buildLanding, field: buildField, bunker: buildBunker, crossroads: buildCrossroads, depot: buildDepot, trench: buildTrench, camp: buildCamp, launch: buildLaunch, mountain: buildMountain };
const buildMap = (mode: Mode): Layout => MAPS[mode]();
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
/** 모드마다 한 번만 만들어 두는 맵 */
interface Field {
  layout: Layout;
  nav: Nav;
  world: World;
}
const v1 = new THREE.Vector3();
const v2 = new THREE.Vector3();
const sunUv = new THREE.Vector2();
const right = new THREE.Vector3();
const q1 = new THREE.Quaternion();
const m1 = new THREE.Matrix4();
const tint = new THREE.Color();
const SMOKE_CAN = 0xdfe6ea;
const eul = new THREE.Euler();

export class Game {
  phase: Phase = 'title';
  sim: Sim;
  fps = 60;
  private readonly cityBrief = $('brief').textContent!;
  readonly renderer: THREE.WebGLRenderer;
  readonly camera = new THREE.PerspectiveCamera(BASE_FOV, 1, 0.08, 700);
  private mode: Mode = readMode(load(KEY.mode));
  /** 타이틀에서 고른 자유 모드. 캠페인은 mode만 잠시 바꾸고 이것과 저장값은 건드리지 않는다. */
  private free = this.mode;
  private readonly fields = new Map<Mode, Field>();
  readonly mobile = matchMedia('(pointer: coarse)').matches;
  readonly landing = new Landfall();
  private readonly shore = new Ambient();
  private readonly rng = mulberry32(Date.now());
  readonly fx = new Fx();
  readonly troops = new SoldierView();
  readonly vm = new ViewModel();
  private readonly hands = new VaultHands(this.vm.camera, arm(false, 0.18, -0.3), arm(true, 0.18, 0.3));
  readonly hud: Hud;
  readonly input: Input;
  readonly sound = new Sound();
  readonly story = new StoryUi();
  progress: Progress = readProgress(load(KEY.campaign));
  readonly campaign: CampaignUi;
  readonly tide: Tide;
  readonly beach = new Beach(this);
  readonly mp: MpSession;
  readonly title: TitleUi;
  /** 옛 접안 대본(90초). 검증용 상태와 훅만 남기고, 미션 흐름에서는 시작하지 않는다. */
  readonly boat = new LandingFront(this);
  readonly landfall = new LandfallFront(this);
  /** 옛 1인칭 헬기 레펠. 검증용 상태와 훅만 남기고, 플레이어의 상륙에서는 시작하지 않는다. */
  readonly ropefront = new RopeFront(this);
  /** 배경의 레펠: 아군 헬기 편대가 해변에 병력을 내린다 */
  readonly airlift = new Airlift(this);
  readonly six: LastLight;
  private readonly relays = new JammerView();
  talk = new Dialogue();
  /** 이번 막에서 새로 열린 일지 */
  private opened: string[] = [];
  /** 디브리프를 덮기 전까지 */
  private debriefing = false;
  private dinT = 0;
  private readonly panels: Panels;
  /** 뒤로가기 가드: 앱이 곧바로 닫히지 않게 history 자리를 지키고, 일시정지·종료 확인을 띄운다 */
  private readonly back: BackGuard;
  private backConfirm = false;
  /** 해안 상륙작전의 진입 방식: 수륙양용차('craft') 또는 수송헬기 레펠('heli') */
  private insertion: 'craft' | 'heli' = 'craft';
  private readonly guide = new GuideUi(new TipClock(readTips(load(TIPS_KEY)), (raw) => save(TIPS_KEY, raw)));
  private readonly tip = new RotateTip(load(KEY.tip) === 'off', () => save(KEY.tip, 'off'));
  private readonly tactics: Tactics;
  /** 전체화면과 자판 잠금 (Ctrl+W 방어) */
  private readonly keylock = new KeyLock(load(FULL_KEY) !== 'off');
  /** 고른 부착물. Sim과 함께 보므로 바꾸면 다음 스폰부터 달린다. */
  private readonly fitting = readFitting(load(KEY.fitting));
  envId: EnvId = readEnv(load(KEY.env));
  /** 막이 정해 둔 하늘. 고른 환경은 그대로 기억해 두고 막이 끝나면 되돌린다. */
  private forced: Environment | null = null;
  private readonly hitstop = new Hitstop();
  /** 이어 쏜 탄 수 */
  private burst = 0;
  private boardT = 0;
  private briefing = new Briefing();
  radio = new Radio();
  record = new BattleRecord();
  private report: Report | null = null;
  /** 브리핑이 끝나면 되돌아갈 타이틀 배경 전투 */
  private backdrop: Sim | null = null;
  readonly still = matchMedia('(prefers-reduced-motion: reduce)');
  private readonly nades: THREE.InstancedMesh;
  private readonly smoke = new SmokeView();

  private last = 0;
  private frameNo = 0;
  private orbit = 0;
  private eyeY = 1.6;
  private roll = 0;
  trauma = 0;
  /** 걸음의 박자와 그 크기 */
  private gait = 0;
  private bob = 0;
  private punch = 0;
  private recover = 0;
  private sinceShot = 9;
  private stride = 0;
  /** 앞 프레임에 미끄러지고 있었다 */
  private sliding = false;
  private emitT = 0;
  private capTick = 0;
  private dpr = 1;
  private slow = 0;
  private fast = 0;
  private raises = 0;
  /** 조준 보조 설정. null이면 터치 기기에서만 켠다. */
  private assist: boolean | null = null;
  private aim: AssistAim | null = null;
  /** 터치의 자동 발사. 끈 것만 기억한다. */
  private autoFire = load(KEY.autoFire) !== 'off';
  /** 조준선에 적이 걸려 저절로 쏘는 중 */
  private shooting = false;
  /** 피격으로 화면이 기우는 양 */
  private tilt = 0;
  private ghostA = 0;
  private warnT = 0;
  /** 투척무기 선택 휠이 닫히기까지. 0이면 닫혀 있다. */
  private wheelT = 0;
  /** 그림자 패스까지 포함한 프레임의 렌더 통계 */
  private stats = { drawCalls: 0, triangles: 0 };
  private readonly perfLog = new Perf();
  private readonly gl: GlGuard;
  readonly post: Post;
  /** 막이 정하는 화면 톤. null이면 하늘의 것. */
  look: Look | null = null;
  /** 총과 전장에 비치는 하늘. 프리셋이 바뀔 때만 다시 굽는다. */
  private readonly pmrem: THREE.PMREMGenerator;
  private readonly skyOnly = new THREE.Scene();
  private readonly hdri: HdriSky;
  private baked: THREE.WebGLRenderTarget | null = null;

  constructor(canvas: HTMLCanvasElement) {
    installFog();
    this.renderer = openRenderer(canvas);
    const r = this.renderer;
    r.outputColorSpace = THREE.SRGBColorSpace;
    r.toneMapping = THREE.ACESFilmicToneMapping;
    r.shadowMap.enabled = true;
    r.shadowMap.type = THREE.PCFShadowMap;
    r.shadowMap.autoUpdate = false;
    r.autoClear = false;
    // 그림자·월드·1인칭 무기 세 패스를 한 프레임으로 합산한다
    r.info.autoReset = false;

    this.gl = new GlGuard(r, { lost: () => this.pause(), restored: () => this.light() });
    this.post = new Post(!this.mobile);
    this.pmrem = new THREE.PMREMGenerator(r);
    this.hdri = new HdriSky(this.pmrem, () => this.light());
    this.sim = this.demo();
    this.nades = new THREE.InstancedMesh(new THREE.IcosahedronGeometry(0.1, 1), new THREE.MeshLambertMaterial(), 16);
    this.nades.setColorAt(0, tint.setHex(0x55703a));
    this.nades.frustumCulled = false;
    this.nades.castShadow = true;
    this.tactics = new Tactics(this.world.time);
    this.skyOnly.add(makeSky(this.world.time));
    this.hud = new Hud(this.layout, (id) => this.chooseSpawn(id), () => {
      this.sound.ui();
      this.input.lock();
    });

    this.panels = new Panels({
      order: (o) => this.command(o.type, o.point),
      attach: (id, a) => {
        this.sound.ui();
        this.attach(id, a);
      },
      environment: (id) => {
        this.sound.ui();
        this.setEnvironment(id);
      },
      weapon: (slot) => {
        this.input.state.weapon = slot;
        this.showArms(false);
      },
      throwable: (id) => {
        this.pickThrowable(id);
        this.showArms(false);
      },
      drone: () => {
        if (this.callDrone()) this.showOrders(false);
      },
    });
    this.campaign = new CampaignUi(() => this.progress, {
      tap: () => {
        this.sound.start();
        this.sound.ui();
      },
      select: () => this.openSelect(),
      start: (act, opening) => this.startAct(act, opening),
      launch: (stage, opening) => void this.six.start(stage, opening),
      leave: (next) => this.leaveDebrief(next),
      reset: () => {
        this.resetCampaign();
        this.six.reset();
      },
      support: () => this.support(),
    });
    this.tide = new Tide(this, load(KEY.multiview), (s) => save(KEY.multiview, s));
    this.six = new LastLight(this, load(KEY.campaign12), load(KEY.campaign10), load(KEY.campaign6), (s) => save(KEY.campaign12, s));
    $('modes').innerHTML = MODES.map((m) => `<button type="button" class="mode" data-mode="${m.id}" data-testid="mode-${m.id}" aria-pressed="false"><b>${m.name}</b>${m.badge ? `<em>${m.badge}</em>` : ''}<small>${m.about}</small></button>`).join('');
    this.enter();

    this.input = new Input(canvas, {
      playing: () => this.phase === 'playing' && !this.panels.equipping && !this.cinema && !this.cut,
      fighting: () => this.phase === 'playing',
      // 동료가 시작한 판은 손으로 누른 때가 아니다: 거절될 것을 묻지 않는다
      grab: () => void (this.phase === 'playing' && navigator.userActivation?.isActive !== false && this.keylock.hold()),
      seated: () => this.manned || this.six.airdrop.mounted || this.six.ops.trench.piloting,
      zoom: () => Math.tan((this.camera.fov * Math.PI) / 360) / Math.tan((fitFov(BASE_FOV, this.camera.aspect) * Math.PI) / 360),
      pause: () => this.pause(),
      mute: () => this.toggleMute(),
      weapon: () => this.sim.player.loadout.cur,
      dead: () => !this.sim.player.alive && !this.manned,
      spawn: (id) => this.chooseSpawn(id),
      assist: () => assistGain(this.aim),
      ordering: () => this.panels.ordering,
      panel: (open) => this.showOrders(open),
      order: (o) => this.command(o.type, o.point),
      drone: () => this.callDrone(),
      support: () => this.support(),
      scoreboard: (open) => this.showBoard(open),
      throwing: () => this.wheelT > 0,
      throwMode: (open) => this.showWheel(open),
      throwCycle: (dir) => this.pickThrowable(cycleThrowable(this.sim.throwable, dir)),
      arms: (open = !this.panels.arming) => this.showArms(open),
      landingKey: (code, repeat) => this.phase === 'playing' && this.boat.key(code, repeat),
    });
    this.dpr = Math.min(devicePixelRatio, MAX_DPR);
    this.resize();
    addEventListener('resize', () => this.resize());
    // 잠금은 늦게 허락되기도 한다. 그새 카드가 떴다면 커서를 돌려준다.
    document.addEventListener('pointerlockchange', () => {
      if (this.phase !== 'playing' && document.pointerLockElement === canvas) document.exitPointerLock();
    });
    this.mp = new MpSession({
      sound: this.sound,
      mobile: this.mobile,
      guard: () => this.campaign.guard(),
      show: (on) => {
        if (on && this.phase !== 'title') this.toTitle();
        this.sound.quiet();
        // 마당이 바꿔 둔 하늘을 되돌린다
        if (!on) this.light();
      },
      field: new CampaignField(this),
      title: () => this.toTitle(),
    });
    this.back = new BackGuard({
      kind: () => this.backKind(),
      onPause: () => this.pause(),
      onConfirm: () => this.openBackConfirm(),
      onCloseConfirm: () => this.closeBackConfirm(),
      onLeaveBriefing: () => void this.endBriefing(),
      onMpPause: () => this.clickIn('mp-pause-open'),
      onMpQuit: () => this.clickIn('mp-pause-quit'),
      onToast: (msg) => this.showBackToast(msg),
    });
    this.title = new TitleUi({
      tap: () => {
        this.sound.start();
        this.sound.ui();
      },
      guard: () => this.campaign.guard(),
      lobby: () => this.mp.open(),
      coop: () => this.mp.offer(),
    });
    this.bindButtons();
    this.back.install();
    requestAnimationFrame((t) => {
      this.last = t;
      this.frame(t);
      canvas.classList.add('ready');
    });
  }

  /** 분대 없이 혼자 싸우는 막 */
  private get alone(): boolean {
    const { cqb, antitank, ops, modern, navy, air } = this.six;
    return cqb.on || antitank.on || ops.on || modern.on || navy.on || air.on;
  }
  /** 지금 문을 여닫는 건물: 제9막의 벙커 또는 대테러 작전의 사무동 */
  private get bunker(): CqbFront {
    const { cqb, ops } = this.six;
    return ops.ct.on ? ops.ct : cqb;
  }
  /** 접안 시네마틱이나 헬기 레펠 강하가 도는 동안: 매치는 멈춰 있고 카메라는 연출이 쥔다 */
  private get cinema(): boolean {
    return this.landing.active || this.ropefront.active;
  }
  private get cabinLight(): CabinLight | null {
    const { light } = this.landfall;
    return light && { ...light, red: light.red * CABIN.red, hatch: Math.max(light.hatch, CABIN.hatch), door: Math.max(light.door, CABIN.door) };
  }
  /** 두 발로 서서 싸우는 중 */
  private get onFoot(): boolean {
    return this.phase === 'playing' && !this.cinema && !this.manned && !this.piloting && this.sim.player.alive;
  }
  /** 함포·대공포·전차·터렛·조종석에 앉아 보병 전장이 멈춰 있다 */
  get manned(): boolean {
    return this.tide.manned || this.six.manned;
  }
  /** 자폭 드론의 눈으로 보거나 대공포에 앉아, 손이 총을 놓은 중 */
  private get piloting(): boolean {
    return !!this.six.eyes;
  }
  /** 시점이 바뀌는 컷신 */
  private get cut(): boolean {
    return !!this.tide.mv.cut || this.six.cut;
  }

  private get field(): Field {
    let f = this.fields.get(this.mode);
    if (!f) {
      const layout = buildMap(this.mode);
      f = { layout, nav: makeNav(layout), world: new World(layout, layout.points, this.mobile) };
      this.fields.set(this.mode, f);
    }
    return f;
  }
  get layout(): Layout {
    return this.field.layout;
  }
  private get nav(): Nav {
    return this.field.nav;
  }
  get world(): World {
    return this.field.world;
  }

  /** 고른 모드의 맵과 글을 화면에 올린다 */
  private enter(): void {
    const dawn = this.mode === 'landing';
    document.body.dataset.mode = this.mode;
    this.world.scene.add(this.fx.group, this.troops.group, this.nades, this.smoke.mesh, this.tactics.mesh, this.relays.mesh);
    this.hud.setLayout(this.layout);
    this.story.setMode(this.mode);
    this.briefing = new Briefing(dawn ? DAWN.briefing : BRIEFING);
    this.landing.reset();
    this.boat.stop();
    this.shore.use(this.mode);
    this.sound.waves(dawn ? this.shore.swell : null);
    this.orbit = 0;
    $('tagline').textContent = dawn ? DAWN.tagline : TAGLINE;
    $('brief').textContent = dawn ? DAWN.brief : this.cityBrief;
    document.querySelectorAll<HTMLElement>('#modes button').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.mode === this.mode)));
    this.setEnvironment(this.envId);
  }
  /** keep: 자유 모드로 고른 것이라 기억해 둘지 */
  private use(mode: Mode, keep = true): void {
    if (keep && mode !== this.free) {
      this.free = mode;
      save(KEY.mode, mode);
    }
    if (mode === this.mode) return;
    this.mode = mode;
    this.enter();
  }
  /** 타이틀에서 모드를 고른다. 배경 전투도 그 맵으로 바뀐다. */
  private setMode(mode: Mode): boolean {
    if (this.phase !== 'title') return false;
    this.use(mode);
    this.sim = this.demo();
    return true;
  }

  private demo(): Sim {
    const s = new Sim(this.layout, this.nav, Date.now(), true);
    // 배경 전투가 이미 한창인 상태로 시작
    for (let i = 0; i < 12 * 20; i++) s.step(1 / 20, idleInput());
    s.events.length = 0;
    return s;
  }

  private bindButtons(): void {
    const on = (id: string, f: () => void): void => $(id).addEventListener('click', () => {
      this.sound.start();
      this.sound.ui();
      f();
    });
    document.querySelectorAll<HTMLElement>('#modes button').forEach((b) => b.addEventListener('click', () => {
      this.sound.start();
      this.sound.ui();
      if (b.dataset.mode !== this.mode) this.setMode(readMode(b.dataset.mode));
    }));
    on('play', () => this.startMatch());
    on('again', () => {
      const { act } = this.sim;
      if (this.six.active) return void (this.mp.proceed() || this.six.retry());
      if (!act) return this.startMatch();
      if (!this.report!.win) return this.startAct(act, true);
      this.toTitle();
      this.openBrief(1);
    });
    on('resume', () => this.resume());
    on('restart', () => this.restart());
    on('quit', () => this.toTitle());
    on('end-quit', () => this.toTitle());
    on('briefing-open', () => this.startBriefing());
    on('briefing-skip', () => this.endBriefing());
    on('briefing-play', () => this.startMatch());
    document.querySelectorAll('.js-codex').forEach((b) => b.addEventListener('click', () => {
      this.sound.start();
      this.sound.ui();
      this.story.openCodex();
      this.campaign.guard();
    }));
    addEventListener('keydown', (e) => {
      if ((this.cinema || this.cut) && this.phase === 'playing') {
        if (e.repeat || !['Space', 'Enter', 'NumpadEnter', 'Escape'].includes(e.code)) return;
        e.preventDefault();
        // 뛰어내릴 때를 기다리며 Space를 두드려도 장면이 끊기지 않는다
        if (e.code === 'Space' && this.landing.active && !this.cut) return;
        if (this.six.cut) this.six.skipKey();
        else if (this.tide.mv.cut) this.tide.skipKey();
        else this.skipLanding();
        return;
      }
      // 단추에 초점이 있으면 Enter·Space는 그 단추의 것이다
      if (this.phase !== 'briefing' || e.repeat || (e.code !== 'Escape' && (e.target as Element).closest?.('button'))) return;
      if (e.code === 'Enter' || e.code === 'NumpadEnter') this.startMatch();
      else if (e.code === 'Escape' || e.code === 'Space') this.endBriefing();
      else return;
      e.preventDefault();
    });
    // 해안 진입 방식 고르기: 수송헬기 레펠 또는 수륙양용 상륙돌격차
    for (const [id, how] of [['insert-heli', 'heli'], ['insert-craft', 'craft']] as const) {
      on(id, () => {
        const dlg = $('insert-pick') as HTMLDialogElement;
        if (dlg.open) dlg.close();
        this.startMatch(this.mode, 0, true, how);
      });
    }
    on('insert-close', () => ($('insert-pick') as HTMLDialogElement).close());
    // 뒤로가기 두 번째: 계속하거나 메인 메뉴로 나간다
    on('back-continue', () => this.resume());
    on('back-exit', () => {
      this.closeBackConfirm();
      this.toTitle();
    });
    // 협동·멀티 전투: 뒤로가기는 판을 덮는 대신 일시정지를 연다
    $('mp-game').addEventListener('cancel', (e) => {
      e.preventDefault();
      this.clickIn('mp-pause-open');
    });
    // 판은 서버의 것이라 혼자 되돌릴 수 없다: 방에 남은 채 전투 화면과 조작만 처음부터 다시 연다
    on('mp-pause-restart', () => {
      this.clickIn('mp-pause-quit');
      this.clickIn('mp-start');
    });
    on('mp-pause-menu', () => this.mp.close());
    on('gl-reload', () => location.reload());
    on('gl-close', () => ($('gl-fault').hidden = true));
    tap($('btn-pause'), () => {
      this.sound.ui();
      this.pause();
    });
    on('hud-squad', () => this.showOrders(!this.panels.ordering));
    on('hud-drone', () => this.callDrone());
    document.querySelectorAll('.js-score').forEach((b) => b.addEventListener('click', () => {
      this.sound.start();
      this.sound.ui();
      this.showBoard(!this.panels.scoring);
    }));
    $('scoreboard').addEventListener('click', () => this.showBoard(false));
    document.querySelectorAll('.js-loadout').forEach((b) => b.addEventListener('click', () => {
      this.sound.start();
      this.sound.ui();
      this.input.clear();
      this.panels.openLoadout();
      this.campaign.guard();
    }));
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
    document.body.classList.toggle('lockable', this.keylock.supported);
    const full = document.querySelector<HTMLElement>('.js-full')!;
    const showFull = (): void => full.setAttribute('aria-pressed', String(this.keylock.wanted));
    showFull();
    full.addEventListener('click', () => {
      this.sound.start();
      this.sound.ui();
      this.keylock.wanted = !this.keylock.wanted;
      save(FULL_KEY, this.keylock.wanted ? 'on' : 'off');
      showFull();
    });
    on('pause-autofire', () => this.setAutoFire(!this.autoFire));
    this.setAutoFire(this.autoFire);
    // 어떤 입력이든 첫 사용자 동작에서 오디오를 깨운다
    for (const ev of ['pointerdown', 'keydown']) addEventListener(ev, () => this.sound.start(), { once: true });
    document.addEventListener('visibilitychange', () => this.sound.sleep(document.hidden));
  }

  private toggleMute(): void {
    this.sound.setMuted(!this.sound.muted);
    document.querySelectorAll('.js-mute').forEach((b) => b.setAttribute('aria-pressed', String(this.sound.muted)));
  }

  get assistOn(): boolean {
    return this.assist ?? this.input.touch;
  }
  private setAssist(on: boolean | null): void {
    this.assist = on;
    document.querySelectorAll('.js-assist').forEach((b) => b.setAttribute('aria-pressed', String(this.assistOn)));
  }

  private setAutoFire(on: boolean): void {
    this.autoFire = on;
    save(KEY.autoFire, on ? 'on' : 'off');
    $('pause-autofire').setAttribute('aria-pressed', String(on));
  }

  private chooseSpawn(id: SpawnId): void {
    if (this.phase !== 'playing' || this.sim.player.alive) return;
    if (this.sim.pickSpawn(id)) this.sound.ui();
    else {
      this.sound.dry();
      this.hud.denySpawn(id, this.sim.spawnOptions().find((o) => o.id === id)!.reason);
    }
  }

  /** 명령 패널. PC에서는 커서를 풀어 단추도 누를 수 있게 하고, 닫으면 다시 잠근다. 이동은 계속된다. */
  private showOrders(open: boolean): void {
    if (open === this.panels.ordering || (open && (this.phase !== 'playing' || !this.sim.player.alive || this.manned || this.alone))) return;
    this.panels.showOrders(open);
    if (open) {
      this.showWheel(false);
      this.showArms(false);
      this.input.state.fire = false;
      this.input.unlock();
    } else if (this.phase === 'playing' && this.sim.player.alive) {
      // 단추에 남은 초점이 Space·Enter를 가로채지 않게 한다
      (document.activeElement as HTMLElement | null)?.blur();
      this.input.lock();
    }
  }
  private command(type: OrderType, point?: PointId): boolean {
    if (this.phase !== 'playing') return false;
    this.sim.command(type, point);
    this.showOrders(false);
    return true;
  }
  /** 터치의 무기 판: 총 네 자루와 투척무기 네 가지 */
  private showArms(open: boolean): void {
    if (open === this.panels.arming || (open && !this.onFoot)) return;
    if (open) this.showOrders(false);
    this.panels.showArms(open);
  }
  /** 투척무기 선택 휠. 손대지 않으면 WHEEL_SEC 뒤에 저절로 닫힌다. */
  private showWheel(open: boolean): boolean {
    this.wheelT = open && this.onFoot ? WHEEL_SEC : 0;
    this.hud.wheel = this.wheelT > 0;
    return this.wheelT > 0;
  }
  /** 다른 투척무기를 고른다. 열린 휠은 그만큼 더 떠 있는다. */
  private pickThrowable(id: ThrowableId): void {
    if (!this.onFoot) return;
    this.sim.throwable = id;
    this.sound.key();
    if (this.wheelT > 0) this.showWheel(true);
  }
  private callDrone(): boolean {
    if (this.phase !== 'playing' || !this.sim.player.alive || this.manned) return false;
    // 분대가 없는 막에서는 드론을 띄우지 않는다. 제10막의 V는 조준경이다.
    if (this.six.antitank.on) this.six.antitank.zoom();
    if (this.alone) return false;
    const ok = this.sim.launchDrone();
    if (!ok) this.sound.dry();
    return ok;
  }
  private showBoard(open: boolean): void {
    if (open && ((this.phase !== 'playing' && this.phase !== 'paused') || this.manned)) return;
    this.panels.showBoard(open);
    this.boardT = 0;
    if (open) this.panels.fillBoard(makeScoreboard(this.sim, this.record));
  }
  private attach(id: Fittable, a: Attachment | null): void {
    this.fitting[id] = a;
    save(KEY.fitting, JSON.stringify(this.fitting));
    this.panels.showChoice(this.fitting, this.envId);
  }
  private setEnvironment(id: EnvId): void {
    this.envId = id;
    save(KEY.env, id);
    this.light();
    this.panels.showChoice(this.fitting, id);
  }
  /** 지금 전장의 하늘 */
  get env(): Environment {
    return this.forced ?? ENVIRONMENTS[this.envId];
  }
  /** 판이 도는 중에 빛을 바꾼다(정전). 다음 전장을 펼 때 지워진다. */
  relight(env: Environment): void {
    this.forced = env;
    this.light();
  }
  light(): void {
    const e = this.env;
    const { world, vm } = this;
    const lit = this.hdri.source === 'hdri';
    const ibl = iblOf(e);
    world.setEnvironment(e, lit ? ibl.ambient : 1);
    vm.setEnvironment(e);
    this.renderer.toneMappingExposure = e.exposure;
    this.post.setLook(gradeBy(this.look ?? LOOKS[e.id], graphics.of('grading')));
    const old = this.baked;
    this.baked = this.hdri.bake(e) ?? this.pmrem.fromScene(this.skyOnly);
    old?.dispose();
    vm.scene.environment = this.baked.texture;
    // 절차적 하늘은 화면 기준 값이라 총에만 약하게 비춘다. 전장은 HDRI가 있을 때만 환경맵을 받는다.
    vm.scene.environmentIntensity = lit ? ibl.power : 0.45;
    // 쇠와 유리가 많은 현대전은 HDRI가 없어도 절차적 하늘을 비춘다
    world.scene.environment = lit || graphics.modern ? this.baked.texture : null;
    world.scene.environmentIntensity = ibl.power;
  }

  /** 동트기 전이나 포연 아래의 어둠. 1이면 하늘 그대로다. 밤은 이미 어두워 그대로 둔다. haze: 거리 안개의 배율. */
  dim(k: number, e: Environment = this.env, haze = 1): void {
    const n = e.id === 'night' ? 1 : k;
    const dark = ([r, g, b]: Rgb): Rgb => [r * n ** 1.4, g * n ** 1.15, b * n];
    this.renderer.toneMappingExposure = e.exposure * n;
    setAir({ ...e, fog: e.fog * haze, lowFog: e.lowFog * haze, air: Object.fromEntries(Object.entries(e.air).map(([name, c]) => [name, dark(c as Rgb)])) as unknown as Air }, !!this.world.coast);
  }

  setPhase(p: Phase): void {
    this.phase = p;
    // 메인 메뉴에서 나가려다 만 뒤라면 비어 있는 가드 자리를 다시 채운다
    if (p === 'playing') this.back.install();
    if (p !== 'paused') this.closeBackConfirm();
    document.body.dataset.phase = p;
    this.story.closeCodex();
    this.campaign.close();
    this.title.close();
    this.panels.closeLoadout();
    this.showOrders(false);
    this.showBoard(false);
    this.showWheel(false);
    this.input.clear();
    this.sound.hush(p !== 'playing');
    if (p !== 'playing') {
      this.sound.quiet();
      if (document.pointerLockElement) document.exitPointerLock();
      if (p !== 'paused') {
        $('scope').classList.remove('show');
        $('vignette').style.opacity = '0';
      }
    }
    this.view();
  }

  /** 새 전장을 펴고 플레이어를 세운다. mission과 env는 캠페인의 새 막이 정하는 규칙과 하늘이다. */
  deploy(mode: Mode, act: ActNo | 0, mission?: (layout: Layout) => Mission, env: Environment | null = null): void {
    const lit = this.forced;
    this.forced = env;
    this.use(mode, !act && !env);
    if (lit || env) this.light();
    this.briefing.skip();
    // 중계기가 길을 막는 2막은 길찾기를 따로 굽는다
    const nav = act === 2 ? makeNav(this.layout, JAMMERS.map((j) => j.solid)) : this.nav;
    this.sim = new Sim(this.layout, nav, Date.now(), false, this.fitting, act, mission?.(this.layout));
    this.record = new BattleRecord();
    this.radio = new Radio(PLACES_OF[this.mode]);
    document.body.classList.toggle('campaign', !!act || !!env);
    this.talk = new Dialogue();
    this.opened = [];
    this.debriefing = false;
    this.campaign.reset();
    this.landing.reset();
    this.boat.stop();
    this.landfall.close();
    this.ropefront.close();
    this.airlift.close();
    this.beach.close();
    this.hud.reset();
    this.trauma = this.punch = this.recover = this.roll = this.tilt = this.post.shock = 0;
    this.aim = null;
    this.setPhase('playing');
    this.placePlayer();
    (document.activeElement as HTMLElement | null)?.blur();
  }
  /** act: 캠페인의 막. opening: 해안에서 상륙 연출을 보고 시작할지. insertion: 해안 진입 방식 */
  startMatch(mode: Mode = this.mode, act: ActNo | 0 = 0, opening = true, insertion: 'craft' | 'heli' = 'craft'): void {
    this.six.leave();
    this.launch(mode, act, opening, insertion);
  }
  /** 옛 진입 방식 고르기. 상륙은 늘 수륙양용 상륙돌격차라, 검증용 훅에서만 연다. */
  private openInsertPick(): void {
    const dlg = $('insert-pick') as HTMLDialogElement;
    if (!dlg.open) dlg.showModal();
  }
  /** 통합 캠페인도 보병 막을 이 길로 연다 */
  launch(mode: Mode, act: ActNo | 0, opening = true, insertion: 'craft' | 'heli' = 'craft'): void {
    this.tide.leave();
    this.insertion = mode === 'landing' && !act ? insertion : 'craft';
    // 자유 모드의 해안은 해변 돌파 임무(core/beachhead)로 싸운다. 막은 저마다의 목표가 있다.
    this.deploy(mode, act, mode === 'landing' && !act ? () => new Beachhead() : undefined);
    const dawn = this.mode === 'landing';
    if (!act) this.radio.say(dawn ? 'ashore' : 'start', 0);
    // 3막은 이미 뭍에 올라와 있다
    if (dawn && act !== 3) {
      if (this.insertion === 'heli' && !act) this.openRope();
      else this.openLanding();
      if (!opening) this.skipLanding();
      return;
    }
    this.shore.use(this.mode);
    this.input.lock();
    this.hud.banner(act ? `${this.six.chapter ?? `제${act}막`} · ${actOf(act).title}` : 'A · B · C 거점을 점령하세요', 'ally');
  }

  /* ---------- 캠페인 ---------- */
  private saveProgress(): void {
    save(KEY.campaign, JSON.stringify(this.progress));
  }
  /** 막을 끝냈다. 새로 열린 일지의 id를 돌려준다. */
  learn(act: ActNo): string[] {
    const opened = clearAct(this.progress, act);
    this.saveProgress();
    return opened;
  }
  /** 통합 캠페인의 막 고르기 시트 */
  private openSelect(): void {
    this.six.ui.openSelect();
    this.campaign.guard();
  }
  /** 통합 캠페인의 막을 브리핑 카드로 편다 */
  openStage(stage: Stage12No): void {
    this.openBrief(STAGES12[stage]!.act ?? 1, stage);
  }
  /** 타이틀 위에 작전 브리핑 카드를 편다. 맵은 출격할 때 바뀐다. */
  private openBrief(act: ActNo = this.progress.act, stage: Stage12No | null = null): void {
    const mode: Mode = stage === 8 ? 'landing' : stage === 9 ? 'bunker' : stage === 10 ? 'crossroads' : stage !== null && isSky(stage) ? 'field' : actOf(act).mode;
    this.campaign.openBrief(act, this.fields.get(mode)?.layout ?? buildMap(mode), stage);
    // 멀리서 들리는 전투
    this.sound.farGun(-0.5);
    this.sound.shell(70, 0.4);
  }
  private startAct(act: ActNo, opening: boolean): void {
    this.progress.act = act;
    this.saveProgress();
    this.startMatch(actOf(act).mode, act, opening);
  }
  private support(): void {
    if (this.tide.mv.phase === 'aa-prompt') return void this.tide.mount();
    if (this.phase === 'playing' && this.sim.player.alive && !this.six.modern.on && !this.six.air.on && !this.six.navy.on) this.sim.startUplink();
  }
  private hear(id: string): void {
    // 다중 시점은 캠페인 기록을 남기지 않는다
    if (this.tide.active && !this.six.active) return;
    // 다중 시점에서 끼어든 장면은 작전 일지에 자리가 없다
    if (!SCENES.some((s) => s.id === id)) return;
    this.opened.push(...hearScene(this.progress, id));
    this.saveProgress();
  }
  /** 디브리프를 덮는다. 다음 막의 브리핑이나 최종 리포트로 넘어가고, 그냥 덮었으면 타이틀이다. */
  private leaveDebrief(next: boolean): void {
    if (!this.debriefing) return;
    this.debriefing = false;
    const { act } = this.sim;
    if (act === 3) {
      this.campaign.close();
      this.report = makeReport(true, this.sim, this.record);
      this.story.ending(this.report);
      return;
    }
    this.toTitle();
    if (next) this.openBrief();
  }
  private resetCampaign(): void {
    this.progress = freshProgress();
    this.saveProgress();
    this.campaign.title();
  }

  /** 접안 시네마틱(landfallfront): 매치는 멈춰 둔 채 상륙돌격차 안에서 시작한다 */
  openLanding(): void {
    this.shore.use(this.mode);
    this.dinT = 0.35;
    this.landfall.open();
    // 첫 프레임부터 바다와 해변이 보이게, 어두운 차 안이 아니라 해치를 연 장면에서 시작한다
    this.landfall.seek(OPENING);
    this.sound.cabin(false);
    this.airlift.open(0);
  }
  /** 헬기 레펠 강하(ropefront): 매치는 멈춰 둔 채 해변 상공의 수송헬기 문에서 시작한다 */
  openRope(): void {
    this.shore.use(this.mode);
    this.dinT = 0.35;
    this.ropefront.open();
  }
  /** 해변의 첫 파도: 멀리서 이어지는 기관총과 잦은 포격. 포탄은 플레이어를 피해 떨어진다. */
  private din(dt: number): void {
    if ((this.dinT -= dt) > 0) return;
    this.dinT = 1 + this.rng() * 1.5;
    this.sound.farGun(this.rng() * 1.6 - 0.8);
    const x = -74 + this.rng() * 42;
    const z = (this.rng() * 2 - 1) * 48;
    if (this.rng() < 0.6 && Math.hypot(x - this.camera.position.x, z - this.camera.position.z) > 14) this.shell(x, z);
  }
  skipLanding(): boolean {
    if (this.phase !== 'playing') return false;
    if (this.ropefront.active) {
      this.ropefront.rope.skip();
      this.beginRopeAssault(true);
      return true;
    }
    if (!this.landing.skip()) return false;
    this.beach.wave?.skip();
    this.beginAssault(true);
    return true;
  }
  private beginAssault(skipped = false): void {
    this.hud.banner(`전선 1 · ${STAGES[0].place}를 점령하세요`, 'ally');
    this.landfall.begin(skipped);
    this.airlift.open(1);
    this.placePlayer();
    this.input.clear();
    this.input.lock();
  }
  /** 레펠 강하가 끝났다: 착지점에 선 플레이어에게 조작을 돌려준다 */
  private beginRopeAssault(skipped = false): void {
    this.hud.banner(`전선 1 · ${STAGES[0].place}를 점령하세요`, 'ally');
    this.ropefront.begin(skipped);
    this.placePlayer();
    this.input.clear();
    this.input.lock();
  }
  pause(): void {
    if (this.phase === 'playing') this.setPhase('paused');
  }
  /** 일시정지에서: 지금 판을 처음부터 다시 연다 */
  private restart(): void {
    // 함께 깨는 판은 혼자 되돌릴 수 없다
    if (this.phase !== 'paused' || this.mp.field || this.six.restart()) return;
    if (this.tide.active) this.tide.start();
    else this.startMatch(this.mode, this.sim.act);
  }
  /* ---------- 뒤로가기 가드(back.ts) ---------- */
  /** 지금 뒤로가기가 왔을 때 어느 화면인지 */
  private backKind(): BackKind {
    if (this.mp.active && !this.mp.field) {
      const s = this.mp.state();
      if (s?.battle) return (document.getElementById('mp-pause') as HTMLDialogElement | null)?.open ? 'mp-paused' : 'mp-battle';
      return 'mp-lobby';
    }
    if (this.phase === 'playing') return 'play';
    if (this.phase === 'paused') return this.backConfirm ? 'confirm' : 'paused';
    if (this.phase === 'briefing') return 'briefing';
    return 'menu';
  }
  /** 뒤로가기를 두 번 눌렀다: 정말 나갈지 묻는 마지막 겹 */
  private openBackConfirm(): void {
    if (this.phase !== 'paused' || this.backConfirm) return;
    this.backConfirm = true;
    $('back-confirm').hidden = false;
    this.sound.warn(0.4);
    ($('back-continue') as HTMLButtonElement).focus();
  }
  private closeBackConfirm(): void {
    if (!this.backConfirm) return;
    this.backConfirm = false;
    $('back-confirm').hidden = true;
  }
  /** 메인 화면에서 뒤로가기를 처음 눌렀을 때의 한 줄 안내 */
  private showBackToast(msg: string | null): void {
    const el = $('back-toast');
    el.textContent = msg ?? '';
    el.hidden = !msg;
    if (msg) this.sound.ui();
  }
  private clickIn(id: string): void {
    (document.getElementById(id) as HTMLButtonElement | null)?.click();
  }
  resume(): void {
    if (this.phase !== 'paused') return;
    this.closeBackConfirm();
    this.setPhase('playing');
    if (this.sim.player.alive || this.manned) this.input.lock();
  }
  toTitle(): void {
    void this.keylock.free();
    // 함께 깨던 전장에서 나가면 방에서도 나간다. close가 전장을 접은 뒤 여기로 다시 온다.
    if (this.mp.field) return this.mp.close();
    this.mp.solo = null;
    this.six.leave();
    this.tide.leave();
    this.landing.reset();
    this.boat.stop();
    this.landfall.close();
    this.ropefront.close();
    this.airlift.close();
    this.beach.close();
    this.closeBackConfirm();
    // 캠페인이 바꿔 둔 맵과 하늘을 고른 대로 되돌린다
    this.forced = null;
    this.use(this.free);
    document.body.classList.remove('campaign');
    this.debriefing = false;
    this.sim = this.demo();
    this.setPhase('title');
    this.campaign.title();
  }

  /** 타이틀에서만 시작한다. 배경에는 아직 출격하지 않은 두 진영이 기지에 서 있다. */
  startBriefing(): boolean {
    if (this.phase !== 'title') return false;
    this.backdrop = this.sim;
    this.sim = new Sim(this.layout, this.nav, Date.now(), true);
    this.sim.frozen = true;
    this.briefing.start();
    this.story.resetBriefing();
    (document.activeElement as HTMLElement | null)?.blur();
    this.setPhase('briefing');
    return true;
  }
  /** 다 보았거나 건너뛰었을 때 타이틀로 돌아간다 */
  private endBriefing(): boolean {
    if (this.phase !== 'briefing') return false;
    this.briefing.skip();
    this.sim = this.backdrop!;
    this.setPhase('title');
    return true;
  }

  placePlayer(): void {
    const p = this.sim.player;
    this.input.state.yaw = p.yaw;
    this.input.state.pitch = 0;
    this.eyeY = p.y + 1.6;
    this.recover = 0;
  }

  private resize(): void {
    // 막 열린 인앱 브라우저는 크기를 0으로 알리기도 한다. 0으로 나눈 투영 행렬은 화면을 통째로 지운다.
    const [w, h] = [innerWidth || 1, innerHeight || 1];
    this.renderer.setPixelRatio(this.dpr);
    this.renderer.setSize(w, h, false);
    this.camera.aspect = this.vm.camera.aspect = w / h;
    this.view();
  }

  /** 타이틀과 브리핑에서는 글자가 가리지 않는 쪽으로 화면 중심을 옮긴다. */
  private view(): void {
    const [w, h] = [innerWidth || 1, innerHeight || 1];
    if (this.phase === 'title') this.camera.setViewOffset(w, h, w > h ? -w * 0.13 : 0, w > h ? 0 : h * 0.17, w, h);
    else if (this.phase === 'briefing') this.camera.setViewOffset(w, h, 0, h * 0.07, w, h);
    else this.camera.clearViewOffset();
    this.vm.camera.fov = fitFov(56, w / h);
    this.vm.camera.updateProjectionMatrix();
    this.camera.updateProjectionMatrix();
  }

  /** 평균 프레임 시간에 따라 해상도를 단계적으로 조절 */
  private adapt(dt: number): void {
    this.fps = lerp(this.fps, 1 / Math.max(dt, 1e-3), 0.06);
    const max = Math.min(devicePixelRatio, MAX_DPR);
    // 느린 프레임은 그 길이만큼 센다. 많이 밀릴수록 빨리 낮춘다.
    this.slow = dt > 1 / 48 ? this.slow + Math.min(6, dt * 60) : Math.max(0, this.slow - 1);
    this.fast = dt < 1 / 57 ? this.fast + 1 : 0;
    let next = this.dpr;
    const floor = Math.min(1, max * 0.7);
    // 초당 스물네 장도 못 그리면 선명함보다 부드러움이 먼저다. 그렇게 내린 몫은 횟수를 세지 않고 되돌린다.
    if (this.slow > 30) next = Math.max(this.fps < 24 ? Math.min(floor, DEEP_DPR) : Math.min(floor, this.dpr), this.dpr - 0.15);
    else if (this.fast > 420 && this.dpr < max && (this.raises < MAX_RAISES || this.dpr < floor)) {
      if (this.dpr >= floor) this.raises++;
      next = Math.min(max, this.dpr + 0.15);
    }
    else return;
    this.slow = this.fast = 0;
    if (Math.abs(next - this.dpr) > 0.01) {
      this.dpr = next;
      this.resize();
    }
  }

  private readonly frame = (t: number): void => {
    requestAnimationFrame(this.frame);
    try {
      this.tick(t);
    } catch (e) {
      // 한 프레임이 넘어져도 다음 프레임은 그린다. 원인은 배너로 남긴다.
      fault(`장면을 그리다 멈췄습니다 · ${e instanceof Error ? e.message : e}`);
    }
  };
  private tick(t: number): void {
    const raw = (t - this.last) / 1000;
    this.last = t;
    // 멀티플레이가 열려 있는 동안에는 뒤의 전장을 그리지 않는다
    if (raw <= 0 || (this.mp.active && !this.mp.field)) return;
    Solids.beat++;
    this.adapt(raw);
    const began = performance.now();
    const paused = this.phase === 'paused';
    const step = Math.min(raw, 0.25);
    // 동료가 있으면 내가 멈춰도 전장은 흐른다
    const dt = paused ? (this.mp.link.company ? step : 0) : this.phase === 'playing' ? this.hitstop.step(step) * this.bunker.tempo * this.landing.tempo : step;
    this.frameNo++;
    if (this.phase === 'briefing') {
      this.briefing.step(dt);
      if (this.briefing.state === 'done') this.endBriefing();
    }

    const { landing, tide } = this;
    if (this.phase === 'playing' && landing.active) {
      if (this.landfall.step(step)) this.beginAssault();
      else if (landing.t > AT.shells) this.din(dt);
    } else if (this.phase === 'playing' && this.ropefront.active) {
      // 헬기 레펠 강하: 매치는 멈춘 채 연출이 끝나기를 기다린다
      if (this.ropefront.step(step)) this.beginRopeAssault();
    }
    if (dt) this.airlift.step(dt);
    if (this.mp.field) this.mp.link.before(dt);
    if (dt) tide.step(dt);
    if (dt) this.six.step(dt);
    this.input.taps.clear();
    const { sim, six, manned } = this;
    document.body.classList.toggle('landing', landing.active);
    document.body.classList.toggle('rope', this.ropefront.active);
    this.renderer.info.reset();
    document.body.classList.toggle('dead', (this.phase === 'playing' || paused) && !sim.player.alive && !manned);
    if (dt && !this.cinema && !manned) {
      this.aimAssist(dt);
      const me = sim.player;
      if (this.panels.equipping && this.phase === 'playing' && !me.alive) me.respawnT = Math.max(me.respawnT, HOLD_RESPAWN);
      const s = this.input.state;
      const held = s.fire;
      // 반자동 총은 손을 뗐다 다시 눌러야 나간다
      if (this.shooting) s.fire = me.loadout.def.auto || this.frameNo % 2 > 0;
      sim.step(dt, this.phase !== 'playing' ? idleInput() : this.six.eyes ? { ...idleInput(), ...this.six.eyes.body } : this.six.ops.trench.on ? this.six.ops.trench.hands(s) : this.six.ops.peak?.hands(s) ?? s);
      s.fire = held;
      for (const e of sim.events) {
        if (!sim.demo) {
          this.record.add(e, sim);
          this.radio.hear(e, sim);
        }
        this.onEvent(e);
        this.beach.hear(e);
        this.landfall.hear(e);
      }
      sim.events.length = 0;
      this.landfall.tell();
    }
    if (this.mp.field) this.mp.link.after(dt);
    if (dt) this.beach.step(dt);
    if (dt && !this.cinema && this.phase === 'playing') this.transmit();
    if (landing.active) this.landfall.camera(dt);
    else if (this.ropefront.active) this.ropefront.camera(dt);
    else if (six.seat) six.seat.camera(dt, six.cut ? six.flow.elapsed : null);
    else if (tide.manned) tide.camera(dt);
    else if (six.eyes) six.eyes.camera(dt);
    else if (this.phase === 'playing' || paused) this.playerCamera(dt);
    else if (this.phase === 'briefing') this.flyover();
    else this.cinematic(dt);
    this.camera.updateMatrixWorld();
    this.mp.draw();
    tide.draw(dt);
    (six.seat ?? six.sky)?.draw(dt, this.phase === 'playing' && !six.cut);
    this.tip.update(dt, this.phase === 'playing' && !six.cut);
    this.guide.update(dt, this.phase === 'playing' && !six.cut && !this.cinema, this.cinema);
    if (this.phase === 'briefing') {
      const { cut, key } = this.story.briefing(this.briefing, this.layout.points, this.camera);
      if (cut) this.sound.radio();
      else if (key) this.sound.key();
    }

    const h = this.renderer.domElement.height;
    const focus = v2.set(this.mode === 'landing' ? -30 : 0, 0, 0);
    const seen = this.piloting ? this.camera.position : sim.player;
    if ((this.phase === 'playing' || paused) && !manned) focus.set(seen.x, sim.player.y, seen.z).addScaledVector(this.camera.getWorldDirection(v1).setY(0), 24);
    else if (six.seat) six.seat.focus(focus, six.cut ? six.flow.elapsed : null);
    else if (this.phase === 'briefing') {
      const { lx, lz } = this.briefing.view();
      focus.set(lx, 0, lz);
    }
    this.world.indoors = landing.inside && landing.t < AT.slow;
    this.world.update(dt, sim, this.camera, focus, h);
    this.world.coast?.update(dt, sim, landing, this.shore.swell, this.world.time.value, tide.away, this.beach.wave, this.beach.holdout?.active ? this.beach.holdout.posts : undefined, this.cabinLight, this.still.matches, this.camera);
    this.world.coast?.lights.update(null, sim.player, this.camera.position);
    this.landfall.draw(dt);
    this.ropefront.draw(dt);
    if (dt) this.stepShore(dt);
    if (dt) this.ambient(dt);
    if (dt) this.boat.skirmish(dt);
    if (this.wheelT > 0 && ((this.wheelT -= dt) <= 0 || !this.onFoot)) this.showWheel(false);
    if (!this.onFoot) this.showArms(false);
    this.fx.landings(sim.demo ? [] : sim.grenades, sim.time);
    if (dt) this.fx.flames(sim.fire.zones, dt);
    if (this.phase === 'playing') {
      let near = 0;
      for (const q of sim.fire.zones) near = Math.max(near, 1 - Math.hypot(q.x - this.camera.position.x, q.z - this.camera.position.z) / 45);
      this.sound.burning(manned ? this.six.air.front.blaze : near);
    }
    this.fx.update(dt, this.camera, h);
    // 함포와 대공포에 앉은 동안에는 멈춰 선 보병들을 그리지 않는다
    this.troops.group.visible = this.tactics.mesh.visible = !manned;
    const show = six.airdrop.on ? six.airdrop : six.ops.trench.on ? six.ops.trench : this.beach;
    this.troops.update(sim, dt, this.camera, show.cast, show.clock);
    this.tactics.update(sim);
    this.relays.update(sim.jammers);
    // 던진 것은 모두 한 묶음으로 그리고 색만 다르다. 바닥에 닿은 연막탄에서는 가스가 새기 시작한다.
    this.nades.count = 0;
    this.lob(sim.fire.cans, 0xd0561e, dt);
    this.lob(sim.flash.cans, 0x3f7fd0, dt);
    this.lob(sim.smoke.cans, SMOKE_CAN, dt);
    this.lob(sim.grenades, 0x55703a, dt);
    this.nades.visible = this.nades.count > 0;
    this.nades.instanceMatrix.needsUpdate = this.nades.instanceColor!.needsUpdate = true;
    this.smoke.update(sim.smoke, sim.solids, this.camera, this.world.time.value, dt);

    const r = this.renderer;
    r.shadowMap.needsUpdate = this.frameNo % 2 === 1;
    r.clear();
    r.render(this.world.scene, this.camera);
    if (this.phase === 'playing' || paused) {
      const s = this.input.state;
      this.vm.update(sim, dt, this.camera, this.input.look, s.sprint && (s.mz > 0.3 || !!s.dash) && !s.fire && !s.ads && !this.shooting);
      this.hands.update(sim.vault, this.camera);
      this.vaultTip(dt, !paused && !this.cinema && !manned && !this.piloting && !six.ops.trench.holding);
      this.input.look.x = this.input.look.y = 0;
      if (!this.cinema && (!manned || six.ops.peak?.shouldered) && !this.piloting && !six.ops.trench.holding) {
        r.clearDepth();
        r.render(this.vm.scene, this.vm.camera);
      }
      this.hud.update(sim, dt, this.camera, { ...this.sight(), assist: !!this.aim }, this.threats());
      this.panels.update(sim);
      this.campaign.update(sim, tide.active ? tide.chapter(2) : (six.chapter ?? undefined));
      this.boardT += dt;
      if (this.panels.scoring && this.boardT > 0.4) {
        this.boardT = 0;
        this.panels.fillBoard(makeScoreboard(sim, this.record));
      }
      const nade = sim.incoming();
      this.warnT = nade ? this.warnT - dt : 0;
      if (nade && dt && this.warnT <= 0) {
        this.warnT = 0.1 + nade.ttl * 0.16;
        this.sound.warn(nade.ttl);
      }
    }
    v1.copy(this.camera.position).addScaledVector(SUN, 1000).project(this.camera);
    this.post.shock = Math.max(0, this.post.shock - dt * 0.55);
    this.post.render(r, this.world.time.value, v1.z < 1 && !this.world.indoors ? sunUv.set(v1.x * 0.5 + 0.5, v1.y * 0.5 + 0.5) : null);
    // 그림자는 두 프레임에 한 번 그리므로, 그린 프레임의 값(최대치)을 남긴다
    if (this.frameNo % 2 === 1) this.stats = { drawCalls: r.info.render.calls, triangles: r.info.render.triangles };
    // 후처리의 셰이더가 깨졌으면 장면을 그린 그대로 내보낸다
    if (this.gl.mend(this.world.scene, this.vm.scene)) this.post.enabled = false;
    this.perfLog.add(raw * 1000, performance.now() - began);
  }
  /** 날아가는 것들을 한 묶음의 뒤에 잇는다. 자리가 차면 그만둔다. */
  private lob(list: readonly (Vec3 & { landed?: boolean })[], hex: number, dt: number): void {
    const { nades } = this;
    for (const g of list) {
      if (nades.count >= nades.instanceMatrix.count) return;
      nades.setMatrixAt(nades.count, m1.makeTranslation(g.x, g.y, g.z));
      nades.setColorAt(nades.count++, tint.setHex(hex));
      if (hex === SMOKE_CAN && g.landed && dt) this.fx.emit({ x: g.x, y: g.y + 0.1, z: g.z, vx: Math.random() - 0.5, vy: 1.2, vz: Math.random() - 0.5, life: 0.7, size: 0.18, grow: 1.6, color: 0xe4e6e8, alpha: 0.4, drag: 2 });
    }
  }
  /** 최근 2초의 프레임 시간과 그리기 수, 그리고 지금 생각하는 병사와 인스턴스의 수 */
  perf() {
    let [instances, pooled] = [0, 0];
    this.world.scene.traverseVisible((o) => {
      if (o instanceof THREE.InstancedMesh) instances += o.count;
    });
    this.world.scene.traverse((o) => {
      if (o instanceof THREE.InstancedMesh) pooled += o.instanceMatrix.count;
    });
    const war = this.six.ops.trench.live?.crowd;
    const bots = this.sim.soldiers.filter((s) => s.brain && s.alive).length;
    return { ...this.perfLog.read(), ...this.stats, aiThinkingThisFrame: war?.aiThinking ?? bots, aiTotal: war?.aiTotal ?? bots, pooled, instances };
  }

  /** 조준 보조: 원뿔 안의 적 쪽으로 시점을 아주 조금 당긴다. 감속은 입력 쪽에서 적용된다. */
  private aimAssist(dt: number): void {
    const { sim } = this;
    const i = this.input.state;
    const on = this.phase === 'playing' && this.assistOn && sim.player.alive;
    this.aim = on ? findAssist(sim.eye(sim.player), i.yaw, i.pitch, sim.soldiers.filter((s) => s.alive && s.team === 'enemy'), sim.solids) : null;
    this.shooting = this.autoFire && this.input.touch && this.onFoot && autoFire(sim, i.yaw, i.pitch);
    const pull = assistPull(this.aim, i.fire || i.ads || this.shooting, dt);
    i.yaw += pull.yaw;
    i.pitch = clamp(i.pitch + pull.pitch, -1.5, 1.5);
  }

  /** 상황 무전: 화면 한쪽에 한 번에 하나씩만 뜬다 */
  private transmit(): void {
    const { sim, talk, tide, six, manned } = this;
    const { sky } = six;
    if (sky) {
      // 하늘의 막은 저마다의 시계와 장면을 쓴다. 거점 무전은 끼어들지 않는다.
      talk.update(sky.clock);
      const next = sky.scene(talk);
      if (next) talk.play(next, sky.clock);
      this.story.toast(null);
      if (this.campaign.speak(talk, null)) this.sound.squelch();
      return;
    }
    if (sim.act) {
      talk.update(six.manned ? six.clock : tide.clock);
      const next = manned ? null : (tide.scene() ?? nextScene(sim.act, sim, talk));
      if (next && talk.play(next, sim.time)) this.hear(next.id);
    }
    if (manned) {
      if (this.campaign.speak(talk, null)) this.sound.squelch();
      return;
    }
    this.radio.watch(sim);
    const t = this.radio.update(sim.time, talk.scene ? URGENT_LEVEL : 0);
    if (t) this.sound.radio(t.team === 'enemy');
    this.story.toast(this.radio.current);
    if (this.campaign.speak(talk, this.radio.current?.team ?? null)) this.sound.squelch(talk.team === 'enemy');
  }

  /** 바다: 파도 소리의 박자와, 이따금 떨어지는 포탄 */
  private stepShore(dt: number): void {
    const hit = this.shore.step(dt, this.rng);
    // 함포 사수가 제 탄착을 헷갈리지 않게, 자리에 앉은 동안에는 다른 포탄이 떨어지지 않는다
    // 접안의 정적과 닫힌 차 안에서는 대본의 포탄만 떨어진다
    if (this.manned || (this.landing.active && this.landing.t < AT.ramp)) return;
    if (hit) this.shell(hit.x, hit.z);
    if (this.phase === 'playing' && this.sim.surging && !this.cinema) this.din(dt);
  }
  /** 물기둥(뭍이면 모래기둥)과 포격음. 아무도 다치지 않는다. */
  shell(x: number, z: number): void {
    const y = x > CLIFF.x ? CLIFF.y : 0;
    const sand = x > SHORE + 3;
    this.world.coast!.shell(x, y, z, sand);
    this.fx.muzzle(v1.set(x, y + 1, z), 4.5, 30);
    this.sound.shell(...this.distPan(x, y + 4, z));
    this.trauma = Math.max(this.trauma, clamp(0.5 - Math.hypot(x - this.camera.position.x, z - this.camera.position.z) / 50, 0, 0.4));
    const rnd = (a: number): number => (Math.random() * 2 - 1) * a;
    for (let i = 0; i < 16; i++) {
      this.fx.emit({ x: x + rnd(1), y: y + 0.4, z: z + rnd(1), vx: rnd(3.4), vy: 7 + Math.random() * 8, vz: rnd(3.4), life: 1.8, size: 0.16 + Math.random() * 0.2, grow: 0.5, color: sand ? 0xa98a60 : 0xe8f2f4, alpha: 0.75, gravity: 11 });
    }
  }

  private flyover(): void {
    const { x, y, z, lx, ly, lz } = this.briefing.view(this.still.matches);
    this.camera.position.set(x, y, z);
    this.camera.up.set(0, 1, 0);
    this.camera.lookAt(lx, ly, lz);
    this.setFov(58);
  }
  setFov(deg: number): void {
    const fov = fitFov(deg, this.camera.aspect);
    if (Math.abs(this.camera.fov - fov) < 0.01) return;
    this.camera.fov = fov;
    this.camera.updateProjectionMatrix();
  }

  private cinematic(dt: number): void {
    // 태양을 비스듬히 마주보는 각도에서 시작해 천천히 선회
    this.orbit += dt * 0.035;
    if (this.mode === 'landing') {
      // 바다 위에서 해변과 절벽을 바라보며 천천히 좌우로 흐른다
      const s = Math.sin(this.orbit * 1.4);
      this.camera.position.set(-84 + Math.cos(this.orbit * 1.4) * 4, 13 + Math.sin(this.orbit * 1.1) * 1.5, 22 + s * 14);
      this.camera.up.set(0, 1, 0);
      this.camera.lookAt(-14, 7.5, -3 - s * 6);
      return this.setFov(54);
    }
    const a = Math.atan2(-SUN.z, -SUN.x) - 0.42 + this.orbit;
    const R = 58 + Math.sin(this.orbit * 0.8) * 4;
    this.camera.position.set(Math.cos(a) * R, 18 + Math.sin(this.orbit * 1.3) * 1.5, Math.sin(a) * R * 0.8);
    this.camera.up.set(0, 1, 0);
    this.camera.lookAt(0, 10.5, 0);
    this.setFov(58);
  }

  /** 뛰어넘기: 넘을 수 있는지, 넘는 중이면 어디까지 왔는지 */
  vaultState() {
    const { vault, vaultable: plan } = this.sim;
    const live = vault?.plan ?? plan;
    return { available: !!plan, active: !!vault, progress: vault?.progress ?? 0, retreating: !!vault?.back, kind: live?.kind ?? null, height: live ? live.edge.y - live.from.y : 0, to: live && { ...live.to } };
  }
  private vaultT = 0;
  /** 정면에 넘을 것이 있으면 안내를 띄우고, 손가락에는 점프 단추 자리에 뛰어넘기를 내준다 */
  private vaultTip(dt: number, free: boolean): void {
    if ((this.vaultT -= dt) > 0) return;
    this.vaultT = 0.1;
    document.body.classList.toggle('vaultable', free && !!this.sim.vaultable);
  }
  /** 폭약을 놓느라 낮아진 눈높이(m) */
  private kneel = 0;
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

    // 폭약을 놓는 동안에는 무릎을 꿇고 손을 내려다본다
    const { sink, gaze } = this.six.ops.peak?.bow ?? { sink: 0, gaze: 0 };
    this.kneel = lerp(this.kneel, sink, damp(sink ? 7 : 11, dt));
    const want = p.y + p.height - 0.2;
    this.eyeY = Math.abs(want - this.eyeY) > 2.2 ? want : lerp(this.eyeY, want, damp(p.grounded ? 15 : 40, dt));
    const strafe = i.mx * speed * 0.0026;
    this.roll = lerp(this.roll, -strafe + (p.slideT > 0 ? 0.055 : 0), damp(8, dt));

    // 걸음에 맞춰 눈높이가 출렁이고, 서 있어도 숨에 따라 조금 흔들린다. 겨누면 잦아든다.
    const walk = p.grounded && p.slideT <= 0 && !this.still.matches ? (1 - p.ads * 0.85) * Math.min(1, speed / 7) : 0;
    this.gait += (speed * dt * Math.PI) / 2.7;
    this.bob = lerp(this.bob, walk, damp(9, dt));
    const step = Math.sin(this.gait) * this.bob;
    const breath = this.still.matches ? 0 : Math.sin(this.sim.time * 1.7) * 0.0012 * (1 - p.ads * 0.7);

    const { optic } = this.six.antitank;
    const sh = this.trauma * this.trauma;
    const t = this.sim.time * 38;
    c.position.set(p.x + Math.sin(t * 0.91) * sh * 0.05 + Math.cos(i.yaw) * step * 0.03, this.eyeY - this.kneel + Math.sin(t * 1.19 + 1) * sh * 0.06 - Math.abs(step) * 0.05 + breath, p.z - Math.sin(i.yaw) * step * 0.03);
    c.rotation.set(
      lerp(i.pitch, gaze, Math.min(1, this.kneel * 1.3)) + this.punch + (optic?.kick ?? 0) + Math.sin(t * 1.1) * sh * 0.05,
      i.yaw + Math.sin(t * 0.83 + 2) * sh * 0.04,
      this.roll + this.tilt + Math.sin(t * 1.27 + 4) * sh * 0.06 + step * 0.006,
      'YXZ',
    );

    // 창틀을 짚을 때 내려다보며 한쪽 어깨를 기울인다
    const grip = (this.sim.vault?.grip ?? 0) * (this.still.matches ? 0.4 : 1);
    c.rotation.x -= grip * 0.3;
    c.rotation.z += grip * 0.07;

    const g = p.loadout.def;
    const k = smooth(0, 1, p.ads);
    const running = i.sprint && speed > 6 && p.ads < 0.1;
    // 미끄러지면 시야가 넓어지고, 그대로 뛰면 한 번 더 벌어졌다가 착지하며 돌아온다
    const rush = p.slideJumpAir ? (this.still.matches ? 13 : 17) : p.slideT > 0 ? 13 : running ? 6 : 0;
    const deep = optic ? (Math.atan(Math.tan((BASE_FOV * Math.PI) / 360) / optic.zoom) * 360) / Math.PI : g.adsFov;
    const base = lerp(BASE_FOV + rush, deep, k);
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
        // 시가전의 높은 곳은 철교뿐이다
        this.sound.step(run, p.y > 3 && this.mode === 'city');
        if (run) this.fx.emit({ x: p.x, y: p.y + 0.08, z: p.z, vy: 0.4, life: 0.6, size: 0.3, grow: 1.5, color: 0xc7a87c, alpha: 0.22, drag: 2 });
      }
    }
    // 프레임이 낮아도 같은 양이 인다
    const grit = Math.max(1, Math.round(dt * 60));
    if (p.slideT > 0) {
      for (let i = 0; i < grit; i++) {
        this.kick(p, 1.2 + Math.random() * 0.7, 0.7, 0.8, { y: 0.08, vy: 0.6, life: 0.5, size: 0.3, grow: 1.6, color: 0xcbad80, alpha: 0.34, drag: 1.5 });
        // 단단한 바닥에서는 불티가 튄다
        if (HARD.includes(this.mode)) this.kick(p, 1.3, 0.5, 1, { y: 0.05, vy: 1 + Math.random() * 1.8, life: 0.35, size: 0.05, color: 0xffb860, add: 1, gravity: 9 });
      }
    } else if (p.slideJumpAir) {
      for (let i = 0; i < grit; i++) this.kick(p, 1.8, 1.1, 0.35, { y: 0.1 + Math.random() * 0.5, vy: 0.1, life: 0.4, size: 0.2, grow: 1.4, color: 0xcbad80, alpha: 0.26, drag: 2 });
    } else if (this.sliding && p.grounded && !this.still.matches) {
      // 미끄러짐이 끝나 일어서는 순간
      this.trauma = Math.max(this.trauma, 0.24);
      this.punch += 0.012;
    }
    this.sliding = p.slideT > 0;
    // 점령 진행음
    const zone = this.sim.points.find((q) => q.capturing && Math.hypot(q.x - p.x, q.z - p.z) <= q.r);
    this.capTick = zone ? this.capTick + dt : 0;
    if (zone && this.capTick > 0.75) {
      this.capTick = 0;
      this.sound.tick(zone.capturing === 'ally');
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

  /** 지도의 붉은 점과 머리 위 표시. 앉아서 쏘는 자리에서는 보병 전장이 멈춰 있어 없다. */
  private threats(): { dots: Dot[]; markers: Marker[]; pips: Pip[] } {
    const { sim, camera: c } = this;
    if (sim.demo || this.cinema || this.manned) return { dots: [], markers: [], pips: [] };
    const { dots, seen } = scan(sim);
    // 표식해 둔 보초는 보이지 않을 때도 지도에 남는다
    for (const d of this.six.ops.peak?.dots() ?? []) if (!dots.some((q) => q.id === d.id)) dots.push(d);
    const project = (at: Vec3) => {
      const depth = -v1.set(at.x, at.y, at.z).applyMatrix4(c.matrixWorldInverse).z;
      v1.applyMatrix4(c.projectionMatrix);
      return toScreen(v1.x, v1.y, depth, innerWidth, innerHeight);
    };
    // 드론의 눈으로 보는 동안에는 몸의 눈과 화면이 달라 머리 위 표시를 세우지 않는다
    return { dots, markers: this.piloting ? [] : markersOf(seen, project), pips: this.six.ops.trench.pips() };
  }

  /** 떠다니는 먼지, 불씨, 연기 기둥 */
  private ambient(dt: number): void {
    const c = this.camera.position;
    const rnd = (a: number): number => (Math.random() * 2 - 1) * a;
    this.emitT += dt;
    if (this.emitT < 0.11) return;
    this.emitT = 0;
    const dawn = this.mode === 'landing';
    this.sound.waves(dawn ? this.shore.swell : null, 1 - smooth(10, 90, c.x - SHORE));
    if (dawn && !this.six.manned) this.haze(rnd);
    const { rain, mist } = this.env;
    // 중계기: 깜빡이는 붉은 등, 부서지면 연기
    for (const { alive, def: j } of this.sim.jammers) {
      if (!alive) this.fx.emit({ x: j.x + rnd(0.4), y: 0.9, z: j.z + rnd(0.4), vx: 0.2, vy: 1.4, vz: rnd(0.2), life: 3, size: 0.6, grow: 1.4, color: 0x3c3638, alpha: 0.35 });
      else if (this.sim.time % 1.2 < 0.7) this.fx.emit({ x: j.x, y: LAMP_Y, z: j.z, life: 0.24, size: 0.75, color: 0xff2a18, add: 1 });
    }
    // 비가 오면 먼지가 가라앉는다
    for (let i = 0; i < (rain || this.six.manned ? 0 : 2); i++) {
      this.fx.emit({ x: c.x + rnd(11), y: Math.max(0.3, c.y + rnd(4)), z: c.z + rnd(11), vx: 0.5 + rnd(0.3), vy: rnd(0.16), vz: rnd(0.3), life: 4 + Math.random() * 2, size: 0.045, color: 0xffd08a, alpha: mist ? 0.2 : 0.55, add: 1 });
    }
    // 전차 전선의 연기는 FrontView가 그린다
    for (const s of this.six.manned ? [] : this.layout.smokes) {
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

  /** 해안의 연기: 모래밭을 가로지르는 연막과 부서진 토치카 */
  private haze(rnd: (a: number) => number): void {
    // shortcut: 이 연막은 배경이라 봇의 시야를 막지 않는다(막는 것은 던진 연막탄뿐), 규칙으로 쓰려면 sim.smoke.add로 구름을 놓는다
    if (this.shore.smoking) {
      for (const z of [-15, 14]) {
        this.fx.emit({ x: -18 + rnd(1.5), y: 0.6, z: z + rnd(6), vx: -0.7, vy: 0.35, vz: rnd(0.5), life: 7, size: 2.6, grow: 0.95, color: Math.random() < 0.5 ? 0xd9d4cc : 0xc4beb6, alpha: 0.6 });
      }
    }
    for (const { alive, def } of this.sim.pillboxes) {
      if (alive || Math.random() > 0.5) continue;
      this.fx.emit({ x: def.x + rnd(0.4), y: def.y, z: def.z + rnd(1.4), vx: -0.3, vy: 1.5, vz: rnd(0.2), life: 3.6, size: 0.8, grow: 1.5, color: 0x3c3638, alpha: 0.4 });
    }
  }

  distPan(x: number, y: number, z: number): [number, number] {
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
        // 불에 데는 피해는 0.25초마다 들어온다. 총알처럼 알리면 화면이 떨린다.
        if (e.by === me && e.victim !== me && (e.cause !== 'fire' || e.lethal)) {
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
        if (e.victim !== me) fx.gear(e.victim.x, e.victim.y + 1.15, e.victim.z, e.victim.y, gearColors(e.victim.team));
        if (!live) break;
        hud.kill(e.by, e.victim, e.head, e.cause);
        if (e.by === me && e.victim !== me) {
          hud.confirm(e.victim, e.head);
          sound.kill(e.head);
          sound.ping();
        }
        if (e.victim === me) {
          this.showOrders(false);
          // 쓰러지면 곧 끝나는 막에서는 배치 화면 대신 실패 카드가 뜬다
          if (sim.winner) break;
          hud.killedBy(e.by, e.cause);
          hud.openSpawn();
          sim.openSpawnSelect();
          this.ghostA = me.yaw;
          this.input.clear();
          this.input.unlock();
        }
        break;
      case 'streak':
        hud.streak(e.count);
        if (e.count >= 2) sound.streak(e.count);
        break;
      case 'winstreak':
        sound.winstreak();
        break;
      case 'order':
        sound.order();
        break;
      case 'drone':
        sound.drone(e.on);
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
      case 'point': {
        if (!live) break;
        const id = e.point.id;
        if (e.ev.kind === 'captured') {
          const ours = e.ev.team === 'ally';
          hud.banner(ours ? `${id} 거점 점령!` : `적이 ${id} 거점을 점령했습니다`, e.ev.team);
          if (ours) sound.captured();
          else sound.lost();
        } else if (e.ev.team === 'ally') {
          hud.banner(`${id} 거점 상실`, 'enemy');
          sound.lost();
        } else {
          hud.banner(`${id} 거점 중립화`, 'neutral');
          sound.neutralized();
        }
        break;
      }
      case 'stage':
        if (e.done) break;
        hud.banner(sim.goalMet ? `${STAGES[e.stage - 2]!.place} 확보!` : `${STAGES[e.stage - 2]!.place} 확보! ${STAGES[e.stage - 1]!.place}로 전진`, 'ally');
        break;
      case 'suppress':
      case 'pillshot': {
        if (e.t === 'suppress') this.splat(e.impact);
        const { x, y, z } = e.box.def;
        const [d, pan] = this.distPan(x, y, z);
        this.shore.cue('pillbox');
        if (live) sound.pillbox(d, pan);
        v1.set(x, y, z);
        fx.muzzle(v1, 1.4, d < 30 ? 20 : 0);
        fx.tracerLine(v1, e.impact, 0xffa04a);
        fx.impact(e.impact.x, e.impact.y, e.impact.z, e.impact.nx, e.impact.ny, e.impact.nz, e.impact.kind);
        break;
      }
      case 'pillbox': {
        const { x, y, z } = e.box.def;
        if (e.by === me) hud.hit(false, e.broke);
        if (!e.broke) break;
        fx.explosion(x, y, z, false, true);
        if (!live) break;
        const [d, pan] = this.distPan(x, y, z);
        sound.explosion(d, pan, true);
        this.trauma = Math.min(1, this.trauma + clamp(1 - d / 48, 0, 1));
        hud.banner('토치카 파괴!', 'ally');
        break;
      }
      case 'pinned':
        this.trauma = Math.max(this.trauma, 0.3);
        break;
      case 'jammer': {
        const { x, z } = e.jammer.def;
        if (e.by === me) hud.hit(false, e.broke);
        if (!e.broke) break;
        fx.explosion(x, 1.4, z, true, false);
        const [d, pan] = this.distPan(x, 1.4, z);
        sound.explosion(d, pan);
        this.trauma = Math.min(1, this.trauma + clamp(1 - d / 38, 0, 1));
        const left = sim.jammers.filter((j) => j.alive).length;
        hud.banner(left ? `차단 중계기 파괴! 남은 ${left}기` : '전파 방해가 걷혔습니다', 'ally');
        break;
      }
      case 'uplink':
        hud.banner(e.done ? '지원 요청 송신 완료!' : '송신 시작. 관측소를 지키세요', 'ally');
        if (e.done) sound.captured();
        else sound.order();
        break;
      case 'wire':
        sound.land();
        this.trauma = Math.max(this.trauma, 0.25);
        break;
      case 'explosion': {
        // 드럼통은 중심이 허리 높이라 그만큼 내려서 바닥 여부를 본다
        const floor = e.big ? e.y - 0.45 : e.y;
        fx.explosion(e.x, floor, e.z, floor - (sim.solids.land?.height(e.x, e.z) ?? 0) < 0.4 || Math.abs(floor - (this.mode === 'landing' ? CLIFF.y : 4)) < 0.3, e.big);
        const [d, pan] = this.distPan(e.x, e.y, e.z);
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
        // 떨어진 속도만큼 시점이 내려앉았다 올라오고 먼지가 인다
        if (!this.still.matches) this.eyeY -= Math.min(0.24, e.speed * 0.024);
        this.puff(me, Math.min(22, Math.round(e.speed * (e.leapt ? 3 : 1.6))), e.leapt ? 2.6 : 1.5);
        sound.land(e.speed * (e.leapt ? 1.25 : 1));
        break;
      case 'vault':
        sound.slide();
        return sound.thud(3, 0);
      case 'slidejump':
        if (!this.still.matches) this.trauma = Math.max(this.trauma, 0.34);
        this.puff(me, 14, 2);
        sound.slidejump();
        break;
      case 'end':
        if (this.tide.active) this.tide.ended(e.winner === 'ally');
        else this.finish(e.winner === 'ally');
        break;
      case 'reload':
        sound.reload(me.loadout.def.id, me.loadout.def.reload);
        break;
      case 'switch':
        sound.swap();
        break;
      case 'smoke':
        if (e.pop) return sound.smokePop(...this.distPan(e.at.x, e.at.y, e.at.z));
        sound.smokeThrow();
        return this.vm.threw();
      case 'throw':
        sound.throwIt();
        this.vm.threw();
        break;
      case 'flash': {
        const { x, y, z } = e.at;
        if (e.ev === 'throw') {
          sound.throwIt();
          return this.vm.threw();
        }
        const [d, pan] = this.distPan(x, y, z);
        const k = live && me.alive ? sim.flash.blindAt(sim.eye(me)) : 0;
        fx.dazzle(x, y, z);
        hud.dazzle(live ? Math.max(0.2, k) : 0);
        return sound.flashBang(d, pan, k);
      }
      case 'fire':
        if (e.ev === 'ignite') {
          sound.throwIt();
          return this.vm.threw();
        }
        if (e.ev === 'pop') sound.ignite(...this.distPan(e.at.x, e.at.y, e.at.z));
        return;
      case 'dry':
      case 'jump':
      case 'slide':
      case 'bounce':
        sound[e.t]();
        break;
      case 'reloaded':
      case 'lob':
        break;
    }
  }

  /** 가는 쪽 발 앞에서 일어 함께 밀려가는 먼지. 발밑에서 일면 1인칭 시야에 들지 않는다. */
  private kick(p: Body, ahead: number, side: number, keep: number, e: Omit<Emit, 'x' | 'z'>): void {
    const v = Math.hypot(p.vx, p.vz) || 1;
    const [dx, dz] = [p.vx / v, p.vz / v];
    const off = (Math.random() * 2 - 1) * side;
    this.fx.emit({ ...e, x: p.x + dx * ahead - dz * off, y: p.y + e.y, z: p.z + dz * ahead + dx * off, vx: p.vx * keep - dz * off, vz: p.vz * keep + dx * off });
  }

  /** 디딘 자리에서 둥글게 퍼지는 먼지. 선 눈높이에서 보이는 바닥은 1.8m 앞부터다. */
  private puff(p: Body, n: number, speed: number): void {
    for (let i = 0; i < n; i++) {
      const a = Math.random() * 6.28;
      const [x, z] = [Math.cos(a), Math.sin(a)];
      this.fx.emit({ x: p.x + x * 1.8, y: p.y + 0.08, z: p.z + z * 1.8, vx: p.vx * 0.95 + x * speed, vy: 0.5 + Math.random() * 0.6, vz: p.vz * 0.95 + z * speed, life: 0.55 + Math.random() * 0.25, size: 0.32, grow: 1.7, color: 0xc7a87c, alpha: 0.38, drag: 1 });
    }
  }

  /** 빗나간 기관총탄: 물에서는 물방울, 모래에서는 모래가 튄다 */
  splat({ x, y, z }: Vec3): void {
    const water = x < SHORE;
    const rnd = (a: number): number => (Math.random() * 2 - 1) * a;
    for (let i = 0; i < 6; i++) {
      this.fx.emit({ x: x + rnd(0.1), y: y + 0.05, z: z + rnd(0.1), vx: rnd(0.7), vy: 2.6 + Math.random() * 3.4, vz: rnd(0.7), life: 0.55 + Math.random() * 0.25, size: 0.09 + Math.random() * 0.09, grow: 0.6, color: water ? 0xe8f2f4 : 0xc6a873, alpha: 0.8, gravity: 11 });
    }
    if (!this.sim.demo) this.sound.splat(water, ...this.distPan(x, y, z));
  }

  /** 가까운 폭발: 렌즈 번짐 + 눈앞에 쏟아지는 흙먼지. 코앞이면 화면이 겹치고 귀가 먹먹해진다. */
  shower(k: number): void {
    if (k <= 0) return;
    const hard = clamp((k - 0.4) / 0.6, 0, 1);
    if (hard) {
      this.sound.stun(hard);
      if (!this.still.matches) this.post.shock = Math.max(this.post.shock, hard);
    }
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
    // 내 눈에 보이는 적이 쏘면 화염과 예광탄을 키워 어디서 쏘는지 알린다
    const { sim } = this;
    const seen = live && who.team === 'enemy' && sim.player.alive && inView(sim, sim.eye(sim.player), sim.eye(who));
    const near = from.distanceTo(this.camera.position) < (seen ? 40 : 26);
    if (mine) fx.muzzle(from, 0, who.loadout.slot.fitted === 'suppressor' ? 5 : e.weapon === 'smg' ? 22 : 34);
    else fx.muzzle(from, (e.weapon === 'shotgun' ? 1.5 : e.weapon === 'smg' ? 0.8 : 1.05) * (seen ? 1.7 : 1), near ? 20 : 0, seen ? 0.09 : undefined);
    const col = who.team === 'ally' ? 0xffd884 : seen ? 0xffa070 : 0xff8a58;
    e.impacts.forEach((q, i) => {
      if (i % 2 === 0) fx.tracerLine(from, q, col, seen ? 1.9 : 1);
      fx.impact(q.x, q.y, q.z, q.nx, q.ny, q.nz, q.kind);
    });
  }

  /** 이번 보병 막을 이긴 것으로 끝낸다 (자동 검증용) */
  winAct(): void {
    this.skipLanding();
    this.sim.completeAct();
    // 다음 걸음의 판정이 승리를 한 번 더 알리지 않게 승자를 적어 둔다
    this.sim.winner = 'ally';
    this.finish(true);
  }
  private finish(win: boolean): void {
    if (this.six.finish(win)) return;
    const { sim } = this;
    this.setPhase('ended');
    this.report = makeReport(win, sim, this.record);
    $('again').textContent = !sim.act ? '다시 시작' : win ? '제1막부터 다시' : '이 막 다시 시작';
    if (win && sim.act) {
      this.opened.push(...clearAct(this.progress, sim.act));
      this.saveProgress();
      this.debriefing = true;
      this.campaign.openDebrief(sim.act, this.report, sim.time, this.opened);
      // 최종 리포트는 디브리프를 덮은 뒤에 나온다
      this.report = null;
    } else this.story.ending(this.report);
    if (win) this.sound.win();
    else this.sound.lose();
  }

  /** 자동 검증용 상태 (README 참고) */
  getState() {
    const { sim } = this;
    const { player: p, soldiers, points, tickets, covers } = sim;
    const bots = soldiers.filter((s) => s.brain);
    const alive = covers.filter((c) => !c.broken);
    const streak = sim.streak.at(sim.time);
    const nade = sim.incoming();
    const hits = this.hud.arcs.list
      .map((a) => ({ angleDeg: Math.round(bearing(p.yaw, a.x - p.x, a.z - p.z)), ttl: Math.max(0, ARC_TIME - (sim.time - a.at)), heavy: a.heavy }))
      .filter((a) => a.ttl > 0);
    const hit = hits.at(-1);
    return {
      phase: this.phase,
      mode: this.mode,
      /** 타이틀의 네 단추와 그 아래에 펼친 화면 */
      title: this.title.state(),
      /** 방 코드 멀티플레이. 창이 닫혀 있으면 null. */
      mp: this.mp.state(),
      fullscreen: fullscreen.state(),
      landing: { ...this.landing.state(), ...this.beach.state(), wave: this.world.coast?.wave.counts ?? { boats: 0, lst: 0, farShips: 0, splashes: 0, smoke: 0 }, assault: this.world.coast?.wave.assault ?? NO_ASSAULT, rush: this.boat.rushState() },
      landingAct: this.boat.act.state(),
      /** 접안 시네마틱(cinema)과 해변 돌파 임무(op). 임무는 자유 모드의 해안에서만 있다. */
      landingOp: this.landfall.state(),
      /** 헬기 레펠 강하(ropeOp)와 이번 판에 고른 해안 진입 방식 */
      ropeOp: this.ropefront.state(),
      insertion: this.insertion,
      airlift: this.airlift.state(),
      /** 화면 아래의 키 안내와 첫 진입 팁 */
      guide: this.guide.state(),
      vault: this.vaultState(),
      // campaign12 아래의 것과 같다. 하늘 막의 상태를 바로 읽는 검증 도구를 위한 지름길이다.
      airdrop: this.six.airdrop.state(),
      bomber: this.six.bomber.state(),
      drop: this.six.drop.state(),
      frontline: sim.front && {
        stage: sim.front.stage, name: STAGES[sim.front.stage - 1]!.label, stages: sim.front.stages(),
        allySpawn: { x: sim.bases.ally.x, z: sim.bases.ally.z }, enemySpawn: { x: sim.bases.enemy.x, z: sim.bases.enemy.z },
      },
      pillboxes: sim.pillboxes.map((b) => ({
        id: b.def.id, alive: b.alive, hp: Math.ceil(b.hp), active: b.active, firing: b.firing,
        angleDeg: Math.round(bearing(p.yaw, b.def.x - p.x, b.def.z - p.z)), inSight: b.inSight,
      })),
      ambient: this.shore.state(this.sound.muted, this.sound.volume),
      player: {
        x: p.x, y: p.y, z: p.z, hp: Math.ceil(p.hp), ammo: p.loadout.slot.mag, reserve: p.loadout.slot.reserve,
        weapon: p.loadout.def.id, ads: p.ads > 0.5, crouching: p.crouch,
        dead: !p.alive, respawnRemaining: p.alive ? 0 : Math.max(0, p.respawnT), weaponName: p.loadout.def.name,
        attachment: sim.attachment,
        moving: p.alive && Math.hypot(p.vx, p.vz) > 0.5, yaw: p.yaw, pitch: p.pitch, kills: p.kills, deaths: p.deaths, grenades: sim.grenadeCount,
      },
      spawn: {
        open: !sim.demo && !p.alive,
        options: sim.spawnOptions().map(({ id, owned, selectable, selected }) => ({ id, owned, selectable, selected })),
        remaining: p.alive ? 0 : Math.max(0, p.respawnT),
      },
      destructibles: { total: covers.length, alive: alive.length, destroyed: covers.length - alive.length, barrelsAlive: alive.filter((c) => c.def.kind === 'barrel').length },
      killstreak: { count: streak, label: streak ? streakLabel(streak) : '', run: sim.run, badge: winLabel(sim.run) },
      squad: { order: sim.order && { ...sim.order }, members: squadOf(sim), panelOpen: this.panels.ordering },
      drone: {
        charge: sim.drone.charge, ready: sim.drone.ready, active: sim.drone.active, remaining: sim.drone.remaining,
        scans: sim.drone.scans(soldiers).map(({ x, z }) => ({ x, z })),
      },
      attachments: { ...this.fitting },
      stealth: { exposed: sim.exposed, lastNoiseAt: sim.noise && { ...sim.noise }, noiseRadius: p.loadout.def.noise },
      feel: {
        // 순간 값이라, 마지막으로 건 히트스톱의 길이를 1초 동안 남긴다
        hitstopMs: this.hitstop.since < 1000 ? this.hitstop.last : 0, hitstopLeft: this.hitstop.left,
        shake: this.trauma, recoil: ((this.recover + this.punch) * 180) / Math.PI,
      },
      visual: this.visualState(),
      hudStress: this.hud.stressed,
      environment: { preset: this.envId, rain: this.env.rain, fog: this.env.fog, sky: this.env.label },
      scoreboard: { open: this.panels.scoring, ...makeScoreboard(sim, this.record) },
      aimAssist: { enabled: this.assistOn, targetAngle: this.aim ? this.aim.angle : null },
      touch: { autoFire: this.autoFire && this.input.touch, shooting: this.shooting, armsOpen: this.panels.arming },
      // 방금 맞은 방향이 우선, 없으면 날아오는 적 수류탄
      incoming: hit
        ? { kind: 'hit' as const, angleDeg: hit.angleDeg, ttl: hit.ttl }
        : nade ? { kind: 'grenade' as const, angleDeg: Math.round(nade.angleDeg), ttl: nade.ttl } : null,
      hits,
      move: {
        grounded: p.grounded, y: p.y, vy: p.vy, speed: Math.hypot(p.vx, p.vz), fov: this.camera.fov, crouch: p.crouch,
        slideT: p.slideT, slideCd: p.slideCd, slideJumpCd: p.slideJumpCd, slideJumpAir: p.slideJumpAir, slideJumpBonus: p.slideJumpBonus,
      },
      threat: { ...this.threats(), hitArcs: hits },
      botGrenades: {
        active: sim.grenades.filter((g) => g.by.brain).length, warning: !!nade,
        threat: nade && { angleDeg: Math.round(nade.angleDeg), ttl: nade.ttl, dist: nade.dist },
      },
      render: { ...this.stats },
      /** 최근 2초의 성능 (README 참고) */
      perf: this.perf(),
      layout: hudLayout(),
      weapons: p.loadout.slots.map((s) => s.def.id),
      tickets: { ally: Math.ceil(tickets.ally), enemy: Math.ceil(tickets.enemy) },
      points: points.map((q) => ({ id: q.id, owner: q.owner, progress: Math.abs(q.value), contested: q.contested })),
      bots: {
        ally: bots.filter((s) => s.team === 'ally').length,
        enemy: bots.filter((s) => s.team === 'enemy').length,
        alive: bots.filter((s) => s.alive).length,
      },
      fps: Math.round(this.fps),
      story: this.storyState(),
      campaign: this.campaignState(),
      multiview: this.tide.state(),
      smoke: this.smokeState(),
      throwables: this.throwState(),
      flash: this.flashState(),
      antitank: this.six.antitank.state(),
      cqb: this.bunker.state(),
      ct: this.six.ops.ct.ctState(),
      mountain: this.six.ops.mountain(),
      halo: this.six.ops.halo(),
      way: this.six.ops.way(),
      mount: this.six.ops.mount(),
      special: this.six.ops.state(),
      strike: this.six.ops.strike.state(),
      defense: this.six.ops.defense.state(),
      modern: this.six.modern.state(),
      naval: this.six.navy.state(),
      airdef: this.six.air.state(),
      trench: this.six.ops.trench.defense(),
      trenchwar: this.six.ops.trench.war(),
      slat: this.six.antitank.slat(),
      cuas: this.six.ops.trench.cuasState(),
      graphics: graphics.state(),
      campaign6: this.six.state6(),
      campaign10: this.six.state10(),
      campaign12: this.six.state(),
      assault: { time: sim.time, surging: sim.surging, sheltered: sim.sheltered, garrison: bots.filter((s) => s.garrison && s.alive).length, pinnedAgo: sim.time - sim.pinnedAt < 99 ? sim.time - sim.pinnedAt : null },
    };
  }
  private visualState() {
    const { status, source } = this.hdri;
    return {
      hdri: { loaded: status === 'ready', using: source === 'hdri', source },
      ibl: !!this.world.scene.environment, toneMapping: 'ACESFilmic' as const,
      grading: gradingState(this.look ?? LOOKS[this.env.id], this.post.enabled),
    };
  }
  /** 연막: 구름 목록과, 가장 가까운 적의 눈에 비친 플레이어의 시야·명중 배율 */
  private smokeState() {
    const { sim } = this;
    const { conceal, sight, aim } = sim.smokeView(this.six.watcher ?? undefined);
    return {
      count: sim.smokeCount, flying: sim.smoke.cans.length,
      clouds: sim.smoke.clouds.map((c) => ({ x: r2(c.x), y: r2(c.y), z: r2(c.z), radius: r2(cloudRadius(c)), age: r2(c.age), life: r2(c.life), density: r2(cloudDensity(c)) })),
      playerInSmoke: conceal > 0, playerConceal: r2(conceal), enemySightMult: r2(sight), enemyAccuracyMult: r2(aim),
    };
  }
  /** 고른 투척무기와 남은 수, 타는 바닥, 아직 눈이 먼 자리 */
  private throwState() {
    const { sim } = this;
    const spot = ({ x, z, r, life, age }: { x: number; z: number; r: number; life: number; age: number }) => ({ x: r2(x), z: r2(z), r: r2(r), life: r2(life), age: r2(age) });
    return {
      selected: sim.throwable, label: THROWABLES[sim.throwable].label, wheelOpen: this.wheelT > 0,
      counts: { ...sim.throwCounts }, cooldown: r2(sim.cooldownOf(sim.throwable)),
      fires: sim.fire.zones.map(spot), flashes: sim.flash.flashes.map(spot),
    };
  }
  /** 섬광: 가장 가까운 적의 눈이 본 시야·명중 배율 */
  private flashState() {
    const { sim } = this;
    const { sight, aim } = sim.flashView(this.six.watcher ?? undefined);
    return { active: !sim.flash.idle, count: sim.flashCount, enemySightMult: r2(sight), enemyAccuracyMult: r2(aim) };
  }
  /** 전투 밖에서는 이어서 할 막의 정보다 */
  private campaignState() {
    const { sim, progress: p, campaign: ui } = this;
    const fighting = !!sim.act && !this.tide.active;
    const act = (fighting && sim.act) || p.act;
    const { id, title } = actOf(act);
    return {
      active: fighting, act, actId: id, title,
      objectives: objectives(act, fighting ? sim : null).map((o) => ({ id: o.id, label: o.label, done: o.done, progress: o.progress, ...(o.optional && { optional: true }) })),
      dialogue: this.talk.state(),
      jammers: sim.jammers.map((j) => ({ id: j.def.id, alive: j.alive, hp: Math.ceil(j.hp), destroyed: !j.alive, x: j.def.x, z: j.def.z })),
      jamming: sim.jam,
      uplink: sim.uplink.state(),
      cleared: [...p.cleared],
      scenes: [...p.scenes],
      journal: { unlocked: p.journal.length, total: JOURNAL.length, ids: [...p.journal], open: ui.journalOpen, tab: ui.tab },
      brief: { open: ui.briefOpen, act: ui.act },
      debrief: { open: ui.debriefOpen, unlocked: [...this.opened] },
    };
  }
  private storyState() {
    const { briefing: b, radio, story } = this;
    const { cut } = b.at();
    const toast = (t: Radio['current']) => t && { kind: t.kind, by: t.by, team: t.team, text: t.text };
    return {
      version: APP_VERSION,
      briefing: { active: this.phase === 'briefing', state: b.state, cut: cut + 1, cuts: b.cuts.length, elapsed: b.time, duration: b.sec, title: b.cuts[cut]!.title, subtitle: b.typed() },
      codex: { open: story.codexOpen, tab: story.tab },
      radio: { current: this.phase === 'playing' || this.phase === 'paused' ? toast(radio.current) : null, last: toast(radio.last), queued: radio.queue.length },
      ending: this.phase === 'ended' ? this.report : null,
    };
  }

  /**
   * 자동 검증용 조작 (README 참고). 매치 중에만 동작하고, 화면 상태는 다음 프레임에 반영된다.
   * 느린 소프트웨어 렌더러에서도 같은 결과가 나오도록 규칙(Sim)을 직접 움직인다.
   */
  readonly debug = {
    /** 멀티플레이의 상태와 훅. __IRONFRONT__.mpDebug와 같은 것이다. */
    mpState: () => this.mp.state(),
    mpDebug: () => this.mp.debug,
    /** 협동 캠페인의 한 막을 방 없이 혼자 연다. 제2전역은 제 페이지로 옮겨 간다. */
    coopSoloStart: (arc: ArcId, act: number): boolean => this.mp.startSolo(arc, act, (n) => {
      if (arc === 'lastlight') return this.six.start(n - 1, false);
      location.assign(`normandy/#coop=${n}`);
      return true;
    }),
    /** 연막탄을 보는 쪽으로 던진다 */
    throwSmoke: (): boolean => this.onFoot && this.sim.throwSmoke(),
    /** 가장 최근에 던진 연막탄을 바로 터뜨린다 */
    smokePop: (): boolean => {
      const c = this.onFoot ? this.sim.smoke.pop() : null;
      if (c) this.sim.events.push({ t: 'smoke', at: { x: c.x, y: c.y, z: c.z }, pop: true });
      return !!c;
    },
    /** 다 부푼 구름을 바로 놓는다. 반경과 수명을 비우면 보통 연막이다. */
    smokeSet: (x: number, z: number, radius: number = SMOKE.radius, life: number = SMOKE.life): boolean => {
      if (!this.onFoot || ![x, z, radius, life].every(Number.isFinite)) return false;
      this.sim.smoke.add({ x, y: 0, z }, radius, life + SMOKE.rise).age = SMOKE.rise;
      return true;
    },
    smokeClear: (): boolean => {
      this.sim.smoke.clear();
      return true;
    },
    /** 투척무기를 고른다. id를 비우면 지금 고른 것만 알려 준다. */
    throwable: (id?: ThrowableId): ThrowableId => {
      if (isThrowable(id)) this.pickThrowable(id);
      return this.sim.throwable;
    },
    /** 선택 휠을 여닫는다. 비우면 뒤집는다. 지금 열려 있는지를 돌려준다. */
    throwWheel: (open: boolean = this.wheelT <= 0): boolean => this.showWheel(open),
    /** 고른 투척무기를 바로 던진다. 던진 것의 id, 못 던졌으면 false. */
    throwSelected: (): ThrowableId | false => {
      const id = this.sim.throwable;
      if (!this.onFoot || !this.sim.throwSelected()) return false;
      this.showWheel(false);
      return id;
    },
    /** 화염 구역을 바로 놓는다. 타고 있는 구역의 수. */
    spawnFire: (x: number, z: number, r?: number, life?: number): number => {
      const { fire } = this.sim;
      if (this.onFoot && [x, z, r ?? 1, life ?? 1].every(Number.isFinite)) {
        const at = { x, y: 0, z };
        fire.addZone(at, r, life);
        this.sim.events.push({ t: 'fire', ev: 'pop', at });
      }
      return fire.zones.length;
    },
    fireClear: (): boolean => {
      this.sim.fire.clear();
      return true;
    },
    /** 섬광탄을 바로 터뜨린다. 자리를 비우면 플레이어 앞 8m. 남은 섬광의 수. */
    flashPop: (x?: number, z?: number): number => {
      const { sim } = this;
      const { player: p, flash } = sim;
      const at = { x: x ?? p.x - Math.sin(p.yaw) * 8, y: 0.2, z: z ?? p.z - Math.cos(p.yaw) * 8 };
      if (this.onFoot && Number.isFinite(at.x) && Number.isFinite(at.z)) {
        flash.pop(at);
        sim.events.push({ t: 'flash', ev: 'pop', at });
      }
      return flash.flashes.length;
    },
    /** 타이틀에서 모드를 고른다 */
    setMode: (mode: Mode): boolean => readMode(mode) === mode && this.setMode(mode),
    /** 바로 매치를 시작한다. 모드를 비우면 시가전이다. */
    startMatch: (mode: Mode = 'city'): boolean => {
      if (readMode(mode) !== mode) return false;
      this.startMatch(mode);
      return true;
    },
    skipLanding: (): boolean => this.skipLanding(),
    /** 접안 시네마틱(0~22초)을 그 초로 옮긴다. 진행 중일 때만 된다. */
    landfallSeek: (sec: number): boolean => this.landfall.seek(sec),
    /** 헬기 레펠 강하(0~10초)를 그 초로 옮긴다. 강하가 도는 중일 때만 된다. */
    ropeSeek: (sec: number): boolean => this.ropefront.seek(sec),
    /** 옛 진입 방식 창을 연다 */
    insertPick: (): void => this.openInsertPick(),
    /** 해안 상륙작전을 고른 진입 방식으로 바로 시작한다. heli면 헬기 레펠부터. */
    insertionStart: (how: 'craft' | 'heli' = 'craft'): boolean => {
      if (readMode(this.mode) !== 'landing' && !this.setMode('landing')) return false;
      this.startMatch('landing', 0, true, how);
      return true;
    },
    /** 해변 돌파의 지금 단계를 바로 끝낸다. 자유 모드의 해안에서만 된다. */
    landopAdvance: (): boolean => this.landfall.advance(),
    /** 투하 드론을 바로 부른다 */
    landopDrone: (): boolean => this.onFoot && !!this.landfall.op?.scramble(),
    /** 옛 상륙 대본(90초)을 그 초로 옮긴다. 대본이 흐를 때만 된다. */
    landingSeek: (sec: number): boolean => this.phase === 'playing' && this.boat.seek(sec),
    /** 지금 열린 펌프 창을 성공(기본)이나 실패로 판정한다. 열린 창이 없으면 false. */
    landingQte: (ok = true): boolean => this.boat.judge(ok),
    /** 숙이기를 켜고 끈다. 비우면 뒤집는다. */
    landingDuck: (on?: boolean): boolean => this.boat.duck(on),
    /** 상륙정의 선체 내구도(0~100)를 정한다. 바다를 건너는 중일 때만 된다. */
    landingHull: (n: number): boolean => this.boat.offshore && this.boat.wound(n),
    /** 뱃전을 뚫는다. 펌프 박자 세 번이면 막힌다. */
    landingBreach: (): boolean => this.boat.offshore && this.boat.tear(),
    /** 램프 앞의 탄막을 다시 켠다. 상륙이 끝난 해안에서만 된다. */
    landingStorm: (): boolean => {
      if (this.phase !== 'playing' || this.mode !== 'landing' || this.landing.active) return false;
      this.boat.ashore();
      return this.boat.storm.active;
    },
    /** 포탄 한 발. 자리를 비우면 바다 어딘가에 떨어진다. */
    triggerShell: (x?: number, z?: number) => {
      if (this.mode !== 'landing') return null;
      const at = this.shore.shell(this.rng, x, z);
      this.shell(at.x, at.z);
      return at;
    },
    /** 토치카를 켜고 끈다. active를 비우면 뒤집는다. 부서진 토치카는 되살아나지 않는다. */
    setPillbox: (id: string, active?: boolean): boolean => {
      const b = this.sim.pillboxes.find((q) => q.def.id === id);
      if (!b?.alive) return false;
      b.active = active ?? !b.active;
      return true;
    },
    /** 토치카를 부순다. id를 비우면 살아 있는 첫 토치카다. */
    destroyPillbox: (id?: string): boolean => {
      const b = this.sim.pillboxes.find((q) => q.alive && (!id || q.def.id === id));
      if (this.phase !== 'playing' || !b) return false;
      this.sim.damagePillbox(b, b.hp, this.sim.player, b.def);
      return true;
    },
    /** n단계(비우면 지금 단계)까지의 거점을 바로 점령한다 */
    captureStage: (n?: number): boolean => {
      const f = this.sim.front;
      if (this.phase !== 'playing' || !f || f.done || (n !== undefined && !(n >= f.stage && n <= 3))) return false;
      this.skipLanding();
      this.sim.captureStage(n);
      return true;
    },
    /** n단계(비우면 지금 단계) 거점의 서쪽 끝에 서서 거점을 바라본다 */
    placeAtStage: (n?: number): boolean => {
      const p = this.sim.points[(n ?? this.sim.front?.stage ?? 0) - 1];
      if (!this.sim.front || !p) return false;
      const at = this.nav.nodes[this.nav.nearest({ x: p.x - p.r * 0.6, y: p.y, z: p.z })]!;
      return this.debug.teleport(at.x, at.y, at.z, yawTo(p.x - at.x, p.z - at.z));
    },
    killPlayer: (): boolean => this.debug.hitPlayer(0, 999),
    /** 시선 기준 angleDeg(0 앞, 90 오른쪽) 10m 밖의 적에게 dmg만큼 맞는다 */
    hitPlayer: (angleDeg: number, dmg: number): boolean => {
      const { sim } = this;
      const p = sim.player;
      if (this.phase !== 'playing' || !p.alive) return false;
      this.skipLanding();
      const d = dirFromAngles(p.yaw - (angleDeg * Math.PI) / 180, 0);
      p.spawnAt = -99; // 부활 직후 무적 시간을 건너뛴다
      this.mp.link.aloud(() => sim.damage(p, dmg / BOT_VS_PLAYER, sim.soldiers.find((s) => s.team === 'enemy')!, false, 'rifle', { x: p.x + d.x * 10, y: p.y + 1.2, z: p.z + d.z * 10 }));
      return true;
    },
    /** 플레이어가 일으킨 환경 폭발: 파괴물·봇·플레이어 모두에게 피해 */
    explodeAt: (x: number, y: number, z: number, radius = 7, dmg = 130): boolean => {
      if (this.phase !== 'playing') return false;
      this.sim.explode({ x, y, z }, this.sim.player, 'barrel', { radius, damage: dmg, core: radius * 0.25 });
      return true;
    },
    damageNearestDestructible: (amount: number) => {
      const { sim } = this;
      if (this.phase !== 'playing') return null;
      const gap = (c: (typeof sim.covers)[number]): number => gapTo(sim.eye(sim.player), c.def.solid);
      const c = sim.covers.filter((q) => !q.broken && q.fuse <= 0).sort((a, b) => gap(a) - gap(b))[0];
      if (!c) return null;
      sim.damageCover(c, amount, sim.player, { x: c.def.x, y: c.def.y + 0.5, z: c.def.z });
      return { id: c.id, kind: c.def.kind, hp: c.hp, broken: c.broken, x: c.def.x, y: c.def.y, z: c.def.z };
    },
    /** 가장 가까운 적(보이는 적 우선)의 가슴을 겨눈다 */
    aimAtNearestEnemy: () => {
      const { sim } = this;
      const e = this.nearestEnemy();
      if (!e) return null;
      const o = sim.eye(sim.player);
      const y = e.y + e.height * 0.72;
      const dist = Math.hypot(e.x - o.x, e.z - o.z);
      this.input.state.yaw = yawTo(e.x - o.x, e.z - o.z);
      this.input.state.pitch = Math.atan2(y - o.y, dist);
      return { id: e.id, dist, visible: !blocked(o, { x: e.x, y, z: e.z }, sim.solids) };
    },
    killNearestEnemy: (): boolean => {
      const e = this.nearestEnemy();
      if (e) this.sim.damage(e, 9999, this.sim.player, false, this.sim.player.loadout.def.id);
      return !!e;
    },
    setAimAssist: (on: boolean): void => this.setAssist(on),
    /** 패널 없이 분대에 명령한다. point를 비우면 규칙이 거점을 고른다. */
    squadOrder: (type: OrderType, point?: PointId): boolean => ['follow', 'attack', 'defend'].includes(type) && this.command(type, point),
    /** 드론 게이지를 n만큼 채운다 (기본: 가득) */
    chargeDrone: (n = DRONE_FULL): boolean => {
      if (this.phase !== 'playing') return false;
      this.sim.drone.gain(n);
      return true;
    },
    launchDrone: (): boolean => this.callDrone(),
    /** 부착물을 고르고, 매치 중이면 지금 든 총에도 바로 단다 (탄약은 가득 찬다) */
    setAttachment: (weapon: Fittable, attachment: Attachment | null): boolean => {
      if (!(weapon in this.fitting) || !['scope', 'suppressor', 'extended', null].includes(attachment)) return false;
      this.attach(weapon, attachment);
      if (this.phase !== 'playing') return true;
      this.sim.equip();
      this.sim.player.loadout.refill();
      return true;
    },
    setEnvironment: (preset: EnvId): boolean => {
      if (!Object.hasOwn(ENVIRONMENTS, preset)) return false;
      this.setEnvironment(preset);
      return true;
    },
    /** 배너·전선·수류탄 경고·킬피드·엄폐 게이지를 한꺼번에 띄워 겹침을 본다. 비우면 뒤집는다. 켜져 있는지 돌려준다. */
    hudStress: (on = !this.hud.stressed): boolean => {
      if (this.phase === 'playing' || !on) this.hud.setStress(on, this.sim);
      return this.hud.stressed;
    },
    /** HDRI 하늘과 환경광을 켜고 끈다. 바뀐 뒤 HDRI를 쓰고 있는지 돌려준다(읽지 못했으면 켜도 false). */
    setHDRI: (on: boolean): boolean => {
      const using = this.hdri.set(on);
      this.light();
      return using;
    },
    /** 컬러 그레이딩을 켜고 끈다. 끄면 후처리 없이 원색 그대로 나온다. */
    setGrading: (on: boolean): boolean => (this.post.enabled = on),
    /** 지금 하늘·환경광·노출·톤매핑 값 */
    visual: () => {
      const { scene } = this.world;
      return {
        ...this.visualState(), url: HDRI.url, status: this.hdri.status, preset: this.env.id, sky: this.env.label,
        exposure: this.renderer.toneMappingExposure, acesFilmic: this.renderer.toneMapping === THREE.ACESFilmicToneMapping, iblIntensity: scene.environment ? scene.environmentIntensity : 0,
      };
    },
    /** 미끄러지는 중이면 바로 슬점한다. 미끄러지는 중이 아니면 false. */
    slideJump: (): boolean => this.onFoot && this.sim.slideJump(),
    /** yaw(라디안, 0 = 북쪽 -z)를 주면 시선도 함께 돌린다 */
    teleport: (x: number, y: number, z: number, yaw?: number): boolean => {
      const p = this.sim.player;
      if (this.phase !== 'playing' || !p.alive) return false;
      this.skipLanding();
      Object.assign(p, makeBody(x, y, z));
      this.eyeY = y + 1.6;
      if (yaw !== undefined) Object.assign(this.input.state, { yaw, pitch: 0 });
      return true;
    },
    vaultState: () => this.vaultState(),
    /** 정면의 창문이나 담장을 넘는다 (Space와 같다). 넘을 것이 없으면 false. */
    vault: (): boolean => {
      if (this.phase !== 'playing' || !this.sim.vaultable) return false;
      return (this.input.state.jump = true);
    },
    /** team 소속 봇이 던진 것으로 치는 수류탄을 그 자리에서 떨어뜨린다 */
    spawnGrenadeAt: (x: number, y: number, z: number, team: Team = 'enemy'): boolean => {
      const by = this.sim.soldiers.find((s) => s.brain && s.team === team);
      if (this.phase !== 'playing' || !by) return false;
      this.sim.launch(by, { x, y, z, vx: 0, vy: 0, vz: 0, fuse: GRENADE.fuse });
      return true;
    },
    /** 거점 주인을 즉시 바꾼다 */
    setPoint: (id: 'A' | 'B' | 'C', owner: Owner): void => {
      const q = this.sim.points.find((r) => r.id === id)!;
      q.owner = owner;
      q.value = owner === 'ally' ? 1 : owner === 'enemy' ? -1 : 0;
    },
    /** 타이틀에서 작전 브리핑을 시작한다 */
    startBriefing: (): boolean => this.startBriefing(),
    skipBriefing: (): boolean => this.endBriefing(),
    /** 쿨다운과 대기열을 건너뛰고 무전을 띄운다. 없는 종류면 null. */
    radio: (kind: RadioKind, point: PointId = 'A') => {
      if (this.phase !== 'playing' || !(kind in RADIO)) return null;
      const { by, team, text } = this.radio.force(kind, this.sim.time, point);
      this.sound.radio(team === 'enemy');
      return { kind, by, team, text };
    },
    /** 전투 중이면 일시정지하고 연다 */
    openCodex: (tab?: CodexTab): boolean => {
      if (this.phase === 'briefing') return false;
      this.pause();
      this.story.openCodex(tab);
      return true;
    },
    closeCodex: (): void => this.story.closeCodex(),
    /** 지금 라운드의 기록으로 승리/패배 리포트를 띄우고 매치를 끝낸다 */
    showEnding: (win: boolean): boolean => {
      if ((this.phase !== 'playing' && this.phase !== 'paused') || this.tide.active || this.six.manned) return false;
      this.sim.winner = win ? 'ally' : 'enemy';
      this.finish(win);
      return true;
    },
    /** 브리핑 카드를 건너뛰고 그 막을 바로 시작한다. 비우면 저장된 막이다. */
    startCampaign: (act: ActNo = this.progress.act): boolean => {
      if (!ACTS.some((a) => a.no === act)) return false;
      this.startAct(act, true);
      return true;
    },
    /** 작전 브리핑 카드를 편다. 매치 중이면 타이틀로 나간 뒤 편다. */
    openBrief: (act: ActNo = this.progress.act): boolean => {
      if (!ACTS.some((a) => a.no === act)) return false;
      if (this.phase !== 'title') this.toTitle();
      this.openBrief(act);
      return true;
    },
    closeBrief: (): void => this.campaign.closeBrief(),
    /** 이번 막의 대화 장면을 바로 튼다. id를 비우면 아직 안 나온 첫 장면이다. 튼 장면의 id, 없으면 null. */
    triggerScene: (id?: string): string | null => {
      const { sim, talk } = this;
      const s = SCENES.find((q) => q.act === sim.act && (id ? q.id === id : !talk.played.includes(q.id)));
      if (this.phase !== 'playing' || !s) return null;
      this.skipLanding();
      talk.force(s, sim.time);
      this.hear(s.id);
      return s.id;
    },
    /** 차단 중계기를 부순다. id를 비우면 살아 있는 첫 중계기다. */
    destroyJammer: (id?: string): boolean => {
      const j = this.sim.jammers.find((q) => q.alive && (!id || q.def.id === id));
      if (this.phase !== 'playing' || !j) return false;
      this.sim.damageJammer(j, j.hp, this.sim.player, j.def);
      return true;
    },
    /** 이번 막의 목표를 모두 이루고 디브리프로 넘어간다 */
    completeAct: (): boolean => {
      if (this.phase !== 'playing' || !this.sim.act) return false;
      this.skipLanding();
      this.sim.completeAct();
      return true;
    },
    /** 지금 막을 끝내고 디브리프와 브리핑 없이 다음 막을 바로 시작한다. 3막이면 최종 리포트가 뜬다. */
    advanceAct: (): boolean => {
      const { act } = this.sim;
      if (!act || this.tide.active || this.six.active || (this.phase === 'ended' && !this.debriefing)) return false;
      if (!this.debriefing) this.finish(true);
      if (act === 3) this.leaveDebrief(true);
      else {
        this.debriefing = false;
        this.startAct(this.progress.act, true);
      }
      return true;
    },
    /** 관측소를 점령한 뒤에만 된다 */
    startUplink: (): boolean => this.phase === 'playing' && this.sim.startUplink(),
    /** 전투 중이면 일시정지하고 연다 */
    openJournal: (tab?: JournalTab): boolean => {
      if (this.phase === 'briefing' || (tab && !JOURNAL_TABS.some((t) => t.id === tab))) return false;
      this.pause();
      this.campaign.openJournal(tab);
      return true;
    },
    unlockAllJournal: (): number => {
      unlockAll(this.progress);
      this.saveProgress();
      this.campaign.title();
      return this.progress.journal.length;
    },
    /** 저장된 캠페인 진행을 지운다. 진행 중인 매치는 그대로다. */
    resetCampaign: (): void => this.resetCampaign(),
    /** 다중 시점 상륙전을 그 단계부터 시작한다. 앞 단계는 모두 끝낸 것으로 친다. 비우면 시점 1이다. */
    startMultiview: (phase?: MultiviewPhase): boolean => {
      this.six.leave();
      return this.tide.startAt(phase);
    },
    exitMultiview: (): boolean => {
      if (!this.tide.active) return false;
      this.toTitle();
      return true;
    },
    /** 함포를 겨눈다(라디안). 비우면 살아 있는 첫 토치카다. */
    navalAim: (yaw?: number, pitch?: number): boolean => this.tide.navalAim(yaw, pitch),
    /** 배율을 바꾼다. 비우면 뒤집는다. 바뀐 뒤 3배율인지 돌려준다. */
    navalZoom: (on?: boolean): boolean => this.tide.zoom(on),
    /** 서막 함포의 한 발. 자리를 비우면 조준점이다. 장전 중이면 false. 이름을 주면 해전 네 막의 무장이다: gun, missile, ciws, chaff, passive, ping, torpedo, charge, helo, decoy, crash, intercept. */
    navalFire: (x?: number | string, z?: number): boolean => typeof x === 'string' ? !!this.six.navy.live?.shoot(x) : this.tide.fire(x === undefined || z === undefined ? undefined : { x, z }),
    completeNaval: (): boolean => this.tide.completeNaval(),
    /** 함대의 일제 사격 연출을 지금 시작한다 */
    navalBarrage: (): boolean => this.tide.navalBarrage(),
    mountAA: (): boolean => this.tide.mount(),
    /** 켜는 순간 겨누던 기체의 예측 조준점으로 포신을 돌리고 방아쇠를 당긴다 */
    setAAFiring: (on: boolean): boolean => this.tide.setFiring(on),
    /** 정면 170m 앞에 한 기를 띄운다. 띄운 기체의 id. */
    spawnPlane: (kind?: PlaneKind): number | null => this.tide.spawnPlane(kind),
    killPlane: (n?: number): number => this.tide.killPlane(n),
    completeAA: (): boolean => this.tide.completeAA(),
    skipMultiviewCut: (): boolean => this.tide.skip(),
    /** 완료 카드에서는 처음부터, 실패 카드에서는 그 시점부터 다시 */
    multiviewAgain: (): boolean => (this.tide.mv.phase === 'debrief' ? this.tide.start() : this.tide.retry()),
    /** 12단계 캠페인을 그 막(0~11)부터 바로 시작한다. 비우면 서막이다. 잠긴 막도 된다. */
    startCampaign12: (stage = 0): boolean => this.six.start(stage),
    /** 이어 하기: 막 완료 카드가 떠 있으면 다음 막으로, 아니면 저장된 막부터 */
    campaign12Continue: (): boolean => this.six.resume(),
    /** 막 고르기 시트에서 막을 누른다: 브리핑 카드가 열린다. 잠긴 막이면 false. */
    selectCampaign12Stage: (n: number): boolean => this.pick(n),
    /** 베타 챕터 선택기를 켜고 끈다. 비우면 지금 형편만 돌려준다: 켜졌는지와 누를 수 있는 막. */
    betaChapters: (on?: boolean): { open: boolean; unlocked: number[] } => {
      if (on !== undefined) this.six.openAll(on);
      return this.six.betaState();
    },
    /** 선택기를 켜고 그 막(0~11)의 브리핑을 편다. 없는 막이면 false. */
    betaChapter: (n: number): boolean => {
      if (!STAGES12[n]) return false;
      this.six.openAll(true);
      return this.pick(n);
    },
    exitCampaign12: (): boolean => this.quitCampaign(),
    /** 막 완료 카드에서 다음 막으로 넘어간다. 카드가 없으면 false. */
    campaign12Next: (): boolean => this.six.next(),
    /** 지금 단계를 바로 끝내고 다음 단계로 넘어간다. 되풀이하면 엔딩까지 간다. */
    campaign12Advance: (): boolean => this.six.advance(),
    skipCampaign12Cut: (): boolean => this.six.skip(),
    /** 통합 캠페인의 저장만 지운다. 옛 저장과 작전 일지, 다중 시점 기록은 그대로다. */
    resetCampaign12: (): void => this.six.reset(),

    /** 제9막. 문을 연다. id를 비우면 가장 가까운 닫힌 문이고, mode를 비우면 민다. 연 문의 id, 잠겼으면 null. */
    cqbOpenDoor: (id?: string, mode?: DoorDir): string | null => this.bunker.openDoor(id, mode),
    /** 문마다 경첩 축·손잡이 끝·각도·문틈 */
    cqbDoorInfo: () => this.bunker.doorInfo(),
    /** 문에 피해를 준다 (기본 25). 제9막에서도 듣는다. */
    ctShootDoor: (id: string, dmg?: number): boolean => this.bunker.shootDoor(id, dmg),
    /** 문을 뚫는다: charge(폭약) · shotgun(샷건) · kick(발차기). id를 비우면 바로 앞의 문. */
    ctBreach: (id: string | undefined, method: BreachMethod): boolean => this.bunker.breach(method, id),
    ctDoorState: () => this.bunker.doorState(),
    /** 지금 구역의 적 n명(기본 1)을 쓰러뜨린다. 쓰러뜨린 수. */
    cqbKill: (n?: number): number => this.bunker.kill(n),
    cqbDamage: (n: number): boolean => this.bunker.on && this.wound(n),
    /** 지금 구역을 바로 확보하고 다음 구역 앞에 선다 */
    cqbNextSector: (): boolean => this.bunker.skip(),
    completeCqb: (): boolean => this.bunker.complete(),
    /* 특수작전(베타) */
    specialOp: (id: string): boolean => {
      if (id === CARRIER_OP) this.six.carrier();
      else if (isOp(id)) this.six.special(id);
      else return false;
      return true;
    },
    /* 현대전 · 항모 출격 */
    modernStart: (): boolean => {
      this.six.carrier();
      return true;
    },
    /** 그 단계의 첫머리로 옮긴다. 작전 밖이면 시작부터 한다. */
    modernStage: (stage: ModernPhase): boolean => {
      if (!PHASES.includes(stage)) return false;
      if (!this.six.modern.live) this.six.carrier();
      return this.six.modern.front.stage(stage);
    },
    modernSkipLaunch: (): boolean => !!this.six.modern.live?.skipLaunch(),
    /** 표적을 앞에 두고 락온을 다 채운다. 비우면 가장 가까운 것. 잡은 번호나 null. */
    modernLock: (id?: number): number | null => this.six.modern.live?.lockOn(id) ?? null,
    modernFireGun: (on?: boolean): boolean => !!this.six.modern.live?.fire(on),
    modernMissile: (): boolean => !!this.six.modern.live?.missile(),
    modernFlare: (): boolean => !!this.six.modern.live?.flare(),
    /** 나를 쫓는 미사일 하나를 띄운다 */
    modernThreat: (kind: Threat): number | null => this.six.modern.live?.threat(kind) ?? null,
    modernHit: (n: number): boolean => !!this.six.modern.live?.damage(n),
    modernKill: (id: number): boolean => !!this.six.modern.live?.kill(id),
    modernSetPos: (x: number, y: number, z: number): boolean => !!this.six.modern.live?.place(x, y, z),
    modernComplete: (): boolean => this.six.modern.complete(),
    modernRetry: (): boolean => this.six.modern.retry(),
    /** 해전 「심연의 봉쇄선」의 한 막(1~4)을 브리핑 없이 바로 시작한다 */
    navalStart: (act: number): boolean => {
      if (act !== 1 && act !== 2 && act !== 3 && act !== 4) return false;
      this.six.naval(act);
      return true;
    },
    navalState: () => this.six.navy.state(),
    /** 조준·락온·장전을 바로 마친 상태로 만든다 */
    navalReady: (): boolean => !!this.six.navy.live?.aimReady(),
    /** 지금 잡고 있는 접촉: 방위·거리·신뢰도 */
    navalContact: () => this.six.navy.live?.contact() ?? null,
    navalSetHp: (hp: number): boolean => !!this.six.navy.live?.setHp(hp),
    /** 국면을 건너뛴다: 막마다의 국면 이름 */
    navalAdvance: (phase: string): boolean => !!this.six.navy.live?.jump(phase),
    /** 방아쇠를 당겨 두고(true) 놓는다(false) */
    navalTrigger: (on?: boolean): boolean => !!this.six.navy.live?.grip(on),
    navalActComplete: (): boolean => this.six.navy.complete(),
    navalRetry: (): boolean => this.six.navy.retry(),
    /** 이긴 막의 카드에서 다음 막의 브리핑으로 */
    navalNext: (): boolean => this.six.navy.next(),
    /** 도시 방공을 브리핑 없이 바로 시작한다 */
    airStart: (): boolean => {
      this.six.cityAir();
      return true;
    },
    airState: () => this.six.air.state(),
    /** 그 파도(1~5)를 바로 연다 */
    airWave: (no: number): boolean => !!this.six.air.live?.jump(no),
    /** 체계를 바꾼다: gun, missile, gate */
    airSetMode: (mode: string): boolean => !!this.six.air.live?.setMode(mode),
    /** 가장 급한 위협을 겨눈다. kind: hornet, cruise, ballistic, shell */
    airAim: (kind?: string): boolean => !!this.six.air.live?.aimAt(kind),
    /** 포는 방아쇠를 당겨 두고(false면 놓고), 미사일은 락온을 채워 쏜다 */
    airFire: (on?: boolean): boolean => !!this.six.air.live?.shoot(on),
    airReload: (): boolean => !!this.six.air.live?.reload(),
    /** 위협 하나를 띄운다. goal: 노릴 건물 번호(0~11) */
    airSpawn: (kind: ThreatKind, goal?: number): boolean => !!this.six.air.live?.spawn(kind, goal),
    /** 건물 하나를 때린다: 건물 번호와 맞는 것의 종류 */
    airStrike: (id: number, kind?: ThreatKind): boolean => !!this.six.air.live?.strike(id, kind),
    airComplete: (): boolean => this.six.air.complete(),
    airRetry: (): boolean => this.six.air.retry(),
    /** 막 고르기 시트의 갈래. 닫혀 있으면 연다. */
    selectTab: (tab: CampaignTab): boolean => {
      if (this.six.ui.open !== 'select') this.six.ui.openSelect();
      return this.six.ui.selectTab(tab);
    },
    graphics: () => graphics.state(),
    /** 기술마다 true/false나 세기(0..1.5), shared로 클래식 공유를 켜고 끈다 */
    setGraphics: (patch: GraphicsPatch) => {
      graphics.set(patch);
      this.light();
      return graphics.state();
    },
    /** 공습 1·2·3단계 */
    specialStage: (n: number): boolean => this.six.ops.stage(n),
    /** 공습은 발사, 방어는 요격탄, 잠입과 정찰은 설치·유도 */
    specialFire: (): boolean => this.six.ops.fire(),
    /** 지금 국면을 넘긴다. 결과 카드에서는 다음 단계로. */
    specialAdvance: (): boolean => this.six.ops.advance(),
    specialComplete: (): boolean => this.six.ops.complete(),
    specialRetry: (): boolean => this.six.ops.retry(),
    specialDamage: (n: number): boolean => (this.six.ops.defense.on ? this.six.ops.defense.hurt(n) : this.six.ops.on && this.wound(n)),
    /** 공습의 조준점을 표적에, 방어의 포구를 가장 급한 표적에, 레이저를 발사대에 */
    specialAim: (id?: string): boolean => {
      const { strike, defense, tel } = this.six.ops;
      return strike.on ? strike.aimAt(id) : defense.on ? defense.aimAt() : tel.aimAt();
    },
    /** 방어의 엄폐 */
    specialHide: (on?: boolean): boolean => this.six.ops.defense.hide(on),
    /** 잠입·정찰의 경계를 그만큼 올린다 */
    specialAlert: (n: number): boolean => this.six.ops.stealth.raise(n) || this.six.ops.tel.raise(n),
    trenchScene: (kind: Reaction): boolean => this.six.ops.scene(kind),
    defenseWave: (n: number): boolean => this.six.ops.wave(n),
    /** 공습: 지금 조준점으로 쏜다(3단계는 한 편대 일제 발사) */
    strikeFire: (): boolean => this.six.ops.strike.fire(),
    /** 공습의 조준점을 땅 위의 그 자리로 옮긴다 */
    strikeAim: (x: number, z: number): boolean => this.six.ops.strike.aimTo(x, z),
    /** 공습의 조준점을 그 표적으로 옮긴다. 비우면 남은 첫 표적. */
    strikeSetTarget: (id?: string): boolean => this.six.ops.strike.aimAt(id),
    /** 방어의 「철우산」을 가장 급한 포탄으로 쏜다. 못 쏘면 false. */
    defenseShield: (): boolean => this.six.ops.defense.umbrella(),
    /** 대테러 작전의 전기를 바로 끊는다. 이미 나갔으면 false. */
    ctBlackout: (): boolean => this.six.ops.ct.blackout(),
    /** 산악 작전을 바로 연다: 'stealth'(폭탄 설치) 또는 'tel'(발사대 유도) */
    mountainStart: (op: string = 'stealth'): boolean => {
      if (op !== 'stealth' && op !== 'tel') return false;
      this.six.special(`special-op-${op}`);
      return this.six.ops.peak !== null;
    },
    /** 'drop' | 'infil' | 'exfil' | 'helo' */
    mountainPhase: (phase: string): boolean => this.six.ops.peak?.jump(phase) ?? false,
    mountainLand: (): boolean => this.six.ops.peak?.land() ?? false,
    /** alt: 강하 중이면 그 높이에서 낙하산을 편 채로 이어 간다 */
    mountainSetPos: (x: number, z: number, alt?: number): boolean => Number.isFinite(x + z + (alt ?? 0)) && (this.six.ops.peak?.put(x, z, undefined, alt) ?? false),
    mountainComplete: (): boolean => !!this.six.ops.peak && this.six.ops.complete(),
    mountainExfil: (): boolean => this.six.ops.peak?.exfil() ?? false,
    mountainRetry: (): boolean => this.six.ops.again(),
    /** 고고도 강하: 초록 불을 기다리지 않고 램프에서 뛴다 */
    haloJump: (): boolean => this.six.ops.peak?.leap() ?? false,
    /** 주 낙하산을 편다 */
    haloOpen: (): boolean => this.six.ops.peak?.deploy() ?? false,
    /** 예비 낙하산을 편다. 주 낙하산이 멀쩡히 펴졌거나 이미 썼으면 false. */
    haloReserve: (): boolean => this.six.ops.peak?.reserve() ?? false,
    /** 주 낙하산을 찢는다. 아직 펴지 않았으면 펴는 순간 찢긴다. */
    haloBreakMain: (): boolean => this.six.ops.peak?.tear() ?? false,
    haloState: () => this.six.ops.halo(),
    /** 내 수송기 말고 함께 나는 기체의 수 */
    haloEscort: (): number => this.six.ops.escort,
    /** 산악 작전의 목표를 이루고 전술 차량에 올라 달린다 */
    mountainDrive: (): boolean => this.six.ops.peak?.drive() ?? false,
    /** 야간투시경을 쓰고 벗는다. 비우면 뒤집는다. 정전 전이면 잠겨 있어 false. */
    ctNvg: (on?: boolean): boolean => this.six.ops.ct.nvg(on),
    /* 특수전의 복합 임무. 땅에 선 산악 작전에서만 듣고, 그 밖에서는 false나 빈 값이다. */
    /** 헬기의 거치 총을 잡거나(true) 놓고 개인화기를 든다(false). 비우면 바꾼다. 지금 거치 총인지 돌려준다. */
    heloGun: (on?: boolean): boolean => this.six.ops.peak?.heloGun(on) ?? false,
    /** 가장 가까운 저항을 겨누어 한 발 쏜다. 과열이나 빈 탄창이면 false. */
    heloFire: (): boolean => this.six.ops.peak?.heloFire() ?? false,
    heloState: () => this.six.ops.heloState(),
    /** 폭약을 놓는 몸짓 */
    plantState: () => this.six.ops.mountain().plantMotion,
    /** 열상을 켜고 끈다. 비우면 뒤집는다. 켜진 상태를 돌려준다. */
    thermal: (on?: boolean): boolean => this.six.ops.peak?.thermal(on) ?? false,
    /** 보는 쪽 하늘로 정찰 드론을 띄운다 */
    reconDrone: (): boolean => this.six.ops.peak?.recon() ?? false,
    /** 놓아 둔 폭약을 터뜨린다. 안전거리 안이거나 원격 신호가 닿지 않으면 false. */
    blowC4: (): boolean => this.six.ops.peak?.blowC4() ?? false,
    /** 다음에 놓을 폭약의 기폭 방식: 30·45·60(초), 'remote', 'delay'. 비우면 다음 것으로. */
    c4Mode: (to?: 'delay' | 'remote' | number): string => this.six.ops.peak?.c4(to) ?? '',
    /** 돌을 던져 순찰을 꾄다. 자리를 비우면 보는 쪽으로 던진다. */
    lure: (x?: number, z?: number): boolean => this.six.ops.peak?.lure(x, z) ?? false,
    /** 시설의 자리와 진행. 자동 검증이 그 앞에 설 때 쓴다. */
    raidSites: () => this.six.ops.peak?.sites() ?? [],
    /** 대테러 작전의 빠른 투척: 섬광탄이나 연막탄을 보는 쪽으로 던진다 */
    ctThrow: (kind: 'flash' | 'smoke'): boolean => this.six.ops.ct.lob(kind),
    /** 대테러 작전의 문 밖 등: 후광의 크기와 발광 세기 */
    ctGlare: () => this.six.ops.ct.glare(),
    /** 「철우산」 자동 요격을 켜고(true) 끈다(false). 비우면 뒤집는다. */
    defenseShieldAuto: (on?: boolean): boolean => this.six.ops.defense.autoShield(on),
    /** 제10막. 가장 가까운 차의 그 부위를 겨눈다. 보이지 않는 부위면 차를 돌려 세운다. */
    atkAimZone: (zone: ArmorZone): boolean => this.six.antitank.aim(zone),
    atkFire: (): boolean => this.six.antitank.fire(),
    atkFinishReload: (): boolean => this.six.antitank.finishReload(),
    /** 자폭 드론을 띄우고 그 눈으로 본다. 아직 차가 없으면 다음 파도를 불러온다. */
    atkDroneLaunch: (): boolean => this.six.antitank.launch(),
    /** 떠 있는 드론을 가장 가까운 차로 돌진시킨다 */
    atkDroneDive: (): boolean => this.six.antitank.dive(),
    /** 떠 있는 드론에 소총탄 n발을 맞힌다. 비우면 격추한다. */
    atkDroneShot: (n?: number): boolean => this.six.antitank.shootDrone(n),
    atkGuard: () => this.six.antitank.guard(),
    /** 지뢰를 묻는다. 자리를 비우면 플레이어 앞 1.8m. 묻은 지뢰의 id, 못 묻으면 null. */
    atkMinePlace: (x?: number, z?: number): number | null => this.six.antitank.placeMine(x, z),
    /** 장전된 지뢰를 바로 터뜨린다. id를 비우면 가장 가까운 것. */
    atkMineBlast: (id?: number): number | null => this.six.antitank.blastMine(id),
    /** 전술 단계(1~4)를 읽는다. n을 주면 파도는 그대로 두고 단계만 옮긴다. 4는 소이탄 최종전을 연다. */
    atkStage: (n?: number) => this.six.antitank.stage(n),
    /** 살창과 최종전의 형편 */
    slatState: () => this.six.antitank.slat(),
    /** 가까운 전차의 살창을 그 단계로 둔다: intact·crack·torn·bare. 면을 비우면 네 면 모두. */
    slatSetStage: (state?: SlatState, part?: SlatPart): boolean => this.six.antitank.slatSet(state, part),
    /** 가까운 전차의 그 면을 드론이나 로켓으로 한 번 때린다 */
    slatStrike: (part?: SlatPart, by?: 'drone' | 'rocket') => this.six.antitank.slatStrike(part, by),
    slatExpose: (part?: SlatPart): boolean => this.six.antitank.slatSet('bare', part),
    /** 발각 게이지를 읽거나 채운다. 1이면 들킨다. */
    atkStealth: (level?: number) => this.six.antitank.sneak(level),
    atkIncendiary: (n?: number): number => this.six.antitank.incendiary(n),
    /** 가까운 엔진룸 뒤로 옮겨 바로 부착한다. false를 주면 자리만 잡는다. */
    atkAttach: (now?: boolean): boolean => this.six.antitank.attach(now),
    atkKill: (n?: number): number => this.six.antitank.kill(n),
    atkDamage: (n: number): boolean => this.six.antitank.on && this.wound(n),
    completeAntitank: (): boolean => this.six.antitank.complete(),

    /** 열 막이던 때의 이름. 옛 번호(0~9)를 받아 12단계 캠페인으로 잇는다. 옛 9(마지막 신호)는 11막이다. */
    startCampaign10: (stage = 0): boolean => this.six.start(from10(stage)),
    campaign10Continue: (): boolean => this.six.resume(),
    selectCampaign10Stage: (n: number): boolean => this.pick(from10(n)),
    exitCampaign10: (): boolean => this.quitCampaign(),
    campaign10Next: (): boolean => this.six.next(),
    /** 새 두 막도 거쳐 간다 */
    campaign10Advance: (): boolean => this.six.advance(),
    skipCampaign10Cut: (): boolean => this.six.skip(),
    resetCampaign10: (): void => this.six.reset(),

    /** 제5막. 내려오는 적 n명(기본 1)을 떨어뜨린다. 떨어뜨린 수. */
    airdropHit: (n?: number): number => this.six.airdrop.hit(n),
    /** 내려오는 적 n명을 바로 착지시킨다 */
    airdropLand: (n?: number): number => this.six.airdrop.land(n),
    airdropDamageLine: (n: number): boolean => this.six.airdrop.damage(n),
    /** 아군 대공포가 적 수송기 n대를 떨어뜨린다. 하늘이 비었으면 한 편대를 불러온다. */
    airdropAADown: (n?: number): number => this.six.airdrop.aaDown(n),
    /** 아군 대공포를 계속 쏘게(true) 하거나 멈춘다(false). null이면 다시 스스로 정한다. */
    airdropAAFire: (on?: boolean | null): boolean => this.six.airdrop.aaFire(on),
    completeAirdrop: (): boolean => this.six.airdrop.complete(),
    /** 플레이어 대공포에 바로 앉는다. 종류나 번호(0~2)를 주고, 비우면 가장 가까운 것이다. */
    airdropAAMount: (kind?: AaKind | number): boolean => this.six.airdrop.board(kind),
    airdropAAUnmount: (): boolean => this.six.airdrop.leaveGun(),
    /** 앉은 대공포의 방아쇠를 당긴 채로 두거나(true) 놓는다(false) */
    airdropPlayerFire: (on: boolean): boolean => this.six.airdrop.trigger(on),
    /** 앉은 대공포를 그 점에 겨눈다. 시한신관도 그 거리에 맞는다. 마우스를 움직이면 풀린다. */
    airdropPlayerAim: (x: number, y: number, z: number): boolean => this.six.airdrop.pointAt(x, y, z),
    /** 앉은 포의 예상 요격점과 표적. 앉지 않았거나 하늘이 비면 null. */
    aaLead: () => this.six.airdrop.aaLead(),
    /* 참호전 (special-op-trench). 다른 판에서는 null이나 false, 빈 배열이다. */
    /** 침투 드론을 띄운다. near면 가까운 참호 입구 앞에서 시작한다. 드론의 id를 돌려준다. */
    trenchSpawnDrone: (kind?: 'wireless' | 'fiber', near = false) => this.six.ops.trench.spawnDrone(kind, near),
    /** 나를 노리는 드론: 거리와 닿기까지 남은 시간이 가까운 차례 */
    trenchIncoming: () => this.six.ops.trench.incoming(),
    fpvLaunch: () => this.six.ops.trench.launch(),
    fpvDetonate: () => this.six.ops.trench.detonate(),
    fpvState: () => this.six.ops.trench.fpvState(),
    /** 공격 드론을 그 자리(기본은 가장 가까운 적 진지의 6m 앞)로 옮긴다 */
    fpvJump: (x?: number, y?: number, z?: number) => this.six.ops.trench.jumpDrone(x, y, z),
    /* 제병협동 참호 방어전 (v0.20.0). 국면: barrage, armor, infiltrate, swarm, clear */
    /** 전술(frontal, feint, flank)로 시작한다. 국면의 이름을 주면 전면전을 그 국면에서 시작한다. */
    trenchWarStart: (mode = 'frontal'): boolean => {
      const tactic = isTactic(mode) ? mode : 'frontal';
      this.six.special('special-op-trench', tactic);
      return tactic === mode ? this.six.ops.trench.on : this.six.ops.trench.jump(mode);
    },
    /** 전술을 바꿔 처음부터 다시 연다 */
    trenchWarTactic: (mode: string): boolean => {
      if (!isTactic(mode)) return false;
      this.six.special('special-op-trench', mode);
      return this.six.ops.trench.live?.tactic === mode;
    },
    /** 적 보병과 아군 보병을 한꺼번에 들인다 (성능 실측용) */
    trenchWarStress: (enemies = 30, allies = 20) => this.six.ops.trench.stress(enemies, allies),
    /** i번째(비우면 첫 성한) 전차의 궤도를 부순다 */
    trenchWarTrackHit: (i?: number): boolean => this.six.ops.trench.trackHit(i),
    /** 병사마다의 역할·상태·사기·제압 */
    trenchAiReport: () => this.six.ops.trench.roster(),
    trenchWarState: () => this.six.ops.trench.war(),
    /** 이름을 주면 그 국면으로, 비우면 지금 국면을 치우고 다음으로 */
    trenchWarPhase: (phase?: string): boolean => phase === undefined ? this.six.ops.trench.advance() : this.six.ops.trench.jump(phase),
    trenchWarStrike: (x?: number, z?: number): boolean => this.six.ops.trench.strike(x === undefined || z === undefined ? undefined : { x, z }),
    /** 이기거나(기본), 참호선을 무너뜨린다 */
    trenchWarComplete: (won = true): boolean => won ? this.six.ops.complete() : this.six.ops.trench.complete(false),
    /** 그 자리(0~3, 비우면 가장 가까운)의 기관총을 바로 잡는다 */
    trenchWarMountHmg: (post?: number): boolean => this.six.ops.trench.mountGun(post),
    trenchWarLeaveHmg: (): boolean => !!this.six.ops.trench.live?.hmg.leave(),
    /** 잡은 기관총의 방아쇠를 당긴 채로 두거나(true) 놓는다(false) */
    trenchWarTrigger: (on: boolean): boolean => this.six.ops.trench.gunTrigger(on),
    /** 가장 가까운 덮개나 대피굴로 달려가게 한다 */
    trenchWarShelter: (): boolean => this.six.ops.trench.shelter(),
    /** 대전차 무기를 꺼낸다: rocket, recoilless, grenade. 비우면 다음 것, null이면 소총. 손에 든 것을 돌려준다. */
    trenchWarAt: (kind?: string | null) => this.six.ops.trench.takeAt(kind),
    /** 든 대전차 무기를 그 점(비우면 가장 가까운 적 전차)으로 쏜다 */
    trenchWarFireAt: (x?: number, y?: number, z?: number): boolean => this.six.ops.trench.fireAt(x, y, z),
    cuasState: () => this.six.ops.trench.cuasState(),
    cuasSpawn: (kind: 'wireless' | 'fiber' = 'wireless') => this.six.ops.trench.spawnDrone(kind),
    /** 재머 건의 방아쇠를 당긴 채로 두거나 놓는다 */
    cuasJam: (on: boolean) => this.six.ops.trench.jam(on),
    cuasShotgun: () => !!this.six.ops.trench.live && this.six.ops.trench.shotgun(),
    cuasNet: () => !!this.six.ops.trench.live && this.six.ops.trench.netgun(),
    cuasInterceptor: () => !!this.six.ops.trench.live && this.six.ops.trench.interceptor(),
    cuasCdef: (on?: boolean) => !!this.six.ops.trench.live && this.six.ops.trench.cdef(on),
    /** 하늘 임무 HUD의 칸과 터치 단추가 지금 놓인 자리, 서로 겹친 짝 */
    hudReport: () => hudReport(),
    /** 제6막. 터렛을 그 각(라디안)으로 바로 돌린다. 비우면 가까운 적기의 예측 조준점이다. */
    bomberAim: (yaw?: number, pitch?: number): boolean => this.six.bomber.aim(yaw, pitch),
    bomberFire: (on: boolean): boolean => this.six.bomber.fire(on),
    /** 폭탄을 떨어뜨린다. 투하 지점 위(bomberState의 dropWindow.open)가 아니면 false. */
    bomberDrop: (): boolean => this.six.bomber.drop(),
    /** 바깥 편대의 다음 기체를 지금 맞힌다. 곧 메이데이가 들린다. 맞은 번호를 돌려준다. */
    bomberMayday: (): number | null => this.six.bomber.maydayHit(),
    bomberState: () => this.six.bomber.state(),
    /** 과열 정도를 0..100으로 정한다. 비우면 바로 과열이다. */
    bomberHeat: (n?: number): boolean => this.six.bomber.heat(n),
    bomberKill: (n?: number): number => this.six.bomber.kill(n),
    /** 다음 동료 폭격기를 지금 맞힌다. 맞은 동료의 차례를 돌려준다. */
    bomberWingmanHit: (): number | null => this.six.bomber.wingmanHit(),
    /** 내 총으로 동료 폭격기를 n발 맞힌다(0~3). 연기, 화재, 추락 순서로 상한다. */
    bomberFriendlyHit: (id?: number, n?: number): boolean => this.six.bomber.friendlyHit(id, n),
    /** 내 총으로 동료를 떨어뜨린다. 아군 오사로 호위 실패가 된다. */
    bomberFriendlyKill: (id?: number): boolean => this.six.bomber.friendlyKill(id),
    /** 동료 폭격기 사수들의 지금: 자리, 겨누는 수, 쏜 수, 격추 */
    bomberGunners: () => this.six.bomber.gunners(),
    bomberDamageFormation: (n: number): boolean => this.six.bomber.damage(n),
    completeBomber: (): boolean => this.six.bomber.complete(),
    /** 제7막. 초록 불을 기다리지 않고 문에서 뛴다. */
    dropJump: (): boolean => this.six.drop.jump(),
    dropState: () => this.six.drop.state(),
    /** 강하 제한 시각을 지금 넘긴다. 수송기가 나를 태운 채 추락해 실패한다. */
    dropCrash: (): boolean => this.six.drop.doom(),
    /** 다른 수송기 n대를 지금 맞힌다. 맞힌 수를 돌려준다. */
    dropPlaneHit: (n?: number): number => this.six.drop.planeHit(n),
    /** 내가 탄 수송기가 지금 맞는다. 이미 지났으면 false. */
    dropPlaneSelfHit: (): boolean => this.six.drop.selfHit(),
    /** 추가로 떨어지는 수송기 n대를 지금 맞힌다. 맞힌 수를 돌려준다. */
    dropExtraHit: (n?: number): number => this.six.drop.extraHit(n),
    /** 조종 줄을 당긴다. 월드 축이고 -1..1이다(x 동쪽, z 남쪽이 +). 0, 0이면 놓는다. */
    dropSteer: (x: number, z: number): boolean => this.six.drop.steer(x, z),
    dropLand: (): boolean => this.six.drop.land(),
    /** 서치라이트에 드러난 정도를 0..1로 정한다. 비우면 1이다. */
    dropExpose: (n?: number): boolean => this.six.drop.expose(n),
    completeDrop: (): boolean => this.six.drop.complete(),
    /** 제8막. 기수를 그 방향(라디안)으로 돌린다. 비우면 가까운 적기의 예측 조준점이다. */
    dogfightSteer: (yaw?: number, pitch?: number): boolean => this.six.duel.steer(yaw, pitch),
    dogfightThrottle: (n: number): boolean => this.six.duel.throttle(n),
    dogfightBoost: (on: boolean): boolean => this.six.duel.boost(on),
    dogfightFire: (on: boolean): boolean => this.six.duel.fire(on),
    dogfightKill: (n?: number): number => this.six.duel.kill(n),
    dogfightDamage: (n: number): boolean => this.six.duel.damage(n),
    completeDogfight: (): boolean => this.six.duel.complete(),

    /** 여섯 막이던 때의 이름. 옛 번호(0~5)를 받아 12단계 캠페인으로 잇는다. */
    startCampaign6: (stage = 0): boolean => this.six.start(from6(stage)),
    campaign6Continue: (): boolean => this.six.resume(),
    selectCampaign6Stage: (n: number): boolean => this.pick(from6(n)),
    exitCampaign6: (): boolean => this.quitCampaign(),
    campaign6Next: (): boolean => this.six.advance(),
    skipCampaign6Cut: (): boolean => this.six.skip(),
    /** 앞뒤 -1..1, 좌우(오른쪽이 +) -1..1. 0, 0이면 멈춘다. */
    tankDrive: (forward: number, turn: number): boolean => this.six.front.drive(forward, turn),
    /** 시선을 돌리고 포탑까지 맞춘다(라디안). 비우면 다음 목표다. */
    tankAim: (yaw?: number, pitch?: number): boolean => this.six.front.aim(yaw, pitch),
    /** 배율을 바꾼다. 비우면 뒤집는다. 바뀐 뒤 망원인지 돌려준다. */
    tankZoom: (on?: boolean): boolean => this.six.front.zoom(on),
    /** 주포 한 발. 자리를 비우면 조준점이다. 장전 중이면 false. */
    tankFire: (x?: number, z?: number): boolean => this.six.front.fire(x === undefined || z === undefined ? undefined : { x, z }),
    tankMG: (on: boolean): boolean => this.six.front.mg(on),
    damageTank: (n: number): boolean => this.six.front.hurt(n),
    /** 앞에서부터 n곳(기본 1)을 부순다. 부순 수를 돌려준다. */
    destroyBarricade: (n?: number): number => this.six.front.smash('barricade', n),
    destroyEnemyTank: (n?: number): number => this.six.front.smash('enemy', n),
    /** 남은 것을 모두 부수고 관문을 확보한다. 4초쯤 뒤 막 완료 카드가 뜬다. */
    completeTank: (): boolean => this.six.front.complete(),
    resetCampaign6: (): void => this.six.reset(),
    /** 봇 AI를 멈춘다 (피격·부활은 계속된다) */
    freezeBots: (on: boolean): void => {
      this.sim.frozen = on;
    },
  };

  /** 플레이어를 다치게 한다 (자동 검증용). 막 배치된 뒤의 무적도 뚫는다. */
  private wound(n: number): boolean {
    const { player } = this.sim;
    if (this.phase !== 'playing' || !player.alive || !(n > 0)) return false;
    player.spawnAt = -99;
    this.sim.damage(player, n, player, false, 'grenade');
    return true;
  }
  private pick(stage: number): boolean {
    if (this.phase !== 'title') this.toTitle();
    this.openSelect();
    return this.six.brief(stage);
  }
  private quitCampaign(): boolean {
    if (!this.six.active) return false;
    this.toTitle();
    return true;
  }

  private nearestEnemy(): Soldier | undefined {
    const { sim } = this;
    const p = sim.player;
    if (this.phase !== 'playing' || !p.alive) return undefined;
    const o = sim.eye(p);
    const cost = (e: Soldier): number => Math.hypot(e.x - p.x, e.z - p.z) + (blocked(o, { x: e.x, y: e.y + 1.3, z: e.z }, sim.solids) ? 500 : 0);
    return sim.soldiers.filter((s) => s.alive && s.team === 'enemy').sort((a, b) => cost(a) - cost(b))[0];
  }
}
