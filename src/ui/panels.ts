import { ATTACHMENTS, fit, FITTABLE, type Attachment, type Fittable, type Fitting } from '../core/attachments';
import { DRONE_FULL, DRONE_TIME } from '../core/drone';
import { ENV_IDS, ENVIRONMENTS, type EnvId } from '../core/environment';
import { WIN_STREAK, winLabel } from '../core/feedback';
import type { Row, Scoreboard } from '../core/scoreboard';
import type { Sim } from '../core/sim';
import { ORDERS, orderText, STATE_TEXT } from '../core/squad';
import { THROWABLE_ORDER, THROWABLES, type ThrowableId } from '../core/throwables';
import { WEAPON_ORDER, WEAPONS } from '../core/weapons';
import { lob, svg } from './hud';
import { tap } from './tap';

const $ = <T extends HTMLElement>(id: string): T => document.getElementById(id) as T;
const all = (sel: string): NodeListOf<HTMLElement> => document.querySelectorAll<HTMLElement>(sel);
const label = (el: HTMLElement, s: string): void => {
  if (el.textContent !== s) el.textContent = s;
};
const BASE_FOV = 75;
const half = (deg: number): number => Math.tan((deg * Math.PI) / 360);

/** 부착물을 단 뒤의 실제 수치. 글과 어긋나지 않게 제원에서 만든다. */
function spec(id: Fittable, a: Attachment | null): string {
  const w = fit(id, a);
  return `${w.mag}/${w.reserve}발 · 재장전 ${w.reload.toFixed(1)}초 · 배율 ${(half(BASE_FOV) / half(w.adsFov)).toFixed(1)} · 총성 ${w.noise}m`;
}

export interface PanelHooks {
  order(o: (typeof ORDERS)[number]): void;
  attach(id: Fittable, a: Attachment | null): void;
  environment(id: EnvId): void;
  /** 터치의 무기 판과 지원 판 */
  weapon(slot: number): void;
  throwable(id: ThrowableId): void;
  drone(): void;
}

/** 분대 명령 패널, 드론·연승 표시, 점수판, 장비 설정 다이얼로그 */
export class Panels {
  private readonly squad = $('squad-panel');
  private readonly orders: HTMLElement[];
  private readonly arms = $('arms');
  private readonly board = $('scoreboard');
  private readonly sheet = $<HTMLDialogElement>('loadout');
  private run = 0;

  constructor(hooks: PanelHooks) {
    this.squad.innerHTML = `<h3>분대 명령 <small><kbd>X</kbd> 닫기</small></h3>${ORDERS.map((o, i) => `<button type="button" data-testid="squad-order-${o.id}" aria-pressed="false"><kbd>${i + 1}</kbd>${o.label}</button>`).join('')}<button id="t-drone" class="js-drone" type="button" data-testid="touch-drone"><span></span></button>`;
    this.orders = [...this.squad.querySelectorAll<HTMLElement>('[aria-pressed]')];
    this.orders.forEach((b, i) => tap(b, () => hooks.order(ORDERS[i]!)));
    tap($('t-drone'), () => hooks.drone());
    const item = (id: string, kind: string, pic: string, name: string): string => `<button type="button" class="${kind}" data-testid="arm-${id}" aria-pressed="false">${pic}<span>${name}</span><b></b></button>`;
    this.arms.innerHTML = WEAPON_ORDER.map((id) => item(id, 'gun', svg(id), WEAPONS[id].label)).join('') + THROWABLE_ORDER.map((id) => item(id, 'lob', lob(id), THROWABLES[id].label)).join('');
    this.arms.querySelectorAll<HTMLElement>('.gun').forEach((b, i) => tap(b, () => hooks.weapon(i)));
    this.arms.querySelectorAll<HTMLElement>('.lob').forEach((b, i) => tap(b, () => hooks.throwable(THROWABLE_ORDER[i]!)));
    this.buildLoadout(hooks);
  }

  /* ---------- 분대 명령 ---------- */
  get ordering(): boolean {
    return !this.squad.hidden;
  }
  showOrders(open: boolean): void {
    this.squad.hidden = !open;
    document.body.classList.toggle('ordering', open);
    for (const b of all('.js-squad')) b.setAttribute('aria-expanded', String(open));
  }

