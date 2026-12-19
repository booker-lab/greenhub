import { readFile } from 'node:fs/promises';
import { after, before, test } from 'node:test';
import {
  assertFails,
  assertSucceeds,
  initializeTestEnvironment,
} from '@firebase/rules-unit-testing';
import { deleteDoc, doc, setDoc, Timestamp, updateDoc } from 'firebase/firestore';

const PROJECT_ID = 'demo-greenhub';
const BUCKET_URL = `gs://${PROJECT_ID}.appspot.com`;
const FIVE_MIB = 5 * 1024 * 1024;
const TWO_MIB = 2 * 1024 * 1024;
const CREATED_LEGACY_PHOTO_SUFFIX = String(Date.now());

let testEnvironment;

function emulatorConfig(rules) {
  const [host, rawPort] = (process.env.FIREBASE_STORAGE_EMULATOR_HOST ?? '127.0.0.1:9199').split(
    ':',
  );
  return {
    rules,
    host,
    port: Number(rawPort),
  };
}

function firestoreEmulatorConfig(rules) {
  const [host, rawPort] = (process.env.FIRESTORE_EMULATOR_HOST ?? '127.0.0.1:8080').split(':');
  return {
    rules,
    host,
    port: Number(rawPort),
  };
}

function storageFor(uid, claims) {
  const context = uid
    ? testEnvironment.authenticatedContext(uid, claims)
    : testEnvironment.unauthenticatedContext();
  return context.storage(BUCKET_URL);
}

function actorStorages() {
  return [
    ['인증 없음', storageFor()],
    ['일반 사용자', storageFor('user-1', { role: 'consumer' })],
    ['판매자', storageFor('seller-1', { role: 'seller', storeId: 'store-1' })],
    ['다른 판매자', storageFor('seller-2', { role: 'seller', storeId: 'store-2' })],
    ['기사', storageFor('driver-1', { role: 'driver', driverApproved: true })],
    ['다른 기사', storageFor('driver-2', { role: 'driver', driverApproved: true })],
    ['관리자', storageFor('admin-1', { role: 'admin' })],
  ];
}

function content(size = 16) {
  return new Uint8Array(size).fill(1);
}

function objectRef(storage, path) {
  return storage.ref(path);
}

function upload(storage, path, contentType, size = 16) {
  return objectRef(storage, path).put(content(size), { contentType });
}

