'use client';

import { ORDER_REQUEST_NOTE_MAX_LENGTH } from '@greenhub/shared';
import { Field, FieldDescription, FieldLabel } from '@greenhub/ui/components/field';
import { Input } from '@greenhub/ui/components/input';
import { Textarea } from '@greenhub/ui/components/textarea';
import { type ReactNode, useEffect, useId, useRef, useState } from 'react';
import { Button } from '@/components/Button';
import { LoadingButton } from '@/components/LoadingButton';
import {
  ADDRESS_DETAIL_MAX_LENGTH,
  ADDRESS_MAX_LENGTH,
  MANUAL_ADDRESS_PLACEHOLDER,
} from '@/lib/checkout-address';
import {
  buildDeliveryInfoRequest,
  DELIVERY_INFO_CHANGE_LABEL,
  DELIVERY_INFO_CHANGE_UNCERTAIN_MESSAGE,
  DELIVERY_INFO_CHANGED_MESSAGE,
  type DeliveryInfoField,
  type DeliveryInfoFieldErrors,
  type DeliveryInfoForm,
  deliveryInfoChangeFailureMessage,
  normalizeDeliveryInfoInput,
  readDeliveryInfoChangeResponse,
  readEditableDeliveryInfo,
  validateDeliveryInfoForm,
} from '@/lib/order-delivery-info';
import { ORDER_DETAIL_STALE_MESSAGE } from '@/lib/order-detail-message';

type Notice = { tone: 'done' | 'error'; text: string } | null;

// 결제 화면 입력칸과 같은 구조: 라벨(for) → 설명 → 입력칸 → 오류. 입력칸은 오류·설명을 aria-describedby로 가리킨다.
function FieldBlock({
  label,
  description,
  error,
  children,
}: {
  label: string;
  description?: string;
  error?: string;
  children: (ids: { id: string; describedBy: string | undefined }) => ReactNode;
}) {
  const id = useId();
  const descriptionId = description ? `${id}-description` : undefined;
  const errorId = error ? `${id}-error` : undefined;
  const describedBy = [errorId, descriptionId].filter(Boolean).join(' ') || undefined;
  return (
    <Field>
      <FieldLabel htmlFor={id} className="font-bold">
        {label}
      </FieldLabel>
      {description && (
        <FieldDescription
          id={descriptionId}
          className="m-0 text-sm leading-[1.45] text-muted-foreground"
        >
          {description}
        </FieldDescription>
      )}
      {children({ id, describedBy })}
      {error && (
        <p id={errorId} className="m-0 text-sm leading-[1.45] text-[var(--color-danger)]">
          {error}
        </p>
      )}
    </Field>
  );
}

/**
 * 주문 상세의 "배송지 변경"(빠진 기능 6순위). 주문 조회 응답의 `canChangeDeliveryInfo`가 true이고
 * 최신 조회일 때만 버튼을 보인다. 저장하면 서버가 마감 여부를 다시 확인하고, 이어서 주문을 다시 읽는다.
 */
