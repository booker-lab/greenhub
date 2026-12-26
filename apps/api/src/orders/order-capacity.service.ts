import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { createHash } from 'crypto';
import { DocumentReads } from '../common/firestore/document-reads';
import { FirestoreService } from '../firestore/firestore.service';
import {
  assertOrderWindowOpen,
  resolveAutomaticState,
  type SaleRoundRecord,
  timestampMillis,
} from '../sale-rounds/sale-round-state.contract';
import { throwDriverOrderNotFound, throwDriverOrderStateConflict } from './driver-order-error';
import { optionStockPath } from '../option-stocks/option-stock.fields';
import type { OptionStockLine } from './_lib/round-order-extras';

// Late-payment reacquisition failed in a way that must converge to the current
// late-payment refund policy without leaving an orphan reservation.
// Thrown only by reacquireAndConsumeLatePaymentInTransaction for fresh
// reacquisition validation failures (missing round/item, window/city,
// upper-bound capacity). Defensive idempotency mismatches (different
// orderId/paymentId reuse) throw generic ConflictException instead so they
// surface as bugs rather than silent refunds.
export class LatePaymentCapacityError extends ConflictException {
  constructor(message = '결제 만료 후 회차 한도 마감') {
    super(message);
  }
}

// 같은 고객이 같은 회차에 동시에 둘 수 있는 만료 전 결제 예약(HELD) 수.
// 결제를 다시 시도해도 이전 시도의 결제 전 주문·예약은 반환하지 않는다(늦게 도착한 결제의
// 재확보·자동 환불 흐름과 맞추기 위한 2026-10-04 결정). 대신 재시도가 쌓여 한 고객이 회차
// 한도를 오래 차지하지 않도록 개수를 제한한다.
/** 다른 고객의 결제 시도 키로 예약을 요청했을 때. 클라이언트가 새 결제 시도 키로 다시 요청하게 한다. */
export const RESERVATION_OWNER_MISMATCH_MESSAGE =
  '결제 시도 정보가 맞지 않아요. 결제 화면에서 다시 시도해 주세요.';
export const MAX_ACTIVE_CHECKOUT_HOLDS_PER_USER_ROUND = 3;

const ACTIVE_CHECKOUT_HOLD_LIMIT_MESSAGE =
  '이전 결제 시도를 아직 처리하고 있어요. 잠시 후 다시 시도하거나 주문 내역을 확인해 주세요.';

const ITEM_STATE_INVALID_MESSAGE = '회차 상품 수량 상태가 올바르지 않아 처리할 수 없습니다.';

const OPTION_STOCK_STATE_INVALID_MESSAGE =
  '옵션 재고 수량 상태가 올바르지 않아 처리할 수 없습니다.';
const OPTION_STOCK_NOT_FOUND_MESSAGE = '옵션 재고 품목을 찾을 수 없습니다.';

function optionStockShortageMessage(name: unknown, remaining: number): string {
  const label =
    typeof name === 'string' && name.trim() !== '' ? `'${name.trim()}' 옵션은` : '고른 옵션은';
  return remaining > 0
    ? `${label} ${remaining}개만 남았어요. 수량을 줄이거나 다른 옵션을 골라 주세요.`
    : `${label} 다 팔렸어요. 다른 옵션을 골라 주세요.`;
}

// 옵션 재고(optionStocks) 카운터가 예약 상태 전이에서 움직이는 방향. 회차 품목 카운터와 같다.
type OptionStockMove = 'reserve' | 'consume' | 'releaseHeld' | 'releaseConsumed' | 'orderFresh';

type OptionStockRecord = { line: OptionStockLine; data: Record<string, any> };

// 회차 품목 문서(saleRoundItems)의 선택 필드. 값이 있으면 기본 규칙 대신 이 값을 1인 상한으로 쓴다.
const PER_CUSTOMER_ITEM_LIMIT_FIELD = 'maxQuantityPerCustomer';

/**
 * 같은 고객이 같은 회차의 한 품목을 결제 중(만료 전 HELD 예약)과 결제 완료(CONSUMED 예약)로
 * 합쳐 가질 수 있는 최대 수량(1인 상한).
 * - 품목 문서에 `maxQuantityPerCustomer`(1 이상 정수)가 있으면 그 값을 쓴다.
 * - 없으면(undefined·null) 품목 판매 한도의 절반을 올림한 값을 쓴다(최소 1). 판매 한도 10개면 5개.
 * - 값이 있는데 1 이상 정수가 아니거나 판매 한도를 읽을 수 없으면 null(설정 오류)을 돌려준다.
 */
export function resolvePerCustomerItemLimit(item: Record<string, unknown>): number | null {
  const configured = item[PER_CUSTOMER_ITEM_LIMIT_FIELD];
  if (configured !== undefined && configured !== null) {
    return typeof configured === 'number' && Number.isSafeInteger(configured) && configured >= 1
      ? configured
      : null;
  }
  const saleLimit = item['saleLimitQuantity'];
  if (typeof saleLimit !== 'number' || !Number.isFinite(saleLimit) || saleLimit < 1) return null;
  return Math.max(1, Math.ceil(saleLimit / 2));
}

// 같은 고객이 같은 회차의 한 품목을 이미 가진 수량: 결제 중(만료 전 HELD)과 결제 완료(CONSUMED).
type CustomerOwnedQuantity = { held: number; paid: number };

/** 소비자 앱 장바구니는 이보다 긴 안내를 그대로 보여 주지 않는다. */
const CUSTOMER_MESSAGE_MAX_LENGTH = 160;

/** `length`가 상한을 넘으면 글자 단위로 줄이고 끝에 `…`를 붙인다. */
function shortenToLength(text: string, maxLength: number): string {
  if (text.length <= maxLength) return text;
  let shortened = '';
  for (const character of text) {
    if (shortened.length + character.length > maxLength - 1) break;
    shortened += character;
  }
  return `${shortened.trimEnd()}…`;
}

/** 1인 상한 안내. 상품명이 길면 상품명만 줄여 수량과 풀리는 때가 빠지지 않게 한다. */
function perCustomerItemLimitMessage(
  productName: unknown,
  limit: number,
  owned: CustomerOwnedQuantity,
): string {
  const productLabel = typeof productName === 'string' ? productName.trim() : '';
  if (!productLabel) return describePerCustomerItemLimit('이 상품은', limit, owned);
  const describe = (label: string) =>
    describePerCustomerItemLimit(`'${label}' 상품은`, limit, owned);
  return describe(
    shortenToLength(productLabel, CUSTOMER_MESSAGE_MAX_LENGTH - describe('').length),
  );
}

function describePerCustomerItemLimit(
  name: string,
  limit: number,
  owned: CustomerOwnedQuantity,
): string {
  const head = `${name} 이번 회차에 한 분당 ${limit}개까지 주문할 수 있어요.`;
  const ownedTotal = owned.held + owned.paid;
  if (ownedTotal <= 0) return `${head} 수량을 줄여 다시 시도해 주세요.`;
  const remaining = limit - ownedTotal;
  const status =
    remaining > 0
      ? `결제 중이거나 이미 주문한 수량(${ownedTotal}개)이 있어 ${remaining}개까지만 더 주문할 수 있어요.`
      : `결제 중이거나 이미 주문한 수량(${ownedTotal}개)이 있어 더 주문할 수 없어요.`;
  // 결제창을 닫고 다시 결제하면 이전 시도의 결제 전 예약이 남아 합산된다. 언제 풀리는지 알려 준다.
  const heldHint =
    owned.held > 0 ? ' 결제를 마치지 않은 이전 결제 시도는 15분 안에 자동으로 풀려요.' : '';
  return `${head} ${status}${heldHint}`;
}

type RoundItemInput = {
  roundItemId: string;
  quantity: number;
};

type DeliveryAddressInput = {
  address: string;
  addressDetail?: string | null;
  zipCode?: string | null;
};

type CapacityCounters = {
  reservedDeliveryAddresses: number;
  reservedItemQuantity: number;
  orderedDeliveryAddresses: number;
  orderedItemQuantity: number;
  heldOrderCount: number;
};

type ReservationStatus = 'HELD' | 'CONSUMED' | 'RELEASED' | 'EXPIRED';