async function seedFixtures() {
  await testEnvironment.withSecurityRulesDisabled(async (context) => {
    const storage = context.storage(BUCKET_URL);
    const firestore = context.firestore();
    await Promise.all([
      firestore.collection('orders').doc('order-legacy').set({
        driverId: 'driver-1',
        deliveryMethod: 'hub',
        status: 'DELIVERING',
      }),
      firestore.collection('orders').doc('order_legacy').set({
        driverId: 'driver-1',
        deliveryMethod: 'hub',
        status: 'DELIVERING',
      }),
      firestore.collection('users').doc('seller-1').set({
        role: 'seller',
        storeId: 'store-1',
        suspended: false,
      }),
      firestore.collection('users').doc('seller-2').set({
        role: 'seller',
        storeId: 'store-2',
        suspended: false,
      }),
      firestore.collection('users').doc('seller-role-lifecycle').set({
        role: 'seller',
        storeId: 'store-lc-role',
        suspended: false,
      }),
      firestore.collection('users').doc('seller-store-lifecycle').set({
        role: 'seller',
        storeId: 'store-lc-store',
        suspended: false,
      }),
      firestore.collection('users').doc('seller-suspended-lifecycle').set({
        role: 'seller',
        storeId: 'store-lc-suspended',
        suspended: false,
      }),
      firestore.collection('users').doc('seller-orphan').set({
        role: 'seller',
        storeId: 'store-1',
        suspended: false,
      }),
      firestore.collection('stores').doc('store-1').set({ ownerId: 'seller-1' }),
      firestore.collection('stores').doc('store-2').set({ ownerId: 'seller-2' }),
      firestore.collection('stores').doc('store-lc-role').set({
        ownerId: 'seller-role-lifecycle',
      }),
      firestore.collection('stores').doc('store-lc-store').set({
        ownerId: 'seller-store-lifecycle',
      }),
      firestore.collection('stores').doc('store-lc-suspended').set({
        ownerId: 'seller-suspended-lifecycle',
      }),
      firestore.collection('users').doc('admin-1').set({
        role: 'admin',
        suspended: false,
      }),
      firestore.collection('users').doc('admin-role-lifecycle').set({
        role: 'admin',
        suspended: false,
      }),
      firestore.collection('users').doc('admin-suspended-lifecycle').set({
        role: 'admin',
        suspended: false,
      }),
      firestore.collection('users').doc('driver-1').set({
        role: 'driver',
        driverApproved: true,
        suspended: false,
      }),
      firestore.collection('users').doc('driver-2').set({
        role: 'driver',
        driverApproved: true,
        suspended: false,
      }),
      firestore.collection('users').doc('driver-lifecycle').set({
        role: 'driver',
        driverApproved: true,
        suspended: false,
      }),
      firestore.collection('orders').doc('order-legacy-delivered').set({
        driverId: 'driver-1',
        deliveryMethod: 'hub',
        status: 'DELIVERED',
      }),
      firestore.collection('orders').doc('order-legacy-direct').set({
        driverId: 'driver-1',
        deliveryMethod: 'direct',
        status: 'DELIVERING',
      }),
      firestore.collection('orders').doc('order-driver-lifecycle').set({
        driverId: 'driver-lifecycle',
        deliveryMethod: 'hub',
        status: 'DELIVERING',
      }),
      upload(storage, 'deliveryPhotos/order-1/private-photo.jpg', 'image/jpeg'),
      upload(storage, 'reviewPhotos/order-1_product-1/private-review-photo.jpg', 'image/jpeg'),
      upload(storage, 'deliveryPhotos/order-legacy_1721433600000.jpg', 'image/jpeg'),
      upload(storage, 'deliveryPhotos/order_legacy_1721433600000.jpg', 'image/jpeg'),
      upload(storage, 'deliveryPhotos/order-driver-lifecycle_1721433600000.jpg', 'image/jpeg'),
      upload(storage, 'products/store-1/public-product.jpg', 'image/jpeg'),
      upload(storage, 'products/store-1/product-update.jpg', 'image/jpeg'),
      upload(storage, 'products/store-1/product-delete.jpg', 'image/jpeg'),
      upload(storage, 'banners/main_hero/public-banner.png', 'image/png'),
      upload(storage, 'banners/main_hero/banner-update.png', 'image/png'),
      upload(storage, 'banners/main_hero/banner-delete.png', 'image/png'),
      upload(storage, 'logos/seller-1_1721433600000', 'image/webp'),
      upload(storage, 'logos/seller-1_1721433600001', 'image/png'),
      upload(storage, 'logos/seller-1_1721433600002', 'image/jpeg'),
      upload(storage, 'deliveryPhotos/order-legacy-direct_1721433600000.jpg', 'image/jpeg'),
      upload(storage, 'deliveryPhotos/order-missing_1721433600000.jpg', 'image/jpeg'),
      upload(storage, 'unknown/seeded.jpg', 'image/jpeg'),
      upload(storage, 'users/user-1/profile.jpg', 'image/jpeg'),
      upload(storage, 'root-level.jpg', 'image/jpeg'),
    ]);
  });
}

before(async () => {
  const [storageRules, firestoreRules] = await Promise.all([
    readFile(new URL('../../storage.rules', import.meta.url), 'utf8'),
    readFile(new URL('../../firestore.rules', import.meta.url), 'utf8'),
  ]);
  testEnvironment = await initializeTestEnvironment({
    projectId: PROJECT_ID,
    firestore: firestoreEmulatorConfig(firestoreRules),
    storage: emulatorConfig(storageRules),
  });
  await testEnvironment.clearFirestore();
  await testEnvironment.clearStorage();
  await seedFixtures();
});

after(async () => {
  await testEnvironment?.cleanup();
});

test('회차 직배송 사진은 모든 클라이언트의 직접 읽기·생성·수정·삭제를 거부한다', async () => {
  for (const [actor, storage] of actorStorages()) {
    const existing = objectRef(storage, 'deliveryPhotos/order-1/private-photo.jpg');

    await assertFails(existing.getMetadata());
    await assertFails(
      upload(
        storage,
        `deliveryPhotos/order-1/created-${encodeURIComponent(actor)}.jpg`,
        'image/jpeg',
      ),
    );
    await assertFails(existing.put(content(), { contentType: 'image/jpeg' }));
    await assertFails(existing.delete());
  }
});

