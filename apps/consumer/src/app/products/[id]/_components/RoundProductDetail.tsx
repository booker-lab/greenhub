'use client';

import type { Product, SaleRound, SaleRoundItem, Variety } from '@greenhub/shared';
import type { ReactNode } from 'react';
import DetailExtras from '@/components/benchmark/DetailExtras';
import PanelExtras from '@/components/benchmark/PanelExtras';
import { useStoreProfile } from '@/hooks/useBenchmark';
import type { RoundProductState } from '@/lib/round-product-state';
import { resolveProductDetailSections } from '../_lib/product-detail-sections';
import ProductActions from './ProductActions';
import RoundDetailContent from './RoundDetailContent';
import RoundDetailFrame from './RoundDetailFrame';
import RoundPurchasePanel, { RoundScheduleSteps } from './RoundPurchasePanel';
import SellingNowCard, { type SellingNow } from './SellingNowCard';

interface RoundProduct {
  round: SaleRound & { items: SaleRoundItem[] };
  item: SaleRoundItem;
  state: RoundProductState;
  isPurchasable: boolean;
}

interface Props {
  product: Product;
  variety: Variety | null;
  roundProduct: RoundProduct;
  /** 끝난 회차인데 같은 상품을 파는 회차가 따로 있으면 그 회차. */
  sellingNow?: SellingNow | null;
  /** 이전 회차 정보를 보이거나 다시 확인하는 중일 때의 안내. */
  notice?: ReactNode;
}

// 손님이 보는 회차 상품 상세. 구역의 순서와 모양은 RoundDetailContent가 정하고, 여기서는 조회와 구매를 잇는다.
// AI 문구는 보여 주지 않는다.
export default function RoundProductDetail({
  product,
  variety,
  roundProduct,
  sellingNow = null,
  notice,
}: Props) {
  const { round, item, state, isPurchasable } = roundProduct;
  const store = useStoreProfile(product.storeId ?? null);
  const sections = resolveProductDetailSections({ product, variety, roundItem: item });

  return (
    <RoundDetailFrame data-sales-mode="round_direct" data-round-state={state}>
      <RoundDetailContent
        name={item.productNameSnapshot}
        product={product}
        sections={sections}
        store={store}
        schedule={round.schedule}
        summary={
          <>
            {notice}
            <RoundPurchasePanel
              round={round}
              item={item}
              state={state}
              isPurchasable={isPurchasable}
              sizeFacts={sections.size.facts}
              note={sections.roundNote}
              storeName={store?.name ?? null}
            />
            <PanelExtras product={product} item={item} />
          </>
        }
        purchase={
          <>
            {sellingNow && <SellingNowCard sellingNow={sellingNow} />}
            <RoundScheduleSteps round={round} state={state} />
            <ProductActions
              product={product}
              roundProduct={roundProduct}
              sellingNowHref={sellingNow?.href}
            />
          </>
        }
        extras={<DetailExtras product={product} round={round} store={store} />}
      />
    </RoundDetailFrame>
  );
}
