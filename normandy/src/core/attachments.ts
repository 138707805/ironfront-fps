import { WEAPONS, type ModernId, type WeaponDef, type WeaponId } from './weapons';

export type Attachment = 'scope' | 'suppressor' | 'extended';
/** 산탄총에는 부착물이 없다 */
export const FITTABLE = ['rifle', 'smg', 'dmr'] as const satisfies readonly ModernId[];
export type Fittable = (typeof FITTABLE)[number];
export type Fitting = Record<Fittable, Attachment | null>;
export const noFitting = (): Fitting => ({ rifle: null, smg: null, dmr: null });

export const ATTACHMENTS: readonly { id: Attachment | null; label: string; about: string }[] = [
  { id: null, label: '없음', about: '총에 아무것도 달지 않은 기본 상태입니다.' },
  { id: 'scope', label: '조준경', about: '더 크게 당겨 보고, 조준 사격이 촘촘해지고, 반동이 빨리 가라앉습니다.' },
  { id: 'suppressor', label: '소음기', about: '쏴도 적이 돌아보지 않고, 미니맵에 위치가 드러나지 않습니다.' },
  { id: 'extended', label: '대용량 탄창', about: '탄창과 예비탄이 절반 더 늘지만 재장전이 조금 느려집니다.' },
];

/** 부착물을 단 제원. 원본 WEAPONS는 건드리지 않고, 없음이면 원본을 그대로 돌려준다. */
export function fit(id: WeaponId, a: Attachment | null | undefined): WeaponDef {
  const w = WEAPONS[id];
  if (a === 'scope') return { ...w, adsFov: Math.round(w.adsFov * 0.7), spreadAds: w.spreadAds * 0.55, recover: 1.5 };
  if (a === 'suppressor') return { ...w, noise: 0 };
  if (a === 'extended') return { ...w, mag: Math.round(w.mag * 1.5), reserve: Math.round(w.reserve * 1.5), reload: w.reload * 1.15 };
  return w;
}
export const attachmentOf = (f: Fitting, id: WeaponId): Attachment | null => f[id as Fittable] ?? null;

/** 저장된 값은 손상됐거나 다른 버전 것일 수 있어 아는 값만 받아들인다 */
export function readFitting(raw: string | null): Fitting {
  const out = noFitting();
  try {
    const saved = JSON.parse(raw ?? '{}') as Partial<Record<Fittable, unknown>> | null;
    for (const id of FITTABLE) out[id] = ATTACHMENTS.find((a) => a.id === saved?.[id])?.id ?? null;
  } catch {
    /* 읽을 수 없는 값은 없는 것으로 친다 */
  }
  return out;
}
