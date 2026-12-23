import { Suspense } from 'react';
import BusinessInfoFooter from '@/components/BusinessInfoFooter';
import BusinessRelationshipNotice from '@/components/BusinessRelationshipNotice';
import HeroBanner from '@/components/HeroBanner';
import HomeHeader from '@/components/HomeHeader';
import HomeProductList from '@/components/HomeProductList';
import { HomeStorePrefetch } from '@/components/home-store-prefetch';
import { PUBLIC_BUSINESS_INFO } from '@/lib/publicBusinessInfo';
import { SITE_URL } from '@/lib/share-metadata';
import { buildSiteJsonLd, serializeJsonLd } from '@/lib/structured-data';
import { loadHomeStoreHint } from './home-server';

const siteJsonLd = serializeJsonLd(
  buildSiteJsonLd(PUBLIC_BUSINESS_INFO, SITE_URL, `${SITE_URL}/icons/icon-512x512.png`),
);

// 서버가 아는 매장 단서로 브라우저가 상품 목록·판매 방식·회차를 함께 조회하게 한다.
// 단서 조회는 Suspense로 흘려보내 페이지 첫 HTML을 막지 않는다.
async function HomeStoreHint() {
  const storeId = await loadHomeStoreHint();
  return storeId ? <HomeStorePrefetch storeId={storeId} /> : null;
}

// 홈 구성은 docs/specs/frontend/ui-redesign-plan.md §3을 따른다. 폭은 루트 layout의 틀(PC 회차 홈은 globals.css의
// home-wide)이 정하고, PC 큰 사진이 화면 끝까지 닿느라 스크롤 막대만큼 넘치는 부분은 overflow-x-clip으로 자른다.
// 사업자 관계 안내(카카오 채널 승인 증빙)는 상품 목록 아래에 둔다.
export default function HomePage() {
  return (
    <div className="overflow-x-clip pb-24 home-wide:pb-10">
      <script
        type="application/ld+json"
        // biome-ignore lint/security/noDangerouslySetInnerHtml: serializeJsonLd가 `<`를 이스케이프해 태그를 닫을 수 없다
        dangerouslySetInnerHTML={{ __html: siteJsonLd }}
      />
      <HomeHeader />
      <Suspense fallback={null}>
        <HomeStoreHint />
      </Suspense>
      <Suspense fallback={null}>
        <HomeProductList banner={<HeroBanner />} />
      </Suspense>
      <div className="mx-auto mt-10 max-w-[1280px] px-5 home-wide:px-14">
        <BusinessRelationshipNotice />
        <BusinessInfoFooter />
      </div>
    </div>
  );
}
