import { CRISIS } from '../core/crisis';
import { BREACH, DAMAGE_TEXT, type BreachPrompt, type DoorWear } from '../core/breach';
import type * as THREE from 'three';
import { compassText, farText, FAR_SLOTS, hullMax, PLANE_TEXT, rangeText, type AaLead, type FarContact } from '../core/aafar';
import { AA_KINDS, AA_SPECS, rangeOf, type AaNo, type AaPlayer, type AaSpec } from '../core/aaplayer';
import type { Airdrop } from '../core/airdrop';
import { DRONE, SPOT_TEXT } from '../core/atdrone';
import { ENGINE, ENGINE_TEXT, engineOf, FINALE, SLAT_PARTS, SLAT_TEXT, slatStageOf, type SlatMission } from '../core/atslat';
import { MINE, mineProgress } from '../core/atmine';
import { labelOf, ROCKET, rocketPitch, VEHICLES, ZONE_TEXT, type AntitankMission, type ArmorZone, type Sight, type Vehicle } from '../core/antitank';
import { BOMBER, scarOf, type Bomber } from '../core/bomber';
import { WEAR_TEXT, type DroneGuard } from '../core/counterdrone';
import { CQB, sectorAt, type CqbMission } from '../core/cqb';
import { SIGN_TEXT, type DoorSign } from '../core/doorleaf';
import { DUEL, DUEL_MATES, type Dogfight } from '../core/dogfight';
import { DROP, type Drop } from '../core/drop';
import type { PlaneHit } from '../core/drophit';
import { gap } from '../core/flight';
import type { Mayday } from '../core/mayday';
import { dodge, edgeAt, fitMark, isPortrait, laneOf, meets, tagSide, type Box, type Lane } from '../core/hudsafe';
import { clamp, type Vec3 } from '../core/math';
import { Solids } from './hudsafe';
import { project } from './multiview';

export const text = (el: Element, s: string): void => {
  if (el.textContent !== s) el.textContent = s;
};
export const bar = (el: Element, k: number): void => void ((el.querySelector('.bar i') as HTMLElement).style.transform = `scaleX(${clamp(k, 0, 1).toFixed(3)})`);

const mmss = (sec: number): string => `${Math.floor(sec / 60)}:${String(Math.floor(sec % 60)).padStart(2, '0')}`;

/** 판마다 달라지는 단추 이름을 바꿔 적는다. 돌려받은 함수를 부르면 되돌린다. */
export function relabel(names: Readonly<Record<string, string>>): () => void {
  const back = Object.entries(names).map(([id, name]) => {
    const b = document.getElementById(id)!;
    const span = b.querySelector('span');
    const was = span ? span.textContent! : b.dataset.label!;
    const put = (t: string): void => void (span ? (span.textContent = t) : (b.dataset.label = t));
    put(name);
    return () => put(was);
  });
  return () => back.forEach((f) => f());
}
/** 새 네 막의 HUD가 함께 쓰는 것: 한 줄 안내, 경고, 명중 표시, 깎일 때의 깜빡임 */
export abstract class SkyUi {
  protected readonly hud: HTMLElement;
  private readonly found = new Map<string, HTMLElement>();
  private msgEnd = 0;
  private warnEnd = 0;
  /** 표식이 덮지 않고 비켜 갈 것들 */
  protected readonly solids = new Solids(() => this.keepClear());
  /** 거리표와 화살촉이 덮지 않을 글상자 */
  protected readonly soft = new Solids(() => this.keepTags());
  /** 표식을 마지막으로 놓은 자리(px) */
  protected pinX = 0;
  protected pinY = 0;

  constructor(private readonly name: string) {
    this.hud = document.getElementById(`${name}-hud`)!;
  }
  protected q(part: string): HTMLElement {
    const id = `${this.name}-${part}`;
    let el = this.found.get(id);
    if (!el) this.found.set(id, (el = this.hud.querySelector<HTMLElement>(`[data-testid="${id}"]`) ?? document.getElementById(id)!));
    return el;
  }
  protected keepClear(): (Element | null)[] {
    return [];
  }
  protected keepTags(): (Element | null)[] {
    return [];
  }
  reset(): void {
    this.msgEnd = this.warnEnd = 0;
    this.hud.querySelectorAll('.show, .hurt, .low').forEach((el) => el.classList.remove('show', 'hurt', 'low'));
  }
  /** 잠깐 떴다 사라지는 한 줄 */
  say(msg: string, time: number, sec = 2.6): void {
    text(this.q('msg'), msg);
    this.msgEnd = time + sec;
  }
  warn(msg: string, time: number, sec = 2.6): void {
    text(this.q('warn').lastElementChild!, msg);
    this.warnEnd = time + sec;
  }
  protected flash(el: HTMLElement, cls: string): void {
    el.classList.remove(cls);
    void el.offsetWidth;
    el.classList.add(cls);
  }
  hit(dead: boolean): void {
    const el = this.q('hit');
    el.classList.toggle('dead', dead);
    this.flash(el, 'show');
  }
  protected blink(part: string): void {
    this.flash(this.q(part), 'hurt');
  }
  /** 보병의 체력. 원래의 체력 칸 자리에 그대로 놓인다. */
  protected vital(hp: number): void {
    const el = this.q('hp');
    const left = Math.max(0, Math.ceil(hp));
    text(el.firstElementChild!, String(left));
    el.classList.toggle('low', left <= 35);
    bar(el, left / 100);
  }
  protected clock(time: number): void {
    this.q('msg').classList.toggle('show', time < this.msgEnd);
    this.q('warn').classList.toggle('show', time < this.warnEnd);
  }
  /** 표식을 화면에 놓는다. 화면 밖이면 가장자리에 붙여 돌아볼 쪽을 가리키고, 단추에 걸리면 곁으로 비켜 제자리를 가리킨다. size: 표적 괄호의 크기. */
  protected pin(el: HTMLElement, at: Vec3 | null, cam: THREE.PerspectiveCamera, edge = true, size?: number): boolean {
    const p = at && project(at, cam);
    const show = !!p && (p.on || edge);
    el.classList.toggle('show', show);
    if (!show) return false;
    const [w, h] = [innerWidth, innerHeight];
    const [ex, ey] = p!.on ? [p!.sx, p!.sy] : edgeAt(p!.sx, p!.sy, w, h);
    const solid = edge ? this.solids.get() : [];
    const soft = this.soft.get();
    // 화면 안의 표적은 단추만, 화살촉은 글상자까지 비킨다
    const here = dodge(ex, ey, solid, w, h);
    const { x, y, moved } = p!.on && !here.moved ? here : dodge(ex, ey, [...solid, ...soft], w, h);
    el.classList.toggle('off', !p!.on || moved);
    el.style.transform = `translate(${x}px, ${y}px)`;
    const [fx, fy] = p!.on && moved ? [x, y] : [w / 2, h / 2];
    el.style.setProperty('--a', `${Math.atan2(p!.sy - fy, p!.sx - fx).toFixed(3)}rad`);
    if (size) {
      const s = fitMark(x, y, size, solid);
      el.style.setProperty('--s', `${s}px`);
      el.dataset.tag = p!.on && !moved ? tagSide(x, y, s, soft, solid) : 'down';
    }
    this.pinX = x;
    this.pinY = y;
    return p!.on;
  }
}

