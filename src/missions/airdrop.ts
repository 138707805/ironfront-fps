import * as THREE from 'three';
import { extra, KNEEL } from '../beach';
import { burstSize, contactsOf, FAR_PACE, FAR_SPECS, farBattery, FarCall, farCall, markOf, magnet, planesOf, type AaLead, type FarContact } from '../core/aafar';
import { AA_KINDS, AA_POSTS, AA_SPECS, AaPlayer, mouthOfPost, rangeOf, type AaEvent, type AaKind, type AaNo, type AaTarget } from '../core/aaplayer';
import { AIRDROP, AirdropMission, type AirdropEvent } from '../core/airdrop';
import { GUNS, type BatteryEvent } from '../core/battery';
import { anglesTo, gap } from '../core/flight';
import { airdropScene } from '../core/campaign10';
import type { Dialogue } from '../core/dialogue';
import { ENVIRONMENTS } from '../core/environment';
import { LINE_X } from '../core/fieldmap';
import { clamp, type Vec3 } from '../core/math';
import { makeBody } from '../core/physics';
import { CAMPAIGN10, type Line, type Scene } from '../story';
import { AirdropUi } from '../ui/missions';
import type { AirdropView } from '../view/missions/airdrop';
import type { Figure } from '../view/soldiers';
import { at2, r2, visual, SkyMission } from './base';

const { next, rnd } = visual(0xa1fa);

/** 플레이어와 분대가 서는 참호 자리 */
const POSTS = [[-7, 0], [-13, 1], [-20, 1], [9, 1], [15, 1], [22, 1], [28, 1], [-28, 1]] as const;

/** 한 발이 화면을 흔드는 세기 */
const JOLT: Record<AaKind, number> = { twin20: 0.16, flak88: 0.62, quad: 0.2 };
/** 편대가 멀리서 들어올 때의 무전 */
const FAR_LINES: readonly Line[] = [
  ['까치', '북쪽에 수송기 편대, 1.5km! 방공포 준비!'],
  ['매', '아직 멀다. 링이 청록으로 바뀌면 쏴.'],
  ['곰', '기체 말고 앞을 겨눠. 노란 링이 맞는 자리다.'],
];

const muzzle = new THREE.Vector3();

/** 제5막 적 공수 저지. 보병 전장 위에 낙하산 무리를 얹는다. */
export class AirdropFront extends SkyMission<AirdropView> {
  readonly env = ENVIRONMENTS.dusk;
  private mission: AirdropMission | null = null;
  private readonly ui = new AirdropUi();
  /** 아군 대공포. 적 수송기만 노리고 규칙에는 끼지 않는다. */
  private battery = farBattery();
  /** 편대가 멀리서 들어올 때의 무전 */
  private call = new FarCall();
  /** 88mm 탄이 꼬리 연기를 남기는 박자 */
  private wakeT = 0;
  /** 포좌 곁에서 탄약을 대는 병사 */
  readonly cast: readonly Figure[] = GUNS.map(({ x, z }, i) => ({ ...extra(980 + i, 'ally', { x: x + 0.3, y: 0, z: z + (i % 2 ? -1.75 : 1.75) }, KNEEL), pitch: 0.2 }));
  private windT = 0;
  private gunT = 3;
  /** 플레이어가 직접 앉는 대공포 세 문 */
  private aa = new AaPlayer(FAR_SPECS);
  /** 플레이어가 막 맞힌 수송기. 격추 무전이 아군 포대의 것과 섞이지 않게 한다. */
  private readonly mine = new Set<number>();

  get clock(): number {
    return this.mission!.drop.time;
  }
  /** 총을 든 채로 싸우므로 보병 전장이 그대로 돈다 */
  override get manned(): boolean {
    return false;
  }
  /** 대공포에 앉아 있다. 보병 전장은 그대로 돌고 눈과 손만 포로 옮겨 간다. */
  get mounted(): boolean {
    return this.on && this.aa.gun !== null;
  }
  get body(): { yaw: number; pitch: number } {
    const { yaw, pitch } = this.aa;
    return { yaw, pitch };
  }
  scene(d: Dialogue): Scene | null {
    return airdropScene(this.mission!.drop, d);
  }
  protected async load(): Promise<AirdropView> {
    return new (await import('../view/missions/airdrop')).AirdropView();
  }

