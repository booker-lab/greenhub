'use client';

import type { Product, SaleRound, SaleRoundItem, Variety } from '@greenhub/shared';
import type { ReactNode } from 'react';
import DetailExtras from '@/components/benchmark/DetailExtras';
import PanelExtras from '@/components/benchmark/PanelExtras';
import { useStore } from '@/hooks/useProducts';
import { resolveProductDetailSections } from '../_lib/product-detail-sections';
import ProductActions from './ProductActions';
import RoundDetailFrame, { RoundDetailLayout } from './RoundDetailFrame';
import { PickCriteria, RoundArrivalSection, RoundDetailSections } from './RoundDetailSections';
import RoundProductPhotos from './RoundProductPhotos';
import RoundPurchasePanel, { RoundScheduleSteps } from './RoundPurchasePanel';
import RoundSellerInfo from './RoundSellerInfo';

interface RoundProduct {
  round: SaleRound & { items: SaleRoundItem[] };
  item: SaleRoundItem;
  state: 'current' | 'closed' | 'sold_out';
  isPurchasable: boolean;
}

interface Props {
  product: Product;
  variety: Variety | null;
  roundProduct: RoundProduct;
  /** 이전 회차 정보를 보이거나 다시 확인하는 중일 때의 안내. */
  notice?: ReactNode;
}

// 회차 상품 상세(ui-redesign-plan.md §3): 사진 → 이름 → 가격·도착일 → 손글씨 한마디 → 이렇게 골라 보내드려요 →
// 일정·수량·구매 → 이 꽃의 모습 → 품종 도감 → 키우는 법 → 배송·환불 고지. 값이 없는 구역은 뺀다.
// AI 문구는 보여 주지 않는다.
export default function RoundProductDetail({ product, variety, roundProduct, notice }: Props) {
  const { round, item, state, isPurchasable } = roundProduct;
  const { store } = useStore(product.storeId ?? null);
  const sections = resolveProductDetailSections({ product, variety, roundItem: item });

  return (
    <RoundDetailFrame data-sales-mode="round_direct" data-round-state={state}>
      <RoundDetailLayout
        photos={<RoundProductPhotos images={product.images ?? []} name={product.name} />}
        summary={
          <>
            {notice}
            <RoundPurchasePanel
              round={round}
              item={item}
              state={state}
              isPurchasable={isPurchasable}
              note={sections.roundNote}
              storeName={store?.name ?? null}
            />
            <PanelExtras product={product} item={item} />
          </>
        }
        criteria={
          sections.pickCriteria.length > 0 && <PickCriteria criteria={sections.pickCriteria} />
        }
        purchase={
          <>
            <RoundScheduleSteps round={round} state={state} />
            <ProductActions product={product} roundProduct={roundProduct} />
          </>
        }
      >
        <RoundDetailSections sections={sections} />
        <RoundArrivalSection deliveryEndAt={round.schedule.deliveryEndAt} />
        <DetailExtras product={product} round={round} />
        <RoundSellerInfo storeName={store?.name ?? null} />
      </RoundDetailLayout>
    </RoundDetailFrame>
  );
}
