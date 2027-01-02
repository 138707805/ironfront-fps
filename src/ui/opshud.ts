import { SHIELD, type Shield } from '../core/shield';
import type { Blackout } from '../core/blackout';
import { HALO, verdictOf } from '../core/halo';
import { wrapAngle, yawTo } from '../core/math';
import type { HeloState, MountainOp, MountPhase } from '../core/mountain';
import { workNames, workSteps, type PlantMotion } from '../core/plantmotion';
import { STAGE_NAME } from '../core/raid';
import type { Sim } from '../core/sim';
import type { Guideway } from '../core/guideway';
import { SITE } from '../core/mountmap';
import { OffZone } from '../core/offzone';
import { bar, text } from './missions';

/** 새 작전들의 HUD 조각. 틀(index.html)에 적어 둔 칸을 채우기만 한다. */
const q = (id: string): HTMLElement => document.querySelector<HTMLElement>(`[data-testid="${id}"]`)!;
const press = (el: HTMLElement, on: boolean): void => {
  if (el.getAttribute('aria-pressed') !== String(on)) el.setAttribute('aria-pressed', String(on));
};

/** 「낙탄 예상 3.2초 · 12m」 */
export const impactText = ({ eta, dist }: { eta: number; dist: number }): string => `낙탄 예상 ${eta.toFixed(1)}초 · ${Math.round(dist)}m`;
/** 지금 철우산으로 할 일 한 줄 */
export function shieldHint(s: Shield, touch: boolean): string {
  if (!s.ammo) return '재장전 중 — 엄폐하세요';
  if (s.up.length >= SHIELD.tubes) return '교전 중';
  if (s.next) return s.auto ? '자동 교전 중' : touch ? '철우산 단추로 요격' : 'R 눌러 요격';
  return touch ? '포탄을 기다리는 중' : 'R 발사 · T 자동 전환';
}

/** 「철우산」의 칸: 레이더 화면, 낙탄 예상 목록, 남은 요격 미사일 */
export class ShieldUi {
  private readonly radar = q('defense-radar');
  private readonly blips = [...this.radar.querySelectorAll('.blip')];
  private readonly rows = [...q('defense-impact').children] as HTMLElement[];
  private readonly shield = q('defense-shield');
  private readonly ammo = q('defense-shield-ammo');
  private readonly auto = q('defense-shield-auto');
  private readonly hint = q('defense-shield-hint');
  private readonly keys = [q('touch-defense-shield'), q('touch-defense-auto')] as const;

  update(s: Shield, touch: boolean): void {
    const { incoming, up } = s;
    this.radar.classList.toggle('hot', incoming.length > 0);
    this.blips.forEach((el, i) => {
      const at = incoming[i];
      el.toggleAttribute('hidden', !at);
      // 가운데가 진지다. 가까이 떨어질수록 붉은 점이 가운데로 온다.
      if (at) el.setAttribute('transform', `translate(${(at.x * 0.62).toFixed(1)} ${(at.z * 0.62).toFixed(1)})`);
    });
    this.rows.forEach((el, i) => {
      const at = incoming[i];
      el.classList.toggle('show', !!at);
      text(el, at ? impactText(at) : '');
      el.classList.toggle('close', !!at && at.dist < 17);
      el.classList.toggle('held', !!at && up.some((m) => m.target === at.id));
    });
    text(this.ammo, `${s.ammo}/${SHIELD.max}`);
    bar(this.shield, s.ammo / SHIELD.max);
    text(this.auto, s.auto ? '자동' : '수동');
    this.auto.dataset.on = String(s.auto);
    text(this.hint, shieldHint(s, touch));
    this.keys[0].classList.toggle('ready', s.ready && !!s.next);
    press(this.keys[1], s.auto);
  }
}

/** 야간투시경 칸의 글자 */
export const nvgText = (g: Blackout, touch: boolean): string => (!g.available ? 'NVG 잠김' : `NVG ${g.on ? '켜짐' : '꺼짐'}${touch ? '' : ' · N'}`);
/** 대테러 작전의 정전 배너와 야간투시경: 상태 칸, 단추, 화면을 덮는 둥근 렌즈 */
export class NvgUi {
  private readonly banner = q('ct-blackout');
  private readonly status = q('ct-nvg');
  private readonly lens = q('ct-nvg-overlay');
  private readonly key = q('touch-nvg') as HTMLButtonElement;
  private readonly throws = [q('touch-ct-flash'), q('touch-ct-smoke')] as const;

