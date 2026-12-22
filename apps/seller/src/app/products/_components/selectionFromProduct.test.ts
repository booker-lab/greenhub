import { describe, expect, it } from 'vitest';
import { defaultSelection, selectionFromProduct, type SelectionForm } from './TouchSelector';

describe('selectionFromProduct', () => {
  it('colors만 있는 예전 상품은 기본값을 채우고 colors를 유지한다', () => {
    expect(selectionFromProduct({ colors: ['레드', '핑크'] })).toEqual({
      ...defaultSelection(),
      colors: ['레드', '핑크'],
    });
  });

  it('완전한 selection은 그대로 유지한다', () => {
    const selection: SelectionForm = {
      colors: ['화이트'],
      stemType: '쌍대',
      fragrance: 'strong',
      bloomCondition: 'full',
      careLevel: 'hard',
      bundleUnit: '단',
    };
    expect(selectionFromProduct({ selection, colors: ['무시'] })).toEqual(selection);
  });

  it('키가 빠진 selection은 빠진 키만 기본값으로 채운다', () => {
    expect(
      selectionFromProduct({ selection: { colors: ['옐로'], stemType: '3대', fragrance: 'light' } }),
    ).toEqual({
      ...defaultSelection(),
      colors: ['옐로'],
      stemType: '3대',
      fragrance: 'light',
    });
  });
});
