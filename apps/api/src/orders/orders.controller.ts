import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  Patch,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import type { JwtPayload } from '../auth/types/jwt-payload.type';
import { CurrentUser } from '../common/decorators/current-user.decorator';
import { Roles } from '../common/decorators/roles.decorator';
import { JwtAuthGuard } from '../common/guards/jwt-auth.guard';
import { RolesGuard } from '../common/guards/roles.guard';
import { CancelOrderDto } from './dto/cancel-order.dto';
import { CreateOrderDto } from './dto/create-order.dto';
import { PickupCodeDto } from './dto/pickup-code.dto';
import {
  QueryStoreOrdersDto,
  SearchStoreOrdersByPhoneDto,
  SearchStoreOrdersDto,
} from './dto/query-orders.dto';
import {
  AttachDeliveryPhotoDto,
  CreateRedeliveryFeeDto,
  HoldDeliveryDto,
  UpdateStatusDto,
} from './dto/update-status.dto';
import { OrderChargesService } from './order-charges.service';
import { OrdersService } from './orders.service';

@Controller('orders')
@UseGuards(JwtAuthGuard)
export class OrdersPublicController {
  constructor(private readonly ordersService: OrdersService) {}

  @Get()
  getMyOrders(@CurrentUser() user: JwtPayload) {
    return this.ordersService.getMyOrders(user.sub);
  }

  @Get(':orderId')
  getOrderById(@Param('orderId') orderId: string, @CurrentUser() user: JwtPayload) {
    return this.ordersService.getOrderById(orderId, user);
  }
}

@Controller('stores/:storeId/orders')
@UseGuards(JwtAuthGuard)
export class OrdersController {
  constructor(
    private readonly ordersService: OrdersService,
    private readonly orderCharges: OrderChargesService,
  ) {}

  @Post('validate-cart')
  @HttpCode(HttpStatus.OK)
  validateCart(
    @Param('storeId') storeId: string,
    @CurrentUser() user: JwtPayload,
    @Body() dto: CreateOrderDto,
  ) {
    return this.ordersService.validateCart(storeId, user.sub, dto);
  }

  // 판매자 주문 전화 검색. 전화번호가 URL·접속 로그에 남지 않도록 본문으로 받는다.
  // 고정 경로라 POST / 와 :orderId 하위 경로와 겹치지 않는다.
  @Post('phone-search')
  @HttpCode(HttpStatus.OK)
  @UseGuards(RolesGuard)
  @Roles('seller', 'admin')
  searchOrdersByPhone(
    @Param('storeId') storeId: string,
    @CurrentUser() user: JwtPayload,
    @Body() dto: SearchStoreOrdersByPhoneDto,
  ) {
    return this.ordersService.getOrders(storeId, user, { phone: dto.phone });
  }

  // 판매자 주문 검색(전화번호·배송 주소). 두 값이 URL·접속 로그에 남지 않도록 본문으로 받고, 응답은 주문 목록과 같다.
  // 위 phone-search는 이미 배포된 판매자 앱이 쓴다.
  @Post('search')
  @HttpCode(HttpStatus.OK)
  @UseGuards(RolesGuard)
  @Roles('seller', 'admin')
  searchOrders(
    @Param('storeId') storeId: string,
    @CurrentUser() user: JwtPayload,
    @Body() dto: SearchStoreOrdersDto,
  ) {
    return this.ordersService.getOrders(storeId, user, { search: dto.query });
  }

  @Post()
  createOrder(
    @Param('storeId') storeId: string,
    @CurrentUser() user: JwtPayload,
    @Body() dto: CreateOrderDto,
  ) {
    return this.ordersService.createOrder(storeId, user.sub, dto);
  }

  // 전화 검색은 위 POST phone-search만 받는다. 예전 ?phone= 조회는 제거했다(#908 후속, 400).
  @Get()
  @UseGuards(RolesGuard)
  @Roles('seller', 'admin')
  getOrders(
    @Param('storeId') storeId: string,
    @CurrentUser() user: JwtPayload,
    @Query() query: QueryStoreOrdersDto,
  ) {
    // scope=archive는 끝난 주문을 limit건씩 { orders, hasMore, nextCursor }로 준다. 그 밖은 기존처럼 배열이다.
    if (query.scope === 'archive')
      return this.ordersService.getArchivedOrders(storeId, user, query);
    return this.ordersService.getOrders(storeId, user, query);
  }

  /**
   * 회차 포장 라벨 일괄 출력용 목록. 라벨 문구가 있는 유효 주문만 라벨에 필요한 칸으로 준다.
   * `:orderId`보다 먼저 선언해야 'package-labels'가 주문 id로 잡히지 않는다.
   */
  @Get('package-labels')
  @UseGuards(RolesGuard)
  @Roles('seller', 'admin')
  getRoundPackageLabels(
    @Param('storeId') storeId: string,
    @Query('roundId') roundId: unknown,
    @CurrentUser() user: JwtPayload,
  ) {
    return this.ordersService.getRoundPackageLabels(storeId, roundId, user);
  }

  /**
   * 회차 문구 택 목록. 택은 화분마다 하나라 화분 하나가 한 줄이다. 주문·상품·화분 번호와 새길 글만 준다.
   * `:orderId`보다 먼저 선언해야 'tag-texts'가 주문 id로 잡히지 않는다.
   */
  @Get('tag-texts')
  @UseGuards(RolesGuard)
  @Roles('seller', 'admin')
  getRoundTagTexts(
    @Param('storeId') storeId: string,
    @Query('roundId') roundId: unknown,
    @CurrentUser() user: JwtPayload,
  ) {
    return this.ordersService.getRoundTagTexts(storeId, roundId, user);
  }