type ReservationRecord = {
  id: string;
  roundId: string;
  storeId: string;
  userId: string;
  orderId: string | null;
  paymentId: string | null;
  status: ReservationStatus;
  addressKey: string;
  deliveryAddressCount: 1;
  itemQuantityTotal: number;
  items: Array<{
    roundItemId: string;
    productId: string;
    productName: string;
    productImageUrl: string | null;
    quantity: number;
    unitPrice: number;
  }>;
  /** 이 예약이 잡은 옵션 재고(품목 id별 수량). 옵션 재고가 없는 예약에는 없다. */
  optionStock?: OptionStockLine[];
  idempotencyKey: string;
  expiresAt: string;
  consumedAt: string | null;
  releasedAt: string | null;
  /** 손님이 결제하지 않은 주문을 스스로 취소해 풀린 예약. 이 칸이 생기기 전의 예약과 다른 까닭으로 풀린 예약에는 없다. */
  cancelledUnpaidByCustomer?: true;
  createdAt: string;
  updatedAt: string;
};

type CheckoutReservationInput = {
  storeId: string;
  roundId: string;
  userId: string;
  idempotencyKey: string;
  deliveryAddress: DeliveryAddressInput;
  items: RoundItemInput[];
  /** 고른 옵션이 쓰는 재고(품목 id별 수량). 회차 한도와 함께 잡고 같은 전이로 돌려준다. */
  optionStock?: OptionStockLine[];
};

/** 문서 참조나 쿼리를 읽는 쪽. 트랜잭션이나 `DocumentReads`다. */
type DocumentReader = { get(target: any): Promise<any> };

export type CustomerReservationDocs = Array<{ id: string; data(): any }>;

/**
 * 배송 주소가 회차 배송 지역(`deliveryRegion.city`) 안인지 확인한다. 결제 예약과 주문 뒤 배송지 변경
 * (round-order-delivery-info.service.ts)이 같은 규칙을 쓴다.
 */
export function assertRoundDeliveryCity(address: string, city?: string) {
  if (!city) throw new BadRequestException('배송 가능 지역이 설정되지 않았습니다.');
  const escapedCity = city.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const boundary = new RegExp(`^(?:(?:경기도|경기)\\s+)?${escapedCity}(?:\\s|$)`);
  if (!boundary.test(address.trim())) {
    throw new BadRequestException('배송 가능 지역의 주소만 주문할 수 있습니다.');
  }
}

@Injectable()
export class OrderCapacityService {
  constructor(private readonly firestore: FirestoreService) {}

  async reserveCheckout(input: CheckoutReservationInput): Promise<ReservationRecord> {
    let result: ReservationRecord | null = null;

    await this.firestore.runTransaction(async (tx: any) => {
      result = await this.reserveCheckoutInTransaction(tx, input);
    });

    return result!;
  }

  /**
   * 결제 예약을 만든다. 한도·1인 상한·중복은 항상 이 트랜잭션에서 읽은 값으로 판정한다.
   * `preloaded`는 같은 트랜잭션에서 미리 한꺼번에 읽은 문서와 예약 목록이다. `beforeWrite`는 예약할 수 있다고
   * 판정한 뒤 첫 쓰기 전에 부르므로 더 읽거나 거절할 수 있다.
   */
  async reserveCheckoutInTransaction(
    tx: any,
    input: CheckoutReservationInput,
    preloaded: {
      reads: DocumentReader;
      customerReservations?: CustomerReservationDocs;
      beforeWrite?: () => Promise<void>;
    } = { reads: tx },
  ): Promise<ReservationRecord> {
    const plan = await this.planCheckout(preloaded.reads, input, preloaded.customerReservations);
    await preloaded.beforeWrite?.();
    if ('existing' in plan) return plan.existing;
    plan.write(tx);
    return plan.reservation;
  }

  /** 같은 판정을 읽기만으로 해 보고, 예약할 수 없으면 `reserveCheckoutInTransaction`과 같은 오류를 던진다. */
  async assertCheckoutReservable(
    reads: DocumentReader,
    input: CheckoutReservationInput,
    customerReservations?: CustomerReservationDocs,
  ): Promise<void> {
    await this.planCheckout(reads, input, customerReservations);
  }

  /** 예약 판정에 쓰는 문서 가운데 요청만으로 정해지는 것. 여러 주문이 함께 고치는 문서는 `shared`다. */
  checkoutDocumentRefs(input: CheckoutReservationInput) {
    return {
      own: [
        this.firestore.doc(
          `checkoutReservations/${this.reservationId(input.storeId, input.roundId, input.idempotencyKey)}`,
        ),
      ],
      shared: [
        this.firestore.doc(`saleRounds/${input.roundId}`),
        ...input.items.map((item) => this.firestore.doc(`saleRoundItems/${item.roundItemId}`)),
        ...(input.optionStock ?? []).map((line) =>
          this.firestore.doc(optionStockPath(line.stockId)),
        ),
      ],
    };
  }

  private async planCheckout(
    reads: DocumentReader,
    input: CheckoutReservationInput,
    preloadedCustomerReservations?: CustomerReservationDocs,
  ): Promise<
    { existing: ReservationRecord } | { reservation: ReservationRecord; write: (tx: any) => void }
  > {
    const reservationId = this.reservationId(input.storeId, input.roundId, input.idempotencyKey);
    const reservationRef = this.firestore.doc(`checkoutReservations/${reservationId}`);
    const reservationSnap = await reads.get(reservationRef);
    if (reservationSnap.exists) {
      const existing = reservationSnap.data() as ReservationRecord;
      // 예약 id는 가게·회차·결제 시도 키로만 정해진다. 다른 고객이 같은 결제 시도 키를 보내면
      // 남의 예약을 받아 그 품목으로 주문하고 결제 확정 때 예약을 먼저 소비해, 원래 고객의 결제가
      // 확정되지 못한다. 같은 고객의 재요청만 기존 예약을 돌려준다.
      if (existing.userId !== input.userId) {
        throw new ConflictException(RESERVATION_OWNER_MISMATCH_MESSAGE);
      }
      return { existing };
    }

    // 동등 조건만 써서 복합 색인이 필요 없다. 같은 회차의 예약은 모두 회차 문서를 읽고 쓰므로,
    // 동시에 들어온 요청은 충돌 뒤 재시도에서 먼저 끝난 예약을 이 조회로 본다.
    const customerReservations =
      preloadedCustomerReservations ??
      (await reads.get(this.customerRoundReservationsQuery(input))).docs;

    const roundRef = this.firestore.doc(`saleRounds/${input.roundId}`);
    const roundSnap = await reads.get(roundRef);
    if (!roundSnap.exists || roundSnap.data()?.['storeId'] !== input.storeId) {
      throw new NotFoundException('회차를 찾을 수 없습니다.');
    }
    const now = this.firestore.Timestamp.now();
    const { round, statusTransition } = this.effectiveRound(
      roundSnap.data() as Record<string, any>,
      timestampMillis(now),
    );
    this.assertRoundReservable(round, timestampMillis(now));
    this.assertDeliveryCity(input.deliveryAddress.address, round['deliveryRegion']?.['city']);
    if (
      this.countActiveCheckoutHolds(
        customerReservations,
        input,
        reservationId,
        timestampMillis(now),
      ) >= MAX_ACTIVE_CHECKOUT_HOLDS_PER_USER_ROUND
    ) {
      throw new ConflictException(ACTIVE_CHECKOUT_HOLD_LIMIT_MESSAGE);
    }

    const normalizedItems = this.normalizeItems(input.items);
    const itemSnaps = await Promise.all(
      normalizedItems.map((item) =>
        reads.get(this.firestore.doc(`saleRoundItems/${item.roundItemId}`)),
      ),
    );
    const itemRecords = itemSnaps.map((snap: any, index) => {
      if (!snap.exists) throw new NotFoundException('회차 상품을 찾을 수 없습니다.');
      const item = snap.data() as Record<string, any>;
      if (item['roundId'] !== input.roundId || item['storeId'] !== input.storeId) {
        throw new NotFoundException('회차 상품을 찾을 수 없습니다.');
      }
      if (item['status'] !== 'ACTIVE') {
        throw new ConflictException('구매할 수 없는 회차 상품입니다.');
      }
      return { input: normalizedItems[index], data: item };
    });

    const totalQuantity = normalizedItems.reduce((sum, item) => sum + item.quantity, 0);
    this.assertRoundCapacity(round, totalQuantity);
    itemRecords.forEach((item) => {
      this.assertItemCapacity(item.data, item.input.quantity);
    });
    // 전체 한도(마감) 판정 뒤에 1인 상한을 본다. 기존 마감 안내는 그대로 두고, 남은 수량이
    // 있을 때만 1인 상한 안내를 보여 준다.
    this.assertPerCustomerItemLimits(
      itemRecords,
      customerReservations,
      input,
      reservationId,
      timestampMillis(now),
    );
    // 옵션 재고는 회차 한도·1인 상한 뒤에 본다(기존 마감 안내를 먼저 보여 준다).
    const optionStockLines = this.normalizeOptionStockLines(input.optionStock ?? []);
    const optionStockRecords = await this.readOptionStocks(
      reads,
      input.storeId,
      optionStockLines,
      () => {
        throw new ConflictException(OPTION_STOCK_NOT_FOUND_MESSAGE);
      },
    );
    optionStockRecords.forEach((record) => this.assertOptionStockAvailable(record));
    const nextOptionStockCounters = this.nextOptionStockCounters(optionStockRecords, 'reserve');

    const nowMillis = timestampMillis(now);
    if (!Number.isFinite(nowMillis)) {
      throw new ConflictException('예약 시각을 확인할 수 없습니다.');
    }
    const nowIso = this.toDate(now).toISOString();
    const reservation: ReservationRecord = {
      id: reservationId,
      roundId: input.roundId,
      storeId: input.storeId,
      userId: input.userId,
      orderId: null,
      paymentId: null,
      status: 'HELD',
      addressKey: this.addressKey(input.deliveryAddress),
      deliveryAddressCount: 1,
      itemQuantityTotal: totalQuantity,
      items: itemRecords.map((item) => ({
        roundItemId: item.input.roundItemId,
        productId: item.data['productId'],
        productName: item.data['productNameSnapshot'],
        productImageUrl: item.data['productImageUrlSnapshot'] ?? null,
        quantity: item.input.quantity,
        unitPrice: item.data['roundPrice'],
      })),
      ...(optionStockLines.length > 0 ? { optionStock: optionStockLines } : {}),
      idempotencyKey: input.idempotencyKey,
      expiresAt: new Date(nowMillis + 15 * 60_000).toISOString(),
      consumedAt: null,
      releasedAt: null,
      createdAt: nowIso,
      updatedAt: nowIso,
    };

    // Fail-closed validation before any write (upper bounds already checked;
    // lower-bound helper also validates current counters are finite).
    const nextReserveCounters = this.nextCountersOrThrow(round['counters'], {
      reservedDeliveryAddresses: 1,
      reservedItemQuantity: totalQuantity,
    });
    itemRecords.forEach((item) => {
      this.assertFiniteCounter(item.data['reservedQuantity'], 'item');
      this.assertFiniteCounter(item.data['orderedQuantity'], 'item');
    });

    return {
      reservation,
      write: (tx: any) => {
        tx.set(reservationRef, reservation);
        tx.update(roundRef, {
          ...statusTransition,
          counters: nextReserveCounters,
          updatedAt: nowIso,
        });
        itemRecords.forEach((item) => {
          tx.update(this.firestore.doc(`saleRoundItems/${item.input.roundItemId}`), {
            reservedQuantity:
              this.assertFiniteCounter(item.data['reservedQuantity'], 'item') + item.input.quantity,
            updatedAt: nowIso,
          });
        });
        this.writeOptionStocks(tx, optionStockRecords, nextOptionStockCounters, nowIso);
      },
    };
  }

