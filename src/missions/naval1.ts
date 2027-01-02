import { SEA_DAWN } from '../core/environment';
import { clamp, type Rng } from '../core/math';
import { DAWN, DECK_GUN, REPAIR, Strait, VLS, type StraitEvent } from '../core/naval1';
import { bearingOf, far, flat, yawOf } from '../core/navalop';
import type { SeaView } from '../view/missions/navalsea';
import * as THREE from 'three';
import { setAir } from '../view/atmosphere';
import { r2, rnd } from './base';
import { NavalFront } from './navalop';

/** 함교의 시야각: 맨눈과 우클릭 쌍안경 */
const FOV = { bridge: 64, glass: 27 } as const;
/** 휴대폰에서 예측점 쪽으로 끌어 주는 각 */
const PULL = 0.16;

/** 해전 제1막 · 해협 돌파. 구축함 「새벽별」의 함교. */
export class StraitFront extends NavalFront<Strait, SeaView> {
  readonly act = 1;
  readonly env = SEA_DAWN;
  private tracerT = 0;
  private pumpT = 0;

  protected load(): Promise<SeaView> {
    return this.kit.sea();
  }
  protected make(rng: Rng): Strait {
    return new Strait(rng);
  }
  protected ready(g: Strait): void {
    this.view?.reset();
    this.sync(g.aim.yaw, g.aim.pitch);
    this.fov = FOV.bridge;
    this.radio.say('strait');
    this.kit.ui.say(this.game.input.touch ? '화면을 끌어 겨누고 [주포]로 세 포문을 함께 쏩니다' : '마우스로 겨누고 좌클릭으로 세 포문을 함께 쏩니다', 0, 5);
  }

  protected control(g: Strait, dt: number): void {
    const { input } = this.game;
    const { state, taps } = input;
    const lead = g.focus && g.lead(g.focus);
    // 거리는 레이더가 맞춰 주므로 방위만 끌어 준다
    this.pull(lead && { ...lead, y: g.focus!.y }, { ...this.eye, y: DAWN.eye }, PULL, dt);
    g.point(state.yaw, state.pitch);
    this.sync(g.aim.yaw, g.aim.pitch);
    g.me.helm = state.mx;
    const held = state.fire || input.pressed.fire || input.held('Space') || this.auto;
    const hand = g.ciws.mode === 'manual';
    g.trigger = hand && held;
    if (!hand && held) g.fire();
    if (taps.has('KeyE')) this.launch(g);
    if (taps.has('KeyR')) this.toggle(g);
    if (taps.has('KeyF')) g.chaff();
    if (taps.has('KeyQ')) this.mend(g);
  }
  private mend(g: Strait): boolean {
    const wait = g.repairT;
    const ok = g.repair();
    if (!ok && !g.over && (wait > 0 || !g.body.broken)) this.kit.ui.warn(g.mendT > 0 ? '응급수리 중' : wait > 0 ? `응급수리반 정비 ${Math.ceil(wait)}초` : '고칠 곳이 없습니다', g.time, 1.2);
    return ok;
  }
  private launch(g: Strait): boolean {
    const ok = g.launch();
    if (!ok && g.missiles && g.lock.gauge < 1) this.kit.ui.warn(g.lock.track ? '락온이 아직입니다' : '표적에 조준선을 두세요', g.time, 0.9);
    return ok;
  }
  private toggle(g: Strait): string {
    const mode = g.toggleCiws();
    this.game.sound.key();
    this.kit.ui.say(mode === 'auto' ? 'CIWS 자동 요격' : 'CIWS 수동 — 방아쇠로 미사일을 쏩니다', g.time, 2);
    return mode;
  }

