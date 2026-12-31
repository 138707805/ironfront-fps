import type * as THREE from 'three';
import type { AirDefense } from '../core/airdef';
import { AIR_OP, AIR_VOICES, airStats, panelOf, SCOPE, type AirCue, type AirPanel, type AirVoice } from '../core/airdefop';
import type { Net } from '../core/modernradio';
import { SkyUi, bar, text } from './missions';

const $ = <T extends HTMLElement>(id: string): T => document.getElementById(id) as T;
const MARKS = 7;
/** 조준선 고리의 둘레와 레이더의 바깥 반지름 */
const RING = 2 * Math.PI * 44;
const EDGE = 44;
const set = (el: Element, name: string, v: string): void => {
  if (el.getAttribute(name) !== v) el.setAttribute(name, v);
};

/** 도시 방공망의 계기: 방호율과 구역, 레이더, 세 체계, 겨눈 위협, 무전 */
export class AirDefUi extends SkyUi {
  private readonly marks: HTMLElement[];
  protected override keepClear(): (Element | null)[] {
    return [...document.querySelectorAll('#touch > .air-key')];
  }
  protected override keepTags(): (Element | null)[] {
    return [...this.hud.querySelectorAll('.card, .show:is(.msg, .warn, #airdef-radio)'), document.querySelector('#hud .sys')];
  }
  constructor() {
    super('airdef');
    const box = this.q('marks');
    box.innerHTML = '<div class="foe"><i></i><b></b></div>'.repeat(MARKS);
    this.marks = [...box.children] as HTMLElement[];
    this.q('radar').querySelector('svg')!.innerHTML = `<circle r="${EDGE}"/><circle r="${EDGE * 0.66}"/><circle r="${EDGE / 3}"/><path class="cone" d="M0 0L-20-39A44 44 0 0 1 20-39Z"/>${'<g class="dot"><circle r="2.800"/><path d="M0-5L4 3H-4Z"/></g>'.repeat(SCOPE.dots)}<path class="me" d="M0-5L4 4H-4Z"/>`;
    this.q('systems').innerHTML = '<p><span></span><b></b><span class="bar"><i></i></span></p>'.repeat(3);
    this.q('zones').innerHTML = '<span><i></i><em></em></span>'.repeat(3);
  }
  /** 도시가 맞았다: 방호율 칸이 붉게 깜빡인다 */
  pulse(): void {
    this.blink('guard');
  }
  update(g: AirDefense, radio: Net<AirCue, AirVoice>, cam: THREE.PerspectiveCamera): void {
    const p = panelOf(g);
    this.hud.dataset.mode = g.mode;
    text(this.q('phase'), p.phase);
    text(this.q('goal'), p.goal);
    text(this.q('left'), p.left);
    const guard = this.q('guard');
    text(guard.querySelector('b')!, p.guard.value);
    text(this.q('city'), p.city);
    guard.classList.toggle('low', p.guard.low);
    bar(guard, p.guard.k);
    [...this.q('zones').children].forEach((el, i) => {
      const z = p.zones[i]!;
      text(el.lastElementChild!, z.name);
      (el as HTMLElement).style.setProperty('--k', z.k.toFixed(2));
      el.classList.toggle('low', z.k < 0.6);
    });
    this.scope(p);
    [...this.q('systems').children].forEach((el, i) => {
      const a = p.arms[i]!;
      text(el.children[0]!, a.name);
      text(el.children[1]!, a.value);
      set(el, 'data-state', a.state);
      el.classList.toggle('on', a.on);
      bar(el, a.k);
      // 모바일 단추도 지금 앉은 체계와 남은 탄을 보인다
      const key = $(`t-air-${a.id}`);
      set(key, 'aria-pressed', String(a.on));
      text(key.querySelector('em')!, a.value);
    });
    const f = this.q('focus');
    f.classList.toggle('none', !p.focus);
    text(f.children[0]!, p.focus?.name ?? '표적 없음');
    text(f.children[1]!, p.focus?.line ?? '');
    text(f.children[2]!, p.focus?.note ?? '');
    bar(f, p.focus?.k ?? 0);
    const ring = this.q('reticle');
    ring.classList.toggle('show', !!p.gauge && !g.over);
    if (p.gauge) {
      (ring.querySelector('.gauge') as SVGElement).style.strokeDashoffset = (RING * (1 - p.gauge.k)).toFixed(1);
      ring.classList.toggle('lock', p.gauge.lock);
    }
    this.pin(this.q('lead'), g.over ? null : p.lead, cam, false);
    this.marks.forEach((el, i) => {
      const m = g.over ? undefined : p.marks[i];
      this.pin(el, m?.at ?? null, cam, !!m?.danger, m?.danger ? 40 : 28);
      el.classList.toggle('danger', !!m?.danger);
      if (m) text(el.lastElementChild!, m.label);
    });
    const alert = this.q('alert');
    alert.classList.toggle('show', !!p.alert && !g.over);
    if (p.alert) text(alert.lastElementChild!, p.alert);
    const { now } = radio;
    const talk = this.q('radio');
    talk.classList.toggle('show', !!now);
    if (now) {
      set(talk, 'data-by', now.by);
      text(talk.children[0]!, AIR_VOICES[now.by]);
      text(talk.children[1]!, now.text);
    }
    this.clock(g.time);
  }
  /** 보는 쪽이 위인 레이더. 세모는 높이 떠 있는 것이다. */
  private scope(p: AirPanel): void {
    this.q('radar').querySelectorAll<SVGGElement>('.dot').forEach((g, i) => {
      const d = p.dots[i];
      g.style.display = d ? '' : 'none';
      if (!d) return;
      set(g, 'data-kind', d.kind);
      g.classList.toggle('high', d.high);
      set(g, 'transform', `translate(${(Math.sin(d.a) * d.k * EDGE).toFixed(1)} ${(-Math.cos(d.a) * d.k * EDGE).toFixed(1)})`);
    });
  }
}

