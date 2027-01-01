import { Module } from '@nestjs/common';
import { OrderNoticeDispatcher } from './order-notice-dispatcher';

// 주문·결제·관리자 모듈이 같은 인스턴스를 써야 같은 주문의 알림 순서와 종료 대기가 지켜진다.
@Module({
  providers: [OrderNoticeDispatcher],
  exports: [OrderNoticeDispatcher],
})
export class OrderNoticeModule {}
