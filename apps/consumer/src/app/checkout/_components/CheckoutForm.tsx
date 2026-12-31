'use client';

import {
  type DeliveryAddress,
  type DeliveryMethod,
  ORDER_REQUEST_NOTE_MAX_LENGTH,
} from '@greenhub/shared';
import { Alert, AlertDescription } from '@greenhub/ui/components/alert';
import { Checkbox } from '@greenhub/ui/components/checkbox';
import { Field, FieldDescription, FieldLabel } from '@greenhub/ui/components/field';
import { Input } from '@greenhub/ui/components/input';
import { Textarea } from '@greenhub/ui/components/textarea';
import { cn } from '@greenhub/ui/lib/utils';
import {
  type ComponentProps,
  type CSSProperties,
  type ReactNode,
  useEffect,
  useId,
  useRef,
  useState,
} from 'react';
import { Button } from '@/components/Button';
import GiftFields, { type GiftState } from '@/components/benchmark/GiftFields';
import PackageLabelFields, {
  type PackageLabelState,
} from '@/components/benchmark/PackageLabelFields';
import TagTextFields from '@/components/benchmark/TagTextFields';
import { LoadingButton } from '@/components/LoadingButton';
import PageFrame, {
  PURCHASE_BAR,
  SECTION_TITLE,
  TITLE_STYLE,
  TWO_COLUMNS,
} from '@/components/PageFrame';
import PaymentMethodPicker from '@/components/PaymentMethodPicker';
import ProductPhoto from '@/components/ProductPhoto';
import { type CartItem, isRoundCartItem } from '@/hooks/useCart';
import type { PaymentMethod } from '@/hooks/usePayment';
import {
  ADDRESS_DETAIL_MAX_LENGTH,
  ADDRESS_MAX_LENGTH,
  ADDRESS_SEARCH_UNAVAILABLE_MESSAGE,
  addressDetailError,
  hasDeliveryAddress,
  isIcheonAddressPrefix,
  MANUAL_ADDRESS_PLACEHOLDER,
  normalizeManualAddress,
  normalizeManualZipCode,
  readPostcodeConstructor,
} from '@/lib/checkout-address';
import { checkoutErrorText } from '@/lib/checkout-round-closed';
import { trackFixedBarHeight } from '@/lib/fixed-bar-height';
import type { PaymentFailureNotice } from '@/lib/payment-failure-message';
import { paymentButtonLabel } from '@/lib/payment-method-options';
import { roundPayBlockers } from '@/lib/payment-readiness';
import {
  MINOR_CANCEL_NOTICE,
  REDELIVERY_FEE_NOTICE,
  REFUND_DEADLINE_NOTICE,
  WEATHER_DELAY_NOTICE,
} from '@/lib/purchase-notices';
import { formatRoundDeliveryPromise, formatRoundTime } from '@/lib/round-schedule-label';
import { shownTagPots, type TagTextInput, tagPots, tagTextBlockers } from '@/lib/tag-text-fields';
import { TOUCH_CHECKBOX, TOUCH_HEIGHT } from '@/lib/touch-target';

// 빠진 조건이 있어 결제할 수 없는 버튼. 진짜 disabled와 같은 모양(공용 Button의 disabled 색)이다.
const BLOCKED_PAY_BUTTON =
  'cursor-not-allowed bg-ui-gray-2 text-ui-gray-5 hover:bg-ui-gray-2 active:not-aria-[haspopup]:translate-y-0';

const DELIVERY_LABELS: Record<DeliveryMethod, string> = {
  direct: '꽃차 직배송',
  hub: '거점 픽업',
  parcel: '택배',
};

