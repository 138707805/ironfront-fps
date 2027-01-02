import * as THREE from 'three';
import { inZone, type Point } from '../core/conquest';
import { ARC_TIME, bearing, HEAVY_DAMAGE, HitArcs, MAX_ARCS, STREAK_WINDOW, streakLabel } from '../core/feedback';
import { SECTORS } from '../core/bunkermap';
import { CROSS_PLOTS, ROUTES } from '../core/crossmap';
import { DEPOT_PLAN } from '../core/depotmap';
import { LANES, PLOTS, RIVER } from '../core/fieldmap';
import { CLIFF, SHORE } from '../core/landmap';
import { HALF_X, HALF_Z, PLAZA_R, ROADS, STREAM, YARD, type Layout, type Rect } from '../core/layout';
import { CAMP_LANES, LAUNCH_TRACKS } from '../core/opsmap';
import { CUTS, DEPTH, DUGOUTS, STEPS, TANK_ROAD } from '../core/trenchmap';
import { STAGES, type Frontline, type StageStatus } from '../core/frontline';
import { clamp, type Vec3 } from '../core/math';
import type { Pillbox } from '../core/pillbox';
import { MAX_GRENADES, PLAYER_RESPAWN, SPAWN_IDS, type Cause, type Sim, type Soldier, type SpawnId } from '../core/sim';
import { markerAlpha, markerSize, pulseAt, THREAT, type Dot, type Marker, type Pip } from '../core/threat';
import { THROWABLE_ORDER, THROWABLES, type ThrowableId } from '../core/throwables';
import { scoped, spreadOf, WEAPONS } from '../core/weapons';

const $ = <T extends HTMLElement>(id: string): T => document.getElementById(id) as T;
const TEAM_CSS = { ally: 'var(--ally)', enemy: 'var(--enemy)', neutral: 'var(--neutral)' } as const;
const MAP_PX = 4;
/** 거점이 없는 맵은 표식을 땅 밑에 둔다 */
const shown = (q: Point): boolean => q.y > -9;
const v = new THREE.Vector3();
const still = matchMedia('(prefers-reduced-motion: reduce)');
/** 전파 방해로 지도에 끼는 잡음 */
const noise = document.createElement('canvas');
noise.width = noise.height = 96;
{
  const c = noise.getContext('2d')!;
  const d = c.createImageData(96, 96);
  for (let i = 0; i < d.data.length; i += 4) d.data.set([...Array<number>(3).fill(Math.random() * 235), Math.random() * 255], i);
  c.putImageData(d, 0, 0);
}

/** 킬피드용 총기 실루엣 (직접 그린 패스) */
const ICON: Record<Cause, string> = {
  rifle: 'M0 6h8l2-3h13v2h13v2H25l-1 2h-4l-2 5h-3l1-5h-3l-1 3h-3l1-4H7l-5 3H0Z',
  dmr: 'M0 6h9l2-2h3V1h11v2h-2v1h2v1h13v1.500H24L23 9h-5l-1 3h-3l1-3h-3l-1 3H8l1-4-6 3H0Z',
  shotgun: 'M0 7l9-3h27v2H24v2h9v1.500H13L4 13H0Z',
  smg: 'M7 4h16l1-2h2v2h4v3h-5l-1 1h-2v6h-3V8h-3l-1 4h-3l1-4H8v3H6V4Z',
  barrel: 'M12 2h14v2l-1 1 1 1v3l-1 1 1 1v2H12v-2l1-1-1-1V6l1-1-1-1ZM19 4c-2 2-3 3-3 5a3 3 0 0 0 6 0c0-1-1-2-1-2l-1 1c0-2 0-3-1-4Z',
  grenade: 'M15 2h6v2h3l1 4h-2l-1-2h-2v1a4.500 4.500 0 1 1-4 0V6h-1Z',
  pillbox: 'M4 14V8l4-5h22l4 5v6ZM10 8v2h18V8Z',
  fire: 'M19 0c1 4 6 5 6 10a6 5 0 0 1-12 0c0-2 1-4 2-5l1 2c2-2 3-4 3-7Z',
  aa: 'M10 14l3-6L30 0l1 2-15 8 3 4ZM8 9 24 1l1 2L10 10Z',
};
const CAUSE_NAME: Record<Cause, string> = {
  rifle: WEAPONS.rifle.name, dmr: WEAPONS.dmr.name, shotgun: WEAPONS.shotgun.name, smg: WEAPONS.smg.name, grenade: '수류탄', barrel: '드럼통', pillbox: '기관총', fire: '소이탄', aa: '대공포',
};
export const svg = (id: Cause): string => `<svg viewBox="0 0 38 15" aria-hidden="true"><path fill-rule="evenodd" d="${ICON[id]}"/></svg>`;
/** 투척무기 그림: 선택 휠, 무기 판, 터치 단추가 함께 쓴다 */
const LOB: Record<ThrowableId, string> = {
  grenade: 'M10 2h5v2h3l2 5-1.800.700L16.600 6H15v1.600a7.200 7.200 0 1 1-5 0Z',
  smoke: 'M7 21a5 5 0 0 1-.700-9.950A6 6 0 0 1 17.700 9.600 5.200 5.200 0 0 1 17 21ZM9.500 1h5v2h-1.500v2h-2V3H9.500Z',
  flash: 'M12 1l2.200 6.200L20 4l-3.200 5.800L23 12l-6.200 2.200L20 20l-5.800-3.200L12 23l-2.200-6.200L4 20l3.200-5.800L1 12l6.200-2.200L4 4l5.800 3.200Z',
  incendiary: 'M13 1c1 4.500 6.500 6.500 6.500 13A7.500 7.500 0 0 1 12 22a7.500 7.500 0 0 1-7.500-8c0-3.500 2-5 2.800-8 1.700 1 2.400 2.600 2.400 4.300C11.800 8 13 5 13 1Z',
};
export const lob = (id: ThrowableId): string => `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="${LOB[id]}"/></svg>`;
const SPAWN_NAME: Record<SpawnId, string> = { hq: '본부', a: 'A 거점', b: 'B 거점', c: 'C 거점' };
const LOCK = '<svg class="lock" viewBox="0 0 24 24" aria-hidden="true"><path d="M7 10V7a5 5 0 0 1 10 0v3h2v11H5V10Zm2.500 0h5V7a2.500 2.500 0 0 0-5 0Z"/></svg>';
/** 연속 처치 훈장 한 칸 */
const PIP = '<svg viewBox="0 0 20 24"><path d="M10 0l9 5v9l-9 10L1 14V5Z" opacity=".35"/><path d="M10 3l6 3.300v7L10 20l-6-6.700v-7Zm0 4L7.500 9.500 8.300 14h3.400l.8-4.500Z" fill-rule="evenodd"/></svg>';
const STATUS_NAME: Record<StageStatus, string> = { locked: '잠김', open: '진행', captured: '점령', contested: '교전' };
const MAP_COLOR = { ally: '#4fb0ff', enemy: '#ff5b45', neutral: '#e8e8e8' } as const;
/** 거점 표시 색 (맵 위 원과 글자판) */
const MAP_CHIP = { ally: '#1f74c4', enemy: '#c23a28', neutral: '#5e616b' } as const;

/** 전선이 없는 맵에서 겹침을 볼 때 쓰는 1단계 표시 */
const STRESS_FRONT: Pick<Frontline, 'stage' | 'stages'> = {
  stage: 1,
  stages: () => STAGES.map((s, i) => ({ ...s, status: i ? 'locked' : 'contested', progress: i ? 0 : 0.4, owner: 'enemy' })),
};

/** 값이 바뀔 때만 DOM을 건드린다. */
function text(el: HTMLElement, s: string): void {
  if (el.textContent !== s) el.textContent = s;
}
function restart(el: HTMLElement, cls: string): void {
  el.className = '';
  void el.offsetWidth;
  el.className = cls;
}

