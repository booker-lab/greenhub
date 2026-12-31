'use client';

import {
  type ProductOptionGroup,
  TAG_TEXT_MAIN_MAX_LENGTH,
  TAG_TEXT_SUB_MAX_LENGTH,
} from '@greenhub/shared';
import { Button } from '@greenhub/ui/components/button';
import { CloseIcon, closeButtonClassName } from '@greenhub/ui/components/close-button';
import { DialogOverlay, DialogPopup, DialogPortal } from '@greenhub/ui/components/dialog';
import {
  Sheet,
  SheetBody,
  SheetClose,
  SheetHeader,
  SheetTitle,
} from '@greenhub/ui/components/sheet';
import { cn } from '@greenhub/ui/lib/utils';
import { Fragment, useEffect, useId, useRef, useState } from 'react';
import {
  choiceRemaining,
  choiceStockLabel,
  firstAvailableChoiceId,
  isChoiceSoldOut,
  maxQuantityFor,
  type OptionAvailabilityMap,
} from '@/lib/option-availability';
import { perCustomerItemLimitLabel } from '@/lib/round-item-limit';

// 옵션 시트(option-sheet). 하단 고정 바의 장바구니·바로 구매를 누르면 아래에서 올라온다.
// 옵션 묶음마다 하나씩 고르고, 고른 조합의 가격과 수량을 보여준 뒤 담거나 바로 산다.
// 축하 문구는 미리 출력한 토퍼 선택지로 고른다. 자유 문구(포장 라벨)는 결제할 때 주문마다 한 번 받는다.
// 문구 택(asksTagText)을 고르면 화분마다 문구를 받는다고 알리고, 글은 결제 화면에서 받는다.
// 직접 출력한 화분처럼 재고에 연결된 선택지는 품절이면 고를 수 없고, 남은 수량보다 많이 담을 수 없다.

// 수량 줄이기·늘리기 버튼(상품 상세와 같다). 눌리는 영역은 44px이다.
const QUANTITY_BUTTON =
  'relative m-0 inline-flex size-11 min-h-11 min-w-11 cursor-pointer appearance-none items-center justify-center overflow-hidden rounded-lg border border-solid border-transparent bg-transparent p-0 text-left leading-none text-ui-dark-light-text no-underline select-none [font-family:inherit] [font-size:inherit] [font-weight:inherit] [-webkit-tap-highlight-color:transparent] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary focus-visible:outline-solid active:translate-y-px enabled:[@media(hover:hover)]:hover:bg-ui-dark-light-hover disabled:cursor-not-allowed disabled:bg-ui-gray-2 disabled:text-ui-gray-5 disabled:active:translate-y-0';
const TEXT_SM = 'm-0 p-0 text-[length:var(--font-size-sm)] leading-[1.45]';
const TEXT_MD = 'm-0 p-0 text-[length:var(--font-size-md)] leading-[1.55]';
const TEXT_LG = 'm-0 p-0 text-[length:var(--font-size-lg)] leading-[1.6]';

export interface OptionSelection {
  choiceIds: string[];
  label: string;
  priceDelta: number;
  /** 고른 선택지 가운데 문구 택이 있는지. 없으면 칸을 두지 않는다. */
  asksTagText?: true;
}

export function describeSelection(
  groups: ProductOptionGroup[],
  picked: Record<string, string>,
): OptionSelection | null {
  const parts: string[] = [];
  const choiceIds: string[] = [];
  let priceDelta = 0;
  let asksTagText = false;
  for (const group of groups) {
    const choice = group.choices.find((c) => c.id === picked[group.id]);
    if (!choice) return null;
    parts.push(`${group.name}: ${choice.label}`);
    choiceIds.push(choice.id);
    priceDelta += choice.priceDelta;
    if (choice.asksTagText === true) asksTagText = true;
  }
  return {
    choiceIds,
    label: parts.join(' · '),
    priceDelta,
    ...(asksTagText && { asksTagText }),
  };
}

