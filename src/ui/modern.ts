import type * as THREE from 'three';
import { gap } from '../core/flight';
import { clamp, type Vec3 } from '../core/math';
import { AAM, BOAT, CANNON, FOE_NAME, inCone, JET, PHASE_TEXT, SHIP, type ModernPhase, type Sortie } from '../core/modern';
import { VOICES, type Radio } from '../core/modernradio';
import { bar, SkyUi, text } from './missions';

/** 단계마다 할 일 한 줄 */
export const GOAL: Record<ModernPhase, string> = {
  launch: '사출 준비',
  climb: '구름층 위로 올라가세요',
  cloud: '구름을 뚫고 계속 오르세요',
  intercept: '적 편대를 요격하세요',
  sam: '방공미사일을 플레어로 따돌리세요',
  ace: '검은 갈매기와 발사함을 격파하세요',
  return: '표식을 따라 철벽으로 돌아가세요',
  ending: '착함 유도 중',
};
const MARKS = 8;
/** 락온 고리의 둘레 */
const RING = 2 * Math.PI * 44;
const far = (m: number): string => (m >= 1000 ? `${(m / 1000).toFixed(1)}km` : `${Math.round(m)}m`);

export class ModernUi extends SkyUi {
  private readonly marks: HTMLElement[];
  protected override keepClear(): (Element | null)[] {
    return ['stick', 't-modern-gun', 't-modern-missile', 't-modern-flare', 't-modern-boost'].map((id) => document.getElementById(id));
  }
  protected override keepTags(): (Element | null)[] {
    return [...this.hud.querySelectorAll('.card, .show:is(.msg, .warn, #modern-lock, #modern-radio)')];
  }
  constructor() {
    super('modern');
    const box = this.q('marks');
    box.innerHTML = '<div class="foe"><i></i><b></b></div>'.repeat(MARKS);
    this.marks = [...box.children] as HTMLElement[];
  }
  pulse(): void {
    this.blink('hull');
  }
  update(g: Sortie, radio: Radio, cam: THREE.PerspectiveCamera): void {
    const { me, lock } = g;
    this.hud.dataset.phase = g.phase;
    text(this.q('phase'), PHASE_TEXT[g.phase]);
    text(this.q('objective'), g.failed ? '작전 실패' : g.phase === 'ace' ? [g.ace && g.ace.hp > 0 ? FOE_NAME.ace : '', g.shipUp ? FOE_NAME.ship : ''].filter(Boolean).join(' · ') + ' 격파' : g.phase === 'intercept' ? `${GOAL.intercept} · ${g.alive.length}기` : GOAL[g.phase]);
    const hull = this.q('hull');
    text(hull.firstElementChild!, `기체 ${Math.ceil(g.hull)}`);
    hull.classList.toggle('low', g.hull <= 35);
    bar(hull, g.hull / JET.hull);
    const fuel = this.q('fuel');
    text(fuel.firstElementChild!, `연료 ${Math.ceil(g.fuel)}%`);
    fuel.classList.toggle('low', g.fuel < 20);
    bar(fuel, g.fuel / 100);
    const speed = this.q('speed');
    text(speed.firstElementChild!, String(Math.round(me.speed * 3.6)));
    speed.classList.toggle('burn', g.burning);
    bar(speed, g.boost);
    text(this.q('alt'), `고도 ${Math.round(me.y)}m`);
    const gun = this.q('gun');
    text(gun.querySelector('b')!, String(g.ammo));
    gun.dataset.level = g.overheated ? 'lock' : g.heat > 0.7 ? 'hot' : '';
    bar(gun, g.heat);
    text(this.q('missile').lastElementChild!, String(g.missilesLeft));
    this.q('missile').classList.toggle('ready', lock.gauge >= 1);
    text(this.q('flare').lastElementChild!, String(g.flaresLeft));

    this.sight(g, cam);
    this.alarm(g);
    const { now } = radio;
    const talk = this.q('radio');
    talk.classList.toggle('show', !!now);
    if (now) {
      talk.dataset.by = now.by;
      text(talk.children[1]!, VOICES[now.by]);
      text(talk.children[2]!, now.text);
    }
    this.clock(g.time);
  }
  /** 조준선과 락온 고리, 표적 괄호, 돌아갈 자리 */
  private sight(g: Sortie, cam: THREE.PerspectiveCamera): void {
    const { me, lock } = g;
    const f = g.flying ? g.marks.find((m) => m.id === lock.id) ?? g.focus : null;
    const lead = f && gap(f, me) < CANNON.range ? g.lead(f) : null;
    const on = this.pin(this.q('lead'), lead, cam, false);
    const ring = this.q('reticle');
    this.pin(ring, g.flying ? this.bore(me) : null, cam, false);
    ring.classList.toggle('lock', on || lock.gauge >= 1);
    (ring.querySelector('.gauge') as SVGElement).style.strokeDashoffset = String(RING * (1 - lock.gauge));
    const seen = g.flying && !!f && inCone(me, f);
    const box = this.q('lock');
    const show = g.flying && g.missilesLeft > 0 && (lock.gauge > 0.02 || seen);
    box.classList.toggle('show', show);
    box.classList.toggle('full', lock.gauge >= 1);
    if (show) text(box, lock.gauge >= 1 ? `락온 완료 · ${g.nameOf(lock.id)}` : `락온 ${Math.round(lock.gauge * 100)}%`);
    const list = g.flying ? g.marks : [];
    this.marks.forEach((el, i) => {
      const c = list[i];
      const main = !!c && c.id === f?.id;
      // 화면 밖의 적은 겨누는 것과 큰 목표만 가장자리에 띄운다
      const goal = !!c && (c.id === SHIP.id || c === g.ace);
      const locked = main && lock.gauge >= 1;
      this.pin(el, c ? { x: c.x, y: c.id === SHIP.id ? 14 : c.y, z: c.z } : null, cam, main || goal, locked ? 46 : main ? 38 : 28);
      el.classList.toggle('main', main || goal);
      el.classList.toggle('locked', locked);
      if (goal) this.inside(el);
      if (c) text(el.lastElementChild!, `${goal ? (c.id === SHIP.id ? '발사함 ' : '갈매기 ') : ''}${far(gap(c, me))}`);
    });
    const home = this.q('home');
    this.pin(home, g.phase === 'return' ? { x: 0, y: BOAT.deck + 14, z: 0 } : null, cam, true, 40);
    this.inside(home);
    if (g.phase === 'return') text(home.lastElementChild!, `철벽 ${far(Math.hypot(me.x, me.z))}`);
  }
  /** 화면 가장자리에 걸린 표식은 이름표만 안쪽으로 민다 */
  private inside(el: HTMLElement): void {
    (el.lastElementChild as HTMLElement).style.marginLeft = `${Math.max(0, 54 - this.pinX) - Math.max(0, this.pinX + 54 - innerWidth)}px`;
  }
  /** 미사일이 쫓아오면 이름·방향·거리·남은 시간을 적고, 조준선 둘레의 화살이 그쪽을 가리킨다 */
  private alarm(g: Sortie): void {
    const { rwr } = g;
    const el = this.q('rwr');
    el.classList.toggle('show', rwr.on);
    const arrow = this.q('threat');
    arrow.classList.toggle('show', rwr.on);
    if (!rwr.on) return;
    text(el.lastElementChild!, `${rwr.source} ${rwr.dir}시 · ${far(rwr.dist)} · ${Math.min(99, rwr.eta).toFixed(1)}초`);
    // 위가 앞, 왼쪽이 왼편이다
    arrow.style.setProperty('--a', `${(-rwr.bearing).toFixed(3)}rad`);
    arrow.style.setProperty('--k', clamp(1.25 - rwr.eta / 8, 0.35, 1).toFixed(2));
    el.classList.toggle('close', rwr.eta < 2.4);
  }
  /** 기수가 향하는 곳 */
  private bore(me: Vec3 & { yaw: number; pitch: number }): Vec3 {
    const c = Math.cos(me.pitch);
    const d = AAM.range / 4;
    return { x: me.x - Math.sin(me.yaw) * c * d, y: me.y + Math.sin(me.pitch) * d, z: me.z - Math.cos(me.yaw) * c * d };
  }
}