/** 제5막: 보병 HUD 위에 얹는 방어선의 형편 */
export class AirdropUi extends SkyUi {
  private readonly marks: HTMLElement[];
  protected override keepClear(): (Element | null)[] {
    return ['stick', 't-fire', 't-aa-mount'].map((id) => document.getElementById(id));
  }
  protected override keepTags(): (Element | null)[] {
    return [this.hud.querySelector('.aim'), this.q('aa-hud'), document.getElementById('aa-target-card'), document.querySelector('#hud .sys')];
  }
  constructor() {
    super('airdrop');
    const box = document.getElementById('airdrop-marks')!;
    box.innerHTML = '<div class="foe plane"><i></i><b></b></div>'.repeat(FAR_SLOTS.length);
    this.marks = [...box.children] as HTMLElement[];
  }
  /** 먼 하늘의 적기: 붉은 세모와 거리, 앉은 동안에는 예상 요격점의 링과 표적 카드 */
  sky(list: readonly FarContact[], lead: AaLead | null, spec: AaSpec | null, live: boolean, cam: THREE.PerspectiveCamera, at: (id: number) => Vec3): void {
    const main = lead?.target.id ?? list[0]?.id;
    this.marks.forEach((el, i) => {
      const c = live ? list[i] : undefined;
      // 화면 밖의 것은 하나만 가장자리에 붙인다
      this.pin(el, c ? at(c.id) : null, cam, c?.id === main);
      if (!c) return;
      el.classList.toggle('main', c.id === main);
      el.dataset.kind = c.kind;
      text(el.lastElementChild!, `${PLANE_TEXT[c.kind]} ${farText(c.dist)}`);
    });
    const ring = document.getElementById('aa-lead-marker')!;
    const on = this.pin(ring, live ? lead : null, cam, false);
    const card = document.getElementById('aa-target-card')!;
    card.hidden = !live || !lead;
    if (!lead || !spec) return;
    ring.dataset.range = lead.inRange ? 'in' : 'out';
    if (on) text(ring.lastElementChild!, lead.inRange ? `${lead.eta.toFixed(1)}s` : '사거리 밖');
    const { target: t } = lead;
    const c = list.find((q) => q.id === t.id);
    card.dataset.range = ring.dataset.range;
    text(card.querySelector('b')!, PLANE_TEXT[t.kind]);
    text(card.querySelector('span')!, rangeText({ inRange: lead.inRange, dist: t.dist }));
    const [far, dir, alt, hp] = card.querySelectorAll('dd');
    text(far!, farText(t.dist));
    text(dir!, c ? compassText(c.bearing) : '');
    text(alt!, c ? `${Math.round(c.alt)}m` : '');
    text(hp!, `${Math.ceil((t.hp / hullMax(t.id)) * 100)}%`);
    bar(card, t.hp / hullMax(t.id));
  }
  alert(msg: string, time: number): void {
    this.warn(msg, time, 3);
  }
  pulse(): void {
    this.blink('line');
  }
  /** far: 가장 가까운 적기까지의 거리. 하늘이 비었으면 null. */
  update(drop: Airdrop, far: number | null = null): void {
    text(this.q('objective'), drop.done ? '방어선 사수' : drop.failed ? '방어선 돌파' : drop.falling.length ? '낙하산이 땅에 닿기 전에 떨어뜨리세요' : drop.grounded.length ? '착지한 적을 소탕하세요' : far !== null && far > 260 ? `북쪽 하늘 · 수송기 편대 ${farText(far)}` : '동쪽 하늘을 살피세요');
    text(this.q('wave'), `${drop.wave}/${drop.waves}파`);
    text(this.q('inbound'), String(drop.inbound));
    text(this.q('downed'), String(drop.downed));
    text(this.q('landed'), String(drop.landed));
    const line = this.q('line');
    const hp = Math.ceil(drop.lineHp);
    text(line.firstElementChild!, `방어선 ${hp}`);
    line.classList.toggle('low', hp <= 35);
    bar(line, hp / 100);
    this.clock(drop.time);
  }
  /** 대공포: 곁에 서면 탑승 안내, 앉으면 탄·과열·격추 수와 수송기의 앞선 조준점 */
  gun(aa: AaPlayer, near: AaNo | null, lead: AaLead | null, cam: THREE.PerspectiveCamera): void {
    const { spec, rack, gun } = aa;
    const seated = gun !== null;
    const prompt = this.q('aa-prompt');
    const [ask, name] = [prompt.querySelector('span')!, prompt.querySelector('b')!];
    prompt.hidden = !seated && near === null;
    prompt.dataset.seated = String(seated);
    text(ask, seated ? '대공포 하차' : '대공포 탑승');
    text(name, seated || near === null ? '' : `· ${AA_SPECS[AA_KINDS[near]!].name}`);
    const button = document.getElementById('t-aa-mount')!;
    button.classList.toggle('ready', !prompt.hidden);
    button.setAttribute('aria-label', seated ? '대공포 하차' : '대공포 탑승');
    text(button.querySelector('span')!, seated ? '하차' : '탑승');
    const box = this.q('aa-hud');
    box.hidden = !seated;
    this.q('aa-reticle').classList.toggle('show', seated);
    this.pin(this.q('lead'), seated && lead?.inRange ? lead : null, cam, false);
    if (!spec || !rack) return;
    text(this.q('aa-kind'), spec.name);
    text(this.q('aa-ammo'), rack.reload > 0 ? `장전 ${rack.reload.toFixed(1)}초` : `${rack.ammo}/${spec.mag}`);
    text(this.q('aa-kills'), `격추 ${aa.men + aa.planes} · 수송기 ${aa.planes}`);
    text(this.q('aa-range'), `${spec.fuse ? '시한신관' : '사거리'} ${Math.round(rangeOf(spec))}m`);
    const heat = this.q('aa-heat');
    heat.dataset.level = rack.jam > 0 ? 'lock' : rack.heat > 70 ? 'hot' : 'ok';
    heat.setAttribute('aria-valuenow', String(Math.round(rack.heat)));
    text(heat.firstElementChild!, rack.jam > 0 ? '과열 — 식는 중' : `과열 ${Math.round(rack.heat)}%`);
    bar(heat, rack.heat / 100);
  }
}

