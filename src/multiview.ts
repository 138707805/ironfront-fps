import * as THREE from 'three';
import { AA, type AAEvent, type Plane, type PlaneKind, PLANES } from './core/aa';
import { ENVIRONMENTS } from './core/environment';
import { clamp, damp, lerp, mulberry32, smooth, type Vec3 } from './core/math';
import { Barrage, cookoffs, EMBERS, FLEET, salvoAt, type BarrageEvent, type Cookoff } from './core/barrage';
import { LANDING_ACT } from './core/landingact';
import { craftAway, cutSec, cutView, FIRST_LOOK, Multiview, MUTED, readTally, START_LINE, wreck, type MultiviewPhase, type Tally } from './core/multiview';
import { aimAt, apexOf, flatDist, Naval, NAVAL, shellAt, spotting, type NavalEvent, type Target } from './core/naval';
import { Dialogue } from './core/dialogue';
import type { Game } from './game';
import { TIDE, type Line, type Scene } from './story';
import { MultiviewUi, project } from './ui/multiview';
import { AaView } from './view/aa';
import { NavalView } from './view/naval';

const v1 = new THREE.Vector3();
const rnd = (a: number): number => (Math.random() * 2 - 1) * a;
const scene = (id: string): Scene => TIDE.scenes.find((s) => s.id === id)!;
/** 1배율 시야각(도). 3배율은 이 화면을 세 배로 늘린 각도다. */
const GUN_FOV = 42;
const ZOOM_FOV = (Math.atan(Math.tan((GUN_FOV * Math.PI) / 360) / NAVAL.zoom) * 360) / Math.PI;
/** 마지막 토치카가 무너진 뒤 컷신까지의 숨 고르기(초) */
const OPEN_HOLD = 1.8;
/** 전투가 시작되자마자 누르던 손가락이 컷신까지 넘기지 않게 한다(초) */
const SKIP_AFTER = 0.6;
/** 처음 앉았을 때의 조작 안내(초) */
const HINT_SEC = 7;
/** 보병 시점에서 무너진 토치카 이야기가 나오는 거리(m) */
const RUBBLE_NEAR = 17;

/** 통합 캠페인이 세 시점을 서막·제1막·제2막으로 이어 쓸 때의 연결 */
export interface TideLink {
  /** 화면에 적는 이름. 비워 두면 "시점 N"이다. */
  name: string;
  code: string;
  views: readonly string[];
  /** 그 막을 끝냈다 */
  cleared(stage: 0 | 1 | 2): void;
  /** 실패했다(true), 또는 그 막을 다시 시작했다(false) */
  failed(on: boolean): void;
}
/** 바로 들어갈 수 있는 자리: 함포, 상륙정, 대공포로 달려가는 컷신 */
export type TideEntry = 'naval' | 'assault' | 'aa-intro';

/**
 * 다중 시점 상륙전의 진행. 순서와 규칙은 core/multiview·naval·aa에, 화면은 view·ui에 있고
 * 여기서는 그 둘과 Game(보병 전장, 카메라, 소리)을 잇는다. 캠페인 저장은 건드리지 않는다.
 */
export class Tide {
  readonly mv = new Multiview();
  readonly ui: MultiviewUi;
  tally: Tally;
  /** 비어 있으면 타이틀의 다중 시점 카드로 혼자 도는 중이다 */
  private link: TideLink | null = null;
  private navalView: NavalView | null = null;
  private aaView: AaView | null = null;
  /** 통로가 열린 뒤 컷신까지 남은 시간 */
  private hold = 0;
  private kick = 0;
  private fov = GUN_FOV;
  private smokeT = 0;
  private potT = 1;
  private cheer = 0;
  /** 포화를 맞은 자리에서 한동안 오르는 검은 연기 */
  private fires: (Vec3 & { left: number; k?: number })[] = [];
  /** 함대의 일제 사격과, 무너진 토치카에서 이어지는 유폭 */
  private readonly barrage = new Barrage();
  private booms: Cookoff[] = [];
  /** 제가 차례를 기다리는 먼 포구의 섬광 */
  private flashes: { ship: number; wait: number }[] = [];
  private trailT = 0;

  constructor(private readonly game: Game, saved: string | null, private readonly save: (s: string) => void) {
    this.tally = readTally(saved);
    this.ui = new MultiviewUi({
      tap: () => {
        game.sound.start();
        game.sound.ui();
      },
      start: () => {
        game.six.leave();
        this.start();
      },
      skip: () => this.skip(),
      mount: () => this.mount(),
      zoom: () => this.zoom(),
      retry: () => game.mp.proceed() || this.retry(),
      leave: () => {
        if (this.mv.phase === 'debrief' || this.mv.phase === 'failed') game.toTitle();
      },
    });
    this.ui.title(this.tally);
  }

  get active(): boolean {
    return this.mv.active;
  }
  get manned(): boolean {
    return this.mv.manned;
  }
  /** 대화 장면의 시계. 함포와 대공포에 앉은 동안에는 매치 시간이 멈춰 있다. */
  get clock(): number {
    return this.manned ? this.mv.time : this.game.sim.time;
  }
  /** 상륙정이 해변에서 떨어진 거리. 비우면 상륙 연출을 따른다. */
  get away(): number | undefined {
    return this.mv.phase === 'naval' || this.mv.phase === 'transition' ? craftAway(this.mv.phase, this.mv.elapsed) + this.lead : undefined;
  }
  /** 전환의 둘째 컷은 상륙 90초 대본의 출발선까지 물러나 찍는다. 그 컷의 끝이 대본의 첫 구도다. */
  private get lead(): number {
    return this.sailing ? LANDING_ACT.far - START_LINE : 0;
  }
  private get sailing(): boolean {
    return this.mv.phase === 'transition' && cutView('transition', this.mv.elapsed).cut === 1;
  }

