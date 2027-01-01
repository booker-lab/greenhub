import { PRODUCT_PHOTO_KINDS } from '@greenhub/shared';
import { BadRequestException, ValidationPipe } from '@nestjs/common';
import { plainToInstance } from 'class-transformer';
import * as admin from 'firebase-admin';
import { sanitizedValidationPipeOptions } from '../common/validation/sanitized-validation';
import { CreateProductDto } from './dto/create-product.dto';
import { UpdateDeliveryConfigDto } from './dto/update-delivery-config.dto';
import { UpdateProductDto } from './dto/update-product.dto';
import { ProductsService } from './products.service';

// 감사 S-01/S-02: 화면이 실제 보내는 본문을 DTO로 받아 Firestore에 쓸 때 undefined 값 때문에 500이 나던 회귀.
// 쓰기 값은 실제 Firestore SDK의 동기 검증(WriteBatch.set/update)을 거친다. 네트워크는 쓰지 않는다.

type Data = Record<string, unknown>;
type DtoClass = new () => object;

/** 셀러 상품 등록 화면이 기능 토글이 꺼진 기본 상태에서 보내는 본문(감사 재현 본문). */
const SCREEN_CREATE_BODY = {
  name: '감사용 장미 10송이',
  images: [],
  price: 25000,
  category: 'cut_flower',
  saleType: 'normal',
  deliverySize: 'small',
  selection: {
    colors: ['레드'],
    stemType: '외대',
    fragrance: 'none',
    bloomCondition: 'half',
    careLevel: 'normal',
    bundleUnit: '',
  },
  sellerNote: '',
  content: { headline: '', description: '', isEditedByUser: false },
  sellerOverride: false,
  notice: {
    origin: '국내산(경기도 이천)',
    producer: '감사 화원',
    certification: '해당 없음',
    csPhone: '010-1234-5678',
  },
};

/** 전역 ValidationPipe(운영과 같은 옵션)를 거친 컨트롤러 입력. */
async function viaGlobalPipe<T>(metatype: DtoClass, body: object): Promise<T> {
  const pipe = new ValidationPipe(sanitizedValidationPipeOptions());
  return (await pipe.transform(body, { type: 'body', metatype })) as T;
}

/** class-transformer가 만든 DTO 인스턴스 그대로. */
async function viaPlainToInstance<T>(metatype: DtoClass, body: object): Promise<T> {
  return plainToInstance(metatype, body) as T;
}

const DTO_SOURCES = [
  ['전역 ValidationPipe 결과', viaGlobalPipe],
  ['plainToInstance DTO 인스턴스', viaPlainToInstance],
] as const;

