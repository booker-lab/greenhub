import { PRODUCT_PICK_CRITERION_MAX_LENGTH } from '@greenhub/shared';
import { describe, expect, it } from 'vitest';
import { DRAFT_AUTOSAVE_DELAY_MS, draftAutoSaveAction, draftSnapshot, restoreProductDraft } from './productDraft';
import { defaultExtras } from './productExtras';
import type { ProductFormData } from './productForm.types';

function baseForm(): ProductFormData {
  return {
    name: '',
    category: 'cut_flower',
    deliverySize: 'small',
    price: '',
    saleType: 'normal',
    groupConfig: {
      minQuantity: '10',
      targetQuantity: '50',
      maxPerPerson: '5',
      recruitDeadline: '',
      groupDeliveryDate: '',
      groupDeliveryMethod: 'direct',
    },
    images: [],
    photoByKind: {},
    varietyId: '',
    selection: {
      colors: [],
      stemType: '외대',
      fragrance: 'none',
      bloomCondition: 'half',
      careLevel: 'normal',
      bundleUnit: '',
    },
    pickCriteria: [],
    extras: defaultExtras(),
    marketRef: { flowerGubn: '', pumName: '', goodName: '', grade: '', unitsPerItem: '1' },
  };
}

describe('draftAutoSaveAction', () => {
  it('신규 등록에서 바뀐 입력은 자동 저장한다', () => {
    const form = { ...baseForm(), name: '장미' };
    expect(
      draftAutoSaveAction({
        mode: 'create',
        form,
        pristine: baseForm(),
        changedThisVisit: false,
      }),
    ).toBe('save');
  });

  it('신규 등록·처음 상태·이번에 바꾼 적 없음은 아무것도 하지 않는다', () => {
    expect(
      draftAutoSaveAction({
        mode: 'create',
        form: baseForm(),
        pristine: baseForm(),
        changedThisVisit: false,
      }),
    ).toBe('none');
  });

  it('신규 등록·처음 상태라도 이번에 바꾼 적이 있으면 임시저장을 지운다', () => {
    expect(
      draftAutoSaveAction({
        mode: 'create',
        form: baseForm(),
        pristine: baseForm(),
        changedThisVisit: true,
      }),
    ).toBe('clear');
  });

  it('수정 모드는 바뀐 입력이 있어도 아무것도 하지 않는다', () => {
    const form = { ...baseForm(), name: '장미' };
    expect(
      draftAutoSaveAction({
        mode: 'edit',
        form,
        pristine: baseForm(),
        changedThisVisit: true,
      }),
    ).toBe('none');
  });
});

describe('draftSnapshot', () => {
  it('한 화면 폼 값을 그대로 담고 단계 표시는 넣지 않는다', () => {
    const saved = JSON.parse(draftSnapshot({ ...baseForm(), name: '장미' })) as Record<string, unknown>;
    expect(saved.name).toBe('장미');
    expect(saved).not.toHaveProperty('_step');
  });

  it('디바운스 간격은 800ms다', () => {
    expect(DRAFT_AUTOSAVE_DELAY_MS).toBe(800);
  });
});

