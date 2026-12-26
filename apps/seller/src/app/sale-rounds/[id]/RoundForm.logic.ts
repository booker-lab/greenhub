import { type Product, SALE_ROUND_ITEM_NOTE_MAX_LENGTH } from '@greenhub/shared';
import type { CreateSaleRoundInput, SaleRoundItemInput } from '@/hooks/useSaleRounds';
import type { VarietiesState } from '@/hooks/useVarieties';
import { textLength } from '../../../lib/textLength';
import { formatDayTime } from '../../../lib/today-stage';
import { detailFill } from '../../products/_components/detailFill';
import type { ItemDraft } from './RoundForm.sections';

const KST_OFFSET_MS = 9 * 60 * 60 * 1000;
const KST_INPUT_PATTERN = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/;

export function toKstDateTimeInput(value: string): string {
  const timestamp = Date.parse(value);
  if (!Number.isFinite(timestamp)) return '';
  return new Date(timestamp + KST_OFFSET_MS).toISOString().slice(0, 16);
}

export function parseKstDateTimeInput(value: string): string | null {
  if (!KST_INPUT_PATTERN.test(value)) return null;
  const parsed = new Date(`${value}:00+09:00`);
  if (!Number.isFinite(parsed.getTime()) || toKstDateTimeInput(parsed.toISOString()) !== value) {
    return null;
  }
  return parsed.toISOString();
}

/** 서버가 409로 거절한 저장인지. 회차가 그사이 바뀌어 같은 내용을 다시 보내도 되지 않으므로 새로 불러와야 한다. */
export function isSaveConflict(error: unknown): boolean {
  return error instanceof Error && (error as Error & { status?: unknown }).status === 409;
}

/**
 * 주문 시작 뒤 수정 잠금 안내. 서버는 작성 중·판매 예정 회차만 수정을 받고, 판매 예정 회차는 주문 시작 시각에
 * 판매 중으로 바뀐다. 시각은 폼의 주문 시작 입력값(한국 시간)으로 보이고, 읽을 수 없으면 시각 없이 안내한다.
 */
export function roundEditLockNotice(orderOpenAtInput: string): string {
  const orderOpenAt = parseKstDateTimeInput(orderOpenAtInput);
  const when = orderOpenAt ? ` 시각인 ${formatDayTime(orderOpenAt)}` : '';
  return `주문 시작${when} 이후에는 회차 내용·가격을 고칠 수 없어요.`;
}

export function readSafeHttpUrl(value: string | null | undefined): string | null {
  if (!value || value.length > 2_048) return null;
  try {
    const url = new URL(value);
    return url.protocol === 'http:' || url.protocol === 'https:' ? value : null;
  } catch {
    return null;
  }
}

function isNonEmptyString(value: string): boolean {
  return value.trim().length > 0;
}

function isPositiveInteger(value: number): boolean {
  return Number.isSafeInteger(value) && value > 0;
}

function pushUnique(errors: string[], message: string) {
  if (!errors.includes(message)) errors.push(message);
}

function readInteger(value: number | string): number | null {
  const text = String(value);
  if (!/^\d+$/.test(text)) return null;
  const parsed = Number(text);
  return Number.isSafeInteger(parsed) ? parsed : null;
}

/**
 * 한 손님이 이 회차에서 살 수 있는 이 상품의 개수. 서버 규칙과 같은 상품별 한도의 절반(올림)이다
 * (`apps/api/src/orders/order-capacity.service.ts` `resolvePerCustomerItemLimit`). 한도가 1 이상 정수가 아니면 null.
 */
export function perCustomerLimit(saleLimitQuantity: number | string): number | null {
  const limit = readInteger(saleLimitQuantity);
  return limit ? Math.ceil(limit / 2) : null;
}

export type SaleRoundItemsBuildResult =
  | { ok: true; items: SaleRoundItemInput[] }
  | { ok: false; error: string };

/** 놓인 순서를 노출 순서로 적는다. 상품을 넣거나 빼거나 옮길 때마다 부른다. */
export function withDisplayOrder(items: readonly ItemDraft[]): ItemDraft[] {
  return items.map((item, displayOrder) => ({ ...item, displayOrder }));
}

/** 상품 하나를 위(-1)나 아래(1)로 한 칸 옮긴다. 끝에서는 그대로다. */
export function moveItem(items: readonly ItemDraft[], key: string, step: -1 | 1): ItemDraft[] {
  const from = items.findIndex((item) => item.key === key);
  const to = from + step;
  if (from < 0 || to < 0 || to >= items.length) return [...items];
  const next = [...items];
  [next[from], next[to]] = [next[to], next[from]];
  return withDisplayOrder(next);
}

/**
 * 회차 품목 입력 → 저장 본문. 가격·한도는 정수여야 하고, 노출 순서는 놓인 순서다.
 * "이번 회차 한마디"는 앞뒤 공백을 걷어 비면 싣지 않는다.
 */
