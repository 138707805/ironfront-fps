import * as THREE from 'three';
import type { Briefing } from '../core/briefing';
import type { Report } from '../core/ending';
import { POINT_DEFS } from '../core/layout';
import type { Toast } from '../core/radio';
import { WEAPON_ORDER, WEAPONS } from '../core/weapons';
import { ARMORY, BRIEFING, CODEX_TABS, FACTIONS, NOVA, OVERVIEW, PLACES, SQUADS, weaponSpec, type CodexTab, type Member } from '../story';

const $ = <T extends HTMLElement>(id: string): T => document.getElementById(id) as T;
const v = new THREE.Vector3();
const badge = (name: string, team = 'ally'): string => `<b class="badge" data-team="${team}">${name}</b>`;

/** 브리핑 자막, 무전 토스트, 작전 기록, 엔딩 리포트의 화면. 글은 모두 story.ts에서 온다. */
export class StoryUi {
  tab: CodexTab = 'ops';
  private readonly box = $('briefing');
  private readonly toastEl = $('radio');
  private readonly codex = $<HTMLDialogElement>('codex');
  private readonly tags: HTMLElement[];
  private cut = -1;
  private shown: Toast | null = null;

  constructor() {
    this.box.querySelector('.badge')!.textContent = NOVA.callsign;
    this.box.querySelector('.cuts')!.innerHTML = BRIEFING.map(() => '<i><u></u></i>').join('');
    $('brief-points').innerHTML = PLACES.map((p) => `<div><b>${p.id}</b>${p.name}</div>`).join('');
    this.tags = [...$('brief-points').children] as HTMLElement[];
    this.buildCodex();
  }

  /* ---------- 브리핑 ---------- */
  resetBriefing(): void {
    this.cut = -1;
  }
  /** 컷이 바뀌었는지, 글자가 새로 찍혔는지 알려 준다 (소리용) */
  briefing(b: Briefing, cam: THREE.PerspectiveCamera): { cut: boolean; key: boolean } {
    const { cut, k } = b.at();
    const turned = cut !== this.cut;
    const line = this.box.querySelector<HTMLElement>('[data-testid="briefing-subtitle"]')!;
    if (turned) {
      this.cut = cut;
      this.box.dataset.cut = String(cut + 1);
      this.box.querySelector('small')!.textContent = BRIEFING[cut]!.title;
      this.box.querySelector('.sr')!.textContent = `${NOVA.callsign}: ${BRIEFING[cut]!.text}`;
      line.textContent = '';
    }
    const typed = b.typed();
    const key = typed.length > line.textContent!.length && typed.at(-1) !== ' ';
    if (line.textContent !== typed) line.textContent = typed;
    this.box.querySelectorAll<HTMLElement>('.cuts u').forEach((el, i) => {
      el.style.transform = `scaleX(${i < cut ? 1 : i > cut ? 0 : k.toFixed(3)})`;
    });
    // 두 번째 컷: 거점 이름표가 실제 위치 위에 뜬다
    this.tags.forEach((el, i) => {
      const q = POINT_DEFS[i]!;
      v.set(q.x, q.y + 11, q.z).project(cam);
      el.style.opacity = cut === 1 && v.z < 1 && Math.abs(v.x) < 1.1 ? '1' : '0';
      el.style.transform = `translate(${((v.x * 0.5 + 0.5) * innerWidth).toFixed(1)}px, ${((-v.y * 0.5 + 0.5) * innerHeight).toFixed(1)}px) translate(-50%, -100%)`;
    });
    return { cut: turned, key };
  }

  /* ---------- 무전 ---------- */
  toast(t: Toast | null): void {
    if (t === this.shown) return;
    this.shown = t;
    const el = this.toastEl;
    el.classList.toggle('show', !!t);
    if (!t) return;
    const [who, line] = el.children as unknown as [HTMLElement, HTMLElement];
    who.textContent = t.by;
    who.dataset.team = t.team;
    line.textContent = t.text;
  }

