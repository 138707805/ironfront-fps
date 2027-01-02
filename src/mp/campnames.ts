import { STAGES } from '../../normandy/src/normandy';
import { STAGES12 } from '../core/campaign12';
import type { ArcId } from './camp';

/** 로비에 적는 전역과 막의 이름. 글은 저마다의 캠페인에서 그대로 가져온다. */
export const ARC_NAMES: Record<ArcId, string> = { lastlight: '제1전역 · 최후의 불빛', normandy: '제2전역 · 노르망디 1944' };
export const ACT_NAMES: Record<ArcId, readonly string[]> = {
  lastlight: STAGES12.map((s) => s.title),
  normandy: STAGES.map((s) => s.name),
};
export const actName = (arc: ArcId, act: number): string => `${act}${arc === 'lastlight' ? '막' : '단계'} ${ACT_NAMES[arc][act - 1] ?? ''}`.trim();