  /* ---------- 무기 고르기 (터치) ---------- */
  get arming(): boolean {
    return !this.arms.hidden;
  }
  showArms(open: boolean): void {
    this.arms.hidden = !open;
    document.body.classList.toggle('arming', open);
    $('t-swap').setAttribute('aria-expanded', String(open));
  }
  private stock(sim: Sim): void {
    const { loadout: g } = sim.player;
    const put = (b: HTMLElement, n: string, on: boolean, empty: boolean): void => {
      label(b.querySelector('b')!, n);
      b.setAttribute('aria-pressed', String(on));
      b.classList.toggle('empty', empty);
    };
    this.arms.querySelectorAll<HTMLElement>('.gun').forEach((b, i) => {
      const s = g.slots[i]!;
      put(b, `${s.mag}/${s.reserve}`, i === g.cur, !s.mag && !s.reserve);
    });
    this.arms.querySelectorAll<HTMLElement>('.lob').forEach((b, i) => {
      const id = THROWABLE_ORDER[i]!;
      put(b, String(sim.throwCounts[id]), id === sim.throwable, !sim.throwCounts[id]);
    });
  }

  /* ---------- 점수판 ---------- */
  get scoring(): boolean {
    return !this.board.hidden;
  }
  showBoard(open: boolean): void {
    this.board.hidden = !open;
    for (const b of all('.js-score')) b.setAttribute('aria-pressed', String(open));
  }
  fillBoard(s: Scoreboard): void {
    const table = (t: 'ally' | 'enemy', name: string, rows: Row[]): string =>
      `<table class="${t}" data-testid="scoreboard-${t}"><thead><tr><th>${name}</th><th>처치</th><th>사망</th></tr></thead><tbody>${rows
        .map((r) => `<tr class="${r.me ? 'me' : ''}${r.alive ? '' : ' down'}"><td>${r.name}</td><td>${r.kills}</td><td>${r.deaths}</td></tr>`).join('')}</tbody></table>`;
    const m = s.mine;
    const mine: [string, string | number][] = [
      ['처치', m.kills], ['사망', m.deaths], ['명중률', `${m.accuracy}%`], ['헤드샷', m.headshots], ['거점 점령', m.captures], ['거점 방어', m.defends], ['최고 연속', m.bestStreak],
    ];
    // 닫기 단추는 갱신할 때 다시 만들지 않는다. 누르는 도중에 사라지면 눌리지 않는다.
    this.board.firstElementChild!.innerHTML = `
      <header data-testid="scoreboard-points"><b class="ally">${s.tickets.ally}</b>${s.points.map((p) => `<span data-owner="${p.owner}">${p.id}<small>${p.contested ? '교전' : { ally: '아군', enemy: '적', neutral: '중립' }[p.owner]}</small></span>`).join('')}<b class="enemy">${s.tickets.enemy}</b></header>
      <div class="sides">${table('ally', '블루가드', s.ally)}${table('enemy', '아이언크라운', s.enemy)}</div>
      <section data-testid="scoreboard-mine"><h3>내 전투 기록</h3><dl>${mine.map(([k, v]) => `<div><dt>${k}</dt><dd>${v}</dd></div>`).join('')}</dl></section>
      <section data-testid="scoreboard-squad"><h3>분대원</h3><ul>${s.squad.map((q) => `<li data-state="${q.state}">${q.callsign}<small>${STATE_TEXT[q.state]}</small></li>`).join('')}</ul></section>`;
  }

