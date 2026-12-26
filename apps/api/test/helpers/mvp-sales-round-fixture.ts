import {
  type CanActivate,
  type ExecutionContext,
  Injectable,
  UnauthorizedException,
  ValidationPipe,
} from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { AdminController } from '../../src/admin/admin.controller';
import { AdminService } from '../../src/admin/admin.service';
import { AdminPostDeliveryRefundController } from '../../src/admin/admin-post-delivery-refund.controller';
import { AdminPostDeliveryRefundService } from '../../src/admin/admin-post-delivery-refund.service';
import { AuditService } from '../../src/common/audit/audit.service';
import { JwtAuthGuard } from '../../src/common/guards/jwt-auth.guard';
import { RolesGuard } from '../../src/common/guards/roles.guard';
import { FirestoreService } from '../../src/firestore/firestore.service';
import { StorageService } from '../../src/firestore/storage.service';
import { OperationIssueWriterService } from '../../src/operations/operation-issue-writer.service';
import { OpsAlertService } from '../../src/ops-alerts/ops-alert.service';
import { DeliveryPhotosController } from '../../src/orders/delivery-photos.controller';
import { DeliveryPhotosService } from '../../src/orders/delivery-photos.service';
import { DriverOrderScopeService } from '../../src/orders/driver-order-scope.service';
import { OrderCapacityService } from '../../src/orders/order-capacity.service';
import { OrderChargesService } from '../../src/orders/order-charges.service';
import { OrderOpsAlertsService } from '../../src/orders/order-ops-alerts.service';
import { OrdersController, OrdersPublicController } from '../../src/orders/orders.controller';
import { OrdersService } from '../../src/orders/orders.service';
import { OrdersCreateService } from '../../src/orders/orders-create.service';
import { OrdersLifecycleService } from '../../src/orders/orders-lifecycle.service';
import { OrdersQueryService } from '../../src/orders/orders-query.service';
import { PostDeliveryRefundController } from '../../src/orders/post-delivery-refund.controller';
import { PostDeliveryRefundService } from '../../src/orders/post-delivery-refund.service';
import { RoundOrderCreateService } from '../../src/orders/round-order-create.service';
import { RoundOrderLifecycleService } from '../../src/orders/round-order-lifecycle.service';
import { OrderChargePaymentService } from '../../src/payments/order-charge-payment.service';
import { PaymentFinalizationService } from '../../src/payments/payment-finalization.service';
import { PaymentRefundService } from '../../src/payments/payment-refund.service';
import { PaymentsController, RefundController } from '../../src/payments/payments.controller';
import { PaymentsService } from '../../src/payments/payments.service';
import { PortoneClient } from '../../src/payments/portone.client';
import { RetentionService } from '../../src/retention/retention.service';
import { SaleRoundStateService } from '../../src/sale-rounds/sale-round-state.service';
import {
  PublicSaleRoundsController,
  SaleRoundsController,
} from '../../src/sale-rounds/sale-rounds.controller';
import { SaleRoundsService } from '../../src/sale-rounds/sale-rounds.service';
import { SettlementsService } from '../../src/settlements/settlements.service';
import { DAYTIME_NOTICE_CLOCK } from './settled-orders-lifecycle';
import { createInMemoryFirestore } from './in-memory-firestore';

type Data = Record<string, any>;

@Injectable()
class HeaderAuthGuard implements CanActivate {
  canActivate(context: ExecutionContext) {
    const request = context.switchToHttp().getRequest();
    const userId = request.headers['x-test-user'];
    const role = request.headers['x-test-role'];
    if (typeof userId !== 'string' || typeof role !== 'string') {
      throw new UnauthorizedException('테스트 인증 정보가 필요합니다.');
    }
    request.user = { sub: userId, role };
    return true;
  }
}

