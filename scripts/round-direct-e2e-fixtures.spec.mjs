import assert from 'node:assert/strict';
import { describe, it, mock } from 'node:test';
import {
  buildFixtureManifest,
  buildGenericPreviewFixtureManifest,
  cleanupFixture,
  seedFixture,
  validateFixtureEnvironment,
  verifyFixture,
} from './round-direct-e2e-fixtures.mjs';
import { redactPersistedManifest } from './round-direct-e2e-fixtures-cli.mjs';

const runId = 'task-6-7-run-001';
const accounts = {
  consumer: { email: 'consumer-chromium@example.test', passwordHash: 'hash-consumer' },
  seller: { email: 'seller-chromium@example.test', passwordHash: 'hash-seller' },
  driver: { email: 'driver-chromium@example.test', passwordHash: 'hash-driver' },
};

function validEnvironment(overrides = {}) {
  return {
    ROUND_DIRECT_E2E_ENABLED: 'true',
    ROUND_DIRECT_E2E_ENV: 'preview',
    ROUND_DIRECT_E2E_RUN_ID: runId,
    FIREBASE_PROJECT_ID: 'green-staging-74557',
    FIREBASE_STORAGE_BUCKET: 'green-staging-74557-e2e.appspot.com',
    ROUND_DIRECT_E2E_ALLOWED_FIREBASE_PROJECTS: 'green-staging-74557',
    ROUND_DIRECT_E2E_ALLOWED_STORAGE_BUCKETS: 'green-staging-74557-e2e.appspot.com',
    ...overrides,
  };
}

function memoryAdapter({ failAfter = Number.POSITIVE_INFINITY } = {}) {
  const docs = new Map();
  const objects = new Map();
  const deletedDocs = [];
  const deletedObjects = [];
  let writes = 0;
  return {
    docs,
    objects,
    deletedDocs,
    deletedObjects,
    async getDoc(docPath) {
      return docs.get(docPath) ?? null;
    },
    async findDocs(collection, field, value) {
      return [...docs]
        .filter(([docPath, data]) => docPath.startsWith(`${collection}/`) && data[field] === value)
        .map(([docPath, data]) => ({ path: docPath, data }));
    },
    async setDoc(docPath, data) {
      writes += 1;
      if (writes > failAfter) throw new Error('부분 seed 실패');
      docs.set(docPath, structuredClone(data));
    },
    async setObject(objectName, content) {
      objects.set(objectName, Buffer.from(content));
    },
    async deleteDoc(docPath) {
      deletedDocs.push(docPath);
      docs.delete(docPath);
    },
    async getObject(objectName) {
      return objects.get(objectName) ?? null;
    },
    async deleteObject(objectName) {
      deletedObjects.push(objectName);
      objects.delete(objectName);
    },
  };
}

describe('회차 E2E fixture 환경 안전 계약', () => {
  it('명시된 비운영 project와 bucket만 허용한다', () => {
    assert.deepEqual(validateFixtureEnvironment(validEnvironment()), {
      runId,
      projectId: 'green-staging-74557',
      storageBucket: 'green-staging-74557-e2e.appspot.com',
      storagePrefix: `e2e/round-direct/${runId}/`,
    });
  });

  it('운영 project·bucket과 운영 디어오키드 store를 거부한다', () => {
    assert.throws(
      () =>
        validateFixtureEnvironment(
          validEnvironment({
            FIREBASE_PROJECT_ID: 'green-e4fe3',
            ROUND_DIRECT_E2E_ALLOWED_FIREBASE_PROJECTS: 'green-e4fe3',
          }),
        ),
      /운영 Firebase/,
    );
    assert.throws(
      () =>
        validateFixtureEnvironment(
          validEnvironment({
            FIREBASE_STORAGE_BUCKET: 'green-e4fe3.appspot.com',
            ROUND_DIRECT_E2E_ALLOWED_STORAGE_BUCKETS: 'green-e4fe3.appspot.com',
          }),
        ),
      /운영 Storage/,
    );
  });
});