test('회차 직배송 사진 주문 폴더와 상위 폴더 목록 조회는 모든 클라이언트에서 거부한다', async () => {
  for (const [, storage] of actorStorages()) {
    await assertFails(objectRef(storage, 'deliveryPhotos/order-1').listAll());
    await assertFails(objectRef(storage, 'deliveryPhotos').listAll());
  }
});

test('후기 사진은 쓴 고객·판매자·관리자를 포함한 모든 클라이언트의 직접 읽기·생성·수정·삭제를 거부한다', async () => {
  for (const [actor, storage] of actorStorages()) {
    const existing = objectRef(storage, 'reviewPhotos/order-1_product-1/private-review-photo.jpg');

    await assertFails(existing.getMetadata());
    await assertFails(existing.getDownloadURL());
    await assertFails(
      upload(
        storage,
        `reviewPhotos/order-1_product-1/created-${encodeURIComponent(actor)}.jpg`,
        'image/jpeg',
      ),
    );
    await assertFails(existing.put(content(), { contentType: 'image/jpeg' }));
    await assertFails(existing.delete());
  }
});

test('후기 사진 폴더와 상위 폴더 목록 조회는 모든 클라이언트에서 거부한다', async () => {
  for (const [, storage] of actorStorages()) {
    await assertFails(objectRef(storage, 'reviewPhotos/order-1_product-1').listAll());
    await assertFails(objectRef(storage, 'reviewPhotos').listAll());
  }
});

test('상품 이미지 기존 객체는 비소유 판매자·소비자·기사·익명이 덮어쓰거나 삭제할 수 없다', async () => {
  for (const storage of [
    storageFor(),
    storageFor('user-1', { role: 'consumer' }),
    storageFor('seller-2', { role: 'seller', storeId: 'store-2' }),
    storageFor('driver-1', { role: 'driver', driverApproved: true }),
  ]) {
    const existing = objectRef(storage, 'products/store-1/public-product.jpg');

    await assertFails(existing.put(content(), { contentType: 'image/jpeg' }));
    await assertFails(existing.updateMetadata({ contentType: 'image/jpeg' }));
    await assertFails(existing.delete());
  }
});

test('상품 이미지는 소유 판매자 토큰의 storeId와 다른 매장 경로를 거부한다', async () => {
  const seller = storageFor('seller-1', { role: 'seller', storeId: 'store-1' });
  // token storeId를 다른 매장으로 위조해도 users/stores 소유 기준이 맞지 않으면 거부한다.
  const forgedClaim = storageFor('seller-1', { role: 'seller', storeId: 'store-2' });

  await assertFails(upload(seller, 'products/store-2/cross-store.jpg', 'image/jpeg'));
  await assertFails(upload(forgedClaim, 'products/store-2/forged-claim.jpg', 'image/jpeg'));
});

test('상품 이미지는 공개 읽기를 유지하고 소유 판매자와 관리자만 변경한다', async () => {
  const publicStorage = storageFor();
  const seller = storageFor('seller-1', { role: 'seller', storeId: 'store-1' });
  const admin = storageFor('admin-1', { role: 'admin' });

  await assertSucceeds(
    objectRef(publicStorage, 'products/store-1/public-product.jpg').getMetadata(),
  );
  await assertSucceeds(upload(seller, 'products/store-1/new-product.jpg', 'image/jpeg'));
  await assertSucceeds(upload(admin, 'products/store-2/admin-product.jpg', 'image/jpeg'));
  await assertSucceeds(
    objectRef(seller, 'products/store-1/product-update.jpg').updateMetadata({
      contentType: 'image/jpeg',
    }),
  );
  await assertSucceeds(objectRef(seller, 'products/store-1/product-delete.jpg').delete());
});

test('상품 이미지는 인증·storeId 소유권·역할을 모두 검증한다', async () => {
  const deniedActors = [
    storageFor(),
    storageFor('user-1', { role: 'consumer' }),
    storageFor('seller-2', { role: 'seller', storeId: 'store-2' }),
    storageFor('driver-1', { role: 'driver' }),
  ];

  for (const storage of deniedActors) {
    await assertFails(upload(storage, 'products/store-1/forbidden-product.jpg', 'image/jpeg'));
  }
});

