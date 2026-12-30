import {
  Body,
  Controller,
  ForbiddenException,
  HttpCode,
  HttpStatus,
  Param,
  Patch,
  Post,
  UseGuards,
} from '@nestjs/common';
import type { JwtPayload } from '../auth/types/jwt-payload.type';
import { CurrentUser } from '../common/decorators/current-user.decorator';
import { Roles } from '../common/decorators/roles.decorator';
import { JwtAuthGuard } from '../common/guards/jwt-auth.guard';
import { RolesGuard } from '../common/guards/roles.guard';
import { FirestoreService } from '../firestore/firestore.service';
import { ChangeRedeliveryFeeDto, RedeliveryFeeHoldDto } from './dto/redelivery-fee-adjustment.dto';
import { RedeliveryFeeAdjustmentService } from './redelivery-fee-adjustment.service';

/**
 * 결제 전 재배송비를 고치거나, 받지 않거나, 다시 요청한다. 매장 주인 판매자와 관리자만 부른다.
 * 같은 경로의 POST(손님이 결제를 시작하는 요청)는 OrdersController가 맡는다.
 */
@Controller('stores/:storeId/orders/:orderId/redelivery-fee')
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles('seller', 'admin')
export class RedeliveryFeeAdjustmentController {
  constructor(
    private readonly fees: RedeliveryFeeAdjustmentService,
    private readonly firestore: FirestoreService,
  ) {}

  @Patch()
  async changeAmount(
    @Param('storeId') storeId: string,
    @Param('orderId') orderId: string,
    @CurrentUser() user: JwtPayload,
    @Body() dto: ChangeRedeliveryFeeDto,
  ) {
    await this.assertStoreAccess(storeId, user);
    const { heldAt, amount } = dto;
    return this.fees.changeAmount({ storeId, orderId, actorId: user.sub, heldAt, amount });
  }

  @Post('waive')
  @HttpCode(HttpStatus.OK)
  async waive(
    @Param('storeId') storeId: string,
    @Param('orderId') orderId: string,
    @CurrentUser() user: JwtPayload,
    @Body() dto: RedeliveryFeeHoldDto,
  ) {
    await this.assertStoreAccess(storeId, user);
    return this.fees.waive({ storeId, orderId, actorId: user.sub, heldAt: dto.heldAt });
  }

  @Post('request')
  @HttpCode(HttpStatus.OK)
  async requestPayment(
    @Param('storeId') storeId: string,
    @Param('orderId') orderId: string,
    @CurrentUser() user: JwtPayload,
    @Body() dto: RedeliveryFeeHoldDto,
  ) {
    await this.assertStoreAccess(storeId, user);
    return this.fees.requestPayment({ storeId, orderId, actorId: user.sub, heldAt: dto.heldAt });
  }

  private async assertStoreAccess(storeId: string, user: JwtPayload) {
    if (user.role === 'admin') return;
    const storeSnap = await this.firestore.doc(`stores/${storeId}`).get();
    if (!storeSnap.exists || storeSnap.data()?.['ownerId'] !== user.sub) {
      throw new ForbiddenException('해당 스토어 주문의 재배송비를 바꿀 권한이 없습니다.');
    }
  }
}
