import { Module } from '@nestjs/common';
import { OrderCapacityService } from './order-capacity.service';
import { RoundWriteQueueService } from './round-write-queue.service';

@Module({
  providers: [OrderCapacityService, RoundWriteQueueService],
  exports: [OrderCapacityService, RoundWriteQueueService],
})
export class OrderCapacityModule {}
