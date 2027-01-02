import { CUAS, IMMUNE_TEXT, LAYER_NAME, LAYERS, type Contact, type Cuas } from '../core/cuas';
import { FOE_NAME, FPV, type FpvDroner } from '../core/fpvdroner';
import { sideOf, type Incoming, type TrenchDefense } from '../core/trenchcuas';
import type { TrenchWar } from '../core/trenchwar';
import type { Vec3 } from '../core/math';

const el = <T extends Element = HTMLElement>(id: string): T => document.querySelector<T>(`[data-testid="${id}"]`)!;
const text = (e: Element, t: string): void => {
  if (e.textContent !== t) e.textContent = t;
};
const fill = (box: Element, k: number): void => {
  box.querySelector<HTMLElement>('.bar i')!.style.transform = `scaleX(${Math.max(0, Math.min(1, k)).toFixed(3)})`;
};
/** 레이더 화면의 반지름(단위)과, 가까운 것이 벌어져 보이게 하는 눈금 */
const R = 46;
const ringOf = (d: number): number => R * Math.sqrt(Math.min(1, d / CUAS.radar.range));
const NAMES = { wireless: '무선', fiber: '유선' } as const;
/** 경보 한 줄 */
export const alertText = (c: Pick<Contact, 'kind' | 'dist' | 'alt' | 'bearing'>): string => `${NAMES[c.kind]} ${Math.round(c.dist)}m ${String(c.bearing).padStart(3, '0')}° ↑${Math.max(0, Math.round(c.alt))}m`;
/** 남은 시간의 경보: 「드론 6m · 1.2초」 */
export const incomingText = (i: Pick<Incoming, 'dist' | 'eta'>): string => `드론 ${Math.round(i.dist)}m · ${i.eta.toFixed(1)}초`;

/** 안티드론 방어망의 계기판과 공격 드론의 화면 */
export class CuasUi {
  private readonly box = el('cuas-hud');
  private readonly radar = el<SVGElement>('cuas-radar');
  private readonly blips = [...this.radar.querySelectorAll<SVGCircleElement>('.blip')];
  private readonly sweep = this.radar.querySelector<SVGElement>('.sweep')!;
  private readonly ear = el<SVGElement>('cuas-acoustic');
  private readonly alerts = [...el('cuas-alerts').children] as HTMLElement[];
  private readonly soon = el('cuas-incoming');
  private readonly jammer = el('cuas-jammer');
  private readonly gear = el('cuas-gear');
  private readonly warn = el('trench-incoming');
  private readonly edge = document.getElementById('trench-edge')!;
  private readonly drone = document.getElementById('drone-hud')!;
  private readonly cross = el<SVGElement>('drone-crosshair');
  private readonly noise = document.getElementById('fpv-feed')!;
  private readonly keys = new Map(['jammer-gun', 'netgun', 'adshotgun', 'interceptor', 'cdef', 'fpv-drone', 'fpv-detonate', 'artillery', 'hmg', 'shelter', 'at', 'trench-mine', 'op-act'].map((k) => [k, document.getElementById(`t-${k}`)!]));

  close(): void {
    this.warn.classList.remove('show');
    this.edge.style.opacity = '0';
    delete this.drone.dataset.fpv;
  }
  private key(name: string, count: string | null, on: boolean, off: boolean): void {
    const b = this.keys.get(name)!;
    const n = b.querySelector('em');
    if (n && count !== null) text(n, count);
    b.classList.toggle('ready', on);
    b.classList.toggle('spent', off);
    b.setAttribute('aria-pressed', String(on));
  }

