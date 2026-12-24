import * as THREE from 'three';
import { buildLayout, type Layout } from './core/layout';
import { clamp, damp, dirFromAngles, lerp, smooth } from './core/math';
import type { Nav } from './core/nav';
import { raySoldier } from './core/hit';
import { idleInput, makeNav, Sim, type GameEvent, type Soldier } from './core/sim';
import { rayWorld } from './core/solids';
import { recoilKick } from './core/weapons';
import { Sound } from './audio';
import { Input } from './input';
import { Hud } from './ui/hud';
import { installFog, SUN } from './view/atmosphere';
import { Fx } from './view/fx';
import { SoldierView } from './view/soldiers';
import { ViewModel } from './view/viewmodel';
import { World } from './view/world';

export type Phase = 'title' | 'playing' | 'paused' | 'ended';
const BASE_FOV = 75;
const MAX_DPR = 1.5;
/** 해상도를 되돌려 올리는 횟수 제한: 올림↔내림이 반복되며 출렁이는 것을 막는다 */
const MAX_RAISES = 3;
/** 세로 화면에서도 확보할 최소 가로 시야 비율 */
const MIN_ASPECT = 0.62;

const $ = (id: string): HTMLElement => document.getElementById(id)!;
const v1 = new THREE.Vector3();
const v2 = new THREE.Vector3();
const right = new THREE.Vector3();

const fitFov = (fov: number, aspect: number): number => {
  const t = Math.tan((fov * Math.PI) / 360) * Math.max(1, MIN_ASPECT / aspect);
  return (Math.atan(t) * 360) / Math.PI;
};

export class Game {
  phase: Phase = 'title';
  sim: Sim;
  fps = 60;
  private readonly renderer: THREE.WebGLRenderer;
  private readonly camera = new THREE.PerspectiveCamera(BASE_FOV, 1, 0.08, 700);
  private readonly layout: Layout;
  private readonly nav: Nav;
  private readonly world: World;
  private readonly fx = new Fx();
  private readonly troops = new SoldierView();
  private readonly vm = new ViewModel();
  private readonly hud: Hud;
  private readonly input: Input;
  private readonly sound = new Sound();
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
  private capTick = 0;
  private dpr = 1;
  private slow = 0;
  private fast = 0;
  private raises = 0;

  constructor(canvas: HTMLCanvasElement) {
    installFog();
    const mobile = matchMedia('(pointer: coarse)').matches;
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
    const r = this.renderer;
    r.outputColorSpace = THREE.SRGBColorSpace;
    r.toneMapping = THREE.ACESFilmicToneMapping;
    r.toneMappingExposure = 0.92;
    r.shadowMap.enabled = true;
    r.shadowMap.type = THREE.PCFShadowMap;
    r.shadowMap.autoUpdate = false;
    r.autoClear = false;

    this.layout = buildLayout();
    this.nav = makeNav(this.layout);
    this.sim = this.demo();
    this.world = new World(this.layout, this.sim.points, mobile);
    this.nades = new THREE.InstancedMesh(new THREE.IcosahedronGeometry(0.1, 1), new THREE.MeshLambertMaterial({ color: 0x55703a }), 8);
    this.nades.frustumCulled = false;
    this.nades.castShadow = true;
    this.world.scene.add(this.fx.group, this.troops.group, this.nades);
    this.hud = new Hud(this.layout);

    this.input = new Input(canvas, {
      playing: () => this.phase === 'playing',
      zoom: () => Math.tan((this.camera.fov * Math.PI) / 360) / Math.tan((fitFov(BASE_FOV, this.camera.aspect) * Math.PI) / 360),
      pause: () => this.pause(),
      mute: () => this.toggleMute(),
      weapon: () => this.sim.player.loadout.cur,
    });
    this.dpr = Math.min(devicePixelRatio, MAX_DPR);
    this.resize();
    addEventListener('resize', () => this.resize());
    this.bindButtons();
    requestAnimationFrame((t) => {
      this.last = t;
      this.frame(t);
      canvas.classList.add('ready');
    });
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
    on('play', () => this.startMatch());
    on('again', () => this.startMatch());
    on('resume', () => this.resume());
    on('quit', () => this.toTitle());
    on('btn-pause', () => this.pause());
    document.querySelectorAll('.js-mute').forEach((b) => b.addEventListener('click', () => {
      this.sound.start();
      this.toggleMute();
    }));
    // 어떤 입력이든 첫 사용자 동작에서 오디오를 깨운다
    for (const ev of ['pointerdown', 'keydown']) addEventListener(ev, () => this.sound.start(), { once: true });
  }

