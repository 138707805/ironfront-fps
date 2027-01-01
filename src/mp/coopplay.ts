import { clamp } from '../core/math';
import type { MpClient, MpPlayer } from './client';
import { COOPS, countOf, mvpOf, reach, REVIVE, STAGES, type Coop, type CoopStage } from './coop';
import { clock } from './match';
import { planOf } from './war';

const $ = (id: string): HTMLElement => document.getElementById(id)!;
const put = (id: string, text: string): void => {
  const el = $(id);
  if (el.textContent !== text) el.textContent = text;
};
type At = { x: number; y?: number; z: number };
/** 쓰러진 동료. left: 살릴 수 있는 초, can: 지금 그 자리에서 살릴 수 있다 */
export interface AllyDown {
  id: string;
  name: string;
  dist: number;
  left: number;
  can: boolean;
}

/** 협동 작전에서만 만들어지는 손: 부활, 그리고 단계·쓰러진 동료·결과의 표시. 되는지 안 되는지는 서버가 정한다. */
export class CoopPlay {
  constructor(private readonly client: MpClient) {}

  get mission(): Coop {
    return COOPS[this.client.room!.coop!];
  }
  private get stage(): CoopStage {
    return planOf({ ...this.client.room!, stage: this.client.goal?.stage }) as CoopStage;
  }
  /** 살릴 수 있는 시간이 남은, 가장 가까운 동료 */
  fallen(at: At): AllyDown | null {
    const { client } = this;
    const { me, players } = client;
    const near = players.map((p) => ({ p, dist: reach(at, p), left: p.id === me?.id ? 0 : client.graceOf(p) })).filter((v) => v.left > 0).sort((a, b) => a.dist - b.dist)[0];
    const busy = !me?.alive || client.tanks.some((t) => t.alive && t.rider === me.id);
    return near ? { id: near.p.id, name: near.p.name, dist: near.dist, left: near.left, can: !busy && near.dist <= REVIVE.range } : null;
  }
  /** 곁의 동료를 살린다. 그 사람의 id나 null. */
  revive(at: At): string | null {
    const to = this.fallen(at);
    return to?.can && this.client.revive(to.id) ? to.id : null;
  }
  /** 탈락한 내가 눈을 빌릴 동료 */
  get guide(): MpPlayer | null {
    const { me, players } = this.client;
    return me && !me.alive && !this.client.graceOf(me) ? (players.find((p) => p.alive) ?? null) : null;
  }
  /** 쓰러진 내게 보이는 글 */
  get plea(): string {
    const left = Math.ceil(this.client.graceOf(this.client.me!));
    return left > 0 ? `동료가 올 때까지 ${left}초` : this.guide ? '탈락 · 동료 시점으로 관전' : '탈락했습니다';
  }

  /** 표시를 모두 새로 쓴다 */
  paint(at: At, alive: boolean): void {
    const { client, stage } = this;
    const prog = client.goal?.prog ?? 0;
    put('mp-coop-text', `${(client.goal?.stage ?? 0) + 1}/${STAGES} ${stage.name}`);
    put('mp-coop-left', countOf(stage, prog));
    $('mp-coop-bar').style.transform = `scaleX(${clamp(prog / 100, 0, 1)})`;
    const ally = alive ? this.fallen(at) : null;
    $('mp-down-ally').hidden = !ally;
    $('mp-revive').hidden = !ally?.can;
    if (ally) put('mp-down-ally', `아군 쓰러짐 · ${ally.name} · ${ally.dist.toFixed(1)}m · ${!ally.can ? `${Math.ceil(ally.left)}초` : document.body.classList.contains('touch') ? '부활 단추' : 'E 부활'}`);
  }
  /** 결과 창의 협동 칸을 채운다 */
  report(won: boolean): void {
    const { players, report } = this.client;
    const el = (tag: string, text: string, className = ''): HTMLElement => Object.assign(document.createElement(tag), { textContent: text, className });
    const line = (...kids: HTMLElement[]): HTMLElement => {
      const li = document.createElement('li');
      li.append(...kids);
      return li;
    };
    put('mp-result-map', `${this.mission.name} · 작전 끝`);
    put('mp-result-title', won ? '작전 성공' : '작전 실패');
    const sum: [string, string][] = report ? [['작전 시간', clock(report.time)], ['팀 총 킬', String(report.kills)], ['전차 격파', String(report.tanks)], ['부활', String(report.revives)]] : [];
    $('mp-result-stats').replaceChildren(...sum.map(([k, v]) => line(el('small', k), el('b', v))));
    const mvp = mvpOf(players);
    $('mp-result-list').replaceChildren(...[...players].sort((a, b) => +(b === mvp) - +(a === mvp) || b.kills - a.kills || a.deaths - b.deaths).map((p) => line(el('b', p.name, `t${p.team}`), ...(p === mvp ? [el('em', 'MVP')] : []), el('span', `${p.kills}킬 · ${p.deaths}다운 · 부활 ${p.revives ?? 0} · 전차 ${p.wrecks ?? 0}`))));
  }
}
