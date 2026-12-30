import { angleOf, anglesTo, clockAt, flyRound, gap, leadOf, sub, type Mover, type Round } from './flight';
import { clamp, damp, dirFromAngles, lerp, wrapAngle, type Rng, type Vec3 } from './math';

/** 제8막 하늘의 결투. 규칙과 숫자만 있고 화면은 모른다. */
export const DUEL = {
  /** 요와 피치로 도는 빠르기(초당 라디안) */
  yawRate: 1.2,
  pitchRate: 1,
  climb: 1.15,
  /** 스로틀 0과 1에서의 속도, 부스트가 더하는 속도 */
  slow: 46,
  fast: 86,
  boost: 34,
  /** 부스트를 다 쓰기까지, 다시 차기까지(초) */
  burn: 4,
  refill: 9,
  bank: 1.05,
  /** 손을 뗀 뒤 수평으로 돌아오는 빠르기(초당 비율) */
  level: 1.5,
  rate: 12,
  speed: 420,
  life: 1.25,
  spread: 0.005,
  damage: 12,
  /** 표적을 맞힌 것으로 치는 거리 */
  r: 6.5,
  range: 480,
  hp: 100,
  foeHp: 84,
  /** 싸움터의 반지름과 높이 */
  arena: 560,
  floor: 70,
  roof: 560,
  start: 260,
  /** 적기·아군기가 도는 빠르기와 속도 */
  foe: { turn: 0.62, speed: 64, range: 300, hit: 0.32, damage: 3.6 },
  mate: { turn: 0.66, speed: 68, range: 300, hit: 0.24, damage: 9 },
  limit: 240,
  gap: 44,
  rest: 3,
  outro: 3.4,
} as const;
/** 파도마다의 적 전투기 수와 나타나는 방위 */
export const DUEL_WAVES: readonly { from: number; n: number }[] = [{ from: 0, n: 3 }, { from: -1.2, n: 2 }, { from: 0.9, n: 3 }];
export const DUEL_TOTAL = DUEL_WAVES.reduce((n, w) => n + w.n, 0);
export const DUEL_MATES = 3;

export type CraftMode = 'chase' | 'evade' | 'extend';
export interface Craft extends Mover {
  id: number;
  side: 'me' | 'ally' | 'enemy';
  yaw: number;
  pitch: number;
  /** 왼쪽으로 기울면 + */
  bank: number;
  speed: number;
  hp: number;
  alive: boolean;
  state: 'fly' | 'falling' | 'gone';
  mode: CraftMode;
  /** 쫓는 기체 번호 */
  target: number;
  t: number;
  fireT: number;
  /** 피할 때 꺾는 쪽 */
  dodge: number;
}
export type DuelEvent =
  | { t: 'shot'; side: 1 | -1 }
  | { t: 'gun'; who: Craft; to: Vec3 }
  | { t: 'hit'; who: Craft; mine: boolean }
  | { t: 'hurt'; hp: number; from: Vec3 }
  | { t: 'kill'; who: Craft; mine: boolean; left: number }
  | { t: 'lost'; who: Craft; left: number }
  | { t: 'wave'; no: number; count: number; clock: number }
  | { t: 'done' | 'fail' };

/** 날개 달린 것의 자세와 빠르기 */
export type Airframe = Mover & Pick<Craft, 'yaw' | 'pitch' | 'bank' | 'speed'>;

/** 앞뒤와 좌우, 위아래를 -1..1로 받아 겨눌 방향을 정하고 비행기를 돌린다. 놓으면 스스로 수평을 잡는다. */
export function flyCraft(c: Airframe, want: { yaw: number; pitch: number }, rate: { yaw: number; pitch: number }, speed: number, dt: number): void {
  const dy = wrapAngle(want.yaw - c.yaw);
  const turn = clamp(dy * 2.6, -rate.yaw, rate.yaw);
  c.yaw = wrapAngle(c.yaw + turn * dt);
  c.pitch = clamp(c.pitch + clamp((want.pitch - c.pitch) * 2.6, -rate.pitch, rate.pitch) * dt, -DUEL.climb, DUEL.climb);
  // 도는 만큼만 기울고, 곧게 날면 날개가 수평이 된다
  c.bank = lerp(c.bank, (turn / rate.yaw) * DUEL.bank, damp(3.2, dt));
  // 오르면 느려지고 내리면 빨라진다
  c.speed = lerp(c.speed, speed - Math.sin(c.pitch) * 15, damp(1.1, dt));
  const d = dirFromAngles(c.yaw, c.pitch);
  Object.assign(c, { vx: d.x * c.speed, vy: d.y * c.speed, vz: d.z * c.speed });
  c.x += c.vx * dt;
  c.y += c.vy * dt;
  c.z += c.vz * dt;
}

