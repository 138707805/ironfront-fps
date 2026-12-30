import * as THREE from 'three';
import { clamp, type Vec3 } from '../core/math';
import type { Mission, MissionEvent } from '../core/mission';
import type { Sim } from '../core/sim';
import { STAGES, TITLE } from '../normandy';

const $ = (id: string): HTMLElement => document.getElementById(id)!;
const v = new THREE.Vector3();
const PX = 3.1;
/** 나침반 글자: 해변이 북쪽을 보므로 바다(-x)가 북, 내륙(+x)이 남이다 */
const POINTS = ['북', '북동', '동', '남동', '남', '남서', '서', '북서'];
const heading = (dx: number, dz: number): number => (Math.atan2(-dz, -dx) * 180) / Math.PI;
const wrap = (d: number): number => ((d + 540) % 360) - 180;

function text(el: HTMLElement, s: string): void {
  if (el.textContent !== s) el.textContent = s;
}
function replay(el: HTMLElement): void {
  el.classList.remove('show');
  void el.offsetWidth;
  el.classList.add('show');
}

/** 이어지는 임무의 화면 표시: 나침반, 목표와 위치, 자막, 누르고 있기, 남은 시간, 제목과 실패 화면 */
export class MissionUi {
  private readonly root = $('mission');
  private readonly el = Object.fromEntries(['compass', 'goal', 'say', 'prompt', 'clock', 'card', 'fail', 'ways'].map((k) => [k, this.root.querySelector<HTMLElement>(`.${k}`)!])) as Record<'compass' | 'goal' | 'say' | 'prompt' | 'clock' | 'card' | 'fail' | 'ways', HTMLElement>;
  private readonly rose: HTMLElement[];
  private readonly pins: HTMLElement[];
  private readonly ways: HTMLElement[];
  private readonly use = $('t-use');
  private mute = 0;

  constructor() {
    const { compass, ways } = this.el;
    const make = (n: number, html: (i: number) => string, into: HTMLElement): HTMLElement[] => {
      into.innerHTML = Array.from({ length: n }, (_, i) => html(i)).join('');
      return [...into.children] as HTMLElement[];
    };
    const marks = make(26, (i) => (i < 24 ? `<span class="${i % 3 ? 'tick' : ''}">${i % 3 ? '' : POINTS[i / 3]}</span>` : '<b></b>'), compass);
    this.rose = marks.slice(0, 24);
    this.pins = marks.slice(24);
    this.ways = make(2, () => '<div><i></i><small></small></div>', ways);
  }

  /** 처음이면 제목을, 저장 지점부터면 단계 이름을 띄운다 */
  open(stage: number): void {
    this.root.dataset.fail = 'false';
    this.el.say.classList.remove('show');
    this.mute = 0;
    this.card(stage ? STAGES[stage]!.name : TITLE.name, stage ? '저장 지점부터 다시 시작' : TITLE.date, stage ? '' : `${TITLE.place}<br>${TITLE.unit}`, stage === 0);
  }
  private card(name: string, over: string, under: string, long = false): void {
    const { card } = this.el;
    card.innerHTML = `<small>${over}</small><h2>${name}</h2>${under && `<p>${under}</p>`}`;
    card.classList.toggle('long', long);
    replay(card);
  }

  event(e: MissionEvent): void {
    if (e.t === 'say') {
      const [by, line] = this.el.say.children as unknown as [HTMLElement, HTMLElement];
      by.textContent = e.by;
      line.textContent = e.text;
      this.mute = 1.6 + e.text.length * 0.075;
      this.el.say.classList.add('show');
    } else if (e.t === 'goal') {
      text(this.el.goal.querySelector('span')!, e.text);
      replay(this.el.goal);
    } else if (e.t === 'stage' && e.stage > 0) this.card(STAGES[e.stage]!.name, '저장 지점 통과', '');
  }
  fail(stage: number): void {
    const { tip } = STAGES[stage]!;
    text(this.el.fail.querySelector('p')!, tip);
    this.root.dataset.fail = 'true';
  }

  /** 자막이 머무는 시간을 흘린다 */
  tick(dt: number): void {
    if ((this.mute -= dt) <= 0) this.el.say.classList.remove('show');
  }
  update(sim: Sim, m: Mission, dt: number, cam: THREE.PerspectiveCamera): void {
    this.tick(dt);
    const p = sim.player;
    const face = heading(-Math.sin(p.yaw), -Math.cos(p.yaw));
    const half = this.el.compass.clientWidth / 2;
    const put = (el: HTMLElement, deg: number): void => {
      const d = wrap(deg - face);
      const x = d * PX;
      el.style.opacity = Math.abs(x) > half ? '0' : (1 - Math.pow(Math.abs(x) / half, 3)).toFixed(2);
      el.style.transform = `translateX(${x.toFixed(1)}px)`;
    };
    this.rose.forEach((el, i) => put(el, i * 15));
    this.pins.forEach((el, i) => {
      const at = m.marks[i];
      if (at) put(el, clampTo(heading(at.x - p.x, at.z - p.z), face, half / PX - 3));
      else el.style.opacity = '0';
    });

    this.el.goal.classList.toggle('none', !m.goal);
    this.ways.forEach((el, i) => this.way(el, m.marks[i], sim, cam));

    const { prompt } = m;
    this.el.prompt.classList.toggle('show', !!prompt && p.alive);
    this.use.hidden = !prompt || !p.alive;
    if (prompt) {
      text(this.el.prompt.querySelector('span')!, prompt.text);
      for (const el of [this.el.prompt, this.use]) el.style.setProperty('--k', prompt.k.toFixed(3));
    }
    const left = m.timer;
    this.el.clock.classList.toggle('show', left !== null);
    if (left !== null) text(this.el.clock, `0${Math.floor(left / 60)}:${String(Math.floor(left % 60)).padStart(2, '0')}`);
    this.root.style.setProperty('--fire', clamp((m.exposed - 2) / 4, 0, 1).toFixed(2));
  }

  private way(el: HTMLElement, at: Vec3 | undefined, sim: Sim, cam: THREE.PerspectiveCamera): void {
    const p = sim.player;
    if (!at || !p.alive) {
      el.style.opacity = '0';
      return;
    }
    const [W, H] = [innerWidth, innerHeight];
    const d = Math.hypot(at.x - p.x, at.z - p.z);
    v.set(at.x, at.y + 1.5, at.z).applyMatrix4(cam.matrixWorldInverse);
    const behind = v.z > -0.1;
    v.applyMatrix4(cam.projectionMatrix);
    let x = (v.x * 0.5 + 0.5) * W;
    let y = (-v.y * 0.5 + 0.5) * H;
    if (behind) [x, y] = [v.x > 0 ? 0 : W, H * 0.5];
    x = clamp(x, 30, W - 30);
    y = clamp(y, 130, H - 230);
    el.style.opacity = d < 2 ? '0' : p.ads > 0.5 ? '0.25' : '0.92';
    el.style.transform = `translate(${x.toFixed(1)}px, ${y.toFixed(1)}px) translate(-50%, -50%)`;
    text(el.lastElementChild as HTMLElement, `${Math.round(d)}m`);
  }
}

/** 나침반 밖의 방향은 끝에 붙여 어느 쪽으로 돌지 알려 준다 */
const clampTo = (deg: number, face: number, lim: number): number => face + clamp(wrap(deg - face), -lim, lim);