  private toggleMute(): void {
    this.sound.setMuted(!this.sound.muted);
    document.querySelectorAll('.js-mute').forEach((b) => b.setAttribute('aria-pressed', String(this.sound.muted)));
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

  startMatch(): void {
    this.sim = new Sim(this.layout, this.nav, Date.now());
    this.hud.reset();
    this.trauma = this.punch = this.recover = this.roll = 0;
    this.setPhase('playing');
    this.placePlayer();
    (document.activeElement as HTMLElement | null)?.blur();
    this.input.lock();
    this.hud.banner('A · B · C 거점을 점령하세요', 'ally');
  }
  pause(): void {
    if (this.phase === 'playing') this.setPhase('paused');
  }
  resume(): void {
    if (this.phase !== 'paused') return;
    this.setPhase('playing');
    this.input.lock();
  }
  private toTitle(): void {
    this.sim = this.demo();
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
    this.renderer.setPixelRatio(this.dpr);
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

  /** 평균 프레임 시간에 따라 해상도를 단계적으로 조절 */
  private adapt(dt: number): void {
    this.fps = lerp(this.fps, 1 / Math.max(dt, 1e-3), 0.06);
    const max = Math.min(devicePixelRatio, MAX_DPR);
    this.slow = dt > 1 / 48 ? this.slow + 1 : Math.max(0, this.slow - 1);
    this.fast = dt < 1 / 57 ? this.fast + 1 : 0;
    let next = this.dpr;
    if (this.slow > 30) next = Math.max(Math.min(1, max * 0.7), this.dpr - 0.15);
    else if (this.fast > 420 && this.dpr < max && this.raises < MAX_RAISES) {
      next = Math.min(max, this.dpr + 0.15);
      this.raises++;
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
    const raw = (t - this.last) / 1000;
    this.last = t;
    if (raw <= 0) return;
    this.adapt(raw);
    const paused = this.phase === 'paused';
    const dt = paused ? 0 : Math.min(raw, 0.25);
    this.frameNo++;

    const sim = this.sim;
    if (dt) {
      sim.step(dt, this.phase === 'playing' ? this.input.state : idleInput());
      for (const e of sim.events) this.onEvent(e);
      sim.events.length = 0;
    }
    if (this.phase === 'playing' || paused) this.playerCamera(dt);
    else this.cinematic(dt);
    this.camera.updateMatrixWorld();

    const h = this.renderer.domElement.height;
    const focus = v2.set(0, 0, 0);
    if (this.phase === 'playing' || paused) focus.set(sim.player.x, sim.player.y, sim.player.z).addScaledVector(this.camera.getWorldDirection(v1).setY(0), 24);
    this.world.update(dt, sim.points, this.camera, focus, h);
    if (dt) this.ambient(dt);
    this.fx.update(dt, this.camera, h);
    this.troops.update(sim, dt, this.camera);
    sim.grenades.forEach((g, i) => this.nades.setMatrixAt(i, new THREE.Matrix4().makeTranslation(g.x, g.y, g.z)));
    this.nades.count = Math.min(8, sim.grenades.length);
    this.nades.instanceMatrix.needsUpdate = true;

    const r = this.renderer;
    r.shadowMap.needsUpdate = this.frameNo % 2 === 1;
    r.clear();
    r.render(this.world.scene, this.camera);
    if (this.phase === 'playing' || paused) {
      const s = this.input.state;
      this.vm.update(sim, dt, this.camera, this.input.look, s.sprint && s.mz > 0.3 && !s.fire && !s.ads);
      this.input.look.x = this.input.look.y = 0;
      r.clearDepth();
      r.render(this.vm.scene, this.vm.camera);
      this.hud.update(sim, dt, this.camera, this.aimingAtFoe());
    }
  };

  private cinematic(dt: number): void {
    // 태양을 비스듬히 마주보는 각도에서 시작해 천천히 선회
    this.orbit += dt * 0.035;
    const a = Math.atan2(-SUN.z, -SUN.x) - 0.42 + this.orbit;
    const R = 58 + Math.sin(this.orbit * 0.8) * 4;
    this.camera.position.set(Math.cos(a) * R, 18 + Math.sin(this.orbit * 1.3) * 1.5, Math.sin(a) * R * 0.8);
    this.camera.up.set(0, 1, 0);
    this.camera.lookAt(0, 10.5, 0);
    const fov = fitFov(58, this.camera.aspect);
    if (Math.abs(this.camera.fov - fov) > 0.01) {
      this.camera.fov = fov;
      this.camera.updateProjectionMatrix();
    }
  }

  private playerCamera(dt: number): void {
    const p = this.sim.player;
    const i = this.input.state;
    const c = this.camera;
    const speed = Math.hypot(p.vx, p.vz);

    // 연사가 끝나면 반동의 일부를 되돌린다
    this.sinceShot += dt;
    if (this.sinceShot > 0.1 && this.recover > 0) {
      const back = this.recover * damp(9, dt);
      this.recover -= back;
      i.pitch -= back;
    }
    this.punch *= Math.exp(-dt * 14);
    this.trauma = Math.max(0, this.trauma - dt * 1.5);

    const want = p.y + p.height - 0.2;
    this.eyeY = Math.abs(want - this.eyeY) > 2.2 ? want : lerp(this.eyeY, want, damp(p.grounded ? 15 : 40, dt));
    const dead = p.alive ? 0 : smooth(0, 0.55, this.sim.time - p.diedAt);
    const strafe = p.alive ? i.mx * speed * 0.0026 : 0;
    this.roll = lerp(this.roll, -strafe + (p.slideT > 0 ? 0.055 : 0), damp(8, dt));

    const sh = this.trauma * this.trauma;
    const t = this.sim.time * 38;
    c.position.set(p.x, lerp(this.eyeY, p.y + 0.35, dead), p.z);
    c.rotation.set(
      i.pitch + this.punch + Math.sin(t * 1.1) * sh * 0.045 + dead * 0.35,
      i.yaw + Math.sin(t * 0.83 + 2) * sh * 0.04,
      this.roll + Math.sin(t * 1.27 + 4) * sh * 0.05 + dead * 1.05,
      'YXZ',
    );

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
    if (!dt || !p.alive) return;

    // 발소리, 질주 먼지
    if (p.grounded && p.slideT <= 0 && speed > 2) {
      this.stride += speed * dt;
      const run = speed > 6;
      if (this.stride > (run ? 2.7 : 2.1)) {
        this.stride = 0;
        this.sound.step(run, p.y > 3);
        if (run) this.fx.emit({ x: p.x, y: p.y + 0.08, z: p.z, vy: 0.4, life: 0.6, size: 0.3, grow: 1.5, color: 0xc7a87c, alpha: 0.22, drag: 2 });
      }
    }
    if (p.slideT > 0) {
      this.fx.emit({ x: p.x + p.vx * 0.05, y: p.y + 0.1, z: p.z + p.vz * 0.05, vx: p.vx * 0.3, vy: 0.7, vz: p.vz * 0.3, life: 0.6, size: 0.35, grow: 1.8, color: 0xcbad80, alpha: 0.3, drag: 3 });
    }
    // 점령 진행음
    const zone = this.sim.points.find((q) => q.capturing && Math.hypot(q.x - p.x, q.z - p.z) <= q.r);
    this.capTick = zone ? this.capTick + dt : 0;
    if (zone && this.capTick > 0.75) {
      this.capTick = 0;
      this.sound.tick(zone.capturing === 'ally');
    }
  }

  private aimingAtFoe(): boolean {
    const p = this.sim.player;
    if (!p.alive) return false;
    const o = this.sim.eye(p);
    const d = dirFromAngles(p.yaw, p.pitch);
    let reach = -1;
    for (const e of this.sim.soldiers) {
      if (!e.alive || e.team === 'ally') continue;
      const h = raySoldier(o, d, e, 120);
      if (h) reach = Math.max(reach, h.t);
    }
    return reach >= 0 && (rayWorld(o, d, reach, this.sim.solids)?.t ?? Infinity) >= reach;
  }

  /** 떠다니는 먼지, 불씨, 연기 기둥 */
  private ambient(dt: number): void {
    const c = this.camera.position;
    const rnd = (a: number): number => (Math.random() * 2 - 1) * a;
    this.emitT += dt;
    if (this.emitT < 0.11) return;
    this.emitT = 0;
    for (let i = 0; i < 2; i++) {
      this.fx.emit({ x: c.x + rnd(11), y: Math.max(0.3, c.y + rnd(4)), z: c.z + rnd(11), vx: 0.5 + rnd(0.3), vy: rnd(0.16), vz: rnd(0.3), life: 4 + Math.random() * 2, size: 0.045, color: 0xffd08a, alpha: 0.55, add: 1 });
    }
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
        }
        if (e.victim === me && live) {
          hud.hurt(e.by, e.damage);
          sound.hurt();
          this.punch += 0.012;
          this.trauma = Math.min(1, this.trauma + 0.16);
        }
        break;
      case 'kill':
        if (!live) break;
        hud.kill(e.by, e.victim, e.head, e.cause);
        if (e.by === me && e.victim !== me) {
          hud.confirm(e.victim, e.head);
          sound.kill(e.head);
        }
        if (e.victim === me) hud.killedBy(e.by);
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
      case 'explosion': {
        fx.explosion(e.x, e.y, e.z, e.y < 0.4 || Math.abs(e.y - 4) < 0.3);
        const [d, pan] = this.distPan(e.x, e.y, e.z);
        this.trauma = Math.min(1, this.trauma + clamp(1 - d / 38, 0, 1));
        sound.explosion(d, pan);
        break;
      }
      case 'spawn':
        if (e.who === me) this.placePlayer();
        break;
      case 'land':
        this.vm.landed(e.speed);
        this.punch -= Math.min(0.03, e.speed * 0.003);
        sound.land();
        break;
      case 'end':
        this.finish(e.winner === 'ally');
        break;
      case 'reload':
        sound.reload(me.loadout.def.id, me.loadout.def.reload);
        break;
      case 'switch':
        sound.swap();
        break;
      case 'throw':
        sound.throwIt();
        this.vm.threw();
        break;
      case 'dry':
      case 'jump':
      case 'slide':
      case 'bounce':
        sound[e.t]();
        break;
      case 'reloaded':
        break;
    }
  }

  private onShot(who: Soldier, e: Extract<GameEvent, { t: 'shot' }>, live: boolean): void {
    const { fx, sound } = this;
    const mine = !who.brain;
    if (mine) {
      const kick = recoilKick(who.loadout.def, who.ads, Math.random);
      this.input.state.pitch = clamp(this.input.state.pitch + kick.pitch, -1.5, 1.5);
      this.input.state.yaw += kick.yaw;
      this.recover += kick.pitch * 0.62;
      this.punch += kick.pitch * 0.45;
      this.sinceShot = 0;
      this.vm.fired(e.weapon);
      sound.gun(e.weapon);
      sound.casing();
      this.vm.muzzleWorld(this.camera, who.ads, e.weapon, v1);
      right.setFromMatrixColumn(this.camera.matrixWorld, 0);
      if (who.ads < 0.8) fx.casing(v2.copy(this.camera.position).addScaledVector(right, 0.2).addScaledVector(this.camera.getWorldDirection(new THREE.Vector3()), 0.45).setY(this.camera.position.y - 0.12), right, who.y, e.weapon === 'shotgun');
    } else {
      this.troops.muzzle(who, v1);
      if (live) sound.gun(e.weapon, Math.max(1, v1.distanceTo(this.camera.position)), this.distPan(v1.x, v1.y, v1.z)[1]);
    }
    const from = v1.clone();
    if (mine) fx.muzzle(from, 0.001, true);
    else fx.muzzle(from, e.weapon === 'shotgun' ? 1.5 : 1.05, false);
    const col = who.team === 'ally' ? 0xffd884 : 0xff8a58;
    e.impacts.forEach((q, i) => {
      if (i % 2 === 0) fx.tracerLine(from, q, col);
      fx.impact(q.x, q.y, q.z, q.nx, q.ny, q.nz, q.kind);
    });
  }

  private finish(win: boolean): void {
    const s = this.sim;
    this.setPhase('ended');
    const el = $('end');
    el.dataset.win = String(win);
    $('end-title').textContent = win ? '승리' : '패배';
    $('end-sub').textContent = win ? '적의 티켓이 바닥났습니다. 전선을 지켜냈습니다.' : '아군 티켓이 바닥났습니다. 다시 전선을 밀어붙이세요.';
    $('end-stats').innerHTML = ([
      ['처치', s.player.kills],
      ['사망', s.player.deaths],
      ['거점 점령', s.captures],
      ['남은 티켓', `${Math.ceil(s.tickets.ally)} : ${Math.ceil(s.tickets.enemy)}`],
    ] as const).map(([k, v]) => `<div><dt>${k}</dt><dd>${v}</dd></div>`).join('');
    if (win) this.sound.win();
    else this.sound.lose();
  }

  getState() {
    const { player: p, soldiers, points, tickets } = this.sim;
    const bots = soldiers.filter((s) => s.brain);
    return {
      phase: this.phase,
      player: {
        x: p.x, y: p.y, z: p.z, hp: Math.ceil(p.hp), ammo: p.loadout.slot.mag, reserve: p.loadout.slot.reserve,
        weapon: p.loadout.def.id, ads: p.ads > 0.5,
      },
      tickets: { ally: Math.ceil(tickets.ally), enemy: Math.ceil(tickets.enemy) },
      points: points.map((q) => ({ id: q.id, owner: q.owner, progress: Math.abs(q.value), contested: q.contested })),
      bots: {
        ally: bots.filter((s) => s.team === 'ally').length,
        enemy: bots.filter((s) => s.team === 'enemy').length,
        alive: bots.filter((s) => s.alive).length,
      },
      fps: Math.round(this.fps),
    };
  }
}
