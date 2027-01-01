import { readFileSync } from 'node:fs';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createHookHarness } from '../../../testing/hook-harness';
import type { ProductFormData } from './productForm.types';

const mocks = vi.hoisted(() => ({ react: {} as Record<string, unknown>, apiJson: vi.fn() }));
const harness = createHookHarness();
Object.assign(mocks.react, harness.react);
vi.mock('react', async (original) => ({
  ...(await original<typeof import('react')>()),
  ...mocks.react,
}));
vi.mock('@/lib/api', () => ({ apiJson: mocks.apiJson }));
vi.mock('@/lib/features', () => ({ isFeatureOn: () => false }));
vi.mock('@/lib/market-price', () => import('../../../lib/market-price'));
vi.mock('./product-photo-upload', () => ({ createProductPhotoUpload: vi.fn() }));
vi.mock('@/lib/use-token-ref', () => ({
  useTokenRef: (token: string) => ({ tokenRef: { current: token }, hasToken: Boolean(token) }),
}));
vi.mock('@/hooks/useResettableTimeout', () => ({
  useResettableTimeout: () => ({ schedule: () => {}, clear: () => {} }),
}));

const { useProductForm } = await import('./useProductForm');

const saved: Partial<ProductFormData> = { name: '호접란', price: '39000', images: ['a'] };
const draw = (mode: 'create' | 'edit') =>
  harness.render(() =>
    useProductForm({
      mode,
      productId: 'product-1',
      storeId: 'store-1',
      token: 'token',
      initialData: mode === 'edit' ? saved : undefined,
      onSuccess: () => {},
    }),
  );

describe('상품 수정의 저장하지 않은 내용', () => {
  beforeEach(() => {
    harness.reset();
    vi.stubGlobal('localStorage', { getItem: () => null, setItem: () => {}, removeItem: () => {} });
    mocks.apiJson.mockResolvedValue({ name: '가게', phone: '010-0000-0000' });
  });

  it('고시의 빈 칸이 저절로 채워진 것은 고친 것으로 보지 않는다', async () => {
    expect(draw('edit').unsaved).toBe(false);
    await vi.waitFor(() => expect(draw('edit').form.extras.notice.producer).toBe('가게'));
    expect(draw('edit').unsaved).toBe(false);
  });

  it('고치면 저장하지 않은 내용이 있고, 되돌리면 없다', () => {
    draw('edit').set('price', '35000');
    expect(draw('edit').unsaved).toBe(true);
    draw('edit').set('price', '39000');
    expect(draw('edit').unsaved).toBe(false);
  });

  it('상품 등록은 자동으로 임시저장하므로 묻지 않는다', () => {
    draw('create').set('name', '새 상품');
    expect(draw('create').unsaved).toBe(false);
  });
});

// 폼은 '@/' alias와 여러 훅을 써서 직접 그리지 않고 배선만 고정한다.
it('수정 화면에는 초기화·임시저장을 두지 않고, 나갈 때 묻는다', () => {
  const form = readFileSync(new URL('./ProductForm.tsx', import.meta.url), 'utf8');
  expect(form).toMatch(/isNew && \(\s*<div[\s\S]*초기화[\s\S]*임시저장/);
  expect(form).toContain('useLeaveGuard(f.unsaved && !f.submitting)');
  expect(form).toContain('beforeBack={guard.leave}');
  expect(form).toContain('{guard.dialog}');
});

it('상세페이지 칸은 저장 본문에 넣을 칸과 같은 값으로 보이고 숨긴다', () => {
  const form = readFileSync(new URL('./ProductForm.tsx', import.meta.url), 'utf8');
  expect(form).toContain('showPhotos={f.detailFields.photos}');
  expect(form).toContain('showStemType={f.detailFields.stemType}');
  expect(form).toContain('showPickCriteria={f.detailFields.pickCriteria}');
  expect(form).toContain('showSize={f.detailFields.size}');
});