/* ---------- 카드 ---------- */
/** 현대전 탭 맨 위의 「현대전 · 도시 방공」 한 칸 */
export const airDefOpList = (): string => `<section class="ops carrier airdef" data-testid="airdef-ops"><h3>현대전 · 도시 방공</h3><p>복합 공습에서 도시를 지키는 한 판, ${AIR_OP.span}. 기록은 남기지 않습니다.</p><ol class="stages"><li><button type="button" data-op="${AIR_OP.id}" data-status="beta" data-testid="${AIR_OP.id}">
          <span class="no">${AIR_OP.no}<em>${AIR_OP.span}</em></span>
          <b>${AIR_OP.title}</b><small>${AIR_OP.place}</small>
          <span class="about">${AIR_OP.about}</span>
        </button></li></ol></section>`;

export interface AirSheetHooks {
  tap(): void;
  go(): void;
  retry(): void;
  /** 창이 덮였다. 스스로 넘어가는 중인지는 부른 쪽이 가린다. */
  leave(from: 'brief' | 'result'): void;
}
/** 브리핑과 결과 카드 */
export class AirDefSheet {
  readonly brief = $<HTMLDialogElement>('airdef-brief');
  readonly result = $<HTMLDialogElement>('airdef-result');

  constructor(hooks: AirSheetHooks) {
    const on = (id: string, run: () => void): void =>
      $(id).addEventListener('click', () => {
        hooks.tap();
        run();
      });
    on('airdef-go', hooks.go);
    on('airdef-retry', hooks.retry);
    on('airdef-back', () => this.brief.close());
    on('airdef-quit', () => this.result.close());
    this.brief.addEventListener('close', () => hooks.leave('brief'));
    this.result.addEventListener('close', () => hooks.leave('result'));
    this.brief.querySelector('.pages')!.innerHTML = `<p class="lead">${AIR_OP.place}</p>${AIR_OP.brief.map((p) => `<p>${p}</p>`).join('')}<p class="goal" data-testid="airdef-brief-goal"><b>목표</b> ${AIR_OP.goal}</p>`;
    $('airdef-brief-title').textContent = AIR_OP.title;
  }
  private open(d: HTMLDialogElement, focus: string): void {
    this.close();
    if (!d.open) d.showModal();
    d.querySelector('.pages')!.scrollTop = 0;
    $(focus).focus();
  }
  openBrief(): void {
    this.open(this.brief, 'airdef-go');
  }
  openResult(won: boolean, r: ReturnType<AirDefense['record']>): void {
    const { result } = this;
    result.dataset.won = String(won);
    $('airdef-result-title').textContent = won ? `도시 방호 성공 · ${r.grade}등급` : '도시 방호 실패';
    result.querySelector('.pages')!.innerHTML = `<p class="lead" data-testid="airdef-why">${won ? AIR_OP.win : AIR_OP.lose}</p><section class="record"><dl class="stats" data-testid="airdef-stats">${airStats(r, won).map(([name, v]) => `<div><dt>${name}</dt><dd>${v}</dd></div>`).join('')}</dl></section>`;
    this.open(result, 'airdef-retry');
  }
  close(): void {
    for (const d of [this.brief, this.result]) if (d.open) d.close();
  }
}
