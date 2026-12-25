import type { Product } from './product.types.js';
import type { Variety } from './variety.types.js';
export declare const CONSUMER_APP_ORIGIN = "https://greenlove.co.kr";
export declare const SELLER_APP_ORIGIN = "https://seller.greenlove.co.kr";
/** 손님 앱의 미리보기 화면 경로. */
export declare const PRODUCT_PREVIEW_PATH = "/preview/product";
/** 손님 앱 → 판매자 앱: 값을 받을 준비가 됐다. 판매자 앱은 이것을 받을 때마다 지금 값을 보낸다. */
export declare const PRODUCT_PREVIEW_READY = "greenhub:product-preview-ready";
/** 판매자 앱 → 손님 앱: 지금 채운 값. 바뀔 때마다 전체를 다시 보낸다. */
export declare const PRODUCT_PREVIEW_UPDATE = "greenhub:product-preview-update";
type PreviewProduct = Pick<Product, 'name' | 'price' | 'images'> & Partial<Pick<Product, 'category' | 'selection' | 'size' | 'pickCriteria' | 'photoByKind' | 'careGuide' | 'notice'>>;
type PreviewVariety = Partial<Pick<Variety, 'name' | 'intro' | 'careGuide' | 'occasions' | 'bloomDuration' | 'careLevel'>>;
export interface ProductPreviewData {
    /** 아직 가격을 적지 않았으면 price는 0이다. */
    product: PreviewProduct;
    variety: PreviewVariety | null;
    /** 이번 회차 한마디. 상품 화면에는 회차가 없으므로 보통 null이다. */
    roundNote: string | null;
    storeName: string | null;
}
export interface ProductPreviewUpdateMessage {
    type: typeof PRODUCT_PREVIEW_UPDATE;
    data: ProductPreviewData;
}
export interface ProductPreviewReadyMessage {
    type: typeof PRODUCT_PREVIEW_READY;
}
/**
 * 받은 메시지에서 화면이 쓰는 칸만 골라 읽는다. 우리 메시지가 아니거나 상품이 없으면 null이다.
 * 모르는 칸과 모양이 다른 값은 버린다. 정해진 목록(stemType 등) 밖의 글자는 화면의 이름표 표가 걸러 낸다.
 */
export declare function parseProductPreviewUpdate(message: unknown): ProductPreviewData | null;
export {};
//# sourceMappingURL=product-preview.d.ts.map