test('상품 이미지 변경은 stores.ownerId가 현재 판매자와 일치해야 한다', async () => {
  // seller-orphan: token storeId와 users storeId는 store-1이지만
  // stores/store-1.ownerId는 seller-1이다.
  const orphan = storageFor('seller-orphan', { role: 'seller', storeId: 'store-1' });

  await assertFails(upload(orphan, 'products/store-1/orphan-product.jpg', 'image/jpeg'));
  await assertFails(
    objectRef(orphan, 'products/store-1/public-product.jpg').put(content(), {
      contentType: 'image/jpeg',
    }),
  );
  await assertFails(
    objectRef(orphan, 'products/store-1/public-product.jpg').updateMetadata({
      contentType: 'image/jpeg',
    }),
  );
  await assertFails(objectRef(orphan, 'products/store-1/public-product.jpg').delete());
  // 매장 문서가 없는 storeId도 소유를 증명할 수 없으므로 거부한다.
  await assertFails(
    upload(
      storageFor('seller-orphan', { role: 'seller', storeId: 'store-missing' }),
      'products/store-missing/orphan-product.jpg',
      'image/jpeg',
    ),
  );
});

test('공개 이미지 경로는 단건 조회만 허용하고 목록 조회를 거부한다', async () => {
  for (const [, storage] of actorStorages()) {
    await assertSucceeds(objectRef(storage, 'products/store-1/public-product.jpg').getMetadata());
    await assertSucceeds(objectRef(storage, 'banners/main_hero/public-banner.png').getMetadata());
    await assertSucceeds(objectRef(storage, 'logos/seller-1_1721433600000').getMetadata());

    await assertFails(objectRef(storage, 'products/store-1').listAll());
    await assertFails(objectRef(storage, 'banners/main_hero').listAll());
    await assertFails(objectRef(storage, 'logos').listAll());
  }
});

test('상품 이미지는 5MiB 이하의 실제 허용 contentType만 받고 중첩 경로를 거부한다', async () => {
  const seller = storageFor('seller-1', { role: 'seller', storeId: 'store-1' });

  await assertSucceeds(
    upload(seller, 'products/store-1/extension-is-not-trusted.txt', 'image/jpeg'),
  );
  await assertFails(upload(seller, 'products/store-1/oversized.jpg', 'image/jpeg', FIVE_MIB + 1));
  await assertFails(upload(seller, 'products/store-1/vector.svg', 'image/svg+xml'));
  await assertFails(upload(seller, 'products/store-1/nested/product.jpg', 'image/jpeg'));
});

test('배너 이미지는 공개 읽기를 유지하고 관리자만 생성·수정·삭제한다', async () => {
  const publicStorage = storageFor();
  const admin = storageFor('admin-1', { role: 'admin' });
  const seller = storageFor('seller-1', { role: 'seller', storeId: 'store-1' });

  await assertSucceeds(
    objectRef(publicStorage, 'banners/main_hero/public-banner.png').getMetadata(),
  );
  await assertSucceeds(upload(admin, 'banners/main_hero/admin-banner.jpg', 'image/jpeg'));
  await assertSucceeds(
    objectRef(admin, 'banners/main_hero/banner-update.png').updateMetadata({
      contentType: 'image/jpeg',
    }),
  );
  await assertSucceeds(objectRef(admin, 'banners/main_hero/banner-delete.png').delete());
  await assertFails(upload(seller, 'banners/main_hero/seller-banner.jpg', 'image/jpeg'));
});

test('배너 이미지는 관리자가 아닌 모든 클라이언트의 생성·덮어쓰기·삭제를 거부한다', async () => {
  for (const [actor, storage] of actorStorages()) {
    if (actor === '관리자') continue;
    const existing = objectRef(storage, 'banners/main_hero/public-banner.png');

    await assertFails(
      upload(storage, `banners/main_hero/created-${encodeURIComponent(actor)}.jpg`, 'image/jpeg'),
    );
    await assertFails(existing.put(content(), { contentType: 'image/jpeg' }));
    await assertFails(existing.updateMetadata({ contentType: 'image/jpeg' }));
    await assertFails(existing.delete());
  }
});