  protected begin(): void {
    const { game } = this;
    game.deploy('field', 0, (layout) => (this.mission = new AirdropMission(layout, Date.now() % 1e6, FAR_PACE)), this.env);
    this.battery = farBattery();
    this.aa = new AaPlayer(FAR_SPECS);
    this.call = new FarCall();
    // 1.5km 밖의 편대까지 보인다. 손에 든 총이 잘리지 않게 가까운 쪽은 그대로 둔다.
    this.lens(2400, 0.08);
    this.mine.clear();
    this.view?.clear();
    this.dress('airdrop');
    this.station();
    this.ui.reset();
    this.ui.say('참호 뒤 대공포 3문. 다가가면 탈 수 있다', 0, 5);
    game.input.lock();
    game.hud.banner('제5막 · 적 공수 저지', 'ally');
  }
  /** 분대를 참호에 세우고 들판을 바라보게 한다 */
  private station(): void {
    const { sim } = this.game;
    const team = [sim.player, ...sim.soldiers.filter((s) => s.brain && s.team === 'ally')];
    team.forEach((s, i) => {
      const [z] = POSTS[i % POSTS.length]!;
      Object.assign(s, makeBody(LINE_X + 4.7, 0, z), { yaw: -Math.PI / 2, pitch: 0 });
      if (s.brain) s.brain.repathT = 0;
    });
    this.game.placePlayer();
    // 고개를 들면 바로 하늘이다
    this.game.input.state.pitch = 0.16;
  }