  protected hum(g: Strait, dt: number): void {
    const { sound, fx } = this.game;
    sound.engine(0.32 + Math.abs(g.me.helm) * 0.1, 0.4);
    const { ciws } = g;
    sound.ciws(ciws.firing);
    if (ciws.firing && this.view && (this.tracerT -= dt) <= 0) {
      this.tracerT = 0.03;
      const from = this.view.ciwsMuzzle();
      const { prey } = g;
      const d = prey ? Math.max(1, flat(prey, g.me)) : 700;
      const [yaw, pitch] = prey ? [yawOf(from, prey), Math.atan2(prey.y - from.y, d)] : [g.aim.yaw, g.aim.pitch];
      // 굵은 예광탄 줄기가 표적을 따라가고, 그 언저리에서 탄이 튄다
      for (const [fat, wide, color] of [[2.6, 0.006, 0xffd98a], [1.3, 0.016, 0xff8a3a]] as const) {
        const [y, p] = [yaw + rnd(wide), pitch + rnd(wide * 0.8)];
        fx.tracerLine(from, { x: from.x - Math.sin(y) * Math.cos(p) * d, y: from.y + Math.sin(p) * d, z: from.z - Math.cos(y) * Math.cos(p) * d }, color, fat);
      }
      if (Math.random() < 0.6) fx.muzzle(from, 2.2, 0);
      if (Math.random() < 0.3) this.puff(from, 0.9, false, false, 0, 1);
      if (prey && Math.random() < 0.4) this.sparks({ x: prey.x + rnd(5), y: prey.y + rnd(3), z: prey.z + rnd(5) }, 3);
    }
    // 응급수리: 불붙은 자리에 물줄기를 뿌린다
    if (g.mendT <= 0 || !this.view) return;
    if ((this.pumpT -= dt) <= 0) {
      this.pumpT = 0.62;
      sound.pump(true);
    }
    const spot = this.view.wound(Math.floor(Math.random() * Math.max(1, g.body.fires.length)));
    for (const k of [-1, 1]) fx.emit({ x: spot.x + k * 5, y: spot.y + 1.5, z: spot.z + 4, vx: -k * 6 + rnd(1), vy: 6 + rnd(1), vz: -5 + rnd(1), life: 0.9, size: 0.7, grow: 1.9, color: 0xe6f2f6, alpha: 0.6, gravity: 12 });
  }

