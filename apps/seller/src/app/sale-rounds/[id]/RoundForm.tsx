'use client';

import type { Product } from '@greenhub/shared';
import { Alert, AlertDescription, AlertTitle } from '@greenhub/ui/components/alert';
import { Input } from '@greenhub/ui/components/input';
import { Save } from 'lucide-react';
import { useSession } from 'next-auth/react';
import { type ReactNode, useCallback, useEffect, useId, useMemo, useRef, useState } from 'react';
import { FIELD_INPUT, FooterBar, MAIN_BUTTON, SUB_BUTTON } from '@/components/form-parts';
import { useMarketSummaries } from '@/hooks/useMarketPrices';
import type {
  CreateSaleRoundInput,
  SaleRoundItemInput,
  SellerSaleRound,
} from '@/hooks/useSaleRounds';
import { useVarieties } from '@/hooks/useVarieties';
import { Button, LoadingButton } from '../../../components/Button';
import { Field, FieldLabel } from '../../../components/Field';
import {
  createRoundDraft,
  isRoundDraftDirty,
  parseRoundDraft,
  ROUND_DRAFT_SAVE_DELAY_MS,
  readStoredDraft,
  removeStoredDraft,
  resolveRoundDraft,
  roundDraftStorageKey,
  serializeRoundDraft,
  writeStoredDraft,
} from './RoundForm.draft';
import {
  buildSaleRoundItemInputs,
  countEmptyDetailSlots,
  isSaveConflict,
  moveItem,
  parseKstDateTimeInput,
  readSafeHttpUrl,
  roundEditLockNotice,
  validateRoundFormInput,
  withDisplayOrder,
} from './RoundForm.logic';
import {
  CarrotLinksSection,
  ConditionsSection,
  type CopyFeedback,
  type FormDraft,
  FormSection,
  type NumericValue,
  ProductsSection,
  SavedRoundSections,
  ScheduleSection,
} from './RoundForm.sections';
import { SaveFirstNotice } from './SaveFirstNotice';

export interface RoundFormProductLink {
  productId: string;
  url: string;
}

export interface RoundFormCarrotLinks {
  representativeUrl: string | null;
  productLinks: readonly RoundFormProductLink[];
}

export interface RoundFormProps {
  round: SellerSaleRound;
  products: readonly Product[];
  carrotLinks: RoundFormCarrotLinks;
  onSave: (input: CreateSaleRoundInput) => Promise<void>;
  disabled?: boolean;
  /** 서버가 수정을 받지 않는 회차(판매 시작 뒤 등) — 내용만 보여 주고 저장 버튼을 숨긴다. */
  readOnly?: boolean;
  /** 새 회차 화면 — 임시저장 키를 'new'로 쓰고 서버 updatedAt과 비교하지 않는다. */
  isNew?: boolean;
  /**
   * 새 회차 값을 어디서 가져왔는지 알리는 자리. 남은 임시저장을 불러왔으면 그 안내가 대신 보인다.
   * discard는 고친 입력과 임시저장을 버린다(다른 값으로 다시 채우기 전에 부른다).
   */
  templateNotice?: (discard: () => void) => ReactNode;
  /** 저장하지 않은 입력이 있는지 알린다. 폼이 사라지면 null이다. */
  onUnsavedChange?: (unsaved: boolean | null) => void;
  /** 저장하지 않은 입력 때문에 상태 변경을 막을 때마다 하나씩 는다(0이면 안내 없음) — 안내를 띄우고 저장 버튼으로 데려간다. */
  saveRequest?: number;
  /** 저장이 409로 거절됐을 때 회차를 새로 불러온다. */
  onReload?: () => void;
}

/** 임시저장 복원 안내: 불러옴 / 서버 회차가 더 새로워 버림. */
type DraftNotice = 'restored' | 'stale' | null;

function readInteger(value: NumericValue): number | null {
  const text = String(value);
  if (!/^\d+$/.test(text)) return null;
  const parsed = Number(text);
  return Number.isSafeInteger(parsed) ? parsed : null;
}