/** 머리 위에 말풍선을 띄울 수 있는 사람 */
type Speaker = Pick<Soldier, 'team' | 'x' | 'y' | 'z' | 'alive'>;

export class Hud {
  private readonly mini = $<HTMLCanvasElement>('minimap').getContext('2d')!;
  private mapT = 0;
  private mapOdd = false;
  private map!: HTMLCanvasElement;
  private readonly points = [...document.querySelectorAll<HTMLElement>('.point')];
  private readonly markers: HTMLElement[];
  private readonly cross = $('crosshair');
  readonly arcs = new HitArcs();
  private readonly fans: SVGGElement[];
  /** 보이는 적의 머리 위에 세우는 표시 */
  private readonly foes: HTMLElement[];
  private lensFov = 0;
  /** 총 대신 잡고 있는 것. 탄약 칸이 총의 탄약 대신 이것을 적는다. */
  gear: { name: string; count: string; busy: string | null; low: boolean } | null = null;
  private readonly deploy = $('respawn').querySelector('canvas')!.getContext('2d')!;
  private readonly spots: Record<SpawnId, HTMLButtonElement>;
  private readonly callouts: { el: HTMLElement; who: Speaker; until: number }[] = [];
  private confirmed = false;
  private flash = 0;
  private burst = 0;
  private slotKey = '';
  /** 미니맵 묶음의 오른쪽·아래 끝 */
  private panel = { x: 0, y: 0, key: '' };
  /** 겹침 점검: 배너·전선·수류탄·킬피드를 한꺼번에 띄워 둔다 */
  private stress = false;
  private stressAt = 0;

  /** 투척무기 선택 휠이 떠 있는지. 여닫는 때는 Game이 정한다. */
  set wheel(open: boolean) {
    $('throwwheel').hidden = !open;
  }
  private white = 0;
  private lobKey = '';

  constructor(layout: Layout, onSpawn: (id: SpawnId) => void, onConfirm: () => void) {
    // 방향 호: 50° 부채꼴 + 바깥 테두리
    const at = (r: number, deg: number): string => `${(Math.sin((deg * Math.PI) / 180) * r).toFixed(1)} ${(-Math.cos((deg * Math.PI) / 180) * r).toFixed(1)}`;
    $('hitdir').insertAdjacentHTML('beforeend', `<g><path fill="url(#hd)" d="M0 0L${at(176, -27)}A176 176 0 0 1 ${at(176, 27)}Z"/><path class="rim" d="M${at(150, -21)}A150 150 0 0 1 ${at(150, 21)}"/><path class="edge" d="M${at(150, -21)}A150 150 0 0 1 ${at(150, 21)}"/><path class="tick" d="M0 -136V-166"/><path class="tip" d="M0 -186l11 17h-22Z"/></g>`.repeat(MAX_ARCS));
    this.fans = [...$('hitdir').querySelectorAll<SVGGElement>(':scope > g')];
    this.spots = Object.fromEntries(SPAWN_IDS.map((id, i) => {
      const el = document.createElement('button');
      el.type = 'button';
      el.className = 'spot';
      el.dataset.testid = `spawn-option-${id}`;
      el.innerHTML = `<b>${id.toUpperCase()}${LOCK}</b><small></small><kbd>${i + 1}</kbd>`;
      el.addEventListener('click', () => onSpawn(id));
      $('respawn').querySelector('.deploy-map')!.append(el);
      return [id, el];
    })) as unknown as Record<SpawnId, HTMLButtonElement>;
    $('deploy-ok').addEventListener('click', () => {
      this.confirmed = true;
      onConfirm();
    });
    this.markers = layout.points.map((p) => {
      const m = document.createElement('div');
      m.className = 'marker';
      m.innerHTML = `<b><span>${p.id}</span></b><small></small>`;
      $('markers').append(m);
      return m;
    });
    this.foes = Array.from({ length: THREAT.markers }, () => {
      const m = document.createElement('i');
      m.dataset.testid = 'foe-marker';
      m.hidden = true;
      m.innerHTML = '<svg viewBox="0 0 16 16"><path d="M1 2 8 5.500 15 2 8 15Z"/></svg>';
      $('foe-markers').append(m);
      return m;
    });
    $('frontline').querySelector('ol')!.innerHTML = STAGES.map((s) => `<li><i></i><b>${s.point}</b><small></small></li>`).join('');
    this.setLayout(layout);
  }

  /** 모드가 바뀌면 지도, 배치 단추, 거점 이름을 새 맵에 맞춘다 */
  setLayout(l: Layout): void {
    this.map = drawMap(l);
    this.pin('hq', l.bases.ally.x, l.bases.ally.z);
    l.points.forEach((p, i) => {
      this.pin(SPAWN_IDS[i + 1]!, p.x, p.z);
      this.points[i]!.setAttribute('aria-label', l.mode !== 'city' ? `${p.id} ${p.name}` : `${p.id} 거점`);
    });
    $('frontline').hidden = !l.coast;
    this.panel.key = '';
  }
  private pin(id: SpawnId, x: number, z: number): void {
    const { style } = this.spots[id];
    style.setProperty('--x', `${((x / HALF_X + 1) * 50).toFixed(1)}%`);
    style.setProperty('--y', `${((z / HALF_Z + 1) * 50).toFixed(1)}%`);
  }

  get stressed(): boolean {
    return this.stress;
  }
  /** 켜면 다음 화면부터 뜨고, 끄면 억지로 띄운 것을 모두 거둔다 */
  setStress(on: boolean, sim: Sim): void {
    if (!on && !this.stress) return;
    this.stress = on;
    this.stressAt = 0;
    if (on) return;
    $('frontline').hidden = !sim.front;
    $('killfeed').replaceChildren();
    $('banner').className = '';
  }
  private pressure(sim: Sim, dt: number): void {
    $('frontline').hidden = false;
    if (!sim.front) this.frontline(STRESS_FRONT);
    if ((this.stressAt -= dt) > 0) return;
    // 배너(2.7초)와 킬피드(6.5초)가 사라지기 전에 다시 띄운다
    this.stressAt = 2.2;
    this.banner('A 거점 점령 — 교두보 확보', 'ally');
    const [a, b] = (['ally', 'enemy'] as const).map((t) => sim.soldiers.filter((s) => s.brain && s.team === t)) as [Soldier[], Soldier[]];
    for (let i = $('killfeed').children.length; i < 5; i++) this.kill((i % 2 ? b : a)[i]!, (i % 2 ? a : b)[i]!, i === 0, i % 2 ? 'smg' : 'rifle');
  }

  reset(): void {
    $('killfeed').replaceChildren();
    $('score').replaceChildren();
    $('banner').className = '';
    this.arcs.list = [];
    this.flash = this.burst = 0;
    this.confirmed = false;
    for (const c of this.callouts.splice(0)) c.el.remove();
  }

  kill(by: Soldier, victim: Soldier, head: boolean, cause: Cause): void {
    const li = document.createElement('li');
    li.className = !by.brain || !victim.brain ? 'me' : '';
    li.dataset.by = by.team;
    const name = (s: Soldier): string => `<span class="${s.team}">${s.name}</span>`;
    li.innerHTML = `${by === victim ? '' : name(by)}<em>${svg(cause)}<span class="gun">${CAUSE_NAME[cause]}</span>${head ? '<span class="hs">헤드샷</span>' : ''}</em>${name(victim)}`;
    const feed = $('killfeed');
    feed.prepend(li);
    while (feed.children.length > 5) feed.lastElementChild!.remove();
    setTimeout(() => li.remove(), 6500);
  }