export interface CheckoutFormProps {
  items: CartItem[];
  /** 화면에 보일 결제 금액. null이면 서버 금액을 확인하는 중으로 표시하고, 0이면 줄을 숨긴다. */
  totalAmount: number | null;
  address: DeliveryAddress;
  onAddressChange: (a: DeliveryAddress) => void;
  deliveryPhone: string;
  onDeliveryPhoneChange: (phone: string) => void;
  /** 연락처 칸을 벗어난 뒤 보여 줄 형식 오류. 회차 주문만 넘긴다. */
  deliveryPhoneError?: string | null;
  /** 회차 주문에서만 넘긴다. 없으면 요청사항 칸을 그리지 않는다. */
  requestNote?: string;
  onRequestNoteChange?: (note: string) => void;
  paymentMethod: PaymentMethod;
  onPaymentMethodChange: (m: PaymentMethod) => void;
  isLoading: boolean;
  /** 입력 칸을 고칠 수 없게 할지. 없으면 처리 중(isLoading)에만 잠근다. */
  inputsLocked?: boolean;
  canPay: boolean;
  /** 결제 버튼 위 안내. kind가 canceled(고객이 결제창을 닫음, 회차가 다시 열림)면 중립 면, failed면 빨강 면으로 그린다. */
  error: PaymentFailureNotice | null;
  /** 오류 안내 아래에 둘 다음 행동(예: 결제 예약 한도로 막혔을 때 주문 내역으로 가기, C-02). 오류가 있을 때만 보인다. */
  errorAction?: ReactNode;
  onPay: () => void;
  /** 화면을 연 채 로그인이 끝났을 때만 넘긴다. 결제 버튼 자리에 까닭과 다시 로그인을 둔다. */
  onLogin?: () => void;
  singleSummary?: {
    quantity: number;
    deliveryMethod: DeliveryMethod;
    requestedDeliveryDate?: string;
  };
  /** 벤치마킹 비교 기능(도착 시각·선물·포장 라벨). 회차 결제에서만 넘긴다. */
  benchmark?: {
    arrivalLabel?: string | null;
    gift?: { value: GiftState; onChange: (next: GiftState) => void };
    packageLabel?: { value: PackageLabelState; onChange: (next: PackageLabelState) => void };
  };
  /** 문구 택을 고른 상품이 있을 때만 넘긴다. 배송지 위에 화분마다 새길 글을 받는다. */
  tagTexts?: { value: TagTextInput; onChange: (next: TagTextInput) => void };
  /** 회차 결제에서 결제 버튼이 꺼진 이유를 보이기 위한 조건. 확인 체크·주소는 폼이 직접 판단한다. */
  roundPayReadiness?: { phoneValid: boolean; giftReady: boolean; packageLabelReady: boolean };
  /** 회차 주문이 마감됐을 때 결제 버튼 바로 위에 보일 안내(C-13). 있으면 빠진 조건 목록은 보이지 않는다. */
  closedNotice?: ReactNode;
  /**
   * 이미 결제한 상품을 다시 결제하려 할 때 결제 버튼 바로 위에 보일 안내. 있으면 결제 버튼은 꺼지고, 안내 안의 "하나 더
   * 결제하기"가 결제 버튼과 같은 조건(canPay)으로 켜진다. 빠진 조건 목록은 안내 바로 아래에 보이고 blockersId로 가리킨다.
   */
  paidNotice?: (pay: { canPay: boolean; blockersId: string | undefined }) => ReactNode;
  /** 회차 결제의 문 앞 도착 시각(schedule.deliveryEndAt). 필수 고지의 배송 약속을 이 값으로 쓴다. 없으면 고정 문구. */
  roundDeliveryEndAt?: string | null;
  /** 제목 아래에 둘 화면 안내(회차 정보 새로 확인 중·불러오기 실패). */
  notice?: ReactNode;
}

export function isIcheonDeliveryAddress(value: string): boolean {
  return /^(?:(?:경기도|경기)\s+)?이천시(?:\s|$)/.test(value.trim());
}

function formatDeliveryDate(iso: string): string {
  return new Date(iso).toLocaleDateString('ko-KR', {
    month: 'long',
    day: 'numeric',
    weekday: 'short',
  });
}

// 입력칸 묶음의 구조와 연결. 라벨(for) → 설명(p) → 입력칸 → 오류(p).
// 입력칸은 오류·설명을 aria-describedby로 가리키고 오류가 있으면 aria-invalid다. 칸 하나는 묶음이 아니므로
// Field의 role="group"은 지운다. 필수 표시는 FieldLabel required(" *", aria-hidden)와 입력칸 required.
// 라벨 글자에 "(필수)"가 이미 있는 칸은 requiredMark={false}로 빨간 별표를 뺀다(빨강은 문제 상태에만, design-standard §2).
function useFieldIds(description: ReactNode, error: ReactNode) {
  const id = useId();
  const descriptionId = description ? `${id}-description` : undefined;
  const errorId = error ? `${id}-error` : undefined;
  return {
    id,
    descriptionId,
    errorId,
    describedBy: [errorId, descriptionId].filter(Boolean).join(' ') || undefined,
  };
}

function FieldFrame({
  id,
  label,
  description,
  descriptionId,
  error,
  errorId,
  required,
  requiredMark = true,
  style,
  children,
}: {
  id: string;
  label?: ReactNode;
  description?: ReactNode;
  descriptionId?: string;
  error?: ReactNode;
  errorId?: string;
  required?: boolean;
  requiredMark?: boolean;
  style?: CSSProperties;
  children: ReactNode;
}) {
  return (
    // biome-ignore lint/a11y/useValidAriaRole: Field 기본 role="group"을 지운다. 칸 하나는 묶음이 아니다.
    <Field role={undefined} style={style}>
      {label && (
        <FieldLabel
          htmlFor={id}
          required={required && requiredMark}
          // 별표를 빼도 라벨 배치는 별표가 있을 때와 같게 둔다(FieldLabel required의 inline-block).
          className={cn('font-bold', required && !requiredMark && 'inline-block')}
        >
          {label}
        </FieldLabel>
      )}
      {description && (
        // 굵지 않은 설명 글씨는 15px(text-sm, 줄 높이 1.45)·보조 글자색.
        // 공용 FieldDescription 기본값(13px·gray-6, 흰 바탕 대비 3.3:1)을 이 화면에서만 덮어쓴다.
        <FieldDescription
          id={descriptionId}
          className="m-0 text-sm leading-[1.45] text-muted-foreground"
        >
          {description}
        </FieldDescription>
      )}
      {children}
      {error && (
        <p
          id={errorId}
          data-slot="field-error"
          className="m-0 text-sm leading-[1.45] font-normal text-[var(--color-danger)]"
        >
          {error}
        </p>
      )}
    </Field>
  );
}

