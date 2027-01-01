'use client';

import { apiPathSegment, FEATURE_KEYS, type Product } from '@greenhub/shared';
import { useEffect, useRef, useState } from 'react';
import { useResettableTimeout } from '@/hooks/useResettableTimeout';
import { apiJson } from '@/lib/api';
import { isFeatureOn } from '@/lib/features';
import { marketRefBody } from '@/lib/market-price';
import { useTokenRef } from '@/lib/use-token-ref';
import { photoByKindBody } from './photoKind';
import { pickCriteriaBody } from './pickCriteria';
import {
  DRAFT_AUTOSAVE_DELAY_MS,
  draftAutoSaveAction,
  draftSnapshot,
  restoreProductDraft,
} from './productDraft';
import {
  type ExtrasBodyResult,
  extrasBody,
  fillNoticeDefaults,
  type NoticeStoreDefaults,
  noticeBody,
} from './productExtras';
import {
  defaultForm,
  type GroupConfigForm,
  type ProductFormData,
  type ProductFormProps,
} from './productForm.types';
import {
  ALL_DETAIL_FIELDS,
  coreProductPayload,
  editProductPayload,
  filledDetailFields,
} from './productPayload';
import { selectionFromProduct } from './TouchSelector';
import { useDetailPackageImport } from './useDetailPackageImport';

/** 상품정보제공고시의 빈 칸만 기본값(원산지=분류별 기본값, 생산자=매장명, 상담 전화=사업자 프로필 연락처)으로 채운다. */
function withNoticeDefaults(form: ProductFormData, defaults: NoticeStoreDefaults): ProductFormData {
  return {
    ...form,
    extras: { ...form.extras, notice: fillNoticeDefaults(form.extras.notice, { ...defaults, category: form.category }) },
  };
}

