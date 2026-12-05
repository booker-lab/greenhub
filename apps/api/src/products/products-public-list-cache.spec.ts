// 공개 상품 목록 짧은 응답 캐시(2026-11-28 야간 감사 AUTHZ-3·PERF).
// 목록은 홈·상품 탭·sitemap이 전부를 쓰므로 읽기 상한 대신, 같은 조건의 응답을 잠깐 재사용해
// 로그인 없는 반복 호출이 Firestore를 그만큼 읽지 않게 한다. 이 프로세스의 상품 쓰기는 캐시를 비운다.
import { PUBLIC_PRODUCT_LIST_CACHE_MS, ProductsService } from './products.service';

function makeService() {
  const products = [{ id: 'p-1', saleType: 'normal', isActive: true, name: '상품', price: 10000 }];
  const get = jest.fn(async () => ({ docs: products.map((data) => ({ data: () => data })) }));
  const query: any = { where: jest.fn(() => query), get };
  const productRef = {
    get: jest.fn(async () => ({ exists: true, data: () => ({ storeId: 'store-1' }) })),
    update: jest.fn(async () => undefined),
  };
  const firestore = {
    collection: jest.fn(() => query),
    doc: jest.fn(() => productRef),
    Timestamp: { now: () => ({ toMillis: () => Date.now() }) },
  };
  const service = new ProductsService(firestore as never);
  // 판매자 소유 확인은 이 시험의 관심사가 아니다.
  jest.spyOn(service as any, 'assertSellerOwnsStore').mockResolvedValue(undefined);
  return { service, get, firestore };
}

describe('공개 상품 목록 응답 캐시', () => {
  afterEach(() => jest.useRealTimers());

  it('같은 조건은 캐시 시간 동안 Firestore를 다시 읽지 않고, 조건이 다르면 따로 읽는다', async () => {
    const { service, get } = makeService();

    const first = await service.getPublicProducts({});
    await service.getPublicProducts({});
    await service.getPublicProducts({ sort: 'latest' });
    expect(get).toHaveBeenCalledTimes(1);

    await service.getPublicProducts({ category: 'orchid' });
    expect(get).toHaveBeenCalledTimes(2);
    expect((first as { items: unknown[] }).items).toHaveLength(1);
  });

  it('색상 조건은 순서가 달라도 같은 캐시를 쓴다', async () => {
    const { service, get } = makeService();
    await service.getPublicProducts({ colors: ['red', 'white'] as never });
    await service.getPublicProducts({ colors: ['white', 'red'] as never });
    expect(get).toHaveBeenCalledTimes(1);
  });

  it('동시에 들어온 같은 조건 요청은 한 번만 읽는다', async () => {
    const { service, get } = makeService();
    await Promise.all([service.getPublicProducts({}), service.getPublicProducts({})]);
    expect(get).toHaveBeenCalledTimes(1);
  });

  it('캐시 시간이 지나면 다시 읽는다', async () => {
    jest.useFakeTimers({ now: Date.parse('2026-12-05T00:00:00.000Z') });
    const { service, get } = makeService();
    await service.getPublicProducts({});
    jest.setSystemTime(Date.now() + PUBLIC_PRODUCT_LIST_CACHE_MS - 1);
    await service.getPublicProducts({});
    expect(get).toHaveBeenCalledTimes(1);
    jest.setSystemTime(Date.now() + 1);
    await service.getPublicProducts({});
    expect(get).toHaveBeenCalledTimes(2);
  });

  it('읽기 실패는 캐시하지 않아 다음 요청이 다시 읽는다', async () => {
    const { service, get } = makeService();
    get.mockRejectedValueOnce(new Error('firestore down'));
    await expect(service.getPublicProducts({})).rejects.toThrow('firestore down');
    await expect(service.getPublicProducts({})).resolves.toBeDefined();
    expect(get).toHaveBeenCalledTimes(2);
  });

  it('상품 판매 전환(쓰기) 뒤에는 캐시를 비워 바로 다시 읽는다', async () => {
    const { service, get } = makeService();
    await service.getPublicProducts({});
    await service.toggleProductActive('store-1', 'p-1', 'seller-1', false, 'seller');
    await service.getPublicProducts({});
    expect(get).toHaveBeenCalledTimes(2);
  });

  it('가게 범위 목록은 캐시가 있어도 매번 가게 공개 여부를 확인해, 치운 가게는 바로 404다', async () => {
    const { service, get } = makeService();
    const assertPublicStore = jest
      .spyOn(service as any, 'assertPublicStore')
      .mockResolvedValueOnce(undefined)
      .mockRejectedValueOnce(new Error('NotFound'));
    await service.getProducts('store-1', {});
    await expect(service.getProducts('store-1', {})).rejects.toThrow('NotFound');
    expect(assertPublicStore).toHaveBeenCalledTimes(2);
    expect(get).toHaveBeenCalledTimes(1);
  });

  it('가게 범위 목록과 전체 목록은 서로 다른 캐시다', async () => {
    const { service, get } = makeService();
    jest.spyOn(service as any, 'assertPublicStore').mockResolvedValue(undefined);
    await service.getPublicProducts({});
    await service.getProducts('store-1', {});
    await service.getProducts('store-1', {});
    expect(get).toHaveBeenCalledTimes(2);
  });
});