describe('회차 E2E fixture manifest 계약', () => {
  it('chromium과 mobile의 모든 문서·객체·계정을 분리한다', () => {
    const chromium = buildFixtureManifest({ runId, project: 'chromium', accounts });
    const mobile = buildFixtureManifest({
      runId,
      project: 'mobile',
      accounts: {
        consumer: { email: 'consumer-mobile@example.test', passwordHash: 'hash-consumer-mobile' },
        seller: { email: 'seller-mobile@example.test', passwordHash: 'hash-seller-mobile' },
        driver: { email: 'driver-mobile@example.test', passwordHash: 'hash-driver-mobile' },
      },
    });
    const chromiumPaths = new Set(chromium.documents.map(({ path }) => path));
    const mobilePaths = new Set(mobile.documents.map(({ path }) => path));
    assert.equal([...chromiumPaths].some((docPath) => mobilePaths.has(docPath)), false);
    assert.notEqual(chromium.storeId, mobile.storeId);
    assert.notDeepEqual(chromium.accountEmails, mobile.accountEmails);
  });

  it('배송 시간대는 언제 만들어도 한국 시각 같은 날 09~18시이고 경매 뒤다', () => {
    try {
      for (const now of [
        '2026-12-25T00:01:00+09:00',
        '2026-12-25T14:59:00+09:00',
        '2026-12-25T15:01:00+09:00',
        '2026-12-25T23:59:00+09:00',
      ]) {
        mock.timers.enable({ apis: ['Date'], now: new Date(now) });
        const manifest = buildFixtureManifest({ runId, project: 'chromium', accounts });
        mock.timers.reset();
        const rounds = manifest.documents.filter(({ path: docPath }) =>
          docPath.startsWith('saleRounds/'),
        );
        assert.ok(rounds.length > 0);
        for (const { path: docPath, data } of rounds) {
          const seoul = (value) => new Date(Date.parse(value) + 9 * 60 * 60 * 1000).toISOString();
          const start = seoul(data.schedule.deliveryStartAt);
          const end = seoul(data.schedule.deliveryEndAt);
          assert.equal(start.slice(0, 10), end.slice(0, 10), `${docPath} ${now}`);
          assert.equal(start.slice(11, 16), '09:00');
          assert.equal(end.slice(11, 16), '18:00');
          assert.ok(Date.parse(data.schedule.auctionAt) < Date.parse(data.schedule.deliveryStartAt));
        }
      }
    } finally {
      mock.timers.reset();
    }
  });

  it('별도 round_direct store와 회차·상품·계정·주문·사진 metadata를 포함한다', () => {
    const manifest = buildFixtureManifest({ runId, project: 'chromium', accounts });
    const collections = new Set(manifest.documents.map(({ path: docPath }) => docPath.split('/')[0]));
    for (const required of [
      'stores',
      'products',
      'saleRounds',
      'saleRoundItems',
      'users',
      'orders',
      'payments',
      'operationIssues',
      'legalOrderRecords',
      'e2eFixtureRuns',
    ]) {
      assert.ok(collections.has(required), `${required} fixture가 필요합니다.`);
    }
    const store = manifest.documents.find(({ path: docPath }) => docPath === `stores/${manifest.storeId}`);
    assert.equal(store.data.salesMode, 'round_direct');
    assert.notEqual(manifest.storeId, '80189070-2c3d-45f2-bc11-68a870b13951');

    const roundItem = manifest.documents.find(({ path: docPath }) =>
      docPath.endsWith('-round-open-item-1'),
    );
    assert.equal(roundItem.data.productImageUrlSnapshot, 'https://placehold.co/600x600.jpg');
    assert.equal('imageUrlSnapshot' in roundItem.data, false);

    const heldOrder = manifest.documents.find(({ path: docPath }) =>
      docPath.endsWith('-round-direct-order-held'),
    );
    assert.equal(heldOrder.data.deliveryMethod, 'direct');
    assert.equal(heldOrder.data.saleType, 'normal');
    assert.equal(heldOrder.data.deliveryFee, 0);
    assert.equal(heldOrder.data.orderItems.length, 2);
    assert.equal(heldOrder.data.deliveryHold.customerResponsible, true);
    assert.equal(typeof heldOrder.data.deliveryHold.reasonMessage, 'string');
    assert.match(heldOrder.data.orderNumber, /^\d{8}-\d{6}$/);
    assert.equal(
      manifest.generatedDocuments.filter((entry) => entry.kind === 'refreshToken').length,
      3,
    );
    assert.equal(
      manifest.generatedDocuments.filter((entry) => entry.kind === 'deliveryPhoto').length,
      1,
    );
    assert.equal(manifest.generatedStorageObjects.length, 1);
    assert.deepEqual(manifest.ownership.IMMUTABLE_BASELINE.storageObjects, []);
    assert.equal(
      manifest.ownership.RUN_OWNED_MUTABLE.documents.length,
      manifest.documents.length,
    );
    assert.deepEqual(manifest.ownership.RUN_OWNED_MUTABLE.storageObjects, manifest.storageObjects);
    assert.deepEqual(
      manifest.ownership.SPEC_OWNED_TEMPORARY.documents,
      manifest.generatedDocuments.map(({ path }) => path),
    );
    assert.deepEqual(
      manifest.ownership.SPEC_OWNED_TEMPORARY.storageObjects,
      manifest.generatedStorageObjects,
    );
  });

  it('품절·자동 취소·판매자 회차 운영 시나리오 데이터가 서버 판정과 맞는다', () => {
    const manifest = buildFixtureManifest({ runId, project: 'chromium', accounts });
    const doc = (suffix) =>
      manifest.documents.find(({ path: docPath }) => docPath.endsWith(`/${manifest.namespace}-${suffix}`))
        ?.data;
    const ordersInRound = (roundSuffix) =>
      manifest.documents
        .filter(({ path: docPath }) => docPath.startsWith('orders/'))
        .map(({ data }) => data)
        .filter((order) => order.roundId === `${manifest.namespace}-${roundSuffix}`);

    // 공개 조회 품절 판정: ACTIVE이고 결제 중+확정 수량이 상품별 한도에 닿음.
    const soldOut = doc('round-open-item-soldout');
    assert.equal(soldOut.status, 'ACTIVE');
    assert.ok(soldOut.reservedQuantity + soldOut.orderedQuantity >= soldOut.saleLimitQuantity);
    assert.equal(doc('product-soldout').isActive, true);

    // 자동 취소 주문은 결제 기록 없이 내부 사유 코드만 갖는다.
    const timeout = doc('round-direct-order-cancelled-timeout');
    assert.equal(timeout.status, 'CANCELLED');
    assert.equal(timeout.cancelReason, 'timeout');
    assert.equal(
      manifest.documents.some(({ path: docPath }) =>
        docPath === `payments/${manifest.namespace}-round-direct-order-cancelled-timeout`),
      false,
    );

    // 일괄 준비 시작: 기사 배정 전 결제 완료 2건, 구매 목록 수량·배송지 수가 주문과 같다.
    const bulkOrders = ordersInRound('seller-round-bulk-prepare');
    assert.deepEqual(bulkOrders.map((order) => order.status), ['ACCEPTED', 'ACCEPTED']);
    assert.ok(bulkOrders.every((order) => order.driverId === null));
    const bulkRound = doc('seller-round-bulk-prepare');
    assert.equal(bulkRound.status, 'CLOSED');
    assert.equal(bulkRound.counters.orderedDeliveryAddresses, bulkOrders.length);
    const bulkQuantity = bulkOrders.reduce(
      (sum, order) => sum + order.orderItems.reduce((total, item) => total + item.quantity, 0),
      0,
    );
    assert.equal(bulkRound.counters.orderedItemQuantity, bulkQuantity);
    assert.equal(
      doc('seller-round-bulk-prepare-item-1').orderedQuantity +
        doc('seller-round-bulk-prepare-item-2').orderedQuantity,
      bulkQuantity,
    );

    // 보류 해소·판매자 보류: 회차 보류 건수가 보류 주문 수와 같아야 서버 집계가 어긋나지 않는다.
    for (const [roundSuffix, status] of [
      ['seller-round-hold-release', 'DELIVERY_HELD'],
      ['seller-round-hold-preparing', 'PREPARING'],
    ]) {
      const orders = ordersInRound(roundSuffix);
      assert.deepEqual(orders.map((order) => order.status), [status]);
      assert.equal(orders[0].driverId, null);
      assert.equal(
        doc(roundSuffix).counters.heldOrderCount,
        orders.filter((order) => order.status === 'DELIVERY_HELD').length,
      );
    }
    const freeHold = ordersInRound('seller-round-hold-release')[0].deliveryHold;
    assert.equal(freeHold.reasonCode, 'WEATHER');
    assert.equal(freeHold.customerResponsible, false);
    assert.equal(freeHold.redeliveryFee, null);
    assert.equal(typeof freeHold.nextDeliveryAt, 'string');
  });

  it('상품마다 판매자 상품 목록이 정렬에 쓰는 생성·수정 시각을 둔다', () => {
    const manifest = buildFixtureManifest({ runId, project: 'chromium', accounts });
    const products = manifest.documents.filter(({ path: docPath }) => docPath.startsWith('products/'));
    assert.equal(products.length, 4);
    for (const { path: docPath, data } of products) {
      for (const field of ['createdAt', 'updatedAt']) {
        assert.equal(typeof data[field], 'string', `${docPath} ${field}`);
        assert.equal(new Date(data[field]).toISOString(), data[field], `${docPath} ${field}`);
      }
    }
  });
});

