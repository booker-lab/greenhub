import {
  Injectable,
  NotFoundException,
  ConflictException,
  BadRequestException,
} from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { FirestoreService } from '../firestore/firestore.service';
import { NotificationsService } from '../notifications/notifications.service';
import { CreateOrderDto } from './dto/create-order.dto';
import { OrderCapacityService } from './order-capacity.service';
import { calcDeliveryFee, detectMetropolitan, generatePickupCode } from './orders.helpers';
import { RoundOrderCreateService, resolveOrderBuyerName } from './round-order-create.service';
import {
  LegacyDailyCapacityError,
  reserveLegacyDailyCapacity,
} from '../payments/_lib/legacy-daily-capacity';
import {
  assertOrderWindowOpen,
  resolveAutomaticState,
  type SaleRoundRecord,
} from '../sale-rounds/sale-round-state.contract';

import { resolveSelectedOptions } from './_lib/round-order-extras';
import { assertStoreAcceptsOrders } from '../stores/store-availability';
@Injectable()
export class OrdersCreateService {
  constructor(
    private readonly firestore: FirestoreService,
    private readonly notifications: NotificationsService,
    private readonly capacity: OrderCapacityService,
    private readonly roundCreate: RoundOrderCreateService,
  ) {}

  resumeRoundOrderPayment(storeId: string, orderId: string, userId: string) {
    return this.roundCreate.resumePayment(storeId, orderId, userId);
  }

