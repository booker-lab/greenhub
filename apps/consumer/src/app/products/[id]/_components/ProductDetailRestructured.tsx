import type { Product, SaleRound, SaleRoundItem, Variety } from '@greenhub/shared';
import DetailExtras from '@/components/benchmark/DetailExtras';
import PanelExtras from '@/components/benchmark/PanelExtras';
import ProductTopBar from '@/components/ProductTopBar';
import { resolveProductDetailSections } from '../_lib/product-detail-sections';
import ProductActions from './ProductActions';
import ProductImages from './ProductImages';
import RestructuredDetailSections from './RestructuredDetailSections';
import RoundPurchasePanel from './RoundPurchasePanel';

interface RoundProductDetail {
  round: SaleRound & { items: SaleRoundItem[] };
  item: SaleRoundItem;
  state: 'current' | 'closed' | 'sold_out';
  isPurchasable: boolean;
}

interface Props {
  product: Product;
  variety: Variety | null;
  roundProduct: RoundProductDetail;
}

// 상품 상세 새 구성(product-detail-restructure): 사진 → 이름·가격·배송일·마감 →
// 이렇게 골라 보내드려요 → 이번 회차 한마디 → 이 꽃의 모습 → 품종 도감 → 언제 받나요.
// AI 문구(content)는 이 구성에서 보여 주지 않는다(계획 Q2).
export default function ProductDetailRestructured({ product, variety, roundProduct }: Props) {
  const sections = resolveProductDetailSections({
    product,
    variety,
    roundItem: roundProduct.item,
  });

  return (
    <div className="mx-auto max-w-[720px] p-0">
      <ProductTopBar />
      <div
        data-sales-mode="round_direct"
        data-round-state={roundProduct.state}
        style={{ paddingTop: 'calc(52px + env(safe-area-inset-top))' }}
      >
        <ProductImages images={product.images ?? []} name={product.name} showSampleLabel />
        <RoundPurchasePanel
          round={roundProduct.round}
          item={roundProduct.item}
          state={roundProduct.state}
          isPurchasable={roundProduct.isPurchasable}
        />
        <RestructuredDetailSections
          sections={sections}
          deliveryEndAt={roundProduct.round.schedule.deliveryEndAt}
        />
        <PanelExtras product={product} item={roundProduct.item} />
        <DetailExtras product={product} round={roundProduct.round} hideCare />
        <ProductActions product={product} roundProduct={roundProduct} />
      </div>
    </div>
  );
}