  /**
   * 같은 (가게, 회차, 고객)의 만료 전 HELD 결제 예약 수를 센다. 읽은 결과만 세고 쓰지 않는다.
   * - 만료 시각이 지난 HELD는 결제 조회 뒤 정리하는 만료 정리 작업이 맡으므로 세지 않는다.
   * - 결제 확인 뒤 다시 잡는 늦은 결제 예약(`late-payment:`)은 세지 않는다.
   * - 지금 요청한 결제 시도 ID의 예약은 세지 않는다(같은 ID 재요청은 위에서 그대로 돌려준다).
   */
  private countActiveCheckoutHolds(
    heldDocs: Array<{ id: string; data(): unknown }>,
    input: { storeId: string; idempotencyKey: string },
    reservationId: string,
    nowMillis: number,
  ): number {
    return heldDocs.filter((snap) => {
      const held = snap.data() as Partial<ReservationRecord> | undefined;
      if (!held || snap.id === reservationId || held.idempotencyKey === input.idempotencyKey) {
        return false;
      }
      if (held.storeId !== input.storeId || held.status !== 'HELD') return false;
      if (String(held.idempotencyKey ?? '').startsWith('late-payment:')) return false;
      // moveReservationInTransaction과 같은 기준: 만료 시각 이하이면 만료다.
      return !(new Date(held.expiresAt ?? '').getTime() <= nowMillis);
    }).length;
  }

  /** 같은 고객의 같은 회차 예약 전부(상태 무관). 쓰는 쪽이 상태를 거른다. */
  customerRoundReservationsQuery(input: { roundId: string; userId: string }) {
    return this.firestore
      .collection('checkoutReservations')
      .where('roundId', '==', input.roundId)
      .where('userId', '==', input.userId);
  }

  /**
   * 1인 상한: 같은 (가게, 회차, 고객)이 품목마다 이미 가진 수량에 이번 요청 수량을 더해
   * `resolvePerCustomerItemLimit`를 넘으면 409로 거절한다. 읽은 결과만 쓰고 쓰지 않는다.
   */
  private assertPerCustomerItemLimits(
    itemRecords: Array<{ input: RoundItemInput; data: Record<string, any> }>,
    reservationDocs: Array<{ id: string; data(): unknown }>,
    input: { storeId: string; idempotencyKey: string },
    reservationId: string,
    nowMillis: number,
  ) {
    const owned = this.customerOwnedItemQuantities(
      reservationDocs,
      input,
      reservationId,
      nowMillis,
    );
    for (const item of itemRecords) {
      this.assertWithinCustomerItemLimit(item, owned.get(item.input.roundItemId));
    }
  }

  private assertWithinCustomerItemLimit(
    item: { input: RoundItemInput; data: Record<string, any> },
    owned: CustomerOwnedQuantity = { held: 0, paid: 0 },
    resumable = 0,
  ) {
    const limit = resolvePerCustomerItemLimit(item.data);
    if (limit === null) throw new ConflictException(ITEM_STATE_INVALID_MESSAGE);
    if (owned.held + owned.paid - resumable + item.input.quantity > limit) {
      throw new ConflictException(
        perCustomerItemLimitMessage(item.data['productNameSnapshot'], limit, owned),
      );
    }
  }

  /**
   * 장바구니 확인의 1인 상한. 주문 만들기와 같은 수량·문구로 판정하고 아무것도 쓰지 않는다. 확인 요청에는 결제 시도
   * ID가 없어 지금 이어 가려는 예약을 가려낼 수 없다. 같은 상품을 같은 수량으로 잡아 둔 결제 대기 예약이 있으면 그
   * 결제를 이어 가는 것으로 보고 하나를 뺀다. 이어 가는 것이 아니면 주문 만들기가 다시 판정한다. 앱이 묶음과 상품별
   * 확인의 결과를 맞춰 쓰므로 상품마다 따로 정한다.
   */
  async assertCartWithinCustomerLimits(
    input: { storeId: string; roundId: string; userId: string },
    items: Array<{ input: RoundItemInput; data: Record<string, any> }>,
    nowMillis: number,
  ): Promise<void> {
    const docs = (await this.customerRoundReservationsQuery(input).get()).docs as Array<{
      id: string;
      data(): unknown;
    }>;
    const owned = this.customerOwnedItemQuantities(
      docs,
      { storeId: input.storeId, idempotencyKey: '' },
      '',
      nowMillis,
    );
    for (const item of items) {
      const { roundItemId, quantity } = item.input;
      const resuming = docs.some((doc) => {
        const held = doc.data() as Partial<ReservationRecord>;
        return (
          held.storeId === input.storeId &&
          held.status === 'HELD' &&
          new Date(held.expiresAt ?? '').getTime() > nowMillis &&
          (held.items ?? []).some(
            (line) => line.roundItemId === roundItemId && line.quantity === quantity,
          )
        );
      });
      this.assertWithinCustomerItemLimit(item, owned.get(roundItemId), resuming ? quantity : 0);
    }
  }