describe('회차 E2E fixture seed·verify·cleanup 계약', () => {
  it('같은 manifest seed를 반복해도 동일하고 verify가 통과한다', async () => {
    const manifest = buildFixtureManifest({ runId, project: 'chromium', accounts });
    const adapter = memoryAdapter();
    await seedFixture(adapter, manifest);
    await seedFixture(adapter, manifest);
    const result = await verifyFixture(adapter, manifest);
    assert.equal(result.ready, true);
    assert.equal(result.missingDocuments.length, 0);
    assert.equal(result.missingObjects.length, 0);
  });

  it('부분 seed 실패 시 이미 생성한 manifest 범위만 cleanup한다', async () => {
    const manifest = buildFixtureManifest({ runId, project: 'chromium', accounts });
    const adapter = memoryAdapter({ failAfter: 3 });
    adapter.docs.set('stores/unrelated', { keep: true });
    await assert.rejects(seedFixture(adapter, manifest), /부분 seed 실패/);
    assert.deepEqual(adapter.docs.get('stores/unrelated'), { keep: true });
    for (const { path: docPath } of manifest.documents) {
      assert.equal(adapter.docs.has(docPath), false);
    }
  });

  it('cleanup은 manifest의 정확한 문서와 Storage 객체만 삭제하고 결과를 검증한다', async () => {
    const manifest = buildFixtureManifest({ runId, project: 'chromium', accounts });
    const adapter = memoryAdapter();
    await seedFixture(adapter, manifest);
    const generatedDocument = manifest.generatedDocuments[0];
    adapter.docs.set(generatedDocument.path, { ...generatedDocument.identity });
    const refreshTokenDocument = manifest.generatedDocuments.find(
      (entry) => entry.kind === 'refreshToken',
    );
    adapter.docs.set(refreshTokenDocument.path, { token: 'runtime-token-placeholder' });
    adapter.docs.set('stores/unrelated', { keep: true });
    adapter.objects.set(manifest.generatedStorageObjects[0], Buffer.from('generated-jpeg'));
    adapter.objects.set('e2e/round-direct/other-run/keep.jpg', Buffer.from('keep'));
    await cleanupFixture(adapter, manifest);
    const result = await verifyFixture(adapter, manifest, { expectAbsent: true });
    assert.equal(result.ready, true);
    assert.deepEqual(adapter.docs.get('stores/unrelated'), { keep: true });
    assert.equal(adapter.objects.has('e2e/round-direct/other-run/keep.jpg'), true);
    assert.deepEqual(
      adapter.deletedObjects,
      [...manifest.storageObjects, ...manifest.generatedStorageObjects],
    );
    assert.equal(adapter.docs.has(generatedDocument.path), false);
    assert.equal(adapter.docs.has(refreshTokenDocument.path), false);
  });
});