  protected hear(e: StraitEvent, g: Strait): void {
    const { game, radio } = this;
    const { ui } = this.kit;
    const { sound, fx, hud } = game;
    switch (e.t) {
      case 'phase':
        if (e.phase === 'sweep') return;
        // 첫 파도의 배너와 사이렌은 전투배치가 맡는다
        if (e.phase === 'boats') return ui.say('적 고속정 편대 접근', g.time, 3);
        if (e.phase !== 'clear') {
          radio.say(e.phase);
          hud.banner({ frigates: '적 호위함 접근', flag: '봉쇄 기함 검은닻' }[e.phase], 'enemy');
          sound.siren();
        }
        return;
      case 'contact':
        sound.contact();
        return void radio.say('sweep', { b: `${bearingOf(yawOf(g.me, e.foe))}도`, r: far(flat(g.me, e.foe)) });
      case 'quarters':
        sound.quarters();
        hud.banner('전투배치 발령', 'enemy');
        radio.say('quarters');
        return void (g.phase === 'boats' && e.why === 'contact' && radio.say('boats'));
      case 'gun': {
        const at = this.view!.gunMuzzle(e.no);
        fx.muzzle(at, 9, 0);
        for (let i = 0; i < 8; i++) this.puff({ x: at.x + rnd(1.4), y: at.y + rnd(0.8), z: at.z - 3 }, 2.6, false, i < 3, -6, 1.7);
        sound.deckGun(0, (e.no % 2 ? -0.25 : 0.25) * Math.min(1, e.no));
        // 포문이 잇따라 나갈수록 함체가 크게 울린다
        return this.jolt(0.34 + e.no * 0.08);
      }
      case 'foegun': {
        const { x, z } = e.foe;
        fx.muzzle(new THREE.Vector3(x, 13, z), 26, 0, 0.12);
        return sound.deckGun(...game.distPan(x, 13, z));
      }
      case 'shelldown':
        this.flak(e.at, 1.1);
        return ui.say('CIWS가 적 포탄을 떨어뜨렸습니다', g.time, 1.2);
      case 'splash': {
        // 먼 탄착도 눈에 띄게 멀수록 크게 솟는다
        this.column(e.at, clamp(flat(e.at, g.me) / 300, 2.1, 6));
        return sound.shellFall(...game.distPan(e.at.x, e.at.y, e.at.z));
      }
      case 'burst':
        this.boom(e.at, e.direct ? 3.4 : 2.4);
        if (!e.direct) this.column(e.at, 3);
        ui.hit(false);
        ui.say(e.direct ? `명중 · ${e.foe.name}` : `근접 신관 · ${e.foe.name}`, g.time, 1.2);
        return sound.hit(false);
      case 'beep':
        return sound.lockBeep(e.full ? 1500 : 980, e.full);
      case 'locked':
        return void radio.say('locked', { name: e.name });
      case 'launch':
        this.flame(e.at, 1.6);
        sound.vls();
        this.jolt(0.4);
        return void radio.say('fired');
      case 'dry':
        ui.warn({ gun: '주포 탄 없음', missile: '대함 미사일 없음', chaff: '채프 없음', ciws: 'CIWS 탄약 없음', repair: '응급수리반이 더 없습니다' }[e.what], g.time, 1.4);
        return sound.dry();
      case 'hit':
        this.boom(e.at, 5, true);
        ui.hit(false);
        ui.say(`대함 미사일 명중 · ${e.foe.name}`, g.time, 1.6);
        return sound.hit(false);
      case 'stopped':
        this.flak(e.at, 1.4);
        return void radio.say('stopped');
      case 'sunk':
        this.boom({ x: e.foe.x, y: 8, z: e.foe.z }, 6, true);
        this.column(e.foe, 4);
        ui.hit(true);
        sound.kill(true);
        hud.banner(`${e.foe.name} 격침`, 'ally');
        return void radio.say('sunk', { name: e.foe.name, n: e.left });
      case 'inbound':
        sound.missile(...game.distPan(e.crow.x, e.crow.y, e.crow.z));
        return void radio.say('inbound', { b: `${bearingOf(yawOf(g.me, e.crow))}도` });
      case 'splashed':
        this.boom(e.at, 2.2);
        ui.say(e.by === 'ciws' ? 'CIWS 요격 성공' : '미사일 요격 성공', g.time, 1.4);
        return void radio.say('splashed');
      case 'chaff': {
        sound.chaff();
        const c = g.clouds.at(-1)!;
        // 발사기에서 세 발이 솟아 차례로 터지고, 은박이 반짝이며 가라앉는다
        const from = this.view!.ciwsMuzzle();
        const pods = [-1, 0, 1].map((k) => ({ x: c.x + k * 15, y: c.y + 4 - Math.abs(k) * 5, z: c.z - k * 9 }));
        for (const p of pods) {
          fx.tracerLine(from, p, 0xffe9c0, 2);
          fx.muzzle(new THREE.Vector3(p.x, p.y, p.z), 9, 0, 0.1);
          this.sparks(p, 10);
        }
        for (let i = 0; i < 84; i++) fx.emit({ x: pods[i % 3]!.x + rnd(11), y: pods[i % 3]!.y + rnd(8), z: pods[i % 3]!.z + rnd(11), vx: rnd(4), vy: rnd(2) - 1.2, vz: rnd(4), life: 2.6 + Math.random() * 2.2, size: i % 3 ? 0.55 : 5, grow: i % 3 ? 0 : 2.6, color: i % 3 ? 0xffffff : 0xcfd6dc, alpha: i % 3 ? 0.95 : 0.3, add: i % 3 ? 0.8 : 0, drag: 0.4 });
        return ui.say(`채프 살포 · 남은 ${e.n}`, g.time, 1.4);
      }
      case 'decoyed':
        ui.say('채프 기만 성공', g.time, 1.4);
        return void radio.say('decoyed');
      case 'hurt':
        this.boom(e.at, e.by === 'missile' ? 4 : 2, e.by === 'missile');
        this.jolt(e.by === 'missile' ? 1 : 0.55);
        sound.clang(0, 0);
        ui.pulse();
        ui.warn(e.by === 'missile' ? `미사일 피격 — 화재·침수 · ${game.input.touch ? '[수리]' : '[Q] 응급수리'}` : '함포 피격', g.time, e.by === 'missile' ? 3.2 : 1.8);
        return void radio.say(e.by === 'missile' ? 'ablaze' : 'hit');
      case 'repair':
        sound.steam();
        ui.say(`응급수리반 투입 · 남은 ${e.left}회`, g.time, 2);
        return void radio.say('mending');
      case 'mended':
        ui.say('불을 끄고 물을 막았습니다', g.time, 2);
        return void radio.say('mended');
      case 'near':
        this.column(e.at, 2.6);
        sound.shellFall(...game.distPan(e.at.x, e.at.y, e.at.z));
        return this.jolt(0.3);
      case 'hot':
        return ui.warn('CIWS 과열 — 식히는 중', g.time, 2);
      case 'supply':
        return ui.say('탄약을 채웠습니다', g.time, 2);
      case 'done':
        hud.banner('해협 돌파', 'ally');
        radio.say('strait_clear');
        sound.captured();
        return this.win();
      case 'fail':
        this.boom({ x: g.me.x, y: 9, z: g.me.z - 26 }, 6, true);
        hud.banner(e.why === 'flood' ? '배가 가라앉는다' : '새벽별을 잃었다', 'enemy');
        radio.say('lost');
        this.jolt(1);
        return this.fail();
    }
  }