test('배너 이미지는 5MiB 이하의 허용 contentType과 고정 경로만 받는다', async () => {
  const admin = storageFor('admin-1', { role: 'admin' });

  await assertFails(upload(admin, 'banners/main_hero/oversized.jpg', 'image/jpeg', FIVE_MIB + 1));
  await assertFails(upload(admin, 'banners/main_hero/vector.svg', 'image/svg+xml'));
  await assertFails(upload(admin, 'banners/other/banner.jpg', 'image/jpeg'));
});

test('상점 로고는 공개 읽기를 유지하고 판매자 본인 이름의 객체만 변경한다', async () => {
  const publicStorage = storageFor();
  const seller = storageFor('seller-1', { role: 'seller', storeId: 'store-1' });

  await assertSucceeds(objectRef(publicStorage, 'logos/seller-1_1721433600000').getMetadata());
  await assertSucceeds(upload(seller, 'logos/seller-1_1721433600010', 'image/jpeg'));
  await assertSucceeds(
    objectRef(seller, 'logos/seller-1_1721433600001').updateMetadata({
      contentType: 'image/jpeg',
    }),
  );
  await assertSucceeds(objectRef(seller, 'logos/seller-1_1721433600002').delete());
});

test('상점 로고는 잘못된 소유자·역할·크기·contentType·경로를 거부한다', async () => {
  const seller = storageFor('seller-1', { role: 'seller', storeId: 'store-1' });
  const otherSeller = storageFor('seller-2', { role: 'seller', storeId: 'store-2' });
  const admin = storageFor('admin-1', { role: 'admin' });

  await assertFails(upload(otherSeller, 'logos/seller-1_1721433600011', 'image/jpeg'));
  await assertFails(upload(admin, 'logos/admin-1_1721433600012', 'image/jpeg'));
  await assertFails(upload(seller, 'logos/seller-1_1721433600013', 'image/jpeg', TWO_MIB + 1));
  await assertFails(upload(seller, 'logos/seller-1_1721433600014', 'image/gif'));
  await assertFails(upload(seller, 'logos/seller-1/not-flat.jpg', 'image/jpeg'));
});

test('상점 로고 기존 객체는 다른 판매자·관리자·소비자·기사·익명이 덮어쓰거나 삭제할 수 없다', async () => {
  for (const [actor, storage] of actorStorages()) {
    if (actor === '판매자') continue;
    const existing = objectRef(storage, 'logos/seller-1_1721433600000');

    await assertFails(existing.put(content(), { contentType: 'image/jpeg' }));
    await assertFails(existing.updateMetadata({ contentType: 'image/jpeg' }));
    await assertFails(existing.delete());
  }
  // 소유자 uid 형식이 맞아도 seller role이 아니면 본인 이름 로고를 만들 수 없다.
  await assertFails(
    upload(storageFor('user-1', { role: 'consumer' }), 'logos/user-1_1721433600020', 'image/jpeg'),
  );
  await assertFails(upload(storageFor(), 'logos/anonymous_1721433600021', 'image/jpeg'));
});

test('legacy 거점 사진은 담당 기사에게만 단건 읽기와 평면 JPEG 생성을 허용한다', async () => {
  const assignedDriver = storageFor('driver-1', { role: 'driver', driverApproved: true });
  const existing = objectRef(assignedDriver, 'deliveryPhotos/order-legacy_1721433600000.jpg');

  await assertSucceeds(existing.getMetadata());
  await assertSucceeds(
    upload(
      assignedDriver,
      `deliveryPhotos/order-legacy_${CREATED_LEGACY_PHOTO_SUFFIX}.jpg`,
      'image/jpeg',
    ),
  );
  await assertSucceeds(
    objectRef(assignedDriver, 'deliveryPhotos/order_legacy_1721433600000.jpg').getMetadata(),
  );
  await assertSucceeds(
    upload(
      assignedDriver,
      `deliveryPhotos/order_legacy_${CREATED_LEGACY_PHOTO_SUFFIX}.jpg`,
      'image/jpeg',
    ),
  );

  for (const storage of [
    storageFor(),
    storageFor('user-1', { role: 'consumer' }),
    storageFor('seller-1', { role: 'seller', storeId: 'store-1' }),
    storageFor('driver-2', { role: 'driver', driverApproved: true }),
    storageFor('admin-1', { role: 'admin' }),
  ]) {
    await assertFails(
      objectRef(storage, 'deliveryPhotos/order-legacy_1721433600000.jpg').getMetadata(),
    );
    await assertFails(
      upload(storage, 'deliveryPhotos/order-legacy_1721433600011.jpg', 'image/jpeg'),
    );
    await assertFails(
      objectRef(storage, 'deliveryPhotos/order_legacy_1721433600000.jpg').getMetadata(),
    );
  }
});

