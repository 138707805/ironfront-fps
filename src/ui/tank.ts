import type * as THREE from 'three';
import { BARRICADES, GATE, START } from '../core/front';
import { clamp, type Vec3 } from '../core/math';
import { FOE, TANK, type Barricade, type Enemy, type TankBattle } from '../core/tank';
import { project } from './multiview';

const $ = (id: string): HTMLElement => document.getElementById(id)!;
const text = (el: Element, s: string): void => {
  if (el.textContent !== s) el.textContent = s;
};
/** 이 거리(m) 안의 적만 표식을 띄운다. 다음 목표는 거리와 상관없이 뜬다. */
const MARK_RANGE = 190;
/** 화면 가장자리에서 표식이 물러서는 폭: 위·아래의 HUD를 피한다 */
const EDGE = { x: 40, top: 150, bottom: 0.3 } as const;
/** 출발점에서 관문까지의 비율 0..1 */
const along = (x: number): number => clamp((x - START.x) / (GATE.x - START.x), 0, 1);

interface Mark {
  el: HTMLElement;
  ref: Barricade | Enemy | null;
}

/** 전차에 탄 동안의 HUD: 조준선, 장전, 포탄, 내구도, 목표, 표식, 포격 경고 */
export class TankUi {
  private readonly hud = $('tank-hud');
  private marks: Mark[] = [];
  private shown: TankBattle | null = null;
  private msgEnd = 0;

  private build(b: TankBattle): void {
    this.shown = b;
    this.msgEnd = 0;
    const mark = (ref: Mark['ref'], kind: string, name: string): string => `<div class="mark ${kind}"${ref ? ` data-id="${ref.id}"` : ''}><i></i><b>${name}</b><small></small>${ref ? '<div class="bar"><i></i></div>' : ''}</div>`;
    const refs: Mark['ref'][] = [...b.barricades, ...b.enemies, null];
    $('tank-marks').innerHTML = refs.map((r) => (r ? 'kind' in r ? mark(r, r.kind, FOE[r.kind].label.replace('적 ', '')) : mark(r, 'block', r.id) : mark(null, 'gate', '관문'))).join('');
    this.marks = [...$('tank-marks').children].map((el, i) => ({ el: el as HTMLElement, ref: refs[i]! }));
    this.hud.querySelector('.way')!.innerHTML = `<u></u>${BARRICADES.map((r) => `<i style="left:${(along(r.x) * 100).toFixed(1)}%"></i>`).join('')}`;
    this.hud.querySelector('.mates')!.innerHTML = b.mates.map((_, i) => `<li>${i + 2}호차<div class="bar"><i></i></div></li>`).join('');
    for (const id of ['tank-hit', 'tank-hurt']) $(id).classList.remove('show');
  }

  say(msg: string, time: number, sec = 2.6): void {
    text(this.hud.querySelector('.msg')!, msg);
    this.msgEnd = time + sec;
  }
  /** 명중 표시. dead면 붉고 크게. */
  hit(dead: boolean): void {
    const el = $('tank-hit');
    el.classList.toggle('dead', dead);
    this.flash(el);
  }
  /** 맞은 쪽을 가리키는 붉은 호. angle: 시선에서 오른쪽으로 잰 각(라디안) */
  hurt(angle: number): void {
    const el = $('tank-hurt');
    el.style.setProperty('--a', `${angle.toFixed(3)}rad`);
    this.flash(el);
  }
  private flash(el: HTMLElement): void {
    el.classList.remove('show');
    void el.offsetWidth;
    el.classList.add('show');
  }