export function buildSaleRoundItemInputs(items: readonly ItemDraft[]): SaleRoundItemsBuildResult {
  const parsed: SaleRoundItemInput[] = [];
  for (const [displayOrder, item] of items.entries()) {
    const roundPrice = readInteger(item.roundPrice);
    const saleLimitQuantity = readInteger(item.saleLimitQuantity);
    if (roundPrice === null || saleLimitQuantity === null) {
      return { ok: false, error: '상품 가격·한도는 정수로 입력해 주세요.' };
    }
    const roundNote = item.roundNote.trim();
    if (textLength(roundNote) > SALE_ROUND_ITEM_NOTE_MAX_LENGTH) {
      return {
        ok: false,
        error: `이번 회차 한마디는 ${SALE_ROUND_ITEM_NOTE_MAX_LENGTH}자까지 쓸 수 있어요.`,
      };
    }
    parsed.push({
      productId: item.productId,
      roundPrice,
      saleLimitQuantity,
      displayOrder,
      ...(roundNote ? { roundNote } : {}),
    });
  }
  return { ok: true, items: parsed };
}

export function validateRoundFormInput(input: CreateSaleRoundInput): string[] {
  const errors: string[] = [];
  const schedule = input.schedule;
  const timestamps = [
    schedule.orderOpenAt,
    schedule.orderCloseAt,
    schedule.auctionAt,
    schedule.deliveryStartAt,
    schedule.deliveryEndAt,
  ].map(Date.parse);

  if (!isNonEmptyString(input.name)) {
    errors.push('회차 이름을 입력해 주세요.');
  }
  if (schedule.timezone !== 'Asia/Seoul') {
    errors.push('시간대는 Asia/Seoul이어야 합니다.');
  }
  if (timestamps.some((timestamp) => !Number.isFinite(timestamp))) {
    errors.push('모든 일정을 올바른 날짜와 시각으로 입력해 주세요.');
  } else {
    const [orderOpenAt, orderCloseAt, auctionAt, deliveryStartAt, deliveryEndAt] = timestamps;
    if (
      !(
        orderOpenAt < orderCloseAt &&
        orderCloseAt <= auctionAt &&
        auctionAt <= deliveryStartAt &&
        deliveryStartAt < deliveryEndAt
      )
    ) {
      errors.push(
        '일정 순서를 확인해 주세요. 주문 시작 < 주문 마감 <= 경매 시각 <= 배송 시작 < 배송 종료여야 합니다.',
      );
    }
  }

  const region = input.deliveryRegion;
  if (
    !isNonEmptyString(region.id) ||
    !isNonEmptyString(region.label) ||
    !isNonEmptyString(region.province) ||
    !isNonEmptyString(region.city) ||
    typeof region.enabled !== 'boolean'
  ) {
    errors.push('검증된 배송 지역 정보를 확인할 수 없습니다.');
  }
  if (
    !isPositiveInteger(input.limits.maxDeliveryAddresses) ||
    !isPositiveInteger(input.limits.maxItemQuantity)
  ) {
    errors.push('배송지 한도와 판매 수량 한도는 1 이상의 정수여야 합니다.');
  }
  if (input.items.length === 0) {
    errors.push('회차 상품을 한 개 이상 선택해 주세요.');
  }

  const productIds = new Set<string>();
  for (const item of input.items) {
    if (!isNonEmptyString(item.productId)) {
      pushUnique(errors, '검증된 상품 식별자를 확인할 수 없습니다.');
    } else if (productIds.has(item.productId)) {
      pushUnique(errors, '같은 상품을 회차에 두 번 포함할 수 없습니다.');
    } else {
      productIds.add(item.productId);
    }
    if (!isPositiveInteger(item.roundPrice) || !isPositiveInteger(item.saleLimitQuantity)) {
      pushUnique(errors, '각 상품의 회차 가격과 상품별 한도는 1 이상의 정수여야 합니다.');
    }
    if (!Number.isSafeInteger(item.displayOrder) || item.displayOrder < 0) {
      pushUnique(errors, '상품 노출 순서는 0 이상의 정수여야 합니다.');
    }
    if (
      item.roundNote !== undefined &&
      textLength(item.roundNote.trim()) > SALE_ROUND_ITEM_NOTE_MAX_LENGTH
    ) {
      pushUnique(
        errors,
        `이번 회차 한마디는 ${SALE_ROUND_ITEM_NOTE_MAX_LENGTH}자까지 쓸 수 있어요.`,
      );
    }
  }

  if (input.carrotLandingUrl !== undefined && readSafeHttpUrl(input.carrotLandingUrl) === null) {
    errors.push('당근 대표 링크는 http 또는 https URL이어야 합니다.');
  }
  return errors;
}

/**
 * 회차에 넣은 상품마다 상세페이지의 빈 칸 수. 빈 칸이 없는 상품은 넣지 않는다.
 * 도감을 읽는 중이면 숫자가 바뀌어 보이지 않게 그 상품을 기다리고, 읽지 못했으면 도감 칸만 빼고 센다.
 */
export function countEmptyDetailSlots(
  products: readonly Product[],
  selectedProductIds: ReadonlySet<string>,
  varieties: VarietiesState,
): Map<string, number> {
  const counts = new Map<string, number>();
  for (const product of products) {
    if (!selectedProductIds.has(product.id)) continue;
    if (product.varietyId && varieties.loading) continue;
    const variety = varieties.byId
      ? (varieties.byId.get(product.varietyId ?? '') ?? null)
      : undefined;
    const { empty } = detailFill(product, variety);
    if (empty > 0) counts.set(product.id, empty);
  }
  return counts;
}