  async createOrder(storeId: string, userId: string, dto: CreateOrderDto) {
    // 공동구매 동의 검증
    if (dto.saleType === 'group' && !dto.groupBuyConsent?.agreed) {
      throw new BadRequestException('공동구매 동의가 필요합니다.');
    }

    // 공동구매 중복 참여 방지
    if (dto.saleType === 'group') {
      const existingSnap = await this.firestore
        .collection('orders')
        .where('userId', '==', userId)
        .where('productId', '==', dto.productId)
        .where('saleType', '==', 'group')
        .get();
      const hasActive = existingSnap.docs.some((d) => d.data()['status'] !== 'CANCELLED');
      if (hasActive) {
        throw new ConflictException('이미 참여 중인 공동구매입니다.');
      }
    }

    // hub 배송 시 hubId 필수
    if (dto.deliveryMethod === 'hub' && !dto.hubId) {
      throw new BadRequestException('거점 배송 시 hubId가 필요합니다.');
    }

    const [product, userSnap, storeSnap, hubSnap] = await Promise.all([
      this.firestore.doc(`products/${dto.productId}`).get(),
      this.firestore.doc(`users/${userId}`).get(),
      this.firestore.doc(`stores/${storeId}`).get(),
      dto.hubId ? this.firestore.doc(`hubs/${dto.hubId}`).get() : Promise.resolve(null),
    ]);
    if (!storeSnap.exists) throw new NotFoundException('스토어를 찾을 수 없습니다.');
    // 치운(archived) 가게는 회차·일반 주문 모두 받지 않는다(회차 분기보다 먼저 막는다).
    assertStoreAcceptsOrders(storeSnap.data());
    if (storeSnap.data()?.['salesMode'] === 'round_direct') {
      return this.roundCreate.create(storeId, userId, dto);
    }
    if (!product.exists || product.data()!['storeId'] !== storeId) {
      throw new NotFoundException('상품을 찾을 수 없습니다.');
    }
    const productData = product.data()!;
    const buyerName = resolveOrderBuyerName(userSnap.data(), userId);
    const buyerPhone: string | null = userSnap.data()?.['phone'] ?? null;
    const sellerPhone: string | null = storeSnap.data()?.['phone'] ?? null;
    const hubData = (hubSnap as any)?.exists ? (hubSnap as any).data() : null;
    // 거점은 주문하는 매장의 거점이어야 한다. 다른 매장 거점의 이름·주소를 주문에 담지 않는다.
    if (dto.hubId && (!hubData || hubData['storeId'] !== storeId)) {
      throw new NotFoundException('거점을 찾을 수 없습니다.');
    }
    const hubName: string | null = hubData?.['name'] ?? null;
    const hubAddress: string | null = hubData
      ? [hubData['address'], hubData['addressDetail']].filter(Boolean).join(' ') || null
      : null;

    // 배송비 계산
    const deliveryConfig = await this.getDeliveryConfig(storeId);
    const deliveryFee = calcDeliveryFee(
      dto.deliveryMethod,
      productData['deliverySize'],
      productData['price'] * dto.quantity,
      deliveryConfig,
    );

    const orderId = randomUUID();
    const now = this.firestore.Timestamp.now();

    // T8: orderNumber 발급 — 카운터 read는 트랜잭션 첫 read로 배치 (write 전 read 규칙 준수)
    const kstDate = new Date(Date.now() + 9 * 3600 * 1000);
    const yyyymmdd = kstDate.toISOString().slice(0, 10).replace(/-/g, '');
    const counterRef = this.firestore.doc(`orderCounters/${yyyymmdd}`);

    let orderNumber = '';

    // 트랜잭션은 재시도될 수 있으므로 부수효과(조기 확정 트리거)는 커밋된 시도의 반환값으로만
    // 결정하고 커밋 뒤에 실행한다.
    const groupTargetReached = await this.firestore.runTransaction(async (t) => {
      let reachedTarget = false;
      // T8: 일자별 카운터 read (모든 write 이전에 수행)
      const counterSnap = await t.get(counterRef);
      const seq = (counterSnap.exists ? (counterSnap.data()!['seq'] as number) : 0) + 1;
      orderNumber = `${yyyymmdd}-${String(seq).padStart(6, '0')}`;

      // Daily Cap 검증 (hub/direct 배송만 슬롯 소모, 공동구매 제외)
      if (dto.deliveryMethod !== 'parcel' && dto.saleType !== 'group') {
        // DTO ValidateIf로 같은 분기에서 필수화됨 — 미도달 시 400으로 사전 차단
        const dateStr = dto.requestedDeliveryDate!;
        const capId = `${storeId}_${dateStr}`;
        const capRef = this.firestore.doc(`dailyCaps/${capId}`);
        const capSnap = await t.get(capRef);

        // 문서 없으면 셀러가 해당 날짜 슬롯을 미설정 — 주문 차단
        if (!capSnap.exists) {
          throw new ConflictException(
            '판매자가 해당 날짜의 배송 운영을 준비 중입니다. 택배 배송을 이용하거나 다른 날짜를 선택해주세요.',
          );
        }
        const cap = capSnap.data()!;
        let nextUsedSlots: number | null;
        try {
          nextUsedSlots = reserveLegacyDailyCapacity(cap, dto.quantity);
        } catch (error) {
          if (error instanceof LegacyDailyCapacityError) {
            throw new ConflictException('당일 배송 슬롯 상태가 올바르지 않아 주문할 수 없습니다.');
          }
          throw error;
        }
        if (nextUsedSlots === null) {
          throw new ConflictException('당일 배송 슬롯이 마감되었습니다.');
        }
        t.update(capRef, { usedSlots: nextUsedSlots });
      }

      // 공동구매: 수량 누적 + 목표 수량·maxPerPerson 검증
      if (dto.saleType === 'group') {
        const gcRef = this.firestore.doc(`groupProductConfig/${dto.productId}`);
        const gcSnap = await t.get(gcRef);
        // 설정 문서 없으면 공동구매 자체를 허용하지 않음 (무제한 참여 방지)
        if (!gcSnap.exists) {
          throw new ConflictException('공동구매 설정을 찾을 수 없습니다.');
        }
        const gc = gcSnap.data()!;

        // 1인 최대 구매 수량 초과 검증
        if (dto.quantity > (gc['maxPerPerson'] as number)) {
          throw new BadRequestException(
            `1인 최대 구매 수량(${gc['maxPerPerson']}개)을 초과할 수 없습니다.`,
          );
        }

        // Transaction 재시도 시에도 최신 값으로 재검증되므로 Race Condition 방지
        if (gc['currentQuantity'] >= gc['targetQuantity']) {
          throw new ConflictException('공동구매 목표 수량이 마감되었습니다.');
        }
        // FieldValue.increment 대신 명시적 값 사용 — Transaction 내 읽기 일관성 보장
        const newQuantity = (gc['currentQuantity'] as number) + dto.quantity;
        t.update(gcRef, { currentQuantity: newQuantity });

        // 선착순 마감: 목표 도달 여부만 기록하고 트리거는 커밋 뒤에 실행한다.
        reachedTarget = newQuantity >= (gc['targetQuantity'] as number);
      }

      const isMetropolitan = detectMetropolitan(dto.deliveryAddress.address);

      // T8: 카운터 증가분 commit (read 이후 write)
      t.set(counterRef, { seq, updatedAt: now }, { merge: true });

      t.set(this.firestore.doc(`orders/${orderId}`), {
        id: orderId,
        orderNumber,
        storeId,
        userId,
        productId: dto.productId,
        productName: productData['name'] as string,
        buyerName,
        address: [dto.deliveryAddress.address, dto.deliveryAddress.addressDetail]
          .filter(Boolean)
          .join(' '),
        buyerPhone,
        sellerPhone,
        hubName,
        hubAddress,
        quantity: dto.quantity,
        saleType: dto.saleType,
        status: 'PENDING',
        deliveryMethod: dto.deliveryMethod,
        deliveryFee,
        deliveryAddress: dto.deliveryAddress,
        isMetropolitan,
        hubId: dto.deliveryMethod === 'hub' ? (dto.hubId ?? null) : null,
        pickupCode: dto.deliveryMethod === 'hub' ? generatePickupCode() : null,
        totalAmount: productData['price'] * dto.quantity + deliveryFee,
        requestedDeliveryDate: dto.requestedDeliveryDate ?? null,
        preparedAt: null,
        cancelReason: null,
        groupBuyConsent: dto.groupBuyConsent
          ? {
              agreed: true,
              agreedAt: this.firestore.Timestamp.fromDate(new Date(dto.groupBuyConsent.agreedAt)),
              userId,
            }
          : null,
        createdAt: now,
        updatedAt: now,
      });
      return reachedTarget;
    });

    if (groupTargetReached) {
      // 응답을 기다리게 하지 않고 비동기로 실행한다. 중복 실행은 처리 lease가 막는다.
      void Promise.resolve()
        .then(() => this.notifications.processGroupBuyEarlyConfirm(dto.productId))
        .catch((err) => console.error('[GroupBuy] 조기 확정 트리거 실패', err));
    }

    return {
      orderId,
      orderNumber,
      portonePaymentParams: {
        name: productData['name'],
        amount: productData['price'] * dto.quantity + deliveryFee,
        buyerName,
      },
    };
  }

