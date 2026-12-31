import * as THREE from 'three';
import { type AntiAir } from '../core/aa';
import { clamp, type Vec3 } from '../core/math';
import { cutSec, heading, type CutPhase, type Multiview, type Stats, type Tally } from '../core/multiview';
import type { Naval } from '../core/naval';
import { teamOf, TIDE, type Line } from '../story';
import { tap } from './tap';

const $ = <T extends HTMLElement>(id: string): T => document.getElementById(id) as T;
const text = (el: Element, s: string): void => {
  if (el.textContent !== s) el.textContent = s;
};
const badge = (by: string): string => `<b class="badge" data-team="${teamOf(by)}">${by}</b>`;
const said = (lines: readonly Line[]): string => lines.map(([by, t]) => `<li>${badge(by)}${t}</li>`).join('');
const clock = (sec: number): string => `${Math.floor(sec / 60)}:${String(Math.floor(sec % 60)).padStart(2, '0')}`;
const num = (n: number): string => n.toLocaleString('ko-KR');
const pct = (k: number): string => `${Math.round(k * 100)}%`;
const v = new THREE.Vector3();
/** 조준경 반지름: 화면 너비와 높이의 몇 배 중 작은 쪽인지. style.css의 --r과 같다. */
const SCOPE = [0.46, 0.44] as const;

export interface Pin {
  sx: number;
  sy: number;
  /** 화면 안에 있는지 */
  on: boolean;
}
/** 월드 좌표가 화면 어디에 놓이는지(px). 카메라 뒤에 있으면 좌우를 뒤집어 돌아볼 쪽을 가리킨다. */
export function project(p: Vec3, cam: THREE.PerspectiveCamera): Pin {
  v.set(p.x, p.y, p.z).applyMatrix4(cam.matrixWorldInverse);
  const behind = v.z > -0.1;
  v.applyMatrix4(cam.projectionMatrix);
  const k = behind ? -1 : 1;
  const [x, y] = [v.x * k, v.y * k];
  return { sx: Math.round((x * 0.5 + 0.5) * innerWidth), sy: Math.round((-y * 0.5 + 0.5) * innerHeight), on: !behind && Math.abs(x) < 1 && Math.abs(y) < 1 };
}

export interface MultiviewHooks {
  tap(): void;
  start(): void;
  skip(): void;
  mount(): void;
  zoom(): void;
  retry(): void;
  /** 완료·실패 카드를 덮었다 */
  leave(): void;
}

/** 다중 시점의 화면: 타이틀 카드, 컷신 자막, 조준경, 함포·대공포 HUD, 완료·실패 카드 */
export class MultiviewUi {
  readonly debrief = $<HTMLDialogElement>('mv-debrief');
  readonly failed = $<HTMLDialogElement>('mv-failed');
  private readonly scope = $('naval-scope');
  private readonly marks: HTMLElement[] = [];
  /** 통합 캠페인이 바꿔 단 이름. 비우면 "시점 N"이다. */
  names: { name: string; code: string; views: readonly string[] } | null = null;
  /** 한 줄 안내가 사라질 때 */
  private msgEnd = 0;

  constructor(hooks: MultiviewHooks) {
    const on = (id: string, f: () => void): void => $(id).addEventListener('click', () => {
      hooks.tap();
      f();
    });
    on('tide-open', () => hooks.start());
    on('mv-skip', () => hooks.skip());
    tap($('aa-mount'), () => {
      hooks.tap();
      hooks.mount();
    });
    tap($('t-zoom'), () => {
      hooks.tap();
      hooks.zoom();
    });
    on('mv-again', () => hooks.start());
    on('mv-retry', () => hooks.retry());
    on('mv-quit', () => this.debrief.close());
    on('mv-leave', () => this.failed.close());
    // Esc나 뒤로가기로 덮어도 타이틀로 나간다
    for (const d of [this.debrief, this.failed]) d.addEventListener('close', () => hooks.leave());
    // 눈금: 가운데가 빈 십자선, 좌우 편차 눈금, 아래로 거리 눈금
    let p = 'M-46 0H-5M5 0H46M0-46V-5M0 5V46';
    for (let i = 1; i <= 8; i++) p += `M${i * 5} ${i % 2 ? -1 : -2}v${i % 2 ? 2 : 4}M${-i * 5} ${i % 2 ? -1 : -2}v${i % 2 ? 2 : 4}M${i % 2 ? -1 : -2} ${i * 5}h${i % 2 ? 2 : 4}`;
    this.scope.querySelector('svg')!.innerHTML = `<path class="halo" d="${p}"/><path d="${p}"/><circle r="1.1"/>${[10, 20, 30].map((y, i) => `<text x="3.500" y="${y}">${(i + 1) * 5}</text>`).join('')}`;
  }