  confirm(victim: Soldier, head: boolean): void {
    const p = document.createElement('p');
    p.innerHTML = `<span class="enemy">${victim.name}</span> 처치${head ? ' <span class="hs">헤드샷</span>' : ''}`;
    const box = $('score');
    box.prepend(p);
    while (box.children.length > 3) box.lastElementChild!.remove();
    p.addEventListener('animationend', () => p.remove());
  }

  hit(head: boolean, lethal: boolean): void {
    restart($('hitmarker'), `show${head ? ' head' : ''}${lethal ? ' kill' : ''}`);
  }

  banner(msg: string, tone: keyof typeof TEAM_CSS): void {
    const b = $('banner');
    b.textContent = msg;
    b.style.setProperty('--c', { ally: '#1f74c4', enemy: '#c23a28', neutral: '#6d6f78' }[tone]);
    restart(b, 'show');
  }

  /** 연속 처치 배너와 킬피드 강조 */
  streak(n: number): void {
    if (n < 2) return;
    const el = $('streak');
    el.dataset.count = String(n);
    el.querySelector('.combo')!.innerHTML = PIP.repeat(Math.min(n, 5));
    el.querySelector('b')!.textContent = `${streakLabel(n)} ×${n}`;
    restart(el, 'show');
    const li = $('killfeed').querySelector('.me');
    li?.classList.add('combo');
    li?.insertAdjacentHTML('beforeend', `<span class="x">×${n}</span>`);
  }

  /** 병사 머리 위의 짧은 외침 */
  callout(who: Speaker, msg: string, time: number): void {
    const el = document.createElement('div');
    el.className = `callout ${who.team}`;
    el.textContent = msg;
    $('callouts').append(el);
    this.callouts.push({ el, who, until: time + 1.3 });
  }

  /** 고른 투척무기: 선택 휠과 던지기 단추 */
  private lobs(sim: Sim): void {
    const { throwable: cur, throwCounts: n } = sim;
    const key = `${cur}|${THROWABLE_ORDER.map((id) => n[id])}`;
    if (key === this.lobKey) return;
    this.lobKey = key;
    $('throwwheel').innerHTML = THROWABLE_ORDER.map((id) => `<span class="${id === cur ? 'on' : ''}${n[id] ? '' : ' empty'}" data-id="${id}"${id === cur ? ' aria-current="true"' : ''}>${lob(id)}<em>${THROWABLES[id].label}</em><b>${n[id]}</b></span>`).join('');
    text($('lob'), `G ${THROWABLES[cur].label} ${n[cur]}`);
    const el = $('t-grenade');
    el.querySelector('path')!.setAttribute('d', LOB[cur]);
    text(el.querySelector('b')!, String(n[cur]));
    el.classList.toggle('empty', !n[cur]);
    el.setAttribute('aria-label', `${THROWABLES[cur].label} 던지기`);
  }

  hurt(me: Vec3, from: Vec3, damage: number, head: boolean, time: number): void {
    this.flash = Math.min(1, this.flash + 0.3 + damage / 90);
    this.arcs.add(me, from, time, head || damage >= HEAVY_DAMAGE);
  }
  /** 가까운 폭발: 렌즈에 번지는 빛과 먼지 (k: 0~1) */
  blast(k: number): void {
    this.burst = Math.max(this.burst, k);
  }

  /** 섬광탄: 화면이 하얗게 떴다가 가라앉는다 (k: 0~1) */
  dazzle(k: number): void {
    this.white = Math.max(this.white, still.matches ? k * 0.35 : k);
  }

  /** 쓰러지는 순간 배치 화면을 새로 연다 */
  openSpawn(): void {
    this.confirmed = false;
    text($('deploy-why'), '');
  }
  denySpawn(id: SpawnId, reason: string): void {
    text($('deploy-why'), `${SPAWN_NAME[id]}은 고를 수 없습니다: ${reason}`);
    const el = this.spots[id];
    el.classList.remove('deny');
    void el.offsetWidth;
    el.classList.add('deny');
  }

