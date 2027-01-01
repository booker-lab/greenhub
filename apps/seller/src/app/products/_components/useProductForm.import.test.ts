import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createHookHarness } from '../../../testing/hook-harness';
import type { ProductFormData } from './productForm.types';

// 불러오기는 상품 폼의 저장·임시저장과 이어져 있어 useProductForm을 통째로 돌려 본다.
const mocks = vi.hoisted(() => ({
  react: {} as Record<string, unknown>,
  apiJson: vi.fn(),
  upload: vi.fn(),
  features: new Set<string>(),
}));
const harness = createHookHarness();
Object.assign(mocks.react, harness.react);
vi.mock('react', async (original) => ({
  ...(await original<typeof import('react')>()),
  ...mocks.react,
}));
vi.mock('@/lib/api', () => ({ apiJson: mocks.apiJson }));
vi.mock('@/lib/features', () => ({ isFeatureOn: (key: string) => mocks.features.has(key) }));
vi.mock('@/lib/market-price', () => import('../../../lib/market-price'));
vi.mock('@/lib/use-token-ref', () => ({
  useTokenRef: (token: string) => ({ tokenRef: { current: token }, hasToken: Boolean(token) }),
}));
vi.mock('@/hooks/useResettableTimeout', () => ({
  useResettableTimeout: () => ({ schedule: () => {}, clear: () => {} }),
}));
vi.mock('./product-photo-upload', () => ({ createProductPhotoUpload: () => mocks.upload }));

const { useProductForm } = await import('./useProductForm');
const { defaultForm } = await import('./productForm.types');
const { extrasFromProduct } = await import('./productExtras');

// 가로·세로 1px이라고 적힌, 표지만 있는 JPEG
const JPEG = '/9j/wAALCAABAAEBAREA/9oACAEBAAA/AAH/2Q==';
const LISA = {
  format: 'greenlove.detail-package',
  version: 1,
  createdAt: '2027-01-11T15:20:00+09:00',
  product: {
    name: '리사',
    colors: ['핑크', '화이트'],
    stemType: '쌍대',
    size: { heightCm: 60, bloomCount: 14 },
    pickCriteria: ['꽃대가 두 줄기인 화분'],
  },
  variety: { name: '리사', intro: '점무늬 호접란이에요.' },
  roundNote: '봉오리가 많은 꽃으로 골라 올게요.',
  photos: [
    { kind: 'whole', mime: 'image/jpeg', base64: JPEG },
    { kind: 'closeup', mime: 'image/jpeg', base64: JPEG },
  ],
};
const VARIETIES = [
  { id: 'v-lisa', name: '리사', category: 'orchid', availableStemTypes: ['외대', '쌍대'] },
  { id: 'v-rose', name: '장미', category: 'cut_flower', availableStemTypes: ['가지'] },
];

const fileOf = (value: unknown) => {
  const text = typeof value === 'string' ? value : JSON.stringify(value);
  return { size: text.length, text: async () => text } as File;
};
const saved = (): Partial<ProductFormData> => ({
  ...defaultForm(),
  name: '리사',
  category: 'orchid',
  price: '39000',
  images: ['old-1', 'old-2', 'old-3'],
  photoByKind: { whole: 'old-1', scale: 'old-3' },
  pickCriteria: ['향이 은은한 것'],
});

const colored = () => ({
  ...saved(),
  selection: { ...defaultForm().selection, colors: ['핑크'] },
});

let initial: Partial<ProductFormData> | undefined;
let mode: 'create' | 'edit';
let productId = 'product-1';
const onSuccess = vi.fn();
const draw = () =>
  harness.render(() =>
    useProductForm({
      mode,
      productId,
      storeId: 'store-1',
      token: 'token',
      initialData: initial,
      onSuccess,
    }),
  );