  update(m: TrenchWar, p: Vec3 & { yaw: number }, immune: boolean, plotting = false, act = false): void {
    const { cuas: c, fpv } = m;
    const list = m.over ? [] : m.incoming(p);
    this.scope(c, p.yaw);
    const near = list[0] ?? null;
    const counts = { wireless: 0, fiber: 0 };
    for (const d of m.hot) counts[d.kind]++;
    this.box.dataset.level = near ? (near.eta <= 2.5 ? 'hot' : near.eta <= 10 ? 'warm' : 'cool') : 'cool';
    text(this.soon, near ? (near.eta <= 10 ? `접근 ${near.eta.toFixed(0)}초 · ${NAMES[near.kind]}` : `탐지 ${Math.round(near.dist)}m`) : m.wave ? '하늘 이상 없음' : '감시 중');
    const known = [...c.radar.contacts].sort((a, b) => a.dist - b.dist);
    this.alerts.forEach((li, i) => {
      const at = known[i];
      li.hidden = !at;
      if (!at) return;
      text(li, alertText(at));
      li.dataset.kind = at.kind;
    });
    const { gun, site, shotgun, netgun, interceptors, cdef } = c;
    const [name, state] = this.jammer.querySelectorAll('span, b');
    text(name!, gun.on ? (gun.lock > 0 ? `끊는 중 ${Math.round(gun.lock * 100)}%` : '재머 방사') : '재머 건');
    text(state!, `${Math.round(gun.battery)}%`);
    fill(this.jammer, gun.battery / 100);
    this.jammer.classList.toggle('low', gun.battery < 25);
    const note = this.jammer.querySelector('small')!;
    text(note, immune ? IMMUNE_TEXT : `거점 재머 ${site.on ? '방사 중' : site.auto ? `대기 ${Math.round(site.power)}%` : '준비 전'}`);
    note.dataset.immune = String(immune);
    const total = LAYERS.map((k) => `${LAYER_NAME[k]} ${c.kills[k]}`).join(' · ');
    text(this.gear, `산탄 ${shotgun.reload > 0 ? '장전' : shotgun.ammo} · 그물 ${netgun.charges} · 요격 ${interceptors.left} · 포 ${cdef.on ? (cdef.hot ? '과열' : cdef.ammo) : '꺼짐'}`);
    this.gear.title = `격추 ${c.total} — ${total}`;

    this.key('jammer-gun', null, gun.on, gun.battery < 5);
    this.key('netgun', String(netgun.charges), false, !netgun.charges);
    this.key('adshotgun', shotgun.reload > 0 ? '장전' : String(shotgun.ammo), false, !shotgun.ready);
    this.key('interceptor', String(interceptors.left), interceptors.live.length > 0, !interceptors.left);
    this.key('cdef', String(cdef.ammo), cdef.on, !cdef.ammo);
    this.key('fpv-drone', fpv.cooldown > 0 ? `${Math.ceil(fpv.cooldown)}초` : String(fpv.available), false, fpv.state !== 'ready' || !fpv.available);
    const { battery: b } = m;
    this.key('artillery', b.called ? `${Math.ceil(b.called.t)}초` : b.cooldown > 0 ? `${Math.ceil(b.cooldown)}초` : String(b.left), plotting, !!b.called || b.cooldown > 0 || !b.left);
    const { hmg, at } = m;
    this.key('hmg', null, hmg.mounted, !hmg.belts && !hmg.ammo);
    this.key('shelter', null, m.errand?.to === 'shelter', false);
    this.key('at', at.weapon ? at.reloadT > 0 ? '장전' : String(at.ammo[at.weapon]) : '', !!at.weapon, !Object.values(at.ammo).some(Boolean));
    this.key('trench-mine', String(m.mines.left), !!m.mines.placing, !m.mines.left);
    this.key('op-act', null, m.matesOrder === 'follow', m.tactic === 'flank' && !act);
    // 지금 눌러야 할 단추가 숨 쉬듯 빛난다
    this.keys.get('op-act')!.classList.toggle('call', act);
    this.keys.get('hmg')!.classList.toggle('call', m.lifted && m.rush.on && !hmg.mounted);
    this.keys.get('shelter')!.classList.toggle('call', m.phase === 'barrage' && !m.resting && !m.lifted && m.cover !== 'roof');
    this.keys.get('at')!.classList.toggle('call', m.phase === 'armor' && m.armor.length > 0 && !at.weapon);
    this.incoming(near, m, p);
    this.pilot(fpv);
  }
  /** 시선이 위쪽인 레이더. 살은 돌고, 소리가 오는 쪽은 부채꼴로 뜬다. */
  private scope(c: Cuas, yaw: number): void {
    // 방위(북 0, 시계 방향)를 시선 기준으로 돌린다
    const turn = (yaw * 180) / Math.PI;
    this.sweep.setAttribute('transform', `rotate(${(c.radar.sweep + turn).toFixed(1)})`);
    this.blips.forEach((b, i) => {
      const q = c.radar.contacts[i];
      b.toggleAttribute('hidden', !q);
      if (!q) return;
      const a = ((q.bearing + turn - 90) * Math.PI) / 180;
      b.setAttribute('cx', (Math.cos(a) * ringOf(q.dist)).toFixed(1));
      b.setAttribute('cy', (Math.sin(a) * ringOf(q.dist)).toFixed(1));
      b.dataset.kind = q.kind;
    });
    const s = c.acoustic;
    this.ear.toggleAttribute('hidden', !s);
    if (!s) return;
    this.ear.setAttribute('transform', `rotate(${(s.bearing + turn).toFixed(0)})`);
    // 정확할수록 부채꼴이 좁고 짙다
    const half = Math.tan(((34 - s.confidence * 26) * Math.PI) / 180) * R;
    this.ear.setAttribute('d', `M0 0L${(-half).toFixed(1)} ${-R}L${half.toFixed(1)} ${-R}Z`);
    this.ear.style.opacity = (0.25 + s.confidence * 0.5).toFixed(2);
    this.ear.dataset.dist = String(s.dist);
  }
  /** 닿기 직전의 경보: 남은 시간과 거리, 오는 쪽 화살, 붉은 가장자리 */
  private incoming(near: Incoming | null, m: TrenchDefense, p: Vec3 & { yaw: number }): void {
    const d = near && m.raid.find((q) => q.id === near.id);
    const show = !!d && (near!.eta <= 6 || d.mode === 'search');
    this.warn.classList.toggle('show', show);
    const hot = show && near!.eta <= 2.5;
    this.edge.style.opacity = hot ? (0.35 + 0.65 * (1 - near!.eta / 2.5)).toFixed(2) : '0';
    if (!show) return;
    text(this.warn.querySelector('b')!, d!.mode === 'search' ? `입구에서 찾는 중 · ${Math.round(near!.dist)}m` : incomingText(near!));
    this.warn.dataset.hot = String(hot);
    this.warn.dataset.kind = near!.kind;
    this.warn.style.setProperty('--turn', `${sideOf(p, p.yaw, d!)}deg`);
  }
  /** 드론의 눈으로 볼 때: 배터리·신호·거리·고도, 기폭할 수 있는지 */
  private pilot(q: FpvDroner): void {
    const on = q.watching;
    if (!on) {
      delete this.drone.dataset.fpv;
      return;
    }
    const lost = q.state !== 'flying';
    this.drone.dataset.fpv = lost ? 'lost' : q.homing || q.signal < FPV.weak + 0.1 ? 'weak' : 'on';
    const near = !!q.target && q.dist <= FPV.reach;
    text(this.drone.querySelector('span')!, q.state === 'boom' ? '기폭' : lost ? '신호 끊김' : q.homing ? '신호 약함 — 자동 귀환' : near ? '기폭 가능' : '공격 드론');
    const [bat, sig, far, alt] = this.drone.querySelectorAll('dd');
    text(bat!, `${Math.ceil((q.battery / FPV.battery) * 100)}%`);
    text(sig!, `${Math.round(q.signal * 100)}%`);
    text(far!, q.target ? `${Math.round(q.dist)}m` : '—');
    text(alt!, `${Math.max(0, Math.round(q.y - 1.5))}m`);
    fill(this.drone, q.battery / FPV.battery);
    this.cross.dataset.state = lost ? 'lost' : near ? 'near' : q.target ? 'lock' : 'free';
    text(this.cross.querySelector('text')!, lost ? '' : q.target ? `${FOE_NAME[q.target.kind]} ${Math.round(q.dist)}m${near ? ' · 기폭' : ''}` : '');
    this.noise.style.setProperty('--noise', lost ? '1' : (0.12 + 0.75 * Math.max(0, 1 - q.signal / 0.6) ** 1.4).toFixed(2));
    this.keys.get('fpv-detonate')!.classList.toggle('ready', near);
  }
}
