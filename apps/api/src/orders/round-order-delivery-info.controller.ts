import {
  Body,
  Controller,
  HttpCode,
  HttpStatus,
  Inject,
  Param,
  Patch,
  UseGuards,
} from '@nestjs/common';
import type { JwtPayload } from '../auth/types/jwt-payload.type';
import { CurrentUser } from '../common/decorators/current-user.decorator';
import { JwtAuthGuard } from '../common/guards/jwt-auth.guard';
import { UpdateDeliveryInfoDto } from './dto/update-delivery-info.dto';
import { RoundOrderDeliveryInfoService } from './round-order-delivery-info.service';

/**
 * 주문 뒤 배송지·연락처 변경(빠진 기능 6순위). 주문자 본인만 부르며, 주문자 확인은 서비스가 주문 문서로 한다.
 */
@Controller('stores/:storeId/orders/:orderId/delivery-info')
@UseGuards(JwtAuthGuard)
export class RoundOrderDeliveryInfoController {
  constructor(
    @Inject(RoundOrderDeliveryInfoService)
    private readonly deliveryInfo: RoundOrderDeliveryInfoService,
  ) {}

  @Patch()
  @HttpCode(HttpStatus.OK)
  change(
    @Param('storeId') storeId: string,
    @Param('orderId') orderId: string,
    @CurrentUser() user: JwtPayload,
    @Body() dto: UpdateDeliveryInfoDto,
  ) {
    return this.deliveryInfo.changeDeliveryInfo(storeId, orderId, user.sub, dto);
  }
}