  /* ---------- 타이틀 ---------- */
  title(t: Tally): void {
    const el = $('tide-record');
    el.hidden = !t.clears;
    el.textContent = `완료 — 다시 하기 · 최고 ${num(t.best)}점`;
  }

  /* ---------- 단계 ---------- */
  private head(n: number): string {
    return this.names?.views[n - 1] ?? `시점 ${n}/3 · ${TIDE.views[n - 1]}`;
  }
  /** 화면 전체가 이 값 하나로 모습을 바꾼다 (style.css의 data-view) */
  phase(m: Multiview): void {
    if (m.active) document.body.dataset.view = m.phase;
    else delete document.body.dataset.view;
    const { view, cut } = m;
    text($('mv-hud').firstElementChild!, view ? this.head(view) : '');
    if (cut) {
      text($('mv-cut').querySelector('small')!, this.head(cut === 'transition' ? 2 : 3));
      text($('mv-cut').querySelector('b')!, this.names?.code ?? TIDE.code);
      this.caption(cut, 0);
    }
    $('landfall').querySelector('.dawn small')!.textContent = m.active ? (this.names?.name ?? TIDE.name) : '해안 상륙작전';
    $('landfall').querySelector('.dawn b')!.textContent = m.active ? (this.names?.code ?? TIDE.code) : 'OPERATION DAWN';
    this.say('naval', '');
    this.say('aa', '');
  }
  /** 컷신 자막. 새 줄이면 true. */
  caption(cut: CutPhase, elapsed: number): boolean {
    const lines = TIDE.cuts[cut];
    const [by, line] = lines[Math.min(lines.length - 1, Math.floor((elapsed / cutSec(cut)) * lines.length))]!;
    const [who, body] = $('mv-cut').querySelector('.line')!.children;
    if (body!.textContent === line) return false;
    who!.textContent = by;
    body!.textContent = line;
    return true;
  }
  say(where: 'naval' | 'aa', msg: string, time = 0, sec = 3): void {
    const el = $(`${where}-hud`).querySelector('.msg')!;
    text(el, msg);
    if (msg) this.msgEnd = time + sec;
  }
  private fade(where: 'naval' | 'aa', time: number): void {
    $(`${where}-hud`).querySelector('.msg')!.classList.toggle('show', time < this.msgEnd);
  }

