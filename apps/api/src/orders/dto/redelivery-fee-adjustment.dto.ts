import { MAX_REDELIVERY_FEE_KRW } from '@greenhub/shared';
import { IsInt, IsISO8601, Max, Min } from 'class-validator';

const AMOUNT_MESSAGE = `재배송비는 1원부터 ${MAX_REDELIVERY_FEE_KRW.toLocaleString('ko-KR')}원까지 정할 수 있어요.`;

/** 판매자가 보고 있는 배송 보류. 그사이 다른 보류로 바뀌었으면 서버가 거절한다. */
export class RedeliveryFeeHoldDto {
  @IsISO8601()
  heldAt!: string;
}

export class ChangeRedeliveryFeeDto extends RedeliveryFeeHoldDto {
  @IsInt({ message: AMOUNT_MESSAGE })
  @Min(1, { message: AMOUNT_MESSAGE })
  @Max(MAX_REDELIVERY_FEE_KRW, { message: AMOUNT_MESSAGE })
  amount!: number;
}