  /**
   * 같은 (가게, 회차, 고객)이 품목별로 이미 가진 수량을 센다.
   * - 합산: 만료 전 HELD(결제 중)와 CONSUMED(결제 완료). 결제 뒤 취소된 주문의 예약은
   *   RELEASED로 바뀌므로 빠진다. 늦은 결제 재확보 예약(`late-payment:`)도 결제된 주문이라 합산한다.
   * - 빼는 것: 만료 시각이 지난 HELD(만료 정리 작업 담당, 3건 제한과 같은 기준), RELEASED·EXPIRED,
   *   다른 가게 예약, 지금 요청한 결제 시도 ID의 예약.
   * - 합산 대상 예약의 품목 수량이 1 이상 정수가 아니면 상한을 판정할 수 없으므로 거절한다.
   */
  private customerOwnedItemQuantities(
    reservationDocs: Array<{ id: string; data(): unknown }>,
    input: { storeId: string; idempotencyKey: string },
    reservationId: string,
    nowMillis: number,
  ): Map<string, CustomerOwnedQuantity> {
    const owned = new Map<string, CustomerOwnedQuantity>();
    for (const snap of reservationDocs) {
      const reservation = snap.data() as Partial<ReservationRecord> | undefined;
      if (!reservation || snap.id === reservationId) continue;
      if (reservation.idempotencyKey === input.idempotencyKey) continue;
      if (reservation.storeId !== input.storeId) continue;
      if (reservation.status === 'HELD') {
        // countActiveCheckoutHolds와 같은 기준: 만료 시각 이하이면 만료다.
        if (new Date(reservation.expiresAt ?? '').getTime() <= nowMillis) continue;
      } else if (reservation.status !== 'CONSUMED') {
        continue;
      }
      if (!Array.isArray(reservation.items)) {
        throw new ConflictException(ITEM_STATE_INVALID_MESSAGE);
      }
      for (const item of reservation.items) {
        const quantity: unknown = item?.quantity;
        if (
          typeof item?.roundItemId !== 'string' ||
          typeof quantity !== 'number' ||
          !Number.isSafeInteger(quantity) ||
          quantity < 1
        ) {
          throw new ConflictException(ITEM_STATE_INVALID_MESSAGE);
        }
        const current = owned.get(item.roundItemId) ?? { held: 0, paid: 0 };
        owned.set(
          item.roundItemId,
          reservation.status === 'HELD'
            ? { ...current, held: current.held + quantity }
            : { ...current, paid: current.paid + quantity },
        );
      }
    }
    return owned;
  }

  async consumeReservation(input: {
    reservationId: string;
    orderId: string;
    paymentId?: string | null;
  }): Promise<ReservationRecord> {
    return this.moveReservation(input.reservationId, 'CONSUMED', {
      orderId: input.orderId,
      paymentId: input.paymentId ?? null,
    });
  }

  /**
   * `allowLapsedHold`: 결제 제공자가 PAID를 확인한 PENDING 주문만 쓴다. 만료됐어도 아직
   * HELD인 예약은 해제된 적이 없어 그 한도를 계속 차지하고 있으므로, 같은 예약을
   * reserved→ordered로 옮겨도 한도를 넘지 않는다.
   */
  async consumeReservationInTransaction(
    tx: any,
    input: {
      reservationId: string;
      orderId: string;
      paymentId?: string | null;
      allowLapsedHold?: boolean;
      /** 같은 트랜잭션에서 먼저 읽어 둔 문서. */
      reads?: DocumentReads;
    },
  ): Promise<ReservationRecord> {
    return this.moveReservationInTransaction(
      tx,
      input.reservationId,
      'CONSUMED',
      { orderId: input.orderId, paymentId: input.paymentId ?? null },
      { allowLapsedHold: input.allowLapsedHold === true, reads: input.reads },
    );
  }

  async releaseReservationInTransaction(
    tx: any,
    reservationId: string,
    status: Extract<ReservationStatus, 'RELEASED' | 'EXPIRED'> = 'RELEASED',
  ): Promise<ReservationRecord> {
    return this.moveReservationInTransaction(tx, reservationId, status, {});
  }

  async releaseReservation(
    reservationId: string,
    status: Extract<ReservationStatus, 'RELEASED' | 'EXPIRED'> = 'RELEASED',
  ): Promise<ReservationRecord> {
    return this.moveReservation(reservationId, status, {});
  }

  /**
   * Single-owner held-order counter primitive (InTransaction).
   * All saleRounds.counters.heldOrderCount mutations must go through here.
   * Reads the round before any write; fail-closed on missing round/store
   * mismatch and on lower-bound underflow (no clamp).
   */
  async adjustHeldOrderCountInTransaction(
    tx: any,
    input: {
      storeId: string;
      roundId: string;
      delta: number;
      now?: unknown;
      driverOrder?: boolean;
    },
  ): Promise<CapacityCounters> {
    const roundRef = this.firestore.doc(`saleRounds/${input.roundId}`);
    const roundSnap = await tx.get(roundRef);
    if (!roundSnap.exists || roundSnap.data()?.['storeId'] !== input.storeId) {
      if (input.driverOrder === true) {
        throwDriverOrderNotFound('회차를 찾을 수 없습니다.');
      }
      throw new NotFoundException('회차를 찾을 수 없습니다.');
    }
    const round = roundSnap.data() as Record<string, any>;
    let next: CapacityCounters;
    try {
      next = this.nextCountersOrThrow(round['counters'], {
        heldOrderCount: input.delta,
      });
    } catch (error) {
      if (input.delta < 0 && input.driverOrder === true) {
        throwDriverOrderStateConflict('회차 보류 주문 수가 이미 정리되었습니다.', true);
      }
      throw error;
    }
    // Preserve the existing driver envelope for held underflow even when the
    // helper throws a generic Conflict (e.g. corrupt counter type).
    if (input.delta < 0) {
      const current = this.countersStrict(round['counters'], 'round');
      void current;
    }
    const nowIso = input.now ? this.toDate(input.now).toISOString() : this.toDate(this.firestore.Timestamp.now()).toISOString();
    tx.update(roundRef, { counters: next, updatedAt: nowIso });
    return next;
  }