export class Dogfight {
  time = 0;
  readonly me: Craft;
  crafts: Craft[] = [];
  /** 마우스나 스틱이 가리키는 방향. 기수가 뒤따라 돈다. */
  aim = { yaw: 0, pitch: 0 };
  /** 손을 뗀 상태: 겨눔이 기수 앞으로 돌아오고 피치가 0이 된다 */
  hands = false;
  throttle = 0.6;
  boosting = false;
  /** 부스트 잔량 0..1 */
  boost = 1;
  trigger = false;
  readonly rounds: Round[] = [];
  wave = 0;
  readonly waves = DUEL_WAVES.length;
  total = DUEL_TOTAL;
  kills = 0;
  mateKills = 0;
  shotsFired = 0;
  shotsHit = 0;
  done = false;
  failed = false;
  /** 시간이 다 되어 적이 물러났는지 */
  withdrawn = false;
  events: DuelEvent[] = [];
  private wait = 0;
  private gunSide: 1 | -1 = 1;
  private rest = 0.4;
  private waveT = 0;
  private ids = 0;
  private spent = false;

  constructor(private readonly rng: Rng) {
    this.me = this.make('me', 0, DUEL.start, 0, 0, DUEL.hp);
    for (const [x, y, z] of [[-26, 5, 18], [28, -3, 22], [-52, 10, 44]] as const) this.crafts.push(this.make('ally', x, DUEL.start + y, z, 0, 60));
  }
  private make(side: Craft['side'], x: number, y: number, z: number, yaw: number, hp: number): Craft {
    const speed = side === 'me' ? 70 : DUEL[side === 'enemy' ? 'foe' : 'mate'].speed;
    const d = dirFromAngles(yaw, 0);
    return {
      id: this.ids++, side, x, y, z, yaw, pitch: 0, bank: 0, speed, hp, alive: true, state: 'fly', mode: 'chase', target: -1, t: this.rng() * 2, fireT: 1 + this.rng(), dodge: 1,
      vx: d.x * speed, vy: 0, vz: d.z * speed,
    };
  }

  get over(): boolean {
    return this.done || this.failed;
  }
  get foes(): Craft[] {
    return this.crafts.filter((c) => c.side === 'enemy' && c.alive);
  }
  get mates(): Craft[] {
    return this.crafts.filter((c) => c.side === 'ally' && c.alive);
  }
  /** 떨어진 적기 수: 내 격추와 아군의 격추 */
  get downed(): number {
    return this.kills + this.mateKills;
  }
  get accuracy(): number {
    return this.shotsFired ? this.shotsHit / this.shotsFired : 0;
  }
  get firing(): boolean {
    return this.trigger && !this.over;
  }
  /** 조준선에 가장 가까운, 사거리 언저리의 적기 */
  get focus(): Craft | null {
    const d = dirFromAngles(this.me.yaw, this.me.pitch);
    const off = (c: Craft): number => angleOf(sub(c, this.me), d) + gap(c, this.me) / 1500;
    return this.foes.sort((a, b) => off(a) - off(b))[0] ?? null;
  }
  lead(c: Craft): (Vec3 & { t: number }) | null {
    return leadOf(this.me, c, DUEL.speed);
  }
  /** 내 꼬리를 문 적기까지의 거리. 없으면 null. */
  get tail(): number | null {
    const back = dirFromAngles(this.me.yaw + Math.PI, -this.me.pitch);
    const near = this.foes.filter((c) => c.target === this.me.id && gap(c, this.me) < 280 && angleOf(sub(c, this.me), back) < 0.8).map((c) => gap(c, this.me));
    return near.length ? Math.min(...near) : null;
  }
  /** 싸움터 밖으로 나가고 있는지 */
  get stray(): boolean {
    return Math.hypot(this.me.x, this.me.z) > DUEL.arena;
  }