/** 제6막: 터렛의 조준선, 과열, 편대 */
export class BomberUi extends SkyUi {
  constructor() {
    super('bomber');
  }
  protected override keepClear(): (Element | null)[] {
    return [document.getElementById('t-bomber-fire')];
  }
  protected override keepTags(): (Element | null)[] {
    return isPortrait(innerWidth, innerHeight) ? [this.q('heat'), ...document.querySelectorAll('#bomber-hud > :is(.msg, .warn).show'), document.querySelector('#dialogue.show')] : [];
  }
  pulse(): void {
    this.blink('formation');
  }
  private scoldEnd = 0;
  override reset(): void {
    super.reset();
    this.scoldEnd = 0;
  }
  /** 아군을 맞혔다는 경고를 띄운다. 다른 경고보다 먼저다. */
  friendlyFire(time: number): void {
    text(this.q('friendly-warn').lastElementChild!, '아군 오사! 사격 중지');
    this.scoldEnd = time + 2.4;
  }
  /** 내 총에 상한 동료들의 남은 몸. 성하면 뜨지 않는다. */
  private mates(b: Bomber): void {
    const el = this.q('friendly-hp');
    const { damage } = b.friendly;
    el.hidden = !damage.some(Boolean);
    [...el.children].forEach((li, id) => {
      text(li.firstElementChild!, `${id + 2}번기 ${Math.round(100 - damage[id]!)}`);
      (li as HTMLElement).dataset.stage = scarOf(damage[id]!);
      (li.lastElementChild as HTMLElement).style.setProperty('--k', String(1 - damage[id]! / 100));
    });
  }
  /** 폭격 조준기: 다가가는 동안 초를 세고, 투하 지점에서는 표적이 가운데로 흘러온다 */
  private sight(b: Bomber): void {
    const el = this.q('sight');
    const { open, left, lead, mark } = b.dropWindow;
    const near = b.sight?.stage === 'approach';
    el.hidden = b.over || !(open || near);
    const key = document.getElementById('t-bomb-drop') as HTMLButtonElement;
    key.hidden = el.hidden;
    key.disabled = !open;
    if (el.hidden) return;
    el.dataset.stage = open ? 'open' : 'approach';
    text(el.querySelector('b')!, open ? '투하 지점' : '폭탄창 열림 · 투하 준비');
    text(el.querySelector('span')!, open ? (document.body.classList.contains('touch') ? `「폭탄 투하」 · ${left.toFixed(1)}초` : `Space · F 투하 · ${left.toFixed(1)}초`) : `${lead.toFixed(1)}초`);
    el.style.setProperty('--p', `${((mark + 1) * 50).toFixed(1)}%`);
  }
  /** lost: 떨어져 나간 동료 수, box: 고도를 잃는 바깥 편대, bay: 배 밑을 내려다보는 중 */
  update(b: Bomber, cam: THREE.PerspectiveCamera, alt: number, lost = 0, box: Mayday, bay: boolean): void {
    this.hud.classList.toggle('bay', bay);
    this.sight(b);
    const sinking = box.sinking.length;
    lost += box.plan.filter(({ id }) => box.down(id)).length;
    const hp = Math.ceil(b.formation);
    const form = this.q('formation');
    text(form.firstElementChild!, `편대 ${hp}${lost ? ` · ${lost}기 상실` : ''}${sinking ? ` · ${sinking}기 강하 중` : ''}`);
    form.classList.toggle('low', hp <= 35);
    bar(form, hp / BOMBER.formation);
    text(this.q('wave'), `${b.wave}/${b.waves}파`);
    text(this.q('kills'), `격추 ${b.kills}/${b.total}`);
    text(this.q('wing'), b.gunners ? `편대 사수 ${b.wingKills}기` : '');
    const heat = this.q('heat');
    heat.dataset.level = b.overheated ? 'lock' : b.heat > 65 ? 'hot' : '';
    // 끝난 뒤에는 낮은 화면에서 결과 배너와 겹치지 않게 걷는다
    heat.style.visibility = b.over ? 'hidden' : '';
    heat.setAttribute('aria-valuenow', String(Math.round(b.heat)));
    text(this.q('status'), b.status);
    bar(heat, b.heat / 100);

    const f = b.focus;
    const lead = f && b.lead(f);
    const up = (p: Vec3): Vec3 => ({ x: p.x, y: p.y + alt, z: p.z });
    const near = !!lead && lead.t < BOMBER.life;
    this.pin(this.q('lead'), near ? up(lead) : null, cam, false);
    const mark = this.q('focus');
    const seen = this.pin(mark, f && up(f), cam, true, f ? Math.round(clamp(9000 / gap(f, BOMBER.eye), 24, 120)) : undefined);
    if (f) text(mark.lastElementChild!, `${Math.round(gap(f, BOMBER.eye))}m`);
    this.q('reticle').classList.toggle('lock', seen && near);
    this.clock(b.time);
    this.mates(b);
    const scold = b.time < this.scoldEnd;
    this.q('friendly-warn').classList.toggle('show', scold);
    if (scold) this.q('warn').classList.remove('show');
  }
}