  /* ---------- 작전 기록 ---------- */
  get codexOpen(): boolean {
    return this.codex.open;
  }
  openCodex(tab: CodexTab = this.tab): void {
    this.select(tab);
    // 네이티브 dialog가 초점 가두기, Esc 닫기, 닫은 뒤 초점 되돌리기를 맡는다
    if (!this.codex.open) this.codex.showModal();
  }
  closeCodex(): void {
    this.codex.close();
  }
  private select(tab: CodexTab): void {
    this.tab = tab;
    for (const el of this.codex.querySelectorAll<HTMLElement>('[role="tab"]')) {
      const on = el.dataset.tab === tab;
      el.setAttribute('aria-selected', String(on));
      el.tabIndex = on ? 0 : -1;
    }
    for (const el of this.codex.querySelectorAll<HTMLElement>('[role="tabpanel"]')) el.hidden = el.dataset.tab !== tab;
    this.codex.querySelector('.pages')!.scrollTop = 0;
  }
  private buildCodex(): void {
    const { codex } = this;
    const member = (m: Member, team: string): string =>
      `<li>${badge(m.callsign, team)}<span>${m.elite ? '정예 ' : ''}${m.role}${m.gun ? ` · ${WEAPONS[m.gun].name}` : ''}</span><p>${m.bio}</p></li>`;
    const pages: Record<CodexTab, string> = {
      ops: `${OVERVIEW.map((p) => `<p>${p}</p>`).join('')}<ul class="cards">${PLACES.map((p) => `<li><h4><b>${p.id}</b>${p.name}<small>${p.role}</small></h4><p>${p.about}</p></li>`).join('')}</ul>`,
      factions: FACTIONS.map((f) => `<section data-team="${f.team}"><h3>${f.name} <small>${f.en}</small></h3><p>${f.about}</p><ul class="roster">${[...(f.lead ? [f.lead] : []), ...SQUADS[f.team]].map((m) => member(m, f.team)).join('')}</ul></section>`).join(''),
      weapons: `<ul class="cards">${WEAPON_ORDER.map((id) => `<li><h4>${WEAPONS[id].name} ${WEAPONS[id].label}<small>${ARMORY[id].role}</small></h4><p class="idea">${ARMORY[id].idea}</p><p>${ARMORY[id].about}</p><p class="spec">${weaponSpec(id)}</p></li>`).join('')}</ul>`,
    };
    codex.querySelector('.tabs')!.innerHTML = CODEX_TABS.map((t) => `<button type="button" role="tab" id="codex-tab-${t.id}" data-tab="${t.id}" data-testid="codex-tab-${t.id}" aria-controls="codex-${t.id}">${t.label}</button>`).join('');
    codex.querySelector('.pages')!.innerHTML = CODEX_TABS.map((t) => `<div role="tabpanel" class="${t.id}" id="codex-${t.id}" data-tab="${t.id}" data-testid="codex-${t.id}" aria-labelledby="codex-tab-${t.id}">${pages[t.id]}</div>`).join('');
    const tabs = [...codex.querySelectorAll<HTMLElement>('[role="tab"]')];
    tabs.forEach((el, i) => {
      el.addEventListener('click', () => this.select(CODEX_TABS[i]!.id));
      el.addEventListener('keydown', (e) => {
        const step = e.code === 'ArrowRight' ? 1 : e.code === 'ArrowLeft' ? -1 : 0;
        if (!step) return;
        const to = (i + step + tabs.length) % tabs.length;
        this.select(CODEX_TABS[to]!.id);
        tabs[to]!.focus();
      });
    });
    $('codex-close').addEventListener('click', () => this.closeCodex());
    // 안쪽은 자식 요소가 받으므로, dialog 자신이 눌렸다면 배경이다
    codex.addEventListener('click', (e) => {
      if (e.target === codex) this.closeCodex();
    });
  }

  /* ---------- 엔딩 ---------- */
  ending(r: Report): void {
    $('end').dataset.win = String(r.win);
    $('end-title').textContent = r.win ? '승리' : '패배';
    $('end-ending').textContent = r.headline;
    $('end-epilogue').innerHTML = `${badge(r.epilogue.by)}<span>${r.epilogue.text}</span>`;
    $('end-stats').innerHTML = r.stats.map(([k, n]) => `<div><dt>${k}</dt><dd>${n}</dd></div>`).join('');
  }
}