  /** 스틱: 기수에서 그만큼 비껴 겨눈다 */
  steer(turn: number, climb: number): void {
    this.hands = !!(turn || climb);
    if (this.hands) this.aim = { yaw: wrapAngle(this.me.yaw - clamp(turn, -1, 1) * 0.7), pitch: clamp(climb ? this.me.pitch + clamp(climb, -1, 1) * 0.55 : this.me.pitch * 0.9, -DUEL.climb, DUEL.climb) };
  }
  /** 마우스: 겨눌 방향을 바로 정한다. 기수에서 너무 벗어나지 않게 붙든다. */
  point(yaw: number, pitch: number): void {
    this.hands = true;
    this.aim = { yaw: wrapAngle(this.me.yaw + clamp(wrapAngle(yaw - this.me.yaw), -0.75, 0.75)), pitch: clamp(clamp(pitch, this.me.pitch - 0.6, this.me.pitch + 0.6), -DUEL.climb, DUEL.climb) };
  }

  step(dt: number): void {
    const n = Math.max(1, Math.ceil(dt * 30));
    for (let i = 0; i < n; i++) this.tick(dt / n);
  }
  private tick(dt: number): void {
    this.time += dt;
    this.fly(dt);
    this.gun(dt);
    this.shoot(dt);
    for (const c of this.crafts) this.pilot(c, dt);
    this.crafts = this.crafts.filter((c) => c.state !== 'gone');
    if (this.over) return;
    this.waveT += dt;
    const left = this.foes.length;
    if (this.wave < this.waves && (!left || (left === 1 && this.waveT > 12) || this.waveT > DUEL.gap)) {
      if ((this.rest -= dt) <= 0) this.launch();
      return;
    }
    if (left && this.time < DUEL.limit) return;
    // 시간이 다 되면 남은 적기는 물러난다
    if (left) this.withdrawn = true;
    if (!left && (this.rest -= dt) > 0) return;
    this.done = true;
    this.trigger = false;
    this.events.push({ t: 'done' });
  }

  private fly(dt: number): void {
    const { me } = this;
    if (!me.alive) return this.fall(me, dt);
    if (!this.hands) {
      // 자동 수평 보정
      this.aim.yaw = me.yaw;
      this.aim.pitch = me.pitch * (1 - Math.min(1, DUEL.level * dt)) * 0.6;
    }
    const want = { ...this.aim };
    // 싸움터 밖에서는 가운데로 천천히 돌려세우고, 땅과 하늘 끝에서는 기수를 밀어낸다
    const r = Math.hypot(me.x, me.z);
    if (r > DUEL.arena) {
      const home = anglesTo(me, { x: 0, y: me.y, z: 0 }).yaw;
      want.yaw = me.yaw + clamp(wrapAngle(home - me.yaw), -1, 1) * Math.min(1, (r - DUEL.arena) / 90);
    }
    if (me.y < DUEL.floor + 40) want.pitch = Math.max(want.pitch, ((DUEL.floor + 40 - me.y) / 40) * 0.7);
    if (me.y > DUEL.roof) want.pitch = Math.min(want.pitch, -0.2);
    // 바닥난 부스트는 조금 차오를 때까지 다시 켜지지 않는다
    if (this.boost <= 0) this.spent = true;
    if (this.boost > 0.2 && this.spent) this.spent = false;
    const on = this.boosting && !this.spent;
    this.boost = clamp(this.boost + (on ? -dt / DUEL.burn : dt / DUEL.refill), 0, 1);
    this.burning = on;
    flyCraft(me, want, { yaw: DUEL.yawRate, pitch: DUEL.pitchRate }, lerp(DUEL.slow, DUEL.fast, clamp(this.throttle, 0, 1)) + (on ? DUEL.boost : 0), dt);
    me.y = Math.max(DUEL.floor * 0.6, me.y);
  }
  /** 부스트가 실제로 켜져 있는지 */
  burning = false;