  /**
   * 회차 포장 목록. 주문별 상품·옵션·라벨 문구·요청사항·동·호수를 한 번에 준다(전화번호 없음).
   * `:orderId`보다 먼저 선언해야 'packing-list'가 주문 id로 잡히지 않는다.
   */
  @Get('packing-list')
  @UseGuards(RolesGuard)
  @Roles('seller', 'admin')
  getRoundPackingList(
    @Param('storeId') storeId: string,
    @Query('roundId') roundId: unknown,
    @CurrentUser() user: JwtPayload,
  ) {
    return this.ordersService.getRoundPackingList(storeId, roundId, user);
  }

  /** 끝난 주문(완료·취소) 상태별 건수. `:orderId`보다 먼저 선언해야 'summary'가 주문 id로 잡히지 않는다. */
  @Get('summary')
  @UseGuards(RolesGuard)
  @Roles('seller', 'admin')
  getOrderSummary(@Param('storeId') storeId: string, @CurrentUser() user: JwtPayload) {
    return this.ordersService.getArchivedOrderCounts(storeId, user);
  }

  @Get(':orderId')
  @UseGuards(RolesGuard)
  @Roles('seller', 'admin')
  getOrder(
    @Param('storeId') storeId: string,
    @Param('orderId') orderId: string,
    @CurrentUser() user: JwtPayload,
  ) {
    return this.ordersService.getOrder(storeId, orderId, user);
  }

  @Patch(':orderId/status')
  updateStatus(
    @Param('storeId') storeId: string,
    @Param('orderId') orderId: string,
    @CurrentUser() user: JwtPayload,
    @Body() dto: UpdateStatusDto,
  ) {
    return this.ordersService.updateStatus(storeId, orderId, user.sub, dto, user.role);
  }

  @Patch(':orderId/cancel')
  @HttpCode(HttpStatus.OK)
  cancelOrder(
    @Param('storeId') storeId: string,
    @Param('orderId') orderId: string,
    @CurrentUser() user: JwtPayload,
    // 본문 없는 취소 요청도 받는다(검증 통과 후 dto가 undefined로 온다).
    @Body() dto?: CancelOrderDto,
  ) {
    return this.ordersService.cancelOrder(storeId, orderId, user.sub, dto?.reason);
  }

  @Patch(':orderId/delivery-hold')
  @HttpCode(HttpStatus.OK)
  holdDelivery(
    @Param('storeId') storeId: string,
    @Param('orderId') orderId: string,
    @CurrentUser() user: JwtPayload,
    @Body() dto: HoldDeliveryDto,
  ) {
    return this.ordersService.updateStatus(
      storeId,
      orderId,
      user.sub,
      {
        status: 'DELIVERY_HELD',
        deliveryHold: dto.deliveryHold,
      } as never,
      user.role,
    );
  }

  // 결제를 마치지 않은 회차 주문의 결제를 주문 상세에서 이어서 한다(주문자·결제 대기·예약 유효일 때만).
  @Post(':orderId/payment-resume')
  @HttpCode(HttpStatus.OK)
  resumePayment(
    @Param('storeId') storeId: string,
    @Param('orderId') orderId: string,
    @CurrentUser() user: JwtPayload,
  ) {
    return this.ordersService.resumeRoundOrderPayment(storeId, orderId, user.sub);
  }

  @Post(':orderId/redelivery-fee')
  @HttpCode(HttpStatus.OK)
  createRedeliveryFee(
    @Param('storeId') storeId: string,
    @Param('orderId') orderId: string,
    @CurrentUser() user: JwtPayload,
    @Body() dto: CreateRedeliveryFeeDto,
  ) {
    return this.orderCharges.createRedeliveryFeeCharge({
      storeId,
      orderId,
      requesterId: user.sub,
      idempotencyKey: dto.idempotencyKey ?? 'first',
    });
  }

  @Patch(':orderId/delivery-photo')
  @HttpCode(HttpStatus.OK)
  attachDeliveryPhoto(
    @Param('storeId') storeId: string,
    @Param('orderId') orderId: string,
    @CurrentUser() user: JwtPayload,
    @Body() dto: AttachDeliveryPhotoDto,
  ) {
    return this.ordersService.updateStatus(
      storeId,
      orderId,
      user.sub,
      { status: 'DELIVERED', photoUrl: dto.photoUrl } as never,
      user.role,
    );
  }

  @Patch(':orderId/review')
  @HttpCode(HttpStatus.OK)
  reviewOrder(
    @Param('storeId') storeId: string,
    @Param('orderId') orderId: string,
    @CurrentUser() user: JwtPayload,
  ) {
    return this.ordersService.reviewOrder(storeId, orderId, user.sub);
  }

  @Patch(':orderId/pickup-confirm')
  @HttpCode(HttpStatus.OK)
  confirmPickup(
    @Param('storeId') storeId: string,
    @Param('orderId') orderId: string,
    @CurrentUser() user: JwtPayload,
    @Body() dto: PickupCodeDto,
  ) {
    return this.ordersService.confirmPickup(storeId, orderId, user.sub, dto.pickupCode);
  }

  @Patch(':orderId/hub-confirm')
  @HttpCode(HttpStatus.OK)
  hubConfirmPickup(
    @Param('storeId') storeId: string,
    @Param('orderId') orderId: string,
    @CurrentUser() user: JwtPayload,
    @Body() dto: PickupCodeDto,
  ) {
    return this.ordersService.hubConfirmPickup(storeId, orderId, user.sub, dto.pickupCode);
  }
}