  /* ---------- 진행 ---------- */
  /** 통합 캠페인의 막으로 시작한다. 앞의 막은 소리 없이 끝낸 것으로 치고, 다중 시점의 기록은 남기지 않는다. */
  enter(at: TideEntry, link: TideLink): void {
    const { mv, game } = this;
    this.leave();
    this.link = link;
    this.start(at === 'naval');
    if (at === 'naval') return;
    mv.naval!.complete();
    mv.naval!.events.length = 0;
    mv.go('transition');
    this.storm();
    if (at === 'assault') return;
    game.skipLanding();
    game.sim.captureStage(2);
    game.sim.events.length = 0;
    mv.go('aa-prompt');
    this.mount();
  }
  /** 막이나 시점의 이름 */
  chapter(n: 1 | 2 | 3): string {
    return this.link ? this.link.views[n - 1]!.split(' · ')[0]! : `시점 ${n}`;
  }
  /** 시점 1부터 새로 시작한다. loud: 첫 무전과 안내를 띄울지 */
  start(loud = true): boolean {
    const { game, mv, link } = this;
    this.leave();
    this.link = link;
    this.ui.names = link;
    game.deploy('landing', 1);
    this.build();
    mv.go('naval');
    const n = (mv.naval = new Naval(game.sim.pillboxes.map((b) => b.def), game.sim.solids));
    n.calm = game.still.matches;
    n.aim(FIRST_LOOK.yaw, FIRST_LOOK.pitch);
    this.hold = this.kick = this.cheer = 0;
    this.clear();
    this.fov = GUN_FOV;
    this.navalView!.scars([], []);
    this.look(n.yaw, n.pitch);
    this.reach(1);
    this.changed();
    if (!loud) return true;
    game.talk.force(scene('tide-guns'), 0);
    game.input.lock();
    game.hud.banner(`${this.chapter(1)} · 토치카 셋을 부숴 통로를 여세요`, 'ally');
    this.ui.say('naval', game.input.touch ? '끌어서 조준 · 붉은 단추로 발사' : '좌클릭 · Space 발사 / 우클릭 배율', 0, HINT_SEC);
    return true;
  }
  /** 처음 쓸 때 한 번만 만든다. 해안 맵의 장면에 붙어 있고, 다른 모드에서는 숨어 있다. */
  private build(): void {
    const { scene: at } = this.game.world;
    if (!this.navalView) {
      this.navalView = new NavalView(this.game.sim.pillboxes.map((b) => b.def));
      this.aaView = new AaView();
      at.add(this.navalView.group, this.aaView.group);
    }
    this.navalView.group.visible = true;
  }
  /** 단계가 바뀔 때마다: 누르던 단추를 놓고, 대화를 새 시계로 옮기고, 화면을 갈아입힌다 */
  private changed(): void {
    const { game, mv } = this;
    game.input.clear();
    game.trauma = 0;
    if (mv.phase !== 'aa-prompt') {
      game.talk = new Dialogue();
      if (mv.phase === 'assault') game.talk.played.push(...MUTED);
    }
    if (mv.cut || mv.phase === 'debrief' || mv.phase === 'failed') game.input.unlock();
    if (mv.phase !== 'naval' && mv.phase !== 'transition') this.clearAir();
    this.ui.phase(mv);
    this.ui.mount(mv.phase === 'aa-prompt');
  }
  private look(yaw: number, pitch: number): void {
    Object.assign(this.game.input.state, { yaw, pitch });
  }
  private clearAir(): void {
    this.game.dim(1, ENVIRONMENTS[this.game.envId]);
  }
  private reach(n: number): void {
    if (this.link || this.tally.reached >= n) return;
    this.tally.reached = n;
    this.store();
  }
  private store(): void {
    this.save(JSON.stringify(this.tally));
    this.ui.title(this.tally);
  }

