import {
  PRODUCT_PICK_CRITERIA_MAX,
  PRODUCT_PICK_CRITERION_MAX_LENGTH,
} from '@greenhub/shared';
import { textLength } from '../../../lib/textLength';

/**
 * "고르는 기준" 칸에서 자주 쓰는 문구. 판매자 앱 안에서만 쓰는 목록이라 packages/shared에 두지 않는다.
 * 문구는 실제 상품 속성(꽃대·봉오리·색·향 등)에 맞춘 중립적인 표현으로 두고, 운영 중에 판매자 화면을 보고 다듬는다.
 */
export const FREQUENT_PICK_CRITERIA = [
  '꽃대가 곧게 뻗은 것',
  '봉오리가 단단한 것',
  '꽃송이가 큰 것',
  '색이 선명하고 고른 것',
  '향이 은은한 것',
  '잎이 싱싱한 것',
] as const;

/** 앞뒤 공백을 걷고 빈칸·중복을 뺀다. 입력 순서는 그대로 둔다. */
export function normalizePickCriteria(input: unknown): string[] {
  if (!Array.isArray(input)) return [];
  const seen = new Set<string>();
  const result: string[] = [];
  for (const raw of input) {
    if (typeof raw !== 'string') continue;
    const value = raw.trim();
    if (!value || seen.has(value)) continue;
    seen.add(value);
    result.push(value);
  }
  return result;
}

/** 저장된 값에서 읽을 때 쓰는 정리. 상한을 넘는 값은 버린다. */
export function sanitizePickCriteria(input: unknown): string[] {
  return normalizePickCriteria(input)
    .filter((value) => textLength(value) <= PRODUCT_PICK_CRITERION_MAX_LENGTH)
    .slice(0, PRODUCT_PICK_CRITERIA_MAX);
}

/** 하나를 넣을 수 있으면 넣은 새 배열을, 빈칸·중복·너무 길거나 가득 찼으면 원래 배열을 돌려준다. */
export function addPickCriterion(current: readonly string[], candidate: string): string[] {
  const value = candidate.trim();
  if (!value) return [...current];
  if (textLength(value) > PRODUCT_PICK_CRITERION_MAX_LENGTH) return [...current];
  if (current.includes(value)) return [...current];
  if (current.length >= PRODUCT_PICK_CRITERIA_MAX) return [...current];
  return [...current, value];
}

/** 자주 쓰는 기준 칩처럼 누르면 넣고 다시 누르면 빼는 동작. */
export function togglePickCriterion(current: readonly string[], candidate: string): string[] {
  const value = candidate.trim();
  if (!value) return [...current];
  if (current.includes(value)) return current.filter((item) => item !== value);
  return addPickCriterion(current, value);
}

export type PickCriteriaBodyResult =
  | { ok: true; criteria: string[] }
  | { ok: false; error: string };

/** 제출 본문에 넣을 고르는 기준. 정리한 뒤 상한을 넘으면 오류로 돌려준다. */
export function pickCriteriaBody(input: unknown): PickCriteriaBodyResult {
  const criteria = normalizePickCriteria(input);
  if (criteria.length > PRODUCT_PICK_CRITERIA_MAX) {
    return {
      ok: false,
      error: `고르는 기준은 ${PRODUCT_PICK_CRITERIA_MAX}개까지 넣을 수 있어요.`,
    };
  }
  if (criteria.some((value) => textLength(value) > PRODUCT_PICK_CRITERION_MAX_LENGTH)) {
    return {
      ok: false,
      error: `고르는 기준은 하나에 ${PRODUCT_PICK_CRITERION_MAX_LENGTH}자까지 쓸 수 있어요.`,
    };
  }
  return { ok: true, criteria };
}

/** 상품 응답(또는 임시저장)의 `pickCriteria` 값을 폼 값으로 읽는다. */
export function pickCriteriaFromProduct(data: unknown): string[] {
  if (typeof data !== 'object' || data === null) return [];
  return sanitizePickCriteria((data as { pickCriteria?: unknown }).pickCriteria);
}