  update(sim: Sim, dt: number, cam: THREE.PerspectiveCamera, look: { foe: number; assist: boolean; range: number }, threat: { dots: readonly Dot[]; markers: readonly Marker[]; pips?: readonly Pip[] }): void {
    const p = sim.player;
    const g = p.loadout;
    const W = window.innerWidth;
    const H = window.innerHeight;

    for (const t of ['ally', 'enemy'] as const) {
      text($(`tk-${t}`), String(Math.ceil(sim.tickets[t])));
      $(`tb-${t}`).style.transform = `scaleX(${(sim.tickets[t] / 200).toFixed(3)})`;
    }
    sim.points.forEach((q, i) => this.point(q, this.points[i]!));

    // 점령 상태
    const zone = p.alive ? sim.points.find((q) => inZone(q, p)) : undefined;
    const cap = $('capture');
    const busy = !!zone && !sim.front?.done && (zone.capturing !== null || zone.contested || zone.owner !== 'ally');
    cap.classList.toggle('show', busy);
    if (zone && busy) {
      const pct = Math.round(Math.abs(zone.value) * 100);
      const msg = !sim.live.includes(zone)
        ? `${zone.id} 거점 잠김`
        : zone.contested
        ? `${zone.id} 거점 교전 중`
        : zone.capturing === 'ally'
          ? zone.value < 0
            ? `${zone.id} 거점 탈환 중`
            : `${zone.id} 거점 점령 중 ${pct}%`
          : `${zone.id} 거점`;
      text(cap.firstElementChild as HTMLElement, msg);
      cap.style.setProperty('--c', TEAM_CSS[zone.value > 0 ? 'ally' : zone.value < 0 ? 'enemy' : 'neutral']);
      (cap.querySelector('i') as HTMLElement).style.transform = `scaleX(${pct / 100})`;
    }

    // 체력, 탄약
    const hp = Math.ceil(p.hp);
    text($('hp'), String(hp));
    $('hpbar').style.transform = `scaleX(${hp / 100})`;
    $('hp').parentElement!.classList.toggle('low', hp <= 35);
    const { gear } = this;
    text($('ammo'), gear ? gear.count : `${g.slot.mag}/${g.slot.reserve}`);
    $('ammo').classList.toggle('low', gear ? gear.low : g.slot.mag <= g.def.mag * 0.2);
    text($('wname'), gear ? gear.busy ?? gear.name : g.reloadT > 0 ? '재장전 중' : `${g.def.name} ${g.def.label}`);
    // 손에 든 것. 총이 없는 막에서는 던질 것을 보여 준다.
    const chip = $('t-swap');
    chip.parentElement!.classList.toggle('loading', gear ? !!gear.busy : g.reloadT > 0);
    const held = gear ? gear.name : sim.unarmed ? sim.throwable : g.def.id;
    if (chip.dataset.held !== held) {
      chip.dataset.held = held;
      chip.innerHTML = gear ? `<span>${gear.name}</span>` : sim.unarmed ? `${lob(sim.throwable)}<span>${THROWABLES[sim.throwable].label}</span>` : `${svg(g.def.id)}<span>${g.def.label}</span>`;
    }
    const key = `${g.cur}|${sim.grenadeCount}`;
    if (key !== this.slotKey) {
      this.slotKey = key;
      $('slots').innerHTML = g.slots.map((s, i) => `<span class="${i === g.cur ? 'on' : ''}">${i + 1} ${s.def.name}</span>`).join('');
      $('nades').innerHTML = Array.from({ length: MAX_GRENADES }, (_, i) => `<i class="${i < sim.grenadeCount ? 'on' : ''}"></i>`).join('');
    }

    text($('smokes'), `연막 ${sim.smokeCount}`);
    this.lobs(sim);
    $('smokes').classList.toggle('empty', !sim.smokeCount);
    $('conceal').hidden = sim.smoke.idle || !p.alive || sim.smokeView().conceal < 0.35;

    // 크로스헤어: 실제 탄퍼짐 각도를 화면 픽셀로 환산
    const spread = spreadOf(g.def, { ads: p.ads, speed: Math.hypot(p.vx, p.vz), airborne: !p.grounded, bloom: g.bloom });
    const gap = (Math.tan((spread * Math.PI) / 180) / Math.tan((cam.fov * Math.PI) / 360)) * (H / 2);
    this.cross.style.setProperty('--g', `${clamp(gap, 3, 130).toFixed(1)}px`);
    this.cross.style.opacity = String(p.alive ? clamp(1 - p.ads * 1.6, 0, 1) : 0);
    this.cross.classList.toggle('foe', look.foe >= 0);
    $('assist').classList.toggle('show', look.assist && p.alive);
    const lens = p.alive && scoped(p) && !sim.unarmed;
    $('scope').classList.toggle('show', lens);
    if (lens) {
      // 눈금이 실제 각도와 맞도록 현재 시야각에 맞춰 크기를 정한다
      // 눈금은 배율이 다른 조준경으로 바꿔 들 때만 다시 그린다
      if (this.lensFov !== g.def.adsFov) drawScope((this.lensFov = g.def.adsFov));
      const h = (H * Math.tan((g.def.adsFov * Math.PI) / 360)) / Math.tan((cam.fov * Math.PI) / 360);
      $('scope').style.setProperty('--h', `${h.toFixed(1)}px`);
      $('scope').classList.toggle('foe', look.foe >= 0);
      text($('scope').querySelector('b')!, look.range < 200 ? `${Math.round(look.range)}m` : '---');
    }

    const stance = String(p.crouch);
    if ($('t-slide').getAttribute('aria-pressed') !== stance) $('t-slide').setAttribute('aria-pressed', stance);

    // 피격 방향과 비네트
    this.flash = Math.max(0, this.flash - dt * 1.5);
    this.arcs.update(sim.time);
    const hits = $('hitdir');
    hits.dataset.count = String(this.arcs.list.length);
    this.fans.forEach((g, i) => {
      const a = this.arcs.list[i];
      g.classList.toggle('heavy', !!a?.heavy);
      g.style.opacity = a ? Math.min(1, (1 - (sim.time - a.at) / ARC_TIME) * 2.5).toFixed(2) : '0';
      if (a) g.style.transform = `rotate(${bearing(p.yaw, a.x - p.x, a.z - p.z).toFixed(1)}deg)`;
    });
    this.white = Math.max(0, this.white - dt * 0.85);
    $('dazzle').style.opacity = Math.min(1, this.white * 1.3).toFixed(2);
    this.burst = Math.max(0, this.burst - dt * 1.6);
    $('blast').style.opacity = this.burst.toFixed(2);
    const low = p.alive ? clamp((45 - p.hp) / 45, 0, 1) * (0.62 + Math.sin(sim.time * 6) * 0.13) : 0.4;
    $('vignette').style.opacity = Math.max(this.flash, low).toFixed(2);

    if (sim.front) this.frontline(sim.front);
    if (this.stress) this.pressure(sim, dt);
    this.warnGrenade(sim, W, H);
    this.warnPillbox(sim);
    this.shouts(sim, cam, W, H);
    const chain = sim.streak.at(sim.time);
    const st = $('streak');
    if (chain < 2) st.classList.remove('show');
    else (st.querySelector('.bar i') as HTMLElement).style.transform = `scaleX(${clamp(sim.streak.left(sim.time) / STREAK_WINDOW, 0, 1).toFixed(3)})`;

    // 남은 엄폐물
    const alive = sim.covers.filter((c) => !c.broken).length;
    const pct = Math.round((alive / sim.covers.length) * 100);
    text($('cover').querySelector('b')!, `${pct}%`);
    text($('cover').querySelector('small')!, `파괴 ${sim.covers.length - alive}`);
    ($('cover').querySelector('.bar i') as HTMLElement).style.transform = `scaleX(${alive / sim.covers.length})`;

    $('respawn').classList.toggle('show', !p.alive);
    if (!p.alive) this.deployment(sim);

    this.placeMarkers(sim, cam, W, H);
    this.placeFoes(threat.markers, lens ? H * 0.39 : Infinity, W, H);
    // 지도는 1초에 스무 번이면 넉넉하다. 느린 기기에서도 두 프레임에 한 번만 그린다.
    this.mapT -= dt;
    if ((this.mapOdd = !this.mapOdd) && this.mapT <= 0) {
      this.mapT = 0.05;
      this.minimap(sim, threat.dots, threat.pips ?? []);
    }
  }

  killedBy(by: Soldier, cause: Cause): void {
    const how = cause === 'barrel' ? '드럼통 폭발' : cause === 'grenade' ? '수류탄' : cause === 'pillbox' ? '기관총' : cause === 'fire' ? '소이탄' : cause === 'aa' ? '대공포' : WEAPONS[cause].label;
    $('deathmsg').innerHTML = by.brain ? `<span class="${by.team}">${by.name}</span>의 ${how}에 쓰러졌습니다` : `자신이 일으킨 ${how}에 쓰러졌습니다`;
  }

  /** 배치 화면: 축약 지도, 거점 단추, 원형 타이머 */
  private deployment(sim: Sim): void {
    const options = sim.spawnOptions();
    // 해안의 본부는 전선을 따라 움직인다. 거점 단추와 겹치지 않게 지도 아래쪽에 세운다.
    if (sim.front) this.pin('hq', sim.bases.ally.x, 33);
    for (const o of options) {
      const el = this.spots[o.id];
      el.classList.toggle('on', o.selected);
      el.setAttribute('aria-pressed', String(o.selected));
      el.setAttribute('aria-disabled', String(!o.selectable));
      el.dataset.owner = o.id === 'hq' ? 'ally' : sim.points[SPAWN_IDS.indexOf(o.id) - 1]!.owner;
      text(el.querySelector('small')!, o.reason || SPAWN_NAME[o.id]);
      el.setAttribute('aria-label', `${SPAWN_NAME[o.id]} ${o.reason ? `잠김, ${o.reason}` : '선택 가능'}`);
    }
    const t = Math.max(0, sim.player.respawnT);
    const timer = $('respawn').querySelector('.timer')!;
    text(timer.querySelector('b')!, String(Math.max(1, Math.ceil(t))));
    timer.querySelector('.arc')!.setAttribute('stroke-dasharray', `${((1 - t / PLAYER_RESPAWN) * 100).toFixed(1)} 100`);
    const pick = SPAWN_NAME[options.find((o) => o.selected)?.id ?? 'hq'];
    text($('deploy-ok'), this.confirmed ? `${pick} 투입 대기` : `${pick}에 배치`);
    $('deploy').classList.toggle('confirmed', this.confirmed);

    const c = this.deploy;
    const { width: w, height: h } = c.canvas;
    c.setTransform(1, 0, 0, 1, 0, 0);
    c.drawImage(this.map, 0, 0, w, h);
    c.setTransform(w / HALF_X / 2, 0, 0, h / HALF_Z / 2, w / 2, h / 2);
    for (const q of sim.points) {
      c.globalAlpha = 0.34;
      c.fillStyle = MAP_COLOR[q.owner];
      c.beginPath();
      c.arc(q.x, q.z, q.r, 0, 7);
      c.fill();
    }
    c.globalAlpha = 1;
    c.strokeStyle = 'rgba(10,12,20,.8)';
    c.lineWidth = 0.5;
    for (const s of sim.soldiers) {
      // 적은 사격으로 위치가 드러난 경우에만 보인다
      if (!s.alive || !s.brain || (s.team === 'enemy' && sim.time - s.shotAt > 2.5)) continue;
      c.fillStyle = MAP_COLOR[s.team];
      c.beginPath();
      c.arc(s.x, s.z, 1.35, 0, 7);
      c.stroke();
      c.fill();
    }
    // 쓰러진 자리
    const { x, z } = sim.player;
    c.beginPath();
    for (const k of [-1, 1]) {
      c.moveTo(x - 2, z - 2 * k);
      c.lineTo(x + 2, z + 2 * k);
    }
    c.lineWidth = 2;
    c.stroke();
    c.lineWidth = 1;
    c.strokeStyle = '#fff';
    c.stroke();
  }