  zoom(on?: boolean): boolean {
    const n = this.mv.naval;
    if (this.mv.phase !== 'naval' || !n) return false;
    n.zoomed = on ?? !n.zoomed;
    this.game.sound.swap();
    return n.zoomed;
  }
  /** 자리를 비우면 조준점에 쏜다 */
  fire(at?: { x: number; z: number }): boolean {
    const n = this.mv.naval;
    if (this.mv.phase !== 'naval' || !n || n.corridorOpen) return false;
    const ok = n.fire(at);
    if (!ok) {
      this.game.sound.dry();
      this.ui.say('naval', '장전 중 — 아직 쏠 수 없다', this.mv.time);
    }
    this.drain();
    return ok;
  }
  /** 남은 토치카를 모두 부수고 컷신으로 넘어간다 */
  completeNaval(): boolean {
    if (this.mv.phase !== 'naval') return false;
    this.mv.naval!.complete();
    this.drain();
    return this.sail();
  }
  private sail(): boolean {
    if (!this.mv.go('transition')) return false;
    this.link?.cleared(0);
    this.changed();
    return true;
  }
  /** 컷신을 끝낸다. 다 보았을 때도 이 길로 온다. */
  skip(): boolean {
    const { mv, game } = this;
    if (game.phase !== 'playing') return false;
    if (mv.phase === 'transition') return this.storm();
    if (mv.phase !== 'aa-intro') return false;
    mv.go('aa');
    this.changed();
    this.look(mv.aa!.yaw, mv.aa!.pitch);
    game.talk.force(scene('tide-seat'), mv.time);
    this.ui.say('aa', '누르고 있으면 연사 · 노란 고리를 쏘면 맞는다', mv.time, HINT_SEC);
    game.input.lock();
    this.reach(3);
    return true;
  }
  /** 컷신 자막 단추와 자판으로 넘긴다 */
  skipKey(): boolean {
    return this.mv.elapsed >= SKIP_AFTER && this.skip();
  }
  /** 보병 전장으로. 부서진 토치카는 처음부터 꺼져 있다. */
  private storm(): boolean {
    const { mv, game } = this;
    if (!mv.go('assault')) return false;
    wreck(game.sim, mv.naval!.wrecks);
    this.changed();
    this.reach(2);
    this.fires = this.fires.filter((f) => !f.k);
    this.blaze(LANDING_ACT.sec + 14);
    game.openLanding();
    return true;
  }
  private clear(): void {
    this.fires = [];
    this.booms = [];
    this.flashes = [];
    this.barrage.stop();
  }
  /** 해안 전체에 피어오르는 연기 기둥과 잔불 */
  private blaze(sec: number): void {
    const broken = this.mv.naval!.targets.filter((t) => t.destroyed).map((t) => ({ x: t.x - 1, y: t.solid.y1, z: t.z }));
    this.fires.push(...[...EMBERS, ...broken].map((p) => ({ ...p, left: sec, k: 4 })));
  }
  /** 돌파구를 점령했다: 공습 경보와 대공포 탑승 표시 */
  private alarm(): boolean {
    const { mv, game } = this;
    if (!mv.go('aa-prompt')) return false;
    this.count();
    this.link?.cleared(1);
    this.ui.phase(mv);
    this.ui.mount(true);
    game.sound.siren();
    game.talk.force(scene('tide-alarm'), game.sim.time);
    game.hud.banner('공습 경보! 대공포로 이동하세요', 'enemy');
    return true;
  }
  private count(): void {
    const { player, points } = this.game.sim;
    this.mv.assault = { points: points.slice(0, 2).filter((p) => p.owner === 'ally').length, kills: player.kills, deaths: player.deaths };
  }
  mount(): boolean {
    const { mv, game } = this;
    if (game.phase !== 'playing' || !mv.go('aa-intro')) return false;
    this.count();
    this.man();
    this.changed();
    return true;
  }
  private man(): void {
    this.clear();
    this.mv.man(this.game.sim.tickets.ally, mulberry32(Date.now()));
    this.game.sim.tickets.ally = this.mv.aa!.tickets;
  }
  completeAA(): boolean {
    if (this.mv.phase !== 'aa') return false;
    this.mv.aa!.complete();
    this.drain();
    return true;
  }
  private settle(): void {
    const { mv, game } = this;
    if (this.link) return this.link.cleared(2);
    if (!mv.go('debrief')) return;
    const s = mv.settle(this.tally);
    this.store();
    game.setPhase('ended');
    this.changed();
    this.ui.openDebrief(s, this.tally);
    game.campaign.guard();
    game.sound.win();
  }
  /** 티켓이 바닥났다. 이 시점만 다시 할 수 있다. */
  private fail(): void {
    const { mv, game } = this;
    if (!game.mp.settle(false) || !mv.go('failed')) return;
    this.link?.failed(true);
    game.setPhase('ended');
    this.changed();
    this.ui.openFailed(mv.failedAt);
    game.campaign.guard();
    game.sound.lose();
  }
  retry(): boolean {
    const { mv, game } = this;
    if (mv.phase !== 'failed') return false;
    this.link?.failed(false);
    if (mv.failedAt === 'assault') {
      game.deploy('landing', 1);
      this.ui.close();
      return this.storm();
    }
    mv.go('aa');
    game.sim.tickets.ally = 0;
    this.man();
    game.setPhase('playing');
    this.ui.close();
    this.changed();
    this.look(mv.aa!.yaw, mv.aa!.pitch);
    game.input.lock();
    return true;
  }
  /** 보병 매치가 끝났다는 규칙의 알림을 가로챈다 */
  ended(win: boolean): void {
    this.game.sim.winner = null;
    if (this.mv.phase !== 'assault') return;
    if (win) this.alarm();
    else this.fail();
  }
  /** 전투 밖으로 나간다. 남긴 것 없이 맵을 되돌린다. */
  leave(): void {
    const { mv } = this;
    this.link = this.ui.names = null;
    if (!mv.active) return;
    mv.reset();
    this.clear();
    this.navalView!.group.visible = this.aaView!.group.visible = false;
    this.clearAir();
    this.ui.phase(mv);
    this.ui.mount(false);
    this.ui.close();
  }

  /** 지금 단계를 바로 끝낸다 (자동 검증용) */
  advance(): void {
    const { mv, game } = this;
    if (mv.phase === 'naval') this.completeNaval();
    else if (mv.phase === 'assault') {
      game.skipLanding();
      game.sim.captureStage(2);
      this.alarm();
    } else if (mv.phase === 'aa-prompt') this.mount();
    else if (mv.phase === 'aa') {
      this.completeAA();
      if (mv.phase === 'aa') this.settle();
    } else this.skip();
  }
  /** 앞 단계를 모두 끝낸 것으로 치고 그 단계부터 시작한다 */
  startAt(to: MultiviewPhase = 'naval'): boolean {
    const order: readonly MultiviewPhase[] = ['naval', 'transition', 'assault', 'aa-prompt', 'aa-intro', 'aa', 'debrief'];
    const stop = to === 'failed' ? 'aa' : to;
    if (!order.includes(stop)) return false;
    this.start();
    while (this.mv.phase !== stop) this.advance();
    if (to === 'failed') {
      this.mv.aa!.collapse();
      this.drain();
    }
    return true;
  }

  /* ---------- 매 프레임 ---------- */
  step(dt: number): void {
    const { mv, game } = this;
    if (!mv.active) return;
    const over = mv.step(dt);
    if (mv.cut) {
      if (this.ui.caption(mv.cut, mv.elapsed)) game.sound.squelch();
      if (over) this.skip();
    }
    if (mv.phase === 'naval') this.stepNaval(dt);
    else if (mv.phase === 'assault' || mv.phase === 'aa-prompt') this.stepAssault();
    else if (mv.aa) this.stepAa(dt);
    this.stepBarrage(dt);
    this.smoke(dt);
  }

  private stepNaval(dt: number): void {
    const { game } = this;
    const n = this.mv.naval!;
    const { state, pressed } = game.input;
    n.aim(state.yaw, state.pitch);
    this.look(n.yaw, n.pitch);
    if (pressed.ads) this.zoom();
    if (pressed.fire) this.fire();
    pressed.fire = pressed.ads = false;
    n.step(dt);
    this.drain();
    if (n.corridorOpen && (this.hold -= dt) <= 0) return void this.sail();
    // 살아 있는 토치카가 상륙정이 기다리는 바다를 훑는다
    if ((this.potT -= dt) > 0) return;
    this.potT = 0.35 + Math.random() * 1.1;
    const live = game.sim.pillboxes.filter((b) => b.alive);
    const b = live[Math.floor(Math.random() * live.length)];
    if (!b) return;
    v1.set(b.def.x, b.def.y, b.def.z);
    game.fx.muzzle(v1, 4, 0);
    game.fx.tracerLine(v1, { x: -92 - Math.random() * 20, y: 0.5, z: rnd(34) }, 0xffa04a);
  }

