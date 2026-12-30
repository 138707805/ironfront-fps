import { foesOf } from '../core/cqb';
import { DEPOT_PLAN } from '../core/depotmap';
import type { Dialogue } from '../core/dialogue';
import { UNDERGROUND } from '../core/environment';
import type { Line, Scene } from '../story';
import { CqbFront, type CqbSite } from './cqb';

const LINES: readonly Line[] = [['여우-1', '구역 확보. 다음 문으로.']];
const SITE: CqbSite = { mode: 'depot', plan: DEPOT_PLAN, inside: -40.5, title: '대테러 작전 · 창고 사무동', cleared: '건물 확보 · 테러범 전원 제압', lines: LINES };

/** 대테러 작전: 규칙과 문은 제9막과 같고 건물만 다르다 */
export class CtFront extends CqbFront {
  override readonly env = { ...UNDERGROUND, label: '점거된 건물' };
  protected override readonly site = SITE;

  /** 제9막의 대사는 부르지 않는다 */
  override scene(_: Dialogue): Scene | null {
    return null;
  }
  get tally(): { kills: number; total: number } {
    return { kills: this.mission?.record().kills ?? 0, total: foesOf(DEPOT_PLAN) };
  }
}
