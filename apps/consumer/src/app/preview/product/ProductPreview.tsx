'use client';

import {
  parseProductPreviewUpdate,
  PRODUCT_PREVIEW_READY,
  type ProductPreviewData,
  type ProductPreviewReadyMessage,
} from '@greenhub/shared';
import { useEffect, useState } from 'react';
import RoundBuyBar from '@/app/products/[id]/_components/RoundBuyBar';
import RoundDetailContent from '@/app/products/[id]/_components/RoundDetailContent';
import { RoundSummary } from '@/app/products/[id]/_components/RoundPurchasePanel';
import { resolveProductDetailSections } from '@/app/products/[id]/_lib/product-detail-sections';
import { sellerAppOrigin } from '@/lib/seller-app-origin';

type View = 'waiting' | 'direct' | ProductPreviewData;

function noop() {}

// 문서 아래에는 하단 메뉴 자리(64px, globals.css body)가 늘 있다. 구매 줄이 끝을 가리지 않게 그만큼 빼고 띄운다.

/** 판매자 앱이 보낸 저장 전 값으로 상품 상세를 그린다. 조회·저장·이동을 하지 않는다. */
export default function ProductPreview() {
  const [view, setView] = useState<View>('waiting');

  useEffect(() => {
    if (window.parent === window) {
      setView('direct');
      return;
    }
    const receive = (event: MessageEvent) => {
      if (event.origin !== sellerAppOrigin || event.source !== window.parent) return;
      const data = parseProductPreviewUpdate(event.data);
      if (data) setView(data);
    };
    window.addEventListener('message', receive);
    const ready: ProductPreviewReadyMessage = { type: PRODUCT_PREVIEW_READY };
    window.parent.postMessage(ready, sellerAppOrigin);
    return () => window.removeEventListener('message', receive);
  }, []);

  if (view === 'waiting' || view === 'direct') {
    return (
      <main
        className="flex min-h-[calc(100dvh-64px)] items-center justify-center px-5 text-center"
        style={{ color: 'var(--color-text-secondary)' }}
      >
        <p className="m-0">
          {view === 'direct' ? '판매자 화면에서 여는 미리보기예요' : '미리보기를 준비하고 있어요'}
        </p>
      </main>
    );
  }
  return <PreviewDetail data={view} />;
}

export function PreviewDetail({ data }: { data: ProductPreviewData }) {
  const { variety, roundNote, storeName } = data;
  const { price } = data.product;
  const name = data.product.name.trim() || '상품 이름';
  const product = { ...data.product, name };
  const sections = resolveProductDetailSections({ product, variety, roundItem: { roundNote } });

  return (
    <main
      aria-label="상품 상세 미리보기"
      className="relative mx-auto max-w-[430px] pb-14"
    >
      <p className="sr-only">미리보기예요. 구매 버튼은 눌리지 않아요.</p>
      <RoundDetailContent
        name={name}
        product={product}
        sections={sections}
        store={storeName ? { id: '', name: storeName } : null}
        schedule={null}
        summary={
          <div className="pt-5">
            <RoundSummary
              name={name}
              price={price > 0 ? price : null}
              sizeFacts={sections.size.facts}
              note={sections.roundNote}
              storeName={storeName}
            />
          </div>
        }
        purchase={
          <>
            <p
              className="m-0 mt-8 rounded-lg bg-card px-4 py-3.5"
              style={{ color: 'var(--color-text-secondary)' }}
            >
              날짜는 회차에 넣으면 나와요.
            </p>
            <div inert>
              <RoundBuyBar
                totalAmount={price}
                canBuy={price > 0}
                canAddToCart={price > 0}
                unavailableLabel="바로 구매"
                pending={null}
                error={null}
                onAddToCart={noop}
                onBuyNow={noop}
              />
            </div>
          </>
        }
      />
    </main>
  );
}