  /** raw: 후처리가 꺼져 있으면 렌즈가 색까지 맡는다 */
  update(g: Blackout, touch: boolean, post: boolean): void {
    const alarm = g.out && !g.on && g.sec < 14;
    this.banner.hidden = !alarm;
    text(this.banner, alarm ? '정전 — NVG 전환' : '');
    this.status.hidden = false;
    this.status.dataset.nvg = g.on ? 'on' : g.available ? 'off' : 'locked';
    text(this.status, nvgText(g, touch));
    this.lens.hidden = !g.on;
    this.lens.classList.toggle('raw', !post);
    this.key.disabled = !g.available;
    this.key.classList.toggle('ready', g.available && !g.on);
    press(this.key, g.on);
  }
  /** 빠른 투척 단추에 남은 수를 적는다 */
  cans(sim: Sim): void {
    const left = [sim.flashCount, sim.smokeCount];
    this.throws.forEach((el, i) => {
      text(el.lastElementChild!, String(left[i]));
      el.classList.toggle('spent', !left[i]);
    });
  }
  /** 아직 잠겨 있다는 표시로 칸을 흔든다 */
  refuse(): void {
    this.status.classList.remove('no');
    void this.status.offsetWidth;
    this.status.classList.add('no');
  }
  hide(): void {
    this.banner.hidden = this.status.hidden = this.lens.hidden = true;
  }
}

export type GuideNo = 1 | 2 | 3;
/** 「발사 12 · 요격 3 · 명중 7」 */
export const counterText = ({ fired, intercepted, hits }: { fired: number; intercepted: number; hits: number }): string => `발사 ${fired} · 요격 ${intercepted} · 명중 ${hits}`;
/** 공습의 실시간 집계와 세 걸음 안내 */
export class StrikeUi {
  private readonly counter = q('strike-counter');
  private readonly guide = [...q('strike-guide').children] as HTMLElement[];
  private readonly keys = [q('touch-strike-fire'), q('touch-swarm-fire')] as const;
  update(c: Parameters<typeof counterText>[0], now: GuideNo, ready: boolean): void {
    text(this.counter, counterText(c));
    this.guide.forEach((li, i) => (li.className = i + 1 === now ? 'on' : i + 1 < now ? 'done' : ''));
    for (const el of this.keys) el.classList.toggle('ready', ready);
  }
}

export const PHASE_NAME: Record<MountPhase, string> = { drop: '고공침투', infil: '산악 침투', exfil: '퇴출', done: '작전 성공', failed: '작전 실패' };
/** 헬기가 지금 하는 일. 부르기 전에는 남은 시간을 대신 보인다. */
const HELO_NAME: Record<Exclude<HeloState, 'none'>, string> = { inbound: '헬기 접근 중', hover: '헬기 호버링', landing: '헬기 착륙 중', ready: '탑승하세요', lift: '이륙', away: '안개 속으로 이탈' };
const ARROWS = '↑↗→↘↓↙←↖';
/** 보는 쪽을 기준으로 그 자리가 어디인지. yaw 0은 -z를 본다. */
export const arrowTo = (dx: number, dz: number, yaw: number): string => ARROWS[(Math.round(-wrapAngle(yawTo(dx, dz) - yaw) / (Math.PI / 4)) + 8) % 8]!;
export const altText = (m: MountainOp, y: number): string => (m.phase === 'drop' ? `고도 ${Math.round(m.alt)}m ↓${Math.round(m.descent)}` : m.aboard ? `고도 ${Math.round(m.alt)}m` : `표고 ${Math.round(y)}m`);
/** 내려앉을 자리나 퇴출 지점의 방향과 거리. 임무 중에는 비운다. */
export const lzText = (m: MountainOp, me: { x: number; z: number }, yaw: number): string =>
  (m.cabin ? '' : m.phase === 'drop' || (m.phase === 'exfil' && !m.aboard) ? `${m.phase === 'drop' ? '착지 지점' : '퇴출 지점'} ${arrowTo(m.lz.x - me.x, m.lz.z - me.z, yaw)} ${Math.round(m.lzDist(me))}m` : '');