/** 한 화면 상품 등록·수정 폼의 상태·검증·임시저장·제출 로직을 모두 담는 훅. */
export function useProductForm({
  mode,
  productId,
  storeId,
  token,
  initialData,
  onSuccess,
}: ProductFormProps) {
  const draftKey = mode === 'create' ? 'product_draft_new' : `product_draft_${productId}`;

  // 매장에서 읽은 고시 기본값. 폼을 새로 채울 때마다 빈 칸에만 넣는다.
  const noticeDefaults = useRef<NoticeStoreDefaults>({ producer: '', csPhone: '' });
  // 토큰 갱신만으로 매장 정보를 다시 읽어 판매자가 비운 고시 칸을 다시 채우지 않는다.
  const { tokenRef, hasToken } = useTokenRef(token);

  const [form, setForm] = useState<ProductFormData>(() =>
    initialData ? { ...defaultForm(), ...initialData } : defaultForm(),
  );
  const [availableStemTypes, setAvailableStemTypes] = useState<string[] | undefined>(undefined);
  const [submitting, setSubmitting] = useState(false);
  // 고른 사진이 다 올라가기 전에 저장하면 그 사진이 빠지므로, 올리는 동안 저장을 막는다.
  const [photosUploading, setPhotosUploading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [draftSaved, setDraftSaved] = useState(false);
  const [draftResetCount, setDraftResetCount] = useState(0);
  const draftSavedResetTimer = useResettableTimeout();
  // 신규 등록 자동 임시저장 타이머. 언마운트하면 useResettableTimeout이 해제한다.
  const draftAutoSaveTimer = useResettableTimeout();
  // 이번 방문에 임시저장을 예약했거나 실제로 저장했는지. 복원 직후 같은 커밋에서는 false다.
  const draftChangedThisVisit = useRef(false);
  const detailPackage = useDetailPackageImport({
    mode,
    productId,
    storeId,
    token,
    form,
    storedName: (mode === 'edit' && initialData?.name?.trim()) || '',
    setForm,
    availableStemTypes,
    setAvailableStemTypes,
    busy: submitting || photosUploading,
    setPhotosUploading,
  });

  // 신규 등록 시에만 localStorage 임시저장 복원. 예전 5단계 마법사 때 저장한 값도 읽는다.
  useEffect(() => {
    if (initialData) return;
    try {
      const saved = localStorage.getItem(draftKey);
      if (!saved) return;
      const restored = restoreProductDraft(saved, defaultForm());
      if (restored) setForm(withNoticeDefaults(restored, noticeDefaults.current));
    } catch {}
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [draftKey, initialData]);

  // 수정 모드: 비동기로 도착한 initialData 반영
  // biome-ignore lint/correctness/useExhaustiveDependencies: 불러온 상품이 바뀔 때만 폼을 새로 채운다
  useEffect(() => {
    if (initialData?.name) {
      setForm(withNoticeDefaults({ ...defaultForm(), ...initialData }, noticeDefaults.current));
      // 폼을 통째로 바꿨으므로 앞의 불러오기를 잇거나 되돌리지 않는다.
      detailPackage.clear();
    }
  }, [initialData?.name, initialData]);

  // 신규 등록: 입력이 바뀌면 잠시 뒤 자동 임시저장한다(다른 탭에 다녀와도 남게).
  // 이번 방문에 바꿨다가 처음 상태로 되돌리면 남아 있던 임시저장도 지운다.
  useEffect(() => {
    const pristine = withNoticeDefaults(defaultForm(), noticeDefaults.current);
    const action = draftAutoSaveAction({
      mode,
      form,
      pristine,
      changedThisVisit: draftChangedThisVisit.current,
    });
    if (action === 'none') {
      draftAutoSaveTimer.clear();
      return;
    }
    if (action === 'clear') {
      draftAutoSaveTimer.clear();
      try {
        localStorage.removeItem(draftKey);
      } catch {}
      return;
    }
    draftChangedThisVisit.current = true;
    draftAutoSaveTimer.schedule(() => {
      try {
        localStorage.setItem(draftKey, draftSnapshot(form));
      } catch {}
    }, DRAFT_AUTOSAVE_DELAY_MS);
  }, [mode, form, draftKey, draftAutoSaveTimer]);

  // 매장 이름·연락처를 읽어 고시의 빈 생산자·상담 전화 칸을 채운다. 실패하면 빈 칸으로 두고 판매자가 직접 쓴다.
  useEffect(() => {
    if (!storeId || !hasToken) return;
    let active = true;
    apiJson<{ name?: string; phone?: string }>(
      `/stores/${apiPathSegment(storeId)}`,
      tokenRef.current,
    )
      .then((store) => {
        if (!active) return;
        const defaults = { producer: store.name?.trim() ?? '', csPhone: store.phone?.trim() ?? '' };
        noticeDefaults.current = defaults;
        setForm((prev) => withNoticeDefaults(prev, defaults));
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [storeId, hasToken, tokenRef]);

  // 상세페이지 화면이 고치는 칸(사진·크기·꽃대·고르는 기준) 가운데 이 화면에 보이고 저장할 것.
  // 수정 화면은 파일로 채운 칸만 보인다. 되돌리면 다시 숨고 저장 본문에도 넣지 않는다.
  const detailFields =
    mode === 'create' ? ALL_DETAIL_FIELDS : filledDetailFields(detailPackage.filledKeys);

  function set<K extends keyof ProductFormData>(key: K, value: ProductFormData[K]) {
    setForm((prev) => ({ ...prev, [key]: value }));
  }

  function setGroupConfig<K extends keyof GroupConfigForm>(key: K, value: GroupConfigForm[K]) {
    setForm((prev) => ({ ...prev, groupConfig: { ...prev.groupConfig, [key]: value } }));
  }

  function handleDraftSave() {
    draftChangedThisVisit.current = true;
    try {
      localStorage.setItem(draftKey, draftSnapshot(form));
      setDraftSaved(true);
      draftSavedResetTimer.schedule(() => setDraftSaved(false), 2000);
    } catch {}
  }

  function handleDraftReset() {
    draftAutoSaveTimer.clear();
    try {
      localStorage.removeItem(draftKey);
    } catch {}
    setForm(withNoticeDefaults(defaultForm(), noticeDefaults.current));
    detailPackage.clear();
    setDraftResetCount((count) => count + 1);
    setError(null);
  }

  function validateSubmit(): string | null {
    if (!form.name.trim()) return '상품명을 입력해주세요.';
    if (form.selection.colors.length === 0) return '색상을 하나 이상 선택해주세요.';
    if (!form.price || Number.isNaN(Number(form.price)) || Number(form.price) < 0) {
      return '올바른 가격을 입력해주세요.';
    }
    if (form.saleType === 'group') {
      const g = form.groupConfig;
      if (!g.minQuantity || Number(g.minQuantity) < 1) return '최소 수량을 입력해주세요.';
      if (!g.targetQuantity || Number(g.targetQuantity) < 1) return '목표 수량을 입력해주세요.';
      if (!g.maxPerPerson || Number(g.maxPerPerson) < 1)
        return '1인 최대 구매 수량을 입력해주세요.';
      if (!g.recruitDeadline) return '모집 마감일시를 입력해주세요.';
      if (!g.groupDeliveryDate) return '배송 예정일을 입력해주세요.';
      if (Number(g.minQuantity) > Number(g.targetQuantity))
        return '최소 수량은 목표 수량보다 클 수 없습니다.';
      if (new Date(g.recruitDeadline) <= new Date())
        return '모집 마감일시는 현재 시각 이후여야 합니다.';
      if (new Date(g.groupDeliveryDate) <= new Date(g.recruitDeadline))
        return '배송 예정일은 모집 마감일 이후여야 합니다.';
    }
    return null;
  }

  async function handleSubmit() {
    if (photosUploading) return;
    const err = validateSubmit();
    if (err) {
      setError(err);
      return;
    }
    const pickCriteria = pickCriteriaBody(form.pickCriteria);
    if (!pickCriteria.ok) {
      setError(pickCriteria.error);
      return;
    }
    // 상품정보제공고시는 법정 표시라 기능 토글과 상관없이 항상 보낸다.
    const notice = noticeBody(form.extras.notice);
    if (!notice.ok) {
      setError(notice.error);
      return;
    }
    // 경매 시세 연결은 판매자 전용이라 항상 보낸다. 고치기에서 null은 연결을 지운다.
    const marketRef = marketRefBody(form.marketRef);
    if (!marketRef.ok) {
      setError(marketRef.error);
      return;
    }
    let extras: ExtrasBodyResult | null = null;
    if (FEATURE_KEYS.some(isFeatureOn)) {
      extras = extrasBody(form.extras);
      if (!extras.ok) {
        setError(extras.error);
        return;
      }
    }

    // content(AI 문구)·sellerNote·sellerOverride·careGuide는 본문에 넣지 않는다.
    // PATCH는 보낸 칸만 바꾸므로 수정 때 기존 저장값이 그대로 남는다.
    const body: Record<string, unknown> = {
      ...coreProductPayload({ ...form, pickCriteria: pickCriteria.criteria }),
      // 수정 화면은 파일로 바꾼 사진만 보낸다. 그때는 종류를 모두 지웠어도 보내 앞 사진의 종류를 남기지 않는다.
      ...photoByKindBody(form.images, form.photoByKind, mode === 'edit'),
      notice: notice.body,
    };
    if (marketRef.body || mode === 'edit') body.marketRef = marketRef.body;
    if (extras) Object.assign(body, extras.body);
    if (form.saleType === 'group') {
      body.groupConfig = {
        minQuantity: Number(form.groupConfig.minQuantity),
        targetQuantity: Number(form.groupConfig.targetQuantity),
        maxPerPerson: Number(form.groupConfig.maxPerPerson),
        recruitDeadline: new Date(form.groupConfig.recruitDeadline).toISOString(),
        groupDeliveryDate: new Date(form.groupConfig.groupDeliveryDate).toISOString(),
        groupDeliveryMethod: form.groupConfig.groupDeliveryMethod,
        deliveryFeeDiscount: 0,
      };
    }

    detailPackage.stop();
    setSubmitting(true);
    setError(null);
    try {
      const url =
        mode === 'create'
          ? `/stores/${apiPathSegment(storeId)}/products`
          : `/stores/${apiPathSegment(storeId)}/products/${apiPathSegment(productId)}`;
      const payload =
        mode === 'create'
          ? body
          : editProductPayload(
              body,
              selectionFromProduct(await apiJson<Partial<Product>>(`${url}/owner`, token)).stemType,
              detailFields,
            );
      const saved = await apiJson<{ id?: string }>(url, token, {
        method: mode === 'create' ? 'POST' : 'PATCH',
        body: JSON.stringify(payload),
      });
      draftAutoSaveTimer.clear();
      localStorage.removeItem(draftKey);
      detailPackage.clear();
      onSuccess(saved.id);
    } catch (e) {
      setError(e instanceof Error ? e.message : '오류가 발생했습니다.');
    } finally {
      setSubmitting(false);
    }
  }

  // 수정 화면은 임시저장이 없어 저장하지 않고 나갈 때 묻는다. 저절로 채운 고시 기본값은 고친 것으로 세지 않는다.
  // 불러오기가 덮은 쓰던 글은 임시저장에도 없고 되돌리기로만 살릴 수 있어, 등록 화면에서도 묻는다.
  const stored = mode === 'edit' ? { ...defaultForm(), ...initialData } : defaultForm();
  const unsaved =
    detailPackage.holdsUnsaved(stored) ||
    (mode === 'edit' &&
      (photosUploading ||
        draftSnapshot(form) !== draftSnapshot(withNoticeDefaults(stored, noticeDefaults.current))));

  return {
    form,
    set,
    setGroupConfig,
    unsaved,
    availableStemTypes,
    setAvailableStemTypes,
    submitting,
    photosUploading,
    setPhotosUploading,
    detailPackage,
    detailFields,
    error,
    draftSaved,
    draftResetCount,
    handleDraftSave,
    handleDraftReset,
    handleSubmit,
  };
}