  /** 날아오는 적 수류탄: 화면 중앙 둘레의 방향 아이콘 + 남은 신관·거리 */
  private warnGrenade(sim: Sim, W: number, H: number): void {
    const el = $('nadewarn');
    const g = sim.incoming() ?? (this.stress ? { ttl: 1.9, dist: 6, angleDeg: 40 } : null);
    el.classList.toggle('show', !!g);
    if (!g) return;
    const a = (g.angleDeg * Math.PI) / 180;
    const r = Math.min(W, H) * 0.3;
    // 눕힌 휴대폰에서는 CSS가 이 자리를 버리고 오른쪽 위 띠에 붙인다
    el.style.setProperty('--nx', `${(Math.sin(a) * r).toFixed(1)}px`);
    el.style.setProperty('--ny', `${(-Math.cos(a) * r).toFixed(1)}px`);
    el.style.setProperty('--a', `${g.angleDeg.toFixed(1)}deg`);
    el.classList.toggle('hot', g.ttl < 0.9);
    text(el.querySelector('b')!, `${g.ttl.toFixed(1)}초`);
    text(el.querySelector('small')!, `${Math.round(g.dist)}m`);
  }

  /** 나를 겨눈 토치카: 방향 화살표와 거리. 수류탄 고리가 닿지 않는 자리에 둔다. */
  private warnPillbox(sim: Sim): void {
    const el = $('pillwarn');
    const p = sim.player;
    const gap = (b: Pillbox): number => Math.hypot(b.def.x - p.x, b.def.z - p.z);
    const b = sim.pillboxes.filter((q) => q.inSight).sort((a, c) => gap(a) - gap(c))[0];
    el.classList.toggle('show', !!b && p.alive);
    if (!b) return;
    el.classList.toggle('hot', b.firing);
    el.style.setProperty('--a', `${bearing(p.yaw, b.def.x - p.x, b.def.z - p.z).toFixed(0)}deg`);
    text(el.querySelector('small')!, `${Math.round(gap(b))}m`);
  }

  /** 전선 진행: 지금 단계의 이름과 세 단계의 상태 */
  private frontline(f: Pick<Frontline, 'stage' | 'stages'>): void {
    const el = $('frontline');
    const stages = f.stages();
    text(el.querySelector('p')!, `전선 ${f.stage}/3 · ${stages[f.stage - 1]!.label}`);
    stages.forEach((s, i) => {
      const li = el.querySelectorAll('li')[i]!;
      li.dataset.status = s.status;
      text(li.querySelector('small')!, STATUS_NAME[s.status]);
      li.querySelector('i')!.style.transform = `scaleX(${s.progress.toFixed(3)})`;
    });
  }

  private shouts(sim: Sim, cam: THREE.PerspectiveCamera, W: number, H: number): void {
    for (let i = this.callouts.length - 1; i >= 0; i--) {
      const { el, who, until } = this.callouts[i]!;
      v.set(who.x, who.y + 2.35, who.z).applyMatrix4(cam.matrixWorldInverse);
      const seen = v.z < -1 && v.z > -55;
      v.applyMatrix4(cam.projectionMatrix);
      el.style.opacity = seen ? '1' : '0';
      if (seen) el.style.transform = `translate(${((v.x * 0.5 + 0.5) * W).toFixed(1)}px, ${((-v.y * 0.5 + 0.5) * H).toFixed(1)}px) translate(-50%, -100%)`;
      if (sim.time < until && who.alive) continue;
      el.remove();
      this.callouts.splice(i, 1);
    }
  }

  private point(q: Point, el: HTMLElement): void {
    el.dataset.owner = q.owner;
    el.classList.toggle('active', q.capturing !== null || q.contested);
    el.classList.toggle('contested', q.contested);
    el.style.setProperty('--c', TEAM_CSS[q.value > 0 ? 'ally' : q.value < 0 ? 'enemy' : 'neutral']);
    el.querySelector('.arc')!.setAttribute('stroke-dasharray', `${(Math.abs(q.value) * 100).toFixed(1)} 100`);
  }

  private placeMarkers(sim: Sim, cam: THREE.PerspectiveCamera, W: number, H: number): void {
    const show = sim.player.alive && sim.player.ads < 0.5;
    if (this.panel.key !== `${W}x${H}`) {
      const r = $('cover').getBoundingClientRect();
      this.panel = { x: r.right + 26, y: r.bottom + 34, key: `${W}x${H}` };
    }
    // 눕힌 휴대폰은 양옆이 단추라, 표시를 가운데 창 안에만 세운다
    const low = H <= 480 && document.body.classList.contains('touch');
    const [L, R] = low ? [246, W - 236] : [34, W - 34];
    const [T, B] = low ? [154, H - 96] : [sim.front || sim.act ? 176 : 118, H - 210];
    const praised = low && $('streak').classList.contains('show');
    const edge: number[] = [];
    const seen: { x: number; y: number }[] = [];
    // 전선의 거점은 한 줄로 늘어서 있어, 열린 곳부터 놓고 그 위에 겹치는 표시는 감춘다
    sim.points.forEach((q, i) => (this.markers[i]!.style.display = shown(q) ? '' : 'none'));
    for (const q of sim.points.filter(shown).sort((a, b) => Number(sim.live.includes(b)) - Number(sim.live.includes(a)))) {
      const el = this.markers[sim.points.indexOf(q)]!;
      const d = Math.hypot(q.x - sim.player.x, q.z - sim.player.z);
      const live = sim.live.includes(q);
      el.style.opacity = !show || d < q.r ? '0' : live ? '0.9' : '0.4';
      v.set(q.x, q.y + 10.4, q.z).applyMatrix4(cam.matrixWorldInverse);
      const behind = v.z > -0.1;
      v.applyMatrix4(cam.projectionMatrix);
      let x = (v.x * 0.5 + 0.5) * W;
      let y = (-v.y * 0.5 + 0.5) * H;
      if (behind) {
        x = v.x > 0 ? 0 : W;
        y = H * 0.5;
      }
      x = clamp(x, L, R);
      // 왼쪽 위 미니맵·엄폐물 표시와 겹치지 않게 아래로 민다
      y = clamp(y, !low && x < this.panel.x ? this.panel.y : T, B);
      // 조준선 바로 위에서는 고깔 모양으로 밀어 올려 표적을 가리지 않는다
      if (low) y = Math.min(y, H / 2 - 45 + Math.max(0, Math.abs(x - W / 2) - 36) * 1.5);
      // 같은 화면 가장자리에 몰린 거점 표시는 세로로 벌린다
      if (x <= L || x >= R) {
        while (edge.some((e) => Math.sign(e) === Math.sign(x - W / 2) && Math.abs(Math.abs(e) - y) < 54)) y += 54;
        edge.push(x < W / 2 ? -y : y);
      }
      if (praised && x > W / 2 + 60 && y < H / 2) el.style.opacity = '0';
      if (!live && seen.some((o) => Math.abs(o.x - x) < 44 && Math.abs(o.y - y) < 54)) el.style.opacity = '0';
      if (el.style.opacity !== '0') seen.push({ x, y });
      el.style.transform = `translate(${x.toFixed(1)}px, ${y.toFixed(1)}px) translate(-50%, -50%)`;
      el.style.setProperty('--c', TEAM_CSS[q.owner]);
      text(el.lastElementChild as HTMLElement, `${Math.round(d)}m`);
    }
  }