  private stepAssault(): void {
    const { mv, game } = this;
    const { sim } = game;
    // 디브리프로 끝나지 않고 대공포로 이어진다: 막을 닫는 시계를 붙잡아 둔다
    sim.outro = Math.min(sim.outro, 1);
    if (mv.phase === 'assault') {
      // '점령!' 배너를 읽을 틈을 두고 사이렌이 운다
      if (sim.outro >= 0.9) this.alarm();
      return;
    }
    if (!sim.player.alive) sim.player.respawnT = Math.min(sim.player.respawnT, 1);
  }
  /** 보병 시점에서 끼어드는 이 작전만의 장면 */
  scene(): Scene | null {
    const { mv, game } = this;
    if (mv.phase !== 'assault') return null;
    const { player: p, time } = game.sim;
    const fresh = (id: string): boolean => !game.talk.played.includes(id);
    if (fresh('tide-ashore')) return time > 0.6 ? scene('tide-ashore') : null;
    const near = mv.naval!.targets.some((t) => t.destroyed && t.y < 5 && Math.hypot(t.x - p.x, t.z - p.z) < RUBBLE_NEAR);
    return near && fresh('tide-rubble') ? scene('tide-rubble') : null;
  }

  private stepAa(dt: number): void {
    const { mv, game } = this;
    const a = mv.aa!;
    if (mv.phase === 'aa') {
      const { state, pressed } = game.input;
      a.aim(state.yaw, state.pitch);
      this.look(a.yaw, a.pitch);
      a.trigger = state.fire || pressed.fire || game.input.held('Space');
      pressed.fire = pressed.ads = false;
    }
    if (!mv.cut) a.step(dt);
    this.drain();
    game.sim.tickets.ally = a.tickets;
  }

  /** 규칙이 남긴 사건을 화면과 소리로 옮긴다 */
  private drain(): void {
    const { naval, aa, phase } = this.mv;
    if (phase === 'naval') for (const e of naval!.events.splice(0)) this.onNaval(e);
    if (aa) for (const e of aa.events.splice(0)) this.onAa(e);
  }
  private speak(id: string, line: Line): void {
    this.game.talk.force({ id, title: '', lines: [line] } as unknown as Scene, this.mv.time);
  }

  private onNaval(e: NavalEvent): void {
    const { game } = this;
    const n = this.mv.naval!;
    const { sound, hud, fx } = game;
    if (e.t === 'ready') return sound.breech();
    if (e.t === 'open') {
      this.hold = OPEN_HOLD;
      this.barrage.start();
      this.blaze(12);
      sound.captured();
      return hud.banner('통로 개방! 상륙정 진입', 'ally');
    }
    if (e.t === 'fire') {
      this.navalView!.fired();
      this.kick = 1;
      game.trauma = 0.85;
      sound.naval();
      const at = this.navalView!.muzzle(n.fired - 1, new THREE.Vector3());
      this.ring(at);
      // 함대가 잇따라 쏜다. 탄착이 헷갈리지 않게 절벽 너머로 넘긴다.
      this.barrage.support();
      this.flashes.push(...[0.16, 0.3, 0.42, 0.6].map((wait, i) => ({ ship: 1 + (i % 2), wait })));
      fx.muzzle(at, 9, 120);
      for (let i = 0; i < 26; i++) {
        const hot = i > 17;
        fx.emit({ x: at.x + rnd(0.8), y: at.y + rnd(0.5), z: at.z + rnd(0.8), vx: 9 + Math.random() * 16, vy: 1 + rnd(2), vz: rnd(5) + 3, life: hot ? 0.22 : 1.1 + Math.random() * 0.9, size: hot ? 1.8 : 1.5, grow: hot ? 2 : 3.4, color: hot ? 0xffa23a : i % 2 ? 0xb4aca4 : 0x8a827c, alpha: hot ? 0.9 : 0.34, add: hot ? 0.8 : 0, drag: 3 });
      }
      return;
    }
    const { at, target: t, broke, direct } = e;
    this.navalView!.scars(n.craters, n.wrecks);
    if (e.ground === 'water') game.shell(at.x, at.z);
    this.burst(at, e.ground === 'water');
    sound.explosion(26, game.distPan(at.x, at.y, at.z)[1] * 0.6, true);
    game.trauma = Math.max(game.trauma, t ? 0.55 : 0.36);
    if (!t) {
      const near = n.targets.filter((q) => !q.destroyed).sort((a, b) => flatDist(a, at) - flatDist(b, at))[0];
      return this.ui.say('naval', near ? `빗나감 — ${near.id}${this.offset(near, at)}` : '빗나감', this.mv.time);
    }
    this.ui.struck(n.targets.indexOf(t));
    if (!broke) {
      hud.banner(direct ? `직격! ${t.id}` : `근접 명중 ${t.id}`, 'ally');
      this.ui.say('naval', direct ? `직격! ${t.id} — 내구 ${t.hp}` : `${t.id} 근접 — 표적에서${this.offset(t, at)}`, this.mv.time);
      this.fires.push({ x: t.x - 1, y: t.solid.y1, z: t.z, left: 7 });
      return this.speak(`tide-hit-${t.id}`, direct ? TIDE.hit(t.id) : TIDE.near(t.id));
    }
    wreck(game.sim, n.wrecks);
    this.booms.push(...cookoffs({ x: t.x, y: Math.max(t.solid.y0, t.solid.y1 - 1), z: t.z }));
    hud.banner(direct ? `직격! ${t.id} 파괴` : `${t.id} 파괴`, 'ally');
    this.ui.say('naval', `${t.id} 침묵 — 남은 표적 ${n.left}`, this.mv.time);
    this.speak(`tide-down-${t.id}`, TIDE.down(t.id));
  }
  /** "보다 12m 멀리 · 5m 왼쪽" */
  private offset(t: Target, at: Vec3): string {
    const { over, right } = spotting(t, at);
    const say = (n: number, plus: string, minus: string): string => (Math.abs(n) < 1 ? '' : ` ${Math.round(Math.abs(n))}m ${n > 0 ? plus : minus}`);
    return `${say(over, '멀리', '가까이')}${say(right, '오른쪽', '왼쪽')}` || ' 바로 앞';
  }
  /** 바다 위 먼 눈에도 보이도록 크게 솟는 물기둥이나 흙기둥 */
  private burst({ x, y, z }: Vec3, water: boolean): void {
    const { fx } = this.game;
    if (!water) fx.explosion(x, y, z, true, true);
    for (let i = 0; i < 44; i++) {
      const k = Math.random();
      fx.emit({
        x: x + rnd(1.4), y: y + 0.5, z: z + rnd(1.4), vx: rnd(5) * (1.2 - k), vy: 7 + k * 17, vz: rnd(5) * (1.2 - k), life: 1.5 + k * 1.3, size: 0.9 + Math.random() * 0.8, grow: 1.1,
        color: water ? 0xe4eef2 : i % 3 ? 0x7a6248 : 0x4c3f36, alpha: 0.72, gravity: 12, drag: 0.35,
      });
    }
    if (water) return;
    this.fires.push({ x, y, z, left: 5 });
    // 바다에서도 읽히는 충격파 고리
    for (let i = 0; i < 28; i++) {
      const a = (i / 28) * Math.PI * 2;
      fx.emit({ x, y: y + 0.5, z, vx: Math.cos(a) * 24, vy: 0.8, vz: Math.sin(a) * 24, life: 0.8, size: 1.5, grow: 3, color: 0xe0c8a0, alpha: 0.42, drag: 2.6 });
    }
  }