  /**
   * Cancellation-combined release + held primitive.
   * Performs reservation release and optional held decrement in ONE transaction
   * with a single read phase (reservation + round + items) followed by a single
   * write phase, so no read-after-write occurs. Used by DELIVERY_HELD
   * cancellation where ordered projection and held projection must each move
   * exactly once.
   */
  async releaseForOrderCancellationInTransaction(
    tx: any,
    input: {
      reservationId?: string | null;
      storeId: string;
      roundId?: string | null;
      decrementHeld: boolean;
      now?: unknown;
      driverOrder?: boolean;
      /** 손님이 결제하지 않은 주문을 스스로 취소했다. */
      cancelledUnpaidByCustomer?: boolean;
    },
  ): Promise<{ reservation: ReservationRecord | null; counters: CapacityCounters | null }> {
    const nowIso = input.now
      ? this.toDate(input.now).toISOString()
      : this.toDate(this.firestore.Timestamp.now()).toISOString();

    if (!input.reservationId) {
      if (!input.decrementHeld) return { reservation: null, counters: null };
      if (!input.roundId) throw new NotFoundException('회차를 찾을 수 없습니다.');
      const counters = await this.adjustHeldOrderCountInTransaction(tx, {
        storeId: input.storeId,
        roundId: input.roundId,
        delta: -1,
        now: nowIso,
        driverOrder: input.driverOrder,
      });
      return { reservation: null, counters };
    }

    // Read phase: reservation + round + items before any write.
    const reservationRef = this.firestore.doc(`checkoutReservations/${input.reservationId}`);
    const reservationSnap = await tx.get(reservationRef);
    if (!reservationSnap.exists) throw new NotFoundException('결제 예약을 찾을 수 없습니다.');
    const reservation = reservationSnap.data() as ReservationRecord;

    // Idempotent convergence: already release-terminal => no counter move.
    // Held handling is decided by the caller order state, not by reservation
    // retry alone; if the order already flipped to CANCELLED the caller
    // returns before calling here. If we are here with an already-released
    // reservation but decrementHeld requested, the held guard below still
    // applies fail-closed (corrupt zero => throw).
    const isReleaseTerminal = reservation.status === 'RELEASED' || reservation.status === 'EXPIRED';
    const roundId = reservation.roundId;
    if (input.roundId && input.roundId !== roundId) {
      throw new NotFoundException('회차를 찾을 수 없습니다.');
    }
    if (reservation.storeId !== input.storeId) {
      throw new NotFoundException('회차를 찾을 수 없습니다.');
    }
    const roundRef = this.firestore.doc(`saleRounds/${roundId}`);
    const roundSnap = await tx.get(roundRef);
    if (!roundSnap.exists || roundSnap.data()?.['storeId'] !== reservation.storeId) {
      if (input.driverOrder === true) throwDriverOrderNotFound('회차를 찾을 수 없습니다.');
      throw new NotFoundException('회차를 찾을 수 없습니다.');
    }
    const round = roundSnap.data() as Record<string, any>;
    const itemSnaps = await Promise.all(
      reservation.items.map((item) =>
        tx.get(this.firestore.doc(`saleRoundItems/${item.roundItemId}`)),
      ),
    );
    const itemRecords = itemSnaps.map((snap, index) => {
      if (!snap.exists) throw new NotFoundException('회차 상품을 찾을 수 없습니다.');
      const data = snap.data() as Record<string, any> | undefined;
      if (!data) throw new NotFoundException('회차 상품을 찾을 수 없습니다.');
      if (data['roundId'] !== reservation.roundId || data['storeId'] !== reservation.storeId) {
        throw new NotFoundException('회차 상품을 찾을 수 없습니다.');
      }
      return { expected: reservation.items[index], data };
    });

    // If reservation already release-terminal, do not move reservation/item/
    // ordered counters again. Held (if requested) is still evaluated
    // fail-closed against the same round snapshot (no extra read).
    if (isReleaseTerminal) {
      if (!input.decrementHeld) return { reservation, counters: null };
      let next: CapacityCounters;
      try {
        next = this.nextCountersOrThrow(round['counters'], { heldOrderCount: -1 });
      } catch (error) {
        if (input.driverOrder === true) {
          throwDriverOrderStateConflict('회차 보류 주문 수가 이미 정리되었습니다.', true);
        }
        throw error;
      }
      tx.update(roundRef, { counters: next, updatedAt: nowIso });
      return { reservation, counters: next };
    }

    // Only CONSUMED->RELEASED and HELD->RELEASED are valid cancellation
    // releases. HELD->EXPIRED and CONSUMED->EXPIRED are not cancellation
    // paths and stay fail-closed here.
    const validRelease =
      (reservation.status === 'CONSUMED' || reservation.status === 'HELD');
    if (!validRelease) {
      throw new ConflictException('이미 닫힌 결제 예약입니다.');
    }
    const wasConsumed = reservation.status === 'CONSUMED';
    // 읽기 단계(쓰기 전): 이 예약이 잡은 옵션 재고.
    const optionStockRecords = await this.readOptionStocks(
      tx,
      reservation.storeId,
      this.normalizeOptionStockLines(reservation.optionStock ?? []),
      () => {
        throw new NotFoundException(OPTION_STOCK_NOT_FOUND_MESSAGE);
      },
    );
    const nextOptionStockCounters = this.nextOptionStockCounters(
      optionStockRecords,
      wasConsumed ? 'releaseConsumed' : 'releaseHeld',
    );
    const roundDelta: Partial<CapacityCounters> = {
      reservedDeliveryAddresses: wasConsumed ? 0 : -1,
      reservedItemQuantity: wasConsumed ? 0 : -reservation.itemQuantityTotal,
      orderedDeliveryAddresses: wasConsumed ? -1 : 0,
      orderedItemQuantity: wasConsumed ? -reservation.itemQuantityTotal : 0,
    };
    if (input.decrementHeld) {
      roundDelta.heldOrderCount = -1;
    }
    let nextCounters: CapacityCounters;
    try {
      nextCounters = this.nextCountersOrThrow(round['counters'], roundDelta);
    } catch (error) {
      if ((roundDelta.heldOrderCount ?? 0) < 0 && input.driverOrder === true) {
        const currentHeld = (round['counters'] as Record<string, unknown> | undefined)?.[
          'heldOrderCount'
        ];
        if (typeof currentHeld !== 'number' || currentHeld < 1) {
          throwDriverOrderStateConflict('회차 보류 주문 수가 이미 정리되었습니다.', true);
        }
      }
      throw error;
    }
    const nextItemCounters = itemRecords.map(({ expected, data }) => {
      const reserved = this.assertFiniteCounter(data['reservedQuantity'], 'item');
      const ordered = this.assertFiniteCounter(data['orderedQuantity'], 'item');
      const nextReserved = wasConsumed ? reserved : reserved - expected.quantity;
      const nextOrdered = wasConsumed ? ordered - expected.quantity : ordered;
      if (nextReserved < 0 || nextOrdered < 0) {
        throw new ConflictException('회차 상품 수량 상태가 올바르지 않아 처리할 수 없습니다.');
      }
      return { nextReserved, nextOrdered };
    });

    // Write phase only.
    const update: Partial<ReservationRecord> = {
      status: 'RELEASED',
      updatedAt: nowIso,
      releasedAt: nowIso,
      ...(input.cancelledUnpaidByCustomer && !wasConsumed
        ? { cancelledUnpaidByCustomer: true as const }
        : {}),
    };
    tx.update(reservationRef, update);
    tx.update(roundRef, { counters: nextCounters, updatedAt: nowIso });
    itemRecords.forEach(({ expected }, index) => {
      tx.update(this.firestore.doc(`saleRoundItems/${expected.roundItemId}`), {
        reservedQuantity: nextItemCounters[index].nextReserved,
        orderedQuantity: nextItemCounters[index].nextOrdered,
        updatedAt: nowIso,
      });
    });
    this.writeOptionStocks(tx, optionStockRecords, nextOptionStockCounters, nowIso);
    return {
      reservation: { ...reservation, ...update },
      counters: nextCounters,
    };
  }