/** 제7막: 고도, 집결지, 바람, 경고 */
export class DropUi extends SkyUi {
  private resultEnd = 0;
  private lane: Lane = 'bottom';
  constructor() {
    super('drop');
  }
  /** 세워 든 화면에서는 위에 선 착지 안내도 비켜 간다 */
  protected override keepClear(): (Element | null)[] {
    return [document.getElementById('stick'), document.getElementById('t-drop-jump'), ...(isPortrait(innerWidth, innerHeight) ? [this.q('hint'), this.q('expose').parentElement] : [])];
  }
  override reset(): void {
    super.reset();
    this.resultEnd = 0;
    this.side('bottom');
    text(this.q('result'), '');
  }
  pulse(): void {
    this.blink('hp');
  }
  landed(error: number, inside: boolean): void {
    this.q('result').innerHTML = `<b>${inside ? '집결지 착지' : '집결지 밖 착지'}</b><span>착지 오차 ${error.toFixed(1)}m</span>`;
    this.q('result').classList.toggle('good', inside);
    this.say('', 0, 0);
    this.resultEnd = performance.now() + 6000;
  }
  /** 세워 든 화면에서 무전 자막이 설 자리. 집결지 표식의 반대쪽이다. */
  private side(lane: Lane): void {
    if (lane === this.lane && document.body.dataset.sub === lane) return;
    document.body.dataset.sub = this.lane = lane;
  }
  /** foes: 땅에 내려 총을 든 뒤 남은 적. 하늘에 있으면 null. */
  update(drop: Drop, { hit, light, alarm }: PlaneHit, lost: number, cam: THREE.PerspectiveCamera, foes: number | null, manned: boolean): void {
    const { zone } = DROP;
    const plane = drop.phase === 'plane';
    const { left } = drop;
    const count = this.q('count');
    count.hidden = left === null;
    if (left !== null) {
      count.classList.toggle('last', left < 3);
      text(count.children[1]!, left.toFixed(1));
      (count.lastElementChild as HTMLElement).style.setProperty('--k', (left / (CRISIS.drop.shove - CRISIS.drop.green)).toFixed(3));
    }
    this.q('result').classList.toggle('show', performance.now() < this.resultEnd);
    this.hud.dataset.phase = drop.phase;
    text(this.q('objective'), foes === null ? '' : foes ? `마을의 적 소대를 몰아내세요 · 남은 적 ${foes}명` : '마을 확보');
    this.clock(drop.time);
    if (!manned || drop.phase === 'ground' || drop.phase === 'crash') {
      this.q('mark').classList.remove('show');
      if (drop.phase !== 'crash') this.q('warn').classList.remove('show');
      if (drop.phase !== 'plane') text(this.q('hint'), '');
      text(this.q('alt').lastElementChild!, `${Math.round(drop.alt)}m`);
      return;
    }
    const lamp = this.q('light');
    lamp.dataset.light = light;
    lamp.classList.toggle('alarm', alarm);
    text(lamp.lastElementChild!, light === 'red' ? '빨간불 · 대기' : '초록불 · 강하');
    // 맞은 기체가 처지는 동안에는 잃은 높이도 함께 알린다
    this.q('alt').classList.toggle('low', plane && lost > 2);
    text(this.q('alt').lastElementChild!, plane && lost > 2 ? `${Math.round(drop.alt)}m ▼${Math.round(lost)}` : `${Math.round(drop.alt)}m`);
    text(this.q('zone').lastElementChild!, `집결지 ${Math.round(drop.distance)}m`);
    this.q('zone').classList.toggle('in', drop.distance < zone.r);
    const { x, z } = drop.wind;
    const wind = this.q('wind');
    text(wind.lastElementChild!, `바람 ${Math.hypot(x, z).toFixed(1)}m/s`);
    // 화살표는 보는 쪽을 위로 두고 바람이 부는 쪽을 가리킨다
    const yaw = cam.rotation.y;
    wind.style.setProperty('--a', `${Math.atan2(x * Math.cos(yaw) - z * Math.sin(yaw), -x * Math.sin(yaw) - z * Math.cos(yaw)).toFixed(2)}rad`);
    const hp = this.q('hp');
    hp.classList.toggle('low', drop.hp <= 50);
    text(hp.firstElementChild!, `몸 상태 ${Math.ceil(drop.hp)}`);
    bar(hp, drop.hp / 100);
    const lit = this.q('expose');
    lit.dataset.level = drop.expose > DROP.danger ? 'lock' : drop.expose > 0.2 ? 'hot' : '';
    bar(lit, drop.expose);
    text(this.q('hint'), plane
      ? drop.green ? (document.body.classList.contains('touch') ? '초록 불 — 강하 단추를 누르세요' : '초록 불 — Space로 뛰세요') : hit ? '기체 피격 — 초록 불을 기다리세요' : drop.door > 0.1 ? '문 앞에 서서 초록 불을 기다리세요' : '강하 준비'
      : drop.canopy < 0.5 ? '낙하산이 펴진다' : drop.distance < zone.r ? '원 안입니다 — 그대로 버티세요' : '불빛 원으로 몸을 당기세요');
    this.pin(this.q('mark'), plane ? null : { x: zone.x, y: 0.5, z: zone.z }, cam);
    this.side(laneOf(this.lane, plane ? null : this.pinY, innerHeight));
    text(this.q('mark').lastElementChild!, `${Math.round(drop.distance)}m`);
    // 빛에 드러나 있는 동안에는 경고가 꺼지지 않는다
    if (drop.phase === 'fall' && drop.expose > DROP.danger) this.q('warn').classList.add('show');
  }
}

/** 제8막: 조종석 계기와 적기 표식 */
export class DuelUi extends SkyUi {
  private readonly marks: HTMLElement[];
  protected override keepClear(): (Element | null)[] {
    return ['stick', 't-dogfight-fire', 't-dogfight-boost'].map((id) => document.getElementById(id));
  }
  constructor() {
    super('dogfight');
    const box = this.q('marks');
    box.innerHTML = '<div class="foe"><i></i><b></b></div>'.repeat(6);
    this.marks = [...box.children] as HTMLElement[];
  }
  pulse(): void {
    this.blink('hp');
  }
  update(g: Dogfight, cam: THREE.PerspectiveCamera): void {
    const { me } = g;
    const hp = this.q('hp');
    text(hp.firstElementChild!, `기체 ${Math.ceil(me.hp)}`);
    hp.classList.toggle('low', me.hp <= 35);
    bar(hp, me.hp / DUEL.hp);
    text(this.q('ally'), `아군 ${g.mates.length}/${DUEL_MATES}기`);
    text(this.q('kills'), `격추 ${g.kills}/${g.total}`);
    text(this.q('left'), `${Math.max(1, g.wave)}/${g.waves}파 · 남은 적 ${g.total - g.downed}기`);
    const speed = this.q('speed');
    text(speed.firstElementChild!, `${Math.round(me.speed * 3.6)}`);
    speed.classList.toggle('burn', g.burning);
    bar(speed, g.boost);
    text(this.q('alt'), `고도 ${Math.round(me.y)}m`);

    const f = g.focus;
    const lead = f && g.lead(f);
    const near = !!f && !!lead && gap(f, me) < DUEL.range;
    const on = this.pin(this.q('lead'), near ? lead : null, cam, false);
    this.pin(this.q('reticle'), this.bore(g), cam, false);
    this.q('reticle').classList.toggle('lock', on);
    const foes = g.foes;
    this.marks.forEach((el, i) => {
      const c = foes[i];
      // 화면 밖의 적은 가장 가까운 것 하나만 가장자리에 띄운다
      this.pin(el, c ?? null, cam, c === f);
      el.classList.toggle('main', !!c && c === f);
      if (c) text(el.lastElementChild!, `${Math.round(gap(c, me))}m`);
    });
    if (g.stray) this.warn('싸움터를 벗어났다 — 돌아가세요', g.time, 0.4);
    this.clock(g.time);
  }
  /** 총알이 모이는 자리 */
  private bore({ me }: Dogfight): Vec3 {
    const c = Math.cos(me.pitch);
    return { x: me.x - Math.sin(me.yaw) * c * 200, y: me.y + Math.sin(me.pitch) * 200, z: me.z - Math.cos(me.yaw) * c * 200 };
  }
}