  private onAa(e: AAEvent): void {
    const { game } = this;
    const { sound, hud, fx } = game;
    const a = this.mv.aa!;
    const { time } = this.mv;
    switch (e.t) {
      case 'shot':
        this.aaView!.fired(e.side);
        sound.flak(e.side);
        fx.muzzle(this.aaView!.muzzle(e.side, v1), 0.75, 16);
        game.trauma = Math.max(game.trauma, 0.24);
        break;
      case 'overheat':
        sound.overheat();
        this.ui.say('aa', '과열 — 냉각 중', time);
        if (!game.talk.scene) this.speak('tide-hot', TIDE.hot);
        break;
      case 'cooled':
        sound.breech();
        break;
      case 'wave':
        hud.banner(`편대 ${e.no}/${a.waves} 접근 · ${e.count}기`, 'enemy');
        if (e.no > 1) game.talk.force(scene(`tide-wave${e.no}`), time);
        sound.order();
        break;
      case 'dive':
        sound.dive(game.distPan(e.plane.x, e.plane.y, e.plane.z)[1]);
        this.ui.say('aa', '급강하! 붉은 고리에 떨어진다', time);
        break;
      case 'release':
        sound.warn(1);
        break;
      case 'bomb': {
        fx.explosion(e.x, 0, e.z, true, true);
        const [d, pan] = game.distPan(e.x, 1, e.z);
        sound.explosion(d, pan, true);
        game.trauma = Math.min(1, game.trauma + clamp(1.1 - d / 46, 0.35, 1));
        game.shower(clamp(1 - d / 22, 0, 1));
        this.fires.push({ x: e.x, y: 0.3, z: e.z, left: 9 });
        this.ui.say('aa', `폭격 피해 — 아군 티켓 −${e.loss}`, time);
        this.speak('tide-bombed', TIDE.bombed);
        break;
      }
      case 'hit': {
        const { x, y, z } = e.plane;
        sound.hit(false);
        for (let i = 0; i < 9; i++) fx.emit({ x: x + rnd(1.6), y: y + rnd(0.8), z: z + rnd(1.6), vx: e.plane.vx * 0.6 + rnd(14), vy: rnd(12), vz: e.plane.vz * 0.6 + rnd(14), life: 0.35, size: 0.7, color: i % 2 ? 0xffc861 : 0xff7a22, add: 1 });
        break;
      }
      case 'kill': {
        const { x, y, z } = e.plane;
        fx.explosion(x, y, z, false, true);
        sound.explosion(game.distPan(x, y, z)[0] * 0.35, game.distPan(x, y, z)[1], true);
        sound.kill(false);
        if (e.streak >= 2) sound.streak(e.streak);
        hud.banner(e.left ? `적기 격추! 남은 ${e.left}` : '마지막 적기 격추!', 'ally');
        this.ui.say('aa', e.streak >= 2 ? `연속 격추 ×${e.streak}` : `격추 +${AA.kill}`, time);
        if (!e.left) game.talk.force(scene('tide-clear'), time);
        else {
          const list = e.saved ? TIDE.saves : TIDE.cheers;
          this.speak(`tide-cheer-${this.cheer}`, list[this.cheer++ % list.length]!);
        }
        break;
      }
      case 'crash':
        if (e.water) {
          game.shell(e.x, e.z);
          this.burst(e, true);
        } else {
          fx.explosion(e.x, e.y, e.z, true, true);
          sound.explosion(...game.distPan(e.x, e.y, e.z), true);
          this.fires.push({ x: e.x, y: e.y, z: e.z, left: 12 });
        }
        break;
      case 'done':
        this.settle();
        break;
      case 'fail':
        this.fail();
        break;
    }
  }