  private gun(dt: number): void {
    this.wait -= dt;
    if (!this.firing || !this.me.alive) {
      this.wait = Math.max(0, this.wait);
      return;
    }
    while (this.wait <= 1e-6) {
      this.wait += 1 / DUEL.rate;
      const s = (this.gunSide = this.gunSide === 1 ? -1 : 1);
      const jitter = (): number => (this.rng() * 2 - 1) * DUEL.spread;
      const { me } = this;
      const d = dirFromAngles(me.yaw + jitter(), me.pitch + jitter());
      // 날개 총구에서 나와 200m 앞에서 만난다
      const [rx, rz] = [Math.cos(me.yaw) * 2.6 * s, -Math.sin(me.yaw) * 2.6 * s];
      const at = { x: me.x + rx + d.x * 3, y: me.y + d.y * 3 - 0.3, z: me.z + rz + d.z * 3 };
      const to = { x: me.x + d.x * 200 - at.x, y: me.y + d.y * 200 - at.y, z: me.z + d.z * 200 - at.z };
      const k = DUEL.speed / Math.hypot(to.x, to.y, to.z);
      this.rounds.push({ ...at, vx: to.x * k, vy: to.y * k, vz: to.z * k, left: DUEL.life });
      this.shotsFired++;
      this.events.push({ t: 'shot', side: s });
    }
  }
  private shoot(dt: number): void {
    for (const s of [...this.rounds]) {
      const hit = flyRound(s, dt, this.foes, () => DUEL.r);
      if (hit || s.left <= 0) this.rounds.splice(this.rounds.indexOf(s), 1);
      if (!hit) continue;
      this.shotsHit++;
      this.hurt(hit, DUEL.damage, true);
    }
  }
  /** 적기나 아군기가 맞는다 */
  hurt(c: Craft, dmg: number, mine: boolean): void {
    if (!c.alive) return;
    c.hp = Math.max(0, c.hp - dmg);
    this.events.push({ t: 'hit', who: c, mine });
    // 맞은 적은 곧 꺾어 달아난다
    if (mine && c.mode !== 'evade' && this.rng() < 0.3) this.evade(c);
    if (c.hp > 0) return;
    c.alive = false;
    c.state = 'falling';
    c.t = 0;
    if (c.side === 'ally') return void this.events.push({ t: 'lost', who: c, left: this.mates.length });
    if (mine) this.kills++;
    else this.mateKills++;
    if (!this.foes.length) this.rest = this.wave >= this.waves ? DUEL.outro : DUEL.rest;
    this.events.push({ t: 'kill', who: c, mine, left: this.total - this.downed });
  }
  /** 내 기체가 맞는다 */
  damage(n: number, from: Vec3 = this.me): void {
    const { me } = this;
    if (this.over || !me.alive) return;
    me.hp = Math.max(0, me.hp - n);
    this.events.push({ t: 'hurt', hp: me.hp, from: { x: from.x, y: from.y, z: from.z } });
    if (me.hp > 0) return;
    me.alive = false;
    me.state = 'falling';
    me.t = 0;
    this.failed = true;
    this.trigger = false;
    this.events.push({ t: 'fail' });
  }

