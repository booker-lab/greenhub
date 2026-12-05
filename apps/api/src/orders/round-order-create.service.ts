import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
  Optional,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { parseFeatureFlags } from '@greenhub/shared';
import { createHash } from 'crypto';
import { toFirestoreData } from '../common/firestore/firestore-data';
import { FirestoreService } from '../firestore/firestore.service';
import {
  INVISIBLE_FORMAT_CHARACTERS,
  toSingleLineText,
} from '../notifications/notification-templates';
import { RetentionService } from '../retention/retention.service';
import type { CreateOrderDto } from './dto/create-order.dto';
import { OrderCapacityService } from './order-capacity.service';
import { normalizeKoreanMobilePhone } from './_lib/korean-mobile-phone';
import {
  collectOptionStockLines,
  normalizeGift,
  resolvePackageLabel,
  resolveSelectedOptions,
} from './_lib/round-order-extras';
import { assertStoreAcceptsOrders } from '../stores/store-availability';

/**
 * 같은 결제 시도 ID를 다시 쓸 수 없을 때(이전 시도가 취소됐거나 그 결제 예약이 끝났을 때) 409 응답에 싣는 코드.
 * 소비자 앱은 이 코드를 받을 때만 새 결제 시도 ID로 한 번 다시 주문한다(UX 감사 C-02,
 * docs/ux-audit/consumer/plan.md 10절 "API 변경안"). 이 코드를 보낸 요청은 주문·예약을 만들지 않는다.
 */
export const CHECKOUT_ATTEMPT_CLOSED = 'CHECKOUT_ATTEMPT_CLOSED';
export const CHECKOUT_ATTEMPT_CLOSED_MESSAGE =
  '이전 결제 시도가 끝나 같은 시도로 다시 결제할 수 없어요. 새 결제 시도로 다시 주문해 주세요.';

/**
 * 같은 결제 시도 ID로 들어온 재요청에 기존 주문을 그대로 돌려줘도 되는지.
 * - 취소된 주문: 안 된다. 같은 결제 ID로 결제가 승인되면 기록 뒤 자동 환불돼 주문 없이 돈만 오간다.
 * - 결제 대기 주문: 그 결제 예약이 HELD이고 만료 전일 때만 된다. 만료·해제된 예약으로 결제하면 늦은 결제
 *   재확보에 실패할 때 자동 환불된다.
 * - 결제가 끝난 주문: 안 된다. 기존 응답을 돌려주면 이미 결제된 결제 ID로 결제창이 다시 열려 실패만 반복된다.
 *   소비자 앱은 결제창이 실패·취소를 알린 시도만 다시 쓰므로, 여기서 새 시도로 넘어가는 것은 고객이
 *   다시 결제하기로 한 경우다.
 */
export function isReusableCheckoutAttempt(
  order: Record<string, unknown>,
  reservation: Record<string, unknown> | null,
  nowMillis: number,
): boolean {
  if (order['status'] !== 'PENDING') return false;
  if (!reservation || reservation['status'] !== 'HELD') return false;
  const expiresAt = Date.parse(String(reservation['expiresAt'] ?? ''));
  return Number.isFinite(expiresAt) && expiresAt > nowMillis;
}

@Injectable()
export class RoundOrderCreateService {
  constructor(
    private readonly firestore: FirestoreService,
    private readonly capacity: OrderCapacityService,
    private readonly retention: RetentionService,
    // 설정이 없으면(테스트 생성 등) 비교 기능은 모두 꺼진 것으로 본다.
    @Optional() private readonly config?: ConfigService,
  ) {}

