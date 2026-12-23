import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { FirestoreService } from '../firestore/firestore.service';
import {
  resolveAutomaticState,
  type SaleRoundRecord,
  timestampMillis,
} from '../sale-rounds/sale-round-state.contract';
import { normalizeKoreanMobilePhone } from './_lib/korean-mobile-phone';
import type { UpdateDeliveryInfoDto } from './dto/update-delivery-info.dto';
import { isOrderCancellationInProgress } from './order-cancellation-state';
import { assertRoundDeliveryCity } from './order-capacity.service';
import { normalizeRequestNote } from './round-order-create.service';

/**
 * 주문 뒤 배송지·연락처 변경(소비자 감사 빠진 기능 6순위, 2026-11-07 사용자 승인).
 *
 * 결제를 마친 회차 주문(ACCEPTED)은 판매자가 준비를 시작하기 전, 회차 주문 마감 시각 전까지만 고객이
 * 받는 주소·연락처·요청사항을 고칠 수 있다. 마감 뒤에는 판매자 포장·기사 배정이 주문의 주소를 읽으므로
 * 이 코드로 거절하고 고객센터로 안내한다. 소비자 앱 `apps/consumer/src/lib/order-delivery-info.ts`가
 * 같은 문자열을 쓴다.
 */
export const DELIVERY_INFO_CHANGE_CLOSED_CODE = 'DELIVERY_INFO_CHANGE_CLOSED';
export const DELIVERY_INFO_CHANGE_CLOSED_MESSAGE =
  '주문이 마감돼 배송지를 바꿀 수 없어요. 고객센터로 문의해 주세요.';

// 결제가 끝났고 판매자가 아직 준비(PREPARING)를 시작하지 않은 회차 주문 상태.
export const DELIVERY_INFO_CHANGEABLE_ORDER_STATUSES: readonly string[] = ['ACCEPTED'];

type OrderRecord = Record<string, any>;

/** 주문 쪽 조건: 회차 직배송 주문이고, 결제 완료·준비 전이며, 취소가 진행 중이 아니다. */
export function isDeliveryInfoChangeableOrder(order: OrderRecord): boolean {
  return (
    typeof order['roundId'] === 'string' &&
    order['deliveryMethod'] === 'direct' &&
    DELIVERY_INFO_CHANGEABLE_ORDER_STATUSES.includes(String(order['status'])) &&
    !isOrderCancellationInProgress(order)
  );
}

/**
 * 회차 쪽 조건: 같은 가게 회차이고, 회차 취소가 시작되지 않았으며, 주문 마감 시각 전이다.
 * 공개 조회와 같은 자동 상태 계산으로 판정해, 저장값이 OPEN이어도 마감 시각이 지났으면 닫힌 것으로 본다.
 * 한도가 다 차 닫힌 회차(CLOSED·CAPACITY)는 마감 시각 전이면 허용한다. 판매자가 직접 닫은 회차
 * (MANUAL)는 마감으로 본다.
 */
export function isRoundOpenForDeliveryInfoChange(
  round: OrderRecord | null | undefined,
  storeId: string,
  nowMillis: number,
): boolean {
  if (!round || round['storeId'] !== storeId || round['cancellation'] != null) return false;
  const closeAt = timestampMillis(round['schedule']?.['orderCloseAt']);
  if (!Number.isFinite(nowMillis) || !Number.isFinite(closeAt) || nowMillis >= closeAt) {
    return false;
  }
  const effective = resolveAutomaticState(round as SaleRoundRecord, nowMillis);
  return (
    effective.status === 'OPEN' ||
    (effective.status === 'CLOSED' && effective.closeReason === 'CAPACITY')
  );
}

interface NormalizedDeliveryInfo {
  deliveryAddress: { address: string; addressDetail: string; zipCode: string };
  deliveryPhone: string;
  /** undefined면 기존 요청사항을 그대로 둔다. */
  requestNote: string | null | undefined;
}

@Injectable()
export class RoundOrderDeliveryInfoService {
  constructor(private readonly firestore: FirestoreService) {}

