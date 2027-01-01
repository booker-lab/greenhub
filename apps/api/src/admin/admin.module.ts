import { Module } from '@nestjs/common';
import { AdminPostDeliveryRefundController } from './admin-post-delivery-refund.controller';
import { AdminPostDeliveryRefundService } from './admin-post-delivery-refund.service';
import { AdminController } from './admin.controller';
import { AdminOrderSearchService } from './admin-order-search.service';
import { AdminWorkQueueController } from './admin-work-queue.controller';
import { AdminWorkQueueService } from './admin-work-queue.service';
import { AdminService } from './admin.service';
import { NotificationsModule } from '../notifications/notifications.module';
import { OperationsModule } from '../operations/operations.module';
import { OrderNoticeModule } from '../orders/order-notice.module';
import { OrdersModule } from '../orders/orders.module';
import { PaymentsModule } from '../payments/payments.module';
import { SettlementsModule } from '../settlements/settlements.module';

@Module({
  imports: [
    PaymentsModule,
    OrdersModule,
    OrderNoticeModule,
    SettlementsModule,
    NotificationsModule,
    OperationsModule,
  ],
  controllers: [AdminController, AdminPostDeliveryRefundController, AdminWorkQueueController],
  providers: [
    AdminService,
    AdminPostDeliveryRefundService,
    AdminWorkQueueService,
    AdminOrderSearchService,
  ],
})
export class AdminModule {}