  /* ---------- 해안 포격 ---------- */
  /** 일제 사격을 지금 시작한다. 함포 시점부터 상륙정이 해변에 닿기 전까지만 된다. */
  navalBarrage(): boolean {
    const { mv, game } = this;
    if (mv.phase !== 'naval' && mv.phase !== 'transition' && !(mv.phase === 'assault' && game.landing.active)) return false;
    this.barrage.start();
    return true;
  }
  private stepBarrage(dt: number): void {
    const { mv, game, barrage } = this;
    const ashore = mv.phase !== 'naval' && mv.phase !== 'transition' && !game.landing.active;
    if (ashore) {
      // 해변에 내린 뒤에는 앞을 가리지 않게 연기를 거둔다
      barrage.stop();
      this.booms = [];
      for (const f of this.fires) if (f.k) f.left = Math.min(f.left, 12);
      return;
    }
    for (const e of barrage.step(dt)) this.onBarrage(e);
    for (const f of this.flashes) if ((f.wait -= dt) <= 0) this.flash(f.ship);
    this.flashes = this.flashes.filter((f) => f.wait > 0);
    for (const b of this.booms) if ((b.wait -= dt) <= 0) this.cookoff(b);
    this.booms = this.booms.filter((b) => b.wait > 0);
    // 포탄이 끄는 연기 자국
    if ((this.trailT -= dt) > 0) return;
    this.trailT = 0.022;
    for (const p of [...mv.naval!.shells.map(shellAt), ...barrage.shells.map(salvoAt)]) {
      game.fx.emit({ x: p.x + rnd(0.3), y: p.y + rnd(0.3), z: p.z + rnd(0.3), vx: rnd(0.4), vy: 0.3, vz: rnd(0.4), life: 1.5, size: 0.7, grow: 1.1, color: 0xb9b0a8, alpha: 0.34, drag: 1 });
    }
  }
  /** 먼 배의 포구 자리 */
  private flash(ship: number): void {
    const { game: { fx, sound }, game } = this;
    const { x, y, z } = FLEET[ship]!;
    const at = v1.set(NAVAL.muzzle.x + x, NAVAL.muzzle.y + y, NAVAL.muzzle.z + z);
    fx.muzzle(at, 13, 60);
    for (let i = 0; i < 7; i++) fx.emit({ x: at.x + rnd(1), y: at.y + rnd(0.6), z: at.z + rnd(1), vx: 8 + Math.random() * 12, vy: 1.5 + rnd(2), vz: rnd(4), life: 1.6 + Math.random(), size: 2, grow: 3.4, color: i % 2 ? 0xb4aca4 : 0x8a827c, alpha: 0.4, drag: 2.6 });
    const [d, pan] = game.distPan(at.x, at.y, at.z);
    sound.cannon(Math.min(d, 90), pan);
    game.trauma = Math.max(game.trauma, 0.4);
  }
  /** 포구에서 벌어지는 연기 고리 */
  private ring({ x, y, z }: Vec3): void {
    const { fx } = this.game;
    for (let i = 0; i < 22; i++) {
      const a = (i / 22) * Math.PI * 2;
      fx.emit({ x: x + 1, y, z, vx: 7, vy: Math.sin(a) * 7, vz: Math.cos(a) * 7, life: 1.1, size: 0.7, grow: 2, color: 0xd6cec4, alpha: 0.42, drag: 2.4 });
    }
  }
  private onBarrage(e: BarrageEvent): void {
    const { game } = this;
    const { fx, sound } = game;
    if (e.t === 'salvo') {
      if (this.mv.phase === 'naval') {
        this.navalView!.fired();
        this.kick = 1;
        this.ring(this.navalView!.muzzle(0, new THREE.Vector3()));
      }
      sound.naval();
      game.trauma = Math.max(game.trauma, 0.8);
      return;
    }
    // 대본의 배에서 보면 함대는 등 뒤에 있다. 섬광은 구축함이 보일 때만 그린다.
    if (e.t === 'fire') return e.shell.ship && !this.sailing && this.mv.phase !== 'assault' ? this.flash(e.shell.ship) : undefined;
    const { x, y, z } = e.at;
    const [d, pan] = game.distPan(x, y, z);
    sound.explosion(Math.min(d * 0.35, 60), pan, true);
    game.trauma = Math.max(game.trauma, clamp(0.75 - d / 420, 0.15, 0.6));
    fx.muzzle(v1.set(x, y + 2, z), 15, 90);
    this.pillar(e.at, 2.1);
    game.world.coast!.shell(x, y, z, e.ground !== 'water');
  }
  /** 모래와 불과 검은 연기가 차례로 솟는 기둥 */
  private pillar({ x, y, z }: Vec3, k: number): void {
    const { fx } = this.game;
    for (let i = 0; i < 9; i++) fx.emit({ x: x + rnd(1.6 * k), y: y + 1, z: z + rnd(1.6 * k), vx: 0.8 + rnd(0.6), vy: (4 + i * 0.9) * k, vz: rnd(0.7), life: 3.4 + Math.random() * 2, size: 2.4 * k, grow: 1.7, color: i % 3 ? 0x2a2524 : 0x4b423c, alpha: 0.62, drag: 0.45 });
    for (let i = 0; i < 17; i++) {
      const up = Math.random();
      fx.emit({ x: x + rnd(1.2), y: y + 0.4, z: z + rnd(1.2), vx: rnd(6) * (1.2 - up), vy: (7 + up * 17) * Math.sqrt(k), vz: rnd(6) * (1.2 - up), life: 1.5 + up, size: (1 - up * 0.3) * k, grow: 1.1, color: i % 3 ? 0xa08058 : 0x6c5640, alpha: 0.82, gravity: 12, drag: 0.3 });
    }
    for (let i = 0; i < 12; i++) fx.emit({ x: x + rnd(1), y: y + 0.6, z: z + rnd(1), vx: rnd(2.4), vy: (4 + i * 1.1) * k, vz: rnd(2.4), life: 0.55 + Math.random() * 0.5, size: 2.1 * k, grow: 1.2, color: i % 3 ? 0xff6a1a : 0xffb54a, alpha: 0.72, add: 0.45, drag: 1.4 });
    fx.debris(x, y + 0.6, z, 0, 1, 0, 0x7d6a50, 5, 0.22 * k, 9, 2.4, y);
  }
  /** 탄약이 터지는 유폭: 콘크리트 조각과 불꽃이 함께 솟는다 */
  private cookoff({ x, y, z, size }: Cookoff): void {
    const { game } = this;
    const { fx, sound } = game;
    const at = { x, y, z };
    if (size === 1) fx.explosion(x, y, z, true, true, 1.5);
    else fx.muzzle(v1.set(x, y + 1.5, z), 12 * size, 60);
    this.pillar(at, 0.7 + size * 0.7);
    fx.debris(x, y + 1, z, -0.3, 1, 0, 0x6b645d, Math.round(12 * size), 0.34, 11, 3, 0);
    fx.debris(x, y + 1, z, 0, 1, 0, 0x37322f, Math.round(8 * size), 0.2, 14, 3, 0, [0.4, 0.4, 2.6]);
    for (let i = 0; i < 18 * size; i++) fx.emit({ x, y: y + 1, z, vx: rnd(11), vy: 9 + Math.random() * 15, vz: rnd(11), life: 1.1 + Math.random() * 0.8, size: 0.32, color: 0xffb648, add: 1, gravity: 13 });
    const [d, pan] = game.distPan(x, y, z);
    sound.explosion(Math.min(d * 0.3, 50), pan, true);
    game.trauma = Math.max(game.trauma, 0.3 + size * 0.25);
  }