  protected tick(dt: number): void {
    const { game } = this;
    const { drop } = this.mission!;
    for (const e of drop.events.splice(0)) this.on5(e);
    for (const e of this.battery.step(dt, drop)) this.onAA(e);
    this.burn(dt, this.battery.plan, (id) => this.battery.plane(id));
    this.man(dt);
    if (game.phase !== 'playing') return;
    this.watch(dt);
    const near = this.view?.planes(game.camera.position, this.battery) ?? null;
    game.sound.props(near === null ? null : 'transport', near ?? 0);
    // 머리 위 천이 바람에 펄럭이고 먼 데서 총성이 이어진다
    if ((this.windT -= dt) <= 0) {
      this.windT = 0.5 + next() * 0.7;
      const j = drop.falling[Math.floor(next() * drop.falling.length)];
      if (j) game.sound.flap(...game.distPan(j.x, j.y + 6, j.z));
    }
    if ((this.gunT -= dt) <= 0) {
      this.gunT = 2.5 + next() * 4;
      game.sound.farGun(rnd(0.8));
    }
  }
  /** 멀리서 들어오는 편대의 무전과, 날아가는 88mm 탄의 꼬리 연기 */
  private watch(dt: number): void {
    const { sim } = this.game;
    const near = contactsOf(sim.player, planesOf(this.battery), () => 0)[0];
    if (near && this.call.step(near.dist)) {
      this.ui.alert(farCall(near.dist), this.clock);
      this.game.sound.farAlert();
      this.chat(FAR_LINES);
    } else if (!near) this.call.step(null);
    if ((this.wakeT -= dt) > 0) return;
    this.wakeT = 0.03;
    for (const r of this.aa.rounds) if (r.kind === 'flak88') this.puff(r, 0.7, false, false, 0, 1.6);
  }
  /* ---------- 플레이어의 대공포 ---------- */
  private man(dt: number): void {
    const { game, aa } = this;
    const { sim } = game;
    const { state: s, pressed, look } = game.input;
    const [use, live] = [pressed.use, game.phase === 'playing' && sim.player.alive];
    pressed.use = false;
    if (!live) this.dismount();
    else if (use && aa.gun !== null) this.dismount();
    else if (use) this.sit(aa.near(sim.player));
    const on = aa.gun !== null;
    if (on) {
      if (look.x || look.y) aa.point = null;
      aa.look(s.yaw, s.pitch);
      // 링 가까이에서만 약하게 끌린다
      const m = magnet(aa.eye, aa, this.lead, dt);
      aa.look(m.yaw, m.pitch);
    }
    aa.step(dt, on && (s.fire || pressed.fire), this.foes(), sim.solids);
    // 앉아 있는 동안 누른 것이 내린 뒤에 한꺼번에 나가지 않게 한다
    if (on) Object.assign(s, { yaw: aa.yaw, pitch: aa.pitch, jump: false, slide: false, reload: false, throw: false, smoke: false, grenade: false, weapon: -1 });
    if (on) pressed.fire = false;
    for (const e of aa.events.splice(0)) this.onGun(e);
  }
  private sit(gun: AaNo | null): boolean {
    const { game, aa } = this;
    const { player } = game.sim;
    if (gun === null || !player.alive || game.phase !== 'playing' || !aa.mount(gun)) return false;
    const { x, z } = AA_POSTS[gun]!;
    Object.assign(player, makeBody(x, 0, z));
    game.input.clear();
    // 앉으면 다가오는 편대가, 하늘이 비었으면 낙하산이 내릴 동쪽 하늘이 보인다
    const next = contactsOf(aa.eye, planesOf(this.battery), () => 0).find((c) => this.battery.plane(c.id).z < 0);
    const to = next ? anglesTo(aa.eye, this.battery.plane(next.id)) : { yaw: -Math.PI / 2, pitch: 0.32 };
    Object.assign(game.input.state, to);
    aa.look(to.yaw, to.pitch);
    this.dress('airdrop', 'aagun');
    game.sound.breech();
    this.ui.say(`${AA_SPECS[AA_KINDS[gun]!].name} 탑승`, this.clock, 1.6);
    return true;
  }
  /** 내려서 포 곁에 선다. 쓰러졌으면 몸은 그 자리에 둔다. */
  private dismount(): boolean {
    const { game, aa } = this;
    const { player } = game.sim;
    const gun = aa.gun;
    if (gun === null) return false;
    aa.unmount();
    this.dress('airdrop');
    game.input.clear();
    if (!player.alive) return true;
    const { x, z } = AA_POSTS[gun]!.exit;
    Object.assign(player, makeBody(x, 0, z), { yaw: aa.yaw, pitch: 0 });
    game.placePlayer();
    return true;
  }
  /** 포로 맞힐 수 있는 것: 낙하 중이거나 착지한 적, 성한 수송기 */
  private foes(): AaTarget[] {
    const { mission, battery, game } = this;
    const men = mission!.drop.jumpers.flatMap((j): AaTarget[] => {
      const fall = j.state === 'fall';
      const s = mission!.soldier(game.sim, j);
      if ((!fall && j.state !== 'ground') || !s.alive || s.chute !== fall) return [];
      return [{ id: j.id, plane: false, x: j.x, y: j.y + 0.9, z: j.z, vx: fall ? j.wind.x : s.vx, vy: fall ? -AIRDROP.fall : 0, vz: fall ? j.wind.z : s.vz }];
    });
    return [...men, ...planesOf(battery)];
  }
  /** 포에 앉은 동안의 예상 요격점. 표적이 없으면 null. */
  get lead(): AaLead | null {
    return this.mounted ? markOf(this.aa, planesOf(this.battery)) : null;
  }
  /** 하늘에 있는 적기의 종류·거리·방위·고도·남은 내구도 */
  private get contacts(): FarContact[] {
    const { player } = this.game.sim;
    return contactsOf(this.mounted ? this.aa.eye : player, planesOf(this.battery), (t) => this.aa.hullOf(t));
  }
  /** 아군 포대가 떨어뜨린 수. 플레이어가 맞힌 것은 뺀다. */
  private get aiDowned(): number {
    return this.battery.downed - this.aa.planes;
  }
  private onGun(e: AaEvent): void {
    const { game, view, aa, ui } = this;
    const { fx, sound, sim } = game;
    switch (e.t) {
      case 'shot': {
        const kind = AA_KINDS[e.gun]!;
        const jolt = JOLT[kind];
        view?.shoot(e.gun, e.barrel);
        const at = mouthOfPost(e.gun, e.barrel, aa.yaw, aa.pitch);
        muzzle.set(at.x, at.y, at.z);
        fx.muzzle(muzzle, kind === 'flak88' ? 10 : 3.4, 6);
        // 총구 앞으로 뿜는 불길. 예광탄은 화면 모듈이 탄의 실제 자리에 그린다.
        const far = Math.hypot(e.to.x - muzzle.x, e.to.y - muzzle.y, e.to.z - muzzle.z);
        const out = (kind === 'flak88' ? 34 : 13) / far;
        for (let i = 0; i < (kind === 'flak88' ? 9 : 2); i++) fx.emit({ x: muzzle.x, y: muzzle.y, z: muzzle.z, vx: (e.to.x - muzzle.x) * out + rnd(2), vy: (e.to.y - muzzle.y) * out + rnd(2), vz: (e.to.z - muzzle.z) * out + rnd(2), life: 0.09 + next() * 0.08, size: kind === 'flak88' ? 1.5 : 0.5, grow: 1.2, color: i % 2 ? 0xff8a2c : 0xffd27a, alpha: 0.95, add: 0.9, drag: 5 });
        if (kind === 'flak88') for (let i = 0; i < 10; i++) this.puff({ x: muzzle.x + rnd(0.5), y: muzzle.y + rnd(0.4), z: muzzle.z + rnd(0.5) }, 0.9, false, false, 0, 0.9);
        this.jolt(jolt);
        return sound.aagun(kind, e.barrel % 2 ? 1 : -1);
      }
      case 'hit': {
        if (!e.who.plane) {
          const j = this.mission!.drop.jumpers.find((q) => q.id === e.who.id);
          const s = j && this.mission!.soldier(sim, j);
          if (!s?.alive) return;
          sim.damage(s, e.damage, sim.player, false, 'aa', aa.eye);
          if (!s.alive) aa.men++;
          return;
        }
        this.sparks(e.at, 5);
        ui.hit(e.down);
        if (!e.down) return;
        // 떨어지는 모습과 폭발은 아군 포대가 맞힌 기체와 같은 길을 탄다
        this.mine.add(e.who.id);
        this.battery.plan.strike(e.who.id);
        return;
      }
      case 'burst':
        return this.cloud(e.at);
      case 'ground':
        // 흙먼지와 김이 기둥으로 솟는다. 먼 착탄도 보이게 거리만큼 키운다.
        for (let i = 0; i < 5; i++) fx.emit({ x: e.at.x + rnd(0.4), y: e.at.y + 0.1, z: e.at.z + rnd(0.4), vx: rnd(1), vy: 2 + i * 1.4, vz: rnd(1), life: 0.9 + next() * 0.6, size: 0.6 + gap(e.at, aa.eye) * 0.004, grow: 1.6, color: i % 2 ? 0xb39c72 : 0xd8dcdc, alpha: 0.55, drag: 1.4 });
        return;
      case 'jam':
        return sound.overheat();
      case 'ready':
      case 'loaded':
        if (e.gun === aa.gun) sound.breech();
    }
  }
  /** 88mm의 공중 파열: 검은 연기 구름, 주황 섬광, 사방으로 튀는 파편 */
  private cloud(at: Vec3): void {
    const { fx, sound } = this.game;
    const far = gap(at, this.aa.eye);
    const k = burstSize(far);
    fx.muzzle(muzzle.set(at.x, at.y, at.z), 13 * k, 0, 0.11);
    for (let i = 0; i < 16; i++) fx.emit({ x: at.x + rnd(2.4 * k), y: at.y + rnd(1.8 * k), z: at.z + rnd(2.4 * k), vx: rnd(2.4 * k), vy: rnd(2 * k), vz: rnd(2.4 * k), life: 3.4 + next() * 2, size: 3.4 * k, grow: 1.5, color: i % 3 ? 0x17171a : 0x34302e, alpha: 0.8, drag: 1.1 });
    for (let i = 0; i < 8; i++) fx.emit({ x: at.x + rnd(k), y: at.y + rnd(k), z: at.z + rnd(k), vx: rnd(7 * k), vy: rnd(6 * k), vz: rnd(7 * k), life: 0.26 + next() * 0.24, size: 2.6 * k, grow: 1.4, color: i % 2 ? 0xff7a22 : 0xffc05a, alpha: 0.95, add: 0.9, drag: 3 });
    for (let i = 0; i < 14; i++) fx.emit({ x: at.x, y: at.y, z: at.z, vx: rnd(30 * k), vy: rnd(26 * k), vz: rnd(30 * k), life: 0.5 + next() * 0.5, size: 0.4 * k, color: 0xffcf7a, add: 1, gravity: 12 });
    const [d, pan] = this.game.distPan(at.x, at.y, at.z);
    sound.farBurst(d, pan);
  }
  private onAA(e: BatteryEvent): void {
    const { game, view } = this;
    const { sound, fx } = game;
    if (!view) return;
    if (e.t === 'shot') {
      view.fired(e.gun, e.side);
      muzzle.set(e.from.x, e.from.y, e.from.z);
      fx.muzzle(muzzle, 2.4, 0);
      fx.tracerLine(muzzle, e.to, GUNS[e.gun]!.tracer, 2.6);
      // 네 문이 함께 쏘아도 소리가 뭉치지 않게 두 발에 한 번만 낸다
      if (e.side) sound.pillbox(...game.distPan(muzzle.x, muzzle.y, muzzle.z));
      if (e.burst) this.flak(e.to, 0.62);
      return;
    }
    const at = this.battery.plane(e.id);
    const [d, pan] = game.distPan(at.x, at.y, at.z);
    if (e.t === 'blast') return this.crash({ ...at, y: 0.5 });
    this.blast(at, e.t === 'hit' ? 1.8 : 1.1);
    if (e.t === 'fall') return sound.strafe(d, pan);
    sound.airburst(d, pan, true);
    this.ui.say(this.mine.delete(e.id) ? `내 대공포, 적 수송기 격추 ${this.aa.planes}대` : `아군 대공포, 적 수송기 격추 ${this.aiDowned}대`, this.clock, 2.4);
    this.chat(CAMPAIGN10.lines.battery);
  }
  private on5(e: AirdropEvent): void {
    const { game, ui } = this;
    const { sound, fx, hud } = game;
    const { drop } = this.mission!;
    switch (e.t) {
      case 'wave':
        this.battery.pass();
        ui.alert('낙하산 편대 진입', drop.time);
        ui.say(`${e.no}/${drop.waves}번째 무리 — ${e.count}명`, drop.time);
        return sound.siren();
      case 'jump':
        return sound.canopy(...game.distPan(e.who.x, e.who.y, e.who.z));
      case 'downed':
        if (!e.who.mine) return;
        ui.say(`낙하 저지 ${drop.downed}/${drop.total}`, drop.time, 1.6);
        return drop.mine % 4 === 1 ? this.chat(CAMPAIGN10.lines.airdrop) : undefined;
      case 'land':
      case 'crash': {
        const { x, z } = e.who;
        for (let i = 0; i < 9; i++) fx.emit({ x: x + rnd(0.7), y: 0.2, z: z + rnd(0.7), vx: rnd(1.8), vy: 0.9 + next(), vz: rnd(1.8), life: 1.2, size: 0.6, grow: 1.5, color: 0xb39c72, alpha: 0.42, drag: 1.8 });
        sound.thud(...game.distPan(x, 0, z));
        if (e.t === 'land') ui.say('적 착지 — 방어선으로 다가온다', drop.time, 1.8);
        return;
      }
      case 'line':
        ui.pulse();
        if (e.hp < 100) sound.cover('sandbag', false, 14, rnd(0.6));
        return;
      case 'done':
        hud.banner('방어선 사수!', 'ally');
        sound.captured();
        this.won = true;
        return this.end.won(this.record());
      case 'fail':
        hud.banner('방어선이 뚫렸다', 'enemy');
        return sound.lost();
    }
  }