describe('restoreProductDraft', () => {
  it('새 모양 임시저장을 그대로 복원한다', () => {
    const form = {
      ...baseForm(),
      name: '장미',
      price: '23000',
      pickCriteria: ['꽃대가 곧게 뻗은 것', '봉오리가 단단한 것'],
    };
    expect(restoreProductDraft(draftSnapshot(form), baseForm())).toEqual(form);
  });

  it('선택지의 문구 받기를 복원하고, 칸이 없던 옛 임시저장은 꺼짐으로 읽는다', () => {
    const choice = (id: string, extra: object) => ({ id, label: id, priceDelta: '', ...extra });
    const restored = (choices: object[]) =>
      restoreProductDraft(
        JSON.stringify({ extras: { options: [{ id: 'g1', name: '문구 택', choices }] } }),
        baseForm(),
      )?.extras.options[0].choices.map(({ asksTagText }) => asksTagText);
    expect(
      restored([
        choice('c1', { asksTagText: true }),
        choice('c2', { asksTagText: false }),
        choice('c3', {}),
        choice('c4', { asksTagText: 'true' }),
      ]),
    ).toEqual([true, false, false, false]);
  });

  it('사진 종류를 사진과 함께 복원하고, 사진에 없는 주소와 모르는 종류는 버린다', () => {
    const form = { ...baseForm(), images: ['a', 'b'], photoByKind: { whole: 'b' } };
    expect(restoreProductDraft(draftSnapshot(form), baseForm())).toEqual(form);
    const broken = JSON.stringify({ ...form, photoByKind: { whole: 'gone', back: 'a', scale: 'a' } });
    expect(restoreProductDraft(broken, baseForm())?.photoByKind).toEqual({ scale: 'a' });
  });

  it('예전 5단계 마법사 임시저장을 읽어도 깨지지 않고 모르는 칸은 버린다', () => {
    const legacy = JSON.stringify({
      name: '예전 장미',
      price: '23000',
      category: 'cut_flower',
      deliverySize: 'small',
      saleType: 'normal',
      images: ['https://example.com/a.jpg'],
      varietyId: 'var-1',
      selection: { colors: ['레드'], stemType: '외대', fragrance: 'none', bloomCondition: 'half' },
      sellerNote: '예전 판매자 메모',
      content: { headline: '예전 AI 문구', description: '예전 설명', isEditedByUser: true },
      sellerOverride: true,
      extras: {
        heightCm: '60',
        careGuide: { watering: '겉흙이 마르면', light: '', temperature: '', repotting: '' },
        notice: { origin: '국내산(경기도 이천)' },
        removedField: '무시',
      },
      marketRef: { flowerGubn: '1', pumName: '장미', unitsPerItem: '1' },
      _step: 4,
      unknownTopLevel: '무시',
    });

    const restored = restoreProductDraft(legacy, baseForm());
    expect(restored).not.toBeNull();
    expect(restored).toMatchObject({
      name: '예전 장미',
      price: '23000',
      images: ['https://example.com/a.jpg'],
      photoByKind: {},
      varietyId: 'var-1',
      pickCriteria: [],
      extras: { heightCm: '60', notice: { origin: '국내 재배' } },
      marketRef: { flowerGubn: '1', pumName: '장미', unitsPerItem: '1' },
    });
    expect(restored?.selection.colors).toEqual(['레드']);
    expect(restored).not.toHaveProperty('_step');
    expect(restored).not.toHaveProperty('content');
    expect(restored).not.toHaveProperty('sellerNote');
    expect(restored).not.toHaveProperty('sellerOverride');
    expect(restored).not.toHaveProperty('unknownTopLevel');
    expect(restored?.extras).not.toHaveProperty('careGuide');
    expect(restored?.extras).not.toHaveProperty('removedField');
  });

  it('임시저장의 원산지는 예전 자동 채움만 지금 기본값으로 바꾸고 직접 쓴 값은 그대로 둔다', () => {
    const restoredOrigin = (origin: string) =>
      restoreProductDraft(
        JSON.stringify({ name: '장미', category: 'orchid', extras: { notice: { origin } } }),
        baseForm(),
      )?.extras.notice.origin;
    expect(restoredOrigin('국내산(경기도 이천)')).toBe('국내 재배');
    expect(restoredOrigin('국내산(경기도 여주)')).toBe('국내산(경기도 여주)');
  });

  it('임시저장의 고르는 기준은 공백을 걷고 상한 밖 값은 버린다', () => {
    const raw = JSON.stringify({
      name: '장미',
      pickCriteria: [
        ' 꽃대가 곧게 뻗은 것 ',
        '',
        '꽃대가 곧게 뻗은 것',
        3,
        '가'.repeat(PRODUCT_PICK_CRITERION_MAX_LENGTH + 1),
      ],
    });
    const restored = restoreProductDraft(raw, baseForm());
    expect(restored?.pickCriteria).toEqual(['꽃대가 곧게 뻗은 것']);
  });

  it('읽을 수 없는 값은 null로 돌려준다', () => {
    expect(restoreProductDraft(null, baseForm())).toBeNull();
    expect(restoreProductDraft('', baseForm())).toBeNull();
    expect(restoreProductDraft('{not json', baseForm())).toBeNull();
    expect(restoreProductDraft('[]', baseForm())).toBeNull();
  });
});