  /* ---------- 카메라 ---------- */
  private readonly eye = new THREE.Vector3(0, DAWN.eye, -9);
  camera(dt: number): void {
    const g = this.rules!;
    const { view } = this;
    if (view) this.eye.copy(view.eye(g.me, g.me.yaw, g.me.helm));
    const roll = this.game.still.matches ? 0 : (view?.roll ?? 0) * 0.5;
    this.frame(this.eye, g.aim.yaw, g.aim.pitch, roll, this.game.input.state.ads ? FOV.glass : FOV.bridge, dt);
  }
  focus(out: THREE.Vector3): void {
    out.set(this.rules!.me.x, 6, this.rules!.me.z);
  }
  draw(dt: number, playing: boolean): void {
    const { game, view } = this;
    const g = this.rules!;
    setAir({ ...this.env, fog: this.mist(0, 0.1, this.env.fog), lowFog: 0 }, 'all');
    if (playing) this.blur = this.streak({ speed: 0 });
    view?.strait(g, dt, game.renderer.domElement.height, game.camera);
    if (playing) this.kit.ui.update(g, this.radio, game.camera);
  }

  /* ---------- 자동 검증용 ---------- */
  shoot(kind: string): boolean {
    const g = this.live;
    if (!g) return false;
    if (kind === 'gun') return this.drain(g.fire());
    if (kind === 'missile') return this.drain(this.launch(g));
    if (kind === 'chaff') return this.drain(g.chaff());
    if (kind === 'repair') return this.drain(this.mend(g));
    if (kind === 'ciws') {
      if (g.ciws.mode === 'auto') this.toggle(g);
      return this.grip(true);
    }
    return false;
  }
  contact() {
    const g = this.on ? this.rules! : null;
    const f = g && (g.trackAt(g.lock.track) ?? g.focus);
    return f ? { id: f.id, name: g!.trackName(g!.lock.track) || g!.focus?.name || '', bearing: bearingOf(yawOf(g!.me, f)), dist: Math.round(flat(f, g!.me)), lock: r2(g!.lock.gauge), conf: 1 } : null;
  }
  protected detail(g: Strait) {
    const { threat, ciws, lock, tally } = g;
    const s = g.solution();
    return {
      flood: r2(g.body.flood), aim: { yaw: r2(g.aim.yaw), pitch: r2(g.aim.pitch) }, fires: g.body.fires.length, quarters: { on: g.quarters.on, at: r2(g.quarters.at), light: r2(g.quarters.light) }, repair: { left: g.repairs, of: REPAIR.ammo, wait: r2(g.repairT), busy: g.mendT > 0 },
      gun: { reload: r2(g.gunT), ready: g.gunT <= 0, every: DECK_GUN.reload, guns: DECK_GUN.guns, queued: g.salvo.left, fall: { x: r2(s.x), z: r2(s.z), sec: r2(s.sec), foe: s.id } },
      missiles: { left: g.missiles, of: VLS.ammo, flying: g.shots.length }, lock: { gauge: r2(clamp(lock.gauge, 0, 1)), target: g.trackName(lock.track) },
      ciws: { mode: ciws.mode, ammo: Math.ceil(ciws.ammo), heat: r2(ciws.heat), hot: ciws.hot, firing: ciws.firing }, chaff: g.chaffs, foes: g.up.map((f) => ({ id: f.id, name: f.name, hp: Math.ceil(f.hp), dist: Math.round(flat(f, g.me)) })),
      threats: g.crows.filter((c) => !c.lure).length, shells: g.rain.length, eta: threat ? r2(threat.eta) : null, tally: { ...tally },
    };
  }
}