  /**
   * Atomic late-payment reacquisition + consume.
   * Single transaction, single commit, no intermediate external HELD leak:
   * - deterministic reservation identity `late-payment:${orderId}`
   * - all reads (reservation + round + items) before any write
   * - idempotency: same order/payment CONSUMED retry => 0 move
   * - fresh: create CONSUMED directly with ordered projection only
   * - orphan HELD (same deterministic id): consume it (reserved->ordered)
   * - capacity full / missing / window / city => LatePaymentCapacityError
   *   (caller converges to late-payment refund policy, no orphan).
   * - 1인 상한: 같은 고객이 이 회차에서 이미 결제한 수량(CONSUMED)과 합쳐 상한을 넘으면 자리가 없는 때와 같다.
   *   결제하지 않은 예약(HELD)은 세지 않는다. 결제될지 모르는 예약 때문에 이미 낸 돈을 돌려보내지 않는다.
   * - 다시 산 주문: 이 주문을 만든 뒤에 같은 고객이 같은 회차 상품을 다시 주문해 결제했으면 자리가 없는 때와 같다.
   *   취소됐다고 안내받고 새로 산 것이라, 되살리면 두 번 사게 된다. 먼저 결제해 둔 주문은 상한으로만 본다.
   */
  async reacquireAndConsumeLatePaymentInTransaction(
    tx: any,
    input: {
      storeId: string;
      roundId: string;
      userId: string;
      orderId: string;
      paymentId: string;
      deliveryAddress: DeliveryAddressInput;
      items: RoundItemInput[];
      /** 주문 스냅샷의 옵션 재고(품목 id별 수량). 부족하면 회차 한도와 같이 늦은 결제 환불로 간다. */
      optionStock?: OptionStockLine[];
      /** 닫힌 주문을 만든 시각. 읽을 수 없으면 다시 산 주문인지 보지 않는다. */
      orderCreatedAt?: unknown;
      idempotencyKey?: string;
    },
  ): Promise<ReservationRecord> {
    const idempotencyKey = input.idempotencyKey ?? `late-payment:${input.orderId}`;
    const reservationId = this.reservationId(input.storeId, input.roundId, idempotencyKey);
    const reservationRef = this.firestore.doc(`checkoutReservations/${reservationId}`);

    // Read phase first (no writes yet).
    const reservationSnap = await tx.get(reservationRef);
    if (reservationSnap.exists) {
      const existing = reservationSnap.data() as ReservationRecord;
      if (existing.roundId !== input.roundId || existing.storeId !== input.storeId) {
        throw new ConflictException('이미 닫힌 결제 예약입니다.');
      }
      if (existing.status === 'CONSUMED') {
        if (
          existing.orderId !== input.orderId ||
          (existing.paymentId != null &&
            input.paymentId != null &&
            existing.paymentId !== input.paymentId)
        ) {
          throw new ConflictException('이미 닫힌 결제 예약입니다.');
        }
        return existing;
      }
      if (existing.status === 'HELD') {
        // Orphan HELD from a pre-fix crash or concurrent attempt with the same
        // deterministic identity: consume it exactly once. Reuse the generic
        // consume path so expiry/underflow/missing semantics stay single-owner.
        // Note: orphan items (reservation.items) are authoritative, not input.
        return this.moveReservationInTransaction(tx, reservationId, 'CONSUMED', {
          orderId: input.orderId,
          paymentId: input.paymentId,
        });
      }
      // RELEASED/EXPIRED with the same deterministic late identity must not
      // be resurrected into CONSUMED; converge to refund without leak.
      throw new LatePaymentCapacityError('결제 만료 후 회차 한도 마감');
    }

    const normalizedItems = this.normalizeItems(input.items);
    const roundRef = this.firestore.doc(`saleRounds/${input.roundId}`);
    const roundSnap = await tx.get(roundRef);
    if (!roundSnap.exists || roundSnap.data()?.['storeId'] !== input.storeId) {
      throw new LatePaymentCapacityError('결제 만료 후 회차 한도 마감');
    }
    const now = this.firestore.Timestamp.now();
    const nowMillis = timestampMillis(now);
    if (!Number.isFinite(nowMillis)) {
      throw new LatePaymentCapacityError('결제 만료 후 회차 한도 마감');
    }
    const { round, statusTransition } = this.effectiveRound(
      roundSnap.data() as Record<string, any>,
      nowMillis,
    );
    // Window / city / upper-bound failures all converge to refund (no orphan).
    try {
      this.assertRoundReservable(round, nowMillis);
    } catch {
      throw new LatePaymentCapacityError('결제 만료 후 회차 한도 마감');
    }
    try {
      this.assertDeliveryCity(input.deliveryAddress.address, round['deliveryRegion']?.['city']);
    } catch {
      throw new LatePaymentCapacityError('결제 만료 후 회차 한도 마감');
    }
    const itemSnaps = await Promise.all(
      normalizedItems.map((item) =>
        tx.get(this.firestore.doc(`saleRoundItems/${item.roundItemId}`)),
      ),
    );
    const itemRecords = itemSnaps.map((snap, index) => {
      if (!snap.exists) throw new LatePaymentCapacityError('결제 만료 후 회차 한도 마감');
      const data = snap.data() as Record<string, any> | undefined;
      if (!data) throw new LatePaymentCapacityError('결제 만료 후 회차 한도 마감');
      if (data['roundId'] !== input.roundId || data['storeId'] !== input.storeId) {
        throw new LatePaymentCapacityError('결제 만료 후 회차 한도 마감');
      }
      if (data['status'] !== 'ACTIVE') {
        throw new LatePaymentCapacityError('결제 만료 후 회차 한도 마감');
      }
      return { input: normalizedItems[index], data };
    });
    const totalQuantity = normalizedItems.reduce((sum, item) => sum + item.quantity, 0);
    try {
      this.assertRoundCapacity(round, totalQuantity);
    } catch {
      throw new LatePaymentCapacityError('결제 만료 후 회차 한도 마감');
    }
    try {
      itemRecords.forEach((item) => {
        this.assertItemCapacity(item.data, item.input.quantity);
      });
    } catch {
      throw new LatePaymentCapacityError('결제 만료 후 회차 한도 마감');
    }
    const paidReservations = (
      (await tx.get(this.customerRoundReservationsQuery(input))).docs as CustomerReservationDocs
    ).filter((doc) => doc.data()?.['status'] === 'CONSUMED');
    try {
      this.assertPerCustomerItemLimits(
        itemRecords,
        paidReservations,
        { storeId: input.storeId, idempotencyKey },
        reservationId,
        nowMillis,
      );
    } catch {
      throw new LatePaymentCapacityError('결제 만료 후 1인 상한 초과');
    }
    if (this.wasReordered(paidReservations, input)) {
      throw new LatePaymentCapacityError('결제 만료 후 같은 상품을 다시 주문함');
    }
    itemRecords.forEach((item) => {
      this.assertFiniteCounter(item.data['reservedQuantity'], 'item');
      this.assertFiniteCounter(item.data['orderedQuantity'], 'item');
    });
    let optionStockLines: OptionStockLine[];
    try {
      optionStockLines = this.normalizeOptionStockLines(input.optionStock ?? []);
    } catch {
      throw new LatePaymentCapacityError('결제 만료 후 회차 한도 마감');
    }
    const optionStockRecords = await this.readOptionStocks(
      tx,
      input.storeId,
      optionStockLines,
      () => {
        throw new LatePaymentCapacityError('결제 만료 후 회차 한도 마감');
      },
    );
    try {
      optionStockRecords.forEach((record) => this.assertOptionStockAvailable(record));
    } catch {
      throw new LatePaymentCapacityError('결제 만료 후 회차 한도 마감');
    }
    const nextOptionStockCounters = this.nextOptionStockCounters(optionStockRecords, 'orderFresh');

    // Write phase: create CONSUMED directly (no intermediate HELD) + ordered only.
    const nowIso = this.toDate(now).toISOString();
    const reservation: ReservationRecord = {
      id: reservationId,
      roundId: input.roundId,
      storeId: input.storeId,
      userId: input.userId,
      orderId: input.orderId,
      paymentId: input.paymentId,
      status: 'CONSUMED',
      addressKey: this.addressKey(input.deliveryAddress),
      deliveryAddressCount: 1,
      itemQuantityTotal: totalQuantity,
      items: itemRecords.map((item) => ({
        roundItemId: item.input.roundItemId,
        productId: item.data['productId'],
        productName: item.data['productNameSnapshot'],
        productImageUrl: item.data['productImageUrlSnapshot'] ?? null,
        quantity: item.input.quantity,
        unitPrice: item.data['roundPrice'],
      })),
      ...(optionStockLines.length > 0 ? { optionStock: optionStockLines } : {}),
      idempotencyKey,
      expiresAt: new Date(nowMillis + 15 * 60_000).toISOString(),
      consumedAt: nowIso,
      releasedAt: null,
      createdAt: nowIso,
      updatedAt: nowIso,
    };
    const nextCounters = this.nextCountersOrThrow(round['counters'], {
      orderedDeliveryAddresses: 1,
      orderedItemQuantity: totalQuantity,
    });
    tx.set(reservationRef, reservation);
    tx.update(roundRef, { ...statusTransition, counters: nextCounters, updatedAt: nowIso });
    itemRecords.forEach((item) => {
      tx.update(this.firestore.doc(`saleRoundItems/${item.input.roundItemId}`), {
        orderedQuantity:
          this.assertFiniteCounter(item.data['orderedQuantity'], 'item') + item.input.quantity,
        updatedAt: nowIso,
      });
    });
    this.writeOptionStocks(tx, optionStockRecords, nextOptionStockCounters, nowIso);
    return reservation;
  }

  /** 닫힌 주문보다 뒤에 만든 예약 가운데 같은 회차 상품이 하나라도 있는지. 옵션과 배송지는 보지 않는다. */
  private wasReordered(
    paidReservations: CustomerReservationDocs,
    input: { storeId: string; items: RoundItemInput[]; orderCreatedAt?: unknown },
  ): boolean {
    const orderCreatedAt = timestampMillis(input.orderCreatedAt);
    if (!Number.isFinite(orderCreatedAt)) return false;
    const roundItemIds = new Set(input.items.map((item) => item.roundItemId));
    return paidReservations.some((doc) => {
      const reservation = doc.data() as ReservationRecord;
      return (
        reservation.storeId === input.storeId &&
        timestampMillis(reservation.createdAt) > orderCreatedAt &&
        reservation.items.some((item) => roundItemIds.has(item.roundItemId))
      );
    });
  }

  private async moveReservation(
    reservationId: string,
    nextStatus: Exclude<ReservationStatus, 'HELD'>,
    patch: { orderId?: string | null; paymentId?: string | null },
  ): Promise<ReservationRecord> {
    let result: ReservationRecord | null = null;

    await this.firestore.runTransaction(async (tx: any) => {
      result = await this.moveReservationInTransaction(tx, reservationId, nextStatus, patch);
    });

    return result!;
  }