test('legacy 평면 경로 목록 조회는 담당 기사를 포함한 모든 클라이언트에서 거부한다', async () => {
  for (const storage of [
    storageFor('driver-1', { role: 'driver', driverApproved: true }),
    storageFor('driver-2', { role: 'driver', driverApproved: true }),
  ]) {
    await assertFails(objectRef(storage, 'deliveryPhotos').listAll());
  }
});

test('legacy 거점 사진은 수정·삭제와 잘못된 경로·크기·contentType을 거부한다', async () => {
  const driver = storageFor('driver-1', { role: 'driver', driverApproved: true });
  const existing = objectRef(driver, 'deliveryPhotos/order-legacy_1721433600000.jpg');

  await assertFails(existing.put(content(), { contentType: 'image/jpeg' }));
  await assertFails(existing.delete());
  await assertFails(upload(driver, 'deliveryPhotos/not-a-legacy-name.jpg', 'image/jpeg'));
  await assertFails(upload(driver, 'deliveryPhotos/order-legacy_1721433600012.jpg', 'image/png'));
  await assertFails(
    upload(driver, 'deliveryPhotos/order-legacy_1721433600013.jpg', 'image/jpeg', FIVE_MIB + 1),
  );
});

test('legacy 거점 사진은 배송 중이 아닌 주문·거점이 아닌 주문·없는 주문을 거부한다', async () => {
  const driver = storageFor('driver-1', { role: 'driver', driverApproved: true });

  // 배송 완료 주문: 담당 기사라도 새 사진을 만들 수 없다.
  await assertFails(
    upload(driver, 'deliveryPhotos/order-legacy-delivered_1721433600030.jpg', 'image/jpeg'),
  );
  // 거점 배송이 아닌 주문: 담당 기사라도 읽거나 만들 수 없다.
  await assertFails(
    objectRef(driver, 'deliveryPhotos/order-legacy-direct_1721433600000.jpg').getMetadata(),
  );
  await assertFails(
    upload(driver, 'deliveryPhotos/order-legacy-direct_1721433600031.jpg', 'image/jpeg'),
  );
  // 주문 문서가 없으면 담당 관계를 증명할 수 없으므로 거부한다.
  await assertFails(
    objectRef(driver, 'deliveryPhotos/order-missing_1721433600000.jpg').getMetadata(),
  );
  await assertFails(upload(driver, 'deliveryPhotos/order-missing_1721433600032.jpg', 'image/jpeg'));
});

test('정의되지 않은 경로는 모든 역할의 직접 접근을 거부한다', async () => {
  for (const [, storage] of actorStorages()) {
    await assertFails(upload(storage, 'unknown/file.jpg', 'image/jpeg'));
  }
});

test('정의되지 않은 경로의 기존 객체는 모든 역할의 읽기·목록·덮어쓰기·삭제를 거부한다', async () => {
  for (const [, storage] of actorStorages()) {
    for (const path of ['unknown/seeded.jpg', 'users/user-1/profile.jpg', 'root-level.jpg']) {
      const existing = objectRef(storage, path);

      await assertFails(existing.getMetadata());
      await assertFails(existing.getDownloadURL());
      await assertFails(existing.put(content(), { contentType: 'image/jpeg' }));
      await assertFails(existing.delete());
    }
    await assertFails(objectRef(storage, 'unknown').listAll());
    await assertFails(objectRef(storage, 'users/user-1').listAll());
    await assertFails(objectRef(storage, '').listAll());
    await assertFails(upload(storage, 'users/user-1/created.jpg', 'image/jpeg'));
  }
});