  /** 보병의 눈은 Game이 맡고, 여기는 대공포에 앉은 동안의 눈이다 */
  camera(dt: number): void {
    if (!this.mounted) return;
    const { camera: c } = this.game;
    const { x, y, z } = this.aa.eye;
    const sh = this.shake(dt);
    c.position.set(x + rnd(sh * 0.06), y + rnd(sh * 0.06), z);
    c.rotation.set(this.aa.pitch + rnd(sh * 0.03), this.aa.yaw + rnd(sh * 0.02), rnd(sh * 0.03), 'YXZ');
    this.game.setFov(72);
  }
  override close(): void {
    this.aa.unmount();
    super.close();
  }
  focus(out: THREE.Vector3): void {
    out.set(LINE_X, 0, 0);
  }
  draw(dt: number): void {
    const { drop } = this.mission!;
    const { aa, game } = this;
    this.view?.update(drop, this.battery, aa, dt, game.world.time.value, game.camera.position);
    this.ui.update(drop, this.contacts[0]?.dist ?? null);
    const { player } = game.sim;
    this.ui.gun(aa, player.alive && game.phase === 'playing' ? aa.near(player) : null, this.lead, game.camera);
    this.ui.sky(this.contacts, this.mounted ? this.lead : null, aa.spec, game.phase === 'playing', game.camera, (id) => this.battery.plane(id));
  }