  /** 불타는 자리와 맞은 기체가 끄는 연기 */
  private smoke(dt: number): void {
    const { fx } = this.game;
    this.fires = this.fires.filter((f) => (f.left -= dt) > 0);
    if ((this.smokeT -= dt) > 0) return;
    this.smokeT = 0.07;
    for (const f of this.fires) {
      const k = f.k ?? 1;
      if (Math.random() < 0.55) fx.emit({ x: f.x + rnd(0.8 * k), y: f.y + 0.4, z: f.z + rnd(0.8 * k), vx: 1.1, vy: 3.4 + Math.random() * 1.6 * k, vz: rnd(0.5), life: 4.2 + k * 0.6, size: 1.2 * k, grow: 1.7, color: Math.random() < 0.6 ? 0x2c2728 : 0x4a4041, alpha: 0.5 });
      if (Math.random() < 0.4) fx.emit({ x: f.x + rnd(0.6), y: f.y, z: f.z + rnd(0.6), vy: 2.6 * k, life: 0.5, size: 1.3 * k, grow: -0.5, color: 0xff7a22, alpha: 0.7, add: 1 });
    }
    for (const p of this.mv.aa?.planes ?? []) if (p.state === 'falling' || (p.alive && p.hp < PLANES[p.kind].hp * 0.65)) this.trail(p);
  }
  private trail(p: Plane): void {
    const { fx } = this.game;
    const down = p.state === 'falling';
    for (let i = 0; i < (down ? 3 : 1); i++) {
      const k = Math.random() * 0.07;
      fx.emit({ x: p.x - p.vx * k, y: p.y - p.vy * k, z: p.z - p.vz * k, vx: rnd(1), vy: 1, vz: rnd(1), life: down ? 3 : 1.4, size: down ? 1.8 : 0.9, grow: down ? 1.9 : 1.2, color: down ? 0x241f20 : 0x6d6766, alpha: 0.55 });
    }
    if (down) fx.emit({ x: p.x, y: p.y, z: p.z, vx: p.vx * 0.8, vy: p.vy * 0.8, vz: p.vz * 0.8, life: 0.3, size: 3.2, grow: 1, color: 0xff8a2a, alpha: 0.85, add: 1 });
  }

  /** 함포·대공포·컷신의 카메라 */
  camera(dt: number): void {
    const { game, mv } = this;
    const c = game.camera;
    c.up.set(0, 1, 0);
    if (mv.cut) {
      const s = cutView(mv.cut, mv.elapsed);
      const { lead } = this;
      game.trauma = Math.max(0, game.trauma - dt * 1.5);
      const sh = game.still.matches ? 0 : game.trauma ** 2 * 0.5;
      const t = mv.time * 38;
      c.position.set(s.x - lead + Math.sin(t * 0.9) * sh * 0.3, s.y + Math.sin(t * 1.2 + 1) * sh * 0.4, s.z);
      c.lookAt(s.lx - lead, s.ly, s.lz);
      return game.setFov(mv.cut === 'transition' ? lerp(50, 62, smooth(2.2, 5, mv.elapsed)) : 75);
    }
    game.trauma = Math.max(0, game.trauma - dt * 1.5);
    const sh = game.still.matches ? 0 : game.trauma ** 2;
    const t = mv.time * 38;
    if (mv.phase === 'naval') {
      const n = mv.naval!;
      const { yaw, pitch } = n.sight;
      const { eye } = NAVAL;
      this.kick = Math.max(0, this.kick - dt * 1.7);
      const jolt = game.still.matches ? 0 : this.kick ** 2 * 0.022;
      this.fov = lerp(this.fov, n.zoomed ? ZOOM_FOV : GUN_FOV, dt ? damp(14, dt) : 0);
      const k = this.fov / 75;
      c.position.set(eye.x + Math.sin(t * 0.9) * sh * 0.1, eye.y + Math.sin(t * 1.2 + 1) * sh * 0.12, eye.z);
      c.rotation.set(pitch + jolt * k * 2 + Math.sin(t * 1.1) * sh * 0.05 * k, yaw + Math.sin(t * 0.83 + 2) * sh * 0.04 * k, Math.sin(mv.time * 0.5) * 0.006 * (n.calm ? 0 : 1) + Math.sin(t * 1.27) * sh * 0.03, 'YXZ');
      return game.setFov(this.fov);
    }
    const a = mv.aa!;
    c.position.set(AA.post.x + Math.sin(t * 0.91) * sh * 0.05, AA.post.y + AA.seat + Math.sin(t * 1.19 + 1) * sh * 0.05, AA.post.z);
    c.rotation.set(a.pitch + Math.sin(t * 1.1) * sh * 0.045, a.yaw + Math.sin(t * 0.83 + 2) * sh * 0.035, Math.sin(t * 1.27 + 4) * sh * 0.05, 'YXZ');
    game.setFov(75);
  }

