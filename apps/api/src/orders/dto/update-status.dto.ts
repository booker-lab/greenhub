import { MAX_REDELIVERY_FEE_KRW } from '@greenhub/shared';
import { Type } from 'class-transformer';
import {
  IsBoolean,
  IsEnum,
  IsInt,
  IsISO8601,
  IsOptional,
  IsString,
  Matches,
  Max,
  MaxLength,
  Min,
  ValidateNested,
} from 'class-validator';
import { IsLegacyDeliveryPhotoUrl } from '../delivery-photo-url';

export const ORDER_STATUSES = [
  'PENDING',
  'RECRUITING',
  'CONFIRMED',
  'ACCEPTED',
  'PREPARING',
  'DELIVERING',
  'DELIVERY_HELD',
  'HUB_ARRIVED',
  'PICKED_UP',
  'DELIVERED',
  'REVIEWED',
  'CANCELLED',
  // 고객 사유 종결(환불 없음). 조회 필터용 값이며 상태 변경 API(PATCH status)로는 갈 수 없다 —
  // 역할별 전이표(orders.helpers.ts)에 없고, 전용 API(customer-fault-closure.service.ts)만 쓴다.
  'CLOSED_UNDELIVERED',
] as const;

export type OrderStatus = (typeof ORDER_STATUSES)[number];

export const DELIVERY_HOLD_REASONS = [
  'WEATHER',
  'ACCESS_UNAVAILABLE',
  'ADDRESS_ISSUE',
  'CUSTOMER_UNREACHABLE',
  'RECEIPT_REFUSED',
  'PRODUCT_DAMAGED',
  'OTHER',
] as const;

/** 상한(10,000원)을 정하기 전에 저장될 수 있었던 가장 큰 재배송비. 저장된 보류의 결제에만 쓴다. */
const MAX_STORED_REDELIVERY_FEE_KRW = 50_000;

export const REDELIVERY_FEE_RANGE_MESSAGE = `재배송비는 0원 이상 ${MAX_REDELIVERY_FEE_KRW.toLocaleString('ko-KR')}원 이하의 정수여야 합니다.`;

/** 이미 저장된 보류의 재배송비로 결제를 만들 수 있는지. 상한을 내리기 전 금액도 받는다. */
export function isPayableStoredRedeliveryFee(value: unknown): value is number {
  return (
    typeof value === 'number' &&
    Number.isSafeInteger(value) &&
    value > 0 &&
    value <= MAX_STORED_REDELIVERY_FEE_KRW
  );
}

/**
 * 새 보류에 매길 수 있는 재배송비인지: 값이 없거나(null) 0 이상 상한 이하의 정수.
 * KRW 결제 금액이므로 정수만 허용한다.
 */
export function isAllowedRedeliveryFee(value: unknown): boolean {
  if (value === null || value === undefined) return true;
  return (
    typeof value === 'number' &&
    Number.isSafeInteger(value) &&
    value >= 0 &&
    value <= MAX_REDELIVERY_FEE_KRW
  );
}

export class DeliveryHoldDto {
  @IsEnum(DELIVERY_HOLD_REASONS)
  reasonCode: (typeof DELIVERY_HOLD_REASONS)[number];

  @IsString()
  reasonMessage: string;

  @IsBoolean()
  customerResponsible: boolean;

  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(MAX_REDELIVERY_FEE_KRW, { message: REDELIVERY_FEE_RANGE_MESSAGE })
  redeliveryFee?: number | null;

  @IsOptional()
  @IsISO8601()
  nextContactAt?: string | null;

  @IsOptional()
  @IsISO8601()
  nextDeliveryAt?: string | null;
}

export class HoldDeliveryDto {
  @ValidateNested()
  @Type(() => DeliveryHoldDto)
  deliveryHold: DeliveryHoldDto;
}

export class CreateRedeliveryFeeDto {
  @IsOptional()
  @IsString()
  idempotencyKey?: string;
}

export class AttachDeliveryPhotoDto {
  @IsLegacyDeliveryPhotoUrl()
  photoUrl: string;
}

export class UpdateStatusDto {
  @IsEnum(ORDER_STATUSES)
  status: OrderStatus;

  @IsOptional()
  @IsString()
  @MaxLength(100)
  @Matches(/^[^\r\n]*$/, {
    message: '취소 사유에는 줄바꿈이나 제어문자를 사용할 수 없습니다.',
  })
  reason?: string;

  @IsOptional()
  @IsISO8601()
  preparedAt?: string;

  @IsOptional()
  @IsLegacyDeliveryPhotoUrl()
  photoUrl?: string;

  @IsOptional()
  @ValidateNested()
  @Type(() => DeliveryHoldDto)
  deliveryHold?: DeliveryHoldDto;
}