/** 제9막: 구역과 남은 적, 문 안내 */
export class CqbUi extends SkyUi {
  constructor() {
    super('cqb');
  }
  /** near: 소리를 듣고 다가오는 적, nade: 발밑의 수류탄, door: 손이 닿는 문의 상태와 안내, ways: 밀지 당길지 고르는 단추를 띄울지 */
  update(m: CqbMission, p: Vec3 & { hp: number }, cam: THREE.PerspectiveCamera, { near, nade, door, ways }: { near: boolean; nade: boolean; door: { id: string; sign: DoorSign; act: string } | null; ways: boolean }): void {
    const { sector, plan: { doors, sectors } } = m;
    text(this.q('sector'), `구역 ${sector.no}/${sectors.length} · ${sector.name}`);
    text(this.q('enemies'), `남은 적 ${m.left}`);
    // 아직 앞 구역에 있으면 들어갈 문부터 가리킨다
    const gate = !m.over && (sectorAt(p, sectors)?.no ?? 0) < sector.no ? doors.find((d) => (sector.no === 1 ? d.id === 'entry' : d.gate === sector.no - 1))! : null;
    text(this.q('objective'), m.done ? '모든 구역을 비웠습니다' : m.failed ? '쓰러졌습니다' : gate ? `${sector.name}로 들어가는 철문을 여세요` : m.gunner ? '연막으로 기관총의 눈을 가리고 통로를 건너세요' : '모퉁이를 확인하며 구역을 비우세요');
    this.hud.querySelectorAll('.steps li').forEach((li, i) => (li.className = i < m.secured ? 'done' : i === m.secured ? 'on' : ''));
    const goal = this.q('goal');
    this.pin(goal, gate && !door && Math.hypot(gate.x - p.x, gate.z - p.z) > CQB.reach ? { x: gate.x, y: 1.3, z: gate.z } : null, cam);
    if (gate) text(goal.lastElementChild!, `${Math.round(Math.hypot(gate.x - p.x, gate.z - p.z))}m`);
    const alarm = [near && '적 접근', nade && '수류탄!'].filter(Boolean).join(' · ');
    if (alarm) this.warn(alarm, m.time, 0.3);
    this.q('hint').hidden = !door;
    const sign = this.q('hint').firstElementChild as HTMLElement;
    text(sign, door ? SIGN_TEXT[door.sign] : '');
    if (door) Object.assign(sign.dataset, { state: door.sign, testid: `door-state-${door.id}` });
    text(this.q('hint').lastElementChild!, door?.act ?? '');
    // 두 갈래 단추가 뜨면 같은 말을 적은 글은 읽어 주기만 하고 상태만 남긴다
    this.q('hint').lastElementChild!.classList.toggle('sr', ways);
    this.q('doors').hidden = !ways;
    this.vital(p.hp);
    this.clock(m.time);
  }
  hurt(): void {
    this.blink('hp');
  }
  /** 브리칭 안내, 문의 내구도, 「진입 기회」 */
  breach({ prompt, wear, fuse, window: left, method }: { prompt: BreachPrompt | null; wear: DoorWear | null; fuse: number; window: number; method: string | null }): void {
    const on = (id: string): HTMLElement => document.getElementById(id)!;
    const tip = on('breach-prompt');
    tip.hidden = !prompt && !fuse;
    tip.classList.toggle('busy', fuse > 0);
    if (!tip.hidden) text(tip, fuse > 0 ? `폭약 ${fuse.toFixed(1)}초` : prompt!.text);
    const hp = on('door-hp');
    hp.hidden = !wear || (!prompt && !wear.damaged);
    if (wear && !hp.hidden) {
      text(hp.querySelector('span')!, DAMAGE_TEXT[wear.stage]);
      text(hp.querySelector('b')!, String(Math.ceil(wear.hp)));
      hp.dataset.stage = String(wear.stage);
      bar(hp, wear.hp / BREACH.hp);
    }
    const go = on('breach-window');
    go.hidden = left <= 0;
    if (left > 0) {
      text(go.querySelector('b')!, `진입 기회 ${left.toFixed(1)}초`);
      text(go.querySelector('span')!, method ?? '');
      bar(go, left / BREACH.window);
    }
    on('t-breach').classList.toggle('ready', !!prompt);
    on('t-kick').classList.toggle('ready', !!prompt && !prompt.locked);
  }
}