  /**
   * 고객이 자기 회차 주문의 배송지·연락처·요청사항을 바꾼다. 트랜잭션 안에서 주문과 회차를 다시 읽고,
   * 조건이 맞을 때만 주문 스냅샷을 고친다. 같은 값을 다시 보내면 쓰지 않고 같은 응답을 돌려준다.
   * - 다른 가게·없는 주문·회차 주문이 아니면 404, 주문자가 아니면 403
   * - 결제 완료·준비 전이 아니거나 회차가 마감됐으면 409 `DELIVERY_INFO_CHANGE_CLOSED`
   * - 휴대폰 번호가 아니거나 배송 가능 지역 밖이면 400
   * 회차 한도는 주문마다 배송지 1건으로 세고(주소별로 세지 않는다) 결제 예약은 결제 때 이미 소비됐으므로,
   * 주소를 바꿔도 한도·예약은 바뀌지 않는다.
   */
  async changeDeliveryInfo(
    storeId: string,
    orderId: string,
    userId: string,
    dto: UpdateDeliveryInfoDto,
  ) {
    const next = this.normalize(dto);
    const orderRef = this.firestore.doc(`orders/${orderId}`);
    let result: Record<string, unknown> | null = null;

    await this.firestore.runTransaction(async (tx: any) => {
      const orderSnap = await tx.get(orderRef);
      const order = orderSnap.exists ? (orderSnap.data() as OrderRecord) : null;
      if (!order || order['storeId'] !== storeId || typeof order['roundId'] !== 'string') {
        throw new NotFoundException('주문을 찾을 수 없습니다.');
      }
      if (order['userId'] !== userId) {
        throw new ForbiddenException('주문자만 배송지를 바꿀 수 있습니다.');
      }
      if (!isDeliveryInfoChangeableOrder(order)) throw this.closed();
      const roundSnap = await tx.get(this.firestore.doc(`saleRounds/${order['roundId']}`));
      const round = roundSnap.exists ? (roundSnap.data() as OrderRecord) : null;
      const now = this.firestore.Timestamp.now();
      if (!isRoundOpenForDeliveryInfoChange(round, storeId, timestampMillis(now))) {
        throw this.closed();
      }
      assertRoundDeliveryCity(next.deliveryAddress.address, round?.['deliveryRegion']?.['city']);

      const requestNote =
        next.requestNote === undefined ? (order['requestNote'] ?? null) : next.requestNote;
      if (this.isUnchanged(order, next, requestNote)) {
        result = this.response(orderId, order);
        return;
      }
      const update: Record<string, unknown> = {
        deliveryAddress: next.deliveryAddress,
        // 기사·판매자 화면이 읽는 합친 주소도 주문 생성과 같은 방식으로 다시 만든다.
        address: [next.deliveryAddress.address, next.deliveryAddress.addressDetail]
          .filter(Boolean)
          .join(' '),
        deliveryPhone: next.deliveryPhone,
        requestNote,
        // 변경 기록은 마지막 변경 시각만 남긴다. 이전 주소·연락처 사본은 남기지 않는다(개인정보 사본을 늘리지 않는다).
        deliveryInfoChangedAt: now,
        updatedAt: now,
      };
      // 선물 주문은 배송 연락처가 선물 받는 분 휴대폰이다(결제 때 같은 값). 둘이 어긋나지 않게 함께 바꾼다.
      if (order['gift'] && typeof order['gift'] === 'object') {
        update['gift.recipientPhone'] = next.deliveryPhone;
      }
      tx.update(orderRef, update);
      result = this.response(orderId, { ...order, ...update });
    });

    return result!;
  }

  private normalize(dto: UpdateDeliveryInfoDto): NormalizedDeliveryInfo {
    const deliveryPhone = normalizeKoreanMobilePhone(dto.deliveryPhone);
    if (!deliveryPhone) {
      throw new BadRequestException(
        '받는 분 휴대폰 번호를 확인해 주세요. 휴대폰 번호만 받을 수 있어요(예: 010-1234-5678).',
      );
    }
    return {
      deliveryAddress: {
        address: dto.deliveryAddress.address.trim(),
        addressDetail: dto.deliveryAddress.addressDetail.trim(),
        zipCode: dto.deliveryAddress.zipCode.trim(),
      },
      deliveryPhone,
      requestNote:
        dto.requestNote === undefined ? undefined : normalizeRequestNote(dto.requestNote),
    };
  }

  private isUnchanged(
    order: OrderRecord,
    next: NormalizedDeliveryInfo,
    requestNote: string | null,
  ): boolean {
    const current = order['deliveryAddress'] ?? {};
    return (
      current['address'] === next.deliveryAddress.address &&
      current['addressDetail'] === next.deliveryAddress.addressDetail &&
      current['zipCode'] === next.deliveryAddress.zipCode &&
      order['deliveryPhone'] === next.deliveryPhone &&
      (order['requestNote'] ?? null) === requestNote
    );
  }

  /** 앱이 보낸 값이 저장됐는지 확인할 최소 응답. 앱은 이어서 주문을 다시 읽는다. */
  private response(orderId: string, order: OrderRecord) {
    const address = order['deliveryAddress'] ?? {};
    return {
      orderId,
      deliveryAddress: {
        address: address['address'],
        addressDetail: address['addressDetail'],
        zipCode: address['zipCode'],
      },
      deliveryPhone: order['deliveryPhone'],
      requestNote: order['requestNote'] ?? null,
    };
  }

  private closed() {
    return new ConflictException({
      statusCode: 409,
      message: DELIVERY_INFO_CHANGE_CLOSED_MESSAGE,
      error: 'Conflict',
      code: DELIVERY_INFO_CHANGE_CLOSED_CODE,
    });
  }
}
