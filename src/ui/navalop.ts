import type * as THREE from 'three';
import { clamp } from '../core/math';
import type { Net } from '../core/modernradio';
import { panelOf, type Meter, type NavalGame, type Panel } from '../core/navalhud';
import { TELEGRAPH } from '../core/naval2';
import { NAVAL_OPS, NAVAL_TITLE, NAVAL_VOICES, navalOf, nextNaval, type NavalAct, type NavalCue, type NavalVoice } from '../core/navalop';
import { SkyUi, bar, text } from './missions';

const $ = <T extends HTMLElement>(id: string): T => document.getElementById(id) as T;
const MARKS = 9;
const DOTS = 16;
const LINES = 3;
const ARMS = 5;
const ECHOES = 30;
/** 조준선 고리의 둘레 */
const RING = 2 * Math.PI * 44;
/** 원형 화면의 바깥 반지름 */
const EDGE = 44;
/** 깊이 눈금의 바닥(m) */
const FLOOR = 330;

const set = (el: Element, name: string, v: string): void => {
  if (el.getAttribute(name) !== v) el.setAttribute(name, v);
};
/** 해전 네 막이 함께 쓰는 계기: 원형 레이더·소나, 선체, 무장, 접촉, 깊이, 초읽기 */
export class NavalUi extends SkyUi {
  private readonly marks: HTMLElement[];
  protected override keepClear(): (Element | null)[] {
    return [...document.querySelectorAll('#stick, #touch > .naval-key')];
  }
  protected override keepTags(): (Element | null)[] {
    return [...this.hud.querySelectorAll('.card, .show:is(.msg, .warn, #navalop-radio)'), document.querySelector('#hud .sys')];
  }
  constructor() {
    super('navalop');
    const box = this.q('marks');
    box.innerHTML = '<div class="foe"><i></i><b></b></div>'.repeat(MARKS);
    this.marks = [...box.children] as HTMLElement[];
    // 소나에는 30도마다의 방위선과 거리 눈금, 퍼지는 물결과 반향이 더 있다
    const spokes = Array.from({ length: 12 }, (_, i) => `M${(Math.sin((i * Math.PI) / 6) * 8).toFixed(1)} ${(-Math.cos((i * Math.PI) / 6) * 8).toFixed(1)}L${(Math.sin((i * Math.PI) / 6) * EDGE).toFixed(1)} ${(-Math.cos((i * Math.PI) / 6) * EDGE).toFixed(1)}`).join('');
    const sonar = `<path class="spokes" d="${spokes}"/>${[1, 2, 3].map((i) => `<text class="rng" x="${(EDGE * i * 0.236 - 0.8).toFixed(1)}" y="${(EDGE * i * 0.236 + 1).toFixed(1)}"></text>`).join('')}<circle class="wave"/>${'<circle class="echo" r="3.400"/>'.repeat(ECHOES)}`;
    for (const id of ['naval-radar', 'naval-sonar']) this.part(id).querySelector('svg')!.innerHTML = `<circle r="${EDGE}"/><circle r="${EDGE * 0.66}"/><circle r="${EDGE / 3}"/><path class="grid" d="M0-${EDGE}V${EDGE}M-${EDGE} 0H${EDGE}"/><path class="beam" d="M0 0V-${EDGE}A${EDGE} ${EDGE} 0 0 1 ${(EDGE * 0.5).toFixed(1)}-${(EDGE * 0.866).toFixed(1)}Z"/>${id === 'naval-sonar' ? sonar : ''}${'<g class="dot"><path/><circle r="2.600"/></g>'.repeat(DOTS)}<path class="me" d="M0-6L4 5 0 3-4 5Z"/>`;
    this.part('naval-hull').innerHTML = '<div class="meter"><p><span></span><b></b></p><div class="bar"><i></i></div></div>'.repeat(LINES);
    this.part('naval-telegraph').innerHTML = `<p>${TELEGRAPH.map(({ name }) => `<span>${name}</span>`).join('')}</p><b></b><em></em>`;
    this.part('naval-weapon-card').innerHTML = '<p><span></span><b></b><span class="bar"><i></i></span></p>'.repeat(ARMS);
  }
  private part(id: string): HTMLElement {
    return this.hud.querySelector<HTMLElement>(`[data-testid="${id}"]`)!;
  }
  open(act: NavalAct): void {
    this.reset();
    this.hud.dataset.act = String(act);
  }
  pulse(): void {
    this.flash(this.part('naval-hull').firstElementChild as HTMLElement, 'hurt');
  }
  update(g: NavalGame, radio: Net<NavalCue, NavalVoice>, cam: THREE.PerspectiveCamera): void {
    const p = panelOf(g);
    this.hud.dataset.phase = g.phase;
    text(this.q('phase'), p.phase);
    text(this.q('goal'), g.failed ? '작전 실패' : p.goal);
    [...this.part('naval-hull').children].forEach((el, i) => this.meter(el as HTMLElement, p.meters[i]));
    const radar = p.scope.kind === 'radar';
    this.part('naval-radar').hidden = !radar;
    this.part('naval-sonar').hidden = radar;
    this.scope(this.part(radar ? 'naval-radar' : 'naval-sonar'), p.scope);
    [...this.part('naval-weapon-card').children].forEach((el, i) => {
      const a = p.arms[i];
      (el as HTMLElement).hidden = !a;
      if (!a) return;
      text(el.children[0]!, a.name);
      text(el.children[1]!, a.value);
      (el as HTMLElement).dataset.state = a.state;
      (el.children[2] as HTMLElement).hidden = a.k === null;
      if (a.k !== null) bar(el, a.k);
    });
    const c = this.part('naval-contact-card');
    c.dataset.state = p.contact.state;
    text(c.children[0]!, p.contact.name);
    text(c.children[1]!, p.contact.line);
    text(c.children[2]!, p.contact.note);
    bar(c, p.contact.k);
    const h = this.part('naval-telegraph');
    h.hidden = !p.helm;
    if (p.helm) {
      [...h.children[0]!.children].forEach((el, i) => el.classList.toggle('on', i === p.helm!.order));
      text(h.children[1]!, p.helm.line);
      text(h.children[2]!, p.helm.note);
      h.dataset.state = p.helm.state;
    }
    const d = this.part('naval-depth');
    d.hidden = !p.depth;
    if (p.depth) {
      text(d.querySelector('b')!, `${p.depth.m}m`);
      text(d.querySelector('span')!, p.depth.note);
      d.dataset.state = p.depth.state;
      d.style.setProperty('--at', clamp(p.depth.m / FLOOR, 0, 1).toFixed(3));
    }
    const n = this.part('naval-countdown');
    n.hidden = !p.count;
    if (p.count) {
      text(n.children[0]!, p.count.value);
      text(n.children[1]!, p.count.note);
      n.classList.toggle('hot', p.count.hot);
    }
    // 겨눔: 조준선은 화면 가운데에 있고, 앞질러 겨눌 고리와 떨어질 자리가 따라다닌다
    const ring = this.q('reticle');
    ring.classList.toggle('show', p.gauge !== null);
    (ring.querySelector('.gauge') as SVGElement).style.strokeDashoffset = String(RING * (1 - (p.gauge ?? 0)));
    ring.classList.toggle('lock', (p.gauge ?? 0) >= 1);
    this.pin(this.q('lead'), p.lead, cam, false);
    const fall = this.q('fall');
    if (this.pin(fall, p.fall?.at ?? null, cam, false)) text(fall.lastElementChild!, p.fall!.label);
    this.marks.forEach((el, i) => {
      const m = p.marks[i];
      this.pin(el, m?.at ?? null, cam, m?.kind !== 'foe', m?.kind === 'main' ? 40 : 30);
      el.className = `foe${el.classList.contains('show') ? ' show' : ''}${el.classList.contains('off') ? ' off' : ''} ${m?.kind ?? ''}${m && m.kind !== 'foe' ? ' main' : ''}`;
      if (m) text(el.lastElementChild!, m.label);
      const tag = el.lastElementChild as HTMLElement;
      tag.style.marginLeft = `${Math.max(0, 62 - this.pinX) - Math.max(0, this.pinX + 62 - innerWidth)}px`;
    });
    const alert = this.q('alert');
    const arrow = this.q('threat');
    alert.classList.toggle('show', !!p.threat);
    arrow.classList.toggle('show', !!p.threat);
    if (p.threat) {
      text(alert.lastElementChild!, p.threat.text);
      arrow.style.setProperty('--a', `${p.threat.a.toFixed(3)}rad`);
      arrow.style.setProperty('--k', clamp(1.25 - p.threat.eta / 14, 0.5, 1).toFixed(2));
      alert.classList.toggle('close', p.threat.eta < 4);
    }
    this.q('quarters').style.opacity = (p.lamp ?? 0).toFixed(2);
    const { now } = radio;
    const talk = this.q('radio');
    talk.classList.toggle('show', !!now);
    if (now) {
      talk.dataset.by = now.by;
      text(talk.children[1]!, NAVAL_VOICES[now.by]);
      text(talk.children[2]!, now.text);
    }
    this.clock(g.time);
  }
  private meter(el: HTMLElement, m: Meter | undefined): void {
    el.hidden = !m;
    if (!m) return;
    const [name, value] = el.firstElementChild!.children;
    text(name!, m.name);
    text(value!, m.value);
    el.classList.toggle('low', m.low);
    bar(el, m.k);
  }
  /** 뱃머리가 위인 원형 화면. 거리를 모르는 접촉은 방위선으로만 뜬다. */
  private scope(el: HTMLElement, { title, mode, dots, range, wave, echoes }: Panel['scope']): void {
    text(el.querySelector('b')!, title);
    el.dataset.mode = mode;
    el.querySelectorAll('.rng').forEach((t, i) => text(t, range ? String((range * (i + 1)) / 3) : ''));
    const ring = el.querySelector<SVGElement>('.wave');
    if (ring) {
      set(ring, 'r', ((wave ?? 0) * EDGE).toFixed(1));
      ring.style.opacity = wave == null ? '0' : (1 - wave * 0.7).toFixed(2);
    }
    // 반향: 물결이 닿은 자리에서 번쩍였다가 서서히 꺼진다
    el.querySelectorAll<SVGElement>('.echo').forEach((c, i) => {
      const e = echoes?.[i];
      c.style.opacity = e ? (e.glow ** 1.5).toFixed(2) : '0';
      if (!e) return;
      set(c, 'data-kind', e.kind);
      set(c, 'transform', `translate(${(Math.sin(e.a) * e.k * EDGE).toFixed(1)} ${(-Math.cos(e.a) * e.k * EDGE).toFixed(1)}) scale(${(1 + Math.max(0, e.glow - 0.9) * 8).toFixed(2)})`);
    });
    el.querySelectorAll<SVGGElement>('.dot').forEach((g, i) => {
      const d = dots[i];
      g.style.display = d ? '' : 'none';
      if (!d) return;
      const r = (d.k ?? 1) * EDGE;
      const [x, y] = [Math.sin(d.a) * r, -Math.cos(d.a) * r];
      set(g, 'data-kind', d.kind);
      set(g.firstElementChild!, 'd', d.k === null ? `M0 0L${x.toFixed(1)} ${y.toFixed(1)}` : '');
      set(g.lastElementChild!, 'transform', `translate(${x.toFixed(1)} ${y.toFixed(1)})`);
      g.classList.toggle('line', d.k === null);
    });
  }
}