  async create(storeId: string, userId: string, dto: CreateOrderDto) {
    this.assertRequest(dto);
    const deliveryPhone = normalizeKoreanMobilePhone(dto.deliveryPhone);
    if (!deliveryPhone) {
      throw new BadRequestException(
        '받는 분 휴대폰 번호를 확인해 주세요. 휴대폰 번호만 받을 수 있어요(예: 010-1234-5678).',
      );
    }
    const requestId = dto.clientOrderRequestId!;
    const orderId = this.stableId(storeId, userId, requestId);
    const payloadHash = this.payloadHash(storeId, userId, dto);
    // 선물(받는 분 이름·휴대폰 등 개인정보)은 GREENHUB_FEATURES에 gift가 켜졌을 때만 저장한다.
    // 꺼져 있으면 옛 앱 호환을 위해 거부하지 않고 조용히 버린다.
    const gift = this.isGiftEnabled() ? normalizeGift(dto.gift) : null;
    // 포장 라벨 문구: 선물이면 보내는 분 이름, 아니면 고객이 넣은 문구(없으면 라벨 없음).
    const packageLabel = resolvePackageLabel(dto.packageLabel, gift);
    const orderRef = this.firestore.doc(`orders/${orderId}`);
    let result: Record<string, unknown> | null = null;

    await this.firestore.runTransaction(async (tx: any) => {
      // 읽기를 한 번에 보내 트랜잭션 시간을 줄인다(오픈 직후 같은 문서를 여러 결제가 다툰다).
      const counter = this.orderCounterRef();
      const [existingSnap, storeSnap, userSnap, counterSnap] = await Promise.all([
        tx.get(orderRef),
        tx.get(this.firestore.doc(`stores/${storeId}`)),
        tx.get(this.firestore.doc(`users/${userId}`)),
        tx.get(counter.ref),
      ]);
      if (existingSnap.exists) {
        const existing = existingSnap.data() as Record<string, any>;
        if (existing['clientOrderPayloadHash'] !== payloadHash) {
          throw new ConflictException('같은 결제 시도 ID에 다른 주문 내용이 요청되었습니다.');
        }
        // 결제창을 닫은 뒤 같은 ID로 다시 결제하면 이전 예약을 그대로 쓴다(새 예약이 쌓이지 않는다).
        // 다시 쓸 수 없는 시도면 명시적인 코드로 거절해 소비자 앱이 새 ID로 다시 주문하게 한다(C-02).
        const reservationId =
          typeof existing['reservationId'] === 'string' ? existing['reservationId'] : null;
        const reservationSnap =
          existing['status'] === 'PENDING' && reservationId
            ? await tx.get(this.firestore.doc(`checkoutReservations/${reservationId}`))
            : null;
        const reservation = reservationSnap?.exists
          ? (reservationSnap.data() as Record<string, unknown>)
          : null;
        // 예약 만료 시각과 같은 시계(Firestore Timestamp)로 비교한다(reserveCheckoutInTransaction의 expiresAt).
        const nowMillis = this.toDate(this.firestore.Timestamp.now()).getTime();
        if (!isReusableCheckoutAttempt(existing, reservation, nowMillis)) {
          throw new ConflictException({
            statusCode: 409,
            message: CHECKOUT_ATTEMPT_CLOSED_MESSAGE,
            error: 'Conflict',
            code: CHECKOUT_ATTEMPT_CLOSED,
          });
        }
        result = this.response(existing);
        return;
      }

      if (!storeSnap.exists || storeSnap.data()?.['salesMode'] !== 'round_direct') {
        throw new NotFoundException('회차 주문 스토어를 찾을 수 없습니다.');
      }
      // 트랜잭션 안에서 다시 확인해, 주문 도중 가게가 치워져도 새 주문이 들어가지 않게 한다.
      assertStoreAcceptsOrders(storeSnap.data());

      const orderCounter = {
        ...counter,
        seq: (counterSnap.exists ? counterSnap.data()?.['seq'] : 0) + 1,
      };
      // 옵션 확인은 읽기 단계에서 끝낸다(예약이 쓰기를 시작하면 더 읽을 수 없다).
      const optionPricing = await this.readOptionPricing(tx, storeId, dto);
      const reservation = await this.capacity.reserveCheckoutInTransaction(tx, {
        storeId,
        roundId: dto.roundId!,
        userId,
        idempotencyKey: `checkout:${requestId}`,
        deliveryAddress: dto.deliveryAddress,
        items: dto.roundItems!,
        // 재고 품목에 연결된 옵션은 회차 한도와 같은 예약으로 잡는다.
        optionStock: collectOptionStockLines(
          dto.roundItems!.map((item) => ({
            quantity: item.quantity,
            selectedOptions: optionPricing.byRoundItemId.get(item.roundItemId)?.selected,
          })),
        ),
      });
      const roundItems = reservation.items.map((item) => {
        const option = optionPricing.byRoundItemId.get(item.roundItemId);
        const unitPrice = item.unitPrice + (option?.priceDelta ?? 0);
        return {
          roundItemId: item.roundItemId,
          productId: item.productId,
          productName: item.productName,
          productImageUrl: item.productImageUrl,
          unitPrice,
          quantity: item.quantity,
          subtotalAmount: unitPrice * item.quantity,
          ...(option && option.selected.length > 0 ? { selectedOptions: option.selected } : {}),
        };
      });

      const now = this.firestore.Timestamp.now();
      const orderNumber = `${orderCounter.yyyymmdd}-${String(orderCounter.seq).padStart(6, '0')}`;
      const user = userSnap.data() as Record<string, any> | undefined;
      const store = storeSnap.data() as Record<string, any>;
      const buyerName = resolveOrderBuyerName(user, userId);
      const totalAmount = roundItems.reduce((sum, item) => sum + item.subtotalAmount, 0);
      const order = {
        id: orderId,
        orderNumber,
        clientOrderRequestId: requestId,
        clientOrderPayloadHash: payloadHash,
        storeId,
        userId,
        productId: roundItems[0].productId,
        productName: roundItems[0].productName,
        buyerName,
        buyerPhone: user?.['phone'] ?? null,
        sellerPhone: store['phone'] ?? null,
        address: [dto.deliveryAddress.address, dto.deliveryAddress.addressDetail]
          .filter(Boolean)
          .join(' '),
        quantity: reservation.itemQuantityTotal,
        saleType: 'normal',
        status: 'PENDING',
        deliveryMethod: 'direct',
        deliveryFee: 0,
        deliveryAddress: dto.deliveryAddress,
        deliveryPhone,
        requestNote: normalizeRequestNote(dto.requestNote),
        requestedDeliveryDate: dto.requestedDeliveryDate ?? null,
        schemaVersion: 2,
        roundId: dto.roundId,
        reservationId: reservation.id,
        orderItems: roundItems,
        // 보내지 않은 선택 칸(undefined)은 빼고 저장해요.
        acquisition: dto.acquisition ? toFirestoreData(dto.acquisition) : null,
        totalAmount,
        ...(gift ? { gift } : {}),
        ...(packageLabel ? { packageLabel } : {}),
        createdAt: now,
        updatedAt: now,
      };
      tx.set(orderCounter.ref, { seq: orderCounter.seq, updatedAt: now }, { merge: true });
      tx.set(orderRef, order);
      await this.retention.saveRecord({
        id: `${orderId}:contract`,
        purpose: 'LEGAL_ORDER',
        basisAt: this.toDate(now),
        metadata: {
          orderId,
          storeId,
          userId,
          recordTypes: ['CONTRACT', 'SUPPLY'],
          amount: totalAmount,
          orderStatus: 'PENDING',
        },
        transaction: tx,
      });
      result = this.response(order);
    });

    return result!;
  }