  async validateCart(storeId: string, userId: string, dto: CreateOrderDto) {
    const storeSnap = await this.firestore.doc(`stores/${storeId}`).get();
    if (!storeSnap.exists) throw new NotFoundException('스토어를 찾을 수 없습니다.');
    assertStoreAcceptsOrders(storeSnap.data());
    if (storeSnap.data()?.['salesMode'] !== 'round_direct') {
      return { ok: true, salesMode: storeSnap.data()?.['salesMode'] ?? 'legacy' };
    }
    if (dto.deliveryMethod !== 'direct') {
      throw new BadRequestException('회차 주문은 직접배송만 가능합니다.');
    }
    if (!dto.roundId || !dto.roundItems?.length) {
      throw new BadRequestException('회차 주문 상품이 필요합니다.');
    }
    this.assertUniqueRoundItems(dto.roundItems);

    const roundSnap = await this.firestore.doc(`saleRounds/${dto.roundId}`).get();
    if (!roundSnap.exists || roundSnap.data()?.['storeId'] !== storeId) {
      throw new NotFoundException('회차를 찾을 수 없습니다.');
    }
    // 예약·공개 조회와 같은 자동 상태 계산으로 판정한다(저장값 SCHEDULED라도 시작 시각이 지나면 OPEN).
    const storedRound = roundSnap.data() as SaleRoundRecord;
    const nowMillis = Date.now();
    const round = { ...storedRound, ...resolveAutomaticState(storedRound, nowMillis) };
    assertOrderWindowOpen(round, nowMillis);
    const deliveryCity = round['deliveryRegion']?.['city'] as string | undefined;
    this.assertDeliveryCity(dto.deliveryAddress.address, deliveryCity);

    const limitItems: Array<{
      input: { roundItemId: string; quantity: number };
      data: Record<string, any>;
    }> = [];
    const items = await Promise.all(
      dto.roundItems.map(async (input) => {
        if (!Number.isInteger(input.quantity) || input.quantity < 1) {
          throw new BadRequestException('회차 상품 수량이 올바르지 않습니다.');
        }
        const snap = await this.firestore.doc(`saleRoundItems/${input.roundItemId}`).get();
        if (!snap.exists || snap.data()?.['roundId'] !== dto.roundId) {
          throw new NotFoundException('회차 상품을 찾을 수 없습니다.');
        }
        const item = snap.data()!;
        if (item['storeId'] !== storeId || item['status'] !== 'ACTIVE') {
          throw new ConflictException('구매할 수 없는 회차 상품입니다.');
        }
        const nextQuantity =
          (item['reservedQuantity'] ?? 0) + (item['orderedQuantity'] ?? 0) + input.quantity;
        if (nextQuantity > (item['saleLimitQuantity'] ?? 0)) {
          throw new ConflictException('회차 상품 수량이 마감되었습니다.');
        }
        // 옵션 시트: 상품 문서를 읽어 옵션 금액을 더한다. 옵션이 있는 상품은 묶음마다 하나씩 골라야
        // 한다(화분 옵션 필수, 2026-10-24 결정). 결제 예약(RoundOrderCreateService)과 같은 판정이다.
        const productSnap = await this.firestore.doc(`products/${item['productId']}`).get();
        const option = resolveSelectedOptions(
          productSnap.exists ? productSnap.data()?.['options'] : undefined,
          input.optionChoiceIds,
        );
        limitItems.push({ input, data: item });
        const unitPrice = item['roundPrice'] + option.priceDelta;
        return {
          roundItemId: input.roundItemId,
          productId: item['productId'],
          productName: item['productNameSnapshot'],
          unitPrice,
          quantity: input.quantity,
          subtotalAmount: unitPrice * input.quantity,
          ...(option.selected.length > 0 ? { selectedOptions: option.selected } : {}),
        };
      }),
    );

    const quantityTotal = items.reduce((sum, item) => sum + item.quantity, 0);
    const counters = round['counters'] ?? {};
    const limits = round['limits'] ?? {};
    if ((counters['reservedDeliveryAddresses'] ?? 0) + (counters['orderedDeliveryAddresses'] ?? 0) + 1 > (limits['maxDeliveryAddresses'] ?? 0)) {
      throw new ConflictException('이번 회차 배송지 한도가 마감되었습니다.');
    }
    if ((counters['reservedItemQuantity'] ?? 0) + (counters['orderedItemQuantity'] ?? 0) + quantityTotal > (limits['maxItemQuantity'] ?? 0)) {
      throw new ConflictException('이번 회차 상품 수량 한도가 마감되었습니다.');
    }
    // 마감·한도 안내가 먼저 보이도록 주문 만들기와 같이 마지막에 본다.
    await this.capacity.assertCartWithinCustomerLimits(
      { storeId, roundId: dto.roundId, userId },
      limitItems,
      nowMillis,
    );

    return {
      ok: true,
      salesMode: 'round_direct',
      roundId: dto.roundId,
      itemQuantityTotal: quantityTotal,
      totalAmount: items.reduce((sum, item) => sum + item.subtotalAmount, 0),
      items,
      userId,
    };
  }

