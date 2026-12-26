import type { Product } from '@greenhub/shared';
import { cache } from 'react';
import { getApiBaseUrl } from '@/lib/api-base-url';
import { type StructuredRound, selectOrderableRound } from '@/lib/structured-data';
import { resolveDetailPhotos } from './_lib/detail-photos';

export interface ProductLoadHint {
  id: string;
  storeId: string | null;
  varietyId: string | null;
  /** 큰 사진의 첫 장. 상품·회차를 불러오는 동안의 자리에 먼저 보인다. 사진이 없으면 null. */
  photo: string | null;
}

// 링크 미리보기 메타데이터(layout)와 화면(page)이 같은 요청 안에서 상품을 한 번만 읽는다.
// 10분 캐시 값이라 상품 내용에는 쓰지 않고, 매장·품종 조회를 미리 시작하는 단서와 불러오는 자리의 사진으로만 쓴다.
// missing은 서버가 없는 상품이라고 답한 것(404)이고, 잠깐 읽지 못한 것과 다르다.
const lookupProduct = cache(
  async (id: string): Promise<{ product: Record<string, unknown> | null; missing: boolean }> => {
    try {
      const response = await fetch(`${getApiBaseUrl()}/products/${encodeURIComponent(id)}`, {
        next: { revalidate: 600 },
        signal: AbortSignal.timeout(3000),
      });
      if (!response.ok) return { product: null, missing: response.status === 404 };
      const product = (await response.json()) as Record<string, unknown>;
      return { product: product.id === id ? product : null, missing: false };
    } catch {
      return { product: null, missing: false };
    }
  },
);

export const fetchCachedProduct = cache(async (id: string) => (await lookupProduct(id)).product);

/** 서버가 없는 상품이라고 답했는지. 읽지 못했으면 false다. */
export async function isMissingProduct(id: string): Promise<boolean> {
  return (await lookupProduct(id)).missing;
}

// 구조화 데이터의 가격·판매 상태용. 회차 상태는 시각에 따라 바뀌므로 상품보다 짧게 캐시한다.
const ROUND_REVALIDATE_SECONDS = 60;

async function fetchJson(url: string): Promise<unknown> {
  try {
    const response = await fetch(url, {
      next: { revalidate: ROUND_REVALIDATE_SECONDS },
      signal: AbortSignal.timeout(3000),
    });
    return response.ok ? ((await response.json()) as unknown) : null;
  } catch {
    return null;
  }
}

function readItems(payload: unknown): unknown[] | null {
  if (typeof payload !== 'object' || payload === null || !('items' in payload)) return null;
  return Array.isArray(payload.items) ? payload.items : null;
}

/** 지금 주문할 수 있거나 곧 주문을 받는 공개 회차(품목 포함). 없거나 읽지 못하면 null. */
export async function loadOrderableRound(
  storeId: string,
  now: Date = new Date(),
): Promise<StructuredRound | null> {
  const listUrl = `${getApiBaseUrl()}/stores/${encodeURIComponent(storeId)}/sale-rounds/public`;
  const summaries = readItems(await fetchJson(listUrl)) as StructuredRound[] | null;
  if (!summaries) return null;
  const target = selectOrderableRound(summaries, now);
  if (!target) return null;
  const detail = await fetchJson(`${listUrl}/${encodeURIComponent(target.id)}`);
  const items = readItems(detail);
  if (!items || (detail as StructuredRound).id !== target.id) return null;
  return detail as StructuredRound;
}

function optionalId(value: unknown): string | null {
  return typeof value === 'string' && value.length > 0 ? value : null;
}

export async function loadProductHint(id: string): Promise<ProductLoadHint | null> {
  const product = await fetchCachedProduct(id);
  if (!product) return null;
  const { slides } = resolveDetailPhotos(product as Partial<Product> as Product);
  return {
    id,
    storeId: optionalId(product.storeId),
    varietyId: optionalId(product.varietyId),
    photo: slides[0]?.src ?? null,
  };
}
