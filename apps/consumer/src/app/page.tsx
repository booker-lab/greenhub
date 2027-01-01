import { Suspense } from 'react';
import BusinessInfoFooter from '@/components/BusinessInfoFooter';
import BusinessRelationshipNotice from '@/components/BusinessRelationshipNotice';
import HeroBanner from '@/components/HeroBanner';
import HomeProductList from '@/components/HomeProductList';
import { HomeStorePrefetch } from '@/components/home-store-prefetch';
import InAppBrowserBar from '@/components/InAppBrowserBar';
import SiteHeader from '@/components/SiteHeader';
import { PUBLIC_BUSINESS_INFO } from '@/lib/publicBusinessInfo';
import { SITE_URL } from '@/lib/share-metadata';
import { buildSiteJsonLd, serializeJsonLd } from '@/lib/structured-data';
import { loadHomeHeroPhoto, loadHomeStoreHint } from './home-server';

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
// pc)이 정하고, PC에서도 모든 구역이 본문(최대 1280px) 안에 머문다.
// 사업자 관계 안내(카카오 채널 승인 증빙)는 상품 목록 아래에 둔다.
export default async function HomePage() {
  // 홈은 정적으로 만들어 CDN에 두므로 이 조회는 홈을 다시 만들 때만 기다리고, 손님의 요청은 기다리지 않는다.
  const heroPhoto = await loadHomeHeroPhoto();
  return (
    <div className="overflow-x-clip pb-24 pc:overflow-x-visible pc:pb-10">
      <script
        type="application/ld+json"
        // biome-ignore lint/security/noDangerouslySetInnerHtml: serializeJsonLd가 `<`를 이스케이프해 태그를 닫을 수 없다
        dangerouslySetInnerHTML={{ __html: siteJsonLd }}
      />
      <InAppBrowserBar />
      <SiteHeader current="/" />
      <Suspense fallback={null}>
        <HomeStoreHint />
      </Suspense>
      {/* 불러오는 중 자리까지 첫 HTML에 바로 담는다. Suspense로 감싸면 그 자리와 PC 넓은 틀이 늦게 나타나 화면이 밀린다. */}
      <HomeProductList banner={<HeroBanner />} heroPhoto={heroPhoto} />
      <div className="mx-auto mt-10 max-w-[1280px] px-5 pc:px-14">
        <BusinessRelationshipNotice />
        <BusinessInfoFooter />
      </div>
    </div>
  );
}