const SIGHT_TEXT: Record<ArmorZone, string> = { front: '정면 · 도탄', side: '측면 · 유효', rear: '후면 · 치명' };
/** 제10막: 발사기와 조준경, 부위 판정, 다가오는 장갑 */
export class AtkUi extends SkyUi {
  private hitEnd = 0;
  private briefEnd = 0;
  private readonly pits = [...this.hud.querySelectorAll<HTMLElement>('.lock-on.pit')];
  constructor() {
    super('atk');
  }
  override reset(): void {
    super.reset();
    this.hitEnd = this.briefEnd = 0;
  }
  /** 단계가 바뀐 뒤 얼마간은 좁은 화면에서도 임무 줄 대신 전술 안내를 띄운다 */
  brief(time: number): void {
    this.briefEnd = time + 7;
  }
  strike(zone: ArmorZone, killed: boolean, time: number): void {
    this.note(ZONE_TEXT[zone], zone, killed, time);
  }
  /** 맞힌 결과 한 줄. zone은 글자판의 색이다. */
  note(msg: string, zone: ArmorZone, killed: boolean, time: number): void {
    const el = this.q('hit');
    text(el, msg + (killed ? ' · 격파' : ''));
    el.dataset.zone = zone;
    this.hitEnd = time + 2;
    const mark = this.q('mark');
    mark.classList.toggle('dead', killed);
    if (zone !== 'front') this.flash(mark, 'show');
  }
  /** feed: 드론 영상의 거칠기 (0이면 맨눈), lob: 소이탄이 남았는지 */
  update(m: SlatMission, hp: number, sight: Sight | null, cam: THREE.PerspectiveCamera, zoom: number, feed: number, lob: boolean): void {
    const { launcher: l } = m;
    text(this.q('rockets'), `로켓 ${l.left}/${ROCKET.count}`);
    this.q('rockets').classList.toggle('low', l.left <= 1);
    const load = this.q('reload');
    const busy = l.reloadT > 0;
    load.dataset.state = l.loaded ? 'ready' : busy ? 'busy' : 'none';
    text(load.firstElementChild!, l.loaded ? '장전됨' : busy ? `재장전 중 · ${l.reloadT.toFixed(1)}초` : l.left ? '빈 발사기' : '로켓 없음');
    bar(load, l.loaded ? 1 : busy ? 1 - l.reloadT / ROCKET.reload : 0);
    text(this.q('wave'), m.finale ? `최종 ${mmss(m.timeLeft)}` : `파도 ${Math.max(1, m.wave)}/${m.waves.length}`);
    text(this.q('targets'), `남은 장갑 ${m.left}`);
    const { no, label, tactic } = slatStageOf(m.act);
    text(this.q('stage'), label);
    text(this.q('tactic'), tactic);
    this.hud.dataset.stage = String(no);
    this.hud.classList.toggle('brief', m.time < this.briefEnd && !m.over);
    text(this.q('objective'), m.done ? '교차로를 지켰습니다' : m.failed ? '쓰러졌습니다' : feed ? '드론으로 전차를 들이받으세요' : m.finale ? this.creep(m) : lob && sight && sight.range < 28 ? '소이탄이 닿습니다. 차체에 던지세요' : m.alive.some((v) => v.heavy) ? (m.mines.left ? '중장갑 전차의 길목에 지뢰를 묻으세요' : '중장갑 전차를 불길로 막고 옆과 뒤를 쏘세요') : no === 1 && m.alive.length && m.drone.count ? '자폭 드론을 띄우거나 옆과 뒤를 쏘세요' : !l.left ? '보급이 올 때까지 엄폐하세요' : m.alive.length ? '옆과 뒤의 약점을 노리세요' : '동쪽 도로를 살피세요');

    const on = sight?.hit ? sight.zone : '';
    this.hud.dataset.zone = on;
    text(this.q('sight'), sight ? `${SIGHT_TEXT[sight.zone]}  ${Math.round(sight.range)}m` : '');
    this.q('sight').classList.toggle('faint', !on);
    const deep = zoom > 0.6;
    this.q('scope').classList.toggle('show', deep);
    const ladder = this.q('ladder');
    ladder.classList.toggle('show', deep);
    if (deep) {
      // 거리마다 로켓이 처지는 만큼 아래에 놓은 눈금
      const px = innerHeight / 2 / Math.tan((cam.fov * Math.PI) / 360);
      [...ladder.children].forEach((el, i) => ((el as HTMLElement).style.top = `${(Math.tan(rocketPitch((i + 1) * 50, 0)) * px).toFixed(1)}px`));
    }
    // 드론을 모는 동안에는 가장 가까운 차를, 화면 밖이면 가장자리에 띄워 길을 알려 준다
    const { drone: q } = m;
    const gap = (o: Vec3): number => Math.hypot(o.x - q.x, o.y - q.y, o.z - q.z);
    const v = feed ? (q.active && (q.target ?? m.alive.sort((a, b) => gap({ ...a, y: 0 }) - gap({ ...b, y: 0 }))[0])) || null : (sight?.v ?? null);
    const far = v && (feed ? gap({ x: v.x, y: 1, z: v.z }) : sight!.range);
    const mark = this.q('focus');
    this.pin(mark, v && { x: v.x, y: 1.1, z: v.z }, cam, !!feed);
    if (v) {
      text(mark.lastElementChild!, labelOf(v) + (feed ? ` ${Math.round(far!)}m` : ''));
      mark.style.setProperty('--s', `${Math.round(clamp((innerHeight * 3.4) / far! / Math.tan((cam.fov * Math.PI) / 360), 26, 260))}px`);
    }
    this.cage(m, v ?? m.alive.find((o) => m.slats.has(o.id)) ?? null);
    this.fpv(q, feed, m.guard);
    this.q('hit').classList.toggle('show', m.time < this.hitEnd);
    this.gear(m, cam);
    this.vital(hp);
    this.clock(m.time);
  }
  /** 최종전의 임무 줄: 지금 할 일 하나 */
  private creep(m: SlatMission): string {
    if (m.stealth.spotted) return '들켰습니다. 엄폐물 뒤로 숨어 시야를 끊으세요';
    if (m.holdT > 0) return '부착 중 — 그대로 누르고 있으세요';
    if (m.alive.some((o) => ['fire', 'stop'].includes(m.engine(o).state))) return '엔진룸이 탑니다. 물러나세요';
    return m.flasks ? '앉아서 뒤로 돌아가 엔진룸에 소이탄을 붙이세요' : '소이탄이 없습니다';
  }
  /** 겨눈 전차의 살창 네 면. 성한 면은 흐리고, 상할수록 붉다. */
  private cage(m: SlatMission, v: Vehicle | null): void {
    const el = this.q('slat');
    const slat = v && v.alive ? m.slat(v) : null;
    el.hidden = !slat;
    if (!slat) return;
    SLAT_PARTS.forEach((part, i) => {
      const chip = el.children[i] as HTMLElement;
      const state = slat.state(part);
      if (chip.dataset.state === state) return;
      chip.dataset.state = state;
      chip.title = SLAT_TEXT[state];
    });
  }
  /** 최종전의 칸 둘: 남은 소이탄과 엔진룸까지의 거리(부착하는 동안에는 진행), 발각 게이지 */
  stealth(m: SlatMission, near: { v: Vehicle; range: number } | null, reach: boolean, cam: THREE.PerspectiveCamera): void {
    const can = this.q('flask-hud');
    text(can.querySelector('b')!, `소이탄 ${m.flasks}`);
    const hot = m.alive.find((o) => m.engine(o).state !== 'ok');
    text(can.querySelector('span')!, m.holdT > 0 ? '부착 중' : near ? (reach ? '부착 가능' : `엔진룸 ${Math.round(near.range)}m`) : hot ? `엔진 ${ENGINE_TEXT[m.engine(hot).state]}` : '표적 없음');
    can.dataset.state = m.holdT > 0 || reach ? 'armed' : 'idle';
    can.classList.toggle('low', m.flasks <= 1);
    bar(can, m.holdT > 0 ? m.holdT / ENGINE.hold : m.flasks / FINALE.flasks);
    const eye = this.q('stealth-hud');
    const { level, spotted } = m.stealth;
    text(eye.querySelector('b')!, spotted ? '발각' : m.shaded ? '그늘' : '은밀');
    text(eye.querySelector('span')!, spotted ? '시야를 끊으세요' : `발각 ${Math.round(level * 100)}%`);
    eye.dataset.state = spotted ? 'spotted' : level > 0.5 ? 'armed' : 'idle';
    eye.classList.toggle('low', spotted || level > 0.75);
    bar(eye, level);
    const mark = this.q('engine-mark');
    this.pin(mark, near && !m.over ? { ...engineOf(near.v), y: engineOf(near.v).y + 0.2 } : null, cam);
    // 화면 가장자리에 붙었을 때는 글이 잘리지 않게 거리만 적는다
    if (near) text(mark.lastElementChild!, `${mark.classList.contains('off') ? '' : '엔진룸 '}${Math.round(near.range)}m`);
    document.getElementById('t-atk-attach')!.classList.toggle('ready', reach);
  }
  /** 드론이 총에 맞은 순간 화면 테두리가 번쩍인다 */
  shot(): void {
    this.blink('fpv');
  }
  /** 드론의 눈: 배터리, 고도와 속도, 잡힌 표적, 거칠어지는 영상 */
  private fpv(q: AntitankMission['drone'], feed: number, guard: DroneGuard | null): void {
    const el = this.q('fpv');
    el.classList.toggle('show', !!feed);
    const [fire, gear] = ['t-atk-fire', 't-atk-drone'].map((id) => document.getElementById(id)!) as [HTMLElement, HTMLElement];
    const label = feed ? '드론 돌진' : '로켓 발사';
    if (fire.getAttribute('aria-label') !== label) {
      fire.setAttribute('aria-label', label);
      gear.setAttribute('aria-label', feed ? '드론 불러들이기' : '자폭 드론 띄우기');
      text(gear.querySelector('span')!, feed ? '복귀' : '드론');
    }
    if (!feed) return;
    el.style.setProperty('--feed', String(feed));
    const lost = !q.active;
    const ram = q.phase === 'dive';
    el.dataset.state = lost ? 'lost' : ram ? 'ram' : q.target ? 'lock' : 'free';
    const [bat, alt, spd, body] = el.querySelectorAll('dd');
    text(bat!, `${Math.ceil(q.battery)}초`);
    text(alt!, `${Math.round(q.y)}m`);
    text(spd!, `${Math.round(q.speed * 3.6)}`);
    text(body!, guard ? `${WEAR_TEXT[guard.wear]} ${Math.ceil(guard.hp)}` : WEAR_TEXT.ok);
    body!.dataset.wear = guard?.wear ?? 'ok';
    bar(el, q.battery / DRONE.battery);
    el.classList.toggle('low', q.battery < 6);
    text(el.querySelector('p')!, lost ? '신호 끊김' : ram ? '돌진' : q.target ? `조준 · ${SPOT_TEXT[q.spot]}` : '');
  }
  /** 공격 드론과 지뢰: 남은 수, 배터리와 매설 막대, 약점과 묻은 자리의 표식 */
  private gear({ drone: q, mines }: AntitankMission, cam: THREE.PerspectiveCamera): void {
    const air = this.q('drone-hud');
    air.dataset.state = q.phase;
    text(air.querySelector('b')!, `드론 ${q.count}`);
    text(air.querySelector('span')!, !q.active ? '대기' : `${q.phase === 'dive' ? '돌입' : '비행'} · ${q.target ? SPOT_TEXT[q.spot] : '표적 없음'}`);
    bar(air, q.active ? q.battery / DRONE.battery : q.count ? 1 : 0);
    air.classList.toggle('low', q.active && q.battery < 3);
    const aim = this.q('drone-mark');
    this.pin(aim, q.active && q.target ? { x: q.target.x, y: VEHICLES[q.target.kind].h, z: q.target.z } : null, cam, false);
    if (q.target) text(aim.lastElementChild!, SPOT_TEXT[q.spot]);

    const pit = this.q('mine-hud');
    const live = mines.mines.filter((b) => b.state === 'placing' || b.state === 'armed');
    const last = live.at(-1);
    const busy = last && !last.armed;
    pit.dataset.state = busy ? 'busy' : live.length ? 'armed' : 'idle';
    text(pit.querySelector('b')!, `지뢰 ${mines.left}`);
    text(pit.querySelector('span')!, last?.state === 'placing' ? '묻는 중' : busy ? '장전 중' : live.length ? `장전됨 ${live.length}` : '대기');
    bar(pit, last?.state === 'placing' ? mineProgress(last) : busy ? (last.t - MINE.place) / MINE.arm : mines.left || live.length ? 1 : 0);
    this.pits.forEach((el, i) => {
      const b = live[i];
      this.pin(el, b ? { x: b.x, y: b.y + 0.2, z: b.z } : null, cam, false);
      if (b) text(el.lastElementChild!, b.armed ? '지뢰' : '장전 중');
    });
  }
}