describe('화면 시험이 만든 주문의 cleanup 계약', () => {
  it('이번 가게의 새 주문과 딸린 기록만 지우고 남으면 준비되지 않은 것으로 본다', async () => {
    const manifest = buildFixtureManifest({ runId, project: 'chromium', accounts });
    const adapter = memoryAdapter();
    await seedFixture(adapter, manifest);
    const created = {
      'orders/new-order': { storeId: manifest.storeId, reservationId: 'hold-1' },
      'checkoutReservations/hold-1': { orderId: 'new-order' },
      'payments/new-order': { orderId: 'new-order' },
      'notifications/notice-1': { orderId: 'new-order' },
      'notificationDeliveries/delivery-1': { orderId: 'new-order' },
      'legalOrderRecords/legal-1': { orderId: 'new-order' },
    };
    const unrelated = {
      'orders/other-order': { storeId: 'other-store', reservationId: 'hold-2' },
      'checkoutReservations/hold-2': { orderId: 'other-order' },
      'payments/other-order': { orderId: 'other-order' },
      'orderCounters/20270117': { value: 3 },
    };
    for (const [docPath, data] of Object.entries({ ...created, ...unrelated })) {
      adapter.docs.set(docPath, data);
    }

    const before = await verifyFixture(adapter, manifest, { expectAbsent: true });
    assert.ok(before.remainingDocuments.includes('orders/new-order'));
    await cleanupFixture(adapter, manifest);
    const after = await verifyFixture(adapter, manifest, { expectAbsent: true });
    assert.equal(after.ready, true);
    for (const docPath of Object.keys(created)) assert.equal(adapter.docs.has(docPath), false);
    for (const docPath of Object.keys(unrelated)) assert.equal(adapter.docs.has(docPath), true);
  });
});