  private async getDeliveryConfig(storeId: string): Promise<Record<string, number>> {
    const snap = await this.firestore.doc(`deliveryFeeConfig/${storeId}`).get();
    if (snap.exists) return snap.data() as Record<string, number>;
    // 문서 없는 경우 기본값 (신규 스토어 또는 미설정 시)
    return {
      directFee: 3000,
      hubFee: 1000,
      parcelFee: 4000,
      freeThresholdDirect: 50000,
      freeThresholdHub: 30000,
      freeThresholdParcel: 50000,
    };
  }

  private assertUniqueRoundItems(items: Array<{ roundItemId: string }>) {
    const ids = items.map((item) => item.roundItemId);
    if (new Set(ids).size !== ids.length) {
      throw new BadRequestException('같은 회차 상품을 중복으로 주문할 수 없습니다.');
    }
  }

  private assertDeliveryCity(address: string, city?: string) {
    if (!city) throw new BadRequestException('배송 가능 지역이 설정되지 않았습니다.');
    const escapedCity = city.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const administrativeBoundary = new RegExp(`^(?:(?:경기도|경기)\\s+)?${escapedCity}(?:\\s|$)`);
    if (!administrativeBoundary.test(address.trim())) {
      throw new BadRequestException('배송 가능 지역의 주소만 주문할 수 있습니다.');
    }
  }
}