  /** within: 조준경을 볼 때 렌즈의 반경. 그 밖은 검은 테두리라 세우지 않는다. */
  private placeFoes(markers: readonly Marker[], within: number, W: number, H: number): void {
    this.foes.forEach((el, i) => {
      const m = markers[i];
      el.hidden = !m?.visible || Math.hypot(m.screenX - W / 2, m.screenY - H / 2) > within;
      if (!m || el.hidden) return;
      el.dataset.state = m.state;
      el.style.setProperty('--s', `${markerSize(m.dist).toFixed(1)}px`);
      el.style.opacity = markerAlpha(m.dist).toFixed(2);
      el.style.transform = `translate(${m.screenX.toFixed(1)}px, ${m.screenY.toFixed(1)}px) translate(-50%, -100%)`;
    });
  }

  /** 지도에 그을 길. 미션이 켜고 끈다. */
  route: readonly { x: number; z: number }[] | null = null;
  /** 미니맵에 마름모로 찍을 목표 시설 */
  pins: readonly { x: number; z: number; optional: boolean }[] = [];
  /** 앞으로 걸을 길과 그 끝. 끝이 지도 밖이면 가장자리에 붙는다. */
  private way(c: CanvasRenderingContext2D, p: { x: number; z: number }, toMap: (x: number, z: number) => [number, number], S: number): void {
    const { route } = this;
    if (!route?.length) return;
    const at = [toMap(p.x, p.z), ...route.map((q) => toMap(q.x, q.z))];
    c.lineCap = c.lineJoin = 'round';
    for (const [w, col, dash] of [[9, 'rgba(8,20,14,.8)', []], [5, '#5dffa0', [11, 8]]] as const) {
      c.lineWidth = w;
      c.strokeStyle = col;
      c.setLineDash([...dash]);
      c.lineDashOffset = still.matches ? 0 : -((performance.now() / 40) % 19);
      c.beginPath();
      for (const [x, y] of at) c.lineTo(x, y);
      c.stroke();
    }
    c.setLineDash([]);
    const [x, y] = at.at(-1)!.map((v) => clamp(v, 15, S - 15)) as [number, number];
    c.fillStyle = '#5dffa0';
    c.strokeStyle = '#06170e';
    c.lineWidth = 4;
    c.beginPath();
    c.moveTo(x, y - 13);
    c.lineTo(x + 11, y);
    c.lineTo(x, y + 13);
    c.lineTo(x - 11, y);
    c.closePath();
    c.stroke();
    c.fill();
  }
  private minimap(sim: Sim, dots: readonly Dot[], pips: readonly Pip[]): void {
    const c = this.mini;
    const S = c.canvas.width;
    const p = sim.player;
    const k = S / 92;
    c.setTransform(1, 0, 0, 1, 0, 0);
    c.clearRect(0, 0, S, S);
    c.translate(S / 2, S * 0.58);
    c.rotate(p.yaw);
    c.scale(k, k);
    c.translate(-p.x, -p.z);
    c.globalAlpha = 0.92;
    c.drawImage(this.map, -HALF_X, -HALF_Z, HALF_X * 2, HALF_Z * 2);
    for (const q of sim.points.filter(shown)) {
      c.globalAlpha = 0.28;
      c.fillStyle = MAP_COLOR[q.owner];
      c.beginPath();
      c.arc(q.x, q.z, q.r, 0, 7);
      c.fill();
    }
    const toMap = (x: number, z: number): [number, number] => {
      const dx = (x - p.x) * k;
      const dz = (z - p.z) * k;
      const cos = Math.cos(p.yaw);
      const sin = Math.sin(p.yaw);
      return [S / 2 + dx * cos - dz * sin, S * 0.58 + dx * sin + dz * cos];
    };
    c.setTransform(1, 0, 0, 1, 0, 0);
    this.way(c, p, toMap, S);
    for (const q of this.pins) {
      const [x, y] = toMap(q.x, q.z);
      c.save();
      c.translate(clamp(x, 14, S - 14), clamp(y, 14, S - 14));
      c.rotate(Math.PI / 4);
      c.fillStyle = q.optional ? 'rgba(255,194,74,.35)' : '#ffc24a';
      c.strokeStyle = q.optional ? '#ffc24a' : '#1a1204';
      c.lineWidth = 3;
      c.beginPath();
      c.rect(-7, -7, 14, 14);
      c.fill();
      c.stroke();
      c.restore();
    }
    for (const s of sim.soldiers) {
      if (!s.alive || !s.brain || s.team === 'enemy') continue;
      const [x, y] = toMap(s.x, s.z);
      c.fillStyle = '#58b6ff';
      c.strokeStyle = 'rgba(10,12,20,.85)';
      c.lineWidth = 2;
      c.save();
      c.translate(x, y);
      c.rotate(p.yaw - s.yaw);
      c.beginPath();
      c.moveTo(0, -9);
      c.lineTo(6.5, 7);
      c.lineTo(-6.5, 7);
      c.closePath();
      c.stroke();
      c.fill();
      c.restore();
    }
    this.pips(c, pips, toMap, S, k);
    // 드러난 적만 붉은 점으로 찍는다. 쏘는 적에게는 퍼지는 고리를 두른다.
    const px = S / 184;
    for (const d of dots) {
      const [x, y] = toMap(d.x, d.z);
      if (d.state === 'firing') {
        const t = still.matches ? 0.5 : pulseAt(sim.time);
        c.globalAlpha = 1 - t;
        c.strokeStyle = '#ff5a48';
        c.lineWidth = 2 * px;
        c.beginPath();
        c.arc(x, y, (d.r + 1.5 + t * 5) * px, 0, 7);
        c.stroke();
      }
      c.globalAlpha = d.alpha;
      c.fillStyle = '#ff2a1c';
      c.strokeStyle = '#1a0504';
      c.lineWidth = 2.5 * px;
      c.beginPath();
      c.arc(x, y, d.r * px, 0, 7);
      c.stroke();
      c.fill();
    }
    c.globalAlpha = 1;
    this.static(c, sim, toMap, S);
    this.pings(c, sim, toMap, S);
    c.textAlign = 'center';
    c.textBaseline = 'middle';
    c.font = '800 21px "Arial", sans-serif';
    for (const q of sim.points.filter(shown)) {
      c.globalAlpha = sim.live.includes(q) || q.owner === 'ally' ? 1 : 0.55;
      let [x, y] = toMap(q.x, q.z);
      x = clamp(x, 18, S - 18);
      y = clamp(y, 18, S - 18);
      c.fillStyle = MAP_CHIP[q.owner];
      c.beginPath();
      c.arc(x, y, 14, 0, 7);
      c.fill();
      c.lineWidth = 2;
      c.strokeStyle = '#fff';
      c.stroke();
      c.fillStyle = '#fff';
      c.fillText(q.id, x, y + 1);
    }
    c.globalAlpha = 1;
    // 플레이어와 시야각
    const g = c.createRadialGradient(S / 2, S * 0.58, 4, S / 2, S * 0.58, 96);
    g.addColorStop(0, 'rgba(255,240,200,.42)');
    g.addColorStop(1, 'rgba(255,240,200,0)');
    c.fillStyle = g;
    c.beginPath();
    c.moveTo(S / 2, S * 0.58);
    c.arc(S / 2, S * 0.58, 96, -Math.PI / 2 - 0.62, -Math.PI / 2 + 0.62);
    c.fill();
    c.fillStyle = '#ffd27c';
    c.strokeStyle = '#1b1206';
    c.lineWidth = 2.5;
    c.beginPath();
    c.moveTo(S / 2, S * 0.58 - 13);
    c.lineTo(S / 2 + 9, S * 0.58 + 9);
    c.lineTo(S / 2, S * 0.58 + 4);
    c.lineTo(S / 2 - 9, S * 0.58 + 9);
    c.closePath();
    c.stroke();
    c.fill();
  }