function TextInput({
  label,
  description,
  error,
  required,
  requiredMark,
  style,
  className,
  ...props
}: Omit<ComponentProps<typeof Input>, 'size'> & {
  label?: ReactNode;
  description?: ReactNode;
  error?: ReactNode;
  requiredMark?: boolean;
}) {
  const { id, descriptionId, errorId, describedBy } = useFieldIds(description, error);
  return (
    <FieldFrame
      id={id}
      label={label}
      description={description}
      descriptionId={descriptionId}
      error={error}
      errorId={errorId}
      required={required}
      requiredMark={requiredMark}
      style={style}
    >
      {/* 입력칸은 흰 종이 위 높이 52px·글자 16px이다(ui-redesign-plan.md §3). 공용 Input 기본값은 그대로다. */}
      <Input
        id={id}
        required={required}
        aria-invalid={error ? true : undefined}
        aria-describedby={describedBy}
        {...props}
        className={cn('h-[52px] bg-card text-base', className)}
      />
    </FieldFrame>
  );
}

function TextareaField({
  label,
  description,
  ...props
}: ComponentProps<typeof Textarea> & { label?: ReactNode; description?: ReactNode }) {
  const { id, descriptionId, describedBy } = useFieldIds(description, null);
  return (
    <FieldFrame id={id} label={label} description={description} descriptionId={descriptionId}>
      <Textarea
        id={id}
        aria-describedby={describedBy}
        className="bg-card py-3 text-base leading-[1.5]"
        {...props}
      />
    </FieldFrame>
  );
}