const open = (next: 'create' | 'edit', data = next === 'edit' ? saved() : undefined) => {
  mode = next;
  initial = data;
  draw();
  return draw();
};
/** 파일을 고르고 끝날 때까지 기다린다. */
const pick = async (value: unknown) => {
  await draw().detailPackage.pick(fileOf(value));
  return draw();
};
/** 손으로 끝내는 약속 */
const deferred = <T,>() => {
  let resolve: (value: T) => void = () => {};
  const promise = new Promise<T>((done) => {
    resolve = done;
  });
  return { promise, resolve };
};
/** 첫 사진을 올리는 중에 멈춘 불러오기 */
const pickUploading = async (value: unknown) => {
  const upload = deferred<string>();
  mocks.upload.mockReturnValueOnce(upload.promise);
  const picking = draw().detailPackage.pick(fileOf(value));
  await vi.waitFor(() => expect(draw().detailPackage.step).toBe('uploading'));
  return async () => {
    draw();
    upload.resolve('new-0');
    await picking;
    return draw();
  };
};
/** 내용을 읽는 중에 멈춘 불러오기 */
const pickReading = (value: unknown) => {
  const text = deferred<string>();
  const picking = draw().detailPackage.pick({ size: 1, text: () => text.promise } as File);
  expect(draw().detailPackage.step).toBe('reading');
  return async () => {
    draw();
    text.resolve(JSON.stringify(value));
    await picking;
    return draw();
  };
};
/** 저장을 눌러 보낸 본문 */
const savedBody = async () => {
  await draw().handleSubmit();
  const call = mocks.apiJson.mock.calls.findLast(([, , options]) => options?.method);
  return call ? JSON.parse(call[2].body) : null;
};

