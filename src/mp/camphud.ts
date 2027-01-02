import { Vector3, type Camera } from 'three';
import { meets, type Box } from '../core/hudsafe';
import { fullscreen } from '../fullscreen';
import type { CampLink } from './camplink';
import type { MpClient, MpPlayer } from './client';

/** 막마다 다른 화면의 빈자리를 다시 찾는 간격(ms) */
const SEEK_MS = 400;
const GAP = 6;
/** 움직이거나 조준에 쓰는 것이라 자리를 차지하지 않는 것들 */
const LOOSE = '#markers, #foe-markers, #callouts, #crosshair, #hitmarker, #hitdir, #assist, #look, #score, #camp-hud, [id$="-marks"], .ways, .reticle, .lead, .lock-on, .hit, [id$="-reticle"], [id$="-hit"], [id$="-hurt"], canvas#view';
const FULL_ICON = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 3h7v2H5v5H3ZM14 3h7v7h-2V5h-5ZM3 14h2v5h5v2H3ZM19 14h2v7h-7v-2h5Z"/></svg>';
const at = new Vector3();

const make = (tag: string, id: string, html = '', extra = ''): HTMLElement => {
  const el = document.createElement(tag);
  Object.assign(el, { id, innerHTML: html, className: extra });
  el.dataset.testid = id;
  return el;
};
const text = (el: Element, s: string): void => void (el.textContent !== s && (el.textContent = s));
const show = (el: HTMLElement, on: boolean): void => void (el.hidden === on && (el.hidden = !on));

/** 지금 떠 있는 HUD 칸들의 자리. 화면을 덮는 껍데기는 그 속을 본다. */
function taken(root: Element | null, out: Box[] = []): Box[] {
  for (const el of root?.children ?? []) {
    if (el.matches(LOOSE) || !el.checkVisibility?.({ opacityProperty: true, visibilityProperty: true })) continue;
    const { left: x, top: y, width: w, height: h } = el.getBoundingClientRect();
    if (w * h > innerWidth * innerHeight * 0.3 || !w || !h) taken(el, out);
    else out.push({ x, y, w, h });
  }
  return out;
}

/** 함께 깨는 동안 얹는 칸: 동료의 이름표와 체력, 쓰러진 사람, 살리기 단추. 본편과 노르망디가 같이 쓴다. */
export class CampHud {
  private readonly root = make('div', 'camp-hud');
  private readonly team = make('ul', 'camp-team', '', 'part');
  private readonly names = make('div', 'camp-names');
  private readonly down = make('p', 'camp-down', '<b>쓰러졌습니다</b><span></span>', 'part');
  private readonly help = make('button', 'camp-revive', '<kbd>Z</kbd><b></b><span></span>', 'part btn main');
  private readonly note = make('p', 'camp-note', '', 'part');
  /** 전투 중의 전체 화면 단추. 본편에서는 2대2 화면의 것을 잠시 빌려 온다. */
  private readonly full: HTMLElement;
  private readonly home: HTMLElement | null;
  private soughtAt = -Infinity;
  private saidAt = -Infinity;