export const exfilText = (m: MountainOp): string => (m.phase !== 'exfil' ? '' : m.riding ? `남은 길 ${Math.round(m.wheels!.left)}m` : m.helo === 'none' ? `남은 시간 ${Math.floor(Math.max(0, m.left) / 60)}:${String(Math.floor(Math.max(0, m.left) % 60)).padStart(2, '0')}` : HELO_NAME[m.helo]);
/** 「↗ 경로 132m」 */
export function wayText(r: Guideway, me: { x: number; z: number }, yaw: number): string {
  if (r.arrived) return '도착';
  const to = r.heading(me);
  return to ? `${arrowTo(to.x, to.z, yaw)} 경로 ${Math.round(r.left(me))}m` : '';
}
/** 고도계의 눈금 꼭대기(m) */
export const DIAL = 700;
/** 고도계 아래의 한마디: 지금 할 일 */
export function dialText(m: MountainOp): string {
  const h = m.halo!;
  if (m.cabin) return h.green ? '강하!' : '대기';
  if (h.mainFailed && !h.spare) return h.reserveLeft ? '예비산개!' : '펴지는 중';
  if (m.canopy > 0.6) return h.spare ? '예비 펴짐' : '펴짐';
  if (h.opened || h.phase === 'reserve') return '펴지는 중';
  return { high: '아직 높음', ok: '산개!', low: '즉시 산개!' }[verdictOf(m.alt)];
}
/** 「구역까지 84m ↗」 */
export const offzoneText = (m: MountainOp, yaw: number): string => `${arrowTo(SITE.drop.x - m.x, SITE.drop.z - m.z, yaw)} 구역까지 ${Math.ceil(OffZone.beyond(m, m.alt))}m`;
/** 산악 작전의 칸: 단계, 고도, 할 일, 지점의 방향과 거리, 헬기, 무전 */
/** 어느 단계인지. 늘린 임무에서는 여섯 가운데 몇째인지까지 적는다. */
export function phaseText(m: MountainOp, count: string): string {
  const { raid: r } = m;
  if (r && !m.aloft && !m.over) return `${r.no}/6 ${STAGE_NAME[r.stage]}${count ? ` · ${count}` : ''}`;
  if (m.aboard && !m.over && count) return count;
  return m.phase === 'infil' && count ? `${PHASE_NAME.infil} · ${count}` : PHASE_NAME[m.phase];
}
export class MountainUi {
  private readonly box = q('mountain-hud');
  private readonly cells = (['phase', 'alt', 'objective', 'lz', 'exfil', 'radio'] as const).map((k) => q(`mountain-${k}`));
  private readonly brake = q('touch-mountain-brake');
  private readonly board = q('touch-mountain-board');
  private readonly dial = q('halo-altimeter');
  private readonly dialCells = [q('halo-alt'), q('halo-call')] as const;
  private readonly off = q('mount-offzone');
  private readonly pain = q('mount-hurt');
  private readonly chip = q('way-chip');
  private readonly jumpKeys = [q('touch-halo-jump'), q('touch-halo-open'), q('touch-halo-reserve'), q('touch-car-smoke')] as const;

