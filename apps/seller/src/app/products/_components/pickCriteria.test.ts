import {
  PRODUCT_PICK_CRITERIA_MAX,
  PRODUCT_PICK_CRITERION_MAX_LENGTH,
} from '@greenhub/shared';
import { describe, expect, it } from 'vitest';
import {
  addPickCriterion,
  FREQUENT_PICK_CRITERIA,
  normalizePickCriteria,
  pickCriteriaBody,
  pickCriteriaFromProduct,
  sanitizePickCriteria,
  togglePickCriterion,
} from './pickCriteria';

describe('pickCriteria', () => {
  it('자주 쓰는 기준은 4~6개이고 하나에 40자 이하다', () => {
    expect(FREQUENT_PICK_CRITERIA.length).toBeGreaterThanOrEqual(4);
    expect(FREQUENT_PICK_CRITERIA.length).toBeLessThanOrEqual(6);
    for (const criterion of FREQUENT_PICK_CRITERIA) {
      expect(criterion.length).toBeLessThanOrEqual(PRODUCT_PICK_CRITERION_MAX_LENGTH);
    }
  });

  it('앞뒤 공백을 걷고 빈칸·중복을 뺀다', () => {
    expect(normalizePickCriteria([' 꽃대가 곧은 것 ', '', '   ', '꽃대가 곧은 것', 3, '향이 좋은 것'])).toEqual([
      '꽃대가 곧은 것',
      '향이 좋은 것',
    ]);
    expect(normalizePickCriteria('꽃대가 곧은 것')).toEqual([]);
  });

  it('상한을 넘는 값은 저장된 값에서 버린다', () => {
    expect(
      sanitizePickCriteria(['가'.repeat(PRODUCT_PICK_CRITERION_MAX_LENGTH + 1), '봉오리가 단단한 것']),
    ).toEqual(['봉오리가 단단한 것']);
    const many = Array.from({ length: PRODUCT_PICK_CRITERIA_MAX + 2 }, (_, i) => `기준 ${i + 1}`);
    expect(sanitizePickCriteria(many)).toHaveLength(PRODUCT_PICK_CRITERIA_MAX);
    expect(pickCriteriaFromProduct({ pickCriteria: many })).toHaveLength(PRODUCT_PICK_CRITERIA_MAX);
    expect(pickCriteriaFromProduct(null)).toEqual([]);
  });

  it('직접 쓴 기준은 공백 정리 뒤 빈칸·중복·40자 초과·최대 개수 초과를 넣지 않는다', () => {
    expect(addPickCriterion([], '  봉오리가 단단한 것  ')).toEqual(['봉오리가 단단한 것']);
    expect(addPickCriterion(['봉오리가 단단한 것'], '   ')).toEqual(['봉오리가 단단한 것']);
    expect(addPickCriterion(['봉오리가 단단한 것'], '봉오리가 단단한 것')).toEqual([
      '봉오리가 단단한 것',
    ]);
    expect(addPickCriterion([], '가'.repeat(PRODUCT_PICK_CRITERION_MAX_LENGTH + 1))).toEqual([]);
    const full = Array.from({ length: PRODUCT_PICK_CRITERIA_MAX }, (_, i) => `기준 ${i + 1}`);
    expect(addPickCriterion(full, '새 기준')).toHaveLength(PRODUCT_PICK_CRITERIA_MAX);
  });

  it('칩은 한 번 누르면 넣고 다시 누르면 뺀다', () => {
    const added = togglePickCriterion([], '향이 은은한 것');
    expect(added).toEqual(['향이 은은한 것']);
    expect(togglePickCriterion(added, '향이 은은한 것')).toEqual([]);
  });

  it('제출 본문은 정리한 값을 돌려주고 상한을 넘으면 오류로 돌려준다', () => {
    expect(pickCriteriaBody([' 꽃대가 곧게 뻗은 것 ', '', '꽃대가 곧게 뻗은 것'])).toEqual({
      ok: true,
      criteria: ['꽃대가 곧게 뻗은 것'],
    });
    const many = Array.from({ length: PRODUCT_PICK_CRITERIA_MAX + 1 }, (_, i) => `기준 ${i + 1}`);
    expect(pickCriteriaBody(many).ok).toBe(false);
    expect(
      pickCriteriaBody(['가'.repeat(PRODUCT_PICK_CRITERION_MAX_LENGTH + 5)]).ok,
    ).toBe(false);
  });

  it('API 기준으로 40자인 한글 39자+🌹 기준은 불러오기와 저장에서 살아남는다', () => {
    const boundary = `${'가'.repeat(39)}🌹`;
    const over = `${'가'.repeat(40)}🌹`;
    expect(pickCriteriaFromProduct({ pickCriteria: [boundary] })).toEqual([boundary]);
    expect(sanitizePickCriteria([boundary, over])).toEqual([boundary]);
    expect(addPickCriterion([], boundary)).toEqual([boundary]);
    expect(addPickCriterion([], over)).toEqual([]);
    expect(pickCriteriaBody([boundary])).toEqual({ ok: true, criteria: [boundary] });
    expect(pickCriteriaBody([over]).ok).toBe(false);
  });

  it('FE0F가 붙은 글자도 API 기준으로 세어 경계값을 지킨다', () => {
    const boundary = `${'가'.repeat(39)}❤️`;
    expect(pickCriteriaBody([boundary])).toEqual({ ok: true, criteria: [boundary] });
    expect(sanitizePickCriteria([boundary])).toEqual([boundary]);
  });
});
