import { readFileSync } from 'node:fs';
import type { Product } from '@greenhub/shared';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createHookHarness } from '../../../../testing/hook-harness';
import { deferred } from '../../../../testing/random-steps';

// 이미 있는 상품의 파일 불러오기. 저장과 이어져 있어 화면의 훅을 통째로 돌려 본다.
// 불러오기 자체의 순서와 취소는 useProductForm.import.test.ts가 함께 본다.
const mocks = vi.hoisted(() => ({
  react: {} as Record<string, unknown>,
  apiJson: vi.fn(),
  upload: vi.fn(),
}));
const harness = createHookHarness();
Object.assign(mocks.react, harness.react);
vi.mock('react', async (original) => ({
  ...(await original<typeof import('react')>()),
  ...mocks.react,
}));
vi.mock('@/lib/api', () => ({ apiJson: mocks.apiJson, ApiError: class extends Error {} }));
vi.mock('@/lib/use-token-ref', () => ({ useTokenRef: () => ({}) }));
vi.mock('../../_components/product-photo-upload', () => ({
  createProductPhotoUpload: () => mocks.upload,
}));

const { useDetailPageForm } = await import('./useDetailPageForm');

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
  photos: [
    { kind: 'whole', base64: JPEG },
    { kind: 'closeup', base64: JPEG },
  ],
};
const VARIETIES = [{ id: 'v-lisa', name: '리사', category: 'orchid', availableStemTypes: ['외대'] }];
const PRODUCT = {
  name: '리사',
  price: 39000,
  category: 'orchid',
  images: ['old-1', 'old-2'],
  photoByKind: { whole: 'old-1' },
  size: { heightCm: 50, widthCm: 30 },
  pickCriteria: ['향이 은은한 것'],
  selection: {
    colors: ['레드'],
    stemType: '외대',
    fragrance: 'none',
    bloomCondition: 'half',
    careLevel: 'easy',
    bundleUnit: '1분',
  },
} as unknown as Partial<Product>;

let product = PRODUCT;
let latest: Partial<Product> = PRODUCT;
const draw = () =>
  harness.render(() =>
    useDetailPageForm({ storeId: 'store-1', productId: 'product-1', token: 'token', product }),
  );
const open = (next: Partial<Product> = PRODUCT) => {
  harness.reset();
  product = next;
  latest = next;
  draw();
  return draw();
};
const fileOf = (value: unknown) => {
  const text = JSON.stringify(value);
  return { size: text.length, text: async () => text } as File;
};
const pick = async (value: unknown) => {
  await draw().detailPackage.pick(fileOf(value));
  return draw();
};
const patchBody = () => {
  const call = mocks.apiJson.mock.calls.findLast(([, , options]) => options?.method === 'PATCH');
  return call ? JSON.parse(call[2].body) : null;
};
/** 저장을 눌러 보낸 본문 */
const savedBody = async () => {
  await draw().submit();
  return patchBody();
};

beforeEach(() => {
  mocks.upload.mockReset().mockImplementation(async (_file: File, index: number) => `new-${index}`);
  mocks.apiJson
    .mockReset()
    .mockImplementation(async (path: string) =>
      path === '/varieties' ? VARIETIES : path.endsWith('/owner') ? latest : {},
    );
});