type Tag = { at: Vec3; label: string };
const NONE: readonly Tag[] = [];
/** 특수작전 여덟 판의 HUD에 적을 것. 비워 둔 칸은 뜨지 않는다. */
export interface SpecialHud {
  time: number;
  /** 참호전의 전술 이름표와, 교란에서 양동 쪽을 고르는 단추를 띄울지 */
  tactic?: string;
  choose?: boolean;
  stage: string;
  count: string;
  goal: string;
  cover?: { label: string; safe: boolean } | undefined;
  /** 앉아서 하는 판의 숫자판 (최대 넷) */
  data?: readonly (readonly [string, string])[];
  gauge?: { label: string; k: number; level: '' | 'hot' | 'lock' } | undefined;
  steps?: readonly ('' | 'on' | 'done')[];
  hint?: string;
  /** 누르고 있는 동안 차오르는 일의 진행 0..1 */
  progress?: number | undefined;
  /** 급한 경고. 없으면 공습경보 띠가 그 자리를 쓴다. */
  warn?: string | null;
  siren?: string | null;
  hp?: number | undefined;
  goals?: readonly Tag[];
  foes?: readonly Tag[];
  lead?: Vec3 | null;
  reticle?: boolean;
  /** 터치 단추 둘의 이름. 비우면 숨는다. */
  a?: string | null;
  b?: string | null;
}
/** 특수작전의 HUD. 판마다 다른 말을 한 틀에 채운다. */
export class SpecialUi extends SkyUi {
  private readonly goals = this.marks('goal');
  private readonly foes = this.marks('foe');
  private readonly keys = (['a', 'b'] as const).map((k) => document.getElementById(`t-special-${k}`)!);
  private readonly chip = document.getElementById('trench-tactic')!;
  private readonly task = document.getElementById('trench-objective')!;
  private readonly sides = document.getElementById('trench-sides')!;
  /** 이름표가 피할 문구의 칸들과, 지금 떠 있는 것의 묶음 */
  private readonly lines = [...['msg', 'warn', 'hint'].map((k) => this.q(k)), ...['banner', 'dialogue', 'timing-tip', 'trench-incoming'].map((id) => document.getElementById(id)!)];
  private lit = -1;
  private litAt = 0;
  private last: SpecialHud | null = null;
  constructor() {
    super('special');
  }
  private marks(kind: 'goal' | 'foe'): HTMLElement[] {
    return [...this.hud.querySelectorAll<HTMLElement>(`[data-testid="special-${kind}"]`)];
  }
  protected override keepClear(): (Element | null)[] {
    return [...document.querySelectorAll('#touch > :not(#look), #special-hud :is(.shield, .cuas, #raid-goals, #trench-sides), [data-mountain] :is(#special-hud > .aim, #way-chip), #minimap')];
  }
  protected override keepTags(): (Element | null)[] {
    return [this.q('panel'), document.querySelector('#hud .sys')];
  }
  /** 이름표가 덮으면 안 되는 문구들. 막 뜬 것과 흐려지며 사라지는 것까지 본다. */
  private readonly notes = new Solids(() => [this.q('msg'), this.q('warn'), this.q('hint'), document.getElementById('banner'), ...['dialogue', 'timing-tip', 'trench-incoming'].map((id) => document.getElementById(id))].filter((el) => {
    const { opacity, visibility } = getComputedStyle(el!);
    return el!.classList.contains('show') || (visibility !== 'hidden' && +opacity > 0.05);
  }));
  /** 문구가 뜨거나 걷힌 프레임에는 기다리지 않고 다시 잰다 */
  private heed(): void {
    let now = 0;
    for (let i = 0; i < this.lines.length; i++) if (this.lines[i]!.classList.contains('show')) now |= 1 << i;
    // 문구가 그대로면 드물게 재고, 바뀌면 바로 잰 뒤 흐려지는 동안 자주 잰다
    if (now === this.lit) {
      if (performance.now() > this.litAt + 900) this.notes.every = 900;
      return;
    }
    this.lit = now;
    this.litAt = performance.now();
    this.notes.every = 150;
    this.notes.stale();
  }
  hurt(): void {
    this.blink('hp');
  }
  private pins(els: readonly HTMLElement[], list: readonly Tag[], cam: THREE.PerspectiveCamera): void {
    els.forEach((el, i) => {
      const tag = list[i];
      if (tag) text(el.lastElementChild!, tag.label);
      this.pin(el, tag?.at ?? null, cam);
      if (!tag || !el.classList.contains('show')) return;
      // 겹치는 이름표는 뒤의 것을 감춘다. 괄호는 그대로 남는다.
      const w = tag.label.length * 14 + 14;
      // 긴 이름표는 화면 끝에서 안쪽으로 밀어 넣는다
      const x = Math.max(2, Math.min(innerWidth - w - 2, this.pinX - w / 2));
      (el.lastElementChild as HTMLElement).style.marginLeft = `${x + w / 2 - this.pinX}px`;
      const box = { x, y: this.pinY + 17, w, h: 28 };
      const hits = (b: Box): boolean => meets(box, b);
      const clash = this.labels.some(hits) || this.solids.get().some(hits);
      el.classList.toggle('mute', clash);
      if (!clash) this.labels.push(box);
    });
  }
  /** 이번 프레임에 이미 자리를 잡은 문구와 이름표 */
  private labels: Box[] = [];
  update(h: SpecialHud, cam: THREE.PerspectiveCamera): void {
    text(this.q('stage'), h.stage);
    text(this.q('count'), h.count);
    text(this.task, h.goal);
    this.chip.hidden = !h.tactic;
    if (h.tactic) text(this.chip, h.tactic);
    this.sides.hidden = !h.choose;
    const cover = this.q('cover');
    cover.hidden = !h.cover;
    if (h.cover) {
      text(cover, h.cover.label);
      cover.dataset.safe = String(h.cover.safe);
    }
    const data = this.q('data');
    data.hidden = !h.data;
    h.data?.forEach(([k, v], i) => {
      const cell = data.children[i]!;
      text(cell.firstElementChild!, k);
      text(cell.lastElementChild!, v);
    });
    const gauge = this.q('gauge');
    gauge.hidden = !h.gauge;
    if (h.gauge) {
      text(gauge.firstElementChild!, h.gauge.label);
      gauge.dataset.level = h.gauge.level;
      gauge.setAttribute('aria-label', h.gauge.label);
      gauge.setAttribute('aria-valuenow', String(Math.round(h.gauge.k * 100)));
      bar(gauge, h.gauge.k);
    }
    const steps = this.q('steps');
    steps.hidden = !h.steps;
    [...steps.children].forEach((li, i) => {
      (li as HTMLElement).hidden = h.steps?.[i] === undefined;
      li.className = h.steps?.[i] ?? '';
    });
    const hint = this.q('hint');
    hint.classList.toggle('show', !!h.hint);
    hint.classList.toggle('busy', h.progress !== undefined);
    if (h.hint) text(hint.firstElementChild!, h.hint);
    bar(hint, h.progress ?? 0);
    if (h.warn) this.warn(h.warn, h.time, 0.3);
    const siren = !h.warn && !!h.siren;
    if (siren) this.warn(h.siren!, h.time, 0.3);
    this.q('warn').classList.toggle('siren', siren);
    this.q('hp').hidden = h.hp === undefined;
    if (h.hp !== undefined) this.vital(h.hp);
    this.clock(h.time);
    this.q('reticle').classList.toggle('show', !!h.reticle);
    this.keys.forEach((el, i) => {
      const label = (i ? h.b : h.a) ?? '';
      el.hidden = !label;
      text(el, label);
    });
    this.last = h;
    this.follow(cam);
  }
  /** 글은 그대로 두고 표식만 시선을 따라 옮긴다 */
  follow(cam: THREE.PerspectiveCamera): void {
    const h = this.last;
    if (!h) return;
    this.heed();
    this.labels = [...this.notes.get()];
    this.pins(this.goals, h.goals ?? NONE, cam);
    this.pins(this.foes, h.foes ?? NONE, cam);
    this.pin(this.q('lead'), h.lead ?? null, cam, false);
  }
}