  /** bore: 포신이 지금 가리키는 자리 */
  update(b: TankBattle, cam: THREE.PerspectiveCamera, bore: Vec3): void {
    if (b !== this.shown) this.build(b);
    const { hud } = this;
    const q = (id: string): HTMLElement => hud.querySelector(`[data-testid="${id}"]`)!;
    const { goal, me } = b;

    // 목표
    const pct = Math.round(b.gate.progress * 100);
    const ref = goal.ref;
    text(q('tank-objective'), goal.kind === 'done' ? '관문 확보' : goal.kind === 'gate' ? (b.gate.inside ? `관문 확보 중 ${pct}%` : '전선 관문으로 진입하세요') : ref && 'kind' in ref ? `${FOE[ref.kind].label} 격파` : `${(ref as Barricade).name} 바리케이드 파괴`);
    text(q('tank-targets'), `바리케이드 ${b.barricadesDown}/${b.barricades.length} · 적 전차·진지 ${b.enemiesDown}/${b.enemies.length} · 관문${b.gate.secured ? ' 확보' : b.gateOpen ? ' 열림' : ''}`);
    const way = hud.querySelector<HTMLElement>('.way')!;
    way.classList.toggle('gate', b.gateOpen);
    (way.firstElementChild as HTMLElement).style.transform = `scaleX(${(b.gateOpen && b.gate.inside ? b.gate.progress : along(me.x)).toFixed(3)})`;
    b.barricades.forEach((r, i) => way.children[i + 1]!.classList.toggle('down', r.destroyed));

    // 장전, 포탄, 배율, 내구도
    const load = q('tank-reload');
    load.classList.toggle('ready', b.ready);
    text(load.querySelector('span')!, b.shells <= 0 && b.ready ? '포탄 없음' : b.ready ? '장전 완료' : `장전 중 ${me.reload.toFixed(1)}`);
    load.querySelector<HTMLElement>('.bar i')!.style.transform = `scaleX(${b.loaded.toFixed(3)})`;
    text(q('tank-ammo'), `포탄 ${b.shells}`);
    q('tank-ammo').classList.toggle('low', b.shells < 6);
    const zoom = b.zoomed ? `${TANK.zoom}x` : '1x';
    text(q('tank-zoom'), zoom);
    text($('t-tank-zoom').firstElementChild!, zoom);
    $('t-tank-zoom').setAttribute('aria-pressed', String(b.zoomed));
    hud.classList.toggle('zoomed', b.zoomed);
    const armor = q('tank-armor');
    text(armor, `전차 내구도 ${Math.ceil(me.hp)}`);
    armor.classList.toggle('low', me.hp <= 35);
    hud.querySelector<HTMLElement>('.left > .bar i')!.style.transform = `scaleX(${(me.hp / me.max).toFixed(3)})`;
    b.mates.forEach((m, i) => {
      const li = hud.querySelector('.mates')!.children[i] as HTMLElement;
      li.classList.toggle('down', !m.alive);
      li.querySelector<HTMLElement>('.bar i')!.style.transform = `scaleX(${(m.hp / m.max).toFixed(3)})`;
    });

    // 조준선과 포신
    const { lock } = b.aim;
    $('tank-reticle').classList.toggle('lock', !!lock);
    text($('tank-range'), `${Math.round(b.aim.dist)}m${lock ? ` · ${'kind' in lock ? FOE[lock.kind].label : '바리케이드'}` : ''}`);
    const at = project(bore, cam);
    $('tank-bore').classList.toggle('show', at.on);
    $('tank-bore').classList.toggle('ready', b.ready);
    $('tank-bore').style.transform = `translate(${at.sx}px, ${at.sy}px)`;

    this.place(b, cam, goal.ref);

    const { warn } = b;
    const w = $('tank-warn');
    w.classList.toggle('show', !!warn);
    if (warn) {
      const p = project(warn, cam);
      w.style.setProperty('--a', `${Math.atan2(p.sy - innerHeight / 2, p.sx - innerWidth / 2).toFixed(3)}rad`);
      text(w.lastElementChild!, `${FOE[warn.kind].label} 조준 중!`);
    }
    hud.querySelector('.msg')!.classList.toggle('show', b.time < this.msgEnd);
  }

  /** 적과 목표의 표식. 화면 밖의 목표는 가장자리에 붙들어 돌아볼 쪽을 가리킨다. */
  private place(b: TankBattle, cam: THREE.PerspectiveCamera, goal: Mark['ref']): void {
    const [w, h] = [innerWidth, innerHeight];
    for (const { el, ref } of this.marks) {
      const gone = ref ? ref.hp <= 0 : !b.gateOpen || b.gate.secured;
      const at = ref ?? { ...GATE, y: b.me.y };
      const d = Math.hypot(at.x - b.me.x, at.z - b.me.z);
      const main = ref === goal;
      const show = !gone && (main || (d < MARK_RANGE && !!ref && 'kind' in ref && ref.awake));
      el.hidden = !show;
      if (!show) continue;
      const p = project({ x: at.x, y: at.y + 4, z: at.z }, cam);
      if (!main && !p.on) {
        el.hidden = true;
        continue;
      }
      const [x, y] = [clamp(p.sx, EDGE.x, w - EDGE.x), clamp(p.sy, EDGE.top, h * (1 - EDGE.bottom))];
      const off = !p.on;
      el.classList.toggle('off', off);
      el.classList.toggle('main', main);
      el.style.transform = `translate(${(off ? (p.sx < w / 2 ? EDGE.x : w - EDGE.x) : x).toFixed(1)}px, ${(off ? h * 0.42 : y).toFixed(1)}px)`;
      el.style.setProperty('--a', p.sx < w / 2 ? '180deg' : '0deg');
      text(el.querySelector('small')!, `${Math.round(d)}m`);
      if (ref) el.querySelector<HTMLElement>('.bar i')!.style.transform = `scaleX(${(ref.hp / ('max' in ref ? ref.max : 200)).toFixed(3)})`;
    }
  }
}
