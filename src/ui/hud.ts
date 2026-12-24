import * as THREE from 'three';
import { inZone, type Point } from '../core/conquest';
import { HALF_X, HALF_Z, PLAZA_R, POINT_DEFS, ROADS, STREAM, YARD, type Layout } from '../core/layout';
import { clamp, wrapAngle, yawTo } from '../core/math';
import { MAX_GRENADES, type Sim, type Soldier } from '../core/sim';
import { spreadOf, type WeaponId } from '../core/weapons';

const $ = <T extends HTMLElement>(id: string): T => document.getElementById(id) as T;
const TEAM_CSS = { ally: 'var(--ally)', enemy: 'var(--enemy)', neutral: 'var(--neutral)' } as const;
const MAP_PX = 4;
const v = new THREE.Vector3();

/** 킬피드용 총기 실루엣 (직접 그린 패스) */
const ICON: Record<WeaponId | 'grenade', string> = {
  rifle: 'M0 6h8l2-3h13v2h13v2H25l-1 2h-4l-2 5h-3l1-5h-3l-1 3h-3l1-4H7l-5 3H0Z',
  dmr: 'M0 6h9l2-2h3V1h11v2h-2v1h2v1h13v1.500H24L23 9h-5l-1 3h-3l1-3h-3l-1 3H8l1-4-6 3H0Z',
  shotgun: 'M0 7l9-3h27v2H24v2h9v1.500H13L4 13H0Z',
  grenade: 'M15 2h6v2h3l1 4h-2l-1-2h-2v1a4.500 4.500 0 1 1-4 0V6h-1Z',
};
const svg = (id: WeaponId | 'grenade'): string => `<svg viewBox="0 0 38 15"><path d="${ICON[id]}"/></svg>`;

/** 값이 바뀔 때만 DOM을 건드린다. */
function text(el: HTMLElement, s: string): void {
  if (el.textContent !== s) el.textContent = s;
}
function restart(el: HTMLElement, cls: string): void {
  el.className = '';
  void el.offsetWidth;
  el.className = cls;
}

export class Hud {
  private readonly mini = $<HTMLCanvasElement>('minimap').getContext('2d')!;
  private readonly map: HTMLCanvasElement;
  private readonly points = [...document.querySelectorAll<HTMLElement>('.point')];
  private readonly markers: HTMLElement[];
  private readonly cross = $('crosshair');
  private hurtA = 0;
  private hurtFrom: { x: number; z: number } | null = null;
  private flash = 0;
  private slotKey = '';

  constructor(layout: Layout) {
    this.map = drawMap(layout);
    this.markers = POINT_DEFS.map((p) => {
      const m = document.createElement('div');
      m.className = 'marker';
      m.innerHTML = `<b><span>${p.id}</span></b><small></small>`;
      $('markers').append(m);
      return m;
    });
  }

  reset(): void {
    $('killfeed').replaceChildren();
    $('score').replaceChildren();
    $('banner').className = '';
    this.hurtA = this.flash = 0;
  }