test('Storage seller 권한은 현재 role, storeId, suspension을 함께 검증한다', async () => {
  const roleChanged = storageFor('seller-role-lifecycle', {
    role: 'seller',
    storeId: 'store-lc-role',
  });
  const storeChanged = storageFor('seller-store-lifecycle', {
    role: 'seller',
    storeId: 'store-lc-store',
  });
  const suspended = storageFor('seller-suspended-lifecycle', {
    role: 'seller',
    storeId: 'store-lc-suspended',
  });

  await assertSucceeds(
    upload(roleChanged, 'products/store-lc-role/lifecycle-role.jpg', 'image/jpeg'),
  );
  await assertSucceeds(
    upload(storeChanged, 'products/store-lc-store/lifecycle-store.jpg', 'image/jpeg'),
  );
  await assertSucceeds(
    upload(suspended, 'products/store-lc-suspended/lifecycle-suspended.jpg', 'image/jpeg'),
  );

  await testEnvironment.withSecurityRulesDisabled(async (context) => {
    const database = context.firestore();
    await updateDoc(doc(database, 'users', 'seller-role-lifecycle'), { role: 'consumer' });
    await updateDoc(doc(database, 'users', 'seller-store-lifecycle'), { storeId: 'store-2' });
    await updateDoc(doc(database, 'users', 'seller-suspended-lifecycle'), { suspended: true });
  });

  await assertFails(
    upload(roleChanged, 'products/store-lc-role/lifecycle-role-denied.jpg', 'image/jpeg'),
  );
  await assertFails(
    upload(storeChanged, 'products/store-lc-store/lifecycle-store-denied.jpg', 'image/jpeg'),
  );
  await assertFails(
    upload(suspended, 'products/store-lc-suspended/lifecycle-suspended-denied.jpg', 'image/jpeg'),
  );
});

test('Storage admin 권한은 현재 role과 suspension을 함께 검증한다', async () => {
  const roleChanged = storageFor('admin-role-lifecycle', { role: 'admin' });
  const suspended = storageFor('admin-suspended-lifecycle', { role: 'admin' });

  await assertSucceeds(upload(roleChanged, 'banners/main_hero/lifecycle-role.jpg', 'image/jpeg'));
  await assertSucceeds(
    upload(suspended, 'banners/main_hero/lifecycle-suspended.jpg', 'image/jpeg'),
  );

  await testEnvironment.withSecurityRulesDisabled(async (context) => {
    const database = context.firestore();
    await updateDoc(doc(database, 'users', 'admin-role-lifecycle'), { role: 'consumer' });
    await updateDoc(doc(database, 'users', 'admin-suspended-lifecycle'), { suspended: true });
  });

  await assertFails(
    upload(roleChanged, 'banners/main_hero/lifecycle-role-denied.jpg', 'image/jpeg'),
  );
  await assertFails(
    upload(suspended, 'banners/main_hero/lifecycle-suspended-denied.jpg', 'image/jpeg'),
  );
});

test('Storage driver legacy 사진은 현재 승인·정지·role을 함께 검증한다', async () => {
  const driver = storageFor('driver-lifecycle', { role: 'driver', driverApproved: true });

  await assertSucceeds(
    objectRef(driver, 'deliveryPhotos/order-driver-lifecycle_1721433600000.jpg').getMetadata(),
  );

  await testEnvironment.withSecurityRulesDisabled(async (context) => {
    const database = context.firestore();
    await updateDoc(doc(database, 'users', 'driver-lifecycle'), { driverApproved: false });
  });
  await assertFails(
    objectRef(driver, 'deliveryPhotos/order-driver-lifecycle_1721433600000.jpg').getMetadata(),
  );

  await testEnvironment.withSecurityRulesDisabled(async (context) => {
    const database = context.firestore();
    await updateDoc(doc(database, 'users', 'driver-lifecycle'), {
      driverApproved: true,
      suspended: true,
    });
  });
  await assertFails(
    objectRef(driver, 'deliveryPhotos/order-driver-lifecycle_1721433600000.jpg').getMetadata(),
  );

  await testEnvironment.withSecurityRulesDisabled(async (context) => {
    const database = context.firestore();
    await updateDoc(doc(database, 'users', 'driver-lifecycle'), {
      suspended: false,
      role: 'consumer',
    });
  });
  await assertFails(
    objectRef(driver, 'deliveryPhotos/order-driver-lifecycle_1721433600000.jpg').getMetadata(),
  );
});