  /* ---------- 시점 1: 함포 ---------- */
  naval(n: Naval, cam: THREE.PerspectiveCamera, time: number): void {
    const { yaw } = n.sight;
    const { dist, sec } = n.impact;
    text(this.scope.querySelector('.brg')!, `방위 ${String(heading(yaw)).padStart(3, '0')}`);
    text(this.scope.querySelector('.rng')!, `거리 ${Math.round(dist)}m`);
    this.scope.classList.toggle('zoomed', n.zoomed);

    const hud = $('naval-hud');
    const [list, info] = hud.querySelectorAll<HTMLElement>('.card') as unknown as [HTMLElement, HTMLElement];
    text(list.querySelector('b')!, `표적 ${n.left}/${n.targets.length}`);
    const ul = list.querySelector('ul')!;
    if (ul.children.length !== n.targets.length) {
      ul.innerHTML = n.targets.map((t) => `<li><b>${t.id}</b><div class="bar"><i></i></div></li>`).join('');
      $('naval-marks').innerHTML = n.targets.map((t) => `<div class="mark" data-testid="naval-marker" data-id="${t.id}"><i></i><b>${t.id}</b><div class="bar"><i></i></div></div>`).join('');
      this.marks.splice(0, 9, ...($('naval-marks').children as unknown as HTMLElement[]));
    }
    // 조준경의 둥근 테 안쪽으로 표식을 붙든다
    const r = Math.min(innerWidth * SCOPE[0], innerHeight * SCOPE[1]) - 30;
    n.targets.forEach((t, i) => {
      const hp = `scaleX(${t.hp / 100})`;
      const li = ul.children[i] as HTMLElement;
      li.classList.toggle('down', t.destroyed);
      li.querySelector<HTMLElement>('.bar i')!.style.transform = hp;
      const el = this.marks[i]!;
      const p = project({ x: t.x, y: t.solid.y1 + 1.2, z: t.z }, cam);
      let [dx, dy] = [p.sx - innerWidth / 2, p.sy - innerHeight / 2];
      const off = !p.on || Math.hypot(dx, dy) > r;
      if (off) {
        const k = r / (Math.hypot(dx, dy) || 1);
        [dx, dy] = [dx * k, dy * k];
      }
      el.classList.toggle('off', off);
      el.classList.toggle('down', t.destroyed);
      el.style.transform = `translate(${(innerWidth / 2 + dx).toFixed(1)}px, ${(innerHeight / 2 + dy).toFixed(1)}px)`;
      el.style.setProperty('--a', `${Math.atan2(dy, dx).toFixed(3)}rad`);
      el.querySelector<HTMLElement>('.bar i')!.style.transform = hp;
    });

    const shell = n.shells[0];
    text($('naval-timer'), shell ? `탄착까지 ${Math.max(0, shell.left).toFixed(1)}초` : `탄착 예정 ${sec.toFixed(1)}초`);
    $('naval-timer').classList.toggle('live', !!shell);
    const fall = $('naval-fall');
    const at = shell && project(shell, cam);
    fall.classList.toggle('show', !!at?.on);
    if (at) {
      fall.style.transform = `translate(${at.sx}px, ${at.sy}px)`;
      fall.style.setProperty('--k', (shell!.left / shell!.total).toFixed(3));
    }
    const zoom = n.zoomed ? '3x' : '1x';
    text(info.querySelector('b')!, zoom);
    text($('t-zoom').firstElementChild!, zoom);
    $('t-zoom').setAttribute('aria-pressed', String(n.zoomed));
    const load = info.querySelector('div')!;
    load.classList.toggle('ready', n.ready);
    text(load.querySelector('span')!, n.ready ? '장전 완료' : '장전 중');
    load.querySelector<HTMLElement>('.bar i')!.style.transform = `scaleX(${n.loaded.toFixed(3)})`;
    this.fade('naval', time);
  }
  /** 맞은 표식이 흔들린다 */
  struck(i: number): void {
    const el = this.marks[i];
    if (!el) return;
    el.classList.remove('hit');
    void el.offsetWidth;
    el.classList.add('hit');
  }

  /* ---------- 시점 2 → 3 ---------- */
  mount(show: boolean): void {
    $('aa-mount').hidden = !show;
  }