  private isGiftEnabled(): boolean {
    return parseFeatureFlags(this.config?.get<string>('GREENHUB_FEATURES')).has('gift');
  }

  private assertRequest(dto: CreateOrderDto) {
    if (!dto.clientOrderRequestId) {
      throw new BadRequestException('회차 주문 결제 시도 ID가 필요합니다.');
    }
    if (dto.deliveryMethod !== 'direct') {
      throw new BadRequestException('회차 주문은 직접배송만 가능합니다.');
    }
    if (!dto.roundId || !dto.roundItems?.length) {
      throw new BadRequestException('회차 주문 상품이 필요합니다.');
    }
    if (dto.marketingConsent) {
      throw new BadRequestException('파일럿에서는 마케팅 동의를 수집하지 않습니다.');
    }
    const itemIds = dto.roundItems.map((item) => item.roundItemId);
    if (new Set(itemIds).size !== itemIds.length) {
      throw new BadRequestException('같은 회차 상품을 중복으로 주문할 수 없습니다.');
    }
  }

  /**
   * 회차 상품마다 상품 문서를 읽어 옵션 금액과 스냅샷을 만든다. 옵션이 있는 상품은 고르지 않았어도
   * 읽어서 묶음마다 하나씩 고르지 않은 주문을 거부한다(화분 옵션 필수, 2026-10-24 결정).
   * 회차 상품·상품 문서는 예약 단계에서 다시 읽지만, 같은 트랜잭션 안이라 값이 같다.
   */
  private async readOptionPricing(tx: any, storeId: string, dto: CreateOrderDto) {
    const byRoundItemId = new Map<string, ReturnType<typeof resolveSelectedOptions>>();
    const itemSnaps = await Promise.all(
      dto.roundItems!.map((item) => tx.get(this.firestore.doc(`saleRoundItems/${item.roundItemId}`))),
    );
    const roundItems = itemSnaps.map((snap: any) => {
      const data = snap.exists ? (snap.data() as Record<string, any>) : null;
      if (!data || data['storeId'] !== storeId || data['roundId'] !== dto.roundId) {
        throw new NotFoundException('회차 상품을 찾을 수 없습니다.');
      }
      return data;
    });
    const productSnaps = await Promise.all(
      roundItems.map((item) => tx.get(this.firestore.doc(`products/${item['productId']}`))),
    );
    dto.roundItems!.forEach((input, index) => {
      const productSnap = productSnaps[index] as { exists: boolean; data: () => any };
      const option = resolveSelectedOptions(
        productSnap.exists ? productSnap.data()?.['options'] : undefined,
        input.optionChoiceIds,
      );
      byRoundItemId.set(input.roundItemId, option);
    });
    return { byRoundItemId };
  }