  /** 전차는 네모, 침투 보병은 빈 동그라미, 드론은 가위표, 포탄은 닿는 범위의 고리. 지도 밖의 적은 가장자리에 걸린다. */
  private pips(c: CanvasRenderingContext2D, pips: readonly Pip[], toMap: (x: number, z: number) => [number, number], S: number, k: number): void {
    for (const p of pips) {
      const ring = p.kind === 'shell' || p.kind === 'strike';
      const at = toMap(p.x, p.z);
      const [x, y] = ring || p.kind === 'friend' ? at : (at.map((q) => clamp(q, 13, S - 13)) as [number, number]);
      c.lineWidth = 3;
      c.strokeStyle = p.kind === 'shell' ? '#ff7a3c' : p.kind === 'strike' ? '#ffd27c' : '#1a0504';
      c.fillStyle = p.kind === 'friend' ? '#58b6ff' : p.kind === 'drone' ? '#ffd23c' : '#ff4a30';
      c.beginPath();
      if (ring) {
        c.arc(x, y, (p.kind === 'shell' ? 4 : 6.5) * k, 0, 7);
        c.stroke();
      } else if (p.kind === 'tank' || p.kind === 'friend') {
        c.rect(x - 9, y - 9, 18, 18);
        c.fill();
        c.stroke();
      } else if (p.kind === 'raider') {
        c.arc(x, y, 6.5, 0, 7);
        c.strokeStyle = '#1a0504';
        c.lineWidth = 7;
        c.stroke();
        c.strokeStyle = '#ff4a30';
        c.lineWidth = 4;
        c.stroke();
      } else {
        for (const [w, col] of [[8, '#1a1204'], [4, '#ffd23c']] as const) {
          c.lineWidth = w;
          c.strokeStyle = col;
          c.beginPath();
          c.moveTo(x - 7, y - 7);
          c.lineTo(x + 7, y + 7);
          c.moveTo(x + 7, y - 7);
          c.lineTo(x - 7, y + 7);
          c.stroke();
        }
      }
    }
  }

  /** 전파 방해: 남은 중계기만큼 지도에 잡음이 끼고, 중계기 자리만 또렷하다 */
  private static(c: CanvasRenderingContext2D, sim: Sim, toMap: (x: number, z: number) => [number, number], S: number): void {
    if (!sim.jam) return;
    const n = still.matches ? 0 : Math.floor(sim.time * 9);
    c.globalAlpha = 0.25 + 0.5 * sim.jam;
    c.imageSmoothingEnabled = false;
    c.drawImage(noise, (n * 17) % 46, (n * 29) % 46, 50, 50, 0, 0, S, S);
    c.imageSmoothingEnabled = true;
    c.globalAlpha = 1;
    for (const { alive, def } of sim.jammers) {
      if (!alive) continue;
      const [x, y] = toMap(def.x, def.z).map((q) => clamp(q, 17, S - 17)) as [number, number];
      c.fillStyle = '#1b0f0d';
      c.strokeStyle = '#ff5b45';
      c.lineWidth = 3;
      c.beginPath();
      c.rect(x - 13, y - 13, 26, 26);
      c.fill();
      c.stroke();
      c.beginPath();
      c.moveTo(x - 6, y + 9);
      c.lineTo(x, y - 3);
      c.lineTo(x + 6, y + 9);
      c.moveTo(x - 7, y - 5);
      c.quadraticCurveTo(x, y - 12, x + 7, y - 5);
      c.stroke();
    }
  }

  /** 미니맵 위의 전술 표시: 총성으로 들킨 자리, 분대 명령 지점, 드론이 찾은 적 */
  private pings(c: CanvasRenderingContext2D, sim: Sim, toMap: (x: number, z: number) => [number, number], S: number): void {
    // 지도 밖이면 가장자리에 붙여 방향이라도 알려 준다
    const pin = (x: number, z: number): [number, number] => {
      const [u, w] = toMap(x, z);
      return [clamp(u, 12, S - 12), clamp(w, 12, S - 12)];
    };
    const wave = (x: number, y: number, r: number, k: number, color: string): void => {
      c.globalAlpha = 1 - k;
      c.strokeStyle = color;
      c.lineWidth = 3;
      c.beginPath();
      c.arc(x, y, 5 + r * k, 0, 7);
      c.stroke();
    };
    const { order, noise, time } = sim;
    if (sim.exposed) {
      const [x, y] = pin(noise!.x, noise!.z);
      for (const o of [0, 0.5]) wave(x, y, 46, (time * 1.4 + o) % 1, '#ffb23c');
    }
    if (order) {
      const at = sim.points.find((q) => q.id === order.point) ?? sim.player;
      const [x, y] = toMap(at.x, at.z).map((n) => clamp(n, 18, S - 18)) as [number, number];
      wave(x, y, 30, (time * 0.8) % 1, '#7cc8ff');
      c.globalAlpha = 1;
      c.fillStyle = '#7cc8ff';
      c.strokeStyle = 'rgba(10,12,20,.9)';
      c.lineWidth = 2;
      c.beginPath();
      c.moveTo(x + 9, y - 10);
      c.lineTo(x + 9, y - 33);
      c.lineTo(x + 25, y - 27);
      c.lineTo(x + 11, y - 21);
      c.lineTo(x + 11, y - 10);
      c.closePath();
      c.stroke();
      c.fill();
    }
    for (const e of sim.drone.scans(sim.soldiers)) {
      const [x, y] = pin(e.x, e.z);
      wave(x, y, 22, (time * 1.5 + e.id * 0.17) % 1, '#ff5b45');
      c.globalAlpha = 1;
      c.fillStyle = '#ff2f1c';
      c.strokeStyle = '#fff';
      c.lineWidth = 2;
      c.beginPath();
      c.arc(x, y, 6, 0, 7);
      c.fill();
      c.stroke();
    }
    c.globalAlpha = 1;
  }
}

/** 조준경 눈금. viewBox 100 = ADS 시야각의 절반이라 눈금이 실제 거리와 맞는다. */
function drawScope(fov: number): void {
  const half = Math.tan((fov * Math.PI) / 360);
  let lines = 'M-74 0H-5M5 0H74M0 -74V-5M0 5V74';
  const thick = 'M-78 0H-34M34 0H78M0 -78V-52M0 60V78';
  let marks = '';
  for (let i = 1; i <= 6; i++) for (const s of [-1, 1]) lines += `M${s * i * 5} ${i % 2 ? -1.3 : -2.2}V${i % 2 ? 1.3 : 2.2}`;
  // 거리 눈금: 머리를 중앙에 맞췄을 때 발끝이 닿는 선이 그 병사까지의 거리
  for (const d of fov > 30 ? [15, 25, 40] : [25, 40, 60, 90]) {
    const y = ((1.75 / d / half) * 100).toFixed(1);
    lines += `M-5 ${y}H5`;
    marks += `<text x="7.500" y="${y}">${d}</text>`;
  }
  $('scope').querySelector('svg')!.outerHTML = `<svg viewBox="-100 -100 200 200"><path class="halo" d="${lines}"/><path class="halo wide" d="${thick}"/><path class="line" d="${lines}"/><path class="line wide" d="${thick}"/><circle class="dot" r=".9"/>${marks}</svg>`;
}