describe('상세페이지 채우기의 파일 불러오기', () => {
  it('이 화면의 칸과 빈 품종을 채우고, 색상은 어디서 고르는지 알린다', async () => {
    open();
    const { form, detailPackage, unsaved } = await pick(LISA);
    expect(form).toEqual({
      images: ['new-0', 'new-1'],
      photoByKind: { whole: 'new-0', closeup: 'new-1' },
      size: { heightCm: '60', potDiameterCm: '', bloomCount: '14' },
      stemType: '쌍대',
      pickCriteria: ['꽃대가 두 줄기인 화분'],
      varietyId: 'v-lisa',
    });
    expect(unsaved).toBe(true);
    expect(detailPackage.done).toMatchObject({
      filled: ['사진 2장', '품종', '출하 형태', '고르는 기준', '높이', '송이 수'],
      notes: ['색상(핑크, 화이트)은 상품 정보·가격에서 골라 주세요.'],
    });
  });

  it('저장하면 바뀐 칸만 보내고, 색상과 폭은 저장된 값 그대로다. 되돌리기는 사라진다', async () => {
    open();
    await pick(LISA);
    expect(await savedBody()).toEqual({
      images: ['new-0', 'new-1'],
      photoByKind: { whole: 'new-0', closeup: 'new-1' },
      size: { heightCm: 60, widthCm: 30, bloomCount: 14 },
      selection: { ...PRODUCT.selection, stemType: '쌍대' },
      pickCriteria: ['꽃대가 두 줄기인 화분'],
      varietyId: 'v-lisa',
    });
    expect(draw()).toMatchObject({ unsaved: false, save: { kind: 'saved' } });
    expect(draw().detailPackage.done).toBeNull();
  });

  it('파일에 없는 칸과 이미 고른 품종은 그대로 둔다', async () => {
    const before = open({ ...PRODUCT, varietyId: 'v-old' }).form;
    const { form, detailPackage } = await pick({ ...LISA, product: { colors: ['레드'] } });
    expect(form).toEqual({
      ...before,
      images: ['new-0', 'new-1'],
      photoByKind: { whole: 'new-0', closeup: 'new-1' },
    });
    expect(detailPackage.done?.notes).toEqual([]);
    expect(await savedBody()).toEqual({ images: form.images, photoByKind: form.photoByKind });
  });

  it('빈 품종은 지금 카테고리에서만 고르고, 없으면 알린다', async () => {
    open({ ...PRODUCT, category: 'foliage' } as Partial<Product>);
    const { form, detailPackage } = await pick({ ...LISA, product: { name: '리사' } });
    expect(form.varietyId).toBe('');
    expect(detailPackage.done?.notes).toEqual([
      "지금 카테고리에 '리사' 품종이 없어서 고르지 못했어요.",
    ]);
  });

  it('틀린 파일이거나 사진이 한 장이라도 안 올라가면 값이 그대로다', async () => {
    const before = open().form;
    expect((await pick({ ...LISA, roundNote: ' ' })).form).toEqual(before);
    mocks.upload.mockResolvedValueOnce('new-0').mockRejectedValueOnce(new Error('offline'));
    const failed = await pick(LISA);
    expect(failed.form).toEqual(before);
    expect(failed).toMatchObject({ uploading: false, unsaved: false });
    expect(failed.detailPackage.failure?.message).toBe('사진 1장을 올리지 못했어요.');
  });

  it('상품명이 파일과 다르면 먼저 묻고, 그만두면 값이 그대로다', async () => {
    const before = open({ ...PRODUCT, name: '만천홍' }).form;
    const { detailPackage } = await pick(LISA);
    expect(detailPackage.asking).toEqual({ productName: '만천홍', fileName: '리사' });
    expect(mocks.upload).not.toHaveBeenCalled();
    detailPackage.cancel();
    expect(draw().form).toEqual(before);
    expect(draw().unsaved).toBe(false);
  });

  it('되돌리면 채우기 앞의 값이 되고 저장할 것이 없다. 꽃대가 없던 상품은 없던 대로다', async () => {
    const { selection: _, ...old } = PRODUCT;
    const before = open(old).form;
    expect(before.stemType).toBe('');
    expect((await pick(LISA)).form.stemType).toBe('쌍대');
    draw().detailPackage.undo();
    expect(draw().form).toEqual(before);
    expect(draw()).toMatchObject({ dirty: false, unsaved: false });
  });

  it('사진의 종류를 모두 지우면 저장된 종류도 지운다', async () => {
    open();
    await pick(LISA);
    draw().change({ photoByKind: {} });
    expect(await savedBody()).toMatchObject({ images: ['new-0', 'new-1'], photoByKind: {} });
  });

  it('올리는 동안 저장을 막고, 그사이 고친 칸은 파일에 없으면 지킨다', async () => {
    const upload = deferred<string>();
    mocks.upload.mockReturnValueOnce(upload.promise);
    open();
    const picking = draw().detailPackage.pick(fileOf({ ...LISA, product: { name: '리사' } }));
    await vi.waitFor(() => expect(draw().detailPackage.step).toBe('uploading'));
    expect(draw()).toMatchObject({ uploading: true, unsaved: true });
    expect(await savedBody()).toBeNull();
    draw().change({ pickCriteria: ['직접 쓴 기준'] });
    draw();
    upload.resolve('new-0');
    await picking;
    expect(draw().form).toMatchObject({
      images: ['new-0', 'new-1'],
      pickCriteria: ['직접 쓴 기준'],
    });
    expect(draw().uploading).toBe(false);
  });

  it('되돌리기로만 살릴 수 있는 쓰던 글이 있으면 저장하지 않은 것으로 센다', async () => {
    const same = {
      ...PRODUCT,
      varietyId: 'v-lisa',
      images: ['new-0', 'new-1'],
      photoByKind: { whole: 'new-0', closeup: 'new-1' },
    } as Partial<Product>;
    const file = { ...LISA, product: { pickCriteria: ['향이 은은한 것'] } };
    open(same);
    draw().change({ pickCriteria: ['직접 쓴 기준'] });
    expect(await pick(file)).toMatchObject({ dirty: false, unsaved: true });
    // 쓰던 글이 없었으면 화면이 저장된 값과 같으므로 묻지 않는다.
    open(same);
    expect(await pick(file)).toMatchObject({ dirty: false, unsaved: false });
  });

  it('저장하지 못하면 채운 값과 되돌리기가 남는다', async () => {
    open();
    const { form } = await pick(LISA);
    mocks.apiJson.mockRejectedValue(new Error('연결 끊김'));
    await draw().submit();
    expect(draw()).toMatchObject({ form, unsaved: true, save: { kind: 'error' } });
    expect(draw().detailPackage.done).not.toBeNull();
  });

  it('저장하는 동안 고친 글은 저장하지 않은 것으로 남고, 그동안 다시 저장하거나 불러오지 않는다', async () => {
    const answer = deferred<unknown>();
    open();
    draw().change({ pickCriteria: ['첫째'] });
    mocks.apiJson.mockImplementation((path: string) =>
      path.endsWith('/owner') ? Promise.resolve(latest) : answer.promise,
    );
    const saving = draw().submit();
    await vi.waitFor(() => expect(patchBody()).toEqual({ pickCriteria: ['첫째'] }));
    draw().change({ pickCriteria: ['둘째'] });
    expect(draw()).toMatchObject({ saving: true, detailPackage: { busy: true } });
    await draw().detailPackage.pick(fileOf(LISA));
    expect(mocks.upload).not.toHaveBeenCalled();
    answer.resolve({});
    await saving;
    expect(draw()).toMatchObject({ saving: false, unsaved: true });
    expect(draw().form.pickCriteria).toEqual(['둘째']);
  });

  it('화면을 떠난 뒤에는 읽기가 끝나도 사진을 올리지 않는다', async () => {
    open();
    const text = deferred<string>();
    const picking = draw().detailPackage.pick({ size: 1, text: () => text.promise } as File);
    draw();
    harness.unmount();
    text.resolve(JSON.stringify(LISA));
    await picking;
    expect(mocks.upload).not.toHaveBeenCalled();
  });
});

it('카드는 사진 칸보다 앞에 두고, 불러오는 동안 사진 칸을 막는다', () => {
  const editor = readFileSync(new URL('./DetailPageEditor.tsx', import.meta.url), 'utf8');
  const card = editor.indexOf('<DetailPackageCard');
  expect(card).toBeGreaterThan(0);
  expect(card).toBeLessThan(editor.indexOf('<PhotoSlots'));
  expect(editor).toContain('disabled={f.detailPackage.step !== null}');
  expect(editor).toContain('useLeaveGuard(f.unsaved)');
});