function seedRecords(): Record<string, Data> {
  return {
    'stores/store-1': {
      id: 'store-1',
      ownerId: 'seller-1',
      salesMode: 'round_direct',
      phone: '031-000-0000',
    },
    'products/product-1': {
      id: 'product-1',
      storeId: 'store-1',
      name: '호접란',
      images: ['https://example.com/orchid.jpg'],
    },
    'users/seller-1': { id: 'seller-1', role: 'seller', storeId: 'store-1' },
    'users/seller-2': { id: 'seller-2', role: 'seller', storeId: 'store-2' },
    'users/consumer-1': {
      id: 'consumer-1',
      role: 'consumer',
      name: '구매자',
      phone: '010-1111-1111',
    },
    'users/consumer-2': {
      id: 'consumer-2',
      role: 'consumer',
      name: '다른 구매자',
      phone: '010-2222-2222',
    },
    'users/driver-1': { id: 'driver-1', role: 'driver', driverApproved: true },
    'users/driver-2': { id: 'driver-2', role: 'driver', driverApproved: true },
    'users/admin-1': { id: 'admin-1', role: 'admin' },
  };
}

export async function createMvpSalesRoundFixture() {
  const memory = createInMemoryFirestore(seedRecords());
  const firestore = memory.firestore as never;
  const storedObjects = new Map<string, { content: Buffer; metadata: Data }>();

  const bucket = {
    file: (path: string) => ({
      save: async (content: Buffer, options: Data) => {
        if (storedObjects.has(path))
          throw Object.assign(new Error('이미 존재합니다.'), { code: 412 });
        storedObjects.set(path, { content: Buffer.from(content), metadata: options.metadata });
      },
      getMetadata: async () => [storedObjects.get(path)?.metadata ?? {}],
      getSignedUrl: async () => [`https://signed.example/${path}`],
      delete: async () => {
        storedObjects.delete(path);
      },
    }),
  };
  const firebaseApp = { storage: () => ({ bucket: () => bucket }) };
  const storage = new StorageService(firebaseApp as never, firestore);
  // 운영 알림은 실제 서비스를 쓰고 텔레그램 호출만 가짜다(밖으로 나가지 않는다). ConfigService는 process.env의
  // 외부 발송 차단 값을 먼저 읽어 알림을 끄므로, 여기서는 고정 값만 돌려주는 설정을 쓴다.
  const telegram = jest.fn(
    async (_url: string, _init: { body: string }) => new Response('{}', { status: 200 }),
  );
  const alertConfig: Record<string, string> = {
    OPS_TELEGRAM_BOT_TOKEN: 'fake-token',
    OPS_TELEGRAM_CHAT_ID: '1',
    CORS_ORIGIN: 'https://shop.example.test,https://seller.example.test',
  };
  const opsAlerts = new OpsAlertService(
    { get: (key: string, fallback: string) => alertConfig[key] ?? fallback } as never,
    telegram as never,
  );
  const issueWriter = new OperationIssueWriterService(firestore, opsAlerts);
  const retention = new RetentionService(firestore, storage, issueWriter);
  const capacity = new OrderCapacityService(firestore);

  const deliveredNotificationKeys = new Set<string>();
  const notifications = {
    sendToUser: jest.fn(async (...args: unknown[]) => {
      const idempotencyKey = args[4];
      if (typeof idempotencyKey === 'string') deliveredNotificationKeys.add(idempotencyKey);
    }),
    sendToGroupParticipants: jest.fn().mockResolvedValue(undefined),
    processGroupBuyEarlyConfirm: jest.fn().mockResolvedValue(undefined),
  };
  const audit = {
    log: jest.fn().mockResolvedValue(undefined),
    logAdmin: jest.fn().mockResolvedValue(undefined),
  };
  const portone = {
    verifyWebhookSignature: jest.fn(),
    getPayment: jest.fn(async (paymentId: string) => {
      const data = paymentId.startsWith('order-charge-')
        ? memory.read(`orderCharges/${paymentId.slice('order-charge-'.length)}`)
        : memory.read(`orders/${paymentId}`);
      return {
        status: 'PAID',
        amount: { total: data?.amount ?? data?.totalAmount ?? 0 },
        method: { type: 'CARD' },
        transactionId: `transaction-${paymentId}`,
      };
    }),
    refund: jest.fn().mockResolvedValue(undefined),
  };
  const settlements = new SettlementsService(firestore, {
    get: (key: string) => (key === 'PLATFORM_FEE_RATE' ? '0.05' : '1'),
  } as never);
  const chargePayments = new OrderChargePaymentService(firestore, portone as never);
  const refunds = new PaymentRefundService(firestore, portone as never, issueWriter, retention);
  const finalization = new PaymentFinalizationService(
    firestore,
    portone as never,
    notifications as never,
    audit as never,
    capacity,
    issueWriter,
    retention,
    refunds,
    opsAlerts,
  );
  const payments = new PaymentsService(
    firestore,
    portone as never,
    finalization,
    refunds,
    chargePayments,
    issueWriter,
  );
  const roundLifecycle = new RoundOrderLifecycleService(firestore, payments, settlements, capacity);
  const lifecycle = new OrdersLifecycleService(
    firestore,
    notifications as never,
    payments,
    settlements,
    capacity,
    roundLifecycle,
    undefined,
    undefined,
    new OrderOpsAlertsService(firestore, opsAlerts),
  );
  lifecycle.noticeClock = DAYTIME_NOTICE_CLOCK;
  const driverScope = new DriverOrderScopeService(firestore);
  const postDeliveryRefunds = new PostDeliveryRefundService(
    firestore,
    payments,
    settlements,
    notifications as never,
  );
  const roundState = new SaleRoundStateService(firestore, roundLifecycle);
  const saleRounds = new SaleRoundsService(firestore, roundState);
  const roundCreate = new RoundOrderCreateService(firestore, capacity, retention);
  const create = new OrdersCreateService(firestore, notifications as never, capacity, roundCreate);
  const query = new OrdersQueryService(firestore, storage);
  const orders = new OrdersService(create, query, lifecycle);
  const charges = new OrderChargesService(firestore, issueWriter);
  const deliveryPhotos = new DeliveryPhotosService(
    firestore,
    storage,
    retention,
    lifecycle,
    driverScope,
    issueWriter,
  );

  const module = await Test.createTestingModule({
    controllers: [
      PublicSaleRoundsController,
      SaleRoundsController,
      AdminController,
      OrdersPublicController,
      OrdersController,
      PaymentsController,
      RefundController,
      DeliveryPhotosController,
      PostDeliveryRefundController,
      AdminPostDeliveryRefundController,
    ],
    providers: [
      RolesGuard,
      { provide: FirestoreService, useValue: firestore },
      AdminService,
      { provide: SaleRoundsService, useValue: saleRounds },
      { provide: OrdersService, useValue: orders },
      { provide: OrderChargesService, useValue: charges },
      { provide: PaymentsService, useValue: payments },
      { provide: SettlementsService, useValue: settlements },
      { provide: RoundOrderLifecycleService, useValue: roundLifecycle },
      { provide: PortoneClient, useValue: portone },
      { provide: AuditService, useValue: audit },
      { provide: DeliveryPhotosService, useValue: deliveryPhotos },
      { provide: PostDeliveryRefundService, useValue: postDeliveryRefunds },
      AdminPostDeliveryRefundService,
    ],
  })
    .overrideGuard(JwtAuthGuard)
    .useClass(HeaderAuthGuard)
    .compile();

  const app = module.createNestApplication({ rawBody: true });
  app.useGlobalPipes(new ValidationPipe({ transform: true, whitelist: true }));
  await app.init();

  return {
    app,
    records: memory.records,
    read: memory.read,
    storedObjects,
    retention,
    admin: module.get(AdminService),
    capacity,
    payments,
    chargePayments,
    settlements,
    roundLifecycle,
    finalization,
    portone,
    notifications,
    audit,
    telegram,
    deliveredNotificationKeys,
    reset() {
      memory.records.clear();
      Object.entries(seedRecords()).forEach(([path, data]) => {
        memory.records.set(path, data);
      });
      storedObjects.clear();
      deliveredNotificationKeys.clear();
      jest.clearAllMocks();
    },
  };
}