  private response(order: Record<string, any>) {
    const items = order['orderItems'] as Array<Record<string, any>>;
    return {
      orderId: order['id'],
      orderNumber: order['orderNumber'],
      reservationId: order['reservationId'],
      portonePaymentParams: {
        name: items.length === 1 ? items[0]['productName'] : `${items[0]['productName']} 외`,
        amount: order['totalAmount'],
        buyerName: order['buyerName'],
      },
    };
  }

  private orderCounterRef() {
    const kstDate = new Date(Date.now() + 9 * 3600 * 1000);
    const yyyymmdd = kstDate.toISOString().slice(0, 10).replace(/-/g, '');
    return { ref: this.firestore.doc(`orderCounters/${yyyymmdd}`), yyyymmdd };
  }

  private stableId(storeId: string, userId: string, requestId: string) {
    return createHash('sha256')
      .update(`${storeId}:${userId}:${requestId}`)
      .digest('hex')
      .slice(0, 32);
  }

  private payloadHash(storeId: string, userId: string, dto: CreateOrderDto) {
    const requestNote = normalizeRequestNote(dto.requestNote);
    return createHash('sha256')
      .update(
        JSON.stringify({
          storeId,
          userId,
          roundId: dto.roundId,
          items: dto.roundItems,
          deliveryAddress: dto.deliveryAddress,
          deliveryPhone: dto.deliveryPhone,
          requestedDeliveryDate: dto.requestedDeliveryDate ?? null,
          acquisition: dto.acquisition ?? null,
          // 요청사항이 없으면 필드 자체를 빼서 기존 결제 시도의 해시를 유지한다.
          ...(requestNote !== null ? { requestNote } : {}),
          // 선물·포장 라벨도 쓸 때만 넣어 기존 해시를 바꾸지 않는다.
          ...(dto.gift ? { gift: dto.gift } : {}),
          ...(dto.packageLabel !== undefined ? { packageLabel: dto.packageLabel } : {}),
        }),
      )
      .digest('hex');
  }

  private toDate(value: { toDate?: () => Date } | Date): Date {
    return value instanceof Date ? value : value.toDate!();
  }
}

// 요청사항은 줄바꿈을 LF로 맞추고 앞뒤 공백을 지운다. 비어 있으면 null로 저장한다.
// 주문에 복사하는 구매자 표시 이름의 최대 글자 수. 프로필 이름 입력 상한과 같다.
export const ORDER_BUYER_NAME_MAX_LENGTH = 20;

/**
 * 사용자 프로필에서 주문의 buyerName을 만든다. 이름은 한 줄로 정리하고 상한으로 자르며,
 * 비어 있거나 '???'이면 이메일 앞부분, 그것도 없으면 userId를 쓴다.
 */
export function resolveOrderBuyerName(
  user: Record<string, unknown> | undefined,
  userId: string,
): string {
  const name = toSingleLineText(user?.['name'], ORDER_BUYER_NAME_MAX_LENGTH);
  if (name && name !== '???') return name;
  const email = typeof user?.['email'] === 'string' ? user['email'] : '';
  return toSingleLineText(email.split('@')[0], ORDER_BUYER_NAME_MAX_LENGTH) || userId;
}

// 요청사항은 여러 줄을 허용하되 줄바꿈 외 제어문자와 보이지 않는 서식 문자는 저장하지 않는다.
/* eslint-disable no-control-regex -- 제어문자를 제거하기 위한 패턴이다. */
// biome-ignore lint/suspicious/noControlCharactersInRegex: 제어문자를 제거하기 위한 패턴이다.
const REQUEST_NOTE_CONTROL_CHARACTERS = /[\u0000-\u0008\u000B-\u001F\u007F-\u009F\u2028\u2029]/g;
/* eslint-enable no-control-regex */

export function normalizeRequestNote(value: string | undefined): string | null {
  if (typeof value !== 'string') return null;
  const normalized = value
    .replace(/\r\n?/g, '\n')
    .replace(/\t/g, ' ')
    .replace(INVISIBLE_FORMAT_CHARACTERS, '')
    .replace(REQUEST_NOTE_CONTROL_CHARACTERS, '')
    .trim();
  return normalized.length > 0 ? normalized : null;
}
