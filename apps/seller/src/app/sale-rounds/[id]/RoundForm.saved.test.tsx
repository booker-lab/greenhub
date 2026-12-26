import type { Product } from '@greenhub/shared';
import type { ReactElement, ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { SellerSaleRound } from '@/hooks/useSaleRounds';
import { createHookHarness } from '../../../testing/hook-harness';

const mocks = vi.hoisted(() => ({ react: {} as Record<string, unknown> }));
const harness = createHookHarness();
Object.assign(mocks.react, harness.react);
vi.mock('react', async (original) => ({
  ...(await original<typeof import('react')>()),
  ...mocks.react,
}));
vi.mock('next-auth/react', () => ({ useSession: () => ({ data: null }) }));
vi.mock('@/hooks/useMarketPrices', () => ({ useMarketSummaries: () => ({ summaries: {} }) }));
vi.mock('@/hooks/useVarieties', () => ({ useVarieties: () => ({ varieties: [] }) }));
vi.mock('./RoundForm.sections', () => {
  const none = () => null;
  return {
    CarrotLinksSection: none,
    ConditionsSection: none,
    FormSection: none,
    ProductsSection: none,
    SavedRoundSections: none,
    ScheduleSection: none,
  };
});

const { RoundForm } = await import('./RoundForm');

const round = {
  id: 'round-1',
  storeId: 'store-1',
  name: '1월 26일 배송 회차',
  status: 'DRAFT',
  cancellation: null,
  schedule: {
    orderOpenAt: '2027-01-17T01:00:00.000Z',
    orderCloseAt: '2027-01-24T15:00:00.000Z',
    auctionAt: '2027-01-24T22:00:00.000Z',
    deliveryStartAt: '2027-01-25T15:00:00.000Z',
    deliveryEndAt: '2027-01-26T00:00:00.000Z',
    timezone: 'Asia/Seoul',
  },
  deliveryRegion: {
    id: 'icheon',
    label: '경기도 이천시',
    province: '경기도',
    city: '이천시',
    enabled: true,
  },
  limits: { maxDeliveryAddresses: 15, maxItemQuantity: 30 },
  carrotLandingUrl: null,
  updatedAt: '2027-01-10T00:00:00.000Z',
  items: [
    {
      id: 'item-1',
      productId: 'product-1',
      productNameSnapshot: '호접란',
      roundPrice: 39_000,
      saleLimitQuantity: 10,
      displayOrder: 0,
    },
  ],
} as unknown as SellerSaleRound;
const products = [{ id: 'product-1', name: '호접란', price: 39_000, isActive: true } as Product];
const links = { representativeUrl: null, productLinks: [] };

function text(node: ReactNode): string {
  if (typeof node === 'string') return node;
  if (Array.isArray(node)) return node.map(text).join('');
  if (!node || typeof node !== 'object' || !('props' in node)) return '';
  return text((node as ReactElement<{ children?: ReactNode }>).props.children);
}

/** 회차 상세처럼, 저장하면 저장된 회차를 다시 넘기는 화면. */
function openForm(save: () => SellerSaleRound) {
  let current = round;
  const onSave = async () => {
    current = save();
  };
  const draw = () =>
    harness.render(() => RoundForm({ round: current, products, carrotLinks: links, onSave }));
  const submit = async () => {
    const form = draw() as ReactElement<{ onSubmit: (event: unknown) => void }>;
    form.props.onSubmit({ preventDefault: () => {} });
    await new Promise((resolve) => setTimeout(resolve));
    // 저장된 회차로 다시 그리며 effect가 돈 뒤의 화면을 본다.
    draw();
    draw();
    return text(draw());
  };
  const change = (next: SellerSaleRound) => {
    current = next;
    draw();
    return text(draw());
  };
  return { submit, change };
}

describe('회차 저장 결과 안내', () => {
  beforeEach(() => {
    harness.reset();
    vi.stubGlobal('window', { addEventListener: () => {}, removeEventListener: () => {} });
    vi.stubGlobal('localStorage', { getItem: () => null, setItem: () => {}, removeItem: () => {} });
  });

  it('저장된 회차를 다시 받아도 "저장 완료"를 남긴다', async () => {
    const saved = { ...round, updatedAt: '2027-01-10T01:00:00.000Z' };
    const form = openForm(() => saved);
    expect(await form.submit()).toContain('저장 완료');
    // 그 뒤 다른 곳에서 바뀐 회차를 받으면 지운다.
    expect(form.change({ ...saved, updatedAt: '2027-01-10T02:00:00.000Z' })).not.toContain(
      '저장 완료',
    );
  });

  it('저장하지 못했으면 이유를 남긴다', async () => {
    const form = openForm(() => {
      throw new Error('연결이 끊겼어요.');
    });
    expect(await form.submit()).toContain('저장 실패연결이 끊겼어요.');
  });
});