// RULES-5: Storage도 users.sessionsRevokedAt 이전에 로그인한 Firebase 토큰(auth_time)을 거부한다.
// 테스트가 만든 사용자·매장 문서와 올린 객체는 성공·실패 모두 이 테스트가 지운다.
test('Storage 판매자 권한은 세션 폐기 시각 이전에 로그인한 토큰을 거부한다(RULES-5)', async () => {
  const revokedAtSeconds = 1_800_000_000;
  const allowedPath = 'products/store-revoked/revocation-allowed.jpg';
  await testEnvironment.withSecurityRulesDisabled(async (context) => {
    const database = context.firestore();
    await setDoc(doc(database, 'users', 'seller-revoked'), {
      role: 'seller',
      storeId: 'store-revoked',
      suspended: false,
      sessionsRevokedAt: Timestamp.fromMillis(revokedAtSeconds * 1000),
    });
    await setDoc(doc(database, 'stores', 'store-revoked'), { ownerId: 'seller-revoked' });
  });
  const sellerAt = (authTime) =>
    storageFor('seller-revoked', {
      role: 'seller',
      storeId: 'store-revoked',
      auth_time: authTime,
    });
  try {
    await assertFails(
      upload(
        sellerAt(revokedAtSeconds - 1),
        'products/store-revoked/revocation-denied.jpg',
        'image/jpeg',
      ),
    );
    await assertSucceeds(upload(sellerAt(revokedAtSeconds), allowedPath, 'image/jpeg'));
  } finally {
    await testEnvironment.withSecurityRulesDisabled(async (context) => {
      await context
        .storage(BUCKET_URL)
        .ref(allowedPath)
        .delete()
        .catch((error) => {
          if (error?.code !== 'storage/object-not-found') throw error;
        });
      const database = context.firestore();
      await deleteDoc(doc(database, 'users', 'seller-revoked'));
      await deleteDoc(doc(database, 'stores', 'store-revoked'));
    });
  }
});

// RULES-6: 판매자 앱은 상품 사진·배너·로고를 브라우저에서 JPEG로 다시 인코딩해 image/jpeg로만 올린다
// (apps/seller/src/app/products/_components/image-reencode.ts). 규칙도 같은 형식만 받아, 다시 인코딩을
// 거치지 않은 PNG·WebP·GIF를 SDK로 직접 올리거나 형식만 바꿔 덮어쓰지 못하게 한다.
test('상품 사진·배너·로고는 앱이 올리는 image/jpeg만 새로 받거나 형식을 바꿀 수 있다(RULES-6)', async () => {
  const seller = storageFor('seller-1', { role: 'seller', storeId: 'store-1' });
  const admin = storageFor('admin-1', { role: 'admin' });
  const rejectedTypes = ['image/png', 'image/webp', 'image/gif'];

  for (const [index, contentType] of rejectedTypes.entries()) {
    const suffix = contentType.split('/')[1];
    await assertFails(upload(seller, `products/store-1/rules6-${suffix}`, contentType));
    await assertFails(upload(admin, `products/store-2/rules6-${suffix}`, contentType));
    await assertFails(upload(admin, `banners/main_hero/rules6-${suffix}`, contentType));
    await assertFails(upload(seller, `logos/seller-1_17214336001${index}`, contentType));
    await assertFails(
      objectRef(seller, 'products/store-1/public-product.jpg').updateMetadata({ contentType }),
    );
    await assertFails(
      objectRef(admin, 'banners/main_hero/public-banner.png').updateMetadata({ contentType }),
    );
    await assertFails(
      objectRef(seller, 'logos/seller-1_1721433600000').updateMetadata({ contentType }),
    );
  }

  // 규칙을 좁히기 전에 올라간 다른 형식 객체는 지금처럼 공개로 읽힌다.
  const publicStorage = storageFor();
  await assertSucceeds(
    objectRef(publicStorage, 'banners/main_hero/public-banner.png').getMetadata(),
  );
  await assertSucceeds(objectRef(publicStorage, 'logos/seller-1_1721433600000').getMetadata());
});