describe('상품 쓰기 경로 Firestore 값 검증(감사 S-01/S-02)', () => {
  let app: admin.app.App;
  let db: admin.firestore.Firestore;

  beforeAll(() => {
    app = admin.initializeApp(
      { projectId: 'demo-products-write-spec' },
      `products-write-${Date.now()}`,
    );
    db = app.firestore();
  });

  afterAll(async () => {
    await app.delete();
  });

  /**
   * 저장 전에 실제 SDK로 값을 검증하는 메모리 Firestore. undefined가 있으면 운영처럼 예외가 난다.
   * 트랜잭션은 읽은 문서가 그 사이 바뀌었으면 쓰지 않고 처음부터 다시 한다.
   */
  function makeFirestore(initial: Record<string, Data>) {
    const records = new Map(Object.entries(initial));
    const doc = (path: string) => ({
      path,
      // 읽은 순간의 값을 붙잡는다. 나중에 다른 저장이 바꿔도 스냅샷은 그대로다.
      get: async () => {
        const data = records.get(path);
        return { exists: data !== undefined, data: () => data };
      },
      set: async (data: Data, options?: { merge?: boolean }) => {
        if (options) db.batch().set(db.doc(path), data, options);
        else db.batch().set(db.doc(path), data);
        records.set(path, options?.merge ? { ...(records.get(path) ?? {}), ...data } : data);
      },
      update: async (data: Data) => {
        db.batch().update(db.doc(path), data);
        records.set(path, { ...(records.get(path) ?? {}), ...data });
      },
    });
    type Ref = ReturnType<typeof doc>;
    const runTransaction = async <T>(work: (tx: unknown) => Promise<T>): Promise<T> => {
      const read = new Map<string, Data | undefined>();
      const updates: Array<[Ref, Data]> = [];
      const result = await work({
        get: (ref: Ref) => {
          read.set(ref.path, records.get(ref.path));
          return ref.get();
        },
        update: (ref: Ref, data: Data) => {
          updates.push([ref, data]);
        },
      });
      if ([...read].some(([path, data]) => records.get(path) !== data)) return runTransaction(work);
      await Promise.all(updates.map(([ref, data]) => ref.update(data)));
      return result;
    };
    const firestore = { doc, runTransaction, Timestamp: admin.firestore.Timestamp };
    return { service: new ProductsService(firestore as never), records };
  }

  const ownedStore = { 'stores/store-1': { id: 'store-1', ownerId: 'seller-1' } };

  function storedProduct(records: Map<string, Data>): Data {
    return [...records].find(([key]) => key.startsWith('products/'))![1];
  }

  it.each(DTO_SOURCES)('%s: 화면 등록 본문으로 상품을 만들 수 있다', async (_label, toDto) => {
    const dto = await toDto<CreateProductDto>(CreateProductDto, SCREEN_CREATE_BODY);
    // 전제: DTO에 값이 undefined인 선택 필드가 남아 있다(최상위·중첩 모두).
    expect(Object.hasOwn(dto, 'size')).toBe(true);
    expect(Object.hasOwn(dto.notice!, 'itemName')).toBe(true);
    const { service, records } = makeFirestore(ownedStore);

    await service.createProduct('store-1', 'seller-1', dto);

    const stored = storedProduct(records);
    expect(stored).toMatchObject({ ...SCREEN_CREATE_BODY, storeId: 'store-1', isActive: true });
    expect(stored).not.toHaveProperty('size');
    expect(stored).not.toHaveProperty('groupConfig');
    expect(stored['notice']).not.toHaveProperty('itemName');
  });

  it.each(DTO_SOURCES)(
    '%s: 옵션 선택지 안의 빈 선택 필드도 빼고 저장한다',
    async (_label, toDto) => {
      const dto = await toDto<CreateProductDto>(CreateProductDto, {
        ...SCREEN_CREATE_BODY,
        options: [
          { id: 'pot', name: '화분', choices: [{ id: 'basic', label: '기본', priceDelta: 0 }] },
        ],
      });
      const { service, records } = makeFirestore(ownedStore);

      await service.createProduct('store-1', 'seller-1', dto);

      expect(storedProduct(records)['options']).toEqual([
        { id: 'pot', name: '화분', choices: [{ id: 'basic', label: '기본', priceDelta: 0 }] },
      ]);
    },
  );

  it.each(DTO_SOURCES)(
    '%s: 문구 받기를 켠 선택지만 저장하고 판매자·공개 조회로 돌려준다',
    async (_label, toDto) => {
      const choice = (id: string, extra: Data = {}) => ({ id, label: id, priceDelta: 0, ...extra });
      const optionsOf = (...choices: Data[]) => [{ id: 'tag', name: '문구 택', choices }];
      const dto = await toDto<CreateProductDto>(CreateProductDto, {
        ...SCREEN_CREATE_BODY,
        options: optionsOf(
          choice('none', { asksTagText: false }),
          choice('tag', { asksTagText: true }),
        ),
      });
      const { service, records } = makeFirestore(ownedStore);

      const owner = await service.createProduct('store-1', 'seller-1', dto);

      const saved = optionsOf(choice('none'), choice('tag', { asksTagText: true }));
      const productId = String(storedProduct(records)['id']);
      expect(storedProduct(records)['options']).toEqual(saved);
      expect(owner['options']).toEqual(saved);
      expect((await service.getProduct('store-1', productId))['options']).toEqual(saved);

      // 끄면 칸이 없던 때와 같은 문서가 되고, 옵션을 보내지 않은 수정은 저장된 값을 그대로 둔다.
      const rename = await toDto<UpdateProductDto>(UpdateProductDto, { name: '새 이름' });
      await service.updateProduct('store-1', productId, 'seller-1', rename);
      expect(storedProduct(records)['options']).toEqual(saved);
      const off = await toDto<UpdateProductDto>(UpdateProductDto, {
        options: optionsOf(choice('none'), choice('tag', { asksTagText: false })),
      });
      await service.updateProduct('store-1', productId, 'seller-1', off);
      expect(storedProduct(records)['options']).toStrictEqual(
        optionsOf(choice('none'), choice('tag')),
      );
    },
  );

  describe.each(DTO_SOURCES)('%s: 옵션의 문구 받기', (_label, toDto) => {
    const choice = (id: string, asksTagText?: boolean) => ({
      id,
      label: id,
      priceDelta: 5000,
      ...(asksTagText === undefined ? {} : { asksTagText }),
    });
    const group = (id: string, ...choices: Data[]) => ({ id, name: id, choices });
    const CONFLICT = '택 문구를 받는 선택지는 옵션 묶음 하나에만 둘 수 있어요.';

    async function update(stored: Data[], options: Data[]) {
      const product = { id: 'p-1', storeId: 'store-1', name: '난', options: stored };
      const { service, records } = makeFirestore({ ...ownedStore, 'products/p-1': product });
      const dto = await toDto<UpdateProductDto>(UpdateProductDto, { options });
      const result = service.updateProduct('store-1', 'p-1', 'seller-1', dto);
      await result.catch(() => undefined);
      return { result, options: records.get('products/p-1')!['options'] };
    }

    it('칸이 없는 옛 화면의 저장은 켜진 값을 지키고, 거짓을 보내면 끈다', async () => {
      const stored = [group('tag', choice('none'), choice('tag', true))];
      const old = await update(stored, [group('tag', choice('none'), choice('tag'))]);
      expect(old.options).toStrictEqual(stored);

      const off = await update(stored, [group('tag', choice('none'), choice('tag', false))]);
      expect(off.options).toStrictEqual([group('tag', choice('none'), choice('tag'))]);
    });

    it('새 화면이 켜는 저장과 칸이 없는 옛 화면의 저장이 겹쳐도 켜진 값이 남는다', async () => {
      const off = [group('tag', choice('none'), choice('tag'))];
      const on = [group('tag', choice('none'), choice('tag', true))];
      for (const bodies of [
        [on, off],
        [off, on],
      ]) {
        const product = { id: 'p-1', storeId: 'store-1', name: '난', options: off };
        const { service, records } = makeFirestore({ ...ownedStore, 'products/p-1': product });
        await Promise.all(
          bodies.map(async (options) => {
            const dto = await toDto<UpdateProductDto>(UpdateProductDto, { options });
            return service.updateProduct('store-1', 'p-1', 'seller-1', dto);
          }),
        );
        expect(records.get('products/p-1')!['options']).toStrictEqual(on);
      }
    });

    it('다른 묶음의 같은 선택지 id와 새 선택지에는 옮기지 않는다', async () => {
      const next = [group('pot', choice('tag')), group('tag', choice('new'))];
      const saved = await update([group('tag', choice('tag', true))], next);
      expect(saved.options).toStrictEqual(next);
    });

    it('두 묶음에 켜면 등록과 수정을 400으로 막고 저장하지 않는다', async () => {
      const both = [group('a', choice('x', true)), group('b', choice('y', true))];
      const { service, records } = makeFirestore(ownedStore);
      const dto = await toDto<CreateProductDto>(CreateProductDto, {
        ...SCREEN_CREATE_BODY,
        options: both,
      });
      const created = service.createProduct('store-1', 'seller-1', dto);
      await expect(created).rejects.toBeInstanceOf(BadRequestException);
      await expect(created).rejects.toThrow(CONFLICT);
      expect([...records.keys()]).toEqual(['stores/store-1']);

      // 저장된 값을 지킨 결과가 두 묶음이 되는 경우도 막는다.
      const stored = [group('a', choice('x', true)), group('b', choice('y'))];
      for (const next of [both, [group('a', choice('x')), group('b', choice('y', true))]]) {
        const updated = await update(stored, next);
        await expect(updated.result).rejects.toThrow(CONFLICT);
        expect(updated.options).toStrictEqual(stored);
      }
    });

    it('한 묶음 안에서는 여러 선택지에 켤 수 있다', async () => {
      const next = [group('tag', choice('s', true), choice('l', true)), group('pot', choice('p'))];
      expect((await update([], next)).options).toStrictEqual(next);
    });
  });

  it.each(DTO_SOURCES)(
    '%s: 공동구매 상품 등록도 모집 설정과 함께 저장된다',
    async (_label, toDto) => {
      const dto = await toDto<CreateProductDto>(CreateProductDto, {
        ...SCREEN_CREATE_BODY,
        saleType: 'group',
        groupConfig: {
          minQuantity: 5,
          targetQuantity: 10,
          maxPerPerson: 2,
          recruitDeadline: '2026-12-10T00:00:00.000Z',
          groupDeliveryDate: '2026-12-15T00:00:00.000Z',
          groupDeliveryMethod: 'direct',
          deliveryFeeDiscount: 0,
        },
      });
      const { service, records } = makeFirestore(ownedStore);

      await service.createProduct('store-1', 'seller-1', dto);

      const product = storedProduct(records);
      const productId = String(product['id']);
      expect(records.get(`groupProductConfig/${productId}`)).toMatchObject({
        productId: product['id'],
        minQuantity: 5,
        currentQuantity: 0,
        isProcessed: false,
        recruitDeadline: new Date('2026-12-10T00:00:00.000Z'),
      });
    },
  );

  it.each(DTO_SOURCES)(
    '%s: 수정에서 보내지 않은 필드는 그대로 두고 null은 지우기로 저장한다',
    async (_label, toDto) => {
      const existing = {
        id: 'p-1',
        storeId: 'store-1',
        name: '이전 이름',
        price: 10000,
        size: { heightCm: 40 },
        light: 'bright',
        marketRef: { flowerGubn: 1, pumName: '장미', unitsPerItem: 10 },
      };
      const { service, records } = makeFirestore({ ...ownedStore, 'products/p-1': existing });
      const { name: _name, ...screenFields } = SCREEN_CREATE_BODY;
      const dto = await toDto<UpdateProductDto>(UpdateProductDto, {
        ...screenFields,
        name: '바꾼 이름',
        marketRef: null,
      });

      await service.updateProduct('store-1', 'p-1', 'seller-1', dto);

      const stored = records.get('products/p-1')!;
      expect(stored).toMatchObject({
        name: '바꾼 이름',
        price: 25000,
        size: { heightCm: 40 },
        light: 'bright',
        marketRef: null,
      });
      expect(stored['notice']).not.toHaveProperty('itemName');
    },
  );

  it.each(DTO_SOURCES)('%s: 일부 필드만 보낸 수정도 저장된다', async (_label, toDto) => {
    const existing = { id: 'p-1', storeId: 'store-1', name: '이전 이름', price: 10000 };
    const { service, records } = makeFirestore({ ...ownedStore, 'products/p-1': existing });
    const dto = await toDto<UpdateProductDto>(UpdateProductDto, { price: 12000 });

    await service.updateProduct('store-1', 'p-1', 'seller-1', dto);

    expect(records.get('products/p-1')).toMatchObject({ name: '이전 이름', price: 12000 });
  });

  it.each(DTO_SOURCES)('%s: 배송비 일부 수정도 저장된다', async (_label, toDto) => {
    const { service, records } = makeFirestore({
      ...ownedStore,
      'deliveryFeeConfig/store-1': { storeId: 'store-1', directFee: 3000, hubFee: 1000 },
    });
    const dto = await toDto<UpdateDeliveryConfigDto>(UpdateDeliveryConfigDto, { directFee: 3500 });

    await service.updateDeliveryConfig('store-1', 'seller-1', dto);

    expect(records.get('deliveryFeeConfig/store-1')).toMatchObject({
      storeId: 'store-1',
      directFee: 3500,
      hubFee: 1000,
    });
  });

  describe('사진 종류(photoByKind)', () => {
    const image = (name: string) =>
      `https://storage.googleapis.com/demo-photo.appspot.com/products/store-1/${name}.jpg`;
    const [A, B, C] = ['a', 'b', 'c'].map(image);
    let previousProject: string | undefined;

    beforeAll(() => {
      previousProject = process.env.FIREBASE_PROJECT_ID;
      process.env.FIREBASE_PROJECT_ID = 'demo-photo';
    });

    afterAll(() => {
      if (previousProject === undefined) delete process.env.FIREBASE_PROJECT_ID;
      else process.env.FIREBASE_PROJECT_ID = previousProject;
    });

    const existing = (overrides: Data = {}) => ({
      id: 'p-1',
      storeId: 'store-1',
      name: '이전 이름',
      isActive: true,
      images: [A, B],
      ...overrides,
    });

    async function update(stored: Data, body: Data) {
      const { service, records } = makeFirestore({ ...ownedStore, 'products/p-1': stored });
      const dto = await viaGlobalPipe<UpdateProductDto>(UpdateProductDto, body);
      const result = service.updateProduct('store-1', 'p-1', 'seller-1', dto);
      return { service, records, result };
    }

    it('등록은 고른 종류만 저장하고 판매자·공개 조회로 돌려준다', async () => {
      const { service, records } = makeFirestore(ownedStore);
      const dto = await viaGlobalPipe<CreateProductDto>(CreateProductDto, {
        ...SCREEN_CREATE_BODY,
        images: [A, B],
        photoByKind: { closeup: A, whole: B },
      });

      const owner = await service.createProduct('store-1', 'seller-1', dto);

      const stored = storedProduct(records);
      expect(stored['images']).toEqual([A, B]);
      expect(stored['photoByKind']).toEqual({ closeup: A, whole: B });
      expect(owner['photoByKind']).toEqual({ closeup: A, whole: B });
      const detail = await service.getProduct('store-1', String(stored['id']));
      expect(detail['photoByKind']).toEqual({ closeup: A, whole: B });
    });

    it('칸이 없는 등록은 지금처럼 칸 없이 저장한다', async () => {
      const { service, records } = makeFirestore(ownedStore);
      const dto = await viaGlobalPipe<CreateProductDto>(CreateProductDto, SCREEN_CREATE_BODY);
      await service.createProduct('store-1', 'seller-1', dto);
      expect(storedProduct(records)).not.toHaveProperty('photoByKind');
    });

    it.each([
      ['올리지 않은 주소', { whole: C }],
      ['한 주소를 두 종류에', { whole: A, closeup: A }],
    ])('등록에서 %s 쓰면 400이고 저장하지 않는다', async (_label, photoByKind) => {
      const { service, records } = makeFirestore(ownedStore);
      const dto = await viaGlobalPipe<CreateProductDto>(CreateProductDto, {
        ...SCREEN_CREATE_BODY,
        images: [A, B],
        photoByKind,
      });
      await expect(service.createProduct('store-1', 'seller-1', dto)).rejects.toBeInstanceOf(
        BadRequestException,
      );
      expect([...records.keys()]).toEqual(['stores/store-1']);
    });

    it('종류만 고치면 저장된 images와 비교하고 통째로 바꾼다', async () => {
      const stored = existing({ photoByKind: { whole: A } });
      const ok = await update(stored, { photoByKind: { closeup: B } });
      await ok.result;
      expect(ok.records.get('products/p-1')).toMatchObject({ images: [A, B] });
      expect(ok.records.get('products/p-1')!['photoByKind']).toEqual({ closeup: B });

      const bad = await update(stored, { photoByKind: { closeup: C } });
      await expect(bad.result).rejects.toBeInstanceOf(BadRequestException);
      expect(bad.records.get('products/p-1')).toEqual(stored);
    });

    it('images를 함께 보내면 저장된 것이 아니라 보낸 images와 비교한다', async () => {
      const ok = await update(existing(), { images: [C], photoByKind: { whole: C } });
      await ok.result;
      expect(ok.records.get('products/p-1')!['photoByKind']).toEqual({ whole: C });

      const bad = await update(existing(), { images: [C], photoByKind: { whole: A } });
      await expect(bad.result).rejects.toBeInstanceOf(BadRequestException);
    });

    it('빈 객체는 지정 없음으로 저장하고 공개 응답에서는 칸을 뺀다', async () => {
      const { service, records, result } = await update(existing({ photoByKind: { whole: A } }), {
        photoByKind: {},
      });
      await result;
      expect(records.get('products/p-1')!['photoByKind']).toEqual({});
      await expect(service.getProduct('store-1', 'p-1')).resolves.not.toHaveProperty('photoByKind');
    });

    it('옛 화면이 images만 고치면 저장값은 두고 공개 응답에서 없는 주소를 버린다', async () => {
      const { service, records, result } = await update(
        existing({ photoByKind: { whole: A, closeup: B } }),
        { images: [B, C] },
      );
      await result;
      expect(records.get('products/p-1')!['photoByKind']).toEqual({ whole: A, closeup: B });
      const detail = await service.getProduct('store-1', 'p-1');
      expect(detail['photoByKind']).toEqual({ closeup: B });
    });

    it.each([
      ['null', null],
      ['배열', [A]],
      ['문자열', A],
      ['모르는 종류', { back: A }],
      ['종류 값 null', { whole: null }],
      ['종류 값 배열', { whole: [A] }],
      ['빈 주소', { whole: '' }],
      ['외부 주소', { whole: 'https://example.com/a.jpg' }],
    ])('요청 검증에서 %s은(는) 400이다', async (_label, photoByKind) => {
      for (const [metatype, body] of [
        [CreateProductDto, { ...SCREEN_CREATE_BODY, images: [A], photoByKind }],
        [UpdateProductDto, { photoByKind }],
      ] as const) {
        await expect(viaGlobalPipe(metatype, body)).rejects.toBeInstanceOf(BadRequestException);
      }
    });

    it('shared의 다섯 종류를 모두 받는다', async () => {
      for (const kind of PRODUCT_PHOTO_KINDS) {
        const dto = await viaGlobalPipe<UpdateProductDto>(UpdateProductDto, {
          photoByKind: { [kind]: A },
        });
        expect(dto.photoByKind).toMatchObject({ [kind]: A });
      }
    });
  });
});