  /** 카메라가 자리를 잡은 뒤: 3D와 HUD를 맞춘다 */
  draw(dt: number): void {
    const { mv, game } = this;
    if (!mv.active) return;
    const sea = mv.phase === 'naval' || mv.phase === 'transition';
    if (sea) {
      // 수평선까지 보이게 안개를 걷었다가, 상륙정이 해변에 다가가는 동안 되돌린다
      const e = ENVIRONMENTS[game.envId];
      const k = mv.phase === 'naval' ? 0 : smooth(1.6, cutSec('transition'), mv.elapsed);
      // 포연이 하늘을 덮으며 상륙 대본의 어둠으로 이어진다
      const { dark, haze } = LANDING_ACT;
      game.dim(lerp(1, dark, k), { ...e, fog: lerp(Math.min(e.fog, 0.0021), e.fog * haze, k), lowFog: lerp(Math.min(e.lowFog, 0.0006), e.lowFog * haze, k) });
    }
    this.navalView!.update(dt, mv.naval!, sea && !this.sailing, mv.time);
    this.navalView!.air(this.tracers(), game.camera.position);
    // 진지에는 벽이 없어 보병이 지나다니는 동안에는 세우지 않는다
    this.aaView!.update(dt, mv.aa, mv.view === 3 || mv.phase === 'aa-prompt', game.world.time.value);
    if (mv.phase === 'naval') this.ui.naval(mv.naval!, game.camera, mv.time);
    else if (mv.phase === 'aa') this.ui.aa(mv.aa!, game.camera, mv.time);
  }

  /** 날아가는 포탄 모두의 자리와 속도 */
  private tracers(): (Vec3 & { vx: number; vy: number; vz: number })[] {
    const of = <T extends { left: number }>(s: T, at: (s: T) => Vec3): Vec3 & { vx: number; vy: number; vz: number } => {
      const [p, q] = [at(s), at({ ...s, left: s.left - 0.02 })];
      return { ...p, vx: q.x - p.x, vy: q.y - p.y, vz: q.z - p.z };
    };
    return [...this.mv.naval!.shells.map((s) => of(s, shellAt)), ...this.barrage.shells.map((s) => of(s, salvoAt))];
  }

  /* ---------- 자동 검증용 ---------- */
  navalAim(yaw?: number, pitch?: number): boolean {
    const n = this.mv.naval;
    if (this.mv.phase !== 'naval' || !n) return false;
    // 비우면 살아 있는 첫 표적의 한가운데를 겨눈다
    const t = n.targets.find((q) => !q.destroyed);
    const to = yaw === undefined && t ? aimAt(t) : { yaw: n.yaw, pitch: n.pitch };
    n.aim(yaw ?? to.yaw, pitch ?? to.pitch);
    this.look(n.yaw, n.pitch);
    return true;
  }
  /** 비우면 겨누고 있는 기체의 앞을 자동으로 따라가며 쏜다 */
  setFiring(on: boolean): boolean {
    if (this.mv.phase !== 'aa') return false;
    const { aa } = this.mv;
    const p = on && aa!.focus;
    const at = p && aa!.leadOf(p);
    if (at) {
      const e = aa!.eye;
      this.look(Math.atan2(e.x - at.x, e.z - at.z), Math.atan2(at.y - e.y, Math.hypot(at.x - e.x, at.z - e.z)));
    }
    this.game.input.state.fire = on;
    return true;
  }
  spawnPlane(kind: PlaneKind = 'raider'): number | null {
    return this.mv.phase === 'aa' && kind in PLANES ? this.mv.aa!.spawn(kind).id : null;
  }
  killPlane(n = 1): number {
    if (this.mv.phase !== 'aa') return 0;
    const count = this.mv.aa!.shootDown(n);
    this.drain();
    return count;
  }

  state() {
    const { mv, game } = this;
    const { naval: n, aa, stats } = mv;
    const c = game.camera;
    const r2 = (x: number): number => Math.round(x * 100) / 100;
    return {
      active: mv.active, phase: mv.phase, view: mv.view, elapsed: mv.elapsed, time: mv.time, cut: mv.cut,
      record: { ...this.tally },
      naval: n && {
        aim: { yaw: n.yaw, pitch: n.pitch, ...n.impact }, zoom: n.zoomed ? NAVAL.zoom : 1, reload: n.reload, ready: n.ready,
        shells: n.shells.map(({ x, z, left }) => ({ x, z, left })),
        targets: n.targets.map((t) => ({ id: t.id, hp: t.hp, destroyed: t.destroyed, hits: t.hits, x: t.x, z: t.z, ...project(t, c) })),
        corridorOpen: n.corridorOpen, fired: n.fired, hits: n.hits, craters: n.craters.length, barrage: this.barrage.state(),
        arc: { apex: r2(apexOf(n.impact)), flight: r2(n.impact.sec) },
      },
      wrecks: n?.wrecks ?? [],
      craters: n?.craters.map((q) => ({ ...q })) ?? [],
      assault: { ...mv.assault },
      aa: aa && {
        mounted: mv.phase === 'aa', yaw: aa.yaw, pitch: aa.pitch, heat: aa.heat, overheated: aa.overheated, firing: aa.firing,
        score: aa.score, kills: aa.kills, total: aa.total, wave: aa.wave, waves: aa.waves, streak: aa.streak, accuracy: aa.accuracy,
        tickets: aa.tickets, lost: aa.lost, shots: aa.shots.length, bombs: aa.bombs.map(({ x1, z1, left }) => ({ x: x1, z: z1, left })),
        planes: aa.planes.filter((p) => p.state !== 'gone').map((p) => {
          const lead = p.alive ? aa.leadOf(p) : null;
          return {
            id: p.id, alive: p.alive, hp: p.hp, kind: p.kind, diving: p.state === 'dive', x: r2(p.x), y: r2(p.y), z: r2(p.z), ...project(p, c),
            dist: Math.round(Math.hypot(p.x - c.position.x, p.y - c.position.y, p.z - c.position.z)),
            lead: lead && { x: r2(lead.x), y: r2(lead.y), z: r2(lead.z), t: r2(lead.t), ...project(lead, c) },
          };
        }),
      },
      debrief: { open: this.ui.debrief.open, stats },
      failed: { open: this.ui.failed.open, at: mv.phase === 'failed' ? mv.failedAt : null },
    };
  }
}