  constructor() {
    this.dial.style.setProperty('--lo', String(BAND[0]));
    this.dial.style.setProperty('--hi', String(BAND[1]));
  }
  /** count: 임무에서 헤아리는 것(보초·발사까지), radio: 지금 들리는 무전. 잦아들면 비운다. */
  update(m: MountainOp, me: { x: number; y: number; z: number }, yaw: number, count: string, objective: string, radio: string): void {
    this.box.hidden = false;
    [phaseText(m, count), altText(m, me.y), objective, lzText(m, me, yaw), exfilText(m), radio].forEach((v, i) => {
      text(this.cells[i]!, v);
      this.cells[i]!.hidden = !v;
    });
    this.brake.classList.toggle('ready', m.phase === 'drop' && m.alt < 70);
    this.board.classList.add('ready');
  }
  private readonly row = q('raid-tools');
  private readonly rowCells = (['thermal', 'scout', 'lure', 'c4', 'detour'] as const).map((k) => q(`raid-${k}`));
  private readonly goals = q('raid-objectives');
  private readonly steps = q('plant-steps');
  private readonly heat = q('thermal-overlay');
  private readonly kit = (['thermal', 'recon', 'lure', 'body', 'c4', 'detour'] as const).map((k) => q(`touch-${k}`));
  /** 늘린 임무의 도구와 목표, 폭약을 놓는 네 단계 */
  tools(m: MountainOp, motion: PlantMotion, sim: Sim, touch: boolean, post: boolean): void {
    const r = m.raid;
    const foot = !!r && !m.aloft && !m.over;
    this.row.hidden = !foot || touch;
    this.goals.hidden = !foot || touch;
    this.steps.hidden = !motion.vulnerable;
    this.heat.hidden = !r?.thermal.on || m.over || m.phase === 'drop';
    this.heat.classList.toggle('raw', !post);
    if (!r) return;
    if (motion.vulnerable) {
      // 하는 일의 갈래마다 네 칸의 이름이 다르다: 폭탄은 무릎·거치·결선·점등, 해킹은 단말·케이블·해킹·접속, 대공 진지는 덮개·레버·신관·차단 (core/plantmotion)
      workSteps(motion).forEach((c, i) => (this.steps.children[i]!.className = c));
      const names = workNames(motion.kind);
      names.forEach((name, i) => text(this.steps.children[i] as HTMLElement, name));
      this.steps.dataset.kind = motion.kind;
    }
    const { thermal, scout, lures, c4 } = r;
    const cell = Math.ceil(thermal.battery);
    const [heat, quad, stone, body, fuse, way] = this.kit as [HTMLElement, HTMLElement, HTMLElement, HTMLElement, HTMLElement, HTMLElement];
    press(heat, thermal.on);
    text(heat.lastElementChild!, String(cell));
    if (!foot) return;
    [`N 열상 ${cell}초`, scout.up ? 'V 드론 비행 중' : `V 드론 ${scout.left}`, `L 돌 ${lures.left}`, `O 기폭 ${c4.label}`, `Z ${r.detour ? '우회로' : '지름길'}`].forEach((v, i) => text(this.rowCells[i]!, v));
    [thermal.on, scout.up, !lures.ready, c4.mode === 'remote', r.detour].forEach((on, i) => this.rowCells[i]!.classList.toggle('on', on));
    text(quad.lastElementChild!, scout.up ? '비행' : String(scout.left));
    text(stone.lastElementChild!, String(lures.left));
    quad.classList.toggle('spent', !scout.ready);
    stone.classList.toggle('spent', !lures.ready || m.watch.alarm);
    body.classList.toggle('ready', !m.watch.alarm && !!r.bodies.near(sim.player));
    // 기폭 방식은 앞으로 놓을 폭약이 있을 때만 고른다
    fuse.classList.toggle('ready', !m.primed && (r.stage === 'sabotage' || r.stage === 'recon' ? r.sites.some((s) => s.how === 'charge' && !s.done) : r.stage === 'strike') && (r.op === 'stealth' || r.stage !== 'strike'));
    text(fuse.querySelector('span')!, c4.label);
    press(way, r.detour);
    if (touch) return;
    const { objectives } = r;
    if (this.goals.childElementCount !== objectives.length) this.goals.replaceChildren(...objectives.map(() => document.createElement('li')));
    objectives.forEach((o, i) => {
      const li = this.goals.children[i]!;
      li.className = o.done ? 'done' : o.stage === r.stage ? 'on' : '';
      text(li, `${o.label}${o.optional ? ' (선택)' : ''}`);
    });
  }
  /** 고도계와 구역 이탈 경고 */
  dive(m: MountainOp, yaw: number, touch: boolean): void {
    const h = m.halo;
    this.dial.hidden = m.phase !== 'drop' || !h;
    const out = m.phase === 'drop' && !!m.zone?.out;
    this.off.hidden = !out;
    if (out) {
      text(this.off.lastElementChild!, offzoneText(m, yaw));
      this.off.classList.toggle('fire', m.zone!.firing);
    }
    if (m.riding) this.jumpKeys[3].classList.toggle('ready', !!m.wheels!.smokes && m.wheels!.veil <= 0);
    if (this.dial.hidden || !h) return;
    text(this.dialCells[0], `${Math.round(m.alt)}m`);
    text(this.dialCells[1], dialText(m) + (touch || !h.mainFailed || h.spare || !h.reserveLeft ? '' : ' X'));
    this.dial.style.setProperty('--alt', String(Math.min(1, m.alt / DIAL)));
    this.dial.dataset.call = m.cabin ? 'wait' : m.canopy > 0.6 ? 'open' : h.mainFailed ? 'low' : verdictOf(m.alt);
    this.jumpKeys[0].classList.toggle('ready', h.green);
    this.jumpKeys[1].classList.toggle('ready', verdictOf(m.alt) !== 'high');
    this.jumpKeys[2].classList.toggle('ready', h.mainFailed);
  }
  /** 미니맵 아래쪽의 길 안내 */
  way(r: Guideway, me: { x: number; z: number }, yaw: number): void {
    const line = r.path.length ? wayText(r, me, yaw) : '';
    this.chip.hidden = !line;
    text(this.chip, line);
    this.chip.classList.toggle('there', r.arrived);
  }
  /** 도착한 순간 표적 틀과 길 안내가 반짝인다 */
  arrive(): void {
    for (const el of [this.chip, q('special-panel')]) {
      el.classList.remove('arrive');
      void el.offsetWidth;
      el.classList.add('arrive');
    }
  }
  /** 맞은 순간 화면 가장자리가 붉게 번쩍인다 */
  hurt(): void {
    this.pain.classList.remove('show');
    void this.pain.offsetWidth;
    this.pain.classList.add('show');
  }
  hide(): void {
    for (const el of [this.box, this.dial, this.off, this.chip, this.row, this.goals, this.steps, this.heat]) el.hidden = true;
    this.pain.classList.remove('show');
  }
}
/** 고도계 초록 띠의 아래와 위(0..1). 틀이 뜰 때 한 번 적는다. */
export const BAND = [HALO.band[0] / DIAL, HALO.band[1] / DIAL] as const;