  /* ---------- 장비 설정 ---------- */
  get equipping(): boolean {
    return this.sheet.open;
  }
  openLoadout(): void {
    if (!this.sheet.open) this.sheet.showModal();
  }
  closeLoadout(): void {
    this.sheet.close();
  }
  showChoice(f: Fitting, env: EnvId): void {
    for (const b of this.sheet.querySelectorAll<HTMLElement>('[data-weapon]')) b.setAttribute('aria-pressed', String((f[b.dataset.weapon as Fittable] ?? 'none') === b.dataset.pick));
    for (const b of this.sheet.querySelectorAll<HTMLElement>('[data-env]')) b.setAttribute('aria-pressed', String(b.dataset.env === env));
  }
  private buildLoadout(hooks: PanelHooks): void {
    const { sheet } = this;
    sheet.querySelector('.tabs')!.innerHTML = FITTABLE.map((id) => `<button type="button" role="tab" id="loadout-tab-${id}" data-testid="loadout-tab-${id}" aria-controls="loadout-${id}">${WEAPONS[id].name} <small>${WEAPONS[id].label}</small></button>`).join('');
    const option = (id: Fittable): string => ATTACHMENTS.map((a) => {
      const pick = a.id ?? 'none';
      return `<button type="button" class="option" data-testid="loadout-${id}-${pick}" data-weapon="${id}" data-pick="${pick}"><b>${a.label}</b><span>${a.about}</span><small>${spec(id, a.id)}</small></button>`;
    }).join('');
    sheet.querySelector('.pages')!.innerHTML = `
      ${FITTABLE.map((id) => `<div role="tabpanel" class="options" id="loadout-${id}" aria-labelledby="loadout-tab-${id}">${option(id)}</div>`).join('')}
      <p class="note">고른 부착물은 다음 배치나 새 매치부터 달립니다.</p>
      <h3>전장 환경</h3>
      <div class="envs">${ENV_IDS.map((id) => `<button type="button" class="option" data-testid="env-preset-${id}" data-env="${id}"><i class="swatch ${id}"></i><b>${ENVIRONMENTS[id].label}</b><span>${ENVIRONMENTS[id].about}</span></button>`).join('')}</div>`;
    const tabs = [...sheet.querySelectorAll<HTMLElement>('[role="tab"]')];
    const select = (i: number): void => tabs.forEach((t, k) => {
      t.setAttribute('aria-selected', String(k === i));
      t.tabIndex = k === i ? 0 : -1;
      $(`loadout-${FITTABLE[k]!}`).hidden = k !== i;
    });
    tabs.forEach((t, i) => {
      t.addEventListener('click', () => select(i));
      t.addEventListener('keydown', (e) => {
        const step = e.code === 'ArrowRight' ? 1 : e.code === 'ArrowLeft' ? -1 : 0;
        if (!step) return;
        const to = (i + step + tabs.length) % tabs.length;
        select(to);
        tabs[to]!.focus();
      });
    });
    select(0);
    for (const b of sheet.querySelectorAll<HTMLElement>('[data-weapon]')) {
      const a = ATTACHMENTS.find((q) => (q.id ?? 'none') === b.dataset.pick)!.id;
      b.addEventListener('click', () => hooks.attach(b.dataset.weapon as Fittable, a));
    }
    for (const b of sheet.querySelectorAll<HTMLElement>('[data-env]')) b.addEventListener('click', () => hooks.environment(b.dataset.env as EnvId));
    $('loadout-close').addEventListener('click', () => this.closeLoadout());
    // 안쪽은 자식 요소가 받으므로, dialog 자신이 눌렸다면 배경이다
    sheet.addEventListener('click', (e) => {
      if (e.target === sheet) this.closeLoadout();
    });
  }

  /* ---------- 매 프레임 ---------- */
  update(sim: Sim): void {
    if (this.arming) this.stock(sim);
    const { order, drone } = sim;
    const text = order ? orderText(order) : '분대 명령';
    label($('hud-squad').querySelector('span')!, text);
    $('t-squad').dataset.order = order ? text : '';
    this.orders.forEach((b, i) => {
      const o = ORDERS[i]!;
      b.setAttribute('aria-pressed', String(!!order && order.type === o.type && (o.type !== 'attack' || order.point === o.point)));
    });

    const state = drone.active ? 'active' : drone.ready ? 'ready' : 'charging';
    for (const b of all('.js-drone')) {
      if (b.dataset.state !== state || b.dataset.charge !== String(drone.charge)) {
        b.dataset.state = state;
        b.dataset.charge = String(drone.charge);
        b.setAttribute('aria-label', `정찰 드론 ${state === 'ready' ? '호출 가능' : state === 'active' ? '정찰 중' : `충전 ${drone.charge}/${DRONE_FULL}`}`);
      }
    }
    // 지원 단추는 드론을 부를 수 있을 때 켜진다
    $('t-squad').classList.toggle('ready', state === 'ready');
    label($('t-drone').firstElementChild as HTMLElement, state === 'active' ? '정찰 중' : state === 'ready' ? '정찰 드론' : `드론 ${drone.charge}/${DRONE_FULL}`);
    const box = $('drone-hud');
    box.classList.toggle('show', drone.active);
    if (drone.active) {
      label(box.querySelector('span')!, `정찰 드론 ${drone.remaining.toFixed(1)}s`);
      box.querySelector('i')!.style.transform = `scaleX(${(drone.remaining / DRONE_TIME).toFixed(3)})`;
    }

    if (sim.run === this.run) return;
    const up = sim.run > this.run && sim.run % WIN_STREAK === 0;
    this.run = sim.run;
    const badge = $('winstreak');
    label(badge, winLabel(sim.run) && `${winLabel(sim.run)} ${sim.run}`);
    badge.classList.toggle('show', sim.run >= WIN_STREAK);
    if (!up) return;
    badge.classList.remove('pop');
    void badge.offsetWidth;
    badge.classList.add('pop');
  }
}