  record() {
    const { drop } = this.mission!;
    return { downed: drop.downed, landed: drop.landed, total: drop.total, line: Math.ceil(drop.lineHp), accuracy: clamp(this.game.record.accuracy / 100, 0, 1), sec: drop.time };
  }
  /* ---------- 자동 검증용 ---------- */
  hit(n = 1): number {
    return this.on ? this.mission!.hit(this.game.sim, n) : 0;
  }
  land(n = 1): number {
    return this.on ? this.mission!.drop.land(n) : 0;
  }
  damage(n: number): boolean {
    if (!this.on || this.mission!.drop.over) return false;
    this.mission!.drop.damageLine(n);
    return true;
  }
  /** 아군 대공포가 적 수송기 n대를 지금 떨어뜨린다. 떨어뜨린 수를 돌려준다. */
  aaDown(n = 1): number {
    return this.on ? this.battery.strike(n) : 0;
  }
  /** 아군 대공포를 계속 쏘게(true) 하거나 멈춘다(false). null이면 다시 스스로 정한다. */
  aaFire(on: boolean | null = true): boolean {
    if (!this.on) return false;
    this.battery.order = on;
    return true;
  }
  /** 플레이어 대공포에 바로 앉는다. 비우면 가장 가까운 것. */
  board(kind?: AaKind | number): boolean {
    if (!this.on) return false;
    const { x, z } = this.game.sim.player;
    const far = AA_POSTS.map((g) => Math.hypot(g.x - x, g.z - z));
    const gun = kind === undefined ? far.indexOf(Math.min(...far)) : typeof kind === 'number' ? kind : AA_KINDS.indexOf(kind);
    return !!AA_KINDS[gun] && this.sit(gun as AaNo);
  }
  leaveGun(): boolean {
    return this.on && this.dismount();
  }
  trigger(on: boolean): boolean {
    if (!this.mounted) return false;
    this.aa.hold = on;
    return true;
  }
  pointAt(x: number, y: number, z: number): boolean {
    if (!this.mounted || ![x, y, z].every(Number.isFinite)) return false;
    this.aa.point = { x, y, z };
    return true;
  }
  /** 지금 화면의 예상 요격점. 앉지 않았거나 하늘이 비면 null. */
  aaLead(): AaLead | null {
    const l = this.on ? this.lead : null;
    return l && { ...at2(l), dist: r2(l.dist), eta: r2(l.eta), inRange: l.inRange, target: { ...l.target, dist: r2(l.target.dist), hp: r2(l.target.hp) } };
  }
  complete(): boolean {
    if (!this.on || this.mission!.drop.over) return false;
    this.mission!.drop.complete();
    for (const e of this.mission!.drop.events.splice(0)) this.on5(e);
    return true;
  }
  state() {
    const aa = { guns: this.on ? GUNS.length : 0, firing: this.on && this.battery.firing, aiDowned: this.on ? this.aiDowned : 0 };
    const { gun, kind, rack } = this.aa;
    const playerAA = { available: AA_KINDS.length, mounted: this.mounted, kind, gun, heat: r2(rack?.heat ?? 0), ammo: rack?.ammo ?? 0, lead: this.aaLead(), range: this.mounted ? Math.round(rangeOf(this.aa.spec!)) : 0 };
    const drop = this.on ? this.mission!.drop : null;
    if (!drop) return { active: false, wave: 0, waves: 0, inbound: 0, downed: 0, landed: 0, total: 0, left: 0, lineHp: 0, done: false, failed: false, sec: 0, targets: [], planes: [], aa, playerAA, fleet: { planes: 0, escorts: 0, farChutes: 0 } };
    return {
      active: true, wave: drop.wave, waves: drop.waves, inbound: drop.inbound, downed: drop.downed, landed: drop.landed, total: drop.total, left: drop.left,
      lineHp: Math.ceil(drop.lineHp), done: drop.done, failed: drop.failed, sec: r2(drop.time), mine: drop.mine, cleared: drop.cleared,
      targets: drop.jumpers.map((j) => ({ id: j.id, state: j.state, ...at2(j) })), aa, playerAA,
      planes: this.battery.t < 0 ? [] : this.battery.slots.map((_, id) => ({ id, hit: !!this.battery.tumble(id), ...at2(this.battery.plane(id)) })),
      fleet: this.view?.sky ?? { planes: 0, escorts: 0, farChutes: 0 },
    };
  }
}