describe('시드 주문에 딸려 생긴 기록의 cleanup 계약', () => {
  it('이번 실행의 시드 주문 기록만 지우고 남으면 준비되지 않은 것으로 본다', async () => {
    const manifest = buildFixtureManifest({ runId, project: 'chromium', accounts });
    const adapter = memoryAdapter();
    await seedFixture(adapter, manifest);
    const orderId = `${manifest.namespace}-driver-round-direct-start-preparing`;
    assert.ok(adapter.docs.has(`orders/${orderId}`));
    const mobileOrderId = orderId.replace('-chromium-', '-mobile-');
    const own = {
      'notifications/notice-1': { orderId, userId: manifest.storeId },
      'notificationDeliveries/delivery-1': { orderId },
      [`settlements/${orderId}`]: { orderId, storeId: manifest.storeId },
    };
    const unrelated = {
      'notifications/notice-2': { orderId: mobileOrderId },
      'notifications/notice-3': { orderId: null },
      'notificationDeliveries/delivery-2': { orderId: 'other-order' },
      'settlements/other-order': { orderId: 'other-order', storeId: 'other-store' },
      // 이번 실행 주문을 가리켜도 다른 가게의 정산이면 건드리지 않는다.
      'settlements/mismatch': { orderId, storeId: 'other-store' },
    };
    for (const [docPath, data] of Object.entries({ ...own, ...unrelated })) {
      adapter.docs.set(docPath, data);
    }

    const before = await verifyFixture(adapter, manifest, { expectAbsent: true });
    for (const docPath of Object.keys(own)) assert.ok(before.remainingDocuments.includes(docPath));
    await cleanupFixture(adapter, manifest);
    const after = await verifyFixture(adapter, manifest, { expectAbsent: true });
    assert.equal(after.ready, true);
    for (const docPath of Object.keys(own)) assert.equal(adapter.docs.has(docPath), false, docPath);
    for (const docPath of Object.keys(unrelated)) assert.equal(adapter.docs.has(docPath), true, docPath);
  });
});