  constructor(private readonly client: MpClient, private readonly link: CampLink, private readonly revive: () => void, tap: () => void) {
    this.home = document.getElementById('mp-hud');
    this.full = document.getElementById('mp-fullscreen-battle') ?? make('button', 'mp-fullscreen-battle', FULL_ICON, 'part icon-btn');
    (this.full as HTMLButtonElement).type = 'button';
    fullscreen.bind(this.full, tap);
    for (const el of [this.down, this.note]) el.setAttribute('role', 'status');
    this.team.setAttribute('aria-label', '함께 싸우는 동료');
    this.names.setAttribute('aria-hidden', 'true');
    (this.help as HTMLButtonElement).type = 'button';
    this.root.append(this.names, this.team, this.down, this.help);
    this.root.hidden = true;
    document.body.append(this.root, this.note);
    this.note.setAttribute('popover', 'manual');
    // 손가락은 누르는 순간 살린다: 떼기를 기다리면 급한 때에 늦는다
    this.help.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      revive();
    });
    addEventListener('keydown', (e) => {
      if (e.code === 'KeyZ' && !e.repeat && !this.root.hidden) this.revive();
    });
  }

  hide(): void {
    show(this.root, false);
    this.hush();
    document.body.classList.remove('camp-coop');
    this.full.removeAttribute('style');
    this.home?.append(this.full);
  }
  /** 카드 위에도 보이는 한 줄 */
  say(s: string): void {
    text(this.note, s);
    this.saidAt = performance.now();
    if (!this.note.matches(':popover-open')) this.note.showPopover?.();
    setTimeout(() => performance.now() - this.saidAt > 2500 && this.hush(), 2600);
  }
  private hush(): void {
    if (this.note.matches(':popover-open')) this.note.hidePopover?.();
  }
  update(camera: Camera): void {
    const { client, link } = this;
    const live = link.on && client.room?.phase === 'playing';
    show(this.root, live);
    document.body.classList.toggle('camp-coop', link.on);
    if (this.full.parentElement !== this.root) this.root.append(this.full);
    if (!live) return;
    this.roster();
    this.tags(camera);
    const { info, fallen, felled } = link;
    show(this.down, felled);
    if (felled) {
      const left = info?.down?.left ?? 0;
      text(this.down.lastElementChild!, left > 0 ? `동료가 곁에서 살리면 일어섭니다 · ${Math.ceil(left)}초` : '다음 국면이 열리면 다시 일어섭니다');
    }
    const f = felled ? null : fallen;
    show(this.help, !!f);
    if (f) {
      text(this.help.children[1]!, f.near ? `${f.p.name} 살리기` : `${f.p.name} 쓰러짐`);
      text(this.help.lastElementChild!, f.near ? `${Math.ceil(f.left)}초` : `${Math.round(f.dist)}m · ${Math.ceil(f.left)}초`);
      this.help.dataset.near = String(f.near);
    }
    if (performance.now() - this.soughtAt > SEEK_MS) this.settle();
  }
  private roster(): void {
    const mates = this.link.others;
    while (this.team.children.length > mates.length) this.team.lastElementChild!.remove();
    mates.forEach((p, i) => {
      const li = this.team.children[i] ?? this.team.appendChild(Object.assign(document.createElement('li'), { innerHTML: '<b></b><i><u></u></i>' }));
      text(li.firstElementChild!, p.name);
      (li as HTMLElement).dataset.down = String(!p.alive);
      (li.querySelector('u') as HTMLElement).style.width = `${p.alive ? p.hp : 0}%`;
    });
    show(this.team, mates.length > 0);
  }
  private tags(camera: Camera): void {
    const party = this.link.party.filter((q): q is { p: MpPlayer; at: NonNullable<typeof q.at> } => !!q.at);
    while (this.names.children.length > party.length) this.names.lastElementChild!.remove();
    party.forEach(({ p, at: head }, i) => {
      const el = (this.names.children[i] ?? this.names.appendChild(document.createElement('b'))) as HTMLElement;
      at.set(head.x, head.y, head.z).project(camera);
      const seen = at.z < 1 && Math.abs(at.x) < 1 && Math.abs(at.y) < 1;
      show(el, seen);
      if (!seen) return;
      text(el, p.alive ? p.name : `✚ ${p.name}`);
      el.dataset.down = String(!p.alive);
      el.style.transform = `translate(-50%, -100%) translate(${(((at.x + 1) / 2) * innerWidth).toFixed(1)}px, ${(((1 - at.y) / 2) * innerHeight).toFixed(1)}px)`;
    });
  }
  /** 막과 화면마다 다른 HUD 사이에서 빈자리를 찾아 앉힌다. 지금 자리가 비어 있으면 그대로 둔다. */
  private settle(): void {
    this.soughtAt = performance.now();
    const boxes = [...taken(document.getElementById('hud')), ...taken(document.getElementById('touch'))];
    const [W, H] = [innerWidth, innerHeight];
    // 처치 기록은 늘었다 줄었다 한다. 가득 찬 만큼을 비워 두어야 단추가 따라 움직이지 않는다.
    const feed = document.getElementById('killfeed');
    if (feed) boxes.push({ x: W - 250, y: feed.getBoundingClientRect().top || 64, w: 250, h: 170 });
    const sys = document.querySelector('#hud .sys')?.getBoundingClientRect();
    for (const el of [this.full, this.down, this.help, this.team]) {
      const { width: w, height: h, left, top } = el.getBoundingClientRect();
      if (!w) continue;
      const free = (x: number, y: number): boolean => x >= 8 && y >= 8 && x + w <= W - 8 && y + h <= H - 8 && !boxes.some((b) => meets({ x, y, w, h }, b, GAP));
      let spot: [number, number] | undefined;
      if (el.dataset.set && free(left, top)) spot = [left, top];
      // 명단은 왼쪽 가장자리부터, 급한 칸은 조준선 바로 아래부터 찾는다
      const rows = Array.from({ length: Math.ceil(H / 10) }, (_, i) => i * 10 + 8);
      const order = el === this.team || el === this.full ? rows : rows.slice().sort((a, b) => Math.abs(a - H * 0.6) - Math.abs(b - H * 0.6));
      const cols = el === this.full ? [W - w - 8, 8] : el === this.team ? [8, W - w - 8, W * 0.25, W * 0.5] : [(W - w) / 2, W * 0.3 - w / 2, W * 0.7 - w / 2, 8, W - w - 8];
      if (el === this.full && sys && free(sys.left - w - GAP - 2, sys.top)) spot ??= [sys.left - w - GAP - 2, sys.top];
      for (const x of cols) spot ??= order.map((y): [number, number] => [x, y]).find(([a, b]) => free(a, b));
      spot ??= [cols[0]!, el === this.team ? H * 0.3 : H * 0.6];
      el.style.left = `${spot[0]}px`;
      el.style.top = `${spot[1]}px`;
      el.dataset.set = 'on';
      boxes.push({ x: spot[0], y: spot[1], w, h });
    }
  }
}
