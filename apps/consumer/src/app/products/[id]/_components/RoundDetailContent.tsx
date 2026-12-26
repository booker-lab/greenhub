import type { Product, SaleRound } from '@greenhub/shared';
import type { ReactNode } from 'react';
import { ProductNoticeSection } from '@/components/benchmark/DetailExtras';
import type { ResolvedProductDetailSections } from '../_lib/product-detail-sections';
import { RoundDetailLayout } from './RoundDetailFrame';
import {
  ArrivalSteps,
  CareGuide,
  DetailSection,
  FlowerIntro,
  PickCriteria,
  SizeDetail,
} from './RoundDetailSections';
import RoundProductPhotos from './RoundProductPhotos';
import { RoundPurchaseNotices } from './RoundPurchasePanel';
import RoundSellerInfo, { type SellerInfo } from './RoundSellerInfo';

interface Props {
  name: string;
  product: Pick<Product, 'name' | 'notice'>;
  sections: ResolvedProductDetailSections;
  store: SellerInfo | null;
  /** 회차 일정. 판매자 미리보기처럼 회차가 없으면 null이고 날짜 없이 순서만 보인다. */
  schedule: SaleRound['schedule'] | null;
  /** 이름·가격·크기 한 줄·한마디. */
  summary: ReactNode;
  /** 일정·수량·구매. */
  purchase: ReactNode;
  /** 꽃 소개 뒤에 두는 품질 보장·후기·비슷한 꽃. */
  extras?: ReactNode;
}

// 회차 상품 상세의 내용(product-registration-restructure-plan.md §6): 사진 → 이름·가격·도착일·크기 → 손글씨 한마디 →
// 이렇게 골라 보내드려요 → 일정·수량·구매 → 받아 보시는 크기 → 이렇게 도착해요 → 꽃 소개 → 오래 보는 법 →
// 누가 고르나요 → 주문 전에 확인해 주세요. 값이 없는 구역은 뺀다.
// 손님 상세와 판매자 앱의 미리보기가 함께 쓰므로 값만 받아 그리고 조회하지 않는다.
export default function RoundDetailContent({
  name,
  product,
  sections,
  store,
  schedule,
  summary,
  purchase,
  extras,
}: Props) {
  const { slides, byKind } = sections.photos;
  return (
    <RoundDetailLayout
      photos={<RoundProductPhotos photos={slides} name={name} />}
      summary={summary}
      criteria={
        sections.pickCriteria.length > 0 && (
          <PickCriteria
            criteria={sections.pickCriteria}
            photo={byKind.closeup}
            name={name}
            auctionAt={schedule?.auctionAt}
          />
        )
      }
      purchase={purchase}
    >
      <SizeDetail drawing={sections.size.drawing} photo={byKind.scale} name={name} />
      <ArrivalSteps schedule={schedule} photo={byKind.packed} name={name} />
      <FlowerIntro flower={sections.flower} photo={byKind.placed} name={name} />
      {extras}
      <CareGuide guide={sections.careGuide} />
      <RoundSellerInfo store={store} />
      <DetailSection id="order-notice-title" title="주문 전에 확인해 주세요">
        <RoundPurchaseNotices deliveryEndAt={schedule?.deliveryEndAt} />
        <div className="mt-[22px]">
          <ProductNoticeSection product={product} storeName={store?.name ?? null} />
        </div>
      </DetailSection>
    </RoundDetailLayout>
  );
}