export default function OptionSheet({
  opened,
  onClose,
  groups,
  basePrice,
  initialQuantity,
  intent,
  onConfirm,
  availability = null,
  personLimit = null,
}: {
  opened: boolean;
  onClose: () => void;
  groups: ProductOptionGroup[];
  basePrice: number;
  initialQuantity: number;
  intent: 'cart' | 'buy';
  onConfirm: (selection: OptionSelection, quantity: number, intent: 'cart' | 'buy') => void;
  /** 선택지별 남은 수량. 모르면 null(제한 없이 그리고 서버가 주문 때 막는다). */
  availability?: OptionAvailabilityMap | null;
  /** 한 분이 살 수 있는 개수. 모르면 null. */
  personLimit?: number | null;
}) {
  // 첫 선택지(보통 기본 화분 같은 0원 선택지)를 미리 골라 두어 한 번에 담을 수 있게 한다.
  const [picked, setPicked] = useState<Record<string, string>>({});
  const [quantity, setQuantity] = useState(initialQuantity);
  useEffect(() => {
    if (!opened) return;
    setPicked(Object.fromEntries(groups.map((g) => [g.id, g.choices[0]?.id ?? ''])));
    setQuantity(initialQuantity);
  }, [groups, initialQuantity, opened]);
  // 남은 수량은 시트가 열린 뒤 도착한다. 품절인 선택지를 골라 둔 묶음만 다른 선택지로 바꾼다.
  useEffect(() => {
    if (!opened || !availability) return;
    setPicked((current) =>
      Object.fromEntries(
        groups.map((g) => {
          const choiceId = current[g.id] ?? '';
          return [
            g.id,
            isChoiceSoldOut(availability, choiceId)
              ? firstAvailableChoiceId(g.choices, availability)
              : choiceId,
          ];
        }),
      ),
    );
  }, [availability, groups, opened]);

  const pickedChoiceIds = groups.map((group) => picked[group.id] ?? '');
  const stockQuantity = maxQuantityFor(availability, pickedChoiceIds);
  const maxQuantity = Math.min(stockQuantity, personLimit ?? stockQuantity);
  const overStock = quantity > maxQuantity;
  const selection = overStock ? null : describeSelection(groups, picked);
  const unitPrice = basePrice + (selection?.priceDelta ?? 0);

  // 아래에서 올라오는 시트. 하단 고정 바(ProductCTABar z 100) 위를 덮어야 하는데 SheetContent는 배경·본체 z가 50으로 고정이라
  // 배송지 추가 창처럼 Portal·배경·본체를 풀어서 z 200으로 둔다. 넓은 화면에서는 가운데 560px까지만 넓어진다.
  // 본체는 SheetContent와 같은 DialogPopup이라 Tab·Shift+Tab이 시트 안에서만 돌고 aria-modal="true"가 붙는다.
  // Esc·바깥 누르기로 닫히면 onClose를 부른다. 첫 초점은 닫기 버튼이다(initialFocus와 data-autofocus).
  // 닫기 버튼은 위에 붙는 머리 안에 둔다. 본체에 두면 옵션이 많아 내용을 내렸을 때 버튼만 밀려 올라간다.
  const tagNoteId = useId();
  const closeRef = useRef<HTMLButtonElement>(null);
  return (
    <Sheet
      open={opened}
      onOpenChange={(next) => {
        if (!next) onClose();
      }}
    >
      <DialogPortal>
        <DialogOverlay className="z-[200]" />
        <DialogPopup
          initialFocus={closeRef}
          data-slot="sheet-content"
          data-side="bottom"
          className="fixed inset-x-0 bottom-0 z-[200] mx-auto flex h-auto w-full max-w-[560px] max-h-[85dvh] flex-col overflow-y-auto rounded-t-lg bg-popover text-ui-ink shadow-[0_1px_3px_rgba(0,0,0,0.05),rgba(0,0,0,0.05)_0_36px_28px_-7px,rgba(0,0,0,0.04)_0_17px_17px_-7px] transition duration-200 ease-in-out outline-none data-ending-style:translate-y-10 data-ending-style:opacity-0 data-starting-style:translate-y-10 data-starting-style:opacity-0"
        >
          <SheetHeader>
            <SheetTitle className="text-lg leading-none font-extrabold">옵션 고르기</SheetTitle>
            {/* preflight 없이 연결한 앱이라 버튼 기본 테두리·여백을 지운다. */}
            <SheetClose
              ref={closeRef}
              data-autofocus
              aria-label="닫기"
              className={cn(closeButtonClassName, 'appearance-none border-0 p-0')}
            >
              <CloseIcon />
            </SheetClose>
          </SheetHeader>
          <SheetBody>
            <div className="flex flex-col items-stretch justify-start gap-5 pb-4">
              {groups.map((group) => (
                <fieldset key={group.id} style={{ border: 0, margin: 0, padding: 0 }}>
                  <legend className={`${TEXT_SM} mb-2 font-extrabold`}>{group.name}</legend>
                  <div className="flex flex-col items-stretch justify-start gap-1.5">
                    {group.choices.map((choice) => {
                      const selected = picked[group.id] === choice.id;
                      const soldOut = isChoiceSoldOut(availability, choice.id);
                      const stockLabel = choiceStockLabel(choiceRemaining(availability, choice.id));
                      const showTagNote = selected && choice.asksTagText === true;
                      return (
                        <Fragment key={choice.id}>
                          <button
                            type="button"
                            aria-pressed={selected}
                            aria-describedby={showTagNote ? tagNoteId : undefined}
                            disabled={soldOut}
                            onClick={() =>
                              setPicked((current) => ({ ...current, [group.id]: choice.id }))
                            }
                            style={{
                              alignItems: 'center',
                              background: selected
                                ? 'var(--color-primary-surface)'
                                : 'var(--color-bg)',
                              border: selected ? '2px solid var(--color-primary)' : 'var(--border)',
                              borderRadius: 'var(--radius)',
                              color: soldOut ? 'var(--color-text-disabled)' : 'var(--color-text)',
                              cursor: soldOut ? 'not-allowed' : 'pointer',
                              display: 'flex',
                              fontSize: 'var(--font-size-sm)',
                              gap: 8,
                              fontWeight: selected ? 800 : 400,
                              justifyContent: 'space-between',
                              minHeight: 'var(--touch-target)',
                              padding: '0 14px',
                              textAlign: 'left',
                            }}
                          >
                            <span>
                              {choice.label}
                              {stockLabel && (
                                <span
                                  style={{
                                    color: soldOut
                                      ? 'var(--color-text-disabled)'
                                      : 'var(--color-danger)',
                                    fontSize: 'var(--font-size-xs)',
                                    fontWeight: 700,
                                    marginLeft: 6,
                                  }}
                                >
                                  {stockLabel}
                                </span>
                              )}
                            </span>
                            <span style={{ fontVariantNumeric: 'tabular-nums' }}>
                              {choice.priceDelta > 0
                                ? `+${choice.priceDelta.toLocaleString()}원`
                                : '추가 금액 없음'}
                            </span>
                          </button>
                          {showTagNote && (
                            <p
                              id={tagNoteId}
                              className={TEXT_SM}
                              style={{ color: 'var(--color-text-secondary)' }}
                            >
                              화분마다 문구를 새겨 달아요. 큰 줄 {TAG_TEXT_MAIN_MAX_LENGTH}자, 작은
                              줄 {TAG_TEXT_SUB_MAX_LENGTH}자까지이고 문구는 결제 화면에서 적어요.
                            </p>
                          )}
                        </Fragment>
                      );
                    })}
                  </div>
                </fieldset>
              ))}

              <div className="flex flex-row flex-nowrap items-center justify-between gap-4">
                <div>
                  <p className={`${TEXT_SM} font-extrabold`}>수량</p>
                  {personLimit !== null && (
                    <p className={TEXT_SM} style={{ color: 'var(--color-text-secondary)' }}>
                      {perCustomerItemLimitLabel(personLimit)}
                    </p>
                  )}
                </div>
                <div
                  className="flex flex-row flex-nowrap items-center justify-start gap-1"
                  style={{
                    border: 'var(--border)',
                    borderRadius: 'var(--radius)',
                  }}
                >
                  <button
                    type="button"
                    className={QUANTITY_BUTTON}
                    aria-label="수량 줄이기"
                    onClick={() => setQuantity((q) => Math.max(1, q - 1))}
                  >
                    −
                  </button>
                  <p
                    className={`${TEXT_MD} w-8 text-center font-extrabold`}
                    aria-live="polite"
                    style={{ fontVariantNumeric: 'tabular-nums' }}
                  >
                    {quantity}
                  </p>
                  <button
                    type="button"
                    className={QUANTITY_BUTTON}
                    aria-label="수량 늘리기"
                    disabled={quantity >= maxQuantity}
                    onClick={() => setQuantity((q) => Math.min(maxQuantity, q + 1))}
                  >
                    +
                  </button>
                </div>
              </div>

              <div className="flex flex-row flex-wrap items-center justify-between gap-4">
                <p className={TEXT_SM} style={{ color: 'var(--color-text-secondary)' }}>
                  {overStock
                    ? maxQuantity > 0
                      ? `고른 옵션은 ${maxQuantity}개까지 담을 수 있어요`
                      : '고른 옵션이 품절이에요'
                    : (selection?.label ?? '옵션을 골라 주세요')}
                </p>
                <p
                  className={`${TEXT_LG} font-extrabold`}
                  style={{ fontVariantNumeric: 'tabular-nums' }}
                >
                  {(unitPrice * quantity).toLocaleString()}원
                </p>
              </div>

              <Button
                size="lg"
                className="font-bold"
                disabled={!selection}
                onClick={() => selection && onConfirm(selection, quantity, intent)}
              >
                {intent === 'cart' ? '장바구니 담기' : '바로 구매'}
              </Button>
            </div>
          </SheetBody>
        </DialogPopup>
      </DialogPortal>
    </Sheet>
  );
}