export function RoundForm({
  round,
  products,
  carrotLinks,
  onSave,
  disabled = false,
  readOnly = false,
  isNew = false,
  templateNotice,
  onUnsavedChange,
  saveRequest = 0,
  onReload,
}: RoundFormProps) {
  const [draft, setDraft] = useState(() => createRoundDraft(round));
  // 입력이 바뀌었는지 비교할 기준(서버 값·새 회차 기본값).
  const [baseline, setBaseline] = useState(() => createRoundDraft(round));
  const [draftNotice, setDraftNotice] = useState<DraftNotice>(null);
  // 저장에 성공한 뒤 다시 고치기 전까지는 임시저장·이탈 경고를 쉰다.
  const [draftSuspended, setDraftSuspended] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const saveButtonRef = useRef<HTMLButtonElement | null>(null);
  const [validationErrors, setValidationErrors] = useState<string[]>([]);
  const nameId = useId();
  const [saveFeedback, setSaveFeedback] = useState<(CopyFeedback & { conflict?: boolean }) | null>(
    null,
  );
  const [copyFeedback, setCopyFeedback] = useState<CopyFeedback | null>(null);
  const busy = disabled || submitting;
  // 읽기 전용 회차(판매 시작 뒤)는 임시저장을 쓰지도 복원하지도 않는다.
  const draftEnabled = !readOnly;
  const draftKey = roundDraftStorageKey(round.storeId, isNew ? null : round.id);
  const baseUpdatedAt = isNew ? null : round.updatedAt;
  const savingRef = useRef(false);
  // 방금 저장했는지. 저장된 회차를 다시 받아 폼을 새로 채울 때 "저장 완료"를 한 번 남긴다.
  const justSavedRef = useRef(false);
  const saveTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const pendingWriteRef = useRef<(() => void) | null>(null);
  // 마지막으로 저장(또는 복원)한 입력. 같은 입력을 다시 쓰지 않고, null이면 저장된 초안이 없다.
  const lastStoredRef = useRef<string | null>(null);

  const cancelPendingDraft = useCallback(() => {
    if (saveTimerRef.current !== null) clearTimeout(saveTimerRef.current);
    saveTimerRef.current = null;
    pendingWriteRef.current = null;
  }, []);

  const flushDraft = useCallback(() => {
    const write = pendingWriteRef.current;
    cancelPendingDraft();
    write?.();
  }, [cancelPendingDraft]);

  useEffect(() => {
    // 회차가 바뀌기 전에 미뤄 둔 임시저장을 먼저 써 두고 다시 읽는다.
    flushDraft();
    const next = createRoundDraft(round);
    let initial = next;
    let notice: DraftNotice = null;
    lastStoredRef.current = null;
    // 저장 중 받은 새 회차는 저장 결과이므로 초안을 복원하지 않는다.
    if (draftEnabled && !savingRef.current) {
      const raw = readStoredDraft(draftKey);
      const resolution = resolveRoundDraft({
        stored: parseRoundDraft(raw),
        roundUpdatedAt: baseUpdatedAt,
        now: new Date(),
      });
      if (resolution.kind === 'restore' && isRoundDraftDirty(resolution.draft, next)) {
        initial = resolution.draft;
        notice = 'restored';
        lastStoredRef.current = JSON.stringify(resolution.draft);
      } else if (raw !== null) {
        // 만료·형식 오류·서버가 더 새로운 초안·기본값과 같은 초안은 지운다.
        removeStoredDraft(draftKey);
        if (resolution.kind === 'stale') notice = 'stale';
      }
    }
    setBaseline(next);
    setDraft(initial);
    setDraftNotice(notice);
    setDraftSuspended(false);
    setValidationErrors([]);
    if (justSavedRef.current) justSavedRef.current = false;
    else setSaveFeedback(null);
    setCopyFeedback(null);
  }, [round, draftEnabled, draftKey, baseUpdatedAt, flushDraft]);

  const dirty = useMemo(() => isRoundDraftDirty(draft, baseline), [draft, baseline]);

  // 입력이 멈추면 임시저장한다. 기준과 같아지면 저장된 초안을 지운다.
  useEffect(() => {
    if (!draftEnabled || submitting || draftSuspended) {
      cancelPendingDraft();
      return;
    }
    const serialized = JSON.stringify(draft);
    if (dirty ? serialized === lastStoredRef.current : lastStoredRef.current === null) {
      cancelPendingDraft();
      return;
    }
    pendingWriteRef.current = () => {
      if (dirty) {
        writeStoredDraft(draftKey, serializeRoundDraft(draft, new Date(), baseUpdatedAt));
        lastStoredRef.current = serialized;
      } else {
        removeStoredDraft(draftKey);
        lastStoredRef.current = null;
      }
    };
    if (saveTimerRef.current !== null) clearTimeout(saveTimerRef.current);
    saveTimerRef.current = setTimeout(flushDraft, ROUND_DRAFT_SAVE_DELAY_MS);
  }, [
    draft,
    dirty,
    draftEnabled,
    submitting,
    draftSuspended,
    draftKey,
    baseUpdatedAt,
    cancelPendingDraft,
    flushDraft,
  ]);

  // 다른 메뉴로 이동(언마운트)하거나 탭을 닫기 직전에 미뤄 둔 임시저장을 바로 쓴다.
  useEffect(() => {
    window.addEventListener('pagehide', flushDraft);
    return () => {
      window.removeEventListener('pagehide', flushDraft);
      flushDraft();
    };
  }, [flushDraft]);

  // 저장하지 않은 변경이 있으면 브라우저 이탈(새로고침·탭 닫기)을 경고한다. 저장 중·저장 뒤에는 끈다.
  const unsaved = draftEnabled && dirty && !draftSuspended;
  const warnBeforeUnload = unsaved && !submitting;
  useEffect(() => {
    if (!warnBeforeUnload) return;
    const onBeforeUnload = (event: BeforeUnloadEvent) => {
      flushDraft();
      event.preventDefault();
      event.returnValue = '';
    };
    window.addEventListener('beforeunload', onBeforeUnload);
    return () => window.removeEventListener('beforeunload', onBeforeUnload);
  }, [warnBeforeUnload, flushDraft]);

  // 예약·취소 버튼이 저장하지 않은 입력을 버리지 않도록 화면에 알린다.
  useEffect(() => {
    onUnsavedChange?.(unsaved);
  }, [onUnsavedChange, unsaved]);
  useEffect(() => () => onUnsavedChange?.(null), [onUnsavedChange]);

  // 저장 버튼은 화면 아래에 늘 보이므로 스크롤하지 않고 초점만 옮긴다.
  useEffect(() => {
    if (saveRequest === 0) return;
    saveButtonRef.current?.focus({ preventScroll: true });
  }, [saveRequest]);

  const discardDraft = () => {
    cancelPendingDraft();
    removeStoredDraft(draftKey);
    lastStoredRef.current = null;
    setDraft(baseline);
    setDraftNotice(null);
    setValidationErrors([]);
    setSaveFeedback(null);
  };

  const selectedProductIds = useMemo(
    () => new Set(draft.items.map((item) => item.productId)),
    [draft.items],
  );
  // 경매 시세는 참고값이라 불러오지 못해도 양식은 그대로 쓴다.
  const { data: session } = useSession();
  const { summaries: marketSummaries } = useMarketSummaries(
    round.storeId,
    session?.user.accessToken,
    [...selectedProductIds],
  );
  const availableProducts = products.filter((product) => !selectedProductIds.has(product.id));
  const productPrices = useMemo(
    () => new Map(products.map((product) => [product.id, product.price])),
    [products],
  );
  // 상품은 이미 읽은 자료로 세고, 품종 도감만 한 번 읽는다. 도감을 읽지 못하면 그 칸은 빼고 센다.
  const varieties = useVarieties(
    !readOnly &&
      products.some((product) => product.varietyId && selectedProductIds.has(product.id)),
  );
  const emptyDetailSlots = useMemo(
    () => countEmptyDetailSlots(products, selectedProductIds, varieties),
    [products, selectedProductIds, varieties],
  );
  const representativeUrl = readSafeHttpUrl(carrotLinks.representativeUrl);

  const changeDraft = <K extends keyof FormDraft>(key: K, value: FormDraft[K]) => {
    setDraft((current) => ({ ...current, [key]: value }));
    setSaveFeedback(null);
    setDraftSuspended(false);
  };

  const addProduct = (product: Product) => {
    if (!product.isActive || selectedProductIds.has(product.id)) return;
    changeDraft(
      'items',
      withDisplayOrder([
        ...draft.items,
        {
          key: `new:${product.id}`,
          productId: product.id,
          name: product.name,
          roundPrice: '',
          saleLimitQuantity: '',
          displayOrder: '',
          roundNote: '',
        },
      ]),
    );
  };

  const updateItem = (
    key: string,
    field: 'roundPrice' | 'saleLimitQuantity' | 'roundNote',
    value: NumericValue,
  ) => {
    changeDraft(
      'items',
      draft.items.map((item) => (item.key === key ? { ...item, [field]: value } : item)),
    );
  };

  const getProductLink = (productId: string) => {
    const matches = carrotLinks.productLinks.filter((link) => link.productId === productId);
    if (matches.length !== 1) return null;
    return readSafeHttpUrl(matches[0].url);
  };

  const copyLink = async (url: string, label: string) => {
    setCopyFeedback(null);
    try {
      if (!navigator.clipboard?.writeText) throw new Error('클립보드를 사용할 수 없습니다.');
      await navigator.clipboard.writeText(url);
      setCopyFeedback({ kind: 'success', message: `${label}을(를) 복사했습니다.` });
    } catch {
      setCopyFeedback({
        kind: 'error',
        message: `${label}을(를) 복사하지 못했습니다. 브라우저 권한을 확인해 주세요.`,
      });
    }
  };

  const submit = async () => {
    if (readOnly) return;
    setValidationErrors([]);
    setSaveFeedback(null);

    const scheduleValues = [
      draft.orderOpenAt,
      draft.orderCloseAt,
      draft.auctionAt,
      draft.deliveryStartAt,
      draft.deliveryEndAt,
    ].map(parseKstDateTimeInput);
    const maxDeliveryAddresses = readInteger(draft.maxDeliveryAddresses);
    const maxItemQuantity = readInteger(draft.maxItemQuantity);
    const itemsResult = buildSaleRoundItemInputs(draft.items);
    if (!itemsResult.ok) {
      setValidationErrors([itemsResult.error]);
      return;
    }
    const parsedItems: SaleRoundItemInput[] = itemsResult.items;

    if (scheduleValues.some((value) => value === null)) {
      setValidationErrors(['모든 일정을 올바른 Asia/Seoul 날짜와 시각으로 입력해 주세요.']);
      return;
    }
    if (maxDeliveryAddresses === null || maxItemQuantity === null) {
      setValidationErrors(['배송지 한도와 판매 수량 한도는 정수로 입력해 주세요.']);
      return;
    }

    const [orderOpenAt, orderCloseAt, auctionAt, deliveryStartAt, deliveryEndAt] =
      scheduleValues as string[];
    const input: CreateSaleRoundInput = {
      name: draft.name.trim(),
      schedule: {
        orderOpenAt,
        orderCloseAt,
        auctionAt,
        deliveryStartAt,
        deliveryEndAt,
        timezone: 'Asia/Seoul',
      },
      deliveryRegion: { ...round.deliveryRegion, enabled: draft.deliveryRegionEnabled },
      limits: { maxDeliveryAddresses, maxItemQuantity },
      items: parsedItems,
      ...(round.carrotLandingUrl ? { carrotLandingUrl: round.carrotLandingUrl } : {}),
    };
    const errors = validateRoundFormInput(input);
    if (errors.length > 0) {
      setValidationErrors(errors);
      return;
    }

    setSubmitting(true);
    savingRef.current = true;
    // 저장이 실패해도 입력이 남도록 미뤄 둔 임시저장을 먼저 쓴다.
    flushDraft();
    try {
      await onSave(input);
      if (draftEnabled) {
        cancelPendingDraft();
        removeStoredDraft(draftKey);
        lastStoredRef.current = null;
      }
      setDraftSuspended(true);
      setDraftNotice(null);
      justSavedRef.current = true;
      setSaveFeedback({ kind: 'success', message: '검증된 회차 편집 내용을 저장했습니다.' });
    } catch (error) {
      setSaveFeedback({
        kind: 'error',
        message: error instanceof Error ? error.message : '회차를 저장하지 못했습니다.',
        conflict: isSaveConflict(error),
      });
    } finally {
      savingRef.current = false;
      setSubmitting(false);
    }
  };

  const productsSection = (
    <ProductsSection
      items={draft.items}
      availableProducts={availableProducts}
      productPrices={productPrices}
      busy={busy}
      onAdd={addProduct}
      onRemove={(key) =>
        changeDraft('items', withDisplayOrder(draft.items.filter((item) => item.key !== key)))
      }
      onMove={(key, step) => changeDraft('items', moveItem(draft.items, key, step))}
      onUpdate={updateItem}
      marketSummaries={marketSummaries}
      emptyDetailSlots={emptyDetailSlots}
    />
  );
  const conditionSections = (
    <>
      <FormSection title="회차 기본 정보">
        <Field>
          <FieldLabel htmlFor={nameId} required>
            회차 이름
          </FieldLabel>
          <Input
            id={nameId}
            value={draft.name}
            onChange={(event) => changeDraft('name', event.currentTarget.value)}
            disabled={busy}
            className={FIELD_INPUT}
            required
          />
        </Field>
      </FormSection>
      <ScheduleSection
        draft={draft}
        busy={busy}
        onChange={(key, value) => changeDraft(key, value)}
      />
      <ConditionsSection
        region={round.deliveryRegion}
        regionEnabled={draft.deliveryRegionEnabled}
        maxDeliveryAddresses={draft.maxDeliveryAddresses}
        maxItemQuantity={draft.maxItemQuantity}
        busy={busy}
        onRegionChange={(value) => changeDraft('deliveryRegionEnabled', value)}
        onLimitChange={(key, value) => changeDraft(key, value)}
      />
    </>
  );
  const linksSection = (
    <CarrotLinksSection
      items={draft.items}
      representativeUrl={representativeUrl}
      copyFeedback={copyFeedback}
      busy={busy}
      getProductLink={getProductLink}
      onCopy={copyLink}
    />
  );

  if (readOnly) {
    return (
      <div className="flex flex-col gap-3">
        <Alert variant="secondary" role="status">
          <AlertTitle>고칠 수 없는 회차예요</AlertTitle>
          <AlertDescription className="break-keep">
            회차 내용은 판매 시작 전에만 고칠 수 있어요. 아래는 저장된 내용이에요.
          </AlertDescription>
        </Alert>
        <SavedRoundSections
          draft={draft}
          images={round.items}
          region={round.deliveryRegion}
          productPrices={productPrices}
          marketSummaries={marketSummaries}
        />
        {linksSection}
      </div>
    );
  }

  // 아래 고정 바만큼의 빈 자리(FOOTER_SPACE)는 화면이 둔다. 이 폼 아래에 다른 내용(회차 취소)이 올 수 있다.
  return (
    <form
      noValidate
      onSubmit={(event) => {
        event.preventDefault();
        void submit();
      }}
    >
      <div className="flex flex-col gap-3">
        {draftNotice !== 'restored' && templateNotice?.(discardDraft)}
        {draftNotice === 'restored' && (
          <Alert variant="secondary" role="status">
            <AlertTitle>저장하지 않은 입력을 불러왔어요</AlertTitle>
            <AlertDescription>
              <div className="flex flex-col items-start justify-start gap-2.5">
                <span>이 기기에 임시로 남아 있던 입력이에요. 회차 저장을 눌러야 반영돼요.</span>
                <Button
                  type="button"
                  variant="light"
                  className={SUB_BUTTON}
                  onClick={discardDraft}
                  disabled={busy}
                >
                  버리기
                </Button>
              </div>
            </AlertDescription>
          </Alert>
        )}
        {draftNotice === 'stale' && (
          <Alert variant="warning" role="status">
            <AlertTitle>임시로 남은 입력을 버렸어요</AlertTitle>
            <AlertDescription>
              입력을 남긴 뒤에 회차가 다시 저장되어, 지금 저장된 내용을 보여 드려요.
            </AlertDescription>
          </Alert>
        )}
        <Alert variant="secondary" role="status">
          <AlertTitle>주문이 시작되면 고칠 수 없어요</AlertTitle>
          <AlertDescription className="break-keep">
            {roundEditLockNotice(draft.orderOpenAt)}
          </AlertDescription>
        </Alert>

        {/* 새 회차는 일정부터 정하고(PC는 두 줄), 만든 회차는 상세를 읽는 순서대로 품목이 먼저다. */}
        {isNew ? (
          <div className="grid grid-cols-1 items-start gap-3 lg:grid-cols-2 lg:gap-5">
            <div className="flex min-w-0 flex-col gap-3">{conditionSections}</div>
            <div className="flex min-w-0 flex-col gap-3">
              {productsSection}
              {linksSection}
            </div>
          </div>
        ) : (
          <>
            {productsSection}
            {conditionSections}
            {linksSection}
          </>
        )}
      </div>

      {/* 저장 버튼과 저장 결과는 어디까지 내려가 있어도 보이게 아래에 고정한다. */}
      <FooterBar>
        {validationErrors.length > 0 && (
          <Alert
            variant="destructive"
            role="alert"
            className="max-h-[30dvh] overflow-y-auto px-4 py-3"
          >
            <AlertTitle>입력 내용을 확인해 주세요</AlertTitle>
            <AlertDescription>
              <ul className="m-0 pl-4">
                {validationErrors.map((error) => (
                  <li key={error}>{error}</li>
                ))}
              </ul>
            </AlertDescription>
          </Alert>
        )}
        {saveRequest > 0 && unsaved && <SaveFirstNotice onDiscard={discardDraft} disabled={busy} />}
        {saveFeedback && (
          <Alert
            variant={saveFeedback.kind === 'success' ? 'default' : 'destructive'}
            role={saveFeedback.kind === 'success' ? 'status' : 'alert'}
            className="max-h-[30dvh] overflow-y-auto px-4 py-3"
          >
            <AlertTitle>{saveFeedback.kind === 'success' ? '저장 완료' : '저장 실패'}</AlertTitle>
            <AlertDescription>
              {saveFeedback.message}
              {saveFeedback.conflict && onReload && (
                <span className="mt-2.5 flex flex-col items-start gap-2.5 break-keep">
                  <span>새로 불러오면 지금 고친 내용은 사라져요.</span>
                  <Button
                    type="button"
                    variant="light-destructive"
                    className="h-11"
                    onClick={onReload}
                  >
                    새로 불러오기
                  </Button>
                </span>
              )}
            </AlertDescription>
          </Alert>
        )}
        <LoadingButton
          ref={saveButtonRef}
          measured
          type="submit"
          className={MAIN_BUTTON}
          buttonHeight={54}
          loading={submitting}
          disabled={busy}
        >
          <Save className="size-[18px]" data-icon="inline-start" />
          회차 저장
        </LoadingButton>
      </FooterBar>
    </form>
  );
}