describe('상품 화면의 상세페이지 파일 불러오기', () => {
  beforeEach(() => {
    harness.reset();
    productId = 'product-1';
    onSuccess.mockReset();
    mocks.features.clear();
    vi.stubGlobal('localStorage', { getItem: () => null, setItem: () => {}, removeItem: () => {} });
    mocks.upload.mockReset().mockImplementation(async (_file: File, index: number) => `new-${index}`);
    mocks.apiJson.mockReset().mockImplementation(async (path: string) => {
      if (path === '/varieties') return VARIETIES;
      return {};
    });
  });

  it('새 상품: 사진을 모두 올린 뒤 파일에 있는 칸을 채운다', async () => {
    mocks.features.add('size-info');
    open('create');
    const { form, detailPackage, photosUploading, availableStemTypes } = await pick(LISA);
    expect(form).toMatchObject({
      name: '리사',
      category: 'orchid',
      varietyId: 'v-lisa',
      images: ['new-0', 'new-1'],
      photoByKind: { whole: 'new-0', closeup: 'new-1' },
      pickCriteria: ['꽃대가 두 줄기인 화분'],
      price: '',
      deliverySize: 'small',
    });
    expect(form.selection).toEqual({
      ...defaultForm().selection,
      colors: ['핑크', '화이트'],
      stemType: '쌍대',
    });
    expect(form.extras).toMatchObject({ heightCm: '60', bloomCount: '14', potDiameterCm: '', widthCm: '' });
    expect(availableStemTypes).toEqual(['외대', '쌍대']);
    expect(photosUploading).toBe(false);
    expect(detailPackage.done).toEqual({
      title: '리사(1월 11일 15:20에 만든 파일)',
      filled: ['사진 2장', '상품명', '카테고리', '품종', '출하 형태', '색상', '고르는 기준', '높이', '송이 수'],
      notes: [],
      roundNote: '봉오리가 많은 꽃으로 골라 올게요.',
      hasVarietyText: true,
    });
    const [file] = mocks.upload.mock.calls[0] as [File];
    expect([file.type, file.size]).toEqual(['image/jpeg', 28]);
  });

  it('상품 수정: 파일에 없는 칸과 이미 고른 품종은 그대로 둔다', async () => {
    open('edit', { ...saved(), varietyId: 'v-old' });
    const before = draw().form;
    const { form } = await pick({ ...LISA, product: undefined, variety: { name: '리사' } });
    expect(form).toEqual({
      ...before,
      images: ['new-0', 'new-1'],
      photoByKind: { whole: 'new-0', closeup: 'new-1' },
    });
  });

  it('상품 수정: 빈 품종은 지금 카테고리에서만 고르고 카테고리는 바꾸지 않는다', async () => {
    open('edit');
    expect((await pick(LISA)).form).toMatchObject({ category: 'orchid', varietyId: 'v-lisa' });
    harness.reset();
    open('edit', { ...saved(), category: 'foliage' });
    expect((await pick(LISA)).form).toMatchObject({ category: 'foliage', varietyId: '' });
  });

  it('크기 칸이 화면에 없으면 채우지 않고 알린다', async () => {
    open('create');
    const { form, detailPackage } = await pick(LISA);
    expect(form.extras).toMatchObject({ heightCm: '', bloomCount: '' });
    expect(detailPackage.done?.notes).toEqual(['크기는 지금 화면에 칸이 없어서 넣지 않았어요.']);
  });

  it('모르는 칸은 넣지 않고 이름을 알린다', async () => {
    open('create');
    const product = { ...LISA.product, size: undefined, price: 39000 };
    const { form, detailPackage } = await pick({ ...LISA, product });
    expect(form.price).toBe('');
    expect(detailPackage.done?.notes).toEqual([
      '셀러앱이 모르는 내용이라 넣지 않았어요: product.price',
    ]);
  });

  it('품종 목록을 못 불러와도 나머지는 채운다', async () => {
    mocks.apiJson.mockRejectedValue(new Error('연결 끊김'));
    open('create');
    const { form, detailPackage } = await pick({ ...LISA, product: { name: '리사' } });
    expect(form).toMatchObject({ name: '리사', varietyId: '', category: 'cut_flower' });
    expect(detailPackage.done?.notes).toEqual(['품종 목록을 불러오지 못해서 품종은 고르지 않았어요.']);
  });

  it('틀린 파일이면 아무것도 올리지 않고 값도 그대로다', async () => {
    const before = open('edit').form;
    const { form, detailPackage } = await pick({ ...LISA, roundNote: ' ' });
    expect(form).toEqual(before);
    expect(mocks.upload).not.toHaveBeenCalled();
    expect(detailPackage.failure?.message).toBe("'이번 회차 한마디' 칸에 빈 글이 들어 있어요.");
    expect(detailPackage.done).toBeNull();
    expect((await pick('사진')).detailPackage.failure?.message).toContain('상세페이지 파일이 아니거나');
  });

  it('사진이 한 장이라도 안 올라가면 값이 그대로다', async () => {
    mocks.upload.mockResolvedValueOnce('new-0').mockRejectedValueOnce(new Error('offline'));
    const before = open('edit').form;
    const { form, detailPackage, photosUploading } = await pick(LISA);
    expect(form).toEqual(before);
    expect(photosUploading).toBe(false);
    expect(detailPackage.done).toBeNull();
    expect(detailPackage.failure).toEqual({
      message: '사진 1장을 올리지 못했어요.',
      details: [expect.stringMatching(/^2번째 사진\(꽃 가까이\.jpg\): 올리지 못했어요/)],
    });
  });

  it('상품명이 파일과 다르면 먼저 묻고, 그만두면 값이 그대로다', async () => {
    const before = open('edit', { ...saved(), name: '만천홍' }).form;
    const asked = await pick(LISA);
    expect(asked.detailPackage.asking).toEqual({ productName: '만천홍', fileName: '리사' });
    expect(mocks.upload).not.toHaveBeenCalled();
    asked.detailPackage.cancel();
    const after = draw();
    expect(after.detailPackage.asking).toBeNull();
    expect(after.form).toEqual(before);
    expect(after.unsaved).toBe(false);
  });

  it('다른 이름인데도 불러오면 상품명은 바꾸지 않는다', async () => {
    open('create');
    draw().set('name', '만천홍');
    const asked = await pick(LISA);
    asked.detailPackage.confirm();
    await vi.waitFor(() => expect(draw().detailPackage.done).not.toBeNull());
    expect(draw().form).toMatchObject({ name: '만천홍', images: ['new-0', 'new-1'] });
  });

  it('앞뒤 공백과 대소문자만 다른 이름은 묻지 않는다', async () => {
    open('edit', { ...saved(), name: ' LISA ' });
    const { detailPackage } = await pick({ ...LISA, product: { name: 'Lisa' } });
    expect(detailPackage.asking).toBeNull();
    expect(detailPackage.done).not.toBeNull();
  });

  it('되돌리면 불러오기가 바꾼 칸만 그 앞의 값이 된다', async () => {
    mocks.features.add('size-info');
    open('edit');
    await pick(LISA);
    draw().set('price', '45000');
    draw().detailPackage.undo();
    const undone = draw();
    expect(undone.form).toEqual({ ...saved(), extras: undone.form.extras, price: '45000' });
    expect(undone.form.extras).toMatchObject({ heightCm: '', bloomCount: '' });
    expect(undone.detailPackage).toMatchObject({ done: null, undone: true });
    undone.set('price', '39000');
    expect(draw().unsaved).toBe(false);
  });

  it('올리는 동안 저장을 막고, 그사이 고친 다른 칸은 지키며 채운다', async () => {
    let finish: (url: string) => void = () => {};
    mocks.upload.mockReturnValueOnce(
      new Promise<string>((resolve) => {
        finish = resolve;
      }),
    );
    open('edit');
    const picking = draw().detailPackage.pick(fileOf(LISA));
    await vi.waitFor(() => expect(draw().detailPackage.step).toBe('uploading'));
    expect(draw().photosUploading).toBe(true);
    expect(draw().form.images).toEqual(['old-1', 'old-2', 'old-3']);
    expect(await savedBody()).toBeNull();
    draw().set('price', '45000');
    draw();
    finish('new-0');
    await picking;
    expect(draw().form).toMatchObject({ price: '45000', images: ['new-0', 'new-1'] });
  });

  it('올리는 동안 초기화하면 늦게 끝난 불러오기로 채우지 않는다', async () => {
    let finish: (url: string) => void = () => {};
    mocks.upload.mockReturnValueOnce(
      new Promise<string>((resolve) => {
        finish = resolve;
      }),
    );
    open('create');
    const picking = draw().detailPackage.pick(fileOf(LISA));
    await vi.waitFor(() => expect(draw().detailPackage.step).toBe('uploading'));
    draw().handleDraftReset();
    finish('new-0');
    await picking;
    expect(draw().form).toMatchObject({ name: '', images: [] });
    expect(draw().detailPackage.done).toBeNull();
    expect(draw().photosUploading).toBe(false);
  });

  it('올리는 동안 상품명을 다른 꽃으로 바꾸면 채우기 직전에 묻고, 취소하면 값이 그대로다', async () => {
    open('edit');
    const finish = await pickUploading(LISA);
    draw().set('name', '만천홍');
    const asked = await finish();
    expect(asked.detailPackage.asking).toEqual({ productName: '만천홍', fileName: '리사' });
    expect(asked.form.images).toEqual(['old-1', 'old-2', 'old-3']);
    asked.detailPackage.cancel();
    expect(draw().form).toEqual({ ...saved(), name: '만천홍', extras: asked.form.extras });
    expect(draw()).toMatchObject({ photosUploading: false, detailPackage: { done: null, asking: null } });
  });

  it('올린 뒤에 물은 창에서 불러오기를 누르면 다시 올리지 않고 채운다', async () => {
    open('edit');
    const finish = await pickUploading(LISA);
    draw().set('name', '만천홍');
    (await finish()).detailPackage.confirm();
    await vi.waitFor(() => expect(draw().detailPackage.done).not.toBeNull());
    expect(draw().form).toMatchObject({ name: '만천홍', images: ['new-0', 'new-1'] });
    expect(mocks.upload).toHaveBeenCalledTimes(2);
  });

  it('그래도 불러오기를 누른 이름은 다시 묻지 않고, 또 다른 이름으로 바꾸면 다시 묻는다', async () => {
    for (const [renamed, asks] of [['만천홍', false], ['장미', true]] as const) {
      harness.reset();
      open('edit', { ...saved(), name: '만천홍' });
      const upload = deferred<string>();
      mocks.upload.mockReturnValueOnce(upload.promise);
      (await pick(LISA)).detailPackage.confirm();
      await vi.waitFor(() => expect(draw().detailPackage.step).toBe('uploading'));
      draw().set('name', renamed);
      draw();
      upload.resolve('new-0');
      await vi.waitFor(() => expect(draw().detailPackage.step).toBeNull());
      expect(draw().detailPackage.asking !== null).toBe(asks);
      expect(draw().detailPackage.done !== null).toBe(!asks);
    }
  });

  it('무효가 된 확인 창의 버튼을 늦게 눌러도 앞 작업을 되살리거나 새 작업을 멈추지 않는다', async () => {
    open('edit', { ...saved(), name: '만천홍' });
    const old = (await pick({ ...LISA, product: { name: '리사', colors: ['레드'] } })).detailPackage;
    // 초기화·다른 상품처럼 작업이 무효가 된 뒤
    draw().detailPackage.clear();
    old.confirm();
    await Promise.resolve();
    expect(draw().detailPackage.step).toBeNull();
    expect(mocks.upload).not.toHaveBeenCalled();
    // 새 파일의 확인 창이 떠 있을 때
    await pick({ ...LISA, product: { name: '장미', colors: ['골드'] } });
    old.confirm();
    old.cancel();
    expect(draw().detailPackage.asking?.fileName).toBe('장미');
    expect(mocks.upload).not.toHaveBeenCalled();
    draw().detailPackage.confirm();
    await vi.waitFor(() => expect(draw().detailPackage.done).not.toBeNull());
    expect(draw().form.selection.colors).toEqual(['골드']);
  });

  it('불러오기를 두 번 눌러도 사진을 한 번만 올린다', async () => {
    open('edit', { ...saved(), name: '만천홍' });
    const { detailPackage } = await pick(LISA);
    detailPackage.confirm();
    detailPackage.confirm();
    await vi.waitFor(() => expect(draw().detailPackage.done).not.toBeNull());
    expect(mocks.upload).toHaveBeenCalledTimes(2);
  });

  it('이어서 불러온 뒤 되돌리면 모든 칸이 맨 처음 불러오기 앞의 값이 된다', async () => {
    mocks.features.add('size-info');
    open('edit');
    draw().set('pickCriteria', ['직접 쓴 기준']);
    await pick(LISA);
    await pick({ ...LISA, product: { name: '리사', size: { potDiameterCm: 12 } }, variety: undefined });
    draw().detailPackage.undo();
    const { form } = draw();
    expect(form).toEqual({ ...saved(), pickCriteria: ['직접 쓴 기준'], extras: form.extras });
    expect(form.extras).toMatchObject({ heightCm: '', bloomCount: '', potDiameterCm: '' });
  });

  it('불러온 칸을 사람이 고친 뒤 다른 파일이 덮으면, 되돌릴 때 사람이 고친 글이 돌아온다', async () => {
    open('edit');
    await pick(LISA);
    draw().set('pickCriteria', ['파일을 보고 고친 기준']);
    await pick({ ...LISA, product: { name: '리사', pickCriteria: ['둘째 파일의 기준'] } });
    draw().detailPackage.undo();
    expect(draw().form.pickCriteria).toEqual(['파일을 보고 고친 기준']);
  });

  it('되돌리기로만 살릴 수 있는 쓰던 글이 있으면 저장하지 않은 것으로 센다', async () => {
    const same = { name: '리사', pickCriteria: ['향이 은은한 것'] };
    const data = { ...saved(), images: ['new-0', 'new-1'], photoByKind: { whole: 'new-0', closeup: 'new-1' } };
    open('edit', data);
    draw().set('pickCriteria', ['직접 쓴 기준']);
    const result = await pick({ ...LISA, product: same, variety: undefined });
    expect(result.form.pickCriteria).toEqual(['향이 은은한 것']);
    expect(result.unsaved).toBe(true);
    // 쓰던 글이 없었으면 화면이 저장된 값과 같으므로 묻지 않는다.
    harness.reset();
    open('edit', data);
    expect((await pick({ ...LISA, product: same, variety: undefined })).unsaved).toBe(false);
  });

  it('상품 등록은 불러오기가 쓰던 글을 덮었을 때만 나가기 전에 묻는다', async () => {
    open('create');
    expect((await pick(LISA)).unsaved).toBe(false);
    harness.reset();
    open('create');
    draw().set('pickCriteria', ['직접 쓴 기준']);
    expect(draw().unsaved).toBe(false);
    expect((await pick(LISA)).unsaved).toBe(true);
    draw().detailPackage.undo();
    expect(draw().unsaved).toBe(false);
  });

  it('이름이나 분류가 없는 품종이 목록에 섞여 있어도 채운다', async () => {
    mocks.apiJson.mockImplementation(async (path: string) =>
      path === '/varieties' ? [{ id: 'v-x' }, { id: 'v-y', name: 3 }, null, ...VARIETIES] : {},
    );
    open('create');
    expect((await pick(LISA)).form.varietyId).toBe('v-lisa');
  });

  it('확인을 누른 뒤에 예기치 못한 일이 생겨도 알리고 단추와 저장을 푼다', async () => {
    open('edit');
    const finish = await pickUploading(LISA);
    draw().set('name', '만천홍');
    const asked = await finish();
    const before = asked.form;
    vi.spyOn(mocks.features, 'has').mockImplementationOnce(() => {
      throw new Error('예기치 못한 일');
    });
    asked.detailPackage.confirm();
    await vi.waitFor(() => expect(draw().detailPackage.failure).not.toBeNull());
    expect(draw()).toMatchObject({ photosUploading: false, detailPackage: { busy: false, asking: null, done: null } });
    expect(draw().form).toEqual(before);
  });

  it('상품 수정에서 상품명을 비웠으면 저장된 이름과 견준다', async () => {
    open('edit', { ...saved(), name: '만천홍' });
    draw().set('name', '');
    expect((await pick(LISA)).detailPackage.asking).toEqual({ productName: '만천홍', fileName: '리사' });
  });

  it('품종은 채우는 순간에 비어 있을 때만 고른다', async () => {
    open('edit');
    const finish = await pickUploading(LISA);
    draw().set('varietyId', 'v-picked');
    expect((await finish()).form.varietyId).toBe('v-picked');
    harness.reset();
    open('edit', { ...saved(), varietyId: 'v-old' });
    const finishEmptied = await pickUploading(LISA);
    draw().set('varietyId', '');
    expect((await finishEmptied()).form.varietyId).toBe('v-lisa');
  });

  it('파일을 읽는 중에 초기화하면 뒤늦게 채우지 않는다', async () => {
    open('create');
    const finish = pickReading(LISA);
    draw().handleDraftReset();
    expect(draw()).toMatchObject({ photosUploading: false, detailPackage: { step: null } });
    const { form, detailPackage } = await finish();
    expect(form).toMatchObject({ name: '', images: [] });
    expect(detailPackage).toMatchObject({ done: null, failure: null });
    expect(mocks.upload).not.toHaveBeenCalled();
  });

  it('읽거나 올리는 중에 다른 상품으로 바뀌면 그 상품에 채우지 않는다', async () => {
    for (const start of [async () => pickReading(LISA), () => pickUploading(LISA)]) {
      harness.reset();
      productId = 'product-1';
      open('edit');
      const finish = await start();
      productId = 'product-2';
      initial = { ...saved(), price: '12000', images: ['other'] };
      draw();
      const { form, detailPackage, photosUploading } = await finish();
      expect(form).toMatchObject({ price: '12000', images: ['other'] });
      expect(detailPackage.done).toBeNull();
      expect(photosUploading).toBe(false);
    }
  });

  it('화면을 떠난 뒤에는 읽기가 끝나도 사진을 올리지 않는다', async () => {
    open('edit');
    const text = deferred<string>();
    const picking = draw().detailPackage.pick({ size: 1, text: () => text.promise } as File);
    draw();
    harness.unmount();
    text.resolve(JSON.stringify(LISA));
    await picking;
    expect(mocks.upload).not.toHaveBeenCalled();
  });

  it('새 파일을 고르면 앞 파일은 늦게 끝나도 채우지 않는다', async () => {
    open('edit');
    const finishOld = pickReading({ ...LISA, product: { colors: ['레드'] } });
    await draw().detailPackage.pick(fileOf({ ...LISA, product: { colors: ['골드'] } }));
    expect(draw().form.selection.colors).toEqual(['골드']);
    expect((await finishOld()).form.selection.colors).toEqual(['골드']);
  });

  it('불러오기가 품종을 바꾸지 않았으면 되돌려도 지금 품종의 출하 형태 선택지를 지킨다', async () => {
    open('edit', { ...saved(), varietyId: 'v-a' });
    draw().setAvailableStemTypes(['외대', '쌍대']);
    await pick(LISA);
    draw().set('varietyId', 'v-b');
    draw().setAvailableStemTypes(['외대', '가지']);
    draw().detailPackage.undo();
    expect(draw().availableStemTypes).toEqual(['외대', '가지']);
    expect(draw().form).toMatchObject({ varietyId: 'v-b', selection: { stemType: '외대' } });
  });

  it('되돌린 출하 형태가 지금 선택지에 없으면 숨지 않게 모두 보인다', async () => {
    open('edit', { ...saved(), varietyId: 'v-a' });
    await pick(LISA);
    draw().set('varietyId', 'v-b');
    draw().setAvailableStemTypes(['쌍대', '가지']);
    draw().detailPackage.undo();
    expect(draw().form.selection.stemType).toBe('외대');
    expect(draw().availableStemTypes).toBeUndefined();
  });

  it('품종이 목록에 없거나 둘 이상이라 고르지 못하면 알리고, 이미 골라져 있으면 알리지 않는다', async () => {
    const note = async (next: 'create' | 'edit', data?: Partial<ProductFormData>) => {
      harness.reset();
      open(next, data);
      return (await pick({ ...LISA, product: { name: '리사' } })).detailPackage.done?.notes;
    };
    const list = (varieties: unknown) =>
      mocks.apiJson.mockImplementation(async (path: string) => (path === '/varieties' ? varieties : {}));
    list([VARIETIES[1]]);
    expect(await note('create')).toEqual(["품종 목록에 '리사' 품종이 없어서 고르지 못했어요."]);
    expect(await note('edit', { ...saved(), varietyId: 'v-old' })).toEqual([]);
    list([VARIETIES[0], { ...VARIETIES[0], id: 'v-lisa-2' }]);
    expect(await note('create')).toEqual(["품종 목록에 '리사' 품종이 둘 이상이라 고르지 못했어요."]);
    list(VARIETIES);
    expect(await note('edit', { ...saved(), category: 'foliage' })).toEqual([
      "지금 카테고리에 '리사' 품종이 없어서 고르지 못했어요.",
    ]);
  });

  it('출하 형태가 품종의 목록 밖이면 숨지 않게 모두 보인다', async () => {
    open('create');
    const { form, availableStemTypes } = await pick({ ...LISA, product: { stemType: '3대' } });
    expect(form).toMatchObject({ varietyId: 'v-lisa', selection: { stemType: '3대' } });
    expect(availableStemTypes).toBeUndefined();
  });

  it('불러온 뒤 저장하면 그 값이 본문에 들어가고 되돌리기는 사라진다', async () => {
    open('edit');
    await pick(LISA);
    expect(await savedBody()).toMatchObject({
      name: '리사',
      price: 39000,
      images: ['new-0', 'new-1'],
      photoByKind: { whole: 'new-0', closeup: 'new-1' },
      selection: { colors: ['핑크', '화이트'], stemType: '쌍대' },
      pickCriteria: ['꽃대가 두 줄기인 화분'],
    });
    expect(onSuccess).toHaveBeenCalledOnce();
    expect(draw().detailPackage.done).toBeNull();
  });

  it('문구 택 옵션이 있는 상품은 불러온 뒤 저장해도 그 옵션이 본문에 그대로 남는다', async () => {
    mocks.features.add('option-sheet').add('size-info');
    const options = [
      {
        id: 'g1',
        name: '택',
        choices: [
          { id: 'c1', label: '없음', priceDelta: 0 },
          { id: 'c2', label: '문구 택', priceDelta: 5000, stockId: 'stock-1', asksTagText: true },
        ],
      },
    ];
    open('edit', { ...saved(), extras: extrasFromProduct({ category: 'orchid', options }) });
    await pick(LISA);
    expect(await savedBody()).toMatchObject({
      images: ['new-0', 'new-1'],
      size: { heightCm: 60, bloomCount: 14 },
      options,
    });
  });

  it('상품 수정: 파일로 채운 칸만 보이고, 채우지 않은 상세페이지 칸은 숨긴 채 보내지 않는다', async () => {
    mocks.features.add('size-info');
    mocks.apiJson.mockImplementation(async (path: string) => {
      if (path === '/varieties') return VARIETIES;
      return path.endsWith('/owner') ? { selection: { stemType: '가지' } } : {};
    });
    open('edit', colored());
    const hidden = { photos: false, size: false, stemType: false, pickCriteria: false };
    expect(draw().detailFields).toEqual(hidden);
    const { detailFields } = await pick({ ...LISA, product: { size: { heightCm: 60 } } });
    expect(detailFields).toEqual({ ...hidden, photos: true, size: true });
    const body = await savedBody();
    expect(body).toMatchObject({ images: ['new-0', 'new-1'], size: { heightCm: 60 } });
    expect(body).not.toHaveProperty('pickCriteria');
    expect(body.selection.stemType).toBe('가지');
  });

  it('상품 수정: 되돌리면 상세페이지 칸을 다시 숨기고 보내지 않는다', async () => {
    open('edit', colored());
    await pick(LISA);
    draw().detailPackage.undo();
    expect(draw().detailFields).toEqual({
      photos: false,
      size: false,
      stemType: false,
      pickCriteria: false,
    });
    const body = await savedBody();
    expect(body).not.toHaveProperty('images');
    expect(body).not.toHaveProperty('photoByKind');
    expect(body).not.toHaveProperty('pickCriteria');
  });

  it('상품 수정: 불러온 사진의 종류를 모두 지우면 저장된 종류도 지운다', async () => {
    open('edit', colored());
    await pick(LISA);
    draw().set('photoByKind', {});
    expect(await savedBody()).toMatchObject({ images: ['new-0', 'new-1'], photoByKind: {} });
  });

  it('새 상품은 상세페이지 칸을 모두 보인다', () => {
    expect(open('create').detailFields).toEqual({
      photos: true,
      size: true,
      stemType: true,
      pickCriteria: true,
    });
  });

  // 사진과 고르는 기준은 상세페이지 화면이 고치므로 수정 화면의 본문에는 원래 없다.
  it('파일을 고르지 않으면 저장 본문이 전과 같다', async () => {
    open('edit', { ...saved(), selection: { ...defaultForm().selection, colors: ['핑크'] } });
    expect(await savedBody()).toEqual({
      name: '리사',
      price: 39000,
      category: 'orchid',
      saleType: 'normal',
      deliverySize: 'small',
      selection: { ...defaultForm().selection, colors: ['핑크'] },
      notice: { origin: '국내 재배', certification: '해당 없음' },
      marketRef: null,
    });
    expect(mocks.apiJson.mock.calls.some(([path]) => path === '/varieties')).toBe(false);
  });
});
