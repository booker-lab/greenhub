import { Module } from '@nestjs/common';
import { NotificationsModule } from '../notifications/notifications.module';
import { OpsWatchService } from './ops-watch.service';
import { RoundWatchService } from './round-watch.service';

@Module({
  imports: [NotificationsModule],
  providers: [OpsWatchService, RoundWatchService],
  exports: [OpsWatchService],
})
export class OpsWatchModule {}