/* ---------- 카드 ---------- */
type Stats = Readonly<Record<string, number>>;
const time = (v: number): string => `${Math.floor(v / 60)}분 ${String(Math.floor(v % 60)).padStart(2, '0')}초`;
const pct = (v: number): string => `${Math.round(v * 100)}%`;
/** 막마다 결과 카드에 적는 줄 */
const ROWS: Readonly<Record<NavalAct, readonly (readonly [name: string, say: (r: Stats) => string])[]>> = {
  1: [['격침', (r) => `${r.sunk}척`], ['주포 명중률', (r) => pct(r.accuracy!)], ['미사일 명중', (r) => `${r.struck}/${r.missiles}`], ['요격', (r) => `${r.downed}발`], ['채프 기만', (r) => `${r.decoyed}발`], ['피격', (r) => `${r.hurt}회`], ['응급수리', (r) => `${r.repairs}회`], ['남은 선체', (r) => `${r.hp}%`], ['침수', (r) => `${r.flood}%`], ['소요 시간', (r) => time(r.sec!)]],
  2: [['격침', (r) => `${r.sunk}척`], ['지킨 수송선', (r) => `${r.saved}척`], ['어뢰', (r) => `${r.torps}발`], ['폭뢰', (r) => `${r.racks}회`], ['능동 소나', (r) => `${r.pings}회`], ['헬기 청음', (r) => `${r.dips}회`], ['어뢰 기만', (r) => `${r.lured}발`], ['어뢰 요격', (r) => `${r.stopped}발`], ['선단 회피', (r) => `${r.evades}회`], ['남은 선체', (r) => `${r.hp}%`], ['소요 시간', (r) => time(r.sec!)]],
  3: [['정체 확인', (r) => pct(r.scan!)], ['발각', (r) => `${r.caught}회`], ['최고 발각', (r) => `${r.peak}%`], ['격침', (r) => `${r.sunk}척`], ['긴급잠항', (r) => `${r.crashes}회`], ['능동 소나', (r) => `${r.pings}회`], ['남은 전지', (r) => `${r.battery}%`], ['남은 선체', (r) => `${r.hp}%`], ['소요 시간', (r) => time(r.sec!)]],
  4: [['물속 저지', (r) => `${r.tubes}문`], ['하늘 요격', (r) => `${r.killed}발`], ['어뢰', (r) => `${r.torps}발`], ['번개창', (r) => `${r.spears}발`], ['남은 선체', (r) => `${r.hp}%`], ['소요 시간', (r) => time(r.sec!)]],
};
export const navalStats = (act: NavalAct, r: Stats): string => ROWS[act].map(([name, say]) => `<div><dt>${name}</dt><dd>${say(r)}</dd></div>`).join('');
/** 현대전 탭 맨 위의 「현대전 · 해전」 네 칸 */
export const navalOpList = (): string => `<section class="ops carrier naval" data-testid="naval-ops"><h3>현대전 · 해전</h3><p>${NAVAL_TITLE} — 이어지는 네 막, 한 막 2~4분. 아무 막이나 바로 시작하고 기록은 남기지 않습니다.</p><ol class="stages">${NAVAL_OPS.map((o) => `<li><button type="button" data-op="${o.id}" data-status="beta" data-testid="${o.id}">
          <span class="no">${o.no}<em>${o.span}</em></span>
          <b>${o.title}</b><small>${o.place}</small>
          <span class="about">${o.about}</span>
        </button></li>`).join('')}</ol></section>`;