  kill(by: Soldier, victim: Soldier, head: boolean, cause: WeaponId | 'grenade'): void {
    const li = document.createElement('li');
    if (!by.brain || !victim.brain) li.className = 'me';
    const name = (s: Soldier): string => `<span class="${s.team}">${s.name}</span>`;
    li.innerHTML = `${by === victim ? '' : name(by)}<em>${svg(cause)}${head ? '<span class="hs">헤드샷</span>' : ''}</em>${name(victim)}`;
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

  hurt(from: { x: number; z: number }, damage: number): void {
    this.flash = Math.min(1, this.flash + 0.3 + damage / 90);
    this.hurtA = 1;
    this.hurtFrom = { x: from.x, z: from.z };
  }

  update(sim: Sim, dt: number, cam: THREE.PerspectiveCamera, foe: boolean): void {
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
    const busy = !!zone && (zone.capturing !== null || zone.contested || zone.owner !== 'ally');
    cap.classList.toggle('show', busy);
    if (zone && busy) {
      const pct = Math.round(Math.abs(zone.value) * 100);
      const msg = zone.contested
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
    text($('ammo'), `${g.slot.mag}/${g.slot.reserve}`);
    $('ammo').classList.toggle('low', g.slot.mag <= g.def.mag * 0.2);
    text($('wname'), g.reloadT > 0 ? '재장전 중' : `${g.def.name} ${g.def.label}`);
    const key = `${g.cur}|${sim.grenadeCount}`;
    if (key !== this.slotKey) {
      this.slotKey = key;
      $('slots').innerHTML = g.slots.map((s, i) => `<span class="${i === g.cur ? 'on' : ''}">${i + 1} ${s.def.name}</span>`).join('');
      $('nades').innerHTML = Array.from({ length: MAX_GRENADES }, (_, i) => `<i class="${i < sim.grenadeCount ? 'on' : ''}"></i>`).join('');
    }

    // 크로스헤어: 실제 탄퍼짐 각도를 화면 픽셀로 환산
    const spread = spreadOf(g.def, { ads: p.ads, speed: Math.hypot(p.vx, p.vz), airborne: !p.grounded, bloom: g.bloom });
    const gap = (Math.tan((spread * Math.PI) / 180) / Math.tan((cam.fov * Math.PI) / 360)) * (H / 2);
    this.cross.style.setProperty('--g', `${clamp(gap, 3, 130).toFixed(1)}px`);
    this.cross.style.opacity = String(p.alive ? clamp(1 - p.ads * 1.6, 0, 1) : 0);
    this.cross.classList.toggle('foe', foe);
    $('scope').classList.toggle('show', p.alive && g.def.id === 'dmr' && p.ads > 0.86);

    // 피격 방향과 비네트
    this.flash = Math.max(0, this.flash - dt * 1.5);
    this.hurtA = Math.max(0, this.hurtA - dt * 0.75);
    const dir = $('hurtdir');
    dir.style.opacity = String(Math.min(1, this.hurtA * 2));
    if (this.hurtFrom && this.hurtA > 0) {
      dir.style.transform = `rotate(${-wrapAngle(yawTo(this.hurtFrom.x - p.x, this.hurtFrom.z - p.z) - p.yaw)}rad)`;
    }
    const low = p.alive ? clamp((45 - p.hp) / 45, 0, 1) * (0.62 + Math.sin(sim.time * 6) * 0.13) : 0.4;
    $('vignette').style.opacity = Math.max(this.flash, low).toFixed(2);

    // 부활 대기
    $('respawn').classList.toggle('show', !p.alive);
    if (!p.alive) text($('respawn').querySelector('b')!, String(Math.max(1, Math.ceil(p.respawnT))));

    this.placeMarkers(sim, cam, W, H);
    this.minimap(sim);
  }

  killedBy(by: Soldier): void {
    $('respawn').querySelector('p')!.innerHTML =
      by.brain ? `<span class="enemy">${by.name}</span>의 ${by.loadout.def.label}에 쓰러졌습니다` : '자신의 수류탄에 쓰러졌습니다';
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
    sim.points.forEach((q, i) => {
      const el = this.markers[i]!;
      const d = Math.hypot(q.x - sim.player.x, q.z - sim.player.z);
      el.style.opacity = !show || d < q.r ? '0' : '0.9';
      v.set(q.x, q.y + 10.4, q.z).applyMatrix4(cam.matrixWorldInverse);
      const behind = v.z > -0.1;
      v.applyMatrix4(cam.projectionMatrix);
      let x = (v.x * 0.5 + 0.5) * W;
      let y = (-v.y * 0.5 + 0.5) * H;
      if (behind) {
        x = v.x > 0 ? 0 : W;
        y = H * 0.5;
      }
      x = clamp(x, 34, W - 34);
      y = clamp(y, 118, H - 210);
      el.style.transform = `translate(${x.toFixed(1)}px, ${y.toFixed(1)}px) translate(-50%, -50%)`;
      el.style.setProperty('--c', TEAM_CSS[q.owner]);
      text(el.lastElementChild as HTMLElement, `${Math.round(d)}m`);
    });
  }

  private minimap(sim: Sim): void {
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
    for (const q of sim.points) {
      c.globalAlpha = 0.28;
      c.fillStyle = { ally: '#4fb0ff', enemy: '#ff5b45', neutral: '#e8e8e8' }[q.owner];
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
    for (const s of sim.soldiers) {
      if (!s.alive || !s.brain) continue;
      const [x, y] = toMap(s.x, s.z);
      const foe = s.team === 'enemy';
      // 적은 사격 중일 때 선명하게 드러난다
      c.globalAlpha = foe ? (sim.time - s.shotAt < 2.5 ? 1 : 0.42) : 1;
      c.fillStyle = foe ? '#ff4a35' : '#58b6ff';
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
    c.globalAlpha = 1;
    c.textAlign = 'center';
    c.textBaseline = 'middle';
    c.font = '800 21px "Arial", sans-serif';
    for (const q of sim.points) {
      let [x, y] = toMap(q.x, q.z);
      x = clamp(x, 18, S - 18);
      y = clamp(y, 18, S - 18);
      c.fillStyle = { ally: '#1f74c4', enemy: '#c23a28', neutral: '#5e616b' }[q.owner];
      c.beginPath();
      c.arc(x, y, 14, 0, 7);
      c.fill();
      c.lineWidth = 2;
      c.strokeStyle = '#fff';
      c.stroke();
      c.fillStyle = '#fff';
      c.fillText(q.id, x, y + 1);
    }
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
}

function drawMap(l: Layout): HTMLCanvasElement {
  const el = document.createElement('canvas');
  el.width = HALF_X * 2 * MAP_PX;
  el.height = HALF_Z * 2 * MAP_PX;
  const c = el.getContext('2d')!;
  c.setTransform(MAP_PX, 0, 0, MAP_PX, el.width / 2, el.height / 2);
  c.fillStyle = '#5b5743';
  c.fillRect(-HALF_X, -HALF_Z, HALF_X * 2, HALF_Z * 2);
  c.fillStyle = '#3f6f86';
  c.fillRect(STREAM.x0, STREAM.z0, STREAM.x1 - STREAM.x0, HALF_Z - STREAM.z0);
  c.fillStyle = '#8a8272';
  for (const r of [...ROADS, YARD]) c.fillRect(r.x0, r.z0, r.x1 - r.x0, r.z1 - r.z0);
  c.beginPath();
  c.arc(0, 0, PLAZA_R, 0, 7);
  c.fill();
  c.strokeStyle = 'rgba(20,20,26,.55)';
  c.lineWidth = 0.3;
  for (const s of l.solids) {
    if (s.y1 < 0.6 || s.y1 > 30) continue;
    const w = s.x1 - s.x0;
    const d = s.z1 - s.z0;
    c.fillStyle = s.ramp || s.y0 > 2.5 ? '#aaa18e' : s.y1 > 2.2 ? '#e4d9c1' : '#beb39c';
    if (s.y0 > 2.5 && w * d < 60) continue;
    c.fillRect(s.x0, s.z0, w, d);
    if (w * d > 8) c.strokeRect(s.x0, s.z0, w, d);
  }
  return el;
}