  private fall(c: Craft, dt: number): void {
    c.t += dt;
    c.bank += dt * 3.4;
    c.pitch = Math.max(-1.2, c.pitch - dt * 0.5);
    c.yaw += dt * 0.5;
    const d = dirFromAngles(c.yaw, c.pitch);
    Object.assign(c, { vx: d.x * 60, vy: d.y * 60 - c.t * 6, vz: d.z * 60 });
    c.x += c.vx * dt;
    c.y += c.vy * dt;
    c.z += c.vz * dt;
    if (c.side !== 'me' && (c.y < 0 || c.t > 9)) c.state = 'gone';
  }
  private evade(c: Craft): void {
    [c.mode, c.t, c.dodge] = ['evade', 0, this.rng() < 0.5 ? -1 : 1];
  }
  private rivals(c: Craft): Craft[] {
    return c.side === 'enemy' ? [...(this.me.alive ? [this.me] : []), ...this.mates] : this.foes;
  }
  /** 가까운 상대를 고른다. 한 기체에 둘 넘게 붙지 않는다. */
  private pick(c: Craft): Craft | null {
    const chased = (id: number): number => this.crafts.filter((o) => o !== c && o.alive && o.side === c.side && o.target === id).length;
    return this.rivals(c).sort((a, b) => gap(a, c) + chased(a.id) * 260 - gap(b, c) - chased(b.id) * 260)[0] ?? null;
  }
  private pilot(c: Craft, dt: number): void {
    if (c.state === 'falling') return this.fall(c, dt);
    c.t += dt;
    const spec = DUEL[c.side === 'enemy' ? 'foe' : 'mate'];
    let foe = this.rivals(c).find((o) => o.id === c.target) ?? null;
    if (!foe || c.t > 9) {
      foe = this.pick(c);
      c.target = foe?.id ?? -1;
      c.t = 0;
    }
    let want = { yaw: c.yaw + (foe ? 0 : 0.35), pitch: 0 };
    let speed: number = spec.speed;
    if (foe) {
      const d = gap(c, foe);
      const at = leadOf(c, foe, DUEL.speed) ?? foe;
      const nose = dirFromAngles(c.yaw, c.pitch);
      if (c.mode === 'chase') {
        want = anglesTo(c, at);
        if (d < 65) [c.mode, c.t] = ['extend', 0];
        // 겨눠지고 있으면 꺾는다
        else if (angleOf(dirFromAngles(foe.yaw, foe.pitch), sub(c, foe)) < 0.12 && d < 340 && this.rng() < dt * 0.55) this.evade(c);
        else this.burst(c, foe, d, angleOf(nose, sub(at, c)), spec, dt);
      } else if (c.mode === 'evade') {
        want = { yaw: c.yaw + c.dodge * 1.2, pitch: Math.sin(c.t * 2.2) * 0.5 };
        speed *= 1.08;
        if (c.t > 2.4) [c.mode, c.t] = ['chase', 0];
      } else {
        // 스쳐 지난 뒤에는 거리를 벌렸다가 다시 돈다
        want = { yaw: c.yaw, pitch: 0.18 };
        speed *= 1.12;
        if (c.t > 2 && d > 150) [c.mode, c.t] = ['chase', 0];
      }
    }
    if (Math.hypot(c.x, c.z) > DUEL.arena * 1.05) want.yaw = anglesTo(c, { x: 0, y: c.y, z: 0 }).yaw;
    if (c.y < DUEL.floor + 30) want.pitch = Math.max(want.pitch, 0.35);
    if (c.y > DUEL.roof) want.pitch = Math.min(want.pitch, -0.25);
    flyCraft(c, want, { yaw: spec.turn, pitch: spec.turn }, speed, dt);
  }
  private burst(c: Craft, foe: Craft, d: number, off: number, spec: { range: number; hit: number; damage: number }, dt: number): void {
    if (this.over || d > spec.range || off > 0.12) return;
    if ((c.fireT -= dt) > 0) return;
    // 0.1초마다 한 발씩 0.9초, 그리고 쉰다
    c.fireT = c.fireT < -0.9 ? 1.1 + this.rng() * 0.9 : c.fireT;
    if (c.fireT > 0 || Math.floor(c.fireT * 10) === Math.floor((c.fireT + dt) * 10)) return;
    this.events.push({ t: 'gun', who: c, to: { x: foe.x, y: foe.y, z: foe.z } });
    // 크게 도는 표적은 잘 맞지 않는다
    if (this.rng() > spec.hit * (1 - d / (spec.range * 1.4)) * (1 - Math.min(0.6, Math.abs(foe.bank) * 0.55)) * 2) return;
    if (foe === this.me) this.damage(spec.damage, c);
    else this.hurt(foe, spec.damage, false);
  }

  private launch(): void {
    const w = DUEL_WAVES[this.wave++]!;
    this.waveT = 0;
    this.rest = DUEL.rest;
    const { me } = this;
    for (let i = 0; i < w.n; i++) {
      // 첫 파도는 앞에서, 다음부터는 싸움터 가장자리에서 가운데로 들어온다
      const a = (this.wave === 1 ? me.yaw : this.rng() * 0.6) + w.from + (i - (w.n - 1) / 2) * 0.12;
      const d = dirFromAngles(a, 0);
      const from = this.wave === 1 ? me : { x: 0, z: 0 };
      this.crafts.push(this.make('enemy', from.x + d.x * (500 + i * 24), DUEL.start + 30 + this.rng() * 70, from.z + d.z * (500 + i * 24), wrapAngle(a + Math.PI), DUEL.foeHp));
    }
    const near = this.foes.at(-1)!;
    this.events.push({ t: 'wave', no: this.wave, count: w.n, clock: clockAt(wrapAngle(anglesTo(me, near).yaw - me.yaw)) });
  }

  /* ---------- 자동 검증용 ---------- */
  shootDown(n = 1): number {
    if (this.over) return 0;
    if (!this.foes.length && this.wave < this.waves) this.launch();
    const list = this.foes.slice(0, n);
    for (const c of list) this.hurt(c, c.hp, true);
    return list.length;
  }
  complete(): void {
    while (!this.over) {
      if (this.foes.length) this.shootDown(this.foes.length);
      else if (this.wave < this.waves) this.launch();
      else {
        this.done = true;
        this.trigger = false;
        this.events.push({ t: 'done' });
      }
    }
  }
}