  /* ---------- 시점 3: 대공포 ---------- */
  aa(a: AntiAir, cam: THREE.PerspectiveCamera, time: number): void {
    const hud = $('aa-hud');
    const card = hud.querySelector('.card')!;
    text(card.children[0]!, a.wave ? `편대 ${a.wave}/${a.waves}` : '편대 접근 중');
    text(card.children[1]!, `격추 ${a.kills}/${a.total}`);
    text(card.children[2]!, num(a.score));
    const heat = $('aa-heat');
    heat.dataset.level = a.overheated ? 'lock' : a.heat > 72 ? 'hot' : '';
    heat.setAttribute('aria-valuenow', String(Math.round(a.heat)));
    text(heat.firstElementChild!, a.overheated ? '과열 — 냉각 중' : `과열 ${Math.round(a.heat)}%`);
    heat.querySelector<HTMLElement>('.bar i')!.style.transform = `scaleX(${(a.heat / 100).toFixed(3)})`;

    const { focus } = a;
    const lead = focus && a.leadOf(focus);
    const at = lead && project(lead, cam);
    $('aa-lead').classList.toggle('show', !!at?.on);
    if (at) $('aa-lead').style.transform = `translate(${at.sx}px, ${at.sy}px)`;
    // 겨눌 기체가 화면 밖이면 가장자리에서 돌아볼 쪽을 가리킨다
    const mark = $('aa-focus');
    mark.classList.toggle('show', !!focus);
    if (focus) {
      const p = project(focus, cam);
      const [w, h] = [innerWidth, innerHeight];
      const [dx, dy] = [p.sx - w / 2, p.sy - h / 2];
      const k = p.on ? 1 : Math.min(1, (w / 2 - 34) / (Math.abs(dx) || 1), (h * 0.26) / (Math.abs(dy) || 1));
      mark.classList.toggle('off', !p.on);
      mark.classList.toggle('dive', focus.state === 'dive');
      mark.style.transform = `translate(${(w / 2 + dx * k).toFixed(1)}px, ${(h / 2 + dy * k).toFixed(1)}px)`;
      mark.style.setProperty('--a', `${Math.atan2(dy, dx).toFixed(3)}rad`);
      mark.style.setProperty('--s', `${Math.round(clamp(3400 / Math.max(30, Math.hypot(focus.x - cam.position.x, focus.y - cam.position.y, focus.z - cam.position.z)), 18, 74))}px`);
    }
    const warn = $('aa-warn');
    const dive = a.diving;
    const bomb = a.bombs[0];
    warn.classList.toggle('show', !!(dive || bomb));
    if (dive || bomb) {
      const p = project(dive ?? { x: bomb!.x1, y: 0, z: bomb!.z1 }, cam);
      warn.style.setProperty('--a', `${Math.atan2(p.sy - innerHeight / 2, p.sx - innerWidth / 2).toFixed(3)}rad`);
      text(warn.lastElementChild!, dive ? '급강하! 저 기체!' : '폭탄 투하! 엎드려!');
    }
    this.fade('aa', time);
  }

  /* ---------- 완료와 실패 ---------- */
  openDebrief(s: Stats, t: Tally): void {
    const rows: readonly (readonly [string, string])[] = [
      ['함포', `${s.naval.hits}/${s.naval.fired}발 명중`], ['토치카', `${s.naval.destroyed}/3기 파괴`],
      ['거점', s.assault.points >= 2 ? 'A · B 점령' : `${s.assault.points}곳 점령`], ['보병 처치', `${s.assault.kills}명`],
      ['적기 격추', `${s.aa.kills}/${s.aa.total}기`], ['대공 명중률', pct(s.aa.accuracy)], ['최고 연속', `${s.aa.streak}기`], ['총 소요', clock(s.sec)],
    ];
    this.debrief.querySelector('.pages')!.innerHTML = `
      <section class="record" data-testid="multiview-stats">
        <p class="total"><span>총점</span><b>${num(s.score)}</b><small>${s.best ? '최고 기록 갱신' : `최고 ${num(t.best)}`}</small></p>
        <dl class="stats">${rows.map(([k, x]) => `<div><dt>${k}</dt><dd>${x}</dd></div>`).join('')}</dl>
      </section>
      <ul class="says">${said(TIDE.epilogue)}</ul>`;
    this.debrief.showModal();
  }
  openFailed(at: 'assault' | 'aa'): void {
    const { title, text: line } = TIDE.fail[at];
    this.failed.querySelector('.kicker')!.textContent = this.head(at === 'aa' ? 3 : 2);
    $('mv-failed-title').textContent = title;
    this.failed.querySelector('.pages')!.innerHTML = `<ul class="says">${said([line])}</ul>`;
    $('mv-retry').textContent = at === 'aa' ? '다시 방어' : '다시 상륙';
    this.failed.showModal();
  }
  close(): void {
    this.debrief.close();
    this.failed.close();
  }
}
