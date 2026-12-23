import { ORDER_REQUEST_NOTE_MAX_LENGTH } from '@greenhub/shared';
import { Type } from 'class-transformer';
import {
  IsObject,
  IsOptional,
  IsString,
  Matches,
  MaxLength,
  ValidateNested,
} from 'class-validator';
import {
  DELIVERY_PHONE_MESSAGE,
  DELIVERY_PHONE_PATTERN,
  DeliveryAddressDto,
} from './create-order.dto';

/**
 * 주문 뒤 배송지·연락처 변경 본문(빠진 기능 6순위). 주문 생성(`CreateOrderDto`)과 같은 규칙으로 받는다.
 * 휴대폰 번호 여부·배송 가능 지역은 서비스가 주문 생성과 같은 함수로 다시 확인한다.
 */
export class UpdateDeliveryInfoDto {
  // 중첩 검증은 칸이 없으면 건너뛰므로, 주소 묶음이 꼭 있게 따로 막는다(없으면 서비스에서 500이 난다).
  @IsObject()
  @ValidateNested()
  @Type(() => DeliveryAddressDto)
  deliveryAddress!: DeliveryAddressDto;

  @IsString()
  @Matches(DELIVERY_PHONE_PATTERN, { message: DELIVERY_PHONE_MESSAGE })
  deliveryPhone!: string;

  // 보내지 않으면 기존 요청사항을 그대로 둔다. 빈 문자열은 요청사항을 지운다.
  @IsOptional()
  @IsString()
  @MaxLength(ORDER_REQUEST_NOTE_MAX_LENGTH)
  requestNote?: string;
}
