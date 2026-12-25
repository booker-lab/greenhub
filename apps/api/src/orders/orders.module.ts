import { Module } from '@nestjs/common';
import { NotificationsModule } from '../notifications/notifications.module';
import { OperationIssuesModule } from '../operations/operation-issues.module';
import { PaymentsModule } from '../payments/payments.module';
import { RetentionModule } from '../retention/retention.module';
import { SettlementsModule } from '../settlements/settlements.module';
import { CustomerFaultClosureController } from './customer-fault-closure.controller';
import { CustomerFaultClosureService } from './customer-fault-closure.service';
import { DeliveryPhotosController } from './delivery-photos.controller';
import { DeliveryPhotosService } from './delivery-photos.service';
import { OrderCapacityModule } from './order-capacity.module';
import { OrderChargesService } from './order-charges.service';
import { OrderNoticeModule } from './order-notice.module';
import { OrderOpsAlertsService } from './order-ops-alerts.service';
import { OrdersController, OrdersPublicController } from './orders.controller';
import { OrdersService } from './orders.service';
import { OrdersCreateService } from './orders-create.service';
import { OrdersLifecycleService } from './orders-lifecycle.service';
import { OrdersQueryService } from './orders-query.service';
import { PostDeliveryRefundController } from './post-delivery-refund.controller';
import { PostDeliveryRefundService } from './post-delivery-refund.service';
import { RoundOrderCreateService } from './round-order-create.service';
import { RoundOrderDeliveryInfoController } from './round-order-delivery-info.controller';
import { RoundOrderDeliveryInfoService } from './round-order-delivery-info.service';
import { RoundOrderLifecycleService } from './round-order-lifecycle.service';
import { DriverOrderScopeService } from './driver-order-scope.service';
import { RedeliveryFeeAdjustmentController } from './redelivery-fee-adjustment.controller';
import { RedeliveryFeeAdjustmentService } from './redelivery-fee-adjustment.service';

@Module({
  imports: [
    NotificationsModule,
    PaymentsModule,
    SettlementsModule,
    OrderCapacityModule,
    OrderNoticeModule,
    OperationIssuesModule,
    RetentionModule,
  ],
  controllers: [
    OrdersPublicController,
    OrdersController,
    DeliveryPhotosController,
    PostDeliveryRefundController,
    CustomerFaultClosureController,
    RoundOrderDeliveryInfoController,
    RedeliveryFeeAdjustmentController,
  ],
  providers: [
    OrdersService,
    OrdersCreateService,
    RoundOrderCreateService,
    OrdersQueryService,
    OrdersLifecycleService,
    RoundOrderLifecycleService,
    DriverOrderScopeService,
    OrderOpsAlertsService,
    OrderChargesService,
    DeliveryPhotosService,
    PostDeliveryRefundService,
    CustomerFaultClosureService,
    RoundOrderDeliveryInfoService,
    RedeliveryFeeAdjustmentService,
  ],
  exports: [
    OrdersService,
    OrdersQueryService,
    RoundOrderLifecycleService,
    DriverOrderScopeService,
    PostDeliveryRefundService,
  ],
})
export class OrdersModule {}