  private async moveReservationInTransaction(
    tx: any,
    reservationId: string,
    nextStatus: Exclude<ReservationStatus, 'HELD'>,
    patch: { orderId?: string | null; paymentId?: string | null },
    options: { allowLapsedHold?: boolean; reads?: DocumentReads } = {},
  ): Promise<ReservationRecord> {
    const reads = options.reads ?? DocumentReads.inTransaction(tx);
    const reservationRef = this.firestore.doc(`checkoutReservations/${reservationId}`);
    const reservationSnap = await reads.get(reservationRef);
    if (!reservationSnap.exists) throw new NotFoundException('결제 예약을 찾을 수 없습니다.');

    const reservation = reservationSnap.data() as ReservationRecord;
    if (reservation.status === nextStatus) {
      if (
        nextStatus === 'CONSUMED' &&
        (reservation.orderId !== patch.orderId ||
          (patch.paymentId != null && reservation.paymentId !== patch.paymentId))
      ) {
        throw new ConflictException('이미 닫힌 결제 예약입니다.');
      }
      return reservation;
    }
    // RELEASED <-> EXPIRED cross-path retry converges without moving counters.
    // Both are terminal release states; the first terminal status is preserved
    // for forensic meaning (no status flip, no counter move, no throw).
    // CONSUMED is never treated as equivalent to a release terminal.
    const isReleaseTerminal = (status: ReservationStatus) =>
      status === 'RELEASED' || status === 'EXPIRED';
    if (isReleaseTerminal(reservation.status) && isReleaseTerminal(nextStatus)) {
      return reservation;
    }
    if (nextStatus === 'CONSUMED') {
      if (reservation.status !== 'HELD') {
        throw new ConflictException('이미 닫힌 결제 예약입니다.');
      }
      const clock = this.firestore.Timestamp.now();
      const clockMillis = timestampMillis(clock);
      if (!Number.isFinite(clockMillis)) {
        throw new ConflictException('예약 만료 시각을 확인할 수 없습니다.');
      }
      if (new Date(reservation.expiresAt).getTime() <= clockMillis && !options.allowLapsedHold) {
        throw new ConflictException('만료된 결제 예약입니다.');
      }
    }
    const releasingConsumed = reservation.status === 'CONSUMED' && nextStatus === 'RELEASED';
    const consumingHeld = reservation.status === 'HELD' && nextStatus === 'CONSUMED';
    const releasingHeld =
      reservation.status === 'HELD' && ['RELEASED', 'EXPIRED'].includes(nextStatus);
    if (!releasingConsumed && !consumingHeld && !releasingHeld) {
      throw new ConflictException('이미 닫힌 결제 예약입니다.');
    }

    // All reads before any writes (Firestore read-before-write rule).
    // 여러 주문이 함께 고치는 문서는 한 번에 읽어 짧게 잡는다.
    const roundRef = this.firestore.doc(`saleRounds/${reservation.roundId}`);
    const optionStockLines = this.normalizeOptionStockLines(reservation.optionStock ?? []);
    await reads.load([
      roundRef,
      ...reservation.items.map((item) => this.firestore.doc(`saleRoundItems/${item.roundItemId}`)),
      ...optionStockLines.map((line) => this.firestore.doc(optionStockPath(line.stockId))),
    ]);
    const roundSnap = await reads.get(roundRef);
    if (!roundSnap.exists || roundSnap.data()?.['storeId'] !== reservation.storeId) {
      throw new NotFoundException('회차를 찾을 수 없습니다.');
    }

    const round = roundSnap.data() as Record<string, any>;
    const itemSnaps = await Promise.all(
      reservation.items.map((item) =>
        reads.get(this.firestore.doc(`saleRoundItems/${item.roundItemId}`)),
      ),
    );
    // Explicit missing/corrupt projection guard: never let undefined data()
    // become a TypeError-driven abort, and never partially apply.
    const itemRecords = itemSnaps.map((snap, index) => {
      if (!snap.exists) throw new NotFoundException('회차 상품을 찾을 수 없습니다.');
      const data = snap.data() as Record<string, any> | undefined;
      if (!data) throw new NotFoundException('회차 상품을 찾을 수 없습니다.');
      const expected = reservation.items[index];
      if (data['roundId'] !== reservation.roundId || data['storeId'] !== reservation.storeId) {
        throw new NotFoundException('회차 상품을 찾을 수 없습니다.');
      }
      if (
        typeof expected.quantity !== 'number' ||
        !Number.isInteger(expected.quantity) ||
        expected.quantity < 1
      ) {
        throw new ConflictException('회차 상품 수량 상태가 올바르지 않아 처리할 수 없습니다.');
      }
      return { expected, data };
    });
    const optionStockRecords = await this.readOptionStocks(
      reads,
      reservation.storeId,
      optionStockLines,
      () => {
        throw new NotFoundException(OPTION_STOCK_NOT_FOUND_MESSAGE);
      },
    );
    const now = this.toDate(this.firestore.Timestamp.now()).toISOString();
    const consumed = nextStatus === 'CONSUMED';
    const wasConsumed = reservation.status === 'CONSUMED';
    const nextOptionStockCounters = this.nextOptionStockCounters(
      optionStockRecords,
      consumed ? 'consume' : wasConsumed ? 'releaseConsumed' : 'releaseHeld',
    );
    const update: Partial<ReservationRecord> = {
      status: nextStatus,
      orderId: patch.orderId ?? reservation.orderId,
      paymentId: patch.paymentId ?? reservation.paymentId,
      consumedAt: consumed ? now : reservation.consumedAt,
      releasedAt: consumed ? reservation.releasedAt : now,
      updatedAt: now,
    };

    // Fail-closed lower-bound validation before any write.
    const roundDelta = {
      reservedDeliveryAddresses: wasConsumed ? 0 : -1,
      reservedItemQuantity: wasConsumed ? 0 : -reservation.itemQuantityTotal,
      orderedDeliveryAddresses: consumed ? 1 : wasConsumed ? -1 : 0,
      orderedItemQuantity: consumed
        ? reservation.itemQuantityTotal
        : wasConsumed
          ? -reservation.itemQuantityTotal
          : 0,
    };
    const nextRoundCounters = this.nextCountersOrThrow(round['counters'], roundDelta);
    const nextItemCounters = itemRecords.map(({ expected, data }) => {
      const reserved = this.assertFiniteCounter(data['reservedQuantity'], 'item');
      const ordered = this.assertFiniteCounter(data['orderedQuantity'], 'item');
      const nextReserved = wasConsumed ? reserved : reserved - expected.quantity;
      const nextOrdered = consumed
        ? ordered + expected.quantity
        : wasConsumed
          ? ordered - expected.quantity
          : ordered;
      if (nextReserved < 0 || nextOrdered < 0) {
        throw new ConflictException('회차 상품 수량 상태가 올바르지 않아 처리할 수 없습니다.');
      }
      return { nextReserved, nextOrdered };
    });

    tx.update(reservationRef, update);
    tx.update(roundRef, {
      counters: nextRoundCounters,
      updatedAt: now,
    });

    itemRecords.forEach(({ expected }, index) => {
      tx.update(this.firestore.doc(`saleRoundItems/${expected.roundItemId}`), {
        reservedQuantity: nextItemCounters[index].nextReserved,
        orderedQuantity: nextItemCounters[index].nextOrdered,
        updatedAt: now,
      });
    });
    this.writeOptionStocks(tx, optionStockRecords, nextOptionStockCounters, now);

    return { ...reservation, ...update };
  }

  // 공개 조회와 같은 자동 상태 계산으로 판정한다. 저장값이 아직 SCHEDULED여도
  // 주문 시작 시각이 지났으면 OPEN으로 보고, 예약이 성립하면 그 전이를 같은
  // 트랜잭션에서 함께 저장한다(refreshStatus와 같은 규칙).
  private effectiveRound(stored: Record<string, any>, nowMillis: number) {
    const next = resolveAutomaticState(stored as SaleRoundRecord, nowMillis);
    const changed = next.status !== stored['status'] || next.closeReason !== stored['closeReason'];
    return {
      round: changed ? { ...stored, ...next } : stored,
      statusTransition: changed ? next : {},
    };
  }

  private assertRoundReservable(round: Record<string, any>, nowMillis: number) {
    assertOrderWindowOpen(round as SaleRoundRecord, nowMillis);
  }

  private assertRoundCapacity(round: Record<string, any>, itemQuantityTotal: number) {
    const counters = this.counters(round['counters']);
    const limits = round['limits'] ?? {};
    const addressTotal = counters.reservedDeliveryAddresses + counters.orderedDeliveryAddresses + 1;
    const itemTotal =
      counters.reservedItemQuantity + counters.orderedItemQuantity + itemQuantityTotal;
    if (addressTotal > (limits['maxDeliveryAddresses'] ?? 0)) {
      throw new ConflictException('이번 회차 배송지 한도가 마감되었습니다.');
    }
    if (itemTotal > (limits['maxItemQuantity'] ?? 0)) {
      throw new ConflictException('이번 회차 상품 수량 한도가 마감되었습니다.');
    }
  }

  private assertDeliveryCity(address: string, city?: string) {
    assertRoundDeliveryCity(address, city);
  }

  private assertItemCapacity(item: Record<string, any>, quantity: number) {
    const nextQuantity =
      (item['reservedQuantity'] ?? 0) + (item['orderedQuantity'] ?? 0) + quantity;
    if (nextQuantity > (item['saleLimitQuantity'] ?? 0)) {
      throw new ConflictException('회차 상품 수량이 마감되었습니다.');
    }
  }