export interface NavalHooks {
  tap(): void;
  /** 브리핑에서 출격 */
  go(): void;
  retry(): void;
  next(): void;
  /** 창이 덮였다. 스스로 넘어가는 중인지는 부른 쪽이 가린다. */
  leave(from: 'brief' | 'result'): void;
}
/** 막 사이의 브리핑과 결과 카드 */
export class NavalSheet {
  readonly brief = $<HTMLDialogElement>('naval-brief');
  readonly result = $<HTMLDialogElement>('naval-result');

  constructor(hooks: NavalHooks) {
    const on = (id: string, run: () => void): void =>
      $(id).addEventListener('click', () => {
        hooks.tap();
        run();
      });
    on('naval-go', hooks.go);
    on('naval-retry', hooks.retry);
    on('naval-next', hooks.next);
    on('naval-back', () => this.brief.close());
    on('naval-quit', () => this.result.close());
    this.brief.addEventListener('close', () => hooks.leave('brief'));
    this.result.addEventListener('close', () => hooks.leave('result'));
  }
  private open(d: HTMLDialogElement, focus: string): void {
    this.close();
    if (!d.open) d.showModal();
    d.querySelector('.pages')!.scrollTop = 0;
    $(focus).focus();
  }
  openBrief(act: NavalAct): void {
    const o = navalOf(act);
    this.brief.querySelector('.kicker')!.textContent = `현대전 · ${o.no}`;
    $('naval-brief-title').textContent = o.title;
    this.brief.querySelector('.pages')!.innerHTML = `<p class="lead">${o.place}</p>${o.brief.map((p) => `<p>${p}</p>`).join('')}<p class="goal" data-testid="naval-brief-goal"><b>목표</b> ${o.goal}</p>`;
    this.open(this.brief, 'naval-go');
  }
  openResult(act: NavalAct, won: boolean, why: string | null, stats: string): void {
    const o = navalOf(act);
    const next = won ? nextNaval(act) : null;
    const { result } = this;
    result.dataset.won = String(won);
    result.querySelector('.kicker')!.textContent = `현대전 · ${o.no}`;
    $('naval-result-title').textContent = won ? (next ? `${o.title} 완료` : `${NAVAL_TITLE} 작전 성공`) : '작전 실패';
    result.querySelector('.pages')!.innerHTML = `<p class="lead">${won ? o.win : o.lose[why ?? 'hull'] ?? o.lose.hull}</p><section class="record"><dl class="stats" data-testid="naval-stats">${stats}</dl></section>`;
    $('naval-next').hidden = !next;
    $('naval-next').textContent = next ? `다음 막 · ${navalOf(next).title}` : '';
    $('naval-retry').classList.toggle('main', !next);
    this.open(result, next ? 'naval-next' : 'naval-retry');
  }
  close(): void {
    for (const d of [this.brief, this.result]) if (d.open) d.close();
  }
}