function drawMap(l: Layout): HTMLCanvasElement {
  const el = document.createElement('canvas');
  el.width = HALF_X * 2 * MAP_PX;
  el.height = HALF_Z * 2 * MAP_PX;
  const c = el.getContext('2d')!;
  c.setTransform(MAP_PX, 0, 0, MAP_PX, el.width / 2, el.height / 2);
  c.fillStyle = '#5b5743';
  c.fillRect(-HALF_X, -HALF_Z, HALF_X * 2, HALF_Z * 2);
  if (l.coast) {
    for (const [x0, x1, col] of [[-HALF_X, SHORE, '#2f6079'], [SHORE, SHORE + 7, '#8b7350'], [SHORE + 7, -4, '#b39a6a'], [CLIFF.x, HALF_X, '#77785a']] as const) {
      c.fillStyle = col;
      c.fillRect(x0, -HALF_Z, x1 - x0, HALF_Z * 2);
    }
    drawSolids(c, l);
    c.strokeStyle = '#3d2f26';
    c.lineWidth = 0.7;
    c.setLineDash([1, 0.8]);
    for (const w of l.coast.wires) c.strokeRect((w.x0 + w.x1) / 2, w.z0, 0.01, w.z1 - w.z0);
    c.setLineDash([]);
    c.fillStyle = '#c23a28';
    for (const b of l.coast.pillboxes) c.fillRect(b.x - 0.4, b.z - 1.6, 1.4, 3.2);
    return el;
  }
  if (l.mode === 'field') {
    const put = (r: Rect, col: string): void => {
      c.fillStyle = col;
      c.fillRect(r.x0, r.z0, r.x1 - r.x0, r.z1 - r.z0);
    };
    for (const p of PLOTS) put(p, ['#94824a', '#6d5842', '#5f6e40'][p.kind]!);
    put(RIVER, '#3f6f86');
    for (const r of LANES) put(r, '#9c8a68');
    drawSolids(c, l);
    return el;
  }
  if (l.mode === 'crossroads') {
    for (const p of CROSS_PLOTS) {
      c.fillStyle = ['#94824a', '#6d5842', '#5f6e40'][p.kind]!;
      c.fillRect(p.x0, p.z0, p.x1 - p.x0, p.z1 - p.z0);
    }
    c.strokeStyle = '#a8946c';
    c.lineWidth = 8;
    for (const r of Object.values(ROUTES)) {
      c.beginPath();
      for (const [x, z] of r) c.lineTo(x, z);
      c.stroke();
    }
    drawSolids(c, l);
    return el;
  }
  if (l.land) {
    // 산악: 높을수록 밝고, 암벽은 어둡고, 5m마다 등고선을 긋는다
    const { land } = l;
    for (let x = -HALF_X; x < HALF_X; x++) for (let z = -HALF_Z; z < HALF_Z; z++) {
      const h = land.height(x + 0.5, z + 0.5);
      const k = land.steep(x + 0.5, z + 0.5) ? 0.62 : Math.floor(h / 5) !== Math.floor(land.height(x + 1.5, z + 0.5) / 5) ? 0.8 : 1;
      c.fillStyle = `hsl(${86 - h * 0.7} ${26 - h * 0.25}% ${(24 + h * 0.75) * k}%)`;
      c.fillRect(x, z, 1.1, 1.1);
    }
    drawSolids(c, { ...l, solids: l.solids.map((s) => {
      const h = land.height((s.x0 + s.x1) / 2, (s.z0 + s.z1) / 2);
      return { ...s, y0: s.y0 - h, y1: s.y1 - h };
    }) });
    return el;
  }
  if (l.mode === 'trench' || l.mode === 'camp' || l.mode === 'launch') {
    // 특수작전의 세 전장: 흙길과 구조물만, 참호는 파인 자리를 어둡게
    c.fillStyle = '#5f6e40';
    c.fillRect(-HALF_X, -HALF_Z, HALF_X * 2, HALF_Z * 2);
    c.fillStyle = '#9c8a68';
    for (const r of l.mode === 'camp' ? CAMP_LANES : l.mode === 'trench' ? TANK_ROAD : []) c.fillRect(r.x0, r.z0, r.x1 - r.x0, r.z1 - r.z0);
    c.strokeStyle = '#a8946c';
    c.lineWidth = 6;
    for (const r of l.mode === 'launch' ? LAUNCH_TRACKS : []) {
      c.beginPath();
      for (const [x, z] of r) c.lineTo(x, z);
      c.stroke();
    }
    c.fillStyle = '#33271c';
    for (const r of l.mode === 'trench' ? CUTS : []) c.fillRect(r.x0, r.z0, r.x1 - r.x0, r.z1 - r.z0);
    // 덮개는 초록, 사격 발판은 밝은 줄. 천장의 상자를 그대로 그리면 바위처럼 보인다.
    c.fillStyle = '#7fd08a';
    for (const r of l.mode === 'trench' ? DUGOUTS : []) c.fillRect(r.x0, r.z0, r.x1 - r.x0, r.z1 - r.z0);
    c.fillStyle = '#d9b98a';
    for (const r of l.mode === 'trench' ? STEPS : []) c.fillRect(r.x0, r.z0, r.x1 - r.x0, r.z1 - r.z0);
    drawSolids(c, l.mode === 'trench' ? { ...l, solids: l.solids.filter((q) => q.y0 > DEPTH - 0.1 && q.y0 < 2 && q.mat !== 'dirt') } : l);
    return el;
  }
  if (l.mode === 'bunker' || l.mode === 'depot') {
    // 바위 속에 방과 복도만 밝게 판다. 천장은 그리지 않는다.
    c.fillStyle = '#2e2b2a';
    c.fillRect(-HALF_X, -HALF_Z, HALF_X * 2, HALF_Z * 2);
    c.fillStyle = '#6d6a62';
    const yard = l.mode === 'bunker' ? { x0: -62, z0: -7.5, x1: -46.5, z1: 7.5 } : { x0: -56, z0: -8, x1: -40.5, z1: 8 };
    for (const r of [yard, ...(l.mode === 'bunker' ? SECTORS : DEPOT_PLAN.sectors).flatMap((q) => q.rooms)]) c.fillRect(r.x0, r.z0, r.x1 - r.x0, r.z1 - r.z0);
    drawSolids(c, { ...l, solids: l.solids.filter((q) => q.y0 < 1 && q.y1 < 4) });
    return el;
  }
  c.fillStyle = '#3f6f86';
  c.fillRect(STREAM.x0, STREAM.z0, STREAM.x1 - STREAM.x0, HALF_Z - STREAM.z0);
  c.fillStyle = '#8a8272';
  for (const r of [...ROADS, YARD]) c.fillRect(r.x0, r.z0, r.x1 - r.x0, r.z1 - r.z0);
  c.beginPath();
  c.arc(0, 0, PLAZA_R, 0, 7);
  c.fill();
  drawSolids(c, l);
  return el;
}

function drawSolids(c: CanvasRenderingContext2D, l: Layout): void {
  c.strokeStyle = 'rgba(20,20,26,.55)';
  c.lineWidth = 0.3;
  for (const s of l.solids) {
    if (s.y1 < 0.6 || s.y1 > 30) continue;
    // 절벽 고원은 바탕색으로 이미 칠했다
    if (l.coast && s.x1 - s.x0 > 30 && s.z1 - s.z0 > 100) continue;
    const w = s.x1 - s.x0;
    const d = s.z1 - s.z0;
    c.fillStyle = s.ramp || s.y0 > 2.5 ? '#aaa18e' : s.y1 > 2.2 ? '#e4d9c1' : '#beb39c';
    if (s.y0 > 2.5 && w * d < 60) continue;
    c.fillRect(s.x0, s.z0, w, d);
    if (w * d > 8) c.strokeRect(s.x0, s.z0, w, d);
  }
}
