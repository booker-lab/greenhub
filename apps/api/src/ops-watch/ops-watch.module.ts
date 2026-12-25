import { Module } from '@nestjs/common';
import { NotificationsModule } from '../notifications/notifications.module';
import { OrderNoticeModule } from '../orders/order-notice.module';
import { MissingAcceptedNoticeService } from './missing-accepted-notice.service';
import { MorningDeliveryNoticeService } from './morning-delivery-notice.service';
import { OpsWatchService } from './ops-watch.service';
import { RoundWatchService } from './round-watch.service';

@Module({
  imports: [NotificationsModule, OrderNoticeModule],
  providers: [
    OpsWatchService,
    RoundWatchService,
    MorningDeliveryNoticeService,
    MissingAcceptedNoticeService,
  ],
  exports: [OpsWatchService],
})
export class OpsWatchModule {}