export default function CheckoutForm({
  items,
  totalAmount,
  address,
  onAddressChange,
  deliveryPhone,
  onDeliveryPhoneChange,
  deliveryPhoneError,
  requestNote,
  onRequestNoteChange,
  paymentMethod,
  onPaymentMethodChange,
  isLoading,
  inputsLocked = isLoading,
  canPay,
  error,
  errorAction,
  onPay,
  onLogin,
  singleSummary,
  benchmark,
  tagTexts,
  roundPayReadiness,
  closedNotice,
  paidNotice,
  roundDeliveryEndAt,
  notice,
}: CheckoutFormProps) {
  const [roundDetailsConfirmed, setRoundDetailsConfirmed] = useState(false);
  const [deliveryPhoneTouched, setDeliveryPhoneTouched] = useState(false);
  // 주소 직접 입력: 우편번호 검색을 쓸 수 없거나 고객이 고르면 주소·우편번호 칸을 직접 적게 연다.
  const [manualAddress, setManualAddress] = useState(false);
  const [addressSearchNotice, setAddressSearchNotice] = useState<string | null>(null);
  // 결제를 눌러 본 뒤에는 아직 적지 않은 택 문구 칸도 빨갛게 알린다.
  const [payTried, setPayTried] = useState(false);
  const isRoundCheckout = items.length > 0 && items.every(isRoundCartItem);
  // 선물하기(gift)를 켜면 배송 연락처(받는 분 휴대폰)를 선물 칸의 "받는 분" 묶음으로 옮긴다.
  const giftOn = isRoundCheckout && Boolean(benchmark?.gift?.value.enabled);
  const isIcheonAddress = isIcheonDeliveryAddress(address.address);
  // 저장된 배송지·복원한 입력값은 입력칸의 글자 수 제한을 거치지 않으므로 길이를 따로 본다.
  const detailError = addressDetailError(address.addressDetail);
  const confirmationKey = isRoundCheckout
    ? items
        .map(
          (item) =>
            `${item.roundId}:${item.roundItemId}:${item.productId}:${item.price}:${item.quantity}`,
        )
        .join('|')
    : '';
  // 결제 버튼과 "하나 더 결제하기"가 함께 쓰는 조건.
  const conditionsMet =
    canPay && !detailError && (!isRoundCheckout || (isIcheonAddress && roundDetailsConfirmed));
  const effectiveCanPay = conditionsMet && !paidNotice;
  // 결제하는 중이거나 마감됐으면 로그인해도 지금 할 일이 바뀌지 않으므로 그대로 둔다.
  const relogin = isLoading || closedNotice ? undefined : onLogin;
  // 결제 버튼이 꺼져 있으면 버튼 바로 위에 고객이 채워야 할 조건을 보인다(C-03).
  // 마감 안내가 있으면 입력으로 풀 수 있는 조건이 아니므로 빠진 조건 목록을 보이지 않는다.
  const payBlockers =
    !closedNotice &&
    !relogin &&
    isRoundCheckout &&
    roundPayReadiness &&
    !conditionsMet &&
    !isLoading
      ? roundPayBlockers({
          tagTextProblems:
            tagTexts &&
            tagTextBlockers(shownTagPots(tagPots(items, tagTexts.value), tagTexts.value)),
          hasAddress: hasDeliveryAddress(address),
          isIcheonAddress,
          phoneValid: roundPayReadiness.phoneValid,
          giftReady: roundPayReadiness.giftReady,
          packageLabelReady: roundPayReadiness.packageLabelReady,
          detailsConfirmed: roundDetailsConfirmed,
          addressDetailError: detailError,
        })
      : [];
  const payBlockersId = useId();
  const blockersId = payBlockers.length > 0 ? payBlockersId : undefined;
  // 손님이 채우면 풀리는 조건만 남았으면 버튼을 진짜 disabled로 두지 않는다. Tab으로 닿아 빠진 조건을 들을 수 있고,
  // 누르면 결제 대신 그 목록으로 간다. 그 밖의 까닭(마감·확인 중·이미 결제함)으로 꺼진 버튼은 그대로 disabled다.
  const blockedByForm = payBlockers.length > 0 && !paidNotice;
  const payBlockersRef = useRef<HTMLDivElement>(null);
  const payBlockerList = payBlockers.length > 0 && (
    <div
      ref={payBlockersRef}
      id={payBlockersId}
      tabIndex={-1}
      className={paidNotice ? 'mb-3' : 'mb-5'}
    >
      <p className="m-0 text-sm leading-[1.55]" style={{ fontWeight: 'var(--fw-bold)' }}>
        결제하려면 아래 내용을 확인해 주세요.
      </p>
      <ul className="m-0 mt-1 flex list-none flex-col gap-0.5 p-0">
        {payBlockers.map((blocker) => (
          <li
            key={blocker}
            className="m-0 text-sm leading-[1.55]"
            style={{ color: 'var(--color-text-secondary)' }}
          >
            · {blocker}
          </li>
        ))}
      </ul>
    </div>
  );

  useEffect(() => {
    if (confirmationKey) setRoundDetailsConfirmed(false);
  }, [confirmationKey]);

  // 누른 "직접 입력하기"가 사라지고 적을 칸은 그 위에 있으므로, 직접 입력으로 바뀌면 주소 칸으로 초점을 옮긴다.
  const addressRef = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (manualAddress) addressRef.current?.focus();
  }, [manualAddress]);

  // 결제를 누르기 전에 열어 둔 주소 검색 창이 처리 중에 주소를 바꾸지 않게 한다.
  const lockedRef = useRef(inputsLocked);
  lockedRef.current = inputsLocked;

  function startManualAddress(notice: string | null) {
    setManualAddress(true);
    setAddressSearchNotice(notice);
  }

  function openAddressSearch() {
    const Postcode = readPostcodeConstructor(window);
    if (!Postcode) {
      startManualAddress(ADDRESS_SEARCH_UNAVAILABLE_MESSAGE);
      return;
    }
    try {
      new Postcode({
        oncomplete(data) {
          if (lockedRef.current) return;
          setAddressSearchNotice(null);
          onAddressChange({
            ...address,
            address: data.address,
            zipCode: data.zonecode,
            addressDetail: '',
          });
        },
      }).open();
    } catch {
      startManualAddress(ADDRESS_SEARCH_UNAVAILABLE_MESSAGE);
    }
  }

  const buttonLabel = isLoading ? '처리 중...' : paymentButtonLabel(paymentMethod);

  // 도착 시각은 회차 일정에서 읽는다. 회차가 아니거나 주문이 마감됐으면 지킬 수 없는 약속이라 보이지 않는다.
  const roundArrival = roundDeliveryEndAt ? formatRoundTime(roundDeliveryEndAt) : null;
  const arrivalLabel = closedNotice ? null : (benchmark?.arrivalLabel ?? roundArrival);

  return (
    <PageFrame title="결제" wide={isRoundCheckout} backDisabled={isLoading}>
      {notice}
      {/* 읽는 순서는 휴대폰·PC 모두 주문 정보 → 입력 → 결제 버튼이다. PC는 주문 정보와 결제 버튼만 오른쪽 단에 놓는다. */}
      <div className={cn(TWO_COLUMNS, 'pt-1 pc:grid-rows-[auto_1fr] pc:pt-0')}>
        <section
          aria-labelledby="checkout-summary-title"
          className="rounded-lg bg-card p-4 pc:col-start-2 pc:row-start-1 pc:p-6"
        >
          <div className="flex flex-wrap items-baseline justify-between gap-x-4">
            <h2 id="checkout-summary-title" className={SECTION_TITLE} style={TITLE_STYLE}>
              주문 정보
            </h2>
            {items.length > 0 && (
              <p className="m-0 text-sm" style={{ color: 'var(--color-text-secondary)' }}>
                총 {items.reduce((sum, item) => sum + item.quantity, 0)}개 상품
              </p>
            )}
          </div>
          {items.length > 0 && (
            <ul className="m-0 mt-3 flex list-none flex-col gap-3 p-0">
              {items.map((item) => (
                <li key={item.productId} className="flex items-center gap-3.5">
                  {/* 이름이 바로 옆에 있어 사진은 꾸밈으로 둔다. */}
                  <ProductPhoto
                    src={item.image}
                    alt=""
                    size="thumb"
                    sizes="58px"
                    className="w-[58px] shrink-0 [--photo-radius:var(--photo-radius-sm)] [--photo-ratio:0.829]"
                  />
                  <div className="flex min-w-0 flex-1 flex-wrap items-baseline justify-between gap-x-4">
                    <div className="min-w-0 flex-1 basis-[110px]">
                      <p className="m-0 [overflow-wrap:anywhere]">
                        {item.name} × {item.quantity}
                      </p>
                      {item.optionLabel && (
                        <p className="m-0 text-sm" style={{ color: 'var(--color-text-secondary)' }}>
                          {item.optionLabel}
                        </p>
                      )}
                      {item.requestedDeliveryDate && (
                        <p className="m-0 text-sm" style={{ color: 'var(--color-text-secondary)' }}>
                          배송 희망일 {formatDeliveryDate(item.requestedDeliveryDate)}
                        </p>
                      )}
                    </div>
                    <p
                      className="m-0 ml-auto whitespace-nowrap tabular-nums"
                      style={{ fontWeight: 'var(--fw-bold)' }}
                    >
                      {(item.price * item.quantity).toLocaleString()}원
                    </p>
                  </div>
                </li>
              ))}
            </ul>
          )}
          <div className="mt-2 flex flex-col gap-1">
            {items.length === 0 && singleSummary && (
              <SummaryRow label="수량">{singleSummary.quantity}개</SummaryRow>
            )}
            {singleSummary && (
              <SummaryRow label="배송 방법">
                {DELIVERY_LABELS[singleSummary.deliveryMethod]}
              </SummaryRow>
            )}
            {singleSummary?.requestedDeliveryDate && (
              <SummaryRow label="배송 희망일">
                {formatDeliveryDate(singleSummary.requestedDeliveryDate)}
              </SummaryRow>
            )}
          </div>
          {arrivalLabel && (
            <p
              className="m-0 mt-3 border-0 border-t border-solid border-border pt-3"
              style={{ fontWeight: 'var(--fw-bold)' }}
            >
              {arrivalLabel}까지 도착
            </p>
          )}
          {(totalAmount === null || totalAmount > 0) && (
            // 회차 결제는 PC에서 바로 아래 결제 칸에 같은 금액이 늘 보이므로 여기서는 뺀다.
            <div className="mt-3 flex flex-wrap items-baseline justify-between gap-x-4 border-0 border-t border-solid border-border pt-3 pc:hidden">
              <p className="m-0">결제 금액</p>
              {totalAmount === null ? (
                <p
                  className="m-0 text-sm"
                  aria-live="polite"
                  style={{ color: 'var(--color-text-secondary)' }}
                >
                  금액 확인 중...
                </p>
              ) : (
                <p
                  className="m-0 text-[22px] leading-[1.5] tabular-nums"
                  style={{ fontWeight: 'var(--fw-bold)' }}
                >
                  {totalAmount.toLocaleString()}원
                </p>
              )}
            </div>
          )}
        </section>

        {/* PC에서 입력칸과 안내를 단 폭(712px)까지 늘리지 않는다. */}
        {/* 결제를 처리하는 동안 이 단의 입력을 모두 잠근다. 화면의 내용과 이미 보낸 주문이 달라지지 않게 한다.
        그때도 눌러야 하는 것(다시 로그인·주문 내역 등)은 모두 아래 결제 단에 있다. */}
        <div
          inert={inputsLocked}
          className="pb-8 pc:col-start-1 pc:row-span-2 pc:row-start-1 pc:max-w-[600px] pc:pb-0"
        >
          {tagTexts && (
            <CheckoutSection id="checkout-tag-title" title="택에 새길 문구" first>
              <TagTextFields
                items={items}
                value={tagTexts.value}
                onChange={tagTexts.onChange}
                showProblems={payTried}
              />
            </CheckoutSection>
          )}
          <CheckoutSection id="checkout-address-title" title="어디로 보낼까요" first={!tagTexts}>
            <div className="flex flex-wrap items-end justify-start gap-2.5">
              <TextInput
                ref={addressRef}
                style={{ flex: '1 1 10em' }}
                label={isRoundCheckout ? '이천시 배송 가능 주소' : undefined}
                aria-label={isRoundCheckout ? undefined : '주소'}
                placeholder={
                  manualAddress ? MANUAL_ADDRESS_PLACEHOLDER : '주소 검색 후 자동 입력 *'
                }
                value={address.address}
                readOnly={!manualAddress}
                maxLength={manualAddress ? ADDRESS_MAX_LENGTH : undefined}
                onChange={
                  manualAddress
                    ? (e) =>
                        onAddressChange({
                          ...address,
                          address: normalizeManualAddress(e.target.value),
                        })
                    : undefined
                }
                error={
                  isRoundCheckout &&
                  address.address &&
                  !isIcheonAddress &&
                  !(manualAddress && isIcheonAddressPrefix(address.address))
                    ? '경기도 이천시 주소만 주문할 수 있어요.'
                    : undefined
                }
              />
              <Button
                variant="secondary"
                className="min-h-[52px] px-4 text-base"
                onClick={openAddressSearch}
              >
                주소 검색
              </Button>
            </div>
            {addressSearchNotice && (
              <p role="status" className="m-0 text-sm" style={{ color: 'var(--color-danger)' }}>
                {addressSearchNotice}
              </p>
            )}
            {!manualAddress && (
              <button
                type="button"
                className={cn(
                  // 눌리는 높이 44px(design-standard §4). 글자 크기와 밑줄은 그대로다.
                  'm-0 inline-flex items-center self-start border-0 bg-transparent p-0 text-start text-sm underline',
                  TOUCH_HEIGHT,
                )}
                style={{ color: 'var(--color-text-secondary)' }}
                onClick={() => startManualAddress(null)}
              >
                주소 검색이 안 되나요? 직접 입력하기
              </button>
            )}
            <TextInput
              aria-label="상세 주소"
              placeholder="상세 주소"
              value={address.addressDetail}
              maxLength={ADDRESS_DETAIL_MAX_LENGTH}
              error={detailError}
              onChange={(e) => onAddressChange({ ...address, addressDetail: e.target.value })}
            />
            <TextInput
              aria-label="우편번호"
              placeholder={manualAddress ? '우편번호 (모르면 비워 두세요)' : '우편번호 (자동 입력)'}
              value={address.zipCode}
              readOnly={!manualAddress}
              inputMode={manualAddress ? 'numeric' : undefined}
              onChange={
                manualAddress
                  ? (e) =>
                      onAddressChange({
                        ...address,
                        zipCode: normalizeManualZipCode(e.target.value),
                      })
                  : undefined
              }
            />
            {!giftOn && (
              <TextInput
                label={isRoundCheckout ? '배송 연락처 (필수)' : '연락처'}
                description={
                  isRoundCheckout
                    ? '주문·결제·배송 안내를 위한 정보성 연락에 사용하며 마케팅 동의와 별개입니다.'
                    : undefined
                }
                placeholder="010-1234-5678"
                type="tel"
                value={deliveryPhone}
                onChange={(e) => onDeliveryPhoneChange(e.target.value)}
                onBlur={() => setDeliveryPhoneTouched(true)}
                error={deliveryPhoneTouched && deliveryPhoneError ? deliveryPhoneError : undefined}
                autoComplete="tel"
                required
                // 회차 결제의 라벨은 "(필수)"를 글자로 쓰므로 별표를 겹쳐 쓰지 않는다.
                requiredMark={!isRoundCheckout}
              />
            )}
            {isRoundCheckout && benchmark?.gift && (
              // 선물하기(gift): 받는 분·보내는 분·카드 문구를 따로 받고, 배송 연락처는 받는 분 묶음으로 옮긴다.
              <GiftFields
                value={benchmark.gift.value}
                onChange={benchmark.gift.onChange}
                senderIsPackageLabel={Boolean(benchmark.packageLabel)}
                phoneSlot={
                  giftOn ? (
                    <TextInput
                      label="휴대폰 (배송 연락처)"
                      description="배송 안내가 이 번호로 가요."
                      placeholder="010-1234-5678"
                      type="tel"
                      value={deliveryPhone}
                      onChange={(e) => onDeliveryPhoneChange(e.target.value)}
                      onBlur={() => setDeliveryPhoneTouched(true)}
                      error={
                        deliveryPhoneTouched && deliveryPhoneError ? deliveryPhoneError : undefined
                      }
                      autoComplete="tel"
                      required
                    />
                  ) : null
                }
              />
            )}
            {isRoundCheckout && benchmark?.packageLabel && !giftOn && (
              // 포장 라벨(무료): 선물이면 보내는 분 이름이 라벨이라 이 칸을 숨긴다.
              <PackageLabelFields
                value={benchmark.packageLabel.value}
                onChange={benchmark.packageLabel.onChange}
              />
            )}
            {isRoundCheckout && onRequestNoteChange && (
              <TextareaField
                label="요청사항 (선택)"
                description={
                  benchmark?.gift
                    ? `공동현관 출입 방법이나 배송 요청을 적어 주세요. 선물 받는 분·카드 문구는 위 선물 칸에 적어요. (${
                        requestNote?.length ?? 0
                      }/${ORDER_REQUEST_NOTE_MAX_LENGTH})`
                    : `공동현관 출입 방법, 받는 분 성함·연락처, 배송 요청을 적어 주세요. (${
                        requestNote?.length ?? 0
                      }/${ORDER_REQUEST_NOTE_MAX_LENGTH})`
                }
                placeholder={
                  benchmark?.gift
                    ? '예) 공동현관 #1234, 경비실에 맡겨 주세요'
                    : '예) 공동현관 #1234 / 받는 분 김그린 010-0000-0000'
                }
                value={requestNote ?? ''}
                onChange={(e) => onRequestNoteChange(e.target.value)}
                maxLength={ORDER_REQUEST_NOTE_MAX_LENGTH}
                autosize
                minRows={2}
              />
            )}
          </CheckoutSection>

          <CheckoutSection id="checkout-payment-title" title="무엇으로 결제할까요">
            <PaymentMethodPicker
              name="checkout-payment-method"
              aria-labelledby="checkout-payment-title"
              value={paymentMethod}
              onChange={onPaymentMethodChange}
            />
          </CheckoutSection>

          {isRoundCheckout && (
            <CheckoutSection id="checkout-notice-title" title="주문 전에 꼭 읽어 주세요">
              <div className="rounded-lg bg-card p-4">
                <p className="m-0 mb-2.5 text-sm" style={{ fontWeight: 'var(--fw-bold)' }}>
                  필수 고지
                </p>
                <div className="flex flex-col gap-2.5">
                  <p
                    className="m-0 text-sm"
                    style={{ fontWeight: 'var(--fw-bold)', color: 'var(--color-text)' }}
                  >
                    {/* 고지는 손님에게 하는 약속이라 회차의 실제 도착 시각을 쓴다(2026-11-26 사용자 결정). 읽지 못하면 시각 없이 "화요일 오전"(2026-12-30 사용자 결정). */}
                    경기도 이천시 직접배송만 제공하며{' '}
                    {formatRoundDeliveryPromise(roundDeliveryEndAt)}
                    합니다.
                  </p>
                  <p className="m-0 text-sm" style={{ color: 'var(--color-text-secondary)' }}>
                    {WEATHER_DELAY_NOTICE}
                  </p>
                  <p className="m-0 text-sm" style={{ color: 'var(--color-text-secondary)' }}>
                    {REDELIVERY_FEE_NOTICE}
                  </p>
                  <p className="m-0 text-sm" style={{ color: 'var(--color-text-secondary)' }}>
                    호접란은 경매 직후 가장 신선한 상태로 보내 드리는 살아 있는 꽃이라 받으신 뒤
                    시간이 지날수록 상품 가치가 현저히 감소하므로, 단순 변심에 의한
                    교환·반품(청약철회)은 할 수 없습니다. 주문 마감 후에는 주문 수량대로 경매에서
                    매입해 배송을 준비합니다. 배송을 시작하기 전이면 마감 후에도 고객센터에 전화해
                    취소할 수 있습니다. 상품 불량·오배송·배송 중 파손처럼 표시·광고 또는 계약
                    내용과 다르게 이행된 경우는 받은 날부터 3개월(그 사실을 안 날부터 30일) 이내에
                    판매자 부담으로 교환·반품할 수 있습니다.
                  </p>
                  <p className="m-0 text-sm" style={{ color: 'var(--color-text-secondary)' }}>
                    {REFUND_DEADLINE_NOTICE}
                  </p>
                  <p className="m-0 text-sm" style={{ color: 'var(--color-text-secondary)' }}>
                    {MINOR_CANCEL_NOTICE}
                  </p>
                </div>
              </div>

              <div className="pt-1">
                <p className="m-0 mb-1" style={{ fontWeight: 'var(--fw-bold)' }}>
                  결제 직전 확인
                </p>
                <p className="m-0 mb-3 text-sm" style={{ color: 'var(--color-text-secondary)' }}>
                  위 주문 상품·수량·회차 가격과 결제 금액을 확인하고 체크해야 결제할 수 있어요. 상품
                  정보가 바뀌면 체크가 풀려요.
                </p>
                <Checkbox
                  label="주문 상품·수량·회차 가격을 확인했어요(필수)"
                  className={cn(
                    TOUCH_CHECKBOX,
                    '[&_label]:text-base [&_label]:leading-5 [&_label]:font-bold',
                  )}
                  checked={roundDetailsConfirmed}
                  onCheckedChange={(checked) => setRoundDetailsConfirmed(checked)}
                />
              </div>
            </CheckoutSection>
          )}
        </div>

        {/* PC 오른쪽 단: 금액과 결제 버튼이 스크롤을 따라온다. 휴대폰에서는 상자가 없는 것처럼 두어 바가 화면 아래에 붙는다. */}
        <div className="contents pc:sticky pc:top-6 pc:col-start-2 pc:row-start-2 pc:mt-4 pc:block pc:rounded-lg pc:bg-card pc:p-6">
          {!paidNotice && payBlockerList}
          {/* 하단 고정 바(design-standard §5 "하단 고정 결제 버튼", 2026-11-20 사용자 결정 Q1-A): 폼을 읽는 동안 화면 아래에
          붙어 결제 금액과 결제 버튼이 늘 보이고, 폼 끝에서는 제자리(사업자 정보 위)에 놓인다. 결제 오류와 마감 안내는
          어디서 눌러도 보이게 바 안에 둔다. 빠진 조건 목록은 바 바로 앞 본문에 두고 버튼이 가리킨다. */}
          <div
            ref={trackFixedBarHeight}
            data-purchase-bar="checkout"
            className={cn(PURCHASE_BAR, 'bottom-0 pb-[calc(16px+env(safe-area-inset-bottom))]')}
          >
            {error && (
              // 고객이 결제창을 닫은 안내는 문제 상태가 아니라 살구 면이고,
              // 결제 실패·주문 거절·결제 불가는 빨강 면이다(design-standard.md §2 "빨강은 문제 상태에만").
              <Alert
                variant={error.kind === 'canceled' ? 'secondary' : 'destructive'}
                role="alert"
                className={cn('mb-3', error.kind === 'canceled' && 'bg-accent')}
              >
                <AlertDescription>
                  <p className="m-0 leading-[1.55]" style={{ fontSize: 'var(--font-size-sm)' }}>
                    {checkoutErrorText(error.message)}
                  </p>
                  {errorAction}
                </AlertDescription>
              </Alert>
            )}

            {closedNotice}
            {paidNotice?.({ canPay: conditionsMet, blockersId })}
            {paidNotice && payBlockerList}

            {/* 금액 줄은 위 "주문 정보"와 같은 규칙이다(null이면 확인 중, 0이면 숨김). 확인 중 알림(aria-live)은 위 한 곳만 한다. */}
            {(totalAmount === null || totalAmount > 0) && (
              <div className="mb-2.5 flex flex-wrap items-baseline justify-between gap-x-4">
                <p className="m-0">결제 금액</p>
                {totalAmount === null ? (
                  <p
                    className="m-0 leading-[1.55]"
                    style={{
                      fontSize: 'var(--font-size-sm)',
                      color: 'var(--color-text-secondary)',
                    }}
                  >
                    금액 확인 중...
                  </p>
                ) : (
                  <p
                    className="m-0 min-w-0 text-[24px] leading-[34px] tabular-nums"
                    style={{ fontWeight: 'var(--fw-bold)' }}
                  >
                    {totalAmount.toLocaleString()}원
                  </p>
                )}
              </div>
            )}

            {relogin ? (
              <>
                <div role="status" className="mb-2.5">
                  <p className="m-0" style={{ fontWeight: 'var(--fw-bold)' }}>
                    로그인이 끝났어요.
                  </p>
                  <p className="m-0 text-sm" style={{ color: 'var(--color-text-secondary)' }}>
                    다시 로그인하면 이 화면으로 돌아와 이어서 결제할 수 있어요.
                  </p>
                </div>
                <Button className="min-h-14 w-full text-[17px]" onClick={relogin}>
                  다시 로그인
                </Button>
              </>
            ) : (
              <LoadingButton
                buttonHeight={56}
                className={cn('min-h-14 w-full text-[17px]', blockedByForm && BLOCKED_PAY_BUTTON)}
                disabled={!effectiveCanPay && !blockedByForm}
                // 처리 중인 버튼이 스스로 붙이는 aria-disabled를 undefined로 덮지 않게 필요할 때만 넘긴다.
                {...(blockedByForm && { 'aria-disabled': true })}
                loading={isLoading}
                aria-describedby={blockersId}
                onClick={() => {
                  if (effectiveCanPay) {
                    onPay();
                    return;
                  }
                  setPayTried(true);
                  payBlockersRef.current?.focus();
                }}
              >
                {buttonLabel}
              </LoadingButton>
            )}
          </div>
        </div>
      </div>
    </PageFrame>
  );
}

function SummaryRow({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-x-4">
      <p className="m-0" style={{ color: 'var(--color-text-secondary)' }}>
        {label}
      </p>
      <p className="m-0">{children}</p>
    </div>
  );
}

function CheckoutSection({
  id,
  title,
  first = false,
  children,
}: {
  id: string;
  title: string;
  /** PC에서 왼쪽 단 맨 위에 오는 구역은 위 여백을 두지 않는다. */
  first?: boolean;
  children: ReactNode;
}) {
  return (
    <section aria-labelledby={id} className={cn('flex flex-col gap-3 pt-8', first && 'pc:pt-0')}>
      <h2 id={id} className={SECTION_TITLE} style={TITLE_STYLE}>
        {title}
      </h2>
      {children}
    </section>
  );
}