describe('generic Preview fixture manifest 계약', () => {
  const genericAccounts = {
    consumer: { email: 'consumer-generic@example.test', passwordHash: 'hash-consumer' },
    seller: { email: 'seller-generic@example.test', passwordHash: 'hash-seller' },
  };

  it('products·groupProductConfig·orders·dailyCaps·users를 run namespace로 묶는다', () => {
    const manifest = buildGenericPreviewFixtureManifest({
      runId: 'generic-run-001',
      accounts: genericAccounts,
    });
    const collections = new Set(manifest.documents.map(({ path }) => path.split('/')[0]));
    for (const required of [
      'products',
      'groupProductConfig',
      'orders',
      'dailyCaps',
      'users',
    ]) {
      assert.ok(collections.has(required), `${required} fixture가 필요합니다.`);
    }
    assert.equal(manifest.fixtureKind, 'generic-preview');
    assert.equal(manifest.storageObjects.length, 0);
    assert.equal(manifest.generatedStorageObjects.length, 0);
    assert.equal(manifest.generatedDocuments.length, 2);
    assert.ok(manifest.documents.every(({ data }) => data._e2e.runId === 'generic-run-001'));
    assert.equal(manifest.ownership.IMMUTABLE_BASELINE.documents.length, 0);
    assert.equal(manifest.ownership.IMMUTABLE_BASELINE.storageObjects.length, 0);
    assert.equal(
      manifest.ownership.RUN_OWNED_MUTABLE.documents.length,
      manifest.documents.length,
    );
    assert.deepEqual(
      manifest.ownership.SPEC_OWNED_TEMPORARY.documents,
      manifest.generatedDocuments.map(({ path }) => path),
    );
  });

  it('persisted manifest에는 password hash 같은 credential material을 저장하지 않는다', () => {
    const manifest = buildGenericPreviewFixtureManifest({
      runId: 'generic-run-001',
      accounts: genericAccounts,
    });
    const persisted = redactPersistedManifest(manifest);
    assert.ok(manifest.documents.some(({ data }) => typeof data.passwordHash === 'string'));
    assert.equal(
      persisted.documents.some(({ data }) => Object.hasOwn(data, 'passwordHash')),
      false,
    );
  });

  it('generic Preview도 명시적 비운영 활성화와 서비스 계정 target 대조를 요구한다', () => {
    assert.deepEqual(
      validateFixtureEnvironment(
        validEnvironment({
          ROUND_DIRECT_E2E_ENABLED: undefined,
          PREVIEW_E2E_HARNESS_ENABLED: 'true',
          FIREBASE_SERVICE_ACCOUNT_JSON: JSON.stringify({ project_id: 'green-staging-74557' }),
        }),
        { requireServiceAccount: true },
      ),
      {
        runId,
        projectId: 'green-staging-74557',
        storageBucket: 'green-staging-74557-e2e.appspot.com',
        storagePrefix: `e2e/round-direct/${runId}/`,
      },
    );
    assert.throws(
      () =>
        validateFixtureEnvironment(
          validEnvironment({
            ROUND_DIRECT_E2E_ENABLED: undefined,
            PREVIEW_E2E_HARNESS_ENABLED: 'true',
            FIREBASE_SERVICE_ACCOUNT_JSON: JSON.stringify({ project_id: 'green-e4fe3' }),
          }),
          { requireServiceAccount: true },
        ),
      /운영 Firebase/,
    );
  });
});