export function DeliveryInfoEdit({
  apiUrl,
  order,
  orderId,
  storeId,
  accessToken,
  isStaleRead,
  refetch,
}: {
  apiUrl: string;
  /** 주문 조회 응답 원본 */
  order: unknown;
  orderId: string;
  storeId: string;
  accessToken: string | null | undefined;
  isStaleRead: boolean;
  refetch: () => Promise<unknown>;
}) {
  const editable = readEditableDeliveryInfo(order);
  const [form, setForm] = useState<DeliveryInfoForm | null>(null);
  const [errors, setErrors] = useState<DeliveryInfoFieldErrors>({});
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<Notice>(null);

  const canOpen = editable !== null && !isStaleRead && Boolean(accessToken);

  // 누른 버튼이 사라지는 때(열기·닫기)와 저장이 막힌 때에 초점을 다음 할 일로 옮긴다. 화면이 바뀐 뒤에 옮겨야
  // 새 칸이 있고 오류 글도 칸에 이어져 있다.
  const openButtonRef = useRef<HTMLButtonElement>(null);
  const formRef = useRef<HTMLFormElement>(null);
  const guideRef = useRef<HTMLParagraphElement>(null);
  const noticeRef = useRef<HTMLParagraphElement>(null);
  const nextFocus = useRef<'form' | 'invalid' | 'button' | 'notice' | null>(null);
  useEffect(() => {
    const target = nextFocus.current;
    if (!target) return;
    nextFocus.current = null;
    // 열 때는 첫 칸이 아니라 안내 글로 간다. 칸으로 보내면 휴대폰 자판이 바로 떠 안내와 칸을 가린다.
    if (target === 'form') guideRef.current?.focus();
    else if (target === 'invalid')
      formRef.current?.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus();
    else (target === 'button' ? openButtonRef : noticeRef).current?.focus();
  });

  function openForm() {
    if (!editable || !canOpen) return;
    nextFocus.current = 'form';
    setForm(editable);
    setErrors({});
    setNotice(null);
  }

  function updateField(field: DeliveryInfoField, value: string) {
    setForm((current) =>
      current ? { ...current, [field]: normalizeDeliveryInfoInput(field, value) } : current,
    );
    // 고친 칸의 오류는 지우고, 다음 저장 때 다시 확인한다.
    setErrors((current) => ({ ...current, [field]: undefined }));
  }

  async function handleSave() {
    if (!form || busy || !accessToken) return;
    if (isStaleRead) {
      setNotice({ tone: 'error', text: ORDER_DETAIL_STALE_MESSAGE });
      return;
    }
    const nextErrors = validateDeliveryInfoForm(form);
    setErrors(nextErrors);
    if (Object.keys(nextErrors).length > 0) {
      nextFocus.current = 'invalid';
      return;
    }
    const request = buildDeliveryInfoRequest(form);
    setBusy(true);
    setNotice(null);
    try {
      let response: Response;
      try {
        response = await fetch(
          `${apiUrl}/stores/${encodeURIComponent(storeId)}/orders/${orderId}/delivery-info`,
          {
            method: 'PATCH',
            headers: {
              'Content-Type': 'application/json',
              Authorization: `Bearer ${accessToken}`,
            },
            body: JSON.stringify(request),
          },
        );
      } catch {
        setNotice({ tone: 'error', text: DELIVERY_INFO_CHANGE_UNCERTAIN_MESSAGE });
        void refetch().catch(() => undefined);
        return;
      }
      const body: unknown = await response.json().catch(() => null);
      if (!response.ok) {
        setNotice({ tone: 'error', text: deliveryInfoChangeFailureMessage(response.status, body) });
        // 마감·주문 상태 변경으로 거절되면 최신 주문을 다시 읽어 버튼을 숨긴다.
        // 버튼이 곧 사라지므로 초점은 거절 안내로 옮긴다.
        if (response.status === 409) {
          nextFocus.current = 'notice';
          setForm(null);
          void refetch().catch(() => undefined);
        }
        return;
      }
      if (!readDeliveryInfoChangeResponse(body, { orderId, request })) {
        setNotice({ tone: 'error', text: DELIVERY_INFO_CHANGE_UNCERTAIN_MESSAGE });
        void refetch().catch(() => undefined);
        return;
      }
      nextFocus.current = 'button';
      setForm(null);
      await refetch().catch(() => undefined);
      setNotice({ tone: 'done', text: DELIVERY_INFO_CHANGED_MESSAGE });
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="flex flex-col gap-3">
      {notice && (
        <p
          ref={noticeRef}
          tabIndex={-1}
          role={notice.tone === 'error' ? 'alert' : 'status'}
          className="m-0 text-sm"
          style={{
            color: notice.tone === 'error' ? 'var(--color-danger)' : undefined,
            fontWeight: 'var(--fw-bold)',
          }}
        >
          {notice.text}
        </p>
      )}
      {form === null && canOpen && (
        <Button
          ref={openButtonRef}
          variant="secondary"
          className="mt-1 min-h-[50px] w-full text-base"
          onClick={openForm}
        >
          {DELIVERY_INFO_CHANGE_LABEL}
        </Button>
      )}
      {form !== null && (
        <form
          ref={formRef}
          className="flex flex-col gap-3"
          noValidate
          onSubmit={(event) => {
            event.preventDefault();
            void handleSave();
          }}
        >
          <p
            ref={guideRef}
            tabIndex={-1}
            className="m-0 text-sm"
            style={{ color: 'var(--color-text-secondary)' }}
          >
            주문 마감 전까지만 바꿀 수 있어요. 경기도 이천시 주소만 받아요.
          </p>
          <FieldBlock label="주소" error={errors.address}>
            {({ id, describedBy }) => (
              <Input
                id={id}
                className="h-[52px] bg-card text-base"
                placeholder={MANUAL_ADDRESS_PLACEHOLDER}
                value={form.address}
                maxLength={ADDRESS_MAX_LENGTH}
                autoComplete="street-address"
                aria-invalid={errors.address ? true : undefined}
                aria-describedby={describedBy}
                onChange={(event) => updateField('address', event.target.value)}
              />
            )}
          </FieldBlock>
          <FieldBlock label="상세 주소" error={errors.addressDetail}>
            {({ id, describedBy }) => (
              <Input
                id={id}
                className="h-[52px] bg-card text-base"
                placeholder="동·호수"
                value={form.addressDetail}
                maxLength={ADDRESS_DETAIL_MAX_LENGTH}
                aria-invalid={errors.addressDetail ? true : undefined}
                aria-describedby={describedBy}
                onChange={(event) => updateField('addressDetail', event.target.value)}
              />
            )}
          </FieldBlock>
          <FieldBlock label="우편번호" description="모르면 비워 두세요." error={errors.zipCode}>
            {({ id, describedBy }) => (
              <Input
                id={id}
                className="h-[52px] bg-card text-base"
                inputMode="numeric"
                value={form.zipCode}
                aria-invalid={errors.zipCode ? true : undefined}
                aria-describedby={describedBy}
                onChange={(event) => updateField('zipCode', event.target.value)}
              />
            )}
          </FieldBlock>
          <FieldBlock
            label="배송 연락처 (받는 분 휴대폰)"
            description="배송 안내가 이 번호로 가요."
            error={errors.deliveryPhone}
          >
            {({ id, describedBy }) => (
              <Input
                id={id}
                className="h-[52px] bg-card text-base"
                type="tel"
                placeholder="010-1234-5678"
                value={form.deliveryPhone}
                autoComplete="tel"
                aria-invalid={errors.deliveryPhone ? true : undefined}
                aria-describedby={describedBy}
                onChange={(event) => updateField('deliveryPhone', event.target.value)}
              />
            )}
          </FieldBlock>
          <FieldBlock
            label="요청사항 (선택)"
            description={`공동현관 출입 방법, 받는 분 성함, 배송 요청을 적어 주세요. (${form.requestNote.length}/${ORDER_REQUEST_NOTE_MAX_LENGTH})`}
            error={errors.requestNote}
          >
            {({ id, describedBy }) => (
              <Textarea
                id={id}
                className="bg-card text-base"
                value={form.requestNote}
                maxLength={ORDER_REQUEST_NOTE_MAX_LENGTH}
                autosize
                minRows={2}
                aria-invalid={errors.requestNote ? true : undefined}
                aria-describedby={describedBy}
                onChange={(event) => updateField('requestNote', event.target.value)}
              />
            )}
          </FieldBlock>
          {isStaleRead && <p className="m-0 text-sm">{ORDER_DETAIL_STALE_MESSAGE}</p>}
          <div className="flex flex-wrap gap-2">
            <LoadingButton
              type="submit"
              className="min-h-[50px] flex-auto text-base"
              buttonHeight={50}
              loading={busy}
              disabled={busy || isStaleRead}
            >
              저장하기
            </LoadingButton>
            <Button
              type="button"
              variant="secondary"
              className="min-h-[50px] px-6 text-base"
              disabled={busy}
              onClick={() => {
                nextFocus.current = 'button';
                setForm(null);
                setErrors({});
              }}
            >
              취소
            </Button>
          </div>
        </form>
      )}
    </div>
  );
}
