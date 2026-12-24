import { Body, Controller, Get, HttpCode, HttpStatus, Post, UseGuards } from '@nestjs/common';
import { Roles } from '../common/decorators/roles.decorator';
import { JwtAuthGuard } from '../common/guards/jwt-auth.guard';
import { RolesGuard } from '../common/guards/roles.guard';
import { AdminOrderSearchService } from './admin-order-search.service';
import { AdminWorkQueueService } from './admin-work-queue.service';
import { SearchAdminOrdersDto } from './dto/search-admin-orders.dto';

/** 어드민 첫 화면 "처리할 일"과 주문 검색. 둘 다 읽기만 한다. */
@Controller('admin')
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles('admin')
export class AdminWorkQueueController {
  constructor(
    private readonly workQueue: AdminWorkQueueService,
    private readonly orderSearch: AdminOrderSearchService,
  ) {}

  @Get('work-queue')
  getWorkQueue() {
    return this.workQueue.getWorkQueue();
  }

  // 이름·전화번호가 URL과 접속 로그에 남지 않도록 본문으로 받는다(판매자 phone-search와 같은 이유).
  @Post('orders/search')
  @HttpCode(HttpStatus.OK)
  searchOrders(@Body() dto: SearchAdminOrdersDto) {
    return this.orderSearch.search(dto.query);
  }
}
