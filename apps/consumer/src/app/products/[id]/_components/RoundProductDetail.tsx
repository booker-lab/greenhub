'use client';

import type { Product, SaleRound, SaleRoundItem, Variety } from '@greenhub/shared';
import type { ReactNode } from 'react';
import DetailExtras, { ProductNoticeSection } from '@/components/benchmark/DetailExtras';
import PanelExtras from '@/components/benchmark/PanelExtras';
import { useStoreProfile } from '@/hooks/useBenchmark';
import { resolveProductDetailSections } from '../_lib/product-detail-sections';
import ProductActions from './ProductActions';
import RoundDetailFrame, { RoundDetailLayout } from './RoundDetailFrame';
import {
  ArrivalSteps,
  CareGuide,
  DetailSection,
  FlowerIntro,
  PickCriteria,
  SizeDetail,
} from './RoundDetailSections';
import RoundProductPhotos from './RoundProductPhotos';
import RoundPurchasePanel, { RoundPurchaseNotices, RoundScheduleSteps } from './RoundPurchasePanel';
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

// 회차 상품 상세(product-registration-restructure-plan.md §6): 사진 → 이름·가격·도착일·크기 → 손글씨 한마디 →
// 이렇게 골라 보내드려요 → 일정·수량·구매 → 받아 보시는 크기 → 이렇게 도착해요 → 꽃 소개 → 오래 보는 법 →
// 누가 고르나요 → 주문 전에 확인해 주세요. 값이 없는 구역은 뺀다. AI 문구는 보여 주지 않는다.
export default function RoundProductDetail({ product, variety, roundProduct, notice }: Props) {
  const { round, item, state, isPurchasable } = roundProduct;
  const store = useStoreProfile(product.storeId ?? null);
  const sections = resolveProductDetailSections({ product, variety, roundItem: item });
  const { slides, byKind } = sections.photos;
  const name = item.productNameSnapshot;

  return (
    <RoundDetailFrame data-sales-mode="round_direct" data-round-state={state}>
      <RoundDetailLayout
        photos={<RoundProductPhotos photos={slides} name={name} />}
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
        criteria={
          sections.pickCriteria.length > 0 && (
            <PickCriteria criteria={sections.pickCriteria} photo={byKind.closeup} name={name} />
          )
        }
        purchase={
          <>
            <RoundScheduleSteps round={round} state={state} />
            <ProductActions product={product} roundProduct={roundProduct} />
          </>
        }
      >
        <SizeDetail drawing={sections.size.drawing} photo={byKind.scale} name={name} />
        <ArrivalSteps schedule={round.schedule} photo={byKind.packed} name={name} />
        <FlowerIntro flower={sections.flower} photo={byKind.placed} name={name} />
        <DetailExtras product={product} round={round} store={store} />
        <CareGuide guide={sections.careGuide} />
        <RoundSellerInfo store={store} />
        <DetailSection id="order-notice-title" title="주문 전에 확인해 주세요">
          <RoundPurchaseNotices deliveryEndAt={round.schedule.deliveryEndAt} />
          <div className="mt-[22px]">
            <ProductNoticeSection product={product} storeName={store?.name ?? null} />
          </div>
        </DetailSection>
      </RoundDetailLayout>
    </RoundDetailFrame>
  );
}