  private normalizeItems(items: RoundItemInput[]) {
    if (!items.length) throw new BadRequestException('회차 상품이 필요합니다.');
    const seen = new Set<string>();
    return items.map((item) => {
      if (!item.roundItemId || !Number.isInteger(item.quantity) || item.quantity < 1) {
        throw new BadRequestException('회차 상품 수량이 올바르지 않습니다.');
      }
      if (seen.has(item.roundItemId)) {
        throw new BadRequestException('같은 회차 상품을 중복으로 주문할 수 없습니다.');
      }
      seen.add(item.roundItemId);
      return { roundItemId: item.roundItemId, quantity: item.quantity };
    });
  }

  private counters(raw: Partial<CapacityCounters> | null | undefined): CapacityCounters {
    return {
      reservedDeliveryAddresses: raw?.reservedDeliveryAddresses ?? 0,
      reservedItemQuantity: raw?.reservedItemQuantity ?? 0,
      orderedDeliveryAddresses: raw?.orderedDeliveryAddresses ?? 0,
      orderedItemQuantity: raw?.orderedItemQuantity ?? 0,
      heldOrderCount: raw?.heldOrderCount ?? 0,
    };
  }

  private countersStrict(
    raw: Partial<CapacityCounters> | null | undefined,
    _scope: 'round',
  ): CapacityCounters {
    const current = this.counters(raw);
    (Object.keys(current) as Array<keyof CapacityCounters>).forEach((key) => {
      const value = current[key];
      if (typeof value !== 'number' || !Number.isFinite(value)) {
        throw new ConflictException('회차 예약 상태가 올바르지 않아 처리할 수 없습니다.');
      }
    });
    return current;
  }

  private assertFiniteCounter(value: unknown, _scope: 'item'): number {
    const numeric = (value ?? 0) as unknown;
    if (typeof numeric !== 'number' || !Number.isFinite(numeric)) {
      throw new ConflictException('회차 상품 수량 상태가 올바르지 않아 처리할 수 없습니다.');
    }
    return numeric;
  }

  // Fail-closed lower bound: any decrement that would take a counter below
  // zero aborts the transaction with an explicit domain error. No Math.max
  // clamp is used anywhere in this service.
  private nextCountersOrThrow(
    raw: Partial<CapacityCounters> | null | undefined,
    delta: Partial<CapacityCounters>,
  ): CapacityCounters {
    const current = this.countersStrict(raw, 'round');
    const next: CapacityCounters = {
      reservedDeliveryAddresses:
        current.reservedDeliveryAddresses + (delta.reservedDeliveryAddresses ?? 0),
      reservedItemQuantity: current.reservedItemQuantity + (delta.reservedItemQuantity ?? 0),
      orderedDeliveryAddresses:
        current.orderedDeliveryAddresses + (delta.orderedDeliveryAddresses ?? 0),
      orderedItemQuantity: current.orderedItemQuantity + (delta.orderedItemQuantity ?? 0),
      heldOrderCount: current.heldOrderCount + (delta.heldOrderCount ?? 0),
    };
    const underflow = (Object.keys(next) as Array<keyof CapacityCounters>).some(
      (key) => !Number.isFinite(next[key]) || next[key] < 0,
    );
    if (underflow) {
      if ((delta.heldOrderCount ?? 0) < 0) {
        throw new ConflictException('회차 보류 주문 수가 이미 정리되었습니다.');
      }
      throw new ConflictException('회차 예약 상태가 올바르지 않아 처리할 수 없습니다.');
    }
    return next;
  }

  /**
   * 옵션 재고 줄을 검사한다. 품목 id가 비었거나 수량이 1 이상 정수가 아니거나 같은 품목이 두 번
   * 나오면 저장 상태를 믿을 수 없으므로 거절한다(입력은 collectOptionStockLines가 모아 보낸다).
   */
  private normalizeOptionStockLines(lines: unknown): OptionStockLine[] {
    if (!Array.isArray(lines)) throw new ConflictException(OPTION_STOCK_STATE_INVALID_MESSAGE);
    const seen = new Set<string>();
    return lines.map((line) => {
      const stockId: unknown = line?.stockId;
      const quantity: unknown = line?.quantity;
      if (
        typeof stockId !== 'string' ||
        stockId === '' ||
        seen.has(stockId) ||
        typeof quantity !== 'number' ||
        !Number.isSafeInteger(quantity) ||
        quantity < 1
      ) {
        throw new ConflictException(OPTION_STOCK_STATE_INVALID_MESSAGE);
      }
      seen.add(stockId);
      return { stockId, quantity };
    });
  }

  /** 옵션 재고 문서를 읽는다(쓰기 전 읽기 단계에서만 부른다). 없거나 다른 매장 것이면 onMissing. */
  private async readOptionStocks(
    reads: DocumentReader,
    storeId: string,
    lines: OptionStockLine[],
    onMissing: () => never,
  ): Promise<OptionStockRecord[]> {
    if (lines.length === 0) return [];
    const snaps = await Promise.all(
      lines.map((line) => reads.get(this.firestore.doc(optionStockPath(line.stockId)))),
    );
    return snaps.map((snap: any, index) => {
      const data = snap.exists ? (snap.data() as Record<string, any> | undefined) : undefined;
      if (!data || data['storeId'] !== storeId) onMissing();
      return { line: lines[index], data };
    });
  }

  private assertOptionStockAvailable(record: OptionStockRecord) {
    const stock = this.assertFiniteOptionStockCounter(record.data['stockQuantity']);
    const reserved = this.assertFiniteOptionStockCounter(record.data['reservedQuantity']);
    const ordered = this.assertFiniteOptionStockCounter(record.data['orderedQuantity']);
    const remaining = stock - reserved - ordered;
    if (record.line.quantity > remaining) {
      throw new ConflictException(
        optionStockShortageMessage(record.data['name'], Math.max(0, remaining)),
      );
    }
  }

  /** 예약 전이에 맞춰 옵션 재고 카운터의 다음 값을 계산한다. 0 아래로 내려가면 쓰기 전에 막는다. */
  private nextOptionStockCounters(records: OptionStockRecord[], move: OptionStockMove) {
    return records.map(({ line, data }) => {
      const reserved = this.assertFiniteOptionStockCounter(data['reservedQuantity']);
      const ordered = this.assertFiniteOptionStockCounter(data['orderedQuantity']);
      const q = line.quantity;
      const next =
        move === 'reserve'
          ? { reservedQuantity: reserved + q, orderedQuantity: ordered }
          : move === 'consume'
            ? { reservedQuantity: reserved - q, orderedQuantity: ordered + q }
            : move === 'releaseHeld'
              ? { reservedQuantity: reserved - q, orderedQuantity: ordered }
              : move === 'releaseConsumed'
                ? { reservedQuantity: reserved, orderedQuantity: ordered - q }
                : { reservedQuantity: reserved, orderedQuantity: ordered + q };
      if (next.reservedQuantity < 0 || next.orderedQuantity < 0) {
        throw new ConflictException(OPTION_STOCK_STATE_INVALID_MESSAGE);
      }
      return next;
    });
  }

  private writeOptionStocks(
    tx: any,
    records: OptionStockRecord[],
    next: Array<{ reservedQuantity: number; orderedQuantity: number }>,
    nowIso: string,
  ) {
    records.forEach(({ line }, index) => {
      tx.update(this.firestore.doc(optionStockPath(line.stockId)), {
        ...next[index],
        updatedAt: nowIso,
      });
    });
  }

  private assertFiniteOptionStockCounter(value: unknown): number {
    const numeric = (value ?? 0) as unknown;
    if (typeof numeric !== 'number' || !Number.isFinite(numeric)) {
      throw new ConflictException(OPTION_STOCK_STATE_INVALID_MESSAGE);
    }
    return numeric;
  }

  private reservationId(storeId: string, roundId: string, idempotencyKey: string) {
    return createHash('sha256')
      .update(`${storeId}:${roundId}:${idempotencyKey}`)
      .digest('hex')
      .slice(0, 32);
  }

  private addressKey(address: DeliveryAddressInput) {
    return [address.zipCode, address.address, address.addressDetail ?? '']
      .map((value) =>
        String(value ?? '')
          .trim()
          .replace(/\s+/g, ' '),
      )
      .join('|');
  }

  private toDate(value: any): Date {
    if (value instanceof Date) return value;
    if (typeof value?.toDate === 'function') return value.toDate();
    return new Date(value);
  }
}
